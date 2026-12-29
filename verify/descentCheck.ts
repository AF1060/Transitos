/**
 * Testes da descida/subida na previsão — "o avião aterra antes de chegar ao disco?".
 *
 * O que fixa (o defeito que o utilizador viu: notificações a 10 min de aviões em aproximação):
 *   D1  `touchdownMs` — nada para quem sobe, mantém-se, ou está em terra; e o valor certo
 *       para quem desce (conversão m/s, não km/s);
 *   D2  controlo: o MESMO avião a manter altitude entra no disco a +8 min;
 *   D3  o mesmo avião a descer 25 m/s (aterra aos +6,5 min, antes do cruzamento) → sem
 *       previsão nenhuma. Antes a altitude saturava em 0 e ele deslizava pelo chão;
 *   D4  a descer devagar (aterra depois do cruzamento) → prevê-se, mas nunca para lá do chão;
 *   D5  já em terra → sem previsão;
 *   D6  a subir → não é truncado.
 *
 * Correr: npx tsx verify/descentCheck.ts
 */
import { bodyTopo } from '../src/lib/astro';
import { destination } from '../src/lib/geo';
import { predict, touchdownMs, type Plane } from '../src/lib/aircraft';

let fail = 0;
const ok = (cond: boolean, msg: string) => {
  console.log(`${cond ? 'OK   ' : 'FALHA'} ${msg}`);
  if (!cond) fail++;
};

const HOME = { lat: 38.7535, lon: -8.9565, alt: 60 }; // Aljubarrota
const GROUND_KM = 0.11; // altura do observador (m + geoide), a mesma que o predict usa
const now = Date.UTC(2026, 11, 28, 15, 0, 0);
const sun = bodyTopo('Sol', new Date(now), HOME);

// Geometria de um cruzamento real a ~8 min: o avião vem de 96 km, a 200 m/s, transversal à
// linha de vista do Sol, e passa exactamente no centro do disco se mantiver a altitude.
const ALT = 10_000; // m
const V = 200; // m/s
const LEAD_S = 480; // 8 min
const dKm = ALT / Math.tan((sun.el * Math.PI) / 180) / 1000;
const cross = destination(HOME, sun.az, dKm);
const TRACK = (sun.az + 90) % 360;
const start = destination(cross, (TRACK + 180) % 360, (V * LEAD_S) / 1000);
const planeWith = (vrate: number, altM = ALT): Plane => ({
  icao24: '4caf00', callsign: 'TESTE', typeCode: 'A320', posTime: now / 1000 - 3,
  lat: start.lat, lon: start.lon, altM, velocity: V, track: TRACK, vrate,
});
const mins = (ms: number | null) => (ms === null ? 'null' : `${((ms - now) / 1000).toFixed(0)} s`);

// ── D1: quando é que ele chega ao chão ───────────────────────────────────────
ok(touchdownMs(planeWith(0), GROUND_KM) === null, 'D1 a manter altitude → não há aterragem');
ok(touchdownMs(planeWith(8), GROUND_KM) === null, 'D1 a subir → não há aterragem');
ok(touchdownMs(planeWith(-0.02), GROUND_KM) === null, 'D1 descida desprezável → não conta');
// A descida começa no instante do fixo (posTime = now − 3 s).
const exp = (vrate: number) => (ALT - GROUND_KM * 1000) / -vrate - 3;
const tdSlow = touchdownMs(planeWith(-5), GROUND_KM);
ok(tdSlow !== null && Math.abs((tdSlow - now) / 1000 - exp(-5)) < 0.5, `D1 a descer 5 m/s de 10 km → aterra a ${mins(tdSlow)} (esperado ${exp(-5).toFixed(0)} s)`);
const tdFast = touchdownMs(planeWith(-25), GROUND_KM);
ok(tdFast !== null && Math.abs((tdFast - now) / 1000 - exp(-25)) < 0.5, `D1 a descer 25 m/s → aterra a ${mins(tdFast)} (esperado ${exp(-25).toFixed(0)} s)`);
ok(touchdownMs(planeWith(-3, 50), GROUND_KM)! <= now, 'D1 já em terra (50 m, abaixo do observador) → aterragem no passado');

// ── D2: controlo — o cruzamento existe mesmo ─────────────────────────────────
const nivel = predict(planeWith(0), HOME, 'Sol', now);
ok(nivel !== null, 'D2 a manter altitude → há previsão');
ok(nivel !== null && nivel.entry !== null, 'D2 a manter altitude → entra no disco');
ok(
  nivel !== null && Math.abs((nivel.entry! - now) / 1000 - LEAD_S) < 20,
  `D2 entrada prevista a ${nivel === null ? '-' : mins(nivel.entry)} (esperado ~${LEAD_S} s)`,
);
ok(nivel !== null && nivel.minSep < 0.5, `D2 passa a ${nivel === null ? '-' : nivel.minSep.toFixed(2)}° do centro`);

// ── D3: aterra ANTES do cruzamento → não há previsão ─────────────────────────
// Era este o defeito: com o Sol a 20°, este avião aparecia como candidato a tapar o disco
// a 8 min de distância, quando na verdade está a aterrar.
const aterraAntes = predict(planeWith(-25), HOME, 'Sol', now);
ok(aterraAntes === null, `D3 aterra aos ${mins(tdFast)} (antes do cruzamento) → nenhuma previsão`);

// ── D4: aterra DEPOIS do cruzamento → prevê-se, mas não para lá do chão ──────
const lento = predict(planeWith(-5), HOME, 'Sol', now, 30, undefined, 3600);
ok(lento !== null, 'D4 a descer devagar, com 1 h de janela → continua a haver previsão');
ok(
  lento !== null && lento.closest <= tdSlow!,
  `D4 o instante previsto (${lento === null ? '-' : mins(lento.closest)}) nunca passa da aterragem (${mins(tdSlow)})`,
);

// ── D5: já em terra ─────────────────────────────────────────────────────────
ok(predict(planeWith(-3, 50), HOME, 'Sol', now) === null, 'D5 avião já em terra → sem previsão');

// ── D6: a subir ─────────────────────────────────────────────────────────────
const sobe = predict(planeWith(8), HOME, 'Sol', now);
ok(sobe !== null, 'D6 a subir → a previsão não é cortada pela aterragem');
ok(
  sobe !== null && sobe.minSep > nivel!.minSep,
  `D6 a subir passa mais alto (sep ${sobe === null ? '-' : sobe.minSep.toFixed(2)}° > ${nivel!.minSep.toFixed(2)}°)`,
);
ok(touchdownMs(planeWith(-5, 10_000), GROUND_KM)! > now, 'D6 a aterragem é sempre no futuro');

console.log(fail === 0 ? '\nTODAS AS VERIFICAÇÕES OK' : `\n${fail} FALHAS`);
process.exit(fail === 0 ? 0 : 1);
