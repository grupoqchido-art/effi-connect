-- 📦 Creación de guías (Colombia), fase 1: corte en SIMULACIÓN. La Edge Function guias-corte lee las remisiones
-- vigentes sin guía, revisa dirección, ciudad y transportadora, y guarda aquí qué saldría y qué se retiene con su
-- motivo. No crea ni anula nada en Effi.

create table public.guias_cortes (
  id        bigserial primary key,
  cuenta    text not null references public.effi_accounts(slug) on delete cascade,
  creado_en timestamptz not null default now(),
  modo      text not null default 'simulacion' check (modo in ('simulacion')),
  origen    text not null default 'programado' check (origen in ('programado', 'manual')),
  resumen   jsonb not null default '{}'::jsonb,
  filas     jsonb not null default '[]'::jsonb,
  error     text
);
create index guias_cortes_cuenta_idx on public.guias_cortes (cuenta, creado_en desc);
-- Sin políticas: solo se lee y escribe por las funciones de abajo.
alter table public.guias_cortes enable row level security;

-- La función guarda cada corte (solo service_role). Se conservan 30 días.
create function public.guias_guardar_corte(p_cuenta text, p_origen text, p_resumen jsonb, p_filas jsonb, p_error text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare v bigint;
begin
  insert into public.guias_cortes (cuenta, origen, resumen, filas, error)
  values (p_cuenta, coalesce(p_origen, 'programado'), coalesce(p_resumen, '{}'::jsonb), coalesce(p_filas, '[]'::jsonb), p_error)
  returning id into v;
  delete from public.guias_cortes where cuenta = p_cuenta and creado_en < now() - interval '30 days';
  return v;
end $$;
revoke all on function public.guias_guardar_corte(text, text, jsonb, jsonb, text) from public, anon, authenticated;
grant execute on function public.guias_guardar_corte(text, text, jsonb, jsonb, text) to service_role;

-- Lo que ve la pantalla: el último corte de la cuenta y la lista de los anteriores (sin sus filas).
create function public.guias_ultimo_corte(p_cuenta text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when not (p_cuenta = any (public.app_cuentas_visibles('automatizacion'))) then null else jsonb_build_object(
    'ultimo', (select to_jsonb(c) from public.guias_cortes c where c.cuenta = p_cuenta order by c.creado_en desc limit 1),
    'anteriores', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'creado_en', c.creado_en, 'origen', c.origen,
        'resumen', c.resumen, 'error', c.error) order by c.creado_en desc)
      from (select * from public.guias_cortes c where c.cuenta = p_cuenta order by c.creado_en desc limit 12 offset 1) c), '[]'::jsonb)
  ) end;
$$;
revoke all on function public.guias_ultimo_corte(text) from public, anon;
grant execute on function public.guias_ultimo_corte(text) to authenticated;

-- ▶ "Simular corte ahora" (solo el dueño). Solo lee de Effi.
create function public.guias_simular_ahora(p_cuenta text) returns text
language plpgsql security definer set search_path = '' as $$
begin
  if not public.app_es_owner() then raise exception 'Solo el dueño puede correr el corte'; end if;
  if p_cuenta !~ '_CO$' then raise exception 'El corte de guías es solo para cuentas de Colombia'; end if;
  if public.effi_functions_url() is null then raise exception 'Falta la dirección de las funciones en Configuración'; end if;
  perform net.http_post(
    url := public.effi_functions_url() || 'guias-corte?origen=manual&cuenta=' || p_cuenta,
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-sync-token', (select decrypted_secret from vault.decrypted_secrets where name = 'effi_sync_token')),
    body := '{}'::jsonb, timeout_milliseconds := 10000);
  return 'iniciado';
end $$;
revoke all on function public.guias_simular_ahora(text) from public, anon;
grant execute on function public.guias_simular_ahora(text) to authenticated;

-- Cortes programados: lunes a sábado 7:00, 10:30, 13:00 y 15:00 hora de Colombia (UTC−5), en cada cuenta de
-- Colombia activa con API key.
create function public.guias_corte_tick() returns integer
language plpgsql security definer set search_path = '' as $$
declare r record; n integer := 0;
begin
  for r in
    select a.slug from public.effi_accounts a
    join vault.decrypted_secrets s on s.name = 'effi_api_key_' || a.slug
    where a.activa and a.tipo = 'tienda' and a.slug ~ '_CO$'
  loop
    perform net.http_post(
      url := public.effi_functions_url() || 'guias-corte?cuenta=' || r.slug,
      headers := jsonb_build_object('Content-Type', 'application/json',
        'x-sync-token', (select decrypted_secret from vault.decrypted_secrets where name = 'effi_sync_token')),
      body := '{}'::jsonb, timeout_milliseconds := 10000);
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.guias_corte_tick() from public, anon, authenticated;

select cron.schedule('guias-corte-0700', '0 12 * * 1-6', $c$ select public.guias_corte_tick() where public.effi_functions_url() is not null; $c$);
select cron.schedule('guias-corte-1030', '30 15 * * 1-6', $c$ select public.guias_corte_tick() where public.effi_functions_url() is not null; $c$);
select cron.schedule('guias-corte-1300', '0 18 * * 1-6', $c$ select public.guias_corte_tick() where public.effi_functions_url() is not null; $c$);
select cron.schedule('guias-corte-1500', '0 20 * * 1-6', $c$ select public.guias_corte_tick() where public.effi_functions_url() is not null; $c$);
