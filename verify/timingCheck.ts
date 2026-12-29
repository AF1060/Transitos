/**
 * Verificações das correções de timing/altitude (auditoria — PR A):
 * S1  planeAt com dt < 0 em curva → reto (clamp onArc), não espiral de 360°;
 * S2  errorModel: errS físico (errM / velocidade) e dtS negativo clampado a 0;
 * S3  cruzamento rápido (< 50 ms) → entry/exit reais com duração > 0 (fallback
 *     de bissecção a partir do mínimo, em vez da grelha de 50 ms falhar em silêncio);
 * S4  tiltByEl (rotação exata);
 * S5  alargamento do errorModel de 2026-12-29 (opção A): piso 75 / k 0,35 / growth 5 e 30 —
 *     a tabela antes→depois a 10 s, 60 s e 120 s e a direção das mudanças.
 * Correr: npx tsx verify/timingCheck.ts
 */
import { errorModel, planeAt, predict, Plane, ERR_FLOOR_M, ERR_SPEED_K, ERR_GROWTH_MPS, ERR_GROWTH_MANEUVER_MPS } from '../src/lib/aircraft';
import { bodyTopo } from '../src/lib/astro';
import { DEG, norm, haversineKm, bearingDeg, obsHeightKm } from '../src/lib/geo';

let fail = 0;
const ok = (cond: boolean, msg: string) => {
  console.log(`${cond ? 'OK   ' : 'FALHA'} ${msg}`);
  if (!cond) fail++;
};

// ── S1: dt < 0 com turn ────────────────────────────────────────────────────────
// Com clamp, onArc = 0 → deslocação RETA para trás:250 m/s ×10 s =2,5 km na direção
// oposta ao rumo (track90 → bearing270). Sem clamp, onArc = −10 s → espiral de ~40°.
const t0 = Date.UTC(2026, 5, 21, 12, 0, 0);
const home = { lat: 38.7223, lon: -9.1393, alt: 100 };
const pTurn: Plane = {
  icao24: 't1', callsign: 'TURN1', typeCode: 'A320', posTime: t0 / 1000,
  lat: home.lat, lon: home.lon, altM: 10000, velocity: 250, track: 90, vrate: 0,
  turn: 4, maneuvering: false,
};
const back = planeAt(pTurn, t0 - 10_000);
const d = haversineKm(pTurn, back);
const brg = bearingDeg(pTurn, back);
ok(Math.abs(d - 2.5) < 0.02, `S1 dt<0 em curva: distância ${d.toFixed(3)} km (esperado 2,500)`);
ok(Math.abs(brg - 270) < 1, `S1 direção reta para trás: bearing ${brg.toFixed(1)}° (esperado 270°)`);

// ── S2: errS físico + dtS clampado ─────────────────────────────────────────────
const eMan = errorModel(0, 250, 10, 55, true);
ok(eMan.errS > 5 && eMan.errS < 9, `S2 errS manobra+55 s: ${eMan.errS.toFixed(2)} s (antigo dava ±1 s; esperado 7,25)`);
const e0 = errorModel(0, 250, 10, 0, false);
const eNeg = errorModel(-5, 250, 10, 0, false);
ok(Math.abs(e0.errS - eNeg.errS) < 1e-9, `S2 dtS negativo clampado: ${eNeg.errS.toFixed(3)} s === ${e0.errS.toFixed(3)} s`);
ok(e0.errS > 0.3 && e0.errS < 1, `S2 errS reto base: ${e0.errS.toFixed(3)} s (esperado 0,65)`);

// ── S3: cruzamento rápido (grelha de 50 ms falhava) ───────────────────────────
// Avião a1,5 km na linha de vista do Sol, rumo perpendicular a250 m/s → disco solar
// (0,53°) atravessado em ~56 ms. Sem o fallback, entry/exit ficavam null ou = closest
// (duração0) mesmo com confiança alta.
const tFast = Date.UTC(2026, 5, 21, 12, 0, 0);
const bFast = bodyTopo('Sol', new Date(tFast), home);
const u = norm(bFast.enu);
const rangeKm = 1.5;
const pEnu = [u[0] * rangeKm, u[1] * rangeKm, u[2] * rangeKm];
const latF = home.lat + pEnu[1] / 111.1;
const lonF = home.lon + pEnu[0] / (111.1 * Math.cos(home.lat * DEG));
// O ENU é relativo ao observador (obsEcef inclui home.alt + geoide) — a altitude
// elipsoidal do avião tem de somar essa altura base, senão fica ~1,9° abaixo da LOS.
const altM = obsHeightKm(home) * 1000 + pEnu[2] * 1000;
const pFast: Plane = {
  icao24: 'fast01', callsign: 'FAST1', typeCode: 'A320', posTime: tFast / 1000,
  lat: latF, lon: lonF, altM, velocity: 250, track: 90, vrate: 0,
  maneuvering: false,
};
const pred = predict(pFast, home, 'Sol', tFast - 10_000, 30, 0.8, 60);
ok(pred !== null, 'S3 prevê o cruzamento rápido');
if (pred) {
  ok(pred.entry !== null, `S3 entry existe: ${pred.entry}`);
  ok(pred.inDiscS > 0.005 && pred.inDiscS < 1, `S3 duração real: ${pred.inDiscS.toFixed(3)} s (grelha daria 0 ou null)`);
  ok(pred.minSep <= pred.radiusDeg, `S3 minSep ${pred.minSep.toFixed(4)}° ≤ r ${pred.radiusDeg.toFixed(4)}°`);
  if (pred.entry !== null) {
    ok(pred.entry <= pred.closest, `S3 entry (${pred.entry}) ≤ closest (${pred.closest})`);
  }
}

// ── S4: tiltByEl — rotação exata, não w + δ·up ────────────────────────────────
// A45°, a versão antiga aplicava δ·cos(45°) = 0,707·δ (faltava 1/cos(el)).
import { tiltByEl } from '../src/lib/offset';
const w4 = norm([0, Math.cos(45 * DEG), Math.sin(45 * DEG)]); // el = 45°, para sul
const up4 = norm([0, 0, 1]);
const w4b = tiltByEl(w4, up4, 0.01 * DEG);
const dEl = (Math.asin(w4b[2]) - Math.asin(w4[2])) / DEG;
ok(Math.abs(dEl - 0.01) < 1e-6, `S4 tiltByEl el45°: Δ=${dEl.toFixed(6)}° (esperado 0,010000; w+δ·up daria 0,007071)`);

// ── S5: alargamento do modelo (2026-12-29, opção A afinada pelo backtest) ─────
// A320 a 25 km, v = 230 m/s, fixo de 10 s. O "antes" fica escrito à mão para que a comparação
// não dependa do código que está a ser testado.
const antes = (dt: number) => (Math.atan2((60 + 230 * 0.3 + 3 * (10 + dt)) / 1000, 25) * 180) / Math.PI;
const depois = (dt: number) => errorModel(dt, 230, 25, 10, false).errDeg;
const tab = [10, 60, 120].map((dt) => ({ dt, a: antes(dt), d: depois(dt), r: depois(dt) / antes(dt) }));
tab.forEach(({ dt, a, d, r }) =>
  console.log(`     ${String(dt).padStart(3)} s: ${a.toFixed(2)}° → ${d.toFixed(2)}°  (×${r.toFixed(2)})`));
ok(Math.abs(tab[0].d - 0.548) < 0.01 && Math.abs(tab[0].r - 1.26) < 0.02, 'S5 a 10 s: 0,43° → 0,55° (×1,26)');
ok(Math.abs(tab[1].d - 1.464) < 0.01 && Math.abs(tab[1].r - 1.88) < 0.02, 'S5 a 60 s: 0,78° → 1,46° (×1,88)');
ok(Math.abs(tab[2].d - 2.563) < 0.01 && Math.abs(tab[2].r - 2.15) < 0.02, 'S5 a 120 s: 1,19° → 2,56° (×2,15)');
ok(tab[0].r < tab[1].r && tab[1].r < tab[2].r, 'S5 o alargamento cresce com o horizonte (a 90–120 s é que faltava confiança)');
ok(ERR_FLOOR_M === 45 && ERR_SPEED_K === 0.15 && ERR_GROWTH_MPS === 8 && ERR_GROWTH_MANEUVER_MPS === 30,
  'S5 constantes: piso 45 m · k 0,15 · growth 8 (recto) e 30 (manobra)');
ok(errorModel(60, 230, 25, 10, true).errDeg > errorModel(60, 230, 25, 10, false).errDeg * 2,
  'S5 manobra continua muito mais incerta que o recto (> 2×)');
ok(errorModel(60, 230, 25, 30, false).errDeg > errorModel(60, 230, 25, 0, false).errDeg,
  'S5 fixo mais velho → mais incerteza');
ok(errorModel(60, 230, 10, 10, false).errDeg > errorModel(60, 230, 25, 10, false).errDeg,
  'S5 mais perto → mais incerteza em graus (mesma incerteza em metros, menos distância)');

// ── S6: os alarmes não dependem da largura da banda ──────────────────────────
// Invariante em que o `AlarmOverlay` se apoia: cruzamento nominal ⇒ nunca "baixa".
// (sep ≤ r ⇒ sep ≤ r + err.) Se isto deixar de valer, os alarmes silenciam-se.
{
  const t6 = Date.UTC(2026, 5, 21, 12, 0, 0);
  const home6 = { lat: 38.7223, lon: -9.1393, alt: 100 };
  const b6 = bodyTopo('Sol', new Date(t6), home6);
  // Avião a 25 km na linha de vista do Sol, rumo perpendicular → cruza o disco no centro.
  const u6 = norm(b6.enu);
  const R6 = 25;
  const px = u6[0] * R6, py = u6[1] * R6, pz = u6[2] * R6;
  const p6: Plane = {
    icao24: 'cross1', callsign: 'CROSS1', typeCode: 'A320', posTime: t6 / 1000,
    lat: home6.lat + (py - 0) / 111.1, lon: home6.lon + px / (111.1 * Math.cos(home6.lat * DEG)),
    altM: obsHeightKm(home6) * 1000 + pz * 1000, velocity: 230, track: 0, vrate: 0,
    maneuvering: false,
  };
  const pred6 = predict(p6, home6, 'Sol', t6, 30, 0.8, 60);
  ok(pred6 !== null && pred6.entry !== null, 'S6 avião a 25 km na linha de vista → cruzamento nominal previsto');
  if (pred6) {
    ok(pred6.confidence !== 'baixa', `S6 e a confiança nunca é "baixa" quando há cruzamento (${pred6.confidence})`);
    // Fixo fresco e passagem iminente → banda pequena; o que importa é ser finita e plausível.
    ok(pred6.errDeg > 0.05 && pred6.errDeg < 1, `S6 banda a 25 km (fixo fresco): ${pred6.errDeg.toFixed(2)}°`);
  }
}

console.log(fail === 0 ? '\nTODAS AS VERIFICAÇÕES OK' : `\n${fail} FALHAS`);
process.exit(fail === 0 ? 0 : 1);
