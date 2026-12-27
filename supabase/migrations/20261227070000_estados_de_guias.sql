-- El estado de la guía quedaba congelado: effi-sync trae las guías por fecha de CREACIÓN (los últimos minutos), así que
-- cada guía entraba como "Generada" y los cambios posteriores solo llegaban al historial (effi_guia_estados), que no
-- actualizaba la guía. Resultado: devoluciones, novedades y oficina en cero y las anuladas contando como vigentes.
--
--   1. Cada cambio del historial actualiza el estado de su guía.
--   2. Las guías ya guardadas toman su último estado del historial.
--   3. Las guías recientes se releen cada 6 horas: así llegan las anuladas, que no pasan por el historial.

-- Pone en las guías de una cuenta el último estado de su historial (solo guía inicial, no la de devolución).
-- p_ids null = todas.
create function public.effi_aplicar_estados(p_cuenta text, p_ids bigint[] default null) returns integer
language sql security definer set search_path = '' as $$
  with h as (
    select distinct on (e.empresa, e.sucursal, e.id_guia) e.empresa, e.sucursal, e.id_guia, e.fecha_hist_est,
      e.est_guia_new, e.estado_new, e.est_guia_new_efficommerce, e.estado_new_efficommerce
    from public.effi_guia_estados e
    where e.cuenta = p_cuenta and e.guia_inicial_adicional and (p_ids is null or e.id_guia = any (p_ids))
      and e.est_guia_new_efficommerce is not null
    order by e.empresa, e.sucursal, e.id_guia, e.fecha_hist_est desc, e.actualizado_en desc
  ),
  u as (
    update public.effi_guias g set
      est_guia = h.est_guia_new, estado = coalesce(h.estado_new, g.estado),
      est_guia_efficommerce = h.est_guia_new_efficommerce, estado_efficommerce = coalesce(h.estado_new_efficommerce, g.estado_efficommerce),
      -- 4 entregada, 5 devolución, 6 indemnización, 7 cancelada: estados finales.
      fecha_estado_final = case when h.est_guia_new_efficommerce in (4, 5, 6, 7) then
        case when g.est_guia_efficommerce = h.est_guia_new_efficommerce then coalesce(g.fecha_estado_final, h.fecha_hist_est) else h.fecha_hist_est end end,
      actualizado_en = now()
    from h
    where g.cuenta = p_cuenta and g.empresa = h.empresa and g.sucursal = h.sucursal and g.id = h.id_guia
      and (g.est_guia, g.est_guia_efficommerce) is distinct from (h.est_guia_new, h.est_guia_new_efficommerce)
    returning 1
  )
  select count(*)::int from u;
$$;
revoke all on function public.effi_aplicar_estados(text, bigint[]) from public, anon, authenticated;
grant execute on function public.effi_aplicar_estados(text, bigint[]) to service_role;

-- 1. effi_ingest: tras guardar el historial, se actualiza el estado de las guías que llegaron.
do $$
declare
  def text := pg_get_functiondef('public.effi_ingest(text, text, jsonb)'::regprocedure);
  buscar constant text := 'elsif p_recurso like ''novedades%'' then';
  nuevo text;
begin
  nuevo := replace(def, buscar,
    '  perform public.effi_aplicar_estados(p_cuenta, array(select distinct (r ->> ''id_guia'')::bigint from jsonb_array_elements(v_rows) r));
  ' || buscar);
  if nuevo = def then raise exception 'No encontré dónde actualizar el estado en effi_ingest'; end if;
  execute nuevo;
end $$;

-- 2. Lo ya guardado.
select public.effi_aplicar_estados(slug) from public.effi_accounts;

-- 3. Relectura de guías recientes por la cola de cargas de effi-sync; no se encola otra si la anterior sigue pendiente.
create function public.effi_releer_guias(p_dias int default 45) returns integer
language sql security definer set search_path = '' as $$
  with i as (
    insert into public.effi_sync_jobs (cuenta, recurso, desde_utc, hasta_utc, avance_utc)
    select a.slug, 'guias', now() - make_interval(days => p_dias), now(), now() - make_interval(days => p_dias)
    from public.effi_accounts a
    where a.activa and not exists (
      select 1 from public.effi_sync_jobs j where j.cuenta = a.slug and j.recurso = 'guias' and j.estado = 'pendiente')
    returning 1
  )
  select count(*)::int from i;
$$;
revoke all on function public.effi_releer_guias(int) from public, anon, authenticated;

select cron.schedule('effi-releer-guias', '40 */6 * * *', $c$ select public.effi_releer_guias(); $c$);
select public.effi_releer_guias(90);
