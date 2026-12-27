import { recordPlanes } from '../lib/sightings';
import { createContext, useContext, useEffect, useMemo, useState, ReactNode } from 'react';
import { getAircraft } from '../lib/apiClient';
import { CALIB_EVENT, CALIB_POLL_MS, calib, calibIsActive } from '../lib/calib';
import { entryFrom, isInteresting, predLog } from '../lib/predLog';
import { useApp } from './AppContext';
import { predict, turnRate, wrapDeg, Plane, PlanePrediction } from '../lib/aircraft';

interface Ctx {
  watching: boolean;
  setWatching: (b: boolean) => void;
  planes: Plane[];
  predictions: PlanePrediction[];
  lastUpdate: number | null;
  error: string | null;
  source: string;
  paused: boolean;
  /** Pedidos ainda disponíveis hoje no adsb.lol (null = desconhecido). */
  remaining: number | null;
  resetAt: number | null;
  outOfBudget: boolean;
}

const AircraftCtx = createContext<Ctx | null>(null);
export const useAircraft = () => useContext(AircraftCtx)!;
export const RADAR_KM = 80;
export const POLL_MS = 45_000;
/** Dados mais antigos do que isto deixam de servir para prever passagens. */
export const STALE_MS = 180_000;

// ── Ingestão (P3 + P4) ────────────────────────────────────────────────────────
// Histórico por avião: posições distintas (p/ turnRate), mudanças rumo/vr (p/ manobra)
// e o posTime mais antigo visto para o mesmo fix. Vive fora do React (só leitura/escrita
// dentro do poll).
interface Hist {
  posTime: number; lat: number; lon: number; altM: number; lastSeen: number;
  fixes: { t: number; track: number }[];
  changes: { t: number; track: number; vr: number }[];
}
const history = new Map<string, Hist>();

/**
 * Idade do relatório no relógio DO NOSO cliente. O parse já usa o `now` do feed (clock
 * do agregador), por isso falta só o desvio relógio feed↔nós. AMOSTRA SEM VIÉS DE LATÊNCIA:
 * com tReq/tRes o instante do cliente correspondente ao `feedTime` é o ponto médio da
 * ida-e-volta — antes, `arrival − feedTime` incluía sempre ≥ 1 latência e o mínimo empurrava
 * a posição para a frente (uma primeira amostra lenta de cold start contaminava tudo até ao
 * reset de 10 min). Janela rolante de 10 amostras: um poll lento nunca apaga uma boa
 * estimativa. Clamp: −0,3 s a +5 s.
 */
const skewSamples: number[] = [];
function feedSkewS(feedTimeS: number, tReq: number, tRes: number): number {
  skewSamples.push((tReq + tRes) / 2 - feedTimeS * 1000);
  if (skewSamples.length > 10) skewSamples.shift();
  const min = Math.min(...skewSamples);
  return Math.min(Math.max(min, -300), 5000) / 1000;
}

/** Aplica P3 (curva/manobra) e P4 (fix mais antigo + desvio de relógio) a cada poll. */
function ingest(incoming: Plane[], tReq: number, tRes: number, feedTimeS: number): Plane[] {
  const arrivalMs = tRes; // instante de chegada ao cliente (lastSeen/idade do fix)
  const skewS = feedSkewS(feedTimeS, tReq, tRes);
  for (const [k, h] of history) if (arrivalMs - h.lastSeen > 300_000) history.delete(k);
  return incoming.map((f) => {
    let h = history.get(f.icao24);
    if (!h) {
      h = { posTime: f.posTime, lat: f.lat, lon: f.lon, altM: f.altM, lastSeen: arrivalMs, fixes: [], changes: [] };
      history.set(f.icao24, h);
    }
    const sameFix = h.lat === f.lat && h.lon === f.lon && h.altM === f.altM;
    // P4: o mesmo fix re-reportado — a latência só o pode fazer parecer mais novo;
    // fica a estimativa mais antiga (a posTime do feed, sem o desvio, para as comparações).
    const rawPos = sameFix ? Math.min(h.posTime, f.posTime) : f.posTime;
    const tMs = rawPos * 1000;
    if (!sameFix && (h.fixes.length === 0 || tMs - h.fixes[h.fixes.length - 1].t > 200)) {
      h.fixes.push({ t: tMs, track: f.track });
      while (h.fixes.length > 5 || tMs - h.fixes[0].t > 12_000) h.fixes.shift();
    }
    const lastCh = h.changes[h.changes.length - 1];
    if (!lastCh || lastCh.track !== f.track || lastCh.vr !== f.vrate) {
      h.changes.push({ t: arrivalMs, track: f.track, vr: f.vrate });
      if (h.changes.length > 4) h.changes.shift();
    }
    // Manobra vista há >90 s já não conta — a curva acabou. Sem isto a flag ficava presa
    // até chegarem 4 relatórios novos distintos (~3 min a 45 s de poll).
    while (h.changes.length && arrivalMs - h.changes[0].t > 90_000) h.changes.shift();
    // P3: manobra = rumo mudou >4° ou vr mudou >3 m/s entre relatórios recentes
    let maneuvering = false;
    for (let i = 1; i < h.changes.length; i++) {
      if (Math.abs(wrapDeg(h.changes[i].track - h.changes[i - 1].track)) > 4 ||
        Math.abs(h.changes[i].vr - h.changes[i - 1].vr) > 3) maneuvering = true;
    }
    Object.assign(h, { posTime: rawPos, lat: f.lat, lon: f.lon, altM: f.altM, lastSeen: arrivalMs });
    return { ...f, posTime: rawPos + skewS, turn: turnRate(h.fixes), maneuvering };
  });
}

// Quando o saldo do adsb.lol aperta, o radar em direto abranda por si — para deixar mais pedidos para a
// recolha agendada e para os outros observadores — em vez de continuar ao ritmo normal até rebentar.
// Com a FlyItalyADSB como fonte principal (chave dedicada, sem este tipo de limite partilhado),
// isto só entra em jogo quando se cai para a reserva adsb.lol.
function intervalFor(remaining: number | null, fast = false) {
  // Modo calibração: só acelera com saldo saudável (ou desconhecido) — nunca à custa do
  // orçamento da fonte, que é partilhado com a recolha agendada e com os outros observadores.
  if (fast && (remaining === null || remaining > 150)) return CALIB_POLL_MS;
  if (remaining === null) return POLL_MS;
  if (remaining > 150) return POLL_MS;
  if (remaining > 60) return POLL_MS * 2;
  if (remaining > 0) return POLL_MS * 4;
  return 300_000; // sem saldo: só verifica de 5 em 5 min se já renovou
}

export function AircraftProvider({ children }: { children: ReactNode }) {
  const { home, target, settings, loaded } = useApp();
  const [watching, setWatching] = useState(false);
  const [planes, setPlanes] = useState<Plane[]>([]);
  const [lastUpdate, setLast] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [meta, setMeta] = useState({ source: '', remaining: null as number | null, resetAt: null as number | null });
  const [now, setNow] = useState(Date.now());
  const [paused, setPaused] = useState(false);
  // Ligar/desligar a gravação reinicia o ciclo (pedido imediato, intervalo de 10 s).
  const [calibOn, setCalibOn] = useState(() => calibIsActive());
  useEffect(() => {
    const sync = () => setCalibOn(calibIsActive());
    window.addEventListener(CALIB_EVENT, sync);
    const id = setInterval(sync, 5000); // a janela também expira sozinha, sem evento
    return () => { window.removeEventListener(CALIB_EVENT, sync); clearInterval(id); };
  }, []);

  useEffect(() => {
    if (!watching || !loaded) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    let busy = false;
    let lastFetch = 0;
    let remaining: number | null = null;
    const visible = () => document.visibilityState === 'visible';
    const schedule = (delay: number) => {
      clearTimeout(timer);
      if (alive && visible()) timer = setTimeout(poll, delay);
    };
    async function poll() {
      if (!alive || !visible() || busy) return;
      busy = true; lastFetch = Date.now();
      try {
        const r = await getAircraft({ lat: home.lat, lon: home.lon, radiusKm: RADAR_KM });
        const tRes = Date.now();
        if (!alive) return;
        remaining = r.remaining ?? null;
        setMeta({ source: r.source, remaining: r.remaining ?? null, resetAt: r.resetAt ?? null });
        // lastFetch = tReq (instante do pedido, marcado antes do fetch) → skew ponto médio.
        setPlanes(ingest(r.planes, lastFetch, tRes, r.time)); setLast(tRes); recordPlanes(r.planes);
        calib.add(r.planes, tRes); // no-op fora do modo calibração
        setError(null); failures = 0;
      } catch {
        failures++;
        if (alive) setError('Sem resposta de nenhuma fonte de aviões (FlyItalyADSB, adsb.lol, adsb.fi). A tentar de novo com intervalos crescentes…');
      } finally {
        busy = false;
        // Em erro, recuo progressivo (45 s → 5 min); sem erro, o intervalo normal segue o saldo restante.
        schedule(failures > 0 ? Math.min(POLL_MS * 2 ** failures, 300_000) : intervalFor(remaining, calibOn));
      }
    }
    // Pausa quando o separador não está visível; ao voltar, atualiza logo se os dados já forem antigos.
    const onVisibility = () => {
      if (!alive) return;
      if (visible()) {
        setPaused(false);
        schedule(Math.max(0, intervalFor(remaining, calibOn) - (Date.now() - lastFetch)));
      } else {
        setPaused(true);
        clearTimeout(timer);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    setPaused(!visible());
    if (visible()) void poll();
    return () => { alive = false; clearTimeout(timer); document.removeEventListener('visibilitychange', onVisibility); };
  }, [watching, loaded, home, calibOn]);

  useEffect(() => {
    if (!watching || paused) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 2000);
    return () => clearInterval(id);
  }, [watching, paused]);

  const outOfBudget = meta.remaining !== null && meta.remaining <= 0 && meta.source !== 'adsb.fi';

  const predictions = useMemo(() => {
    if (!watching || paused || (lastUpdate !== null && now - lastUpdate > STALE_MS)) return [];
    return planes
      .map((p) => predict(p, home, target, now, settings.maxTravelKm, settings.aircraftOffsetPercent / 100))
      .filter((x): x is PlanePrediction => !!x && (x.closest > now - 3000 || x.alternatives.length > 0))
      .sort((a, b) => {
        // Trânsito AQUI (entry) primeiro: um cruzamento sobre casa não pode ficar abaixo
        // de um sítio alternativo distante só porque esse é mais cedo.
        if (a.entry !== null && b.entry !== null) return a.entry - b.entry;
        if (a.entry !== null) return -1;
        if (b.entry !== null) return 1;
        return (a.alternatives[0]?.t ?? a.closest) - (b.alternatives[0]?.t ?? b.closest);
      });
  }, [planes, home, target, settings.maxTravelKm, settings.aircraftOffsetPercent, now, watching, paused, lastUpdate]);

  // Registo de previsões (só no dispositivo): fica o retrato da previsão + o fixo que a
  // gerou, para depois se poder responder "vi / não vi / não olhei". `predLog.record`
  // ignora o que já está lá — correr a cada 2 s não escreve nada de novo.
  useEffect(() => {
    if (!watching || paused || !predictions.length) return;
    const at = Date.now();
    predLog.record(
      predictions
        .filter((p) => isInteresting(p, settings.marginDegrees, settings.maxTravelKm))
        .map((p) => entryFrom(p, home, target, settings, at)),
    );
  }, [predictions, watching, paused, home, target, settings]);


  return (
    <AircraftCtx.Provider value={{ watching, setWatching, planes, predictions, lastUpdate, error, paused, outOfBudget, ...meta }}>
      {children}
    </AircraftCtx.Provider>
  );
}
