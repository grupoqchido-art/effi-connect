import { describe, expect, it } from 'vitest';
import {
  acumularMes, columnasPyg, corteDelMes, costeoProducto, metaALaFecha, moverMes, proyectarMes, ritmoRequerido, semaforoFinanciero, utilidadMes, type DiaFinanciero,
} from '../src/index.ts';

const dia = (fecha: string, x: Partial<DiaFinanciero> = {}): DiaFinanciero => ({
  fecha, ventaBruta: null, pedidosBrutos: null, pauta: null, pautaManual: false, notas: null, despachadas: 0, ventaDespachada: 0, entregadas: 0, ventaEntregada: 0,
  devueltas: 0, ventaDevuelta: 0, enProceso: 0, ventaEnProceso: 0, generadas: 0, enTransito: 0, enOficina: 0, conNovedad: 0, indemnizadas: 0, recaudo: 0, ...x,
});

describe('control financiero', () => {
  it('el corte es ayer en el mes en curso y el último día en los pasados', () => {
    expect(corteDelMes('2026-03', '2026-03-10')).toBe('2026-03-09');
    expect(corteDelMes('2026-02', '2026-03-01')).toBe('2026-02-28');
    expect(corteDelMes('2026-03', '2026-03-01')).toBeNull();
    expect(corteDelMes('2026-04', '2026-03-10')).toBeNull();
    expect([moverMes('2026-01', -1), moverMes('2026-12', 1)]).toEqual(['2025-12', '2027-01']);
  });

  it('un día sin cargar no daña las tasas y los días después del corte no cuentan', () => {
    const a = acumularMes([
      dia('2026-03-01', { ventaBruta: 100, pauta: 20, ventaDespachada: 80, despachadas: 8, entregadas: 6, devueltas: 2 }),
      dia('2026-03-02', { ventaDespachada: 500, despachadas: 2, enProceso: 2 }),
      dia('2026-03-03', { ventaBruta: 999, pauta: 999, despachadas: 5 }),
    ], '2026-03-02');
    expect(a).toMatchObject({ dias: 2, diasSinCargar: 1, ventaBruta: 100, ventaDespachada: 580, despachadas: 10, enProceso: 2 });
    expect([a.tasaDespacho, a.pctPauta, a.tasaEntrega, a.tasaDevolucion, a.entregaSobreDespachado, a.cierre]).toEqual([0.8, 0.2, 0.75, 0.25, 0.6, 0.8]);
    expect(acumularMes([], null).tasaEntrega).toBeNull();
  });

  it('semáforo según el sentido; sin límites no hay color', () => {
    const mayor = { sentido: 'mayor', verde: 0.8, amarillo: 0.6 } as const, menor = { sentido: 'menor', verde: 0.1, amarillo: 0.2 } as const;
    expect([0.8, 0.6, 0.59].map((v) => semaforoFinanciero(v, mayor))).toEqual(['verde', 'naranja', 'rojo']);
    expect([0.1, 0.2, 0.21].map((v) => semaforoFinanciero(v, menor))).toEqual(['verde', 'naranja', 'rojo']);
    expect([semaforoFinanciero(null, mayor), semaforoFinanciero(0.5, null)]).toEqual(['nada', 'nada']);
  });

  it('proyección, meta a la fecha y ritmo', () => {
    const m = { ventaBruta: 1000, pctDespacho: 0.8, pctEntrega: 0.5, pctPauta: 0.1, pctMargenBruto: 0.5, pctMargenNeto: null, gastosPresupuestados: null };
    expect(proyectarMes(m, 40)).toMatchObject({ ventaDespachada: 800, ventaEntregada: 400, margenBruto: 200, pauta: 100, gastos: 40, utilidad: 60, pctUtilidad: 0.15 });
    expect(proyectarMes({ ...m, gastosPresupuestados: 50 }, 40).utilidad).toBe(50);
    expect(proyectarMes({ ...m, pctPauta: null }, 40).utilidad).toBeNull();
    expect(metaALaFecha(3100, '2026-03', '2026-03-10')).toBe(1000);
    expect(ritmoRequerido(3100, 1000, '2026-03', '2026-03-10')).toBe(100);
    expect(ritmoRequerido(100, 200, '2026-03', '2026-03-10')).toBe(0);
    expect(ritmoRequerido(100, 0, '2026-03', '2026-03-31')).toBeNull();
  });

  it('utilidad confirmada con lo cerrado y estimada al cerrar todo', () => {
    const r = {
      tasaEntrega: 0.5, cargoEntrega: 10, cargoDevolucion: 20, ventaEntregada: 1000, costoProducto: 300, empaque: 50, cargosEntregas: 100, cargosDevoluciones: 50,
      cargosEstimados: 0, procesoGuias: 4, procesoVenta: 400, procesoCosto: 120, procesoEmpaque: 20, sinCostoEntregadas: 0, sinCostoProceso: 0,
    };
    const u = utilidadMes(r, 200, 100);
    expect(u.confirmada).toMatchObject({ costo: 350, fletes: 150, margenBruto: 500, pctMargenBruto: 0.5, utilidad: 200, pctUtilidad: 0.2 });
    expect(u.estimada).toMatchObject({ ventaEntregada: 1200, costo: 430, fletes: 210, margenBruto: 560, utilidad: 260 });
    expect(utilidadMes(r, 200, null).confirmada.utilidad).toBeNull();
    expect(utilidadMes({ ...r, tasaEntrega: null }, 200, 100).estimada).toBeNull();
    expect(utilidadMes({ ...r, tasaEntrega: null, procesoGuias: 0 }, 200, 100).estimada?.utilidad).toBe(200);
  });

  it('costeo: las mismas cifras que fin_costeo', () => {
    expect(costeoProducto({ precio: 100, costo: 20, empaque: 5, flete: 15, fleteDevolucion: 10, pctDevolucion: 0.2 })).toEqual({ margenBruto: 60, pctMargenBruto: 0.6, cpaEquilibrio: 42 });
  });

  it('PyG: cada columna cuadra de venta bruta a utilidad', () => {
    const a = acumularMes([dia('2026-03-01', {
      ventaBruta: 2000, pauta: 200, despachadas: 9, ventaDespachada: 1600, entregadas: 4, ventaEntregada: 1000, devueltas: 1, ventaDevuelta: 200, enProceso: 4, ventaEnProceso: 400,
    })], '2026-03-01');
    const u = utilidadMes({
      tasaEntrega: 0.5, cargoEntrega: 10, cargoDevolucion: 20, ventaEntregada: 1000, costoProducto: 300, empaque: 50, cargosEntregas: 100, cargosDevoluciones: 50,
      cargosEstimados: 0, procesoGuias: 4, procesoVenta: 400, procesoCosto: 120, procesoEmpaque: 20, sinCostoEntregadas: 0, sinCostoProceso: 0,
    }, a.pauta, 100);
    const p = proyectarMes({ ventaBruta: 3000, pctDespacho: 0.8, pctEntrega: 0.5, pctPauta: 0.1, pctMargenBruto: 0.5, pctMargenNeto: null, gastosPresupuestados: 100 }, null);
    const c = columnasPyg(a, p, u);
    expect(c.confirmado).toMatchObject({ canceladas: 400, devoluciones: 200, enProceso: 400, entregada: 1000, utilidad: 200 });
    expect(c.estimado).toMatchObject({ devoluciones: 400, enProceso: null, entregada: 1200, utilidad: 260 });
    expect(c.proyectado).toMatchObject({ canceladas: 600, devoluciones: 1200, entregada: 1200, costo: null, margenBruto: 600, utilidad: 200 });
    for (const x of [c.confirmado, c.estimado]) {
      expect(x.ventaBruta! - x.canceladas! - x.devoluciones! - (x.enProceso ?? 0) - x.costo! - x.fletes! - x.pauta! - x.gastos!).toBeCloseTo(x.utilidad!);
    }
  });
});
