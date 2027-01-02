// Control Financiero: reglas del mes (docs/reglas-negocio.md §8). Montos en COP; porcentajes como fracción (0.85 = 85 %).
// Un dato que no se ha digitado es null, no 0: así un día sin cargar no daña las tasas.

export interface DiaFinanciero {
  fecha: string; // YYYY-MM-DD
  ventaBruta: number | null;
  pedidosBrutos: number | null;
  pauta: number | null;
  /** true = escrita a mano en el control diario; false = viene de Publicidad. */
  pautaManual: boolean;
  notas: string | null;
  despachadas: number;
  ventaDespachada: number;
  entregadas: number;
  ventaEntregada: number;
  devueltas: number;
  ventaDevuelta: number;
  enProceso: number;
  ventaEnProceso: number;
  generadas: number;
  enTransito: number;
  enOficina: number;
  conNovedad: number;
  indemnizadas: number;
  recaudo: number;
}

export interface MetaMes {
  ventaBruta: number | null;
  pctDespacho: number | null;
  pctEntrega: number | null;
  pctPauta: number | null;
  pctMargenBruto: number | null;
  pctMargenNeto: number | null;
  /** Vacío = se usa la suma de los gastos registrados del mes. */
  gastosPresupuestados: number | null;
  /** Meta de ticket promedio del mes, en COP. */
  ticketPromedio?: number | null;
  /** Máximo de guías canceladas o anuladas, como fracción de la venta bruta. */
  pctCancelacionesMax?: number | null;
}

export interface Umbral {
  sentido: 'mayor' | 'menor';
  verde: number;
  amarillo: number;
}

export type ColorSemaforo = 'verde' | 'naranja' | 'rojo' | 'nada';

const div = (a: number | null, b: number | null) => (a == null || !b ? null : a / b);
const por = (...xs: (number | null)[]) => (xs.some((x) => x == null) ? null : (xs as number[]).reduce((a, b) => a * b, 1));

/** Sin valor o sin límites configurados no hay color. */
export function semaforoFinanciero(valor: number | null | undefined, u: Umbral | null | undefined): ColorSemaforo {
  if (valor == null || !u) return 'nada';
  const cumple = (limite: number) => (u.sentido === 'mayor' ? valor >= limite : valor <= limite);
  return cumple(u.verde) ? 'verde' : cumple(u.amarillo) ? 'naranja' : 'rojo';
}

const dosCifras = (n: number) => String(n).padStart(2, '0');
export const diasDelMes = (mes: string) => new Date(Date.UTC(Number(mes.slice(0, 4)), Number(mes.slice(5, 7)), 0)).getUTCDate();
/** "2026-01" + (-1) = "2025-12". */
export function moverMes(mes: string, n: number): string {
  const t = Number(mes.slice(0, 4)) * 12 + Number(mes.slice(5, 7)) - 1 + n;
  return `${Math.floor(t / 12)}-${dosCifras((t % 12) + 1)}`;
}
export const diaAnterior = (hoy: string) => new Date(Date.parse(`${hoy}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

/** Último día cerrado del mes: ayer en el mes en curso, el último día en meses pasados y null si aún no cierra ninguno. */
export function corteDelMes(mes: string, hoy: string): string | null {
  const ayer = diaAnterior(hoy);
  if (mes < ayer.slice(0, 7)) return `${mes}-${dosCifras(diasDelMes(mes))}`;
  return mes === ayer.slice(0, 7) ? ayer : null;
}

export interface AcumuladoMes {
  dias: number;
  diasSinCargar: number;
  ventaBruta: number;
  pedidosBrutos: number;
  pauta: number;
  despachadas: number;
  ventaDespachada: number;
  entregadas: number;
  ventaEntregada: number;
  devueltas: number;
  ventaDevuelta: number;
  enProceso: number;
  ventaEnProceso: number;
  generadas: number;
  enTransito: number;
  enOficina: number;
  conNovedad: number;
  recaudo: number;
  /** Despachado ÷ venta bruta, solo con los días que tienen venta bruta cargada. */
  tasaDespacho: number | null;
  /** Entregadas ÷ (entregadas + devueltas): manda en el semáforo. */
  tasaEntrega: number | null;
  tasaDevolucion: number | null;
  /** Entregadas ÷ despachadas (sube a medida que cierran las guías). */
  entregaSobreDespachado: number | null;
  /** (Entregadas + devueltas) ÷ despachadas. */
  cierre: number | null;
  /** Pauta ÷ venta bruta, solo con los días que tienen las dos. */
  pctPauta: number | null;
}

/** Suma los días hasta el corte (incluido). */
export function acumularMes(dias: readonly DiaFinanciero[], corte: string | null): AcumuladoMes {
  const d = corte ? dias.filter((x) => x.fecha <= corte) : [];
  const s = (f: (x: DiaFinanciero) => number | null, xs: readonly DiaFinanciero[] = d) => xs.reduce((a, x) => a + (f(x) ?? 0), 0);
  const conVenta = d.filter((x) => x.ventaBruta != null);
  const conPauta = conVenta.filter((x) => x.pauta != null);
  const despachadas = s((x) => x.despachadas), entregadas = s((x) => x.entregadas), devueltas = s((x) => x.devueltas);
  return {
    dias: d.length,
    diasSinCargar: d.filter((x) => x.ventaBruta == null || x.pauta == null).length,
    ventaBruta: s((x) => x.ventaBruta), pedidosBrutos: s((x) => x.pedidosBrutos), pauta: s((x) => x.pauta),
    despachadas, ventaDespachada: s((x) => x.ventaDespachada), entregadas, ventaEntregada: s((x) => x.ventaEntregada),
    devueltas, ventaDevuelta: s((x) => x.ventaDevuelta), enProceso: s((x) => x.enProceso), ventaEnProceso: s((x) => x.ventaEnProceso),
    generadas: s((x) => x.generadas), enTransito: s((x) => x.enTransito), enOficina: s((x) => x.enOficina), conNovedad: s((x) => x.conNovedad),
    recaudo: s((x) => x.recaudo),
    tasaDespacho: div(s((x) => x.ventaDespachada, conVenta), s((x) => x.ventaBruta, conVenta)),
    tasaEntrega: div(entregadas, entregadas + devueltas),
    tasaDevolucion: div(devueltas, entregadas + devueltas),
    entregaSobreDespachado: div(entregadas, despachadas),
    cierre: div(entregadas + devueltas, despachadas),
    pctPauta: div(s((x) => x.pauta, conPauta), s((x) => x.ventaBruta, conPauta)),
  };
}

export interface ProyeccionMes {
  ventaBruta: number | null;
  ventaDespachada: number | null;
  ventaEntregada: number | null;
  margenBruto: number | null;
  pauta: number | null;
  gastos: number | null;
  utilidad: number | null;
  pctUtilidad: number | null;
}

/** Lo que daría el mes si se cumplen las metas. El margen bruto se aplica a lo entregado y la pauta a la venta bruta. */
export function proyectarMes(m: MetaMes, gastosRegistrados: number | null): ProyeccionMes {
  const ventaDespachada = por(m.ventaBruta, m.pctDespacho);
  const ventaEntregada = por(ventaDespachada, m.pctEntrega);
  const margenBruto = por(ventaEntregada, m.pctMargenBruto);
  const pauta = por(m.ventaBruta, m.pctPauta);
  const gastos = m.gastosPresupuestados ?? gastosRegistrados;
  const utilidad = margenBruto == null || pauta == null || gastos == null ? null : margenBruto - pauta - gastos;
  return { ventaBruta: m.ventaBruta, ventaDespachada, ventaEntregada, margenBruto, pauta, gastos, utilidad, pctUtilidad: div(utilidad, ventaEntregada) };
}

/** Meta que ya debería ir a la fecha de corte: reparte la meta por partes iguales entre los días del mes. */
export const metaALaFecha = (meta: number | null, mes: string, corte: string | null) =>
  meta == null || !corte ? null : (meta * Number(corte.slice(8, 10))) / diasDelMes(mes);

/** Venta bruta diaria que falta en los días que quedan después del corte. 0 si ya se cumplió; null si no quedan días. */
export function ritmoRequerido(meta: number | null, acumulado: number, mes: string, corte: string | null): number | null {
  const quedan = diasDelMes(mes) - (corte ? Number(corte.slice(8, 10)) : 0);
  if (meta == null) return null;
  return quedan > 0 ? Math.max(0, meta - acumulado) / quedan : null;
}

/** Lo que devuelve fin_resultado: guías del mes hasta el corte, cruzadas con el costeo y el wallet. */
export interface ResultadoGuias {
  /** Entrega de las guías cerradas de los 60 días anteriores: se aplica a lo que sigue en proceso. */
  tasaEntrega: number | null;
  cargoEntrega: number;
  cargoDevolucion: number;
  ventaEntregada: number;
  costoProducto: number;
  empaque: number;
  cargosEntregas: number;
  cargosDevoluciones: number;
  cargosEstimados: number;
  procesoGuias: number;
  procesoVenta: number;
  procesoCosto: number;
  procesoEmpaque: number;
  sinCostoEntregadas: number;
  sinCostoProceso: number;
}

export interface Utilidad {
  ventaEntregada: number;
  /** Mercancía entregada + empaque de lo despachado. */
  costo: number;
  fletes: number;
  margenBruto: number;
  pctMargenBruto: number | null;
  pauta: number;
  gastos: number | null;
  utilidad: number | null;
  pctUtilidad: number | null;
}

/**
 * Confirmada: solo guías cerradas. Estimada: además lo que sigue en proceso, entregado a la tasa reciente.
 * Las dos descuentan toda la pauta del mes y los gastos fijos completos; sin gastos no hay utilidad neta.
 */
export function utilidadMes(r: ResultadoGuias, pauta: number, gastos: number | null): { confirmada: Utilidad; estimada: Utilidad | null } {
  const armar = (ventaEntregada: number, costo: number, fletes: number): Utilidad => {
    const margenBruto = ventaEntregada - costo - fletes;
    const utilidad = gastos == null ? null : margenBruto - pauta - gastos;
    return { ventaEntregada, costo, fletes, margenBruto, pctMargenBruto: div(margenBruto, ventaEntregada), pauta, gastos, utilidad, pctUtilidad: div(utilidad, ventaEntregada) };
  };
  const venta = r.ventaEntregada, costo = r.costoProducto + r.empaque, fletes = r.cargosEntregas + r.cargosDevoluciones;
  const confirmada = armar(venta, costo, fletes);
  if (r.procesoGuias === 0) return { confirmada, estimada: confirmada };
  const t = r.tasaEntrega;
  if (t == null) return { confirmada, estimada: null };
  return {
    confirmada,
    estimada: armar(venta + r.procesoVenta * t, costo + r.procesoCosto * t + r.procesoEmpaque,
      fletes + r.procesoGuias * (t * r.cargoEntrega + (1 - t) * r.cargoDevolucion)),
  };
}

export interface CostosProducto {
  precio: number;
  costo: number;
  empaque: number;
  flete: number;
  /** Lo que cobran de más cuando el pedido vuelve. */
  fleteDevolucion: number;
  pctDevolucion: number;
}

/** Vista previa mientras se escribe: las mismas fórmulas de fin_costeo. */
export function costeoProducto(p: CostosProducto) {
  const margenBruto = p.precio - p.costo - p.empaque - p.flete;
  return {
    margenBruto,
    pctMargenBruto: div(margenBruto, p.precio),
    cpaEquilibrio: (1 - p.pctDevolucion) * (p.precio - p.costo) - p.empaque - p.flete - p.pctDevolucion * p.fleteDevolucion,
  };
}

/** Una columna del estado de resultados. null = no se conoce o no aplica. */
export interface ColumnaPyg {
  ventaBruta: number | null;
  canceladas: number | null;
  despachada: number | null;
  devoluciones: number | null;
  enProceso: number | null;
  entregada: number | null;
  costo: number | null;
  fletes: number | null;
  margenBruto: number | null;
  pauta: number | null;
  gastos: number | null;
  utilidad: number | null;
}

/** Proyectado (metas), confirmado (solo guías cerradas) y estimado (si cierra todo lo despachado). */
export function columnasPyg(a: AcumuladoMes, p: ProyeccionMes | null, u: { confirmada: Utilidad; estimada: Utilidad | null }) {
  const menos = (x: number | null | undefined, y: number | null | undefined) => (x == null || y == null ? null : x - y);
  // Con días sin cargar la venta bruta está incompleta: no se puede saber cuánto se canceló.
  const canceladas = a.diasSinCargar > 0 ? null : a.ventaBruta - a.ventaDespachada;
  const real = (x: Utilidad | null, enProceso: number | null): ColumnaPyg => ({
    ventaBruta: a.ventaBruta, canceladas, despachada: a.ventaDespachada,
    devoluciones: x ? a.ventaDespachada - x.ventaEntregada - (enProceso ?? 0) : null, enProceso, entregada: x?.ventaEntregada ?? null,
    costo: x?.costo ?? null, fletes: x?.fletes ?? null, margenBruto: x?.margenBruto ?? null, pauta: a.pauta, gastos: x?.gastos ?? null, utilidad: x?.utilidad ?? null,
  });
  const proyectado: ColumnaPyg = {
    ventaBruta: p?.ventaBruta ?? null, canceladas: menos(p?.ventaBruta, p?.ventaDespachada), despachada: p?.ventaDespachada ?? null,
    devoluciones: menos(p?.ventaDespachada, p?.ventaEntregada), enProceso: null, entregada: p?.ventaEntregada ?? null, costo: null, fletes: null,
    margenBruto: p?.margenBruto ?? null, pauta: p?.pauta ?? null, gastos: p?.gastos ?? null, utilidad: p?.utilidad ?? null,
  };
  return { proyectado, confirmado: real(u.confirmada, a.ventaEnProceso), estimado: real(u.estimada, null) };
}
