import { acumularMes, proyectarMes, semaforoFinanciero } from "@effi-connect/core";
import { contextoFinanzas, diasDeFinanzas, gastosDeFinanzas, metaDeFinanzas, totalGastos, umbralesDeFinanzas } from "@/lib/finanzas";
import { Vacio } from "@/components/ui";
import { MarcoFinanzas } from "@/components/finanzas/marco";
import { Gastos } from "@/components/finanzas/gastos";

export default async function GastosPage({ searchParams }: PageProps<"/control-financiero/gastos">) {
  const x = await contextoFinanzas(await searchParams);
  const { cuenta, mes, corte } = x;
  const marco = <MarcoFinanzas titulo="Gastos Fijos y Operativos" cuentas={x.cuentas} cuenta={cuenta} mes={mes} corte={corte} ayer={x.ayer} />;
  if (!cuenta) return <>{marco}<Vacio>{x.error ?? "No tienes tiendas de Colombia en Control Financiero."}</Vacio></>;
  const [{ dias }, { meta }, { gastos, error }, umbrales] = await Promise.all([
    diasDeFinanzas(cuenta, mes), metaDeFinanzas(cuenta, mes), gastosDeFinanzas(cuenta, mes), umbralesDeFinanzas(cuenta),
  ]);
  // Los gastos son del mes completo: con el mes abierto se comparan con la venta entregada meta, no con lo que va.
  const total = totalGastos(gastos), abierto = corte == null || corte === x.ayer;
  const metaEntregada = meta ? proyectarMes(meta, total).ventaEntregada : null;
  const base = abierto ? metaEntregada : acumularMes(dias, corte).ventaEntregada;
  const valor = total != null && base ? total / base : null;
  return (
    <>
      {marco}
      {error && <p className="mb-4 text-sm text-red">{error}</p>}
      <Gastos key={`${cuenta}|${mes}`} cuenta={cuenta} mes={mes} gastos={gastos} editable={x.editable}
        peso={{ valor, color: semaforoFinanciero(valor, umbrales.gastos_fijos), base: abierto ? (metaEntregada ? "De la venta entregada meta del mes" : "Falta la meta del mes") : "De la venta entregada del mes" }} />
    </>
  );
}
