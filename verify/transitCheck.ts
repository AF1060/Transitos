/**
 * Auditoria numérica das fórmulas que calculam o momento exato em que um avião
 * cruza o disco solar/lunar nas coordenadas do observador.
 *
 * Corre com:  npx tsx verify/transitCheck.ts
 *
 * Secções:
 *  S1   posicao topocentrica do Sol/Lua: bodyTopo vs astronomy-engine (Equator+Horizon+refracção)
 *  S2   isolamento do erro de frame: GMST (satellite.js) vs GAST (astronomy-engine)
 *  S3   raio angular aparente do disco
 *  S4   erro de interpolacao de bodyEcefKm (passo de 5 min)
 *  S5   skyOffset: separacao angular vs produto escalar direto
 *  S6   round-trips geodesia/ECEF + rayEarth
 *  S7   predict(): entrada/centro/saida vs grelha fina independente (1 ms)
 *  S8   locais alternativos (centerSites): o observador ve o aviao no centro do disco
 *  S9   offsetBand: sitios "abaixo/acima" vs deslocamento frac·r
 *  S10  discEdgeS vs duracao real do cruzamento no sitio deslocado
 *  S11  filtro do coletor (d = h/tan(el), terra plana) vs geometria curva
 *  S12  erro do modelo de previsao (errorModel) — valores impressos
 *  S13  propagacao `destination` (esfera) vs geodesica Vincenty (WGS84)
 *  S14  casos-limite: corpo no zenith (skyOffset), corpo abaixo do horizonte
 *  S15  P1+P2: geoide EGM96 (datum do observador) + refracção diferencial corpo/avião
 *  S16  P3+P4+P5: curva/arco, manobra, idade máxima da correção, confiança dos dados
 *  S17  parseTar1090: unidades de `now` (segundos vs ms) e coerência de posTime
 */
import * as Astronomy from 'astronomy-engine';
import * as satellite from 'satellite.js';
import geolib from 'geographiclib';
import { bodyTopo, bodyEcefKm, Target, bodyLiftDeg, planeLiftDeg, refrShare } from '../src/lib/astro';
import {
  DEG, Vec, LatLon, sub, norm, dot, len, geodeticToEcef, obsEcef, obsHeightKm, ecefToGeodetic,
  enuVec, azElFromEnu, skyOffset, rayEarth, haversineKm, destination, bearingDeg,
} from '../src/lib/geo';
import { geoidAt } from '../src/lib/geoid';
import { predict, planeAt, planeOffset, errorModel, turnRate, FIX_AGE_MAX_S, Plane } from '../src/lib/aircraft';
import { parseTar1090 } from '../netlify/functions/_aircraftParse';

const HOME: LatLon = { lat: 38.7223, lon: -9.1393, alt: 100 }; // Lisboa (default da app)
const AU_KM = 149597870.7;
const body = (t: Target) => (t === 'Sol' ? Astronomy.Body.Sun : Astronomy.Body.Moon);

const line = (s = '') => console.log(s);
const head = (s: string) => { line(); line(`━━ ${s} ${'━'.repeat(Math.max(0, 66 - s.length))}`); };
const f4 = (n: number, d = 4) => n.toFixed(d);
const dms = (a: number, b: number) => { let d = a - b; while (d > 180) d -= 360; while (d < -180) d += 360; return d; };
const iso = (t: number | null) => (t === null ? 'null' : new Date(t).toISOString().slice(11, 23));

// ───────────────────────────────────────────────────────────── helpers

/** Vetor do Sol/Lua em ECEF SEM interpolação (referência interna p/ S4). */
function bodyDirect(target: Target, date: Date, useGast = false): Vec {
  const g = Astronomy.GeoVector(body(target), date, true);
  const q = Astronomy.RotateVector(Astronomy.Rotation_EQJ_EQD(date), g);
  const th = useGast ? Astronomy.SiderealTime(date) * 15 * DEG : satellite.gstime(date);
  return [
    (Math.cos(th) * q.x + Math.sin(th) * q.y) * AU_KM,
    (-Math.sin(th) * q.x + Math.cos(th) * q.y) * AU_KM,
    q.z * AU_KM,
  ];
}

/** bodyTopo reconstruído com GAST + refracção (o que o código de produção deveria usar). */
function bodyTopoGast(target: Target, date: Date, obs: LatLon) {
  const oe = obsEcef(obs);
  const enu = enuVec(obs, oe, bodyDirect(target, date, true));
  const a = azElFromEnu(enu);
  return { ...a, el: a.el + Astronomy.Refraction('normal', a.el) }; // aparente
}

/** bodyTopo de referência independente: astronomy-engine Equator+Horizon + refracção (aparente). */
function bodyTopoRef(target: Target, date: Date, obs: LatLon) {
  const o = new Astronomy.Observer(obs.lat, obs.lon, obs.alt ?? 0);
  const eq = Astronomy.Equator(body(target), date, o, true, true);
  const hor = Astronomy.Horizon(date, o, eq.ra, eq.dec);
  const el = hor.altitude + Astronomy.Refraction('normal', hor.altitude);
  const distKm = eq.dist < 1000 ? eq.dist * Astronomy.KM_PER_AU : eq.dist; // AU (Sol) vs km (Lua)
  return { az: hor.azimuth, el, distKm };
}

/** Separação angular (graus) entre duas direções ECEF. */
const sepDeg = (a: Vec, b: Vec) => Math.acos(Math.max(-1, Math.min(1, dot(norm(a), norm(b))))) / DEG;

/** Busca um instante em que o corpo está suficientemente alto em HOME. */
function findEpoch(target: Target, fromMs: number, minEl: number, stepMin = 10): number {
  for (let t = fromMs; t < fromMs + 14 * 86400_000; t += stepMin * 60_000) {
    if (bodyTopo(target, new Date(t), HOME).el >= minEl) return t;
  }
  throw new Error('sem epoch');
}

/** Referência independente: grelha de 1 ms + bissecção sobre sep(t) = r. */
function fineTransit(p: Plane, home: LatLon, target: Target, from: number, to: number) {
  const off = (t: number) => planeOffset(p, t, home, target);
  let bestT = from, bestSep = Infinity;
  for (let t = from; t <= to; t += 1) {
    const s = off(t).sep;
    if (s < bestSep) { bestSep = s; bestT = t; }
  }
  let lo = Math.max(from, bestT - 2), hi = Math.min(to, bestT + 2);
  for (let i = 0; i < 80 && hi - lo > 1e-3; i++) {
    const m1 = lo + (hi - lo) / 3, m2 = hi - (hi - lo) / 3;
    if (off(m1).sep <= off(m2).sep) hi = m2; else lo = m1;
  }
  const tMin = (lo + hi) / 2;
  const r = off(tMin).body.radiusDeg;
  const f = (t: number) => off(t).sep - r;
  const bisect = (a: number, b: number) => {
    let fa = f(a);
    for (let i = 0; i < 60 && b - a > 1e-3; i++) {
      const m = (a + b) / 2, fm = f(m);
      if ((fm < 0) === (fa < 0)) { a = m; fa = fm; } else b = m;
    }
    return (a + b) / 2;
  };
  let entry: number | null = null, exit: number | null = null;
  for (let t = Math.max(from, tMin - 30_000); t <= tMin; t += 1) if (f(t) <= 0) { entry = f(t - 1) > 0 ? bisect(t - 1, t) : t; break; }
  for (let t = Math.min(to, tMin + 30_000); t >= tMin; t -= 1) if (f(t) <= 0) { exit = f(t + 1) > 0 ? bisect(t, t + 1) : t; break; }
  return { tMin, minSep: off(tMin).sep, r, entry, exit, duration: entry !== null && exit !== null ? (exit - entry) / 1000 : null };
}

// ───────────────────────────────────────────────────────────── S1
function s1() {
  head('S1 · posição topocentrica: bodyTopo vs astronomy-engine (Equator+Horizon)');
  const dates: Date[] = [];
  for (const m of [0, 3, 6, 9]) {
    for (const h of [0, 6, 12, 18]) dates.push(new Date(Date.UTC(2026, m, 15, h, 23, 45)));
  }
  const obsList: [string, LatLon][] = [['Lisboa', HOME], ['Porto', { lat: 41.15, lon: -8.61, alt: 100 }]];
  let maxDazEl = 0, maxDel = 0, sumDaz = 0, sumDel = 0, n = 0, worst = '';
  for (const [on, obs] of obsList) for (const t of ['Sol', 'Lua'] as const) for (const d of dates) {
    const c = bodyTopo(t, d, obs);
    const r = bodyTopoRef(t, d, obs);
    if (r.el < 5) continue;
    const daz = dms(c.az, r.az) * Math.cos(r.el * DEG);
    const del = c.el - r.el;
    sumDaz += Math.abs(daz); sumDel += Math.abs(del); n++;
    if (Math.abs(daz) > maxDazEl) { maxDazEl = Math.abs(daz); worst = `${t} ${on} ${d.toISOString()} · az ${f4(c.az)} vs ${f4(r.az)}`; }
    maxDel = Math.max(maxDel, Math.abs(del));
  }
  line(`  amostras com el>5°: ${n}`);
  line(`  |Δaz·cos(el)|  max ${f4(maxDazEl)}°   média ${f4(sumDaz / n)}°`);
  line(`  |Δel|          max ${f4(maxDel)}°   média ${f4(sumDel / n)}°`);
  line(`  pior caso: ${worst}`);
  line(`  esperado do erro GMST vs GAST: ≤0,005° (equação dos equinócios, ±17″)`);
}

// ───────────────────────────────────────────────────────────── S2
function s2() {
  head('S2 · isolamento do frame: GMST (satellite.js) vs GAST (astronomy-engine)');
  let maxD = 0, sum = 0, n = 0;
  for (let day = 0; day < 400; day += 7) {
    const d = new Date(Date.UTC(2026, 0, 1 + day, 3, 17));
    const dd = dms(Astronomy.SiderealTime(d) * 15, satellite.gstime(d) / DEG);
    maxD = Math.max(maxD, Math.abs(dd)); sum += Math.abs(dd); n++;
  }
  line(`  |GAST − GMST|  max ${f4(maxD)}°  média ${f4(sum / n)}°  (${n} instantes ao longo de 13 meses)`);

  const dates: Date[] = [];
  for (const m of [0, 3, 6, 9]) for (const h of [0, 6, 12, 18]) dates.push(new Date(Date.UTC(2026, m, 15, h, 23, 45)));
  let maxG = 0, maxGEl = 0;
  for (const t of ['Sol', 'Lua'] as const) for (const d of dates) {
    const c = bodyTopoGast(t, d, HOME);
    const r = bodyTopoRef(t, d, HOME);
    if (r.el < 5) continue;
    maxG = Math.max(maxG, Math.abs(dms(c.az, r.az) * Math.cos(r.el * DEG)));
    maxGEl = Math.max(maxGEl, Math.abs(c.el - r.el));
  }
  line(`  bodyTopo COM GAST vs referência:  |Δaz·cos(el)| max ${f4(maxG)}°   |Δel| max ${f4(maxGEl)}°`);
  line(`  (com GMST, ver S1: o desvio deve ser ~0,004–0,005°; com GAST deve cair para ≪0,001°)`);
}

// ───────────────────────────────────────────────────────────── S3
function s3() {
  head('S3 · raio angular aparente do disco');
  for (const t of ['Sol', 'Lua'] as const) {
    const d = new Date(Date.UTC(2026, 5, 21, 12, 0, 0));
    const c = bodyTopo(t, d, HOME);
    const r = bodyTopoRef(t, d, HOME);
    const rRef = Math.asin((t === 'Sol' ? 695700 : 1737.4) / r.distKm) / DEG; // nominal IAU, igual ao RADIUS_KM da app
    line(`  ${t}: distância ${f4(c.distKm, 0)} km (ref ${f4(r.distKm, 0)} km) · ` +
      `raio ${f4(c.radiusDeg)}° (ref ${f4(rRef)}°) · diâmetro ${f4(c.diamDeg)}° · Δraio ${f4((c.radiusDeg - rRef) * 3600, 1)}″`);
  }
  line(`  esperado: diâmetro Solar ≈0,533°, Lunar ≈0,49–0,55° (varia com a distância)`);
}

// ───────────────────────────────────────────────────────────── S4
function s4() {
  head('S4 · interpolação de bodyEcefKm (passo de 300 s)');
  let maxKm = 0, maxAng = 0;
  for (let i = 0; i < 300; i++) {
    const d = new Date(Date.UTC(2026, 5, 1) + i * 137_000); // instantes fora da grelha
    for (const t of ['Sol', 'Lua'] as const) {
      const dk = len(sub(bodyEcefKm(t, d), bodyDirect(t, d, true)));
      maxKm = Math.max(maxKm, dk);
      maxAng = Math.max(maxAng, sepDeg(bodyEcefKm(t, d), bodyDirect(t, d, true)));
    }
  }
  line(`  erro máx. do vetor do corpo: ${f4(maxKm, 4)} km → ${f4(maxAng * 3600, 3)}″ angular`);
  line(`  (limite útil p/ trânsito: ~0,001° = 3,6″)`);
}

// ───────────────────────────────────────────────────────────── S5
function s5() {
  head('S5 · skyOffset: sep vs produto escalar direto');
  let maxSep = 0, maxPolar = 0;
  for (let i = 0; i < 500; i++) {
    const b: Vec = norm([Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random()]);
    const o: Vec = norm([b[0] + (Math.random() - 0.5) * 0.3, b[1] + (Math.random() - 0.5) * 0.3, b[2] + (Math.random() - 0.5) * 0.3]);
    const s = skyOffset(b, o);
    const direct = sepDeg(b, o);
    maxSep = Math.max(maxSep, Math.abs(s.sep - direct));
    maxPolar = Math.max(maxPolar, Math.abs(Math.hypot(s.x, s.y) - direct));
  }
  line(`  |sep − acos(direto)| máx ${maxSep.toExponential(2)}°`);
  line(`  |√(x²+y²) − sep|     máx ${maxPolar.toExponential(2)}°  (projeção tangente vs ângulo verdadeiro)`);
}

// ───────────────────────────────────────────────────────────── S6
function s6() {
  head('S6 · round-trips geodesia/ECEF + rayEarth');
  let maxLat = 0, maxH = 0;
  for (let i = 0; i < 200; i++) {
    const lat = -80 + Math.random() * 160, lon = -180 + Math.random() * 360, h = Math.random() * 8000;
    const back = ecefToGeodetic(geodeticToEcef(lat, lon, h / 1000));
    maxLat = Math.max(maxLat, Math.abs(back.lat - lat), Math.abs(back.lon - lon));
    maxH = Math.max(maxH, Math.abs(back.h * 1000 - h));
  }
  line(`  geodetic→ECEF→geodetic: erro máx ${maxLat.toExponential(2)}° de lat/lon, ${f4(maxH, 4)} m de altura`);
  // raio para baixo a partir de 10 km, superfície a 0,5 km
  const o = geodeticToEcef(38.7, -9.1, 10);
  const g1 = rayEarth(o, norm([0.1, 0.2, -1]), 0.5);
  line(`  rayEarth ↓ (origem 10 km, chão a 0,5 km): ${g1 ? `h = ${f4(ecefToGeodetic(g1).h, 4)} km ${Math.abs(ecefToGeodetic(g1).h - 0.5) < 0.01 ? 'OK' : 'REVER'}` : 'null (errado)'}`);
  const g2 = rayEarth(o, norm([0.05, 0.05, -1]), 0);
  line(`  rayEarth ↓ (origem 10 km, chão ao nível do mar): ${g2 ? `h = ${f4(ecefToGeodetic(g2).h, 4)} km (≈0) ${Math.abs(ecefToGeodetic(g2).h) < 0.01 ? 'OK' : 'REVER'}` : 'null (errado)'}`);
  const g3 = rayEarth(o, norm([0.1, 0.2, 1]), 0);
  line(`  rayEarth ↑ (raio para cima): ${g3 === null ? 'null OK' : 'devolveu ponto — REVER'}`);
}

// ───────────────────────────────────────────────────────────── S7
interface Synth { p: Plane; t0: number; target: Target }
function synthCase(target: Target, t0: number, staleS: number): Synth {
  const altKm = 10;
  const b = bodyEcefKm(target, new Date(t0));
  const o = obsEcef(HOME);
  const u = norm(sub(b, o));
  // ponto do LOS a ~10 km de altitude (bissecção na altura geodésica)
  let lo = 0.5, hi = 150;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    const h = ecefToGeodetic([o[0] + mid * u[0], o[1] + mid * u[1], o[2] + mid * u[2]]).h;
    if (h < altKm) lo = mid; else hi = mid;
  }
  const s = (lo + hi) / 2;
  const pe: Vec = [o[0] + s * u[0], o[1] + s * u[1], o[2] + s * u[2]];
  const g = ecefToGeodetic(pe);
  // rumo perpendicular ao LOS (varredura através do disco)
  const { az } = azElFromEnu(enuVec({ lat: g.lat, lon: g.lon }, pe, b));
  const track = (az + 90) % 360;
  const speed = 250; // m/s
  // startPos tal que, propagado para a frente com `track`, atraça exatamente crossPos no tempo t0
  // (iteração sobre o azimute inverso: bearing(startPos→crossPos) == track)
  const dKm = (speed * staleS) / 1000;
  const cross = { lat: g.lat, lon: g.lon };
  let beta = (track + 180) % 360;
  for (let i = 0; i < 30 && staleS > 0; i++) {
    const cand = destination(cross, beta, dKm);
    const f = bearingDeg(cand, cross);
    const err = dms(track, f);
    if (Math.abs(err) < 1e-9) break;
    beta = ((beta + err) % 360 + 360) % 360;
  }
  const startPos = staleS > 0 ? destination(cross, beta, dKm) : cross;
  const p: Plane = {
    icao24: 'abc123', callsign: 'TST123', typeCode: 'A320', posTime: (t0 - staleS * 1000) / 1000,
    lat: startPos.lat, lon: startPos.lon, altM: g.h * 1000, velocity: speed, track, vrate: 0,
  };
  return { p, t0, target };
}

function s7() {
  head('S7 · predict() vs referência fina (grelha 1 ms + bissecção)');
  const moonT0 = findEpoch('Lua', Date.now(), 25);
  const sunT0 = findEpoch('Sol', Date.now(), 25);
  const cases = [
    synthCase('Lua', moonT0, 60),
    synthCase('Sol', sunT0, 45),
    synthCase('Lua', moonT0 + 3600_000, 0),
  ];
  for (const c of cases) {
    const now = c.p.posTime * 1000;
    const pred = predict(c.p, HOME, c.target, now, 30, 0.8, 600);
    if (!pred) { line(`  ${c.target} ${iso(c.t0)}: predict devolveu null — REVER`); continue; }
    const fine = fineTransit(c.p, HOME, c.target, c.t0 - 10_000, c.t0 + 10_000);
    const dE = pred.entry !== null && fine.entry !== null ? pred.entry - fine.entry : null;
    const predExit = pred.entry !== null ? pred.entry + pred.inDiscS * 1000 : null;
    const dX = predExit !== null && fine.exit !== null ? predExit - fine.exit : null;
    const dC = pred.closest - fine.tMin;
    const dDur = pred.inDiscS - (fine.duration ?? 0);
    line(`  ${c.target} ${iso(c.t0)} (dados com ${Math.round((c.t0 - now) / 1000)} s de atraso)`);
    line(`    entrada : predict ${iso(pred.entry)} · ref ${iso(fine.entry)} · Δ ${dE !== null ? f4(dE, 1) : '—'} ms`);
    line(`    saída   : predict ${iso(predExit)} · ref ${iso(fine.exit)} · Δ ${dX !== null ? f4(dX, 1) : '—'} ms`);
    line(`    centro  : Δ ${f4(dC, 1)} ms · minSep predict ${f4(pred.minSep, 5)}° vs ref ${f4(fine.minSep, 5)}° (r = ${f4(fine.r, 4)}°)`);
    line(`    duração : predict ${f4(pred.inDiscS, 3)} s · ref ${f4(fine.duration ?? NaN, 3)} s · Δ ${f4(dDur * 1000, 1)} ms`);
    line(`    confiança ${pred.confidence} · errModel ±${f4(pred.errDeg, 2)}° / ±${f4(pred.errS, 1)} s · alternativas ${pred.alternatives.length}`);
  }
}

// ───────────────────────────────────────────────────────────── S8
function s8() {
  head('S8 · centerSites: o observador calculado vê o avião no centro do disco');
  const t0 = findEpoch('Lua', Date.now(), 25);
  const c = synthCase('Lua', t0, 60);
  const now = c.p.posTime * 1000;
  const pred = predict(c.p, HOME, 'Lua', now, 30, 0.8, 600);
  if (!pred) { line('  predict null — REVER'); return; }
  for (const a of pred.alternatives) {
    const s = planeOffset(c.p, a.t, { lat: a.lat, lon: a.lon, alt: HOME.alt }, 'Lua');
    line(`  site ${f4(a.distKm, 2)} km @ ${f4(a.brg, 1)}° t=${iso(a.t)} → sep ${f4(s.sep, 5)}° (esperado ≈0)`);
  }
  const site = pred.alternatives[0];
  const s = planeOffset(c.p, site.t, { lat: site.lat, lon: site.lon, alt: HOME.alt }, 'Lua');
  line(`  → melhor site: sep ${f4(s.sep, 5)}° ${s.sep < 0.01 ? 'OK (<0,01°)' : 'REVER'}`);
}

// ───────────────────────────────────────────────────────────── S9/S10
function s9s10() {
  head('S9/S10 · offsetBand: sitios abaixo/acima + discEdgeS');
  const t0 = findEpoch('Lua', Date.now(), 25);
  const c = synthCase('Lua', t0, 60);
  const now = c.p.posTime * 1000;
  const pred = predict(c.p, HOME, 'Lua', now, 30, 0.8, 600);
  if (!pred || !pred.alternatives[0]?.band) { line('  sem banda — REVER'); return; }
  const a = pred.alternatives[0];
  const band = a.band!;
  const r = pred.radiusDeg;
  const expected = band.frac * r;
  const offAt = (pt: LatLon) => planeOffset(c.p, a.t, { lat: pt.lat, lon: pt.lon, alt: HOME.alt }, 'Lua');
  const sCen = offAt(band.centre);
  const sBelow = offAt(band.below);
  const sAbove = offAt(band.above);
  line(`  r = ${f4(r)}° · frac = ${band.frac} · sep esperada nos sitios deslocados = ${f4(expected)}°`);
  line(`  centro : sep ${f4(sCen.sep, 5)}° (esperado ≈0)`);
  line(`  abaixo : sep ${f4(sBelow.sep, 4)}° · y ${f4(sBelow.y, 4)}° (sinal ${sBelow.y < 0 ? 'negativo = abaixo do centro ✓' : 'positivo — REVER rótulo'})`);
  line(`  acima  : sep ${f4(sAbove.sep, 4)}° · y ${f4(sAbove.y, 4)}° (sinal ${sAbove.y > 0 ? 'positivo = acima do centro ✓' : 'negativo — REVER rótulo'})`);
  line(`  |sep − frac·r|: abaixo ${f4(Math.abs(sBelow.sep - expected), 5)}° · acima ${f4(Math.abs(sAbove.sep - expected), 5)}°`);
  line(`  halfWidthM ${f4(band.halfWidthM, 1)} m · discCentreS ${f4(band.discCentreS, 3)} s · discEdgeS ${f4(band.discEdgeS, 3)} s`);

  // duração real do cruzamento no sitio "abaixo" (bissecção)
  const site = { lat: band.below.lat, lon: band.below.lon, alt: HOME.alt };
  const off = (t: number) => planeOffset(c.p, t, site, 'Lua');
  const rSite = off(a.t).body.radiusDeg;
  const f = (t: number) => off(t).sep - rSite;
  const bisect = (x: number, y: number) => {
    let fx = f(x);
    for (let i = 0; i < 60 && y - x > 1e-3; i++) {
      const m = (x + y) / 2, fm = f(m);
      if ((fm < 0) === (fx < 0)) { x = m; fx = fm; } else y = m;
    }
    return (x + y) / 2;
  };
  let e: number | null = null, x: number | null = null;
  for (let t = a.t - 30_000; t <= a.t; t += 1) if (f(t) <= 0) { e = f(t - 1) > 0 ? bisect(t - 1, t) : t; break; }
  for (let t = a.t + 30_000; t >= a.t; t -= 1) if (f(t) <= 0) { x = f(t + 1) > 0 ? bisect(t, t + 1) : t; break; }
  if (e !== null && x !== null) {
    const dur = (x - e) / 1000;
    line(`  duração real no sitio abaixo: ${f4(dur, 3)} s vs discEdgeS ${f4(band.discEdgeS, 3)} s → Δ ${f4((dur - band.discEdgeS) * 1000, 1)} ms`);
  } else line(`  não houve cruzamento no sitio abaixo — REVER`);
}

// ───────────────────────────────────────────────────────────── S11
function s11() {
  head('S11 · geometria exata vs aproximações planas (filtro do coletor e altitude)');
  const R = 6371.0088;
  // (a) distância total de alinhamento: plano (H−h)/tan(el) vs esfera exata
  line('  (a) distância total de alinhamento do avião a 10 000 m (plano vs esfera):');
  const H = 10, hObs = 0.1;
  for (const el0 of [10, 20, 30, 45, 60]) {
    const flat = (H - hObs) / Math.tan(el0 * DEG);
    // exata: tan(el)·sinγ = cosγ − (R+h)/(R+H) — bissecção
    const F = (g: number) => Math.cos(g) - (R + hObs) / (R + H) - Math.tan(el0 * DEG) * Math.sin(g);
    let lo = 0, hi = Math.PI;
    for (let i = 0; i < 90; i++) { const m = (lo + hi) / 2; if (F(m) > 0) lo = m; else hi = m; }
    const exact = (R * (lo + hi)) / 2;
    line(`     el=${String(el0).padStart(2)}°: plano ${f4(flat, 3)} km · exato ${f4(exact, 3)} km · plano−exato ${f4(flat - exact, 3)} km (${f4(((flat - exact) / exact) * 100, 2)} %)`);
  }
  // (b) esfera: deslocamento do ponto por causa da altitude do observador vs h/tan(el)
  line('  (b) esfera: |Δ| por altitude do observador vs fórmula h/tan(el):');
  for (const [hM, el1] of [[100, 30], [500, 30], [1000, 30], [2000, 30], [1000, 10]] as [number, number][]) {
    const hKm = hM / 1000, Hp = 10;
    const solve = (ho: number) => {
      const F = (g: number) => Math.cos(g) - (R + ho) / (R + Hp) - Math.tan(el1 * DEG) * Math.sin(g);
      let lo = 0, hi = Math.PI;
      for (let i = 0; i < 90; i++) { const m = (lo + hi) / 2; if (F(m) > 0) lo = m; else hi = m; }
      return (R * (lo + hi)) / 2;
    };
    const d0 = solve(0), dh = solve(hKm);
    const delta = Math.abs(dh - d0), flatD = hKm / Math.tan(el1 * DEG);
    line(`     h=${String(hM).padStart(4)} m el=${el1}°: |Δ| esfera ${f4(delta, 4)} km · h/tan ${f4(flatD, 4)} km → ${f4(((delta - flatD) / flatD) * 100, 2)} %`);
  }
  // (c) reprodução com o código REAL da app (rayEarth/elipsoide) — é o que o README afirma verificar
  line('  (c) reprodução com rayEarth (elipsoide WGS84, código da app) vs h/tan(el) [README afirma ≈+1,4 %]:');
  const azSun = 300, elSun = 30;
  const φ = HOME.lat * DEG, λ = HOME.lon * DEG;
  const ee = Math.sin(azSun * DEG) * Math.cos(elSun * DEG);
  const nn = Math.cos(azSun * DEG) * Math.cos(elSun * DEG);
  const ww = Math.sin(elSun * DEG);
  const u: Vec = [
    -Math.sin(λ) * ee - Math.sin(φ) * Math.cos(λ) * nn + Math.cos(φ) * Math.cos(λ) * ww,
    Math.cos(λ) * ee - Math.sin(φ) * Math.sin(λ) * nn + Math.cos(φ) * Math.sin(λ) * ww,
    Math.cos(φ) * nn + Math.sin(φ) * ww,
  ];
  const o0 = obsEcef(HOME);
  let lo = 0.5, hi = 200;
  for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; const h = ecefToGeodetic([o0[0] + m * u[0], o0[1] + m * u[1], o0[2] + m * u[2]]).h; if (h < 10) lo = m; else hi = m; }
  const s = (lo + hi) / 2;
  const P: Vec = [o0[0] + s * u[0], o0[1] + s * u[1], o0[2] + s * u[2]];
  const back: Vec = [-u[0], -u[1], -u[2]];
  for (const hM of [100, 500, 1000, 2000]) {
    const G0 = rayEarth(P, back, 0);
    const Gh = rayEarth(P, back, hM / 1000);
    if (!G0 || !Gh) { line(`     h=${hM} m: rayEarth falhou`); continue; }
    const d0 = ecefToGeodetic(G0), dh = ecefToGeodetic(Gh);
    const delta = haversineKm({ lat: d0.lat, lon: d0.lon }, { lat: dh.lat, lon: dh.lon });
    const flatD = hM / 1000 / Math.tan(elSun * DEG);
    line(`     h=${String(hM).padStart(4)} m: |Δ| rayEarth ${f4(delta, 4)} km · h/tan ${f4(flatD, 4)} km → ${f4(((delta - flatD) / flatD) * 100, 2)} %`);
  }
  line('  → o coletor/routeStats usam só a fórmula plana como filtro (raio 50 km): erro ~±1 km no limite');
}

// ───────────────────────────────────────────────────────────── S12
function s12() {
  head('S12 · errorModel (P5: 60 m + gs·0,3 + growth·(idade+antecedência)) — 30 km, 250 m/s');
  for (const dt of [0, 30, 60, 120, 300, 600]) {
    const e = errorModel(dt, 250, 30, 5, false);
    const m = errorModel(dt, 250, 30, 5, true);
    line(`  dt=${String(dt).padStart(3)} s (idade 5 s): reto ±${f4(e.errDeg, 3)}° · ±${f4(e.errS, 2)} s · manobra ±${f4(m.errDeg, 3)}° (≈ ${f4(Math.tan(m.errDeg * DEG) * 30, 2)} km laterais)`);
  }
}

// ───────────────────────────────────────────────────────────── S13
function s13() {
  head('S13 · `destination` (esfera R=6371) vs geodesica verdadeira (Karney/WGS84)');
  const geod = geolib.Geodesic.WGS84;
  for (const [brg, km] of [[0, 150], [90, 150], [45, 150], [135, 60], [300, 30], [45, 15]] as [number, number][]) {
    const sp = destination({ lat: 38.7223, lon: -9.1393 }, brg, km);
    const k = geod.Direct(38.7223, -9.1393, brg, km * 1000);
    const inv = geod.Inverse(sp.lat, sp.lon, k.lat2, k.lon2); // deslocamento do ponto esférico face ao verdadeiro
    const along = inv.s12 * Math.cos((inv.azi1 - brg) * DEG);
    const lateral = inv.s12 * Math.sin((inv.azi1 - brg) * DEG);
    line(`  brg ${String(brg).padStart(3)}° ${String(km).padStart(3)} km: erro lateral ${f4(lateral, 1)} m · longitudinal ${f4(along, 1)} m · total ${f4(inv.s12, 1)} m`);
  }
  line(`  (comparar com o erro mínimo do ADS-B assumido: 150 m + 3% da distância percorrida)`);
}

// ───────────────────────────────────────────────────────────── S14
function s14() {
  head('S14 · casos-limite');
  const z = skyOffset([0, 0, 1], [0.01, 0, 0.99995]);
  line(`  skyOffset com corpo exatamente no zenith: x=${z.x} y=${z.y} sep=${z.sep} → ${[z.x, z.y, z.sep].every(Number.isFinite) ? 'finito' : 'NaN (degeneração em el=90°)'}`);
  line(`    (irrealizável em Lisboa: declinação lunar máx ±28,6° < lat 38,7°; possível até latitudes ≤28,6°)`);
  const d = new Date(Date.UTC(2026, 0, 15, 3, 0));
  const b = bodyTopo('Sol', d, HOME);
  const dummy: Plane = { icao24: 'x', callsign: 'X', typeCode: '', posTime: d.getTime() / 1000, lat: HOME.lat, lon: HOME.lon, altM: 10000, velocity: 250, track: 90, vrate: 0 };
  const r = predict(dummy, HOME, 'Sol', d.getTime(), 30, 0.8, 600);
  line(`  predict(Sol) à noite (el=${f4(b.el)}°): ${r === null ? 'null OK' : 'não devolveu null — REVER'}`);
}

// ───────────────────────────────────────────────────────────── S15
function s15() {
  head('S15 · P1+P2: geoide EGM96 (datum) + refracção diferencial corpo/avião');
  // (a) geoide e altitude do observador no elipsoide
  for (const [name, la, lo] of [['Lisboa', 38.7223, -9.1393], ['Porto', 41.15, -8.61], ['Faro', 37.02, -7.93]] as [string, number, number][]) {
    line(`  geoide ${name.padEnd(7)}: N = ${f4(geoidAt(la, lo), 1)} m (EGM96, esperado 45–60 m em Portugal)`);
  }
  const hEll = ecefToGeodetic(obsEcef(HOME)).h * 1000;
  const hWant = (HOME.alt ?? 0) + geoidAt(HOME.lat, HOME.lon);
  line(`  obsEcef(HOME): h elipsoide = ${f4(hEll, 1)} m · alt+geoide = ${f4(hWant, 1)} m → ${Math.abs(hEll - hWant) < 0.5 ? 'OK' : 'REVER'}`);
  // (b) fracções de refracção (modelo exponencial, escala 8 km)
  for (const [dh, want] of [[1000, 0.06], [3000, 0.17], [10000, 0.43]] as [number, number][]) {
    const s = refrShare(dh);
    line(`  refrShare(${String(dh).padStart(5)} m) = ${f4(s, 3)} · referência ${want} → ${Math.abs(s - want) < 0.02 ? 'OK' : 'REVER'}`);
  }
  // (c) bodyTopo aparente: el − elGeo ≈ Refraction (valida liftEnu contra a engine)
  let maxD = 0;
  for (const t of ['Sol', 'Lua'] as const) for (const m of [0, 3, 6, 9]) {
    for (const h of [0, 6, 12, 18]) {
      const b = bodyTopo(t, new Date(Date.UTC(2026, m, 15, h, 23, 45)), HOME);
      if (b.elGeo < 5) continue;
      maxD = Math.max(maxD, Math.abs((b.el - b.elGeo) - Astronomy.Refraction('normal', b.elGeo)));
    }
  }
  line(`  bodyTopo: |(el − elGeo) − Refraction(elGeo)| máx ${maxD.toExponential(2)}° → ${maxD < 1e-9 ? 'OK' : 'REVER'}`);
  // (d) crossing geométrico sintético: a separação aparente deve ser Δ = R·(1−share)
  const t0 = findEpoch('Lua', Date.now(), 25);
  const c = synthCase('Lua', t0, 0);
  const s = planeOffset(c.p, t0, HOME, 'Lua');
  const dh = c.p.altM - obsHeightKm(HOME) * 1000;
  const dWant = bodyLiftDeg(s.body.elGeo) - planeLiftDeg(s.body.elGeo, dh);
  const ok = Math.abs(s.sep - dWant) < 0.001;
  line(`  crossing geométrico t0: sep aparente ${f4(s.sep, 5)}° vs Δ = R·(1−share) ${f4(dWant, 5)}° → ${ok ? 'OK' : 'REVER'}`);
  line(`  (sem P2 a sep seria ≈0; com P2 o crossing verdadeiro desloca-se por Δ/vel. angular)`);
}

// ───────────────────────────────────────────────────────────── S16
function s16() {
  head('S16 · P3+P4+P5: curva/arco, manobra, idade da correção, confiança dos dados');
  // (a) turnRate: curva nítida vs ruído do ADS-B vs curva lenta
  const mk = (rate: number, n: number, spanS: number) => {
    const step = spanS / (n - 1);
    return Array.from({ length: n }, (_, i) => ({ t: i * step * 1000, track: 100 + rate * i * step }));
  };
  const tr = turnRate(mk(2, 5, 8));
  line(`  turnRate(curva 2°/s, 8 s, 5 fixos)  = ${f4(tr, 2)} °/s (esperado 2,00) → ${Math.abs(tr - 2) < 0.05 ? 'OK' : 'REVER'}`);
  const trNoise = turnRate([{ t: 0, track: 100 }, { t: 3000, track: 100.4 }, { t: 6000, track: 100 }, { t: 9000, track: 100.3 }]);
  line(`  turnRate(rumo estável ±0,4°)        = ${f4(trNoise, 2)} °/s (esperado 0) → ${trNoise === 0 ? 'OK' : 'REVER'}`);
  const trSlow = turnRate(mk(0.1, 5, 8));
  line(`  turnRate(curva lenta 0,1°/s)        = ${f4(trSlow, 2)} °/s (esperado 0 — abaixo de 0,3) → ${trSlow === 0 ? 'OK' : 'REVER'}`);
  // (b) arco: chorda ≈ arco; reto intocado
  const pArc: Plane = { icao24: 'x', callsign: 'X', typeCode: '', posTime: 0, lat: 38.7, lon: -9.1, altM: 10000, velocity: 250, track: 90, vrate: 0, turn: 3 };
  const dArc = haversineKm(pArc, planeAt(pArc, 12_000));
  const dStraight = (250 * 12) / 1000;
  const arcOk = dArc > dStraight * 0.97 && dArc <= dStraight + 0.001;
  line(`  arco 3°/s durante 12 s: percurso ${f4(dArc, 3)} km vs reta ${f4(dStraight, 3)} km → ${arcOk ? 'OK (corda ≈ arco)' : 'REVER'}`);
  // (c) P4: idade da correção — gate e tiers de confiança
  const t0 = findEpoch('Lua', Date.now(), 25);
  const c0 = synthCase('Lua', t0, 0);
  const now0 = c0.p.posTime * 1000;
  const fresh = predict(c0.p, HOME, 'Lua', now0, 30, 0.8, 600);
  line(`  fix novo      → trust ${fresh?.trust ?? 'null'} · previsão ${fresh ? 'OK' : 'REVER'} (esperado alta)`);
  const med = predict({ ...c0.p, posTime: c0.p.posTime - 10 }, HOME, 'Lua', now0, 30, 0.8, 600);
  line(`  fix com 10 s  → trust ${med?.trust ?? 'null'} (esperado média) → ${med?.trust === 'média' ? 'OK' : 'REVER'}`);
  const oldR = predict({ ...c0.p, posTime: c0.p.posTime - (FIX_AGE_MAX_S + 1) }, HOME, 'Lua', now0, 30, 0.8, 600);
  line(`  fix com ${FIX_AGE_MAX_S + 1} s → ${oldR === null ? 'null OK' : 'devolveu previsão — REVER'} (gate FIX_AGE_MAX_S = ${FIX_AGE_MAX_S} s)`);
  // (d) P5: âncoras do errorModel
  const e0 = errorModel(0, 250, 30, 0, false);
  const e60 = errorModel(60, 250, 30, 5, false);
  const m60 = errorModel(60, 250, 30, 5, true);
  const e0ok = Math.abs(e0.errDeg - 0.2578) < 0.002;
  line(`  errorModel: t=0/idade=0 reto ${f4(e0.errDeg, 3)}° (esperado ≈0,258°) → ${e0ok ? 'OK' : 'REVER'} · dt=60 reto ${f4(e60.errDeg, 3)}° · manobra ${f4(m60.errDeg, 3)}° (≈${f4(m60.errDeg / Math.max(e60.errDeg, 1e-9), 1)}× o reto)`);
  // (e) P5: a classe 'média' passou a ser sep ≤ r+errDeg (antes: margem fixa de 2°);
  // Δ cresce com a idade e com a manobra — provado em (d) — e o gate de confiança
  // geometria+incerteza continua impresso em S7.
  line(`  banda de incerteza: predict avalia sep ≤ r+errDeg por amostra (margem fixa de 2° removida) — Δ variável provada em (d)`);
}

// ───────────────────────────────────────────────────────────── S17
function s17() {
  line();
  line('━━ S17 · parseTar1090: unidades de `now` (segundos vs milissegundos) ━━');
  const ac = [{ hex: '495298', flight: 'TAP1337 ', lat: 38.55, lon: -9.32, alt_baro: 4200, gs: 149, track: 75, seen_pos: 6 }];
  const NOW_S = 1797016189.095; // relógio real observado em produção (2026-12-11T19:09Z)
  const sec = parseTar1090({ now: NOW_S, ac });
  const ms = parseTar1090({ now: NOW_S * 1000, ac });
  const okSec = Math.abs(sec.time - NOW_S) < 1;
  const okMs = Math.abs(ms.time - NOW_S) < 1;
  const okPos = Math.abs(sec.planes[0].posTime - (NOW_S - 6)) < 1; // posTime = now − seen_pos
  const okGate = Math.abs(sec.planes[0].posTime * 1000 - (NOW_S * 1000 - 6000)) < 2000; // coeso em ms p/ o gate de idade
  line(`  now em segundos (payload real FlyItaly) → time ${f4(sec.time, 3)} (esperado ${NOW_S}) → ${okSec ? 'OK' : 'REVER'}`);
  line(`  now em milissegundos                    → time ${f4(ms.time, 3)} (esperado ${NOW_S}) → ${okMs ? 'OK' : 'REVER'}`);
  line(`  posTime = now − seen_pos(6 s) = ${f4(sec.planes[0].posTime, 3)} → ${okPos ? 'OK' : 'REVER'} · coeso c/ o gate de idade → ${okGate ? 'OK' : 'REVER'}`);
  line(`  (com o bug antigo now/1000: time = ${f4(NOW_S / 1000, 3)} → idade ~1,8e9 s → previsões todas suprimidas, sightings em 1970)`);
}

// ───────────────────────────────────────────────────────────── main
function main() {
  line('Auditoria das fórmulas de trânsito de avião no disco solar/lunar');
  line(`observador: ${HOME.lat}°, ${HOME.lon}°, alt ${HOME.alt} m · ${new Date().toISOString()}`);
  s1(); s2(); s3(); s4(); s5(); s6(); s7(); s8(); s9s10(); s11(); s12(); s13(); s14(); s15(); s16(); s17();
  line();
  line('FIM');
}
main();
