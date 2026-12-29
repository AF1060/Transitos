/**
 * Testes de caracterização do registo de observações e da sua ligação às previsões.
 *
 * O que fixa (decisões de 2026-12-29):
 *   O1  a observação guarda a **medida** da previsão (separação, desvio com sinal, raio,
 *       distância, tamanho, idade do fixo) e **onde passou** (`crossed`: disco / lado);
 *   O2  linhas antigas (sem os campos novos) continuam a ser lidas sem rebentar;
 *   O3  `answerFromObservation` casa a observação com a linha certa (mesmo avião/alvo, instante
 *       a ≤ 60 s), **não sobrepõe** uma resposta dada à mão e devolve `null` quando não há par;
 *   O4  `observationOutcome`: visto → `vi`; não visto → `nao-cruzou`;
 *   O5  `usableForCalibration` / `notUsableReason`: fixo > 60 s não conta; fora da banda de 8°
 *       não conta (caso TAM8149: previsão derivou para 22° do centro); passagem pequena e
 *       **não vista** não conta; **um "vi" conta sempre** (as três de 29/12 estavam a 6,5–6,9 %
 *       e foram vistas) — e o CSV traz a coluna `usavel_calibracao`;
 *   O6  o CSV das observações traz as colunas novas e continua a abrir no Excel em PT (`;`).
 *
 * Correr: npx tsx verify/obsCheck.ts
 */
import { observationsCsv, observationId, type Observation } from '../src/lib/observations';
import {
  createPredLog, entryFrom, memoryKV, notUsableReason, observationOutcome, predLogCsv,
  usableForCalibration, type PredLogEntry,
} from '../src/lib/predLog';
import { FIX_AGE_MAX_S, type Plane, type PlanePrediction } from '../src/lib/aircraft';

let fail = 0;
const ok = (cond: boolean, msg: string) => {
  console.log(`${cond ? 'OK   ' : 'FALHA'} ${msg}`);
  if (!cond) fail++;
};

const T0 = Date.UTC(2026, 11, 29, 10, 27, 39);
const HOME = { lat: 38.7535, lon: -8.9565, alt: 30 };
const SETTINGS = { maxTravelKm: 30, aircraftOffsetPercent: 80 };

const plane = (over: Partial<Plane> = {}): Plane => ({
  icao24: '4ca853', callsign: 'TOM54E', typeCode: 'B738', posTime: (T0 - 31_000) / 1000,
  lat: 38.8, lon: -8.9, altM: 11765, velocity: 230, track: 40, vrate: 0, ...over,
});
const pred = (over: Partial<PlanePrediction> = {}): PlanePrediction => ({
  plane: plane(), closest: T0, minSep: 0.10, entry: T0, marginEntry: T0 - 5000,
  inDiscS: 4, errDeg: 0.1, errS: 4, rangeKm: 58.2, confidence: 'média', trust: 'alta',
  radiusDeg: 0.27, alternatives: [], dRight: 0.01, dUp: -0.10, sizePct: 6.5, wingKnown: true, ...over,
});

// ── O1/O2: o que a observação guarda ─────────────────────────────────────────
const obs = (over: Partial<Observation> = {}): Observation => ({
  id: observationId('4ca853', T0),
  icao24: '4ca853', callsign: 'TOM54E', target: 'Lua', entry: T0,
  observedAt: T0 + 22_000, altM: 11765, seen: true, crossed: 'disco', notes: '',
  geom: { minSep: 0.10, dRight: 0.01, dUp: -0.10, radiusDeg: 0.27, rangeKm: 58.2, sizePct: 6.5, fixAgeS: 31 },
  predId: null, ...over,
});
ok(obs().crossed === 'disco' && obs().geom?.dUp === -0.10, 'O1 guarda onde passou e o desvio com sinal');
ok(obs({ crossed: 'lado' }).crossed === 'lado', 'O1 "passou ao lado" é um valor próprio (não é "não visto")');
// Linha antiga: só os campos de 2026-12-08
const antiga = { id: 'x-1', icao24: 'x', callsign: 'OLD', target: 'Sol' as const, entry: T0, observedAt: T0, altM: 1000, seen: false, notes: '' };
ok(antiga.crossed === undefined && antiga.geom === undefined, 'O2 linha antiga não tem os campos novos (e não os inventa)');

// ── O3: casar observação ↔ previsão ──────────────────────────────────────────
const log = createPredLog(memoryKV());
const e = entryFrom(pred(), HOME, 'Lua', SETTINGS, T0 - 31_000);
log.record([e]);
const link = log.answerFromObservation(obs());
ok(!!link && link.id === e.id, 'O3 a observação casa com a linha do registo');
ok(!!link && link.replied === true, 'O3 e responde por ela (estava por responder)');
ok(log.load()[0].outcome === 'vi', 'O3 visto → resposta "vi"');
// Não sobrepõe uma resposta dada à mão no painel
const log2 = createPredLog(memoryKV());
log2.record([entryFrom(pred(), HOME, 'Lua', SETTINGS, T0 - 31_000)]);
const id2 = log2.load()[0].id;
log2.answer(id2, 'nao-cruzou');
const link2 = log2.answerFromObservation(obs());
ok(!!link2 && link2.replied === false && log2.load()[0].outcome === 'nao-cruzou',
  'O3 não sobrepõe a resposta que o utilizador já tinha dado no painel');
// Sem par (outro avião / muito longe no tempo)
const log3 = createPredLog(memoryKV());
log3.record([entryFrom(pred({ plane: plane({ icao24: 'outro' }) }), HOME, 'Lua', SETTINGS, T0 - 31_000)]);
ok(log3.answerFromObservation(obs()) === null, 'O3 sem par (outro avião) → null');
const log4 = createPredLog(memoryKV());
log4.record([entryFrom(pred(), HOME, 'Lua', SETTINGS, T0 - 31_000)]);
ok(log4.answerFromObservation(obs({ entry: T0 + 120_000 })) === null, 'O3 instante a 2 min de distância → não casa');

// ── O4: resultado a partir da observação ─────────────────────────────────────
ok(observationOutcome({ seen: true }).outcome === 'vi', 'O4 visto → vi');
ok(observationOutcome({ seen: false }).outcome === 'nao-cruzou', 'O4 não visto → nao-cruzou');
ok(observationOutcome({ seen: false }).miss === null, 'O4 e sem direção inventada');

// ── O5: o que serve para calibrar ────────────────────────────────────────────
const base = entryFrom(pred(), HOME, 'Lua', SETTINGS, T0 - 31_000);
const withFix = (age: number): PredLogEntry => ({ ...base, fixAgeS: age });
ok(usableForCalibration({ ...withFix(31), outcome: 'vi' }), 'O5 fixo de 31 s e visto → conta');
ok(!usableForCalibration({ ...withFix(332), outcome: 'vi' }), `O5 fixo de 332 s (> ${FIX_AGE_MAX_S} s) → não conta, mesmo visto`);
ok(notUsableReason({ ...withFix(332), outcome: null })?.includes('fixo com 332 s') === true, 'O5 e o motivo é dito');
// 6,5 % do disco: não visto não conta; visto conta sempre (as três de 29/12)
ok(!usableForCalibration({ ...base, sizePct: 6.5, fixAgeS: 10, outcome: 'nao-cruzou' }),
  'O5 6,5 % do disco e não visto → não conta (é "difícil de ver", não erro do modelo)');
ok(usableForCalibration({ ...base, sizePct: 6.5, fixAgeS: 10, outcome: 'vi' }),
  'O5 6,5 % do disco mas VISTO → conta sempre');
ok(notUsableReason({ ...base, sizePct: 6.5, fixAgeS: 10, outcome: null })?.includes('difícil de ver') === true,
  'O5 o motivo é "difícil de ver"');
// Banda: a previsão do TAM8149 derivou para 22,34° do centro — não se pergunta nem conta.
ok(!usableForCalibration({ ...base, minSep: 22.34, fixAgeS: 1, outcome: 'vi' }),
  'O5 a 22,3° do centro (fora da banda de 8°) → não conta, nem sequer quando visto');
ok(notUsableReason({ ...base, minSep: 22.34, fixAgeS: 1, outcome: null })?.includes('fora da banda') === true,
  'O5 e o motivo é "fora da banda"');
ok(usableForCalibration({ ...base, sizePct: null, fixAgeS: 10, outcome: null }),
  'O5 tamanho desconhecido (linhas antigas) → não se penaliza');
const csv = predLogCsv([{ ...base, outcome: 'vi' }, { ...base, id: 'b', sizePct: 3, outcome: 'nao-cruzou' }]).split('\n');
const col = csv[0].split(';').indexOf('usavel_calibracao');
ok(col > 0, 'O5 CSV tem a coluna usavel_calibracao');
ok(csv[1].split(';')[col] === '1' && csv[2].split(';')[col] === '0', 'O5 e o valor distingue as duas linhas');

// ── O6: CSV das observações ──────────────────────────────────────────────────
const oc = observationsCsv([obs({ crossed: 'lado', notes: 'céu limpo; Lua ao lado' })]).split('\n');
for (const c of ['cruzou', 'sep_min_deg', 'desvio_alt_deg', 'tamanho_disco_pct', 'fixo_idade_s', 'previsao_id']) {
  ok(oc[0].split(';').includes(c), `O6 coluna ${c} presente`);
}
ok(oc[0].split(';')[0] === 'voo' && oc[1].startsWith('"TOM54E";Lua;'), 'O6 abre com voo;alvo (Excel em PT)');
ok(oc[1].includes(';lado;'), 'O6 escreve onde passou');

console.log(fail ? `\n${fail} falha(s)` : '\nTudo OK');
process.exit(fail ? 1 : 0);
