import * as Astronomy from 'astronomy-engine';
import { DEG, Vec, LatLon, obsEcef, enuVec, azElFromEnu, len } from './_geo';

export type Target = 'Sol' | 'Lua';
const AU_KM = 149597870.7;
const RADIUS_KM: Record<Target, number> = { Sol: 695700, Lua: 1737.4 }; // Sol: nominal IAU (696000 era ~0,00013° maior)
const bodyOf = (t: Target) => (t === 'Sol' ? Astronomy.Body.Sun : Astronomy.Body.Moon);

const STEP = 300_000;
const caches: Record<Target, Map<number, Vec>> = { Sol: new Map(), Lua: new Map() };

function eqdAt(target: Target, k: number): Vec {
  const c = caches[target];
  let v = c.get(k);
  if (!v) {
    const t = Astronomy.MakeTime(new Date(k * STEP));
    const g = Astronomy.GeoVector(bodyOf(target), t, true);
    const q = Astronomy.RotateVector(Astronomy.Rotation_EQJ_EQD(t), g);
    v = [q.x * AU_KM, q.y * AU_KM, q.z * AU_KM];
    if (c.size > 20000) c.clear();
    c.set(k, v);
  }
  return v;
}

/** Posição geofixa do Sol ou da Lua (km), no frame terrestre verdadeiro de data (GAST). */
export function bodyEcefKm(target: Target, date: Date): Vec {
  const ms = date.getTime();
  const k = Math.floor(ms / STEP);
  const a = eqdAt(target, k);
  const b = eqdAt(target, k + 1);
  const f = (ms - k * STEP) / STEP;
  const x = a[0] + (b[0] - a[0]) * f, y = a[1] + (b[1] - a[1]) * f, z = a[2] + (b[2] - a[2]) * f;
  // GAST (hora sidereal aparente de Greenwich), não GMST: o vector está no frame de equinócio
  // VERDADEIRO de data (Rotation_EQJ_EQD), por isso a rotação tem de incluir a equação dos
  // equinócios (±17″ ≈ 0,005°). Com GMST o corpo ficava sistematicamente deslocado ~0,002°.
  const th = Astronomy.SiderealTime(date) * 15 * DEG;
  return [Math.cos(th) * x + Math.sin(th) * y, -Math.sin(th) * x + Math.cos(th) * y, z];
}

export interface BodyState {
  az: number;
  el: number;
  /** Elevação GEOMÉTRICA (sem refracção) — `el` é a aparente, onde o corpo aparece. */
  elGeo: number;
  distKm: number;
  radiusDeg: number;
  diamDeg: number;
  enu: Vec;
}

// ── Refracção atmosférica ─────────────────────────────────────────────────────
// A luz do Sol/Lua atravessa a atmosfera toda e é levantada pela refracção total
// (~9,7′ a 5°, ~5,4′ a 10°, ~1,7′ a 30°). A luz de um avião só atravessa o ar ABAIXO
// dele, por isso recebe só uma fracção desse levantamento — para refractividade com
// decaimento exponencial (altura de escala 8 km), um alvo dh metros acima do
// observador recebe f(x) = 1 − e^−x − (1 − e^−x(1+x))/x, x = dh/8000:
// ~6 % a 1 km, ~17 % a 3 km, 43 % a 10 km. Tratar ambos igual ("a refracção
// cancela-se") deixava aviões baixos ~0,15° altos face a um corpo baixo — testado
// em campo por Deliaz/plane-transit: o tom terminava 3–5 s antes do cruzamento real.

/** Refracção total (graus) para uma elevação geométrica: onde o corpo APARECE. */
export const bodyLiftDeg = (geoElDeg: number) => Astronomy.Refraction('normal', geoElDeg);

/** Fração da refracção que um alvo `dhM` metros acima do observador recebe. */
export function refrShare(dhM: number): number {
  const x = Math.max(dhM, 1) / 8000;
  const e = Math.exp(-x);
  return 1 - e - (1 - e * (1 + x)) / x;
}

/** Levantamento aparente (graus) de um avião/satélite a `dhM` m acima do observador. */
export const planeLiftDeg = (geoElDeg: number, dhM: number) => bodyLiftDeg(geoElDeg) * refrShare(dhM);

/** Eleva um vector ENU por `deltaDeg` (só a elevação; o módulo — a distância — preserva-se). */
export function liftEnu(v: Vec, deltaDeg: number): Vec {
  const r = len(v);
  if (r === 0 || deltaDeg === 0) return v;
  const el = Math.asin(Math.max(-1, Math.min(1, v[2] / r)));
  const az = Math.atan2(v[0], v[1]);
  const el2 = el + deltaDeg * DEG;
  const c = Math.cos(el2);
  return [r * c * Math.sin(az), r * c * Math.cos(az), r * Math.sin(el2)];
}

/** Posição aparente do corpo: elevação geométrica + refracção total (onde se vê). */
export function bodyTopo(target: Target, date: Date, obs: LatLon): BodyState {
  const oe = obsEcef(obs); // inclui a altitude do observador (obs.alt, m, + geoide EGM96)
  const enuGeo = enuVec(obs, oe, bodyEcefKm(target, date));
  const { el: elGeo, range } = azElFromEnu(enuGeo);
  const enu = liftEnu(enuGeo, bodyLiftDeg(elGeo));
  const { az, el } = azElFromEnu(enu);
  const r = Math.asin(RADIUS_KM[target] / range) / DEG;
  return { az, el, elGeo, distKm: range, radiusDeg: r, diamDeg: 2 * r, enu };
}

/**
 * Nome da fase a partir da FRACÇÃO ILUMINADA (o que se vê), com a direcção (a crescer ou a
 * minguar) dada pelo ângulo Sol-Lua.
 *
 * Antes usava-se `names[Math.round(angle / 45) % 8]`: dividia a volta em 8 fatias iguais. O
 * problema é que o ângulo e a fracção iluminada não andam ao mesmo ritmo (a órbita é elíptica):
 * em 2026-12-29 o ângulo já valia 254° — a fatia "Quarto Minguante" — quando o disco ainda
 * estava 64 % iluminado, que é uma gibosa. Resultado: a app dizia "Quarto Minguante" com um
 * disco claramente giboso. As fatias abaixo são em iluminação, por isso o nome nunca contradiz
 * o desenho (nem a opacidade, que também vem da iluminação).
 */
export function moonPhaseName(angleDeg: number, illum: number): string {
  const waning = angleDeg >= 180;
  if (illum < 0.02) return 'Lua Nova';
  if (illum > 0.98) return 'Lua Cheia';
  if (illum < 0.34) return waning ? 'Minguante' : 'Crescente';
  if (illum < 0.66) return waning ? 'Quarto Minguante' : 'Quarto Crescente';
  return waning ? 'Minguante Gibosa' : 'Crescente Gibosa';
}

export function moonInfo(date: Date) {
  const t = Astronomy.MakeTime(date);
  const illum = Astronomy.Illumination(Astronomy.Body.Moon, t).phase_fraction;
  const angle = Astronomy.MoonPhase(t);
  const name = moonPhaseName(angle, illum);
  const waxing = angle < 180;
  return { illum, angle, name, waxing };
}

export function riseSet(target: Target, date: Date, obs: LatLon, fromNow = false) {
  const o = new Astronomy.Observer(obs.lat, obs.lon, obs.alt ?? 0);
  // fromNow = PRÓXIMO nascer/pôr a partir deste instante (SkyChart: às 23 h mostra o
  // nascer de amanhã — antes, o nascer de hoje já passado era o único do resultado e
  // ficava escondido). Sem fromNow, mantém a janela do dia local (cartão "agora").
  const start = new Date(date);
  if (!fromNow) start.setHours(0, 0, 0, 0);
  const rise = Astronomy.SearchRiseSet(bodyOf(target), o, +1, start, 1);
  const set = Astronomy.SearchRiseSet(bodyOf(target), o, -1, start, 1);
  return { rise: rise?.date ?? null, set: set?.date ?? null };
}

export const SENSORS: Record<string, [number, number]> = {
  'Micro 4/3': [17.3, 13],
  'APS-C': [23.5, 15.6],
  'Full Frame': [36, 24],
};

export function fieldOfView(focalMm: number, sensor: string) {
  const [w, h] = SENSORS[sensor] ?? SENSORS['Micro 4/3'];
  return { w: (2 * Math.atan(w / (2 * focalMm))) / DEG, h: (2 * Math.atan(h / (2 * focalMm))) / DEG };
}
