/**
 * Testes de caracterização do registo de previsões e do modo calibração.
 *
 * O que fixa (contratos que a UI e o harness dependem):
 *   P1  `entryFrom` retrata a previsão e guarda o FIXO que a gerou (+ idade do fixo);
 *   P2  `record` junta a mesma passagem (mesmo avião/alvo ≤30 s) e não duplica;
 *   P3  `answer` guarda o resultado sem tocar no resto;
 *   P4  tecto de MAX_ENTRIES com as linhas mais recentes a sobreviver;
 *   P5  CSV/JSON: ida-e-volta (parsePredLog) sem perder o fixo;
 *   P7  a chave do alarme é estável durante uma passagem (um aviso, não um por minuto);
 *   P8  só se regista o que está perto do disco E com a passagem a menos de 3 min;
 *   P9  "não cruzou" + por onde passou RELATIVO À PREVISÃO (no sítio previsto / mais
 *       acima / mais abaixo / mais à esquerda / mais à direita) e o desvio com sinal que
 *       o permite medir — incluindo a leitura de exports antigos com "não vi";
 *   P6  `isInteresting` filtra o que não chega perto do disco (limite de 8° desde 2026-12-29,
 *       era 15°) — inclui o caso "a 114° do disco, a levantar do aeroporto", que antes entrava
 *       só por haver um local alternativo ao alcance de condução;
 *   C1/C2/C3  calibração: gravação, dedupe do mesmo fixo, expiração, tecto de linhas;
 *   C4  **integração**: o JSON exportado é lido pelo `verify/calibBacktest.ts`
 *       como "base de dados (segundos)" e produz pares a ~10 s (o regime 10–60 s
 *       que a base de dados não tem).
 *
 * Correr: npx tsx verify/predLogCheck.ts
 */
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { aircraftAlarmKey, isNearDisc, type Plane, type PlanePrediction } from '../src/lib/aircraft';
import {
  createPredLog, entryFrom, isInteresting, memoryKV, OUTCOMES, predLogCsv, predLogJson, parsePredLog,
  MISSES, RECORD_LEAD_S, shouldRecord,
  MAX_ENTRIES, PREDLOG_EVENT,
} from '../src/lib/predLog';
import { createCalib, calibCsv, calibJson, memoryKV as calibKV, MAX_ROWS } from '../src/lib/calib';

let fail = 0;
const ok = (cond: boolean, msg: string) => {
  console.log(`${cond ? 'OK   ' : 'FALHA'} ${msg}`);
  if (!cond) fail++;
};

const T0 = Date.UTC(2026, 11, 23, 18, 38, 0);
const HOME = { lat: 38.7535, lon: -8.9565, alt: 60 };
const SETTINGS = { maxTravelKm: 30, aircraftOffsetPercent: 80 };

const plane = (over: Partial<Plane> = {}): Plane => ({
  icao24: '4caf00', callsign: 'EWG1KG', typeCode: 'A320', posTime: (T0 - 20_000) / 1000,
  lat: 38.847, lon: -8.611, altM: 11582, velocity: 205, track: 39, vrate: 0,
  turn: 0, maneuvering: false, ...over,
});

const pred = (over: Partial<PlanePrediction> = {}): PlanePrediction => ({
  plane: plane(), closest: T0 + 30_000, minSep: 0.004, entry: T0 + 29_000, marginEntry: T0 + 20_000,
  inDiscS: 0.31, errDeg: 0.247, errS: 7, rangeKm: 34.4,
  confidence: 'média', trust: 'alta', radiusDeg: 0.281, alternatives: [],
  dRight: 0.4, dUp: -0.2, sizePct: 12.4, wingKnown: true, ...over,
});

// ── P1: retrato completo ──────────────────────────────────────────────────────
const log = createPredLog(memoryKV());
const e1 = entryFrom(pred(), HOME, 'Lua', SETTINGS, T0);
ok(e1.fix.altM === 11582 && e1.fix.track === 39 && e1.fix.velocity === 205, 'P1 fixo guardado (alt/rumo/velocidade)');
ok(e1.fix.posTime === (T0 - 20_000) / 1000, 'P1 instante do fixo = posTime, não o do registo');
ok(e1.fixAgeS === 20, `P1 idade do fixo ${e1.fixAgeS} s (esperado 20)`);
ok(e1.home.lat === HOME.lat && e1.settings.maxTravelKm === 30, 'P1 local e definições que geraram a previsão');
ok(e1.outcome === null && e1.answeredAt === null, 'P1 nasce sem resultado');
ok(e1.id === `4caf00|Lua|${Math.round((T0 + 29_000) / 30_000)}`, `P1 id estável (${e1.id})`);

// ── P2: dedupe da mesma passagem ──────────────────────────────────────────────
ok(log.record([e1]) === 1, 'P2 primeira previsão entra');
const e1b = entryFrom(pred({ closest: T0 + 50_000, entry: T0 + 49_000 }), HOME, 'Lua', SETTINGS, T0 + 2000);
ok(log.record([e1b]) === 0, 'P2 mesma passagem 20 s depois → não duplica');
const other = entryFrom(pred({ plane: plane({ icao24: '4caf01', callsign: 'RYR1AB' }) }), HOME, 'Lua', SETTINGS, T0);
ok(log.record([other]) === 1, 'P2 outro avião entra');
// A estimativa afina-se a cada fixo: aos 90 s o `closest` já derivou. Antes isto criava uma
// linha NOVA para o mesmo avião (o utilizador via "várias previsões do mesmo avião, com
// diferentes graus"). Agora é a mesma passagem — e, passado o acontecimento, nem isso.
const drift = entryFrom(pred({ closest: T0 + 190_000, entry: T0 + 180_000, minSep: 0.42 }), HOME, 'Lua', SETTINGS, T0 + 90_000);
ok(log.record([drift]) === 0, 'P2 mesmo avião 90 s depois, com a hora prevista a derivar → NÃO é passagem nova');
ok(log.load().length === 2, `P2 continua com ${log.load().length} linhas (esperado 2)`);
const sol = entryFrom(pred(), HOME, 'Sol', SETTINGS, T0);
ok(log.record([sol]) === 1, 'P2 mesmo avião, outro alvo → passagem nova');
ok(log.load().length === 3, `P2 total ${log.load().length} (esperado 3)`);

// Afinação ANTES do acontecimento: actualiza a linha no lugar (mantém o id, credita o
// retrato ao instante novo, para o `fixAgeS` continuar coerente com o fixo guardado).
const lento = plane({ icao24: '4caf02', callsign: 'TAP1' });
const primeiro = entryFrom(pred({ plane: lento, minSep: 0.9, entry: T0 + 170_000, closest: T0 + 180_000 }), HOME, 'Lua', SETTINGS, T0 + 10_000);
ok(log.record([primeiro]) === 1, 'P2 outro avião entra (passagem ainda no futuro)');
const antes = log.load().find((x) => x.icao24 === '4caf02')!;
const melhor = entryFrom(pred({ plane: lento, minSep: 0.2, entry: T0 + 150_000, closest: T0 + 160_000 }), HOME, 'Lua', SETTINGS, T0 + 120_000);
ok(log.record([melhor]) === 0, 'P2 estimativa afinal melhor (antes do acontecimento) → não cria linha');
const depois = log.load().find((x) => x.icao24 === '4caf02')!;
ok(depois.minSep === 0.2 && depois.entry === T0 + 150_000, 'P2 a linha passa a mostrar a estimativa nova');
ok(depois.id === antes.id, 'P2 mantém o id (a resposta continua a valer)');
ok(depois.createdAt === T0 + 120_000, 'P2 credita o retrato ao instante em que foi afinado (fixAgeS coerente)');
// Depois do acontecimento CONGELA: a linha não pode ser reescrita com a reapreciação de um
// avião que já seguiu o seu caminho (foi isso que apareceu no export de 28/12: uma linha a
// dizer 3,54° porque tinha sido reescrita 34 s depois da hora prevista).
const depoisDoEvento = entryFrom(pred({ plane: lento, minSep: 4.2, entry: null, closest: T0 + 205_000 }), HOME, 'Lua', SETTINGS, T0 + 200_000);
ok(log.record([depoisDoEvento]) === 0, 'P2 reavaliação depois do acontecimento → não cria linha');
const congelada = log.load().find((x) => x.icao24 === '4caf02')!;
ok(congelada.minSep === 0.2 && congelada.entry === T0 + 150_000, 'P2 e mantém o que tinha dito ANTES do acontecimento');
ok(log.load().length === 4, `P2 sem linhas a mais (${log.load().length})`);

// Passado muito tempo (fora da janela) o mesmo avião é outra passagem.
const tarde = entryFrom(pred({ closest: T0 + 40 * 60_000 }), HOME, 'Lua', SETTINGS, T0 + 40 * 60_000);
ok(log.record([tarde]) === 1, 'P2 mesma aeronave 40 min depois → passagem nova');

// ── P3: resposta ─────────────────────────────────────────────────────────────
const antesDeResponder = log.load().find((x) => x.id === e1.id)!;
const answered = log.answer(e1.id, 'vi', T0 + 60_000);
const back1 = answered.find((x) => x.id === e1.id)!;
ok(back1.outcome === 'vi' && back1.answeredAt === T0 + 60_000, 'P3 guarda resultado e instante');
ok(
  back1.fix.lat === antesDeResponder.fix.lat && back1.closest === antesDeResponder.closest && back1.minSep === antesDeResponder.minSep,
  'P3 resposta não altera a previsão',
);
log.answer(e1.id, 'nao-olhei', T0 + 70_000);
ok(log.load().find((x) => x.id === e1.id)!.outcome === 'nao-olhei', 'P3 pode corrigir a resposta');

// ── P4: tecto ────────────────────────────────────────────────────────────────
const big = createPredLog(memoryKV());
// Um avião diferente por linha: a mesma aeronave, registada de 2 em 2 minutos, seria (bem)
// uma só passagem — o tecto tem de ser testado com passagens distintas.
for (let i = 0; i < MAX_ENTRIES + 25; i++) {
  big.record([entryFrom(
    pred({ plane: plane({ icao24: `a${i}`, callsign: `VOO${i}` }), closest: T0 + i * 120_000, entry: T0 + i * 120_000 }),
    HOME, 'Lua', SETTINGS, T0 + i * 1000,
  )]);
}
const kept = big.load();
ok(kept.length === MAX_ENTRIES, `P4 tecto ${kept.length} = ${MAX_ENTRIES}`);
ok(kept[0].createdAt === T0 + (MAX_ENTRIES + 24) * 1000, 'P4 ficam as mais recentes');
ok(kept.every((x) => Number.isFinite(x.fix.posTime)), 'P4 nenhuma linha corrompida com o corte');

// ── P5: ficheiros ────────────────────────────────────────────────────────────
const list = log.load();
const csv = predLogCsv(list);
const lines = csv.trim().split('\n');
ok(lines.length === list.length + 1, `P5 CSV com cabeçalho + ${list.length} linhas`);
ok(lines[0].startsWith('id;resultado;passou;respondido_em;voo;icao24;alvo;'), 'P5 cabeçalho PT com ; (Excel)');
ok(lines[0].split(';').length === lines[1].split(';').length, 'P5 todas as linhas com o mesmo nº de colunas');
ok(csv.includes('"EWG1KG"'), 'P5 callsign entre aspas');

const json = predLogJson(list);
const parsedJson = JSON.parse(json);
ok(parsedJson.kind === 'predlog' && parsedJson.entries.length === list.length, 'P5 JSON com kind e entries');
const kv2 = memoryKV();
const imported = parsePredLog(json, kv2);
ok(imported === list.length, `P5 importação ${imported} linhas para um dispositivo novo`);
ok(createPredLog(kv2).load().every((x) => x.fix.lat === 38.847 && x.outcome === x.outcome), 'P5 fixo sobrevive à ida-e-volta');
ok(parsePredLog(json, kv2) === 0, 'P5 reimportar o mesmo ficheiro não duplica');
let threw = false;
try { parsePredLog('{"nada":1}', memoryKV()); } catch { threw = true; }
ok(threw, 'P5 ficheiro inválido é rejeitado');

// ── P6: filtro do que interessa ──────────────────────────────────────────────
ok(isInteresting(pred()), 'P6 entra no disco → interessa');
ok(isInteresting(pred({ entry: null, minSep: 0.3, radiusDeg: 0.281 })), 'P6 rasante dentro do disco+orla → interessa');
ok(isInteresting(pred({ entry: null, minSep: 5, radiusDeg: 0.281 })), 'P6 a 5° do centro → interessa (rasante à vista)');
ok(isInteresting(pred({ entry: null, minSep: 7.9, radiusDeg: 0.281 })), 'P6 a 7,9° do centro → interessa (limite de 8°, era 15°)');
ok(!isInteresting(pred({ entry: null, minSep: 8.1, radiusDeg: 0.281 })), 'P6 a 8,1° do centro → não interessa');
ok(!isInteresting(pred({ entry: null, minSep: 12, radiusDeg: 0.281 })), 'P6 a 12° do centro → deixou de interessar (entrava com o limite antigo de 15°)');
ok(!isInteresting(pred({
  entry: null, minSep: 114, radiusDeg: 0.281, plane: plane({ altM: 300, velocity: 80 }),
  alternatives: [{ t: T0, lat: 39, lon: -9, distKm: 12, brg: 40, band: null }],
})), 'P6 a 114° do disco a levantar do aeroporto, com local alternativo → NÃO interessa');
ok(isNearDisc(pred()), 'P6 `isNearDisc` concorda com `isInteresting` quando cruza');

// ── P9: "não cruzou" + por onde passou ───────────────────────────────────────
// "Não vi" misturava duas coisas: o avião não cruzou (a previsão estava certa) e ninguém o
// viu. O desvio COM SINAL é o que diz se o modelo está alto ou baixo.
const log9 = createPredLog(memoryKV());
const pass = entryFrom(pred({ minSep: 3.54, dUp: -3.5, dRight: 0.6 }), HOME, 'Lua', SETTINGS, T0);
log9.record([pass]);
const lido = log9.load()[0];
ok(lido.dUp === -3.5 && lido.dRight === 0.6, 'P9 o desvio com sinal é guardado (abaixo = dUp negativo)');
ok(OUTCOMES.map((o) => o.id).join(',') === 'vi,nao-cruzou,nao-olhei', 'P9 três respostas: cruzou / não cruzou / não olhei');
log9.answer(lido.id, 'nao-cruzou');
ok(log9.load()[0].outcome === 'nao-cruzou' && log9.load()[0].miss === null, 'P9 "não cruzou" grava a resposta');
log9.setMiss(lido.id, 'abaixo');
ok(log9.load()[0].miss === 'abaixo', 'P9 "abaixo" grava a direção');
log9.answer(lido.id, 'vi');
ok(log9.load()[0].miss === null, 'P9 mudar para "cruzou" limpa a direção (deixa de fazer sentido)');
log9.answer(lido.id, 'nao-cruzou');
log9.setMiss(lido.id, 'direita');
ok(log9.load()[0].outcome === 'nao-cruzou' && log9.load()[0].miss === 'direita', 'P9 pode corrigir a direção');
const csv9 = predLogCsv(log9.load()).trim().split('\n');
ok(csv9[0].includes('passou') && csv9[0].includes('desvio_alt_deg'), 'P9 CSV tem a direção e o desvio com sinal');
ok(csv9[1].includes(';nao-cruzou;direita;'), 'P9 CSV escreve resultado e direção');
// "No sítio previsto" — a resposta que confirma o modelo e que faltava: com as quatro antigas
// o utilizador não tinha como dizer "estava certo", e o painel só servia para reportar erros.
ok(MISSES.map((m) => m.id).join(',') === 'certo,acima,abaixo,esquerda,direita', 'P9 cinco respostas, com "no sítio previsto" à frente');
ok(MISSES.every((m) => m.label.trim().length > 3), 'P9 todas as respostas têm rótulo legível');
ok(MISSES[0].label === 'No sítio previsto' && MISSES[1].label === 'Mais acima', 'P9 rótulos dizem "mais" (relativo à previsão, não ao disco)');
log9.setMiss(lido.id, 'certo');
ok(log9.load()[0].miss === 'certo', 'P9 "no sítio previsto" também é gravado e exportado');
ok(predLogCsv(log9.load()).split('\n')[1].includes(';nao-cruzou;certo;'), 'P9 CSV aceita a resposta "certo"');
log9.setMiss(lido.id, 'direita');
// Compatibilidade: o export antigo traz `nao-vi`, que passa a `nao-cruzou` ao ler.
const velho = JSON.parse(predLogJson(log9.load()));
velho.entries[0].outcome = 'nao-vi';
delete velho.entries[0].miss;
delete velho.entries[0].dUp;
delete velho.entries[0].dRight;
const kv9 = memoryKV();
kv9.set('transitos.predlog.v1', JSON.stringify(velho));
const migrado = createPredLog(kv9).load()[0];
ok(migrado.outcome === 'nao-cruzou', 'P9 export antigo com "nao-vi" é lido como "não cruzou"');
ok(migrado.miss === null && migrado.dUp === null, 'P9 linhas antigas sem direção e sem desvio → null (não se inventa)');

// ── P8: só se regista quando a passagem está à porta ─────────────────────────
// Um avião a 10 min ainda anda dezenas de segundos a cada fixo — e pode aterrar (ou ser
// vetorado) pelo caminho. Registar nessa altura enchia o painel de perguntas sobre voos que
// nunca chegavam a passar.
const T = T0 + 0; // instante do registo
ok(RECORD_LEAD_S === 180, 'P8 antecedência de 3 min');
ok(shouldRecord(pred({ entry: T + 480_000, closest: T + 500_000 }), T) === false, 'P8 a 8 min de distância → não se regista');
ok(shouldRecord(pred({ entry: T + 120_000, closest: T + 130_000 }), T) === true, 'P8 a 2 min → regista-se');
ok(shouldRecord(pred({ entry: null, closest: T + 60_000 }), T) === true, 'P8 rasante sem entrada, a 1 min → regista-se');
ok(shouldRecord(pred({ entry: null, closest: T - 30_000 }), T) === true, 'P8 já passou há 30 s → regista-se (ainda se pode responder)');
ok(shouldRecord(pred({ entry: null, closest: T + 40_000, minSep: 40 }), T) === false, 'P8 perto no tempo mas longe do disco → não se regista');

// ── P7: uma passagem = um alarme ─────────────────────────────────────────────
// A chave levava o minuto do instante de entrada; cada afinação que mudasse de minuto
// disparava som, voz e notificação outra vez para o mesmo avião.
const k1 = aircraftAlarmKey('4caf00', 'Lua');
ok(k1 === aircraftAlarmKey('4caf00', 'Lua'), 'P7 a mesma passagem dá sempre a mesma chave');
ok(k1 === aircraftAlarmKey('4caf00', 'Lua') && k1 !== aircraftAlarmKey('4caf00', 'Sol'), 'P7 a chave muda com o alvo');
ok(k1 !== aircraftAlarmKey('4caf01', 'Lua'), 'P7 a chave muda com o avião');
ok(!/\d{6,}/.test(k1), 'P7 a chave já não leva o instante (era isso que a fazia mudar a cada minuto)');

// ── C1/C2/C3: modo calibração ────────────────────────────────────────────────
let clock = T0;
const cal = createCalib(calibKV(), () => clock);
ok(!cal.state().active, 'C1 começa desligado');
cal.start(10);
ok(cal.state().active && cal.state().minutes === 10, 'C1 arranca com a janela pedida');
const planes = [
  plane({ icao24: 'a1', posTime: (T0 + 10_000) / 1000 }),
  plane({ icao24: 'a2', callsign: 'TAP1', posTime: (T0 + 10_000) / 1000 }),
];
ok(cal.add(planes, T0 + 10_000) === 2, 'C1 grava os dois fixos');
ok(cal.add(planes, T0 + 12_000) === 0, 'C1 repetição do mesmo fixo não duplica');
ok(cal.add([plane({ icao24: 'a1', posTime: (T0 + 20_000) / 1000 })], T0 + 20_000) === 1, 'C1 fixo novo do mesmo avião entra');
clock = T0 + 10_000; // 10 s depois de arrancar
const st = cal.state();
ok(st.rows === 3 && st.remainingMs === 590_000, `C1 ${st.rows} fixos, faltam ${Math.round(st.remainingMs / 1000)} s`);

clock = T0 + 10 * 60_000 + 1; // passou a janela
ok(!cal.state().active, 'C2 janela fechada desliga-se sozinha');
ok(cal.add([plane({ icao24: 'a3' })], clock) === 0, 'C2 depois de fechar não grava nada');

const cal2 = createCalib(calibKV(), () => T0);
cal2.start(10);
const many = Array.from({ length: MAX_ROWS + 50 }, (_, i) => plane({ icao24: `x${i}`, posTime: (T0 + i) / 1000 }));
cal2.add(many, T0 + 5_000);
ok(cal2.rows().length === MAX_ROWS, `C3 tecto de linhas ${cal2.rows().length} = ${MAX_ROWS}`);

// ── C4: integração com o harness (o export é lido tal e qual) ────────────────
const cal3 = createCalib(calibKV(), () => T0);
cal3.start(10);
// 2 aviões a voar para NE a 205 m/s, 8 fixos cada a 10 s (o regime que queremos medir)
const RAD = Math.PI / 180;
for (let i = 0; i < 8; i++) {
  const t = (T0 + i * 10_000) / 1000;
  const rows = ['a1', 'a2'].map((icao, j) => {
    const dist = 20_000 + 205 * (i * 10) + j * 4000; // metros ao longo do rumo
    const lat = HOME.lat + (dist * Math.cos(39 * RAD)) / 111_132;
    const lon = HOME.lon + (dist * Math.sin(39 * RAD)) / (111_320 * Math.cos(HOME.lat * RAD));
    return plane({ icao24: icao, callsign: j ? 'TAP1' : 'EWG1KG', posTime: t, lat, lon, track: 39 });
  });
  cal3.add(rows, t * 1000);
}
const fixture = '/tmp/calib-fixture.json';
fs.writeFileSync(fixture, calibJson(cal3.rows(), new Date(T0)));
let out = '';
try {
  out = execFileSync('npx', ['tsx', 'verify/calibBacktest.ts', fixture, '--obs', '38.7535,-8.9565,60'], { encoding: 'utf8' });
} catch (e) {
  out = String((e as { stdout?: string }).stdout ?? e);
}
ok(out.includes('base de dados (segundos)'), 'C4 harness reconhece o export como segundos (não minuto)');
const pares = /Pares:\s*(\d+)/.exec(out);
ok(!!pares && Number(pares[1]) >= 12, `C4 pares: ${pares?.[1] ?? '0'} (esperado 14 = 2 aviões × 7)`);
const dt = /Δt mediana\s*([\d.]+)\s*s/.exec(out);
ok(!!dt && Math.abs(Number(dt[1]) - 10) < 0.5, `C4 Δt mediana ${dt?.[1] ?? '?'} s ≈ 10 s (regime 10–60 s)`);

const csvCal = calibCsv(cal3.rows());
const headCal = csvCal.split('\n')[0];
ok(headCal === 'icao24,callsign,seen_at,latitude,longitude,altitude_m,track,speed', 'C4 CSV com as colunas do export do Neon');
fs.writeFileSync('/tmp/calib-fixture.csv', csvCal);
let outCsv = '';
try {
  outCsv = execFileSync('npx', ['tsx', 'verify/calibBacktest.ts', '/tmp/calib-fixture.csv'], { encoding: 'utf8' });
} catch (e) {
  outCsv = String((e as { stdout?: string }).stdout ?? e);
}
ok(/Pares:\s*(\d+)/.test(outCsv), 'C4 o CSV também é lido pelo harness');

// ── evento de UI ────────────────────────────────────────────────────────────
let fired = 0;
const handler = () => { fired++; };
if (typeof window !== 'undefined') {
  window.addEventListener(PREDLOG_EVENT, handler);
  createPredLog(memoryKV()).record([e1]);
  window.removeEventListener(PREDLOG_EVENT, handler);
  ok(fired === 1, 'UI é avisada quando o registo muda');
} else {
  console.log('SKIP  evento de UI (sem DOM neste ambiente)');
}

console.log(fail === 0 ? '\nTODAS AS VERIFICAÇÕES OK' : `\n${fail} FALHAS`);
process.exit(fail === 0 ? 0 : 1);
