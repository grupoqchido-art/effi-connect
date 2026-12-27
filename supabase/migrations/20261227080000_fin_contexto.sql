-- Tiendas de Colombia que el usuario ve en Control Financiero (respeta la sociedad elegida en el menú) y si puede editarlas.
create function public.fin_contexto() returns table (cuenta text, editable boolean)
language sql stable security definer set search_path = '' as $$
  select a.slug, a.slug = any (public.fin_cuentas_editables())
  from public.effi_accounts a
  where a.pais = 'CO' and a.tipo = 'tienda' and a.activa and a.slug = any (public.app_cuentas_visibles('finanzas'))
  order by a.slug;
$$;
revoke all on function public.fin_contexto() from public, anon;
grant execute on function public.fin_contexto() to authenticated;
