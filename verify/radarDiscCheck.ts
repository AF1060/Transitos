/**
 * Testes da orientação do radar e do filtro "perto do disco".
 *
 * O radar não é um mapa: é o céu visto de frente, olhando para Sul. O que fixa:
 *   R1  Sul no topo, Norte em baixo, Este à esquerda, Oeste à direita;
 *   R2  o azimute continua a crescer no sentido horário (rotação, não espelho);
 *   R3  o nariz do avião aponta no rumo dele, na mesma convenção do R1 —
 *       e um avião que voa para Este mexe-se para a esquerda, como o Sol;
 *   R4  as distâncias não se deformam: 40 km a 0° e a 180° ficam à mesma distância
 *       do centro do radar.
 *
 * Correr: npx tsx verify/radarDiscCheck.ts
 */
import { NEAR_SEP_DEG, isNearDisc, type PlanePrediction } from '../src/lib/aircraft';
import { radarSymbol } from '../src/lib/radar';
import { PLANE_PATH, RADAR_CARDINALS, radarScreenHeadingDeg, radarXY } from '../src/lib/radar';

let fail = 0;
const ok = (cond: boolean, msg: string) => {
  console.log(`${cond ? 'OK   ' : 'FALHA'} ${msg}`);
  if (!cond) fail++;
};

const R = 100;
const KM = 80;
const eps = 1e-9;
const near = (a: number, b: number, tol = 1e-9) => Math.abs(a - b) <= tol;
/** Ponto do ecrã em unidades de `R`, y para baixo (SVG). */
const at = (distKm: number, brg: number) => {
  const q = radarXY(distKm, brg, KM, R);
  return { x: q.x, y: q.y, r: Math.hypot(q.x, q.y) };
};

// ── R1: os pontos cardeais ───────────────────────────────────────────────────
const S = at(KM, 180);
const N = at(KM, 0);
const E = at(KM, 90);
const O = at(KM, 270);
ok(near(S.x, 0) && S.y < -R + eps, 'R1 Sul no topo');
ok(near(N.x, 0) && N.y > R - eps, 'R1 Norte em baixo');
ok(E.x < -R + eps && near(E.y, 0), 'R1 Este à esquerda');
ok(O.x > R - eps && near(O.y, 0), 'R1 Oeste à direita');
ok(
  RADAR_CARDINALS.length === 4 &&
    RADAR_CARDINALS.map((c) => c.label).sort().join('') === 'ENOS' &&
    RADAR_CARDINALS.every((c) => near(at(KM, c.az).r, R)),
  'R1 os quatro rótulos (N, E, S, O) caem todos no anel exterior',
);

// ── R2: sentido de rotação ───────────────────────────────────────────────────
// Azimute a crescer (0 → 90 → 180 → 270) tem de andar no sentido horário no ecrã.
const passo = [0, 90, 180, 270].map((az) => {
  const a = at(KM, az);
  const b = at(KM, az + 10);
  return a.x * b.y - a.y * b.x; // produto externo (z): > 0 = sentido horário no ecrã
});
ok(passo.every((z) => z > 0), 'R2 azimute cresce no sentido horário (rotação de 180°, não espelho)');

// ── R3: o nariz do avião ─────────────────────────────────────────────────────
// O desenho tem o nariz em (0, −1); rodado de θ fica em (sin θ, −cos θ).
const nose = (track: number) => {
  const t = (radarScreenHeadingDeg(track) * Math.PI) / 180;
  return { x: Math.sin(t), y: -Math.cos(t) };
};
const dir = (brg: number) => {
  const q = radarXY(1, brg, 1, 1);
  const n = Math.hypot(q.x, q.y);
  return { x: q.x / n, y: q.y / n };
};
for (const h of [0, 37, 90, 135, 180, 250, 315]) {
  const n = nose(h);
  const d = dir(h);
  ok(near(n.x, d.x, 1e-9) && near(n.y, d.y, 1e-9), `R3 rumo ${h}°: nariz alinhado com a direção no radar`);
}
const este = nose(90);
ok(este.x < -0.999, 'R3 avião a voar para Este aponta para a esquerda (como o Sol a nascer)');
const sul = nose(180);
ok(sul.y < -0.999, 'R3 avião a voar para Sul aponta para o topo');

// ── R4: escala uniforme em todas as direções ─────────────────────────────────
const raios = [0, 45, 90, 135, 180, 225, 270, 315].map((az) => at(40, az).r);
ok(raios.every((r) => near(r, (40 / KM) * R, 1e-9)), 'R4 40 km ficam sempre à mesma distância do centro');

// ── R5: o desenho é um avião e cabe no radar ─────────────────────────────────
const nums = PLANE_PATH.match(/-?\d+(\.\d+)?/g)!.map(Number);
const xs = nums.filter((_, i) => i % 2 === 0);
const ys = nums.filter((_, i) => i % 2 === 1);
const w = Math.max(...xs) - Math.min(...xs);
const h = Math.max(...ys) - Math.min(...ys);
ok(w > 4 && w < 8 && h > 5 && h < 9, `R5 silhueta com ${w.toFixed(1)}×${h.toFixed(1)} unidades (legível e pequena)`);

// ── R6: o filtro "perto do disco" ────────────────────────────────────────────
const pred = (over: Partial<PlanePrediction> = {}): PlanePrediction =>
  ({
    closest: 0, minSep: 0.2, entry: null, marginEntry: null, inDiscS: 0, errDeg: 0.3, errS: 1,
    rangeKm: 10, confidence: 'alta', trust: 'alta', radiusDeg: 0.28, alternatives: [],
    sizePct: 30, wingKnown: true,
    plane: { icao24: 'x', callsign: 'X', typeCode: 'A320', posTime: 0, lat: 0, lon: 0, altM: 0, velocity: 0, track: 0, vrate: 0 },
    ...over,
  }) as PlanePrediction;
ok(NEAR_SEP_DEG === 8, 'R6 limite de 8° ao centro do disco (era 15° até 2026-12-29)');
ok(isNearDisc(pred({ entry: 1 })), 'R6 entra no disco (mesmo a 114°? não: entry manda)');
ok(isNearDisc(pred({ minSep: 0.5 })), 'R6 a 0,5° do centro → perto');
ok(isNearDisc(pred({ minSep: 3.54 })), 'R6 a 3,5° (TAP1906, 28/12) continua a entrar');
ok(isNearDisc(pred({ minSep: 5.14 })), 'R6 a 5,1° (RYR90GC, 28/12) continua a entrar');
ok(isNearDisc(pred({ minSep: 8 })), 'R6 a 8° do centro → perto (limite incluído)');
ok(!isNearDisc(pred({ minSep: 9 })), 'R6 a 9° do centro → longe');
ok(!isNearDisc(pred({ minSep: 12 })), 'R6 a 12° do centro → longe (antes entrava com o limite de 15°)');
ok(!isNearDisc(pred({ minSep: 114 })), 'R6 a 114° do centro (a levantar do aeroporto) → longe');

// ── R7: símbolo do radar (híbrido, decisão de 2026-12-29) ────────────────────
// Com ~100 aviões no ecrã, uma silhueta para cada um tapava o disco: silhueta só para quem
// vai passar na banda; o resto são pontos.
ok(radarSymbol(true) === 'silhueta', 'R7 quem vai passar na banda → silhueta');
ok(radarSymbol(false) === 'ponto', 'R7 o resto do tráfego → ponto');
ok(radarSymbol(isNearDisc(pred({ entry: 1 }))) === 'silhueta', 'R7 a regra do desenho segue `isNearDisc` (cruza o disco)');
ok(radarSymbol(isNearDisc(pred({ minSep: 5 }))) === 'silhueta', 'R7 a regra do desenho segue `isNearDisc` (5° do centro)');
ok(radarSymbol(isNearDisc(pred({ minSep: 30 }))) === 'ponto', 'R7 a 30° do centro → ponto');

console.log(fail === 0 ? '\nTODAS AS VERIFICAÇÕES OK' : `\n${fail} FALHAS`);
process.exit(fail === 0 ? 0 : 1);
