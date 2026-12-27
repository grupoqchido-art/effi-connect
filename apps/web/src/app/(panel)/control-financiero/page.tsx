import { redirect } from "next/navigation";

export default async function Page({ searchParams }: PageProps<"/control-financiero">) {
  const sp = await searchParams;
  const p = new URLSearchParams();
  for (const k of ["c", "m", "h"]) if (typeof sp[k] === "string") p.set(k, sp[k]);
  redirect(`/control-financiero/diario${p.size ? `?${p}` : ""}`);
}
