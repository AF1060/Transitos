import { bodyTopo, bodyEcefKm, Target, bodyLiftDeg, planeLiftDeg, liftEnu } from './astro';
import { DEG, LatLon, destination, geodeticToEcef, obsEcef, obsHeightKm, ecefToGeodetic, enuVec, azElFromEnu, skyOffset, len, haversineKm, bearingDeg, rayEarth, norm, sub } from './geo';
import type { SkyPoint } from './iss';
import { discPct, wingspanOf } from './planeSize';
import { offsetBand, OffsetBand, OFFSET_FRAC, tiltByEl } from './offset';

export interface Plane {
  icao24: string; callsign: string; posTime: number;
  /**
   * Código ICAO do tipo de avião ("B738", "A320"). O feed manda-o em `"t"`; durante muito tempo
   * ficou guardado num campo chamado `country` (nunca lido, e o feed não manda país). É o que
   * permite estimar a envergadura — ver `src/lib/planeSize.ts`.
   */
  typeCode: string;
  lat: number; lon: number; altM: number; velocity: number; track: number; vrate: number;
  /** Rotação constante detetada (deg/s, + = horário); 0/omitido = reto. Ver turnRate(). */
  turn?: number;
  /** Manobra recente (rumo mudou >4° ou vr >3 m/s entre relatórios) → incerteza a crescer. */
  maneuvering?: boolean;
}
export interface PlanePrediction {
  plane: Plane; closest: number; minSep: number; entry: number | null; marginEntry: number | null;
  inDiscS: number; errDeg: number; errS: number; rangeKm: number;
  /** Geometria: cruza o disco / possível com a incerteza / não passa. */
  confidence: 'alta' | 'média' | 'baixa';
  /** Qualidade da CORREÇÃO: idade posTime (<6 s alta, <15 s média, senão baixa). */
  trust: 'alta' | 'média' | 'baixa';
  radiusDeg: number; alternatives: AltSite[];
  /**
   * Desvio COM SINAL do avião ao centro do disco no instante mais próximo, em graus, no
   * referencial de quem olha (x = direita, y = cima). `minSep` é só o módulo: sem o sinal
   * não se distingue "passou 3° acima" de "passou 3° abaixo", e é isso que diz se o modelo
   * está sistematicamente alto ou baixo (refracção, altitude, `vrate`).
   */
  dRight: number; dUp: number;
  /**
   * Quanto do disco o avião tapa, em % do diâmetro, e se a envergadura foi estimada (tipo
   * desconhecido → valor típico, a UI mostra "≈"). Abaixo de 10 % é «difícil de ver» e não
   * conta para a calibração (`src/lib/planeSize.ts`).
   */
  sizePct: number; wingKnown: boolean;
}

/** Correções mais velhas que isto não servem para prever (plane-transit descarta >30 s). */
export const FIX_AGE_MAX_S = 60;

/**
 * Distância máxima (graus) ao centro do disco para uma previsão fazer sentido.
 *
 * Um avião só pode tapar o disco se estiver na MESMA direção do céu que o Sol/Lua — o
 * mesmo azimute e, sobretudo, a mesma elevação. Um avião a 114° de azimute está do outro
 * lado do céu; um avião que acabou de levantar está a 2° de elevação quando o Sol está a
 * 30°. Em nenhum dos casos há cruzamento possível, por muito tempo que se espere.
 *
 * **8° desde 2026-12-29** (era 15°). A 15° a lista enchia-se de passagens que ninguém vai ver:
 * com 600 mm o campo é 1,65°, e mesmo à vista desarmada um avião a 15° do Sol está a ~28
 * diâmetros solares de distância. A 8° continua a haver folga de sobra para o erro do modelo
 * (~3° aos 60 s) e para a margem do disco, e ficam de fora só as passagens que não têm
 * interesse prático. Decisão do utilizador (2026-12-29); consequência assumida: o registo de
 * previsões deixa de gravar as passagens entre 8° e 15° — menos matéria para calibrar, mas
 * também menos ruído por responder.
 */
export const NEAR_SEP_DEG = 8;

/**
 * Chave do alarme de um avião: **uma passagem = um aviso**.
 *
 * Antes a chave levava o minuto do instante de entrada (`Math.round(entry/60000)`): cada vez
 * que a estimativa afinava e mudava de minuto, era um alarme novo para o mesmo avião — som,
 * voz e notificação outra vez, e o banner a reaparecer. A hora prevista pode afinar à
 * vontade; o aviso já foi dado.
 */
export const aircraftAlarmKey = (icao24: string, target: Target) => `air-${icao24}-${target}`;

/** Cruza o disco daqui, ou passa a menos de `NEAR_SEP_DEG` do centro. */
export const isNearDisc = (p: PlanePrediction) => p.entry !== null || p.minSep <= NEAR_SEP_DEG;

/**
 * Numeração das passagens "que vão dar alguma coisa" (1, 2, 3 …), pela ordem em que acontecem.
 *
 * Serve para ligar o desenho à lista: o mesmo número aparece no traçado dentro do visor e na
 * linha da lista de passagens previstas, por isso o número é a única coisa que é preciso
 * decorar para saber qual avião é qual no céu. A paleta por linha é da UI; aqui só se decide
 * QUEM leva número e QUAL.
 *
 * Entram: as que passam dentro da banda em torno do disco (`bandDeg`, raio + margem) e que
 * ainda não acabaram. Ficam de fora: as riscas de fundo ao longe (senão o céu enchia-se de
 * números) e o que já passou há mais de ~5 s.
 */
export const MAX_NUMBERED = 3;
export function numberedPasses(
  predictions: PlanePrediction[],
  now: number,
  bandDeg: number,
  max = MAX_NUMBERED,
): Map<string, number> {
  const out = new Map<string, number>();
  predictions
    .filter((p) => p.minSep <= bandDeg)
    .filter((p) => (p.entry !== null
      ? p.entry + p.inDiscS * 1000 > now - 5_000
      : p.closest > now - 20_000))
    .sort((a, b) => (a.entry ?? a.closest) - (b.entry ?? b.closest))
    .slice(0, max)
    .forEach((p, i) => out.set(p.plane.icao24, i + 1));
  return out;
}

/** Cor da linha de cada número (1→2→3). Vem dos tokens do tema, por isso muda com claro/escuro. */
export const TRACK_COLORS = ['hsl(var(--chart-2))', 'hsl(var(--chart-4))', 'hsl(var(--chart-1))'];

// Janela e critérios do modelo de curva (portado de Deliaz/plane-transit, engine.js):
// um avião em curva constante voa um arco durante holdS s e segue reto a partir do
// rumo que tiver nessa altura — nada diz quanto dura a curva, daí a marcação ↻.
const TURN = { windowS: 12, minSpanS: 4, minRate: 0.3, minDeg: 2, maxRate: 4, holdS: 12 };
export const wrapDeg = (d: number) => ((d + 540) % 360) - 180;

/**
 * Graus/segundo que o avião está a virar (+ = horário), ou 0 quando os relatórios não
 * concordam numa curva: menos de três, um passo ao contrário, um passo que mal virou
 * (a curva acabou) ou uma oscilação pequena demais para além do ruído do ADS-B.
 * 0 é de longe o caso comum — e com 0, planeAt é a reta de sempre.
 */
export function turnRate(fixes: { t: number; track: number }[]): number {
  const n = fixes.length;
  if (n < 3) return 0;
  const span = (fixes[n - 1].t - fixes[0].t) / 1000;
  if (span < TURN.minSpanS) return 0;
  let total = 0, sign = 0;
  for (let i = 1; i < n; i++) {
    const d = wrapDeg(fixes[i].track - fixes[i - 1].track);
    const dt = (fixes[i].t - fixes[i - 1].t) / 1000;
    if (Math.abs(d) < (TURN.minRate * dt) / 2 || (sign && Math.sign(d) !== sign)) return 0;
    sign = Math.sign(d);
    total += d;
  }
  const rate = total / span;
  if (Math.abs(rate) < TURN.minRate || Math.abs(total) < TURN.minDeg) return 0;
  return Math.max(-TURN.maxRate, Math.min(TURN.maxRate, rate));
}
export interface AltSite { t: number; lat: number; lon: number; distKm: number; brg: number; band: OffsetBand | null }

export function centerSites(p: Plane, home: LatLon, target: Target, now: number, horizonS: number, maxKm: number): AltSite[] {
  const out: AltSite[] = [];
  const hKm = obsHeightKm(home); // chão à altitude do observador (elipsoide, via geoide EGM96)
  for (let t = now; t <= now + horizonS * 1000; t += 1000) {
    const pos = planeAt(p, t);
    if (pos.altKm - hKm < 0.05) continue; // <50 m acima do observador: sem LOS para o chão
    const pe = geodeticToEcef(pos.lat, pos.lon, pos.altKm);
    const d0 = norm(sub(pe, bodyEcefKm(target, new Date(t))));
    const G0 = rayEarth(pe, d0, hKm);
    if (!G0) continue;
    // Local APARENTE: o corpo é levantado pela refracção total, o avião só pela fracção
    // abaixo dele — inclinar o raio por Δ = R·(1−share) move o ponto curto caminho na
    // direção do avião, até o avião aparecer no centro do disco (Δ avaliado na linha
    // de vista local; segundo ordem ≪ 1 m).
    const g0 = ecefToGeodetic(G0);
    const elL = azElFromEnu(enuVec({ lat: g0.lat, lon: g0.lon }, G0, pe)).el;
    const delta = (bodyLiftDeg(elL) - planeLiftDeg(elL, (pos.altKm - hKm) * 1000)) * DEG;
    let G = G0;
    if (delta > 1e-9) {
      const up = norm(geodeticToEcef(g0.lat, g0.lon, 0));
      // Rotação EXATA de δ no plano (w, up): d0 − δ·up só mudava a elevação por δ·cos(el)
      // (faltava 1/cos(el)) — residual de ~0,002° a elevações médias.
      const d = tiltByEl(d0, up, -delta);
      G = rayEarth(pe, d, hKm) ?? G0;
    }
    const g = ecefToGeodetic(G);
    const d = haversineKm(home, g);
    if (d <= maxKm) out.push({ t, lat: g.lat, lon: g.lon, distKm: d, brg: bearingDeg(home, g), band: null });
  }
  return out;
}
function pickAlternatives(sites: AltSite[], n = 4): AltSite[] {
  const chosen: AltSite[] = [];
  for (const s of [...sites].sort((a, b) => a.distKm - b.distKm)) {
    if (chosen.every((c) => haversineKm(c, s) >= 4)) chosen.push(s);
    if (chosen.length >= n) break;
  }
  return chosen;
}
function withBand(p: Plane, home: LatLon, target: Target, sites: AltSite[], frac: number): AltSite[] {
  const homeUp = norm(geodeticToEcef(home.lat, home.lon, 0));
  const hKm = obsHeightKm(home);
  return sites.map((a) => {
    const p0 = planeAt(p, a.t), p1 = planeAt(p, a.t + 1000);
    const e0 = geodeticToEcef(p0.lat, p0.lon, p0.altKm), e1 = geodeticToEcef(p1.lat, p1.lon, p1.altKm);
    const date = new Date(a.t);
    const b = bodyTopo(target, date, home);
    // Δ diferencial de refracção (corpo total − avião share), avaliado na linha de vista
    // local, inclina as raias da banda: "abaixo/centro/acima" passam a corresponder ao
    // que se VÊ, não à geometria crua.
    const be = bodyEcefKm(target, date);
    const G0 = rayEarth(e0, norm(sub(e0, be)), hKm);
    let delta = 0;
    let up = homeUp;
    if (G0) {
      const g0 = ecefToGeodetic(G0);
      up = norm(geodeticToEcef(g0.lat, g0.lon, 0)); // up local no ponto de solo da LOS
      const elL = azElFromEnu(enuVec({ lat: g0.lat, lon: g0.lon }, G0, e0)).el;
      delta = (bodyLiftDeg(elL) - planeLiftDeg(elL, (p0.altKm - hKm) * 1000)) * DEG;
    }
    const band = offsetBand(e0, sub(e1, e0), be, b.radiusDeg, up, frac, hKm, delta);
    return { ...a, band };
  });
}
/**
 * Instante em que o avião chega ao chão, extrapolando o `vrate` do fixo. `null` = não está a
 * descer (a altitude linear não o põe no chão). `groundKm` = altura do observador (km) — a
 * melhor referência de terreno que temos sem mapa de elevação.
 *
 * Sem isto, um avião em aproximação era extrapolado a 250 m/s **ao nível do mar** durante os
 * 10 minutos da janela (`planeAt` satura em 0): depois de aterrar continuava a deslizar ~30 km
 * pelo chão e aparecia como candidato a tapar o Sol baixo — a "notificação a 10 minutos de um
 * avião a aterrar".
 */
export function touchdownMs(p: Plane, groundKm: number): number | null {
  const aglM = p.altM - groundKm * 1000; // metros acima do observador
  if (aglM <= 0) return p.posTime * 1000; // já está em terra
  if (p.vrate > -0.05) return null; // não desce (ou desce devagar demais para importar)
  return p.posTime * 1000 + (aglM / -p.vrate) * 1000;
}
export function planeAt(p: Plane, t: number): LatLon & { altKm: number } {
  const dt = t / 1000 - p.posTime;
  let pos: LatLon;
  if (!p.turn) {
    pos = destination(p, p.track, (p.velocity * dt) / 1000);
  } else {
    // Curva: arco de rumo constante durante TURN.holdS s, depois reto com o rumo
    // atingido — integração plana local (deslocamentos de ~3 km; erro ≪ 1 m na esfera).
    const w = p.turn * DEG, h0 = p.track * DEG;
    // dt < 0 (traços retroativos, t < posTime) não pode entrar no arco: sem clamp, onArc
    // negativo dava marcha-atrás em curva → espiral de 360°. Em dt < 0, onArc = 0 e o
    // avião segue reto com o rumo inicial, como no caso sem manobra.
    const onArc = Math.max(0, Math.min(dt, TURN.holdS)), h1 = h0 + w * onArc, after = dt - onArc;
    const dN = (p.velocity * ((Math.sin(h1) - Math.sin(h0)) / w + Math.cos(h1) * after)) / 1000;
    const dE = (p.velocity * ((Math.cos(h0) - Math.cos(h1)) / w + Math.sin(h1) * after)) / 1000;
    pos = destination(p, (Math.atan2(dE, dN) / DEG + 360) % 360, Math.hypot(dN, dE));
  }
  return { ...pos, altKm: Math.max(0, p.altM + p.vrate * dt) / 1000 };
}
export function planeOffset(p: Plane, t: number, home: LatLon, target: Target) {
  const oe = obsEcef(home); // observador à sua altitude (home.alt, m, + geoide EGM96)
  const hKm = obsHeightKm(home);
  const pos = planeAt(p, t);
  const vGeo = enuVec(home, oe, geodeticToEcef(pos.lat, pos.lon, pos.altKm));
  // Avião APARENTE: só a fracção da refracção do ar abaixo dele. dh = altura elipsoidal
  // do avião menos a do observador (m) — vGeo[2] (componente Up da ENU) subestima com a
  // curvatura (a 2°, 6,9 km em vez de 10 → share 0,33 em vez de 0,43: ~1,7′ de erro).
  const elGeo = azElFromEnu(vGeo).el;
  const v = liftEnu(vGeo, planeLiftDeg(elGeo, (pos.altKm - hKm) * 1000));
  const body = bodyTopo(target, new Date(t), home); // corpo já aparente (refracção total)
  return { ...skyOffset(body.enu, v), range: len(v), body };
}
/**
 * Incerteza da posição projetada (P5, modelo de plane-transit).
 *
 *   errM = piso + k·v + growth·(idade do fixo + antecedência)
 *
 * `errS` = errM / velocidade (piso 10 m/s) — a antiga heurística (1 + 0,03·dt) ignorava idade
 * e manobra: fix de 55 s em manobra dava ±1 s em vez dos ±7 s reais. `dtS` negativo (amostra
 * ligeiramente no passado) é clampado a 0.
 *
 * **Alargado a 2026-12-29** (decisão do utilizador: "opção A"), com os parâmetros afinados pelo
 * *backtest* sobre a exportação real da base de dados (n = 816 pares; 260 amostras por horizonte,
 * rumo estável). Antes: piso 60 m, k = 0,3, growth 3 m/s (reto) / 25 (manobra). Depois: **piso
 * 45 m, k = 0,15, growth 8 m/s (reto) / 30 (manobra)**. A forma mudou de propósito: o piso e o
 * termo 0,3·v estavam a **exagerar** a 10–45 s (o erro real mediano ali é de 70–110 m) e o growth
 * a **subestimar** a 90–180 s. Cobertura da banda, antes → depois:
 *
 * | horizonte | antes | depois |
 * |-----------|-------|--------|
 * | 10 s      | 93 %  | 93 %   |
 * | 30 s      | 77 %  | 100 %  |
 * | 60 s      | 80 %  | 93 %   |
 * | 90 s      | 68 %  | 91 %   |
 * | 120 s     | 53 %  | 91 %   |
 * | 180 s     | 51 %  | 69 %   |
 *
 * A 90–120 s a banda ficou praticamente calibrada (`escala p/ 90 %` ≈ 0,97–0,99): é a zona que
 * decide as previsões reais. A 180 s continua a faltar confiança (o erro real p90 é 4 km, dominado
 * por manobras que nenhum modelo de rumo constante adivinha).
 *
 * O que isto muda e o que **não** muda: muda a `confidence` (a banda é honesta), a janela
 * `marginEntry` e o filtro `sep > r + err` (entram mais avisos de banda larga). **Não** muda o
 * trânsito nominal (`entry`/`exit`) nem o raio do disco. Os alarmes passaram a depender só do
 * `entry` nominal (ver `AlarmOverlay`): assim a banda mais larga informa, mas não multiplica
 * alarmes de passagens que vão falhar.
 */
export const ERR_FLOOR_M = 45;             // ruído de base do fixo (posição + instante)
export const ERR_SPEED_K = 0.15;           // erro de rumo/velocidade, por m/s
export const ERR_GROWTH_MPS = 8;           // extrapolação em voo recto, m/s
export const ERR_GROWTH_MANEUVER_MPS = 30; // idem em manobra
export const errorModel = (dtS: number, v: number, rangeKm: number, ageS = 0, maneuvering = false) => {
  const growth = maneuvering ? ERR_GROWTH_MANEUVER_MPS : ERR_GROWTH_MPS;
  const dts = Math.max(0, dtS);
  const errM = ERR_FLOOR_M + v * ERR_SPEED_K + growth * Math.max(0, ageS + dts);
  return { errDeg: (Math.atan2(errM / 1000, Math.max(rangeKm, 0.05)) * 180) / Math.PI, errS: errM / Math.max(v, 10) };
};
export function predict(p: Plane, home: LatLon, target: Target, now: number, maxKm = 30, offsetFrac = OFFSET_FRAC, horizonS = 600): PlanePrediction | null {
  // P4: uma correção velha demais extrapolada a 250 m/s é ficção — mostra-se o avião,
  // mas não se prevê. (A confiança da amostra fica em `trust`, P5.)
  const ageS = (now - p.posTime * 1000) / 1000;
  if (ageS > FIX_AGE_MAX_S) return null;
  // Um avião que aterra durante a janela deixa de existir como alvo: a previsão acaba no
  // momento em que toca no chão (e um avião já em terra não é previsto de todo).
  const hKm = obsHeightKm(home);
  const tEnd = Math.min(now + horizonS * 1000, touchdownMs(p, hKm) ?? Infinity);
  if (!(tEnd > now)) return null;
  const body0 = bodyTopo(target, new Date(now), home);
  const bodyEnd = bodyTopo(target, new Date(tEnd), home);
  // Só desiste se o corpo está baixo AGORA e também no fim da janela: um corpo que nasce
  // ou mergulha dentro dos próximos minutos continua a ser considerado (antes checkava-se
  // só `now`, suprimindo trânsitos que começavam em minutos sem razão).
  if (body0.el < 0 && bodyEnd.el < 0) return null;
  let best = { sep: Infinity, t: now };
  for (let t = now; t <= tEnd; t += 1000) {
    const s = planeOffset(p, t, home, target);
    if (s.body.el < 0) continue; // corpo abaixo do horizonte nesse instante não serve
    if (s.sep < best.sep) best = { sep: s.sep, t };
  }
  const coarseT = best.t, tMax = tEnd;
  for (let t = Math.max(now, coarseT - 1000); t <= Math.min(tMax, coarseT + 1000); t += 50) {
    const s = planeOffset(p, t, home, target);
    if (s.body.el < 0) continue;
    if (s.sep < best.sep) best = { sep: s.sep, t };
  }
  // Vértice sub-grade: sep(t) é suave perto do mínimo → parábola pelas 3 amostras (±50 ms)
  if (best.t - 50 >= now && best.t + 50 <= tMax) {
    const y0 = planeOffset(p, best.t - 50, home, target).sep;
    const y2 = planeOffset(p, best.t + 50, home, target).sep;
    const den = y0 - 2 * best.sep + y2;
    if (Math.abs(den) > 1e-12) {
      const dt = ((0.5 * (y0 - y2)) / den) * 50;
      if (Math.abs(dt) <= 50) {
        const tRef = best.t + dt;
        best = { sep: planeOffset(p, tRef, home, target).sep, t: tRef };
      }
    }
  }
  const at = planeOffset(p, best.t, home, target);
  const r = at.body.radiusDeg;
  const errFor = (t: number, rangeKm: number) => errorModel((t - now) / 1000, p.velocity, rangeKm, ageS, p.maneuvering);
  const { errDeg, errS } = errFor(best.t, at.range);
  const alternatives = withBand(
    p, home, target,
    pickAlternatives(centerSites(p, home, target, now, Math.max(1, (tEnd - now) / 1000), maxKm)),
    offsetFrac,
  );
  // P5: a classe "perto/possível" é incerteza-consciente (sep ≤ r + Δ) em vez da
  // margem fixa de 2°; trânsito continua a ser só o nominal (sep ≤ r).
  if (best.sep > r + errDeg && alternatives.length === 0) return null;
  let entry: number | null = null, exit: number | null = null, marginEntry: number | null = null;
  for (let t = best.t - 120_000; t <= Math.min(best.t + 120_000, tEnd); t += 50) {
    if (t < now - 5000) continue;
    const s = planeOffset(p, t, home, target);
    if (s.body.el < 0) continue;
    if (s.sep <= r + errFor(t, s.range).errDeg && marginEntry === null) marginEntry = t;
    if (s.sep <= r) { if (entry === null) entry = t; exit = t; }
  }
  // Refina entrada/saída para sub-milissegundo: bisseção sobre sep(t) = r entre a amostra
  // dentro do disco e a vizinha fora. Sem isto a grelha de 50 ms arredonda sempre a entrada
  // para dentro e a saída para fora, encurtando a duração em até ~100 ms.
  const sepMinusR = (t: number) => planeOffset(p, t, home, target).sep - r;
  const refine = (inside: number, outside: number) => {
    for (let i = 0; i < 12; i++) {
      const m = (inside + outside) / 2;
      if (sepMinusR(m) <= 0) inside = m; else outside = m;
    }
    return (inside + outside) / 2;
  };
  if (entry !== null) {
    const prev = entry - 50;
    if (prev >= now - 5000 && sepMinusR(prev) > 0) entry = refine(entry, prev);
  }
  if (exit !== null) {
    const next = exit + 50;
    if (sepMinusR(next) > 0) exit = refine(exit, next);
  }
  // Cruzamento mais curto que a grelha de 50 ms (avião perto e rápido: o disco solar inteiro
  // passa em ~56 ms) ou amostra do mínimo fora do disco por arredondamento: a grelha devolve
  // entry=exit ou null mesmo com confiança alta ("não passa aqui"). Parte do próprio mínimo
  // e bissecta para fora até sair do disco — entradas e duração reais.
  if (best.sep <= r && (entry === null || entry === exit)) {
    const outward = (dir: number): number | null => {
      let inside = best.t;
      for (let w = 50; w <= 120_000; w += 50) {
        const tt = best.t + dir * w;
        if (tt < now - 5000) break;
        if (sepMinusR(tt) > 0) return refine(inside, tt);
        inside = tt;
      }
      return null;
    };
    const e = outward(-1), x = outward(1);
    if (e !== null) entry = e;
    if (x !== null) exit = x;
    if (entry === null) entry = best.t;
    if (exit === null) exit = best.t;
  }
  const confidence = best.sep + errDeg <= r ? 'alta' : best.sep <= r + errDeg ? 'média' : 'baixa';
  const trust: PlanePrediction['trust'] = ageS < 6 ? 'alta' : ageS < 15 ? 'média' : 'baixa';
  // Tamanho aparente no instante mais próximo: envergadura (pelo tipo) sobre a distância.
  const wing = wingspanOf(p.typeCode);
  return {
    plane: p, closest: best.t, minSep: best.sep, entry, marginEntry,
    inDiscS: entry !== null && exit !== null ? (exit - entry) / 1000 : 0,
    errDeg, errS, rangeKm: at.range, confidence, trust, radiusDeg: r, alternatives,
    dRight: at.x, dUp: at.y,
    sizePct: discPct(wing.m, at.range, 2 * r), wingKnown: wing.known,
  };
}
export function planeTrack(p: Plane, home: LatLon, target: Target, center: number, maxDeg: number): SkyPoint[] {
  const pts: SkyPoint[] = [];
  for (let t = center - 90_000; t <= center + 90_000; t += 100) {
    const s = planeOffset(p, t, home, target);
    if (Math.abs(s.x) <= maxDeg && Math.abs(s.y) <= maxDeg) pts.push({ t, x: s.x, y: s.y });
  }
  return pts;
}
export const planePolar = (p: Plane, home: LatLon) => ({ dist: haversineKm(home, p), brg: bearingDeg(home, p) });
