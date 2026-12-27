"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { diaCorto } from "@/lib/formato";
import { errorLegible, escribirPesos, leerPesos, type Saldo } from "@/lib/finanzas-tipos";
import { Aviso, BOTON, CampoPesos, Ventana } from "./campos";

// Dinero en bancos y caja, digitado a mano. Cada día que se escribe queda guardado; vale el último.
export function EditarSaldo({ cuenta, hoy, saldo }: { cuenta: string; hoy: string; saldo: Saldo | null }) {
  const router = useRouter();
  const [abierto, setAbierto] = useState(false);
  const [valor, setValor] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const v = leerPesos(valor);

  async function guardar(e: React.FormEvent) {
    e.preventDefault();
    if (v == null) return;
    setOcupado(true); setError(null);
    const { error } = await createClient().from("fin_saldos").upsert({ cuenta, fecha: hoy, saldo_cop: v });
    setOcupado(false);
    if (error) return setError(errorLegible(error.message));
    router.refresh();
    setAbierto(false);
  }
  return (
    <>
      <button type="button" onClick={() => { setValor(escribirPesos(saldo?.saldo)); setAbierto(true); }} className={BOTON}>{saldo ? "Actualizar saldo" : "Escribir saldo"}</button>
      {abierto && (
        <Ventana titulo="Dinero en bancos y caja" onCerrar={() => setAbierto(false)}>
          <form onSubmit={guardar} className="space-y-3">
            <CampoPesos etiqueta={`Saldo de hoy, ${diaCorto(hoy)}`} valor={valor} onValor={setValor} foco ayuda="Suma de bancos y efectivo. No incluyas el wallet de Effi: se muestra aparte." />
            {error && <Aviso>{error}</Aviso>}
            <button type="submit" disabled={v == null || ocupado} className="btn-primary w-full px-5 py-3 disabled:opacity-50">{ocupado ? "Guardando…" : "Guardar saldo"}</button>
          </form>
        </Ventana>
      )}
    </>
  );
}
