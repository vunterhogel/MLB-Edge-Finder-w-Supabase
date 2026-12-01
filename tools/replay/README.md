# Replay harness

The joint plan's three validation modes (see `MODEL_GOVERNANCE.md`). Nothing here runs in the app. Inputs live in `tools/replay/data/` and are never committed. Reports go in `tools/replay/reports/` and are committed, so every baseline is kept with the code that produced it.

| Mode | Tool | Establishes | Cannot establish |
|---|---|---|---|
| Season replay | `nba-season.ts` | Projection accuracy, the engine's predictive distribution (interval coverage, P(over) calibration at real and synthetic lines), all players vs board-like players | Whether a price was beatable (no historical player-prop odds) |
| Board-log replay | `boardlog.py` | Market-relative accuracy of what each production version actually logged, information slopes, the promotion gate, shadow vs production, snapshot / closing-price metrics | Anything before a version was logged |
| Prospective shadow | Shadow columns logged by the app (`shadowP`) | A candidate scored on the same live rows as production, untouched by fitting | |

## Board-log replay (all sports)

Export the board log (Model tab → Download CSV), and optionally the snapshots (Snapshots CSV). Put them in `tools/replay/data/`, then run:

```bash
python3 tools/replay/boardlog.py --sport nba --csv tools/replay/data/nba-board-log-*.csv \
    [--snapshots tools/replay/data/nba-snapshots-*.csv] --label 2026-12-22
```

- Needs Python 3.9+ with pandas and numpy.
- Any number of exports can be passed, overlaps included. A row's graded copy wins.
- Each model version is reported from its own logged probabilities, which is how earlier versions are baselined.
- A version's weights are always fit before it shipped, so its own rows are held out.
- The frozen NBA v6.4 test is evaluated only on rows from 12/1 onward.

## NBA season replay

```bash
tools/replay/fetch-hoopr.sh 2024 2025 2026 2027        # hoopR box scores, the same files the app reads
node tools/run-ts.mjs tools/replay/nba-season.ts --season 2027 \
    --board tools/replay/data/nba-board-log-*.csv --label 2026-12-22
```

`--board` is optional. It marks board-like players and scores P(over) at the real lines the book posted.

- **Speed:** about 7 seconds per game date.
- **`--every 4`:** samples every 4th date (whole past seasons).
- **`--from` / `--to`:** set the window.

It runs the production engine and the production matchup and role inputs (`buildSeasonData`, `nbaMatchupInputs`, `nbaRoleInputs`), built only from games before each date. The report's "Replay vs the app" section checks it against the projections the app actually logged.

**Known gaps** (printed in every report):
- No archived depth charts, so the starter signal is his last game's start and spot starters are off.
- No archived injury reports, so every evaluated player played. That is the condition props settle on.
- Starters out tonight comes from box-score absences, which includes late scratches.

## Baselines

| Report | Window | Status |
|---|---|---|
| `reports/nba-season-2027-2026-12-01-baseline` | 2026-27 through 11/29, all dates | Out of time for v6.4's role settings. Its 12/1 rate calibrations (assists, steals, blocks) were fit on board rows from 11/15-11/30, so the board-like and replay-vs-app numbers are partly in-sample. |
| `reports/nba-season-2026-2026-12-01-insample-every4` | 2025-26, every 4th date | In-sample: v5/v6 settings were fit on 2024-25 and 2025-26 |
| `reports/boardlog-{nba,nhl,nfl}-2026-12-01-baseline` | Every logged version through 11/30 | Logged probabilities |
