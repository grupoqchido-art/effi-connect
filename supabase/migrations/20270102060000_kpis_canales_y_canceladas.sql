-- KPIs del Resumen Gerencial: columnas opcionales de canal en la venta bruta diaria
-- y metas mensuales de ticket promedio y cancelaciones. El formato obligatorio de /cargas no cambia.

alter table public.fin_control_diario
  add column if not exists pedidos_shopify integer check (pedidos_shopify >= 0),
  add column if not exists venta_shopify_cop numeric check (venta_shopify_cop >= 0),
  add column if not exists pedidos_whatsapp_otros integer check (pedidos_whatsapp_otros >= 0),
  add column if not exists venta_whatsapp_otros_cop numeric check (venta_whatsapp_otros_cop >= 0);

comment on column public.fin_control_diario.pedidos_shopify is 'Opcional: pedidos Shopify del día, si el archivo de venta bruta los trae.';
comment on column public.fin_control_diario.venta_shopify_cop is 'Opcional: venta Shopify del día en COP.';
comment on column public.fin_control_diario.pedidos_whatsapp_otros is 'Opcional: pedidos WhatsApp u otros del día.';
comment on column public.fin_control_diario.venta_whatsapp_otros_cop is 'Opcional: venta WhatsApp u otros del día en COP.';

alter table public.fin_metas_mensuales
  add column if not exists meta_ticket_promedio numeric check (meta_ticket_promedio >= 0),
  add column if not exists pct_cancelaciones_max numeric check (pct_cancelaciones_max between 0 and 1);

comment on column public.fin_metas_mensuales.meta_ticket_promedio is 'Meta de ticket promedio del mes, en COP.';
comment on column public.fin_metas_mensuales.pct_cancelaciones_max is 'Máximo de guías canceladas o anuladas sobre la venta bruta.';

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

    delete from public.app_publicidad_diaria d
    using (select distinct cuenta, fecha, cuenta_ads from pg_temp._meta) t
    where d.cuenta = t.cuenta and d.fecha = t.fecha and d.cuenta_ads = t.cuenta_ads;
    insert into public.app_publicidad_diaria (cuenta, fecha, cuenta_ads, monto_cop)
    select c.cuenta, c.fecha, c.cuenta_ads, sum(c.monto_cop)
    from public.app_publicidad_campanas c
    join (select distinct cuenta, fecha, cuenta_ads from pg_temp._meta) t using (cuenta, fecha, cuenta_ads)
    group by 1, 2, 3;
  elsif p_tipo = 'venta_bruta_diaria' then
    -- Las columnas de canal son opcionales: si el archivo no las trae, jsonb las deja null y coalesce conserva lo guardado.
    insert into public.fin_control_diario as c (
      cuenta, fecha, pedidos_brutos, venta_bruta_cop, notas,
      pedidos_shopify, venta_shopify_cop, pedidos_whatsapp_otros, venta_whatsapp_otros_cop
    )
    select p_cuenta, r.fecha, r.pedidos_brutos, r.venta_bruta_cop, nullif(btrim(r.notas), ''),
      r.pedidos_shopify, r.venta_shopify_cop, r.pedidos_whatsapp_otros, r.venta_whatsapp_otros_cop
    from jsonb_to_recordset(p_filas) as r(
      fecha date, pedidos_brutos integer, venta_bruta_cop numeric, notas text,
      pedidos_shopify integer, venta_shopify_cop numeric, pedidos_whatsapp_otros integer, venta_whatsapp_otros_cop numeric
    )
    on conflict (cuenta, fecha) do update set
      pedidos_brutos = coalesce(excluded.pedidos_brutos, c.pedidos_brutos),
      venta_bruta_cop = coalesce(excluded.venta_bruta_cop, c.venta_bruta_cop),
      notas = coalesce(excluded.notas, c.notas),
      pedidos_shopify = coalesce(excluded.pedidos_shopify, c.pedidos_shopify),
      venta_shopify_cop = coalesce(excluded.venta_shopify_cop, c.venta_shopify_cop),
      pedidos_whatsapp_otros = coalesce(excluded.pedidos_whatsapp_otros, c.pedidos_whatsapp_otros),
      venta_whatsapp_otros_cop = coalesce(excluded.venta_whatsapp_otros_cop, c.venta_whatsapp_otros_cop);
  else
    raise exception 'Tipo de carga desconocido: %', p_tipo;
  end if;

  update public.app_cargas set filas = filas + v_n - v_omitidas where id = v_carga;
  return jsonb_build_object('carga', v_carga, 'filas', v_n - v_omitidas, 'omitidas', v_omitidas);
end $$;
