# NBA season replay: 2026-27 (2026-12-01-baseline)

Engine `nba-v6.4-2026-11-30`, script `nba-season-replay-1.0`, commit `c8cd0794040b7e0f9441402c14305361697dda11+uncommitted`. 39 game dates, 2026-10-20 to 2026-11-29. Inputs built only from games before each date.

Limitations (no archive exists for these): no depth chart: isStarter null, spot starters off; no injury report: evaluated players all played (conditional on playing); doubtful workload factor never applied; starters out tonight from box-score absences (includes late scratches).

Projection rows: one per player-game-stat. Bias = actual − projected (game-clustered SE). Coverage = share of actuals inside the engine's own 10th-90th percentile interval, against the share the engine's own distribution puts there (counts are discrete, so that is above 80%). Observed below expected = the engine's spread is too narrow; above = too wide.
Probability rows: P(over) from the production engine at the real board line(s) when he had props that night, else at a synthetic line (floor(projection) + 0.5). Gap = hit rate − mean P(over).

## all who played

Minutes: 6,560 player-games, bias -0.14 ± 0.10 min, actual / projected 0.994, MAE 4.69.

| Stat | Rows | Projected | Actual | Bias | Act / proj | MAE | Coverage (expected) | P rows | Mean P(over) | Hit | Gap | Log-loss | Brier |
|---|---:|---:|---:|---|---:|---:|---:|---:|---:|---:|---|---:|---:|
| Points | 6,560 | 10.58 | 10.18 | -0.40 ± 0.07 | 0.962 | 4.47 | 85.8% (85.4%) | 6,672 | 47.1% | 42.7% | -4.4 ± 0.6 | 0.6861 | 0.2464 |
| Rebounds | 6,560 | 3.95 | 3.95 | +0.00 ± 0.03 | 1.000 | 1.82 | 87.6% (88.6%) | 6,606 | 44.2% | 44.8% | +0.6 ± 0.6 | 0.6824 | 0.2446 |
| Assists | 6,560 | 2.53 | 2.38 | -0.15 ± 0.02 | 0.941 | 1.33 | 90.9% (91.1%) | 6,602 | 44.0% | 40.9% | -3.0 ± 0.6 | 0.6670 | 0.2371 |
| Three-Pointers Made | 6,560 | 1.22 | 1.20 | -0.01 ± 0.01 | 0.988 | 0.88 | 93.7% (93.6%) | 6,583 | 37.7% | 37.4% | -0.4 ± 0.6 | 0.6059 | 0.2125 |
| Steals | 6,560 | 0.68 | 0.74 | +0.06 ± 0.01 | 1.091 | 0.68 | 93.2% (94.8%) | 6,562 | 38.2% | 40.7% | +2.5 ± 0.6 | 0.6405 | 0.2247 |
| Blocks | 6,560 | 0.40 | 0.44 | +0.04 ± 0.01 | 1.099 | 0.49 | 94.1% (95.5%) | 6,563 | 26.1% | 28.6% | +2.6 ± 0.5 | 0.5490 | 0.1834 |
| Turnovers | 6,560 | 1.31 | 1.30 | -0.02 ± 0.02 | 0.988 | 0.90 | 93.2% (93.6%) | 6,560 | 42.7% | 41.8% | -0.9 ± 0.6 | 0.6625 | 0.2350 |
| Pts+Reb+Ast | 6,560 | 17.06 | 16.51 | -0.55 ± 0.09 | 0.968 | 5.86 | 82.8% (83.5%) | 6,681 | 46.7% | 43.7% | -3.0 ± 0.6 | 0.6885 | 0.2475 |

At the real board lines only:

| Stat | Rows | Mean P(over) | Hit | Gap | Log-loss |
|---|---:|---:|---:|---|---:|
| Points | 1,304 | 48.7% | 50.6% | +1.9 ± 1.6 | 0.7037 |
| Rebounds | 1,165 | 46.8% | 49.0% | +2.3 ± 1.6 | 0.6973 |
| Assists | 936 | 50.5% | 52.6% | +2.1 ± 1.6 | 0.6901 |
| Three-Pointers Made | 994 | 46.6% | 50.3% | +3.7 ± 1.5 | 0.7025 |
| Steals | 319 | 41.5% | 41.4% | -0.2 ± 2.5 | 0.6392 |
| Blocks | 149 | 44.3% | 46.3% | +2.0 ± 4.7 | 0.6766 |
| Pts+Reb+Ast | 1,091 | 47.5% | 49.9% | +2.3 ± 1.5 | 0.7064 |

## rotation (projected 15+ min)

Minutes: 4,971 player-games, bias -0.33 ± 0.12 min, actual / projected 0.987, MAE 4.58.

| Stat | Rows | Projected | Actual | Bias | Act / proj | MAE | Coverage (expected) | P rows | Mean P(over) | Hit | Gap | Log-loss | Brier |
|---|---:|---:|---:|---|---:|---:|---:|---:|---:|---:|---|---:|---:|
| Points | 4,971 | 12.71 | 12.22 | -0.49 ± 0.09 | 0.962 | 4.94 | 84.5% (83.5%) | 5,083 | 47.1% | 43.7% | -3.4 ± 0.7 | 0.6878 | 0.2472 |
| Rebounds | 4,971 | 4.61 | 4.57 | -0.04 ± 0.04 | 0.991 | 1.94 | 87.7% (87.5%) | 5,017 | 45.1% | 45.1% | +0.0 ± 0.7 | 0.6827 | 0.2448 |
| Assists | 4,971 | 3.04 | 2.86 | -0.18 ± 0.03 | 0.942 | 1.47 | 90.3% (90.2%) | 5,013 | 45.2% | 42.4% | -2.8 ± 0.7 | 0.6740 | 0.2405 |
| Three-Pointers Made | 4,971 | 1.46 | 1.43 | -0.03 ± 0.02 | 0.982 | 0.99 | 93.4% (93.2%) | 4,994 | 40.3% | 39.8% | -0.5 ± 0.7 | 0.6292 | 0.2222 |
| Steals | 4,971 | 0.80 | 0.87 | +0.07 ± 0.01 | 1.081 | 0.76 | 92.9% (94.5%) | 4,973 | 43.0% | 45.2% | +2.3 ± 0.7 | 0.6640 | 0.2358 |
| Blocks | 4,971 | 0.47 | 0.51 | +0.04 ± 0.01 | 1.082 | 0.54 | 94.1% (95.4%) | 4,974 | 29.4% | 31.8% | +2.4 ± 0.6 | 0.5814 | 0.1975 |
| Turnovers | 4,971 | 1.56 | 1.54 | -0.02 ± 0.02 | 0.986 | 0.99 | 92.9% (93.0%) | 4,971 | 44.5% | 43.7% | -0.8 ± 0.7 | 0.6657 | 0.2366 |
| Pts+Reb+Ast | 4,971 | 20.35 | 19.65 | -0.70 ± 0.12 | 0.965 | 6.34 | 83.1% (82.4%) | 5,092 | 46.8% | 44.5% | -2.2 ± 0.7 | 0.6900 | 0.2482 |

At the real board lines only:

| Stat | Rows | Mean P(over) | Hit | Gap | Log-loss |
|---|---:|---:|---:|---|---:|
| Points | 1,298 | 48.8% | 50.7% | +1.9 ± 1.6 | 0.7042 |
| Rebounds | 1,159 | 46.8% | 49.1% | +2.3 ± 1.6 | 0.6960 |
| Assists | 935 | 50.5% | 52.5% | +2.0 ± 1.6 | 0.6890 |
| Three-Pointers Made | 990 | 46.7% | 50.3% | +3.6 ± 1.5 | 0.7024 |
| Steals | 319 | 41.5% | 41.4% | -0.2 ± 2.5 | 0.6392 |
| Blocks | 149 | 44.3% | 46.3% | +2.0 ± 4.7 | 0.6766 |
| Pts+Reb+Ast | 1,089 | 47.6% | 50.0% | +2.4 ± 1.5 | 0.7076 |

## board-like (had props that night)

Minutes: 1,209 player-games, bias +0.30 ± 0.24 min, actual / projected 1.011, MAE 4.27.

| Stat | Rows | Projected | Actual | Bias | Act / proj | MAE | Coverage (expected) | P rows | Mean P(over) | Hit | Gap | Log-loss | Brier |
|---|---:|---:|---:|---|---:|---:|---:|---:|---:|---:|---|---:|---:|
| Points | 1,209 | 13.95 | 14.01 | +0.06 ± 0.18 | 1.004 | 5.12 | 85.9% (83.1%) | 1,321 | 48.7% | 50.5% | +1.8 ± 1.5 | 0.7034 | 0.2546 |
| Rebounds | 1,209 | 4.99 | 5.04 | +0.05 ± 0.08 | 1.010 | 1.98 | 89.1% (87.1%) | 1,255 | 46.6% | 48.8% | +2.2 ± 1.5 | 0.6962 | 0.2511 |
| Assists | 1,209 | 3.36 | 3.35 | -0.01 ± 0.05 | 0.997 | 1.54 | 90.1% (89.5%) | 1,251 | 48.5% | 49.7% | +1.2 ± 1.3 | 0.6846 | 0.2453 |
| Three-Pointers Made | 1,209 | 1.58 | 1.63 | +0.05 ± 0.04 | 1.032 | 1.04 | 92.7% (93.0%) | 1,232 | 42.3% | 45.4% | +3.0 ± 1.4 | 0.6525 | 0.2336 |
| Steals | 1,209 | 0.86 | 0.92 | +0.06 ± 0.03 | 1.064 | 0.77 | 93.8% (94.5%) | 1,211 | 43.7% | 46.7% | +3.0 ± 1.3 | 0.6626 | 0.2352 |
| Blocks | 1,209 | 0.51 | 0.54 | +0.03 ± 0.02 | 1.062 | 0.55 | 95.2% (95.3%) | 1,212 | 31.0% | 34.8% | +3.8 ± 1.4 | 0.6015 | 0.2065 |
| Turnovers | 1,209 | 1.71 | 1.69 | -0.02 ± 0.04 | 0.987 | 1.01 | 93.1% (92.6%) | 1,209 | 44.7% | 45.0% | +0.3 ± 1.4 | 0.6686 | 0.2379 |
| Pts+Reb+Ast | 1,209 | 22.30 | 22.40 | +0.10 ± 0.24 | 1.004 | 6.46 | 84.5% (82.3%) | 1,330 | 47.4% | 49.5% | +2.1 ± 1.3 | 0.7036 | 0.2542 |

At the real board lines only:

| Stat | Rows | Mean P(over) | Hit | Gap | Log-loss |
|---|---:|---:|---:|---|---:|
| Points | 1,304 | 48.7% | 50.6% | +1.9 ± 1.6 | 0.7037 |
| Rebounds | 1,165 | 46.8% | 49.0% | +2.3 ± 1.6 | 0.6973 |
| Assists | 936 | 50.5% | 52.6% | +2.1 ± 1.6 | 0.6901 |
| Three-Pointers Made | 994 | 46.6% | 50.3% | +3.7 ± 1.5 | 0.7025 |
| Steals | 319 | 41.5% | 41.4% | -0.2 ± 2.5 | 0.6392 |
| Blocks | 149 | 44.3% | 46.3% | +2.0 ± 4.7 | 0.6766 |
| Pts+Reb+Ast | 1,091 | 47.5% | 49.9% | +2.3 ± 1.5 | 0.7064 |

## Replay vs the app's logged projections

Same player, night and market (rows where the app logged a prop). Median replay / app projection by the app's version at the time, and actual / projected on those rows (the population the market is actually priced on).

| Stat | nba-v5 | nba-v6 | nba-v6.1 | nba-v6.2 | nba-v6.3 | Rows | Actual / app | Actual / replay |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Points | 1.036 | 1.017 | 1.013 | 1.004 | 1.014 | 1,190 | 1.034 | 1.004 |
| Rebounds | 1.023 | 1.016 | 1.011 | 1.005 | 1.012 | 1,117 | 1.033 | 1.010 |
| Assists | 1.060 | 1.049 | 1.044 | 1.036 | 1.044 | 893 | 1.066 | 1.006 |
| Three-Pointers Made | 1.033 | 1.018 | 1.012 | 1.003 | 1.014 | 970 | 1.056 | 1.029 |
| Steals | 0.915 | – | 0.932 | 0.924 | 0.939 | 317 | 0.922 | 0.988 |
| Blocks | 0.912 | – | 0.942 | 0.935 | 0.931 | 146 | 0.913 | 0.975 |
| Pts+Reb+Ast | 1.031 | 1.021 | 1.017 | 1.009 | 1.019 | 969 | 1.035 | 1.002 |

