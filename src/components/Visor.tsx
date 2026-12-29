import { useMemo, useState } from 'react';
import { useApp } from '../context/AppContext';
import { useAircraft } from '../context/AircraftContext';
import { numberedPasses, planeOffset, PlanePrediction, TRACK_COLORS } from '../lib/aircraft';
import { bodyTopo, moonInfo } from '../lib/astro';
import { fmtNum } from '../lib/format';
import { moonPhaseImage, PHASE_PAD, phaseTransform } from '../lib/moonPhase';
import { skyOffset } from '../lib/geo';
import { cn } from '../lib/utils';

const ZOOMS = [2, 5, 15];

/** Grafismo de avião (vista de cima, nariz para +x), ~20 unidades de comprimento. */
const PLANE_PATHS = [
  'M9.5 0 C9.5 .9 8 1.3 6 1.4 L-8 1.4 C-9 1.2 -9.6 .7 -9.8 0 C-9.6 -.7 -9 -1.2 -8 -1.4 L6 -1.4 C8 -1.3 9.5 -.9 9.5 0 Z',
  'M2.5 -1.2 L-2.5 -6.8 L-4.6 -6.8 L-0.6 -1.2 Z',
  'M2.5 1.2 L-2.5 6.8 L-4.6 6.8 L-0.6 1.2 Z',
  'M-6.6 -1 L-9.8 -3.6 L-10.8 -3.6 L-8.6 -1 Z',
  'M-6.6 1 L-9.8 3.6 L-10.8 3.6 L-8.6 1 Z',
];

/** Contagem em m:ss para o contador grande (estilo PhotoTools). */
const mmss = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/**
 * Visor: primeira pessoa — "estar a olhar para" o Sol/Lua. Disco centrado (foto real,
 * com a fase da Lua aplicada por máscara do terminador), banda da orla como única
 * referência angular e os aviões como traçados no quadro do céu (skyOffset), sem
 * anéis concêntricos: aqui o espaço é angular, não geográfico.
 */
export default function Visor({ predictions, now }: { predictions: PlanePrediction[]; now: number }) {
  const { home, target, settings } = useApp();
  const { planes } = useAircraft();
  const [fovDeg, setFovDeg] = useState(5);

  const body = bodyTopo(target, new Date(now), home);
  const moon = target === 'Lua' ? moonInfo(new Date(now)) : null;
  // Foto da fase: seis originais do utilizador (uma por fase), recortadas à mesma escala.
  const phaseImg = moon ? moonPhaseImage(moon.angle, moon.illum) : null;
  const k = 100 / (fovDeg / 2); // unidades SVG por grau
  const r = Math.max(body.radiusDeg * k, 4); // raio do disco (mín. legível)
  const rBand = (body.radiusDeg + settings.marginDegrees) * k;
  const belowMin = body.el < settings.minElevationDegrees;
  const belowHorizon = body.el < 0;
  const visText = belowHorizon ? 'abaixo do horizonte · não visível'
    : belowMin ? 'abaixo do mínimo' : 'visível';
  const visColor = belowHorizon ? 'hsl(var(--muted-foreground))'
    : belowMin ? 'hsl(var(--chart-4))' : 'hsl(var(--primary))';

  const byId = useMemo(() => new Map(predictions.map((p) => [p.plane.icao24, p])), [predictions]);

  // Aviões no quadro: traço ±90 s em torno do melhor momento (ou do agora), fino o
  // suficiente para o avião atravessar o disco sem saltos (1 s nas passagens quentes).
  const drawn = useMemo(() => {
    const box = fovDeg * 0.62;
    const out: { p: (typeof planes)[number]; pred?: PlanePrediction; pts: { x: number; y: number; t: number }[]; nowX: number; nowY: number; hot: boolean }[] = [];
    for (const p of planes) {
      const pred = byId.get(p.icao24);
      const nearBand = !!pred && pred.minSep <= body.radiusDeg + settings.marginDegrees;
      const hot = !!pred && (pred.entry !== null || nearBand);
      const center = pred ? pred.closest : now;
      const step = hot ? 1_000 : 10_000;
      const pts: { x: number; y: number; t: number }[] = [];
      for (let t = center - 90_000; t <= center + 90_000; t += step) {
        const s = planeOffset(p, t, home, target);
        pts.push({ x: s.x, y: s.y, t });
      }
      const at = planeOffset(p, now, home, target);
      const inBox = (v: { x: number; y: number }) => Math.abs(v.x) <= box && Math.abs(v.y) <= box;
      if (!inBox(at) && !pts.some(inBox)) continue;
      out.push({ p, pred, pts, nowX: at.x, nowY: at.y, hot });
    }
    return out;
  }, [planes, byId, now, fovDeg, home, target, settings.marginDegrees, body.radiusDeg]);

  // Quem leva número (1, 2, 3 …): as passagens que ainda vão acontecer dentro da banda do
  // disco, pela ordem em que acontecem. O MESMO número aparece na lista de passagens — é isso
  // que liga o desenho à lista sem ter de decorar indicativos.
  const numbers = useMemo(
    () => numberedPasses(predictions, now, body.radiusDeg + settings.marginDegrees),
    [predictions, now, body.radiusDeg, settings.marginDegrees],
  );

  const path = (pts: { x: number; y: number }[]) =>
    pts.map((q, i) => `${i ? 'L' : ''}${(q.x * k).toFixed(1)} ${(-q.y * k).toFixed(1)}`).join(' ');

  // O lado iluminado aponta para o Sol NO QUADRO (ângulo de posição Sol–Lua): nas fotos a luz
  // está sempre à direita (crescente) ou à esquerda (minguante), por isso roda-se a foto toda
  // até o limbo iluminado ficar virado para o Sol — como se olhasse para o céu.
  const sunOff = moon ? skyOffset(body.enu, bodyTopo('Sol', new Date(now), home).enu) : null;
  const phaseRotDeg = sunOff && Math.abs(sunOff.x) + Math.abs(sunOff.y) > 1e-9
    ? (Math.atan2(-sunOff.y, sunOff.x) * 180) / Math.PI
    : null;
  const photoTf = phaseImg ? phaseTransform(phaseRotDeg, phaseImg.mirror) : undefined;
  // Uma só fonte para o desenho do corpo: a foto da fase (Sol = foto fixa) ou nada (lua nova).
  // A foto tem margem de céu (`PHASE_PAD`), por isso é desenhada maior: quem fica com o raio r
  // é o disco lunar, não a imagem.
  const discSrc: string | null = target === 'Lua' ? (phaseImg?.src ?? null) : '/visor/sun.jpg';

  // Próxima passagem pelo DISCO DESTE LOCAL (ou a decorrer)
  const next = predictions
    .filter((p) => p.entry !== null && p.entry + p.inDiscS * 1000 > now)
    .sort((a, b) => (a.entry as number) - (b.entry as number))[0];

  return (
    <div className="relative mx-auto aspect-square max-h-[520px] w-full">
      <svg viewBox="-100 -100 200 200" className="h-full w-full">
        <defs>
          <clipPath id="visor-disc">
            <circle r={r} />
          </clipPath>
        </defs>

        {/* corpo — a cor natural mantém-se sempre; abaixo do horizonte só atenua */}
        <g opacity={belowHorizon ? 0.5 : 1}>
          {discSrc === null ? (
            // Lua nova: não há nada para fotografar — disco quase negro, com a orla marcada.
            <circle r={r} fill="#0b0b0e" clipPath="url(#visor-disc)" />
          ) : (
            <image
              href={discSrc}
              x={target === 'Lua' ? -r * PHASE_PAD : -r}
              y={target === 'Lua' ? -r * PHASE_PAD : -r}
              width={target === 'Lua' ? 2 * r * PHASE_PAD : 2 * r}
              height={target === 'Lua' ? 2 * r * PHASE_PAD : 2 * r}
              preserveAspectRatio="xMidYMid slice"
              clipPath="url(#visor-disc)"
              transform={target === 'Lua' ? photoTf : undefined}
            />
          )}
          <circle r={r} fill="none" stroke={visColor} strokeWidth={0.6}
            strokeDasharray={belowHorizon ? '2 2' : undefined} opacity={0.85} />
        </g>

        {/* banda da orla (o "1°" do utilizador, vindo das Definições) */}
        {rBand <= 99 && (
          <circle r={rBand} fill="none" stroke="hsl(var(--primary))" strokeOpacity={0.4}
            strokeWidth={0.5} strokeDasharray="3 3" />
        )}

        {/* eu, no centro */}
        <g stroke="hsl(var(--foreground))" strokeWidth={0.5} opacity={0.85}>
          <line x1={-3} y1={0} x2={3} y2={0} />
          <line x1={0} y1={-3} x2={0} y2={3} />
        </g>

        {/* traçados + aviões */}
        {drawn.map((d) => {
          const pred = d.pred;
          const isCross = !!pred && pred.entry !== null;
          const isNear = !isCross && !!pred && pred.minSep <= body.radiusDeg + settings.marginDegrees;
          const num = numbers.get(d.p.icao24) ?? null;
          // Cada linha numerada tem a SUA cor (1, 2, 3). As restantes ficam como fundo: discretas
          // e sem número, para o olho não ter de escolher entre dez coisas ao mesmo tempo.
          const color = num ? TRACK_COLORS[(num - 1) % TRACK_COLORS.length]
            : isCross ? 'hsl(var(--primary))'
            : isNear ? 'hsl(var(--chart-4))'
            : 'hsl(var(--muted-foreground))';
          // Ponto da amostra mais próxima de um instante (para pôr marcas na orla).
          const nearest = (t: number) => d.pts.reduce(
            (best, q) => (Math.abs(q.t - t) < Math.abs(best.t - t) ? q : best), d.pts[0],
          );
          // Ponto EXATO do agora (não a amostra de grade — dava saltos de 1 s/10 s no
          // ícone) e junção dos traços: sem o ponto do agora ficava um vão entre past/fut.
          const nowPt = { x: d.nowX, y: d.nowY, t: now };
          const past = [...d.pts.filter((q) => q.t <= now), nowPt];
          const fut = [nowPt, ...d.pts.filter((q) => q.t > now)];
          const gx = d.nowX * k;
          const gy = -d.nowY * k;
          const a = past.length > 1 ? past[past.length - 2] : d.pts[0];
          const b = fut.length > 1 ? fut[1] : d.pts[d.pts.length - 1];
          const ang = (Math.atan2(-(b.y - a.y), b.x - a.x) * 180) / Math.PI;
          const pe = pred?.entry ?? null;
          const countdown = pe !== null && pe > now ? ` · ${mmss(pe - now)}` : '';
          return (
            <g key={d.p.icao24}>
              {past.length > 1 && (
                <path d={path(past)} fill="none" stroke={color} strokeWidth={0.7}
                  strokeOpacity={isCross ? 0.85 : 0.45} />
              )}
              {fut.length > 1 && (
                <path d={path(fut)} fill="none" stroke={color} strokeWidth={isCross ? 1.3 : 0.7}
                  strokeDasharray={isCross ? undefined : '2 2'} strokeOpacity={isCross ? 1 : 0.6} />
              )}
              <g transform={`translate(${gx.toFixed(1)} ${gy.toFixed(1)}) rotate(${ang.toFixed(1)}) scale(${(r * 0.035).toFixed(3)})`} fill={color}>
                {PLANE_PATHS.map((d, i) => <path key={i} d={d} />)}
              </g>
              {(isCross || isNear) && (
                <text x={gx + 4.5} y={gy - 3} fontSize={4} fill={color}>
                  {num ? `${String(num).padStart(2, '0')} · ` : ''}{d.p.callsign || d.p.icao24}{countdown}
                </text>
              )}
              {/* Entra/sai do disco: dois círculos vazados na orla, na cor da linha. É a diferença
                  entre "cruza o disco" (marcas + linha cheia) e "passa ao lado" (sem marcas +
                  tracejado), sem precisar de legenda. */}
              {isCross && pred?.entry !== null && pred && (() => {
                const e1 = nearest(pred.entry as number);
                const e2 = nearest((pred.entry as number) + pred.inDiscS * 1000);
                return [e1, e2].map((q, i) => (
                  <circle key={i} cx={(q.x * k).toFixed(1)} cy={(-q.y * k).toFixed(1)} r={1.4}
                    fill="none" stroke={color} strokeWidth={0.7} />
                ));
              })()}
              {/* Número, no ponto exacto em que o traçado atravessa a orla (ou no ponto mais
                  próximo do centro, se só passa perto): fica ao lado daquilo que identifica. */}
              {num && (() => {
                const at = nearest((pred?.entry ?? pred?.closest ?? now) as number);
                const nx = at.x * k;
                const ny = -at.y * k;
                const L = Math.hypot(nx, ny) || 1;
                const bx = nx + (nx / L) * 4.5;
                const by = ny + (ny / L) * 4.5;
                return (
                  <g transform={`translate(${bx.toFixed(1)} ${by.toFixed(1)})`}>
                    <circle r={3.1} fill={color} fillOpacity={0.95} />
                    <text textAnchor="middle" dominantBaseline="central" fontSize={3.4}
                      fontWeight={700} fill="hsl(var(--background))">
                      {String(num).padStart(2, '0')}
                    </text>
                  </g>
                );
              })()}
            </g>
          );
        })}
      </svg>

      {/* HUD */}
      <div className="pointer-events-none absolute inset-0">
        <div className="absolute left-2 top-2 flex items-center gap-1.5 rounded-md bg-background/75 px-2 py-1 text-xs backdrop-blur-sm">
          <span className="font-medium">{target}</span>
          <span className="tabular-nums" style={{ color: visColor }}>
            {body.el >= 0 ? '+' : ''}{fmtNum(body.el, 1)}°
          </span>
          <span className="text-muted-foreground">· {visText}</span>
        </div>
        <div className="pointer-events-auto absolute right-2 top-2 flex gap-1">
          {ZOOMS.map((z) => (
            <button key={z} type="button" onClick={() => setFovDeg(z)}
              className={cn('rounded px-1.5 py-0.5 text-[11px] tabular-nums transition-colors',
                fovDeg === z ? 'bg-primary text-primary-foreground' : 'bg-background/75 text-muted-foreground hover:bg-muted')}>
              {z}°
            </button>
          ))}
        </div>
        {next ? (
          <>
            <div className="absolute bottom-2 left-3">
              <div className="text-3xl font-bold leading-none tabular-nums" style={{ color: 'hsl(var(--primary))' }}>
                {mmss((next.entry as number) - now)}
              </div>
              <div className="mt-0.5 text-[10px] uppercase tracking-wide text-muted-foreground">
                cruza em · {next.plane.callsign || next.plane.icao24}
              </div>
            </div>
            <div className="absolute bottom-2 right-3 text-right text-[10px] uppercase tracking-wide text-muted-foreground">
              centro a {fmtNum(next.minSep, 1)}° · dura {fmtNum(next.inDiscS, 1)} s<br />
              {fmtNum(next.rangeKm, 0)} km · {fmtNum(next.plane.altM, 0)} m
            </div>
          </>
        ) : (
          <div className="absolute bottom-2 left-1/2 -translate-x-1/2 text-[10px] uppercase tracking-wide text-muted-foreground">
            sem passagens pelo disco nos próximos 10 min
          </div>
        )}
      </div>
    </div>
  );
}
