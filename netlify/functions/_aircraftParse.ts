// Lógica de parsing partilhada para respostas no formato tar1090 (adsb.lol, adsb.fi,
// flyitalyadsb, airplanes.live, ...). Idêntica à versão Zite — nada aqui dependia da
// plataforma, por isso porta sem alterações.
import { geoidAt } from './_geoid';

export interface RawPlane {
  icao24: string; callsign: string; posTime: number;
  /** Código ICAO do tipo de avião (campo `t` do tar1090), ex. "B738" — chama-se `country`
   *  nos exports antigos. Usado para estimar a envergadura (src/lib/planeSize.ts). */
  typeCode: string;
  lat: number; lon: number; altM: number; velocity: number; track: number; vrate: number;
}

export async function fetchTimeout(url: string, ms = 8000, headers?: Record<string, string>) {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), ms);
  try { return await fetch(url, { signal: c.signal, headers }); } finally { clearTimeout(t); }
}

export function parseTar1090(j: { now: number; ac?: Record<string, unknown>[] }): { planes: RawPlane[]; time: number } {
  // `now` chega em SEGUNDOS na maioria dos feeds tar1090 (FlyItaly, adsb.lol, airplanes.live),
  // mas há fontes que o devolvem em milissegundos — normaliza pela magnitude (≈1,8e9 s vs ≈1,8e12 ms).
  // Em produção (2026-12-11) a FlyItaly devolveu segundos; o `now/1000` antigo punha o tempo
  // ~1000× pequeno, o gate de idade do predict suprimia TODAS as previsões e as sightings
  // ficavam datadas em 1970 — ver S17 no harness.
  const nowS = j.now > 1e12 ? j.now / 1000 : j.now;
  const planes = (j.ac ?? [])
    .filter((a) => typeof a.lat === 'number' && typeof a.lon === 'number' && a.alt_baro !== 'ground' && typeof a.gs === 'number')
    .map((a) => ({
      icao24: String(a.hex),
      callsign: String(a.flight ?? '').trim() || String(a.r ?? a.hex).toUpperCase(),
      typeCode: String(a.t ?? ''),
      posTime: nowS - Number(a.seen_pos ?? 0),
      lat: Number(a.lat), lon: Number(a.lon),
      // alt_geom = altura GNSS acima do elipsoide (usar tal qual); alt_baro ≈ nível do
      // mar → somar a ondulação do geoide EGM96 para ficar no mesmo datum do observador.
      altM: Number(a.alt_geom ?? a.alt_baro ?? 0) * 0.3048 +
        (a.alt_geom == null && a.alt_baro != null ? geoidAt(Number(a.lat), Number(a.lon)) : 0),
      velocity: Number(a.gs) * 0.514444,
      track: Number(a.track ?? a.true_heading ?? 0),
      vrate: (Number(a.geom_rate ?? a.baro_rate ?? 0) * 0.3048) / 60,
    }));
  return { planes, time: nowS };
}
