# Board-log replay: NHL (2026-12-01-baseline)

Script `boardlog-replay-1.0`, commit `c8cd0794040b7e0f9441402c14305361697dda11+uncommitted`, generated 2026-12-01T06:52:01Z.
Inputs: nhl_1116.csv, nhl_1119.csv, nhl.csv (8,172 graded pregame rows after dedupe).

Rows: one per outcome and side, first line logged; probability metrics on the over / home / yes side. Errors are game-clustered. Gains are per 1,000 rows vs the book's no-vig (positive = better than the book).

## nhl-v3-2026-11-12

29 games, 2026-11-12 to 2026-11-15. 2,726 outcome rows (2,772 including moved lines). Consensus on 0% of outcomes.

| Probability | Rows | Games | Log-loss | Book log-loss, same rows | Brier | Gain vs book ×1000 |
|---|---:|---:|---:|---:|---:|---|
| raw model | 1,363 | 29 | 0.6559 | 0.6542 | 0.2321 | -1.79 ± 3.64 |
| production | 1,363 | 29 | 0.6538 | 0.6542 | 0.2310 | +0.33 ± 1.29 |

Model lean's own contribution (production vs its reference, consensus or book no-vig): +0.33 ± 1.29 per 1,000 rows (1,363 rows).

Flags (EV > 0, both sides): 94, flat ROI -4.6% ± 9.8, hit 47.9%.

Information slope of the model's lean over ref, props: pooled +0.349 ± 0.301, between-market sd 0.280.

| Market | Rows | Games | Slope | EB |
|---|---:|---:|---|---|
| Assists | 424 | 24 | +0.852 ± 0.627 | 0.43 |
| Points | 420 | 24 | +0.810 ± 0.516 | 0.45 |
| Shots on Goal | 386 | 24 | -0.043 ± 0.500 | 0.26 |
| Saves | 46 | 24 | -1.608 ± 1.167 | 0.24 |

Reliability (production probability):

| Bin | Rows | Predicted | Hit |
|---|---:|---:|---:|
| 0.2-0.3 | 180 | 25.8% | 23.3% |
| 0.3-0.4 | 321 | 35.3% | 32.4% |
| 0.4-0.5 | 424 | 44.9% | 44.8% |
| 0.5-0.6 | 335 | 54.4% | 52.5% |
| 0.6-0.7 | 85 | 62.8% | 63.5% |

## nhl-v3.1-2026-11-16

16 games, 2026-11-16 to 2026-11-18. 2,040 outcome rows (2,056 including moved lines). Consensus on 0% of outcomes.

| Probability | Rows | Games | Log-loss | Book log-loss, same rows | Brier | Gain vs book ×1000 |
|---|---:|---:|---:|---:|---:|---|
| raw model | 1,020 | 16 | 0.6542 | 0.6504 | 0.2311 | -3.82 ± 5.06 |
| production | 1,020 | 16 | 0.6508 | 0.6504 | 0.2297 | -0.44 ± 2.03 |

Model lean's own contribution (production vs its reference, consensus or book no-vig): -0.44 ± 2.03 per 1,000 rows (1,020 rows).

Flags (EV > 0, both sides): 128, flat ROI -6.1% ± 9.5, hit 43.0%.

Information slope of the model's lean over ref, props: pooled +0.288 ± 0.340, between-market sd 0.000.

| Market | Rows | Games | Slope | EB |
|---|---:|---:|---|---|
| Points | 332 | 16 | +0.066 ± 0.605 | 0.29 |
| Assists | 327 | 16 | +0.188 ± 0.592 | 0.29 |
| Shots on Goal | 284 | 16 | +0.580 ± 0.573 | 0.29 |
| Saves | 29 | 0 | – ± – | – |

Reliability (production probability):

| Bin | Rows | Predicted | Hit |
|---|---:|---:|---:|
| 0.1-0.2 | 37 | 17.5% | 16.2% |
| 0.2-0.3 | 166 | 25.3% | 29.5% |
| 0.3-0.4 | 236 | 35.1% | 33.5% |
| 0.4-0.5 | 307 | 45.2% | 46.3% |
| 0.5-0.6 | 223 | 54.3% | 50.2% |
| 0.6-0.7 | 48 | 62.7% | 77.1% |

## nhl-v3.3-2026-11-19

32 games, 2026-11-21 to 2026-11-30. 3,310 outcome rows (3,344 including moved lines). Consensus on 94% of outcomes.

| Probability | Rows | Games | Log-loss | Book log-loss, same rows | Brier | Gain vs book ×1000 |
|---|---:|---:|---:|---:|---:|---|
| consensus | 1,555 | 32 | 0.6664 | 0.6656 | 0.2369 | -0.75 ± 1.04 |
| raw model | 1,655 | 32 | 0.6699 | 0.6620 | 0.2381 | -7.82 ± 2.76 |
| production | 1,655 | 32 | 0.6644 | 0.6620 | 0.2358 | -2.31 ± 1.26 |

Model lean's own contribution (production vs its reference, consensus or book no-vig): -1.60 ± 1.06 per 1,000 rows (1,655 rows).

Flags (EV > 0, both sides): 237, flat ROI -14.0% ± 7.5, hit 40.1%.

Information slope of the model's lean over ref, props: pooled -0.198 ± 0.200, between-market sd 0.482.

| Market | Rows | Games | Slope | EB |
|---|---:|---:|---|---|
| Points | 522 | 30 | -0.771 ± 0.389 | 0.00 |
| Assists | 521 | 30 | -0.738 ± 0.369 | 0.00 |
| Shots on Goal | 466 | 30 | +0.511 ± 0.309 | 0.30 |
| Saves | 50 | 29 | +0.477 ± 1.429 | 0.00 |

Reliability (production probability):

| Bin | Rows | Predicted | Hit |
|---|---:|---:|---:|
| 0.2-0.3 | 199 | 26.2% | 28.1% |
| 0.3-0.4 | 417 | 35.3% | 35.0% |
| 0.4-0.5 | 524 | 45.2% | 42.6% |
| 0.5-0.6 | 395 | 54.1% | 51.6% |
| 0.6-0.7 | 99 | 63.2% | 63.6% |

