"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Play } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { dinero, entero, fechaHora, haceCuanto } from "@/lib/formato";

// Corte de guías en simulación: resumen del último corte (qué saldría, qué se retiene y por qué) y la lista de
// remisiones con la dirección que iría en la guía. El dueño puede correr un corte en el momento.

type Decision = "GENERAR" | "RETENER" | "DIFERIDO";
type Fila = {
  remision: string; fecha: string | null; cliente: string | null; centro_costos: string | null; ciudad: string | null;
  departamento: string | null; total: number; direccion: string; decision: Decision; motivo?: string;
  direccion_guia?: string; acortada?: boolean; transportadora?: string; motivo_transportadora?: string; servicio?: string;
};
type Resumen = {
  remisiones?: number; generar?: number; retener?: number; diferido?: number; acortadas?: number;
  por_motivo?: Record<string, number>; por_transportadora?: Record<string, number>; tope?: number;
};
type Corte = { id: number; creado_en: string; origen: string; resumen: Resumen; filas?: Fila[]; error: string | null };
export type DatosCorte = { ultimo: Corte | null; anteriores: Corte[] };

const COLOR: Record<Decision, string> = { GENERAR: "text-green", RETENER: "text-red", DIFERIDO: "text-amber" };
const ETIQUETA: Record<Decision, string> = { GENERAR: "Saldría", RETENER: "Se retiene", DIFERIDO: "Siguiente corte" };

export function CorteGuias({ cuenta, esDueno, datos }: { cuenta: string; esDueno: boolean; datos: DatosCorte }) {
  const router = useRouter();
  const [filtro, setFiltro] = useState<Decision | "TODAS" | "ACORTADAS">("TODAS");
  const [buscar, setBuscar] = useState("");
  const [estado, setEstado] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const corte = datos.ultimo;
  const r = corte?.resumen ?? {};
  const filas = useMemo(() => {
    const q = buscar.trim().toLowerCase();
    return (corte?.filas ?? []).filter((f) =>
      (filtro === "TODAS" || (filtro === "ACORTADAS" ? f.acortada : f.decision === filtro)) &&
      (!q || [f.remision, f.cliente, f.ciudad, f.direccion, f.motivo, f.transportadora].some((x) => String(x ?? "").toLowerCase().includes(q))));
  }, [corte, filtro, buscar]);

  async function simular() {
    setError(null);
    setEstado("Corriendo el corte en simulación… tarda uno o dos minutos.");
    const { error: e } = await createClient().rpc("guias_simular_ahora", { p_cuenta: cuenta });
    if (e) { setEstado(null); return setError(e.message); }
    const antes = corte?.id ?? 0;
    let n = 0;
    const t = setInterval(async () => {
      router.refresh();
      const { data } = await createClient().rpc("guias_ultimo_corte", { p_cuenta: cuenta });
      if (((data as DatosCorte | null)?.ultimo?.id ?? 0) > antes || ++n >= 40) {
        clearInterval(t);
        setEstado(null);
        router.refresh();
      }
    }, 5000);
  }

  return (
    <div className="space-y-4">
      <div className="card p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="relative inline-flex size-3 rounded-full bg-amber" />
          <div>
            <div className="font-semibold">Modo: Simulación</div>
            <div className="text-xs text-muted">
              {corte ? <>Último corte {fechaHora(corte.creado_en)} ({haceCuanto(corte.creado_en)}){corte.origen === "manual" ? " · corrido a mano" : ""}</> : "Todavía no hay cortes."}
            </div>
          </div>
        </div>
        {esDueno && (
          <button onClick={simular} disabled={!!estado}
            className="inline-flex items-center gap-2 rounded-full bg-green px-5 py-2.5 text-sm font-bold text-black disabled:opacity-50">
            <Play className="size-4" /> Simular corte ahora
          </button>
        )}
      </div>
      {estado && <p className="text-sm text-amber">{estado}</p>}
      {error && <p className="text-sm text-red">{error}</p>}
      {corte?.error && <div className="card p-4 text-sm text-red">El último corte falló: {corte.error}</div>}

      {corte && !corte.error && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Cuadro titulo="Remisiones sin guía" valor={r.remisiones} nota="vigentes, últimos 30 días" />
            <Cuadro titulo="Saldrían" valor={r.generar} nota={`${entero(r.acortadas ?? 0)} con dirección acortada`} color="text-green" />
            <Cuadro titulo="Se retienen" valor={r.retener} nota="con el motivo de cada una" color="text-red" />
            <Cuadro titulo="Siguiente corte" valor={r.diferido} nota={`tope de ${entero(r.tope ?? 150)} por corte`} color="text-amber" />
          </div>
          <div className="grid md:grid-cols-2 gap-3">
            <Lista titulo="Por qué se retienen" datos={r.por_motivo} vacio="Ninguna retenida." />
            <Lista titulo="Transportadoras" datos={r.por_transportadora} vacio="Ninguna saldría." />
          </div>

          <div className="card p-4 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              {(["TODAS", "GENERAR", "RETENER", "DIFERIDO", "ACORTADAS"] as const).map((k) => (
                <button key={k} onClick={() => setFiltro(k)}
                  className={`rounded-full border px-3 py-1 text-sm ${filtro === k ? "border-green text-green" : "border-line text-muted"}`}>
                  {k === "TODAS" ? "Todas" : k === "ACORTADAS" ? "Dirección acortada" : ETIQUETA[k]}
                </button>
              ))}
              <input value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Buscar remisión, cliente, ciudad…"
                className="ml-auto rounded-full border border-line bg-transparent px-3 py-1 text-sm min-w-56" />
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-muted">
                  <tr><th className="py-2 pr-3">Remisión</th><th className="pr-3">Cliente y ciudad</th><th className="pr-3">Decisión</th><th className="pr-3">Dirección</th><th className="pr-3">Transportadora</th><th className="text-right">Total</th></tr>
                </thead>
                <tbody>
                  {filas.map((f) => (
                    <tr key={f.remision} className="border-t border-line align-top">
                      <td className="py-2 pr-3 font-mono text-xs whitespace-nowrap">{f.remision}<div className="text-muted">{fechaHora(f.fecha ? `${String(f.fecha).replace(" ", "T")}Z` : null)}</div></td>
                      <td className="pr-3">{f.cliente ?? "—"}<div className="text-xs text-muted">{f.ciudad ?? "sin ciudad"}{f.departamento ? `, ${f.departamento}` : ""}</div></td>
                      <td className="pr-3"><span className={`font-semibold ${COLOR[f.decision]}`}>{ETIQUETA[f.decision]}</span>{f.motivo && <div className="text-xs text-muted max-w-56">{f.motivo}</div>}</td>
                      <td className="pr-3 max-w-md">
                        {f.direccion_guia && f.acortada ? (
                          <><div className="text-xs text-muted line-through">{f.direccion}</div><div>{f.direccion_guia}</div></>
                        ) : (f.direccion_guia ?? f.direccion) || "—"}
                      </td>
                      <td className="pr-3">{f.transportadora ?? "—"}{f.motivo_transportadora && <div className="text-xs text-muted max-w-48">{f.motivo_transportadora}{f.servicio === "SIN RECAUDO" ? " · SIN RECAUDO" : ""}</div>}</td>
                      <td className="text-right num whitespace-nowrap">{dinero(f.total, cuenta)}</td>
                    </tr>
                  ))}
                  {filas.length === 0 && <tr><td colSpan={6} className="py-6 text-center text-muted">Nada para mostrar con este filtro.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {!corte && (
        <div className="card p-10 text-center">
          <p className="font-display text-xl font-semibold">Todavía no hay cortes</p>
          <p className="text-sm text-muted mt-1">{esDueno ? "Pulsa «Simular corte ahora» para ver el primero." : "El primero sale en el próximo horario de corte."}</p>
        </div>
      )}

      {datos.anteriores.length > 0 && (
        <div className="card p-4">
          <h2 className="font-display font-semibold mb-2">Cortes anteriores</h2>
          <ul className="text-sm space-y-1">
            {datos.anteriores.map((c) => (
              <li key={c.id} className="flex flex-wrap gap-x-4 text-muted">
                <span>{fechaHora(c.creado_en)}</span>
                {c.error ? <span className="text-red">falló</span> : (
                  <><span>{entero(c.resumen.generar ?? 0)} saldrían</span><span>{entero(c.resumen.retener ?? 0)} retenidas</span><span>{entero(c.resumen.diferido ?? 0)} al siguiente</span></>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function Cuadro({ titulo, valor, nota, color = "" }: { titulo: string; valor?: number; nota: string; color?: string }) {
  return (
    <div className="card p-4">
      <div className="text-xs text-muted">{titulo}</div>
      <div className={`font-display text-3xl font-semibold mt-1 ${color}`}>{entero(valor ?? 0)}</div>
      <div className="text-xs text-muted mt-1">{nota}</div>
    </div>
  );
}

function Lista({ titulo, datos, vacio }: { titulo: string; datos?: Record<string, number>; vacio: string }) {
  const filas = Object.entries(datos ?? {}).sort((a, b) => b[1] - a[1]);
  return (
    <div className="card p-4">
      <h2 className="font-display font-semibold mb-2">{titulo}</h2>
      {filas.length === 0 ? <p className="text-sm text-muted">{vacio}</p> : (
        <ul className="text-sm space-y-1">
          {filas.map(([k, n]) => <li key={k} className="flex justify-between gap-3"><span>{k}</span><span className="num font-semibold">{entero(n)}</span></li>)}
        </ul>
      )}
    </div>
  );
}
