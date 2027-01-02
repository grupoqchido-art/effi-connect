// Archivo de venta bruta diaria (.xlsx o .csv): una fila por día. Se revisa completo antes de guardar: con un solo dato
// malo no se carga nada, y el mensaje dice en qué fila está.

export interface VentaBrutaDia {
  fecha: string; // YYYY-MM-DD
  /** null = celda vacía: se conserva lo que ya estaba guardado. */
  pedidos_brutos: number | null;
  venta_bruta_cop: number | null;
  notas: string | null;
  /** Columnas opcionales del mismo archivo: si no vienen, quedan null y la carga no las exige. */
  pedidos_shopify: number | null;
  venta_shopify_cop: number | null;
  pedidos_whatsapp_otros: number | null;
  venta_whatsapp_otros_cop: number | null;
}

const PEDIDOS = ['PEDIDOS_BRUTOS_LIMPIOS', 'PEDIDOS_BRUTOS'];
const VENTA = ['VENTA_BRUTA_LIMPIA_COP', 'VENTA_BRUTA_COP'];
const vacia = (v: unknown) => v == null || String(v).trim() === '';

/** ¿Los encabezados (en mayúsculas) son de este archivo? Basta una columna propia, para poder decir cuál falta. */
export const esVentaBruta = (encabezados: readonly string[]) => encabezados.some((h) => PEDIDOS.includes(h) || VENTA.includes(h));

/** Montos de Excel o de texto: "1250000", "$ 1.250.000", "1,250,000.50". undefined = no se entiende o es negativo. */
export function leerMonto(v: unknown): number | undefined {
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? v : undefined;
  const s = String(v).replace(/[$\s]/g, '');
  // Un separador seguido de tres cifras es de miles; el decimal lleva una o dos.
  const m = /^(\d+|\d{1,3}(?:\.\d{3})+|\d{1,3}(?:,\d{3})+)(?:[.,](\d{1,2}))?$/.exec(s);
  return m ? Number(`${m[1]!.replace(/[.,]/g, '')}.${m[2] ?? 0}`) : undefined;
}

/** Solo YYYY-MM-DD o una celda con fecha de Excel: "03/04/2026" podría ser marzo o abril. */
export function leerFecha(v: unknown): string | null {
  const s = v instanceof Date ? (Number.isNaN(v.getTime()) ? '' : v.toISOString().slice(0, 10)) : String(v ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s ? s : null;
}

/** filas: un objeto por fila con los encabezados en mayúsculas. hoy: YYYY-MM-DD, para rechazar fechas futuras. */
export function leerVentaBruta(encabezados: readonly string[], filas: readonly Record<string, unknown>[], hoy: string): { dias: VentaBrutaDia[]; avisos: string[] } {
  const pedidos = PEDIDOS.filter((h) => encabezados.includes(h)), venta = VENTA.filter((h) => encabezados.includes(h));
  const faltan = [!encabezados.includes('FECHA') && 'fecha', !pedidos.length && 'pedidos_brutos', !venta.length && 'venta_bruta_cop'].filter(Boolean);
  if (faltan.length) throw new Error(`Al archivo le falta la columna ${faltan.join(' y ')}.`);
  const colPedidos = pedidos[0]!, colVenta = venta[0]!;
  const avisos = [pedidos, venta].filter((c) => c.length > 1).map((c) => `El archivo trae ${c[1]!.toLowerCase()} y ${c[0]!.toLowerCase()}: se usa ${c[0]!.toLowerCase()}.`);

  const dias: VentaBrutaDia[] = [], errores: string[] = [], vistas = new Set<string>();
  let vacias = 0;
  for (const r of filas) {
    if (vacia(r[colPedidos]) && vacia(r[colVenta])) { vacias++; continue; }
    const fecha = leerFecha(r.FECHA);
    if (!fecha) { errores.push(vacia(r.FECHA) ? 'hay una fila sin fecha' : `la fecha "${String(r.FECHA)}" no está como AAAA-MM-DD`); continue; }
    if (fecha > hoy) errores.push(`${fecha} es una fecha futura`);
    if (vistas.has(fecha)) errores.push(`${fecha} está repetida`);
    vistas.add(fecha);
    const p = vacia(r[colPedidos]) ? null : leerMonto(r[colPedidos]), v = vacia(r[colVenta]) ? null : leerMonto(r[colVenta]);
    if (p === undefined || (p !== null && !Number.isInteger(p))) errores.push(`${fecha}: los pedidos deben ser un número entero, sin negativos`);
    if (v === undefined) errores.push(`${fecha}: la venta bruta debe ser un número, sin negativos`);
    const notas = vacia(r.NOTAS) ? null : String(r.NOTAS).trim();
    if (notas && notas.length > 1000) errores.push(`${fecha}: la nota pasa de 1.000 letras`);
    const canal = (col: string, entero: boolean) => {
      if (!encabezados.includes(col) || vacia(r[col])) return null;
      const n = leerMonto(r[col]);
      if (n === undefined || (entero && !Number.isInteger(n))) {
        errores.push(`${fecha}: ${col.toLowerCase()} debe ser un número${entero ? ' entero' : ''}, sin negativos`);
        return null;
      }
      return n;
    };
    dias.push({
      fecha, pedidos_brutos: p ?? null, venta_bruta_cop: v ?? null, notas,
      pedidos_shopify: canal('PEDIDOS_SHOPIFY', true), venta_shopify_cop: canal('VENTA_SHOPIFY_COP', false),
      pedidos_whatsapp_otros: canal('PEDIDOS_WHATSAPP_OTROS', true), venta_whatsapp_otros_cop: canal('VENTA_WHATSAPP_OTROS_COP', false),
    });
  }
  if (errores.length) throw new Error(`No se cargó nada. Corrige el archivo: ${errores.slice(0, 5).join('; ')}${errores.length > 5 ? `; y ${errores.length - 5} más` : ''}.`);
  if (!dias.length) throw new Error('El archivo no trae ningún día con datos.');
  if (vacias) avisos.push(`${vacias} ${vacias === 1 ? 'fila sin pedidos ni venta se omite' : 'filas sin pedidos ni venta se omiten'}.`);
  return { dias, avisos };
}
