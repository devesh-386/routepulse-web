# RoutePulse gap register

Last reviewed: 11 December 2026. This register lists every known gap with its status, and which paper from the literature review (Drive doc "RoutePulse - Related Research Papers and Extraction Notes") it draws on. Statuses:

- **Fixed:** done on branch `gap-fixes-2026-12`, with tests.
- **Partly fixed:** some of the gap is done; the rest is described.
- **Open:** still to do, with a note on what it needs.
- **Decision:** needs a choice from Devesh before anything changes.

## A. Research validity (what a reviewer will ask first)

| # | Gap | Status | What was done, or what it needs |
|---|---|---|---|
| A1 | All data is synthetic; nothing has been checked against real Chennai flooding. | Open | It needs real observations: Greater Chennai Corporation subway-closure lists, traffic-police alerts, Waze or social-media flood reports, or the SRM survey. The dataset pipeline then needs a replay of one real event (e.g. Cyclone Michaung, Dec 2023), scored with AUC, precision and recall, as Yuan 2023 [4] and Farahmand 2023 [5] do. This can't be done from the web repo alone. |
| A2 | The simulation floods the wrong part of the city compared with a real survey. | Open (new finding) | `scripts/zone-check.ts` shows the cyclone scenario (SC04) closes 0.21 % of street-length-steps in North Chennai, against 1.00 % in Central and 0.93 % in South. The SRM survey (Deepthi 2026 [10]) found knee-deep flooding reported by 48.5 % of North, 8 % of Central and 3 % of South respondents. The low-lying proxy averages 49 (North), 86 (Central) and 68 (South). This needs fixing in `routepulse-dataset`, by reweighting the proxy or adding elevation, before the paper claims realism. The bands are rough latitude cuts, not the GCC zones. |
| A3 | No elevation data; "low-lying" is a distance proxy. | Open | It needs a DEM (SRTM 30 m or CartoDEM) in `build_street_sim.py`. Yuan 2023 [4] found terrain features the strongest non-rain predictor. |
| A4 | The +3 h estimate is only checked against its own simulation, and only with the Brier score. | Partly fixed | Routing quality now has its own evaluation (`scripts/eval-routing.ts`). The forecast still needs precision and recall reported alongside Brier, and checking on real data (see A1). |
| A5 | Routing judged every street at departure time. | **Fixed** | Arrival-time routing with sticky closure (Tran 2026 [6]) is in `route()`, used by all three modes and by the "when does it reopen" search. `arrivalViolations()` measures the old failure, and a test proves that time-aware routes never enter a street closed on arrival. Over 14,818 simulated trips (SC02 and SC04, any vehicle and car), departure-only routing entered a closed street on 0.12–1.75 % of trips and time-aware routing on 0 %. The cost was a median of 1.4–4.2 min on the trips it changed (`docs/eval-routing.json`). |
| A6 | Speed in shallow water was far too optimistic (85 % of free speed at 10 cm). | **Fixed** | The Pregnolato 2017 [1] depth-disruption curve (`depthSpeedFactor`) gives 47 % at 10 cm and 14 % at 20 cm. It has tests. |
| A7 | Vehicle depth limits had no cited source. | **Fixed** | `docs/vehicle-limits.md` and the code comment cite Pregnolato 2017 [1] and Tran 2026 [6], and explain why RoutePulse is stricter. |
| A8 | No network-level indicator of city-wide breakdown. | **Fixed** | `networkHealth()` (after Wang 2019 [2]) appears as a "CONNECTED NETWORK" KPI in the control room, compared against its dry value. It has a test. |
| A9 | The explanation checker had no standard research measures. | Open | Report the rejection rate and a hallucinated-entity ratio, using the intrinsic and extrinsic hallucination taxonomy (Ji 2023 [12]). Needs a run against a real free provider (see B4). |
| A10 | The closest competitor paper hasn't been read. | Open | IEEE ICSSIT 2026, "GIS and ML ... evacuation routing in Chennai". It is paywalled; get it through SRM's IEEE access. |

## B. Product and engineering

| # | Gap | Status | What was done, or what it needs |
|---|---|---|---|
| B1 | About 28 % of streets (all minor lanes) were islands that routing couldn't reach. Zoom-14 tiles dropped T-junction vertices. | **Fixed** | `buildGraph` splices each dead end onto the street line it touches (within 1.5 m, on the same level). 27,740 junctions are restored, and streets outside the main network fall from **27.7 % to 1.6 %**. Routes record the exact stretches driven (`Route.parts`), and the maps draw part-streets correctly. Graph build takes about 0.3 s in Node. The proper fix is still to split T-junctions in `build_streets.py`. |
| B2 | **The evidence-checked AI explanation, the paper's main novelty, can't be reached from any page.** The corridor dashboard and `ExplainPanel` were removed in commit 70b8179 (29 Oct 2026). `/api/explain` still works, but nothing calls it, and the street modes use plain templates that the validator never checks. | **Decision** | Either restore the corridor dashboard at `/corridors`, or build street-level evidence packs so Simple and Max explanations go through the validator and the LLM. The second fits the current product better, but it is a larger job. |
| B3 | The vulnerability ranking (`train.py`) was put off. | Open | It lives in `routepulse-dataset`, which is not on GitHub, so it can't be reached from here. |
| B4 | The LLM path has never run against a real provider. | Open | It needs a free key (Groq or Gemini) in `.env.local`. The 18 stub tests pass. |
| B5 | GPS has only been tested with simulated positions. | Open | It needs a test on a real phone over https (a Vercel preview works). |
| B6 | Max mode and the control room only offer 13 preset places. | Open | Simple mode already has street search and Nominatim. Reuse its From/To search component in Max. |
| B7 | The Google live-traffic layer is inactive. | Open (your choice) | It needs `NEXT_PUBLIC_GOOGLE_MAPS_KEY`, which requires billing. You chose to skip it on 28 Oct. |
| B8 | The UI said "Tamil Nadu", but the data covers only Chennai. | **Fixed** | The Max header and page description now say Chennai. |
| B9 | The README was out of date: a `/corridors` page that no longer exists, "dark mode only", "no geocoder", and the CARTO key. | **Fixed** | The README is rewritten, and `.env.example` no longer mentions CARTO. |
| B10 | Next.js 16.4.3 prints a security advisory on `next dev`. | Open | Upgrade Next.js on its own branch, then rerun `npm run check` and `verify:ui`. |
| B11 | No precaution option (avoiding water deeper than half the vehicle's limit). | Open | Tran 2026 [6] found it works for 94.1 % of trips. It could be a fourth route kind. |
| B12 | The A* search could be faster still. | **Fixed (partly)** | A* with an admissible straight-line bound returns the same routes as Dijkstra (tested on 624 queries). The median query time fell from 15.0 ms to 5.9 ms. The p95 is unchanged (≈ 41 ms), because searches with no route still explore the whole network. |

## C. Paperwork

| # | Gap | Status |
|---|---|---|
| C1 | No literature review | **Fixed.** 15 papers, categorised, with extraction tables (Google Doc in Drive) |
| C2 | No final PPT found in Drive, the repo or artifacts | Not checked: laptop folders weren't reachable. Devesh says it exists. |
| C3 | No paper-ready evaluation numbers | **Partly fixed.** `docs/eval-routing.json` (routing) and `scripts/zone-check.ts` (spatial plausibility). Real-data validation is still to do (A1). |
