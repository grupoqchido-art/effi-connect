-- 📤 Carga por archivo de la venta bruta diaria (Control Financiero, solo Colombia).

alter table public.app_cargas drop constraint app_cargas_tipo_check;
alter table public.app_cargas add constraint app_cargas_tipo_check check (tipo in ('meta_bm', 'venta_bruta_diaria'));

create or replace function public.app_cargar(p_tipo text, p_cuenta text, p_archivo text, p_filas jsonb, p_carga bigint default null, p_resumen jsonb default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_carga bigint := p_carga;
  v_n integer := jsonb_array_length(p_filas);
  v_omitidas integer := 0;
begin
  if not public.app_es_owner() then
    raise exception 'Solo el dueño puede cargar archivos';
  end if;
  if p_tipo = 'venta_bruta_diaria' and (p_cuenta is null or p_cuenta <> all (public.fin_cuentas_editables())) then
    raise exception 'Elige una tienda de Colombia para la venta bruta diaria';
  end if;
  if v_carga is null then
    insert into public.app_cargas (tipo, cuenta, archivo, resumen) values (p_tipo, p_cuenta, p_archivo, p_resumen) returning id into v_carga;
  end if;

  if p_tipo = 'meta_bm' then
    -- El país del CSV (país de entrega del anuncio) decide la tienda. Lo que no tenga tienda se omite y se informa.
    drop table if exists pg_temp._meta;
    create temp table _meta on commit drop as
    select a.slug as cuenta, r.fecha, r.cuenta_ads, r.campana, sum(r.monto_cop) as monto_cop
    from jsonb_to_recordset(p_filas) as r(pais text, fecha date, cuenta_ads text, campana text, monto_cop numeric)
    join public.effi_accounts a on a.pais = r.pais and a.tipo = 'tienda'
    group by 1, 2, 3, 4;
    v_omitidas := v_n - (select count(*) from jsonb_to_recordset(p_filas) as r(pais text) join public.effi_accounts a on a.pais = r.pais and a.tipo = 'tienda');

    insert into public.app_publicidad_campanas as c (cuenta, fecha, cuenta_ads, campana, monto_cop, carga_id)
    select cuenta, fecha, cuenta_ads, campana, monto_cop, v_carga from pg_temp._meta
    on conflict (cuenta, fecha, cuenta_ads, campana) do update set monto_cop = excluded.monto_cop, carga_id = excluded.carga_id, actualizado_en = now();

    -- El total diario por cuenta publicitaria se rehace con todas sus campañas.
    delete from public.app_publicidad_diaria d
    using (select distinct cuenta, fecha, cuenta_ads from pg_temp._meta) t
    where d.cuenta = t.cuenta and d.fecha = t.fecha and d.cuenta_ads = t.cuenta_ads;
    insert into public.app_publicidad_diaria (cuenta, fecha, cuenta_ads, monto_cop)
    select c.cuenta, c.fecha, c.cuenta_ads, sum(c.monto_cop)
    from public.app_publicidad_campanas c
    join (select distinct cuenta, fecha, cuenta_ads from pg_temp._meta) t using (cuenta, fecha, cuenta_ads)
    group by 1, 2, 3;
  elsif p_tipo = 'venta_bruta_diaria' then
    -- Solo toca lo que trae el archivo: la pauta del día no se menciona y una celda vacía conserva lo guardado.
    insert into public.fin_control_diario as c (cuenta, fecha, pedidos_brutos, venta_bruta_cop, notas)
    select p_cuenta, r.fecha, r.pedidos_brutos, r.venta_bruta_cop, nullif(btrim(r.notas), '')
    from jsonb_to_recordset(p_filas) as r(fecha date, pedidos_brutos integer, venta_bruta_cop numeric, notas text)
    on conflict (cuenta, fecha) do update set
      pedidos_brutos = coalesce(excluded.pedidos_brutos, c.pedidos_brutos),
      venta_bruta_cop = coalesce(excluded.venta_bruta_cop, c.venta_bruta_cop),
      notas = coalesce(excluded.notas, c.notas);
  else
    raise exception 'Tipo de carga desconocido: %', p_tipo;
  end if;

  update public.app_cargas set filas = filas + v_n - v_omitidas where id = v_carga;
  return jsonb_build_object('carga', v_carga, 'filas', v_n - v_omitidas, 'omitidas', v_omitidas);
end $$;

-- Qué hay cargado: suma la venta bruta (la de archivo y la digitada en el panel viven en la misma tabla).
create or replace function public.app_estado_cargas()
returns table (cuenta text, fuente text, filas bigint, desde date, hasta date)
language sql stable security definer set search_path = '' as $$
  select * from (
    select cuenta, 'Meta · por campaña' as fuente, count(*), min(fecha), max(fecha) from public.app_publicidad_campanas group by 1
    union all select cuenta, 'Meta · por día y cuenta', count(*), min(fecha), max(fecha) from public.app_publicidad_diaria group by 1
    union all select cuenta, 'Venta bruta diaria', count(*), min(fecha), max(fecha) from public.fin_control_diario where venta_bruta_cop is not null group by 1
  ) x
  where public.app_es_owner()
  order by 1, 2;
$$;
