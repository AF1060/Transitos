/**
 * Verificações das correções de timing/altitude (auditoria — PR A):
 * S1  planeAt com dt < 0 em curva → reto (clamp onArc), não espiral de 360°;
 * S2  errorModel: errS físico (errM / velocidade) e dtS negativo clampado a 0;
 * S3  cruzamento rápido (< 50 ms) → entry/exit reais com duração > 0 (fallback
 *     de bissecção a partir do mínimo, em vez da grelha de 50 ms falhar em silêncio).
 * Correr: npx tsx verify/timingCheck.ts
 */
import { errorModel, planeAt, predict, Plane } from '../src/lib/aircraft';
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
ok(eMan.errS > 5 && eMan.errS < 9, `S2 errS manobra+55 s: ${eMan.errS.toFixed(2)} s (antigo dava ±1 s; esperado ~7)`);
const e0 = errorModel(0, 250, 10, 0, false);
const eNeg = errorModel(-5, 250, 10, 0, false);
ok(Math.abs(e0.errS - eNeg.errS) < 1e-9, `S2 dtS negativo clampado: ${eNeg.errS.toFixed(3)} s === ${e0.errS.toFixed(3)} s`);
ok(e0.errS > 0.3 && e0.errS < 1, `S2 errS reto base: ${e0.errS.toFixed(3)} s (esperado ~0,54)`);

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

console.log(fail === 0 ? '\nTODAS AS VERIFICAÇÕES OK' : `\n${fail} FALHAS`);
process.exit(fail === 0 ? 0 : 1);
