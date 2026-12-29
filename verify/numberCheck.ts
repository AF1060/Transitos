/**
 * Testes de caracterização da numeração das passagens (`numberedPasses`, `src/lib/aircraft.ts`).
 *
 * O que fixa:
 *   U1  as passagens numeradas saem por ORDEM de acontecimento (1 = a próxima);
 *   U2  só levam número as que passam dentro da banda do disco — as de fundo, ao longe, não
 *       (senão o céu enchia-se de números e o número deixava de querer dizer nada);
 *   U3  o que já passou não leva número; o que está a decorrer leva;
 *   U4  tecto de MAX_NUMBERED (3), que é o que cabe legível no visor;
 *   U5  o número é o mesmo que a lista usa: vem daqui, não é calculado duas vezes.
 *
 * Correr: npx tsx verify/numberCheck.ts
 */
import { MAX_NUMBERED, numberedPasses, TRACK_COLORS, type PlanePrediction } from '../src/lib/aircraft';

let fail = 0;
const ok = (cond: boolean, msg: string) => {
  console.log(`${cond ? 'OK   ' : 'FALHA'} ${msg}`);
  if (!cond) fail++;
};

const T = Date.UTC(2026, 11, 29, 16, 49, 0);
const pred = (id: string, entryOff: number | null, closestOff: number, minSep: number, inDiscS = 4): PlanePrediction => ({
  plane: { icao24: id, callsign: id.toUpperCase(), lat: 0, lon: 0, altM: 11000, posTime: T / 1000, velocity: 240, track: 90, vrate: 0 },
  entry: entryOff === null ? null : T + entryOff,
  closest: T + closestOff,
  inDiscS,
  minSep,
  radiusDeg: 0.27,
  errDeg: 0.1, errS: 10, rangeKm: 120, confidence: 'alta', trust: 'ok',
  dRight: 0, dUp: 0, alternatives: [], fixAgeS: 5, target: 'Sol',
} as unknown as PlanePrediction);

const BAND = 1.27;

// U1 — ordem de acontecimento
const m1 = numberedPasses([
  pred('c', 400_000, 401_000, 0.1),
  pred('a', 60_000, 61_000, 0.2),
  pred('b', 200_000, 201_000, 0.0),
], T, BAND);
ok(m1.get('a') === 1 && m1.get('b') === 2 && m1.get('c') === 3, 'U1 numera pela ordem em que acontecem');

// U2 — fora da banda não leva número
const m2 = numberedPasses([
  pred('perto', 60_000, 61_000, 0.2),
  pred('longe', 30_000, 31_000, 8),      // mais cedo, mas a 8° do centro
], T, BAND);
ok(m2.get('perto') === 1 && !m2.has('longe'), 'U2 a passagem ao longe não leva número');

// U3 — o que já passou / o que está a decorrer
const m3 = numberedPasses([
  pred('acabou', null, -120_000, 0.1, 4),
  pred('agora', null, -1_000, 0.2, 4),
], T, BAND);
ok(!m3.has('acabou'), 'U3 o que já passou há 2 min não leva número');
ok(m3.get('agora') === 1, 'U3 o que está a decorrer leva');

// U4 — tecto
const many = ['a', 'b', 'c', 'd', 'e'].map((id, i) => pred(id, 60_000 * (i + 1), 61_000 * (i + 1), 0.1));
const m4 = numberedPasses(many, T, BAND);
ok(m4.size === MAX_NUMBERED && MAX_NUMBERED === 3, 'U4 no máximo 3 números');
ok(m4.get('a') === 1 && !m4.has('d'), 'U4 os primeiros ficam numerados, os restantes não');

// U5 — paleta
ok(TRACK_COLORS.length === 3 && new Set(TRACK_COLORS).size === 3, 'U5 três cores distintas, uma por número');

console.log(fail ? `\n${fail} falha(s)` : '\nTudo OK');
process.exit(fail ? 1 : 0);
