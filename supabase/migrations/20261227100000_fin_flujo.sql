-- Control Financiero: saldo en bancos y caja (digitado) y flujo de caja contraentrega.

create table public.fin_saldos (
  cuenta text not null references public.effi_accounts (slug) on update cascade,
  fecha date not null,
  saldo_cop numeric not null,
  notas text,
  actualizado_en timestamptz not null default now(),
  actualizado_por uuid,
  primary key (cuenta, fecha)
);
comment on table public.fin_saldos is 'Dinero en bancos y caja a una fecha, sin contar el wallet. Vale el último.';
alter table public.fin_saldos enable row level security;
revoke all on public.fin_saldos from anon;
create trigger fin_saldos_sellar before insert or update on public.fin_saldos for each row execute function public.fin_sellar();
create policy fin_saldos_leer on public.fin_saldos for select to authenticated using (cuenta = any ((select public.app_cuentas_visibles('finanzas'))::text[]));
create policy fin_saldos_crear on public.fin_saldos for insert to authenticated with check (cuenta = any ((select public.fin_cuentas_editables())::text[]));
create policy fin_saldos_editar on public.fin_saldos for update to authenticated
  using (cuenta = any ((select public.fin_cuentas_editables())::text[])) with check (cuenta = any ((select public.fin_cuentas_editables())::text[]));
create policy fin_saldos_borrar on public.fin_saldos for delete to authenticated using (cuenta = any ((select public.fin_cuentas_editables())::text[]));

-- Lo que entró y salió del wallet en el mes y lo que falta por cobrar hoy.
-- Por cobrar: guías contraentrega de los últimos 90 días que ya se entregaron y no han pagado, y las que siguen en proceso
-- (contadas a la tasa de entrega de 60 días). Cada una se espera a los días que tarda normalmente un pago desde que se crea
-- la guía (mediana de 90 días); lo que ya se pasó de esa fecha cae en la primera ventana.
create function public.fin_flujo(p_cuenta text, p_mes date) returns jsonb
language sql stable security definer set search_path = '' set timezone = 'UTC' as $$
  with c as (
    select a.slug, a.tz_offset_min, a.wallet_base, (now() + make_interval(mins => a.tz_offset_min))::date as hoy,
      date_trunc('month', p_mes)::timestamp - make_interval(mins => a.tz_offset_min) as ini,
      date_trunc('month', p_mes)::timestamp + interval '1 month' - make_interval(mins => a.tz_offset_min) as fin
    from public.effi_accounts a
    where a.slug = p_cuenta and a.pais = 'CO' and a.tipo = 'tienda' and a.slug = any (public.app_cuentas_visibles('finanzas'))
  ),
  mov as (
    select case when w.t_movimiento = 1 then 'recaudo' when w.t_movimiento in (17, 18, 31, 36) then 'retiros' when w.t_movimiento in (40, 41) then 'transferencias'
        when w.t_movimiento in (20, 21) then 'indemnizaciones' when w.t_movimiento in (7, 8, 9, 12, 13, 15) then 'cargos' else 'otros' end as grupo,
      sum(w.valor) as total
    from c join public.effi_wallet w on w.cuenta = c.slug and w.fecha_trans >= c.ini and w.fecha_trans < c.fin and w.vigente is not false
    group by 1
  ),
  g as (select c.hoy, x.* from c cross join lateral public.fin_guias_costo(c.slug, c.hoy - 90, c.hoy) x),
  h as (
    select coalesce(count(*) filter (where estado = 'ENTREGADO')::numeric / nullif(count(*) filter (where estado in ('ENTREGADO', 'DEVOLUCION')), 0), 0) as tasa,
      coalesce(avg(cargos) filter (where estado = 'ENTREGADO'), 0) as cargo_ent, coalesce(avg(cargos) filter (where estado = 'DEVOLUCION'), 0) as cargo_dev
    from g where fecha > hoy - 60
  ),
  pago as (
    select percentile_cont(0.5) within group (order by (w.fecha_trans + make_interval(mins => c.tz_offset_min))::date - g.fecha) as dias
    from c join g on g.recaudado > 0
    join public.effi_wallet w on w.cuenta = c.slug and w.guia_inicial = g.guia and w.t_movimiento = 1 and w.vigente is not false
  ),
  pend as (
    select g.estado = 'ENTREGADO' as entregada, g.venta, case when g.estado = 'ENTREGADO' then 1 else h.tasa end as p,
      case when g.cargos is null then case when g.estado = 'ENTREGADO' then h.cargo_ent else h.tasa * h.cargo_ent + (1 - h.tasa) * h.cargo_dev end else 0 end as cargo,
      g.fecha + coalesce(pago.dias, 0)::int - g.hoy as faltan
    from g cross join h cross join pago
    where g.contraentrega and g.recaudado = 0 and g.estado in ('ENTREGADO', 'PENDIENTE', 'EN_TRANSITO', 'EN_OFICINA', 'NOVEDAD')
  ),
  v as (
    select n.orden, count(p.venta) as guias, coalesce(sum(p.venta) filter (where p.entregada), 0) as entregado,
      coalesce(sum(p.venta * p.p) filter (where not p.entregada), 0) as en_proceso, coalesce(sum(p.cargo), 0) as cargos
    from (values (1, -100000, 7), (2, 8, 15), (3, 16, 30), (4, 31, 100000)) n (orden, desde, hasta)
    left join pend p on p.faltan between n.desde and n.hasta
    group by 1
  )
  select jsonb_build_object(
    'saldo_wallet', c.wallet_base + coalesce((select sum(w.valor) from public.effi_wallet w where w.cuenta = c.slug), 0),
    'mes', coalesce((select jsonb_object_agg(grupo, total) from mov), '{}'::jsonb),
    'dias_pago', (select dias from pago), 'tasa_entrega', (select round(tasa, 4) from h),
    'ventanas', (select jsonb_agg(jsonb_build_object('guias', guias, 'entregado', round(entregado), 'en_proceso', round(en_proceso), 'cargos', round(cargos)) order by orden) from v))
  from c;
$$;
revoke all on function public.fin_flujo(text, date) from public, anon;
grant execute on function public.fin_flujo(text, date) to authenticated;
