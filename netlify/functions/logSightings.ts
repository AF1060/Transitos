import type { Context } from '@netlify/functions';
import { db } from './_db';

export default async (req: Request, _context: Context) => {
  const { sightings } = await req.json();
  const recs = (sightings ?? []).slice(0, 300);
  if (!recs.length) return Response.json({ saved: 0, skippedDup: 0 });
  // Dedup best-effort: o mesmo fix (icao24 + seen_at — o instante exato do feed) pode
  // chegar com vários separadores abertos E da recolha agendada (cron). Uma SELECT por
  // chamada apara o que já está guardado e só insere as linhas novas — sem isto, as
  // estatísticas inflavam e o LIMIT do getSightingStats era atingido mais depressa.
  // Chave idêntica à do _collector: posTime do feed em ISO (UTC).
  const icaos = [...new Set(recs.map((r: { icao24: string }) => r.icao24))];
  const times = recs.map((r: { seenAt: string }) => r.seenAt).sort(); // ISO = ordenação cronológica
  const existing = await db.sql`
    SELECT icao24, seen_at FROM aircraft_sightings
    WHERE icao24 = ANY(${icaos}) AND seen_at >= ${times[0]} AND seen_at <= ${times[times.length - 1]}
  `;
  const have = new Set(existing.map((r) => `${String(r.icao24)}|${(r.seen_at as Date).toISOString()}`));
  let saved = 0;
  for (const s of recs) {
    if (have.has(`${s.icao24}|${s.seenAt}`)) continue;
    await db.sql`
      INSERT INTO aircraft_sightings (callsign, icao24, airline, seen_at, weekday, minute_of_day, latitude, longitude, altitude_m, track, speed)
      VALUES (${s.callsign}, ${s.icao24}, ${s.airline}, ${s.seenAt}, ${s.weekday}, ${s.minuteOfDay}, ${s.latitude}, ${s.longitude}, ${s.altitudeM}, ${s.track}, ${s.speed})
    `;
    saved++;
  }
  return Response.json({ saved, skippedDup: recs.length - saved });
};
