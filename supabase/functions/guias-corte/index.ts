// guias-corte: corte de guías de transporte de Colombia en SIMULACIÓN. No crea ni anula nada en Effi: solo lee.
//
// Descarga las remisiones vigentes sin guía de los últimos 30 días y decide, una por una:
//   GENERAR  → saldría con la transportadora elegida y la dirección revisada (acortada a 80 si hace falta).
//   RETENER  → no sale; el motivo dice exactamente qué corregir.
//   DIFERIDO → pasó el tope de guías por corte.
// El resultado queda en guias_cortes y lo muestra la pantalla 📦 Creación de guías.
//
// POST /functions/v1/guias-corte?cuenta=TIENDA_CO&origen=manual   (cabecera x-sync-token) ← guias_simular_ahora / cron
//
// Reglas (del dueño): dirección con _shared/direcciones.ts; "SIN RECAUDO" con saldo pendiente → retener; ciudad no
// reconocida → retener; mismo teléfono en dos remisiones pendientes → retener (posible repetido). Transportadora: la que
// el cliente pidió (oficina o nombrada) manda sobre todo; luego ciudades fijas, Bogotá y Cundinamarca, y si no, Envía.
// Pendiente para las siguientes fases: leer el chat del cliente (LucidSales) y crear las guías de verdad.

import { revisarDireccion, type Transportadora } from '../_shared/direcciones.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const EFFI_API = 'https://effi.com.co/api';
const MIN_GAP_MS = 560; // límite de la API de Effi: 120 peticiones por minuto
const DAY_MS = 86_400_000;
const DIAS = 30;
const MAX_PAGINAS = 30;
const MAX_GUIAS = 150; // tope por corte, por seguridad; lo demás queda DIFERIDO

type Json = Record<string, any>;
type Decision = 'GENERAR' | 'RETENER' | 'DIFERIDO';

// Transportadora por destino a domicilio (reglas iniciales del dueño; se ajustan aquí cuando las cambie).
const POR_CIUDAD: Record<string, Transportadora> = {
  CARTAGENA: 'TCC',
  BELLO: 'COORDINADORA',
  NEIVA: 'INTERRAPIDISIMO',
  APARTADO: 'INTERRAPIDISIMO',
  MONTELIBANO: 'INTERRAPIDISIMO',
  SINCELEJO: 'ENVIA',
};
const POR_DEPARTAMENTO: Record<string, Transportadora> = { CUNDINAMARCA: 'COORDINADORA', BOGOTA: 'COORDINADORA' };
const POR_DEFECTO: Transportadora = 'ENVIA';
const NOMBRE_TRANSPORTADORA: Record<Transportadora, string> = {
  INTERRAPIDISIMO: 'Interrapidísimo', ENVIA: 'Envía', COORDINADORA: 'Coordinadora', TCC: 'TCC', SERVIENTREGA: 'Servientrega',
};

const plano = (s: unknown) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

function elegirTransportadora(pedida: Transportadora | null, ciudad: string, departamento: string) {
  if (pedida) return { t: pedida, motivo: 'el cliente pidió esa transportadora u oficina (manda sobre todo)' };
  const c = plano(ciudad), d = plano(departamento);
  const fija = Object.entries(POR_CIUDAD).find(([k]) => c === k || c.startsWith(`${k} `));
  if (fija) return { t: fija[1], motivo: `regla fija para ${ciudad}` };
  const dep = Object.entries(POR_DEPARTAMENTO).find(([k]) => d === k || d.startsWith(`${k} `) || c === k || c.startsWith(`${k} `));
  if (dep) return { t: dep[1], motivo: 'Bogotá y Cundinamarca van por Coordinadora' };
  return { t: POR_DEFECTO, motivo: 'sin regla para la ciudad: la de flete más barato' };
}

async function rpc(fn: string, body: unknown) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`supabase ${fn} HTTP ${res.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
class Effi {
  private ultimo = 0;
  constructor(private key: string) {}
  async get(recurso: string, params: Record<string, string | number>) {
    const qs = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]));
    let res: Response;
    for (let intento = 0; ; intento++) {
      const espera = this.ultimo + MIN_GAP_MS - Date.now();
      if (espera > 0) await sleep(espera);
      this.ultimo = Date.now();
      res = await fetch(`${EFFI_API}/${recurso}?${qs}`, { headers: { Authorization: `Bearer ${this.key}`, Accept: 'application/json' } });
      if ((res.status !== 429 && res.status < 500) || intento >= 3) break;
      await sleep(1000 * Math.min(30, Number(res.headers.get('retry-after')) || 8));
    }
    const j = await res.json().catch(() => null);
    if (!res.ok || !j?.ok) throw new Error(`Effi ${recurso} HTTP ${res.status}: ${j?.mensaje ?? 'sin respuesta'}`);
    return { data: (j.data ?? []) as Json[], paginas: Number(j.paginacion?.total_paginas ?? 1) };
  }
  async todas(recurso: string, params: Record<string, string | number>) {
    let out: Json[] = [];
    for (let p = 1; p <= MAX_PAGINAS; p++) {
      const r = await this.get(recurso, { ...params, por_pagina: 100, pagina: p });
      out = out.concat(r.data);
      if (p >= r.paginas) break;
    }
    return out;
  }
}

async function corte(cuenta: string) {
  const keys: { slug: string; api_key: string }[] = await rpc('effi_get_api_keys', {});
  const key = keys.find((k) => k.slug === cuenta)?.api_key;
  if (!key) throw new Error('La cuenta no tiene API key de Effi guardada');
  const api = new Effi(key);
  const hoy = Date.now();
  const desde = new Date(hoy - DIAS * DAY_MS).toISOString().slice(0, 10);
  const hasta = new Date(hoy + DAY_MS).toISOString().slice(0, 10);
  const rems = (await api.todas('remision_v', { desde, hasta, vigente: 1 }))
    .filter((r) => String(r.vigente) !== '0' && !r.id_guia_transporte && !r.guia)
    .sort((a, b) => String(a.fecha_trans).localeCompare(String(b.fecha_trans)));

  // Mismo teléfono en dos o más remisiones pendientes: posible pedido repetido.
  const tel = (r: Json) => String(r.telefono_cliente ?? '').replace(/\D/g, '').replace(/^57(?=\d{10}$)/, '');
  const porTel = new Map<string, number>();
  for (const r of rems) if (tel(r).length >= 7) porTel.set(tel(r), (porTel.get(tel(r)) ?? 0) + 1);

  const filas: Json[] = [];
  let generar = 0;
  for (const r of rems) {
    const base = {
      remision: String(r.id_transaccion ?? r.id), sucursal: Number(r.sucursal), id: Number(r.id),
      fecha: r.fecha_trans, cliente: r.nombre_cliente ?? null, centro_costos: r.nombre_centro_costos ?? null,
      ciudad: r.nombre_ciudad ?? null, departamento: r.nombre_provincia ?? null, total: Number(r.total ?? 0),
      direccion: r.direccion_cliente ?? '',
    };
    const fila = (decision: Decision, extra: Json) => filas.push({ ...base, decision, ...extra });
    const obs = plano(r.observacion);
    const sinRecaudo = /\bSIN RECAUDO\b/.test(obs);
    const pendiente = Number(r.pdte_cobro ?? 0);
    const rev = revisarDireccion(r.direccion_cliente);

    if (sinRecaudo && pendiente > 0) { fila('RETENER', { motivo: 'dice SIN RECAUDO pero aún tiene saldo por cobrar (revisar si ya pagaron)' }); continue; }
    if (!r.nombre_ciudad || /NO RECONOCIDA/.test(plano(r.nombre_ciudad))) { fila('RETENER', { motivo: 'ciudad no reconocida en Effi (corregirla en la remisión)' }); continue; }
    if (!rev.ok) { fila('RETENER', { motivo: rev.motivo }); continue; }
    if ((porTel.get(tel(r)) ?? 0) > 1) { fila('RETENER', { motivo: 'posible pedido repetido: otra remisión pendiente con el mismo teléfono' }); continue; }
    const t = elegirTransportadora(rev.transportadora, String(r.nombre_ciudad), String(r.nombre_provincia ?? ''));
    const extra = {
      direccion_guia: rev.direccion, acortada: rev.acortada, tipo_direccion: rev.tipo,
      transportadora: NOMBRE_TRANSPORTADORA[t.t], motivo_transportadora: t.motivo,
      servicio: sinRecaudo && pendiente === 0 && Number(r.total) > 0 ? 'SIN RECAUDO' : 'CON RECAUDO',
    };
    if (generar >= MAX_GUIAS) { fila('DIFERIDO', { ...extra, motivo: `pasó el tope de ${MAX_GUIAS} guías por corte` }); continue; }
    generar++;
    fila('GENERAR', extra);
  }

  const contar = (xs: Json[], k: string) => xs.reduce<Record<string, number>>((a, x) => ((a[x[k]] = (a[x[k]] ?? 0) + 1), a), {});
  const resumen = {
    remisiones: rems.length,
    generar,
    retener: filas.filter((f) => f.decision === 'RETENER').length,
    diferido: filas.filter((f) => f.decision === 'DIFERIDO').length,
    acortadas: filas.filter((f) => f.acortada).length,
    por_motivo: contar(filas.filter((f) => f.decision === 'RETENER'), 'motivo'),
    por_transportadora: contar(filas.filter((f) => f.decision === 'GENERAR'), 'transportadora'),
    desde,
    tope: MAX_GUIAS,
  };
  return { resumen, filas };
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json(405, { ok: false, mensaje: 'Solo POST' });
  const token = req.headers.get('x-sync-token') || '';
  if (!token || !(await rpc('effi_check_sync_token', { p_token: token }))) return json(401, { ok: false, mensaje: 'Token inválido' });
  const url = new URL(req.url);
  const cuenta = url.searchParams.get('cuenta') ?? '';
  if (!/^[A-Z0-9_]+_CO$/.test(cuenta)) return json(400, { ok: false, mensaje: 'El corte de guías es solo para cuentas de Colombia' });
  const origen = url.searchParams.get('origen') === 'manual' ? 'manual' : 'programado';
  const tarea = (async () => {
    try {
      const { resumen, filas } = await corte(cuenta);
      await rpc('guias_guardar_corte', { p_cuenta: cuenta, p_origen: origen, p_resumen: resumen, p_filas: filas, p_error: null });
    } catch (e) {
      await rpc('guias_guardar_corte', { p_cuenta: cuenta, p_origen: origen, p_resumen: {}, p_filas: [], p_error: String(e) }).catch(() => {});
    }
  })();
  // @ts-ignore EdgeRuntime existe en Supabase Edge Functions
  EdgeRuntime.waitUntil(tarea);
  return json(202, { ok: true, mensaje: 'Corte en simulación iniciado' });
});
