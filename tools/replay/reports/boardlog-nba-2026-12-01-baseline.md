# Board-log replay: NBA (2026-12-01-baseline)

Script `boardlog-replay-1.0`, commit `c8cd0794040b7e0f9441402c14305361697dda11+uncommitted`, generated 2026-12-01T06:52:00Z.
Inputs: nba_1116.csv, nba_1119.csv, nba.csv (22,290 graded pregame rows after dedupe).

Rows: one per outcome and side, first line logged; probability metrics on the over / home / yes side. Errors are game-clustered. Gains are per 1,000 rows vs the book's no-vig (positive = better than the book).

## nba-v5-2026-11-12

18 games, 2026-11-12 to 2026-11-14. 4,222 outcome rows (4,528 including moved lines). Consensus on 0% of outcomes.

| Probability | Rows | Games | Log-loss | Book log-loss, same rows | Brier | Gain vs book ×1000 |
|---|---:|---:|---:|---:|---:|---|
| raw model | 2,258 | 18 | 0.6696 | 0.6300 | 0.2379 | -39.57 ± 17.48 |
| production | 2,258 | 18 | 0.6331 | 0.6300 | 0.2256 | -3.11 ± 2.47 |

Model lean's own contribution (production vs its reference, consensus or book no-vig): -3.11 ± 2.47 per 1,000 rows (2,258 rows).

Flags (EV > 0, both sides): 221, flat ROI -23.0% ± 9.9, hit 38.9%.

Information slope of the model's lean over ref, props: pooled +0.197 ± 0.344, between-market sd 0.000.

| Market | Rows | Games | Slope | EB |
|---|---:|---:|---|---|
| Points | 249 | 18 | -0.110 ± 1.824 | 0.20 |
| Pts+Reb | 242 | 18 | -0.591 ± 1.255 | 0.20 |
| Rebounds | 232 | 18 | +0.173 ± 1.488 | 0.20 |
| Double-Double | 214 | 18 | -0.141 ± 0.534 | 0.20 |
| Pts+Reb+Ast | 208 | 18 | +1.026 ± 1.257 | 0.20 |
| Pts+Ast | 206 | 18 | +1.488 ± 1.311 | 0.20 |
| Three-Pointers Made | 204 | 18 | +0.745 ± 1.810 | 0.20 |
| Reb+Ast | 203 | 18 | -0.488 ± 1.029 | 0.20 |
| Assists | 196 | 18 | +1.910 ± 1.225 | 0.20 |
| Steals | 86 | 17 | -1.218 ± 3.982 | 0.20 |
| Triple-Double | 80 | 18 | -0.018 ± 2.908 | 0.20 |
| Blocks | 50 | 13 | +1.432 ± 2.602 | 0.20 |
| Blocks+Steals | 34 | 7 | -2.292 ± 3.413 | 0.20 |

Reliability (production probability):

| Bin | Rows | Predicted | Hit |
|---|---:|---:|---:|
| 0.0-0.1 | 208 | 2.4% | 3.8% |
| 0.1-0.2 | 45 | 14.0% | 8.9% |
| 0.2-0.3 | 35 | 25.3% | 37.1% |
| 0.3-0.4 | 135 | 36.7% | 40.0% |
| 0.4-0.5 | 995 | 47.1% | 49.6% |
| 0.5-0.6 | 787 | 52.6% | 49.9% |
| 0.6-0.7 | 44 | 62.7% | 68.2% |

## nba-v6-2026-11-15

8 games, 2026-11-15 to 2026-11-15. 1,431 outcome rows (1,431 including moved lines). Consensus on 0% of outcomes.

| Probability | Rows | Games | Log-loss | Book log-loss, same rows | Brier | Gain vs book ×1000 |
|---|---:|---:|---:|---:|---:|---|
| raw model | 763 | 8 | 0.7056 | 0.6305 | 0.2408 | -75.11 ± 59.35 |
| production | 763 | 8 | 0.6310 | 0.6305 | 0.2255 | -0.47 ± 1.05 |

Model lean's own contribution (production vs its reference, consensus or book no-vig): -0.47 ± 1.05 per 1,000 rows (763 rows).

Flags (EV > 0, both sides): 58, flat ROI -28.7% ± 15.7, hit 34.5%.

Information slope of the model's lean over ref, props: pooled -0.173 ± 0.380, between-market sd 0.884.

| Market | Rows | Games | Slope | EB |
|---|---:|---:|---|---|
| Points | 94 | 8 | -2.106 ± 2.691 | 0.00 |
| Pts+Reb | 90 | 8 | +1.044 ± 1.682 | 0.09 |
| Rebounds | 90 | 8 | +2.241 ± 1.612 | 0.39 |
| Three-Pointers Made | 77 | 8 | -3.183 ± 2.058 | 0.00 |
| Double-Double | 72 | 8 | -0.366 ± 0.472 | 0.00 |
| Pts+Ast | 71 | 8 | -3.384 ± 1.634 | 0.00 |
| Assists | 70 | 8 | +1.887 ± 2.482 | 0.06 |
| Pts+Reb+Ast | 70 | 8 | +3.288 ± 1.678 | 0.58 |
| Reb+Ast | 70 | 8 | +0.112 ± 1.502 | 0.00 |
| Triple-Double | 23 | 0 | – ± – | – |
| Steals | 7 | 0 | – ± – | – |
| Blocks | 4 | 0 | – ± – | – |
| Blocks+Steals | 1 | 0 | – ± – | – |

Reliability (production probability):

| Bin | Rows | Predicted | Hit |
|---|---:|---:|---:|
| 0.0-0.1 | 64 | 3.6% | 1.6% |
| 0.3-0.4 | 29 | 36.6% | 48.3% |
| 0.4-0.5 | 340 | 47.2% | 48.5% |
| 0.5-0.6 | 290 | 52.3% | 52.1% |

## nba-v6.1-2026-11-16

25 games, 2026-11-16 to 2026-11-18. 5,352 outcome rows (5,756 including moved lines). Consensus on 0% of outcomes.

| Probability | Rows | Games | Log-loss | Book log-loss, same rows | Brier | Gain vs book ×1000 |
|---|---:|---:|---:|---:|---:|---|
| raw model | 2,859 | 25 | 0.6427 | 0.6264 | 0.2309 | -16.24 ± 6.98 |
| production | 2,859 | 25 | 0.6270 | 0.6264 | 0.2237 | -0.55 ± 1.16 |

Model lean's own contribution (production vs its reference, consensus or book no-vig): -0.55 ± 1.16 per 1,000 rows (2,859 rows).

Flags (EV > 0, both sides): 283, flat ROI -14.5% ± 8.9, hit 44.2%.

Information slope of the model's lean over ref, props: pooled -0.067 ± 0.312, between-market sd 0.000.

| Market | Rows | Games | Slope | EB |
|---|---:|---:|---|---|
| Points | 326 | 25 | +0.841 ± 1.194 | 0.00 |
| Pts+Reb | 311 | 25 | -0.492 ± 1.457 | 0.00 |
| Rebounds | 305 | 25 | -0.424 ± 0.900 | 0.00 |
| Double-Double | 272 | 25 | -0.068 ± 0.494 | 0.00 |
| Pts+Reb+Ast | 272 | 25 | -0.165 ± 1.118 | 0.00 |
| Pts+Ast | 264 | 25 | -0.434 ± 1.239 | 0.00 |
| Three-Pointers Made | 263 | 25 | -1.099 ± 1.435 | 0.00 |
| Reb+Ast | 262 | 25 | -0.034 ± 1.195 | 0.00 |
| Assists | 241 | 25 | +1.040 ± 1.158 | 0.00 |
| Steals | 104 | 24 | -0.045 ± 2.426 | 0.00 |
| Triple-Double | 94 | 25 | +2.032 ± 2.651 | 0.00 |
| Blocks | 44 | 18 | -4.246 ± 3.585 | 0.00 |
| Blocks+Steals | 26 | 0 | – ± – | – |

Reliability (production probability):

| Bin | Rows | Predicted | Hit |
|---|---:|---:|---:|
| 0.0-0.1 | 265 | 2.6% | 1.5% |
| 0.1-0.2 | 43 | 14.8% | 20.9% |
| 0.2-0.3 | 28 | 24.5% | 21.4% |
| 0.3-0.4 | 128 | 36.8% | 32.8% |
| 0.4-0.5 | 1,461 | 46.7% | 46.8% |
| 0.5-0.6 | 851 | 52.7% | 53.3% |
| 0.6-0.7 | 71 | 63.2% | 59.2% |

## nba-v6.2-2026-11-19

9 games, 2026-11-20 to 2026-11-20. 1,950 outcome rows (1,950 including moved lines). Consensus on 0% of outcomes.

| Probability | Rows | Games | Log-loss | Book log-loss, same rows | Brier | Gain vs book ×1000 |
|---|---:|---:|---:|---:|---:|---|
| raw model | 1,043 | 9 | 0.6565 | 0.6250 | 0.2340 | -31.52 ± 16.48 |
| production | 1,043 | 9 | 0.6250 | 0.6250 | 0.2219 | +0.00 ± 0.00 |

Model lean's own contribution (production vs its reference, consensus or book no-vig): +0.00 ± 0.00 per 1,000 rows (1,043 rows).

Flags (EV > 0, both sides): 0.

Information slope of the model's lean over ref, props: pooled -0.573 ± 0.515, between-market sd 0.000.

| Market | Rows | Games | Slope | EB |
|---|---:|---:|---|---|
| Points | 111 | 9 | -0.788 ± 2.306 | 0.00 |
| Pts+Reb | 107 | 9 | -0.636 ± 1.964 | 0.00 |
| Double-Double | 105 | 9 | -0.085 ± 0.788 | 0.00 |
| Rebounds | 104 | 9 | +0.980 ± 1.688 | 0.00 |
| Pts+Ast | 97 | 9 | -0.675 ± 1.971 | 0.00 |
| Pts+Reb+Ast | 97 | 9 | -1.037 ± 2.139 | 0.00 |
| Reb+Ast | 96 | 9 | -1.974 ± 1.654 | 0.00 |
| Assists | 92 | 9 | +1.503 ± 2.507 | 0.00 |
| Three-Pointers Made | 91 | 9 | -2.863 ± 1.845 | 0.00 |
| Steals | 43 | 9 | +0.463 ± 7.222 | 0.00 |
| Triple-Double | 31 | 9 | -6.028 ± 4.201 | 0.00 |
| Blocks | 25 | 0 | – ± – | – |
| Blocks+Steals | 17 | 0 | – ± – | – |

Reliability (production probability):

| Bin | Rows | Predicted | Hit |
|---|---:|---:|---:|
| 0.0-0.1 | 97 | 2.4% | 4.1% |
| 0.1-0.2 | 20 | 14.9% | 25.0% |
| 0.3-0.4 | 45 | 36.5% | 28.9% |
| 0.4-0.5 | 429 | 47.0% | 41.3% |
| 0.5-0.6 | 415 | 52.5% | 54.7% |
| 0.6-0.7 | 28 | 63.7% | 64.3% |

## nba-v6.3-2026-11-19

43 games, 2026-11-20 to 2026-11-30. 7,697 outcome rows (8,625 including moved lines). Consensus on 77% of outcomes.

| Probability | Rows | Games | Log-loss | Book log-loss, same rows | Brier | Gain vs book ×1000 |
|---|---:|---:|---:|---:|---:|---|
| consensus | 3,187 | 43 | 0.6876 | 0.6888 | 0.2470 | +1.20 ± 0.57 |
| raw model | 4,117 | 43 | 0.6447 | 0.6317 | 0.2298 | -12.93 ± 5.12 |
| production | 4,117 | 43 | 0.6308 | 0.6317 | 0.2241 | +0.93 ± 0.44 |

Model lean's own contribution (production vs its reference, consensus or book no-vig): +0.00 ± 0.00 per 1,000 rows (4,117 rows).

Flags (EV > 0, both sides): 61, flat ROI -12.6% ± 12.6, hit 42.6%.

Information slope of the model's lean over ref, props: pooled +0.135 ± 0.233, between-market sd 0.000.

| Market | Rows | Games | Slope | EB |
|---|---:|---:|---|---|
| Points | 495 | 43 | +0.711 ± 1.252 | 0.13 |
| Pts+Reb | 475 | 42 | -0.328 ± 0.989 | 0.13 |
| Rebounds | 462 | 42 | +0.727 ± 0.703 | 0.13 |
| Double-Double | 415 | 41 | -0.043 ± 0.333 | 0.13 |
| Three-Pointers Made | 405 | 40 | +0.322 ± 1.222 | 0.13 |
| Pts+Reb+Ast | 393 | 42 | +0.201 ± 0.774 | 0.13 |
| Pts+Ast | 380 | 42 | +0.324 ± 1.125 | 0.13 |
| Reb+Ast | 366 | 40 | +0.208 ± 0.928 | 0.13 |
| Assists | 353 | 40 | +0.708 ± 1.113 | 0.13 |
| Triple-Double | 120 | 40 | -0.927 ± 1.441 | 0.13 |
| Steals | 96 | 34 | +1.163 ± 2.481 | 0.13 |
| Blocks | 30 | 22 | -1.396 ± 4.304 | 0.13 |
| Blocks+Steals | 7 | 0 | – ± – | – |

Reliability (production probability):

| Bin | Rows | Predicted | Hit |
|---|---:|---:|---:|
| 0.0-0.1 | 383 | 2.6% | 3.9% |
| 0.1-0.2 | 63 | 13.6% | 12.7% |
| 0.2-0.3 | 57 | 24.9% | 28.1% |
| 0.3-0.4 | 162 | 36.6% | 37.0% |
| 0.4-0.5 | 1,826 | 47.4% | 46.7% |
| 0.5-0.6 | 1,528 | 52.5% | 55.4% |
| 0.6-0.7 | 82 | 62.6% | 64.6% |

