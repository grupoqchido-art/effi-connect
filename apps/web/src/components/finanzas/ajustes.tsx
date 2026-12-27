"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { SlidersHorizontal } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { errorLegible, escribirDecimal, escribirPct, INDICADORES, leerDecimal, leerPct, type Umbrales } from "@/lib/finanzas-tipos";
import { Punto } from "@/components/ui";
import { Aviso, BOTON, CAMPO, Ventana } from "./campos";

// Límites de los semáforos. Un indicador sin límites se muestra sin color.
export function Ajustes({ cuenta, umbrales }: { cuenta: string; umbrales: Umbrales }) {
  const [abierto, setAbierto] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setAbierto(true)} className={BOTON}><SlidersHorizontal size={16} /> Ajustes de semáforos</button>
      {abierto && <Formulario cuenta={cuenta} umbrales={umbrales} onCerrar={() => setAbierto(false)} />}
    </>
  );
}

function Formulario({ cuenta, umbrales, onCerrar }: { cuenta: string; umbrales: Umbrales; onCerrar: () => void }) {
  const router = useRouter();
  const [vals, setVals] = useState<Record<string, { verde: string; amarillo: string }>>(Object.fromEntries(INDICADORES.map((i) => {
    const e = i.unidad === "pct" ? escribirPct : escribirDecimal;
    return [i.id, { verde: e(umbrales[i.id]?.verde), amarillo: e(umbrales[i.id]?.amarillo) }];
  })));
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function guardar(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const poner: Record<string, unknown>[] = [], quitar: string[] = [];
    for (const i of INDICADORES) {
      const leer = i.unidad === "pct" ? leerPct : leerDecimal;
      const verde = leer(vals[i.id].verde), amarillo = leer(vals[i.id].amarillo);
      if (verde === undefined || amarillo === undefined) return setError(`${i.nombre}: escribe solo números.`);
      if (verde == null && amarillo == null) { if (umbrales[i.id]) quitar.push(i.id); continue; }
      if (verde == null || amarillo == null) return setError(`${i.nombre}: llena verde y amarillo, o deja los dos vacíos.`);
      if (i.sentido === "mayor" ? verde < amarillo : verde > amarillo) return setError(`${i.nombre}: el verde debe ser ${i.sentido === "mayor" ? "mayor" : "menor"} o igual que el amarillo.`);
      poner.push({ cuenta, indicador: i.id, sentido: i.sentido, verde, amarillo });
    }
    setGuardando(true);
    const t = createClient().from("fin_umbrales");
    const r1 = poner.length ? await t.upsert(poner) : { error: null };
    const r2 = !r1.error && quitar.length ? await createClient().from("fin_umbrales").delete().eq("cuenta", cuenta).in("indicador", quitar) : { error: null };
    setGuardando(false);
    const err = r1.error ?? r2.error;
    if (err) return setError(errorLegible(err.message));
    router.refresh();
    onCerrar();
  }

  return (
    <Ventana titulo="Límites de los semáforos" onCerrar={onCerrar}>
      <form onSubmit={guardar}>
        <p className="mb-3 text-xs text-muted">Lo que pase del límite amarillo sale en rojo. Si dejas un indicador vacío, se muestra sin color.</p>
        <div className="space-y-4">
          {INDICADORES.map((i) => (
            <fieldset key={i.id}>
              <legend className="mb-1 text-sm font-semibold">{i.nombre}</legend>
              <div className="grid grid-cols-2 gap-3">
                {(["verde", "amarillo"] as const).map((c) => (
                  <label key={c} className="block text-xs text-muted">
                    <span className="flex items-center gap-1.5"><Punto s={c === "verde" ? "verde" : "naranja"} /> {c === "verde" ? "Verde" : "Amarillo"} {i.sentido === "mayor" ? "desde" : "hasta"} ({i.unidad === "pct" ? "%" : "veces"})</span>
                    <input value={vals[i.id][c]} onChange={(e) => setVals((a) => ({ ...a, [i.id]: { ...a[i.id], [c]: e.target.value } }))}
                      aria-label={`${i.nombre}: ${c}`} inputMode="decimal" autoComplete="off" className={`${CAMPO} num mt-1`} />
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
        </div>
        {error && <div className="mt-4"><Aviso>{error}</Aviso></div>}
        <button type="submit" disabled={guardando} className="btn-primary mt-4 w-full px-5 py-3 disabled:opacity-50">{guardando ? "Guardando…" : "Guardar límites"}</button>
      </form>
    </Ventana>
  );
}
