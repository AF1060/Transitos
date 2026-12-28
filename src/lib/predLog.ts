/**
 * Registo de PREVISÕES e do que aconteceu — guardado SÓ neste dispositivo
 * (localStorage). Não vai à base de dados nem à rede: é o instrumento que falta
 * para medir o erro do modelo no regime 10–60 s, que é o único que a app usa
 * quando está a prever (a base de dados só tem fixos a ~300 s de intervalo).
 *
 * Cada linha é um retrato completo: a previsão que o utilizador viu, o FIXO que a
 * gerou (posição/rumo/velocidade/altitude e o seu instante), o local e as
 * definições usadas. Com isso é possível recalcular a previsão fora da app
 * (verify/calibBacktest.ts) e comparar com o que ele respondeu depois.
 *
 * As respostas são três, não duas: "vi" / "não vi" / "não olhei". A terceira é o
 * que impede o registo de se contaminar — quem não estava a olhar não é prova de
 * nada, e misturá-lo com "não vi" enviesaria o modelo para o lado errado.
 *
 * Lógica pura em `createPredLog(kv)`: os testes (verify/predLogCheck.ts) injectam
 * um armazenamento em memória e não precisam de browser.
 */

import { isNearDisc, type Plane, type PlanePrediction } from './aircraft';

export type Outcome = 'vi' | 'nao-vi' | 'nao-olhei';
export const OUTCOMES: { id: Outcome; label: string }[] = [
  { id: 'vi', label: 'Vi' },
  { id: 'nao-vi', label: 'Não vi' },
  { id: 'nao-olhei', label: 'Não olhei' },
];

/** O fixo que originou a previsão — sem isto o registo não serve para recalibrar. */
export interface PredFix {
  posTime: number; lat: number; lon: number; altM: number;
  velocity: number; track: number; vrate: number;
  turn?: number; maneuvering?: boolean;
}

export interface PredLogEntry {
  id: string;
  /** Quando a previsão foi registada (epoch ms). */
  createdAt: number;
  icao24: string;
  callsign: string;
  target: 'Sol' | 'Lua';
  /** Instante previsto do momento mais próximo (epoch ms). */
  closest: number;
  /** Instante previsto de entrada no disco (null = não entra aqui). */
  entry: number | null;
  /** Geometria no instante do registo. */
  minSep: number; radiusDeg: number; errDeg: number; errS: number; rangeKm: number;
  confidence: 'alta' | 'média' | 'baixa';
  trust: 'alta' | 'média' | 'baixa';
  fix: PredFix;
  /** Idade do fixo quando a previsão foi registada (s) — o regime que queremos medir. */
  fixAgeS: number;
  home: { lat: number; lon: number; alt: number };
  settings: { maxTravelKm: number; aircraftOffsetPercent: number };
  outcome: Outcome | null;
  answeredAt: number | null;
}

export interface KV { get(k: string): string | null; set(k: string, v: string): void }

const KEY = 'transitos.predlog.v1';
/** Tecto: ~400 linhas ≈ 250 kB — cabe no localStorage e cobre meses de uso. */
export const MAX_ENTRIES = 400;
/** Duas previsões do mesmo avião/alvo a menos de 30 s uma da outra são a MESMA passagem. */
export const SAME_PASS_MS = 30_000;

export const PREDLOG_EVENT = 'transitos-predlog-changed';

export function memoryKV(): KV {
  const m = new Map<string, string>();
  return { get: (k) => m.get(k) ?? null, set: (k, v) => void m.set(k, v) };
}

function browserKV(): KV {
  const has = (() => { try { return typeof localStorage !== 'undefined'; } catch { return false; } })();
  if (!has) return memoryKV();
  return {
    get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
    set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* quota/privado: best-effort */ } },
  };
}

/** Identificação estável de uma passagem (para o utilizador responder sobre ela). */
export const predId = (icao24: string, target: string, closest: number) =>
  `${icao24}|${target}|${Math.round(closest / SAME_PASS_MS)}`;

/**
 * Constrói a linha a partir de uma previsão viva. `now` é o instante do registo:
 * `fixAgeS` mede a distância entre o fixo e esse instante — é o número que diz em
 * que regime a previsão foi feita.
 */
export function entryFrom(
  p: PlanePrediction,
  home: { lat: number; lon: number; alt: number },
  target: 'Sol' | 'Lua',
  settings: { maxTravelKm: number; aircraftOffsetPercent: number },
  now: number,
): PredLogEntry {
  const plane: Plane = p.plane;
  return {
    id: predId(plane.icao24, target, p.entry ?? p.closest),
    createdAt: now,
    icao24: plane.icao24,
    callsign: plane.callsign,
    target,
    closest: p.closest,
    entry: p.entry,
    minSep: p.minSep,
    radiusDeg: p.radiusDeg,
    errDeg: p.errDeg,
    errS: p.errS,
    rangeKm: p.rangeKm,
    confidence: p.confidence,
    trust: p.trust,
    fix: {
      posTime: plane.posTime, lat: plane.lat, lon: plane.lon, altM: plane.altM,
      velocity: plane.velocity, track: plane.track, vrate: plane.vrate,
      turn: plane.turn, maneuvering: plane.maneuvering,
    },
    fixAgeS: Math.max(0, Math.round(now / 1000 - plane.posTime)),
    home: { lat: home.lat, lon: home.lon, alt: home.alt },
    settings: { maxTravelKm: settings.maxTravelKm, aircraftOffsetPercent: settings.aircraftOffsetPercent },
    outcome: null,
    answeredAt: null,
  };
}

/** Só interessa registar o que chega perto do disco (ou à banda da orla). */
/**
 * O que merece ser registado (e alarmado): só o que passa perto do disco **daqui**.
 *
 * Antes, um local alternativo ao alcance de condução bastava para a previsão entrar — e
 * isso enchia o registo (e o radar) de aviões a 100° do disco, a levantar de um aeroporto
 * qualquer, que nunca poderiam cruzar o disco. Ver `NEAR_SEP_DEG` em aircraft.ts.
 */
export function isInteresting(p: PlanePrediction): boolean {
  return isNearDisc(p);
}

function isEntry(v: unknown): v is PredLogEntry {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  const f = o.fix as Record<string, unknown> | undefined;
  return typeof o.id === 'string' && typeof o.icao24 === 'string' && typeof o.callsign === 'string'
    && (o.target === 'Sol' || o.target === 'Lua')
    && Number.isFinite(o.closest) && Number.isFinite(o.createdAt)
    && !!f && Number.isFinite(f.posTime) && Number.isFinite(f.lat) && Number.isFinite(f.lon)
    && Number.isFinite(f.altM) && Number.isFinite(f.velocity) && Number.isFinite(f.track);
}

export function createPredLog(kv: KV = browserKV()) {
  const load = (): PredLogEntry[] => {
    try {
      const raw = kv.get(KEY);
      if (!raw) return [];
      const v = JSON.parse(raw) as unknown;
      const list = Array.isArray(v) ? v : (v as { entries?: unknown })?.entries;
      return Array.isArray(list) ? (list.filter(isEntry) as PredLogEntry[]) : [];
    } catch {
      return [];
    }
  };

  const persist = (list: PredLogEntry[]): PredLogEntry[] => {
    const trimmed = [...list].sort((a, b) => b.createdAt - a.createdAt).slice(0, MAX_ENTRIES);
    kv.set(KEY, JSON.stringify(trimmed));
    try { window.dispatchEvent(new Event(PREDLOG_EVENT)); } catch { /* sem DOM */ }
    return trimmed;
  };

  /**
   * Acrescenta previsões novas, ignorando as que já existem (mesma passagem:
   * mesmo avião/alvo e momento mais próximo a menos de 30 s). Devolve quantas
   * entraram — a UI usa isso para não reescrever o armazenamento a cada 2 s.
   */
  const record = (incoming: PredLogEntry[]): number => {
    if (!incoming.length) return 0;
    const list = load();
    const fresh = incoming.filter((e) =>
      !list.some((x) => x.icao24 === e.icao24 && x.target === e.target && Math.abs(x.closest - e.closest) <= SAME_PASS_MS));
    if (!fresh.length) return 0;
    persist([...list, ...fresh]);
    return fresh.length;
  };

  const answer = (id: string, outcome: Outcome, at = Date.now()): PredLogEntry[] => {
    const list = load().map((e) => (e.id === id ? { ...e, outcome, answeredAt: at } : e));
    return persist(list);
  };

  const clear = (): PredLogEntry[] => persist([]);

  const remove = (id: string): PredLogEntry[] => persist(load().filter((e) => e.id !== id));

  return { load, record, answer, clear, remove };
}

export type PredLogStore = ReturnType<typeof createPredLog>;

/** Instância da app (browser). Os testes criam a sua com `createPredLog(memoryKV())`. */
export const predLog = createPredLog();

// --- Ficheiros ---

const iso = (t: number | null) => (t === null ? '' : new Date(t).toISOString());

export function predLogJson(list: PredLogEntry[], exportedAt = new Date()): string {
  return JSON.stringify({
    app: 'transitos', kind: 'predlog', version: 1,
    exportedAt: exportedAt.toISOString(),
    entries: list,
  }, null, 1);
}

const esc = (s: string) => `"${s.replace(/"/g, '""')}"`;
const n = (v: number, d: number) => v.toFixed(d);

/** CSV com ';' (Excel em PT) — colunas planas, incluindo o fixo, para análise direta. */
export function predLogCsv(list: PredLogEntry[]): string {
  const head = [
    'id', 'resultado', 'respondido_em', 'voo', 'icao24', 'alvo',
    'previsto_entrada', 'previsto_mais_perto', 'registado_em',
    'sep_min_deg', 'raio_deg', 'erro_deg', 'erro_s', 'distancia_km', 'confianca', 'dados',
    'fixo_hora', 'fixo_idade_s', 'fixo_lat', 'fixo_lon', 'fixo_alt_m', 'fixo_rumo', 'fixo_vel_ms', 'fixo_vr_ms',
    'obs_lat', 'obs_lon', 'obs_alt_m', 'max_km', 'offset_pct',
  ].join(';');
  const rows = list.map((e) => [
    e.id, e.outcome ?? '', iso(e.answeredAt), esc(e.callsign), e.icao24, e.target,
    iso(e.entry), iso(e.closest), iso(e.createdAt),
    n(e.minSep, 3), n(e.radiusDeg, 3), n(e.errDeg, 3), n(e.errS, 1), n(e.rangeKm, 2), e.confidence, e.trust,
    iso(e.fix.posTime * 1000), String(e.fixAgeS), n(e.fix.lat, 5), n(e.fix.lon, 5), String(Math.round(e.fix.altM)),
    n(e.fix.track, 1), n(e.fix.velocity, 1), n(e.fix.vrate, 2),
    n(e.home.lat, 5), n(e.home.lon, 5), String(Math.round(e.home.alt)), String(e.settings.maxTravelKm),
    String(e.settings.aircraftOffsetPercent),
  ].join(';'));
  return [head, ...rows].join('\n');
}

/** Importação (para juntar registos de dois telemóveis): aceita {entries} ou lista crua. */
export function parsePredLog(text: string, kv: KV = browserKV()): number {
  const v = JSON.parse(text) as unknown;
  const list = Array.isArray(v) ? v : (v as { entries?: unknown })?.entries;
  if (!Array.isArray(list)) throw new Error('formato inválido');
  return createPredLog(kv).record(list.filter(isEntry) as PredLogEntry[]);
}
