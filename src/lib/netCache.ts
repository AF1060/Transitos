/**
 * Cache de respostas da API com validade — a "poupança" que não custa funcionalidade.
 *
 * Contexto (2026-12-29): a conta Netlify ficou sem créditos. Olhando para o painel
 * *Observability* do projecto, o tráfego da app era pequeno (107 pedidos/h, 2,4 MB/h) e o que
 * gastou os créditos foram os **builds** (um por PR, mais os *deploy previews*). Mesmo assim,
 * há invocações de função que se repetem sem necessidade: cada abertura da app pedia
 * `/api/getSettings` e `/api/getIssTle` outra vez, embora as definições mudem de mês a mês e um
 * TLE da ISS valha para horas.
 *
 * A regra aqui é **stale-while-revalidate**: se há cópia em cache, entrega-se de imediato
 * (o ecrã não fica à espera) e só se renova quando a cópia passou a validade. Nunca se mostra
 * nada que não venha do servidor ou de uma cópia anterior do servidor.
 *
 * Nada disto mexe no radar: o radar continua a 45 s (`POLL_MS`) e o modo calibração a 10 s. A
 * regra do `FIX_AGE_MAX_S = 60` depende disso — abrandar o radar invalidaria as calibrações,
 * portanto isso está fora de questão.
 */

export interface CacheStore {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
}

const PREFIX = 'transitos.cache.v1.';

/** Validade da cópia das definições (mudam raramente; o servidor continua a mandar). */
export const TTL_SETTINGS_MS = 5 * 60_000;
/** Validade da cópia do TLE da ISS (as linhas orbitais aguentam horas). */
export const TTL_ISS_TLE_MS = 6 * 3600_000;

interface Entry<T> { v: T; at: number }

/** `localStorage` embrulhado, tolerante a quota cheia e a modo privado. */
export function localStore(): CacheStore {
  return {
    get: (k) => {
      try { return localStorage.getItem(PREFIX + k); } catch { return null; }
    },
    set: (k, v) => {
      try { localStorage.setItem(PREFIX + k, v); } catch { /* quota/modo privado: sem cache */ }
    },
    remove: (k) => {
      try { localStorage.removeItem(PREFIX + k); } catch { /* idem */ }
    },
  };
}

/** Cache em memória — usado nos testes e como recurso quando não há `localStorage`. */
export function memoryStore(): CacheStore {
  const m = new Map<string, string>();
  return {
    get: (k) => m.get(k) ?? null,
    set: (k, v) => void m.set(k, v),
    remove: (k) => void m.delete(k),
  };
}

const store = (): CacheStore => (typeof localStorage === 'undefined' ? memoryStore() : localStore());

export function readCache<T>(key: string, s: CacheStore = store()): Entry<T> | null {
  const raw = s.get(key);
  if (!raw) return null;
  try {
    const e = JSON.parse(raw) as Entry<T>;
    return e && typeof e.at === 'number' ? e : null;
  } catch {
    return null;
  }
}

export function writeCache<T>(key: string, value: T, at: number = Date.now(), s: CacheStore = store()): void {
  s.set(key, JSON.stringify({ v: value, at }));
}

export function isFresh(at: number, ttlMs: number, now: number = Date.now()): boolean {
  return Number.isFinite(at) && now - at < ttlMs;
}

export interface CachedCallOpts<T> {
  key: string;
  ttlMs: number;
  fetcher: () => Promise<T>;
  /** Chamado por cada valor entregue: primeiro a cópia (se existir), depois a renovação. */
  onValue?: (value: T, meta: { fromCache: boolean; ageMs: number }) => void;
  store?: CacheStore;
  now?: () => number;
}

/**
 * Devolve o melhor valor disponível e mantém a cópia em dia.
 *
 * - **Cópia fresca**: entrega-a e **não** chama o servidor (é aqui que se poupa).
 * - **Cópia velha**: entrega-a já (ecrã imediato) e renova em segundo plano; se a rede falhar,
 *   fica com a cópia velha — nunca se fica sem nada por causa de uma falha.
 * - **Sem cópia**: vai ao servidor; se falhar, a promessa é rejeitada (o chamador decide o que
 *   mostrar, como antes).
 */
export async function cachedCall<T>(o: CachedCallOpts<T>): Promise<T> {
  const s = o.store ?? store();
  const now = o.now ?? (() => Date.now());
  const hit = readCache<T>(o.key, s);

  const deliver = (value: T, fromCache: boolean, ageMs: number) => {
    o.onValue?.(value, { fromCache, ageMs });
    return value;
  };

  if (!hit) {
    const value = await o.fetcher();
    writeCache(o.key, value, now(), s);
    return deliver(value, false, 0);
  }

  const age = now() - hit.at;
  if (isFresh(hit.at, o.ttlMs, now())) return deliver(hit.v, true, age);

  // Cópia velha: mostra-se já e renova-se a seguir.
  deliver(hit.v, true, age);
  try {
    const value = await o.fetcher();
    writeCache(o.key, value, now(), s);
    deliver(value, false, 0);
    return value;
  } catch {
    return hit.v;
  }
}
