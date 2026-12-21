/**
 * Paridade src/ ↔ netlify/functions/ (item2 da auditoria — PASSO1: caracterização).
 *
 * Antes de unificar `src/lib/{geo,astro,geoid}.ts` com as cópias
 * `netlify/functions/_{geo,astro,geoid}.ts`, este harness congela o comportamento
 * ATUAL de ambas as cópias: listas de exports + bateria numérica com igualdade
 * EXATA (Object.is) — as cópias são o mesmo código, espera-se bit a bit.
 *
 * Passos seguintes (metodologia acordada): PRs pequenos (geo → astro → geoid)
 * trocando a cópia por um re-export/fachada com flag USE_SHARED_*; este harness
 * é o alarme — se ele acender, a unificação mudou comportamento.
 * A correção matemática em si continua coberta por transitCheck/phaseCheck/
 * timingCheck (não se duplica aqui).
 *
 * Correr: npx tsx verify/libParityCheck.ts
 */
import * as geoA from '../src/lib/geo';
import * as geoB from '../netlify/functions/_geo';
import * as astroA from '../src/lib/astro';
import * as astroB from '../netlify/functions/_astro';
import * as geoidA from '../src/lib/geoid';
import * as geoidB from '../netlify/functions/_geoid';

let fail = 0;
const ok = (c: boolean, m: string) => {
  console.log(`${c ? 'OK   ' : 'FALHA'} ${m}`);
  if (!c) fail++;
};

/** Igualdade profunda EXATA (Object.is cobre NaN; Dates pelo instante). */
function eq(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => eq(x, b[i]));
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const ka = Object.keys(a as object).sort();
    const kb = Object.keys(b as object).sort();
    return ka.length === kb.length && ka.every((k, i) => k === kb[i] && eq((a as any)[k], (b as any)[k]));
  }
  return false;
}

const struct = (label: string, a: object, b: object) => {
  const ka = Object.keys(a).sort();
  const kb = Object.keys(b).sort();
  const same = ka.length === kb.length && ka.every((k, i) => k === kb[i]);
  ok(same, `${label}: listas de exports idênticas (${ka.length})${same ? '' : ` — só src: ${ka.filter((k) => !kb.includes(k))}; só srv: ${kb.filter((k) => !ka.includes(k))}`}`);
};

type Case = [string, unknown, unknown];
const battery = (label: string, cases: Case[]) => {
  const bad = cases.filter(([, x, y]) => !eq(x, y)).map(([n]) => n);
  ok(bad.length === 0, `${label}: ${cases.length} casos` + (bad.length ? ` — DIFEREM: ${bad.slice(0, 5).join(', ')}${bad.length > 5 ? ` (+${bad.length - 5})` : ''}` : ''));
};

// ──1. Estrutura ────────────────────────────────────────────────────────────────
struct('geo', geoA, geoB);
struct('astro', astroA, astroB);
struct('geoid', geoidA, geoidB);

// ──2. geo ──────────────────────────────────────────────────────────────────────
const HOME = { lat: 38.7223, lon: -9.1393, alt: 100 };
const PTS = [
  HOME,
  { lat: 41.1496, lon: -8.611, alt: 0 },
  { lat: 37.0179, lon: -7.9304, alt: 20 },
  { lat: 0, lon: 0, alt: 0 },
  { lat: -33.8688, lon: 151.2093, alt: 10 },
  { lat: 89.9, lon: 179, alt: 0 },
];
const gCases: Case[] = [];
const G = (name: string, ...args: unknown[]) => {
  const fa = (geoA as any)[name];
  const fb = (geoB as any)[name];
  const lbl = `${name}(${args.map((a) => (typeof a === 'number' ? String(a) : typeof a)).join(',')})`;
  gCases.push([lbl, fa(...args), fb(...args)]);
};
for (let i = 0; i < PTS.length; i++) for (let j = i + 1; j < PTS.length; j++) { G('haversineKm', PTS[i], PTS[j]); G('bearingDeg', PTS[i], PTS[j]); }
for (const p of PTS.slice(0, 4)) for (const brg of [0, 45, 90, 180, 270, 359.9]) for (const d of [0, 1, 10, 500, 2000]) G('destination', p, brg, d);
for (const p of PTS) {
  G('geodeticToEcef', p.lat, p.lon, p.alt / 1000);
  G('ecefToGeodetic', geoA.geodeticToEcef(p.lat, p.lon, p.alt / 1000));
  gCases.push([`roundtrip(${p.lat},${p.lon})`, geoA.ecefToGeodetic(geoA.geodeticToEcef(p.lat, p.lon, p.alt / 1000)), geoB.ecefToGeodetic(geoB.geodeticToEcef(p.lat, p.lon, p.alt / 1000))]);
  G('obsEcef', p);
  G('obsHeightKm', p);
}
const oe = geoA.obsEcef(HOME);
for (const p of PTS) {
  const t = geoA.geodeticToEcef(p.lat, p.lon, Math.max(p.alt, 500) / 1000);
  G('enuVec', HOME, oe, t);
  G('azElFromEnu', geoA.enuVec(HOME, oe, t));
}
// skyOffset: pares de ENU + o caso degenerado do zenite (guard novo)
const vecs: number[][] = [[0, 0, 1], [1, 0, 0], [0, 1, 0], [0.3, -0.4, 0.87], [0, 0, -1], [1e-15, 0, 1]];
for (let i = 0; i < vecs.length; i++) for (let j = 0; j < vecs.length; j++) G('skyOffset', vecs[i], vecs[j]);
G('norm', [3, -4, 12]); G('len', [3, -4, 12]); G('dot', [1, 2, 3], [4, -5, 6]); G('cross', [1, 0, 0], [0, 1, 0]); G('sub', [5, 6, 7], [1, 2, 3]);
for (const p of PTS.slice(0, 3)) {
  const o = geoA.geodeticToEcef(p.lat, p.lon, p.alt / 1000);
  const down = geoA.norm([-o[0], -o[1], -o[2]]);
  const upv = geoA.norm(o);
  G('rayEarth', o, down, 0); G('rayEarth', o, upv, 0); G('rayEarth', o, [1, 0, 0], 0.153);
}
battery('geo', gCases);

// Caso especial: o zenite tem de devolver finitos (guard do NaN) nas DUAS cópias
const zA = (geoA as any).skyOffset([0, 0, 1], [0, 0, 1]);
const zB = (geoB as any).skyOffset([0, 0, 1], [0, 0, 1]);
ok(Number.isFinite(zA.x + zA.y + zA.sep) && Number.isFinite(zB.x + zB.y + zB.sep), `skyOffset(zenite): finito em ambas (x=${zA.x} / ${zB.x})`);

// ──3. astro ────────────────────────────────────────────────────────────────────
const DATES = [
  Date.UTC(2026, 5, 21, 12), Date.UTC(2026, 11, 21, 12), Date.UTC(2026, 2, 29, 12),
  Date.UTC(2026, 9, 25, 12), Date.UTC(2027, 5, 21, 18, 30), Date.UTC(2026, 0, 1, 0, 30),
];
const aCases: Case[] = [];
const A = (name: string, ...args: unknown[]) => {
  const fa = (astroA as any)[name];
  const fb = (astroB as any)[name];
  aCases.push([`${name}(${args.map((a) => (a instanceof Date ? a.toISOString() : String(a))).join(',')})`, fa(...args), fb(...args)]);
};
aCases.push(['SENSORS', astroA.SENSORS, astroB.SENSORS]);
for (const t of ['Sol', 'Lua'] as const) for (const d of DATES) for (const o of [HOME, PTS[2]]) {
  A('bodyTopo', t, new Date(d), o);
  A('bodyEcefKm', t, new Date(d));
}
for (const el of [-2, -1, 0, 0.5, 1, 3, 5, 10, 30, 60, 89]) A('bodyLiftDeg', el);
for (const el of [0, 5, 30, 80]) for (const dh of [0, 100, 1000, 10000, 415000]) A('planeLiftDeg', el, dh);
for (const dh of [1, 10, 100, 1000, 10000, 100000, 415000]) A('refrShare', dh);
for (const v of [[0, 1, 0], [0.3, -0.4, 0.87]]) for (const l of [0.001, -0.02, 0.05]) A('liftEnu', v, l);
for (const d of DATES) {
  A('moonInfo', new Date(d));
  for (const t of ['Sol', 'Lua'] as const) { A('riseSet', t, new Date(d), HOME); A('riseSet', t, new Date(d), HOME, true); }
}
for (const mm of [14, 24, 35, 50, 200]) for (const s of Object.keys(astroA.SENSORS)) A('fieldOfView', mm, s);
battery('astro', aCases);

// ──4. geoid (varredura completa da grelha + fora dos limites) ─────────────────
const geCases: Case[] = [];
const GG = (lat: number, lon: number) => geCases.push([`geoidAt(${lat},${lon})`, (geoidA as any).geoidAt(lat, lon), (geoidB as any).geoidAt(lat, lon)]);
for (let lat = -90; lat <= 90; lat += 15) for (let lon = -180; lon < 180; lon += 15) GG(lat, lon);
for (const [la, lo] of [[38.7223, -9.1393], [41.1496, -8.611], [37.0179, -7.9304], [91, 0], [-91, 181], [0, 0]]) GG(la, lo);
battery('geoid', geCases);

console.log(fail === 0 ? '\nPARIDADE OK — comportamento atual congelado' : `\n${fail} FALHAS`);
process.exit(fail === 0 ? 0 : 1);
