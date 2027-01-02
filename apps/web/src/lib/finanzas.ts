import "server-only";
import { cache } from "react";
import { corteDelMes, diaAnterior, type CanalesMes, type DiaFinanciero, type ExtraMes, type MetaMes, type ResultadoGuias, type Umbral } from "@effi-connect/core";
import { createClient, exigirModulo } from "@/lib/supabase/server";
import { hoyBogota } from "@/lib/filtros";
import type { FilaMeta, Flujo, Gasto, Indicador, Producto, Saldo, SinCosto, Umbrales } from "@/lib/finanzas-tipos";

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
    fecha: String(r.fecha), ventaBruta: num(r.venta_bruta), pedidosBrutos: num(r.pedidos_brutos), pauta: num(r.pauta), pautaManual: r.pauta_manual === true, notas: (r.notas as string | null) ?? null,
    despachadas: n0(r.despachadas), ventaDespachada: n0(r.venta_despachada), entregadas: n0(r.entregadas), ventaEntregada: n0(r.venta_entregada),
    devueltas: n0(r.devueltas), ventaDevuelta: n0(r.venta_devuelta), enProceso: n0(r.en_proceso), ventaEnProceso: n0(r.venta_en_proceso),
    generadas: n0(r.generadas), enTransito: n0(r.en_transito), enOficina: n0(r.en_oficina), conNovedad: n0(r.con_novedad),
    indemnizadas: n0(r.indemnizadas), recaudo: n0(r.recaudo),
  }));
  return { dias, error: error?.message ?? null };
});

export const metaDeFinanzas = cache(async (cuenta: string, mes: string): Promise<{ meta: FilaMeta | null; error: string | null }> => {
  const supabase = await createClient();
  const cols = "meta_venta_bruta,pct_despacho,pct_entrega,pct_pauta,canal_pauta,pct_margen_bruto,pct_margen_neto,gastos_fijos_presupuestados,meta_ticket_promedio,pct_cancelaciones_max";
  let { data, error } = await supabase.from("fin_metas_mensuales").select(cols).eq("cuenta", cuenta).eq("mes", `${mes}-01`).maybeSingle();
  if (error) {
    ({ data, error } = await supabase.from("fin_metas_mensuales")
      .select("meta_venta_bruta,pct_despacho,pct_entrega,pct_pauta,canal_pauta,pct_margen_bruto,pct_margen_neto,gastos_fijos_presupuestados")
      .eq("cuenta", cuenta).eq("mes", `${mes}-01`).maybeSingle());
  }
  if (!data) return { meta: null, error: error?.message ?? null };
  const meta: MetaMes = {
    ventaBruta: num(data.meta_venta_bruta), pctDespacho: num(data.pct_despacho), pctEntrega: num(data.pct_entrega), pctPauta: num(data.pct_pauta),
    pctMargenBruto: num(data.pct_margen_bruto), pctMargenNeto: num(data.pct_margen_neto), gastosPresupuestados: num(data.gastos_fijos_presupuestados),
    ticketPromedio: num((data as { meta_ticket_promedio?: unknown }).meta_ticket_promedio),
    pctCancelacionesMax: num((data as { pct_cancelaciones_max?: unknown }).pct_cancelaciones_max),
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

// Gastos fijos que se descuentan: los presupuestados en la meta o, si están vacíos, los registrados.
export const gastosDelMes = (meta: FilaMeta | null, gastos: Gasto[]) => meta?.gastosPresupuestados ?? totalGastos(gastos);

const PAGINA = 1000;
const ventaGuia = (r: { valor_recaudo: unknown; valor_declarado: unknown }) => {
  const recaudo = num(r.valor_recaudo), declarado = num(r.valor_declarado);
  return recaudo ? recaudo : (declarado ?? 0);
};

// Guías canceladas/anuladas y $ en tránsito: fin_diario las deja fuera o solo trae el conteo.
export const extraDeFinanzas = cache(async (cuenta: string, mes: string, corte: string | null): Promise<{ extra: ExtraMes | null; error: string | null }> => {
  if (!corte) return { extra: null, error: null };
  const supabase = await createClient();
  const extra: ExtraMes = { canceladas: 0, ventaCancelada: 0, ventaEnTransito: 0, guiasEnTransito: 0 };
  for (let desde = 0; ; desde += PAGINA) {
    const { data, error } = await supabase.from("v_guias")
      .select("estado_u,valor_recaudo,valor_declarado,anulada")
      .eq("cuenta", cuenta).gte("fecha_local", `${mes}-01`).lte("fecha_local", corte)
      .order("id").range(desde, desde + PAGINA - 1);
    if (error) return { extra: null, error: error.message };
    const filas = data ?? [];
    for (const r of filas) {
      const venta = ventaGuia(r);
      if (r.anulada || r.estado_u === "CANCELADA" || r.estado_u === "EXCLUIDA") {
        extra.canceladas += 1;
        extra.ventaCancelada += venta;
      } else if (r.estado_u === "EN_TRANSITO") {
        extra.guiasEnTransito += 1;
        extra.ventaEnTransito += venta;
      }
    }
    if (filas.length < PAGINA) break;
  }
  return { extra, error: null };
});

// Canales opcionales de la carga diaria. Si la migración aún no está, se sigue sin desglose.
export const canalesDeFinanzas = cache(async (cuenta: string, mes: string, corte: string | null): Promise<CanalesMes | null> => {
  if (!corte) return null;
  const supabase = await createClient();
  const { data, error } = await supabase.from("fin_control_diario")
    .select("pedidos_shopify,venta_shopify_cop,pedidos_whatsapp_otros,venta_whatsapp_otros_cop")
    .eq("cuenta", cuenta).gte("fecha", `${mes}-01`).lte("fecha", corte);
  if (error || !data) return null;
  const suma = (k: "pedidos_shopify" | "venta_shopify_cop" | "pedidos_whatsapp_otros" | "venta_whatsapp_otros_cop") => {
    const xs = data.filter((r) => r[k] != null);
    return xs.length ? xs.reduce((a, r) => a + Number(r[k]), 0) : null;
  };
  return {
    pedidosShopify: suma("pedidos_shopify"), ventaShopify: suma("venta_shopify_cop"),
    pedidosWhatsapp: suma("pedidos_whatsapp_otros"), ventaWhatsapp: suma("venta_whatsapp_otros_cop"),
  };
});

export const resultadoDeFinanzas = cache(async (cuenta: string, mes: string, corte: string | null): Promise<{ resultado: ResultadoGuias | null; error: string | null }> => {
  if (!corte) return { resultado: null, error: null };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("fin_resultado", { p_cuenta: cuenta, p_mes: `${mes}-01`, p_corte: corte });
  const r = data as Record<string, unknown> | null;
  if (!r) return { resultado: null, error: error?.message ?? null };
  return {
    error: null,
    resultado: {
      tasaEntrega: num(r.tasa_entrega), cargoEntrega: n0(r.cargo_entrega), cargoDevolucion: n0(r.cargo_devolucion), ventaEntregada: n0(r.venta_entregada),
      costoProducto: n0(r.costo_producto), empaque: n0(r.empaque), cargosEntregas: n0(r.cargos_entregas), cargosDevoluciones: n0(r.cargos_devoluciones),
      cargosEstimados: n0(r.cargos_estimados), procesoGuias: n0(r.proceso_guias), procesoVenta: n0(r.proceso_venta), procesoCosto: n0(r.proceso_costo),
      procesoEmpaque: n0(r.proceso_empaque), sinCostoEntregadas: n0(r.sin_costo_entregadas), sinCostoProceso: n0(r.sin_costo_proceso),
    },
  };
});

export async function costeoDeFinanzas(cuenta: string, mes: string): Promise<{ productos: Producto[]; sinCosto: SinCosto[]; error: string | null }> {
  const supabase = await createClient();
  const p = { p_cuenta: cuenta, p_mes: `${mes}-01` };
  const [a, b] = await Promise.all([supabase.rpc("fin_costeo", p), supabase.rpc("fin_sin_costo", p)]);
  return {
    error: a.error?.message ?? b.error?.message ?? null,
    productos: ((a.data ?? []) as Record<string, unknown>[]).map((r) => ({
      id: n0(r.id), producto: String(r.producto), sku: (r.sku as string | null) ?? null, nombreEffi: (r.nombre_effi as string | null) ?? null, precio: n0(r.precio_venta),
      costo: n0(r.costo), empaque: n0(r.empaque), flete: n0(r.flete), fleteDevolucion: n0(r.flete_devolucion), pctDevolucion: n0(r.pct_devolucion),
      vigenteDesde: String(r.vigente_desde), margenBruto: n0(r.margen_bruto), pctMargenBruto: n0(r.pct_margen_bruto), cpaEquilibrio: n0(r.cpa_equilibrio), cpaObjetivo: num(r.cpa_objetivo),
    })),
    sinCosto: ((b.data ?? []) as Record<string, unknown>[]).map((r) => ({
      articulo: String(r.articulo), guias: n0(r.guias), unidades: n0(r.unidades), precio: num(r.precio), pctDevolucion: num(r.pct_devolucion), flete: num(r.flete), fleteDevolucion: num(r.flete_devolucion),
    })),
  };
}

export async function flujoDeFinanzas(cuenta: string, mes: string): Promise<{ flujo: Flujo | null; saldo: Saldo | null; error: string | null }> {
  const supabase = await createClient();
  const [f, s] = await Promise.all([
    supabase.rpc("fin_flujo", { p_cuenta: cuenta, p_mes: `${mes}-01` }),
    supabase.from("fin_saldos").select("fecha,saldo_cop").eq("cuenta", cuenta).order("fecha", { ascending: false }).limit(1).maybeSingle(),
  ]);
  const r = f.data as { saldo_wallet: number; mes: Record<string, number>; dias_pago: number | null; tasa_entrega: number; ventanas: { guias: number; entregado: number; en_proceso: number; cargos: number }[] } | null;
  return {
    error: f.error?.message ?? s.error?.message ?? null,
    saldo: s.data ? { fecha: String(s.data.fecha), saldo: Number(s.data.saldo_cop) } : null,
    flujo: r && {
      saldoWallet: Number(r.saldo_wallet), mes: Object.fromEntries(Object.entries(r.mes).map(([k, v]) => [k, Number(v)])), diasPago: num(r.dias_pago), tasaEntrega: Number(r.tasa_entrega),
      ventanas: r.ventanas.map((v) => ({ guias: Number(v.guias), entregado: Number(v.entregado), enProceso: Number(v.en_proceso), cargos: Number(v.cargos) })),
    },
  };
}
