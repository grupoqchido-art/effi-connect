// KPIs del mes para el Resumen Gerencial. Reusa las mismas cifras de Control Financiero
// (acumularMes, proyectarMes, utilidadMes, metaALaFecha, ritmoRequerido).
// Los semáforos se comparan con la meta del mes (o la meta prorrateada) y con umbrales
// editables en Ajustes: no hay cifras de negocio fijas en el código.

import {
  acumularMes, diasDelMes, metaALaFecha, proyectarMes, ritmoRequerido, semaforoFinanciero, utilidadMes,
  type AcumuladoMes, type ColorSemaforo, type DiaFinanciero, type MetaMes, type ProyeccionMes,
  type ResultadoGuias, type Umbral,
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

/** Totales de canal leídos de fin_control_diario. null = la migración aún no está o no hay dato. */
export interface CanalesMes {
  pedidosShopify: number | null;
  ventaShopify: number | null;
  pedidosWhatsapp: number | null;
  ventaWhatsapp: number | null;
}

export interface EntradaKpisMes {
  mes: string;
  corte: string | null;
  dias: readonly DiaFinanciero[];
  meta: MetaMes | null;
  gastosMes: number | null;
  resultado: ResultadoGuias | null;
  extra: ExtraMes | null;
  canales: CanalesMes | null;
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
  aviso: string | null;
  metaMonto: number | null;
  metaPct: number | null;
  realMonto: number | null;
  realPct: number | null;
  realConteo: number | null;
  ritmoDiario: number | null;
  promedioDiario: number | null;
  pendiente: number | null;
  enTransito: number | null;
  equilibrioMes: number | null;
  equilibrioFecha: number | null;
  gastosProrrateados: number | null;
  aovShopify: number | null;
  aovWhatsapp: number | null;
  desgloseCanales: boolean;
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
 */
export function cpaMaximoDesdeMetas(
  ticket: number | null, pctDespacho: number | null, pctEntrega: number | null, pctMargenBruto: number | null,
): number | null {
  return por(ticket, pctDespacho, pctEntrega, pctMargenBruto);
}

/** Gastos o meta prorrateados: monto × días transcurridos ÷ días del mes. */
export function prorratearMes(monto: number | null, mes: string, corte: string | null): number | null {
  return metaALaFecha(monto, mes, corte);
}

/**
 * Venta bruta de equilibrio del mes: gastos fijos ÷ (despacho% × entrega% × margen bruto% − pauta%).
 * null si falta un dato o el denominador no es positivo.
 */
export function ventaEquilibrio(
  gastos: number | null, pctDespacho: number | null, pctEntrega: number | null, pctMargenBruto: number | null, pctPauta: number | null,
): number | null {
  const contrib = por(pctDespacho, pctEntrega, pctMargenBruto);
  if (gastos == null || contrib == null || pctPauta == null) return null;
  const den = contrib - pctPauta;
  return den > 0 ? gastos / den : null;
}

const vacia = (id: IdKpiMes, motivo: string): TarjetaKpiMes => ({
  id, sinDatos: true, motivo, aviso: null, metaMonto: null, metaPct: null, realMonto: null, realPct: null, realConteo: null,
  ritmoDiario: null, promedioDiario: null, pendiente: null, enTransito: null, equilibrioMes: null, equilibrioFecha: null,
  gastosProrrateados: null, aovShopify: null, aovWhatsapp: null, desgloseCanales: false, semaforo: 'nada',
});

const tarjeta = (id: IdKpiMes, x: Partial<TarjetaKpiMes> & { semaforo: ColorSemaforo }): TarjetaKpiMes => ({
  id, sinDatos: false, motivo: null, aviso: null, metaMonto: null, metaPct: null, realMonto: null, realPct: null, realConteo: null,
  ritmoDiario: null, promedioDiario: null, pendiente: null, enTransito: null, equilibrioMes: null, equilibrioFecha: null,
  gastosProrrateados: null, aovShopify: null, aovWhatsapp: null, desgloseCanales: false, ...x,
});

const avisoFaltan = (n: number) => (n <= 0 ? null : n === 1 ? 'Falta 1 día por cargar.' : `Faltan ${n} días por cargar.`);

function diasAlCorte(dias: readonly DiaFinanciero[], corte: string) {
  return dias.filter((x) => x.fecha <= corte);
}

function sumaCargada(dias: readonly DiaFinanciero[], f: (d: DiaFinanciero) => number | null) {
  const xs = dias.filter((d) => f(d) != null);
  return { n: xs.length, total: xs.reduce((a, d) => a + (f(d) ?? 0), 0) };
}

/** Arma las 9 tarjetas. Sin datos solo cuando no hay ninguna cifra usable. */
export function armarKpisMes(e: EntradaKpisMes): TarjetaKpiMes[] {
  if (!e.corte) {
    return (['venta', 'pauta', 'ticket', 'cpa', 'despacho', 'entrega', 'margen', 'utilidad', 'cancelaciones'] as const)
      .map((id) => vacia(id, 'Este mes aún no tiene días cerrados.'));
  }
  const corte = e.corte;
  const d = diasAlCorte(e.dias, corte);
  const a: AcumuladoMes = acumularMes(e.dias, corte);
  const p: ProyeccionMes | null = e.meta ? proyectarMes(e.meta, e.gastosMes) : null;
  const gastosFecha = prorratearMes(e.gastosMes, e.mes, corte);
  const u = e.resultado ? utilidadMes(e.resultado, a.pauta, gastosFecha) : null;
  const ventaCargada = sumaCargada(d, (x) => x.ventaBruta);
  const pedidosCargados = d.filter((x) => x.ventaBruta != null && x.pedidosBrutos != null);
  const pautaCargada = d.filter((x) => x.pauta != null);
  const ventaPedidos = pedidosCargados.reduce((s, x) => s + (x.ventaBruta ?? 0), 0);
  const pedidos = pedidosCargados.reduce((s, x) => s + (x.pedidosBrutos ?? 0), 0);
  const pautaPedidos = pedidosCargados.filter((x) => x.pauta != null);
  const ticket = ticketPromedio(ventaPedidos, pedidos || null);
  const cpa = pautaPedidos.length
    ? cpaPauta(pautaPedidos.reduce((s, x) => s + (x.pauta ?? 0), 0), pautaPedidos.reduce((s, x) => s + (x.pedidosBrutos ?? 0), 0) || null)
    : null;
  const cpaMax = cpaMaximoDesdeMetas(e.meta?.ticketPromedio ?? null, e.meta?.pctDespacho ?? null, e.meta?.pctEntrega ?? null, e.meta?.pctMargenBruto ?? null);
  const aviso = avisoFaltan(a.diasSinCargar);
  const luz = e.umbralCumplimiento;
  const elapsed = Number(corte.slice(8, 10));
  const diasMes = diasDelMes(e.mes);

  const ventaMetaFecha = metaALaFecha(e.meta?.ventaBruta ?? null, e.mes, corte);
  const venta: TarjetaKpiMes = ventaCargada.n === 0
    ? vacia('venta', 'Todavía no hay venta bruta cargada.')
    : tarjeta('venta', {
      metaMonto: e.meta?.ventaBruta ?? null, realMonto: a.ventaBruta,
      ritmoDiario: ritmoRequerido(e.meta?.ventaBruta ?? null, a.ventaBruta, e.mes, corte),
      promedioDiario: ventaCargada.n ? a.ventaBruta / ventaCargada.n : null,
      aviso: e.meta?.ventaBruta == null ? 'Meta sin cargar.' : aviso,
      semaforo: e.meta?.ventaBruta == null ? 'nada' : semaforoVsMeta(a.ventaBruta, ventaMetaFecha, 'mayor', luz),
    });

  const pauta: TarjetaKpiMes = a.pctPauta == null && pautaCargada.length === 0
    ? vacia('pauta', 'Todavía no hay pauta cargada.')
    : tarjeta('pauta', {
      metaPct: e.meta?.pctPauta ?? null, metaMonto: p?.pauta ?? null, realPct: a.pctPauta, realMonto: a.pauta,
      aviso: e.meta?.pctPauta == null ? 'Meta sin cargar.' : aviso,
      semaforo: e.meta?.pctPauta == null || a.pctPauta == null ? 'nada' : semaforoVsMeta(a.pctPauta, e.meta.pctPauta, 'menor', luz, e.umbralPauta),
    });

  const aovShopify = ticketPromedio(e.canales?.ventaShopify ?? null, e.canales?.pedidosShopify ?? null);
  const aovWhatsapp = ticketPromedio(e.canales?.ventaWhatsapp ?? null, e.canales?.pedidosWhatsapp ?? null);
  const hayCanales = aovShopify != null || aovWhatsapp != null;
  const ticketCard: TarjetaKpiMes = ticket == null
    ? vacia('ticket', 'Todavía no hay pedidos brutos y venta bruta cargados.')
    : tarjeta('ticket', {
      metaMonto: e.meta?.ticketPromedio ?? null, realMonto: ticket, realConteo: pedidos,
      aovShopify, aovWhatsapp, desgloseCanales: hayCanales,
      aviso: e.meta?.ticketPromedio == null ? 'Meta sin cargar.' : (pedidosCargados.length < d.length ? avisoFaltan(d.length - pedidosCargados.length) : null),
      motivo: hayCanales ? null : 'Sin desglose: aún no hay pedidos y venta por canal guardados. Vuelve a cargar el mismo archivo cuando la migración esté aplicada.',
      semaforo: e.meta?.ticketPromedio == null ? 'nada' : semaforoVsMeta(ticket, e.meta.ticketPromedio, 'mayor', luz),
    });

  const cpaCard: TarjetaKpiMes = cpa == null
    ? vacia('cpa', 'Todavía no hay pedidos brutos y pauta para el costo por pedido.')
    : tarjeta('cpa', {
      metaMonto: cpaMax, realMonto: cpa,
      aviso: cpaMax == null ? 'Meta sin cargar.' : aviso,
      semaforo: cpaMax == null ? 'nada' : semaforoVsMeta(cpa, cpaMax, 'menor', luz),
    });

  const despacho: TarjetaKpiMes = a.tasaDespacho == null
    ? vacia('despacho', 'Todavía no hay venta bruta cargada para medir el despacho.')
    : tarjeta('despacho', {
      metaPct: e.meta?.pctDespacho ?? null, realPct: a.tasaDespacho,
      pendiente: Math.max(0, a.ventaBruta - a.ventaDespachada),
      aviso: e.meta?.pctDespacho == null ? 'Meta sin cargar.' : aviso,
      semaforo: e.meta?.pctDespacho == null ? 'nada' : semaforoVsMeta(a.tasaDespacho, e.meta.pctDespacho, 'mayor', luz, e.umbralDespacho),
    });

  const metaDev = e.meta?.pctEntrega == null ? null : 1 - e.meta.pctEntrega;
  const entrega: TarjetaKpiMes = a.tasaEntrega == null
    ? vacia('entrega', 'Todavía no hay guías cerradas para medir entrega y devolución.')
    : tarjeta('entrega', {
      metaPct: e.meta?.pctEntrega ?? null, realPct: a.tasaEntrega, realMonto: a.tasaDevolucion,
      enTransito: e.extra?.ventaEnTransito ?? a.ventaEnProceso,
      pendiente: metaDev,
      aviso: e.meta?.pctEntrega == null ? 'Meta sin cargar.' : null,
      semaforo: e.meta?.pctEntrega == null ? 'nada' : semaforoVsMeta(a.tasaEntrega, e.meta.pctEntrega, 'mayor', luz, e.umbralEntrega),
    });

  const margenPct = e.resultado ? utilidadMes(e.resultado, a.pauta, e.gastosMes).confirmada.pctMargenBruto : null;
  const margenMonto = e.resultado ? utilidadMes(e.resultado, a.pauta, e.gastosMes).confirmada.margenBruto : null;
  const margen: TarjetaKpiMes = margenPct == null
    ? vacia('margen', 'Todavía no hay venta entregada costeada para el margen bruto.')
    : tarjeta('margen', {
      metaPct: e.meta?.pctMargenBruto ?? null, realPct: margenPct, realMonto: margenMonto,
      aviso: e.meta?.pctMargenBruto == null ? 'Meta sin cargar.' : null,
      semaforo: e.meta?.pctMargenBruto == null ? 'nada' : semaforoVsMeta(margenPct, e.meta.pctMargenBruto, 'mayor', luz, e.umbralMargen),
    });

  const utilidadEst = u?.estimada?.utilidad ?? null;
  const utilidadMetaFecha = metaALaFecha(p?.utilidad ?? null, e.mes, corte);
  const eqMes = ventaEquilibrio(e.gastosMes, e.meta?.pctDespacho ?? null, e.meta?.pctEntrega ?? null, e.meta?.pctMargenBruto ?? null, e.meta?.pctPauta ?? null);
  const eqFecha = eqMes == null ? null : (eqMes * elapsed) / diasMes;
  const utilidad: TarjetaKpiMes = utilidadEst == null
    ? vacia('utilidad', e.gastosMes == null ? 'Faltan los gastos fijos del mes.' : 'No se pudo estimar la utilidad.')
    : tarjeta('utilidad', {
      metaMonto: p?.utilidad ?? null, realMonto: utilidadEst, pendiente: utilidadMetaFecha,
      equilibrioMes: eqMes, equilibrioFecha: eqFecha, gastosProrrateados: gastosFecha,
      aviso: p?.utilidad == null ? 'Meta sin cargar.' : (eqMes == null ? 'No hay venta de equilibrio: el margen de las metas no cubre la pauta, o faltan metas.' : aviso),
      semaforo: p?.utilidad == null ? 'nada' : semaforoVsMeta(utilidadEst, utilidadMetaFecha, 'mayor', luz),
    });

  const pctCanc = a.ventaBruta ? (e.extra?.ventaCancelada ?? 0) / a.ventaBruta : null;
  const cancel: TarjetaKpiMes = e.extra == null
    ? vacia('cancelaciones', 'No se pudieron leer las guías canceladas o anuladas del mes.')
    : tarjeta('cancelaciones', {
      metaPct: e.meta?.pctCancelacionesMax ?? null, realMonto: e.extra.ventaCancelada, realConteo: e.extra.canceladas, realPct: pctCanc,
      aviso: e.meta?.pctCancelacionesMax == null ? 'Meta sin cargar.' : null,
      semaforo: pctCanc == null || e.meta?.pctCancelacionesMax == null ? 'nada' : semaforoVsMeta(pctCanc, e.meta.pctCancelacionesMax, 'menor', luz),
    });

  return [venta, pauta, ticketCard, cpaCard, despacho, entrega, margen, utilidad, cancel];
}
