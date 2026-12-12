import Link from "next/link";
import { createClient, exigirModulo } from "@/lib/supabase/server";
import { infoCuenta } from "@/lib/paises";
import { CorteGuias, type DatosCorte } from "@/components/corte-guias";

// 📦 Creación de guías (Colombia). Fase 1: corte en simulación. A las horas de corte (y cuando el dueño pulsa
// "Simular corte ahora") se leen las remisiones vigentes sin guía y se muestra qué saldría, con qué transportadora y
// qué se retiene con su motivo. No se crea nada en Effi todavía.
export default async function CreacionGuiasPage({ searchParams }: PageProps<"/creacion-guias">) {
  const u = await exigirModulo("automatizacion");
  const sp = await searchParams;
  const supabase = await createClient();
  const { data: cuentasData } = await supabase.from("effi_accounts").select("slug").eq("activa", true).eq("tipo", "tienda").like("slug", "%\\_CO").order("slug");
  const cuentas = (cuentasData ?? []).map((c) => c.slug as string);
  const pedida = typeof sp.c === "string" ? sp.c : "";
  const cuenta = cuentas.includes(pedida) ? pedida : cuentas[0];

  return (
    <>
      <div className="pt-8 mb-6 space-y-3">
        <h1 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight">📦 Creación de guías</h1>
        <p className="text-sm text-muted">
          Corte de guías de Colombia: lunes a sábado a las 7:00, 10:30, 13:00 y 15:00. Por ahora es una <b>simulación</b>: muestra
          qué guías saldrían y qué se retiene, con el motivo. No crea nada en Effi.
        </p>
        {cuentas.length > 1 && (
          <div className="flex flex-wrap gap-2">
            {cuentas.map((c) => (
              <Link key={c} href={`/creacion-guias?c=${c}`}
                className={`rounded-full border px-3 py-1 text-sm ${c === cuenta ? "border-green text-green" : "border-line text-muted"}`}>
                {infoCuenta(c).bandera} {infoCuenta(c).nombre}
              </Link>
            ))}
          </div>
        )}
      </div>
      {!cuenta ? (
        <div className="card p-10 text-center">
          <p className="font-display text-xl font-semibold">No hay una cuenta de Colombia conectada</p>
          <p className="text-sm text-muted mt-1">El corte de guías trabaja con las cuentas de Effi que terminan en _CO.</p>
        </div>
      ) : (
        <Contenido cuenta={cuenta} esDueno={u.rol === "owner"} />
      )}
    </>
  );
}

async function Contenido({ cuenta, esDueno }: { cuenta: string; esDueno: boolean }) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("guias_ultimo_corte", { p_cuenta: cuenta });
  return (
    <>
      {error && <p className="text-sm text-red mb-4">{error.message}</p>}
      <CorteGuias key={cuenta} cuenta={cuenta} esDueno={esDueno} datos={(data ?? { ultimo: null, anteriores: [] }) as DatosCorte} />
    </>
  );
}
