-- Saneamiento: objetos que el panel consulta y que faltaban en la base.

-- 1. Feed de cambios de estado (pantalla Datos): faltaban el estado global (para los filtros por estado) y si la guía ya
--    fue pagada. "pagada" es un dato de dinero: solo la ve quien tiene el módulo "dinero" o "resumen" en la cuenta
--    (la misma regla de envivo_vivo). Las columnas nuevas van al final para poder reemplazar la vista sin borrarla.
create or replace view public.v_feed_estados with (security_invoker = true) as
select e.cuenta, e.guia, e.fecha_hist_est, e.estado_new, e.estado_new_efficommerce, e.nombre_transportadora_efficommerce,
  g.nombre_ciudad_destinatario, g.nombre_provincia_destinatario, g.valor_recaudo, g.divisa, g.contenido,
  e.est_guia_new_efficommerce,
  coalesce(g.fecha_recaudo is not null
    and e.cuenta = any ((select public.app_cuentas_visibles_en(array['dinero', 'resumen']))::text[]), false) as pagada
from public.effi_guia_estados e
left join public.effi_guias g on g.cuenta = e.cuenta and g.empresa = e.empresa and g.sucursal = e.sucursal and g.id = e.id_guia;

-- 2. Última sincronización correcta de las cuentas que el usuario puede ver (pie del menú). Solo devuelve la fecha:
--    effi_sync_state sigue siendo del dueño. Vale cualquier módulo (null explícito): la fecha no es un dato del negocio.
create function public.app_ultimo_sync() returns timestamptz
language sql stable security definer set search_path = '' as $$
  select max(s.ultimo_ok)
  from public.effi_sync_state s
  join public.effi_accounts a on a.slug = s.cuenta and a.activa
  where s.cuenta = any ((select public.app_cuentas_visibles(null))::text[]);
$$;
revoke all on function public.app_ultimo_sync() from public, anon;
grant execute on function public.app_ultimo_sync() to authenticated;

-- 3. TRM del mes: Global convierte con app_trm_mes, pero el proceso diario solo llenaba app_trm_dia. El promedio del mes
--    se calcula cada vez que entra una tasa diaria. Las filas puestas a mano (automatica = false) no se tocan.
alter table public.app_trm_mes add column automatica boolean not null default false;

create function public.app_trm_mes_recalcular() returns void
language sql security definer set search_path = '' as $$
  insert into public.app_trm_mes as m (mes, usd_cop, gtq_cop, estimada, automatica, actualizado_en)
  select date_trunc('month', d.fecha)::date, round(avg(d.usd_cop), 4), round(avg(d.usd_cop / d.usd_gtq), 4),
    date_trunc('month', d.fecha) >= date_trunc('month', now() at time zone 'America/Bogota'), true, now()
  from public.app_trm_dia d
  where d.usd_cop > 0 and d.usd_gtq > 0
  group by date_trunc('month', d.fecha)
  on conflict (mes) do update
    set usd_cop = excluded.usd_cop, gtq_cop = excluded.gtq_cop, estimada = excluded.estimada, actualizado_en = now()
    where m.automatica;
$$;
revoke all on function public.app_trm_mes_recalcular() from public, anon, authenticated;

create function public.app_trm_dia_al_cambiar() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.app_trm_mes_recalcular();
  return null;
end $$;
revoke all on function public.app_trm_dia_al_cambiar() from public, anon, authenticated;
create trigger app_trm_dia_mes after insert or update on public.app_trm_dia
for each statement execute function public.app_trm_dia_al_cambiar();

select public.app_trm_mes_recalcular();
