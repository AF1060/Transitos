/**
 * Calibração do `errorModel` com dados reais — backtest previsão-vs-realidade.
 *
 * O que faz: pega em avistamentos reais (fixos lat/lon/alt/rumo/velocidade com hora),
 * agrupa-os por aeronave, e para cada par consecutivo compara:
 *   (a) onde a app PREVIU que o avião estaria (`planeAt`, extrapolação de rumo/velocidade),
 *   (b) onde ele REALMENTE estava (o fixo seguinte),
 * e compara o erro real com a banda do `errorModel` (60 m + 0,3·v + growth·Δt).
 *
 * Duas fontes de dados, ambas aceites por auto-deteção:
 *   1. Export da app: página Rotas → "Exportar JSON" → objeto { rows: [...] }
 *      (campos: callsign, day, minuteOfDay, latitude, longitude, altitudeM, track, speed)
 *      LIMITE: minuteOfDay está truncado ao MINUTO → ±60 s de erro longitudinal
 *      (a 230 m/s são ±14 km). O harness absorve isso ajustando um δ por par.
 *   2. Export da base de dados (Neon → SQL Editor → exportar):
 *        SELECT icao24, callsign, seen_at, latitude, longitude, altitude_m, track, speed
 *        FROM aircraft_sightings ORDER BY seen_at;
 *      `seen_at` tem SEGUNDOS e `icao24` identifica sem ambiguidade → esta é a fonte boa.
 *      Aceita JSON (lista de objetos) ou CSV com cabeçalho.
 *
 * O que se calibra:
 *   - `growth` do voo recto (3 m/s hoje) e o ramo de manobra (25 m/s);
 *   - o piso de ruído (60 m) e o termo 0,3·v;
 *   - a cadeia de tempo (δ sistemático entre previsão e realidade).
 *
 * Duas fontes de hora, dois tratamentos do δ: o export da app tem o minuto truncado (o
 * instante verdadeiro está em [t, t+60) → δ em ±60 s e Δt mínimo de 20 s); o export da
 * base/modo calibração tem segundos/ms → **δ = 0** e Δt mínimo de 5 s. Com hora exata, um
 * δ livre de ±5 s absorvia o próprio erro (1 s a 205 m/s = 205 m).
 *
 * Além dos pares consecutivos, imprime o **erro por horizonte** (1 fixo projetado para
 * H = 10…180 s à frente) — o caso da app, que extrapola idade do fixo + horizonte.
 *
 * Uso:  npx tsx verify/calibBacktest.ts <ficheiro.json|ficheiro.csv> [--obs lat,lon,alt]
 *       (o observador serve só para converter erro em graus; por omissão 38.7535,-8.9565,60)
 */
import fs from 'node:fs';
import { planeAt, errorModel, Plane } from '../src/lib/aircraft';
import { haversineKm, bearingDeg, LatLon } from '../src/lib/geo';

type Fix = { key: string; tMs: number; lat: number; lon: number; altM: number; track: number; speed: number };

/** Timestamp robusto: aceita "2026-12-11 19:35:26.221+00" (Neon), ISO com Z, ou "+01:00". */
function parseTime(v: unknown): number {
  if (typeof v !== 'string' || !v.trim()) return NaN;
  let t = v.trim().replace(' ', 'T');
  if (/[+-]\d{2}$/.test(t)) t += ':00';                        // "+00" → "+00:00"
  else if (!/(Z|[+-]\d{2}:?\d{2})$/.test(t)) t += 'Z';        // sem fuso → UTC
  return Date.parse(t);
}

const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN);
const pick = (o: Record<string, unknown>, ...names: string[]) => {
  for (const n of names) if (o[n] !== undefined && o[n] !== null && o[n] !== '') return o[n];
  return undefined;
};

/** CSV simples (sem aspas com vírgulas — o export do Neon não as usa nos nossos campos). */
function parseCsv(text: string): Record<string, unknown>[] {
  const lines = text.trim().split(/\r?\n/);
  const head = lines[0].split(',').map((h) => h.trim().replace(/^"|"$/g, ''));
  return lines.slice(1).map((ln) => {
    const cells = ln.split(',');
    const o: Record<string, unknown> = {};
    head.forEach((h, i) => (o[h] = cells[i]?.trim().replace(/^"|"$/g, '')));
    return o;
  });
}

function loadFixes(path: string): { fixes: Fix[]; source: string; exact: boolean } {
  const raw = fs.readFileSync(path, 'utf8').trim();
  let records: Record<string, unknown>[];
  if (raw.startsWith('{') || raw.startsWith('[')) {
    const v = JSON.parse(raw) as unknown;
    records = Array.isArray(v) ? (v as Record<string, unknown>[]) : ((v as { rows?: Record<string, unknown>[] }).rows ?? []);
  } else {
    records = parseCsv(raw);
  }
  const fixes: Fix[] = [];
  let withSeconds = 0;
  for (const r of records) {
    const lat = num(pick(r, 'latitude', 'lat'));
    const lon = num(pick(r, 'longitude', 'lon', 'lng'));
    const altM = num(pick(r, 'altitude_m', 'altitudeM', 'altM', 'altitude'));
    const track = num(pick(r, 'track', 'course', 'heading'));
    const speed = num(pick(r, 'speed', 'velocity', 'ground_speed', 'gs'));
    if (![lat, lon, altM, track, speed].every(Number.isFinite)) continue;

    let tMs = parseTime(pick(r, 'seen_at', 'seenAt'));
    if (!Number.isFinite(tMs)) {
      // Export da app: day + minuteOfDay (minuto inteiro → quantização conhecida)
      const day = pick(r, 'day');
      const mod = num(pick(r, 'minuteOfDay'));
      if (typeof day === 'string' && Number.isFinite(mod)) tMs = Date.parse(`${day}T00:00:00Z`) + mod * 60_000;
    }
    if (!Number.isFinite(tMs)) continue;

    const icao = pick(r, 'icao24', 'icao');
    const cs = pick(r, 'callsign');
    const key = icao ? String(icao).toLowerCase() : `${String(cs ?? '?')}|${new Date(tMs).toISOString().slice(0, 10)}`;
    if (typeof pick(r, 'seen_at', 'seenAt') === 'string' && /:\d{2}:\d{2}/.test(String(pick(r, 'seen_at', 'seenAt')))) withSeconds++;
    fixes.push({ key, tMs, lat, lon, altM, track, speed });
  }
  fixes.sort((a, b) => a.tMs - b.tMs);
  // `exact`: o instante vem do feed (segundos/ms), não truncado ao minuto. Decide a janela
  // do δ e o Δt mínimo aceitável — ver o comentário em main().
  return { fixes, source: withSeconds > 0 ? 'base de dados (segundos)' : 'export da app (minuto)', exact: withSeconds > 0 };
}

const q = (a: number[], p: number) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.max(0, Math.floor(p * s.length)))]; };

function main() {
  const path = process.argv[2];
  if (!path) { console.log('uso: npx tsx verify/calibBacktest.ts <ficheiro.json|csv> [--obs lat,lon,alt]'); process.exit(2); }
  const obsArg = process.argv.indexOf('--obs');
  const OBS: LatLon = obsArg > 0
    ? (() => { const [lat, lon, alt] = process.argv[obsArg + 1].split(',').map(Number); return { lat, lon, alt }; })()
    : { lat: 38.7535, lon: -8.9565, alt: 60 };

  const { fixes, source, exact } = loadFixes(path);
  // Δt mínimo: com hora exata, 5 s já é uma amostra útil (o regime 10–60 s da app ao vivo);
  // com o minuto truncado do export da app, menos de 20 s não diz nada (±60 s de quantização).
  const MIN_DT_S = exact ? 5 : 20;
  // Janela do δ: com hora exata só há desvio de relógio (±5 s). Com o minuto truncado, o
  // instante verdadeiro está em [t, t+60). A janela antiga (±90 s) era larga de mais: em
  // dados exatos ia buscar o movimento real do avião e zerava o erro (δ ≈ Δt), escondendo
  // o que se quer medir.
  // Com hora exata o δ tem de ser 0: a 205 m/s, 1 s de δ vale 205 m — a 10 s de intervalo
  // isso é o erro TODO, e o ajuste livre limitava-se a "escolher" o instante que calhava
  // melhor. O δ só existe para absorver a truncagem ao minuto do export da app.
  const DELTA_MAX_S = exact ? 0 : 60;
  const by = new Map<string, Fix[]>();
  for (const f of fixes) { if (!by.has(f.key)) by.set(f.key, []); by.get(f.key)!.push(f); }
  console.log(`Fonte: ${path}\n  ${fixes.length} fixos · ${by.size} aeronaves · ${source}\n`);

  type Rec = { dtS: number; dTrack: number; delta: number; res2d: number; model: number; rangeKm: number; v: number };
  const recs: Rec[] = [];
  for (const v of by.values()) {
    for (let i = 0; i + 1 < v.length; i++) {
      const a = v[i], b = v[i + 1];
      const dtS = (b.tMs - a.tMs) / 1000;
      if (dtS < MIN_DT_S || dtS > 1200) continue;
      const jumpKm = haversineKm({ lat: a.lat, lon: a.lon }, { lat: b.lat, lon: b.lon });
      if (jumpKm > (a.speed * dtS) / 1000 + 50) continue; // salto impossível = callsign reutilizado
      const p: Plane = { icao24: 'x', callsign: a.key, typeCode: 'A320', posTime: a.tMs / 1000,
        lat: a.lat, lon: a.lon, altM: a.altM, velocity: a.speed, track: a.track, vrate: 0 };
      // δ ótimo: absorve a quantização do timestamp antes de medir o erro de posição
      let best = { e: Infinity, d: 0 };
      for (let d = -DELTA_MAX_S; d <= DELTA_MAX_S; d += 1) {
        const pr = planeAt(p, b.tMs + d * 1000);
        const e = haversineKm({ lat: pr.lat, lon: pr.lon }, { lat: b.lat, lon: b.lon }) * 1000;
        if (e < best.e) best = { e, d };
      }
      const rangeKm = Math.max(1, haversineKm(OBS, { lat: b.lat, lon: b.lon }));
      const dTrack = Math.abs(((b.track - a.track + 540) % 360) - 180);
      const m = errorModel(dtS, a.speed, rangeKm, 0, dTrack > 4);
      recs.push({ dtS, dTrack, delta: best.d, res2d: best.e, model: m.errDeg * Math.PI / 180 * rangeKm * 1000, rangeKm, v: a.speed });
    }
  }
  if (!recs.length) { console.log('Sem pares utilizáveis (precisa de ≥2 fixos da mesma aeronave).'); process.exit(0); }

  const deltas = recs.map((r) => r.delta);
  console.log(`Pares: ${recs.length}  (Δt mediana ${q(recs.map((r) => r.dtS), 0.5)} s)\n`);
  console.log('CADEIA DE TEMPO (δ que melhor explica cada par)');
  console.log(`  mediana=${q(deltas, 0.5)} s · média=${(deltas.reduce((s, d) => s + d, 0) / deltas.length).toFixed(1)} s · p5=${q(deltas, 0.05)} s · p95=${q(deltas, 0.95)} s`);
  console.log(`  |δ|>75 s em ${recs.filter((r) => Math.abs(r.delta) > 75).length} pares (manobras reais ou quantização)\n`);

  const group = (arr: Rec[], label: string) => {
    if (!arr.length) { return; }
    const e = arr.map((r) => r.res2d), m = arr.map((r) => r.model);
    const cov = arr.filter((r) => r.res2d <= r.model).length;
    console.log(`${label}  n=${arr.length}`);
    console.log(`  erro real  mediana=${q(e, 0.5).toFixed(0)} m · p90=${q(e, 0.9).toFixed(0)} m · máx=${Math.max(...e).toFixed(0)} m`);
    console.log(`  modelo     mediana=${q(m, 0.5).toFixed(0)} m · p90=${q(m, 0.9).toFixed(0)} m`);
    console.log(`  razão real/modelo mediana=${q(arr.map((r) => r.res2d / r.model), 0.5).toFixed(2)}× · cobertura=${((100 * cov) / arr.length).toFixed(0)}%\n`);
  };
  group(recs, 'TODOS');
  const straight = recs.filter((r) => r.dTrack <= 2);
  group(straight, 'RUMO ESTÁVEL (Δrume ≤2°)');
  group(recs.filter((r) => r.dTrack > 2 && r.dTrack <= 10), 'Δrume 2–10°');
  group(recs.filter((r) => r.dTrack > 10), 'MANOBRA (Δrume >10°)');

  if (straight.length) {
    console.log('AFINAR O growth (só rumo estável — fracção dos casos que ficaria coberta)');
    for (const g of [3, 2, 1.5]) {
      const cov = straight.filter((r) => r.res2d <= 60 + 0.3 * r.v + g * r.dtS).length;
      console.log(`  growth=${g} m/s → ${((100 * cov) / straight.length).toFixed(0)}%`);
    }
    console.log('  (>95 % = seguro apertar; <90 % = a banda começaria a esconder trânsitos reais)');
  }

  // ── Horizonte: 1 fixo → H segundos depois ───────────────────────────────────
  // Os pares consecutivos só medem o Δt da fonte. O que a app faz é extrapolar um fixo
  // até 60 s (limite de idade) MAIS até 600 s de horizonte — e o que conta é o tempo
  // TOTAL de extrapolação (o growth do errorModel usa idade+dt). Com uma sessão de
  // calibração a 10 s é possível medir exatamente isso: para cada fixo projeta-se para
  // H segundos à frente e compara-se com o fixo real mais próximo desse instante.
  const HORIZONS = [10, 20, 30, 45, 60, 90, 120, 180];
  const byKey = by;
  type HRec = { h: number; err: number; model: number; dTrack: number };
  const hrecs: HRec[] = [];
  for (const v of byKey.values()) {
    for (let i = 0; i < v.length; i++) {
      const a = v[i];
      const p: Plane = { icao24: 'x', callsign: a.key, typeCode: 'A320', posTime: a.tMs / 1000,
        lat: a.lat, lon: a.lon, altM: a.altM, velocity: a.speed, track: a.track, vrate: 0 };
      for (const h of HORIZONS) {
        const target = a.tMs + h * 1000;
        // primeiro fixo dentro de ±20 % do horizonte (mín. 2 s de folga)
        const tol = Math.max(2000, h * 200);
        const b = v.slice(i + 1).find((f) => Math.abs(f.tMs - target) <= tol);
        if (!b) continue;
        const pr = planeAt(p, b.tMs);
        const err = haversineKm({ lat: pr.lat, lon: pr.lon }, { lat: b.lat, lon: b.lon }) * 1000;
        if (!Number.isFinite(err) || err > 50_000) continue;
        const rangeKm = Math.max(1, haversineKm(OBS, { lat: b.lat, lon: b.lon }));
        const dTrack = Math.abs(((b.track - a.track + 540) % 360) - 180);
        const m = errorModel((b.tMs - a.tMs) / 1000, a.speed, rangeKm, 0, false);
        hrecs.push({ h, err, model: (m.errDeg * Math.PI / 180) * rangeKm * 1000, dTrack });
      }
    }
  }
  const hs = hrecs.filter((r) => r.dTrack <= 2);
  if (hs.length) {
    console.log(`\nERRO POR HORIZONTE (1 fixo → H s à frente · rumo estável, n=${hs.length})`);
    console.log('   H      n   real med   real p90   modelo med   modelo p90   cobertura   escala p/ 90%');
    for (const h of HORIZONS) {
      const g = hs.filter((r) => r.h === h).sort((a, b) => a.err - b.err);
      if (g.length < 5) continue;
      const e = g.map((r) => r.err), mo = g.map((r) => r.model);
      const cov = g.filter((r) => r.err <= r.model).length / g.length;
      const f = (x: number) => `${Math.round(x)} m`.padStart(9);
      // Quanto é preciso multiplicar a banda para cobrir 90 % dos casos reais?
      const ratios = g.map((r) => r.err / Math.max(1, r.model)).sort((a, b) => a - b);
      console.log(`  ${String(h).padStart(3)} s ${String(g.length).padStart(5)} ${f(q(e, 0.5))} ${f(q(e, 0.9))} `
        + `${f(q(mo, 0.5))} ${f(q(mo, 0.9))} ${(100 * cov).toFixed(0).padStart(7)}%`
        + `${q(ratios, 0.9).toFixed(2).padStart(14)}×`);
    }
    console.log('  (o caso real da app é idade do fixo + horizonte; o growth usa a soma dos dois)');
  }
}

main();
