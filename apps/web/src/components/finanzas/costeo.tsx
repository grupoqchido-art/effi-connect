"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { costeoProducto, semaforoFinanciero, type Umbral } from "@effi-connect/core";
import { createClient } from "@/lib/supabase/client";
import { entero, pct } from "@/lib/formato";
import { cop, errorLegible, escribirPct, escribirPesos, leerPct, leerPesos, nombreMes, type Producto, type SinCosto } from "@/lib/finanzas-tipos";
import { Chip, Panel, TablaScroll, Vacio } from "@/components/ui";
import { Aviso, Campo, CAMPO, CampoNumero, CampoPesos, Ventana } from "./campos";

// Un producto nuevo vale para todos los meses; un cambio de costo, desde el mes que se está viendo.
const SIEMPRE = "2000-01-01";
// Productos sin costo a la vista (los de más guías); el resto se despliega.
const VISIBLES = 6;
type Borrador = Partial<Producto> & { producto: string };

export function Costeo({ cuenta, mes, productos, sinCosto, umbral, editable }: {
  cuenta: string; mes: string; productos: Producto[]; sinCosto: SinCosto[]; umbral: Umbral | null; editable: boolean;
}) {
  const [form, setForm] = useState<Borrador | null>(null);
  const der = "text-right num";
  const agregarDe = (s: SinCosto) => setForm({
    producto: s.articulo, nombreEffi: s.articulo, precio: s.precio ?? undefined, flete: s.flete ?? undefined, fleteDevolucion: s.fleteDevolucion ?? undefined, pctDevolucion: s.pctDevolucion ?? undefined,
  });
  const filaSinCosto = (s: SinCosto) => (
    <li key={s.articulo} className="flex items-center justify-between gap-3 py-2.5">
      <div className="min-w-0"><div className="text-sm font-semibold break-words">{s.articulo}</div><div className="text-xs text-muted">{entero(s.guias)} {s.guias === 1 ? "guía" : "guías"} en los últimos 60 días</div></div>
      {editable && <button type="button" onClick={() => agregarDe(s)} className="btn-primary shrink-0 px-3.5 py-2 text-xs">Poner costo</button>}
    </li>
  );
  return (
    <>
      {sinCosto.length > 0 && (
        <Panel titulo="Productos despachados sin costo" detalle="Mientras falte el costo, la utilidad sale más alta de lo real." className="mb-4 border-l-4 border-l-amber">
          <ul className="divide-y divide-line">{sinCosto.slice(0, VISIBLES).map(filaSinCosto)}</ul>
          {sinCosto.length > VISIBLES && (
            <details className="mt-2 border-t border-line pt-2">
              <summary className="cursor-pointer py-2 text-sm text-blue-2">Ver {sinCosto.length - VISIBLES} más, con pocas guías</summary>
              <ul className="divide-y divide-line">{sinCosto.slice(VISIBLES).map(filaSinCosto)}</ul>
            </details>
          )}
        </Panel>
      )}
      <Panel titulo="Productos" detalle="CPA de equilibrio: lo máximo que puedes pagar por pedido despachado sin perder. CPA objetivo: además deja libres los gastos fijos y el margen neto de la meta."
        accion={editable && <button type="button" onClick={() => setForm({ producto: "" })} className="btn-primary inline-flex shrink-0 items-center gap-1.5 px-3.5 py-2 text-xs"><Plus size={14} /> Agregar</button>}>
        {productos.length === 0 ? <Vacio>Aún no hay productos con costo.</Vacio> : (
          <TablaScroll>
            <thead>
              <tr>
                <th className="sticky left-0 z-10 bg-panel">Producto</th><th className="text-right!">Precio</th><th className="text-right!">Costo</th><th className="text-right!">Empaque</th>
                <th className="text-right!">Flete</th><th className="text-right!">Devolución</th><th className="text-right!">Margen bruto</th><th className="text-right!">% margen</th>
                <th className="text-right!">CPA equilibrio</th><th className="text-right!">CPA objetivo</th>
              </tr>
            </thead>
            <tbody>
              {productos.map((p) => (
                <tr key={p.id}>
                  <td className="sticky left-0 z-10 max-w-40 bg-panel sm:max-w-64">
                    {editable
                      ? <button type="button" onClick={() => setForm(p)} className="inline-flex items-center gap-1.5 py-1.5 text-left font-semibold whitespace-normal text-blue-2" aria-label={`Editar ${p.producto}`}>{p.producto} <Pencil size={13} className="shrink-0" /></button>
                      : <span className="font-semibold whitespace-normal">{p.producto}</span>}
                    {p.vigenteDesde > SIEMPRE && <div className="text-xs text-muted">Desde {nombreMes(p.vigenteDesde)}</div>}
                  </td>
                  <td className={der}>{cop(p.precio)}</td><td className={der}>{cop(p.costo)}</td><td className={der}>{cop(p.empaque)}</td><td className={der}>{cop(p.flete)}</td>
                  <td className={der}>{pct(p.pctDevolucion)}</td><td className={der}>{cop(p.margenBruto)}</td>
                  <td className={der}><Chip s={semaforoFinanciero(p.pctMargenBruto, umbral)}>{pct(p.pctMargenBruto)}</Chip></td>
                  <td className={`${der} ${p.cpaEquilibrio < 0 ? "text-red" : ""}`}>{cop(p.cpaEquilibrio)}</td>
                  <td className={`${der} ${(p.cpaObjetivo ?? 0) < 0 ? "text-red" : ""}`}>{cop(p.cpaObjetivo)}</td>
                </tr>
              ))}
            </tbody>
          </TablaScroll>
        )}
        {productos.length > 0 && productos.every((p) => p.cpaObjetivo == null) && <p className="mt-3 text-xs text-muted">El CPA objetivo aparece cuando la meta del mes tiene venta, despacho, entrega, margen neto y gastos fijos.</p>}
      </Panel>
      {form && <FormProducto cuenta={cuenta} mes={mes} p={form} onCerrar={() => setForm(null)} />}
    </>
  );
}

function FormProducto({ cuenta, mes, p, onCerrar }: { cuenta: string; mes: string; p: Borrador; onCerrar: () => void }) {
  const router = useRouter();
  const [t, setT] = useState({
    producto: p.producto, sku: p.sku ?? "", nombreEffi: p.nombreEffi ?? "", precio: escribirPesos(p.precio), costo: escribirPesos(p.costo), empaque: escribirPesos(p.empaque),
    flete: escribirPesos(p.flete), fleteDevolucion: escribirPesos(p.fleteDevolucion), pctDevolucion: escribirPct(p.pctDevolucion),
  });
  const [corregir, setCorregir] = useState(false);
  const [borrar, setBorrar] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pon = (k: keyof typeof t) => (v: string) => setT((a) => ({ ...a, [k]: v }));
  const n = { precio: leerPesos(t.precio), costo: leerPesos(t.costo), empaque: leerPesos(t.empaque), flete: leerPesos(t.flete), fleteDevolucion: leerPesos(t.fleteDevolucion), pctDevolucion: leerPct(t.pctDevolucion) };
  const malo = Object.values(n).some((v) => v === undefined) || (n.pctDevolucion ?? 0) > 1;
  const falta = !t.producto.trim() || !n.precio || n.costo == null || malo;
  const calc = falta ? null : costeoProducto({ precio: n.precio!, costo: n.costo!, empaque: n.empaque ?? 0, flete: n.flete ?? 0, fleteDevolucion: n.fleteDevolucion ?? 0, pctDevolucion: n.pctDevolucion ?? 0 });
  const esteMes = `${mes}-01`;
  // Solo se pregunta si el costo guardado empezó antes del mes que se está viendo.
  const conHistoria = p.id != null && p.vigenteDesde! < esteMes;

  async function terminar(r: PromiseLike<{ error: { message: string } | null }>) {
    setOcupado(true); setError(null);
    const { error } = await r;
    setOcupado(false);
    if (error) return setError(errorLegible(error.message));
    router.refresh();
    onCerrar();
  }
  function guardar(e: React.FormEvent) {
    e.preventDefault();
    if (falta) return;
    const tabla = createClient().from("fin_productos_costeo");
    const fila = {
      sku: t.sku.trim() || null, nombre_effi: t.nombreEffi.trim() || null, precio_venta: n.precio, costo: n.costo, empaque: n.empaque ?? 0, flete: n.flete ?? 0,
      flete_devolucion: n.fleteDevolucion ?? 0, pct_devolucion: n.pctDevolucion ?? 0,
    };
    if (p.id == null) terminar(tabla.insert({ ...fila, cuenta, producto: t.producto.trim(), vigente_desde: SIEMPRE }));
    else if (conHistoria && !corregir) terminar(tabla.insert({ ...fila, cuenta, producto: p.producto, vigente_desde: esteMes }));
    else terminar(tabla.update(fila).eq("id", p.id));
  }

  return (
    <Ventana titulo={p.id == null ? "Nuevo producto" : p.producto} onCerrar={onCerrar}>
      <form onSubmit={guardar} className="space-y-3">
        {p.id == null && <Campo etiqueta="Producto"><input value={t.producto} onChange={(e) => pon("producto")(e.target.value)} maxLength={200} autoComplete="off" className={CAMPO} /></Campo>}
        <Campo etiqueta="Nombre en Effi" ayuda="Igual a como sale en la guía. Para un combo con su propio costo escribe la cantidad: 2 * Nombre.">
          <input value={t.nombreEffi} onChange={(e) => pon("nombreEffi")(e.target.value)} maxLength={300} autoComplete="off" placeholder={t.producto} className={CAMPO} />
        </Campo>
        <div className="grid grid-cols-2 gap-3">
          <CampoPesos etiqueta="Precio de venta" valor={t.precio} onValor={pon("precio")} />
          <CampoPesos etiqueta="Costo del producto" valor={t.costo} onValor={pon("costo")} />
          <CampoPesos etiqueta="Empaque" valor={t.empaque} onValor={pon("empaque")} />
          <CampoPesos etiqueta="Flete" valor={t.flete} onValor={pon("flete")} />
          <CampoPesos etiqueta="Flete de devolución" valor={t.fleteDevolucion} onValor={pon("fleteDevolucion")} ayuda="Extra que cobran si vuelve" />
          <CampoNumero etiqueta="Devolución esperada" valor={t.pctDevolucion} onValor={pon("pctDevolucion")} malo={n.pctDevolucion === undefined} ayuda={(n.pctDevolucion ?? 0) > 1 ? "Máximo 100 %" : undefined} />
          <Campo etiqueta="SKU (opcional)"><input value={t.sku} onChange={(e) => pon("sku")(e.target.value)} maxLength={100} autoComplete="off" className={CAMPO} /></Campo>
        </div>
        {calc && (
          <p className="rounded-xl bg-panel-2 p-3 text-sm">Margen bruto <b className="num">{cop(calc.margenBruto)}</b> ({pct(calc.pctMargenBruto)}) · CPA de equilibrio <b className="num">{cop(calc.cpaEquilibrio)}</b></p>
        )}
        {conHistoria && (
          <label className="flex items-start gap-2.5 py-1 text-sm">
            <input type="checkbox" checked={corregir} onChange={(e) => setCorregir(e.target.checked)} className="mt-0.5 size-5 shrink-0 accent-[var(--blue)]" />
            <span>Corregir también los meses anteriores<span className="block text-xs text-muted">Sin marcar, el cambio vale desde {nombreMes(mes)}.</span></span>
          </label>
        )}
        {error && <Aviso>{error}</Aviso>}
        <button type="submit" disabled={falta || ocupado} className="btn-primary w-full px-5 py-3 disabled:opacity-50">{ocupado ? "Guardando…" : "Guardar producto"}</button>
        {p.id != null && (borrar ? (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            ¿Eliminar el producto con todos sus costos, también los de meses anteriores?
            <button type="button" disabled={ocupado} onClick={() => terminar(createClient().from("fin_productos_costeo").delete().eq("cuenta", cuenta).eq("producto", p.producto))} className="rounded-full border border-red/50 px-3 py-1.5 font-semibold text-red">Eliminar</button>
            <button type="button" onClick={() => setBorrar(false)} className="px-2 py-1.5 text-muted">Cancelar</button>
          </div>
        ) : <button type="button" onClick={() => setBorrar(true)} className="inline-flex items-center gap-1.5 py-2 text-sm text-muted hover:text-red"><Trash2 size={15} /> Eliminar producto</button>)}
      </form>
    </Ventana>
  );
}
