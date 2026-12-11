# Audit — the exact moment an airplane crosses the solar/lunar disc

Scope: every formula in the chain that turns ADS-B data + ephemerides into the instant an
aircraft enters/exits the Sun's or Moon's disc **at the observer's coordinates**
(default 38.7223° N, 9.1393° W — change `HOME` in the script to re-run elsewhere).

Run: `npx tsx verify/transitCheck.ts`
Outputs: `verify/results-before.txt` (original code) → `verify/results-after.txt` (fixed code).

## The chain that was audited

| # | Step | Where | Formula |
|---|------|-------|---------|
| 1 | ADS-B parsing (units) | `netlify/functions/_aircraftParse.ts` | ft→m ×0.3048, kt→m/s ×0.514444, ft/min→m/s ÷60, `posTime = now − seen_pos` |
| 2 | Plane propagation | `src/lib/aircraft.ts` `planeAt` | spherical great-circle `destination(lat,lon,track,speed·Δt)` + linear altitude `alt + vrate·Δt` |
| 3 | Body position (ECEF) | `src/lib/astro.ts` `bodyEcefKm` | astronomy-engine `GeoVector(aberration)` → `Rotation_EQJ_EQD` → rotate by Earth's rotation angle |
| 4 | Topocentric az/el + disc radius | `bodyTopo` | ENU from observer (with altitude) → `atan2`, radius `asin(R/range)` |
| 5 | Angular separation | `geo.ts` `skyOffset` | tangent-plane `(x,y)` via `atan2`, `sep` = `atan2(|o×b|, o·b)` |
| 6 | Exact transit search | `aircraft.ts` `predict` | coarse scan 1 s → fine scan 50 ms → entry/exit where `sep ≤ r` |
| 7 | Alternative sites | `centerSites` + `rayEarth` | backward ray plane→body→ground (ellipsoid at observer altitude) |
| 8 | Offset band / crossing duration | `offset.ts` `offsetBand` | rays tilted `frac·r` from the LOS; `discEdgeS = 2r√(1−frac²)/ω` |
| 9 | Pre-filter (collector, stats) | `_collector.ts`, `routeStats.ts` | flat-earth `d = (H−h)/tan(el)` — filter only, not timing |

## Method — independent references

- **Topocentric sky position**: astronomy-engine's own `Equator(ofdate, aberration) + Horizon`
  (completely separate code path from the app's ECEF pipeline).
- **Geodesy**: `geographiclib` (Karney's algorithm) as the WGS84 geodesic truth.
- **Transit instants**: synthetic aircraft placed exactly on the LOS, then an independent
  1 ms grid + bisection on `sep(t) = r`.

## Results — what checked out (after fixes)

| Check | Result |
|---|---|
| S1 body az/el vs astronomy-engine | max deviation **0.0000°** (was 0.0021° — see fix 1) |
| S3 disc radius `asin(R/range)` | Sun 0.5247° (aphelion), Moon 0.5152° — Δ 0.0″ vs reference |
| S4 5-min interpolation of body vector | 0.065 km → **0.005″** (negligible) |
| S5 `skyOffset.sep` vs direct dot-product | 1e-12° (exact) |
| S6 geodetic↔ECEF round-trips, `rayEarth` | exact to 1e-14° / mm |
| S7 `predict` entry/centre/exit vs 1 ms reference | **Δ 0.0 ms** on all three (was up to 50 ms) |
| S8 alternative sites see plane at disc centre | sep = 0.00000° for all 4 sites |
| S9 offset-band sites | `sep = frac·r` to 1e-5°, below/above signs correct |
| S10 `discEdgeS` vs real crossing duration | Δ 6.5 ms (1.3 %) |
| S13 `destination` (sphere) vs true geodesic | 31 m @15 km, 68 m @30 km, ≈310 m @150 km (0.15–0.24 %) — inside the app's own error model |
| S14 body below horizon → `predict` returns null | OK |

## Issues found and fixed

### 1. Earth-rotation frame: GMST instead of GAST (real, systematic) — FIXED

`bodyEcefKm` rotates the body vector (which lives in the **true equator/equinox of date**
frame, `Rotation_EQJ_EQD`) into Earth-fixed coordinates using **GMST** (`satellite.gstime`).
That combination omits the equation of equinoxes: |GAST − GMST| up to **0.0031°** (±17″).

- Measured effect before the fix: body direction off by **0.001–0.002°** (up to 0.006° in raw
  azimuth at low elevation) — ≈ 10–30 ms of transit-timing error, plus a small systematic
  pointing bias for the alternative sites.
- Fix: use `Astronomy.SiderealTime(date)` (**GAST**, astronomy-engine) in
  `src/lib/astro.ts` and `netlify/functions/_astro.ts`.
- After the fix the app's `bodyTopo` agrees with astronomy-engine's independent topocentric
  computation to **< 0.0001°** over 28 sampled epochs × 2 bodies × 2 sites.

### 2. Entry/exit quantised to the 50 ms scan grid — FIXED

`predict` located entry/exit by scanning a 50 ms grid: entry always landed *inside* the disc
(up to 50 ms late), exit *outside* (up to 50 ms early), so `inDiscS` was underestimated by
up to ~100 ms (measured: −64 ms on a 0.86 s solar crossing ≈ 7 %).

- Fix in `src/lib/aircraft.ts`:
  - closest approach refined by parabolic interpolation of the three samples around the
    minimum (sub-ms);
  - entry/exit refined by bisection on `sep(t) = r` between the bracketing grid samples
    (12 iterations → ≈0.01 ms).
- After the fix, entry/centre/exit/duration match the independent 1 ms + bisection
  reference to **0.0 ms** (limited by the reference itself).

### 3. Documentation only — README's altitude-displacement numbers don't reproduce

README claims the exact ground-point displacement from observer altitude is ≈ **+1.4 %**
relative to `Δ ≈ h/tan(el)`. Re-running that exact scenario with the app's own `rayEarth`
(WGS84 ellipsoid) gives **−0.14 … −0.21 %** (e.g. h = 1000 m, el = 30°: 1.7290 km exact vs
1.7321 km flat). The formula is actually *more* accurate than the README states (and the
error has the opposite sign). The code itself is fine — it computes the point with `rayEarth`,
not with the flat formula. No code change; README numbers should be corrected if revisited.

## Observations (no change made)

- **`predict` does not apply `minElevationDegrees`** — the live radar will happily predict a
  transit at el = 2°, while the collector and the ISS search both filter at the configured
  minimum. Possibly intended (geometry vs visibility), worth a product decision.
- **`skyOffset` degenerates at exact zenith** (`x,y = NaN`). Unreachable in Lisbon (max lunar
  declination ±28.6° < 38.7°), only relevant for observers at latitudes ≤ 28.6°.
- **ISS vs body frames**: `iss.ts` keeps `gstime` (GMST) for TEME→ECEF (the satellite.js
  convention). The residual ≈0.005° body/ISS frame mismatch moves ISS transit instants by
  ≈5 ms — negligible next to TLE accuracy.
- **Refraction is not modelled — and the "it cancels" assumption was wrong.**
  The body's light crosses the whole atmosphere (full refraction: ~9.7′ at 5°, ~5.4′ at
  10°, ~1.7′ at 30°), while an aircraft's light only crosses the air *below* it
  (~17 % of the full lift at 3 km, ~43 % at 10 km). The differential is therefore
  R(el)·(1−share): **0.13° at 10° el / 10 km, 0.09° at 5°, still 0.017° at 30°** —
  not arcseconds. A field-tested reference (Deliaz/plane-transit, MIT) measured exactly
  this: ignoring it made the tone end 3–5 s early on a slow pass with the Moon at 4–5°.
  See `verify/COMPARE.md` for the full comparison and the proposed fix.
- **Collector/stats pre-filter** (`d = (H−h)/tan(el)`, flat earth) overestimates the true
  alignment distance by 0.18 % (el 60°) to 2.6 % (el 10°) → ±1–2 km fuzz on the 50 km
  candidate radius. Filter only; timing uses the exact ECEF path. Already documented in README.

## What actually limits the "exact moment" in practice

The formulas are now exact to <1 ms given perfect inputs. The real error budget is data:

| Source | Effect on timing (typical) |
|---|---|
| Formula/scan error (after fixes) | **< 1 ms** |
| Body ephemeris + interpolation | < 10 ms |
| Differential refraction (not modelled) | ≈0.2–1.8 s at el 5–20°, growing at low elevation (`COMPARE.md` P2 — **implemented 2026-12**) |
| Geoid datum mixing alt_geom/MSL (not modelled) | ≈0.2–6 s depending on range/geometry (`COMPARE.md` P1 — **implemented 2026-12**) |
| Spherical propagation model vs WGS84 geodesic | ≈0.1–0.4 s (inside error model) |
| ADS-B position staleness (0–45 s) + turns — `errorModel` | **±0.3 s (fresh) → ±3 s (60 s old) → ±19 s (10 min ahead)** |

So: trust the displayed entry time to sub-second when the data is fresh; the ± seconds shown
(`errS`) — driven by ADS-B latency, not by the maths — remain the honest uncertainty.

## Files changed

- `src/lib/astro.ts`, `netlify/functions/_astro.ts` — GAST instead of GMST.
- `src/lib/aircraft.ts` — sub-grid refinement of closest/entry/exit.
- `verify/transitCheck.ts` (+ `results-before.txt`, `results-after.txt`) — the audit script.
- `package.json` — dev deps `tsx` (runner) and `geographiclib` (geodesy reference).
