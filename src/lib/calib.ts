/**
 * Modo CALIBRAÇÃO — grava os fixos em bruto, seguidos, SÓ neste dispositivo.
 *
 * Porquê: a app prevê com fixos de 45 s, mas a calibração existente (base de dados,
 * 5 731 fixos) só tem pares a ~300 s. O regime que decide as previsões reais é
 * 10–60 s, e para o medir é preciso um radar que reporte mais depressa do que o
 * normal. Durante a gravação o vigia passa a pedir de 10 em 10 s.
 *
 * Regras:
 *  - janela curta e explícita (5–30 min, por omissão 10): não é um modo permanente;
 *  - só acelera quando o saldo da fonte está saudável (ver AircraftContext);
 *  - nada é enviado para o servidor — este ficheiro nunca sai do dispositivo a não
 *    ser que o utilizador o exporte e o envie;
 *  - o export sai no MESMO formato do export do Neon, para que
 *    `verify/calibBacktest.ts` o leia sem alterações (ver README da calibração).
 */

import type { Plane } from './aircraft';

export interface KV { get(k: string): string | null; set(k: string, v: string): void }

/** Linha compacta: `[icao24, callsign, posTimeS, lat, lon, altM, track, velocity, vrate, receivedAtMs]` */
export type CalibRow = [string, string, number, number, number, number, number, number, number, number];

const KEY = 'transitos.calib.v1';
export const CALIB_EVENT = 'transitos-calib-changed';
/** Tecto de linhas gravadas (≈ 700 kB no localStorage): 30 min a 10 s com ~40 aviões. */
export const MAX_ROWS = 8000;
/** Janelas oferecidas na UI (minutos). */
export const DURATIONS = [5, 10, 20, 30];
export const DEFAULT_MINUTES = 10;
/** Intervalo do vigia durante a gravação (ms). */
export const CALIB_POLL_MS = 10_000;

interface State { startedAt: number; minutes: number; rows: CalibRow[] }

export function memoryKV(): KV {
  const m = new Map<string, string>();
  return { get: (k) => m.get(k) ?? null, set: (k, v) => void m.set(k, v) };
}

function browserKV(): KV {
  const has = (() => { try { return typeof localStorage !== 'undefined'; } catch { return false; } })();
  if (!has) return memoryKV();
  return {
    get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
    set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* quota/privado */ } },
  };
}

const round = (v: number, d: number) => {
  const f = 10 ** d;
  return Math.round(v * f) / f;
};

/** Linha a partir de um fixo vivo (valores arredondados ao que o feed já tem). */
export function rowFromPlane(p: Plane, receivedAt: number): CalibRow {
  return [
    p.icao24, (p.callsign ?? '').trim(),
    round(p.posTime, 1), round(p.lat, 5), round(p.lon, 5), Math.round(p.altM),
    round(p.track, 1), round(p.velocity, 1), round(p.vrate, 2), receivedAt,
  ];
}

export function createCalib(kv: KV = browserKV(), nowFn: () => number = () => Date.now()) {
  const read = (): State | null => {
    try {
      const raw = kv.get(KEY);
      if (!raw) return null;
      const v = JSON.parse(raw) as unknown;
      const s = v as State;
      return s && Number.isFinite(s.startedAt) && Number.isFinite(s.minutes) && Array.isArray(s.rows) ? s : null;
    } catch {
      return null;
    }
  };

  const write = (s: State | null) => {
    if (s) kv.set(KEY, JSON.stringify(s));
    else kv.set(KEY, '');
    try { window.dispatchEvent(new Event(CALIB_EVENT)); } catch { /* sem DOM */ }
  };

  /** Estado atual, já com a expiração aplicada (uma janela que acabou desliga-se sozinha). */
  const state = () => {
    const s = read();
    if (!s) return { active: false, startedAt: null, minutes: 0, endsAt: null, remainingMs: 0, rows: 0 };
    const endsAt = s.startedAt + s.minutes * 60_000;
    const remainingMs = endsAt - nowFn();
    if (remainingMs <= 0) {
      write(null);
      return { active: false, startedAt: null, minutes: 0, endsAt: null, remainingMs: 0, rows: 0 };
    }
    return { active: true, startedAt: s.startedAt, minutes: s.minutes, endsAt, remainingMs, rows: s.rows.length };
  };

  const start = (minutes = DEFAULT_MINUTES) => {
    const m = Math.max(1, Math.min(60, Math.round(minutes)));
    write({ startedAt: nowFn(), minutes: m, rows: [] });
    return state();
  };

  const stop = () => { write(null); return state(); };

  /**
   * Acrescenta os fixos desta recolha. Ignora repetições do mesmo fixo
   * (mesmo icao24 e mesmo instante) e para em silêncio quando a janela fechou.
   */
  const add = (planes: Plane[], receivedAt = nowFn()): number => {
    const s = read();
    if (!s) return 0;
    if (s.startedAt + s.minutes * 60_000 <= receivedAt) { write(null); return 0; }
    const seen = new Set(s.rows.map((r) => `${r[0]}|${r[2]}`));
    let added = 0;
    for (const p of planes) {
      if (!p.icao24) continue;
      const row = rowFromPlane(p, receivedAt);
      const k = `${row[0]}|${row[2]}`;
      if (seen.has(k)) continue;
      seen.add(k);
      s.rows.push(row);
      added++;
      if (s.rows.length >= MAX_ROWS) break;
    }
    if (added) write(s);
    return added;
  };

  const rows = (): CalibRow[] => read()?.rows ?? [];
  const clear = () => {
    const s = read();
    if (s) write({ ...s, rows: [] });
  };

  return { state, start, stop, add, rows, clear };
}

export type CalibStore = ReturnType<typeof createCalib>;

export const calib = createCalib();
export const calibIsActive = () => calib.state().active;

// --- Ficheiros (formato do export do Neon, lido por verify/calibBacktest.ts) ---

const isoAt = (s: number) => new Date(s * 1000).toISOString();

export function calibJson(list: CalibRow[], exportedAt = new Date()): string {
  const rows = list.map(([icao24, callsign, t, lat, lon, altM, track, speed, _vr, receivedAt]) => ({
    icao24, callsign, seen_at: isoAt(t),
    latitude: lat, longitude: lon, altitude_m: altM, track, speed,
    received_at: new Date(receivedAt).toISOString(),
  }));
  return JSON.stringify({
    app: 'transitos', kind: 'calib', version: 1, exportedAt: exportedAt.toISOString(), rows,
  }, null, 1);
}

/** CSV idêntico ao do Neon (sem vírgulas nos valores → o parser do harness lê-o tal e qual). */
export function calibCsv(list: CalibRow[]): string {
  const head = 'icao24,callsign,seen_at,latitude,longitude,altitude_m,track,speed';
  const rows = list.map(([icao24, callsign, t, lat, lon, altM, track, speed]) =>
    [icao24, callsign.replace(/[,;\s]+/g, ''), isoAt(t), lat, lon, altM, track, speed].join(','));
  return [head, ...rows].join('\n');
}
