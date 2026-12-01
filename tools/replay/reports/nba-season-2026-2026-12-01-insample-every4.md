# NBA season replay: 2025-26 (2026-12-01-insample-every4)

Engine `nba-v6.4-2026-11-30`, script `nba-season-replay-1.0`, commit `c8cd0794040b7e0f9441402c14305361697dda11+uncommitted`. 42 game dates, 2025-10-21 to 2026-04-10 (every 4th date). Inputs built only from games before each date.

Limitations (no archive exists for these): no depth chart: isStarter null, spot starters off; no injury report: evaluated players all played (conditional on playing); doubtful workload factor never applied; starters out tonight from box-score absences (includes late scratches).

Projection rows: one per player-game-stat. Bias = actual − projected (game-clustered SE). Coverage = share of actuals inside the engine's own 10th-90th percentile interval, against the share the engine's own distribution puts there (counts are discrete, so that is above 80%). Observed below expected = the engine's spread is too narrow; above = too wide.
Probability rows: P(over) from the production engine at the real board line(s) when he had props that night, else at a synthetic line (floor(projection) + 0.5). Gap = hit rate − mean P(over).

## all who played

Minutes: 6,554 player-games, bias +0.20 ± 0.11 min, actual / projected 1.009, MAE 4.88.

| Stat | Rows | Projected | Actual | Bias | Act / proj | MAE | Coverage (expected) | P rows | Mean P(over) | Hit | Gap | Log-loss | Brier |
|---|---:|---:|---:|---|---:|---:|---:|---:|---:|---:|---|---:|---:|
| Points | 6,554 | 10.61 | 10.76 | +0.14 ± 0.07 | 1.014 | 4.50 | 85.6% (85.3%) | 6,554 | 46.7% | 46.5% | -0.1 ± 0.6 | 0.6896 | 0.2482 |
| Rebounds | 6,554 | 4.02 | 4.09 | +0.07 ± 0.03 | 1.018 | 1.89 | 87.2% (88.6%) | 6,554 | 44.0% | 45.8% | +1.9 ± 0.6 | 0.6852 | 0.2460 |
| Assists | 6,554 | 2.52 | 2.49 | -0.04 ± 0.02 | 0.986 | 1.33 | 90.8% (91.0%) | 6,554 | 43.1% | 42.0% | -1.1 ± 0.6 | 0.6692 | 0.2383 |
| Three-Pointers Made | 6,554 | 1.23 | 1.25 | +0.03 ± 0.02 | 1.022 | 0.90 | 93.1% (93.5%) | 6,554 | 37.2% | 37.5% | +0.3 ± 0.6 | 0.6071 | 0.2136 |
| Steals | 6,554 | 0.70 | 0.78 | +0.08 ± 0.01 | 1.108 | 0.71 | 93.3% (94.8%) | 6,554 | 39.4% | 42.8% | +3.5 ± 0.6 | 0.6535 | 0.2310 |
| Blocks | 6,554 | 0.41 | 0.46 | +0.05 ± 0.01 | 1.122 | 0.49 | 94.0% (95.4%) | 6,554 | 26.5% | 29.2% | +2.7 ± 0.6 | 0.5552 | 0.1863 |
| Turnovers | 6,554 | 1.29 | 1.27 | -0.02 ± 0.02 | 0.986 | 0.90 | 93.0% (93.6%) | 6,554 | 42.5% | 41.7% | -0.7 ± 0.6 | 0.6590 | 0.2333 |
| Pts+Reb+Ast | 6,554 | 17.15 | 17.33 | +0.18 ± 0.10 | 1.011 | 5.94 | 82.7% (83.5%) | 6,554 | 46.5% | 47.2% | +0.7 ± 0.6 | 0.6912 | 0.2490 |

## rotation (projected 15+ min)

Minutes: 5,098 player-games, bias +0.05 ± 0.12 min, actual / projected 1.002, MAE 4.77.

| Stat | Rows | Projected | Actual | Bias | Act / proj | MAE | Coverage (expected) | P rows | Mean P(over) | Hit | Gap | Log-loss | Brier |
|---|---:|---:|---:|---|---:|---:|---:|---:|---:|---:|---|---:|---:|
| Points | 5,098 | 12.58 | 12.75 | +0.18 ± 0.09 | 1.014 | 4.91 | 84.7% (83.6%) | 5,098 | 46.5% | 47.9% | +1.4 ± 0.7 | 0.6920 | 0.2494 |
| Rebounds | 5,098 | 4.65 | 4.68 | +0.03 ± 0.04 | 1.007 | 2.01 | 87.2% (87.5%) | 5,098 | 44.7% | 46.1% | +1.4 ± 0.7 | 0.6872 | 0.2470 |
| Assists | 5,098 | 2.98 | 2.94 | -0.04 ± 0.03 | 0.986 | 1.46 | 90.3% (90.2%) | 5,098 | 44.0% | 43.4% | -0.5 ± 0.7 | 0.6756 | 0.2413 |
| Three-Pointers Made | 5,098 | 1.45 | 1.48 | +0.03 ± 0.02 | 1.021 | 0.99 | 92.8% (93.1%) | 5,098 | 39.3% | 39.9% | +0.6 ± 0.6 | 0.6258 | 0.2218 |
| Steals | 5,098 | 0.82 | 0.89 | +0.07 ± 0.01 | 1.090 | 0.77 | 93.3% (94.5%) | 5,098 | 43.8% | 47.2% | +3.4 ± 0.8 | 0.6760 | 0.2415 |
| Blocks | 5,098 | 0.47 | 0.52 | +0.05 ± 0.01 | 1.107 | 0.54 | 94.4% (95.3%) | 5,098 | 29.7% | 32.5% | +2.8 ± 0.7 | 0.5877 | 0.2007 |
| Turnovers | 5,098 | 1.52 | 1.49 | -0.03 ± 0.02 | 0.979 | 0.98 | 92.9% (93.2%) | 5,098 | 44.4% | 43.6% | -0.8 ± 0.7 | 0.6656 | 0.2365 |
| Pts+Reb+Ast | 5,098 | 20.21 | 20.37 | +0.17 ± 0.12 | 1.008 | 6.36 | 83.3% (82.4%) | 5,098 | 46.5% | 48.7% | +2.2 ± 0.7 | 0.6938 | 0.2503 |

## board-like (had props that night)

Minutes: 0 player-games, bias +0.00 ± NaN min, actual / projected NaN, MAE 0.00.

| Stat | Rows | Projected | Actual | Bias | Act / proj | MAE | Coverage (expected) | P rows | Mean P(over) | Hit | Gap | Log-loss | Brier |
|---|---:|---:|---:|---|---:|---:|---:|---:|---:|---:|---|---:|---:|

