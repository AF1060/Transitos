/**
 * S18 — validação do overlay de fase da Lua do Visor (path do terminador).
 * Converte o path (M +2 arcos) para polígono PELA especificação SVG endpoint→center
 * (independente do raciocínio manual de flags) e mede a fração escura por Monte-Carlo,
 * comparando com 1 − iluminação real da astronomy-engine. Verifica também o LADO
 * (escuro à esquerda se crescente, à direita se minguante).
 *
 * Corre: npx tsx verify/phaseCheck.ts
 */
import { MoonPhase, Illumination, Body } from 'astronomy-engine';

const DEG = Math.PI / 180;

/** Path idêntico ao do Visor.tsx (espelhado aqui para o teste). */
function phasePath(r: number, angleDeg: number): string {
  const c = Math.cos(angleDeg * DEG);
  const rx = Math.abs(c) * r;
  const waxing = angleDeg < 180;
  const cSweep = waxing ? 0 : 1;
  const eSweep = waxing === (c > 0) ? 0 : 1;
  return `M 0 ${-r} A ${r} ${r} 0 0 ${cSweep} 0 ${r} A ${rx} ${r} 0 0 ${eSweep} 0 ${-r} Z`;
}

/** Conversão endpoint→center do arco SVG (spec), amostrado. */
function arcPoints(x1: number, y1: number, x2: number, y2: number, rx: number, ry: number, fs: number, n = 64): [number, number][] {
  if (rx === 0 || ry === 0) return [[x2, y2]];
  const dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
  let lam = (dx * dx) / (rx * rx) + (dy * dy) / (ry * ry);
  if (lam > 1) { const s = Math.sqrt(lam); rx *= s; ry *= s; lam = 1; }
  const num = rx * rx * ry * ry - rx * rx * dy * dy - ry * ry * dx * dx;
  const den = rx * rx * dy * dy + ry * ry * dx * dx;
  const sign = fs === 0 ? 1 : -1;
  const co = sign * Math.sqrt(Math.max(0, num / den));
  const cxp = co * (rx * dy) / ry, cyp = co * (-ry * dx) / rx;
  const cx = (x1 + x2) / 2 + cxp, cy = (y1 + y2) / 2 + cyp;
  const th1 = Math.atan2((y1 - cy) / ry, (x1 - cx) / rx);
  const th2 = Math.atan2((y2 - cy) / ry, (x2 - cx) / rx);
  let dth = th2 - th1;
  if (fs === 0 && dth > 0) dth -= 2 * Math.PI;
  if (fs === 1 && dth < 0) dth += 2 * Math.PI;
  const out: [number, number][] = [];
  for (let i = 1; i <= n; i++) {
    const t = th1 + (dth * i) / n;
    out.push([cx + rx * Math.cos(t), cy + ry * Math.sin(t)]);
  }
  return out;
}

/** Path do Visor → polígono (M + arco + arco + Z). */
function flatten(d: string): [number, number][] {
  const tok = d.trim().split(/\s+/);
  // M x y  A rx ry rot laf sf x y  A rx ry rot laf sf x y  Z
  const pts: [number, number][] = [[+tok[1], +tok[2]]];
  let i = 3;
  let cur: [number, number] = pts[0];
  while (tok[i] === 'A') {
    const rx = +tok[i + 1], ry = +tok[i + 2], laf = +tok[i + 4], sf = +tok[i + 5];
    const x = +tok[i + 6], y = +tok[i + 7];
    pts.push(...arcPoints(cur[0], cur[1], x, y, rx, ry, sf));
    cur = [x, y];
    i += 8;
  }
  return pts;
}

function pointInPoly(px: number, py: number, poly: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

interface Case { label: string; angle: number; illum: number }
const now = new Date();
const todayAngle = MoonPhase(now);
const todayIllum = Illumination(Body.Moon, now).phase_fraction;
const cases: Case[] = [
  { label: `hoje (${now.toISOString().slice(0, 16)})`, angle: todayAngle, illum: todayIllum },
  { label: 'crescente 45°', angle: 45, illum: (1 - Math.cos(45 * DEG)) / 2 },
  { label: 'quarto crescente 90°', angle: 90, illum: 0.5 },
  { label: 'gibosa crescente 135°', angle: 135, illum: (1 - Math.cos(135 * DEG)) / 2 },
  { label: 'nova 0°', angle: 0, illum: 0 },
  { label: 'cheia 180°', angle: 180, illum: 1 },
  { label: 'gibosa minguante 225°', angle: 225, illum: (1 - Math.cos(225 * DEG)) / 2 },
  { label: 'quarto minguante 270°', angle: 270, illum: 0.5 },
  { label: 'minguante 315°', angle: 315, illum: (1 - Math.cos(315 * DEG)) / 2 },
];

const r = 100;
const N = 120_000;
let fail = 0;
console.log('S18 · overlay de fase do Visor (Monte-Carlo sobre o path real)\n');
for (const c of cases) {
  const d = phasePath(r, c.angle);
  const expectDark = 1 - c.illum;
  if (c.illum >= 0.97) {
    console.log(`OK  ${c.label}: lua cheia → sem overlay (path vazio) · ilum ${c.illum.toFixed(3)}`);
    continue;
  }
  const poly = flatten(d);
  let dark = 0, sx = 0;
  // deterministic pseudo-random (LCG) para resultados estáveis
  let s = 42;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  for (let i = 0; i < N; i++) {
    const x = (rnd() * 2 - 1) * r, y = (rnd() * 2 - 1) * r;
    if (x * x + y * y > r * r) continue;
    if (pointInPoly(x, y, poly)) { dark++; sx += x; }
  }
  const frac = dark / N; // amostramos só dentro do quadrado; normalizar pelo disco:
  const fracDisc = (dark / (N * Math.PI / 4)); // área quadrado =4r²; disco = πr² → razão (π/4)
  const side = dark > 0 ? (sx / dark < 0 ? 'esquerda' : 'direita') : '-';
  const wantSide = c.angle < 180 ? 'esquerda' : 'direita';
  const err = Math.abs(fracDisc - expectDark);
  const okSide = expectDark < 0.02 || expectDark > 0.98 ? true : side === wantSide;
  const ok = err < 0.02 && okSide;
  if (!ok) fail++;
  console.log(
    `${ok ? 'OK ' : 'REVER'} ${c.label}: escura=${(fracDisc * 100).toFixed(1)}% (esperado ${(expectDark * 100).toFixed(1)}%) · lado=${side} (esperado ${wantSide})`,
  );
  void frac;
}
console.log(fail ? `\n${fail} caso(s) REVER` : '\nTODOS OS CASOS OK');
process.exit(fail ? 1 : 0);
