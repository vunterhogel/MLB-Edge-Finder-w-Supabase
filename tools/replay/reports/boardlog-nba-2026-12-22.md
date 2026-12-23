# Board-log replay: NBA (2026-12-22)

Script `boardlog-replay-1.1`, commit `0c979fe12dc2d8986b215833b66924d951daba7d+uncommitted`, generated 2026-12-22T21:12:55Z.
Inputs: 3a0d6429-nba-board-log-2026-12-22.csv (19,147 graded pregame rows after dedupe).

Rows: one per outcome and side, first line logged; probability metrics on the over / home / yes side. Errors are game-clustered. Gains are per 1,000 rows vs the book's no-vig (positive = better than the book).

## nba-v6.4-2026-11-30

107 games, 2026-12-01 to 2026-12-21. 17,485 outcome rows (19,147 including moved lines). Consensus on 86% of outcomes.

| Probability | Rows | Games | Log-loss | Book log-loss, same rows | Brier | Gain vs book ×1000 |
|---|---:|---:|---:|---:|---:|---|
| consensus | 7,612 | 107 | 0.6863 | 0.6863 | 0.2466 | -0.03 ± 0.30 |
| raw model | 8,838 | 107 | 0.6875 | 0.6777 | 0.2475 | -9.81 ± 2.68 |
| production | 8,838 | 107 | 0.6777 | 0.6777 | 0.2430 | +0.04 ± 0.26 |

Model lean's own contribution (production vs its reference, consensus or book no-vig): +0.07 ± 0.05 per 1,000 rows (8,838 rows).

Flags (EV > 0, both sides): 182, flat ROI -5.8% ± 7.3, hit 45.1%.

Information slope of the model's lean over ref, props: pooled +0.472 ± 0.215, between-market sd 0.163.

| Market | Rows | Games | Slope | EB |
|---|---:|---:|---|---|
| Points | 1,444 | 107 | +0.689 ± 0.601 | 0.49 |
| Rebounds | 1,377 | 107 | +0.503 ± 0.500 | 0.48 |
| Pts+Reb+Ast | 1,204 | 107 | +0.788 ± 0.516 | 0.50 |
| Reb+Ast | 1,149 | 107 | +0.668 ± 0.554 | 0.49 |
| Three-Pointers Made | 1,148 | 107 | -0.318 ± 0.696 | 0.43 |
| Assists | 1,092 | 107 | -0.446 ± 0.651 | 0.42 |
| Steals | 422 | 102 | -0.763 ± 1.549 | 0.46 |
| Blocks | 193 | 79 | +1.721 ± 2.406 | 0.48 |
| Pts+Reb | 157 | 13 | +4.374 ± 1.503 | 0.52 |
| Double-Double | 144 | 13 | +0.684 ± 0.867 | 0.48 |
| Pts+Ast | 129 | 13 | +1.069 ± 1.520 | 0.48 |
| Triple-Double | 47 | 12 | -0.635 ± 1.236 | 0.45 |
| Blocks+Steals | 11 | 0 | – ± – | – |

By week (pooled props slope): 12-01-12-07 +0.53 ± 0.38 (30 g), 12-08-12-14 +0.51 ± 0.53 (33 g), 12-15-12-21 +0.58 ± 0.44 (44 g).

**Promotion gate on this version's production weights** (pre-registered: rows from 2026-12-01, review 2026-12-22):

- Weighted markets: 5,311 rows, 107 games, 21 calendar days.
- Screen: slope +0.454 ± 0.333, one-sided 95% lower bound -0.093 vs needed 0.048 → not passed.
- Held-out log-loss gain +0.11 ± 0.08 per 1,000 rows; Brier gain +0.06 ± 0.04.
- Calendar floor (21 days): met. Games (60+): met.
- Status: **not yet**.

Reliability (production probability):

| Bin | Rows | Predicted | Hit |
|---|---:|---:|---:|
| 0.0-0.1 | 139 | 2.6% | 5.8% |
| 0.2-0.3 | 40 | 25.2% | 35.0% |
| 0.3-0.4 | 494 | 36.9% | 35.0% |
| 0.4-0.5 | 4,296 | 47.0% | 45.6% |
| 0.5-0.6 | 3,516 | 52.9% | 51.7% |
| 0.6-0.7 | 301 | 62.9% | 61.8% |
| 0.7-0.8 | 22 | 75.3% | 59.1% |

## Snapshots

- 627b860a-nba-snapshots-2026-12-22.csv: 29,227 rows, 19,794 selection-books, 163 bet rows. Closing quality: {'proxy-60m': 16696, 'last-observed': 3098}. Mean no-vig move to the T-30 close: +0.0000 (share that moved up: 0.220).

**Line-movement screen** (DK over side, first price to the T-30 close, 8,141 selections, 107 games): the model's lean predicts DK's move with slope +0.051 ± 0.008; the consensus gap, +0.263 ± 0.028.

| Market | Selections | Lean → move slope |
|---|---:|---|
| Points | 1,433 | +0.027 ± 0.012 |
| Rebounds | 1,365 | +0.094 ± 0.019 |
| Pts+Reb+Ast | 1,199 | +0.034 ± 0.009 |
| Reb+Ast | 1,144 | +0.077 ± 0.021 |
| Three-Pointers Made | 1,141 | +0.070 ± 0.020 |
| Assists | 1,088 | +0.090 ± 0.023 |
| Steals | 430 | +0.037 ± 0.024 |
| Blocks | 197 | +0.133 ± 0.045 |
| Total | 107 | +0.002 ± 0.005 |
