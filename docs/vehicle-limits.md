# Vehicle depth limits and the water-speed curve

RoutePulse closes a street to a vehicle when the simulated standing water reaches the vehicle's limit. Below that limit, the street stays open but slows down with depth. Both rules are **policy settings for a synthetic simulation**. They are not safety standards, and the app must never present them as advice.

## Limits (`VEHICLES` in `src/lib/streets.ts`)

| Vehicle | Limit | Why this value | Sources |
|---|---|---|---|
| Car | 20 cm | Typical cars start to float at about 30 cm, and water reaches the air intake at about 15 cm. 20 cm is two-thirds of the float depth, which leaves a safety margin. Tran et al. use 30 cm, so RoutePulse is deliberately stricter. | Pregnolato et al. 2017, Table 2; Tran et al. 2026 |
| Motorcycle or scooter | 12 cm | Two-wheelers carry their exhaust and air intake low and become unstable sooner. 12 cm stays below the ~15 cm intake level. Tran et al. use 20 cm for motorbikes. | Pregnolato et al. 2017; Tran et al. 2026 |
| Bus (generic) | 30 cm, main roads only | The height of a high-floor vehicle. It matches the depth at which cars float, so a bus is never sent where cars cannot go. Tran et al. use 35 cm for trucks. | Tran et al. 2026 |

These values can be changed. If you change one, update this table and the comment above `VEHICLES`.

## Speed in standing water (`depthSpeedFactor`)

The depth-disruption function of Pregnolato et al. (2017) is fitted to video analysis plus experimental and safety-literature data, with R² = 0.95:

`v(w) = 0.0009 w² − 0.5529 w + 86.9448` (v in km/h, w = depth in mm)

RoutePulse uses it as a ratio, `v(w) / v(0)`. That ratio scales each road class's own free-flow speed. Depth is capped at 300 mm, where the curve bottoms out at about 2.4 %. Vehicle limits close a street before that depth anyway.

| Depth | New factor (curve) | Old factor `max(0.22, 1 − 0.015·cm)` |
|---|---|---|
| 5 cm | 71 % | 92 % |
| 10 cm | 47 % | 85 % |
| 15 cm | 28 % | 78 % |
| 20 cm | 14 % | 70 % |
| 30 cm | 2 % | 55 % |

The old rule badly underestimated delays in shallow water.

## References

- Pregnolato, M., Ford, A., Wilkinson, S. M., Dawson, R. J. (2017). The impact of flooding on road transport: A depth-disruption function. *Transportation Research Part D* 55, 67–81. https://doi.org/10.1016/j.trd.2017.06.020
- Tran et al. (2026). Time-Aware Urban Flood Routing with Sticky Edge Closure on Forecast Depth: A Hanoi Case Study. arXiv:2611.02479 (preprint).
