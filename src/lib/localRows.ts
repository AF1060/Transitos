/**
 * Espelho LOCAL das estatísticas de passagens — IndexedDB no próprio dispositivo.
 * Alimenta o mapa de probabilidades da página Rotas quando a fonte é "Local" ou "Ambos",
 * e serve de base ao ficheiro de exportação (JSON) que o utilizador controla.
 *
 * Porquê IndexedDB e não localStorage: quota prática do localStorage é ~5 MB partilhados
 * com toda a origem; aqui guardamos dezenas de milhares de linhas, particionadas por dia
 * (escrita pequena por dia, limpeza automática aos KEEP_DAYS dias).
 */

import type { SightingStatsRow } from './apiClient';

export type LocalRow = SightingStatsRow;

export const LOCALROWS_EVENT = 'transitos-localrows-changed';

const DB_NAME = 'transitos-local';
const STORE = 'rows'; // keyPath 'day' → { day, rows[] }
const KEEP_DAYS = 90;

const emit = () => {
  try { window.dispatchEvent(new Event(LOCALROWS_EVENT)); } catch {}
};

interface DayRecord { day: string; rows: LocalRow[] }

let dbp: Promise<IDBDatabase> | null = null;
function openDb(): Promise<IDBDatabase> {
  if (!dbp) {
    dbp = new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') { reject(new Error('indexedDB indisponível')); return; }
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'day' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbp;
}

function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  return openDb().then((db) => new Promise<T>((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const r = fn(t.objectStore(STORE));
    r.onsuccess = () => resolve(r.result as T);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error ?? new Error('transação abortada'));
  }));
}

/** Dentro de um dia: uma linha por voo+minuto (espelhos repetidos não duplicam). */
const rowKey = (r: LocalRow) => `${r.callsign}|${r.minuteOfDay}`;

/** Todas as linhas, ordenadas por dia (ascendente). Falha → lista vazia (best-effort). */
export async function loadLocalRows(): Promise<LocalRow[]> {
  try {
    const all = await run<DayRecord[]>('readonly', (s) => s.getAll());
    return all.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0)).flatMap((d) => d.rows);
  } catch {
    return [];
  }
}

export async function localRowCount(): Promise<number> {
  return (await loadLocalRows()).length;
}

/** Acrescenta linhas (agrupadas por dia), deduplica dentro de cada dia e apaga dias fora da retenção. */
export async function appendLocalRows(rows: LocalRow[]): Promise<void> {
  if (!rows.length) return;
  try {
    const byDay = new Map<string, LocalRow[]>();
    for (const r of rows) {
      const a = byDay.get(r.day);
      if (a) a.push(r); else byDay.set(r.day, [r]);
    }
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const t = db.transaction(STORE, 'readwrite');
      const store = t.objectStore(STORE);
      for (const [day, rs] of byDay) {
        const g = store.get(day);
        g.onsuccess = () => {
          const rec = g.result as DayRecord | undefined;
          if (rec) {
            const seen = new Set(rec.rows.map(rowKey));
            for (const r of rs) { const k = rowKey(r); if (!seen.has(k)) { seen.add(k); rec.rows.push(r); } }
            store.put(rec);
          } else {
            store.put({ day, rows: rs });
          }
        };
      }
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error ?? new Error('transação abortada'));
    });
    await pruneDays();
    emit();
  } catch {
    // espelho é best-effort: nunca quebra o registo do servidor por causa disto
  }
}

async function pruneDays(): Promise<void> {
  const cut = new Date(Date.now() - KEEP_DAYS * 86_400_000);
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Lisbon', year: 'numeric', month: '2-digit', day: '2-digit' })
      .formatToParts(cut).map((x) => [x.type, x.value]),
  );
  const cutoff = `${p.year}-${p.month}-${p.day}`;
  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const t = db.transaction(STORE, 'readwrite');
      const g = t.objectStore(STORE).getAllKeys();
      g.onsuccess = () => {
        for (const k of g.result) if (String(k) < cutoff) t.objectStore(STORE).delete(k);
      };
      t.oncomplete = () => resolve();
      t.onerror = () => resolve(); // best-effort
      t.onabort = () => resolve();
    });
  } catch {
    // sem IndexedDB não há o que limpar
  }
}

// --- Ficheiro (export/import) ---

function isRow(r: unknown): r is LocalRow {
  if (!r || typeof r !== 'object') return false;
  const o = r as Record<string, unknown>;
  return typeof o.callsign === 'string' && typeof o.airline === 'string'
    && typeof o.weekday === 'number' && typeof o.minuteOfDay === 'number' && typeof o.day === 'string'
    && typeof o.latitude === 'number' && typeof o.longitude === 'number'
    && typeof o.altitudeM === 'number' && typeof o.track === 'number' && typeof o.speed === 'number';
}

/** O "ficheiro com as estatísticas": JSON portável entre dispositivos. */
export async function exportLocalRows(): Promise<string> {
  const rows = await loadLocalRows();
  return JSON.stringify({ app: 'transitos', kind: 'sightings', version: 1, exportedAt: new Date().toISOString(), rows }, null, 1);
}

export function downloadLocalRows(json: string): void {
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `estatisticas-transitos-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

/** Aceita o objeto exportado ou uma lista crua. Devolve contagens para o toast. */
export async function importLocalRows(text: string): Promise<{ imported: number; total: number }> {
  const v = JSON.parse(text) as unknown;
  const rows = Array.isArray(v) ? v : (v as { rows?: unknown })?.rows;
  if (!Array.isArray(rows)) throw new Error('formato inválido');
  const valid = rows.filter(isRow);
  await appendLocalRows(valid);
  const total = (await loadLocalRows()).length;
  return { imported: valid.length, total };
}
