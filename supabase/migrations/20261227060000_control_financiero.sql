-- Control Financiero (solo Colombia, COP): metas, umbrales, control diario, gastos y costeo por producto.
--
-- Todas las tablas nacen vacías: metas, umbrales, costos y gastos se escriben desde el panel. Los porcentajes se guardan
-- como fracción (0.85 = 85 %) y los meses como su primer día. Reglas de cálculo: docs/reglas-negocio.md §8.
-- La pauta es la que se digita en fin_control_diario; este módulo no lee las tablas de publicidad de Meta.
--
-- Permisos: lee quien tenga el módulo "finanzas" en la cuenta (dueño y socios siempre); escriben solo dueño y socios.

-- Cuentas que el usuario puede editar en este módulo: tiendas de Colombia de su sociedad.
create function public.fin_cuentas_editables() returns text[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array(
    select a.slug from public.effi_accounts a
    where a.pais = 'CO' and a.tipo = 'tienda' and a.slug = any (public.app_cuentas_visibles('finanzas'))
      and exists (select 1 from public.app_usuarios u
                  where u.user_id = (select auth.uid()) and u.activo and u.rol in ('owner', 'socio'))
  ), array[]::text[]);
$$;
revoke all on function public.fin_cuentas_editables() from public, anon;
grant execute on function public.fin_cuentas_editables() to authenticated, service_role;

create table public.fin_metas_mensuales (
  cuenta text not null references public.effi_accounts (slug) on update cascade,
  mes date not null check (extract(day from mes) = 1),
  meta_venta_bruta numeric check (meta_venta_bruta >= 0),
  pct_despacho numeric check (pct_despacho between 0 and 1),
  pct_entrega numeric check (pct_entrega between 0 and 1),
  pct_pauta numeric check (pct_pauta between 0 and 1),
  canal_pauta text check (canal_pauta in ('web', 'mensajes', 'mixto')),
  pct_margen_bruto numeric check (pct_margen_bruto between 0 and 1),
  pct_margen_neto numeric check (pct_margen_neto between 0 and 1),
  gastos_fijos_presupuestados numeric check (gastos_fijos_presupuestados >= 0),
  actualizado_en timestamptz not null default now(),
  actualizado_por uuid,
  primary key (cuenta, mes)
);
comment on column public.fin_metas_mensuales.pct_entrega is 'Objetivo de entrega sobre lo despachado.';
comment on column public.fin_metas_mensuales.gastos_fijos_presupuestados is 'Vacío = se usa la suma de fin_gastos_mensuales del mes.';

create table public.fin_umbrales (
  cuenta text not null references public.effi_accounts (slug) on update cascade,
  indicador text not null check (indicador in ('despacho', 'entrega', 'devolucion', 'pauta_web', 'pauta_mensajes', 'pauta_mixto',
    'margen_bruto', 'gastos_fijos', 'reserva_caja')),
  sentido text not null check (sentido in ('mayor', 'menor')),
  verde numeric not null check (verde >= 0),
  amarillo numeric not null check (amarillo >= 0),
  actualizado_en timestamptz not null default now(),
  actualizado_por uuid,
  primary key (cuenta, indicador),
  check (case when sentido = 'mayor' then verde >= amarillo else verde <= amarillo end)
);
comment on table public.fin_umbrales is
  'Semáforos. sentido mayor: verde si valor >= verde, amarillo si >= amarillo. sentido menor: verde si valor <= verde, amarillo si <= amarillo. Lo demás, rojo.';

create table public.fin_control_diario (
  cuenta text not null references public.effi_accounts (slug) on update cascade,
  fecha date not null,
  venta_bruta_cop numeric check (venta_bruta_cop >= 0),
  pedidos_brutos integer check (pedidos_brutos >= 0),
  pauta_cop numeric check (pauta_cop >= 0),
  notas text check (length(notas) <= 1000),
  actualizado_en timestamptz not null default now(),
  actualizado_por uuid,
  primary key (cuenta, fecha)
);
comment on table public.fin_control_diario is
  'Lo que se digita del día. Vacío = sin cargar (distinto de 0). Despachado, entregado, devuelto y recaudo salen de Effi (fin_diario).';

create table public.fin_gastos_mensuales (
  id bigint generated always as identity primary key,
  cuenta text not null references public.effi_accounts (slug) on update cascade,
  mes date not null check (extract(day from mes) = 1),
  categoria text not null check (categoria in ('nomina', 'arriendo_bodega', 'servicios', 'software_apps', 'honorarios_contabilidad',
    'marketing_fijo', 'financieros_bancarios', 'impuestos', 'operativos', 'administrativos', 'otros')),
  concepto text not null check (length(btrim(concepto)) between 1 and 200),
  monto_cop numeric not null check (monto_cop >= 0),
  estado text not null default 'pendiente' check (estado in ('pendiente', 'pagado')),
  recurrente boolean not null default false,
  notas text check (length(notas) <= 1000),
  actualizado_en timestamptz not null default now(),
  actualizado_por uuid,
  unique (cuenta, mes, categoria, concepto)
);

create table public.fin_productos_costeo (
  id bigint generated always as identity primary key,
  cuenta text not null references public.effi_accounts (slug) on update cascade,
  producto text not null check (length(btrim(producto)) between 1 and 200),
  sku text,
  nombre_effi text,
  precio_venta numeric not null check (precio_venta > 0),
  costo numeric not null check (costo >= 0),
  empaque numeric not null default 0 check (empaque >= 0),
  flete numeric not null default 0 check (flete >= 0),
  flete_devolucion numeric not null default 0 check (flete_devolucion >= 0),
  pct_devolucion numeric not null default 0 check (pct_devolucion between 0 and 1),
  vigente_desde date not null,
  activo boolean not null default true,
  actualizado_en timestamptz not null default now(),
  actualizado_por uuid,
  unique (cuenta, producto, vigente_desde)
);
comment on column public.fin_productos_costeo.nombre_effi is 'Nombre del artículo como aparece en el contenido de la guía de Effi.';
comment on column public.fin_productos_costeo.vigente_desde is 'Un costo nuevo es una fila nueva: los meses anteriores conservan el suyo.';

-- Quién y cuándo tocó cada fila.
create function public.fin_sellar() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.actualizado_en := now();
  new.actualizado_por := auth.uid();
  return new;
end $$;
revoke all on function public.fin_sellar() from public, anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array['fin_metas_mensuales', 'fin_umbrales', 'fin_control_diario', 'fin_gastos_mensuales', 'fin_productos_costeo'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('create trigger %I before insert or update on public.%I for each row execute function public.fin_sellar()', t || '_sellar', t);
    execute format('create policy %I on public.%I for select to authenticated using (cuenta = any ((select public.app_cuentas_visibles(''finanzas''))::text[]))', t || '_leer', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (cuenta = any ((select public.fin_cuentas_editables())::text[]))', t || '_crear', t);
    execute format('create policy %I on public.%I for update to authenticated using (cuenta = any ((select public.fin_cuentas_editables())::text[])) with check (cuenta = any ((select public.fin_cuentas_editables())::text[]))', t || '_editar', t);
    execute format('create policy %I on public.%I for delete to authenticated using (cuenta = any ((select public.fin_cuentas_editables())::text[]))', t || '_borrar', t);
  end loop;
end $$;

-- "Copiar mes anterior": trae a p_mes los gastos recurrentes del mes previo, en pendiente y sin repetir los que ya estén.
-- Devuelve cuántos copió.
create function public.fin_copiar_gastos(p_cuenta text, p_mes date) returns integer
language plpgsql security invoker set search_path = '' as $$
declare
  v_mes date := date_trunc('month', p_mes)::date;
  n integer;
begin
  if p_mes is null or not coalesce(p_cuenta = any (public.fin_cuentas_editables()), false) then
    raise exception 'Sin permiso para editar los gastos de esta tienda';
  end if;
  insert into public.fin_gastos_mensuales (cuenta, mes, categoria, concepto, monto_cop, recurrente, notas)
  select g.cuenta, v_mes, g.categoria, g.concepto, g.monto_cop, true, g.notas
  from public.fin_gastos_mensuales g
  where g.cuenta = p_cuenta and g.mes = (v_mes - interval '1 month')::date and g.recurrente
  on conflict (cuenta, mes, categoria, concepto) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.fin_copiar_gastos(text, date) from public, anon;
grant execute on function public.fin_copiar_gastos(text, date) to authenticated;

-- Día por día del mes: lo digitado (vacío si no se cargó) junto a lo que dice Effi.
-- Las guías cuentan en el día local en que se crearon, con su estado de hoy; el recaudo, en el día en que entró al wallet.
-- Despachado = guías vigentes sin canceladas; en_proceso = generadas + tránsito + oficina + novedad.
create function public.fin_diario(p_cuentas text[], p_mes date)
returns table (
  cuenta text, fecha date, venta_bruta numeric, pedidos_brutos integer, pauta numeric, notas text,
  despachadas bigint, venta_despachada numeric, entregadas bigint, venta_entregada numeric,
  devueltas bigint, venta_devuelta numeric, en_proceso bigint, venta_en_proceso numeric,
  generadas bigint, en_transito bigint, en_oficina bigint, con_novedad bigint, indemnizadas bigint, recaudo numeric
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
  )
  select d.slug, d.fecha, x.venta_bruta_cop, x.pedidos_brutos, x.pauta_cop, x.notas,
    coalesce(gd.n, 0), coalesce(gd.v, 0), coalesce(gd.ent, 0), coalesce(gd.v_ent, 0), coalesce(gd.dev, 0), coalesce(gd.v_dev, 0),
    coalesce(gd.pro, 0), coalesce(gd.v_pro, 0), coalesce(gd.gen, 0), coalesce(gd.tra, 0), coalesce(gd.ofi, 0), coalesce(gd.nov, 0),
    coalesce(gd.ind, 0), coalesce(w.recaudo, 0)
  from dias d
  left join public.fin_control_diario x on x.cuenta = d.slug and x.fecha = d.fecha
  left join gd on gd.cuenta = d.slug and gd.fecha = d.fecha
  left join w on w.cuenta = d.slug and w.fecha = d.fecha
  order by d.slug, d.fecha;
$$;
revoke all on function public.fin_diario(text[], date) from public, anon;
grant execute on function public.fin_diario(text[], date) to authenticated;

-- Costeo vigente en el mes, por pedido despachado. Los CPA salen de lo que deja un pedido promedio contando devoluciones;
-- el objetivo aparta además los gastos fijos y el margen neto de la meta del mes (null si falta la meta).
create function public.fin_costeo(p_cuenta text, p_mes date)
returns table (
  id bigint, producto text, sku text, nombre_effi text, precio_venta numeric, costo numeric, empaque numeric, flete numeric,
  flete_devolucion numeric, pct_devolucion numeric, vigente_desde date, activo boolean,
  margen_bruto numeric, pct_margen_bruto numeric, cpa_equilibrio numeric, cpa_objetivo numeric
)
language sql stable security invoker set search_path = '' as $$
  with mes as (select date_trunc('month', p_mes)::date as ini, (date_trunc('month', p_mes) + interval '1 month - 1 day')::date as fin),
  meta as (
    -- Parte de cada peso entregado que se va en gastos fijos + margen neto objetivo.
    select coalesce(m.gastos_fijos_presupuestados,
             (select sum(g.monto_cop) from public.fin_gastos_mensuales g where g.cuenta = m.cuenta and g.mes = m.mes))
           / nullif(m.meta_venta_bruta * m.pct_despacho * m.pct_entrega, 0) + m.pct_margen_neto as reserva
    from public.fin_metas_mensuales m, mes where m.cuenta = p_cuenta and m.mes = mes.ini
  ),
  p as (
    select distinct on (x.producto) x.*
    from public.fin_productos_costeo x, mes
    where x.cuenta = p_cuenta and x.vigente_desde <= mes.fin
    order by x.producto, x.vigente_desde desc
  ),
  k as (
    select p.*, p.precio_venta - p.costo - p.empaque - p.flete as mb,
      (1 - p.pct_devolucion) * (p.precio_venta - p.costo) - p.empaque - p.flete - p.pct_devolucion * p.flete_devolucion as eq
    from p
  )
  select k.id, k.producto, k.sku, k.nombre_effi, k.precio_venta, k.costo, k.empaque, k.flete, k.flete_devolucion, k.pct_devolucion,
    k.vigente_desde, k.activo, k.mb, round(k.mb / k.precio_venta, 4), round(k.eq, 2),
    round(k.eq - (1 - k.pct_devolucion) * k.precio_venta * (select reserva from meta), 2)
  from k order by k.activo desc, k.producto;
$$;
revoke all on function public.fin_costeo(text, date) from public, anon;
grant execute on function public.fin_costeo(text, date) to authenticated;
