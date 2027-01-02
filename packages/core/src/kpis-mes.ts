// KPIs del mes para el Resumen Gerencial. Reusa las mismas cifras de Control Financiero
// (acumularMes, proyectarMes, utilidadMes, metaALaFecha, ritmoRequerido).
// Los semáforos se comparan con la meta del mes (o la meta prorrateada) y con el umbral
// de "cumplimiento" que se edita en Ajustes: no hay cifras de negocio fijas en el código.

import {
  acumularMes, metaALaFecha, proyectarMes, ritmoRequerido, semaforoFinanciero, utilidadMes,
  type AcumuladoMes, type ColorSemaforo, type DiaFinanciero, type MetaMes, type ProyeccionMes,
  type ResultadoGuias, type Umbral, type Utilidad,
} from './financiero.ts';

const div = (a: number | null | undefined, b: number | null | undefined) => (a == null || b == null || !b ? null : a / b);
const por = (...xs: (number | null | undefined)[]) => (xs.some((x) => x == null) ? null : (xs as number[]).reduce((a, b) => a * b, 1));

/** Guías del mes que fin_diario deja fuera, más lo que sigue en tránsito. */
export interface ExtraMes {
  canceladas: number;
  ventaCancelada: number;
  ventaEnTransito: number;
  guiasEnTransito: number;
}

export interface EntradaKpisMes {
  mes: string;
  corte: string | null;
  dias: readonly DiaFinanciero[];
  meta: MetaMes | null;
  gastosMes: number | null;
  resultado: ResultadoGuias | null;
  extra: ExtraMes | null;
  umbralCumplimiento: Umbral | null | undefined;
  umbralDespacho?: Umbral | null;
  umbralEntrega?: Umbral | null;
  umbralDevolucion?: Umbral | null;
  umbralPauta?: Umbral | null;
  umbralMargen?: Umbral | null;
}

export type IdKpiMes =
  | 'venta' | 'pauta' | 'ticket' | 'cpa' | 'despacho' | 'entrega' | 'margen' | 'utilidad' | 'cancelaciones';

export interface TarjetaKpiMes {
  id: IdKpiMes;
  sinDatos: boolean;
  motivo: string | null;
  metaMonto: number | null;
  metaPct: number | null;
  realMonto: number | null;
  realPct: number | null;
  realConteo: number | null;
  ritmoDiario: number | null;
  pendiente: number | null;
  enTransito: number | null;
  puntoEquilibrio: number | null;
  desgloseCanales: false;
  semaforo: ColorSemaforo;
}

/** Cumplimiento relativo: mayor = real ÷ meta; menor = meta ÷ real (0 real = holgura). */
export function ratioVsMeta(real: number | null, meta: number | null, sentido: 'mayor' | 'menor'): number | null {
  if (real == null || meta == null) return null;
  if (sentido === 'mayor') return meta === 0 ? null : real / meta;
  if (real === 0) return meta >= 0 ? Number.POSITIVE_INFINITY : null;
  return meta / real;
}

/** Primero el umbral de cumplimiento (ritmo vs meta); si no hay, el umbral absoluto del indicador. */
export function semaforoVsMeta(
  real: number | null, meta: number | null, sentido: 'mayor' | 'menor',
  cumplimiento: Umbral | null | undefined, absoluto?: Umbral | null,
): ColorSemaforo {
  const ratio = ratioVsMeta(real, meta, sentido);
  if (ratio != null && cumplimiento) return semaforoFinanciero(Number.isFinite(ratio) ? ratio : cumplimiento.verde, cumplimiento);
  if (real != null && absoluto) return semaforoFinanciero(real, absoluto);
  return 'nada';
}

export function ticketPromedio(venta: number | null, pedidos: number | null): number | null {
  return div(venta, pedidos);
}

export function cpaPauta(pauta: number | null, pedidos: number | null): number | null {
  return div(pauta, pedidos);
}

/**
 * CPA máximo por pedido bruto que el margen todavía cubre.
 * ticket × % despacho × % entrega × % margen bruto.
 * El % de entrega de la proyección es sobre lo despachado; por eso entra también el % de despacho.
 */
export function cpaMaximoDesdeMetas(
  ticket: number | null, pctDespacho: number | null, pctEntrega: number | null, pctMargenBruto: number | null,
): number | null {
  return por(ticket, pctDespacho, pctEntrega, pctMargenBruto);
}

/** Cancelaciones esperadas en $ si se cumple el % de despacho: venta bruta meta × (1 − % despacho). */
export function metaCancelaciones(ventaBruta: number | null, pctDespacho: number | null): number | null {
  return ventaBruta == null || pctDespacho == null ? null : ventaBruta * (1 - pctDespacho);
}

const vacia = (id: IdKpiMes, motivo: string): TarjetaKpiMes => ({
  id, sinDatos: true, motivo, metaMonto: null, metaPct: null, realMonto: null, realPct: null, realConteo: null,
  ritmoDiario: null, pendiente: null, enTransito: null, puntoEquilibrio: null, desgloseCanales: false, semaforo: 'nada',
});

const tarjeta = (id: IdKpiMes, x: Partial<TarjetaKpiMes> & { semaforo: ColorSemaforo }): TarjetaKpiMes => ({
  id, sinDatos: false, motivo: null, metaMonto: null, metaPct: null, realMonto: null, realPct: null, realConteo: null,
  ritmoDiario: null, pendiente: null, enTransito: null, puntoEquilibrio: null, desgloseCanales: false, ...x,
});

function pedidosCompletos(dias: readonly DiaFinanciero[], corte: string | null): { venta: number; pedidos: number; pauta: number } | null {
  if (!corte) return null;
  const d = dias.filter((x) => x.fecha <= corte);
  if (!d.length || d.some((x) => x.ventaBruta == null || x.pedidosBrutos == null)) return null;
  return {
    venta: d.reduce((a, x) => a + (x.ventaBruta ?? 0), 0),
    pedidos: d.reduce((a, x) => a + (x.pedidosBrutos ?? 0), 0),
    pauta: d.reduce((a, x) => a + (x.pauta ?? 0), 0),
  };
}

/** Arma las 9 tarjetas. Un dato que no está en las fuentes actuales sale como sinDatos. */
export function armarKpisMes(e: EntradaKpisMes): TarjetaKpiMes[] {
  if (!e.corte) {
    return (['venta', 'pauta', 'ticket', 'cpa', 'despacho', 'entrega', 'margen', 'utilidad', 'cancelaciones'] as const)
      .map((id) => vacia(id, 'Este mes aún no tiene días cerrados.'));
  }
  const a: AcumuladoMes = acumularMes(e.dias, e.corte);
  const p: ProyeccionMes | null = e.meta ? proyectarMes(e.meta, e.gastosMes) : null;
  const u = e.resultado ? utilidadMes(e.resultado, a.pauta, e.gastosMes) : null;
  const cargados = pedidosCompletos(e.dias, e.corte);
  const ticket = cargados ? ticketPromedio(cargados.venta, cargados.pedidos) : null;
  const cpa = cargados && e.dias.filter((x) => x.fecha <= e.corte!).every((x) => x.pauta != null)
    ? cpaPauta(cargados.pauta, cargados.pedidos) : null;
  const cpaMax = cpaMaximoDesdeMetas(ticket, e.meta?.pctDespacho ?? null, e.meta?.pctEntrega ?? null, e.meta?.pctMargenBruto ?? null);
  const ventaIncompleta = a.diasSinCargar > 0;
  const luz = e.umbralCumplimiento;

  const ventaMetaFecha = metaALaFecha(p?.ventaBruta ?? null, e.mes, e.corte);
  const venta: TarjetaKpiMes = !e.meta?.ventaBruta
    ? vacia('venta', 'Falta la meta de venta bruta del mes.')
    : ventaIncompleta
      ? vacia('venta', 'Faltan días por cargar de venta bruta o pauta.')
      : tarjeta('venta', {
        metaMonto: e.meta.ventaBruta, realMonto: a.ventaBruta,
        ritmoDiario: ritmoRequerido(e.meta.ventaBruta, a.ventaBruta, e.mes, e.corte),
        semaforo: semaforoVsMeta(a.ventaBruta, ventaMetaFecha, 'mayor', luz),
      });

  const pauta: TarjetaKpiMes = a.pctPauta == null
    ? vacia('pauta', 'Falta venta bruta o pauta en algún día del mes.')
    : !e.meta?.pctPauta
      ? vacia('pauta', 'Falta la meta de pauta del mes.')
      : tarjeta('pauta', {
        metaPct: e.meta.pctPauta, metaMonto: p?.pauta ?? null, realPct: a.pctPauta, realMonto: a.pauta,
        semaforo: semaforoVsMeta(a.pctPauta, e.meta.pctPauta, 'menor', luz, e.umbralPauta),
      });

  const ticketCard: TarjetaKpiMes = ticket == null
    ? vacia('ticket', 'Faltan pedidos brutos o venta bruta en algún día. El archivo diario no trae el canal de cada pedido.')
    : tarjeta('ticket', {
      realMonto: ticket, realConteo: cargados!.pedidos,
      motivo: 'Solo el total: las guías y la carga diaria no guardan si el pedido vino de Shopify o de WhatsApp/Lucid.',
      semaforo: 'nada',
    });

  const cpaCard: TarjetaKpiMes = cpa == null
    ? vacia('cpa', 'Faltan pedidos brutos o pauta para calcular el costo por pedido.')
    : cpaMax == null
      ? vacia('cpa', 'Faltan ticket promedio o las metas de despacho, entrega y margen bruto.')
      : tarjeta('cpa', {
        metaMonto: cpaMax, realMonto: cpa,
        semaforo: semaforoVsMeta(cpa, cpaMax, 'menor', luz),
      });

  const despacho: TarjetaKpiMes = a.tasaDespacho == null
    ? vacia('despacho', 'No hay venta bruta cargada para medir el despacho.')
    : !e.meta?.pctDespacho
      ? vacia('despacho', 'Falta la meta de despacho del mes.')
      : tarjeta('despacho', {
        metaPct: e.meta.pctDespacho, realPct: a.tasaDespacho,
        pendiente: ventaIncompleta ? null : Math.max(0, a.ventaBruta - a.ventaDespachada),
        semaforo: semaforoVsMeta(a.tasaDespacho, e.meta.pctDespacho, 'mayor', luz, e.umbralDespacho),
      });

  const metaDev = e.meta?.pctEntrega == null ? null : 1 - e.meta.pctEntrega;
  const entrega: TarjetaKpiMes = a.tasaEntrega == null
    ? vacia('entrega', 'Todavía no hay guías cerradas para medir entrega y devolución.')
    : !e.meta?.pctEntrega
      ? vacia('entrega', 'Falta la meta de entrega del mes.')
      : tarjeta('entrega', {
        metaPct: e.meta.pctEntrega, realPct: a.tasaEntrega, realMonto: a.tasaDevolucion,
        enTransito: e.extra?.ventaEnTransito ?? a.ventaEnProceso,
        pendiente: metaDev,
        semaforo: semaforoVsMeta(a.tasaEntrega, e.meta.pctEntrega, 'mayor', luz, e.umbralEntrega),
      });

  const margenPct = u?.confirmada.pctMargenBruto ?? null;
  const margen: TarjetaKpiMes = margenPct == null
    ? vacia('margen', 'No hay venta entregada costeada para el margen bruto.')
    : !e.meta?.pctMargenBruto
      ? vacia('margen', 'Falta la meta de margen bruto del mes.')
      : tarjeta('margen', {
        metaPct: e.meta.pctMargenBruto, realPct: margenPct, realMonto: u!.confirmada.margenBruto,
        semaforo: semaforoVsMeta(margenPct, e.meta.pctMargenBruto, 'mayor', luz, e.umbralMargen),
      });

  const utilidadEst = u?.estimada?.utilidad ?? null;
  const utilidadMetaFecha = metaALaFecha(p?.utilidad ?? null, e.mes, e.corte);
  const utilidad: TarjetaKpiMes = utilidadEst == null
    ? vacia('utilidad', e.gastosMes == null ? 'Faltan los gastos fijos del mes.' : 'No se pudo estimar la utilidad.')
    : tarjeta('utilidad', {
      metaMonto: p?.utilidad ?? null, realMonto: utilidadEst, puntoEquilibrio: 0,
      semaforo: utilidadEst < 0 ? 'rojo' : p?.utilidad == null ? 'nada' : semaforoVsMeta(utilidadEst, utilidadMetaFecha, 'mayor', luz),
    });

  const metaCanc = metaCancelaciones(e.meta?.ventaBruta ?? null, e.meta?.pctDespacho ?? null);
  const metaCancFecha = metaALaFecha(metaCanc, e.mes, e.corte);
  const cancel: TarjetaKpiMes = e.extra == null
    ? vacia('cancelaciones', 'No se pudieron leer las guías canceladas o anuladas del mes.')
    : tarjeta('cancelaciones', {
      metaMonto: metaCanc, realMonto: e.extra.ventaCancelada, realConteo: e.extra.canceladas,
      semaforo: metaCancFecha == null ? 'nada' : semaforoVsMeta(e.extra.ventaCancelada, metaCancFecha, 'menor', luz),
    });

  return [venta, pauta, ticketCard, cpaCard, despacho, entrega, margen, utilidad, cancel];
}
