# Transitos vs. other transit apps — formulas, calculations and improvement proposals

Date: 2026-12-11 · Companion to `REPORT.md` (internal audit of Transitos' own formula chain).

## 1. Access status of app.phototools-plus.com

PhotoTools+ is an account-walled PWA (operator: David de la Cruz, ES). The landing page
lists its scope — *"Moon calendar, sky times, aircraft and ISS transits, eclipses, session
planning, calibration and more. All in one place, working offline too."* — but **no
methodology, formula or precision documentation is public**: `site:` searches return
nothing, there is no help/docs page, and the terms (fetched) contain only a signup/login
form. Its terms prohibit fake or bulk accounts, and no mailbox is available to create a
real one, so **no signup was attempted** and no internal calculations could be inspected.

Consequence: PhotoTools+ can only be compared at **feature level** (§3, last column). For
the formula-level comparison we used two references whose methods *are* public:

1. **Deliaz/plane-transit** (github.com/Deliaz/plane-transit, MIT) — full prediction
   engine (`engine.js`, 444 lines) plus `AGENTS.md`, which documents hard-won **field-test
   measurements** (Sept–Nov 2026) of each modelling choice. Uses the *same*
   `astronomy-engine` library as Transitos.
2. **Transit Chaser** (transitchaser.com, public docs) — publishes its ephemeris accuracy
   (SunCalc 2.0.1: typical error **0.08° Sun / 0.09° Moon**, v1 was 0.43°/1.2°) and its
   Boosted/Hyper-Boost refinement approach.

## 2. Formula-by-formula comparison

| Aspect | **Transitos** | plane-transit | Transit Chaser |
|---|---|---|---|
| Body ephemeris | Custom ECEF pipeline + GAST (audit-verified **<0.0001°** vs astronomy-engine topocentric) | `astronomy-engine` `Equator`+`Horizon` (topocentric) | SunCalc 2.0.1 (0.08–0.09°) |
| Angular radius | `asin(R/r)`, Sun 696 000 km, Moon 1737.4 km | `asin(R/r)`, Sun **695 700 km** (IAU nominal), Moon 1737.4 km | apparent disc size (Boosted) |
| **Atmospheric refraction** | **none** | body: **full** `Astronomy.Refraction('normal', el)`; aircraft: **fraction** `refrShare(dh)` = 6 % @1 km, 17 % @3 km, 43 % @10 km (exponential refractivity, 8 km scale height) | Boosted "3D geometry"; base SunCalc airless |
| **Height datum (geoid)** | observer "above sea level" used as ellipsoidal; `alt_geom ?? alt_baro` both treated as ellipsoidal → **no geoid** | EGM96 grid (3°, public-domain NGA data): observer `h = elev + N`, baro `+ N`, `alt_geom` as-is | not documented |
| Aircraft propagation | **Great-circle** `destination()` + linear altitude (exact ECEF per sample) | Flat local plane (111320 m/deg) + **turn following**: turnRate from 12 s track history → arc for 12 s then straight | track + altitude + climb/descent (Boosted) |
| Turns / maneuvering | none — blind `errorModel` (0.15 km + 3 %·dist) | maneuver flag (track change >4° or vr >3 m/s) → uncertainty growth **25 m/s vs 3 m/s**, ⚠ in UI, `↻` arc marker | data-quality tiers |
| Closest-approach refine | 1 s coarse → 50 ms fine + parabolic + **bisection entry/exit (<1 ms)** | 1 s coarse → 0.05 s; entry/exit walked at 0.02 s ±2.5 s | Hyper Boost refinement pass |
| Body motion over window | **exact position at every sample** | linear az/el rates from 2 samples 120 s apart (own note: ~0.001° over 90 s) | — |
| Uncertainty model | `errKm = 0.15 + 0.03·dist`, `errS = 1 + 0.03·dt` | `atan2(60 + gs·0.3 + growth·(age+t), range)`, growth 3 m/s straight / 25 m/s maneuvering; trust tiers (age <6 s high, <15 s med) | — |
| Classification | transit = nominal ≤ r; alternatives via fixed `marginDegrees = 2` | transit = nominal ≤ r; near = ≤3 r **or** `sep ≤ r + delta` (uncertainty-aware); far | 3° default margin |
| Multi-site | `centerSites` + `alternatives` offset bands (2/3 disc) within `maxTravelKm` | ground `transitPoint` iterated **in the refraction frame**, drawn on map | band testing 1/2/5/10 km |
| ISS transits | yes (TLE, satellite.js, TEME/GMST) | no | — |
| Field calibration | — | **pass log**: mark seen time with Space → median offset; pattern diagnosis (§5 P6) | — |
| PhotoTools+ | — | — | feature claims: session planning, **calibration**, offline PWA, ISS |

## 3. Quantified gaps for Portugal (`verify/refractionImpact.ts`)

### (a) Differential refraction (body full, aircraft share)

`R` = Saemundsson/Meeus via `Astronomy.Refraction('normal', el)`; aircraft share =
`refrShare(dh)`; differential = `R · (1 − share)`:

| true el | R full | diff @3 km plane | diff @10 km plane | timing err @10 km (rising 0.05°/s) | site shift @10 km |
|---|---|---|---|---|---|
| 3° | 0.228° (13.7′) | 0.190° | 0.130° | 2.6 s | (d = 191 km, out of radius) |
| 5° | 0.161° (9.7′) | 0.135° | 0.092° | 1.8 s | 2.1 km (d = 114 km) |
| 10° | 0.090° (5.4′) | 0.075° | 0.051° | 1.0 s | **298 m** (d = 57 km) |
| 20° | 0.046° (2.7′) | 0.038° | 0.026° | 0.5 s | 39 m (d = 27 km) |
| 30° | 0.029° (1.7′) | 0.024° | 0.017° | 0.3 s | 12 m (d = 17 km) |

Both errors push the aircraft **too high relative to the body** in Transitos' current
airless model → rising-pass transits fire **early**. plane-transit measured exactly this
in the field: airless modelling made the on-disc tone end **3–5 s before** the real
crossing with the Moon at 4–5°; correcting it moved planes 0.24–0.47° (up to 1.9 disc
radii) at el 3.1°.

### (b) Geoid / datum mixing (EGM96 undulation N around Portugal)

| site | N (m) |
|---|---|
| Lisboa | **53.0** |
| Porto | 55.5 |
| Faro | 47.4 |
| Madrid | 53.9 |
| Amsterdam (plane-transit's test case) | 43.2 |

Transitos puts the observer's "altitude above sea level" on the ellipsoid and treats
`alt_geom` (GNSS, true ellipsoidal) as-is → an aircraft with `alt_geom` is drawn
`N / range` too high relative to the observer:

| range | Δelevation | timing err (rising 0.05°/s) | (sideways 0.5°/s) |
|---|---|---|---|
| 10 km | **0.303°** | 6.1 s | 0.61 s |
| 20 km | 0.152° | 3.0 s | 0.30 s |
| 30 km | 0.101° | 2.0 s | 0.20 s |

`alt_baro`-only aircraft cancel out (both observer and plane sit on the same wrong
datum), so the error appears exactly on the planes where we prefer `alt_geom` —
i.e. most of them. This is **the largest systematic error currently in Transitos**,
bigger than the formula errors fixed in the audit.

## 4. Where Transitos is already ahead

- **Body pipeline**: <0.0001° vs plane-transit (same library, same result — we match it)
  and vs Transit Chaser's SunCalc 0.08–0.09° (≈800×).
- **Great-circle propagation** (they use a flat-earth local plane — fine for their 90 s
  horizon, wrong for our 600 s horizon; our S13 shows ≤31 m at 15 km).
- **Exact body position per sample** vs their linear az/el rates.
- **Entry/exit precision**: bisection <1 ms vs their 0.02 s walk and Transit Chaser's
  Boosted refinement.
- **Features**: ISS transits, multi-site alternatives + offset bands, route statistics,
  historical sightings — none of which plane-transit has.
- **Uncertainty honesty**: our `errS` (±19 s at 10 min) is the same philosophy as their
  trust tiers; our F2 fix put timing on par with their 0.05 s refinement (we're finer).

## 5. Ranked improvement proposals

### P1 — Geoid/datum consistency (biggest systematic; ≈0.10–0.30°, 0.2–6 s)
**✅ IMPLEMENTADO (2026-12-11)** — `src/lib/geoid.ts` (+ espelho `netlify/functions/_geoid.ts`), aplicado em
`obsEcef`/`obsHeightKm` (`geo.ts`), `_aircraftParse.ts` (baro), `_collector.ts`/`routeStats.ts` (hAbove);
validado pela secção S15 de `verify/transitCheck.ts`.
Vendor a geoid model and bridge MSL ↔ WGS84 ellipsoid exactly as plane-transit does:
- Their `geoid.js` is a **24 KB EGM96 3° grid + bilinear interpolation** (the *grid data*
  is public-domain NGA; their code is MIT — keep attribution). Within 2.7 m for 95 % of
  the globe; a few metres is ~0.01° at 20 km — noise.
- Apply: `obsHeight = home.alt + geoidAt(lat, lon)` (geo.ts / AppContext),
  `alt_baro → + geoidAt(plane)`, `alt_geom` unchanged (`_aircraftParse.ts`).
- README already admits ignoring this ("≈0,09 km de erro no solo a 30°") — the grid
  removes it entirely.

### P2 — Differential atmospheric refraction (≈0.02–0.13°, 0.2–2.6 s at low elevation)
**✅ IMPLEMENTADO (2026-12-11)** — `bodyLiftDeg`/`planeLiftDeg`/`refrShare`/`liftEnu` em `astro.ts` (+ espelho
`_astro.ts`); `bodyTopo` devolve `el` aparente + `elGeo`; `planeOffset`, `sampleAt` (ISS), `centerSites` e
`offsetBand` (param. `deltaRad`) trabalham no frame aparente; validado por S1/S2/S7–S9/S15.
- Body: `el_apparent = el_geo + Astronomy.Refraction('normal', el_geo)` in `bodyTopo`
  (`src/lib/astro.ts` + `netlify/functions/_astro.ts`).
- Aircraft: `el_apparent = el_geo + Refraction('normal', el_geo) · refrShare(dh)` in
  `planeAt` (`src/lib/aircraft.ts`), with `refrShare(dh) = 1 − e^−x − (1 − e^−x(1+x))/x`,
  `x = dh/8000` (dh = plane height above observer, metres).
- Azimuth is unaffected. Same-direction error as P1 (planes drawn too high → early
  crossings); fixing both together matches plane-transit's field-tested behaviour.
- Note: `REPORT.md`'s earlier claim that "differential refraction is tiny, both shift
  together" was **wrong** and has been corrected.

### P3 — Turn following + maneuvering flag
**✅ IMPLEMENTADO (2026-12-11)** — `turnRate()`/`TURN`/arco em `planeAt` (`aircraft.ts`); histórico por
avião em `AircraftContext.ingest` (fixes ≤12 s p/ curva, mudanças rumo/vr p/ manobra); `Plane.turn`/
`Plane.maneuvering`; crescimento 25 m/s no `errorModel`; ⚠ na UI. Validado por S16.
- Keep a short track history per aircraft (last ~12 s); if the last reports show a
  consistent turn (rate ≥0.3°/s, swing ≥2°), propagate along an arc for 12 s, then
  straight (plane-transit's `turnRate`/hold model).
- Flag maneuvering planes (track change >4° or vr jump >3 m/s between reports) and raise
  the uncertainty growth (25 m/s vs 3 m/s) with a ⚠ in the list — straight-line
  `errorModel` currently hides this.
- Highest practical value near airports, where vectoring aircraft produce the closest
  (and most often missed) transits.

### P4 — Feed-latency hygiene (their measured largest real-world error source)
**✅ IMPLEMENTADO (2026-12-11)** — `AircraftContext.ingest`: posTime mais antigo para o mesmo fix; desvio
relógio feed↔nós via mínimo de 10 min de (`agora − feed.now`), clamp −0,3…5 s; gate por avião
`FIX_AGE_MAX_S = 60` em `predict` (o avião continua visível, a previsão não). O parse já usa o `now`
do feed (imune à latência de chegada). Validado por S16(c).
- **Same-fix jitter**: when a poll re-reports an unchanged position, keep the *earliest*
  `posTime` (latency only makes a fix look newer; jitter is up to ±1 s ≈ ±250 m).
- **Snapshot age**: aggregators serve a snapshot rebuilt every ~2 s; `seen_pos` counts
  from *their* `now`. If a feed exposes `now`, add its age to `posTime` (they measured
  0.5–2 s of silent along-track error without this; with it, median correction 5 m).
- **STALE_MS 180 s → 30–60 s** for showing predictions (they drop >30 s); a 3-minute-old
  fix extrapolated at 250 m/s is 45 km of fiction. Keep showing the plane, but stop
  predicting (or mark untrusted).

### P5 — Uncertainty parameterisation + trust tiers
**✅ IMPLEMENTADO (2026-12-11)** — `errorModel(dt, v, range, age, maneuvering)` = `atan2(60 + gs·0,3 +
growth·(idade+dt), range)`; `PlanePrediction.trust` (<6 s alta / <15 s média / senão baixa) apresentado
na lista e no detalhe; banda "perto" = `sep ≤ r + errDeg` por amostra (margem fixa de 2° saiu da
classificação — `marginDegrees` fica só como anel visual "Orla do disco"). Validado por S12/S16(d).
- Replace `errKm = 0.15 + 0.03·dist` with an angular model closer to theirs:
  `errDeg = atan2(60 + gs·0.3 + growth·(age + dt), range)`, growth 3 m/s straight /
  25 m/s maneuvering (P3 flag).
- Trust tiers from fix age alone: **<6 s high, <15 s med, else low** — cheap, honest,
  displayable next to `errS`.
- Make the "near/alternative" band uncertainty-aware: `sep ≤ r + delta` instead of the
  fixed `marginDegrees = 2` (their `near` class), while keeping `transit` = nominal only
  (we already do this correctly).

### P6 — Field-calibration pass log (product feature, validates P1–P5)
plane-transit's pass log: each scheduled alarm/commit is logged; the user presses a key
the moment they *see* the crossing; after ≥3 passes the app reports median offset +
scatter, and the **pattern identifies the systematic**:
- constant offset → feed timing bias (latency);
- offset ∝ `up/(up²+side²)`, sign follows `up` → **vertical error** (heights, geoid,
  refraction — P1/P2);
- offset ∝ `side/(up²+side²)` → observer lat/lon error (~1 s per 200 m across the line).
This is the fastest way to confirm the fixes against reality (and against PhotoTools+).

### P7 — Minor
- Sun radius 696 000 → **695 700 km** (IAU nominal; Δ ≈0.0001° — cosmetic).
- Draw/use only dead-reckoned positions (never the raw fix) — verify UI always reads
  `predict()` output (it does today; keep it that way).

## 6. Empirical A/B against PhotoTools+ (recommended)

Since PhotoTools+ internals are inaccessible, the honest comparison is **output-level**:
pick one upcoming transit visible from your coordinates, run both apps for the same pass,
and compare entry/exit/closest times. With P1+P2 applied, Transitos' remaining error is
dominated by ADS-B latency (±`errS`), so any *constant* offset between the two apps
points at a datum/refraction modelling difference on their side — and the P6 pass-log
patterns tell you which one it is. If you have a PhotoTools+ account, its
"calibration" feature and a screenshot of its transit settings would also allow a
feature-level audit of what it claims to correct for.

## Files

- `verify/refractionImpact.ts` — the quantification script (§3): `npx tsx verify/refractionImpact.ts`.
- `verify/REPORT.md` — internal audit (formula chain, before/after results); refraction
  observation corrected after this comparison.
- References cloned at `/tmp/plane-transit` (may need re-cloning: `git clone --depth 1
  https://github.com/Deliaz/plane-transit.git /tmp/plane-transit`).
