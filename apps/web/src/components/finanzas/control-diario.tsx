"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CalendarCheck, Pencil } from "lucide-react";
import { metaALaFecha, semaforoFinanciero, type DiaFinanciero, type Umbral } from "@effi-connect/core";
import { createClient } from "@/lib/supabase/client";
import { diaCorto, entero, pct } from "@/lib/formato";
import { CAMPO, Aviso, Campo, CampoPesos, Ventana } from "./campos";
import { cop, errorLegible, escribirPesos, leerPesos } from "@/lib/finanzas-tipos";
import { Chip, Panel, TablaScroll } from "@/components/ui";

// Tabla día por día: la venta bruta digitada, la pauta de Publicidad y lo que dice Effi. Se edita tocando el día.
export function ControlDiario({ cuenta, mes, dias, ayer, metaVenta, umbralPauta, editable }: {
  cuenta: string; mes: string; dias: DiaFinanciero[]; ayer: string; metaVenta: number | null; umbralPauta: Umbral | null; editable: boolean;
}) {
  const [fecha, setFecha] = useState<string | null>(null);
  const deAyer = dias.find((d) => d.fecha === ayer);
  const ayerListo = deAyer?.ventaBruta != null && deAyer.pauta != null;
  let bruta = 0, pauta = 0, brutaConPauta = 0, pautaConBruta = 0;
  const filas = dias.map((d) => {
    bruta += d.ventaBruta ?? 0; pauta += d.pauta ?? 0;
    if (d.ventaBruta != null && d.pauta != null) { brutaConPauta += d.ventaBruta; pautaConBruta += d.pauta; }
    const cerrado = d.fecha <= ayer, meta = metaALaFecha(metaVenta, mes, d.fecha);
    return {
      d, cerrado, pautaAcum: pauta, pctDia: d.ventaBruta && d.pauta != null ? d.pauta / d.ventaBruta : null,
      pctAcum: brutaConPauta ? pautaConBruta / brutaConPauta : null, cumple: cerrado && meta ? bruta / meta : null,
    };
  });
  const suma = (f: (d: DiaFinanciero) => number | null) => dias.reduce((a, d) => a + (f(d) ?? 0), 0);
  const der = "text-right num";

  return (
    <>
      {editable && deAyer && (
        <button type="button" onClick={() => setFecha(ayer)}
          className="btn-primary order-first flex w-full items-center justify-center gap-2 px-5 py-3.5 text-base sm:w-auto sm:self-start">
          <CalendarCheck size={20} /> {ayerListo ? `Editar cierre de ayer (${diaCorto(ayer)})` : `Cargar cierre de ayer (${diaCorto(ayer)})`}
        </button>
      )}
      <Panel titulo="Día por día"
        detalle={`La venta bruta se escribe aquí${editable ? " (toca un día para editarlo)" : ""} o se sube por archivo. La pauta sale de Publicidad. Despachado y entregado salen de Effi, por el día en que se creó la guía.`}>
        <TablaScroll>
          <thead>
            <tr>
              <th className="sticky left-0 z-10 bg-panel">Día</th>
              <th className="text-right!">Venta bruta</th><th className="text-right!">Despachada</th><th className="text-right!">Entregada</th>
              <th className="text-right!">Pauta</th><th className="text-right!">% pauta</th>
              <th className="text-right!">Pauta acumulada</th><th className="text-right!">% acumulado</th><th className="text-right!">Cumplimiento</th><th>Notas</th>
            </tr>
          </thead>
          <tbody>
            {filas.map(({ d, cerrado, pautaAcum, pctDia, pctAcum, cumple }) => {
              const falta = cerrado && <span className="font-sans text-xs text-muted">sin cargar</span>;
              return (
                <tr key={d.fecha} className={cerrado ? "" : "opacity-60"}>
                  <td className="sticky left-0 z-10 bg-panel">
                    {editable && d.fecha <= ayer ? (
                      <button type="button" onClick={() => setFecha(d.fecha)} className="inline-flex items-center gap-1.5 py-1.5 font-semibold text-blue-2" aria-label={`Editar ${diaCorto(d.fecha)}`}>
                        {diaCorto(d.fecha)} <Pencil size={13} />
                      </button>
                    ) : <span className="inline-block py-1.5">{diaCorto(d.fecha)}</span>}
                  </td>
                  <td className={der}>{d.ventaBruta == null ? falta : cop(d.ventaBruta)}</td>
                  <td className={der}>{d.despachadas ? <>{cop(d.ventaDespachada)} <span className="text-xs text-muted">({entero(d.despachadas)})</span></> : "—"}</td>
                  <td className={der}>{d.entregadas ? <>{cop(d.ventaEntregada)} <span className="text-xs text-muted">({entero(d.entregadas)})</span></> : "—"}</td>
                  <td className={der}>{d.pauta == null ? falta : cop(d.pauta)}{d.pautaManual && <div className="font-sans text-xs text-muted">a mano</div>}</td>
                  <td className={der}>{pctDia == null ? "" : <Chip s={semaforoFinanciero(pctDia, umbralPauta)}>{pct(pctDia)}</Chip>}</td>
                  <td className={der}>{cerrado ? cop(pautaAcum) : ""}</td>
                  <td className={der}>{cerrado && pctAcum != null ? <Chip s={semaforoFinanciero(pctAcum, umbralPauta)}>{pct(pctAcum)}</Chip> : ""}</td>
                  <td className={der}>{pct(cumple, 0) === "—" ? "" : pct(cumple, 0)}</td>
                  <td className="max-w-48 truncate text-xs text-muted" title={d.notas ?? undefined}>{d.notas}</td>
                </tr>
              );
            })}
            <tr className="font-semibold">
              <td className="sticky left-0 z-10 bg-panel">Total</td>
              <td className={der}>{cop(suma((d) => d.ventaBruta))}</td><td className={der}>{cop(suma((d) => d.ventaDespachada))}</td>
              <td className={der}>{cop(suma((d) => d.ventaEntregada))}</td><td className={der}>{cop(suma((d) => d.pauta))}</td><td colSpan={5} />
            </tr>
          </tbody>
        </TablaScroll>
        <p className="mt-3 text-xs text-muted">Cumplimiento = venta bruta acumulada frente a la parte de la meta que ya debería ir ese día. Un día sin cargar no cuenta en el % de pauta.</p>
      </Panel>
      {fecha && <CierreDia key={fecha} cuenta={cuenta} dia={dias.find((d) => d.fecha === fecha)!} onCerrar={() => setFecha(null)} />}
    </>
  );
}

function CierreDia({ cuenta, dia, onCerrar }: { cuenta: string; dia: DiaFinanciero; onCerrar: () => void }) {
  const router = useRouter();
  const [venta, setVenta] = useState(escribirPesos(dia.ventaBruta));
  const [pauta, setPauta] = useState(dia.pautaManual ? escribirPesos(dia.pauta) : "");
  const [pedidos, setPedidos] = useState(escribirPesos(dia.pedidosBrutos));
  const [notas, setNotas] = useState(dia.notas ?? "");
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const v = leerPesos(venta), p = leerPesos(pauta), n = leerPesos(pedidos);
  const malo = v === undefined || p === undefined || n === undefined;
  const usada = p ?? (dia.pautaManual ? null : dia.pauta);

  async function guardar(e: React.FormEvent) {
    e.preventDefault();
    if (malo) return;
    setGuardando(true); setError(null);
    const { error } = await createClient().from("fin_control_diario")
      .upsert({ cuenta, fecha: dia.fecha, venta_bruta_cop: v, pauta_cop: p, pedidos_brutos: n, notas: notas.trim() || null });
    setGuardando(false);
    if (error) { setError(errorLegible(error.message)); return; }
    router.refresh();
    onCerrar();
  }

  return (
    <Ventana titulo={`Cierre del ${diaCorto(dia.fecha)}`} onCerrar={onCerrar}>
      <form onSubmit={guardar} className="space-y-3">
        <CampoPesos etiqueta="Venta bruta del día" valor={venta} onValor={setVenta} foco ayuda="Todos los pedidos creados en las tiendas y el chat." />
        <CampoPesos etiqueta="Corregir la pauta (opcional)" valor={pauta} onValor={setPauta} 
          ayuda={dia.pautaManual ? "Escrita a mano. Bórrala para volver a la de Publicidad." : dia.pauta != null ? `Ya viene de Publicidad: ${cop(dia.pauta)}. Escribe solo si quieres corregirla.` : "Llega sola desde Publicidad. Escribe solo si quieres corregirla."} />
        <Campo etiqueta="Pedidos (opcional)" error={n === undefined}>
          <input value={pedidos} onChange={(e) => setPedidos(e.target.value)} inputMode="numeric" autoComplete="off" className={`${CAMPO} num`} />
        </Campo>
        <Campo etiqueta="Notas (opcional)">
          <textarea value={notas} onChange={(e) => setNotas(e.target.value)} rows={2} maxLength={1000} className={CAMPO} />
        </Campo>
        {v != null && v > 0 && usada != null && <p className="text-sm">Pauta sobre venta: <b className="num">{pct(usada / v)}</b></p>}
        {error && <Aviso>{error}</Aviso>}
        <button type="submit" disabled={malo || guardando} className="btn-primary w-full px-5 py-3 disabled:opacity-50">{guardando ? "Guardando…" : "Guardar cierre"}</button>
      </form>
    </Ventana>
  );
}
