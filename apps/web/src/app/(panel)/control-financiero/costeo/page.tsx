import { contextoFinanzas, costeoDeFinanzas, umbralesDeFinanzas } from "@/lib/finanzas";
import { Vacio } from "@/components/ui";
import { MarcoFinanzas } from "@/components/finanzas/marco";
import { Costeo } from "@/components/finanzas/costeo";

export default async function CosteoPage({ searchParams }: PageProps<"/control-financiero/costeo">) {
  const x = await contextoFinanzas(await searchParams);
  const { cuenta, mes } = x;
  const marco = <MarcoFinanzas titulo="Costeo y CPA por Producto" cuentas={x.cuentas} cuenta={cuenta} mes={mes} corte={x.corte} ayer={x.ayer} />;
  if (!cuenta) return <>{marco}<Vacio>{x.error ?? "No tienes tiendas de Colombia en Control Financiero."}</Vacio></>;
  const [{ productos, sinCosto, error }, umbrales] = await Promise.all([costeoDeFinanzas(cuenta, mes), umbralesDeFinanzas(cuenta)]);
  return (
    <>
      {marco}
      {error && <p className="mb-4 text-sm text-red">{error}</p>}
      <Costeo key={`${cuenta}|${mes}`} cuenta={cuenta} mes={mes} productos={productos} sinCosto={sinCosto} umbral={umbrales.margen_bruto ?? null} editable={x.editable} />
    </>
  );
}
