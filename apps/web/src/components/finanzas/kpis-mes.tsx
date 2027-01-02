import { armarKpisMes, type DiaFinanciero, type ExtraMes, type MetaMes, type ResultadoGuias, type TarjetaKpiMes } from "@effi-connect/core";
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
  cancelaciones: "Cancelaciones",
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
  const meta = t.id === "pauta" || t.id === "despacho" || t.id === "margen"
    ? pct(t.metaPct)
    : t.id === "entrega"
      ? `${pct(t.metaPct)} entrega`
      : t.id === "ticket"
        ? "Sin meta en la proyección"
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
          ? <span className="text-xs text-muted">{t.id === "ticket" ? "Sin meta" : PALABRA.nada}</span>
          : <Chip s={t.semaforo}>{PALABRA[t.semaforo]}</Chip>}
      </div>
      <div className="mt-3 space-y-1.5">
        <Linea etiqueta="Meta del mes" valor={meta} />
        <Linea etiqueta="Acumulado" valor={real} />
      </div>
      <p className="mt-2 text-xs text-muted">
        {t.id === "venta" && (t.ritmoDiario == null ? "El mes ya cerró." : t.ritmoDiario === 0 ? "La meta del mes ya se cumplió." : `Ritmo diario aún necesario: ${cop(t.ritmoDiario)}.`)}
        {t.id === "pauta" && `Meta en $: ${cop(t.metaMonto)} de pauta sobre la venta bruta meta.`}
        {t.id === "ticket" && (t.motivo ?? `${entero(t.realConteo)} pedidos brutos.`)}
        {t.id === "cpa" && "CPA máximo = ticket × % despacho × % entrega × % margen bruto de las metas."}
        {t.id === "despacho" && (t.pendiente == null ? "Falta venta bruta para el pendiente en $." : `Pendiente de despacho: ${cop(t.pendiente)}.`)}
        {t.id === "entrega" && `Meta de devolución: ${pct(t.pendiente)}. En tránsito: ${cop(t.enTransito)}.`}
        {t.id === "margen" && `Margen confirmado sobre lo entregado: ${cop(t.realMonto)}.`}
        {t.id === "utilidad" && `Punto de equilibrio: ${cop(t.puntoEquilibrio)}. Meta = utilidad proyectada.`}
        {t.id === "cancelaciones" && "Guías canceladas, excluidas o anuladas del mes. Meta derivada: venta bruta × (1 − % despacho)."}
      </p>
    </article>
  );
}

export function BloqueKpisMes({ mes, corte, dias, meta, gastosMes, resultado, extra, umbrales }: {
  mes: string; corte: string | null; dias: DiaFinanciero[]; meta: FilaMeta | null; gastosMes: number | null;
  resultado: ResultadoGuias | null; extra: ExtraMes | null; umbrales: Umbrales;
}) {
  const tarjetas = armarKpisMes({
    mes, corte, dias, meta: meta as MetaMes | null, gastosMes, resultado, extra,
    umbralCumplimiento: umbrales.cumplimiento,
    umbralDespacho: umbrales.despacho, umbralEntrega: umbrales.entrega, umbralDevolucion: umbrales.devolucion,
    umbralPauta: umbralPauta(umbrales, meta?.canalPauta), umbralMargen: umbrales.margen_bruto,
  });
  return (
    <Panel
      titulo="KPIs del mes"
      detalle="Meta de Proyección del mes, acumulado al corte y semáforo. Los colores se ajustan en Ajustes de semáforos: Cumplimiento de la meta a la fecha (verde = al ritmo o mejor)."
      className="mb-4"
    >
      <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 xl:grid-cols-3">
        {tarjetas.map((t) => <Tarjeta key={t.id} t={t} />)}
      </div>
    </Panel>
  );
}
