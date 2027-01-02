import { describe, expect, it } from 'vitest';
import { esVentaBruta, leerFecha, leerMonto, leerVentaBruta } from '../src/index.ts';

const H = ['FECHA', 'PEDIDOS_BRUTOS', 'VENTA_BRUTA_COP', 'NOTAS'];
const fila = (FECHA: unknown, PEDIDOS_BRUTOS: unknown, VENTA_BRUTA_COP: unknown, NOTAS?: unknown) => ({ FECHA, PEDIDOS_BRUTOS, VENTA_BRUTA_COP, NOTAS });
const leer = (...filas: Record<string, unknown>[]) => leerVentaBruta(H, filas, '2026-03-10');

describe('venta bruta diaria', () => {
  it('lee montos con miles y decimales, y rechaza lo que no se entiende', () => {
    expect(['1250', '$ 1.250.000', '1,250,000.50', '1.250.000,5', '1.250', 0, 99.5].map(leerMonto)).toEqual([1250, 1250000, 1250000.5, 1250000.5, 1250, 0, 99.5]);
    expect(['-5', -5, 'abc', '12.3456', '1.25.000', NaN].map(leerMonto)).toEqual(Array(6).fill(undefined));
  });

  it('acepta solo AAAA-MM-DD o fechas de Excel que existan', () => {
    expect([leerFecha('2026-03-01'), leerFecha(new Date('2026-03-01T00:00:00Z'))]).toEqual(['2026-03-01', '2026-03-01']);
    expect(['03/04/2026', '2026-02-31', '2026-3-1', '', null, new Date(NaN)].map(leerFecha)).toEqual(Array(6).fill(null));
  });

  it('reconoce los dos nombres de cada columna y prefiere los limpios', () => {
    expect([esVentaBruta(H), esVentaBruta(['FECHA', 'VENTA_BRUTA_LIMPIA_COP']), esVentaBruta(['DIA', 'MONTO GASTADO (COP)'])]).toEqual([true, true, false]);
    const r = leerVentaBruta(['FECHA', 'PEDIDOS_BRUTOS', 'PEDIDOS_BRUTOS_LIMPIOS', 'VENTA_BRUTA_LIMPIA_COP'],
      [{ FECHA: '2026-03-01', PEDIDOS_BRUTOS: 9, PEDIDOS_BRUTOS_LIMPIOS: 7, VENTA_BRUTA_LIMPIA_COP: 100 }], '2026-03-10');
    expect(r.dias).toEqual([{ fecha: '2026-03-01', pedidos_brutos: 7, venta_bruta_cop: 100, notas: null, pedidos_shopify: null, venta_shopify_cop: null, pedidos_whatsapp_otros: null, venta_whatsapp_otros_cop: null }]);
    expect(r.avisos).toEqual(['El archivo trae pedidos_brutos y pedidos_brutos_limpios: se usa pedidos_brutos_limpios.']);
  });

  it('un cero cuenta, una celda vacía no, y los días en blanco se omiten', () => {
    const r = leer(fila('2026-03-01', 0, 0, ' ok '), fila('2026-03-02', '', '500'), fila('2026-03-03', null, ''));
    expect(r.dias).toEqual([
      { fecha: '2026-03-01', pedidos_brutos: 0, venta_bruta_cop: 0, notas: 'ok', pedidos_shopify: null, venta_shopify_cop: null, pedidos_whatsapp_otros: null, venta_whatsapp_otros_cop: null },
      { fecha: '2026-03-02', pedidos_brutos: null, venta_bruta_cop: 500, notas: null, pedidos_shopify: null, venta_shopify_cop: null, pedidos_whatsapp_otros: null, venta_whatsapp_otros_cop: null },
    ]);
    expect(r.avisos).toEqual(['1 fila sin pedidos ni venta se omite.']);
  });

  it('con un dato malo no carga nada', () => {
    expect(() => leer(fila('2026-03-01', 1, 1), fila('2026-03-01', 1, 1))).toThrow(/2026-03-01 está repetida/);
    expect(() => leer(fila('2026-03-11', 1, 1))).toThrow(/futura/);
    expect(() => leer(fila('01/03/2026', 1, 1))).toThrow(/AAAA-MM-DD/);
    expect(() => leer(fila('2026-03-01', 1.5, 1))).toThrow(/entero/);
    expect(() => leer(fila('2026-03-01', 1, -1))).toThrow(/venta bruta/);
    expect(() => leer()).toThrow(/ningún día/);
    expect(() => leerVentaBruta(['FECHA', 'PEDIDOS_BRUTOS'], [], '2026-03-10')).toThrow(/falta la columna venta_bruta_cop/);
  });

  it('lee las columnas opcionales de canal y un archivo sin ellas sigue valiendo', () => {
    const r = leerVentaBruta(
      ['FECHA', 'PEDIDOS_BRUTOS', 'VENTA_BRUTA_COP', 'PEDIDOS_SHOPIFY', 'VENTA_SHOPIFY_COP', 'PEDIDOS_WHATSAPP_OTROS', 'VENTA_WHATSAPP_OTROS_COP'],
      [{ FECHA: '2026-03-01', PEDIDOS_BRUTOS: 10, VENTA_BRUTA_COP: 1000, PEDIDOS_SHOPIFY: 4, VENTA_SHOPIFY_COP: 400, PEDIDOS_WHATSAPP_OTROS: 6, VENTA_WHATSAPP_OTROS_COP: 600 }],
      '2026-03-10',
    );
    expect(r.dias[0]).toMatchObject({ pedidos_shopify: 4, venta_shopify_cop: 400, pedidos_whatsapp_otros: 6, venta_whatsapp_otros_cop: 600 });
    expect(leer(fila('2026-03-01', 1, 1)).dias[0]!.pedidos_shopify).toBeNull();
  });
});
