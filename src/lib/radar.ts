/**
 * Projeção do radar de aviões.
 *
 * O radar não é um mapa visto de cima: é o céu visto de frente. Em Portugal (hemisfério
 * norte) olha-se para o **Sul** para ver o Sol culminar, por isso o Sul fica no topo,
 * o Este à esquerda e o Oeste à direita — assim o movimento aparente do Sol (nasce à
 * esquerda, sobe, põe-se à direita) lê-se da esquerda para a direita, como no céu.
 *
 * A transformação é uma rotação de 180° do mapa normal (N no topo, E à direita), não um
 * espelho: o sentido de rotação dos azimutes (horário) mantém-se, e um avião que voa para
 * Este aparece a mover-se para a esquerda — como o Sol.
 */

export interface RadarPt {
  x: number;
  y: number;
}

/**
 * Posição no ecrã (unidades do viewBox, y para baixo) de um ponto a `dist` km do
 * observador no azimute `brg`, num radar com raio `km` km = `R` unidades.
 */
export function radarXY(dist: number, brg: number, km: number, R = 100): RadarPt {
  const r = (dist / km) * R;
  const b = (brg * Math.PI) / 180;
  return { x: -r * Math.sin(b), y: r * Math.cos(b) };
}

/**
 * Ângulo (graus, sentido horário do SVG) para rodar um avião desenhado com o nariz a
 * apontar para cima, de modo a que o nariz aponte no rumo `track`.
 *
 * radarXY põe o vector unitário do azimute a (−sin, +cos); o nariz em (0, −1) rodado de
 * θ fica em (sin θ, −cos θ). Igualando: θ = 180° + track.
 */
export function radarScreenHeadingDeg(track: number): number {
  return 180 + track;
}

/**
 * Como desenhar cada avião no radar.
 *
 * Com ~100 aviões no ecrã de 80 km, uma silhueta para cada um enchia o radar de "bichos" e
 * o disco deixava de mandar. A regra (decisão do utilizador, 2026-12-29): **silhueta só para
 * quem vai passar na banda do disco**; todo o resto é um **ponto** com um traço curto do rumo
 * — informa sem competir. Ver `isNearDisc` em aircraft.ts.
 */
export type RadarSymbol = 'silhueta' | 'ponto';
export const radarSymbol = (passesNearDisc: boolean): RadarSymbol =>
  (passesNearDisc ? 'silhueta' : 'ponto');

/** Pontos cardeais por azimute (o texto é colocado com `radarXY`). */
export const RADAR_CARDINALS: { label: string; az: number }[] = [
  { label: 'S', az: 180 },
  { label: 'O', az: 270 },
  { label: 'N', az: 0 },
  { label: 'E', az: 90 },
];

/**
 * Silhueta de avião com o nariz para cima (unidades do viewBox, ~6×7). Pequena de
 * propósito: no radar os aviões distam uns dos outros poucos pixels.
 */
export const PLANE_PATH =
  'M0,-3.2 L0.55,-1.1 L2.6,0.6 L2.6,1.15 L0.55,0.75 L0.55,2.2 L1.5,2.9 L1.5,3.4 ' +
  'L0,2.9 L-1.5,3.4 L-1.5,2.9 L-0.55,2.2 L-0.55,0.75 L-2.6,1.15 L-2.6,0.6 L-0.55,-1.1 Z';
