"use client";

import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { cop } from "@/lib/finanzas-tipos";
import { diaCorto } from "@/lib/formato";

const SERIES = [
  { k: "bruta", nombre: "Venta bruta", color: "var(--fin-1)" },
  { k: "despachada", nombre: "Despachada", color: "var(--fin-2)" },
  { k: "entregada", nombre: "Entregada", color: "var(--fin-3)" },
  { k: "pauta", nombre: "Pauta", color: "var(--fin-4)" },
] as const;

// Un día sin cargar deja un hueco en la línea, no un cero.
export function GraficoMes({ filas }: { filas: { fecha: string; bruta: number | null; despachada: number; entregada: number; pauta: number | null }[] }) {
  return (
    <div className="h-72 sm:h-80">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={filas} margin={{ left: 0, right: 8, top: 8 }}>
          <CartesianGrid vertical={false} stroke="var(--line)" />
          <XAxis dataKey="fecha" tickFormatter={(f) => String(Number(String(f).slice(8, 10)))} tick={{ fill: "var(--muted)", fontSize: 11 }} axisLine={false} tickLine={false} minTickGap={12} />
          <YAxis tickFormatter={(v) => cop(Number(v), true)} tick={{ fill: "var(--muted)", fontSize: 11 }} axisLine={false} tickLine={false} width={62} />
          <Tooltip
            contentStyle={{ background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 8, fontSize: 12, color: "var(--text)", boxShadow: "var(--sombra)" }}
            labelStyle={{ color: "var(--muted)" }} itemStyle={{ color: "var(--text)" }} cursor={{ stroke: "var(--line-strong)" }}
            labelFormatter={(l) => diaCorto(String(l))} formatter={(v, n) => [cop(Number(v)), n]} />
          <Legend itemSorter={null} formatter={(v) => <span style={{ color: "var(--muted)", fontSize: 12 }}>{v}</span>} iconType="circle" iconSize={8} />
          {SERIES.map((s) => (
            <Line key={s.k} dataKey={s.k} name={s.nombre} stroke={s.color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" isAnimationActive={false}
              dot={filas.length < 3 ? { r: 4, fill: s.color, stroke: "var(--panel)", strokeWidth: 2 } : false} activeDot={{ r: 4, fill: s.color, stroke: "var(--panel)", strokeWidth: 2 }} />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
