/**
 * Testes de caracterização das fotos da fase da Lua (`src/lib/moonPhase.ts` + `src/components/Visor.tsx`).
 *
 * O que fixa:
 *   F1  cada fase escolhe a foto certa e do lado certo (crescente → luz à direita; minguante →
 *       luz à esquerda) e a gibosa minguante tem foto PRÓPRIA (chegou a 2026-12-29; antes era a
 *       crescente espelhada);
 *   F2  a foto e o NOME nunca divergem: para todas as fases ao longo de um ano, o `id` devolvido
 *       por `moonPhaseImage` tem de casar com o nome de `moonInfo` (era este o defeito de 29/12);
 *   F3  os ficheiros existem, são WebP, quadrados 512×512 e leves (a Netlify serve-os a cada
 *       abertura do visor);
 *   F4  a lua nova não mostra foto nenhuma (não há nada para fotografar) e
 *       `phaseTransform` põe o espelho DEPOIS da rotação (senão a luz ia para o lado errado).
 *
 * Correr: npx tsx verify/moonImageCheck.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import { moonInfo } from '../src/lib/astro';
import { moonPhaseImage, phaseTransform, PHASES } from '../src/lib/moonPhase';

let fail = 0;
const ok = (cond: boolean, msg: string) => {
  console.log(`${cond ? 'OK   ' : 'FALHA'} ${msg}`);
  if (!cond) fail++;
};

// ── F4: transformação e lua nova ─────────────────────────────────────────────
ok(moonPhaseImage(0, 0.0).src === null, 'F4 lua nova: sem foto');
ok(moonPhaseImage(10, 0.015).id === 'nova', 'F4 abaixo de 2 % conta como lua nova');
ok(phaseTransform(null, false) === undefined, 'F4 sem rotação e sem espelho → nenhuma transformação');
ok(phaseTransform(0, false) === 'rotate(0.0)', 'F4 a rotação é sempre aplicada (0° incluído)');
ok(phaseTransform(90, false) === 'rotate(90.0)', 'F4 rotação simples');
ok(phaseTransform(90, true) === 'rotate(90.0) scale(-1,1)', 'F4 espelho DEPOIS da rotação (primeiro aplica-se o espelho, que é o último no SVG)');
ok(phaseTransform(-45.5, true) === 'rotate(-45.5) scale(-1,1)', 'F4 uma casa decimal, sinal preservado');

// ── F1: fase → ficheiro ──────────────────────────────────────────────────────
const cases: [number, number, string, boolean][] = [
  [0, 0.0, '', true],                      // tratado acima
  [45, 0.25, 'crescente', false],
  [90, 0.50, 'quarto-crescente', false],
  [135, 0.75, 'gibosa', false],
  [180, 1.00, 'cheia', false],
  [225, 0.75, 'gibosa-minguante', false],
  [270, 0.50, 'quarto-minguante', false],
  [315, 0.25, 'minguante', false],
];
for (const [a, i, id, mirror] of cases) {
  if (!id) continue;
  const img = moonPhaseImage(a, i);
  ok(img.id === id && img.mirror === mirror,
    `F1 ${a}° / ${(i * 100).toFixed(0)} % → ${id}${mirror ? ' (espelhada)' : ''}`);
}
ok(moonPhaseImage(225, 0.75).src !== moonPhaseImage(135, 0.75).src, 'F1 a gibosa minguante tem foto própria (já não é a crescente espelhada)');
ok(moonPhaseImage(225, 0.75).src!.endsWith('/gibosa-minguante.webp'), 'F1 e vem do ficheiro certo');
ok(PHASES.filter((p) => !p.waxing).length === 3, 'F1 três fotos do lado minguante (gibosa + quarto + minguante)');
ok(PHASES.length === 7, 'F1 sete fotos ao todo (as seis do primeiro envio + a gibosa minguante)');
ok(PHASES.some((p) => p.id === 'gibosa-minguante'), 'F1 a gibosa minguante está na tabela PHASES');

// ── F2: imagem e nome nunca divergem (um ano inteiro, cada 6 h) ──────────────
const NOME_PARA_ID: Record<string, string> = {
  'Lua Nova': 'nova',
  'Crescente': 'crescente',
  'Quarto Crescente': 'quarto-crescente',
  'Crescente Gibosa': 'gibosa',
  'Lua Cheia': 'cheia',
  'Minguante Gibosa': 'gibosa-minguante',
  'Quarto Minguante': 'quarto-minguante',
  'Minguante': 'minguante',
};
let divergencias = 0;
let usadas = new Set<string>();
let piorCaso = '';
for (let h = 0; h < 365 * 24; h += 6) {
  const m = moonInfo(new Date(Date.UTC(2026, 0, 1) + h * 3600_000));
  const img = moonPhaseImage(m.angle, m.illum);
  usadas.add(img.id);
  if (NOME_PARA_ID[m.name] !== img.id) {
    divergencias++;
    if (!piorCaso) piorCaso = `${new Date(Date.UTC(2026, 0, 1) + h * 3600_000).toISOString().slice(0, 16)}: nome "${m.name}" vs foto "${img.id}"`;
  }
}
ok(divergencias === 0, `F2 imagem e nome concordam em todo o ano${piorCaso ? ` — ${piorCaso}` : ''}`);
ok(usadas.size === 8, `F2 as 8 fases usam as 8 entradas (${[...usadas].sort().join(', ')})`);

// ── F3: os ficheiros ─────────────────────────────────────────────────────────
const ROOT = path.resolve(import.meta.dirname, '..');
const sizeOf = (file: string): { w: number; h: number } | null => {
  const b = fs.readFileSync(file);
  if (b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WEBP') return null;
  const fcc = b.toString('ascii', 12, 16);
  if (fcc === 'VP8X') return { w: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3) };
  if (fcc === 'VP8 ') {
    if (b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return null;
    return { w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff };
  }
  return null;
};
let total = 0;
const files = ['cheia', 'crescente', 'gibosa', 'gibosa-minguante', 'quarto-crescente', 'quarto-minguante', 'minguante'];
for (const f of files) {
  const file = path.join(ROOT, 'public/visor/fases', `${f}.webp`);
  const exists = fs.existsSync(file);
  ok(exists, `F3 existe ${f}.webp`);
  if (!exists) continue;
  const kb = fs.statSync(file).size / 1024;
  total += kb;
  const dim = sizeOf(file);
  ok(!!dim && dim.w === 512 && dim.h === 512, `F3 ${f}.webp é 512×512 (${dim ? `${dim.w}×${dim.h}` : 'ilegível'})`);
  ok(kb < 60, `F3 ${f}.webp tem menos de 60 KB (${kb.toFixed(1)} KB)`);
}
ok(total < 200, `F3 as sete fotos juntas pesam menos de 200 KB (${total.toFixed(0)} KB)`);
ok(PHASES.every((p) => fs.existsSync(path.join(ROOT, 'public/visor/fases', p.file))), 'F3 toda a tabela PHASES aponta para ficheiros existentes');

ok([0, 45, 90, 135, 180, 225, 270, 315].every((a) => moonPhaseImage(a, 0.5).mirror === false),
  'F1 nenhuma fase usa o espelho (todas têm foto) — o mecanismo fica para quando faltar alguma');

console.log(fail ? `\n${fail} falha(s)` : '\nTudo OK');
process.exit(fail ? 1 : 0);
