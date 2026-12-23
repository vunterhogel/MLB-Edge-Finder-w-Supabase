# Board-log replay: NHL (2026-12-22)

Script `boardlog-replay-1.1`, commit `0c979fe12dc2d8986b215833b66924d951daba7d+uncommitted`, generated 2026-12-22T21:12:58Z.
Inputs: 4aafec36-nhl-board-log-2026-12-22.csv (14,064 graded pregame rows after dedupe).

Rows: one per outcome and side, first line logged; probability metrics on the over / home / yes side. Errors are game-clustered. Gains are per 1,000 rows vs the book's no-vig (positive = better than the book).

## nhl-v3.6-2026-12-01

119 games, 2026-12-01 to 2026-12-21. 13,950 outcome rows (14,064 including moved lines). Consensus on 95% of outcomes.

| Probability | Rows | Games | Log-loss | Book log-loss, same rows | Brier | Gain vs book ×1000 |
|---|---:|---:|---:|---:|---:|---|
| consensus | 6,655 | 119 | 0.6579 | 0.6583 | 0.2329 | +0.34 ± 0.43 |
| raw model | 6,975 | 119 | 0.6582 | 0.6532 | 0.2330 | -5.01 ± 1.78 |
| production | 6,975 | 119 | 0.6532 | 0.6532 | 0.2308 | +0.00 ± 0.00 |
| shadow | 6,975 | 119 | 0.6531 | 0.6532 | 0.2307 | +0.13 ± 0.12 |

Model lean's own contribution (production vs its reference, consensus or book no-vig): +0.00 ± 0.00 per 1,000 rows (6,975 rows).

Flags (EV > 0, both sides): 0.

Information slope of the model's lean over ref, props: pooled +0.160 ± 0.124, between-market sd 0.000.

| Market | Rows | Games | Slope | EB |
|---|---:|---:|---|---|
| Assists | 2,217 | 119 | +0.222 ± 0.208 | 0.16 |
| Points | 2,215 | 119 | -0.134 ± 0.215 | 0.16 |
| Shots on Goal | 1,965 | 119 | +0.393 ± 0.232 | 0.16 |
| Saves | 221 | 117 | +0.425 ± 0.678 | 0.16 |

By week (pooled props slope): 12-01-12-07 +0.54 ± 0.27 (43 g), 12-08-12-14 -0.27 ± 0.29 (34 g), 12-15-12-21 +0.20 ± 0.24 (42 g).

Shadow vs production on the same rows: shadow log-loss gain +0.14 ± 0.13 per 1,000 rows (6,618 rows, 119 games).

Reliability (production probability):

| Bin | Rows | Predicted | Hit |
|---|---:|---:|---:|
| 0.1-0.2 | 39 | 18.3% | 15.4% |
| 0.2-0.3 | 869 | 26.2% | 23.0% |
| 0.3-0.4 | 1,721 | 35.6% | 34.1% |
| 0.4-0.5 | 2,118 | 45.0% | 45.2% |
| 0.5-0.6 | 1,789 | 54.3% | 54.7% |
| 0.6-0.7 | 425 | 62.6% | 63.5% |

## Snapshots

- 00f8cddf-nhl-snapshots-2026-12-22.csv: 25,656 rows, 15,016 selection-books, 8 bet rows. Closing quality: {'proxy-60m': 14636, 'last-observed': 380}. Mean no-vig move to the T-30 close: +0.0000 (share that moved up: 0.165).

**Line-movement screen** (DK over side, first price to the T-30 close, 7,066 selections, 126 games): the model's lean predicts DK's move with slope +0.008 ± 0.003; the consensus gap, +0.110 ± 0.013.

| Market | Selections | Lean → move slope |
|---|---:|---|
| Assists | 2,324 | +0.007 ± 0.005 |
| Points | 2,320 | +0.010 ± 0.004 |
| Shots on Goal | 2,060 | +0.008 ± 0.005 |
| Saves | 236 | +0.010 ± 0.006 |
| Total | 126 | +0.011 ± 0.013 |
