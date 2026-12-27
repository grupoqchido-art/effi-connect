import type { ReactNode } from "react";
import { COLOR_SEMAFORO, type Semaforo } from "@/lib/paises";
import { pct } from "@/lib/formato";
import { Chip } from "@/components/ui";
import { cop } from "@/lib/finanzas-tipos";

const PALABRA: Record<Semaforo, string> = { verde: "Bien", naranja: "Atención", rojo: "Alerta", nada: "Sin límites" };

// Indicador con color y palabra: el color nunca va solo.
export function Indicador({ nombre, valor, color, nota }: { nombre: string; valor: number | null; color: Semaforo; nota?: string }) {
  return (
    <div className="flex items-center justify-between gap-3 text-sm">
      <span className="text-muted">{nombre}{nota && <span className="block text-xs">{nota}</span>}</span>
      <span className="shrink-0 text-right">
        {color === "nada" ? <span className="num font-semibold">{pct(valor)}</span> : <Chip s={color}>{pct(valor)} · {PALABRA[color]}</Chip>}
      </span>
    </div>
  );
}

// Un paso de la venta frente a su meta: barra llena = meta del mes, raya = lo que ya debería ir a la fecha.
export function Score({ numero, titulo, valor, metaMes, metaFecha, color, children }: {
  numero: number; titulo: string; valor: number; metaMes: number | null; metaFecha: number | null; color: Semaforo; children?: ReactNode;
}) {
  const ancho = (v: number) => `${Math.min(100, Math.max(0, (v / metaMes!) * 100))}%`;
  return (
    <section className="card min-w-0 p-4 sm:p-5">
      <h2 className="text-xs text-muted">Score {numero} · {titulo}</h2>
      <div className="num mt-1.5 text-2xl font-semibold sm:text-3xl">{cop(valor)}</div>
      {metaMes ? (
        <>
          <div className="relative mt-3 h-3 rounded-full bg-tint/10" role="img"
            aria-label={`${pct(valor / metaMes, 0)} de la meta del mes; a la fecha debería ir ${cop(metaFecha)}`}>
            <div className="h-full rounded-full" style={{ width: ancho(valor), background: color === "nada" ? "var(--blue-2)" : COLOR_SEMAFORO[color] }} />
            {metaFecha != null && metaFecha < metaMes && <div className="absolute -inset-y-1 w-0.5 bg-text" style={{ left: ancho(metaFecha) }} />}
          </div>
          <div className="mt-2 flex justify-between gap-3 text-xs text-muted">
            <span>{pct(valor / metaMes, 0)} de la meta</span><span className="num">Meta {cop(metaMes)}</span>
          </div>
          {metaFecha != null && metaFecha < metaMes && <div className="mt-0.5 text-xs text-muted">Raya: a la fecha debería ir {cop(metaFecha)}</div>}
        </>
      ) : <p className="mt-2 text-xs text-muted">Falta la meta del mes.</p>}
      {children && <div className="mt-3 space-y-2 border-t border-line pt-3">{children}</div>}
    </section>
  );
}
