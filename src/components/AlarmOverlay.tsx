import { useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Button } from './ui/button';
import { BellRing, VolumeX, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { useAircraft } from '../context/AircraftContext';
import { alertChime, beep, notify, speak } from '../lib/alarm';
import ObservationDialog from './ObservationDialog';
import type { ObsPrefill } from './ObservationDialog';
import { fmtCountdown, fmtTime, fmtNum } from '../lib/format';
import { aircraftAlarmKey, isNearDisc } from '../lib/aircraft';
interface AlarmEvent { key: string; label: string; entry: number; lead: number; detail: string }
function useWakeLock(active: boolean) {
  useEffect(() => {
    if (!active || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    const req = () => navigator.wakeLock.request('screen').then((l) => { lock = l; }).catch(() => {});
    void req();
    const onVis = () => document.visibilityState === 'visible' && req();
    document.addEventListener('visibilitychange', onVis);
    return () => { document.removeEventListener('visibilitychange', onVis); void lock?.release(); };
  }, [active]);
}
export default function AlarmOverlay() {
  const { planned, settings, target } = useApp();
  const { predictions } = useAircraft();
  const [now, setNow] = useState(Date.now());
  const [obsOpen, setObsOpen] = useState(false);
  const [obsPrefill, setObsPrefill] = useState<ObsPrefill | null>(null);
  const fired = useRef(new Set<string>());
  const beeped = useRef(new Set<string>());
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const [muted, setMuted] = useState(false);
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 250); return () => clearInterval(id); }, []);
  const events = useMemo<AlarmEvent[]>(() => {
    const iss = planned.filter((p) => p.alarmEnabled).map((p) => ({ key: p.id, label: `${p.object} · entrada no disco ${p.target==='Sol'?'solar':'lunar'}`, entry: new Date(p.discEntryTime).getTime(), lead: settings.issAlertMinutes*60_000, detail: `${fmtNum(p.secondsInDisc,2)} s no disco · ${p.title}` }));
    const air = // Só o cruzamento NOMINAL dá alarme. `entry !== null` já implica `confidence !== 'baixa'`
    // (sep ≤ r ⇒ sep ≤ r + err), por isso o comportamento de hoje mantém-se — mas a partir de
    // 2026-12-29 a banda de incerteza é mais larga (`ERR_GROWTH_MPS` 3→8) e, se o alarme
    // dependesse dela, passariam a tocar avisos para passagens que vão falhar por 2°.
    predictions.filter((p) => p.entry!==null && isNearDisc(p)).map((p) => ({ key: aircraftAlarmKey(p.plane.icao24, target), label: `${p.plane.callsign} · entrada no disco`, entry: p.entry!, lead: settings.aircraftAlertSeconds*1000, detail: `± ${fmtNum(p.errS,0)} s · ${fmtNum(p.inDiscS,1)} s no disco` }));
    return [...iss,...air].sort((a,b) => a.entry-b.entry);
  }, [planned, predictions, settings.issAlertMinutes, settings.aircraftAlertSeconds, target]);
  useWakeLock(events.some((e) => e.entry-now<20*60_000 && e.entry-now>-10_000));
  const active = events.find((e) => !dismissed.has(e.key) && now>=e.entry-e.lead && now<=e.entry+8000);
  useEffect(() => {
    for (const e of events) {
      if (now>=e.entry-e.lead && now<e.entry && !fired.current.has(e.key)) { fired.current.add(e.key); alertChime(); const secs=Math.round((e.entry-now)/1000); const when=secs>=120?`${Math.round(secs/60)} minutos`:`${secs} segundos`; if(settings.voiceAlerts) speak(`Atenção. ${e.label.split(' · ')[0]} entra no disco dentro de ${when}.`); notify('Trânsito próximo',`${e.label} às ${fmtTime(e.entry)}`); }
    }
    if (active && !muted) { const s=Math.ceil((active.entry-now)/1000); const k=`${active.key}-${s}`; if(s>=0&&s<=10&&!beeped.current.has(k)) { beeped.current.add(k); beep(s===0?1320:880,s===0?0.6:0.12); } }
  }, [now, events, active, muted, settings.voiceAlerts]);
  return (
    <>
    <AnimatePresence>
      {active && (
        <motion.div
          initial={{ y: -96, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -96, opacity: 0 }}
          transition={{ type: 'spring', damping: 22, stiffness: 260 }}
          className="fixed inset-x-0 top-0 z-50 flex flex-wrap items-center justify-center gap-x-5 gap-y-1 bg-primary px-4 py-2 text-center text-primary-foreground shadow-lg"
        >
          <span className="flex items-center gap-2 text-xs font-semibold uppercase tracking-widest">
            <BellRing className="h-4 w-4 animate-pulse" />
            {active.label}
          </span>
          <span className="font-mono text-3xl font-semibold tabular-nums">{fmtCountdown(active.entry - now)}</span>
          <span className="text-xs opacity-80">Entrada às {fmtTime(active.entry, true)} · {active.detail}</span>
          <span className="flex gap-2">
            <Button size="sm" variant="secondary" onClick={() => setMuted((m) => !m)}><VolumeX className="mr-1 h-4 w-4" />{muted ? 'Som ligado' : 'Silenciar'}</Button>
            <Button size="sm" variant="secondary" onClick={() => setDismissed((d) => new Set(d).add(active.key))}><X className="mr-1 h-4 w-4" />Dispensar</Button>
            {active.key.startsWith('air-') && (
              <Button size="sm" variant="secondary" onClick={() => {
                const p = predictions.find((x) => x.entry !== null && aircraftAlarmKey(x.plane.icao24, target) === active.key);
                if (p) {
                  setObsPrefill({
                    icao24: p.plane.icao24, callsign: p.plane.callsign, target,
                    entry: p.entry ?? p.closest, altM: p.plane.altM,
                    posTime: p.plane.posTime,
                    minSep: p.minSep, dRight: p.dRight, dUp: p.dUp,
                    radiusDeg: p.radiusDeg, rangeKm: p.rangeKm, sizePct: p.sizePct, wingKnown: p.wingKnown,
                    predicted: p.entry !== null ? 'disco' : 'lado',
                  });
                  setObsOpen(true);
                }
              }}>Registar</Button>
            )}
          </span>
        </motion.div>
      )}
    </AnimatePresence>
    <ObservationDialog open={obsOpen} onOpenChange={setObsOpen} prefill={obsPrefill} />
    </>
  );
}
