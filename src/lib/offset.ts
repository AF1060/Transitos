import { DEG, Vec, LatLon, sub, norm, dot, cross, len, rayEarth, ecefToGeodetic, haversineKm, bearingDeg } from './geo';
export const OFFSET_FRAC = 2 / 3;
export interface OffsetBand {
  frac: number; centre: LatLon; below: LatLon; above: LatLon;
  halfWidthM: number; belowBrg: number; discCentreS: number; discEdgeS: number;
}
/**
 * Rotação EXATA de `deltaRad` no plano definido por `w` e `up` (projectando `up`
 * perpendicularmente a `w`). A versão `w + δ·up` só mudava a elevação por δ·cos(el)
 * — faltava 1/cos(el) e sobrava um residual de ~0,002° a elevações médias (é o
 * 0,00202° que o results-recheck mostrava desde à P2).
 */
export function tiltByEl(w: Vec, up: Vec, deltaRad: number): Vec {
  if (deltaRad === 0) return w;
  const wu = dot(w, up);
  const p: Vec = [up[0] - wu * w[0], up[1] - wu * w[1], up[2] - wu * w[2]];
  const pl = len(p);
  if (pl < 1e-9) return w;
  const c = Math.cos(deltaRad), s = Math.sin(deltaRad);
  return norm([w[0] * c + (p[0] / pl) * s, w[1] * c + (p[1] / pl) * s, w[2] * c + (p[2] / pl) * s]);
}
/**
 * Faixa onde o avião cruza o disco com deslocamento `frac·r` do centro.
 * `deltaRad` (rad) é a diferencial de refracção corpo−avião: inclina as raias para
 * que os pontos de solo correspondam ao alinhamento APARENTE (o corpo levantado pela
 * refracção total, o avião só pela fracção abaixo dele), não à geometria crua.
 */
export function offsetBand(pe: Vec, vel: Vec, be: Vec, radiusDeg: number, up: Vec, frac = OFFSET_FRAC, hKm = 0, deltaRad = 0): OffsetBand | null {
  const u = norm(sub(be, pe));
  const vp: Vec = [vel[0] - dot(vel, u) * u[0], vel[1] - dot(vel, u) * u[1], vel[2] - dot(vel, u) * u[2]];
  const speed = len(vp);
  if (speed < 1e-9) return null;
  const m: Vec = [vp[0] / speed, vp[1] / speed, vp[2] / speed];
  let n = norm(cross(u, m));
  if (dot(n, up) > 0) n = [-n[0], -n[1], -n[2]];
  const d = frac * radiusDeg * DEG;
  const [c, s] = [Math.cos(d), Math.sin(d)];
  const tilt = (w: Vec): Vec => (deltaRad !== 0 ? tiltByEl(w, up, deltaRad) : w);
  const ground = (sign: number): LatLon | null => {
    const w = tilt(norm([u[0] * c + sign * n[0] * s, u[1] * c + sign * n[1] * s, u[2] * c + sign * n[2] * s]));
    const g = rayEarth(pe, [-w[0], -w[1], -w[2]], hKm);
    return g ? ecefToGeodetic(g) : null;
  };
  const wgc = tilt(u);
  const gc = rayEarth(pe, [-wgc[0], -wgc[1], -wgc[2]], hKm);
  const below = ground(1), above = ground(-1);
  if (!gc || !below || !above) return null;
  const centre = ecefToGeodetic(gc);
  const angSpeed = speed / len(sub(pe, gc));
  const r = radiusDeg * DEG;
  return { frac, centre, below, above, halfWidthM: ((haversineKm(centre, below) + haversineKm(centre, above)) / 2) * 1000, belowBrg: bearingDeg(centre, below), discCentreS: (2 * r) / angSpeed, discEdgeS: (2 * r * Math.sqrt(1 - frac * frac)) / angSpeed };
}
