import { armarKpisMes, type CanalesMes, type DiaFinanciero, type ExtraMes, type MetaMes, type ResultadoGuias, type TarjetaKpiMes } from "@effi-connect/core";
import { cop, umbralPauta, type FilaMeta, type Umbrales } from "@/lib/finanzas-tipos";
import { entero, pct } from "@/lib/formato";
import { Chip, Panel } from "@/components/ui";
import type { Semaforo } from "@/lib/paises";

const PALABRA: Record<Semaforo, string> = { verde: "Bien", naranja: "Atención", rojo: "Alerta", nada: "Sin límites" };

const TITULO: Record<TarjetaKpiMes["id"], string> = {
  venta: "Venta bruta acumulada",
  pauta: "Pauta acumulada",
  ticket: "Ticket promedio",
  cpa: "Costo por pedido de pauta",
  despacho: "Despacho",
  entrega: "Entrega y devolución",
  margen: "Margen bruto",
  utilidad: "Utilidad estimada",
  cancelaciones: "Guías canceladas o anuladas",
};

function Linea({ etiqueta, valor }: { etiqueta: string; valor: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-sm">
      <span className="text-muted">{etiqueta}</span>
      <span className="num font-semibold">{valor}</span>
    </div>
  );
}

function Tarjeta({ t }: { t: TarjetaKpiMes }) {
  if (t.sinDatos) {
    return (
      <article className="card min-w-0 p-4">
        <h3 className="text-xs text-muted">{TITULO[t.id]}</h3>
        <p className="mt-2 text-lg font-semibold">Sin datos</p>
        {t.motivo && <p className="mt-2 text-xs text-muted">{t.motivo}</p>}
      </article>
    );
  }
  const sinMeta = (t.id === "pauta" || t.id === "despacho" || t.id === "margen" || t.id === "entrega" || t.id === "cancelaciones")
    ? t.metaPct == null
    : t.metaMonto == null;
  const meta = sinMeta
    ? "Meta sin cargar"
    : t.id === "pauta" || t.id === "despacho" || t.id === "margen"
      ? pct(t.metaPct)
      : t.id === "entrega"
        ? `${pct(t.metaPct)} entrega`
        : t.id === "cancelaciones"
          ? `${pct(t.metaPct)} de la venta bruta`
          : cop(t.metaMonto);
  const real = t.id === "pauta"
    ? `${pct(t.realPct)} · ${cop(t.realMonto)}`
    : t.id === "despacho" || t.id === "margen"
      ? pct(t.realPct)
      : t.id === "entrega"
        ? `${pct(t.realPct)} · dev. ${pct(t.realMonto)}`
        : t.id === "cancelaciones"
          ? `${entero(t.realConteo)} · ${cop(t.realMonto)}`
          : cop(t.realMonto);
  return (
    <article className="card min-w-0 p-4">
      <div className="flex items-start justify-between gap-2">
        <h3 className="text-xs text-muted">{TITULO[t.id]}</h3>
        {t.semaforo === "nada"
          ? <span className="text-xs text-muted">{sinMeta ? "Meta sin cargar" : PALABRA.nada}</span>
          : <Chip s={t.semaforo}>{PALABRA[t.semaforo]}</Chip>}
      </div>
      <div className="mt-3 space-y-1.5">
        <Linea etiqueta="Meta del mes" valor={meta} />
        <Linea etiqueta="Acumulado" valor={real} />
        {t.id === "venta" && (
          <>
            <Linea etiqueta="Promedio diario" valor={cop(t.promedioDiario)} />
            <Linea etiqueta="Ritmo diario aún necesario" valor={t.ritmoDiario == null ? "El mes ya cerró" : cop(t.ritmoDiario)} />
          </>
        )}
        {t.id === "ticket" && t.desgloseCanales && (
          <>
            <Linea etiqueta="Shopify" valor={cop(t.aovShopify)} />
            <Linea etiqueta="WhatsApp / otros" valor={cop(t.aovWhatsapp)} />
          </>
        )}
        {t.id === "utilidad" && (
          <>
            <Linea etiqueta="Meta a la fecha" valor={cop(t.pendiente)} />
            <Linea etiqueta="Gastos fijos a la fecha" valor={cop(t.gastosProrrateados)} />
            <Linea etiqueta="Equilibrio del mes" valor={t.equilibrioMes == null ? "No calculable" : cop(t.equilibrioMes)} />
            <Linea etiqueta="Equilibrio a la fecha" valor={t.equilibrioFecha == null ? "No calculable" : cop(t.equilibrioFecha)} />
          </>
        )}
        {t.id === "cancelaciones" && <Linea etiqueta="% de la venta bruta" valor={pct(t.realPct)} />}
      </div>
      <p className="mt-2 text-xs text-muted">
        {t.id === "pauta" && `Meta en $: ${cop(t.metaMonto)} de pauta sobre la venta bruta meta.`}
        {t.id === "ticket" && (t.motivo ?? `${entero(t.realConteo)} pedidos brutos.`)}
        {t.id === "cpa" && "CPA máximo = ticket × % despacho × % entrega × % margen bruto de las metas."}
        {t.id === "despacho" && `Pendiente de despacho: ${cop(t.pendiente)}.`}
        {t.id === "entrega" && `Meta de devolución: ${pct(t.pendiente)}. En tránsito: ${cop(t.enTransito)}.`}
        {t.id === "margen" && `Margen confirmado sobre lo entregado: ${cop(t.realMonto)}.`}
        {t.id === "utilidad" && "Gastos y meta prorrateados por días transcurridos. Equilibrio = gastos ÷ (% despacho × % entrega × % margen − % pauta)."}
        {t.id === "cancelaciones" && "Solo guías de Effi canceladas o anuladas. No incluye cancelaciones de clientes en Lucid Sales."}
      </p>
      {t.aviso && <p className="mt-1.5 text-xs text-amber">{t.aviso}</p>}
    </article>
  );
}

export function BloqueKpisMes({ mes, corte, dias, meta, gastosMes, resultado, extra, canales, umbrales }: {
  mes: string; corte: string | null; dias: DiaFinanciero[]; meta: FilaMeta | null; gastosMes: number | null;
  resultado: ResultadoGuias | null; extra: ExtraMes | null; canales: CanalesMes | null; umbrales: Umbrales;
}) {
  const tarjetas = armarKpisMes({
    mes, corte, dias, meta: meta as MetaMes | null, gastosMes, resultado, extra, canales,
    umbralCumplimiento: umbrales.cumplimiento,
    umbralDespacho: umbrales.despacho, umbralEntrega: umbrales.entrega, umbralDevolucion: umbrales.devolucion,
    umbralPauta: umbralPauta(umbrales, meta?.canalPauta), umbralMargen: umbrales.margen_bruto,
  });
  return (
    <Panel
      titulo="KPIs del mes"
      detalle="Meta de Proyección del mes, acumulado al corte y semáforo. Si una meta aún no está cargada, se ve el acumulado y el aviso Meta sin cargar."
      className="mb-4"
    >
      <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 xl:grid-cols-3">
        {tarjetas.map((t) => <Tarjeta key={t.id} t={t} />)}
      </div>
    </Panel>
  );
}
