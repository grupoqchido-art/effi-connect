"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import { escribirPesos, leerPesos } from "@/lib/finanzas-tipos";

// Piezas de formulario de Control Financiero. Letra de 16 px en el celular para que iOS no acerque la pantalla al escribir.
export const CAMPO = "w-full rounded-lg border border-line bg-panel px-3 py-2.5 text-base sm:text-sm text-text outline-none focus:border-blue disabled:opacity-60";
export const BOTON = "inline-flex items-center justify-center gap-1.5 rounded-lg border border-line bg-panel px-3.5 py-2.5 text-sm font-semibold text-muted hover:text-text disabled:opacity-50";

export function Campo({ etiqueta, ayuda, error, children }: { etiqueta: string; ayuda?: string; error?: boolean; children: ReactNode }) {
  return (
    <label className="block text-xs text-muted">
      {etiqueta}
      <span className="mt-1 block">{children}</span>
      {error ? <span className="mt-1 block text-red">Escribe solo números.</span> : ayuda && <span className="mt-1 block">{ayuda}</span>}
    </label>
  );
}

// Pesos: al salir del campo se escriben los puntos de miles.
export function CampoPesos({ etiqueta, valor, onValor, ayuda, foco, disabled }: { etiqueta: string; valor: string; onValor: (v: string) => void; ayuda?: string; foco?: boolean; disabled?: boolean }) {
  return (
    <Campo etiqueta={etiqueta} ayuda={ayuda} error={leerPesos(valor) === undefined}>
      <input value={valor} onChange={(e) => onValor(e.target.value)} inputMode="numeric" autoComplete="off" placeholder="$" autoFocus={foco} disabled={disabled}
        onBlur={() => { const v = leerPesos(valor); if (v != null) onValor(escribirPesos(v)); }} className={`${CAMPO} num`} />
    </Campo>
  );
}

export function CampoNumero({ etiqueta, valor, onValor, ayuda, sufijo = "%", malo, disabled }: { etiqueta: string; valor: string; onValor: (v: string) => void; ayuda?: string; sufijo?: string; malo?: boolean; disabled?: boolean }) {
  return (
    <Campo etiqueta={etiqueta} ayuda={ayuda} error={malo}>
      <span className="relative block">
        <input value={valor} onChange={(e) => onValor(e.target.value)} inputMode="decimal" autoComplete="off" disabled={disabled} className={`${CAMPO} num pr-9`} />
        <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-muted">{sufijo}</span>
      </span>
    </Campo>
  );
}

// Ventana sobre la pantalla; en el celular sale desde abajo. <dialog> trae el foco atrapado y la tecla Escape.
export function Ventana({ titulo, onCerrar, children }: { titulo: string; onCerrar: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => { const d = ref.current; if (d && !d.open) d.showModal(); }, []);
  return (
    <dialog ref={ref} aria-labelledby={id} onClose={onCerrar} onClick={(e) => { if (e.target === ref.current) ref.current?.close(); }}
      className="m-0 mt-auto w-full max-w-none rounded-t-2xl border border-line bg-panel p-0 text-text backdrop:bg-black/50 sm:m-auto sm:max-w-lg sm:rounded-2xl">
      <div className="max-h-[88dvh] overflow-y-auto p-5">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 id={id} className="font-display text-lg font-semibold">{titulo}</h2>
          <button type="button" onClick={() => ref.current?.close()} className="rounded-lg p-2 text-muted hover:text-text" aria-label="Cerrar"><X size={18} /></button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

export const Aviso = ({ children }: { children: ReactNode }) => <p role="alert" className="rounded-lg border border-red/40 bg-red/10 px-3 py-2 text-sm">{children}</p>;
