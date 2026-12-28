import Link from "next/link";
import { acumularMes, columnasPyg, proyectarMes, semaforoFinanciero, utilidadMes, type ColumnaPyg } from "@effi-connect/core";
import { contextoFinanzas, diasDeFinanzas, flujoDeFinanzas, gastosDeFinanzas, gastosDelMes, metaDeFinanzas, resultadoDeFinanzas, umbralesDeFinanzas } from "@/lib/finanzas";
import { cop, nombreMes } from "@/lib/finanzas-tipos";
import { diaCorto, entero, pct } from "@/lib/formato";
import { Chip, Kpi, Panel, TablaScroll, Vacio } from "@/components/ui";
import { MarcoFinanzas } from "@/components/finanzas/marco";
import { EditarSaldo } from "@/components/finanzas/saldo";

// La cascada: de venta bruta a utilidad neta. "resta" se escribe con signo menos; "total" va en negrita.
const FILAS: { k: keyof ColumnaPyg; nombre: string; tipo: "resta" | "total"; detalle?: string }[] = [
  { k: "ventaBruta", nombre: "Venta bruta", tipo: "total" },
  { k: "canceladas", nombre: "Cancelaciones", tipo: "resta", detalle: "Vendido que no se despachó" },
  { k: "despachada", nombre: "Venta despachada", tipo: "total" },
  { k: "devoluciones", nombre: "Devoluciones", tipo: "resta" },
  { k: "enProceso", nombre: "Aún en proceso", tipo: "resta" },
  { k: "entregada", nombre: "Venta entregada", tipo: "total" },
  { k: "costo", nombre: "Costo de producto", tipo: "resta", detalle: "Mercancía y empaque" },
  { k: "fletes", nombre: "Fletes y devoluciones", tipo: "resta", detalle: "Cargos del wallet" },
  { k: "margenBruto", nombre: "Margen bruto", tipo: "total" },
  { k: "pauta", nombre: "Pauta", tipo: "resta" },
  { k: "gastos", nombre: "Gastos fijos", tipo: "resta", detalle: "Del mes completo" },
  { k: "utilidad", nombre: "Utilidad neta", tipo: "total" },
];
const VENTANAS = ["Próximos 7 días", "En 8 a 15 días", "En 16 a 30 días", "En más de 30 días"];
const MOVIMIENTOS: [string, string][] = [
  ["recaudo", "Recaudo de entregas"], ["indemnizaciones", "Indemnizaciones"], ["cargos", "Fletes y cargos"], ["otros", "Otros movimientos"],
  ["retiros", "Retiros a banco"], ["transferencias", "Transferencias entre wallets"],
];

export default async function PygPage({ searchParams }: PageProps<"/control-financiero/pyg">) {
  const x = await contextoFinanzas(await searchParams);
  const { cuenta, mes, corte } = x;
  const marco = <MarcoFinanzas titulo="PyG y Flujo de Caja" cuentas={x.cuentas} cuenta={cuenta} mes={mes} corte={corte} ayer={x.ayer} />;
  if (!cuenta) return <>{marco}<Vacio>{x.error ?? "No tienes tiendas de Colombia en Control Financiero."}</Vacio></>;
  const [{ dias, error }, { meta }, { gastos }, umbrales, { resultado, error: e2 }, { flujo, saldo, error: e3 }] = await Promise.all([
    diasDeFinanzas(cuenta, mes), metaDeFinanzas(cuenta, mes), gastosDeFinanzas(cuenta, mes), umbralesDeFinanzas(cuenta),
    resultadoDeFinanzas(cuenta, mes, corte), flujoDeFinanzas(cuenta, mes),
  ]);
  const a = acumularMes(dias, corte);
  const gastosMes = gastosDelMes(meta, gastos);
  const p = meta ? proyectarMes(meta, gastosMes) : null;
  const col = resultado && columnasPyg(a, p, utilidadMes(resultado, a.pauta, gastosMes));
  const sinCosto = resultado ? resultado.sinCostoEntregadas + resultado.sinCostoProceso : 0;
  const q = `?${new URLSearchParams({ c: cuenta, m: mes })}`;
  const enlace = "text-blue-2 underline underline-offset-2";
  const celda = (c: ColumnaPyg, f: (typeof FILAS)[number], proyectado: boolean) => {
    const v = c[f.k];
    // La meta trae el costo y los fletes juntos, dentro del margen bruto.
    if (proyectado && f.k === "costo") return <td rowSpan={2} className="num text-right align-middle">{c.entregada != null && c.margenBruto != null ? <>−{cop(c.entregada - c.margenBruto)}<div className="text-xs text-muted">las dos</div></> : "—"}</td>;
    if (proyectado && f.k === "fletes") return null;
    const base = f.k === "margenBruto" || f.k === "utilidad" ? c.entregada : null;
    return (
      <td className={`num text-right ${f.tipo === "total" ? "font-semibold" : ""} ${f.tipo === "total" && v != null && v < 0 ? "text-red" : ""}`}>
        {v == null ? "—" : f.tipo === "resta" && v > 0 ? `−${cop(v)}` : f.tipo === "resta" && v < 0 ? `+${cop(-v)}` : cop(v)}
        {base && v != null ? <div className="text-xs font-normal text-muted">{pct(v / base)}</div> : null}
      </td>
    );
  };
  const porCobrar = flujo?.ventanas.reduce((s, v) => s + v.entregado + v.enProceso - v.cargos, 0) ?? null;
  const veces = saldo && gastosMes ? saldo.saldo / gastosMes : null;
  const pendientes = gastos.filter((g) => g.estado === "pendiente").reduce((s, g) => s + g.monto, 0);
  const neto = flujo ? Object.values(flujo.mes).reduce((s, v) => s + v, 0) : null;

  return (
    <>
      {marco}
      {(error || e3) && <p className="mb-4 text-sm text-red">{[error, e3].filter(Boolean).join(" · ")}</p>}
      <Panel titulo="Estado de resultados" detalle="Confirmado: solo guías ya cerradas. Estimado: si cierra todo lo despachado hasta el corte.">
        {e2 ? <p role="alert" className="text-sm text-red">No se pudo calcular el estado de resultados: {e2}</p> : !col ? <Vacio>{corte ? "No hay datos para este mes." : "Este mes aún no tiene días cerrados."}</Vacio> : (
          <>
            <TablaScroll>
              <thead><tr><th className="sticky left-0 z-10 bg-panel">Concepto</th><th className="text-right!">Confirmado</th><th className="text-right!">Estimado al 100 %</th><th className="text-right!">Proyectado</th></tr></thead>
              <tbody>
                {FILAS.map((f) => (
                  <tr key={f.k} className={f.tipo === "total" ? "bg-panel-2" : ""}>
                    <td className={`sticky left-0 z-10 max-w-36 whitespace-normal sm:max-w-none ${f.tipo === "total" ? "bg-panel-2 font-semibold" : "bg-panel"}`}>
                      {f.nombre}{f.detalle && <div className="text-xs text-muted">{f.detalle}</div>}
                    </td>
                    {celda(col.confirmado, f, false)}{celda(col.estimado, f, false)}{celda(col.proyectado, f, true)}
                  </tr>
                ))}
              </tbody>
            </TablaScroll>
            <div className="mt-3 space-y-1.5 text-xs text-muted">
              {a.diasSinCargar > 0 && <p>⚠️ La venta bruta y la pauta están incompletas: <Link href={`/control-financiero/diario${q}`} className={enlace}>faltan {a.diasSinCargar} {a.diasSinCargar === 1 ? "día" : "días"} por cargar</Link>.</p>}
              {sinCosto > 0 && <p>⚠️ La utilidad sale más alta de lo real: <Link href={`/control-financiero/costeo${q}`} className={enlace}>{entero(sinCosto)} {sinCosto === 1 ? "guía lleva" : "guías llevan"} productos sin costo</Link>.</p>}
              {gastosMes == null && <p>⚠️ No hay utilidad neta porque <Link href={`/control-financiero/gastos${q}`} className={enlace}>faltan los gastos fijos</Link>.</p>}
              {!meta?.ventaBruta && <p>⚠️ La columna Proyectado sale vacía porque <Link href={`/control-financiero/diario${q}`} className={enlace}>falta la meta del mes</Link>.</p>}
              {resultado!.tasaEntrega != null && resultado!.procesoGuias > 0 && <p>El estimado cuenta las {entero(resultado!.procesoGuias)} guías en proceso con la entrega de los últimos 60 días: {pct(resultado!.tasaEntrega)}.</p>}
              {resultado!.cargosEstimados > 0 && <p>{entero(resultado!.cargosEstimados)} guías cerradas aún no tienen cobro en el wallet: su flete es el promedio reciente.</p>}
            </div>
          </>
        )}
      </Panel>

      <h2 className="mt-8 mb-3 font-display text-xl font-semibold tracking-tight">Flujo de caja contraentrega</h2>
      {flujo && (
        <>
          <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 lg:grid-cols-4">
            <Kpi etiqueta={`Recaudo de ${nombreMes(mes)}`} valor={cop(flujo.mes.recaudo ?? 0)} nota="Lo que entró al wallet, sin importar de qué mes es la guía" acento />
            <Kpi etiqueta="Saldo en el wallet hoy" valor={cop(flujo.saldoWallet)} nota="El mismo de Wallet en vivo" />
            <Kpi etiqueta="Por cobrar" valor={cop(porCobrar)} nota="Entregado sin pagar y lo que se espera de lo que va en camino, menos fletes" />
            <Kpi etiqueta="Gastos fijos pendientes" valor={cop(pendientes)} nota={`Sin pagar de ${nombreMes(mes)}`} />
          </div>
          <div className="mt-3 grid items-start gap-3 lg:grid-cols-[3fr_2fr]">
            <Panel titulo="Recaudo que falta por entrar" detalle={flujo.diasPago == null ? "Aún no hay pagos para calcular cuánto tardan." : `Desde hoy. Un pago tarda normalmente ${entero(flujo.diasPago)} días desde que se crea la guía; lo atrasado va en la primera fila.`}>
              <TablaScroll>
                <thead><tr><th>Cuándo</th><th className="text-right!">Esperado</th><th className="text-right!">Ya entregado</th><th className="text-right!">En proceso</th><th className="text-right!">Fletes</th><th className="text-right!">Guías</th></tr></thead>
                <tbody>
                  {flujo.ventanas.map((v, i) => (
                    <tr key={VENTANAS[i]}>
                      <td>{VENTANAS[i]}</td><td className="num text-right font-semibold">{cop(v.entregado + v.enProceso - v.cargos)}</td><td className="num text-right">{cop(v.entregado)}</td>
                      <td className="num text-right">{cop(v.enProceso)}</td><td className="num text-right">{v.cargos ? `−${cop(v.cargos)}` : cop(0)}</td><td className="num text-right">{entero(v.guias)}</td>
                    </tr>
                  ))}
                </tbody>
              </TablaScroll>
              <p className="mt-3 text-xs text-muted">Lo que va en proceso cuenta al {pct(flujo.tasaEntrega)}, la entrega de los últimos 60 días.</p>
            </Panel>
            <Panel titulo={`Wallet en ${nombreMes(mes)}`}>
              <dl className="space-y-2 text-sm">
                {MOVIMIENTOS.filter(([k]) => flujo.mes[k]).map(([k, n]) => <div key={k} className="flex justify-between gap-3"><dt className="text-muted">{n}</dt><dd className="num">{cop(flujo.mes[k])}</dd></div>)}
                <div className="flex justify-between gap-3 border-t border-line pt-2 font-semibold"><dt>Cambio del mes</dt><dd className="num">{cop(neto)}</dd></div>
              </dl>
            </Panel>
          </div>
        </>
      )}
      <Panel titulo="Reserva de caja" className="mt-3" detalle="Cuántos meses de gastos fijos cubre el dinero en bancos y caja." accion={x.editable && <EditarSaldo cuenta={cuenta} hoy={x.hoy} saldo={saldo} />}>
        {!saldo ? <p className="text-sm text-muted">Aún no se ha escrito el saldo en bancos y caja.</p> : (
          <div className="flex flex-wrap items-end gap-x-8 gap-y-3">
            <div><div className="text-xs text-muted">Bancos y caja al {diaCorto(saldo.fecha)}</div><div className="num mt-1 text-2xl font-semibold">{cop(saldo.saldo)}</div></div>
            <div><div className="text-xs text-muted">Alcanza para</div><div className="mt-1 text-lg">{veces == null ? <span className="text-sm text-muted">Faltan los gastos fijos del mes</span>
              : <Chip s={semaforoFinanciero(veces, umbrales.reserva_caja)}>{veces.toLocaleString("es-CO", { maximumFractionDigits: 1 })} meses de gastos fijos</Chip>}</div></div>
          </div>
        )}
      </Panel>
    </>
  );
}
