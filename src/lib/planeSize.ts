/**
 * Tamanho aparente do avião: quanto do disco ele tapa.
 *
 * O que decide se um trânsito se vê não é a distância nem a altitude: é a **envergadura
 * dividida pela distância**. O Sol e a Lua têm 0,54° de diâmetro; um avião que ocupe 10 % disso
 * são 0,054° = **3,2 minutos de arco**. Como o tamanho aparente cai com a distância, este
 * "filtro de tamanho" é, na prática, um filtro de distância:
 *
 *   A320 (35,8 m) → 38 % do disco a 10 km · 19 % a 20 · 12,7 % a 30 · 9,5 % a 40 · 6,3 % a 60
 *   ATR-72 (27 m) → 29 % a 10 · 14 % a 20 · 9,6 % a 30
 *   B777 (61 m)   → 65 % a 10 · 32 % a 20 · 21 % a 30 · 11 % a 60
 *
 * **De onde vem a envergadura**: o feed (formato tar1090) manda o **tipo** em `"t"` (ex.: "B738").
 * A app guardava-o num campo chamado `country`, que nunca era lido — passou a chamar-se
 * `typeCode` e é o que alimenta a tabela abaixo. Tipos desconhecidos (ou em falta) usam o valor
 * típico de um narrowbody e ficam marcados com `known: false` (a UI mostra "≈").
 *
 * **Decisão de 2026-12-29 (etiqueta suave)**: nada é escondido. As passagens abaixo de 10 % do
 * disco aparecem marcadas («difícil de ver») e **não contam para a calibração** — um "não vi"
 * num risco de 4 % não é erro do modelo. Com teleobjectiva um avião a 6 % ainda se vê passar.
 */

/** Diâmetro do Sol (e da Lua) em graus — o "disco" com que se compara. */
export const DISC_DIAM_DEG = 0.54;

/** Abaixo disto, a passagem é «difícil de ver» (e não serve para calibrar). */
export const EASY_TO_SEE_PCT = 10;

/**
 * Envergadura por código ICAO de tipo. Só os tipos que aparecem por cima de Portugal (a
 * maioria do tráfego de cruzeiro são narrowbodies A320/B737) e alguns regionais/táxis.
 * Valores publicados (m); a precisão de ±1 m não muda nenhuma decisão a estas distâncias.
 */
export const WINGSPAN_M: Record<string, number> = {
  // Airbus
  A318: 34.1, A319: 35.8, A320: 35.8, A20N: 35.8, A321: 35.8, A21N: 35.8,
  A332: 60.3, A333: 60.3, A339: 64.0, A343: 63.5, A345: 63.5, A346: 63.5, A359: 64.8, A35K: 64.8,
  // Boeing
  B733: 28.9, B734: 28.9, B735: 28.9, B736: 35.8, B737: 35.8, B738: 35.8, B739: 35.8,
  B37M: 35.9, B38M: 35.9, B39M: 35.9, B752: 38.1, B753: 38.1,
  B763: 47.6, B764: 51.9, B772: 60.9, B773: 60.9, B77W: 64.8, B788: 60.1, B789: 60.1, B78X: 60.1,
  // Embraer / ATR / Bombardier
  E170: 26.0, E75L: 26.0, E190: 28.7, E195: 28.7, E290: 33.9, E295: 33.9,
  AT72: 27.05, AT75: 27.05, AT76: 27.05,
  CRJ7: 23.2, CRJ9: 24.9, CRJX: 26.2,
  DH8D: 28.4, DH8C: 25.9,
  // Executivos / pequenos
  C25A: 15.9, C56X: 16.4, C68A: 19.9, E55P: 16.3, GLF6: 28.8, GLEX: 28.7,
  PC12: 16.3, C172: 11.0, C152: 10.2, SR22: 11.7,
};

/** Valor típico quando o tipo não é conhecido (um narrowbody de cruzeiro). */
export const DEFAULT_WINGSPAN_M = 35.8;

/** Envergadura do tipo; `known: false` quando se usou o valor típico. */
export function wingspanOf(typeCode: string | undefined | null): { m: number; known: boolean } {
  const code = (typeCode ?? '').trim().toUpperCase();
  const m = WINGSPAN_M[code];
  return m ? { m, known: true } : { m: DEFAULT_WINGSPAN_M, known: false };
}

/** Tamanho angular (graus) de uma envergadura `m` metros à distância `rangeKm` km. */
export function angularSizeDeg(wingM: number, rangeKm: number): number {
  if (!(rangeKm > 0) || !(wingM > 0)) return 0;
  return ((wingM / 1000) / rangeKm) * (180 / Math.PI);
}

/**
 * Que percentagem do DIÂMETRO do disco o avião tapa. `discDiamDeg` permite usar o diâmetro
 * aparente do corpo naquele instante (a Lua varia ~10 % entre apogeu e perigeu).
 */
export function discPct(wingM: number, rangeKm: number, discDiamDeg = DISC_DIAM_DEG): number {
  if (!(discDiamDeg > 0)) return 0;
  return (angularSizeDeg(wingM, rangeKm) / discDiamDeg) * 100;
}

/** Vê-se com alguma folga? (≥ 10 % do disco) */
export const easyToSee = (pct: number) => pct >= EASY_TO_SEE_PCT;

/** Texto curto para a UI: "12 % do disco" · "difícil de ver — 4 % do disco". */
export function sizeLabel(pct: number, approx = false): string {
  const n = `${approx ? '≈ ' : ''}${pct < 1 ? pct.toFixed(1) : Math.round(pct)} % do disco`;
  return easyToSee(pct) ? n : `difícil de ver — ${n}`;
}
