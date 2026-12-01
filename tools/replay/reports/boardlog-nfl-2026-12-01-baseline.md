# Board-log replay: NFL (2026-12-01-baseline)

Script `boardlog-replay-1.0`, commit `c8cd0794040b7e0f9441402c14305361697dda11+uncommitted`, generated 2026-12-01T06:52:02Z.
Inputs: nfl_1116.csv, nfl_1119.csv, nfl.csv (2,634 graded pregame rows after dedupe).

Rows: one per outcome and side, first line logged; probability metrics on the over / home / yes side. Errors are game-clustered. Gains are per 1,000 rows vs the book's no-vig (positive = better than the book).

## nfl-v3-2026-10-27

1 games, 2026-11-12 to 2026-11-12. 120 outcome rows (120 including moved lines). Consensus on 0% of outcomes.

| Probability | Rows | Games | Log-loss | Book log-loss, same rows | Brier | Gain vs book ×1000 |
|---|---:|---:|---:|---:|---:|---|
| raw model | 67 | 1 | 0.7039 | 0.6659 | 0.2523 | -38.02 ± – |
| production | 67 | 1 | 0.6691 | 0.6659 | 0.2410 | -3.21 ± – |

Model lean's own contribution (production vs its reference, consensus or book no-vig): -3.21 ± – per 1,000 rows (67 rows).

Flags (EV > 0, both sides): 30, flat ROI -2.2% ± –, hit 46.7%.

Information slope of the model's lean over ref, props: pooled – ± –, between-market sd –.

| Market | Rows | Games | Slope | EB |
|---|---:|---:|---|---|
| Anytime TD | 14 | 0 | – ± – | – |
| Receiving Yards | 10 | 0 | – ± – | – |
| Receptions | 10 | 0 | – ± – | – |
| Longest Reception | 6 | 0 | – ± – | – |
| Longest Rush | 4 | 0 | – ± – | – |
| Rush Yards | 4 | 0 | – ± – | – |
| Field Goals Made | 2 | 0 | – ± – | – |
| Interceptions | 2 | 0 | – ± – | – |
| Kicking Points | 2 | 0 | – ± – | – |
| Longest Completion | 2 | 0 | – ± – | – |
| Pass Attempts | 2 | 0 | – ± – | – |
| Pass Completions | 2 | 0 | – ± – | – |
| Pass TDs | 2 | 0 | – ± – | – |
| Pass Yards | 2 | 0 | – ± – | – |

Reliability (production probability):

| Bin | Rows | Predicted | Hit |
|---|---:|---:|---:|
| 0.4-0.5 | 32 | 46.1% | 50.0% |

## nfl-v4-2026-11-12

4 games, 2026-11-15 to 2026-11-15. 396 outcome rows (396 including moved lines). Consensus on 0% of outcomes.

| Probability | Rows | Games | Log-loss | Book log-loss, same rows | Brier | Gain vs book ×1000 |
|---|---:|---:|---:|---:|---:|---|
| raw model | 221 | 4 | 0.6984 | 0.6646 | 0.2501 | -33.71 ± 6.20 |
| production | 221 | 4 | 0.6702 | 0.6646 | 0.2390 | -5.53 ± 2.54 |

Model lean's own contribution (production vs its reference, consensus or book no-vig): -5.53 ± 2.54 per 1,000 rows (221 rows).

Flags (EV > 0, both sides): 118, flat ROI -13.0% ± 3.4, hit 43.2%.

Information slope of the model's lean over ref, props: pooled -0.812 ± 0.303, between-market sd 0.253.

| Market | Rows | Games | Slope | EB |
|---|---:|---:|---|---|
| Anytime TD | 46 | 4 | -0.161 ± 0.458 | 0.00 |
| Receiving Yards | 31 | 4 | -1.449 ± 0.570 | 0.00 |
| Receptions | 31 | 4 | -1.188 ± 0.576 | 0.00 |
| Longest Reception | 21 | 0 | – ± – | – |
| Longest Rush | 11 | 0 | – ± – | – |
| Rush Yards | 11 | 0 | – ± – | – |
| Field Goals Made | 8 | 0 | – ± – | – |
| Kicking Points | 8 | 0 | – ± – | – |
| Interceptions | 7 | 0 | – ± – | – |
| Longest Completion | 7 | 0 | – ± – | – |
| Pass Attempts | 7 | 0 | – ± – | – |
| Pass Completions | 7 | 0 | – ± – | – |
| Pass TDs | 7 | 0 | – ± – | – |
| Pass Yards | 7 | 0 | – ± – | – |

Reliability (production probability):

| Bin | Rows | Predicted | Hit |
|---|---:|---:|---:|
| 0.4-0.5 | 107 | 45.9% | 38.3% |
| 0.5-0.6 | 55 | 53.3% | 41.8% |

## nfl-v4.1-2026-11-16

1 games, 2026-11-16 to 2026-11-16. 102 outcome rows (102 including moved lines). Consensus on 0% of outcomes.

| Probability | Rows | Games | Log-loss | Book log-loss, same rows | Brier | Gain vs book ×1000 |
|---|---:|---:|---:|---:|---:|---|
| raw model | 57 | 1 | 0.6289 | 0.6538 | 0.2174 | +24.94 ± – |
| production | 57 | 1 | 0.6385 | 0.6538 | 0.2242 | +15.35 ± – |

Model lean's own contribution (production vs its reference, consensus or book no-vig): +15.35 ± – per 1,000 rows (57 rows).

Flags (EV > 0, both sides): 23, flat ROI +43.1% ± –, hit 69.6%.

Information slope of the model's lean over ref, props: pooled – ± –, between-market sd –.

| Market | Rows | Games | Slope | EB |
|---|---:|---:|---|---|
| Anytime TD | 12 | 0 | – ± – | – |
| Receiving Yards | 8 | 0 | – ± – | – |
| Receptions | 8 | 0 | – ± – | – |
| Longest Reception | 4 | 0 | – ± – | – |
| Longest Rush | 3 | 0 | – ± – | – |
| Rush Yards | 3 | 0 | – ± – | – |
| Field Goals Made | 2 | 0 | – ± – | – |
| Interceptions | 2 | 0 | – ± – | – |
| Kicking Points | 2 | 0 | – ± – | – |
| Longest Completion | 2 | 0 | – ± – | – |
| Pass Attempts | 2 | 0 | – ± – | – |
| Pass Completions | 2 | 0 | – ± – | – |
| Pass TDs | 2 | 0 | – ± – | – |
| Pass Yards | 2 | 0 | – ± – | – |

Reliability (production probability):

| Bin | Rows | Predicted | Hit |
|---|---:|---:|---:|
| 0.4-0.5 | 23 | 45.9% | 47.8% |

## nfl-v4.2-2026-11-19

16 games, 2026-11-22 to 2026-11-30. 1,656 outcome rows (2,016 including moved lines). Consensus on 61% of outcomes.

| Probability | Rows | Games | Log-loss | Book log-loss, same rows | Brier | Gain vs book ×1000 |
|---|---:|---:|---:|---:|---:|---|
| consensus | 565 | 16 | 0.6862 | 0.6865 | 0.2467 | +0.26 ± 0.95 |
| raw model | 928 | 16 | 0.6660 | 0.6370 | 0.2366 | -29.09 ± 7.85 |
| production | 928 | 16 | 0.6414 | 0.6370 | 0.2273 | -4.40 ± 2.64 |

Model lean's own contribution (production vs its reference, consensus or book no-vig): -4.56 ± 2.58 per 1,000 rows (928 rows).

Flags (EV > 0, both sides): 414, flat ROI -9.0% ± 3.7, hit 46.1%.

Information slope of the model's lean over ref, props: pooled +0.077 ± 0.164, between-market sd 0.285.

| Market | Rows | Games | Slope | EB |
|---|---:|---:|---|---|
| Anytime TD | 200 | 16 | -0.056 ± 0.296 | 0.01 |
| Receiving Yards | 133 | 16 | +0.132 ± 0.352 | 0.10 |
| Receptions | 133 | 16 | -0.111 ± 0.541 | 0.04 |
| Longest Reception | 95 | 16 | -0.309 ± 0.352 | 0.00 |
| Rush Yards | 45 | 16 | +0.043 ± 0.778 | 0.07 |
| Longest Rush | 38 | 16 | +1.923 ± 0.774 | 0.30 |
| Field Goals Made | 31 | 16 | -0.313 ± 0.845 | 0.04 |
| Kicking Points | 31 | 16 | +1.586 ± 0.799 | 0.25 |
| Interceptions | 29 | 0 | – ± – | – |
| Longest Completion | 29 | 0 | – ± – | – |
| Pass Attempts | 29 | 0 | – ± – | – |
| Pass Completions | 29 | 0 | – ± – | – |
| Pass TDs | 29 | 0 | – ± – | – |
| Pass Yards | 29 | 0 | – ± – | – |

Reliability (production probability):

| Bin | Rows | Predicted | Hit |
|---|---:|---:|---:|
| 0.0-0.1 | 38 | 6.8% | 5.3% |
| 0.1-0.2 | 74 | 14.9% | 13.5% |
| 0.2-0.3 | 46 | 25.4% | 30.4% |
| 0.3-0.4 | 76 | 36.4% | 36.8% |
| 0.4-0.5 | 402 | 46.0% | 52.5% |
| 0.5-0.6 | 249 | 53.3% | 59.0% |
| 0.6-0.7 | 39 | 62.8% | 56.4% |

