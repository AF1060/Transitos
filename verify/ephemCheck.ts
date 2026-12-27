/**
 * Efeméride — âncoras EXTERNAS (calibração com a observação real de 23/12/2026).
 *
 * Porquê: `libParityCheck` compara as nossas cópias entre si (src/ ↔ netlify/), por isso
 * NÃO deteta um erro que exista nas duas. Este harness compara com valores produzidos por
 * uma implementação **independente** (PyEphem 4.x, ELP2000/VSOP87), incluindo topocêntrico
 * (paralaxe), refracção e distância — é o único teste que apanharia um erro sistemático em
 * `bodyEcefKm` / `bodyTopo` (GAST, paralaxe, refracção, ECEF→ENU).
 *
 * Os números abaixo foram gerados UMA vez com PyEphem e ficam congelados aqui:
 *   import ephem, math
 *   obs = ephem.Observer(); obs.lat, obs.lon, obs.elevation = '38.7535', '-8.9565', 60.0
 *   obs.pressure = 0;             obs.date = '2026/12/23 18:38:35'   # alt GEOMÉTRICA
 *   b = ephem.Moon(obs);  altGeo = math.degrees(b.alt); az = math.degrees(b.az)
 *   obs.pressure = 1010;  altAp  = math.degrees(ephem.Moon(obs).alt)  # alt APARENTE
 *   dist = ephem.Moon(obs).earth_distance * 149597870.7               # topocêntrica
 *
 * Precisões medidas quando este ficheiro foi escrito (observador lat 38,7535 lon −8,9565
 * alt 60 m): Δaz ≤ 3,6″, Δel_geométrica ≤ 0,9″, Δel_aparente ≤ 8,5″ (só acima de 3° de
 * elevação), Δdistância ≤ 0,003 % (Lua) — ou seja, o nosso pipeline concorda com uma
 * biblioteca independente ao arcosegundo. Foi assim que validámos a observação de
 * 2026-12-23 (ver CALIBRACAO-EWG1KG.md): a Lua não é a fonte do resíduo de 37′.
 *
 * Correr: npx tsx verify/ephemCheck.ts
 */
import { bodyTopo, moonInfo } from '../src/lib/astro';
import { LatLon } from '../src/lib/geo';

let fail = 0;
const ok = (cond: boolean, msg: string) => {
  console.log(`${cond ? 'OK   ' : 'FALHA'} ${msg}`);
  if (!cond) fail++;
};

const OBS: LatLon = { lat: 38.7535, lon: -8.9565, alt: 60 };

/** [ISO UTC, corpo, altGeométrica°, az°, altAparente°, distância topocêntrica km] — fonte: PyEphem. */
const ANCHORS: [string, 'Sol' | 'Lua', number, number, number, number][] = [
  // A observação real (Lua cheia, avião EWG1KG fotografado em frente ao disco)
  ['2026-12-23T18:38:35Z', 'Lua', 19.80612, 70.73048, 19.85003, 354787.7],
  ['2026-12-23T20:00:00Z', 'Lua', 34.58607, 81.01856, 34.60904, 353275.2],
  ['2026-12-24T02:15:00Z', 'Lua', 66.26466, 247.81675, 66.27162, 350876.3],
  ['2026-06-21T12:00:00Z', 'Sol', 72.71757, 149.66858, 72.72251, 152015677.1],
  // Corpos ABAIXO do horizonte: só a geometria é comparável (ver nota no fim)
  ['2026-12-23T18:38:35Z', 'Sol', -15.07022, 251.83276, -15.07022, 147147420.1],
  ['2026-06-21T12:00:00Z', 'Lua', -4.08232, 87.41096, -2.60699, 386467.6],
];

const TOL_AZ_ARCSEC = 15;
const TOL_EL_GEO_ARCSEC = 15;
const TOL_EL_AP_ARCSEC = 60; // modelos de refracção diferem alguns segundos de arco
const TOL_DIST_REL = 1e-3;

console.log('Âncoras externas (PyEphem) — bodyTopo contra implementação independente\n');
for (const [iso, target, altGeo, az, altAp, dist] of ANCHORS) {
  const t = new Date(iso);
  const b = bodyTopo(target, t, OBS);
  const dAz = Math.abs(((b.az - az + 540) % 360) - 180) * 3600;
  const dElGeo = Math.abs(b.elGeo - altGeo) * 3600;
  const dDist = Math.abs(b.distKm - dist) / dist;
  const tag = `${iso} ${target}`;
  ok(dAz <= TOL_AZ_ARCSEC, `${tag}: az Δ=${dAz.toFixed(1)}″ (tol ${TOL_AZ_ARCSEC}″)`);
  ok(dElGeo <= TOL_EL_GEO_ARCSEC, `${tag}: alt.geom Δ=${dElGeo.toFixed(1)}″ (tol ${TOL_EL_GEO_ARCSEC}″)`);
  ok(dDist <= TOL_DIST_REL, `${tag}: distância Δ=${(dDist * 100).toFixed(4)}% (tol ${(TOL_DIST_REL * 100).toFixed(2)}%)`);
  if (altGeo >= 3) {
    const dElAp = Math.abs(b.el - altAp) * 3600;
    ok(dElAp <= TOL_EL_AP_ARCSEC, `${tag}: alt.aparente Δ=${dElAp.toFixed(1)}″ (tol ${TOL_EL_AP_ARCSEC}″)`);
  } else {
    // Abaixo do horizonte a refracção não tem caminho físico: o nosso modelo ainda levanta
    // o corpo (~0,5° a −15°), o PyEphem extrapola outra fórmula. Nada disto chega ao ecrã
    // (a app decide "acima/abaixo do horizonte" pelo sinal), mas fica registado o limite.
    ok(b.el < 0, `${tag}: continua abaixo do horizonte (el=${b.el.toFixed(2)}°) — refracção não inventa um nascer`);
    ok(Math.abs(b.el - b.elGeo) <= 1.5, `${tag}: levantamento aparente |Δ|=${Math.abs(b.el - b.elGeo).toFixed(2)}° ≤ 1,5° (limite conhecido)`);
  }
}

// A observação de 23/12/2026 foi numa Lua CHEIA — ancora a data do evento (EXIF).
const mi = moonInfo(new Date('2026-12-23T18:38:35Z'));
// A cheia exata é um instante: às 18:38:35 a iluminação é 99,7% — visualmente cheia
// (é o que a foto mostra: disco completo, sem terminador).
ok(mi.illum >= 0.99, `fase em 2026-12-23T18:38:35Z = ${(mi.illum * 100).toFixed(1)}% (foto mostra disco completo)`);

// Escala da foto: raio aparente 16,83′ é o "régua" que deu 2,322″/px nas imagens.
const br = bodyTopo('Lua', new Date('2026-12-23T18:38:35Z'), OBS).radiusDeg * 60;
ok(Math.abs(br - 16.835) < 0.02, `raio aparente da Lua = ${br.toFixed(3)}′ (medido no código 16,835′; régua da foto)`);

console.log(fail === 0 ? '\nEFEMÉRIDE OK' : `\n${fail} FALHAS`);
process.exit(fail === 0 ? 0 : 1);
