/**
 * Observações manuais do utilizador — guardadas SÓ no dispositivo (localStorage).
 * Nunca saem do telemóvel/browser: sem base de dados, sem rede, sem créditos.
 * Um registo por voo+passagem (id arredondado a 30 s para absorver deriva da previsão).
 */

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
  /** Confirmou ter visto o cruzamento. */
  seen: boolean;
  notes: string;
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
  const head = ['voo', 'alvo', 'entrada', 'registado', 'altitude_m', 'visto', 'notas'].join(';');
  const rows = list.map((o) =>
    [
      esc(o.callsign || o.icao24),
      o.target,
      new Date(o.entry).toISOString(),
      new Date(o.observedAt).toISOString(),
      String(o.altM),
      o.seen ? 'sim' : 'nao',
      esc(o.notes),
    ].join(';'),
  );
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
