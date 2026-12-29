/**
 * Testes de caracterização do NOME da fase da Lua (`moonPhaseName`, `src/lib/astro.ts`).
 *
 * O bug que isto fixa (2026-12-29): o nome vinha de `Math.round(angle / 45) % 8` — 8 fatias
 * iguais do ângulo Sol-Lua. Como o ângulo e a fracção iluminada não andam ao mesmo ritmo,
 * a app podia escrever "Quarto Minguante" com 72 % do disco iluminado (uma gibosa) e o
 * utilizador via um nome que não batia com o desenho.
 *
 * Agora o nome sai da ILUMINAÇÃO (o que se vê) e a direcção (crescente/minguante) do ângulo.
 *
 * Correr: npx tsx verify/moonNameCheck.ts
 */
import { moonInfo, moonPhaseName } from '../src/lib/astro';

let fail = 0;
const ok = (cond: boolean, msg: string) => {
  console.log(`${cond ? 'OK   ' : 'FALHA'} ${msg}`);
  if (!cond) fail++;
};

// M1 — as 8 fases, nos valores canónicos
const cases: [number, number, string][] = [
  [0, 0.0, 'Lua Nova'],
  [10, 0.015, 'Lua Nova'],
  [45, 0.25, 'Crescente'],
  [90, 0.5, 'Quarto Crescente'],
  [135, 0.75, 'Crescente Gibosa'],
  [180, 1.0, 'Lua Cheia'],
  [225, 0.75, 'Minguante Gibosa'],
  [270, 0.5, 'Quarto Minguante'],
  [300, 0.25, 'Minguante'],
  [350, 0.01, 'Lua Nova'],
];
for (const [a, i, want] of cases) ok(moonPhaseName(a, i) === want, `M1 ${a}° / ${(i * 100).toFixed(1)} % → ${want}`);

// M2 — o caso reportado: 2026-12-29, disco a ~64 %
const hoje = moonInfo(new Date(Date.UTC(2026, 11, 29, 12, 0, 0)));
console.log(`     (2026-12-29 12:00Z: ângulo ${hoje.angle.toFixed(1)}°, ${(hoje.illum * 100).toFixed(0)} % → ${hoje.name})`);
ok(hoje.illum > 0.6 && hoje.illum < 0.68, 'M2 hoje o disco está a ~64 %');
ok(!hoje.waxing, 'M2 e está a minguar (ângulo ≥ 180°)');
// O nome tem de ser coerente com a iluminação: 64 % é gibosa/quarto, nunca "Minguante" puro.
ok(hoje.name === 'Quarto Minguante' || hoje.name === 'Minguante Gibosa', 'M2 nome coerente com os 64 %');

// M3 — o outro caso reportado: 2026-12-28, 72 % — o nome ANTIGO dizia "Quarto Minguante"
const ontem = moonInfo(new Date(Date.UTC(2026, 11, 28, 17, 0, 0)));
console.log(`     (2026-12-28 17:00Z: ângulo ${ontem.angle.toFixed(1)}°, ${(ontem.illum * 100).toFixed(0)} % → ${ontem.name})`);
ok(ontem.illum > 0.68, 'M3 ontem o disco estava a ~72 %');
ok(ontem.name === 'Minguante Gibosa', 'M3 72 % → gibosa (antes dizia "Quarto Minguante")');

// M4 — invariante ao longo de um ano: o nome nunca contradiz a iluminação nem a direcção
let contradicoes = 0;
let nomes = new Set<string>();
for (let h = 0; h < 365 * 24; h += 6) {
  const m = moonInfo(new Date(Date.UTC(2026, 0, 1) + h * 3600_000));
  nomes.add(m.name);
  const minguante = m.name.includes('Minguante');
  const crescente = m.name.includes('Crescente');
  if (minguante && m.angle < 180) contradicoes++;
  if (crescente && m.angle >= 180) contradicoes++;
  if (m.name === 'Lua Cheia' && m.illum < 0.98) contradicoes++;
  if (m.name === 'Lua Nova' && m.illum > 0.02) contradicoes++;
}
ok(contradicoes === 0, 'M4 em 2026 inteiro (cada 6 h) nenhum nome contradiz iluminação/direcção');
ok(nomes.size === 8, `M4 as 8 fases aparecem no ano (${[...nomes].sort().join(', ')})`);

console.log(fail ? `\n${fail} falha(s)` : '\nTudo OK');
process.exit(fail ? 1 : 0);
