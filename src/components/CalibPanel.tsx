import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Download, Eraser, Radio, Square, Target } from 'lucide-react';
import { Button } from './ui/button';
import { useApp } from '../context/AppContext';
import { fieldOfView } from '../lib/astro';
import { cn } from '../lib/utils';
import { NEAR_SEP_DEG } from '../lib/aircraft';

import { fmtNum, fmtTime } from '../lib/format';
import {
  MISSES, notUsableReason, OUTCOMES, PREDLOG_EVENT, predLog, predLogCsv, predLogJson, usableForCalibration,
  type Miss, type Outcome, type PredLogEntry,
} from '../lib/predLog';
import {
  CALIB_EVENT, DURATIONS, calib, calibCsv, calibJson, CALIB_POLL_MS,
} from '../lib/calib';

/** Descarrega um ficheiro local (sem rede, sem base de dados). */
function download(name: string, text: string, type: string) {
  const blob = new Blob([text], { type: `${type};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

const dayTag = (t: number) => new Date(t).toISOString().slice(0, 10);
const mmss = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/**
 * Calibração no dispositivo: (1) as previsões com o que o utilizador viu e
 * (2) a gravação de fixos seguidos durante uma janela curta.
 *
 * Regras de desenho: nada bloqueia o visor (a barra nasce fechada e abre sozinha
 * quando há uma pergunta por responder), tudo fica no dispositivo e nenhum dado
 * sai daqui a não ser que o utilizador exporte e envie o ficheiro.
 */
export default function CalibPanel() {
  const { target, settings } = useApp();
  // Meia-diagonal do campo da teleobjetiva. Fora disto o avião nunca entrou no ecrã — deixa
  // de ser falha de quem observa. A pergunta faz-se na mesma (uma passagem imprevisível pode
  // aparecer à vista desarmada, e à Lua enquadra-se com luz), mas a linha avisa.
  const frame = fieldOfView(settings.focalLengthMm, settings.sensor);
  const halfFov = Math.hypot(frame.w, frame.h) / 2;
  const [open, setOpen] = useState(false);
  const [entries, setEntries] = useState<PredLogEntry[]>([]);
  const [cal, setCal] = useState(() => calib.state());
  const [now, setNow] = useState(Date.now());
  const [showHistory, setShowHistory] = useState(false);
  /** Linha à espera de "por onde passou" (depois de responder "não cruzou"). */
  const [missFor, setMissFor] = useState<string | null>(null);

  const sync = useCallback(() => {
    setEntries(predLog.load());
    setCal(calib.state());
  }, []);

  useEffect(() => {
    sync();
    window.addEventListener(PREDLOG_EVENT, sync);
    window.addEventListener(CALIB_EVENT, sync);
    const id = setInterval(() => setNow(Date.now()), 1000); // só o relógio: ler o armazenamento 1×/s seria desperdício
    return () => {
      window.removeEventListener(PREDLOG_EVENT, sync);
      window.removeEventListener(CALIB_EVENT, sync);
      clearInterval(id);
    };
  }, [sync]);

  // Contagem decrescente a partir do fim da janela (o armazenamento só é lido em eventos).
  const remaining = cal.endsAt ? Math.max(0, cal.endsAt - now) : 0;
  useEffect(() => { if (cal.active && remaining === 0) sync(); }, [cal.active, remaining, sync]);

  // A pergunta só aparece depois do momento previsto (antes disso não há nada a responder).
  const pending = useMemo(
    () => entries.filter((e) => e.outcome === null && (e.entry ?? e.closest) <= now),
    [entries, now],
  );
  const answered = useMemo(() => entries.filter((e) => e.outcome !== null), [entries]);
  const waiting = useMemo(
    () => entries.filter((e) => e.outcome === null && (e.entry ?? e.closest) > now)
      .sort((a, b) => (a.entry ?? a.closest) - (b.entry ?? b.closest)),
    [entries, now],
  );

  // Abre sozinho quando há uma pergunta nova por responder — sem toast, sem modal.
  const pendingCount = pending.length;
  useEffect(() => {
    if (pendingCount > 0) setOpen(true);
  }, [pendingCount]);

  const answer = (e: PredLogEntry, o: Outcome, miss: Miss | null = null) => {
    predLog.answer(e.id, o);
    if (miss) predLog.setMiss(e.id, miss);
    setMissFor(null);
    sync();
  };

  /** "passa 3,5° à direita do centro" — o desvio com sinal, no referencial de quem olha. */
  const dirText = (e: PredLogEntry): string | null => {
    if (e.dRight === null || e.dUp === null) return null;
    if (Math.abs(e.dUp) >= Math.abs(e.dRight)) {
      return `${fmtNum(Math.abs(e.dUp), 1)}° ${e.dUp >= 0 ? 'acima' : 'abaixo'} do centro`;
    }
    return `${fmtNum(Math.abs(e.dRight), 1)}° ${e.dRight >= 0 ? 'à direita' : 'à esquerda'} do centro`;
  };

  const badge = pending.length
    ? `${pending.length} por responder`
    : entries.length ? `${entries.length} no histórico` : 'sem registos';

  return (
    <div className="rounded-xl border border-border bg-card">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between gap-2 p-3 text-left"
      >
        <span className="flex items-center gap-2 text-sm font-medium">
          {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          Calibração · neste dispositivo
          {cal.active && (
            <span className="rounded-full bg-primary/15 px-2 py-0.5 text-[11px] font-normal text-primary">
              a gravar {mmss(remaining)}
            </span>
          )}
        </span>
        <span className="text-xs text-muted-foreground">{badge}</span>
      </button>

      {open && (
        <div className="space-y-5 border-t border-border p-3">
          {/* ── 1. Previsões: o que a app disse e o que aconteceu ─────────────── */}
          <section className="space-y-2">
            <div className="flex items-center gap-2 text-sm font-medium">
              <Target className="h-4 w-4 text-primary" /> Previsões frente {'ao'} {target === 'Sol' ? 'Sol' : 'à Lua'}
            </div>
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              Cada previsão fica guardada com o fixo que a gerou. Depois do momento previsto, diz o
              que aconteceu — <strong>“não olhei”</strong> não é o mesmo que <strong>“não vi”</strong> e é
              o que impede o modelo de ser ajustado com dados falsos.
            </p>

            {pending.length === 0 && waiting.length === 0 && (
              <div className="rounded-lg border border-dashed border-border p-3 text-xs text-muted-foreground">
                Nada para responder agora. Deixa o vigia ligado: as previsões que cheguem ao disco
                (ou à orla) aparecem aqui sozinhas.
              </div>
            )}

            {pending.map((e) => (
              <div key={e.id} className="rounded-lg border border-primary/40 bg-primary/5 p-2">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="text-sm font-semibold">{e.callsign || e.icao24}</span>
                  <span className="text-xs tabular-nums text-muted-foreground">
                    previsto {fmtTime(e.entry ?? e.closest, true)} · {fmtNum(e.minSep, 2)}° do centro (raio {fmtNum(e.radiusDeg, 2)}°)
                  </span>
                </div>
                <div className="text-[11px] text-muted-foreground">
                  {fmtNum(e.rangeKm, 0)} km · ± {fmtNum(e.errS, 0)} s · confiança {e.confidence} · fixo de {e.fixAgeS} s antes
                  {dirText(e) && <> · passa <strong className="font-medium">{dirText(e)}</strong></>}
                  {e.minSep > halfFov && <> · <span className="text-muted-foreground">fora do campo ({fmtNum(halfFov, 1)}°)</span></>}
                </div>
                {!usableForCalibration(e) && (
                  <div className="text-[11px] leading-snug text-chart-4">
                    não conta para a calibração: {notUsableReason(e)}
                  </div>
                )}
                {missFor === e.id ? (
                  <div className="mt-2 rounded-md border border-border/70 bg-muted/40 p-2">
                    <div className="text-[11px] leading-snug text-muted-foreground">
                      {dirText(e) ? <>A previsão diz que passa <strong className="font-medium">{dirText(e)}</strong>. </> : null}
                      Comparado com isso, o avião passou onde? <strong className="font-medium">No sítio previsto</strong> confirma
                      o modelo; uma das outras quatro quer dizer que o erro real era menor do que o previsto.
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {MISSES.map((m) => (
                        <Button
                          key={m.id}
                          size="sm"
                          variant={m.id === 'certo' ? 'default' : 'outline'}
                          onClick={() => answer(e, 'nao-cruzou', m.id)}
                        >
                          {m.label}
                        </Button>
                      ))}
                      <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => answer(e, 'nao-cruzou')}>
                        Não sei
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="mt-2 grid grid-cols-3 gap-2">
                    {OUTCOMES.map((o) => (
                      <Button
                        key={o.id}
                        size="sm"
                        variant={o.id === 'vi' ? 'default' : 'outline'}
                        // A "por onde passou" só se pergunta quando a passagem está na banda:
                        // a 22° do centro (caso real do TAM8149) não há resposta possível.
                        onClick={() => (o.id === 'nao-cruzou' && e.minSep <= NEAR_SEP_DEG ? setMissFor(e.id) : answer(e, o.id))}
                        className={cn(o.id === 'nao-olhei' && 'text-muted-foreground')}
                      >
                        {o.label}
                      </Button>
                    ))}
                  </div>
                )}
              </div>
            ))}

            {waiting.length > 0 && (
              <div className="space-y-1 rounded-lg border border-border/60 p-2">
                <div className="text-[11px] font-medium text-muted-foreground">A caminho (pergunta no fim)</div>
                {waiting.slice(0, 4).map((e) => (
                  <div key={e.id} className="flex justify-between text-xs">
                    <span>{e.callsign || e.icao24}</span>
                    <span className="tabular-nums text-muted-foreground">
                      {fmtTime(e.entry ?? e.closest, true)} · {fmtNum(e.minSep, 2)}°
                    </span>
                  </div>
                ))}
                {waiting.length > 4 && (
                  <div className="text-[11px] text-muted-foreground">+{waiting.length - 4} outras</div>
                )}
              </div>
            )}

            {answered.length > 0 && (
              <div className="space-y-1 rounded-lg border border-border/60 p-2">
                <button type="button" className="text-[11px] font-medium text-muted-foreground underline" onClick={() => setShowHistory((s) => !s)}>
                  {showHistory ? 'Esconder' : 'Ver'} respostas ({answered.length})
                </button>
                {showHistory && answered.slice(0, 12).map((e) => (
                  <div key={e.id} className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
                    <span>{e.callsign || e.icao24} · {fmtTime(e.entry ?? e.closest, true)}</span>
                    <span className="flex items-center gap-2">
                      <span className={cn(
                        'rounded px-1.5 py-0.5 text-[11px]',
                        e.outcome === 'vi' ? 'bg-primary/15 text-primary' : 'bg-muted text-muted-foreground',
                      )}>
                        {OUTCOMES.find((o) => o.id === e.outcome)?.label}
                        {e.miss ? ` · ${MISSES.find((m) => m.id === e.miss)?.label ?? e.miss}` : ''}
                      </span>
                      <button type="button" className="text-[11px] text-muted-foreground underline" onClick={() => predLog.remove(e.id)}>apagar</button>
                    </span>
                  </div>
                ))}
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" disabled={!entries.length}
                onClick={() => download(`previsoes-transitos-${dayTag(now)}.json`, predLogJson(entries), 'application/json')}>
                <Download className="mr-1 h-4 w-4" />JSON
              </Button>
              <Button size="sm" variant="outline" disabled={!entries.length}
                onClick={() => download(`previsoes-transitos-${dayTag(now)}.csv`, predLogCsv(entries), 'text/csv')}>
                <Download className="mr-1 h-4 w-4" />CSV
              </Button>
              <Button size="sm" variant="ghost" disabled={!entries.length}
                onClick={() => { if (window.confirm('Apagar todas as previsões registadas neste dispositivo?')) { predLog.clear(); sync(); } }}>
                <Eraser className="mr-1 h-4 w-4" />Limpar
              </Button>
            </div>
          </section>

          {/* ── 2. Gravar fixos seguidos (10 s em vez de 45 s) ─────────────────── */}
          <section className="space-y-2 border-t border-border pt-4">
            <div className="flex items-center gap-2 text-sm font-medium">
              <Radio className={cn('h-4 w-4', cal.active ? 'text-primary' : 'text-muted-foreground')} />
              Gravar fixos seguidos
            </div>
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              Durante a janela o radar passa a ser pedido de {Math.round(CALIB_POLL_MS / 1000)} em
              {' '}{Math.round(CALIB_POLL_MS / 1000)} s em vez de 45 s — é assim que se mede o erro no
              regime de 10–60 s, que decide as previsões ao vivo. Só grava neste dispositivo; cada
              pedido extra consome saldo da fonte (a gravação pára se o saldo estiver em baixo).
            </p>

            {!cal.active ? (
              <div className="flex flex-wrap items-center gap-2">
                {DURATIONS.map((m) => (
                  <Button key={m} size="sm" variant="outline" onClick={() => { calib.start(m); sync(); }}>
                    {m} min
                  </Button>
                ))}
                <span className="text-[11px] text-muted-foreground">
                  {cal.rows ? `${cal.rows} fixos guardados da última vez` : 'nenhum fixo guardado'}
                </span>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="rounded-full bg-primary/15 px-2 py-0.5 text-xs font-medium text-primary">
                    faltam {mmss(remaining)}
                  </span>
                  <span className="tabular-nums">{cal.rows} fixos</span>
                  <Button size="sm" variant="outline" onClick={() => { calib.stop(); sync(); }}>
                    <Square className="mr-1 h-4 w-4" />Parar
                  </Button>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" disabled={!cal.rows}
                    onClick={() => download(`fixos-calibracao-${dayTag(now)}.json`, calibJson(calib.rows()), 'application/json')}>
                    <Download className="mr-1 h-4 w-4" />JSON
                  </Button>
                  <Button size="sm" variant="outline" disabled={!cal.rows}
                    onClick={() => download(`fixos-calibracao-${dayTag(now)}.csv`, calibCsv(calib.rows()), 'text/csv')}>
                    <Download className="mr-1 h-4 w-4" />CSV
                  </Button>
                </div>
              </div>
            )}
            <p className="text-[11px] text-muted-foreground">
              Os ficheiros saem no mesmo formato do export da base de dados, por isso o
              <code className="mx-1 rounded bg-muted px-1">verify/calibBacktest.ts</code>
              lê-os sem alterações.
            </p>
          </section>
        </div>
      )}
    </div>
  );
}
