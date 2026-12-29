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

import { FIX_AGE_MAX_S, isNearDisc, NEAR_SEP_DEG, type Plane, type PlanePrediction } from './aircraft';
import { easyToSee } from './planeSize';
import type { Observation } from './observations';

/**
 * Três respostas — e "não cruzou" não é o mesmo que "não olhei".
 *
 * "Não vi" misturava duas coisas: o avião **não cruzou** (a previsão estava certa) e
 * **ninguém o viu**. Numa passagem a 5° do disco, com teleobjetiva, a resposta honesta é a
 * primeira — e é a que diz ao modelo o que ele precisa de saber.
 */
export type Outcome = 'vi' | 'nao-cruzou' | 'nao-olhei';
/** `nao-vi` é o valor antigo (antes de 2026-12-28): lido como `nao-cruzou`. */
const LEGACY: Record<string, Outcome> = { 'nao-vi': 'nao-cruzou' };

export const OUTCOMES: { id: Outcome; label: string }[] = [
  { id: 'vi', label: 'Cruzou' },
  { id: 'nao-cruzou', label: 'Não cruzou' },
  { id: 'nao-olhei', label: 'Não olhei' },
];

/**
 * Por onde passou, quando não cruzou: o desvio com sinal. É o que permite dizer se o modelo
 * está sistematicamente alto ou baixo (refracção, altitude, `vrate`) e não apenas "errou
 * 3,5°". Referencial de quem olha para o disco a olho nu.
 */
export type Miss = 'certo' | 'acima' | 'abaixo' | 'esquerda' | 'direita';
/**
 * "Passou onde?" — sempre RELATIVO À PREVISÃO, não ao disco. A pergunta antiga ("Acima / Abaixo
 * / Esquerda / Direita") não dizia de quê e o utilizador não sabia responder: acima do disco?
 * acima do centro? E não havia forma de dizer "a previsão estava certa".
 *
 * Assim: "No sítio previsto" é a resposta que confirma o modelo; as outras quatro são o resíduo
 * (o modelo disse 3,5° à direita, passou mais à esquerda → o erro real era menor). O `dRight`/
 * `dUp` gravados continuam a ser a medida; este campo é a leitura humana dela.
 */
export const MISSES: { id: Miss; label: string }[] = [
  { id: 'certo', label: 'No sítio previsto' },
  { id: 'acima', label: 'Mais acima' },
  { id: 'abaixo', label: 'Mais abaixo' },
  { id: 'esquerda', label: 'Mais à esquerda' },
  { id: 'direita', label: 'Mais à direita' },
];

/** O fixo que originou a previsão — sem isto o registo não serve para recalibrar. */
export interface PredFix {
  posTime: number; lat: number; lon: number; altM: number;
  velocity: number; track: number; vrate: number;
  turn?: number; maneuvering?: boolean;
}

export interface PredLogEntry {
  id: string;
  /**
   * Instante DESTE retrato (epoch ms). As afinações feitas **antes** do acontecimento
   * actualizam-no (é o que mantém `fixAgeS` coerente com o fixo guardado); o `id` é que
   * identifica a passagem e não muda.
   */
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
  /** Desvio com sinal ao centro do disco no instante mais próximo (graus, x = direita,
   * y = cima). `null` nas linhas antigas, que só guardavam o módulo. */
  dRight: number | null; dUp: number | null;
  confidence: 'alta' | 'média' | 'baixa';
  trust: 'alta' | 'média' | 'baixa';
  fix: PredFix;
  /** Idade do fixo quando a previsão foi registada (s) — o regime que queremos medir. */
  fixAgeS: number;
  home: { lat: number; lon: number; alt: number };
  settings: { maxTravelKm: number; aircraftOffsetPercent: number };
  /**
   * Tamanho aparente da passagem (% do diâmetro do disco) no momento em que foi registada.
   * `null` nas linhas antigas (anteriores a 2026-12-29). Abaixo de 10 % a passagem é
   * «difícil de ver» e **não conta para a calibração** — ver `src/lib/planeSize.ts`.
   */
  sizePct: number | null;
  outcome: Outcome | null;
  /** Por onde passou (só quando não cruzou e o utilizador precisou). */
  miss: Miss | null;
  answeredAt: number | null;
}

export interface KV { get(k: string): string | null; set(k: string, v: string): void }

const KEY = 'transitos.predlog.v1';
/** Tecto: ~400 linhas ≈ 250 kB — cabe no localStorage e cobre meses de uso. */
export const MAX_ENTRIES = 400;
/**
 * Mesma passagem: o mesmo avião/alvo, com o momento mais próximo a menos de 30 s — mas
 * também **tudo o que é registado em sequência** enquanto a previsão está viva.
 *
 * O `closest`/`entry` de uma previsão afina-se a cada fixo novo (2 s), e o desvio acumula:
 * aos 90 s já não cabe na janela dos 30 s e o registo antigo criava uma **linha nova para
 * o mesmo avião**, com outros graus — o utilizador via a mesma passagem repetida (e era
 * convidado a responder outra vez). A janela de registo resolve isso: previsões do mesmo
 * avião/alvo registadas seguidas (`SAME_PASS_WINDOW_MS`) são a mesma passagem.
 */
export const SAME_PASS_MS = 30_000;
/** Enquanto dura uma previsão viva: um avião/alvo não é "outra passagem" dentro disto. */
export const SAME_PASS_WINDOW_MS = 15 * 60_000;

/** Mesma passagem? Ver `SAME_PASS_MS` / `SAME_PASS_WINDOW_MS`. */
const samePass = (a: PredLogEntry, b: PredLogEntry) =>
  a.icao24 === b.icao24 && a.target === b.target &&
  (Math.abs(a.closest - b.closest) <= SAME_PASS_MS ||
    Math.abs(a.createdAt - b.createdAt) <= SAME_PASS_WINDOW_MS);

/**
 * A estimativa mudou o suficiente para valer a pena reescrever a linha? (Graus, entrada no
 * disco, classe de confiança ou deslocação do instante previsto.) Sem isto, uma linha seria
 * reescrita a cada 2 s; com isto, só quando há notícia.
 */
const materiallyDifferent = (a: PredLogEntry, b: PredLogEntry) =>
  (a.entry === null) !== (b.entry === null) ||
  Math.abs(a.minSep - b.minSep) >= 0.5 ||
  a.confidence !== b.confidence ||
  Math.abs((a.entry ?? a.closest) - (b.entry ?? b.closest)) >= 20_000 ||
  Math.abs(a.fixAgeS - b.fixAgeS) >= 30;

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
    dRight: Number.isFinite(p.dRight) ? p.dRight : null,
    dUp: Number.isFinite(p.dUp) ? p.dUp : null,
    radiusDeg: p.radiusDeg,
    errDeg: p.errDeg,
    errS: p.errS,
    rangeKm: p.rangeKm,
    sizePct: Number.isFinite(p.sizePct) ? p.sizePct : null,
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
    miss: null,
    answeredAt: null,
  };
}

/**
 * O que uma observação vale como resposta no painel de calibração.
 *
 * "Vi" → cruzou/visto; não vi → não cruzou (a honestidade é a mesma do painel: "não olhei" é
 * outra coisa e só o utilizador a pode dar, no painel).
 */
export function observationOutcome(o: { seen: boolean }): { outcome: Outcome; miss: Miss | null } {
  return o.seen ? { outcome: 'vi', miss: null } : { outcome: 'nao-cruzou', miss: null };
}

/**
 * Esta linha serve para calibrar o modelo?
 *
 * Três razões para não servir:
 *  1. **fixo velho** (mais de `FIX_AGE_MAX_S`): a previsão foi feita com dados que já não
 *     descrevem o avião — o erro medido seria do fixo, não do modelo;
 *  2. **fora da banda** (`NEAR_SEP_DEG`): a previsão afinou para 22° do centro (aconteceu com o
 *     TAM8149 a 29/12 — entrou na banda com uma estimativa má e derivou para longe). Perguntar
 *     "por onde passou" a 22° não tem resposta possível e não mede nada;
 *  3. **passagem abaixo de 10 % do disco E não vista**: é «difícil de ver», e um "não vi" num
 *     risco de 4 % não é erro do modelo (decisão de 2026-12-29).
 *
 * **Um "vi" conta sempre**, mesmo a 6 %: as três passagens lunares de 29/12 estavam a 6,5–6,9 %
 * e o utilizador viu-as todas com teleobjectiva — o tamanho só serve para interpretar as
 * respostas negativas.
 */
export function usableForCalibration(e: PredLogEntry): boolean {
  if (e.fixAgeS > FIX_AGE_MAX_S) return false;
  if (e.minSep > NEAR_SEP_DEG) return false;
  if (e.outcome === 'vi') return true;
  if (e.sizePct !== null && !easyToSee(e.sizePct)) return false;
  return true;
}

/** Porque é que a linha não conta (para a UI). `null` = conta. */
export function notUsableReason(e: PredLogEntry): string | null {
  if (e.fixAgeS > FIX_AGE_MAX_S) return `fixo com ${Math.round(e.fixAgeS)} s (limite ${FIX_AGE_MAX_S} s)`;
  if (e.minSep > NEAR_SEP_DEG) return `fora da banda: ${e.minSep.toFixed(1)}° do centro (limite ${NEAR_SEP_DEG}°)`;
  if (e.outcome !== 'vi' && e.sizePct !== null && !easyToSee(e.sizePct)) {
    return `difícil de ver (${Math.round(e.sizePct)} % do disco)`;
  }
  return null;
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

/**
 * Antecedência com que uma passagem entra no registo: 3 minutos.
 *
 * A previsão de um avião a 10 minutos ainda anda dezenas de segundos a cada fixo novo — e um
 * avião em aproximação pode aterrar (ou ser vetorado) pelo caminho. Registar nessa altura
 * enchia o painel de perguntas sobre voos que nunca chegariam a passar, e guardava o retrato
 * menos preciso da passagem. Aos 3 minutos já há o que responder, e é o regime (fixo de
 * 10–60 s) que o registo existe para medir.
 */
export const RECORD_LEAD_S = 180;

/** Vale a pena registar agora? Perto do disco **e** com a passagem à porta. */
export const shouldRecord = (p: PlanePrediction, now: number) =>
  isInteresting(p) && (p.entry ?? p.closest) - now <= RECORD_LEAD_S * 1000;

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

/** Linhas antigas: `nao-vi` passa a `nao-cruzou`; direção e desvio com sinal podem faltar. */
const normalize = (e: PredLogEntry): PredLogEntry => ({
  ...e,
  outcome: e.outcome ? (LEGACY[e.outcome as string] ?? e.outcome) : null,
  miss: e.miss ?? null,
  dRight: Number.isFinite(e.dRight) ? (e.dRight as number) : null,
  dUp: Number.isFinite(e.dUp) ? (e.dUp as number) : null,
  sizePct: Number.isFinite(e.sizePct) ? (e.sizePct as number) : null,
});

export function createPredLog(kv: KV = browserKV()) {
  const load = (): PredLogEntry[] => {
    try {
      const raw = kv.get(KEY);
      if (!raw) return [];
      const v = JSON.parse(raw) as unknown;
      const list = Array.isArray(v) ? v : (v as { entries?: unknown })?.entries;
      return Array.isArray(list) ? (list.filter(isEntry) as PredLogEntry[]).map(normalize) : [];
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
   * Acrescenta previsões novas. A mesma passagem (ver `samePass`) **não** cria linha nova:
   * se ainda não foi respondida, o acontecimento ainda está no futuro e a estimativa mudou de
   * forma material, a linha existente é actualizada no lugar (fica o `id`, para a resposta
   * continuar a valer). Passado o acontecimento, a linha congela.
   * Devolve quantas linhas entraram — a UI usa isso para não reescrever o armazenamento a
   * cada 2 s.
   */
  const record = (incoming: PredLogEntry[]): number => {
    if (!incoming.length) return 0;
    const list = [...load()];
    let added = 0, touched = false;
    for (const e of incoming) {
      const i = list.findIndex((x) => samePass(x, e));
      if (i < 0) {
        list.push(e);
        added++;
        touched = true;
        continue;
      }
      const old = list[i];
      if (old.outcome !== null) continue; // já respondida: não se mexe
      // Passado o momento previsto, o retrato CONGELA. A partir daí a "previsão" que se
      // recalcularia já não é uma previsão: é a reapreciação de um avião que seguiu o seu
      // caminho (o mínimo da janela passa a ser o próprio instante presente, e a linha
      // perdia o que tinha dito antes do acontecimento). Visto num export real de 28/12:
      // uma linha dizia 3,54° do centro porque tinha sido reescrita 34 s depois da hora
      // prevista.
      if ((old.entry ?? old.closest) <= e.createdAt) continue;
      if (!materiallyDifferent(old, e)) continue;
      // `createdAt` passa a ser o instante DESTE retrato: com o `id` fixo (é a chave da
      // resposta), é o que mantém `fixAgeS` coerente com o fixo guardado.
      list[i] = { ...e, id: old.id, outcome: null, answeredAt: null };
      touched = true;
    }
    if (touched) persist(list);
    return added;
  };

  const answer = (id: string, outcome: Outcome, at = Date.now()): PredLogEntry[] => {
    const list = load().map((e) => (e.id === id
      ? { ...e, outcome, miss: outcome === 'nao-cruzou' ? e.miss : null, answeredAt: at }
      : e));
    return persist(list);
  };

  /**
   * Liga uma observação à linha da previsão que ela responde e responde por ela.
   *
   * Critério: mesmo avião e mesmo alvo, com o instante previsto a menos de 60 s do que a
   * observação tem — a previsão afina a cada fixo, por isso não se compara ao milissegundo.
   * **Não sobrepõe uma resposta dada à mão** (`outcome !== null`): quem respondeu no painel
   * sabe mais do que o formulário. Devolve a linha casada (ou `null` se não houver).
   */
  const answerFromObservation = (o: Observation): { id: string; outcome: Outcome; replied: boolean } | null => {
    const target = o.target;
    const cand = load()
      .filter((e) => e.icao24 === o.icao24 && e.target === target)
      .map((e) => ({ e, dt: Math.abs((e.entry ?? e.closest) - o.entry) }))
      .filter((x) => x.dt <= 60_000)
      .sort((a, b) => a.dt - b.dt)[0];
    if (!cand) return null;
    if (cand.e.outcome !== null) return { id: cand.e.id, outcome: cand.e.outcome, replied: false };
    const { outcome, miss } = observationOutcome(o);
    const answered: PredLogEntry[] = load().map((e) => ({
      ...e,
      outcome: e.id === cand.e.id ? outcome : e.outcome,
      miss: e.id === cand.e.id ? miss : e.miss,
      answeredAt: e.id === cand.e.id ? Date.now() : e.answeredAt,
    }));
    persist(answered);
    return { id: cand.e.id, outcome, replied: true };
  };

  /** Precisa por onde passou (opcional), relativo à previsão. */
  const setMiss = (id: string, miss: Miss | null): PredLogEntry[] =>
    persist(load().map((e) => (e.id === id ? { ...e, miss } : e)));

  const clear = (): PredLogEntry[] => persist([]);

  const remove = (id: string): PredLogEntry[] => persist(load().filter((e) => e.id !== id));

  return { load, record, answer, answerFromObservation, setMiss, clear, remove };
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
const n = (v: number | null, d: number) => (v === null || v === undefined || !Number.isFinite(v) ? '' : v.toFixed(d));

/** CSV com ';' (Excel em PT) — colunas planas, incluindo o fixo, para análise direta. */
export function predLogCsv(list: PredLogEntry[]): string {
  const head = [
    'id', 'resultado', 'passou', 'respondido_em', 'voo', 'icao24', 'alvo',
    'previsto_entrada', 'previsto_mais_perto', 'registado_em',
    'sep_min_deg', 'desvio_dir_deg', 'desvio_alt_deg', 'raio_deg', 'tamanho_disco_pct', 'erro_deg', 'erro_s', 'distancia_km', 'confianca', 'dados',
    'fixo_hora', 'fixo_idade_s', 'fixo_lat', 'fixo_lon', 'fixo_alt_m', 'fixo_rumo', 'fixo_vel_ms', 'fixo_vr_ms',
    'usavel_calibracao',
    'obs_lat', 'obs_lon', 'obs_alt_m', 'max_km', 'offset_pct',
  ].join(';');
  const rows = list.map((e) => [
    e.id, e.outcome ?? '', e.miss ?? '', iso(e.answeredAt), esc(e.callsign), e.icao24, e.target,
    iso(e.entry), iso(e.closest), iso(e.createdAt),
    n(e.minSep, 3), n(e.dRight, 3), n(e.dUp, 3), n(e.radiusDeg, 3), n(e.sizePct, 1), n(e.errDeg, 3), n(e.errS, 1), n(e.rangeKm, 2), e.confidence, e.trust,
    iso(e.fix.posTime * 1000), String(e.fixAgeS), n(e.fix.lat, 5), n(e.fix.lon, 5), String(Math.round(e.fix.altM)),
    n(e.fix.track, 1), n(e.fix.velocity, 1), n(e.fix.vrate, 2),
    usableForCalibration(e) ? '1' : '0',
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
