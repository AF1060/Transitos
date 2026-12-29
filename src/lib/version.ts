/**
 * Versão da app e carimbo do build.
 *
 * Existe por causa de uma dúvida prática: a Netlify, quando entram commits seguidos no mesmo
 * ramo, **dispensa os deploys antigos** ("Deploy skipped for sollua — a new one was scheduled
 * for the same branch"). Sem um carimbo, ficávamos a adivinhar se o telemóvel já tinha a
 * versão nova. Em Definições passa a ler-se `v2.0.0 · build fddc8e9`.
 *
 * A versão vive aqui **e** no `package.json`; `verify/versionCheck.ts` garante que não divergem.
 * O commit vem de `COMMIT_REF` (variável que a Netlify dá ao build), injetada pelo
 * `vite.config.ts`; fora de um build vale `local`.
 */
export const APP_VERSION = '2.0.0';

/** SHA do commit que gerou este build (ou `local`). */
export const COMMIT_REF: string = typeof __COMMIT_REF__ === 'string' && __COMMIT_REF__ ? __COMMIT_REF__ : 'local';

/** Primeiros 7 caracteres do SHA; qualquer outra coisa (`local`) fica como está. */
export function commitShort(ref: string = COMMIT_REF): string {
  return /^[0-9a-f]{7,40}$/i.test(ref) ? ref.slice(0, 7) : (ref || 'local');
}

/** "v2.0.0 · build fddc8e9" (ou "v2.0.0 · local"). */
export function versionLabel(): string {
  const c = commitShort();
  return c === 'local' ? `v${APP_VERSION} · local` : `v${APP_VERSION} · build ${c}`;
}
