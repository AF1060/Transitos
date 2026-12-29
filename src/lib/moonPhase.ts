/**
 * Que foto da Lua mostrar para a fase de agora.
 *
 * Até 2026-12-29 o visor pintava a fase por cima de uma foto de Lua cheia com uma máscara
 * (arco do círculo + elipse do terminador). Funcionava, mas o terminador era uma elipse
 * geométrica: sem as sombras rasantes, sem as crateras a saltar na orla e com a borda da
 * máscara a notar-se. O utilizador enviou seis fotografias suas, uma por fase, e são elas que
 * passam a ser mostradas — o terminador passa a ser real.
 *
 * São **sete** fotos, uma por fase (as seis primeiras vieram em 2026-12-29 e a gibosa
 * minguante no mesmo dia, depois de pedida) — por isso nenhuma fase precisa de ser espelhada.
 * O mecanismo do espelho (`mirror`) fica disponível para o caso de faltar uma foto: é a mesma
 * forma com a luz do lado certo, como se fez com a gibosa minguante enquanto ela não chegou.
 *
 * TODAS as imagens estão recortadas quadradas, centradas no disco e à mesma escala
 * (202 px de diâmetro → 512 × 512), por isso a lua não muda de tamanho quando a fase muda.
 */
export interface MoonPhaseImage {
  /** Ficheiro em `public/visor/fases/`; `null` = lua nova (não se vê nada). */
  src: string | null;
  /** Espelhar na horizontal (só se faltar a foto do lado — hoje nenhuma fase precisa). */
  mirror: boolean;
  /** Nome da entrada — serve aos testes e a futuras legendas. */
  id: string;
}

const DIR = '/visor/fases';

/**
 * A foto ocupa `2·r·PHASE_PAD` no SVG, mas o disco lunar vale exactamente `2·r`.
 *
 * As fotos têm uma margem de céu à volta do disco (1,445 × o diâmetro) porque a imagem roda
 * para o lado iluminado apontar ao Sol: sem margem, o canto do quadrado rodava por cima do
 * limbo e "mordia" o disco. Com esta margem, rodar até 45° nunca descobre o bordo.
 */
export const PHASE_PAD = 292 / 202;

/** As seis fotos, pela ordem em que a fase avança (crescente → cheia → minguante). */
export const PHASES: { id: string; file: string; waxing: boolean; label: string }[] = [
  { id: 'crescente', file: 'crescente.webp', waxing: true, label: 'Crescente' },
  { id: 'quarto-crescente', file: 'quarto-crescente.webp', waxing: true, label: 'Quarto Crescente' },
  { id: 'gibosa', file: 'gibosa.webp', waxing: true, label: 'Crescente Gibosa' },
  { id: 'cheia', file: 'cheia.webp', waxing: true, label: 'Lua Cheia' },
  { id: 'gibosa-minguante', file: 'gibosa-minguante.webp', waxing: false, label: 'Minguante Gibosa' },
  { id: 'quarto-minguante', file: 'quarto-minguante.webp', waxing: false, label: 'Quarto Minguante' },
  { id: 'minguante', file: 'minguante.webp', waxing: false, label: 'Minguante' },
];

/**
 * Fase → foto. Os limites são os MESMOS de `moonPhaseName()` (`src/lib/astro.ts`): se o nome
 * diz "Crescente Gibosa", o desenho é a gibosa crescente. Nome e imagem não podem divergir —
 * era exactamente esse o defeito que o utilizador reportou.
 */
export function moonPhaseImage(angleDeg: number, illum: number): MoonPhaseImage {
  if (illum < 0.02) return { src: null, mirror: false, id: 'nova' };
  const waxing = angleDeg < 180;
  if (illum > 0.98) return { src: `${DIR}/cheia.webp`, mirror: false, id: 'cheia' };
  if (illum < 0.34) {
    return waxing
      ? { src: `${DIR}/crescente.webp`, mirror: false, id: 'crescente' }
      : { src: `${DIR}/minguante.webp`, mirror: false, id: 'minguante' };
  }
  if (illum < 0.66) {
    return waxing
      ? { src: `${DIR}/quarto-crescente.webp`, mirror: false, id: 'quarto-crescente' }
      : { src: `${DIR}/quarto-minguante.webp`, mirror: false, id: 'quarto-minguante' };
  }
  // Gibosa: cada lado tem a sua foto (a minguante chegou a 2026-12-29).
  return waxing
    ? { src: `${DIR}/gibosa.webp`, mirror: false, id: 'gibosa' }
    : { src: `${DIR}/gibosa-minguante.webp`, mirror: false, id: 'gibosa-minguante' };
}

/** `transform` do SVG para a foto: primeiro o espelho (se for preciso), depois a rotação. */
export function phaseTransform(rotDeg: number | null, mirror: boolean): string | undefined {
  const parts: string[] = [];
  if (rotDeg !== null && Number.isFinite(rotDeg)) parts.push(`rotate(${rotDeg.toFixed(1)})`);
  if (mirror) parts.push('scale(-1,1)');
  return parts.length ? parts.join(' ') : undefined;
}
