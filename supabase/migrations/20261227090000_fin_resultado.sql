-- Control Financiero: utilidad del mes cruzando guías, costeo y wallet, y qué productos despachados no tienen costo.

alter table public.fin_umbrales drop constraint fin_umbrales_indicador_check;
alter table public.fin_umbrales add constraint fin_umbrales_indicador_check check (indicador in (
  'despacho', 'entrega', 'devolucion', 'pauta_web', 'pauta_mensajes', 'pauta_mixto', 'margen_bruto', 'gastos_fijos', 'reserva_caja', 'cumplimiento'));

-- Nombre comparable: minúsculas, espacios simples y sin el punto con que Effi cierra cada artículo.
create function public.fin_clave(p text) returns text
language sql immutable set search_path = '' as $$
  select btrim(regexp_replace(lower(p), '\s+', ' ', 'g'), ' .')
$$;

-- Artículos de una guía. Effi los escribe "2 * ARTICULO UNO. 1 * ARTICULO DOS. "
create function public.fin_articulos(p_contenido text) returns table (cantidad integer, articulo text)
language sql immutable set search_path = '' as $$
  select coalesce(substring(x from '^\s*(\d{1,4})\s*\*')::int, 1), btrim(regexp_replace(x, '^\s*\d{1,4}\s*\*\s*', ''), ' .')
  from regexp_split_to_table(coalesce(p_contenido, ''), '\.\s+(?=\d{1,4}\s*\*)') x
  where public.fin_clave(x) <> ''
$$;

-- Cada guía vigente con lo que costó: mercancía y empaque según el costeo vigente en su mes, y cargos del wallet.
-- El costeo se busca primero con la cantidad ("2 * Articulo", para combos con costo propio) y luego por unidad.
-- costo null = la guía lleva algún artículo sin costo (o sin contenido). cargos null = el wallet aún no le cobra nada.
create function public.fin_guias_costo(p_cuenta text, p_desde date, p_hasta date)
returns table (guia text, fecha date, estado text, venta numeric, contraentrega boolean, costo numeric, empaque numeric, cargos numeric, recaudado numeric)
language sql stable security invoker set search_path = '' set timezone = 'UTC' as $$
  with g as (
    select v.guia, v.id, v.sucursal, v.fecha_local, v.estado_u, v.recaudo, v.contenido, coalesce(nullif(v.valor_recaudo, 0), v.valor_declarado, 0) as venta
    from public.v_guias v
    where v.cuenta = p_cuenta
      and v.fecha_trans >= p_desde::timestamptz - interval '1 day' and v.fecha_trans < p_hasta::timestamptz + interval '2 days'
      and v.fecha_local between p_desde and p_hasta
      and not v.anulada and v.estado_u not in ('EXCLUIDA', 'CANCELADA')
  ),
  -- Costo de cada contenido distinto en cada mes: son pocos, así no se busca guía por guía.
  textos as (select distinct contenido, (date_trunc('month', fecha_local) + interval '1 month - 1 day')::date as fin from g),
  k as (
    select t.contenido, t.fin,
      case when count(*) = count(c.costo) then sum(c.costo * case when c.combo then 1 else a.cantidad end) end as costo, max(c.empaque) as empaque
    from textos t
    cross join lateral public.fin_articulos(t.contenido) a
    left join lateral (
      select p.costo, p.empaque, public.fin_clave(coalesce(nullif(btrim(p.nombre_effi), ''), p.producto)) = public.fin_clave(a.cantidad || ' * ' || a.articulo) as combo
      from public.fin_productos_costeo p
      where p.cuenta = p_cuenta and p.vigente_desde <= t.fin
        and public.fin_clave(coalesce(nullif(btrim(p.nombre_effi), ''), p.producto)) in (public.fin_clave(a.articulo), public.fin_clave(a.cantidad || ' * ' || a.articulo))
      order by 3 desc, p.vigente_desde desc limit 1
    ) c on true
    group by 1, 2
  )
  select g.guia, g.fecha_local, g.estado_u, g.venta, coalesce(g.recaudo, false), coalesce(nullif(w.costo, 0), k.costo), coalesce(k.empaque, 0),
    case when w.guia is not null and (w.flete <> 0 or w.flete_dev <> 0 or w.fulfillment <> 0 or w.x4 <> 0 or w.indemnizacion <> 0)
      then w.flete + w.flete_dev + w.fulfillment + w.x4 - w.indemnizacion - w.credito_revertido - w.debito_revertido - w.otros end,
    coalesce(w.recaudo, 0)
  from g
  left join k on k.contenido is not distinct from g.contenido and k.fin = (date_trunc('month', g.fecha_local) + interval '1 month - 1 day')::date
  left join public.effi_mv_guia_wallet w on w.cuenta = p_cuenta and w.guia = g.guia;
$$;
revoke all on function public.fin_guias_costo(text, date, date) from public, anon, authenticated;

-- Lo que va del mes hasta el corte. "Cerrado" = entregadas, devueltas e indemnizadas; "proceso" = las que siguen abiertas,
-- con la tasa de entrega y los cargos promedio de las guías cerradas de los 60 días anteriores al corte.
-- Una devolución no gasta mercancía (vuelve a la bodega), pero sí empaque y cargos.
create function public.fin_resultado(p_cuenta text, p_mes date, p_corte date) returns jsonb
language sql stable security definer set search_path = '' set timezone = 'UTC' as $$
  with cuenta as (
    select a.slug from public.effi_accounts a
    where a.slug = p_cuenta and a.pais = 'CO' and a.tipo = 'tienda' and a.slug = any (public.app_cuentas_visibles('finanzas'))
  ),
  g as (
    select x.*, x.fecha >= date_trunc('month', p_mes)::date and x.fecha < (date_trunc('month', p_mes) + interval '1 month')::date as del_mes
    from cuenta c
    cross join lateral public.fin_guias_costo(c.slug, least(date_trunc('month', p_mes)::date, p_corte - 60), p_corte) x
  ),
  h as (
    select count(*) filter (where estado = 'ENTREGADO')::numeric / nullif(count(*) filter (where estado in ('ENTREGADO', 'DEVOLUCION')), 0) as tasa,
      coalesce(avg(cargos) filter (where estado = 'ENTREGADO'), 0) as cargo_ent, coalesce(avg(cargos) filter (where estado = 'DEVOLUCION'), 0) as cargo_dev
    from g where fecha > p_corte - 60
  ),
  m as (select g.*, estado in ('ENTREGADO', 'DEVOLUCION', 'INDEMNIZACION') as cerrada from g where del_mes)
  select jsonb_build_object(
    'tasa_entrega', h.tasa, 'cargo_entrega', round(h.cargo_ent, 2), 'cargo_devolucion', round(h.cargo_dev, 2),
    'venta_entregada', coalesce(sum(m.venta) filter (where estado = 'ENTREGADO'), 0),
    'costo_producto', coalesce(sum(m.costo) filter (where estado in ('ENTREGADO', 'INDEMNIZACION')), 0),
    'empaque', coalesce(sum(m.empaque) filter (where cerrada), 0),
    'cargos_entregas', coalesce(sum(coalesce(m.cargos, h.cargo_ent)) filter (where estado = 'ENTREGADO'), 0),
    'cargos_devoluciones', coalesce(sum(coalesce(m.cargos, h.cargo_dev)) filter (where estado in ('DEVOLUCION', 'INDEMNIZACION')), 0),
    'cargos_estimados', count(*) filter (where cerrada and m.cargos is null),
    'proceso_guias', count(*) filter (where not cerrada), 'proceso_venta', coalesce(sum(m.venta) filter (where not cerrada), 0),
    'proceso_costo', coalesce(sum(m.costo) filter (where not cerrada), 0), 'proceso_empaque', coalesce(sum(m.empaque) filter (where not cerrada), 0),
    'sin_costo_entregadas', count(*) filter (where estado = 'ENTREGADO' and m.costo is null),
    'sin_costo_proceso', count(*) filter (where not cerrada and m.costo is null))
  from h left join m on true
  where exists (select 1 from cuenta)
  group by h.tasa, h.cargo_ent, h.cargo_dev;
$$;
revoke all on function public.fin_resultado(text, date, date) from public, anon;
grant execute on function public.fin_resultado(text, date, date) to authenticated;

-- Artículos despachados en los 60 días anteriores al fin del mes que no tienen costo, con cifras para llenar el costeo.
create function public.fin_sin_costo(p_cuenta text, p_mes date)
returns table (articulo text, guias bigint, unidades bigint, precio numeric, pct_devolucion numeric, flete numeric, flete_devolucion numeric)
language sql stable security definer set search_path = '' set timezone = 'UTC' as $$
  with r as (select least((date_trunc('month', p_mes) + interval '1 month - 1 day')::date, current_date) as fin),
  g as (
    select x.guia, x.estado, x.venta, x.cargos, v.contenido
    from r
    join public.effi_accounts c on c.slug = p_cuenta and c.pais = 'CO' and c.tipo = 'tienda' and c.slug = any (public.app_cuentas_visibles('finanzas'))
    cross join lateral public.fin_guias_costo(c.slug, r.fin - 60, r.fin) x
    join public.effi_guias v on v.cuenta = c.slug and v.guia = x.guia
  ),
  a as (select g.*, t.cantidad, t.articulo, public.fin_clave(t.articulo) as clave, count(*) over (partition by g.guia) as piezas from g cross join lateral public.fin_articulos(g.contenido) t)
  select max(a.articulo), count(distinct a.guia), sum(a.cantidad),
    round(coalesce(avg(a.venta) filter (where a.piezas = 1 and a.cantidad = 1), sum(a.venta) filter (where a.piezas = 1) / nullif(sum(a.cantidad) filter (where a.piezas = 1), 0))),
    round(count(*) filter (where a.estado = 'DEVOLUCION')::numeric / nullif(count(*) filter (where a.estado in ('ENTREGADO', 'DEVOLUCION')), 0), 4),
    round(avg(a.cargos) filter (where a.estado = 'ENTREGADO')),
    -- Solo lo que se paga de más cuando vuelve: el flete normal ya va en la columna anterior.
    round(greatest(avg(a.cargos) filter (where a.estado = 'DEVOLUCION') - avg(a.cargos) filter (where a.estado = 'ENTREGADO'), 0))
  from a cross join r
  where not exists (
    select 1 from public.fin_productos_costeo p
    where p.cuenta = p_cuenta and p.vigente_desde <= r.fin
      and public.fin_clave(coalesce(nullif(btrim(p.nombre_effi), ''), p.producto)) in (a.clave, public.fin_clave(a.cantidad || ' * ' || a.articulo)))
  group by a.clave order by 2 desc, 1;
$$;
revoke all on function public.fin_sin_costo(text, date) from public, anon;
grant execute on function public.fin_sin_costo(text, date) to authenticated;
