/**
 * Testes do cache de respostas (`src/lib/netCache.ts`) — a "poupança" que não custa
 * funcionalidade.
 *
 * O que fixa:
 *   S1  sem cópia: vai ao servidor e guarda;
 *   S2  cópia fresca: NÃO chama o servidor (é aqui que se poupa uma invocação);
 *   S3  cópia velha: entrega já a cópia e renova atrás (o ecrã nunca espera pela rede);
 *   S4  cópia velha + rede em baixo: fica com a cópia, não rebenta;
 *   S5  sem cópia + rede em baixo: rejeita (o chamador decide o que mostrar, como antes);
 *   S6  validades: definições 5 min, TLE 6 h (e o TLE dura mais que as definições);
 *   S7  cache corrompido conta como ausente;
 *   S8  fronteira do `isFresh` (exactamente no TTL já é velho).
 *
 * Correr: npx tsx verify/savingsCheck.ts
 */
import { cachedCall, isFresh, memoryStore, readCache, writeCache, TTL_ISS_TLE_MS, TTL_SETTINGS_MS } from '../src/lib/netCache';

let fail = 0;
const ok = (cond: boolean, msg: string) => {
  console.log(`${cond ? 'OK   ' : 'FALHA'} ${msg}`);
  if (!cond) fail++;
};

async function main() {
  const T0 = 1_700_000_000_000;
  const clock = (t: number) => () => t;

  // ── S1: sem cópia ──────────────────────────────────────────────────────────
  {
    const store = memoryStore();
    let calls = 0;
    const v = await cachedCall({
      key: 'k', ttlMs: 60_000, store, now: clock(T0),
      fetcher: async () => { calls++; return { n: 42 }; },
    });
    ok(calls === 1 && v.n === 42, 'S1 sem cópia → vai ao servidor (1 pedido) e devolve o valor');
    ok(readCache<{ n: number }>('k', store)?.v.n === 42, 'S1 e guarda a cópia');
  }

  // ── S2: cópia fresca ───────────────────────────────────────────────────────
  {
    const store = memoryStore();
    writeCache('k', { n: 7 }, T0, store);
    let calls = 0;
    const seen: boolean[] = [];
    const v = await cachedCall({
      key: 'k', ttlMs: 60_000, store, now: clock(T0 + 10_000),
      fetcher: async () => { calls++; return { n: 8 }; },
      onValue: (_x, meta) => seen.push(meta.fromCache),
    });
    ok(calls === 0, 'S2 cópia fresca → servidor NÃO é chamado (poupança de uma invocação)');
    ok(v.n === 7 && seen.length === 1 && seen[0] === true, 'S2 devolve a cópia e só uma entrega');
  }

  // ── S3: cópia velha ────────────────────────────────────────────────────────
  {
    const store = memoryStore();
    writeCache('k', { n: 1 }, T0, store);
    let calls = 0;
    const order: Array<{ n: number; fromCache: boolean }> = [];
    const v = await cachedCall({
      key: 'k', ttlMs: 60_000, store, now: clock(T0 + 120_000),
      fetcher: async () => { calls++; return { n: 2 }; },
      onValue: (x, meta) => order.push({ n: x.n, fromCache: meta.fromCache }),
    });
    ok(order.length === 2 && order[0].n === 1 && order[0].fromCache, 'S3 cópia velha entregue primeiro (ecrã imediato)');
    ok(calls === 1 && v.n === 2 && order[1].n === 2 && !order[1].fromCache, 'S3 depois renova e entrega o valor fresco');
    ok(readCache<{ n: number }>('k', store)?.v.n === 2, 'S3 e a cópia fica actualizada');
  }

  // ── S4: cópia velha + rede em baixo ────────────────────────────────────────
  {
    const store = memoryStore();
    writeCache('k', { n: 5 }, T0, store);
    let threw = false;
    let v: { n: number } | null = null;
    try {
      v = await cachedCall({
        key: 'k', ttlMs: 60_000, store, now: clock(T0 + 999_999),
        fetcher: async () => { throw new Error('rede em baixo'); },
      });
    } catch { threw = true; }
    ok(!threw && v?.n === 5, 'S4 rede em baixo com cópia → fica com a cópia, sem rebentar');
    ok(readCache<{ n: number }>('k', store)?.v.n === 5, 'S4 e não estraga a cópia boa');
  }

  // ── S5: sem cópia + rede em baixo ──────────────────────────────────────────
  {
    const store = memoryStore();
    let threw = false;
    try {
      await cachedCall({ key: 'vazio', ttlMs: 1000, store, fetcher: async () => { throw new Error('x'); } });
    } catch { threw = true; }
    ok(threw, 'S5 sem cópia e sem rede → rejeita (o chamador mostra o aviso, como antes)');
  }

  // ── S6: validades ──────────────────────────────────────────────────────────
  ok(TTL_SETTINGS_MS === 5 * 60_000, `S6 definições têm 5 min (${TTL_SETTINGS_MS / 60_000} min)`);
  ok(TTL_ISS_TLE_MS === 6 * 3600_000, `S6 TLE da ISS tem 6 h (${TTL_ISS_TLE_MS / 3_600_000} h)`);
  ok(TTL_ISS_TLE_MS > TTL_SETTINGS_MS, 'S6 o TLE (que muda devagar) dura mais que as definições');

  // ── S7: cache corrompido ───────────────────────────────────────────────────
  {
    const store = memoryStore();
    store.set('k', '{isto não é json');
    ok(readCache('k', store) === null, 'S7 cache corrompido → tratado como ausente');
  }

  // ── S8: fronteira ──────────────────────────────────────────────────────────
  ok(isFresh(T0, 1000, T0 + 999) === true, 'S8 dentro do TTL é fresco');
  ok(isFresh(T0, 1000, T0 + 1000) === false, 'S8 exactamente no TTL já não é fresco');

  console.log(fail ? `\n${fail} falha(s)` : '\nTudo OK');
  process.exit(fail ? 1 : 0);
}

void main();
