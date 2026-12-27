import "server-only";
import { cache } from "react";
import { corteDelMes, diaAnterior, type DiaFinanciero, type MetaMes, type Umbral } from "@effi-connect/core";
import { createClient, exigirModulo } from "@/lib/supabase/server";
import { hoyBogota } from "@/lib/filtros";
import type { FilaMeta, Gasto, Indicador, Umbrales } from "@/lib/finanzas-tipos";

// Control Financiero trabaja con una tienda de Colombia y un mes: ?c=TIENDA_CO&m=2026-10. Si se llega desde otra pantalla
// con un periodo elegido (?h=), se abre el mes de ese periodo; sin nada, el mes de ayer (el último día cerrado).
type SP = Record<string, string | string[] | undefined>;
export type ContextoFin = {
  cuentas: string[]; cuenta: string | null; editable: boolean; mes: string; corte: string | null; ayer: string; hoy: string; error: string | null;
};

const MES_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export async function contextoFinanzas(sp: SP): Promise<ContextoFin> {
  await exigirModulo("finanzas");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("fin_contexto");
  const filas = (data ?? []) as { cuenta: string; editable: boolean }[];
  const pedida = typeof sp.c === "string" ? sp.c.split(",")[0] : null;
  const fila = filas.find((x) => x.cuenta === pedida) ?? filas[0] ?? null;
  const hoy = hoyBogota(), ayer = diaAnterior(hoy);
  const delPeriodo = typeof sp.h === "string" ? sp.h.slice(0, 7) : "";
  const pedido = typeof sp.m === "string" && MES_RE.test(sp.m) ? sp.m : MES_RE.test(delPeriodo) && delPeriodo < ayer.slice(0, 7) ? delPeriodo : ayer.slice(0, 7);
  return { cuentas: filas.map((x) => x.cuenta), cuenta: fila?.cuenta ?? null, editable: fila?.editable ?? false, mes: pedido, corte: corteDelMes(pedido, hoy), ayer, hoy, error: error?.message ?? null };
}

const num = (v: unknown) => (v == null ? null : Number(v));
const n0 = (v: unknown) => Number(v ?? 0);

export const diasDeFinanzas = cache(async (cuenta: string, mes: string): Promise<{ dias: DiaFinanciero[]; error: string | null }> => {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("fin_diario", { p_cuentas: [cuenta], p_mes: `${mes}-01` });
  const dias = ((data ?? []) as Record<string, unknown>[]).map((r) => ({
    fecha: String(r.fecha), ventaBruta: num(r.venta_bruta), pedidosBrutos: num(r.pedidos_brutos), pauta: num(r.pauta), notas: (r.notas as string | null) ?? null,
    despachadas: n0(r.despachadas), ventaDespachada: n0(r.venta_despachada), entregadas: n0(r.entregadas), ventaEntregada: n0(r.venta_entregada),
    devueltas: n0(r.devueltas), ventaDevuelta: n0(r.venta_devuelta), enProceso: n0(r.en_proceso), ventaEnProceso: n0(r.venta_en_proceso),
    generadas: n0(r.generadas), enTransito: n0(r.en_transito), enOficina: n0(r.en_oficina), conNovedad: n0(r.con_novedad),
    indemnizadas: n0(r.indemnizadas), recaudo: n0(r.recaudo),
  }));
  return { dias, error: error?.message ?? null };
});

export const metaDeFinanzas = cache(async (cuenta: string, mes: string): Promise<{ meta: FilaMeta | null; error: string | null }> => {
  const supabase = await createClient();
  const { data, error } = await supabase.from("fin_metas_mensuales")
    .select("meta_venta_bruta,pct_despacho,pct_entrega,pct_pauta,canal_pauta,pct_margen_bruto,pct_margen_neto,gastos_fijos_presupuestados")
    .eq("cuenta", cuenta).eq("mes", `${mes}-01`).maybeSingle();
  if (!data) return { meta: null, error: error?.message ?? null };
  const meta: MetaMes = {
    ventaBruta: num(data.meta_venta_bruta), pctDespacho: num(data.pct_despacho), pctEntrega: num(data.pct_entrega), pctPauta: num(data.pct_pauta),
    pctMargenBruto: num(data.pct_margen_bruto), pctMargenNeto: num(data.pct_margen_neto), gastosPresupuestados: num(data.gastos_fijos_presupuestados),
  };
  return { meta: { ...meta, canalPauta: data.canal_pauta as FilaMeta["canalPauta"] }, error: null };
});

export const umbralesDeFinanzas = cache(async (cuenta: string): Promise<Umbrales> => {
  const supabase = await createClient();
  const { data } = await supabase.from("fin_umbrales").select("indicador,sentido,verde,amarillo").eq("cuenta", cuenta);
  return Object.fromEntries((data ?? []).map((u) => [u.indicador as Indicador, { sentido: u.sentido as Umbral["sentido"], verde: Number(u.verde), amarillo: Number(u.amarillo) }]));
});

export const gastosDeFinanzas = cache(async (cuenta: string, mes: string): Promise<{ gastos: Gasto[]; error: string | null }> => {
  const supabase = await createClient();
  const { data, error } = await supabase.from("fin_gastos_mensuales").select("id,categoria,concepto,monto_cop,estado,recurrente,notas")
    .eq("cuenta", cuenta).eq("mes", `${mes}-01`).order("monto_cop", { ascending: false }).order("id");
  return { gastos: ((data ?? []) as (Omit<Gasto, "monto"> & { monto_cop: number })[]).map(({ monto_cop, ...g }) => ({ ...g, monto: Number(monto_cop) })), error: error?.message ?? null };
});

// Suma de los gastos registrados; null si el mes no tiene ninguno (no es lo mismo que cero).
export const totalGastos = (gastos: Gasto[]) => (gastos.length ? gastos.reduce((a, g) => a + g.monto, 0) : null);
