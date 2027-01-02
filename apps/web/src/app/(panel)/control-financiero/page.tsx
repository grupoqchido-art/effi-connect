import Link from "next/link";
import { acumularMes, metaALaFecha, proyectarMes, semaforoFinanciero, utilidadMes } from "@effi-connect/core";
import { canalesDeFinanzas, contextoFinanzas, diasDeFinanzas, extraDeFinanzas, gastosDeFinanzas, gastosDelMes, metaDeFinanzas, resultadoDeFinanzas, umbralesDeFinanzas } from "@/lib/finanzas";
import { cop, umbralPauta } from "@/lib/finanzas-tipos";
import { diaCorto, entero, pct } from "@/lib/formato";
import { Kpi, Panel, Vacio } from "@/components/ui";
import { MarcoFinanzas } from "@/components/finanzas/marco";
import { Indicador, Reloj, Score, TERCIOS } from "@/components/finanzas/score";
import { GraficoMes } from "@/components/finanzas/grafico-mes";
import { BloqueKpisMes } from "@/components/finanzas/kpis-mes";

const PARTES = [
  { k: "entregadas", nombre: "Entregadas", color: "var(--fin-3)" },
  { k: "devueltas", nombre: "Devueltas", color: "var(--fin-4)" },
  { k: "enProceso", nombre: "En proceso", color: "var(--fin-1)" },
] as const;

export default async function ResumenPage({ searchParams }: PageProps<"/control-financiero">) {
  const x = await contextoFinanzas(await searchParams);
  const { cuenta, mes, corte } = x;
  const marco = <MarcoFinanzas titulo="Resumen Gerencial" cuentas={x.cuentas} cuenta={cuenta} mes={mes} corte={corte} ayer={x.ayer} />;
  if (!cuenta) return <>{marco}<Vacio>{x.error ?? "No tienes tiendas de Colombia en Control Financiero."}</Vacio></>;
  if (!corte) return <>{marco}<Vacio>Este mes aún no tiene días cerrados. El resumen aparece mañana.</Vacio></>;
  const [{ dias, error }, { meta }, { gastos }, umbrales, { resultado, error: eResultado }, { extra, error: eExtra }, canales] = await Promise.all([
    diasDeFinanzas(cuenta, mes), metaDeFinanzas(cuenta, mes), gastosDeFinanzas(cuenta, mes), umbralesDeFinanzas(cuenta), resultadoDeFinanzas(cuenta, mes, corte),
    extraDeFinanzas(cuenta, mes, corte), canalesDeFinanzas(cuenta, mes, corte),
  ]);
  const a = acumularMes(dias, corte);
  const gastosMes = gastosDelMes(meta, gastos);
  const p = meta ? proyectarMes(meta, gastosMes) : null;
  const u = resultado ? utilidadMes(resultado, a.pauta, gastosMes) : null;
  const deCorte = dias.find((d) => d.fecha === corte);
  const aFecha = (m: number | null | undefined) => metaALaFecha(m ?? null, mes, corte);
  const cumple = (v: number, m: number | null | undefined) => { const f = aFecha(m); return f ? v / f : null; };
  const colorCumple = (v: number | null) => semaforoFinanciero(v, umbrales.cumplimiento);
  const bruta = cumple(a.ventaBruta, p?.ventaBruta), desp = cumple(a.ventaDespachada, p?.ventaDespachada), ent = cumple(a.ventaEntregada, p?.ventaEntregada);
  const cDespacho = semaforoFinanciero(a.tasaDespacho, umbrales.despacho), cEntrega = semaforoFinanciero(a.tasaEntrega, umbrales.entrega);
  const uPauta = umbralPauta(umbrales, meta?.canalPauta);
  // Mes abierto: los gastos del mes completo se comparan con la venta entregada meta, no con lo que va.
  const abierto = corte === x.ayer, baseGastos = abierto ? p?.ventaEntregada ?? null : a.ventaEntregada;
  const pesoGastos = gastosMes != null && baseGastos ? gastosMes / baseGastos : null;
  const sinCosto = resultado ? resultado.sinCostoEntregadas + resultado.sinCostoProceso : 0;
  const q = `?${new URLSearchParams({ c: cuenta, m: mes })}`;
  const faltas = [
    !meta?.ventaBruta && { t: "Falta la meta del mes.", href: "/control-financiero/diario" },
    a.diasSinCargar > 0 && { t: a.diasSinCargar === 1 ? "Falta 1 día por cargar (venta bruta o pauta)." : `Faltan ${a.diasSinCargar} días por cargar (venta bruta o pauta).`, href: "/control-financiero/diario" },
    gastosMes == null && { t: "Faltan los gastos fijos del mes.", href: "/control-financiero/gastos" },
    sinCosto > 0 && { t: `${entero(sinCosto)} ${sinCosto === 1 ? "guía lleva" : "guías llevan"} productos sin costo.`, href: "/control-financiero/costeo" },
  ].filter((f) => !!f);
  const incompleta = a.diasSinCargar > 0 || sinCosto > 0;
  const tono = (v: number | null | undefined) => (v != null && v < 0 ? "text-red" : "");

  return (
    <>
      {marco}
      {error && <p role="alert" className="mb-4 text-sm text-red">{error}</p>}
      {eResultado && <p role="alert" className="mb-4 text-sm text-red">No se pudo calcular la utilidad: {eResultado}</p>}
      {eExtra && <p role="alert" className="mb-4 text-sm text-red">No se pudieron leer cancelaciones ni el tránsito: {eExtra}</p>}
      <div className="grid gap-3 md:grid-cols-2">
        <Score numero={1} titulo="Venta Facturada (Bruta)" valor={a.ventaBruta} metaMes={p?.ventaBruta ?? null} metaFecha={aFecha(p?.ventaBruta)} umbral={umbrales.cumplimiento}>
          <Indicador nombre="Cumplimiento a la fecha" valor={bruta} color={colorCumple(bruta)} />
        </Score>
        <Score numero={2} titulo="Venta Despachada" valor={a.ventaDespachada} metaMes={p?.ventaDespachada ?? null} metaFecha={aFecha(p?.ventaDespachada)} umbral={umbrales.cumplimiento}>
          <Indicador nombre="Tasa de despacho" nota="Despachado ÷ venta bruta" valor={a.tasaDespacho} color={cDespacho} />
          <Indicador nombre="Cumplimiento a la fecha" valor={desp} color={colorCumple(desp)} />
        </Score>
        <Score numero={3} titulo="Venta Entregada" valor={a.ventaEntregada} metaMes={p?.ventaEntregada ?? null} metaFecha={aFecha(p?.ventaEntregada)} umbral={umbrales.cumplimiento}>
          <Indicador nombre="Tasa de entrega" nota={`De las guías cerradas · ${pct(a.entregaSobreDespachado)} de todo lo despachado`} valor={a.tasaEntrega} color={cEntrega} />
          <Indicador nombre="Devolución" nota="De las guías cerradas" valor={a.tasaDevolucion} color={semaforoFinanciero(a.tasaDevolucion, umbrales.devolucion)} />
          <Indicador nombre="Cumplimiento a la fecha" valor={ent} color={colorCumple(ent)} />
        </Score>
        <section className="card min-w-0 p-4 sm:p-5">
          <h2 className="text-xs text-muted">Score 4 · Cierre del Mes</h2>
          {a.cierre != null && <Reloj valor={a.cierre} zonas={TERCIOS} descripcion={`${pct(a.cierre)} de las guías ya cerraron`} />}
          <div className="num mt-1.5 text-2xl font-semibold sm:text-3xl">{pct(a.cierre)}</div>
          <p className="text-xs text-muted">{entero(a.entregadas + a.devueltas)} de {entero(a.despachadas)} guías ya cerraron</p>
          {a.despachadas > 0 && (
            <div className="mt-3 flex h-3 gap-0.5 overflow-hidden rounded-full" aria-hidden>
              {PARTES.map((s) => a[s.k] > 0 && <div key={s.k} style={{ flexGrow: a[s.k], background: s.color }} />)}
            </div>
          )}
          <ul className="mt-3 space-y-1.5 text-sm">
            {PARTES.map((s) => (
              <li key={s.k} className="flex items-baseline justify-between gap-3">
                <span className="flex items-center gap-2"><span className="size-2.5 rounded-full" style={{ background: s.color }} />{s.nombre}</span>
                <span className="num">{entero(a[s.k])} <span className="text-xs text-muted">{a.despachadas ? pct(a[s.k] / a.despachadas) : ""}</span></span>
              </li>
            ))}
          </ul>
          <p className="mt-1 text-xs text-muted">En proceso: {entero(a.generadas)} generadas, {entero(a.enTransito)} en tránsito, {entero(a.enOficina)} en oficina, {entero(a.conNovedad)} con novedad.</p>
          <dl className="mt-3 space-y-1.5 border-t border-line pt-3 text-sm">
            <div className="flex justify-between gap-3"><dt className="text-muted">Utilidad confirmada</dt><dd className={`num font-semibold ${tono(u?.confirmada.utilidad)}`}>{cop(u?.confirmada.utilidad)}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-muted">Estimada al cerrar todo</dt><dd className={`num font-semibold ${tono(u?.estimada?.utilidad)}`}>{cop(u?.estimada?.utilidad)}</dd></div>
          </dl>
        </section>
      </div>
      <div className="mt-3">
        <BloqueKpisMes mes={mes} corte={corte} dias={dias} meta={meta} gastosMes={gastosMes} resultado={resultado} extra={extra} canales={canales} umbrales={umbrales} />
      </div>
      {faltas.length > 0 && (
        <div className="card mt-3 mb-4 border-l-4 border-l-amber p-4 text-sm">
          <b>Para que las cifras estén completas:</b>
          <ul className="mt-1.5 space-y-1">
            {faltas.map((f) => <li key={f.t}><Link href={`${f.href}${q}`} className="inline-block py-1 text-blue-2 underline underline-offset-2">{f.t}</Link></li>)}
          </ul>
        </div>
      )}
      {deCorte && (
        <Panel titulo={abierto ? `Ayer, ${diaCorto(corte)}` : `Último día, ${diaCorto(corte)}`} className="mb-4">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
            {([["Venta bruta", deCorte.ventaBruta], ["Pauta", deCorte.pauta], ["Despachado", deCorte.ventaDespachada], ["Entregado", deCorte.ventaEntregada]] as const).map(([n, v]) => (
              <div key={n}><dt className="text-xs text-muted">{n}</dt><dd className="num mt-0.5 text-lg font-semibold">{v == null ? "Sin cargar" : cop(v)}</dd></div>
            ))}
          </dl>
        </Panel>
      )}
      <div className="mt-3 grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 lg:grid-cols-5">
        <Kpi etiqueta="Pauta acumulada" valor={cop(a.pauta)} semaforo={semaforoFinanciero(a.pctPauta, uPauta)}
          nota={<>{pct(a.pctPauta)} de la venta bruta{!uPauta && ". Sin color: falta el canal o su límite."}</>} />
        <Kpi etiqueta="Margen bruto" valor={cop(u?.confirmada.margenBruto)} nota={`${pct(u?.confirmada.pctMargenBruto)} de lo entregado, después de costo y fletes`} />
        <Kpi etiqueta="Gastos fijos" valor={cop(gastosMes)} semaforo={semaforoFinanciero(pesoGastos, umbrales.gastos_fijos)}
          nota={pesoGastos == null ? "Sin base para comparar" : `${pct(pesoGastos)} de la venta entregada${abierto ? " meta" : ""}`} />
        <Kpi etiqueta="Utilidad confirmada" valor={<span className={tono(u?.confirmada.utilidad)}>{cop(u?.confirmada.utilidad)}</span>} acento nota={incompleta ? "Incompleta: revisa el aviso de arriba" : "Solo guías cerradas, con los gastos del mes completo"} />
        <Kpi etiqueta="Utilidad estimada" valor={<span className={tono(u?.estimada?.utilidad)}>{cop(u?.estimada?.utilidad)}</span>}
          nota={`Si cierra todo lo despachado. Meta del mes: ${cop(p?.utilidad)}`} />
      </div>
      <Panel titulo="Venta y pauta por día" detalle="Despachada y entregada, por el día en que se creó la guía." className="mt-3"
        accion={<Link href={`/control-financiero/diario${q}`} className="shrink-0 text-xs text-blue-2 underline underline-offset-2">Ver tabla</Link>}>
        <GraficoMes filas={dias.filter((d) => d.fecha <= corte).map((d) => ({ fecha: d.fecha, bruta: d.ventaBruta, despachada: d.ventaDespachada, entregada: d.ventaEntregada, pauta: d.pauta }))} />
      </Panel>
    </>
  );
}
