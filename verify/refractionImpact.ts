// One-off: quantify (a) differential refraction and (b) geoid/datum effects for Lisbon,
// per plane-transit's model (engine.js + AGENTS.md field tests). Not part of the suite.
import { createRequire } from 'module';
import * as Astronomy from 'astronomy-engine';

const require = createRequire(import.meta.url);
const { geoidAt } = require('/tmp/plane-transit/geoid.js');

// plane-transit's refrShare: fraction of the full refraction a target at height dh
// receives (exponential refractivity, scale height 8 km).
function refrShare(dhM: number): number {
  const x = Math.max(dhM, 1) / 8000;
  return 1 - Math.exp(-x) - (1 - Math.exp(-x) * (1 + x)) / x;
}

const R2D = 180 / Math.PI, D2R = Math.PI / 180;
const lat = 38.7223, lon = -9.1393, obsAltM = 100; // Lisboa (DEFAULT_SETTINGS)

console.log('== (a) Differential refraction: body full, plane share(dh) ==');
console.log('el_true  R_full[deg]  R_full[arcmin]  share3km  share10km  diff@3km[deg]  diff@10km[deg]  t_err@10km(0.05deg/s)  siteShift@10km[m]');
for (const el of [3, 5, 10, 20, 30, 45]) {
  const R = Astronomy.Refraction('normal', el);          // DEGREES, true → apparent
  const Rdeg = R;
  const s3 = refrShare(3000), s10 = refrShare(10000);
  const d3 = Rdeg * (1 - s3), d10 = Rdeg * (1 - s10);
  const t10 = d10 / 0.05;                                  // s, slow rising pass (their field case)
  const h = 10, d = h / Math.tan(el * D2R);                // km to alignment point at 10 km alt
  const siteShift = h * 1000 * (d10 * D2R) / Math.pow(Math.sin(el * D2R), 2);
  console.log(
    `${String(el).padStart(3)}°   ${Rdeg.toFixed(4).padStart(8)}   ${(Rdeg * 60).toFixed(2).padStart(9)}   ${s3.toFixed(3).padStart(7)}  ${s10.toFixed(3).padStart(8)}   ` +
    `${d3.toFixed(4).padStart(10)}   ${d10.toFixed(4).padStart(11)}   ${t10.toFixed(2).padStart(9)} s        ${siteShift.toFixed(0).padStart(6)} m  (d=${d.toFixed(0)} km)`);
}

console.log('\n== (b) Geoid undulation (EGM96) around Portugal ==');
for (const [name, la, lo] of [
  ['Lisboa', 38.72, -9.14], ['Porto', 41.15, -8.61], ['Faro', 37.02, -7.93],
  ['Madrid', 40.42, -3.70], ['Amsterdam(pt-ref)', 52.37, 4.90],
] as const) {
  console.log(`${name.padEnd(18)} N = ${geoidAt(la, lo).toFixed(1)} m`);
}
const N = geoidAt(lat, lon);
console.log(`\nLisbon N = ${N.toFixed(1)} m → elevation error (deg):`);
for (const range of [10, 20, 30]) {
  const b = (N / (range * 1000)) * R2D; // rad → deg
  const tRise = b / 0.05;  // s, rising pass up=0.05 deg/s (side=0): t = b·up/(up²+side²)
  const tSide = b / 0.5;   // s, sideways pass side=0.5, up≈0: t = b·side/(side²)≈ b/side
  console.log(`  at ${range} km: Δel = ${b.toFixed(3)}°  → timing ${tRise.toFixed(1)} s (rising) / ${tSide.toFixed(2)} s (sideways)`);
}
console.log(`\nshare table: 1km=${refrShare(1000).toFixed(3)}  3km=${refrShare(3000).toFixed(3)}  6km=${refrShare(6000).toFixed(3)}  10km=${refrShare(10000).toFixed(3)}  12km=${refrShare(12000).toFixed(3)}`);
