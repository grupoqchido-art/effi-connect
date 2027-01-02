import { describe, expect, it } from 'vitest';
import {
  armarKpisMes, cpaMaximoDesdeMetas, cpaPauta, metaCancelaciones, ratioVsMeta, ritmoRequerido,
  semaforoVsMeta, ticketPromedio, type DiaFinanciero, type ExtraMes,
} from '../src/index.ts';

const dia = (fecha: string, x: Partial<DiaFinanciero> = {}): DiaFinanciero => ({
  fecha, ventaBruta: null, pedidosBrutos: null, pauta: null, pautaManual: false, notas: null, despachadas: 0, ventaDespachada: 0, entregadas: 0, ventaEntregada: 0,
  devueltas: 0, ventaDevuelta: 0, enProceso: 0, ventaEnProceso: 0, generadas: 0, enTransito: 0, enOficina: 0, conNovedad: 0, indemnizadas: 0, recaudo: 0, ...x,
});

const cumplimiento = { sentido: 'mayor' as const, verde: 1, amarillo: 0.9 };
const extra: ExtraMes = { canceladas: 2, ventaCancelada: 50, ventaEnTransito: 80, guiasEnTransito: 1 };

const resultado = {
  tasaEntrega: 0.5, cargoEntrega: 10, cargoDevolucion: 20, ventaEntregada: 400, costoProducto: 100, empaque: 20, cargosEntregas: 40, cargosDevoluciones: 20,
  cargosEstimados: 0, procesoGuias: 2, procesoVenta: 200, procesoCosto: 50, procesoEmpaque: 10, sinCostoEntregadas: 0, sinCostoProceso: 0,
};

describe('kpis del mes', () => {
  it('ticket, CPA y CPA máximo salen de las metas, sin cifras fijas de negocio', () => {
    expect(ticketPromedio(1000, 10)).toBe(100);
    expect(cpaPauta(200, 10)).toBe(20);
    expect(cpaMaximoDesdeMetas(100, 0.8, 0.5, 0.4)).toBe(16);
    expect(cpaMaximoDesdeMetas(100, 0.8, null, 0.4)).toBeNull();
    expect(metaCancelaciones(1000, 0.8)).toBeCloseTo(200);
  });

  it('el ratio vs meta respeta el sentido y el semáforo usa el umbral de cumplimiento', () => {
    expect(ratioVsMeta(90, 100, 'mayor')).toBe(0.9);
    expect(ratioVsMeta(10, 20, 'menor')).toBe(2);
    expect(ratioVsMeta(0, 20, 'menor')).toBe(Number.POSITIVE_INFINITY);
    expect(semaforoVsMeta(100, 100, 'mayor', cumplimiento)).toBe('verde');
    expect(semaforoVsMeta(90, 100, 'mayor', cumplimiento)).toBe('naranja');
    expect(semaforoVsMeta(80, 100, 'mayor', cumplimiento)).toBe('rojo');
    expect(semaforoVsMeta(10, 20, 'menor', cumplimiento)).toBe('verde');
    expect(semaforoVsMeta(25, 20, 'menor', cumplimiento)).toBe('rojo');
    expect(semaforoVsMeta(90, 100, 'mayor', null)).toBe('nada');
  });

  it('arma las 9 tarjetas con meta, real y ritmo; ticket sin desglose de canal', () => {
    const dias = [
      dia('2026-03-01', { ventaBruta: 500, pedidosBrutos: 5, pauta: 50, despachadas: 4, ventaDespachada: 400, entregadas: 3, ventaEntregada: 300, devueltas: 1, ventaDevuelta: 100, enProceso: 0 }),
      dia('2026-03-02', { ventaBruta: 500, pedidosBrutos: 5, pauta: 50, despachadas: 4, ventaDespachada: 400, entregadas: 1, ventaEntregada: 100, enProceso: 3, ventaEnProceso: 300, enTransito: 1 }),
    ];
    const meta = { ventaBruta: 3100, pctDespacho: 0.8, pctEntrega: 0.5, pctPauta: 0.1, pctMargenBruto: 0.5, pctMargenNeto: null, gastosPresupuestados: 40 };
    const t = armarKpisMes({
      mes: '2026-03', corte: '2026-03-02', dias, meta, gastosMes: 40, resultado, extra,
      umbralCumplimiento: cumplimiento,
    });
    expect(t).toHaveLength(9);
    expect(t.map((x) => x.id)).toEqual(['venta', 'pauta', 'ticket', 'cpa', 'despacho', 'entrega', 'margen', 'utilidad', 'cancelaciones']);
    expect(t[0]).toMatchObject({ sinDatos: false, metaMonto: 3100, realMonto: 1000, ritmoDiario: ritmoRequerido(3100, 1000, '2026-03', '2026-03-02') });
    expect(t[1]).toMatchObject({ realPct: 0.1, realMonto: 100, metaPct: 0.1, semaforo: 'verde' });
    expect(t[2]).toMatchObject({ realMonto: 100, realConteo: 10, desgloseCanales: false, semaforo: 'nada' });
    expect(t[2]!.motivo).toMatch(/Shopify/);
    expect(t[3]!.realMonto).toBe(10);
    expect(t[3]!.metaMonto).toBe(cpaMaximoDesdeMetas(100, 0.8, 0.5, 0.5));
    expect(t[4]).toMatchObject({ realPct: 0.8, metaPct: 0.8, pendiente: 200 });
    expect(t[5]).toMatchObject({ realPct: 0.8, metaPct: 0.5, enTransito: 80 });
    expect(t[6]!.metaPct).toBe(0.5);
    expect(t[7]!.puntoEquilibrio).toBe(0);
    expect(t[8]).toMatchObject({ realConteo: 2, realMonto: 50 });
    expect(t[8]!.metaMonto).toBeCloseTo(620);
  });

  it('sin corte, sin pedidos o sin extra marca sin datos y no inventa cifras', () => {
    const vacio = armarKpisMes({
      mes: '2026-03', corte: null, dias: [], meta: null, gastosMes: null, resultado: null, extra: null, umbralCumplimiento: cumplimiento,
    });
    expect(vacio.every((x) => x.sinDatos)).toBe(true);
    const dias = [dia('2026-03-01', { ventaBruta: 100, pauta: 10, despachadas: 1, ventaDespachada: 80 })];
    const t = armarKpisMes({
      mes: '2026-03', corte: '2026-03-01', dias, meta: { ventaBruta: 1000, pctDespacho: 0.8, pctEntrega: 0.5, pctPauta: 0.1, pctMargenBruto: 0.4, pctMargenNeto: null, gastosPresupuestados: 10 },
      gastosMes: 10, resultado: null, extra: null, umbralCumplimiento: cumplimiento,
    });
    expect(t.find((x) => x.id === 'ticket')?.sinDatos).toBe(true);
    expect(t.find((x) => x.id === 'cpa')?.sinDatos).toBe(true);
    expect(t.find((x) => x.id === 'cancelaciones')?.sinDatos).toBe(true);
    expect(t.find((x) => x.id === 'margen')?.sinDatos).toBe(true);
  });
});
