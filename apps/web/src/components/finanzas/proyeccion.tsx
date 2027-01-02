"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { proyectarMes, ritmoRequerido, type AcumuladoMes, type MetaMes } from "@effi-connect/core";
import { createClient } from "@/lib/supabase/client";
import { pct } from "@/lib/formato";
import { CANALES, cop, errorLegible, escribirPct, escribirPesos, leerPct, leerPesos, type Canal, type FilaMeta } from "@/lib/finanzas-tipos";
import { Panel } from "@/components/ui";
import { Aviso, Campo, CAMPO, CampoNumero, CampoPesos } from "./campos";

const PCTS = [
  { k: "pctDespacho", col: "pct_despacho", nombre: "Despacho", ayuda: "De la venta bruta" },
  { k: "pctEntrega", col: "pct_entrega", nombre: "Entrega", ayuda: "De lo despachado" },
  { k: "pctPauta", col: "pct_pauta", nombre: "Pauta", ayuda: "De la venta bruta" },
  { k: "pctMargenBruto", col: "pct_margen_bruto", nombre: "Margen bruto", ayuda: "De lo entregado, antes de pauta y gastos" },
  { k: "pctMargenNeto", col: "pct_margen_neto", nombre: "Margen neto", ayuda: "De lo entregado; define el CPA objetivo" },
] as const;

// Metas del mes con la utilidad proyectada en vivo mientras se escribe.
export function Proyeccion({ cuenta, mes, meta, gastosMes, acumulado, corte, editable }: {
  cuenta: string; mes: string; meta: FilaMeta | null; gastosMes: number | null; acumulado: AcumuladoMes; corte: string | null; editable: boolean;
}) {
  const router = useRouter();
  const [venta, setVenta] = useState(escribirPesos(meta?.ventaBruta));
  const [ticket, setTicket] = useState(escribirPesos(meta?.ticketPromedio));
  const [cancelMax, setCancelMax] = useState(escribirPct(meta?.pctCancelacionesMax));
  const [gastos, setGastos] = useState(escribirPesos(meta?.gastosPresupuestados));
  const [canal, setCanal] = useState<Canal | "">(meta?.canalPauta ?? "");
  const [pcts, setPcts] = useState<Record<string, string>>(Object.fromEntries(PCTS.map((p) => [p.k, escribirPct(meta?.[p.k])])));
  const [estado, setEstado] = useState<"" | "guardando" | "listo">("");
  const [error, setError] = useState<string | null>(null);

  const valores = Object.fromEntries(PCTS.map((p) => [p.k, leerPct(pcts[p.k])])) as Record<(typeof PCTS)[number]["k"], number | null | undefined>;
  const v = leerPesos(venta), g = leerPesos(gastos), t = leerPesos(ticket), cMax = leerPct(cancelMax);
  const malo = v === undefined || g === undefined || t === undefined || cMax === undefined || (cMax ?? 0) > 1
    || PCTS.some((p) => valores[p.k] === undefined || (valores[p.k] ?? 0) > 1);
  const m: MetaMes = {
    ventaBruta: v ?? null, gastosPresupuestados: g ?? null, pctDespacho: valores.pctDespacho ?? null, pctEntrega: valores.pctEntrega ?? null,
    pctPauta: valores.pctPauta ?? null, pctMargenBruto: valores.pctMargenBruto ?? null, pctMargenNeto: valores.pctMargenNeto ?? null,
    ticketPromedio: t ?? null, pctCancelacionesMax: cMax ?? null,
  };
  const p = proyectarMes(m, gastosMes);
  const ritmo = ritmoRequerido(m.ventaBruta, acumulado.ventaBruta, mes, corte);
  const tocar = <T,>(f: (x: T) => void) => (x: T) => { setEstado(""); f(x); };

  async function guardar(e: React.FormEvent) {
    e.preventDefault();
    if (malo) return;
    setEstado("guardando"); setError(null);
    const { error } = await createClient().from("fin_metas_mensuales").upsert({
      cuenta, mes: `${mes}-01`, meta_venta_bruta: m.ventaBruta, canal_pauta: canal || null, gastos_fijos_presupuestados: m.gastosPresupuestados,
      meta_ticket_promedio: m.ticketPromedio, pct_cancelaciones_max: m.pctCancelacionesMax,
      ...Object.fromEntries(PCTS.map((x) => [x.col, m[x.k]])),
    });
    if (error) { setEstado(""); setError(errorLegible(error.message)); return; }
    setEstado("listo");
    router.refresh();
  }

  const linea = (nombre: string, valor: number | null, fuerte = false) => (
    <div className={`flex items-baseline justify-between gap-3 py-1.5 ${fuerte ? "border-t border-line mt-1 pt-2.5 font-semibold" : "text-sm"}`}>
      <span className={fuerte ? "" : "text-muted"}>{nombre}</span><span className="num">{cop(valor)}</span>
    </div>
  );

  return (
    <Panel titulo="Proyección del mes" detalle="La utilidad se calcula mientras escribes.">
      <form onSubmit={guardar} className="grid gap-5 lg:grid-cols-[3fr_2fr]">
        <div className="space-y-3">
          <CampoPesos etiqueta="Meta de venta bruta del mes" valor={venta} onValor={tocar(setVenta)} disabled={!editable} />
          <div className="grid grid-cols-2 gap-3">
            <CampoPesos etiqueta="Ticket promedio meta (COP)" valor={ticket} onValor={tocar(setTicket)} disabled={!editable} />
            <CampoNumero etiqueta="% cancelaciones máximo" ayuda={(cMax ?? 0) > 1 ? "Máximo 100 %" : "De la venta bruta"} malo={cMax === undefined}
              valor={cancelMax} onValor={tocar(setCancelMax)} disabled={!editable} />
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {PCTS.map((x) => (
              <CampoNumero key={x.k} etiqueta={x.nombre} ayuda={(valores[x.k] ?? 0) > 1 ? "Máximo 100 %" : x.ayuda} malo={valores[x.k] === undefined}
                valor={pcts[x.k]} onValor={tocar((t: string) => setPcts((a) => ({ ...a, [x.k]: t })))} disabled={!editable} />
            ))}
            <Campo etiqueta="Canal de la pauta" ayuda="Elige qué límite de semáforo se usa">
              <select value={canal} onChange={(e) => tocar(setCanal)(e.target.value as Canal | "")} disabled={!editable} className={CAMPO}>
                <option value="">Sin definir</option>
                {CANALES.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
              </select>
            </Campo>
          </div>
          <CampoPesos etiqueta="Gastos fijos presupuestados" valor={gastos} onValor={tocar(setGastos)} disabled={!editable}
            ayuda={gastosMes == null ? "Vacío = se suman los de Gastos Fijos (aún no hay)." : `Vacío = se usa lo registrado en Gastos Fijos: ${cop(gastosMes)}.`} />
          {error && <Aviso>{error}</Aviso>}
          {editable && (
            <button type="submit" disabled={malo || estado === "guardando"} className="btn-primary w-full px-5 py-2.5 text-sm disabled:opacity-50 sm:w-auto">
              {estado === "guardando" ? "Guardando…" : estado === "listo" ? "✓ Guardado" : "Guardar metas"}
            </button>
          )}
        </div>
        <div className="rounded-xl bg-panel-2 p-4 self-start">
          <div className="text-xs text-muted">Utilidad proyectada del mes</div>
          <div className={`num text-3xl font-semibold mt-1 ${p.utilidad != null && p.utilidad < 0 ? "text-red" : ""}`}>{cop(p.utilidad)}</div>
          <div className="text-xs text-muted mt-1 mb-3">
            {p.utilidad == null ? "Completa venta, despacho, entrega, pauta, margen bruto y gastos." : `${pct(p.pctUtilidad)} de lo entregado`}
          </div>
          {linea("Venta despachada", p.ventaDespachada)}
          {linea("Venta entregada", p.ventaEntregada)}
          {linea("Margen bruto", p.margenBruto)}
          {linea("− Pauta", p.pauta)}
          {linea("− Gastos fijos", p.gastos)}
          {linea("Ritmo diario requerido", ritmo, true)}
          <p className="text-xs text-muted">
            {m.ventaBruta == null ? "Venta bruta por día para llegar a la meta." : ritmo === 0 ? "La meta del mes ya se cumplió." : ritmo == null ? "El mes ya cerró." : "Venta bruta por día en lo que queda del mes."}
          </p>
        </div>
      </form>
    </Panel>
  );
}
