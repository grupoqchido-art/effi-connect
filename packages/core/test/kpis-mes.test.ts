import { describe, expect, it } from 'vitest';
import {
  armarKpisMes, cpaMaximoDesdeMetas, cpaPauta, prorratearMes, ratioVsMeta, ritmoRequerido,
  semaforoVsMeta, ticketPromedio, ventaEquilibrio, type DiaFinanciero, type ExtraMes,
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
  it('ticket, CPA, prorrateo y equilibrio salen de las metas, sin cifras fijas de negocio', () => {
    expect(ticketPromedio(1000, 10)).toBe(100);
    expect(cpaPauta(200, 10)).toBe(20);
    expect(cpaMaximoDesdeMetas(100, 0.8, 0.5, 0.4)).toBe(16);
    expect(prorratearMes(310, '2026-03', '2026-03-02')).toBeCloseTo(20);
    expect(ventaEquilibrio(40, 0.8, 0.5, 0.5, 0.1)).toBeCloseTo(40 / 0.1);
    expect(ventaEquilibrio(40, 0.8, 0.5, 0.1, 0.1)).toBeNull();
  });

  it('el ratio vs meta respeta el sentido y el semáforo usa el umbral de cumplimiento', () => {
    expect(ratioVsMeta(90, 100, 'mayor')).toBe(0.9);
    expect(semaforoVsMeta(100, 100, 'mayor', cumplimiento)).toBe('verde');
    expect(semaforoVsMeta(90, 100, 'mayor', null)).toBe('nada');
  });

  it('arma las 9 tarjetas con ritmo, promedio diario, canales y utilidad prorrateada', () => {
    const dias = [
      dia('2026-03-01', { ventaBruta: 500, pedidosBrutos: 5, pauta: 50, despachadas: 4, ventaDespachada: 400, entregadas: 3, ventaEntregada: 300, devueltas: 1, ventaDevuelta: 100 }),
      dia('2026-03-02', { ventaBruta: 500, pedidosBrutos: 5, pauta: 50, despachadas: 4, ventaDespachada: 400, entregadas: 1, ventaEntregada: 100, enProceso: 3, ventaEnProceso: 300, enTransito: 1 }),
    ];
    const meta = { ventaBruta: 3100, pctDespacho: 0.8, pctEntrega: 0.5, pctPauta: 0.1, pctMargenBruto: 0.5, pctMargenNeto: null, gastosPresupuestados: 40, ticketPromedio: 100, pctCancelacionesMax: 0.1 };
    const t = armarKpisMes({
      mes: '2026-03', corte: '2026-03-02', dias, meta, gastosMes: 40, resultado, extra,
      canales: { pedidosShopify: 4, ventaShopify: 400, pedidosWhatsapp: 6, ventaWhatsapp: 600 },
      umbralCumplimiento: cumplimiento,
    });
    expect(t[0]).toMatchObject({ sinDatos: false, realMonto: 1000, promedioDiario: 500, ritmoDiario: ritmoRequerido(3100, 1000, '2026-03', '2026-03-02') });
    expect(t[2]).toMatchObject({ realMonto: 100, metaMonto: 100, desgloseCanales: true, aovShopify: 100, aovWhatsapp: 100, semaforo: 'verde' });
    expect(t[3]!.metaMonto).toBe(cpaMaximoDesdeMetas(100, 0.8, 0.5, 0.5));
    expect(t[7]!.gastosProrrateados).toBeCloseTo(40 * 2 / 31);
    expect(t[7]!.equilibrioMes).toBeCloseTo(40 / (0.8 * 0.5 * 0.5 - 0.1));
    expect(t[7]!.equilibrioFecha).toBeCloseTo((40 / (0.8 * 0.5 * 0.5 - 0.1)) * 2 / 31);
    expect(t[8]).toMatchObject({ realConteo: 2, realMonto: 50, metaPct: 0.1, semaforo: 'verde' });
  });

  it('un día faltante no borra la tarjeta; sin meta de canceladas no hay color', () => {
    const dias = [
      dia('2026-03-01', { ventaBruta: 500, pedidosBrutos: 5, pauta: 50, despachadas: 4, ventaDespachada: 400, entregadas: 3, ventaEntregada: 300, devueltas: 1 }),
      dia('2026-03-02', { despachadas: 1, ventaDespachada: 80 }),
    ];
    const t = armarKpisMes({
      mes: '2026-03', corte: '2026-03-02', dias,
      meta: { ventaBruta: 3100, pctDespacho: 0.8, pctEntrega: 0.5, pctPauta: 0.1, pctMargenBruto: 0.5, pctMargenNeto: null, gastosPresupuestados: 40 },
      gastosMes: 40, resultado, extra, canales: null, umbralCumplimiento: cumplimiento,
    });
    expect(t[0]).toMatchObject({ sinDatos: false, realMonto: 500 });
    expect(t[0]!.aviso).toMatch(/día por cargar/);
    expect(t[2]!.sinDatos).toBe(false);
    expect(t[8]!.semaforo).toBe('nada');
    expect(t[8]!.aviso).toBe('Meta sin cargar.');
    expect(t[2]!.aviso).toBe('Meta sin cargar.');
  });

  it('sin corte o sin ninguna cifra usable marca sin datos', () => {
    const vacio = armarKpisMes({
      mes: '2026-03', corte: null, dias: [], meta: null, gastosMes: null, resultado: null, extra: null, canales: null, umbralCumplimiento: cumplimiento,
    });
    expect(vacio.every((x) => x.sinDatos)).toBe(true);
    const t = armarKpisMes({
      mes: '2026-03', corte: '2026-03-01', dias: [dia('2026-03-01')], meta: null, gastosMes: null, resultado: null, extra: null, canales: null, umbralCumplimiento: cumplimiento,
    });
    expect(t.find((x) => x.id === 'venta')?.sinDatos).toBe(true);
    expect(t.find((x) => x.id === 'cancelaciones')?.sinDatos).toBe(true);
  });
});
