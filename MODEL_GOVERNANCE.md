# Model governance and the probability contract

Established December 1, 2026 by the joint plan (Hunter, ChatGPT, Claude). This file is the contract between the sport engines in this repo and the standalone Shared Probability Engine / Picks Optimizer.

## 1. Probability policy (Option A, 2026-12-01)

| Sport | Engine version | Production probability | Model weight | Shadow policy | Status |
|---|---|---|---|---|---|
| NBA | `nba-v6.5-2026-12-22` | Consensus + v6.5 lean | 0.10 on every player prop, with the disagreement weight; game lines 0 | A uniform 0.20 in the same form (`nba-uniform-0.20`) | Pre-registered prospective test 12/23 to 1/12 (rollback: v6.4) |
| NHL | `nhl-v3.6-2026-12-01` | DK no-vig; the consensus is logged (`fairP`) but not the anchor | 0 everywhere (unknown markets 0, labeled unvalidated) | v3.4 weights (0.08 skater props), logged as `shadowP` | Market-only |
| NFL | `nfl-v4.5-2026-12-01` | DK no-vig (Anytime TD: one-sided de-vig); the consensus is logged but not the anchor | 0 everywhere | v4.3 weights (0.05-0.15), logged as `shadowP` | Market-only |
| MLB | unchanged | Legacy weights | Legacy | None | Legacy (off-season replay planned) |

**12/22 checkpoint** (`tools/replay/reports/boardlog-{nba,nhl}-2026-12-22.md`, project doc `model-review-2026-12-22-checkpoint.md`):

- **NBA v6.4 weights:** failed the pre-registered screen (weighted markets +0.454 ± 0.333, lower bound −0.093 vs 0.048). Assists, the largest weight, turned negative in weeks 2 and 3.
- **NBA lean over all props:** pooled +0.472 ± 0.215, steady by week (+0.53, +0.51, +0.58), and it predicts DK's move to the T-30 close in every market (+0.051 ± 0.008). Hence v6.5: one weight, 0.10, on every prop. Uniform was chosen after seeing this data, so v6.5 gets its own prospective window.
- **NBA consensus anchor:** kept (outcomes −0.03 ± 0.30; DK moves 26% of the gap toward it by T-30).
- **NHL consensus anchor:** rejected (+0.34 ± 0.43 pooled, −1.69 ± 0.64 in week 3; it overprices longshot overs). NHL stays on DK no-vig with weights 0.

**Line-movement screen (from 12/22).** `boardlog.py` also reports whether the lean at the first DK price predicts DK's own move to the T-30 close. It has far more power than outcomes and is reported at every review. A weight is not promoted on it alone: predicting the move is necessary for an edge, not sufficient. The outcome gate in section 2 still decides.

These rules hold throughout:

- **Projections stay visible.** Every market is still projected, priced, shown, logged and scored, and the model's lean is still displayed.
- **A zero weight is not a filter.** It is the calibrated estimate for a lean with no demonstrated information.
- **What "credible" consensus means.** At least 2 other books price both sides of the same line in the same Odds API call. That makes the consensus contemporaneous by construction.
- **The NBA freeze.** No change may alter what the v6.4 engine produces while the frozen evaluation runs. `tests/nba-engine.test.ts` compares 42 outputs against a golden file.

**Consensus as the anchor (2026-12-01).**

- **Where it's the anchor:** NBA only. Its consensus carried information over DK no-vig: +1.20 ± 0.57 log-loss per 1,000 rows.
- **Where it isn't:** NHL (−0.75 ± 1.04) and NFL (+0.26 ± 0.95). They stay anchored on DK's own no-vig, which matches the shared engine's source order.
- **It keeps being measured everywhere.**
  - Every row logs `fairP`, `fairBooks` and `fairBookKeys`, and `boardlog.py` scores consensus vs book.
  - It becomes an anchor in NHL or NFL only through the same gate as a model weight.

## 2. Promotion gate for a model weight

A weight w > 0 is promoted only when all of the following hold:

1. **Held-out data only.**
   - Fit on data before a cutoff and evaluate on later data the fit never saw.
   - Rows must come from the engine version being promoted.
2. **Screening:** the one-sided 95% lower bound of the held-out information slope is above w/2.
   - The information slope b is the OLS slope of (y − ref) on the lean, one row per outcome, with SE clustered by game. The lean is (raw − ref), times the disagreement weight exp(−(ln(proj/line)/0.08)²) for NBA props, so it is measured in the same form production applies the weight.
   - To first order, held-out log-loss improves exactly when b > w/2. That is an approximation for unweighted OLS, so it is a screen only.
3. **Final validation.**
   - Direct held-out log-loss must not be worse than the market.
   - Brier score and a reliability check are reported alongside it.
4. **Calendar floor:** at least 3 weeks spanning different schedule weeks.
5. **Effective sample size:** game count and the number of independent outcomes are reported. Alternate lines and both sides of a market don't count as separate outcomes.
6. **Step cap:** a weight moves at most 0.10 per promotion.
7. **Versioning.**
   - A change ships as a version bump, and a rollback version is always kept.
   - Candidates run in shadow first.

**Correctness fixes are different.** Settlement semantics, parser bugs and units ship after deterministic regression tests and a prospective sanity check, with no statistical gate.

- **Example:** v6.4 made props conditional on playing.
  - Its test (`tests/nba-engine.test.ts`) checks that no P(play) multiplier is applied.
  - It does not forbid a fitted workload factor for players who do play.
- **Empirical choices still go through the gate:**
  - the doubtful workload factor
  - blowout weighting
  - rate calibrations

## 3. Provenance fields (every priced row, bet and parlay leg)

Set by `src/core/provenance.ts` after the consensus step. Annotation never changes a probability.

| Field | Meaning |
|---|---|
| `modelVersion` | Engine version that projected it |
| `policy` | Probability policy id (`nba-v6.4-frozen`, `nhl-optionA-booknovig`, `nfl-optionA-booknovig`, `mlb-legacy`) |
| `rawModelP` | The engine's own probability, before any market blending (research input, never a production probability) |
| `novig` | Bet book's own two-sided no-vig, or one-sided power de-vig, or implied |
| `fairP`, `fairBooks` | Consensus probability and book count, or null |
| `refSource`, `ref` | Anchor used: `consensus`, `book-novig`, `book-onesided`, `book-implied` |
| `calibratedP` (board log) / `modelP` (entries, bets, legs) | Production probability = ref + effW × (raw − ref) |
| `effW` | Effective weight on the lean, read back off the row; null when raw = ref |
| `validation` | `pre-registered`, `market-only`, `unvalidated`, `legacy` |
| `shadowP`, `shadowLabel` | What the shadow policy would have priced; scored on the same rows, never shown as a flag |
| `cond` | `if-plays` (player prop, void on non-participation) or `game` |
| `settleRule` | Settlement rules assumed (`dk-2025-08-18`, section 6) |
| `quoteAt` | The book's own last-update time for the quote (Odds API `last_update`) |
| `pricedAt` | When the app priced it (the pull time) |
| `trackedAt` | Bets only: when the bet was tracked |

Parlay legs (`src/parlay/model.ts`) carry the same fields, with these name changes:

- `consensusP` and `consensusBooks` instead of `fairP` and `fairBooks`.
- The leg's `fairP` keeps its old meaning: the product of the bet book's no-vig prices.

A board-log leg with no calibrated probability gets `modelP = null`, never the raw model probability.

## 4. Identities

| Key | Composition | Meaning |
|---|---|---|
| `outcomeKey` | `sport \| gamePk \| playerId-or-"game" \| market` | The sporting result |
| `selectionKey` | `outcomeKey \| line \| side` | A proposition on it (full game, settled per `settleRule`) |
| `quoteKey` | `selectionKey \| book \| quoteAt` | One sportsbook price |
| `snapshotId` | `pricedAt \| selectionKey \| book [\| bet:betKey]` | One stored forecast |

Cohort rules for evaluation:

- **Projection accuracy:** one row per player-game-stat.
- **Proposition probability:** one row per outcome and side.
  - The Model tab default is the first line logged.
  - "Every logged line" is available.
- **Quote-level market research:** every quote.
- **Never:** treat alternate lines or moved lines as independent sporting outcomes.

## 5. Storage

**Board log** (unchanged semantics):

- **Rows:** the first sighting of each (date, game, player, market, line, side), frozen, settled once.
- **Line moves:** a moved line is a new row.
- **CSV:** the original 29 columns, then these, in this order:
  - `book`
  - `quoteAt`
  - `policy`
  - `refSource`
  - `effW`
  - `validation`
  - `shadowP`
  - `shadowLabel`
  - `cond`
  - `settleRule`
  - `fairBookKeys` (the books in the consensus, `|`-separated)
- **Older rows** have the new columns empty. Nothing is back-filled.

**Snapshots** (`src/core/snapshots.ts`, new):

- **Where:** a separate IndexedDB database per sport, `${prefix}_snapshots_db`, with one record per slate date. Retention is 180 days.
- **Every odds pull** writes, for each priced selection at each book:
  - a `first` row the first time it is seen that day;
  - an `update` row when anything changes (odds, novig, consensus, raw or calibrated probability, projection, version, policy, shadow);
  - otherwise it only moves the existing row's `lastSeenAt` forward.
- **Tracking a bet** always writes a `bet` row with the exact forecast and price.
- **The CSV** (Model tab → Snapshots CSV) adds `closingQuality` from `lastSeenAt` vs the start:

  | Value | Last observed |
  |---|---|
  | `close` | Within 5 minutes of the start |
  | `proxy-15m` | Within 15 minutes |
  | `proxy-60m` | Within an hour |
  | `last-observed` | Earlier than that; not a closing price |

  A proxy is never called a close.
- **No back-fill:** history before 2026-12-01 has first pulls only.

## 6. Settlement

`dk-2025-08-18` encodes DraftKings House Rules 8.18.25 (MA filing):

| Situation | Settlement | Rule |
|---|---|---|
| Selection doesn't participate | Void | II(C)(x)(1) |
| Parlay with a void or push leg | Leg removed and the parlay repriced | III |
| SGP with a void or push leg | Repriced on remaining legs at the odds available | III |
| Integer line | Can push | |

The sporting outcome (`actualStat`) is stored separately from the settlement result (`result`).

**Early Exit is not encoded.** DraftKings refunds a prop when the player leaves injured within a window, and those terms vary by sport and have changed. Encode them only after verifying the official current terms per sport. Historical records are not regraded without enough information to determine eligibility.

## 7. Division of work

**Sport engines (this repo, Claude):**

- projections
- replay
- empirical fitting and calibration
- snapshots
- historical dependence research

**Standalone module (ChatGPT, separate repo/module):**

- joint distributions and portfolio mathematics
- the Picks Optimizer

The engines must not implement a competing joint-distribution or portfolio engine. Changes to the fields above are coordinated before they're treated as stable.

## 8. Tests

`npm test` bundles `tests/*.test.ts` with esbuild and runs them with Node's test runner. Nothing extra to install.

| Test file | Covers |
|---|---|
| `nba-engine.test.ts` | Frozen v6.4 golden outputs, the conditional-on-playing correctness fix, OUT not priced |
| `option-a.test.ts` | NHL/NFL production weights 0, unknown NHL market 0, shadow weights, weight 0 → consensus exactly |
| `provenance.test.ts` | Reference sources, effective weight, shadow price, identities |
| `snapshots.test.ts` | First/update/confirm logic, `lastSeenAt`, closing quality |
| `parser-and-legs.test.ts` | Made-attempted parsing keeps the made count and adds attempts; legs never use raw as calibrated; Model tab outcome dedupe |
| `nba-matchups.test.ts` | The NBA matchup builder split out for the replay: possessions, pace, roles, missing starters |

## 9. Replay

`tools/replay/README.md` has the commands. There are two tools:

- **`boardlog.py`:** every logged version, market-relative, including the promotion gate and the 12/22 NBA checkpoint.
- **`nba-season.ts`:** the production engine replayed with as-of inputs.

Baselines are committed in `tools/replay/reports/`.
