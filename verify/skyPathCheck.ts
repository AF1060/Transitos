/**
 * Testes de caracterização do rasto do Sol/Lua no gráfico "Horizonte" (SkyChart).
 *
 * O defeito que isto tranca: o rasto aparecia **quebrado** — as pontas ficavam soltas no
 * meio do céu (o dia civil corta o arco às 00:00/24:00 e o Sol/Lua não estão no mesmo sítio
 * nessas duas horas) e a parte de baixo ficava colada ao fundo do gráfico por causa do clamp
 * a −30°. O utilizador viu-o como "uma quebra na linha descontínua".
 *
 * Invariantes verificados em vários dias e locais:
 *   K1  todas as pontas de arco caem em el = 0 (a linha do horizonte), nunca em pleno céu;
 *   K2  nenhum ponto tem el < 0 (nada desenhado no bloco cinzento, nada colado ao fundo);
 *   K3  dentro de um arco não há saltos (é uma linha contínua, não dois traços);
 *   K4  o arco que contém o instante atual existe sempre que o corpo está acima do horizonte;
 *   K5  a Lua pode ter dois arcos no mesmo dia (está acima do horizonte duas vezes) — e ambos
 *       os arcos são válidos, não um artefacto.
 *
 * Correr: npx tsx verify/skyPathCheck.ts
 */
import { bodyTopo } from '../src/lib/astro';
import { ALT_MIN, SKY_H, SKY_W, arcPoints, dayArcs, skyX, skyY } from '../src/lib/skyPath';

let fail = 0;
const ok = (cond: boolean, msg: string) => {
  console.log(`${cond ? 'OK   ' : 'FALHA'} ${msg}`);
  if (!cond) fail++;
};

const OBS = { lat: 38.7535, lon: -8.9565, alt: 60 }; // Aljubarrota (o local do utilizador)
const LOCAIS = [
  { nome: 'Aljubarrota 38,75 N', home: OBS },
  { nome: 'equador', home: { lat: 0.5, lon: 0, alt: 0 } },
  { nome: 'Reiquejavique 64 N', home: { lat: 64.1, lon: -21.9, alt: 0 } },
  { nome: 'Ushuaia 55 S', home: { lat: -54.8, lon: -68.3, alt: 0 } },
];
const DIAS = [
  new Date(2026, 11, 27, 19, 30), // o dia do defeito reportado
  new Date(2026, 11, 20, 12, 0),
  new Date(2026, 5, 21, 12, 0),   // solstício de Junho
  new Date(2026, 0, 12, 3, 0),
  new Date(2026, 8, 3, 21, 0),
];

// ── K1/K2/K3 em toda a matriz ───────────────────────────────────────────────
let arcs = 0, worstEnd = 0, minEl = Infinity, worstDy = 0, worstDx = 0;
let pontasOk = 0, pontasNaBorda = 0, pontasNoZenite = 0, pontasPolares = 0, pontasSoltas = 0;
for (const { home } of LOCAIS) {
  for (const day of DIAS) {
    for (const target of ['Sol', 'Lua'] as const) {
      const list = dayArcs(target, day, home);
      for (const a of list) {
        arcs++;
        const first = a.points[0], last = a.points[a.points.length - 1];
        // Sem cruzamento em ±18 h (dia polar, Lua quase circumpolar): a ponta fica na
        // janela e o arco vem marcado `open`.
        const polar = a.open;
        // Uma ponta só é aceitável por um de três motivos: está no horizonte, está na
        // borda do gráfico (passagem pelo norte, onde o azimute salta 360→0) ou está no
        // zénite (azimute indefinido: a linha sobe até ao topo e não há como continuar).
        for (const pt of [first, last]) {
          if (Math.abs(pt.el) < 1e-9) { pontasOk++; if (!polar) worstEnd = Math.max(worstEnd, Math.abs(pt.el)); }
          else if (pt.az <= 1e-6 || pt.az >= 360 - 1e-6) pontasNaBorda++;
          else if (pt.el >= 70) pontasNoZenite++;
          else if (polar) pontasPolares++;
          else pontasSoltas++;
        }

        for (const p of a.points) minEl = Math.min(minEl, p.el);
        // K3: a linha tem de *parecer* contínua — sem degraus verticais (o passo é de 10 min,
        // o corpo move no máximo ~2°/10 min → ~4 px) nem cordas de lado a lado do gráfico.
        for (let i = 1; i < a.points.length; i++) {
          const dx = Math.abs(skyX(a.points[i].az) - skyX(a.points[i - 1].az));
          const dy = Math.abs(skyY(a.points[i].el) - skyY(a.points[i - 1].el));
          if (Math.abs(a.points[i].az - a.points[i - 1].az) > 180) continue; // passagem pelo norte
          worstDy = Math.max(worstDy, dy);
          worstDx = Math.max(worstDx, dx);
        }
        if (a.to < a.from) fail++;
      }
    }
  }
}
ok(arcs > 20, `K0 matriz: ${arcs} arcos em ${LOCAIS.length} locais × ${DIAS.length} dias × 2 corpos`);
ok(pontasSoltas === 0, `K1 nenhuma ponta solta no céu: ${pontasOk} no horizonte, ${pontasNaBorda} na borda (passagem pelo norte), ${pontasNoZenite} no zénite, ${pontasPolares} em dia polar, ${pontasSoltas} soltas`);
ok(worstEnd < 1e-9, `K1 as pontas que deviam estar no horizonte estão exatamente em el = 0`);
ok(minEl >= 0, `K2 nenhum ponto abaixo do horizonte (mínimo ${minEl.toFixed(4)}°) — nada colado ao fundo`);
ok(worstDy < 20, `K3 sem degraus verticais dentro de um arco (pior ${worstDy.toFixed(1)} px)`);
ok(worstDx < SKY_W * 0.6, `K3 sem cordas de lado a lado (pior passo horizontal ${worstDx.toFixed(1)} px em ${SKY_W} px)`);

// ── K4: o arco de agora ─────────────────────────────────────────────────────
for (const { nome, home } of LOCAIS) {
  for (const day of DIAS) {
    for (const target of ['Sol', 'Lua'] as const) {
      const el = bodyTopo(target, day, home).el;
      const list = dayArcs(target, day, home);
      const here = list.some((a) => day.getTime() >= a.from && day.getTime() <= a.to);
      if (el >= 0) ok(here, `K4 ${nome} · ${target} ${day.toISOString().slice(0, 10)}: acima do horizonte (${el.toFixed(1)}°) → arco marcado como atual`);
    }
  }
}

// ── K5: o caso concreto que o utilizador viu ────────────────────────────────
const dia = new Date(2026, 11, 27, 19, 30);
const lua = dayArcs('Lua', dia, OBS);
const sol = dayArcs('Sol', dia, OBS);
ok(sol.length === 1, `K5 Sol em 27/12: ${sol.length} arco (esperado 1 — nasce e põe-se uma vez)`);
ok(lua.length === 2, `K5 Lua em 27/12: ${lua.length} arcos (está acima do horizonte duas vezes)`);
ok(lua.every((a) => a.points[0].el === 0 && a.points[a.points.length - 1].el === 0),
  'K5 nenhuma ponta da Lua fica solta no céu (era este o defeito)');
const solPts = arcPoints(sol[0]);
ok(solPts.startsWith('240.0,195.0') && solPts.endsWith('480.1,195.0'),
  `K5 arco do Sol começa e acaba na linha do horizonte (y=${skyY(0).toFixed(1)}): ${solPts.slice(0, 11)} … ${solPts.slice(-10)}`);
// o ponto de partida do defeito antigo: às 00:00 a Lua estava a el≈39° e o traço começava em pleno céu
const elMeiaNoite = bodyTopo('Lua', new Date(2026, 11, 27, 0, 0), OBS).el;
const primeira = lua[0].points[0];
ok(elMeiaNoite > 30 && Math.abs(primeira.el) < 1e-9,
  `K5 às 00:00 a Lua já estava a ${elMeiaNoite.toFixed(1)}° — e o arco começa no horizonte, não ali`);

// ── O corpo abaixo do horizonte não inventa arcos ──────────────────────────
const noite = dayArcs('Sol', new Date(2026, 11, 27, 23, 30), OBS);
ok(noite.length === 1 && noite[0].to < new Date(2026, 11, 27, 23, 30).getTime(),
  'Sol de noite: um arco (o do dia) sem nenhum marcado como atual');

console.log(fail === 0 ? '\nTODAS AS VERIFICAÇÕES OK' : `\n${fail} FALHAS`);
process.exit(fail === 0 ? 0 : 1);
