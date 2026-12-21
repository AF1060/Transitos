import * as Astronomy from 'astronomy-engine';
import * as satellite from 'satellite.js';
import { bodyEcefKm, bodyTopo, Target, bodyLiftDeg, planeLiftDeg, liftEnu } from './astro';
import { DEG, Vec, LatLon, sub, norm, dot, rayEarth, segDist, geodeticToEcef, obsEcef, obsHeightKm, ecefToGeodetic, enuVec, azElFromEnu, skyOffset, len, haversineKm, bearingDeg } from './geo';
import { offsetBand, OffsetBand, tiltByEl } from './offset';
export type SatRec = satellite.SatRec;
export const makeSat = (l1: string, l2: string) => satellite.twoline2satrec(l1, l2);
export function issEcef(sat: SatRec, date: Date): Vec | null {
  const pv = satellite.propagate(sat, date);
  if (!pv.position || typeof pv.position === 'boolean') return null;
  // GAST, não GMST: alinha com bodyEcefKm (SiderealTime×15×DEG) — mesma razão já
  // documentada em astro.ts; antes o ISS ficava ~0,003° (≈5 ms de trânsito) deslocado.
  const e = satellite.eciToEcf(pv.position, Astronomy.SiderealTime(date) * 15 * DEG);
  return [e.x, e.y, e.z];
}
export interface SkyPoint { t: number; x: number; y: number }
export interface Analysis { minSep: number; tMin: number; entry: number | null; exit: number | null; duration: number; issRangeKm: number; bodyEl: number; bodyAz: number; radiusDeg: number; }
function sampleAt(sat: SatRec, target: Target, obs: LatLon, oe: Vec, t: number) {
  const date = new Date(t);
  const iss = issEcef(sat, date);
  if (!iss) return null;
  const vbGeo = enuVec(obs, oe, bodyEcefKm(target, date));
  const viGeo = enuVec(obs, oe, iss);
  // aparentes: corpo com refracção total, ISS só com a fracção abaixo dela (~98 % a 400 km)
  const vb = liftEnu(vbGeo, bodyLiftDeg(azElFromEnu(vbGeo).el));
  const elI = azElFromEnu(viGeo).el;
  // dh em metros: altura elipsoidal da ISS menos a do observador. viGeo[2] (Up da ENU)
  // subestima com a curvatura — a 2°, 74 km em vez de 415 → share 0,89 em vez de 0,98 (~1,5′).
  const dh = (ecefToGeodetic(iss).h - obsHeightKm(obs)) * 1000;
  const vi = liftEnu(viGeo, planeLiftDeg(elI, dh));
  return { ...skyOffset(vb, vi), range: len(vi) };
}
export function analyzeAt(sat: SatRec, target: Target, obs: LatLon, center: number, halfS = 20, stepS = 0.01): Analysis {
  const oe = obsEcef(obs);
  const body = bodyTopo(target, new Date(center), obs);
  const r = body.radiusDeg;
  let minSep = Infinity, tMin = center, entry: number | null = null, exit: number | null = null, range = 0;
  for (let t = center - halfS * 1000; t <= center + halfS * 1000; t += stepS * 1000) {
    const s = sampleAt(sat, target, obs, oe, t);
    if (!s) continue;
    if (s.sep < minSep) { minSep = s.sep; tMin = t; range = s.range; }
    if (s.sep <= r) { if (entry === null) entry = t; exit = t; }
  }
  return { minSep, tMin, entry, exit, duration: entry !== null && exit !== null ? (exit - entry) / 1000 + stepS : 0, issRangeKm: range, bodyEl: body.el, bodyAz: body.az, radiusDeg: r };
}
export function skyTrack(sat: SatRec, target: Target, obs: LatLon, center: number, maxDeg: number): SkyPoint[] {
  const oe = obsEcef(obs);
  const pts: SkyPoint[] = [];
  for (let t = center - 30_000; t <= center + 30_000; t += 20) { const s = sampleAt(sat, target, obs, oe, t); if (s && Math.abs(s.x) <= maxDeg && Math.abs(s.y) <= maxDeg) pts.push({ t, x: s.x, y: s.y }); }
  return pts;
}
function centerGround(sat: SatRec, target: Target, date: Date, home: LatLon): Vec | null {
  const iss = issEcef(sat, date);
  if (!iss) return null;
  const hKm = obsHeightKm(home);
  const d0 = norm(sub(iss, bodyEcefKm(target, date)));
  const G0 = rayEarth(iss, d0, hKm);
  if (!G0) return null;
  // alinhamento APARENTE: inclinar o raio por Δ = R·(1−shareISS) — mesma correcção
  // aplicada aos locais de avião (corpo levantado em totalidade, ISS ~98 % disso)
  const g0 = ecefToGeodetic(G0);
  const elL = azElFromEnu(enuVec({ lat: g0.lat, lon: g0.lon }, G0, iss)).el;
  const dh = (ecefToGeodetic(iss).h - hKm) * 1000;
  const delta = (bodyLiftDeg(elL) - planeLiftDeg(elL, dh)) * DEG;
  if (delta <= 1e-9) return G0;
  const up = norm(geodeticToEcef(g0.lat, g0.lon, 0));
  const d = tiltByEl(d0, up, -delta); // rotação exata (d0 − δ·up perdia 1/cos(el))
  return rayEarth(iss, d, hKm) ?? G0;
}
export interface IssTransit { id: string; target: Target; center: number; site: LatLon; siteDistKm: number; siteBearing: number; atSite: Analysis; atHome: Analysis; siteOffset: 'centro' | 'abaixo' | 'acima'; band: OffsetBand | null; }
export interface SearchOptions { home: LatLon; maxTravelKm: number; minElevDeg: number; offsetFrac?: number; days: number; onProgress?: (p: number) => void; }
const tick = () => new Promise((r) => setTimeout(r, 0));
export interface NearestMiss { distKm: number; at: number; lat: number; lon: number; bearing: number; }
export interface SearchResult { transits: IssTransit[]; nearest: NearestMiss | null; }
export async function searchTransits(sat: SatRec, target: Target, o: SearchOptions): Promise<SearchResult> {
  const home = o.home; const he = obsEcef(home); const up = norm(he); const hKm = obsHeightKm(home);
  const start = Date.now(); const end = start + o.days * 86400_000; const step = 5000;
  const minSin = Math.sin((o.minElevDeg - 3) * DEG); const out: IssTransit[] = []; let nearest: NearestMiss | null = null;
  let prevG: Vec | null = null; let prevT = 0; let i = 0;
  for (let t = start; t < end; t += step) {
    if (++i % 4000 === 0) { o.onProgress?.((t - start) / (end - start)); await tick(); }
    const date = new Date(t); const b = bodyEcefKm(target, date);
    if (dot(norm(sub(b, he)), up) < minSin) { prevG = null; continue; }
    const G = centerGround(sat, target, date, home);
    if (!G) { prevG = null; continue; }
    const g = ecefToGeodetic(G); const d = haversineKm(home, g);
    if (!nearest || d < nearest.distKm) nearest = { distKm: d, at: t, lat: g.lat, lon: g.lon, bearing: bearingDeg(home, g) };
    if (prevG && segDist(he, prevG, G) <= o.maxTravelKm + 12) {
      const found = refine(sat, target, o, he, prevT - 3 * step, t + 3 * step);
      if (found) { out.push(found); t += 180_000; prevG = null; continue; }
    }
    prevG = G; prevT = t;
  }
  o.onProgress?.(1);
  return { transits: out, nearest };
}
function refine(sat: SatRec, target: Target, o: SearchOptions, he: Vec, t0: number, t1: number): IssTransit | null {
  const hKm = obsHeightKm(o.home);
  let best = Infinity, bestT = t0;
  const scan = (a: number, b: number, s: number) => { for (let t = a; t <= b; t += s) { const G = centerGround(sat, target, new Date(t), o.home); if (!G) continue; const d = len(sub(G, he)); if (d < best) { best = d; bestT = t; } } };
  scan(t0, t1, 50); scan(bestT - 60, bestT + 60, 2);
  const G = centerGround(sat, target, new Date(bestT), o.home); if (!G) return null;
  const g = ecefToGeodetic(G); const centre = { lat: g.lat, lon: g.lon };
  const date = new Date(bestT); const i0 = issEcef(sat, date), i1 = issEcef(sat, new Date(bestT + 1000));
  const bTopo = bodyTopo(target, date, centre);
  const deltaIss = i0 ? (bodyLiftDeg(bTopo.elGeo) - planeLiftDeg(bTopo.elGeo, (ecefToGeodetic(i0).h - hKm) * 1000)) * DEG : 0;
  const band = i0 && i1 ? offsetBand(i0, sub(i1, i0), bodyEcefKm(target, date), bTopo.radiusDeg, norm(geodeticToEcef(centre.lat, centre.lon, 0)), o.offsetFrac, hKm, deltaIss) : null;
  let site: LatLon = { ...centre, alt: o.home.alt }; let siteOffset: IssTransit['siteOffset'] = 'centro'; let dist = haversineKm(o.home, centre);
  if (dist > o.maxTravelKm) {
    if (!band) return null;
    const edges = ([['abaixo', band.below], ['acima', band.above]] as const).map(([k, pt]) => ({ k, pt, d: haversineKm(o.home, pt) })).sort((a, b) => a.d - b.d);
    if (edges[0].d > o.maxTravelKm) return null;
    site = { ...edges[0].pt, alt: o.home.alt }; siteOffset = edges[0].k; dist = edges[0].d;
  }
  if (bodyTopo(target, date, site).el < o.minElevDeg) return null;
  const atSite = analyzeAt(sat, target, site, bestT, 8, 0.005);
  const atHome = analyzeAt(sat, target, o.home, bestT, 30, 0.02);
  return { id: `${target}-${Math.round(bestT / 1000)}`, target, center: atSite.tMin, site, siteDistKm: dist, siteBearing: bearingDeg(o.home, site), atSite, atHome, siteOffset, band };
}
