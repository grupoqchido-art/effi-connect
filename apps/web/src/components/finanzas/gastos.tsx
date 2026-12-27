"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Copy, Pencil, Plus, Repeat, Trash2 } from "lucide-react";
import { moverMes, type ColorSemaforo } from "@effi-connect/core";
import { createClient } from "@/lib/supabase/client";
import { pct } from "@/lib/formato";
import { CATEGORIAS, cop, errorLegible, escribirPesos, leerPesos, nombreCategoria, nombreMes, type Gasto } from "@/lib/finanzas-tipos";
import { Kpi, Panel, Vacio } from "@/components/ui";
import { Aviso, BOTON, Campo, CAMPO, CampoPesos, Ventana } from "./campos";

export function Gastos({ cuenta, mes, gastos, peso, editable }: {
  cuenta: string; mes: string; gastos: Gasto[]; editable: boolean;
  peso: { valor: number | null; base: string; color: ColorSemaforo };
}) {
  const router = useRouter();
  const [editando, setEditando] = useState<Gasto | "nuevo" | null>(null);
  const [borrando, setBorrando] = useState<number | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [mensaje, setMensaje] = useState<{ error: boolean; texto: string } | null>(null);
  const total = gastos.reduce((a, g) => a + g.monto, 0);
  const pagado = gastos.filter((g) => g.estado === "pagado").reduce((a, g) => a + g.monto, 0);
  const porCategoria = CATEGORIAS.map((c) => ({ ...c, monto: gastos.filter((g) => g.categoria === c.id).reduce((a, g) => a + g.monto, 0) }))
    .filter((c) => c.monto > 0).sort((a, b) => b.monto - a.monto);
  const anterior = nombreMes(moverMes(mes, -1));

  async function hacer(f: () => PromiseLike<{ error: { message: string } | null }>, listo?: string) {
    setOcupado(true); setMensaje(null);
    const { error } = await f();
    setOcupado(false);
    setMensaje(error ? { error: true, texto: errorLegible(error.message) } : listo ? { error: false, texto: listo } : null);
    if (!error) { setBorrando(null); router.refresh(); }
  }
  const tabla = () => createClient().from("fin_gastos_mensuales");
  async function copiar() {
    setOcupado(true); setMensaje(null);
    const { data, error } = await createClient().rpc("fin_copiar_gastos", { p_cuenta: cuenta, p_mes: `${mes}-01` });
    setOcupado(false);
    if (error) return setMensaje({ error: true, texto: errorLegible(error.message) });
    setMensaje({ error: false, texto: data ? `Se ${data === 1 ? "copió 1 gasto" : `copiaron ${data} gastos`} de ${anterior}, en pendiente.` : `No hay gastos recurrentes nuevos para copiar de ${anterior}.` });
    router.refresh();
  }

  return (
    <>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi etiqueta="Gastos del mes" valor={cop(total)} acento />
        <Kpi etiqueta="Peso sobre ventas" valor={pct(peso.valor)} semaforo={peso.color} nota={peso.base} />
        <Kpi etiqueta="Pagado" valor={cop(pagado)} />
        <Kpi etiqueta="Pendiente" valor={cop(total - pagado)} />
      </div>
      {editable && (
        <div className="my-4 grid grid-cols-1 gap-2 sm:flex">
          <button type="button" onClick={() => setEditando("nuevo")} className="btn-primary inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-sm"><Plus size={16} /> Agregar gasto</button>
          <button type="button" onClick={copiar} disabled={ocupado} className={BOTON}><Copy size={16} /> Copiar mes anterior</button>
        </div>
      )}
      {mensaje && <div className="my-3">{mensaje.error ? <Aviso>{mensaje.texto}</Aviso> : <p role="status" className="text-sm">{mensaje.texto}</p>}</div>}
      <div className="mt-3 grid items-start gap-3 lg:grid-cols-[3fr_2fr]">
        <Panel titulo="Gastos">
          {gastos.length === 0 ? <Vacio>Sin gastos en {nombreMes(mes)}.{editable && " Agrega el primero o copia los recurrentes del mes anterior."}</Vacio> : (
            <ul className="divide-y divide-line">
              {gastos.map((g) => (
                <li key={g.id} className="py-3 first:pt-0 last:pb-0">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="font-semibold break-words">{g.concepto}</div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted">
                        {nombreCategoria(g.categoria)}{g.recurrente && <span className="inline-flex items-center gap-1"><Repeat size={12} /> recurrente</span>}
                      </div>
                      {g.notas && <div className="mt-1 text-xs text-muted break-words">{g.notas}</div>}
                    </div>
                    <div className="num shrink-0 font-semibold">{cop(g.monto)}</div>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <button type="button" disabled={!editable || ocupado} aria-pressed={g.estado === "pagado"}
                      onClick={() => hacer(() => tabla().update({ estado: g.estado === "pagado" ? "pendiente" : "pagado" }).eq("id", g.id))}
                      className={`rounded-full border px-3 py-1.5 text-xs font-semibold ${g.estado === "pagado" ? "border-green/50 text-green" : "border-amber/50 text-amber"}`}>
                      {g.estado === "pagado" ? "✓ Pagado" : editable ? "Pendiente · marcar pagado" : "Pendiente"}
                    </button>
                    {editable && (borrando === g.id ? (
                      <span className="flex items-center gap-2 text-xs">
                        ¿Eliminar este gasto?
                        <button type="button" disabled={ocupado} onClick={() => hacer(() => tabla().delete().eq("id", g.id))} className="rounded-full border border-red/50 px-3 py-1.5 font-semibold text-red">Eliminar</button>
                        <button type="button" onClick={() => setBorrando(null)} className="px-2 py-1.5 text-muted">Cancelar</button>
                      </span>
                    ) : (
                      <span className="ml-auto flex">
                        <button type="button" onClick={() => setEditando(g)} className="p-2 text-muted hover:text-text" aria-label={`Editar ${g.concepto}`}><Pencil size={16} /></button>
                        <button type="button" onClick={() => setBorrando(g.id)} className="p-2 text-muted hover:text-red" aria-label={`Eliminar ${g.concepto}`}><Trash2 size={16} /></button>
                      </span>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        {porCategoria.length > 0 && (
          <Panel titulo="Por categoría">
            <ul className="space-y-3">
              {porCategoria.map((c) => (
                <li key={c.id}>
                  <div className="flex justify-between gap-3 text-sm"><span>{c.nombre}</span><span className="num">{cop(c.monto)} <span className="text-xs text-muted">{pct(c.monto / total, 0)}</span></span></div>
                  <div className="mt-1.5 h-2 rounded-r bg-tint/5"><div className="h-full rounded-r bg-blue-2" style={{ width: `${(c.monto / porCategoria[0].monto) * 100}%` }} /></div>
                </li>
              ))}
            </ul>
          </Panel>
        )}
      </div>
      {editando && <FormGasto cuenta={cuenta} mes={mes} gasto={editando === "nuevo" ? null : editando} onCerrar={() => setEditando(null)} />}
    </>
  );
}

function FormGasto({ cuenta, mes, gasto, onCerrar }: { cuenta: string; mes: string; gasto: Gasto | null; onCerrar: () => void }) {
  const router = useRouter();
  const [concepto, setConcepto] = useState(gasto?.concepto ?? "");
  const [categoria, setCategoria] = useState(gasto?.categoria ?? "");
  const [monto, setMonto] = useState(escribirPesos(gasto?.monto));
  const [recurrente, setRecurrente] = useState(gasto?.recurrente ?? true);
  const [pagado, setPagado] = useState(gasto?.estado === "pagado");
  const [notas, setNotas] = useState(gasto?.notas ?? "");
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const m = leerPesos(monto);
  const falta = !concepto.trim() || !categoria || m == null;

  async function guardar(e: React.FormEvent) {
    e.preventDefault();
    if (falta) return;
    setGuardando(true); setError(null);
    const fila = { concepto: concepto.trim(), categoria, monto_cop: m, recurrente, estado: pagado ? "pagado" : "pendiente", notas: notas.trim() || null };
    const t = createClient().from("fin_gastos_mensuales");
    const { error } = gasto ? await t.update(fila).eq("id", gasto.id) : await t.insert({ ...fila, cuenta, mes: `${mes}-01` });
    setGuardando(false);
    if (error) { setError(errorLegible(error.message)); return; }
    router.refresh();
    onCerrar();
  }
  const casilla = (on: boolean, poner: (v: boolean) => void, texto: string) => (
    <label className="flex items-center gap-2.5 py-1 text-sm"><input type="checkbox" checked={on} onChange={(e) => poner(e.target.checked)} className="size-5 accent-[var(--blue)]" /> {texto}</label>
  );

  return (
    <Ventana titulo={gasto ? "Editar gasto" : `Nuevo gasto de ${nombreMes(mes)}`} onCerrar={onCerrar}>
      <form onSubmit={guardar} className="space-y-3">
        <Campo etiqueta="Concepto"><input value={concepto} onChange={(e) => setConcepto(e.target.value)} maxLength={200} autoComplete="off" className={CAMPO} /></Campo>
        <Campo etiqueta="Categoría">
          <select value={categoria} onChange={(e) => setCategoria(e.target.value)} className={CAMPO}>
            <option value="" disabled>Elige una</option>
            {CATEGORIAS.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
          </select>
        </Campo>
        <CampoPesos etiqueta="Monto del mes" valor={monto} onValor={setMonto} />
        {casilla(recurrente, setRecurrente, "Se repite cada mes (se copia con “Copiar mes anterior”)")}
        {casilla(pagado, setPagado, "Ya está pagado")}
        <Campo etiqueta="Notas (opcional)"><textarea value={notas} onChange={(e) => setNotas(e.target.value)} rows={2} maxLength={1000} className={CAMPO} /></Campo>
        {error && <Aviso>{error}</Aviso>}
        <button type="submit" disabled={falta || guardando} className="btn-primary w-full px-5 py-3 disabled:opacity-50">{guardando ? "Guardando…" : "Guardar gasto"}</button>
      </form>
    </Ventana>
  );
}
