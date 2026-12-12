// El validador de direcciones vive junto a las Edge Functions (Supabase solo despliega lo que está en
// supabase/functions); aquí se reexporta para probarlo y usarlo desde el panel.
export * from '../../../supabase/functions/_shared/direcciones.ts';
