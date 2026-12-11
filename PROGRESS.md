# RoutePulse web — progress

Plan: `C:\Users\dev\.claude\plans\giggly-weaving-kahan.md`

| Step | Status | Evidence |
|---|---|---|
| P0 bundle + data contract | done | `build_bundle.py` → 27 files, 3.80 MB raw / 0.51 MB gzipped. `verify_bundle.py`: manifest length+sha256+shape OK, 1,000 random cells × 5 scenarios decode exactly, rain raster exact, 50 route assessments × 5 exact, forecast AUC ≥ 0.9995, story switch verified (SC03 OD016 h195). `check_dataset.py` still passes. |
| P1 map + scrubber | done | `scripts/verify-ui.mjs` (headless Edge): 300 segment colours, 200 rain cells and the forecast/no-forecast layer match the bundle across all 5 scenarios; closed-count readout = 46 at SC04 peak; arrow keys, Play and slider tap work; no console errors; no horizontal scroll and visible map at 1440 and 375 px, light + dark. Map works with no basemap (Carto tiles are unreachable from this machine) via a local style. P5 polish: Chennai label clips at 375 px. |
| P2 route cards | done | 50 random (scenario, hour, OD) cases: every card's status, ETA, delay, risk, band, closed count and recommended flag equal `route_assessments.csv` (read from the dataset, not the bundle); reason names the flagged route; keyboard focus highlights the route. |
| P3 template explanations + validator | done | `src/lib/explain/`: evidence pack (ids, values, units, kinds) built server-side from the bundle; validator checks citations, entities/times, number↔value↔unit↔entity, causes, overclaims. vitest: templates validate for all 33,600 (scenario × 3-h step × OD × audience); 17 adversarial cases rejected (wrong unit, missing unit, mismatched hour, right number on the wrong route, foreign route, unknown segment, other scenario, unsupported cause, cause without evidence, uncited, invented number, arithmetic, uncited source, overclaim, unknown id, one bad sentence fails the answer). API rejects bad input and client-supplied context (400). UI: validated badge, kind chips, evidence per sentence, stale marker — checked headless for all 3 audiences. |
| P4 free LLM provider | done | `src/lib/explain/llm.ts`: one OpenAI-compatible call (Groq / Gemini / OpenRouter / Ollama) via `LLM_BASE_URL`, `LLM_MODEL`, `LLM_API_KEY`; JSON sentences with evidence ids → P3 validator. vitest against a local stub provider (12 tests): grounded answer shown as AI; invented number, unsupported cause, malformed output, 429, HTTP 500, timeout (aborted at 0.4 s in test, 8 s live) and unreachable all fall back to the validated template with the reason shown; per-IP rate limiter (best effort, per instance). Not yet tested against a real provider: needs your free key (see `.env.example`). |
| P5 lenses + story + polish | done | Lenses: commuter Go/No-go (checked at the story switch and an all-blocked hour), bus-operator tallies equal `bus_trips.csv`, planner SC04 stats equal the README (46 peak, 7.28 %), vulnerability rows highlight on the map. Story: 4 steps computed from `story.json` + data, each sets SC03/OD016/hour correctly, last step auto-produces a validated explanation. Contrast ≥ 3.66:1 (light) / 4.82:1 (dark) for all road colours; reduced-motion playback works; 375 px + desktop, light + dark, no horizontal scroll. `npm run build` clean, 31 unit tests, all UI checks pass. |
| P6 deploy | gated on your Vercel login + yes | |

## Street-level redesign (2026-10-26)

`/` is now the Chennai street view (mockup layout); the state-wide dashboard moved to `/corridors`, unchanged.

| Piece | Evidence |
|---|---|
| Streets | `build_streets.py`: 80,905 OSM segments (7,402 km, 46 underpasses, 899 bridges) from OpenFreeMap z14 tiles; distance to major rivers/canals, drains, coast. |
| Street physics | `build_street_sim.py`: coefficients tuned to stated targets (cyclone peak 17 % of streets closed, cloudburst 4 %, baseline 0); corridor coefficients would have closed 72 %. |
| +3 h estimate | Physics + known forecast error, no training. Against the simulation: warns of 78.7 % of new closures in SC04 (Brier 0.006 vs 0.022 persistence), 71.7 % in SC02 (0.0145 vs 0.0157). Beat logistic and boosted-tree alternatives on held-out storms. |
| Delivery | Pre-cut vector tiles (162 files) + sparse per-step state; north Chennai visible in ~2-3 s instead of ~11 s. |
| Routing | Fastest / safer / shortest on the street graph, never through closed streets; 6 unit tests. Known limit: zoom-14 tiles drop some T-junctions, so places snap to the main connected network (72 % of segments, 96 % of major roads). |
| UI checks | 300 streets' map colours equal the decoded data; real click selects the clicked street; cut-route notice at the peak; no console errors; 375 px OK. |
| Awwwards pack | Surveyed: sliders are image carousels, hovers are text/team/WebGL effects, SVG #1 is a page-transition overlay. Nothing fits a map dashboard, so controls are hand-rolled. |

## Device location + Google Maps hand-off (2026-10-26)

| Piece | Evidence |
|---|---|
| GPS | `src/lib/geo.ts`: `watchPosition` (high accuracy), opt-in button, never on load; position stays in the browser. Simulated-GPS checks: tracking ±12 m inside Chennai, street under you opens (4.9 m away), dot + accuracy halo, map follows a move to Adyar. |
| Coverage | Outside the street data (e.g. SRM Kattankulathur, 38 km out) the app says so and offers places instead; denied permission explained. |
| Google Maps | "Navigate this route in Google Maps": `google.com/maps/dir/?api=1` with origin, destination and waypoints sampled along the chosen route (8 on desktop, 3 on phones, Google's URL limits). No key, no cost. Embedding Google's own basemap would need a billed Maps Platform key and can't mix with MapLibre tiles under Google's terms. |

## Control room `/ops` (2026-10-28)

| Piece | Evidence |
|---|---|
| Console | `src/components/ops/`: operations-console layout over the same street simulation. Condition level 1–5 from share of streets closed; KPI strip (closed, very-high +3 h, deep water, city rain, closure peak, risk mix); threat board (riskiest named roads, grouped by name); 13 sector tiles (1.5 km around each place); target telemetry; route options; event log built from closures/reopenings between consecutive 3-h steps. Hotkeys: Space, ←/→ (±3 h), Esc. |
| Labelling | Hazard banner "simulated exercise · synthetic data" on every screen, plus footer. |
| Checks | Headless Edge: threat click retargets (76919 → 77696), → advances 201 → 204, no console errors, no horizontal scroll at 1600 px and 375 px. `verify-ui.mjs` all pass (its street-click check is layout-sensitive and failed once in 4 runs, unrelated to this change). tsc + eslint clean, 37 unit tests. |
| Animmaster | Pack drive (E:) not mounted; motion is hand-rolled and minimal (status pulses, panel fade-in), off under prefers-reduced-motion. |

## P0 trust fixes from the brutal review (2026-10-28)

| Fix | Evidence |
|---|---|
| Number words | `validate.ts` rejects counting number words ("two closed segments", "twenty-five min", "ten-minute") and arithmetic words (twice, double, half); "one of the routes" still passes. 4 new tests. |
| "Simulated" enforced | Any sentence citing a minutes, % or model-output value must say "simulated"; bare "will"/"won't" now overclaim. 4 new tests; all 33,600 templates still validate. LLM prompt states both rules. |
| Missing ≠ low | `route()` reports `unestimatedKm` instead of counting no-estimate streets as 0 %; route tags show "No estimate" (was "No flood risk"); `/ops` shows "risk: no estimate"; map band filter uses the same default as the colours. New street test. Headless: hour 335 → all three routes "No estimate". |
| Labels | Google Maps hand-off says "Route chosen to avoid simulated flooding, not real conditions"; "No flood risk" → "No simulated risk". |
| Checks | 47 unit tests, tsc, eslint, `verify-ui.mjs` all pass. |
| Deferred | Vulnerability ranking (`train.py`) waits: a training run is active in the dataset, so no dataset file was edited or rebuilt. |

## P1 speed + test stability (2026-10-28)

| Fix | Evidence |
|---|---|
| Reopen search off the render path | Keyed by (scenario, step, journey), cached, run after paint in ≤12 ms slices; bound by `manifest.hours` (was hardcoded 336). Card shows "Looking for when one reopens…" meanwhile. |
| Skip doomed searches | If the fastest search finds no path, safer/shortest are skipped (same closed streets). Applied to `/` and `/ops`. |
| Measured (headless Edge, hour step on `/`) | All-routes-cut: median 396 → 35 ms, worst 1,075 → 403 ms. Normal hour: median 207 → 111 ms. |
| Click tolerance | Minor streets render under 1 px wide; clicks now accept a street within 6 px. This was the cause of the "flaky" street-click check (click points round to whole pixels and missed the hairline). |
| Test gate | `verify-ui.mjs` waits for the actual reopening hour (not just the notice) and clicks only unambiguous on-canvas points. 5/5 consecutive full runs pass. |

## P2 robustness sweep (2026-10-28)

| Fix | Evidence |
|---|---|
| Rate limiter (#4) | `clientKey()` trusts only a platform header (Vercel's x-forwarded-for, or `RATE_LIMIT_IP_HEADER`); elsewhere no per-caller key, so forged headers buy nothing. Global cap 30/min; least-recently-seen eviction instead of `clear()`. 6 new tests (old code fails the eviction one). |
| Body size (#7h) | `/api/explain` rejects bodies over 2 KB with 413 before parsing. Live: 5 KB → 413, bad JSON → 400, valid → 200. |
| `hm()` (#7b) | Rounds first: 119.6 → "2 h 0 min". Test. |
| Tie-break text (#7d) | Says "lower simulated risk score" only when it is lower. Test. |
| Stale GPS (#7a) | Position cleared when location is switched off. |
| Fetch errors (#7f) | Street files check `r.ok` and name the failing file. |
| Story (#7g) | Says "shortest route" only when the route is the shortest. |
| Corridor map (#7e) | Greys the network while the next scenario loads. |
| Checks | 55 unit tests, tsc, eslint, `verify-ui.mjs` all pass. |

## `/ops` fixes from the review (2026-10-28)

| Fix | Evidence |
|---|---|
| Threat ranking | Named roads ranked by km closed, then km at ≥ 40 % risk, then peak risk. At the SC04 peak the board reads 6.5 / 6.3 / 5.4 km closed instead of nine ties at 100 %. Representative segment is the longest among the riskiest, not a 7 m stub. |
| Laptop fit | Compact layout for desktop heights ≤ 1150 px: 1366×768, 1440×900 and 1920×1080 show threats and all 13 sectors with no scrolling (measured). |
| Condition level | Tooltip + footer state the bands (1 ≥ 10 %, 2 ≥ 3 %, 3 ≥ 0.5 %, 4 any closure) and that they are display bands, not an official standard. |
| Hotkeys | Arrows kept working only when nothing was focused; after clicking a threat they were dead. Now only text fields, selects and the slider keep arrows; buttons keep only Space. |
| Tests | `verify-ui.mjs` covers `/ops`: ranking order, peak separation, threat → target, arrow step, 1440×900 fit, "no estimate" on the last step, no console errors, 375 px. All pass. |

## One release gate (2026-10-28)

`npm run check` = tsc → eslint → vitest → `verify-ui.mjs` against a running server (fails if no server); `--dataset` adds the dataset's read-only `verify_bundle.py`. Stops at the first failure.
While model training holds the CPU (100 % load), the 33,600-template test needs > 30 s (timeout now 120 s) and the street map takes 6–9 s to show streets, so the 6 s budget can be raised explicitly with `UI_LOAD_BUDGET_MS`; default stays 6 s. Under load: `UI_LOAD_BUDGET_MS=15000 npm run check` → ALL CHECKS PASSED (6.4 s).

## Keyboard street selection + dataset fixes (2026-10-28)

| Fix | Evidence |
|---|---|
| Street finder (review #21) | `/` right column: search field with all 6,324 street names (picks that road's riskiest segment at this hour), "Next riskiest street" button stepping through streets riskiest-first, polite live region announcing the selection. UI checks: "Anna Salai" typed → Anna Salai shown; Enter on the button → a 100 % street. |
| Dataset repo | `C:\claude\routepulse-dataset` is now git (scripts + docs; data/, ensemble/, models/, osm_cache/, figures/ ignored). |
| Vulnerability ranking (#3) | `build_bundle.py` ranks by `worlds_with_closure_pct`, the value shown. On the current CSV this is strictly descending over 83 segments and lifts a 25.8 % segment from below rank 8 to rank 2. Shipped JSON is fixed at the next bundle rebuild (after training; `public/data` is never hand-edited). |
| Reproducibility (#8) | `--draws` default 10,000 (as shipped); "held-out worlds" label read from metrics; street forecast noise seeded per scenario id; `allow_nan=False` + NaN guard in street outputs. Seed change alters street forecast noise on the next rebuild. |
| Contract (#8) | `verify_bundle.py` checks streets.bin sha256, every scenario's street files, no NaN in street_forecast.json, and ranking order. Today: all pass except ranking (fails at ranks 3, 8, 13, 17, 18 until rebuild). |

## Mode-switch transition + loading curtain (2026-10-28) — built, switched OFF

| Piece | Evidence |
|---|---|
| Source | Picked from the Animmaster pack in `D:\New folder`: Page Transitions/5 (SVG stroke transition) and Hero Animations/5 (curtain preloader). Ported from GSAP to the Web Animations API, so no new dependency. |
| Transition | `src/components/shell/RouteTransition.tsx`: a provider in `layout.tsx` plus `TransitionLink` (uses Link's `onNavigate`), used by the hero and `ModeRail`. Two road strokes, the second on the `RISK_COLOR` gradient, cover the screen → `router.push` → draw off when the pathname changes; 6 s fallback uncovers if navigation fails; skipped under reduced motion. Checked headless: cover → `/max` → curtain → reveal, full-cover frame is opaque. |
| Curtain | `src/components/shell/Curtain.tsx`: wraps the loading screens of `/simple`, `/max` and `/control-room` (ops keeps its boot screen inside it) and lifts with a flattening curved edge when the data is actually ready, never on a timer. |
| State | **Off for now at Devesh's request**: `MOTION_ON = false` in `RouteTransition.tsx`. Off = instant navigation and the plain loading screens, as before. Set it to `true` to turn both back on. tsc, eslint, 59 vitest pass. |

## Detailed basemap, light/dark everywhere, realistic buildings, Google option (2026-10-28)

| Piece | Evidence |
|---|---|
| Basemap | `src/lib/basemap/`: OpenFreeMap "liberty" layers (vendored, MIT) in every mode: water, rivers, parks, land use, road hierarchy, rail, building footprints, road shields, POIs, English + Tamil names. Free, no key. Dark mode repaints the same layers in the app's navy palette. App layers sit under the basemap names; basemap labels that repeat the app's own place names are filtered out. Replaces the CARTO raster (unreachable here). |
| Light/dark | One switch in the mode rail (sun/moon, under the modes), stored in `localStorage` `rp-theme`, OS setting until chosen; an inline script sets `<html data-theme>` before first paint (no flash). Max, Control room and Simple each have both palettes as CSS variables; maps repaint in place (no reload, routes and state kept). Band colours have a darker set for light backgrounds (`bandHex`). |
| Buildings | Five facade tones varied per building, a lighter roof cap, a low south-west sun (`setLight`), vertical gradient; light and dark versions. |
| Google (control room) | `src/lib/basemap/google.ts`: Google Map Tiles API roadmap + live traffic as a raster under the app layers, night style in dark, Google credit line from the viewport API. **Inactive until `NEXT_PUBLIC_GOOGLE_MAPS_KEY` is set** (Map Tiles API + billing; restrict the key to your domains). Not yet tested against a real key. **Skipped for now (Devesh, 2026-10-28): no key, control room stays on the free basemap.** |
| Checks | `scripts/shots.mjs` screenshots every mode × theme (headless Edge, no console errors); live toggle repaints Max to light; `verify-ui.mjs` ALL UI CHECKS PASSED; tsc, eslint, 59 vitest pass. |

## Mode-switch crashes fixed (2026-10-29)

| Piece | Evidence |
|---|---|
| Root cause | `cacheComponents: true` makes Next keep up to 3 visited pages alive but hidden (`<Activity>`): hiding runs effect cleanups (the map is removed), showing re-runs effects (a new map). The map components assumed one map per mount. |
| Fixes | Street colours reset with `setFeatureState`, never `removeFeatureState` (MapLibre 5 throws when a removed feature is set again before a frame). Map effects keyed on the map instance, not a `ready` boolean, so a rebuilt map is recoloured; theme read when the map is built; Drive and the Google layer skip a removed map; Simple's pins and route fit reset with the map. |
| Checks | Headless repro (drive in Max, fast switches, theme flips mid-load) went from "This page couldn't load" to no errors. `verify-ui` gained two checks: leave Max mid-drive + fast switches with theme flips, and back in Max the streets are coloured in the current theme (failed before the fix). ALL UI CHECKS PASSED; tsc, eslint, 59 vitest pass. |
| Follow-ups (done) | verify-ui's contrast check now tests the risk-band colours the map draws (`BANDS` dark, `BAND_LIGHT` light) against the basemap land colour: light min 3.94:1 on #f8f4f0, dark min 5.67:1 on #0b1520. The unused palettes and `src/lib/style.ts` are gone. Each time slider gets its own id (`useId`), and tests find the visible one by `data-testid="hour"`. |

## Gap fixes from the literature review (2026-12-11, branch `gap-fixes-2026-12`)

Every gap and its status is in `docs/gaps.md`. The papers referenced are in the Drive doc "RoutePulse - Related Research Papers and Extraction Notes".

| Piece | Evidence |
|---|---|
| Arrival-time routing | `route(..., timing)`: each street is judged at the 3-hour step when the trip reaches it. It counts as closed if it is shut at any step from departure until the trip leaves it, plus 10 min ("sticky closure", Tran et al. 2026), so the search stays exact. Used by Simple, Max, the control room and the reopen search. `arrivalViolations()` replays a route on the simulated clock. **Departure-only routing sent 0.12–1.75 % of trips into a street that was closed when they got there, and time-aware routing sent 0 %** (`docs/eval-routing.json`, `scripts/eval-routing.ts`). It changed 1.4–4.6 % of trips, which became a median of 1.4–4.2 min longer. These rates are lower than Hanoi's 7.8 % because RoutePulse's state changes every 3 h, not every 15 min. |
| T-junction splice | `buildGraph` joins 27,740 dead ends to the street line they touch (within 1.5 m, never across bridge or tunnel levels). Streets split into 108,645 pieces, and **streets outside the main network fell from 27.7 % to 1.6 %**. `Route.parts` records the exact stretches driven, `routeCoords()` / `routePartsPath()` draw them, and the maps and drive mode use them. The graph builds in about 0.3 s in Node. |
| Speed in water | `depthSpeedFactor()` uses the Pregnolato et al. (2017) curve as a ratio of free speed: 47 % at 10 cm and 14 % at 20 cm (the old rule gave 85 % and 70 %). Vehicle limits now have cited sources in `docs/vehicle-limits.md`. |
| Network health | `networkHealth()` (after Wang et al. 2019) is the share of street length that is open and in the main network. It is a new control room KPI, compared with its dry value (98.4 %). Worst values: SC02 94.2 % (hour 66), SC04 80.3 % (hour 210). |
| A* | Uses a straight-line lower bound (0.9 × crow-flies at the top free speed). It gives the same result as Dijkstra on 624 queries, with a median of 5.9 ms against 15.0 ms. The p95 is unchanged (≈ 42 ms) because searches with no route still explore everything. |
| Zone check | `scripts/zone-check.ts`: SC04 closes 0.21 % of street-length-steps in North Chennai (latitude ≥ 13.10), 1.00 % in Central and 0.93 % in South. The 2023 SRM survey (Deepthi et al. 2026) found the opposite order. **The simulation's spatial pattern needs fixing in `routepulse-dataset`.** |
| Text and docs | The UI and metadata say Chennai, not Tamil Nadu. The README is rewritten for the current modes, `.env.example` no longer mentions CARTO, and the Simple explanation says streets are checked at arrival time. |
| Checks | 67 vitest pass (8 new: speed curve, arrival-time safety, A* = Dijkstra, network health, splice coverage and tiling). `tsc`, `eslint` (0 errors) and `next build` pass. Headless Chromium screenshots of Max, Simple and Control (dark and light, 1440 px and 375 px) show no console errors and no horizontal scroll. `verify:ui` was not run: it needs local Edge and `../routepulse-dataset`. |
| Not done | Real-data validation, elevation, the reachable checked-AI explanation (it was removed with `/corridors` in 70b8179, and needs a decision), a real LLM key, real-phone GPS, Max place search and the Next.js security upgrade. See `docs/gaps.md`. |
