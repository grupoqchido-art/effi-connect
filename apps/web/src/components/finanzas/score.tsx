import type { ReactNode } from "react";
import type { Umbral } from "@effi-connect/core";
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

// El ámbar del texto se ve café en un trazo grueso: aquí va amarillo.
const COLOR_ZONA: Record<Semaforo, string> = { ...COLOR_SEMAFORO, naranja: "#f2b705", nada: "var(--line-strong)" };
type Zona = { hasta: number; color: Semaforo };

// Zonas según los límites de cumplimiento (editables en Ajustes) sobre lo que ya debería ir a la fecha: la aguja cae siempre
// en el mismo color que el indicador "Cumplimiento a la fecha". El último día, el verde empieza en la meta del mes.
function zonasDeMeta(metaMes: number, metaFecha: number | null, u: Umbral | null | undefined): Zona[] {
  if (!u || metaFecha == null) return [{ hasta: 1, color: "nada" }];
  const en = (x: number) => Math.min(1, Math.max(0, (x * metaFecha) / metaMes));
  return [{ hasta: en(u.amarillo), color: "rojo" }, { hasta: en(u.verde), color: "naranja" }, { hasta: 1, color: "verde" }];
}
export const TERCIOS: Zona[] = [{ hasta: 1 / 3, color: "rojo" }, { hasta: 2 / 3, color: "naranja" }, { hasta: 1, color: "verde" }];

// Velocímetro de 0 a 100 %. valor y raya van de 0 a 1; la aguja se queda en el tope si se pasa.
export function Reloj({ valor, zonas, raya, descripcion }: { valor: number; zonas: Zona[]; raya?: number | null; descripcion: string }) {
  const tope = (v: number) => Math.min(1, Math.max(0, v));
  const punto = (v: number, r: number) => { const a = Math.PI * (1 - v); return `${(100 + r * Math.cos(a)).toFixed(2)} ${(100 - r * Math.sin(a)).toFixed(2)}`; };
  return (
    <svg viewBox="0 0 200 122" className="mx-auto mt-2 block w-full max-w-60" role="img" aria-label={descripcion}>
      {zonas.map((z, i) => {
        const desde = i ? zonas[i - 1]!.hasta : 0;
        return z.hasta > desde && (
          <path key={z.color} d={`M${punto(desde, 80)}A80 80 0 0 1 ${punto(z.hasta, 80)}`} fill="none" strokeWidth="18" stroke={COLOR_ZONA[z.color]} />
        );
      })}
      {zonas.slice(0, -1).map((z) => z.hasta > 0 && z.hasta < 1 && <path key={z.color} d={`M${punto(z.hasta, 70)}L${punto(z.hasta, 90)}`} stroke="var(--panel)" strokeWidth="2" />)}
      {raya != null && raya < 1 && <path d={`M${punto(tope(raya), 66)}L${punto(tope(raya), 95)}`} stroke="var(--text)" strokeWidth="3" strokeLinecap="round" />}
      <g className="aguja" style={{ transform: `rotate(${(tope(valor) * 180 - 90).toFixed(1)}deg)` }}>
        <path d="M95.5 100L100 34L104.5 100Z" fill="var(--text)" />
      </g>
      <circle cx="100" cy="100" r="8" fill="var(--text)" /><circle cx="100" cy="100" r="3" fill="var(--panel)" />
      <text x="20" y="119" textAnchor="middle" fontSize="10" fill="var(--muted)">0 %</text>
      <text x="180" y="119" textAnchor="middle" fontSize="10" fill="var(--muted)">100 %</text>
    </svg>
  );
}

// Un paso de la venta frente a su meta: reloj lleno = meta del mes, raya = lo que ya debería ir a la fecha.
export function Score({ numero, titulo, valor, metaMes, metaFecha, umbral, children }: {
  numero: number; titulo: string; valor: number; metaMes: number | null; metaFecha: number | null; umbral: Umbral | null | undefined; children?: ReactNode;
}) {
  return (
    <section className="card min-w-0 p-4 sm:p-5">
      <h2 className="text-xs text-muted">Score {numero} · {titulo}</h2>
      {metaMes ? (
        <Reloj valor={valor / metaMes} zonas={zonasDeMeta(metaMes, metaFecha, umbral)} raya={metaFecha == null ? null : metaFecha / metaMes}
          descripcion={`${pct(valor / metaMes, 0)} de la meta del mes; a la fecha debería ir ${cop(metaFecha)}`} />
      ) : null}
      <div className="num mt-1.5 text-2xl font-semibold sm:text-3xl">{cop(valor)}</div>
      {metaMes ? (
        <>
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
