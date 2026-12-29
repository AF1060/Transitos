/**
 * Observações manuais do utilizador — guardadas SÓ no dispositivo (localStorage).
 * Nunca saem do telemóvel/browser: sem base de dados, sem rede, sem créditos.
 * Um registo por voo+passagem (id arredondado a 30 s para absorver deriva da previsão).
 */

/** Geometria da previsão no instante em que a observação foi registada. */
export interface ObsGeom {
  /** Separação mínima prevista ao centro do disco (graus). */
  minSep: number;
  /** Desvio com sinal (direita/cima) — é isto que permite medir o enviesamento. */
  dRight: number | null;
  dUp: number | null;
  radiusDeg: number;
  rangeKm: number;
  /** Tamanho aparente (% do diâmetro do disco) — ver `src/lib/planeSize.ts`. */
  sizePct: number | null;
  /** Idade do fixo que gerou a previsão (s). > 60 s = não serve para calibrar. */
  fixAgeS: number | null;
}

/**
 * Cruzou o disco, passou ao lado, ou não se sabe.
 *
 * A 2026-12-29 o utilizador confirmou três passagens lunares e **só uma cruzou o disco** (as
 * outras duas passaram a 0,16–0,35° da orla, ainda enquadráveis com a Lua ao lado). Sem este
 * campo, as três entravam como "visto" e a estatística dizia que o modelo tinha acertado três
 * trânsitos — quando acertou um e apontou bem o céu nos outros dois.
 */
export type ObsCrossed = 'disco' | 'lado' | null;

export const CROSSED_OPTIONS: { id: Exclude<ObsCrossed, null>; label: string }[] = [
  { id: 'disco', label: 'Cruzou o disco' },
  { id: 'lado', label: 'Passou ao lado' },
];

export interface Observation {
  id: string;
  icao24: string;
  callsign: string;
  target: 'Sol' | 'Lua';
  /** Entrada prevista no disco (epoch ms). */
  entry: number;
  /** Quando o utilizador registou (epoch ms). */
  observedAt: number;
  /** Altitude do avião no momento (m). */
  altM: number;
  /** Confirmou ter visto o avião (no disco ou ao lado, ver `crossed`). */
  seen: boolean;
  notes: string;
  /** Onde passou: no disco, ao lado, ou não se sabe. Linhas antigas: `undefined`. */
  crossed?: ObsCrossed;
  /** Medida da previsão naquele momento. Linhas antigas: `undefined`. */
  geom?: ObsGeom | null;
  /**
   * Linha do registo de previsões que esta observação respondeu (se casou) — é o que impede
   * a mesma passagem de ser contada duas vezes, uma pela observação e outra pelo painel.
   */
  predId?: string | null;
}

const KEY = 'transitos.observations.v1';

/** Dispara sempre que a coleção local muda (para a contagem do cabeçalho). */
export const OBS_EVENT = 'transitos-observations-changed';

const emit = () => {
  try { window.dispatchEvent(new Event(OBS_EVENT)); } catch {}
};

export const observationId = (icao24: string, entry: number) => `${icao24}-${Math.round(entry / 30_000)}`;

export function loadObservations(): Observation[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const v = JSON.parse(raw);
    return Array.isArray(v) ? (v as Observation[]) : [];
  } catch {
    return [];
  }
}

function persist(list: Observation[]): Observation[] {
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch {}
  emit();
  return list;
}

/** Insere ou substitui (mesmo id = mesma passagem). Devolve a lista atualizada. */
export function saveObservation(o: Observation): Observation[] {
  const list = loadObservations().filter((x) => x.id !== o.id);
  list.push(o);
  list.sort((a, b) => b.entry - a.entry);
  return persist(list);
}

export function removeObservation(id: string): Observation[] {
  return persist(loadObservations().filter((x) => x.id !== id));
}

export function clearObservations(): Observation[] {
  return persist([]);
}

/** Exportação CSV (; como separador, para o Excel em PT abrir direito). */
export function observationsCsv(list: Observation[]): string {
  const esc = (s: string) => `"${s.replace(/"/g, '""')}"`;
  const head = [
    'voo', 'alvo', 'entrada', 'registado', 'altitude_m', 'visto', 'cruzou', 'notas',
    'sep_min_deg', 'desvio_dir_deg', 'desvio_alt_deg', 'raio_deg', 'distancia_km',
    'tamanho_disco_pct', 'fixo_idade_s', 'previsao_id',
  ].join(';');
  const num = (v: number | null | undefined, d: number) =>
    (v === null || v === undefined || !Number.isFinite(v) ? '' : v.toFixed(d));
  const rows = list.map((o) => {
    const g = o.geom;
    return [
      esc(o.callsign || o.icao24),
      o.target,
      new Date(o.entry).toISOString(),
      new Date(o.observedAt).toISOString(),
      String(o.altM),
      o.seen ? 'sim' : 'nao',
      o.crossed ?? '',
      esc(o.notes),
      num(g?.minSep, 3),
      num(g?.dRight, 3),
      num(g?.dUp, 3),
      num(g?.radiusDeg, 3),
      num(g?.rangeKm, 2),
      num(g?.sizePct, 1),
      g?.fixAgeS === null || g?.fixAgeS === undefined ? '' : String(Math.round(g.fixAgeS)),
      o.predId ?? '',
    ].join(';');
  });
  return [head, ...rows].join('\n');
}

export function downloadCsv(filename: string, csv: string) {
  const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
