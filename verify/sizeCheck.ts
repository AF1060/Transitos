/**
 * Testes de caracterização do tamanho aparente (`src/lib/planeSize.ts`).
 *
 * O que fixa:
 *   W1  tabela tipo→envergadura: valores publicados, tipo desconhecido/ausente → valor típico
 *       marcado como estimado (`known: false`), leitura tolerante (espaços, minúsculas);
 *   W2  a matemática: 10 % do disco = 0,054° = 3,24′, e o tamanho aparente cai com a distância
 *       (A320: 12,7 % aos 30 km · ~10 % aos 38 km);
 *   W3  o limite dos 10 % e o texto da UI («difícil de ver — 4 % do disco»);
 *   W4  **integração**: `predict()` calcula o tamanho com o raio do disco *daquele instante* e
 *       diz se a envergadura foi estimada — é isso que a lista e a calibração usam;
 *   W5  o registo guarda o tamanho, o CSV traz a coluna `tamanho_disco_pct` e as linhas antigas
 *       (sem o campo) ficam com `null` em vez de um número inventado.
 *
 * Correr: npx tsx verify/sizeCheck.ts
 */
import {
  angularSizeDeg, DEFAULT_WINGSPAN_M, DISC_DIAM_DEG, discPct, EASY_TO_SEE_PCT,
  easyToSee, sizeLabel, WINGSPAN_M, wingspanOf,
} from '../src/lib/planeSize';
import { predict, type Plane } from '../src/lib/aircraft';
import { bodyTopo } from '../src/lib/astro';
import { destination } from '../src/lib/geo';
import { createPredLog, entryFrom, memoryKV, parsePredLog, predLogCsv, predLogJson } from '../src/lib/predLog';

let fail = 0;
const ok = (cond: boolean, msg: string) => {
  console.log(`${cond ? 'OK   ' : 'FALHA'} ${msg}`);
  if (!cond) fail++;
};
const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;

// ── W1: tabela ───────────────────────────────────────────────────────────────
ok(WINGSPAN_M.A320 === 35.8 && WINGSPAN_M.B738 === 35.8, 'W1 A320 e B738 com 35,8 m');
ok(WINGSPAN_M.B77W === 64.8 && WINGSPAN_M.AT72 === 27.05, 'W1 B777-300ER 64,8 m · ATR-72 27,05 m');
const known = wingspanOf('b738 ');
ok(known.m === 35.8 && known.known === true, 'W1 leitura tolerante (minúsculas e espaços)');
const unknown = wingspanOf('ZZZZ');
ok(unknown.m === DEFAULT_WINGSPAN_M && unknown.known === false, 'W1 tipo desconhecido → valor típico marcado como estimado');
const empty = wingspanOf(undefined);
ok(empty.known === false, 'W1 sem tipo → estimado');
ok(Object.keys(WINGSPAN_M).every((k) => k === k.toUpperCase() && WINGSPAN_M[k] > 8 && WINGSPAN_M[k] < 90),
  `W1 tabela coerente (${Object.keys(WINGSPAN_M).length} tipos, códigos em maiúsculas, 8–90 m)`);

// ── W2: matemática ───────────────────────────────────────────────────────────
ok(near(DISC_DIAM_DEG, 0.54, 1e-9), 'W2 disco de 0,54°');
ok(near(DISC_DIAM_DEG * 0.10 * 60, 3.24, 0.005), 'W2 10 % do disco = 3,24 minutos de arco');
ok(near(angularSizeDeg(35.8, 30), 0.06836, 0.0002), 'W2 A320 a 30 km → 0,0684°');
ok(near(discPct(35.8, 30), 12.66, 0.05), 'W2 A320 a 30 km → 12,7 % do disco');
ok(near(discPct(35.8, 20), 19.0, 0.1), 'W2 A320 a 20 km → 19 %');
ok(near(discPct(35.8, 60), 6.3, 0.1), 'W2 A320 a 60 km → 6,3 %');
ok(near(discPct(27.05, 30), 9.57, 0.05), 'W2 ATR-72 a 30 km → 9,6 % (já difícil de ver)');
ok(near(discPct(60.9, 60), 10.75, 0.1), 'W2 B777 a 60 km → 10,8 %');
// distância do "10 %": A320 ≈ 38 km, ATR ≈ 29 km
const d10 = (wing: number) => (wing / 1000) / ((DISC_DIAM_DEG * 0.1) * Math.PI / 180);
ok(near(d10(35.8), 38.0, 0.3), 'W2 A320 só vale ≥ 10 % até aos ~38 km');
ok(near(d10(27.05), 28.7, 0.3), 'W2 ATR-72 só até aos ~29 km');
ok(discPct(35.8, 0) === 0 && discPct(0, 30) === 0, 'W2 distâncias/envergaduras inválidas → 0 (sem divisões por zero)');
// A Lua varia ~10 % no diâmetro: o mesmo avião pode valer mais com a Lua no perigeu.
ok(discPct(35.8, 30, 0.59) < discPct(35.8, 30, 0.49), 'W2 disco maior naquele instante → percentagem menor');

// ── W3: limite e texto ───────────────────────────────────────────────────────
ok(EASY_TO_SEE_PCT === 10, 'W3 limite de 10 % do disco');
ok(!easyToSee(9.99) && easyToSee(10), 'W3 9,99 % difícil · 10 % já conta');
ok(sizeLabel(12.4) === '12 % do disco', 'W3 texto normal');
ok(sizeLabel(4.2) === 'difícil de ver — 4 % do disco', 'W3 texto de aviso');
ok(sizeLabel(12.4, true).startsWith('≈'), 'W3 envergadura estimada leva "≈"');

// ── W4: integração com predict() ─────────────────────────────────────────────
const T0 = Date.UTC(2026, 12 - 1, 23, 16, 30, 0);
const HOME = { lat: 38.7535, lon: -8.9565, alt: 30 };
// Avião colocado exactamente na linha de vista do Sol a 25 km, a atravessá-la de lado: o
// `predict` tem de o ver como um trânsito rasante (é o caso em que o tamanho aparente interessa).
const body = bodyTopo('Sol', new Date(T0), HOME);
const D_KM = 25;
const at = destination(HOME, body.az, D_KM);
const plane = (over: Partial<Plane> = {}): Plane => ({
  icao24: '4ca853', callsign: 'TAP1906', typeCode: 'A320', posTime: (T0 - 5_000) / 1000,
  lat: at.lat, lon: at.lon,
  altM: HOME.alt + D_KM * 1000 * Math.tan((body.el * Math.PI) / 180),
  velocity: 230, track: (body.az + 90) % 360, vrate: 0, ...over,
});
const p1 = predict(plane(), HOME, 'Sol', T0, 30, 0.8);
ok(!!p1, 'W4 há previsão para o avião sintético');
if (p1) {
  ok(near(p1.sizePct, discPct(35.8, p1.rangeKm, 2 * p1.radiusDeg), 0.01),
    `W4 sizePct = discPct(envergadura, distância, 2·raio) → ${p1.sizePct.toFixed(1)} % a ${p1.rangeKm.toFixed(1)} km`);
  ok(p1.wingKnown === true, 'W4 tipo conhecido → envergadura real');
}
const p2 = predict(plane({ typeCode: 'ZZZZ' }), HOME, 'Sol', T0, 30, 0.8);
if (p2 && p1) {
  ok(p2.wingKnown === false, 'W4 tipo desconhecido → marcado como estimado');
  ok(near(p2.sizePct, p1.sizePct, 1e-9), 'W4 e o tamanho cai no valor típico');
}

// ── W5: registo e CSV ────────────────────────────────────────────────────────
if (p1) {
  const SETTINGS = { maxTravelKm: 30, aircraftOffsetPercent: 80 };
  const log = createPredLog(memoryKV());
  const e = entryFrom(p1, HOME, 'Sol', SETTINGS, T0);
  ok(near(e.sizePct as number, p1.sizePct, 0.001), 'W5 o registo guarda o tamanho da passagem');
  log.record([e]);
  const csv = predLogCsv(log.load()).split('\n');
  ok(csv[0].includes('tamanho_disco_pct'), 'W5 CSV tem a coluna tamanho_disco_pct');
  const col = csv[0].split(';').indexOf('tamanho_disco_pct');
  ok(csv[1].split(';')[col] !== '', 'W5 e a coluna vem preenchida');
  const kv2 = memoryKV();
  const n2 = parsePredLog(predLogJson(log.load()), kv2);
  const round = createPredLog(kv2).load().find((x) => x.id === e.id);
  ok(n2 === 1 && !!round && near(round.sizePct as number, p1.sizePct, 0.001),
    'W5 ida-e-volta pelo JSON mantém o tamanho');
}
// Linha antiga (export de antes de 2026-12-29): sem o campo → null, não se inventa.
const antigo = {
  app: 'transitos', kind: 'predlog', version: 1, exportedAt: new Date().toISOString(),
  entries: [{
    id: 'abc|Sol|1', createdAt: T0, icao24: 'abc', callsign: 'OLD', target: 'Sol',
    closest: T0, entry: null, minSep: 3, dRight: 1, dUp: 2, radiusDeg: 0.27,
    errDeg: 0.2, errS: 5, rangeKm: 40, confidence: 'média', trust: 'alta',
    fix: { posTime: T0 / 1000, lat: 38.7, lon: -9, altM: 11000, velocity: 230, track: 40, vrate: 0 },
    fixAgeS: 5, home: HOME, settings: { maxTravelKm: 30, aircraftOffsetPercent: 80 },
    outcome: null, miss: null, answeredAt: null,
  }],
};
const kv3 = memoryKV();
const n3 = parsePredLog(JSON.stringify(antigo), kv3);
const velho = createPredLog(kv3).load()[0];
ok(n3 === 1 && !!velho && velho.sizePct === null, 'W5 linha antiga sem tamanho → null (não se inventa)');

console.log(fail ? `\n${fail} falha(s)` : '\nTudo OK');
process.exit(fail ? 1 : 0);
