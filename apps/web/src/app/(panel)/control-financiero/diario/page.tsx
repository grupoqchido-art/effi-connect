import { acumularMes } from "@effi-connect/core";
import { contextoFinanzas, diasDeFinanzas, gastosDeFinanzas, metaDeFinanzas, totalGastos, umbralesDeFinanzas } from "@/lib/finanzas";
import { umbralPauta } from "@/lib/finanzas-tipos";
import { Vacio } from "@/components/ui";
import { MarcoFinanzas } from "@/components/finanzas/marco";
import { Proyeccion } from "@/components/finanzas/proyeccion";
import { ControlDiario } from "@/components/finanzas/control-diario";
import { Ajustes } from "@/components/finanzas/ajustes";

export default async function DiarioPage({ searchParams }: PageProps<"/control-financiero/diario">) {
  const x = await contextoFinanzas(await searchParams);
  const { cuenta, mes, corte } = x;
  const marco = <MarcoFinanzas titulo="Proyección y Control Diario" cuentas={x.cuentas} cuenta={cuenta} mes={mes} corte={corte} ayer={x.ayer} />;
  if (!cuenta) return <>{marco}<Vacio>{x.error ?? "No tienes tiendas de Colombia en Control Financiero."}</Vacio></>;
  const [{ dias, error }, { meta, error: eMeta }, { gastos, error: eGastos }, umbrales] = await Promise.all([
    diasDeFinanzas(cuenta, mes), metaDeFinanzas(cuenta, mes), gastosDeFinanzas(cuenta, mes), umbralesDeFinanzas(cuenta),
  ]);
  const clave = `${cuenta}|${mes}`;
  return (
    <>
      {marco}
      {(error ?? eMeta ?? eGastos) && <p className="mb-4 text-sm text-red">{error ?? eMeta ?? eGastos}</p>}
      {/* El botón del cierre va primero (order-first): es lo que se usa cada día desde el celular. */}
      <div className="flex flex-col gap-4">
        <Proyeccion key={clave} cuenta={cuenta} mes={mes} meta={meta} gastosMes={totalGastos(gastos)} acumulado={acumularMes(dias, corte)} corte={corte} editable={x.editable} />
        <ControlDiario key={`dias|${clave}`} cuenta={cuenta} mes={mes} dias={dias} ayer={x.ayer} metaVenta={meta?.ventaBruta ?? null} umbralPauta={umbralPauta(umbrales, meta?.canalPauta) ?? null} editable={x.editable} />
      </div>
      {x.editable && <div className="mt-4"><Ajustes cuenta={cuenta} umbrales={umbrales} /></div>}
    </>
  );
}
