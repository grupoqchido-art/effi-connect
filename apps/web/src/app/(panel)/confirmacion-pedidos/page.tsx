import { exigirModulo } from "@/lib/supabase/server";

// ✅ Confirmación de pedidos: Claude lee el chat completo de cada pedido "no confirmado" de LucidSales, llena la ficha
// de confirmación con evidencia (frases del cliente) y propone SUBIR, NO SUBIR o PREGUNTAR. Fase 2: primero en modo
// "solo revisar". Necesita la clave de la API de Claude y una clave de LucidSales para el servidor.
const FICHA = [
  "Producto existe y corresponde a lo pedido",
  "Pedido de máximo 7 días",
  "Chat leído completo, del primer al último mensaje",
  "Confirmación clara del cliente al último resumen",
  "Precio ofrecido en el chat = total del pedido (adicionales solo si los aceptó)",
  "Producto, talla, color y cantidad iguales a lo confirmado",
  "Dirección válida y la última que dio el cliente",
  "Ciudad igual a la del chat",
  "Notas y fechas: nada que bloquee (fecha lejana, revisar antes de pagar…)",
  "Confiabilidad del cliente",
  "Teléfono válido y sin pedido o remisión repetida",
  "Pago CON RECAUDO",
  "Sin alertas (menor de edad, molesto, incoherente…)",
];

export default async function ConfirmacionPedidosPage() {
  await exigirModulo("automatizacion");
  return (
    <div className="pt-8">
      <h1 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight">✅ Confirmación de pedidos</h1>
      <p className="text-sm text-muted mt-1.5">En construcción · fase 2</p>
      <div className="grid md:grid-cols-2 gap-3 mt-6">
        <section className="card p-5">
          <h2 className="font-display font-semibold">Cómo va a funcionar</h2>
          <ol className="mt-3 space-y-2 text-sm list-decimal pl-5">
            <li>El panel trae los pedidos <b>no confirmados</b> de LucidSales.</li>
            <li>Claude lee el chat completo y llena la ficha de 13 puntos, cada uno con su prueba.</li>
            <li>Propone <b>SUBIR</b>, <b>NO SUBIR</b> o <b>PREGUNTAR</b>, con el motivo en una frase.</li>
            <li>Primero en modo <b>solo revisar</b>: no confirma ni sube nada.</li>
            <li>Después, botones para confirmar o subir, con tu aprobación y en tandas pequeñas.</li>
          </ol>
          <div className="rounded-xl border border-line p-3 mt-4 text-sm">
            <div className="font-medium">Falta para empezar</div>
            <ul className="mt-1 text-muted list-disc pl-5 space-y-1">
              <li>Clave de la API de Claude</li>
              <li>Clave (o token MCP) de LucidSales para el servidor</li>
            </ul>
          </div>
        </section>
        <section className="card p-5">
          <h2 className="font-display font-semibold">Ficha de confirmación</h2>
          <ol className="mt-3 space-y-1.5 text-sm list-decimal pl-5">
            {FICHA.map((f) => <li key={f}>{f}</li>)}
          </ol>
        </section>
      </div>
    </div>
  );
}
