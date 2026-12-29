/**
 * "Voltar à página onde estava depois de um recarregamento."
 *
 * A app não navega sozinha (`navigate` não existe em nenhum sítio). O que acontecia era mais
 * chato de diagnosticar: ao gravar uma observação, o browser recarregava a página (telemóvel,
 * separador em segundo plano) e a app arrancava na rota inicial — "Agora" — perdendo a página
 * onde o utilizador estava ("Aviões") e o estado do vigia.
 *
 * Aqui fica a regra, pura e testável:
 *  - a página actual é guardada em `sessionStorage`;
 *  - **só** um recarregamento (`performance` navigation type `reload`) volta para lá;
 *  - uma abertura nova (ícone, link partilhado) continua a começar em "Agora" — quem manda é o
 *    URL, não a memória da sessão.
 */

export const LAST_ROUTE_KEY = 'transitos.lastRoute.v1';

/** Para onde ir no arranque: a rota guardada, ou `null` para ficar onde o URL diz. */
export function bootPath(navType: string, stored: string | null, here: string): string | null {
  if (navType !== 'reload') return null;
  if (!stored || !stored.startsWith('/') || stored.length > 200) return null;
  if (stored === here) return null;
  // Nunca sair da app: só caminhos internos.
  if (stored.startsWith('//') || stored.includes('://')) return null;
  return stored;
}
