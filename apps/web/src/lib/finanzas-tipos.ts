import type { MetaMes, Umbral } from "@effi-connect/core";

// Tipos, nombres y lectura de números de Control Financiero (los usan el servidor y el navegador).

export type Canal = "web" | "mensajes" | "mixto";
export const CANALES: { id: Canal; nombre: string }[] = [
  { id: "web", nombre: "Web" }, { id: "mensajes", nombre: "Mensajes" }, { id: "mixto", nombre: "Web y mensajes" },
];
export type FilaMeta = MetaMes & { canalPauta: Canal | null };

export type Indicador = "despacho" | "entrega" | "devolucion" | "pauta_web" | "pauta_mensajes" | "pauta_mixto" | "margen_bruto" | "gastos_fijos" | "reserva_caja" | "cumplimiento" | "guias_canceladas";
export type Umbrales = Partial<Record<Indicador, Umbral>>;
export const INDICADORES: { id: Indicador; nombre: string; sentido: Umbral["sentido"]; unidad: "pct" | "veces" }[] = [
  { id: "cumplimiento", nombre: "Cumplimiento de la meta a la fecha", sentido: "mayor", unidad: "pct" },
  { id: "despacho", nombre: "Tasa de despacho", sentido: "mayor", unidad: "pct" },
  { id: "entrega", nombre: "Tasa de entrega", sentido: "mayor", unidad: "pct" },
  { id: "devolucion", nombre: "Devolución", sentido: "menor", unidad: "pct" },
  { id: "pauta_web", nombre: "Pauta sobre venta · Web", sentido: "menor", unidad: "pct" },
  { id: "pauta_mensajes", nombre: "Pauta sobre venta · Mensajes", sentido: "menor", unidad: "pct" },
  { id: "pauta_mixto", nombre: "Pauta sobre venta · Web y mensajes", sentido: "menor", unidad: "pct" },
  { id: "margen_bruto", nombre: "Margen bruto por producto", sentido: "mayor", unidad: "pct" },
  { id: "gastos_fijos", nombre: "Gastos fijos sobre ventas", sentido: "menor", unidad: "pct" },
  { id: "reserva_caja", nombre: "Reserva de caja (veces los gastos fijos)", sentido: "mayor", unidad: "veces" },
  { id: "guias_canceladas", nombre: "Guías canceladas o anuladas sobre venta bruta", sentido: "menor", unidad: "pct" },
];
export const umbralPauta = (u: Umbrales, canal: Canal | null | undefined) => (canal ? u[`pauta_${canal}`] : undefined);

export type Gasto = { id: number; categoria: string; concepto: string; monto: number; estado: "pendiente" | "pagado"; recurrente: boolean; notas: string | null };
export const CATEGORIAS: { id: string; nombre: string }[] = [
  { id: "nomina", nombre: "Nómina" }, { id: "arriendo_bodega", nombre: "Arriendo y bodega" }, { id: "servicios", nombre: "Servicios" },
  { id: "software_apps", nombre: "Software y apps" }, { id: "honorarios_contabilidad", nombre: "Honorarios y contabilidad" },
  { id: "marketing_fijo", nombre: "Marketing fijo" }, { id: "financieros_bancarios", nombre: "Financieros y bancarios" },
  { id: "impuestos", nombre: "Impuestos" }, { id: "operativos", nombre: "Operativos" }, { id: "administrativos", nombre: "Administrativos" }, { id: "otros", nombre: "Otros" },
];
export const nombreCategoria = (id: string) => CATEGORIAS.find((c) => c.id === id)?.nombre ?? id;

// Costeo de un producto (por pedido despachado). vigenteDesde: un costo nuevo es una fila nueva y los meses anteriores conservan el suyo.
export type Producto = {
  id: number; producto: string; sku: string | null; nombreEffi: string | null; precio: number; costo: number; empaque: number; flete: number; fleteDevolucion: number;
  pctDevolucion: number; vigenteDesde: string; margenBruto: number; pctMargenBruto: number; cpaEquilibrio: number; cpaObjetivo: number | null;
};
export type SinCosto = { articulo: string; guias: number; unidades: number; precio: number | null; pctDevolucion: number | null; flete: number | null; fleteDevolucion: number | null };

// Flujo de caja: lo que se movió en el wallet en el mes (con signo) y lo que falta por cobrar, por ventanas de días.
export type Ventana = { guias: number; entregado: number; enProceso: number; cargos: number };
export type Flujo = { saldoWallet: number; mes: Record<string, number>; diasPago: number | null; tasaEntrega: number; ventanas: Ventana[] };
export type Saldo = { fecha: string; saldo: number };

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
export const nombreMes = (mes: string) => `${MESES[Number(mes.slice(5, 7)) - 1]} ${mes.slice(0, 4)}`;

// "$ 1.250.000" → 1250000. En pesos no hay decimales: puntos y comas son separadores. Vacío → null; texto raro → undefined.
export function leerPesos(t: string): number | null | undefined {
  const s = t.replace(/[$\s]/g, "");
  if (!s) return null;
  if (!/^\d+([.,]\d{3})*$/.test(s)) return undefined;
  return Number(s.replace(/[.,]/g, ""));
}
export const escribirPesos = (v: number | null | undefined) => (v == null ? "" : new Intl.NumberFormat("es-CO", { maximumFractionDigits: 0, useGrouping: true }).format(v));

// "8,5" → 8.5 (coma o punto decimal). Vacío → null; texto raro → undefined.
export function leerDecimal(t: string): number | null | undefined {
  const s = t.replace(/[%\s]/g, "").replace(",", ".");
  if (!s) return null;
  return /^\d+(\.\d+)?$/.test(s) ? Number(s) : undefined;
}
export const leerPct = (t: string) => { const v = leerDecimal(t); return v == null ? v : Math.round(v * 1e4) / 1e6; };
export const escribirDecimal = (v: number | null | undefined) => (v == null ? "" : String(Math.round(v * 1e4) / 1e4).replace(".", ","));
export const escribirPct = (v: number | null | undefined) => (v == null ? "" : escribirDecimal(v * 100));

export const cop = (v: number | null | undefined, compacto = false) => {
  if (v == null || !Number.isFinite(v)) return "—";
  return new Intl.NumberFormat("es-CO", { style: "currency", currency: "COP", currencyDisplay: "narrowSymbol", notation: compacto ? "compact" : "standard", maximumFractionDigits: compacto ? 1 : 0, minimumFractionDigits: 0 }).format(v);
};

// Los mensajes de la base que la persona puede resolver, en palabras.
export const errorLegible = (m: string) =>
  /row-level security|Sin permiso/i.test(m) ? "Solo el dueño y los socios pueden editar Control Financiero."
  : /duplicate key/i.test(m) ? "Ya existe un registro con ese mismo nombre."
  : /check constraint/i.test(m) ? "Hay un valor fuera de rango. Revisa los números." : m;
