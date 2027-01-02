import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const SUPABASE = fileURLToPath(new URL('..', import.meta.url));
const MIGRACIONES = join(SUPABASE, 'migrations');

// Lo mínimo de Supabase que las migraciones dan por existente. PGlite no trae pg_cron ni pg_net: se simulan con stubs.
const STUBS = `
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;

-- Sin permisos por defecto para la API, como un proyecto creado con "Grant API access to new tables automatically"
-- apagado: la primera migración (permisos_api_por_defecto) es la que debe darlos.
alter default privileges in schema public revoke all on tables from anon, authenticated, service_role;

create schema auth;
create table auth.users (
  id uuid primary key default gen_random_uuid(),
  email text,
  raw_user_meta_data jsonb,
  last_sign_in_at timestamptz
);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
create function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb
$$;
create function auth.role() returns text language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), 'anon')
$$;
grant usage on schema auth to anon, authenticated, service_role;

create schema vault;
create table vault.secrets (
  id uuid primary key default gen_random_uuid(),
  name text unique,
  description text not null default '',
  secret text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create view vault.decrypted_secrets as select id, name, description, secret, secret as decrypted_secret, created_at, updated_at from vault.secrets;
create function vault.create_secret(new_secret text, new_name text default null, new_description text default '', new_key_id uuid default null)
returns uuid language plpgsql as $$
declare v uuid;
begin
  insert into vault.secrets (secret, name, description) values (new_secret, new_name, coalesce(new_description, '')) returning id into v;
  return v;
end $$;
create function vault.update_secret(secret_id uuid, new_secret text default null, new_name text default null, new_description text default null, new_key_id uuid default null)
returns void language plpgsql as $$
begin
  update vault.secrets set secret = coalesce(new_secret, secret), name = coalesce(new_name, name),
    description = coalesce(new_description, description), updated_at = now() where id = secret_id;
end $$;

create schema extensions;
create function extensions.gen_random_bytes(n integer) returns bytea language plpgsql as $$
declare s text := '';
begin
  while length(s) < n * 2 loop s := s || md5(random()::text || clock_timestamp()::text); end loop;
  return decode(substr(s, 1, n * 2), 'hex');
end $$;

create schema cron;
create table cron.job (
  jobid bigserial primary key, schedule text not null, command text not null, nodename text default 'localhost',
  nodeport int default 5432, database text default 'postgres', username text default 'postgres',
  active boolean not null default true, jobname text unique
);
create function cron.schedule(job_name text, schedule text, command text) returns bigint language plpgsql as $$
declare v bigint;
begin
  insert into cron.job (jobname, schedule, command) values (job_name, schedule, command)
  on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command returning jobid into v;
  return v;
end $$;
create function cron.schedule(schedule text, command text) returns bigint language sql as $$
  insert into cron.job (schedule, command) values (schedule, command) returning jobid
$$;
create function cron.unschedule(job_name text) returns boolean language plpgsql as $$
begin delete from cron.job where jobname = job_name; return found; end $$;
create function cron.alter_job(job_id bigint, schedule text default null, command text default null, database text default null,
  username text default null, active boolean default null) returns void language sql as $$
  update cron.job set schedule = coalesce(alter_job.schedule, cron.job.schedule), command = coalesce(alter_job.command, cron.job.command),
    active = coalesce(alter_job.active, cron.job.active) where jobid = job_id
$$;

create schema net;
create function net.http_post(url text, body jsonb default '{}'::jsonb, params jsonb default '{}'::jsonb,
  headers jsonb default '{"Content-Type": "application/json"}'::jsonb, timeout_milliseconds integer default 5000)
returns bigint language sql as $$ select 1::bigint $$;
create function net.http_get(url text, params jsonb default '{}'::jsonb,
  headers jsonb default '{}'::jsonb, timeout_milliseconds integer default 5000)
returns bigint language sql as $$ select 1::bigint $$;
`;

const archivos = readdirSync(MIGRACIONES).filter((f) => f.endsWith('.sql')).sort();

function leer(f: string): string {
  let sql = readFileSync(join(MIGRACIONES, f), 'utf8');
  // PGlite no trae pg_cron ni pg_net: sus schemas ya existen como stubs, así que se quitan los "create extension" en memoria
  // (los archivos no se tocan).
  sql = sql.replace(/create\s+extension\s+(if\s+not\s+exists\s+)?"?(pg_cron|pg_net)"?[^;]*;/gi, '');
  return sql;
}

let db: PGlite;

async function como<T>(userId: string | null, fn: () => Promise<T>): Promise<T> {
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [userId ?? '']);
  await db.exec('set role authenticated');
  try {
    return await fn();
  } finally {
    await db.exec('reset role');
  }
}

describe('migraciones de Supabase', () => {
  beforeAll(async () => {
    db = new PGlite();
    await db.exec(STUBS);
    for (const f of archivos) {
      try {
        await db.exec(leer(f));
      } catch (e) {
        throw new Error(`Falló la migración ${f}: ${(e as Error).message}`);
      }
    }
  }, 180_000);

  afterAll(async () => {
    await db?.close();
  });

  it('hay migraciones y se aplican todas en orden sobre una base vacía', async () => {
    expect(archivos.length).toBeGreaterThan(70);
    const r = await db.query<{ n: number }>("select count(*)::int as n from pg_tables where schemaname = 'public'");
    expect(r.rows[0].n).toBeGreaterThan(20);
  });

  it('no deja tablas, vistas ni funciones con "dropi" en el nombre', async () => {
    const r = await db.query<{ nombre: string }>(`
      select c.relname as nombre from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relname ilike '%dropi%'
      union all
      select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname ilike '%dropi%'`);
    expect(r.rows).toEqual([]);
  });

  it('ninguna función pública menciona Dropi en su cuerpo', async () => {
    const r = await db.query<{ proname: string }>(`
      select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.prosrc ilike '%dropi%'`);
    expect(r.rows).toEqual([]);
  });

  it('todas las tablas de public tienen RLS habilitado', async () => {
    const r = await db.query<{ tablename: string }>(
      "select tablename from pg_tables where schemaname = 'public' and not rowsecurity order by 1",
    );
    expect(r.rows).toEqual([]);
  });

  // La lista de nombres a vigilar (clientes, IDs de Effi, proyectos) NO va en el repo público: se lee de
  // supabase/test/.prohibidos.txt (ignorado por git), una palabra o regex por línea. Sin ese archivo solo se vigila Dropi.
  it('ni migraciones, funciones ni generador mencionan clientes reales ni proyectos concretos', () => {
    const archivoLocal = join(SUPABASE, 'test', '.prohibidos.txt');
    const locales = existsSync(archivoLocal)
      ? readFileSync(archivoLocal, 'utf8').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))
      : [];
    const prohibido = new RegExp(['dropi', ...locales].join('|'), 'i');
    const archivosTexto: string[] = [];
    const recorrer = (dir: string) => {
      for (const e of readdirSync(dir)) {
        if (e === 'node_modules' || e === 'test') continue;
        const p = join(dir, e);
        if (statSync(p).isDirectory()) recorrer(p);
        else archivosTexto.push(p);
      }
    };
    recorrer(SUPABASE);
    const hallazgos: string[] = [];
    for (const p of archivosTexto) {
      const t = readFileSync(p, 'utf8');
      const nombre = p.slice(SUPABASE.length);
      if (prohibido.test(nombre)) hallazgos.push(`nombre: ${nombre}`);
      t.split('\n').forEach((l, i) => {
        if (prohibido.test(l)) hallazgos.push(`${nombre}:${i + 1}: ${l.trim().slice(0, 100)}`);
      });
    }
    expect(hallazgos).toEqual([]);
  });

  it('el SQL no deja cuentas ni sociedades de ejemplo sembradas', async () => {
    const r = await db.query<{ n: number }>('select count(*)::int as n from public.effi_accounts');
    expect(r.rows[0].n).toBe(0);
  });

  describe('permisos por cuenta (SECURITY DEFINER)', () => {
    const dueno = '00000000-0000-0000-0000-000000000001';
    const sinAcceso = '00000000-0000-0000-0000-000000000002';
    const conAcceso = '00000000-0000-0000-0000-000000000003';

    beforeAll(async () => {
      // El primer usuario queda como dueño por el trigger app_nuevo_usuario.
      await db.query("insert into auth.users (id, email) values ($1, 'dueno@example.com'), ($2, 'sin@example.com'), ($3, 'con@example.com')", [
        dueno,
        sinAcceso,
        conAcceso,
      ]);
      await db.exec(`
        insert into public.effi_accounts (slug, nombre, tipo, pais, divisa, empresa_id) values
          ('T_UNO', 'Tienda de prueba', 'tienda', 'GT', 'GTQ', 1),
          ('P_UNO', 'Proveeduría de prueba', 'proveeduria', 'GT', 'GTQ', 2);
        update public.app_usuarios set rol = 'empleado', activo = true where user_id = '${conAcceso}';
        insert into public.app_permisos (user_id, cuenta, modulos) values
          ('${conAcceso}', 'T_UNO', array['automatizacion']),
          ('${conAcceso}', 'P_UNO', array['resumen']);
      `);
    });

    it('una tienda nueva entra a la vigilancia del agente (auto_config) y la creación sigue apagada', async () => {
      const r = await db.query<{ modo: string; creacion_habilitada: boolean }>(
        "select modo, creacion_habilitada from public.auto_config where cuenta = 'T_UNO'",
      );
      expect(r.rows).toEqual([{ modo: 'vigilar', creacion_habilitada: false }]);
      const h = await db.query<{ ok: boolean }>("select public.auto_creacion_habilitada('T_UNO') as ok");
      expect(h.rows[0].ok).toBe(false);
    });

    it('auto_lista: sin acceso a la cuenta no devuelve la config', async () => {
      const q = () => db.query<{ modo: string | null; n: number }>(
        "select public.auto_lista('T_UNO', 3) -> 'config' ->> 'modo' as modo, jsonb_array_length(public.auto_lista('T_UNO', 3) -> 'ordenes') as n",
      );
      const sin = await como(sinAcceso, q);
      expect(sin.rows[0].modo).toBeNull();
      const anon = await como(null, q);
      expect(anon.rows[0].modo).toBeNull();
      const con = await como(conAcceso, q);
      expect(con.rows[0].modo).toBe('vigilar');
      const owner = await como(dueno, q);
      expect(owner.rows[0].modo).toBe('vigilar');
    });

    it('auto_lista: el acceso a otra cuenta no abre la config de esta', async () => {
      // conAcceso solo tiene el módulo "resumen" en P_UNO: no debe ver nada de automatización allí.
      const r = await como(conAcceso, () => db.query<{ modo: string | null }>(
        "select public.auto_lista('P_UNO', 3) -> 'config' ->> 'modo' as modo",
      ));
      expect(r.rows[0].modo).toBeNull();
    });

    it('prov_datos: sin acceso no devuelve el avance de carga de la proveeduría', async () => {
      const q = () => db.query<{ carga: string }>("select (public.prov_datos('P_UNO', '2026-01-01', '2026-01-31') -> 'carga')::text as carga");
      const sin = await como(sinAcceso, q);
      expect(sin.rows[0].carga).toBe('null');
      const owner = await como(dueno, q);
      expect(owner.rows[0].carga).toContain('avance');
    });

    it('la creación de remisiones exige creación habilitada en la cuenta (no un slug fijo)', async () => {
      await expect(
        como(dueno, () => db.query("select public.auto_cambiar_modo('T_UNO', 'automatico')")),
      ).rejects.toThrow(/no está habilitado/);
      await db.exec("update public.auto_config set creacion_habilitada = true where cuenta = 'T_UNO'");
      await como(dueno, () => db.query("select public.auto_cambiar_modo('T_UNO', 'automatico')"));
      const r = await db.query<{ modo: string }>("select modo from public.auto_config where cuenta = 'T_UNO'");
      expect(r.rows[0].modo).toBe('automatico');
    });
  });

  describe('permisos por módulo', () => {
    const dueno = '00000000-0000-0000-0000-000000000001';
    const soloNovedades = '00000000-0000-0000-0000-000000000011';
    const conResumen = '00000000-0000-0000-0000-000000000012';
    const socio = '00000000-0000-0000-0000-000000000013';
    // "Hoy" en la zona de la tienda (tz_offset_min por defecto: −300), no en UTC: después de las 7 p. m. en Colombia
    // la fecha UTC ya es mañana y el filtro por día no encontraría la guía.
    const hoy = new Date(Date.now() - 300 * 60_000).toISOString().slice(0, 10);
    const mes = hoy.slice(0, 8) + '01';

    beforeAll(async () => {
      await db.query(
        "insert into auth.users (id, email) values ($1, 'nov@example.com'), ($2, 'res@example.com'), ($3, 'socio@example.com')",
        [soloNovedades, conResumen, socio],
      );
      await db.exec(`
        insert into public.effi_accounts (slug, nombre, tipo, pais, divisa, empresa_id) values ('T_MOD', 'Tienda módulos', 'tienda', 'GT', 'GTQ', 3);
        update public.app_usuarios set rol = 'empleado', activo = true where user_id in ('${soloNovedades}', '${conResumen}');
        update public.app_usuarios set rol = 'socio', sociedades = array['Principal'] where user_id = '${socio}';
        insert into public.app_permisos (user_id, cuenta, modulos) values
          ('${soloNovedades}', 'T_MOD', array['novedades']),
          ('${conResumen}', 'T_MOD', array['resumen']);
        insert into public.effi_guias (cuenta, empresa, sucursal, id, guia, fecha_trans, est_guia_efficommerce, valor_declarado)
          values ('T_MOD', 3, 1, 1, 'G1', now(), 2, 100);
        insert into public.app_publicidad_diaria (cuenta, fecha, cuenta_ads, monto_cop) values ('T_MOD', '${hoy}', 'ads1', 5000);
        insert into public.app_gastos_mensuales (cuenta, mes, tipo, concepto, monto) values ('T_MOD', '${mes}', 'apps', 'herramienta', 700);
      `);
    });

    const despachados = (u: string) =>
      como(u, async () => {
        const r = await db.query<{ n: number }>(`select (public.kpi_despacho('T_MOD', '${hoy}', '${hoy}') -> 'despachado' ->> 'n')::int as n`);
        return r.rows[0].n;
      });
    const utilidad = (u: string) =>
      como(u, async () => {
        const r = await db.query<{ pub: string | null; apps: string }>(
          `select public.kpi_utilidad('T_MOD', '${hoy}', '${hoy}') -> 'publicidad' ->> 'cop' as pub,
                  public.kpi_utilidad('T_MOD', '${hoy}', '${hoy}') -> 'gastos' -> 'apps' ->> 'total' as apps`,
        );
        return r.rows[0];
      });
    const filasPublicidad = (u: string) =>
      como(u, async () => {
        const r = await db.query<{ a: number; b: number }>(
          "select (select count(*) from public.app_publicidad_diaria)::int as a, (select count(*) from public.app_gastos_mensuales)::int as b",
        );
        return r.rows[0];
      });

    it('empleado con solo "novedades": no obtiene kpi_despacho, kpi_utilidad ni publicidad de la cuenta', async () => {
      expect(await despachados(soloNovedades)).toBe(0);
      const u = await utilidad(soloNovedades);
      expect(Number(u.pub ?? 0)).toBe(0);
      expect(Number(u.apps)).toBe(0);
      expect(await filasPublicidad(soloNovedades)).toEqual({ a: 0, b: 0 });
    });

    it('empleado con "resumen" sí ve esos datos', async () => {
      expect(await despachados(conResumen)).toBe(1);
      const u = await utilidad(conResumen);
      expect(Number(u.pub)).toBe(5000);
      expect(Number(u.apps)).toBe(700);
      // Las tablas de publicidad son solo de dueño y socios, aunque el empleado tenga "resumen"; los gastos sí los ve.
      expect(await filasPublicidad(conResumen)).toEqual({ a: 0, b: 1 });
    });

    it('dueño y socio siguen viendo todo', async () => {
      for (const u of [dueno, socio]) {
        expect(await despachados(u)).toBe(1);
        expect(Number((await utilidad(u)).pub)).toBe(5000);
        expect(await filasPublicidad(u)).toEqual({ a: 1, b: 1 });
      }
    });

    it('app_cuentas_visibles_en es la unión de los módulos y no la puede ejecutar anon', async () => {
      const r = await como(conResumen, () => db.query<{ v: string[] }>("select public.app_cuentas_visibles_en(array['resumen', 'novedades']) as v"));
      expect(r.rows[0].v).toEqual(['T_MOD']);
      const n = await como(soloNovedades, () => db.query<{ v: string[] }>("select public.app_cuentas_visibles_en(array['resumen', 'dinero']) as v"));
      expect(n.rows[0].v).toEqual([]);
      const g = await db.query<{ ok: boolean }>("select has_function_privilege('anon', 'public.app_cuentas_visibles_en(text[])', 'execute') as ok");
      expect(g.rows[0].ok).toBe(false);
    });

    it('En vivo: con solo "guias" la operación sale pero los campos de dinero salen en 0/false; con "dinero" o "resumen" salen llenos', async () => {
      const soloGuias = '00000000-0000-0000-0000-000000000014';
      const conDinero = '00000000-0000-0000-0000-000000000015';
      await db.query("insert into auth.users (id, email) values ($1, 'guias@example.com'), ($2, 'dinero@example.com')", [soloGuias, conDinero]);
      await db.exec(`
        update public.app_usuarios set rol = 'empleado', activo = true where user_id in ('${soloGuias}', '${conDinero}');
        insert into public.app_permisos (user_id, cuenta, modulos) values
          ('${soloGuias}', 'T_MOD', array['guias']), ('${conDinero}', 'T_MOD', array['guias', 'dinero']);
        insert into public.effi_wallet (cuenta, id, t_movimiento, valor, vigente, fecha_trans) values ('T_MOD', 1, 1, 300, true, now());
        insert into public.effi_guia_estados (cuenta, empresa, sucursal, id_guia, fecha_hist_est, guia_inicial_adicional, est_guia_new, est_guia_new_efficommerce)
          values ('T_MOD', 3, 1, 1, now(), false, 2, 2);
        update public.effi_guias set valor_recaudo = 100, fecha_recaudo = now() where cuenta = 'T_MOD' and id = 1;
      `);
      const leer = (u: string) =>
        como(u, async () => {
          const r = await db.query<{ recaudo: string; pagos: string; eventos: number; valor: string; pagada: boolean; ops: number }>(
            `with v as (select public.envivo_vivo(array['T_MOD'], 60) as j)
             select (j -> 'pulso' -> 'cuentas' -> 0 ->> 'recaudo_hoy') as recaudo, (j -> 'pulso' -> 'cuentas' -> 0 ->> 'pagos_hoy') as pagos,
                    jsonb_array_length(j -> 'eventos') as eventos, (j -> 'eventos' -> 0 ->> 'valor_recaudo') as valor,
                    (j -> 'eventos' -> 0 ->> 'pagada')::boolean as pagada,
                    (select count(*) from jsonb_each(j -> 'pulso' -> 'cuentas' -> 0 -> 'hoy'))::int as ops
             from v`,
          );
          return r.rows[0];
        });
      const sin = await leer(soloGuias);
      expect(sin.eventos).toBe(1);
      expect(Number(sin.recaudo)).toBe(0);
      expect(Number(sin.pagos)).toBe(0);
      expect(Number(sin.valor)).toBe(0);
      expect(sin.pagada).toBe(false);
      for (const u of [conDinero, conResumen, dueno, socio]) {
        const con = await leer(u);
        if (u === conResumen) {
          // "resumen" no incluye "guias": no ve En vivo, pero si lo viera el dinero saldría lleno (ver app_cuentas_visibles_en).
          expect(con.eventos).toBe(0);
          continue;
        }
        expect(Number(con.recaudo)).toBe(300);
        expect(Number(con.pagos)).toBe(1);
        expect(Number(con.valor)).toBe(100);
        expect(con.pagada).toBe(true);
      }
    });

    it('ninguna función ni política pública usa app_cuentas_visibles() sin módulo', async () => {
      const f = await db.query<{ proname: string }>(
        "select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prosrc ~ 'app_cuentas_visibles[(][)]'",
      );
      expect(f.rows).toEqual([]);
      const p = await db.query<{ policyname: string }>(
        "select policyname from pg_policies where schemaname = 'public' and (coalesce(qual, '') || coalesce(with_check, '')) ~ 'app_cuentas_visibles[(][)]'",
      );
      expect(p.rows).toEqual([]);
    });
  });

  describe('effi_ingest (lo que guarda el sync de Effi)', () => {
    const resp = (data: unknown[]) => JSON.stringify({ ok: true, data, paginacion: { total: data.length, total_paginas: 1 } });
    const ingest = async (recurso: string, data: unknown[]) =>
      (await db.query<{ n: number }>('select public.effi_ingest($1, $2, $3::jsonb) as n', ['TIENDA_ING', recurso, resp(data)])).rows[0]!.n;

    beforeAll(async () => {
      await db.exec(`insert into public.effi_accounts (slug, nombre, tipo, pais, divisa, tz_offset_min) values ('TIENDA_ING', 'Ingesta', 'tienda', 'CO', 'COP', -300)`);
    });

    it('guarda guías, quita campos vacíos y toma la empresa de la primera guía', async () => {
      const g = { id: 1, empresa: 555, sucursal: 1, guia: '9001', recaudo: 1, valor_recaudo: '89900.00', fecha_trans: '2026-10-20 15:00:00', fecha_estado_final: '' };
      expect(await ingest('guias', [g])).toBe(1);
      expect(await ingest('guias', [g])).toBe(1); // upsert: actualiza, no duplica
      const r = await db.query<{ n: number; empresa: string; utc: string }>(
        `select (select count(*)::int from public.effi_guias where cuenta = 'TIENDA_ING') n,
                (select empresa_id::text from public.effi_accounts where slug = 'TIENDA_ING') empresa,
                (select to_char(fecha_trans at time zone 'UTC', 'YYYY-MM-DD HH24:MI') from public.effi_guias where cuenta = 'TIENDA_ING') utc`);
      expect(r.rows[0]).toEqual({ n: 1, empresa: '555', utc: '2026-10-20 15:00' });
    });

    it('guarda el historial (id → id_guia, empresa de la cuenta), no lo duplica y actualiza el último cambio', async () => {
      const h = { id: 1, sucursal: 1, fecha_hist_est: '2026-10-22 08:30:00', guia_inicial_adicional: 1, est_guia_new: 4, estado_new: 'Entregada', guia: '9001' };
      expect(await ingest('hist', [h])).toBe(1);
      expect(await ingest('hist', [h])).toBe(0);
      const r = await db.query<{ u: string }>(`select to_char(ultimo_cambio_estado at time zone 'UTC', 'YYYY-MM-DD HH24:MI') u from public.effi_guias where cuenta = 'TIENDA_ING'`);
      expect(r.rows[0]!.u).toBe('2026-10-22 08:30');
    });

    it('cada cambio del historial actualiza el estado de la guía, aunque llegue en desorden', async () => {
      const h = (fecha: string, est: number, inicial = 1) => ({
        id: 1, sucursal: 1, fecha_hist_est: fecha, guia_inicial_adicional: inicial, est_guia_new: est, estado_new: `E${est}`,
        est_guia_new_efficommerce: est, estado_new_efficommerce: `G${est}`, guia: '9001' });
      const estado = async () => (await db.query<{ e: number; t: string; f: string | null }>(
        `select est_guia_efficommerce e, estado_efficommerce t, to_char(fecha_estado_final at time zone 'UTC', 'MM-DD') f from public.effi_guias where cuenta = 'TIENDA_ING'`)).rows[0];
      await ingest('hist', [h('2026-10-23 08:00:00', 2)]);
      expect(await estado()).toEqual({ e: 2, t: 'G2', f: null });
      await ingest('hist', [h('2026-10-25 08:00:00', 5), h('2026-10-26 08:00:00', 2, 0)]); // la guía de devolución no cambia la inicial
      expect(await estado()).toEqual({ e: 5, t: 'G5', f: '10-25' });
      await ingest('hist', [h('2026-10-24 08:00:00', 3)]); // más viejo: no retrocede
      expect(await estado()).toEqual({ e: 5, t: 'G5', f: '10-25' });
    });

    it('la relectura de guías se encola una sola vez por cuenta activa', async () => {
      const pendientes = async () => (await db.query<{ n: number }>(
        "select count(*)::int n from public.effi_sync_jobs where cuenta = 'TIENDA_ING' and recurso = 'guias' and estado = 'pendiente'")).rows[0]!.n;
      await db.exec('select public.effi_releer_guias(); select public.effi_releer_guias();');
      expect(await pendientes()).toBe(1);
      await db.exec("delete from public.effi_sync_jobs where recurso = 'guias' and estado = 'pendiente'");
    });

    it('guarda wallet y novedades, y rechaza recursos o cuentas desconocidas', async () => {
      expect(await ingest('wallet', [{ id: 77, t_movimiento: 1, tipo_movimiento: 'Recaudo de venta', valor: '89900.00', guia_inicial: '9001', fecha_trans: '2026-10-23 10:00:00' }])).toBe(1);
      expect(await ingest('novedades_2', [{ id: 5, empresa: 555, guia: '9001', estado_novedad: 'Abierta' }])).toBe(1);
      await expect(ingest('otra_cosa', [{ id: 1 }])).rejects.toThrow(/Recurso desconocido/);
      await expect(db.query(`select public.effi_ingest('NO_EXISTE', 'guias', '{"data":[]}')`)).rejects.toThrow(/Cuenta desconocida/);
    });

    it('un usuario con sesión no puede llamarla', async () => {
      await expect(como(null, () => db.query(`select public.effi_ingest('TIENDA_ING', 'guias', '{"data":[]}')`))).rejects.toThrow(/permission denied/);
    });

    it('deja programados el sync cada minuto y el refresco de resúmenes activo', async () => {
      const r = await db.query<{ jobname: string; active: boolean }>(`select jobname, active from cron.job where jobname in ('effi-sync', 'effi-resumenes') order by 1`);
      expect(r.rows).toEqual([{ jobname: 'effi-resumenes', active: true }, { jobname: 'effi-sync', active: true }]);
      const ag = await db.query<{ jobname: string }>(`select jobname from cron.job where jobname in ('auto-vigilancia', 'auto-convertir') order by 1`);
      expect(ag.rows.map((x) => x.jobname)).toEqual(['auto-convertir', 'auto-vigilancia']);
    });
  });

  describe('script conectar-cuenta-effi.sql', () => {
    const script = readFileSync(join(SUPABASE, 'scripts', 'conectar-cuenta-effi.sql'), 'utf8');

    it('sin API key no hace nada y avisa', async () => {
      await expect(db.exec(script)).rejects.toThrow(/Pega tu API key/);
    });

    it('con la key crea la cuenta, guarda la key en Vault, encola la historia y apaga la demo', async () => {
      await db.exec(`insert into public.effi_accounts (slug, nombre, tipo, pais, divisa) values ('DEMO_X_CO', 'demo', 'tienda', 'CO', 'COP')`);
      const sql = script
        .replace("'PEGA_AQUI_TU_API_KEY';", "'clave-de-prueba-0123456789-abcdef';")
        .replace("'TIENDA_CO';", "'TIENDA_SCRIPT_GT';")
        .replace("v_pais         text    := 'CO';", "v_pais         text    := 'GT';");
      await db.exec(sql);
      const r = await db.query<Record<string, unknown>>(`
        select (select divisa from public.effi_accounts where slug = 'TIENDA_SCRIPT_GT') divisa,
               (select tz_offset_min from public.effi_accounts where slug = 'TIENDA_SCRIPT_GT') tz,
               (select count(*)::int from vault.decrypted_secrets where name = 'effi_api_key_TIENDA_SCRIPT_GT' and decrypted_secret = 'clave-de-prueba-0123456789-abcdef') key,
               (select string_agg(recurso, ',' order by id) from public.effi_sync_jobs where cuenta = 'TIENDA_SCRIPT_GT') jobs,
               (select activa from public.effi_accounts where slug = 'DEMO_X_CO') demo_activa`);
      expect(r.rows[0]).toEqual({ divisa: 'GTQ', tz: -360, key: 1, jobs: 'guias,hist,wallet,novedades_1,novedades_2', demo_activa: false });
      // Correrlo otra vez (p. ej. al renovar la key) no duplica la carga histórica.
      await db.exec(sql);
      const j = await db.query<{ n: number }>(`select count(*)::int n from public.effi_sync_jobs where cuenta = 'TIENDA_SCRIPT_GT'`);
      expect(j.rows[0]!.n).toBe(5);
    });
  });

  describe('effi_renombrar_cuenta', () => {
    it('mueve guías, historial, sync y la API key al nombre nuevo y borra el viejo', async () => {
      await db.exec(`
        insert into public.effi_accounts (slug, nombre, tipo, pais, divisa, empresa_id) values ('REN_EFFI', 'Ren', 'tienda', 'CO', 'COP', 7);
        insert into public.effi_guias (cuenta, empresa, sucursal, id, guia) values ('REN_EFFI', 7, 1, 1, 'R1');
        insert into public.effi_guia_estados (cuenta, empresa, sucursal, id_guia, fecha_hist_est, guia_inicial_adicional, est_guia_new) values ('REN_EFFI', 7, 1, 1, now(), true, 2);
        insert into public.effi_sync_jobs (cuenta, recurso, desde_utc, hasta_utc, avance_utc) values ('REN_EFFI', 'guias', now() - interval '1 day', now(), now() - interval '1 day');
        select public.effi_set_api_key('REN_EFFI', 'clave-de-prueba-renombrar-123456');
      `);
      await db.exec(`select public.effi_renombrar_cuenta('REN_EFFI', 'REN_CO')`);
      const r = await db.query<Record<string, unknown>>(`
        select (select count(*)::int from public.effi_accounts where slug = 'REN_EFFI') viejo,
               (select empresa_id::int from public.effi_accounts where slug = 'REN_CO') empresa,
               (select count(*)::int from public.effi_guias where cuenta = 'REN_CO') guias,
               (select count(*)::int from public.effi_guia_estados where cuenta = 'REN_CO') estados,
               (select count(*)::int from public.effi_sync_jobs where cuenta = 'REN_CO') jobs,
               (select count(*)::int from vault.decrypted_secrets where name = 'effi_api_key_REN_CO' and decrypted_secret = 'clave-de-prueba-renombrar-123456') key,
               (select bloqueado_hasta = '-infinity' from public.effi_sync_lock) candado_libre`);
      expect(r.rows[0]).toEqual({ viejo: 0, empresa: 7, guias: 1, estados: 1, jobs: 1, key: 1, candado_libre: true });
    });

    it('rechaza nombres inválidos o ya usados', async () => {
      await expect(db.exec(`select public.effi_renombrar_cuenta('REN_CO', 'minusculas')`)).rejects.toThrow(/MAYÚSCULAS/);
      await expect(db.exec(`select public.effi_renombrar_cuenta('NO_EXISTE_CO', 'OTRA_CO')`)).rejects.toThrow(/desconocida/);
    });

    it('el script de conexión exige que el nombre termine en el país', async () => {
      const script = readFileSync(join(SUPABASE, 'scripts', 'conectar-cuenta-effi.sql'), 'utf8')
        .replace("'PEGA_AQUI_TU_API_KEY';", "'clave-de-prueba-0123456789-abcdef';")
        .replace("'TIENDA_CO';", "'MI_MARCA_EFFI';");
      await expect(db.exec(script)).rejects.toThrow(/debe terminar en _CO/);
    });

    it('un usuario con sesión no puede renombrar cuentas', async () => {
      await expect(como(null, () => db.query(`select public.effi_renombrar_cuenta('REN_CO', 'REN2_CO')`))).rejects.toThrow(/permission denied/);
    });
  });

  describe('tiempo real (envivo_senales)', () => {
    it('una ingesta de varias filas deja una sola señal por cuenta', async () => {
      await db.exec(`insert into public.effi_accounts (slug, nombre, tipo, pais, divisa, empresa_id) values ('RT_CO', 'RT', 'tienda', 'CO', 'COP', 9)`);
      await db.exec(`insert into public.effi_guia_estados (cuenta, empresa, sucursal, id_guia, fecha_hist_est, guia_inicial_adicional, est_guia_new)
        values ('RT_CO', 9, 1, 1, now(), true, 2), ('RT_CO', 9, 1, 2, now(), true, 4)`);
      const r = await db.query<{ n: number }>(`select count(*)::int n from public.envivo_senales where cuenta = 'RT_CO'`);
      expect(r.rows[0]!.n).toBe(1);
    });

    it('las órdenes del agente también marcan la cuenta', async () => {
      await db.exec(`delete from public.envivo_senales where cuenta = 'RT_CO'`);
      await db.exec(`insert into public.auto_ordenes (cuenta, sucursal, id, fecha_orden) values ('RT_CO', 1, 77, now())`);
      const r = await db.query<{ n: number }>(`select count(*)::int n from public.envivo_senales where cuenta = 'RT_CO'`);
      expect(r.rows[0]!.n).toBe(1);
    });

    it('un usuario sin acceso a la cuenta no ve su señal', async () => {
      const r = await como('00000000-0000-0000-0000-0000000000ee', () => db.query(`select * from public.envivo_senales where cuenta = 'RT_CO'`));
      expect(r.rows).toEqual([]);
    });

    it('las funciones del webhook solo las usa el servidor', async () => {
      for (const f of [`effi_sync_token_valor()`, `effi_webhook_secreto('RT_CO', 'guia_transporte.tracking')`,
        `effi_set_webhook_secreto('RT_CO', 'guia_transporte.tracking', 'x')`]) {
        await expect(como(null, () => db.query(`select public.${f}`))).rejects.toThrow(/permission denied/);
      }
    });

    it('guarda y lee el secreto de un webhook', async () => {
      await db.exec(`select public.effi_set_webhook_secreto('RT_CO', 'guia_transporte.tracking', 'secreto-de-prueba-64')`);
      const r = await db.query<{ s: string }>(`select public.effi_webhook_secreto('RT_CO', 'guia_transporte.tracking') s`);
      expect(r.rows[0]!.s).toBe('secreto-de-prueba-64');
      await expect(db.exec(`select public.effi_set_webhook_secreto('RT_CO', 'evento raro', 'x')`)).rejects.toThrow(/Evento inválido/);
    });

    it('con un secreto guardado, la cuenta exige firma en todos sus avisos', async () => {
      const r = await db.query<{ rt: boolean; otra: boolean }>(
        `select public.effi_webhook_requiere_firma('RT_CO') rt, public.effi_webhook_requiere_firma('RT_OTRA_CO') otra`);
      expect(r.rows[0]).toEqual({ rt: true, otra: false });
      await expect(como(null, () => db.query(`select public.effi_webhook_requiere_firma('RT_CO')`))).rejects.toThrow(/permission denied/);
    });

    it('el freno del webhook deja pasar un disparo por clave cada N segundos', async () => {
      const reservar = async (c: string) => (await db.query<{ ok: boolean }>(`select public.effi_webhook_reservar($1, 5) ok`, [c])).rows[0]!.ok;
      expect(await reservar('sync')).toBe(true);
      expect(await reservar('sync')).toBe(false);
      expect(await reservar('vigilar:RT_CO')).toBe(true);
      await db.exec(`update public.effi_webhook_cooldown set ultimo = now() - interval '6 seconds' where clave = 'sync'`);
      expect(await reservar('sync')).toBe(true);
      await expect(como(null, () => db.query(`select public.effi_webhook_reservar('sync', 5)`))).rejects.toThrow(/permission denied/);
    });

    it('la vigilancia de órdenes corre cada minuto', async () => {
      const r = await db.query<{ schedule: string }>(`select schedule from cron.job where jobname = 'auto-vigilancia'`);
      expect(r.rows[0]!.schedule).toBe('* * * * *');
    });
  });

  describe('configuración desde el panel (app_config_*)', () => {
    const dueno = '00000000-0000-0000-0000-000000000001';
    const otro = '00000000-0000-0000-0000-000000000002';
    const KEY = 'clave-panel-0123456789-abcdefghij';
    const SECRETO = 'a'.repeat(64);
    const guardar = (slug: string, key: string | null, nombre = 'Cuenta del panel') =>
      db.query(`select public.app_config_guardar_cuenta($1, $2, 'tienda', $3, $4)`, [slug, nombre, slug.slice(-2), key]);
    const lista = async () =>
      (await db.query<{ d: { funciones_listas: boolean; cuentas: Record<string, unknown>[] } | null }>(`select public.app_config_lista() d`)).rows[0]!.d;

    it('quien no es el dueño no ve ni cambia nada', async () => {
      for (const quien of [otro, null]) {
        expect(await como(quien, lista)).toBeNull();
        await expect(como(quien, () => guardar('CFG_GT', KEY))).rejects.toThrow(/Solo el dueño/);
        await expect(como(quien, () => db.query(`select public.app_config_guardar_secreto('T_UNO', 'guia_transporte.crear', $1)`, [SECRETO]))).rejects.toThrow(/Solo el dueño/);
        await expect(como(quien, () => db.query(`select public.app_config_borrar_secretos('T_UNO')`))).rejects.toThrow(/Solo el dueño/);
        await expect(como(quien, () => db.query(`select public.app_config_activar_cuenta('T_UNO', false)`))).rejects.toThrow(/Solo el dueño/);
        await expect(como(quien, () => db.query(`select public.app_config_guardar_funciones_url('https://ejemplo.supabase.co')`))).rejects.toThrow(/Solo el dueño/);
      }
    });

    it('anon no puede ejecutar ninguna', async () => {
      const r = await db.query<{ n: number }>(`
        select count(*)::int n from pg_proc p join pg_namespace s on s.oid = p.pronamespace
        where s.nspname = 'public' and p.proname like 'app\_config\_%' and has_function_privilege('anon', p.oid, 'execute')`);
      expect(r.rows[0]!.n).toBe(0);
    });

    it('el dueño conecta una cuenta: key en Vault, historia encolada y la lista no trae la key', async () => {
      await como(dueno, () => guardar('CFG_GT', KEY));
      const r = await db.query<Record<string, unknown>>(`
        select (select divisa from public.effi_accounts where slug = 'CFG_GT') divisa,
               (select tz_offset_min from public.effi_accounts where slug = 'CFG_GT') tz,
               (select count(*)::int from vault.decrypted_secrets where name = 'effi_api_key_CFG_GT' and decrypted_secret = '${KEY}') key,
               (select string_agg(recurso, ',' order by id) from public.effi_sync_jobs where cuenta = 'CFG_GT') jobs`);
      expect(r.rows[0]).toEqual({ divisa: 'GTQ', tz: -360, key: 1, jobs: 'guias,hist,wallet,novedades_1,novedades_2' });
      const d = await como(dueno, lista);
      const c = d!.cuentas.find((x) => x.slug === 'CFG_GT')!;
      expect(c.tiene_key).toBe(true);
      expect(JSON.stringify(d)).not.toContain(KEY);
    });

    it('editar sin key conserva la guardada y no repite la carga histórica', async () => {
      await como(dueno, () => guardar('CFG_GT', '', 'Nombre nuevo'));
      const r = await db.query<Record<string, unknown>>(`
        select (select nombre from public.effi_accounts where slug = 'CFG_GT') nombre,
               (select count(*)::int from vault.decrypted_secrets where name = 'effi_api_key_CFG_GT' and decrypted_secret = '${KEY}') key,
               (select count(*)::int from public.effi_sync_jobs where cuenta = 'CFG_GT') jobs`);
      expect(r.rows[0]).toEqual({ nombre: 'Nombre nuevo', key: 1, jobs: 5 });
    });

    it('valida nombre corto, país y key', async () => {
      await expect(como(dueno, () => guardar('cfg_gt', KEY))).rejects.toThrow(/MAYÚSCULAS/);
      await expect(como(dueno, () => db.query(`select public.app_config_guardar_cuenta('CFG_CO', 'x', 'tienda', 'GT', $1)`, [KEY]))).rejects.toThrow(/terminar en _GT/);
      await expect(como(dueno, () => guardar('NUEVA_CO', null))).rejects.toThrow(/Pega la API key/);
      await expect(como(dueno, () => guardar('NUEVA_CO', 'corta'))).rejects.toThrow(/incompleta/);
      await expect(como(dueno, () => guardar('DEMO_X_CO', KEY))).rejects.toThrow(/DEMO_/);
    });

    it('guarda secretos por evento y al borrarlos no toca los de otra cuenta con nombre parecido', async () => {
      await como(dueno, () => guardar('CFG_GT_CO', KEY));
      await como(dueno, () => db.query(`select public.app_config_guardar_secreto('CFG_GT', 'guia_transporte.tracking', $1)`, [SECRETO]));
      await como(dueno, () => db.query(`select public.app_config_guardar_secreto('CFG_GT_CO', 'guia_transporte.crear', $1)`, [SECRETO]));
      await expect(como(dueno, () => db.query(`select public.app_config_guardar_secreto('CFG_GT', 'guia_transporte.crear', 'corto')`))).rejects.toThrow(/incompleto/);
      let d = await como(dueno, lista);
      expect(d!.cuentas.find((x) => x.slug === 'CFG_GT')!.secretos).toEqual(['guia_transporte.tracking']);
      expect(d!.cuentas.find((x) => x.slug === 'CFG_GT_CO')!.secretos).toEqual(['guia_transporte.crear']);
      expect(JSON.stringify(d)).not.toContain(SECRETO);
      const b = await como(dueno, () => db.query<{ n: number }>(`select public.app_config_borrar_secretos('CFG_GT') n`));
      expect(b.rows[0]!.n).toBe(1);
      d = await como(dueno, lista);
      expect(d!.cuentas.find((x) => x.slug === 'CFG_GT')!.secretos).toEqual([]);
      expect(d!.cuentas.find((x) => x.slug === 'CFG_GT_CO')!.secretos).toEqual(['guia_transporte.crear']);
    });

    it('pausa y reactiva una cuenta', async () => {
      await como(dueno, () => db.query(`select public.app_config_activar_cuenta('CFG_GT', false)`));
      expect((await db.query<{ activa: boolean }>(`select activa from public.effi_accounts where slug = 'CFG_GT'`)).rows[0]!.activa).toBe(false);
      await como(dueno, () => db.query(`select public.app_config_activar_cuenta('CFG_GT', true)`));
      await expect(como(dueno, () => db.query(`select public.app_config_activar_cuenta('NO_EXISTE_CO', true)`))).rejects.toThrow(/desconocida/);
    });

    it('guarda la dirección de las funciones y la deja lista para los trabajos programados', async () => {
      await db.exec(`delete from vault.secrets where name = 'effi_functions_url'`);
      expect((await como(dueno, lista))!.funciones_listas).toBe(false);
      await expect(como(dueno, () => db.query(`select public.app_config_guardar_funciones_url('http://inseguro.example')`))).rejects.toThrow(/inválida/);
      await como(dueno, () => db.query(`select public.app_config_guardar_funciones_url('https://ejemplo.supabase.co/')`));
      expect((await como(dueno, lista))!.funciones_listas).toBe(true);
      const r = await db.query<{ u: string }>(`select public.effi_functions_url() u`);
      expect(r.rows[0]!.u).toBe('https://ejemplo.supabase.co/functions/v1/');
    });
  });

  describe('primer registro (app_hay_dueno)', () => {
    it('la puede consultar cualquiera, sin sesión, y dice si ya hay dueño', async () => {
      const r = await db.query<{ anon: boolean; hay: boolean }>(`
        select has_function_privilege('anon', 'public.app_hay_dueno()', 'execute') anon, public.app_hay_dueno() hay`);
      expect(r.rows[0]).toEqual({ anon: true, hay: true });
    });
  });

  describe('contrato entre el panel y la base', () => {
    const WEB = fileURLToPath(new URL('../../apps/web/src', import.meta.url));
    const fuentes = (readdirSync(WEB, { recursive: true }) as string[])
      .filter((f) => /\.tsx?$/.test(f))
      .map((f) => readFileSync(join(WEB, f), 'utf8'))
      .join('\n');
    const nombres = (re: RegExp) => [...new Set([...fuentes.matchAll(re)].map((m) => m[1]!))].sort();

    it('toda función que llama el panel existe', async () => {
      const usadas = nombres(/\.rpc\(\s*["']([a-z_]+)["']/g);
      expect(usadas.length).toBeGreaterThan(40);
      const r = await db.query<{ f: string }>(
        "select distinct p.proname as f from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'",
      );
      const hay = new Set(r.rows.map((x) => x.f));
      expect(usadas.filter((f) => !hay.has(f))).toEqual([]);
    });

    it('toda tabla o vista que lee el panel existe', async () => {
      const usadas = nombres(/\.from\(\s*["']([a-z_]+)["']/g);
      const r = await db.query<{ t: string }>(
        "select c.relname as t from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r', 'v')",
      );
      const hay = new Set(r.rows.map((x) => x.t));
      expect(usadas.filter((t) => !hay.has(t))).toEqual([]);
    });

    it('el feed trae las columnas que pide el panel, incluidos los filtros', async () => {
      const feed = readFileSync(join(WEB, 'components/feed.tsx'), 'utf8');
      const pedidas = feed.match(/\.select\("([a-z_,]+)"\)/)![1]!.split(',');
      const filtros = [...feed.matchAll(/\.(?:in|gte|order)\("([a-z_]+)"/g)].map((m) => m[1]!);
      const r = await db.query<{ c: string }>(
        "select column_name as c from information_schema.columns where table_schema = 'public' and table_name = 'v_feed_estados'",
      );
      const hay = new Set(r.rows.map((x) => x.c));
      expect([...pedidas, ...filtros].filter((c) => !hay.has(c))).toEqual([]);
    });
  });

  describe('saneamiento del panel', () => {
    const dueno = '00000000-0000-0000-0000-000000000001';
    const soloNovedades = '00000000-0000-0000-0000-000000000011';
    const conResumen = '00000000-0000-0000-0000-000000000012';

    it('v_feed_estados: "pagada" solo sale para quien ve dinero o datos de la cuenta', async () => {
      await db.exec(`
        insert into public.effi_guias (cuenta, empresa, sucursal, id, guia, fecha_trans, est_guia_efficommerce, fecha_recaudo)
          values ('T_MOD', 3, 1, 900, 'G900', now(), 4, now());
        insert into public.effi_guia_estados (cuenta, empresa, sucursal, id_guia, fecha_hist_est, guia_inicial_adicional, est_guia_new, est_guia_new_efficommerce, guia)
          values ('T_MOD', 3, 1, 900, now(), false, 4, 4, 'G900');`);
      const q = () => db.query<{ e: number; p: boolean }>(
        "select est_guia_new_efficommerce as e, pagada as p from public.v_feed_estados where guia = 'G900'");
      expect((await como(conResumen, q)).rows).toEqual([{ e: 4, p: true }]);
      expect((await como(soloNovedades, q)).rows).toEqual([{ e: 4, p: false }]);
      await db.exec("delete from public.effi_guia_estados where guia = 'G900'; delete from public.effi_guias where guia = 'G900'");
    });

    it('app_ultimo_sync: solo cuenta las cuentas visibles y anon no la ejecuta', async () => {
      await db.exec("insert into public.effi_sync_state (cuenta, recurso, ultimo_ok) values ('T_MOD', 'guias', '2026-12-01T00:00:00Z'), ('T_UNO', 'guias', '2026-12-05T00:00:00Z')");
      const q = () => db.query<{ f: string | null }>("select to_char(public.app_ultimo_sync() at time zone 'UTC', 'YYYY-MM-DD') as f");
      expect((await como(conResumen, q)).rows[0]!.f).toBe('2026-12-01');
      expect((await como(dueno, q)).rows[0]!.f).toBe('2026-12-05');
      expect((await como(null, q)).rows[0]!.f).toBeNull();
      const r = await db.query<{ ok: boolean }>("select has_function_privilege('anon', 'public.app_ultimo_sync()', 'execute') as ok");
      expect(r.rows[0]!.ok).toBe(false);
      await db.exec("delete from public.effi_sync_state where cuenta in ('T_MOD', 'T_UNO')");
    });

    it('la TRM del mes se promedia desde la diaria y respeta lo puesto a mano', async () => {
      await db.exec(`
        insert into public.app_trm_mes (mes, usd_cop, gtq_cop) values ('2026-01-01', 1000, 100);
        insert into public.app_trm_dia (fecha, usd_cop, usd_gtq) values ('2026-01-10', 4000, 8), ('2026-02-10', 4000, 8), ('2026-02-11', 4400, 8);`);
      const r = await db.query<{ mes: string; usd: number; gtq: number; estimada: boolean }>(
        "select to_char(mes, 'YYYY-MM') as mes, usd_cop::float as usd, gtq_cop::float as gtq, estimada from public.app_trm_mes order by mes");
      expect(r.rows).toEqual([
        { mes: '2026-01', usd: 1000, gtq: 100, estimada: false },
        { mes: '2026-02', usd: 4200, gtq: 525, estimada: false },
      ]);
      await db.exec('delete from public.app_trm_dia; delete from public.app_trm_mes');
    });
  });

  describe('Control Financiero', () => {
    const dueno = '00000000-0000-0000-0000-000000000001';
    const sinAcceso = '00000000-0000-0000-0000-000000000002';
    const lector = '00000000-0000-0000-0000-000000000021';
    const otroModulo = '00000000-0000-0000-0000-000000000022';
    const socio = '00000000-0000-0000-0000-000000000023';
    const socioAjeno = '00000000-0000-0000-0000-000000000024';
    const tablas = ['fin_metas_mensuales', 'fin_umbrales', 'fin_control_diario', 'fin_gastos_mensuales', 'fin_productos_costeo', 'fin_saldos'];
    const ponerDia = (cuenta: string) =>
      db.query("insert into public.fin_control_diario (cuenta, fecha, venta_bruta_cop, pauta_cop) values ($1, '2026-03-05', 1000, 100) returning cuenta", [cuenta]);

    beforeAll(async () => {
      await db.query(
        "insert into auth.users (id, email) values ($1, 'fin1@example.com'), ($2, 'fin2@example.com'), ($3, 'fin3@example.com'), ($4, 'fin4@example.com')",
        [lector, otroModulo, socio, socioAjeno],
      );
      await db.exec(`
        insert into public.app_sociedades (nombre, tipo, orden) values ('Fin A', 'tiendas', 90), ('Fin B', 'tiendas', 91);
        insert into public.effi_accounts (slug, nombre, tipo, pais, divisa, empresa_id, sociedad) values
          ('FIN_CO', 'Fin CO', 'tienda', 'CO', 'COP', 90, 'Fin A'), ('FIN_EC', 'Fin EC', 'tienda', 'EC', 'USD', 91, 'Fin A');
        update public.app_usuarios set rol = 'empleado', activo = true where user_id in ('${lector}', '${otroModulo}');
        update public.app_usuarios set rol = 'socio', activo = true, sociedades = array['Fin A'] where user_id = '${socio}';
        update public.app_usuarios set rol = 'socio', activo = true, sociedades = array['Fin B'] where user_id = '${socioAjeno}';
        insert into public.app_permisos (user_id, cuenta, modulos) values
          ('${lector}', 'FIN_CO', array['finanzas']), ('${otroModulo}', 'FIN_CO', array['resumen', 'dinero']);
      `);
    });

    it('fin_contexto: solo tiendas de Colombia con el módulo, y quién puede editar', async () => {
      const q = async (u: string) => (await como(u, () => db.query("select cuenta, editable from public.fin_contexto() where cuenta like 'FIN_%'"))).rows;
      expect([await q(dueno), await q(socio)]).toEqual([[{ cuenta: 'FIN_CO', editable: true }], [{ cuenta: 'FIN_CO', editable: true }]]);
      expect(await q(lector)).toEqual([{ cuenta: 'FIN_CO', editable: false }]);
      expect([await q(otroModulo), await q(socioAjeno), await q(sinAcceso)]).toEqual([[], [], []]);
    });

    it('las tablas nacen vacías', async () => {
      for (const t of tablas) expect((await db.query<{ n: number }>(`select count(*)::int n from public.${t}`)).rows[0]!.n).toBe(0);
    });

    it('solo dueño y socios de la sociedad escriben, y solo en Colombia', async () => {
      expect((await como(socio, () => ponerDia('FIN_CO'))).rows).toHaveLength(1);
      for (const u of [lector, otroModulo, socioAjeno, sinAcceso, null]) {
        await expect(como(u, () => ponerDia('FIN_CO'))).rejects.toThrow(/row-level security/);
      }
      await expect(como(dueno, () => ponerDia('FIN_EC'))).rejects.toThrow(/row-level security/);
      const cambio = (u: string) => como(u, () => db.query("update public.fin_control_diario set pauta_cop = 120 where cuenta = 'FIN_CO' returning actualizado_por"));
      expect((await cambio(lector)).rows).toHaveLength(0);
      expect((await cambio(dueno)).rows).toEqual([{ actualizado_por: dueno }]);
      expect((await como(lector, () => db.query("delete from public.fin_control_diario where cuenta = 'FIN_CO' returning 1"))).rows).toHaveLength(0);
    });

    it('lee solo quien tiene el módulo en la cuenta', async () => {
      const n = async (u: string | null) =>
        (await como(u, () => db.query<{ n: number }>('select count(*)::int n from public.fin_control_diario'))).rows[0]!.n;
      expect([await n(dueno), await n(socio), await n(lector)]).toEqual([1, 1, 1]);
      expect([await n(otroModulo), await n(socioAjeno), await n(sinAcceso), await n(null)]).toEqual([0, 0, 0, 0]);
      for (const t of tablas) {
        const r = await db.query<{ a: boolean }>(`select has_table_privilege('anon', 'public.${t}', 'select') a`);
        expect(r.rows[0]!.a).toBe(false);
      }
    });

    it('copiar mes anterior: solo recurrentes, en pendiente y sin repetir', async () => {
      await como(socio, () => db.exec(`
        insert into public.fin_gastos_mensuales (cuenta, mes, categoria, concepto, monto_cop, estado, recurrente) values
          ('FIN_CO', '2026-02-01', 'servicios', 'a', 10, 'pagado', true),
          ('FIN_CO', '2026-02-01', 'nomina', 'b', 20, 'pagado', true),
          ('FIN_CO', '2026-02-01', 'otros', 'c', 30, 'pagado', false),
          ('FIN_CO', '2026-03-01', 'nomina', 'b', 25, 'pagado', true);`));
      const copiar = (u: string) => como(u, () => db.query<{ n: number }>("select public.fin_copiar_gastos('FIN_CO', '2026-03-15') as n"));
      await expect(copiar(lector)).rejects.toThrow(/Sin permiso/);
      expect((await copiar(socio)).rows[0]!.n).toBe(1);
      expect((await copiar(socio)).rows[0]!.n).toBe(0);
      const r = await db.query("select concepto, monto_cop::int m, estado from public.fin_gastos_mensuales where mes = '2026-03-01' order by 1");
      expect(r.rows).toEqual([{ concepto: 'a', m: 10, estado: 'pendiente' }, { concepto: 'b', m: 25, estado: 'pagado' }]);
    });

    it('fin_diario cruza lo digitado con las guías (por día local de creación) y el wallet', async () => {
      await db.exec(`
        insert into public.effi_guias (cuenta, empresa, sucursal, id, guia, fecha_trans, est_guia_efficommerce, valor_recaudo, valor_declarado, vigente) values
          ('FIN_CO', 90, 1, 1, 'F1', '2026-03-05T15:00:00Z', 4, 100, 90, true),
          ('FIN_CO', 90, 1, 2, 'F2', '2026-03-06T03:00:00Z', 5, 200, 0, true),
          ('FIN_CO', 90, 1, 3, 'F3', '2026-03-05T15:00:00Z', 1, 0, 50, true),
          ('FIN_CO', 90, 1, 4, 'F4', '2026-03-05T15:00:00Z', 7, 999, 0, true),
          ('FIN_CO', 90, 1, 5, 'F5', '2026-03-05T15:00:00Z', 2, 999, 0, false),
          ('FIN_CO', 90, 1, 6, 'F6', '2026-04-01T04:00:00Z', 9, 70, 0, true);
        insert into public.effi_wallet (cuenta, id, fecha_trans, t_movimiento, valor, vigente) values
          ('FIN_CO', 1, '2026-03-10T15:00:00Z', 1, 100, true), ('FIN_CO', 2, '2026-03-10T15:00:00Z', 1, 500, false),
          ('FIN_CO', 3, '2026-03-10T15:00:00Z', 7, -20, true);`);
      const q = () => db.query<Record<string, unknown>>(`
        select to_char(fecha, 'DD') d, venta_bruta::int vb, pauta::int p, despachadas::int n, venta_despachada::int v, entregadas::int e,
          devueltas::int dv, en_proceso::int pr, generadas::int g, en_oficina::int o, recaudo::int r
        from public.fin_diario(null, '2026-03-20')`);
      const f = (await como(lector, q)).rows;
      expect(f).toHaveLength(31);
      expect(f[4]).toEqual({ d: '05', vb: 1000, p: 120, n: 3, v: 350, e: 1, dv: 1, pr: 1, g: 1, o: 0, r: 0 });
      expect(f[9]).toMatchObject({ d: '10', vb: null, p: null, n: 0, r: 100 });
      expect(f[30]).toMatchObject({ d: '31', n: 1, v: 70, o: 1, pr: 1 });
      expect((await como(otroModulo, q)).rows).toEqual([]);
      expect((await como(sinAcceso, q)).rows).toEqual([]);
    });

    it('fin_costeo: márgenes y CPA con el costo vigente en el mes', async () => {
      await como(socio, () => db.exec(`
        insert into public.fin_productos_costeo (cuenta, producto, precio_venta, costo, empaque, flete, flete_devolucion, pct_devolucion, vigente_desde) values
          ('FIN_CO', 'P', 100, 20, 5, 15, 10, 0.2, '2026-01-01'), ('FIN_CO', 'P', 100, 40, 5, 15, 10, 0.2, '2026-04-01');`));
      const q = (mes: string) => como(lector, () => db.query<{ mb: number; pmb: number; eq: number; ob: number | null }>(
        `select margen_bruto::float mb, pct_margen_bruto::float pmb, cpa_equilibrio::float eq, cpa_objetivo::float ob from public.fin_costeo('FIN_CO', '${mes}')`));
      // 0.8 × (100 − 20) − 5 − 15 − 0.2 × 10 = 42; sin meta no hay objetivo.
      expect((await q('2026-03-01')).rows).toEqual([{ mb: 60, pmb: 0.6, eq: 42, ob: null }]);
      // Gastos del mes = 35; venta entregada meta = 1000 × 0.5 × 0.7 = 350 → 10 % + 15 % neto = 25 % de 80 = 20.
      await como(socio, () => db.exec(
        "insert into public.fin_metas_mensuales (cuenta, mes, meta_venta_bruta, pct_despacho, pct_entrega, pct_margen_neto) values ('FIN_CO', '2026-03-01', 1000, 0.5, 0.7, 0.15)"));
      expect((await q('2026-03-01')).rows[0]!.ob).toBe(22);
      expect((await q('2026-04-01')).rows).toEqual([{ mb: 40, pmb: 0.4, eq: 26, ob: null }]);
      expect((await como(otroModulo, () => db.query("select * from public.fin_costeo('FIN_CO', '2026-03-01')"))).rows).toEqual([]);
    });

    it('fin_articulos separa los artículos de una guía', async () => {
      const r = await db.query("select cantidad, articulo from public.fin_articulos('2 * Crema 1.5 oz. 1 * GOTAS x 10ML. ')");
      expect(r.rows).toEqual([{ cantidad: 2, articulo: 'Crema 1.5 oz' }, { cantidad: 1, articulo: 'GOTAS x 10ML' }]);
      expect((await db.query("select * from public.fin_articulos(null)")).rows).toEqual([]);
    });

    it('fin_clave ignora mayúsculas, tildes y espacios, pero no las cifras', async () => {
      const r = await db.query<{ a: string; b: string; c: string; d: string }>(
        "select public.fin_clave('Loción  Ñame x 15 ML. ') a, public.fin_clave('LOCION NAME X 15ml') b, public.fin_clave(normalize('Loción Ñame x 15ml', NFD)) c, public.fin_clave('Loción Ñame x 1.5ml') d");
      const { a, b, c, d } = r.rows[0]!;
      expect([a, b, c]).toEqual(Array(3).fill('locionnamex15ml'));
      expect(d).not.toBe(a);
    });

    it('fin_diario trae la pauta de Publicidad y respeta la escrita a mano', async () => {
      await db.exec(`
        insert into public.app_publicidad_diaria (cuenta, fecha, cuenta_ads, monto_cop) values
          ('FIN_CO', '2026-09-02', 'A', 100), ('FIN_CO', '2026-09-02', 'B', 50), ('FIN_CO', '2026-09-04', 'A', 70), ('FIN_CO', '2026-09-05', 'A', 80);
        insert into public.fin_control_diario (cuenta, fecha, venta_bruta_cop, pauta_cop) values ('FIN_CO', '2026-09-02', 900, null), ('FIN_CO', '2026-09-04', 1, 60);`);
      const r = await como(lector, () => db.query("select pauta::int p, pauta_manual m, venta_bruta::int v from public.fin_diario(array['FIN_CO'], '2026-09-01') order by fecha limit 6"));
      expect(r.rows).toEqual([
        { p: null, m: false, v: null }, { p: 150, m: false, v: 900 }, { p: 0, m: false, v: null }, { p: 60, m: true, v: 1 }, { p: 80, m: false, v: null }, { p: null, m: false, v: null },
      ]);
      await db.exec("delete from public.app_publicidad_diaria where cuenta = 'FIN_CO'; delete from public.fin_control_diario where cuenta = 'FIN_CO' and fecha in ('2026-09-02', '2026-09-04')");
    });

    it('fin_resultado: utilidad con costeo y wallet; fin_sin_costo avisa lo que falta', async () => {
      await db.exec(`
        insert into public.effi_guias (cuenta, empresa, sucursal, id, guia, fecha_trans, est_guia_efficommerce, valor_recaudo, vigente, contenido) values
          ('FIN_CO', 90, 1, 21, 'R1', '2026-06-05T15:00:00Z', 4, 100, true, '1 * Gotas. '),
          ('FIN_CO', 90, 1, 22, 'R2', '2026-06-05T15:00:00Z', 4, 180, true, '2 * GOTAS.'),
          ('FIN_CO', 90, 1, 23, 'R3', '2026-06-06T15:00:00Z', 4, 150, true, '1 * Gotas. 1 * Crema. '),
          ('FIN_CO', 90, 1, 24, 'R4', '2026-06-06T15:00:00Z', 5, 100, true, '1 * Gotas. '),
          ('FIN_CO', 90, 1, 25, 'R5', '2026-06-07T15:00:00Z', 2, 300, true, '3 * Gotas. '),
          ('FIN_CO', 90, 1, 26, 'R6', '2026-06-20T15:00:00Z', 2, 900, true, '1 * Gotas. ');
        insert into public.effi_wallet (cuenta, id, fecha_trans, t_movimiento, valor, vigente, guia_inicial) values
          ('FIN_CO', 21, '2026-06-08T15:00:00Z', 1, 100, true, 'R1'), ('FIN_CO', 22, '2026-06-08T15:00:00Z', 7, -10, true, 'R1'),
          ('FIN_CO', 23, '2026-06-08T15:00:00Z', 7, -20, true, 'R2'), ('FIN_CO', 24, '2026-06-08T15:00:00Z', 7, -10, true, 'R4'),
          ('FIN_CO', 25, '2026-06-08T15:00:00Z', 9, -5, true, 'R4');
        refresh materialized view public.effi_mv_guia_wallet;`);
      await como(socio, () => db.exec(`
        insert into public.fin_productos_costeo (cuenta, producto, nombre_effi, precio_venta, costo, empaque, vigente_desde) values
          ('FIN_CO', 'Gotas', null, 100, 30, 2, '2000-01-01'), ('FIN_CO', 'Gotas x 2', '2 * gotas', 180, 50, 3, '2000-01-01'),
          ('FIN_CO', 'Gotas', null, 100, 999, 2, '2026-07-01');`));
      const q = async (u: string) => (await como(u, () => db.query<{ r: Record<string, number> | null }>("select public.fin_resultado('FIN_CO', '2026-06-01', '2026-06-10') r"))).rows[0]?.r ?? null;
      // R3 lleva Crema, sin costo: no suma costo y su flete se estima con el promedio de entregadas (15).
      expect(await q(lector)).toEqual({
        tasa_entrega: 0.75, cargo_entrega: 15, cargo_devolucion: 15, venta_entregada: 430, costo_producto: 80, empaque: 9,
        cargos_entregas: 45, cargos_devoluciones: 15, cargos_estimados: 1, proceso_guias: 1, proceso_venta: 300, proceso_costo: 90, proceso_empaque: 2,
        sin_costo_entregadas: 1, sin_costo_proceso: 0,
      });
      expect([await q(otroModulo), await q(sinAcceso)]).toEqual([null, null]);
      const falta = await como(lector, () => db.query("select articulo, guias::int, unidades::int from public.fin_sin_costo('FIN_CO', '2026-06-01')"));
      expect(falta.rows).toEqual([{ articulo: 'Crema', guias: 1, unidades: 1 }]);
      expect((await como(otroModulo, () => db.query("select * from public.fin_sin_costo('FIN_CO', '2026-06-01')"))).rows).toEqual([]);
      await expect(como(lector, () => db.query("select * from public.fin_guias_costo('FIN_CO', '2026-06-01', '2026-06-10')"))).rejects.toThrow(/permission denied/);
    });

    it('fin_guias_costo: si el contenido no alcanza, usa los artículos de la remisión de venta', async () => {
      const rem = (id: number, ...d: [number, string, string][]) =>
        ({ sucursal: '1', id: String(id), lista_detalles: d.map(([articulo, descripcion, cantidad]) => ({ articulo: String(articulo), descripcion, cantidad })) });
      const data = [rem(701, [7, 'Gotas tienda', '1.000']), rem(702, [7, 'Gotas tienda', '3.000']), rem(703, [7, 'Gotas tienda', '2.000'], [8, 'Crema', '1.000']), rem(704, [8, 'Crema', '1.000']), rem(705, [7, 'Gotas tienda', '2.000'])];
      // Dos veces lo mismo no duplica.
      for (let i = 0; i < 2; i++) await db.query("select public.effi_ingest('FIN_CO', 'remisiones', $1)", [JSON.stringify({ ok: true, data })]);
      await db.exec(`
        insert into public.effi_guias (cuenta, empresa, sucursal, id, guia, fecha_trans, est_guia_efficommerce, valor_recaudo, vigente, contenido, t_trans_ref, sucursal_ref, id_ref) values
          ('FIN_CO', 90, 1, 71, 'M1', '2026-05-05T15:00:00Z', 4, 100, true, '1 * GOTAS. ', 4, 1, 701),
          ('FIN_CO', 90, 1, 72, 'M2', '2026-05-05T15:00:00Z', 4, 100, true, 'Texto genérico', 4, 1, 702),
          ('FIN_CO', 90, 1, 73, 'M3', '2026-05-05T15:00:00Z', 4, 100, true, 'Texto genérico', 4, 1, 703),
          ('FIN_CO', 90, 1, 74, 'M4', '2026-05-05T15:00:00Z', 4, 100, true, 'Texto genérico', 9, 1, 702),
          ('FIN_CO', 90, 1, 75, 'M5', '2026-05-05T15:00:00Z', 4, 100, true, null, 4, 1, 705),
          ('FIN_CO', 90, 1, 76, 'M6', '2026-05-05T15:00:00Z', 4, 100, true, 'Texto genérico', 4, 1, 799);`);
      await db.exec('select public.effi_refrescar_articulo_nombres()');
      const r = await db.query("select guia, costo::int c, empaque::int e, contenido t from public.fin_guias_costo('FIN_CO', '2026-05-01', '2026-05-31') where guia like 'M%' order by 1");
      expect(r.rows).toEqual([
        { guia: 'M1', c: 30, e: 2, t: '1 * GOTAS. ' },
        { guia: 'M2', c: 90, e: 2, t: '3 * GOTAS. ' },
        { guia: 'M3', c: null, e: 0, t: '2 * GOTAS. 1 * Crema. ' },
        { guia: 'M4', c: null, e: 0, t: 'Texto genérico' },
        { guia: 'M5', c: 50, e: 3, t: '2 * GOTAS. ' },
        { guia: 'M6', c: null, e: 0, t: 'Texto genérico' },
      ]);
      const falta = await como(lector, () => db.query("select articulo, guias::int g from public.fin_sin_costo('FIN_CO', '2026-05-01')"));
      expect(falta.rows).toEqual([{ articulo: 'Texto genérico', g: 2 }, { articulo: 'Crema', g: 1 }]);
      expect((await como(lector, () => db.query('select 1 from public.effi_remision_detalle'))).rows).toEqual([]);
    });

    it('fin_saldos: escribe el socio y el lector solo mira', async () => {
      const poner = () => db.query("insert into public.fin_saldos (cuenta, fecha, saldo_cop) values ('FIN_CO', '2026-06-10', 500) on conflict (cuenta, fecha) do update set saldo_cop = excluded.saldo_cop returning saldo_cop::int s");
      await expect(como(lector, poner)).rejects.toThrow(/row-level security/);
      expect((await como(socio, poner)).rows).toEqual([{ s: 500 }]);
      expect((await como(lector, () => db.query('select cuenta from public.fin_saldos'))).rows).toHaveLength(1);
      expect((await como(otroModulo, () => db.query('select cuenta from public.fin_saldos'))).rows).toEqual([]);
    });

    it('fin_flujo: movimientos del mes y lo que falta por cobrar por ventanas', async () => {
      // Días contados desde hoy en Colombia: la función mira los últimos 90.
      const hace = (d: number) => `(now() - interval '${d} days')`;
      await db.exec(`
        insert into public.effi_guias (cuenta, empresa, sucursal, id, guia, fecha_trans, est_guia_efficommerce, valor_recaudo, recaudo, vigente, contenido) values
          ('FIN_CO', 90, 1, 41, 'Q1', ${hace(30)}, 4, 100, true, true, null), ('FIN_CO', 90, 1, 42, 'Q2', ${hace(25)}, 5, 100, true, true, null),
          ('FIN_CO', 90, 1, 43, 'Q3', ${hace(20)}, 4, 300, true, true, null), ('FIN_CO', 90, 1, 44, 'Q4', ${hace(1)}, 2, 400, true, true, null),
          ('FIN_CO', 90, 1, 45, 'Q5', ${hace(1)}, 2, 999, false, true, null);
        insert into public.effi_wallet (cuenta, id, fecha_trans, t_movimiento, valor, vigente, guia_inicial) values
          ('FIN_CO', 41, ${hace(20)}, 1, 100, true, 'Q1'), ('FIN_CO', 42, ${hace(20)}, 7, -10, true, 'Q1'), ('FIN_CO', 43, ${hace(20)}, 9, -20, true, 'Q2'),
          ('FIN_CO', 44, '2026-07-10T15:00:00Z', 1, 700, true, null), ('FIN_CO', 45, '2026-07-11T15:00:00Z', 18, -500, true, null), ('FIN_CO', 46, '2026-07-11T15:00:00Z', 7, -30, true, null);
        refresh materialized view public.effi_mv_guia_wallet;`);
      const q = async (u: string) => (await como(u, () => db.query<{ r: Record<string, unknown> | null }>("select public.fin_flujo('FIN_CO', '2026-07-01') r"))).rows[0]?.r ?? null;
      const r = (await q(lector))!;
      expect(r).toMatchObject({ mes: { recaudo: 700, retiros: -500, cargos: -30 }, dias_pago: 10, tasa_entrega: 0.6667 });
      expect(r.ventanas).toEqual([
        { guias: 1, entregado: 300, en_proceso: 0, cargos: 10 }, { guias: 1, entregado: 0, en_proceso: 267, cargos: 13 },
        { guias: 0, entregado: 0, en_proceso: 0, cargos: 0 }, { guias: 0, entregado: 0, en_proceso: 0, cargos: 0 },
      ]);
      expect([await q(otroModulo), await q(sinAcceso)]).toEqual([null, null]);
    });

    it('carga de venta bruta diaria: no toca la pauta ni borra con celdas vacías', async () => {
      await como(socio, () => db.exec("insert into public.fin_control_diario (cuenta, fecha, venta_bruta_cop, pauta_cop, notas) values ('FIN_CO', '2026-08-01', 5, 77, 'antes')"));
      const cargar = (u: string, cuenta: string | null, filas: unknown[]) => como(u, () => db.query<{ r: { filas: number; omitidas: number } }>(
        "select public.app_cargar('venta_bruta_diaria', $1, 'x.csv', $2::jsonb) r", [cuenta, JSON.stringify(filas)]));
      const filas = [
        { fecha: '2026-08-01', pedidos_brutos: 3, venta_bruta_cop: 900, notas: null }, { fecha: '2026-08-02', pedidos_brutos: 0, venta_bruta_cop: 0, notas: 'nueva' },
      ];
      expect((await cargar(dueno, 'FIN_CO', filas)).rows[0]!.r).toMatchObject({ filas: 2, omitidas: 0 });
      await cargar(dueno, 'FIN_CO', [{ fecha: '2026-08-02', pedidos_brutos: null, venta_bruta_cop: 50, notas: 'otra' }]);
      await cargar(dueno, 'FIN_CO', [{ fecha: '2026-08-01', pedidos_brutos: null, venta_bruta_cop: null, notas: null, pedidos_shopify: 2, venta_shopify_cop: 400, pedidos_whatsapp_otros: 1, venta_whatsapp_otros_cop: 500 }]);
      const r = await db.query("select to_char(fecha, 'DD') d, pedidos_brutos p, venta_bruta_cop::int v, pauta_cop::int pauta, notas, pedidos_shopify ps, venta_shopify_cop::int vs from public.fin_control_diario where cuenta = 'FIN_CO' and fecha >= '2026-08-01' order by 1");
      expect(r.rows).toEqual([{ d: '01', p: 3, v: 900, pauta: 77, notas: 'antes', ps: 2, vs: 400 }, { d: '02', p: 0, v: 50, pauta: null, notas: 'otra', ps: null, vs: null }]);
      expect((await como(dueno, () => db.query("select fuente, filas::int from public.app_estado_cargas() where cuenta = 'FIN_CO' and fuente like 'Venta%' and filas >= 2"))).rows).toHaveLength(1);
      for (const c of [null, 'FIN_EC', 'NO_EXISTE']) await expect(cargar(dueno, c, filas)).rejects.toThrow(/tienda de Colombia/);
      await expect(cargar(lector, 'FIN_CO', filas)).rejects.toThrow(/Solo el dueño/);
      await expect(cargar(dueno, 'FIN_CO', [{ fecha: '2026-08-03', pedidos_brutos: -1, venta_bruta_cop: 1 }])).rejects.toThrow(/check constraint/);
    });

    it('los umbrales deben ser coherentes con su sentido', async () => {
      const poner = (s: string, v: number, a: number) => como(socio, () => db.query(
        "insert into public.fin_umbrales (cuenta, indicador, sentido, verde, amarillo) values ('FIN_CO', 'despacho', $1, $2, $3)", [s, v, a]));
      await expect(poner('mayor', 0.1, 0.9)).rejects.toThrow(/check constraint/);
      await poner('mayor', 0.9, 0.1);
    });

    it('las metas del mes aceptan ticket promedio y máximo de cancelaciones', async () => {
      await como(socio, () => db.exec(
        "update public.fin_metas_mensuales set meta_ticket_promedio = 100, pct_cancelaciones_max = 0.05 where cuenta = 'FIN_CO' and mes = '2026-03-01'"));
      const r = await como(lector, () => db.query<{ t: number; c: number }>(
        "select meta_ticket_promedio::float t, pct_cancelaciones_max::float c from public.fin_metas_mensuales where cuenta = 'FIN_CO' and mes = '2026-03-01'"));
      expect(r.rows[0]).toEqual({ t: 100, c: 0.05 });
    });
  });

  describe('permisos de la API sin depender de la configuración del proyecto', () => {
    it('las tablas de public quedan accesibles a authenticated (el acceso real lo decide RLS)', async () => {
      const r = await db.query<{ sin: number }>(`
        select count(*)::int sin from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind = 'r' and not has_table_privilege('authenticated', c.oid, 'select')
          and c.relname <> 'effi_webhook_pendientes'`); // esa tabla es solo del servidor, a propósito
      expect(r.rows[0]!.sin).toBe(0);
    });
    it('las vistas materializadas internas siguen cerradas para la API', async () => {
      const r = await db.query<{ a: boolean; b: boolean }>(`
        select has_table_privilege('authenticated', 'public.effi_mv_dia_dim', 'select') a,
               has_table_privilege('anon', 'public.effi_mv_guia_wallet', 'select') b`);
      expect(r.rows[0]).toEqual({ a: false, b: false });
    });
  });

  describe('avisos en vivo de cualquier evento de Effi', () => {
    const dueno = '00000000-0000-0000-0000-000000000001';
    const otro = '00000000-0000-0000-0000-000000000002';
    const lista = async () =>
      (await db.query<{ d: { cuentas: { slug: string; secretos: string[]; pendientes: Record<string, string> }[] } }>(`select public.app_config_lista() d`)).rows[0]!.d;
    const cuenta = async () => (await como(dueno, lista)).cuentas.find((c) => c.slug === 'CFG_GT_CO')!;

    it('un evento sin secreto queda anotado como pendiente (solo lo anota el servidor)', async () => {
      await db.exec(`select public.effi_webhook_pendiente('CFG_GT_CO', 'cliente.crear'); select public.effi_webhook_pendiente('CFG_GT_CO', 'cliente.crear');`);
      await db.exec(`select public.effi_webhook_pendiente('CFG_GT_CO', 'NO VALIDO'); select public.effi_webhook_pendiente('NO_EXISTE_CO', 'cliente.crear');`);
      const r = await db.query<{ n: number; veces: number }>(`select count(*)::int n, max(veces)::int veces from public.effi_webhook_pendientes`);
      expect(r.rows[0]).toEqual({ n: 1, veces: 2 });
      expect(Object.keys((await cuenta()).pendientes)).toEqual(['cliente.crear']);
      await expect(como(otro, () => db.query(`select public.effi_webhook_pendiente('CFG_GT_CO', 'cliente.crear')`))).rejects.toThrow(/permission denied/);
      await expect(como(otro, () => db.query(`select * from public.effi_webhook_pendientes`))).rejects.toThrow(/permission denied/);
    });

    it('al guardar su secreto deja de estar pendiente, y se puede quitar', async () => {
      await como(dueno, () => db.query(`select public.app_config_guardar_secreto('CFG_GT_CO', 'cliente.crear', $1)`, ['b'.repeat(64)]));
      let c = await cuenta();
      expect(c.pendientes).toEqual({});
      expect(c.secretos).toContain('cliente.crear');
      await expect(como(otro, () => db.query(`select public.app_config_quitar_evento('CFG_GT_CO', 'cliente.crear')`))).rejects.toThrow(/Solo el dueño/);
      await como(dueno, () => db.query(`select public.app_config_quitar_evento('CFG_GT_CO', 'cliente.crear')`));
      c = await cuenta();
      expect(c.secretos).not.toContain('cliente.crear');
      expect(c.secretos).toContain('guia_transporte.crear');
    });

    it('no acepta más de 300 eventos distintos por cuenta', async () => {
      await db.exec(`insert into public.effi_webhook_pendientes (cuenta, evento)
        select 'CFG_GT_CO', 'x.' || translate(i::text, '0123456789', 'abcdefghij') from generate_series(1, 300) i`);
      await db.exec(`select public.effi_webhook_pendiente('CFG_GT_CO', 'otro.evento')`);
      const r = await db.query<{ n: number }>(`select count(*)::int n from public.effi_webhook_pendientes where cuenta = 'CFG_GT_CO'`);
      expect(r.rows[0]!.n).toBe(300);
      await db.exec(`delete from public.effi_webhook_pendientes`);
    });
  });
});
