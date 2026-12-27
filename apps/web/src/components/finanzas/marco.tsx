"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useTransition } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { moverMes } from "@effi-connect/core";
import { infoCuenta } from "@/lib/paises";
import { diaCorto } from "@/lib/formato";
import { nombreMes } from "@/lib/finanzas-tipos";

// Encabezado común de Control Financiero: pestañas, mes, tienda y hasta qué día van los datos.
const PESTANAS = [
  { href: "/control-financiero", nombre: "Resumen Gerencial" },
  { href: "/control-financiero/diario", nombre: "Proyección y Control Diario" },
  { href: "/control-financiero/gastos", nombre: "Gastos Fijos" },
  { href: "/control-financiero/costeo", nombre: "Costeo y CPA" },
  { href: "/control-financiero/pyg", nombre: "PyG y Flujo de Caja" },
];

export function MarcoFinanzas({ titulo, cuentas, cuenta, mes, corte, ayer }: {
  titulo: string; cuentas: string[]; cuenta: string | null; mes: string; corte: string | null; ayer: string;
}) {
  const path = usePathname();
  const router = useRouter();
  const sp = useSearchParams();
  const [cargando, start] = useTransition();
  // En el celular las pestañas no caben: se corre la fila hasta la que está abierta.
  const activa = useRef<HTMLAnchorElement>(null);
  useEffect(() => { activa.current?.scrollIntoView({ inline: "center", block: "nearest" }); }, [path]);
  const con = (cambios: Record<string, string>) => {
    const p = new URLSearchParams();
    if (cuenta) p.set("c", cuenta);
    p.set("m", mes);
    for (const [k, v] of Object.entries(cambios)) p.set(k, v);
    return p.toString();
  };
  const ir = (cambios: Record<string, string>) => start(() => router.push(`${path}?${con(cambios)}`, { scroll: false }));
  const actual = ayer.slice(0, 7);
  const flecha = "rounded-lg border border-line bg-panel p-2 text-muted hover:text-text disabled:opacity-40";
  return (
    <div className="pt-6 sm:pt-8 mb-5 space-y-4">
      <div>
        <p className="text-xs text-muted">📊 Control Financiero · Colombia (COP)</p>
        <h1 className="font-display text-2xl sm:text-4xl font-semibold tracking-tight mt-1">{titulo}</h1>
      </div>
      <nav aria-label="Pantallas de Control Financiero" className="-mx-4 sm:mx-0 px-4 sm:px-0 flex gap-1.5 overflow-x-auto pb-1">
        {PESTANAS.map((t) => {
          const on = path === t.href;
          return (
            <Link key={t.href} ref={on ? activa : undefined} href={`${t.href}?${con({})}`} aria-current={on ? "page" : undefined}
              className={`shrink-0 rounded-full border px-3.5 py-2 text-sm ${on ? "border-blue bg-blue text-white font-semibold" : "border-line bg-panel text-muted hover:text-text"}`}>
              {t.nombre}
            </Link>
          );
        })}
      </nav>
      <div className={`flex flex-wrap items-center gap-2 ${cargando ? "opacity-60" : ""}`} aria-busy={cargando}>
        <button type="button" className={flecha} onClick={() => ir({ m: moverMes(mes, -1) })} aria-label="Mes anterior"><ChevronLeft size={18} /></button>
        <span className="min-w-36 text-center text-sm font-semibold first-letter:uppercase">{nombreMes(mes)}</span>
        <button type="button" className={flecha} onClick={() => ir({ m: moverMes(mes, 1) })} disabled={mes > actual} aria-label="Mes siguiente"><ChevronRight size={18} /></button>
        <span className="rounded-full bg-blue/10 px-3 py-1.5 text-xs font-semibold">
          {corte == null ? "Aún sin días cerrados" : corte === ayer ? `Corte a ayer (${diaCorto(ayer)})` : `Mes cerrado (${diaCorto(corte)})`}
        </span>
        {cuentas.length > 1 && (
          <select value={cuenta ?? ""} onChange={(e) => ir({ c: e.target.value })} aria-label="Tienda"
            className="rounded-lg border border-line bg-panel px-3 py-2 text-sm">
            {cuentas.map((c) => <option key={c} value={c}>{infoCuenta(c).nombre}</option>)}
          </select>
        )}
        {sp.get("d") && <span className="text-xs text-muted">Aquí el periodo es un mes completo.</span>}
      </div>
    </div>
  );
}
