// Validador de direcciones de Colombia para el corte de guías (reglas del dueño, docs/reglas-negocio.md §7).
// Código puro, sin dependencias: lo usa la Edge Function guias-corte (Deno) y lo prueba Vitest desde packages/core.
//
// Orden en que se revisa cada dirección (la primera regla que aplica decide):
//  1. Vereda o corregimiento → no se envía.
//  2. Recoge en oficina de una transportadora → válida sin vía ni placa; va SOLO con esa transportadora.
//     "Cerca de / frente a / diagonal a / al lado de la oficina" es solo una referencia, no recoger en oficina.
//  3. Se corrigen errores de digitación comunes.
//  4. Centro comercial + local → válida.
//  5. Calle / carrera… con placa completa + barrio, referencia o unidad → válida. Edificio o conjunto exige apto,
//     casa, interior o local. Manzana + casa/lote + barrio o referencia → válida.
//  6. Más de 80 caracteres → se acorta (vía y placa, unidad, barrio, referencia; la referencia se corta primero).
//     Si la unidad no cabe, no se genera: nunca sale una guía sin su número de apartamento o casa.
// Ante la duda, se retiene con un motivo que dice exactamente qué corregir: mejor una guía de menos que un paquete perdido.

export const MAX_DIRECCION = 80;

export type Transportadora = 'INTERRAPIDISIMO' | 'ENVIA' | 'COORDINADORA' | 'TCC' | 'SERVIENTREGA';

export type RevisionDireccion =
  | {
      ok: true;
      /** Dirección que va en la guía (máximo 80 caracteres). La remisión en Effi no se modifica. */
      direccion: string;
      tipo: 'oficina' | 'centro_comercial' | 'calle' | 'manzana';
      /** Transportadora que el cliente pidió (oficina o la nombró). Manda sobre cualquier otra regla. */
      transportadora: Transportadora | null;
      acortada: boolean;
    }
  | { ok: false; motivo: string; transportadora: Transportadora | null };

export const MOTIVOS = {
  vacia: 'dirección vacía',
  vereda: 'no se hacen envíos a veredas ni corregimientos',
  sinVia: 'no se reconoce una vía principal (calle, carrera, avenida…)',
  incompleta: 'la nomenclatura está incompleta (falta el número de la placa)',
  confusa: 'la nomenclatura no se entiende (placa con letras y números mezclados)',
  sinUnidad: 'edificio/conjunto sin apartamento, local, casa o interior',
  sinBarrio: 'no se ve barrio ni referencia después de la placa',
  vaga: 'la referencia es muy vaga',
  mzSinNumero: 'falta el número o letra de la manzana',
  mzSinCasa: 'falta el número de casa o lote',
  nomenclaturaLarga: 'ni la nomenclatura sola cabe en 80 caracteres',
} as const;

// Minúsculas y sin tildes, para comparar. La salida conserva lo que escribió el cliente.
const plano = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const espacios = (s: string) => s.replace(/\s+/g, ' ').trim();

// ---------- 1. Veredas y corregimientos ----------
const VEREDA = /\b(vereda|vda|vrda|corregimiento|correg|corr)\b\.?/;

// ---------- 2. Oficina de transportadora ----------
// Interrapidísimo aunque lo escriban mal: "interrapidisimo", "interraopidisimo", "inter rapidisimo", "inter".
const INTER = /\binter\s*r\w*p\w*d\w*s\w*m\w*\b|\binterr?\w*pid\w*\b|\binter\b/;
const ENVIA = /\b(oficina|agencia|por|con|via|transportadora)\s+(de\s+)?envia\b|\benvia\s+(oficina|agencia)\b/;
const OTRAS: [RegExp, Transportadora][] = [
  [/\b(oficina|agencia|por|con)\s+(de\s+)?coordinadora\b/, 'COORDINADORA'],
  [/\b(oficina|agencia|por|con)\s+(de\s+)?tcc\b/, 'TCC'],
  [/\b(oficina|agencia|por|con)\s+(de\s+)?servientrega\b/, 'SERVIENTREGA'],
];
// "cerca de la oficina…", "frente a Interrapidísimo…": solo ubicación. Se quita antes de buscar la oficina.
const REFERENCIA_OFICINA =
  /\b(cerca|frente|diagonal|al lado|junto|enseguida|despues|antes|al pie|a una cuadra|a dos cuadras|a media cuadra)\b(\s+(de|a|al|del|de la|la|el))*\s+(la\s+|el\s+)?(oficina|agencia|inter\w*|envia)\b(\s+(de\s+)?(inter\w*(\s+r\w*)?|envia|coordinadora|tcc|servientrega)\b)?/g;
// Recoger en oficina: "reclamo en la oficina", "paso a recoger", "oficina interrapidisimo". "Oficina 301" (con número)
// dentro de una dirección de calle es una unidad de un edificio, no una oficina de transportadora.
const RECOGE = /\b(reclam\w*|recog\w*|recoj\w*|retir\w*|paso a la oficina|paso a recoger|en la oficina|a la oficina)\b/;
const OFICINA_SIN_NUMERO = /\b(oficina|agencia)\b(?!\s*(no\.?|n°|nº|#)?\s*\d)/;

/** Transportadora que el cliente pidió en la dirección (oficina o nombrada). Interrapidísimo gana si nombra las dos. */
export function transportadoraPedida(texto: string): Transportadora | null {
  const n = plano(texto).replace(REFERENCIA_OFICINA, ' ');
  if (INTER.test(n)) return 'INTERRAPIDISIMO';
  if (ENVIA.test(n)) return 'ENVIA';
  for (const [re, t] of OTRAS) if (re.test(n)) return t;
  if (OFICINA_SIN_NUMERO.test(n) || RECOGE.test(n)) {
    // Oficina o recoger sin decir cuál: Interrapidísimo (regla del dueño).
    return esCalle(n) && !RECOGE.test(n) && !/\boficina\s+(de\s+)?(la\s+)?transportadora\b/.test(n) ? null : 'INTERRAPIDISIMO';
  }
  return null;
}

// Ortografía de las oficinas: "noficina de interraopidisimo" → "oficina de Interrapidisimo".
function corregirOficina(s: string) {
  return espacios(
    s
      .replace(/\b\w*ofi?ci?na\b/gi, 'oficina')
      .replace(/\binter\s*r\w*p\w*d\w*s\w*m\w*\b|\binterr\w*pid\w*\b/gi, 'Interrapidisimo')
      .replace(/\benv[ií]a\b/gi, 'Envia'),
  );
}

// ---------- 3. Errores de digitación ----------
const TYPOS: [RegExp, string][] = [
  [/\b(carerra|carrrera|cerrera|carrea|carrara|carrera)\b/gi, 'Carrera'],
  [/\b(calel|clle|callle|cale)\b/gi, 'Calle'],
  [/\b(diagnonal|diagonla|diagnal)\b/gi, 'Diagonal'],
  [/\b(tranversal|trasversal|transverzal)\b/gi, 'Transversal'],
  [/\b(avenidad|avenía|avnida)\b/gi, 'Avenida'],
  [/\b(apartameto|apartamneto|apartemento|aparatamento)\b/gi, 'Apartamento'],
  [/\b(barios?|varrio)\b/gi, 'Barrio'],
];
const corregirTypos = (s: string) => TYPOS.reduce((t, [re, r]) => t.replace(re, r), s);

// ---------- 5. Nomenclatura ----------
const VIA =
  '(?:avenida\\s+calle|avenida\\s+carrera|avenida|av|ak|ac|calle|cll|cl|clle|carrera|cra|cr|kra|kr|kr|carrea|diagonal|diag|dg|transversal|transv|tv|tr|circular|cir|circ|autopista|variante)';
const RE_VIA = new RegExp(`\\b${VIA}\\b\\.?`);
const DOS_VIAS = new RegExp(`\\b${VIA}\\.?\\s+${VIA}\\b`);
// Un número de la placa: 45, 45a, 56hg, 6cn, "45 a", "45 bis", "45 sur".
const N_CRUCE = '\\d{1,3}(?:[a-z]{1,3})?(?:\\s[a-z](?![a-z]))?(?:\\s?bis)?(?:\\s(?:sur|norte|este|oeste))?';
const N_PLACA = '\\d{1,3}(?:[a-z]{1,2})?(?![a-z])(?:\\s(?:sur|norte|este|oeste|bis))?';
const SEP = '\\s*(?:#|no\\.?|n°|nº|n\\.|numero|nro\\.?|num\\.?)?\\s*';
// Hasta 3 palabras de nombre de la vía antes del número: "Calle Sucre 50 # 53-30" cuenta como Calle 50 # 53-30.
const NOMBRE = '(?:[a-zñ]{2,}\\.?\\s+){0,3}';
const RE_PLACA = new RegExp(`\\b${VIA}\\b\\.?\\s*${NOMBRE}(${N_CRUCE})${SEP}(${N_CRUCE})\\s*(?:-|\\s)\\s*(${N_PLACA})(?![\\d])`);
const RE_PLACA_INCOMPLETA = new RegExp(`\\b${VIA}\\b\\.?\\s*${NOMBRE}(${N_CRUCE})${SEP}(\\d{1,3}[a-z]{0,3})(?![\\d])`);
const esCalle = (n: string) => RE_PLACA.test(n);

const UNIDAD = /\b(apto|apartamento|apartamentos|apt|ap|aparta|interior|int|casa|cs|local|loc|piso|torre|tor|oficina|of|bodega|bloque|bl|blq|consultorio)\b\.?\s*(no\.?|#|n°|nº)?\s*[a-z]?\d+[a-z]?\b/g;
// Unidad que sirve para un edificio o conjunto: la torre o el piso solos no alcanzan.
const UNIDAD_VIVIENDA = /\b(apto|apartamento|apt|ap|aparta|interior|int|casa|cs|local|loc|oficina|of|consultorio)\b\.?\s*(no\.?|#|n°|nº)?\s*[a-z]?\d+/;
const EDIFICIO = /\b(edificio|edif|edf|conjunto|cjto|conj|torre|unidad|residencial|agrupacion|multifamiliar|bloque)\b/;
const CONJUNTO_DE_CASAS = /\bconjunto\s+(de\s+casas|abierto|cerrado\s+de\s+casas)\b/;
const VAGA =
  /^(?:(?:a|una|dos|tres|media|\d+)\s+)*(?:cuadras?|cerca|cerquita|por\s+ahi|por\s+alli|alli|aqui|a\s+la\s+vuelta|al\s+lado|al\s+frente|en\s+la\s+esquina|esquina|diagonal|frente|ahi|mismo\s+lugar|la\s+misma)(?:\s+(?:de\s+aqui|de\s+alli|de\s+ahi|cuadras?))?$/;
// Palabras que no dicen nada como barrio o referencia.
const RELLENO = /\b(de|del|la|el|los|las|y|en|a|al|por|con|no|n|num|numero|nro|barrio|b|br|sector|ref|referencia|direccion|dir|col|colombia)\b/g;

function revisarEdificio(n: string): string | null {
  if (EDIFICIO.test(n) && !CONJUNTO_DE_CASAS.test(n) && !UNIDAD_VIVIENDA.test(n)) return MOTIVOS.sinUnidad;
  return null;
}

// Lo que queda como barrio o referencia: sin la nomenclatura, sin unidades, sin relleno.
function textoUtil(resto: string) {
  return espacios(resto.replace(UNIDAD, ' ').replace(/[^a-zñ\s]/g, ' '));
}
function tieneBarrioOReferencia(resto: string): 'si' | 'vaga' | 'no' {
  const t = textoUtil(resto);
  if (!t) return 'no';
  if (VAGA.test(t)) return 'vaga';
  const util = espacios(t.replace(RELLENO, ' '));
  if (!/[a-zñ]{3,}/.test(util)) return 'no';
  return 'si';
}

// ---------- 6. Acortar ----------
const ABREVIATURAS: [RegExp, string][] = [
  [/\bconjunto\s+residencial\b/gi, 'Conjunto'],
  [/\bcentro\s+comercial\b/gi, 'CC'],
  [/\bavenida\s+calle\b/gi, 'Av Cl'],
  [/\bavenida\s+carrera\b/gi, 'Av Cra'],
  [/\bcalle\b/gi, 'Cl'],
  [/\b(carrera|kra|kr)\b/gi, 'Cra'],
  [/\bavenida\b/gi, 'Av'],
  [/\btransversal\b/gi, 'Tv'],
  [/\bdiagonal\b/gi, 'Dg'],
  [/\bcircular\b/gi, 'Cir'],
  [/\bautopista\b/gi, 'Auto'],
  [/\b(apartamento|apto|apt|aparta)\b\.?/gi, 'Apto'],
  [/\bconjunto\b/gi, 'Cjto'],
  [/\bedificio\b/gi, 'Edf'],
  [/\binterior\b/gi, 'Int'],
  [/\bbloque\b/gi, 'Bl'],
  [/\burbanizaci[oó]n\b/gi, 'Urb'],
  [/\bresidencial\b/gi, 'Res'],
];
const compactarPlaca = (s: string) => s.replace(/\s*#\s*/g, ' #').replace(/\s*-\s*/g, '-').replace(/\s+#/g, ' #');
const abreviar = (s: string) => ABREVIATURAS.reduce((t, [re, r]) => t.replace(re, r), s);
const CONECTORES = /(?:[\s,.;:-]+(?:de|del|la|el|los|las|a|al|por|en|y|con|frente|cerca|junto|diagonal|entre|sobre|hacia|para))+[\s,.;:-]*$/i;
const sinColgantes = (s: string) => {
  let t = s.replace(/[\s,.;:-]+$/, '');
  while (CONECTORES.test(t)) t = t.replace(CONECTORES, '').replace(/[\s,.;:-]+$/, '');
  return t;
};

type Parte = { texto: string; clase: 'unidad' | 'barrio' | 'referencia' };
// Palabras que abren una parte nueva de la dirección. Lo que no empieza por una de ellas es referencia.
const INICIO_PARTE =
  /\b(apartamento|apto|apt|interior|int|casa|local|piso|torre|bloque|bl|oficina|consultorio|bodega|conjunto|cjto|edificio|edf|unidad|urbanizacion|urb|residencial|barrio|b\/|br|sector|cerca|frente|diagonal\s+a|al\s+lado|junto|por\s+el|por\s+la|llamar|timbrar|ref|referencia|entrada|porteria|despues|antes|esquina|a\s+(?:una|dos|tres|media|\d+)\s+cuadras?)\b/gi;
// Unidad: apto, casa, local… con su número, o el nombre del conjunto o edificio. "Casa de dos pisos blanca" es referencia.
const CLASE_UNIDAD = /^((apartamento|apto|apt|interior|int|casa|local|piso|torre|bloque|bl|oficina|consultorio|bodega)\b\.?\s*(no\.?|#|n°|nº)?\s*[a-z]?\d|(conjunto|cjto|edificio|edf|unidad|residencial)\b)/i;
const CLASE_BARRIO = /^(barrio|b\/|br|urbanizacion|urb|sector)\b/i;

function partes(resto: string): Parte[] {
  const cortes: number[] = [0];
  // No se corta en "la droguería del barrio" ni en "frente a la casa": la palabra clave es parte de la frase.
  for (const m of resto.matchAll(INICIO_PARTE)) {
    if (m.index! > 0 && !/\b(de|del|la|el|al|los|las|una|un|su|mi)\s*$/i.test(resto.slice(0, m.index!))) cortes.push(m.index!);
  }
  const trozos = cortes.map((c, i) => resto.slice(c, cortes[i + 1] ?? resto.length));
  // Una palabra clave sola ("barrio", "frente a", "piso") se une con lo que sigue.
  const soloClave = (t: string) => t.replace(/[\s,.;:-]+/g, ' ').trim().replace(/\s+(a|al|de|del|la|el)$/i, '').split(' ').length <= 1;
  for (let i = trozos.length - 2; i >= 0; i--) if (soloClave(trozos[i]!)) trozos.splice(i, 2, trozos[i]! + trozos[i + 1]!);
  if (trozos.length > 1 && soloClave(trozos.at(-1)!)) trozos.splice(-2, 2, trozos.at(-2)! + trozos.at(-1)!);
  const out: Parte[] = [];
  for (const raw of trozos) {
    const texto = sinColgantes(espacios(raw.replace(/^[\s,.;:-]+/, '')));
    if (!texto) continue;
    const p = plano(texto);
    const clase = CLASE_UNIDAD.test(p) ? 'unidad' : CLASE_BARRIO.test(p) ? 'barrio' : 'referencia';
    // Un barrio sin palabra clave al inicio (p. ej. "Laureles" justo después de la placa) cuenta como barrio.
    out.push({ texto, clase: clase === 'referencia' && out.length === 0 && !/^(cerca|frente|diagonal|al lado|junto|por|llamar|timbrar|ref|entrada|porteria|despues|antes|esquina|a una|a dos)/i.test(p) ? 'barrio' : clase });
  }
  return out;
}

/**
 * Acorta una dirección de calle o manzana a 80 caracteres respetando la prioridad: nomenclatura, unidad, barrio,
 * referencia. Devuelve null y el motivo si la unidad o la nomenclatura no caben.
 */
export function acortar(nomenclatura: string, resto: string): { direccion: string } | { motivo: string } {
  const nom = abreviar(compactarPlaca(espacios(nomenclatura)));
  if (nom.length > MAX_DIRECCION) return { motivo: MOTIVOS.nomenclaturaLarga };
  const ps = partes(abreviar(compactarPlaca(espacios(resto.replace(/\([^)]*\)/g, ' ')))));
  const unidades = ps.filter((p) => p.clase === 'unidad');
  const barrios = ps.filter((p) => p.clase === 'barrio');
  const refs = ps.filter((p) => p.clase === 'referencia');
  const unir = (xs: Parte[]) => [nom, ...xs.map((x) => x.texto)].join(', ');
  const base = unir(unidades);
  if (base.length > MAX_DIRECCION) {
    const falta = unidades.find((u) => unir(unidades.slice(0, unidades.indexOf(u) + 1)).length > MAX_DIRECCION) ?? unidades.at(-1)!;
    return { motivo: `la unidad «${falta.texto}» no cabe en 80` };
  }
  // Se agregan barrio y referencias en orden de prioridad mientras quepan; lo que no cabe se queda por fuera.
  const elegidas = [...unidades];
  let refsCortadas = false;
  for (const p of [...barrios, ...refs]) {
    // Las referencias se conservan en orden hasta la primera que no cabe: de ahí en adelante se cortan todas.
    if (p.clase === 'referencia' && refsCortadas) continue;
    if (unir([...elegidas, p]).length <= MAX_DIRECCION) elegidas.push(p);
    else if (p.clase === 'referencia') refsCortadas = true;
    else if (p.clase === 'barrio') {
      // Del barrio se intenta conservar lo que quepa, cortando en palabra.
      const palabras = p.texto.split(' ');
      while (palabras.length > 1) {
        palabras.pop();
        const t = sinColgantes(palabras.join(' '));
        if (unir([...elegidas, { ...p, texto: t }]).length <= MAX_DIRECCION) { elegidas.push({ ...p, texto: t }); break; }
      }
    }
  }
  const orden = (p: Parte) => ps.indexOf(ps.find((x) => x.clase === p.clase && p.texto.startsWith(x.texto.split(' ')[0]!))!);
  // Se respeta la prioridad: unidad, barrio y al final la referencia.
  const prio = { unidad: 0, barrio: 1, referencia: 2 } as const;
  elegidas.sort((a, b) => prio[a.clase] - prio[b.clase] || orden(a) - orden(b));
  return { direccion: unir(elegidas) };
}

// ---------- Revisión completa ----------
export function revisarDireccion(entrada: string | null | undefined): RevisionDireccion {
  const original = espacios(String(entrada ?? '').normalize('NFC').replace(/[\r\n\t]+/g, ' '));
  if (!original || original.replace(/[^a-z0-9]/gi, '').length < 3) return { ok: false, motivo: MOTIVOS.vacia, transportadora: null };
  const transportadora = transportadoraPedida(original);
  const n0 = plano(original);

  // 1. Vereda o corregimiento: nunca, ni siquiera a una oficina.
  if (VEREDA.test(n0)) return { ok: false, motivo: MOTIVOS.vereda, transportadora };

  // 2. Recoge en oficina: no se valida como calle, solo se corrige la ortografía.
  const sinRefs = n0.replace(REFERENCIA_OFICINA, ' ');
  const pideOficina =
    INTER.test(sinRefs) ||
    RECOGE.test(sinRefs) ||
    (OFICINA_SIN_NUMERO.test(sinRefs) && (!esCalle(sinRefs) || /\boficina\s+(de\s+)?(la\s+)?(transportadora|envia|coordinadora|tcc|servientrega)\b/.test(sinRefs))) ||
    /\b(oficina|agencia)\s+(de\s+)?(envia|coordinadora|tcc|servientrega)\b/.test(sinRefs);
  if (pideOficina) {
    let d = corregirOficina(corregirTypos(original));
    if (d.length > MAX_DIRECCION) d = espacios(d.replace(/\([^)]*\)/g, ' '));
    if (d.length > MAX_DIRECCION) d = sinColgantes(d.slice(0, MAX_DIRECCION).replace(/\s+\S*$/, ''));
    return { ok: true, direccion: d, tipo: 'oficina', transportadora: transportadora ?? 'INTERRAPIDISIMO', acortada: plano(d) !== plano(original) };
  }

  // 3. Errores de digitación.
  let texto = corregirTypos(original);
  if (texto.length > MAX_DIRECCION) texto = espacios(texto.replace(/\([^)]*\)/g, ' '));
  const n = plano(texto);

  // 4. Centro comercial con local.
  if (/\b(centro\s+comercial|c\.\s?c\.?|cc)\b/.test(n) && /\blocal\b\.?\s*(no\.?|#)?\s*[a-z]?\d+/.test(n)) {
    let d = texto.replace(/\bcentro\s+comercial\b/gi, 'CC');
    if (d.length > MAX_DIRECCION) d = abreviar(compactarPlaca(d));
    if (d.length > MAX_DIRECCION) d = sinColgantes(d.slice(0, MAX_DIRECCION).replace(/\s+\S*$/, ''));
    if (!/\blocal\b\.?\s*(no\.?|#)?\s*[a-z]?\d+/i.test(d)) return { ok: false, motivo: 'la unidad «local» no cabe en 80', transportadora };
    return { ok: true, direccion: d, tipo: 'centro_comercial', transportadora, acortada: plano(d) !== plano(original) };
  }

  // 5a. Calle, carrera, avenida…
  if (DOS_VIAS.test(n) && !/\bavenida\s+(calle|carrera)\b/.test(n)) return { ok: false, motivo: MOTIVOS.confusa, transportadora };
  const m = RE_PLACA.exec(n);
  if (m) {
    const edificio = revisarEdificio(n);
    if (edificio) return { ok: false, motivo: edificio, transportadora };
    const inicio = m.index, fin = m.index + m[0].length;
    const resto = `${n.slice(0, inicio)} ${n.slice(fin)}`;
    const tieneUnidad = new RegExp(UNIDAD.source).test(n.slice(fin)) || new RegExp(UNIDAD.source).test(n.slice(0, inicio));
    if (!tieneUnidad) {
      const br = tieneBarrioOReferencia(resto);
      if (br === 'no') return { ok: false, motivo: MOTIVOS.sinBarrio, transportadora };
      if (br === 'vaga') return { ok: false, motivo: MOTIVOS.vaga, transportadora };
    }
    if (texto.length <= MAX_DIRECCION) return { ok: true, direccion: texto, tipo: 'calle', transportadora, acortada: plano(texto) !== plano(original) };
    // Las posiciones de n y texto coinciden (plano solo quita tildes y cambia mayúsculas).
    const antes = texto.slice(0, inicio), placa = texto.slice(inicio, fin), despues = texto.slice(fin);
    const r = acortar(placa, `${despues} ${antes}`);
    if ('motivo' in r) return { ok: false, motivo: r.motivo, transportadora };
    return { ok: true, direccion: r.direccion, tipo: 'calle', transportadora, acortada: true };
  }

  // 5b. Manzana, casa o lote (barrios sin calles numeradas).
  if (/\b(mz|mza|manz|manzana)\b/.test(n)) return revisarManzana(texto, original, transportadora);

  // Hay vía pero la placa no está completa o no se entiende.
  if (RE_VIA.test(n)) {
    const tras = n.slice(RE_VIA.exec(n)!.index);
    if (/\d+[a-z]+\d+[a-z]*\d*/.test(tras.split(/\s/).slice(0, 4).join(' ')) && !/\d+[a-z]{0,3}\s*(#|no\.?)\s*\d/.test(tras)) {
      return { ok: false, motivo: MOTIVOS.confusa, transportadora };
    }
    if (/(#|no\.?|n°|nº)\s*\d{4,}\b/.test(tras)) return { ok: false, motivo: MOTIVOS.confusa, transportadora };
    if (RE_PLACA_INCOMPLETA.test(n) || /\d/.test(tras)) return { ok: false, motivo: MOTIVOS.incompleta, transportadora };
    return { ok: false, motivo: MOTIVOS.incompleta, transportadora };
  }
  return { ok: false, motivo: MOTIVOS.sinVia, transportadora };
}

function revisarManzana(texto: string, original: string, transportadora: Transportadora | null): RevisionDireccion {
  // "casa 6 36" se lee como "casa 6-36".
  const t = texto.replace(/\b(casa|cs|lote|lt)\b\.?\s*(no\.?|#)?\s*(\d+)\s+(\d+)\b/gi, '$1 $3-$4');
  const n = plano(t);
  const mz = /\b(mz|mza|manz|manzana)\b\.?\s*(no\.?|#)?\s*([a-z]{1,2}\d*|\d+[a-z]?)\b/.exec(n);
  if (!mz || /^(casa|cs|lote|lt|de|del|la)$/.test(mz[3]!)) return { ok: false, motivo: MOTIVOS.mzSinNumero, transportadora };
  const casa = /\b(casa|cs|lote|lt)\b\.?\s*(no\.?|#)?\s*(\d+[a-z]?(?:-\d+)?)\b/.exec(n);
  if (!casa) return { ok: false, motivo: MOTIVOS.mzSinCasa, transportadora };
  const edificio = revisarEdificio(n);
  if (edificio) return { ok: false, motivo: edificio, transportadora };
  // Se reordena: manzana, casa o lote, barrio y al final la referencia.
  const quitar = [mz, casa].sort((a, b) => b.index - a.index);
  let resto = t;
  for (const q of quitar) resto = resto.slice(0, q.index) + ' ' + resto.slice(q.index + q[0].length);
  const br = tieneBarrioOReferencia(plano(resto));
  if (br === 'no') return { ok: false, motivo: 'no se ve barrio ni referencia', transportadora };
  if (br === 'vaga') return { ok: false, motivo: MOTIVOS.vaga, transportadora };
  const nom = `Mz ${t.slice(mz.index, mz.index + mz[0].length).replace(/^\S+\s*(no\.?|#)?\s*/i, '').toUpperCase()} ${cap(casa[1]!)} ${t.slice(casa.index, casa.index + casa[0].length).replace(/^\S+\s*(no\.?|#)?\s*/i, '')}`;
  const ps = partes(espacios(resto.replace(/^[\s,.;:-]+/, '')));
  const ordenadas = [...ps.filter((p) => p.clase !== 'referencia'), ...ps.filter((p) => p.clase === 'referencia')];
  const d = [espacios(nom), ...ordenadas.map((p) => p.texto)].join(', ');
  if (d.length <= MAX_DIRECCION) return { ok: true, direccion: d, tipo: 'manzana', transportadora, acortada: plano(d) !== plano(original) };
  const r = acortar(espacios(nom), ordenadas.map((p) => p.texto).join(', '));
  if ('motivo' in r) return { ok: false, motivo: r.motivo, transportadora };
  return { ok: true, direccion: r.direccion, tipo: 'manzana', transportadora, acortada: true };
}
const cap = (s: string) => (s === 'cs' ? 'Casa' : s === 'lt' ? 'Lote' : s[0]!.toUpperCase() + s.slice(1));
