-- Control Financiero: consultas sin timeout, cruce de nombres más flexible y pauta desde Publicidad.

-- Nombre comparable: sin mayúsculas, tildes ni espacios ("Crema x 15 ML" = "CREMA X 15ML") y sin el punto con que Effi
-- cierra cada artículo.
create or replace function public.fin_clave(p text) returns text
language sql immutable set search_path = '' as $$
  select btrim(regexp_replace(lower(normalize(p, NFD)), '[\s\u00a0\u0300-\u036f]+', '', 'g'), '.')
$$;

-- Igual que antes, pero cada texto se interpreta una sola vez. Antes el planificador podía repetir el cruce con el costeo
-- por cada guía (miles de veces) cuando calculaba mal las filas; materialized lo impide.
drop function public.fin_guias_costo(text, date, date);
create function public.fin_guias_costo(p_cuenta text, p_desde date, p_hasta date)
returns table (guia text, fecha date, estado text, venta numeric, contraentrega boolean, costo numeric, empaque numeric, cargos numeric, recaudado numeric, contenido text)
language sql stable security invoker set search_path = '' set timezone = 'UTC' set jit = off as $$
  with g as materialized (
    select v.guia, v.fecha_local, v.estado_u, v.recaudo, v.contenido, coalesce(nullif(v.valor_recaudo, 0), v.valor_declarado, 0) as venta,
      (date_trunc('month', v.fecha_local) + interval '1 month - 1 day')::date as fin
    from public.v_guias v
    where v.cuenta = p_cuenta
      and v.fecha_trans >= p_desde::timestamptz - interval '1 day' and v.fecha_trans < p_hasta::timestamptz + interval '2 days'
      and v.fecha_local between p_desde and p_hasta
      and not v.anulada and v.estado_u not in ('EXCLUIDA', 'CANCELADA')
  ),
  precios as materialized (
    select public.fin_clave(coalesce(nullif(btrim(p.nombre_effi), ''), p.producto)) as clave, p.costo, p.empaque, p.vigente_desde
    from public.fin_productos_costeo p where p.cuenta = p_cuenta
  ),
  articulos as materialized (
    select t.contenido, a.cantidad, public.fin_clave(a.articulo) as clave, public.fin_clave(a.cantidad || ' * ' || a.articulo) as combo
    from (select distinct g.contenido from g) t cross join lateral public.fin_articulos(t.contenido) a
  ),
  -- Costo de cada contenido distinto en cada mes: son pocos.
  k as materialized (
    select t.contenido, t.fin,
      case when count(*) = count(c.costo) then sum(c.costo * case when c.es_combo then 1 else a.cantidad end) end as costo, max(c.empaque) as empaque
    from (select distinct g.contenido, g.fin from g) t
    join articulos a on a.contenido = t.contenido
    left join lateral (
      select p.costo, p.empaque, p.clave = a.combo as es_combo
      from precios p where p.vigente_desde <= t.fin and p.clave in (a.clave, a.combo)
      order by 3 desc, p.vigente_desde desc limit 1
    ) c on true
    group by 1, 2
  )
  select g.guia, g.fecha_local, g.estado_u, g.venta, coalesce(g.recaudo, false), coalesce(nullif(w.costo, 0), k.costo), coalesce(k.empaque, 0),
    case when w.guia is not null and (w.flete <> 0 or w.flete_dev <> 0 or w.fulfillment <> 0 or w.x4 <> 0 or w.indemnizacion <> 0)
      then w.flete + w.flete_dev + w.fulfillment + w.x4 - w.indemnizacion - w.credito_revertido - w.debito_revertido - w.otros end,
    coalesce(w.recaudo, 0), g.contenido
  from g
  left join k on k.contenido = g.contenido and k.fin = g.fin
  left join public.effi_mv_guia_wallet w on w.cuenta = p_cuenta and w.guia = g.guia;
$$;
revoke all on function public.fin_guias_costo(text, date, date) from public, anon, authenticated;

create or replace function public.fin_sin_costo(p_cuenta text, p_mes date)
returns table (articulo text, guias bigint, unidades bigint, precio numeric, pct_devolucion numeric, flete numeric, flete_devolucion numeric)
language sql stable security definer set search_path = '' set timezone = 'UTC' set jit = off as $$
  with r as materialized (select least((date_trunc('month', p_mes) + interval '1 month - 1 day')::date, current_date) as fin),
  g as materialized (
    select x.*
    from r
    join public.effi_accounts c on c.slug = p_cuenta and c.pais = 'CO' and c.tipo = 'tienda' and c.slug = any (public.app_cuentas_visibles('finanzas'))
    cross join lateral public.fin_guias_costo(c.slug, r.fin - 60, r.fin) x
  ),
  precios as materialized (
    select distinct public.fin_clave(coalesce(nullif(btrim(p.nombre_effi), ''), p.producto)) as clave
    from public.fin_productos_costeo p cross join r where p.cuenta = p_cuenta and p.vigente_desde <= r.fin
  ),
  textos as materialized (
    select t.contenido, a.cantidad, a.articulo, public.fin_clave(a.articulo) as clave, public.fin_clave(a.cantidad || ' * ' || a.articulo) as combo,
      count(*) over (partition by t.contenido) as piezas
    from (select distinct g.contenido from g) t cross join lateral public.fin_articulos(t.contenido) a
  ),
  faltan as materialized (select t.* from textos t where not exists (select 1 from precios p where p.clave in (t.clave, t.combo))),
  a as (select g.guia, g.estado, g.venta, g.cargos, f.cantidad, f.articulo, f.clave, f.piezas from g join faltan f on f.contenido = g.contenido)
  select max(a.articulo), count(distinct a.guia), sum(a.cantidad),
    round(coalesce(avg(a.venta) filter (where a.piezas = 1 and a.cantidad = 1), sum(a.venta) filter (where a.piezas = 1) / nullif(sum(a.cantidad) filter (where a.piezas = 1), 0))),
    round(count(*) filter (where a.estado = 'DEVOLUCION')::numeric / nullif(count(*) filter (where a.estado in ('ENTREGADO', 'DEVOLUCION')), 0), 4),
    round(avg(a.cargos) filter (where a.estado = 'ENTREGADO')),
    -- Solo lo que se paga de más cuando vuelve: el flete normal ya va en la columna anterior.
    round(greatest(avg(a.cargos) filter (where a.estado = 'DEVOLUCION') - avg(a.cargos) filter (where a.estado = 'ENTREGADO'), 0))
  from a
  group by a.clave order by 2 desc, 1;
$$;

alter function public.fin_resultado(text, date, date) set jit = off;
alter function public.fin_flujo(text, date) set jit = off;

-- La pauta del día sale de Publicidad (app_publicidad_diaria, la misma fuente de esa pantalla). Si en el control diario se
-- escribió una a mano, esa manda (pauta_manual). Un día sin gasto dentro de lo cargado es 0; fuera de lo cargado, vacío.
drop function public.fin_diario(text[], date);
create function public.fin_diario(p_cuentas text[], p_mes date)
returns table (
  cuenta text, fecha date, venta_bruta numeric, pedidos_brutos integer, pauta numeric, notas text,
  despachadas bigint, venta_despachada numeric, entregadas bigint, venta_entregada numeric,
  devueltas bigint, venta_devuelta numeric, en_proceso bigint, venta_en_proceso numeric,
  generadas bigint, en_transito bigint, en_oficina bigint, con_novedad bigint, indemnizadas bigint, recaudo numeric,
  pauta_manual boolean
)
language sql stable security definer set search_path = '' set timezone = 'UTC' as $$
  with rango as (
    select date_trunc('month', p_mes)::date as ini, (date_trunc('month', p_mes) + interval '1 month - 1 day')::date as fin
  ),
  c as (
    select a.slug, a.tz_offset_min from public.effi_accounts a
    where a.pais = 'CO' and a.tipo = 'tienda' and a.activa
      and a.slug = any (public.app_cuentas_visibles('finanzas'))
      and (p_cuentas is null or a.slug = any (p_cuentas))
  ),
  dias as (
    select c.slug, d::date as fecha from c cross join rango r cross join lateral generate_series(r.ini, r.fin, interval '1 day') d
  ),
  g as (
    select v.cuenta, v.fecha_local as fecha, v.estado_u, coalesce(nullif(v.valor_recaudo, 0), v.valor_declarado, 0) as venta
    from public.v_guias v cross join rango r
    where v.cuenta in (select slug from c)
      and v.fecha_trans >= r.ini::timestamptz - interval '1 day' and v.fecha_trans < r.fin::timestamptz + interval '2 days'
      and v.fecha_local between r.ini and r.fin
      and not v.anulada and v.estado_u not in ('EXCLUIDA', 'CANCELADA')
  ),
  gd as (
    select g.cuenta, g.fecha, count(*) as n, sum(venta) as v,
      count(*) filter (where estado_u = 'ENTREGADO') as ent, sum(venta) filter (where estado_u = 'ENTREGADO') as v_ent,
      count(*) filter (where estado_u = 'DEVOLUCION') as dev, sum(venta) filter (where estado_u = 'DEVOLUCION') as v_dev,
      count(*) filter (where estado_u in ('PENDIENTE', 'EN_TRANSITO', 'EN_OFICINA', 'NOVEDAD')) as pro,
      sum(venta) filter (where estado_u in ('PENDIENTE', 'EN_TRANSITO', 'EN_OFICINA', 'NOVEDAD')) as v_pro,
      count(*) filter (where estado_u = 'PENDIENTE') as gen, count(*) filter (where estado_u = 'EN_TRANSITO') as tra,
      count(*) filter (where estado_u = 'EN_OFICINA') as ofi, count(*) filter (where estado_u = 'NOVEDAD') as nov,
      count(*) filter (where estado_u = 'INDEMNIZACION') as ind
    from g group by 1, 2
  ),
  w as (
    select m.cuenta, (m.fecha_trans + make_interval(mins => c.tz_offset_min))::date as fecha, sum(m.valor) as recaudo
    from public.effi_wallet m join c on c.slug = m.cuenta cross join rango r
    where m.t_movimiento = 1 and m.vigente is not false
      and m.fecha_trans >= r.ini::timestamptz - interval '1 day' and m.fecha_trans < r.fin::timestamptz + interval '2 days'
    group by 1, 2
  ),
  pub as (
    select p.cuenta, p.fecha, sum(p.monto_cop) as total
    from public.app_publicidad_diaria p join c on c.slug = p.cuenta cross join rango r
    where p.fecha between r.ini and r.fin group by 1, 2
  ),
  cargado as (select p.cuenta, min(p.fecha) as desde, max(p.fecha) as hasta from public.app_publicidad_diaria p join c on c.slug = p.cuenta group by 1)
  select d.slug, d.fecha, x.venta_bruta_cop, x.pedidos_brutos,
    coalesce(x.pauta_cop, pub.total, case when d.fecha between cargado.desde and cargado.hasta then 0 end), x.notas,
    coalesce(gd.n, 0), coalesce(gd.v, 0), coalesce(gd.ent, 0), coalesce(gd.v_ent, 0), coalesce(gd.dev, 0), coalesce(gd.v_dev, 0),
    coalesce(gd.pro, 0), coalesce(gd.v_pro, 0), coalesce(gd.gen, 0), coalesce(gd.tra, 0), coalesce(gd.ofi, 0), coalesce(gd.nov, 0),
    coalesce(gd.ind, 0), coalesce(w.recaudo, 0), x.pauta_cop is not null
  from dias d
  left join public.fin_control_diario x on x.cuenta = d.slug and x.fecha = d.fecha
  left join gd on gd.cuenta = d.slug and gd.fecha = d.fecha
  left join w on w.cuenta = d.slug and w.fecha = d.fecha
  left join pub on pub.cuenta = d.slug and pub.fecha = d.fecha
  left join cargado on cargado.cuenta = d.slug
  order by d.slug, d.fecha;
$$;
revoke all on function public.fin_diario(text[], date) from public, anon;
grant execute on function public.fin_diario(text[], date) to authenticated;
