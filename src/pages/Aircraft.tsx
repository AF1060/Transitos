import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Pause, Play } from 'lucide-react';
import { Button } from '../components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../components/ui/dialog';
import { cn } from '../lib/utils';
import { useApp } from '../context/AppContext';
import { useAircraft, RADAR_KM, STALE_MS } from '../context/AircraftContext';
import { isNearDisc, numberedPasses, planeAt, planePolar, planeTrack, PlanePrediction, NEAR_SEP_DEG, TRACK_COLORS } from '../lib/aircraft';
import { PLANE_PATH, RADAR_CARDINALS, radarScreenHeadingDeg, radarSymbol, radarXY } from '../lib/radar';
import { compass } from '../lib/geo';
import { Navigation } from 'lucide-react';
import { bodyTopo, fieldOfView } from '../lib/astro';
import { easyToSee, sizeLabel, wingspanOf } from '../lib/planeSize';
import { fmtCoord, fmtIn, fmtNum, fmtTime, mapsUrl } from '../lib/format';
import CalibPanel from '../components/CalibPanel';
import DiscDiagram from '../components/DiscDiagram';
import Visor from '../components/Visor';
import ObservationDialog, { type ObsPrefill } from '../components/ObservationDialog';
import {
  clearObservations, downloadCsv, loadObservations, observationsCsv,
  OBS_EVENT, removeObservation, type Observation,
} from '../lib/observations';

export default function Aircraft() {
  const { settings, target } = useApp();
  const discName = target === 'Sol' ? 'ao disco solar' : 'ao disco lunar';
  const { watching, setWatching, predictions, lastUpdate, error, source, planes, paused, remaining, resetAt, outOfBudget } = useAircraft();
  const [open, setOpen] = useState<PlanePrediction | null>(null);
  const [view, setView] = useState<'visor' | 'radar'>('visor');
  const [now, setNow] = useState(Date.now());
  const [obsCount, setObsCount] = useState(0);
  const [obsListOpen, setObsListOpen] = useState(false);
  // Previsões que só passam frente ao disco nOUTRO local (até `maxTravelKm` km) ficam
  // escondidas por omissão: um avião a 114° do disco nunca o vai tapar daqui.
  const [showFar, setShowFar] = useState(false);
  const [obsList, setObsList] = useState<Observation[]>([]);
  useEffect(() => {
    const sync = () => setObsCount(loadObservations().length);
    sync();
    window.addEventListener(OBS_EVENT, sync);
    return () => window.removeEventListener(OBS_EVENT, sync);
  }, []);
  useEffect(() => { setWatching(true); }, [setWatching]);
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(id); }, []);
  const shown = useMemo(
    () => (showFar ? predictions : predictions.filter(isNearDisc)),
    [predictions, showFar],
  );
  // Os mesmos números do visor (1, 2, 3 …) nesta lista — é o que liga o desenho à lista.
  const numbers = useMemo(
    () => numberedPasses(predictions, now, (predictions[0]?.radiusDeg ?? 0.3) + settings.marginDegrees),
    [predictions, now, settings.marginDegrees],
  );
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Aviões · {RADAR_KM} km</h1>
          <p className="text-sm text-muted-foreground">
            {paused && watching ? 'Radar em pausa: o separador está em segundo plano (retoma ao voltar)' : lastUpdate ? `Atualizado há ${Math.round((now - lastUpdate) / 1000)} s · ${planes.length} aviões` : watching ? 'A obter dados…' : 'Vigia em pausa'}
            {source ? ` · fonte: ${source}` : ''}{remaining !== null ? ` · saldo adsb.lol: ${fmtNum(remaining, 0)}` : ''}
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => { setObsList(loadObservations()); setObsListOpen(true); }}>
            Observações ({obsCount})
          </Button>
          <Button variant="outline" onClick={() => setWatching(!watching)}>{watching ? <><Pause className="mr-2 h-4 w-4" />Pausar vigia</> : <><Play className="mr-2 h-4 w-4" />Vigiar</>}</Button>
        </div>
      </div>
      <p className="text-[11px] text-muted-foreground">
        Dados: <a className="underline" href="https://flyitalyadsb.com" target="_blank" rel="noreferrer">flyitalyadsb.com</a>, licença{' '}
        <a className="underline" href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noreferrer">CC BY-SA 4.0</a>
        {' '}(reserva: adsb.lol, adsb.fi).
      </p>
      {outOfBudget && (
        <div className="flex items-center gap-2 rounded-lg border border-destructive/60 p-3 text-sm text-destructive">
          <AlertTriangle className="h-4 w-4" />
          Sem saldo diário no adsb.lol.
          {resetAt ? ` Renova por volta das ${new Date(resetAt).toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Lisbon' })}.` : ' A renovar ao longo do dia.'}
        </div>
      )}
      {watching && !paused && lastUpdate !== null && now - lastUpdate > STALE_MS && (
        <div className="flex items-center gap-2 rounded-lg border border-border bg-muted p-3 text-sm text-muted-foreground">
          <AlertTriangle className="h-4 w-4" />Dados com mais de {Math.round(STALE_MS / 60000)} min: previsões suspensas até haver nova atualização.
        </div>
      )}
      {error && (
        <div className="flex items-center gap-2 rounded-lg border border-destructive/60 p-3 text-sm text-destructive">
          <AlertTriangle className="h-4 w-4" />{error}
        </div>
      )}
      <div className="grid gap-5 lg:grid-cols-3">
        <div className="rounded-xl border border-border bg-card p-3 lg:col-span-2">
          <div className="mb-2 flex items-center justify-between gap-2">
            <div className="flex gap-1">
              <Button size="sm" variant={view === 'visor' ? 'default' : 'outline'} onClick={() => setView('visor')}>Visor</Button>
              <Button size="sm" variant={view === 'radar' ? 'default' : 'outline'} onClick={() => setView('radar')}>Radar</Button>
            </div>
            <span className="text-xs text-muted-foreground">
              {view === 'visor' ? 'olhando para o disco · traços de ±90 s' : `${RADAR_KM} km à volta`}
            </span>
          </div>
          {view === 'visor' ? <Visor predictions={predictions} now={now} /> : <RadarView predictions={predictions} now={now} showFar={showFar} />}
        </div>
        <div className="space-y-3">
          <div className="text-sm font-medium">Vão passar frente {discName} (próx. 10 min, a menos de {NEAR_SEP_DEG}° do centro)</div>
          <label className="flex items-start gap-2 text-[11px] leading-snug text-muted-foreground">
            <input
              type="checkbox"
              className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-primary"
              checked={showFar}
              onChange={(e) => setShowFar(e.target.checked)}
            />
            <span>
              Incluir aviões que só passam frente {discName} noutro local (até {settings.maxTravelKm} km) — não
              passam daqui.
            </span>
          </label>
          {shown.length === 0 && <div className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">Nenhum avião previsto para passar frente {discName} nos próximos 10 min (a menos de {NEAR_SEP_DEG}° do centro).</div>}
          {shown.map((p) => (
            <button key={p.plane.icao24} onClick={() => setOpen(p)} className="w-full rounded-lg border border-border bg-card p-3 text-left transition-colors hover:border-primary/60">
              <div className="flex justify-between">
                <span className="flex items-center gap-1.5 font-semibold">
                  {numbers.get(p.plane.icao24) && (
                    <span
                      className="rounded-full px-1.5 py-0.5 text-[11px] font-bold tabular-nums text-background"
                      style={{ backgroundColor: TRACK_COLORS[(numbers.get(p.plane.icao24)! - 1) % TRACK_COLORS.length] }}
                    >
                      {String(numbers.get(p.plane.icao24)).padStart(2, '0')}
                    </span>
                  )}
                  {p.plane.callsign}
                </span>
                <span className="text-sm tabular-nums">{fmtIn((p.entry ?? p.closest) - now)}</span>
              </div>
              <div className="text-xs text-muted-foreground">{fmtNum(p.plane.altM, 0)} m · {fmtNum(p.rangeKm, 0)} km · ± {fmtNum(p.errDeg, 2)}° / ± {fmtNum(p.errS, 0)} s · dados {p.trust}{p.plane.maneuvering ? ' ⚠ manobra' : ''}</div>
              <div className={cn('text-xs', easyToSee(p.sizePct) ? 'text-muted-foreground' : 'text-chart-4')}>
                {sizeLabel(p.sizePct, !p.wingKnown)}
                {p.plane.typeCode ? ` · ${p.plane.typeCode} (${fmtNum(wingspanOf(p.plane.typeCode).m, 1)} m)` : ' · tipo desconhecido'}
                {!easyToSee(p.sizePct) && ' — não conta para a calibração'}
              </div>
              <div className={cn('mt-1 text-xs', p.confidence === 'baixa' ? 'text-muted-foreground' : 'text-primary')}>
                {p.entry ? `No seu local: passa a ${fmtNum(p.minSep, 2)}° do centro · ${fmtNum(p.inDiscS, 1)} s no disco · confiança ${p.confidence}` : `No seu local, fica a ${fmtNum(p.minSep, 1)}° do centro — não passa aqui; só num dos locais abaixo.`}
              </div>
              {p.alternatives[0] && (
                <div className="mt-1 text-xs">Centro do disco: {fmtNum(p.alternatives[0].distKm, 1)} km para {compass(p.alternatives[0].brg)} às {fmtTime(p.alternatives[0].t)}{p.alternatives.length > 1 ? ` · +${p.alternatives.length - 1} locais` : ''}</div>
              )}
            </button>
          ))}
        </div>
      </div>
      <CalibPanel />
      <Dialog open={obsListOpen} onOpenChange={setObsListOpen}>
        <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
          <DialogHeader><DialogTitle>As minhas observações</DialogTitle></DialogHeader>
          <p className="text-xs text-muted-foreground">
            Guardadas só neste dispositivo — não saem do telemóvel e não usam a base de dados.
          </p>
          {obsList.length === 0 && (
            <div className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">
              Ainda não registaste nenhuma observação. Usa “Registar observação” no alarme ou no detalhe do voo.
            </div>
          )}
          <div className="space-y-2">
            {obsList.map((o) => (
              <div key={o.id} className="rounded-lg border border-border bg-card p-2 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold">{o.callsign || o.icao24}</span>
                  <span className="text-xs text-muted-foreground">{o.target} · {fmtTime(o.entry, true)}</span>
                </div>
                <div className="text-xs text-muted-foreground">
                  {fmtNum(o.altM, 0)} m · {o.seen ? 'visto ✓' : 'não visto'}
                  {o.crossed === 'disco' ? ' · cruzou o disco' : o.crossed === 'lado' ? ' · passou ao lado' : ''}
                  {o.geom?.sizePct != null ? ` · ${sizeLabel(o.geom.sizePct)}` : ''}
                  {' · '}reg. {new Date(o.observedAt).toLocaleString('pt-PT')}
                  {o.notes ? ` · ${o.notes}` : ''}
                </div>
                <div className="mt-1 flex justify-end">
                  <Button size="sm" variant="ghost" onClick={() => setObsList(removeObservation(o.id))}>Remover</Button>
                </div>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap justify-between gap-2">
            <Button variant="outline" disabled={!obsList.length} onClick={() => {
              if (window.confirm('Limpar todas as observações deste dispositivo?')) setObsList(clearObservations());
            }}>Limpar tudo</Button>
            <div className="flex gap-2">
              <Button variant="outline" disabled={!obsList.length} onClick={() => downloadCsv('observacoes-transitos.csv', observationsCsv(obsList))}>Exportar CSV</Button>
              <Button onClick={() => setObsListOpen(false)}>Fechar</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
      <PlaneDetail p={open} onClose={() => setOpen(null)} />
    </div>
  );
}

function RadarView({ predictions, now, showFar }: { predictions: PlanePrediction[]; now: number; showFar: boolean }) {
  const { home, target } = useApp();
  const { planes } = useAircraft();
  const { settings } = useApp();
  const body = bodyTopo(target, new Date(now), home); // mesmo `now` do Visor (tick partilhado)
  // Aqui (ou na orla) = interessa; noutro local só entra com o visto do utilizador.
  const hot = new Set(predictions.filter(isNearDisc).map((p) => p.plane.icao24));
  const elsewhere = new Set(
    showFar ? predictions.filter((p) => !isNearDisc(p)).map((p) => p.plane.icao24) : [],
  );
  // Sul no topo, Este à esquerda (src/lib/radar.ts): o céu lê-se como se olhássemos para Sul.
  const xy = (dist: number, brg: number) => {
    const q = radarXY(dist, brg, RADAR_KM, 100);
    return [q.x, q.y] as const;
  };
  const [bx, by] = xy(RADAR_KM, body.az);
  return (
    <div>
    <svg viewBox="-110 -110 220 220" className="mx-auto aspect-square max-h-[520px] w-full">
      {[20,40,60,80].map((r) => <circle key={r} r={(r/RADAR_KM)*100} fill="none" stroke="hsl(var(--border))" strokeWidth={0.4} />)}
      {[20,40,60,80].map((r) => <text key={r} x={1.5} y={-(r/RADAR_KM)*100+4} fontSize={3.5} fill="hsl(var(--muted-foreground))">{r} km</text>)}
      {RADAR_CARDINALS.map((c) => { const [x,y] = xy(RADAR_KM*1.03,c.az); return <text key={c.label} x={x} y={y+1.8} fontSize={5.5} textAnchor="middle" fill="hsl(var(--muted-foreground))">{c.label}</text>; })}
      {body.el > 0 && <line x1={0} y1={0} x2={bx} y2={by} stroke="hsl(var(--primary))" strokeWidth={0.8} strokeDasharray="2 1.5" />}
      {body.el > 0 && <g><circle cx={bx} cy={by} r={7} fill="hsl(var(--primary))" fillOpacity={0.25} /><circle cx={bx} cy={by} r={4.5} fill={target==='Lua'?'hsl(var(--foreground))':'hsl(var(--primary))'} stroke="hsl(var(--primary))" strokeWidth={0.8} /><text x={bx} y={by+(by>0?-9:12)} fontSize={4} textAnchor="middle" fill="hsl(var(--primary))">{target} · {body.el.toFixed(0)}° alt.</text></g>}
      <line x1={-3.5} y1={0} x2={3.5} y2={0} stroke="hsl(var(--foreground))" strokeWidth={0.7} />
      <line x1={0} y1={-3.5} x2={0} y2={3.5} stroke="hsl(var(--foreground))" strokeWidth={0.7} />
      <circle r={(settings.maxTravelKm/RADAR_KM)*100} fill="hsl(var(--primary))" fillOpacity={0.05} stroke="hsl(var(--primary))" strokeOpacity={0.4} strokeWidth={0.4} strokeDasharray="1.5 1.5" />
      {planes.map((p) => {
        const { dist, brg } = planePolar(p, home);
        if (dist > RADAR_KM) return null;
        const [x, y] = xy(dist, brg);
        const isHot = hot.has(p.icao24);
        const isFar = elsewhere.has(p.icao24);
        const color = isHot ? 'hsl(var(--primary))' : isFar ? 'hsl(var(--chart-4))' : 'hsl(var(--foreground))';
        // Silhueta SÓ para quem vai passar na banda do disco (decisão de 2026-12-29): com ~100
        // aviões no ecrã, uma forma para cada um tapava o disco. O resto é um ponto com um traço
        // curto do rumo — o rumo continua a ler-se, mas sem competir com o que interessa.
        const symbol = radarSymbol(isHot);
        const nose = (radarScreenHeadingDeg(p.track) * Math.PI) / 180;
        const tick = 3;
        return (
          <g key={p.icao24}>
            {isHot && <circle cx={x} cy={y} r={4.6} fill="hsl(var(--primary))" fillOpacity={0.15} />}
            {symbol === 'silhueta' ? (
              <>
                <g transform={`translate(${x},${y}) rotate(${radarScreenHeadingDeg(p.track)}) scale(1.35)`}>
                  <path d={PLANE_PATH} fill={color} fillOpacity={0.95} stroke="hsl(var(--background))" strokeWidth={0.3} strokeLinejoin="round" />
                </g>
                <text x={x + 3.2} y={y + 1.4} fontSize={3.5} fill={color}>{p.callsign}</text>
              </>
            ) : (
              <>
                <line
                  x1={x} y1={y}
                  x2={x + tick * Math.sin(nose)} y2={y - tick * Math.cos(nose)}
                  stroke={color} strokeOpacity={0.45} strokeWidth={0.5}
                />
                <circle cx={x} cy={y} r={2} fill={color} fillOpacity={isFar ? 0.6 : 0.45} />
              </>
            )}
          </g>
        );
      })}
    </svg>
    <ul className="mt-3 flex flex-wrap justify-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
      <li className="flex items-center gap-1.5">
        <svg viewBox="-4 -4 8 8" className="h-3 w-3"><path d={PLANE_PATH} fill="hsl(var(--primary))" /></svg>
        Vai passar frente ao {target} (daqui, a &lt; {NEAR_SEP_DEG}°)
      </li>
      {showFar && (
        <li className="flex items-center gap-1.5">
          <span className="inline-block h-2 w-2 rounded-full" style={{ backgroundColor: 'hsl(var(--chart-4))' }} />
          Só noutro local (deslocar-se)
        </li>
      )}
      <li className="flex items-center gap-1.5">
        <span className="inline-block h-1.5 w-1.5 rounded-full bg-foreground/50" />
        Outro avião (ponto)
      </li>
      <li className="flex items-center gap-1.5">Silhueta: nariz = rumo · ponto: traço = rumo</li>
      <li className="flex items-center gap-1.5"><span className="inline-block h-2.5 w-2.5 rounded-full border border-dashed border-primary/60" />Distância máx. de deslocação ({settings.maxTravelKm} km)</li>
      <li className="flex items-center gap-1.5"><span className="inline-block h-0 w-3 border-t border-dashed border-primary" />Direção do {target}</li>
      <li className="flex items-center gap-1.5"><span className="font-semibold text-foreground">+</span>A sua posição</li>
    </ul>
    </div>
  );
}

function PlaneDetail({ p, onClose }: { p: PlanePrediction | null; onClose: () => void }) {
  const { home, target, settings } = useApp();
  const frame = fieldOfView(settings.focalLengthMm, settings.sensor);
  const track = useMemo(() => (p ? planeTrack(p.plane, home, target, p.closest, Math.max(frame.w, frame.h)) : []), [p, home, target, frame.w, frame.h]);
  const [obsOpen, setObsOpen] = useState(false);
  const [obsPrefill, setObsPrefill] = useState<ObsPrefill | null>(null);
  return (
    <>
    <Dialog open={!!p} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] max-w-2xl overflow-y-auto">
        {p && (<>
          <DialogHeader><DialogTitle className="text-left">{p.plane.callsign} frente {target === 'Sol' ? 'ao Sol' : 'à Lua'}</DialogTitle></DialogHeader>
          <div className="grid grid-cols-2 gap-3 text-sm md:grid-cols-4">
            <Kv k="Entrada no disco" v={fmtTime(p.entry, true)} />
            <Kv k="Margem de erro" v={`± ${fmtNum(p.errS, 0)} s · ± ${fmtNum(p.errDeg, 2)}° · dados ${p.trust}${p.plane.maneuvering ? ' ⚠ manobra' : ''}`} />
            <Kv k="Distância · altitude" v={`${fmtNum(p.rangeKm, 1)} km · ${fmtNum(p.plane.altM, 0)} m`} />
            <Kv
              k="Tamanho aparente"
              v={`${sizeLabel(p.sizePct, !p.wingKnown)}${p.plane.typeCode ? ` · ${p.plane.typeCode} ${fmtNum(wingspanOf(p.plane.typeCode).m, 1)} m` : ''}`}
            />
            <Kv k="Velocidade · rumo" v={`${fmtNum(p.plane.velocity * 3.6, 0)} km/h · ${fmtNum(p.plane.track, 0)}°`} />
          </div>
          <div className="flex justify-end">
            <Button size="sm" variant="outline" onClick={() => {
              setObsPrefill({
              icao24: p.plane.icao24, callsign: p.plane.callsign, target,
              entry: p.entry ?? p.closest, altM: p.plane.altM,
              posTime: p.plane.posTime,
              minSep: p.minSep, dRight: p.dRight, dUp: p.dUp,
              radiusDeg: p.radiusDeg, rangeKm: p.rangeKm, sizePct: p.sizePct, wingKnown: p.wingKnown,
              predicted: p.entry !== null ? 'disco' : 'lado',
            });
              setObsOpen(true);
            }}>Registar observação</Button>
          </div>
          <DiscDiagram target={target} radiusDeg={p.radiusDeg} marginDeg={settings.marginDegrees} frame={frame} track={track} entry={p.entry} errDeg={p.errDeg} />
          <div className="space-y-2">
            {p.alternatives.map((a, i) => (
              <div key={i} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card p-3 text-sm">
                <div>
                  <div className="font-semibold">{fmtNum(a.distKm, 1)} km para {compass(a.brg)}</div>
                  <div className="text-xs text-muted-foreground">{fmtCoord(a.lat, a.lon)} · às {fmtTime(a.t)} (± {fmtNum(p.errS, 0)} s)</div>
                </div>
                <Button size="sm" variant="outline" asChild><a href={mapsUrl(a.lat, a.lon)} target="_blank" rel="noreferrer"><Navigation className="mr-1 h-4 w-4" />Mapa</a></Button>
              </div>
            ))}
          </div>
        </>)}
      </DialogContent>
    </Dialog>
    <ObservationDialog open={obsOpen} onOpenChange={setObsOpen} prefill={obsPrefill} />
    </>
  );
}
const Kv = ({ k, v }: { k: string; v: string }) => (
  <div className="rounded-lg border border-border bg-card p-2"><div className="text-xs text-muted-foreground">{k}</div><div className="font-medium">{v}</div></div>
);
