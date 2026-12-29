-- Control Financiero: costo de las guías con contenido genérico, a partir de su remisión de venta.

-- Artículos de cada remisión de venta (solo artículo y cantidad: nada del cliente). Los trae effi-sync en las tiendas de
-- Colombia. Sin políticas: solo los leen las funciones fin_*.
create table public.effi_remision_detalle (
  cuenta text not null references public.effi_accounts (slug),
  sucursal int not null,
  remision bigint not null,
  linea int not null,
  articulo bigint,
  descripcion text not null default '',
  cantidad numeric not null,
  primary key (cuenta, sucursal, remision, linea)
);
alter table public.effi_remision_detalle enable row level security;

-- Nombre con que Effi escribe cada artículo en las guías. Sale de las guías con un solo artículo cuya remisión lleva solo ese
-- artículo y la misma cantidad. Se guarda aparte porque calcularlo en cada consulta sería lento.
create table public.effi_articulo_nombres (
  cuenta text not null references public.effi_accounts (slug),
  articulo bigint not null,
  nombre text not null,
  veces bigint not null,
  primary key (cuenta, articulo, nombre)
);
alter table public.effi_articulo_nombres enable row level security;

create function public.effi_refrescar_articulo_nombres() returns void
language plpgsql security definer set search_path = '' set enable_nestloop = off as $$
begin
  with unicas as materialized (
    select d.cuenta, d.sucursal, d.remision, min(d.articulo) as articulo, min(d.cantidad) as cantidad
    from public.effi_remision_detalle d group by 1, 2, 3 having count(*) = 1
  )
  insert into public.effi_articulo_nombres as a (cuenta, articulo, nombre, veces)
  select u.cuenta, u.articulo, substring(v.contenido from '^\s*\d+\s*\*\s*(.*?)[\s.]*$'), count(*)
  from unicas u
  join public.effi_guias v on v.cuenta = u.cuenta and v.id_ref = u.remision and v.sucursal_ref = u.sucursal
  where v.t_trans_ref = 4 and u.articulo is not null and v.contenido ~ '^\s*\d+\s*\*\s*\S' and v.contenido !~ '\.\s+\d+\s*\*'
    and substring(v.contenido from '^\s*(\d+)')::numeric = u.cantidad
  group by 1, 2, 3
  on conflict (cuenta, articulo, nombre) do update set veces = excluded.veces where a.veces <> excluded.veces;
end $$;
revoke all on function public.effi_refrescar_articulo_nombres() from public, anon, authenticated;

-- Reemplaza el detalle de las remisiones recibidas, porque una remisión se puede modificar.
create function public.effi_upsert_remisiones(p_cuenta text, p_rows jsonb) returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  -- Sin este campo no hay nada que guardar: el error queda a la vista en effi_sync_state.
  if not exists (select 1 from jsonb_array_elements(p_rows) r where jsonb_typeof(r -> 'lista_detalles') = 'array') then
    raise exception 'Effi no envió los artículos de las remisiones (lista_detalles)';
  end if;
  delete from public.effi_remision_detalle d using jsonb_array_elements(p_rows) r
  where d.cuenta = p_cuenta and d.sucursal = (r ->> 'sucursal')::int and d.remision = (r ->> 'id')::bigint
    and jsonb_typeof(r -> 'lista_detalles') = 'array';
  insert into public.effi_remision_detalle (cuenta, sucursal, remision, linea, articulo, descripcion, cantidad)
  select p_cuenta, (r ->> 'sucursal')::int, (r ->> 'id')::bigint, x.linea, nullif(x.d ->> 'articulo', '')::bigint,
    btrim(coalesce(x.d ->> 'descripcion', '')), (x.d ->> 'cantidad')::numeric
  from jsonb_array_elements(p_rows) r
  cross join lateral jsonb_array_elements(case when jsonb_typeof(r -> 'lista_detalles') = 'array' then r -> 'lista_detalles' else '[]' end) with ordinality x(d, linea)
  where (x.d ->> 'cantidad')::numeric > 0
  on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.effi_upsert_remisiones(text, jsonb) from public, anon, authenticated;
grant execute on function public.effi_upsert_remisiones(text, jsonb) to service_role;

do $$
declare
  def text := pg_get_functiondef('public.effi_ingest(text, text, jsonb)'::regprocedure);
  buscar constant text := 'elsif p_recurso = ''wallet'' then';
  nuevo text;
begin
  nuevo := replace(def, buscar, 'elsif p_recurso = ''remisiones'' then
    n := public.effi_upsert_remisiones(p_cuenta, v_rows);
  ' || buscar);
  if nuevo = def then raise exception 'No encontré dónde guardar las remisiones en effi_ingest'; end if;
  execute nuevo;
end $$;

-- Remisiones por la cola de effi-sync: la primera vez 100 días; después, una relectura diaria de 15 por si las modifican.
create function public.effi_releer_remisiones() returns integer
language sql security definer set search_path = '' as $$
  with c as (
    select a.slug, now() - make_interval(days => case when u.ultima is null then 100 else 15 end) as desde
    from public.effi_accounts a
    left join lateral (select max(j.creado_en) as ultima from public.effi_sync_jobs j where j.cuenta = a.slug and j.recurso = 'remisiones' and j.estado = 'listo') u on true
    where a.activa and a.pais = 'CO' and a.tipo = 'tienda' and (u.ultima is null or u.ultima < now() - interval '1 day')
      and not exists (select 1 from public.effi_sync_jobs j where j.cuenta = a.slug and j.recurso = 'remisiones' and j.estado = 'pendiente')
  ), i as (
    insert into public.effi_sync_jobs (cuenta, recurso, desde_utc, hasta_utc, avance_utc)
    select slug, 'remisiones', desde, now(), desde from c returning 1)
  select count(*)::int from i;
$$;
revoke all on function public.effi_releer_remisiones() from public, anon, authenticated;
select cron.schedule('effi-releer-remisiones', '*/10 * * * *', $c$ select public.effi_releer_remisiones(); select public.effi_refrescar_articulo_nombres(); $c$);

-- Orden del costo: wallet, nombre en el contenido y, si no alcanza, los artículos de la remisión vinculada.
create or replace function public.fin_guias_costo(p_cuenta text, p_desde date, p_hasta date)
returns table (guia text, fecha date, estado text, venta numeric, contraentrega boolean, costo numeric, empaque numeric, cargos numeric, recaudado numeric, contenido text)
language sql stable security invoker set search_path = '' set timezone = 'UTC' set jit = off as $$
  with g as materialized (
    select v.guia, v.fecha_local, v.estado_u, v.recaudo, v.contenido, case when v.t_trans_ref = 4 then v.sucursal_ref end as rem_sucursal, case when v.t_trans_ref = 4 then v.id_ref end as rem_id, coalesce(nullif(v.valor_recaudo, 0), v.valor_declarado, 0) as venta,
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
  ),
  -- Guías que por su contenido no se pueden costear y nacieron de una remisión de venta: mandan los artículos de esa remisión.
  sueltas as materialized (
    select distinct g.rem_sucursal, g.rem_id, g.fin
    from g
    left join k on k.contenido = g.contenido and k.fin = g.fin
    left join public.effi_mv_guia_wallet w on w.cuenta = p_cuenta and w.guia = g.guia
    where g.rem_id is not null and k.costo is null and coalesce(w.costo, 0) = 0
  ),
  lineas as materialized (
    select s.rem_sucursal, s.rem_id, s.fin, d.linea, d.articulo, d.descripcion, d.cantidad
    from sueltas s join public.effi_remision_detalle d on d.cuenta = p_cuenta and d.sucursal = s.rem_sucursal and d.remision = s.rem_id
  ),
  -- La remisión puede llevar el nombre de la tienda en línea y no el del catálogo: por eso también se prueba con los
  -- nombres del mismo artículo en las guías.
  nombres as materialized (
    select distinct l.articulo, l.descripcion as nombre, 1 as propio, 0::bigint as veces from lineas l where l.descripcion <> ''
    union all
    select n.articulo, n.nombre, 0, n.veces from public.effi_articulo_nombres n where n.cuenta = p_cuenta
  ),
  claves as materialized (
    select l.articulo, l.descripcion, l.cantidad, n.nombre, n.propio, n.veces, public.fin_clave(n.nombre) as clave,
      public.fin_clave(trim_scale(l.cantidad) || ' * ' || n.nombre) as combo
    from (select distinct articulo, descripcion, cantidad from lineas) l
    join nombres n on (n.propio = 0 and n.articulo = l.articulo) or (n.propio = 1 and n.nombre = l.descripcion and n.articulo is not distinct from l.articulo)
  ),
  rem as materialized (
    select l.rem_sucursal, l.rem_id, l.fin,
      case when count(*) = count(c.costo) then sum(c.costo * case when c.es_combo then 1 else l.cantidad end) end as costo, max(c.empaque) as empaque,
      string_agg(round(l.cantidad) || ' * ' || coalesce(c.nombre, l.descripcion) || '. ', '' order by l.linea) as contenido
    from lineas l
    left join lateral (
      select p.costo, p.empaque, p.clave = q.combo as es_combo, q.nombre
      from claves q left join precios p on p.vigente_desde <= l.fin and p.clave in (q.clave, q.combo)
      where q.articulo is not distinct from l.articulo and q.descripcion = l.descripcion and q.cantidad = l.cantidad
      -- Sin costo, se muestra el nombre del catálogo.
      order by p.costo is null, 3 desc nulls last, (q.propio = 1) = (p.costo is not null) desc, q.veces desc, p.vigente_desde desc limit 1
    ) c on true
    group by 1, 2, 3
  )
  select g.guia, g.fecha_local, g.estado_u, g.venta, coalesce(g.recaudo, false), coalesce(nullif(w.costo, 0), k.costo, rem.costo),
    coalesce(case when k.costo is null and rem.costo is not null then rem.empaque else k.empaque end, 0),
    case when w.guia is not null and (w.flete <> 0 or w.flete_dev <> 0 or w.fulfillment <> 0 or w.x4 <> 0 or w.indemnizacion <> 0)
      then w.flete + w.flete_dev + w.fulfillment + w.x4 - w.indemnizacion - w.credito_revertido - w.debito_revertido - w.otros end,
    coalesce(w.recaudo, 0),
    -- Con un texto libre, lo que falta por costear se nombra con los artículos de la remisión.
    case when k.costo is null and rem.contenido is not null and coalesce(g.contenido, '') !~ '^\s*\d+\s*\*' then rem.contenido else g.contenido end
  from g
  left join k on k.contenido = g.contenido and k.fin = g.fin
  left join rem on rem.rem_sucursal = g.rem_sucursal and rem.rem_id = g.rem_id and rem.fin = g.fin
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
    from (select distinct g.contenido from g where g.costo is null) t cross join lateral public.fin_articulos(t.contenido) a
  ),
  faltan as materialized (select t.* from textos t where not exists (select 1 from precios p where p.clave in (t.clave, t.combo))),
  a as (select g.guia, g.estado, g.venta, g.cargos, f.cantidad, f.articulo, f.clave, f.piezas from g join faltan f on f.contenido = g.contenido where g.costo is null)
  select max(a.articulo), count(distinct a.guia), sum(a.cantidad),
    round(coalesce(avg(a.venta) filter (where a.piezas = 1 and a.cantidad = 1), sum(a.venta) filter (where a.piezas = 1) / nullif(sum(a.cantidad) filter (where a.piezas = 1), 0))),
    round(count(*) filter (where a.estado = 'DEVOLUCION')::numeric / nullif(count(*) filter (where a.estado in ('ENTREGADO', 'DEVOLUCION')), 0), 4),
    round(avg(a.cargos) filter (where a.estado = 'ENTREGADO')),
    -- Solo lo que se paga de más cuando vuelve: el flete normal ya va en la columna anterior.
    round(greatest(avg(a.cargos) filter (where a.estado = 'DEVOLUCION') - avg(a.cargos) filter (where a.estado = 'ENTREGADO'), 0))
  from a
  group by a.clave order by 2 desc, 1;
$$;
