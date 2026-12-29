import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { bootPath, LAST_ROUTE_KEY } from '../lib/lastRoute';

// Lidos no arranque, ANTES de qualquer efeito escrever por cima (o useEffect que guarda a
// rota correria primeiro e apagava a memória que queremos usar).
const bootType = (() => {
  try {
    const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    return nav?.type ?? 'navigate';
  } catch {
    return 'navigate';
  }
})();
const stored = (() => {
  try { return sessionStorage.getItem(LAST_ROUTE_KEY); } catch { return null; }
})();

/** Mantém a página actual em `sessionStorage` e, depois de um recarregamento, volta a ela. */
export default function LastRoute() {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    try { sessionStorage.setItem(LAST_ROUTE_KEY, pathname + search); } catch { /* privado */ }
  }, [pathname, search]);

  useEffect(() => {
    const go = bootPath(bootType, stored, pathname + search);
    if (go) navigate(go, { replace: true });
    // Só no arranque: `bootType`/`stored` são lidos uma vez, de propósito.
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return null;
}
