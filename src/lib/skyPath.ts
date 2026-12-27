/**
 * Geometria do gráfico "Horizonte" (SkyChart) — separada do componente para poder ser
 * testada sem browser (`verify/skyPathCheck.ts`).
 *
 * Duas decisões que não são óbvias, e que corrigem o defeito visível que o rasto tinha:
 *
 * 1. **Só se desenha a parte acima do horizonte.** Antes amostrava-se o dia civil inteiro
 *    (00:00→24:00) e cortava-se só na passagem pelo norte. Resultado: as duas pontas do
 *    rasto ficavam **soltas no meio do céu** — porque o Sol/Lua às 00:00 e às 24:00 não
 *    estão no mesmo sítio (~13°/dia para a Lua) — e a parte de baixo ficava colada ao
 *    fundo do gráfico por causa do clamp a −30°. Agora o rasto é um arco de horizonte a
 *    horizonte, com as pontas *em cima da linha* (ver 2).
 * 2. **O cruzamento do horizonte é interpolado**, não arredondado à amostra de 10 min:
 *    a ponta cai exatamente em el = 0. Sem isto sobrava um degrau de até 10 min de
 *    caminho (~2,5° na vertical) entre o fim da linha e o horizonte.
 */

import { bodyTopo, Target } from './astro';
import type { LatLon } from './geo';

export const ALT_MIN = -30;
export const ALT_MAX = 90;
export const SKY_W = 720;
export const SKY_H = 260;
/** Passo da amostragem (min). 10 min ≈ 2,5° de azimute — suave o suficiente a 720 px. */
const STEP_MIN = 10;

export const skyX = (az: number) => (az / 360) * SKY_W;
export const skyY = (el: number) => ((ALT_MAX - el) / (ALT_MAX - ALT_MIN)) * SKY_H;

export interface SkyPoint { az: number; el: number }
/**
 * Um arco contínuo acima do horizonte. `open` = a ponta não acabou no horizonte nem na
 * borda do gráfico: o corpo não nasceu/pôs-se dentro da janela de ±18 h (dia polar, ou a
 * Lua quase circumpolar em latitudes altas). É inevitável e não é um defeito do desenho.
 */
export interface SkyArc { points: SkyPoint[]; from: number; to: number; open: boolean }

/**
 * Rasto de um corpo ao longo do dia civil, **já recortado no horizonte** e partido em
 * segmentos (por passagem pelo norte, quando o azimute salta 360→0, e por cada
 * nascimento/pôr). Cada segmento é uma lista de pontos com el ≥ 0.
 */
/**
 * Tecto da extensão para lá da meia-noite (min). A 38,7° N a passagem mais longa possível
 * (Lua com declinação máxima) dura ~15,4 h; a 55° de latitude o dia de Verão chega às 17,1 h
 * (foi preciso subir de 16 h para 18 h para Ushuaia em 27/12). Em dia polar (Sol que não se põe)
 * não há cruzamento nenhum e o arco fica limitado pela janela — as pontas ficam soltas, mas
 * é o que o céu faz nesse dia.
 */
const MAX_EXTEND_MIN = 18 * 60;

export function dayArcs(target: Target, day: Date, home: LatLon): SkyArc[] {
  const start = new Date(day);
  start.setHours(0, 0, 0, 0);
  const STEP_MS = STEP_MIN * 60_000;
  const up = (t: number) => bodyTopo(target, new Date(t), home).el >= 0;

  // Se o corpo já está acima do horizonte à meia-noite (ou ainda às 24:00), o corte do dia
  // civil deixaria uma ponta solta em pleno céu — que é exactamente o defeito visível.
  // Recua/avança até ao nascimento/pôr real, para cada arco acabar no horizonte.
  let from = start.getTime();
  let to = from + 86_400_000;
  if (up(from)) {
    for (let t = from; t > from - MAX_EXTEND_MIN * 60_000; t -= STEP_MS) {
      if (!up(t)) { from = t; break; }
    }
  }
  if (up(to)) {
    for (let t = to; t < to + MAX_EXTEND_MIN * 60_000; t += STEP_MS) {
      if (!up(t)) { to = t; break; }
    }
  }

  const segs: SkyArc[] = [{ points: [], from: 0, to: 0, open: false }];
  const last = () => segs[segs.length - 1];
  const push = (p: SkyPoint, t: number) => {
    if (!last().points.length) last().from = t;
    last().points.push(p);
    last().to = t;
  };
  const cut = () => { if (last().points.length) segs.push({ points: [], from: 0, to: 0, open: false }); };

  let prev: SkyPoint | null = null;
  for (let t = from; t <= to; t += STEP_MS) {
    const b = bodyTopo(target, new Date(t), home);
    const p: SkyPoint = { az: b.az, el: b.el };
    if (prev) {
      const northJump = Math.abs(p.az - prev.az) > 180;
      if (northJump) {
        // Passagem pelo norte (0/360): a polilinha não pode atravessar o gráfico de lado a
        // lado, mas também não pode acabar 3° antes da borda. Fecha-se *na* borda e
        // reabre-se na borda oposta, com a elevação interpolada no cruzamento.
        const backwards = p.az < prev.az;              // 358° → 1°
        const unwrapped = backwards ? p.az + 360 : p.az - 360;
        const edgeEnd = backwards ? 360 : 0;
        const f = (edgeEnd - prev.az) / (unwrapped - prev.az);
        const elCross = prev.el + (p.el - prev.el) * f;
        if (elCross >= 0) {
          push({ az: edgeEnd, el: elCross }, t);
          cut();
          push({ az: edgeEnd === 360 ? 0 : 360, el: elCross }, t);
        } else {
          cut(); // cruzamento abaixo do horizonte: não há nada a desenhar
        }
      } else if ((prev.el >= 0) !== (p.el >= 0)) {
        // Cruzamento do horizonte: fecha/abre no ponto exato (interpolação em el).
        const f = prev.el / (prev.el - p.el); // 0..1
        const cross = { az: prev.az + (p.az - prev.az) * f, el: 0 };
        if (prev.el >= 0) { push(cross, t); cut(); } else { cut(); push(cross, t); }
      }
    }
    if (p.el >= 0) push(p, t);
    prev = p;
  }
  // Um segmento só com o ponto de cruzamento não é uma linha — descarta-se.
  return segs
    .filter((a) => a.points.length > 1)
    .map((a) => {
      const first = a.points[0];
      const lastP = a.points[a.points.length - 1];
      // Ponta presa à janela (e não ao horizonte/borda) = a extensão chegou ao tecto.
      const open = (a.from === from && first.el > 1e-9) || (a.to === to && lastP.el > 1e-9);
      return { ...a, open };
    });
}

/** Atalho: os arcos já em coordenadas SVG prontas para `<polyline points>`. */
export function arcPoints(arc: SkyArc): string {
  return arc.points.map((p) => `${skyX(p.az).toFixed(1)},${skyY(p.el).toFixed(1)}`).join(' ');
}

export function dayPathPoints(target: Target, day: Date, home: LatLon): string[] {
  return dayArcs(target, day, home).map(arcPoints);
}
