import { describe, expect, it } from 'vitest';
import { MOTIVOS, revisarDireccion, transportadoraPedida } from '../src/index.ts';

const ok = (d: string) => {
  const r = revisarDireccion(d);
  if (!r.ok) throw new Error(`«${d}» se retuvo: ${r.motivo}`);
  return r;
};
const motivo = (d: string) => {
  const r = revisarDireccion(d);
  if (r.ok) throw new Error(`«${d}» pasó como válida: ${r.direccion}`);
  return r.motivo;
};

// Batería de 30 direcciones: 10 válidas, 10 inválidas (una por motivo) y 10 largas que hay que acortar.
describe('direcciones válidas', () => {
  it.each([
    'Calle 45 # 23-10 Barrio Laureles',
    'Cra 7 No. 12 - 30 apto 301',
    'Carrera 50A #53 20 barrio Prado Centro',
    'Calle Sucre 50 # 53-30 barrio Centro',
    'Cl 56HG # 6CN-12 Las Palmas',
    'Diagonal 25 sur # 10-15 casa 2',
    'Av 68 # 45-20 local 3',
    'Conjunto Los Pinos, Calle 10 # 5-20 apto 402',
    'Mz 5 casa 12 Barrio El Prado',
    'Centro Comercial Plaza, local 5',
  ])('%s', (d) => {
    expect(ok(d).direccion.length).toBeLessThanOrEqual(80);
  });

  it('typos y casa 6 36', () => {
    expect(ok('Carerra 12 # 4-5 barrio La Esperanza').direccion).toMatch(/^Carrera 12/);
    expect(ok('Mz B casa 6 36 barrio Villa Rosa').direccion).toBe('Mz B Casa 6-36, barrio Villa Rosa');
  });
});

describe('direcciones que se retienen, con su motivo exacto', () => {
  it.each([
    ['Barrio Centro, cerca del parque', MOTIVOS.sinVia],
    ['Calle 45 # 23', MOTIVOS.incompleta],
    ['Calle 72N26I1', MOTIVOS.confusa],
    ['Conjunto Los Pinos, Calle 10 # 5-20', MOTIVOS.sinUnidad],
    ['Calle 45 # 23-10', MOTIVOS.sinBarrio],
    ['Carrera 5 # 8-20, a dos cuadras', MOTIVOS.vaga],
    ['', MOTIVOS.vacia],
    ['Vereda El Salitre finca La Esperanza', MOTIVOS.vereda],
    ['Mz casa 2 barrio Bolivar', MOTIVOS.mzSinNumero],
    ['Manzana 4 barrio Los Almendros', MOTIVOS.mzSinCasa],
  ])('%s', (d, m) => {
    expect(motivo(d)).toBe(m);
  });

  it('más placas confusas', () => {
    expect(motivo('Carrera 15 # 37105 barrio Centro')).toBe(MOTIVOS.confusa);
    expect(motivo('Cr calle 21D 83A 19')).toBe(MOTIVOS.confusa);
    expect(motivo('Corregimiento San Antonio, oficina Interrapidisimo')).toBe(MOTIVOS.vereda);
  });
});

describe('direcciones largas: se acortan sin perder la unidad', () => {
  it('ejemplo de la regla: la referencia se sacrifica', () => {
    const r = ok('Carrera 45 # 23-10 apartamento 301 Conjunto Residencial Los Pinos Barrio Laureles cerca del parque principal frente a la panadería');
    expect(r.direccion).toBe('Cra 45 #23-10, Apto 301, Cjto Los Pinos, Barrio Laureles');
    expect(r.acortada).toBe(true);
  });

  it.each([
    'Calle 100 # 15-20 apartamento 1203 Edificio Torres del Parque barrio Chicó Norte al lado de la panadería grande',
    'Avenida Carrera 30 # 45-67 interior 4 apartamento 202 barrio Teusaquillo frente al colegio distrital y la iglesia',
    'Transversal 23 # 54-12 casa 5 Urbanización Los Cerezos barrio San Fernando por el supermercado de la esquina',
    'Calle 10 sur # 3-45 apartamento 101 torre 3 Conjunto Residencial Altos de la Colina barrio Kennedy',
    'Diagonal 40 # 12-30 casa 2 barrio Villa del Rosario llamar al llegar porque el timbre no sirve bien nunca',
    'Carrera 80 # 33-10 local 4 barrio Belén cerca de la estación del metro y diagonal al parque principal',
    'Calle 5 # 6-70 apartamento 302 Edificio Mirador del Río barrio El Centro (dejar en portería con el señor)',
    'Cra 9 # 12-34 apto 501 barrio La Floresta entrada por la puerta negra al lado de la droguería del barrio',
    'Calle 33 # 44-55 casa 12 barrio Los Alpes a media cuadra de la tienda de don José, casa de dos pisos blanca',
  ])('%s', (d) => {
    const r = ok(d);
    expect(r.direccion.length).toBeLessThanOrEqual(80);
    expect(r.direccion).toMatch(/\b(apto|apartamento|int|interior|casa|local)\s*\d+/i);
    expect(r.direccion).not.toMatch(/\b(de|del|la|a|por|en|y|con|frente|cerca)$/i);
  });

  it('si la unidad no cabe, no se genera', () => {
    const larga = 'Calle 45 # 23-10 Conjunto Residencial Los Pinos de la Montaña Verde y Altos del Bosque Encantado apartamento 301';
    expect(motivo(larga)).toMatch(/^la unidad «.*» no cabe en 80$/);
  });
});

describe('oficina de transportadora', () => {
  it('recoger en oficina corrige la ortografía y va solo con Interrapidísimo', () => {
    const r = ok('reclamo en la noficina de interraopidisimo del centro');
    expect(r.tipo).toBe('oficina');
    expect(r.transportadora).toBe('INTERRAPIDISIMO');
    expect(r.direccion).toContain('oficina de Interrapidisimo');
  });
  it('oficina de Envía va con Envía; si nombra las dos, gana Interrapidísimo', () => {
    expect(ok('Oficina Envía Sincelejo').transportadora).toBe('ENVIA');
    expect(transportadoraPedida('oficina de Envía o Interrapidisimo')).toBe('INTERRAPIDISIMO');
  });
  it('"cerca de la oficina" es solo referencia y "oficina 301" es una unidad', () => {
    const cerca = ok('Calle 45 # 23-10 barrio Centro cerca de la oficina de Interrapidisimo');
    expect(cerca.tipo).toBe('calle');
    expect(cerca.transportadora).toBeNull();
    const unidad = ok('Calle 45 # 23-10 oficina 301');
    expect(unidad.tipo).toBe('calle');
    expect(unidad.transportadora).toBeNull();
  });
});
