# NBA Edge Finder — Projection Methodology

This is the design spec for the NBA clone of MLB/NFL Edge Finder. It mirrors both
engines' philosophy exactly: build a per-player/per-team base rate from real data,
walk it through a chain of contextual multipliers (matchup, pace, rest, injuries,
usage), convert the resulting mean into a probability distribution, price it against
the sportsbook's no-vig market, and blend model-vs-market by category (`CALIB_KEEP`)
because the model is unproven until the Stats tab has a settled sample to calibrate
against. Every constant below is a **starting prior**, tagged for retuning — same
posture as the other two sports' docs ("reasonable but uncalibrated until real data
comes in").

## 1. Data sources (all browser/edge-function reachable, no paid API required)

| Source | Use | Access pattern |
|---|---|---|
| `site.api.espn.com` / `site.web.api.espn.com` / `sports.core.api.espn.com` (ESPN hidden API, `basketball/nba`) | schedule/scoreboard, rosters, athlete gamelogs, injuries, depth charts (starter/bench rank), team stats (pace/ORTG/DRTG), standings | direct `fetch()` from the browser — same CORS-open posture verified for `.../football/nfl` in `NFLApp.tsx`; the URL shape is identical with `basketball/nba` swapped in, but I could not hit these NBA-specific paths live from this sandboxed environment (no network egress to espn.com here) the way the NFL integration verified its endpoints live in August 2026. Treat every ESPN parser below as **unverified-live, shape-tolerant** until you run it — same defensive posture (`pickCat`/alias tables that degrade to `null`/a league prior instead of throwing) is used throughout for exactly this reason. |
| `api.the-odds-api.com` v4 | live player-prop + game-line odds | through the **existing `odds-proxy` edge function, unmodified** — sport key `basketball_nba` |
| `nba-stats-proxy` (new edge function, mirrors `nfl-stats-proxy`) | generic `?url=` passthrough for the ESPN hosts above, so the browser never has to fight CORS/rate-limits directly | new, no secrets required |

Nothing here needs a paid key except The Odds API, which the project already pays for
and already proxies generically.

### ESPN endpoints used (by analogy with the verified NFL shape — see §1 caveat above)

```
Scoreboard/schedule (by date) : site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates={YYYYMMDD}
Team schedule (for rest/B2B)  : site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/{teamId}/schedule
Team list                     : site.api.espn.com/apis/site/v2/sports/basketball/nba/teams
Roster                        : site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/{teamId}/roster
Athlete gamelog                : site.web.api.espn.com/apis/common/v3/sports/basketball/nba/athletes/{athleteId}/gamelog
Team injuries                  : sports.core.api.espn.com/v2/sports/basketball/leagues/nba/teams/{teamId}/injuries
Depth chart (starter/bench rank): sports.core.api.espn.com/v2/sports/basketball/leagues/nba/seasons/{yr}/teams/{teamId}/depthcharts
Standings (net rtg, pace proxy) : site.api.espn.com/apis/v2/sports/basketball/nba/standings?season={yr}
Team statistics (pace/ORTG/DRTG): site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/{teamId}/statistics
Boxscore (settling)             : site.api.espn.com/apis/site/v2/sports/basketball/nba/summary?event={eventId}
Player search                   : site.api.espn.com/apis/search/v2?query={name}&limit=20&type=player
```

Player search powers the Player Analysis tab's free-text lookup, filtered client-side
to `defaultLeagueSlug === "nba"` (same pattern as the NFL app's `"nfl"` filter), each
hit's `subtitle` resolved back to our internal ESPN team id by a nickname match
against `TEAMS`.

NBA runs a **near-daily** schedule (not weekly like NFL) — the Slate tab is keyed by
**calendar date**, the same cadence MLB uses, not by week. A small date resolver
defaults to "today" (or the next date with games, if today has none).

### The Odds API — sport key & markets

Sport key: `basketball_nba`. Game lines: `h2h`, `spreads`, `totals` (reuse
`GAME_MARKETS` unchanged, same as MLB/NFL). Player props (confirmed market key
strings, from The Odds API's published betting-markets reference):

```
player_points, player_rebounds, player_assists, player_threes, player_blocks,
player_steals, player_turnovers, player_blocks_steals,
player_points_rebounds_assists, player_points_rebounds, player_points_assists,
player_rebounds_assists, player_double_double, player_triple_double
```

v1 scope note: `player_field_goals`, `player_frees_made`, `player_frees_attempts`,
`player_first_basket`, `player_first_team_basket`, `player_method_of_first_basket`,
`player_fantasy_points`, and all `_q1` quarter markets are **not** wired up in v1 —
easy to add later the same way every other prop is (see §6 "known v1
simplifications").

## 2. Team scoring model (game lines: Moneyline / Spread / Total)

NBA scoring is high-volume and possession-driven, unlike NFL's lumpy TD/FG scoring —
closer in spirit to MLB's run-environment model, just with a much higher mean and
much lower *relative* variance (a 220-point combined final is far more predictable,
proportionally, than a 9-run baseball game or a 44-point football total). Same
two-team-Negative-Binomial-grid approach as the other two sports, tuned for hoops:

```
teamLambda = LG_PPG * offRating * oppDefAllowedRating * paceMult * homeCourtMult
offRating  = team points-for/game ÷ league-avg PPG (season blended with L10, like MLB's L15 / NFL's L4)
oppDefAllowedRating = opponent points-against/game ÷ league-avg PPG
paceMult   = avg(team pace, opponent pace) ÷ league-avg pace — pace is shared by
             both teams in one game (a fast-pace matchup inflates BOTH teams' totals,
             not just one), so it's applied once to the pair, not per-team like
             NFL's plays/game multiplier
homeCourtMult = 1.015 (home), 0.985 (away) — same magnitude as NFL's HOME_FIELD_MULT;
             NBA home-court edge (~2.5-3 pts on a ~225-pt combined total) is
             proportionally similar to NFL's ~1-1.5 pts on ~44
```

`LG_PPG ≈ 114.0`, `LG_PACE ≈ 99.5` (possessions/48 min — both priors, retune from
settled Stats data as the season plays out). Team point totals are overdispersed
but far less so than NFL's lumpy scoring: `NBA_PTS_PHI = 1.3` (prior — team points
variance ≈ 1.3× the mean, vs NFL's 6.5). Grid runs 0..179 in steps of 1 (NBA teams
routinely score 90-140), producing Moneyline / Spread / Total exactly the way
`gameProbs`/`jointGameProbs`/`marginProb` do for MLB/NFL. Real ties don't exist
(overtime resolves every game) but the grid keeps a `tie` bucket at ~0 probability
rather than special-casing it out, for structural parity with the other sports'
math.

Injuries feed in as an explicit multiplier on `offRating`/`oppDefAllowedRating`: a
missing top-usage scorer is NBA's single biggest same-game value swing (comparable
to an NFL starting-QB injury) — see §4.

## 3. Player projection model (unified across positions)

Unlike NFL, which needs distinct QB/RB/WR/K/DST projector functions because those
positions touch the ball in structurally different ways, NBA player stats (points,
rebounds, assists, threes, blocks, steals, turnovers) are all **counting stats that
scale off the same two numbers: minutes played and per-36-minute rate** — so there is
ONE `projectPlayer` engine, with position (PG/SG/SF/PF/C) only shifting the
league-prior rate used to shrink thin samples (a center's prior rebound rate is much
higher than a point guard's, etc.), the same role MLB's park factors or NFL's
position-specific target-share priors play elsewhere.

### Step 1 — minutes projection (the base every prop scales from)

```
minutes = shrinkValue(
            blendRate(seasonMPG, recentMPG(L10), RECENT_WEIGHT),
            gamesPlayed, POSITION_MPG_PRIOR, SHRINK_N.minutes
          ) × availability(injuryStatus) × restMult(b2b/restDays) × blowoutRiskMult(|spread|)
```

`blowoutRiskMult` is the NBA-specific new concept (see §6): when the model's own
game line projects a large spread, the favored team's starters historically see
reduced 4th-quarter run as blowouts develop — this doesn't exist in NFL (starters sit
for injury/veteran-rest reasons, not blowout garbage time, which is a distinct NBA
in-game coaching pattern) or MLB (no concept of "garbage time" innings).

### Step 2 — per-36 rate, shrunk toward a position-based league prior

```
ratePer36[stat] = shrinkRate(observedPer36, minutesPlayed, POS_PRIOR[pos][stat], SHRINK_N.rate)
```

`POS_PRIOR` is a small position→stat table (PG/SG/SF/PF/C × pts/reb/ast/stl/blk/tov/3pm
per 36) built from well-known modern-NBA positional benchmarks — exists ONLY to
stabilize thin samples (a rookie's first 5 games, a two-way call-up), the same role
MLB's `LG_PRIOR` and NFL's `LG` play. Once a player has real minutes, his own rate
dominates via `shrinkRate`'s sample-size weighting.

### Step 3 — the multiplier chain, then convert to mean

```
mean[stat] = (minutes / 36) × ratePer36[stat] × paceMult × oppAllowedMult[stat] × usageMult[stat]
```

| Prop | `oppAllowedMult` source | `usageMult` notes |
|---|---|---|
| Points | opponent DRTG (points allowed/100 poss) ÷ league-avg DRTG | boosted when a teammate with meaningful usage/points share is OUT — see §4 |
| Rebounds | opponent rebound rate allowed ÷ league avg (v1: neutral 1.0 until wired — see §6) | boosted when a top rebounder teammate is OUT |
| Assists | opponent assists-allowed ÷ league avg (v1: neutral — see §6) | tied to team pace/ball-movement, not a separate usage boost |
| Threes made | opponent 3PT defense (3P% allowed) ÷ league avg (v1: neutral — see §6) | rides the player's own attempt-rate shrinkage |
| Blocks / Steals | opponent turnover rate / shot profile (v1: neutral — see §6) | — |
| Turnovers | — | scales with usage boost the same direction as points (more touches, more cough-ups) |

Every `mean[stat]` becomes a `probabilityOver(family, line, side, seed, {mean, phi})`
call exactly like MLB/NFL — Negative Binomial, per-category dispersion prior in
`NB_PHI` (points `φ≈1.8`, rebounds `φ≈1.5`, assists `φ≈1.6`, threes `φ≈1.7`,
steals/blocks `φ≈1.6`, turnovers `φ≈1.4` — all Day-1 priors, retune from the Stats
tab).

### Step 4 — combo props (Pts+Reb+Ast, Pts+Reb, Pts+Ast, Reb+Ast, Blocks+Steals)

A combo prop's mean is the sum of its component means, but its variance is NOT the
sum of the components' independent variances — all of a player's counting stats
share the same underlying minutes/usage swings (foul trouble, a blowout, a hot
shooting night extending or shortening his night), so they're positively correlated.
Summing independent NB draws would understate the real combo variance and misprice
the tails. `projectCombo` sums the means directly and applies an **inflated φ**
(`NB_PHI.combo`, prior `2.6` — higher than any single component) to approximate that
correlation without a full joint simulation, the same explainable-shortcut spirit as
MLB's derived-longest-hit / NFL's derived-longest-completion tricks.

### Step 5 — Double-Double / Triple-Double

These need genuine joint simulation, not a shortcut, because they're a *count of
categories clearing a threshold*, not a sum. `projectDoubleDouble` runs its own
Monte Carlo loop (reusing the same `sampleGamma`/`samplePoisson`/`mulberry32`
primitives every other Monte Carlo path uses): each simulated game draws ONE shared
minutes-multiplier (captures the "big-night/foul-trouble" correlation across all
categories at once), then draws points/rebounds/assists/steals/blocks conditional on
that game's scaled means; a "double-double" is ≥2 of {points, rebounds, assists}
≥10, "triple-double" is ≥3. This is the NBA equivalent of NFL's Anytime-TD union
calculation — same idea (turn several correlated single-stat models into one
compound probability) but needs simulation instead of a closed-form union because
more than two correlated events are involved and the categories aren't
mutually exclusive the way rush-TD/rec-TD are for one player.

## 4. Adjustment layers (the multiplier chain — mirrors MLB/NFL's calculate* functions)

- `calculatePaceAdjustment` (NEW framing vs NFL, though conceptually close to NFL's
  play-count pace multiplier): `avg(teamPace, oppPace) / LG_PACE`. Applied once per
  game to every counting stat for both teams — a fast-pace matchup (more
  possessions) inflates points/rebounds/assists for everyone on the floor, the
  single most important NBA-specific multiplier alongside minutes.
- `calculateOppDefenseAdjustment` (↔ MLB `calculateOppPitchingAdjustment` / NFL
  `calculateOppDefenseAdjustment`): opponent DRTG vs league average for points;
  position-specific allowed splits (rebounds/assists/3PT/blocks/steals allowed) are
  **neutral (1.0×) in v1** — see §6, same honest scope-cut NFL made for its
  opponent-allowed-by-position splits.
- `calculateInjuryAvailability`: NBA's official injury report uses
  Out/Doubtful/Questionable/Probable (plus "Day-To-Day", treated as Questionable) —
  `Out` → excluded from the slate entirely (0 minutes), `Doubtful` → heavy shrink,
  `Questionable`/`Day-To-Day` → light shrink, `Probable` → almost no shrink. Same
  shape as NFL's graded weekly report, just NBA's report refreshes daily instead of
  weekly.
- `calculateUsageBoost`: NEW framing vs NFL's `injuredTeammateBoost` (which only
  applied to WR2/3 target share) — in NBA this applies broadly: when a teammate with
  meaningful minutes/usage is ruled out, every remaining rotation player's usage
  ticks up a little, concentrated most heavily on the next-highest-usage player left
  on the floor. `usageMult = clamp(1 + missingUsageShare × 0.6, 1, 1.35)`.
- `calculateRestAdjustment`: **back-to-back is the single biggest NBA-specific rest
  signal** (no analog this strong in NFL, which plays once a week, or MLB, which has
  no true "second game with zero rest" case) — a team playing zero days after its
  previous game sees a well-documented dip in minutes/efficiency for its top players
  (load management, fatigue). `restMult`: b2b → −6%, 1 day rest → neutral, 2+ days →
  +2%. Computed from each team's real schedule (`fetchTeamSchedule`), not guessed.
- `calculateBlowoutRiskAdjustment` (§3 step 1, NEW vs both other sports): a team
  favored/underdog by a wide model-projected margin sees its starters' 4th-quarter
  minutes cut as the game gets out of hand. `blowoutRiskMult`: neutral until
  `|projSpread| ≥ 10`, then scales down to about −8% minutes at `|projSpread| ≥ 20`.

### v3 (nba-v3-2026-10-27): opponent defense by position + real pace

Before v3, every opponent input reached the engine empty, so every opponent multiplier was 1.0: no pace and no defense. v3 fills them in. It's backend only; the page doesn't change. Code: `src/sports/nba/matchups.ts`, wired through `loadGameDetail` (`d.matchups`), `playerCtx` (`ctx.mx`) and `projectPlayer`.

- **Source.** sportsdataverse / hoopR public NBA box scores (ESPN data; ESPN team ids, the same as Edge Finder's): `player_box_{season}` with each player's position (G / F / C), minutes and opponent, and `team_box_{season}` for possessions. They're read as compact parquet season files (about 600KB for a full season) through Edge Finder's own `nfl-stats-proxy`, and cached 6 hours (last season 7 days). sportsdataverse updates them during the season.
- **Defense by position.** For each opponent and each position, it measures what that position produced against them per possession of floor time (minutes × game pace / 48), so neither playing time nor pace leaks into the defensive number. Stats: points, rebounds, assists, threes, steals, blocks, turnovers. Combo props and double / triple-doubles inherit them through the stat means.
- **Sample.** Only games before the slate date count. Last season counts early and fades to zero by a team's 20th game (this season starts with no sample).
- **Shrinkage.** Each rate is shrunk toward the league rate for that position with a prior of 6 games (points / rebounds / assists), 8 (threes, turnovers) or 10 (steals, blocks). It becomes a multiplier: opponent / league, clamped in the engine (points ±12%, rebounds / assists ±15%, threes ±20%, steals / blocks ±25%).
- **Pace.** Each team's possessions per game is shrunk 5 games toward league. The multiplier is (team pace + opponent pace) / (team pace + league pace): a player's own rates already reflect his team's pace against average opponents, so only the matchup's difference counts. Clamped ±8%.
- **Fallback.** If the files can't load, every multiplier is null and that game uses its v2 inputs (neutral).
- **Calibration.** It starts fresh under the v3 model version; CALIB_KEEP stays at its day-1 values until graded volume says otherwise.

### v4 (nba-v4-2026-10-28): role / minutes model, fitted spreads, points shape

v4 replaces Steps 1-2 above and the dispersion table. It keeps the v3 matchup multipliers, the injury availability factor and the double / triple-double simulation. Backend only; the page shows the same things (Player Analysis "Model context" now lists the v4 inputs). Code: `playerRoleRates` / `playerMeans` / `projectPlayer` in `engine.ts`, role data in `matchups.ts` (`nbaRoleInputs`), wiring in `adapter.tsx` (`playerCtx`), `buildPlayerLog(cur, prior, prior2)` in `data.ts`.

**Why.** On the 10-27 slate the model sat far below the market on high-line players (projection about 0.88-0.90 of the line) and flagged mostly unders. Replaying full seasons showed two causes. (1) Minutes were anchored to last season, so a real role change was held back all year. Under v3, players whose minutes rose 5+ MPG were under-projected 12-18%, and players whose minutes fell 5+ were over-projected about 20%. This hits young players growing into roles and veterans losing minutes, plus anyone traded. (2) The negative binomial spread for points was about half what games show (variance ≈ 3.5-4× the mean, not 1.8×), and its shape was too right-skewed: at lines near the projection it priced overs about 4 points too low.

**Minutes.** This season's games weigh by recency: a game's weight halves every 3 games. Last season's average is an anchor worth 1 recent game, so it matters on opening night and fades as this season's sample builds. A small role prior is mixed in (30 min if starting tonight, 18 off the bench, weight 0.25 games). After a team change, last season's weight is ×0.35, and so are this-season games played for a former team. If last season has under 10 games (injury, rookie), the season before last is the anchor instead. Role shift: +4 min × (starting tonight − his recent start share). Tonight's starter comes from the depth chart, and start history comes from the hoopR box scores. With no depth chart the shift is 0. Recorded minutes always lead; career stage isn't an input.

**Rates.** Per-minute rates use the same structure with a long memory: weight halves every 100 games, and last season's rates are worth 10 games of his minutes. They shrink toward the position prior by 100 minutes, counted against the minutes he actually played. v3 counted the down-weighted prior instead, which pulled stars toward average early in the season.

**Starters out.** Count a regular starter as out when he's OUT tonight and played and started 3+ of the team's last 5 games. Teammates' minutes go ×(1 + 0.06 × (out tonight − the usual count in the games behind his minutes)). Points, assists, threes and turnovers per minute go ×(1 + 0.04 × the same difference, against the games behind his rates). Comparing with the usual count matters: a raw per-starter boost double counts an absence his recent minutes already reflect. It over-projected everyone by about 3%. Per-game missing counts come from the hoopR box scores.

**Removed.** The back-to-back / rest multiplier and the blowout-risk minutes cut both made the replay worse, so they're out. The old usage boost (points +4.8% per OUT featured starter) is replaced by the one above.

**Spreads and shape (fitted on 2024-25).**
- Negative binomial φ (var / mean): reb 1.45, ast 1.25, 3PM 1.2, stl 1.1, blk 1.1, tov 1.05, Reb+Ast 1.7, Blk+Stl 1.15.
- Points and the points combos use a shifted-gamma count instead (`sampleShiftedGammaCount`). It's a gamma with the same mean and variance shifted right by `shift`, then the shift is taken back off, which keeps the spread while cutting the skew. Points φ 3.5 / shift 12, PRA 3.55 / 12, P+R 3.5 / 10, P+A 3.4 / 10.
- Probabilities are still Monte Carlo with 50,000 draws.
- Combos are the sum of the means with their own fitted spread.
- Double / triple-doubles keep the v3 joint simulation, which the replay showed is calibrated once its means are right.

**Validation.**
- **Setup.** Two seasons were replayed game by game from hoopR box scores, each player's inputs built only from games before that night, the same way the page builds them. Tuned on 2024-25 (2022-23 and 2023-24 as history); judged on 2025-26, held out. Sample: rotation players, about 22k player-games a season. The shipped engine reproduces the harness, and a full adapter run with mocked ESPN responses reproduces the engine.
- **Held-out log-likelihood gain vs shipped v3, per game:**
  - Points +0.316 (z 42)
  - PRA +0.202 (z 34)
  - P+R +0.176 (z 33)
  - P+A +0.170 (z 33)
  - Rebounds +0.045 (z 21)
  - Assists +0.045 (z 24)
  - Threes +0.033 (z 20)
  - Steals +0.032 (z 19)
  - Blocks +0.022 (z 15)
  - Turnovers +0.037 (z 23)
  - Reb+Ast +0.087 (z 35)
  - Blk+Stl +0.111 (z 38)

  Every market is larger in the first 25 days (Points +0.40). Without any starter information, about 90% of the gain remains.
- **Calibration (held out).** The slope of actual on projected is 1.01 for points (v3 1.06; early season 1.07 vs v3 1.15). For points, players whose minutes rose 5+ went from 18% under-projected to 9%, and those whose minutes fell 5+ from 20% over to 10%. New-team players went from 4% over to 2%, and players with no last season from 6% over to 1% under. What remains is change that hadn't happened yet on game night. P(over) at the half-point line nearest the projection, and one either side, lands within about 1 point of actual for every market. Points: 0.535 / 0.465 / 0.400 modeled vs 0.535 / 0.462 / 0.395 actual.
- **10-27 slate check.** Replaying the real board-log players, the app's v3 numbers match the harness (ratio 1.007), so the gap was the model, not bad data. v4 points projections: Wembanyama 21.7 → 25.5 (line 27.5), Lillard 14.9 → 20.7 (20.5), Acuff Jr. 14.2 → 18.3 (20.5), Harper 13.9 → 17.6 (17.5), Paul Reed 9.6 → 13.6 (12.5), Tatum 18.1 → 21.8 (26.5).

**Calibration weights.** CALIB_KEEP is unchanged. The board log restarts under the v4 version, and the weights get fitted from several weeks of v4 board logs, not hand-set.

### v5 (nba-v5-2026-11-12): role settings refit, DD/TD sim refit, fitted calibration weights

**Evidence.** Two weeks of v4 board logs (10/28-11/11, 110 games, 21.4k settled prop rows), plus replays of 2024-25, 2025-26 and 2026-27 to date.
- Minutes were right on average for the players on the board (projected 28.2, actual 28.1). But bench players were projected too high: board bench points 6.8% above the line against actual results at the line. The replay agreed: 2025-26 bench minutes ×0.977, and 2026-27 bench minutes ×0.927.
- The model's double-double probability ran high: board 0.150 vs 0.124 actual, and the replay 10-17% high.
- The model's lean beyond the line carried almost no information on Points and the points combos. The correlation of (proj − line) with (actual − line) is about 0 there, 0.07 for rebounds and assists, and 0.16-0.30 for threes, blocks and steals.

**Role settings.** Refit on 2024-25 and 2025-26 together, then checked on 2026-27 to date, which is out of time.

| Setting | v4 | v5 |
|---|---|---|
| Role prior minutes (starter / bench) | 30 / 18 | 34 / 12 |
| Starter shift | +4 min | +6 min |
| Last-season minutes anchor | 1 game | 0.5 game |
| Rate half-life | 100 games | 50 games |
| Team-change weight | ×0.35 | ×0.25 |
| Starters-out usage boost | +4% | +2% |

Results:
- Bench minutes went from ×0.977 to ×1.016 (2025-26).
- On 2026-27 (not used for fitting), log-likelihood gains are Points +0.012 (z 5), PRA +0.016 (z 5), Assists (z 3.3) and Threes (z 2.1). Blocks is −0.002 (z −1.9), and the other markets are flat.

**Double / triple-double sim.** It now uses the same shapes as the single-stat props: points are a shifted gamma (φ 3.5, shift 12), and the others are NB at their fitted spreads. The shared hot/cold-night factor drops from sd 0.18 to 0.10.

| Season | v4 mean | v5 mean | Actual |
|---|---|---|---|
| 2025-26 | 0.095 | 0.080 | 0.088 |
| 2026-27 | 0.088 | 0.075 | 0.075 |

Log-loss improves in all three seasons. On the board, v5 DD averages 0.136 vs 0.124 actual (market 0.165).

**Calibration weights (CALIB_KEEP).** These are fitted to the 10/28-11/11 board logs using v5's own probabilities for those games: the weight that minimizes log-loss, rounded to 0.05.

| Market | Weight |
|---|---|
| Points | 0 |
| Pts+Reb | 0 |
| Pts+Ast | 0 |
| PRA | 0.05 |
| Reb+Ast | 0.20 |
| Threes | 0.20 |
| Assists | 0.25 |
| Rebounds | 0.30 |
| Blocks | 0.30 |
| Blk+Stl | 0.15 |
| Steals | 0.75 |
| Double-Double | 0.70 |
| Triple-Double | 0.95 |
| Spread | 0.20 |
| Total | 0 |
| Moneyline | 0 |
| Turnovers | 0.35 (no board rows; unchanged) |

- A weight of 0 means the model's lean adds nothing beyond the DraftKings no-vig price in that market yet, so the market produces no edges.
- Only Double-Double and Triple-Double held up when fit on week 1 and tested on week 2. The other weights are small-sample fits and get refit as v5 logs build up.
- On these same games (in sample), flags drop from 38 to 8 per game and the over / under split goes to 49 / 51. Expect fewer, sharper flags. The forward test is the v5 board log.

**Not changed.** These live-board gaps didn't show up in the replays (all players, 2026-27 to date: threes ×0.98, steals ×0.97), so they look like selection and small sample, and the fitted weights handle them:
- threes about 4% low
- steals about 8% high
- the game total about 3% high

### v6 (nba-v6-2026-11-15): starter signal the app actually has, spot starters, steals/blocks shrink

**Evidence.** Three nights of v5 board logs (11/12-11/14, 18 games), compared player by player with the replay harness on the same games.
- The app projected about 5% low: actual / projection was Points 1.050, Rebounds 1.033, Assists 1.066. The same v5 math fed box-score inputs was close to unbiased (Points 1.012, Rebounds 1.002), so the gap came from the starter input, not the model.
- v5 was tuned on "did he start tonight" (box-score truth), which the app never knows pregame. In the app that flag came from the ESPN depth chart, with three failure modes:
  - an empty depth chart fell through to the bench role prior (12 mpg);
  - a regular starter flagged as a non-starter lost the full 6-minute shift;
  - the depth parse kept only each player's best rank, so the backup was never promoted when the starter was OUT.
- Spot starters ran at app/harness about 0.69 and actual/app 1.39. Regular starters with a bad flag (8.7% of v5 rows) ran at actual/app 1.24 vs actual/harness 0.98.
- The low projections became under flags: 160 unders vs 32 overs on the board, and 69% unders on tracked bets, hitting 39.7%.

**Starter signal.** It is now "did he start his most recent game with a known flag" (hoopR box scores). With no flagged game this season it uses last season's start share (≥ 50%), then the depth chart, then unknown. Unknown now gets a neutral role prior (halfway between starter and bench), not the bench prior.

**Spot starters.** For each regular starter OUT tonight (the same "started 3 of the last 5" test as starters-out), the next healthy player behind him at his depth-chart slot is promoted, if that player didn't start his last game. If the missing starter is off the chart (ESPN already moved him), it takes that position group's healthy #1 if he didn't start his last game. One promotion per missing starter, worth +5 minutes.
- In the replay (2024-26), spot starters are projected about 26% low on minutes without this. The fitted bump is 6 minutes; 2026-27 points to about 4. v6 ships 5, since the app's depth-chart detection is noisier than box truth.
- `fetchDepthChart` now keeps every slot a player is listed at (`slots`), not just his best rank.

**Role settings.** Refit on 2024-25 and 2025-26 using the last-game signal, then checked on 2026-27 to date.

| Setting | v5 | v6 |
|---|---|---|
| Role prior minutes (starter / bench) | 34 / 12 | 28 / 12 |
| Role prior weight | 0.25 game | 0.1 game |
| Starter shift | +6 min | +1 min |
| Minutes half-life | 3 games | 2 games |
| Rate half-life | 50 games | 25 games |
| Starters-out usage boost | +2% | +4% |
| Position shrink, steals / blocks | 100 / 100 min | 400 / 200 min |

On 2026-27 (not used for fitting), with the app-like signal for both, the log-likelihood gains of v6 over v5 are Points +0.004 (z 2.0), Rebounds (z 2.1), Steals +0.005 (z 3.4), Blocks (z 2.1) and PRA +0.006 (z 2.5). Assists and Threes are up slightly, and Turnovers is flat. Spot-starter rows gain on every market except Turnovers.

**Parity.** The shipped engine matches the harness to 1e-14 on 2025-26 (8,240 rows). The only differences are edge cases (no last season, or fewer than 10 games of it), where the engine's neutral prior replaces the harness's bench prior.

**Replay of the 11/12-11/14 board.** The v6 engine was run on harness inputs, and spot starters come from box truth, so this is optimistic:

| Metric | Market | v5 (logged) | v6 |
|---|---|---|---|
| Log-loss, all props | 0.6606 | 0.6796 | 0.6734 |
| Mean P(over) (hit 0.435) | 0.448 | 0.404 | 0.426 |

- Actual / v6 projection: Points 1.009, Rebounds 1.003, PRA 1.022, Assists 1.033, Threes 1.059, Steals 0.882, Blocks 0.844.
- v6 beats the market on Rebounds and Steals, and trails it on Points and the points combos (those markets carry calibration weights of 0 to 0.05, so they barely flag).
- Flags with the v5 weights: 138 (54% unders, hit 42%, ROI -10.9%) vs v5's 162 (71% unders, hit 39.5%, ROI -24.7%). That is three nights, so it's a direction, not a verdict.

**Board log.** A new `tag` column (shared core, filled only by NBA for now), e.g. `min=31.2;start=1(last game);spot=0;out=1`. It records the projected minutes, the starter signal and its source, whether he's a spot starter, and the number of regular starters out. A bad projection can now be traced to its input from the export.

**Not changed.**
- CALIB_KEEP stays at the v5 fit until there are v6 rows to refit on.
- Steals and blocks are still high for board players (selection: books post those props for high-rate defenders). The stronger shrink narrows the gap, and the fitted weights handle the rest.

### v6.4 (nba-v6.4-2026-11-30): props conditional on playing, blowout minutes, rate calibration, weights refit

Evidence: every v6-model board row 11/15-11/30 (17,700 rows) joined to hoopR box scores (957 player-games with actual minutes).

1. **Props are projected as if he plays.** A player prop is void on a DNP, but the engine multiplied every listed player's minutes by an expected-availability factor: 0.85 for questionable or day-to-day, 0.95 for probable. That was a built-in under lean.
   - Projected minutes ran 2.5-4% low for players who played, in both halves of the window.
   - The strongest under leans carried the biggest minutes misses: actual/projected minutes 1.14 on rows leaning 15+ points under, 0.87 on rows leaning 15+ points over.
   - Now: OUT 0, doubtful 0.9, everything else 1 (`propPlayFactor`). Starters-out counts for teammates still use the injury list.
2. **Blowout minutes count half.** Games decided by 20+ points (from the game log's score) get half weight in the minutes average. On a mini-replay of the board players (hoopR 2026-27), minutes bias went +0.29 → +0.05 and MAE 4.058 → 4.036.
3. **Per-minute rate calibration for prop players.** With actual minutes put back in, per-minute actual/projected was stable across both halves of the window:

| Stat | First half (11/15-11/22) | Second half (11/23-11/30) | Rows | Factor |
|---|---|---|---|---|
| Steals | 0.897 | 0.868 | 231 | 0.92 |
| Assists | 1.027 | 1.063 | 698 | 1.03 |
| Blocks | 0.796 | 1.171 | 96 | 0.93 |

   Points, rebounds and threes were about 1.00. Each factor is the observed ratio shrunk toward 1 by n/(n+100).
4. **Weights refit** by information slope (reference: multi-book consensus where it exists, else DK no-vig). Pooled +0.045 ± 0.064.

| Market | Slope | Weight |
|---|---|---|
| Assists | +0.46 ± 0.20 | 0.15 |
| PRA | +0.26 ± 0.19 | 0.10 |
| Points | +0.18 ± 0.18 | 0.10 |
| Reb+Ast | +0.13 ± 0.20 | 0.05 |
| Steals | +0.14 ± 0.50 | 0.05 |
| Threes | −0.54 ± 0.22 | 0 |
| Everything else | near 0 | 0 |

   Threes point the wrong way, which needs a rebuild, not a weight; see the 11/30 review.
5. **Board-log tag** now includes `status=` (the injury status), so the play factor can be checked against results.

**Not changed:** consensus pricing (v6.3). On 11/20-11/30 the consensus beat DK's own no-vig on log-loss (0.6870 vs 0.6882), and its gap to DK predicted results (slope +1.98 ± 0.73).

### v6.3 (nba-v6.3-2026-11-19): priced against the market consensus (all sports)

Until now, "fair" was DraftKings' own line with the vig removed. A book can never show an edge against its own price, so with the NBA weights at 0 every row came out at minus DK's cut (about -4%).

Each odds call now also asks for up to nine other books: FanDuel, Caesars, Pinnacle, BetMGM, ESPN BET, Fanatics, BetRivers, BetOnline and Hard Rock. Per The Odds API, up to 10 bookmakers cost the same credits as one region, so the call costs what it did before. For every row, each other book that prices the same market at the same line is de-vigged on its own. The fair price is their average, used when at least 2 books qualify. The bet is still priced at the book you picked; the others are only the yardstick.

- The model sits on top of the consensus with the weight it already had: calibrated = consensus + w × (raw − consensus), where w = CALIB_KEEP × disagreement weight.
- NBA weights are 0, so NBA rows are priced at the consensus alone. +EV now means DK's price is better than the rest of the market's fair price.
- One-sided markets (DD, TD, Anytime TD, HR) have nothing to de-vig against and keep the book's own fair price.
- New board-log columns: `fairP` (consensus fair for that side), `fairBooks` (how many books), `bookModelP` (the price against DK alone, for comparison).
- To check whether it works, measure the information slope of (fairP − DK no-vig) on results over the coming nights, the same test the model got.

### v6.2 (nba-v6.2-2026-11-19): weights set to the information the model actually carries

**What went wrong with v6.1.** Its tracked bets were 306 unders out of 317. On the v6 rows (11/15-11/18):
- Raw P(over) averaged 0.04 below the no-vig line, but overs hit at the line's own rate (hit minus market about 0.00).
- Rows with the projection within 3% of the line had raw P(over) 0.459, market 0.496, actual 0.512.
- The v6.1 weights (0.65-0.85 on the points markets) were fit mostly on v4 probabilities. They passed that under lean straight into the flags.

**The measurement.** For each market, regress (result − no-vig) on (raw − no-vig), clustered by player-game. The slope is the share of the model's disagreement with the line that actually shows up in results. It is also the log-loss-optimal weight for our calibration form. Board logs 10/28-11/18, v4 + v5 + v6 probabilities, about 18,000 settled over-side rows:

| Market | Slope ± SE |
|---|---|
| All props pooled | −0.004 ± 0.043 |
| Assists | +0.19 ± 0.14 |
| Steals | +0.41 ± 0.28 |
| Rebounds | +0.09 ± 0.14 |
| Reb+Ast | +0.07 ± 0.14 |
| Double-Double | +0.09 ± 0.15 |
| Points | −0.08 ± 0.12 |
| Pts+Ast | −0.08 ± 0.13 |
| Pts+Reb | −0.09 ± 0.12 |
| Pts+Reb+Ast | −0.12 ± 0.12 |
| Threes | −0.16 ± 0.15 (v6 alone: −1.07 ± 0.31) |

No market differs from the pooled value by more than noise. Shrinking each toward the pool (empirical Bayes) gives 0 for all of them. The same holds within each model version: v4 era +0.03 ± 0.10, v6 era −0.02 ± 0.18. By time before tip-off, no window is reliably positive. The closest is 1-3 hours before tip, at +0.20 ± 0.11, which is worth watching once the pre-tip refresh exists.

**What it means.** So far, the NBA model's disagreement with DraftKings has not predicted results, in any market or any version. Every flag it produced was noise plus vig, which explains the NBA losses since October.

**What v6.2 does.** Every NBA weight is 0, so each market prices at its no-vig fair (DD and TD at their de-vigged fair). The model still projects every row, and every row is still logged with its raw probability. A market gets weight back as soon as its measured slope turns positive.

**What has to change is the projection, not the calibration:**
- v6 points-family projections run about 3% low against hoopR box scores (minutes 1% low, per-minute 2% low).
- Threes are anti-predictive in v6.
- The path to real information is what the market prices late or misses: the pre-tip lineup refresh, injury redistribution, and multi-book prices.

### v6.1 (nba-v6.1-2026-11-16): calibration refit, no hidden markets

No market is switched off or hidden. Every row is still projected, priced and logged. What changed is how much of the model's lean each probability keeps, refit on the board logs (10/27-11/15, 28,600 settled pregame rows).

1. **One-sided markets are de-vigged.** DK only posts "Yes" on Double-Double and Triple-Double, so their price still carried the book's hold. We were measuring the model against a number that was too high: DD hit 0.77× the posted implied probability, TD 0.41×. The fair price now uses a power de-vig, fair = implied^γ, with γ 1.20 for DD and 1.32 for TD. Fit on the first half of the logs, tested on the second, it improves log-loss on both (DD 0.2723 → 0.2632, TD 0.0708 → 0.0596).
2. **Disagreement-aware weight on player props.** calibrated = market + k × w × (model − market), with w = exp(−(ln(proj / line) / 0.08)²). The model keeps its full weight near the line and less the further it disagrees, because big disagreements were mostly news the market had.
3. **Weights refit** with 1 and 2 in place (log-loss minimizing, 0.05 steps). Markets with under 500 rows are set halfway between the fit and the v5 value.
4. **OUT players aren't priced.** Availability 0 means no probability, instead of a 0 projection that made every under look like a lock.

| Market | v5 weight | v6.1 weight |
|---|---|---|
| Points | 0 | 0.65 |
| Pts+Reb+Ast | 0.05 | 0.85 |
| Pts+Reb, Pts+Ast | 0 | 0.75 |
| Assists | 0.25 | 0.65 |
| Blocks+Steals | 0.15 | 0.55 |
| Rebounds | 0.30 | 0.25 |
| Threes | 0.20 | 0.25 |
| Blocks | 0.30 | 0.15 |
| Spread | 0.20 | 0.15 |
| Reb+Ast | 0.20 | 0.05 |
| Steals | 0.75 | 0 |
| Double-Double | 0.70 | 0 |
| Triple-Double | 0.95 | 0 |
| Total, Moneyline | 0 | 0 |

Weights go up where the model is right near the line (points and its combos) and down where its lean has carried no information so far (steals, DD, TD). A 0 still prices the market at the de-vigged fair, so it can earn weight back at the next refit.

**Validation (fit through 11/08, tested 11/09-11/15):**

| | Log-loss | Flags | Flag ROI |
|---|---|---|---|
| Market | 0.6565 | | |
| v5 weights | 0.6575 | 471 | -18.7% |
| v6.1 | 0.6563 | 409 | +1.1% |

Shipped weights are refit on all days. In sample since 11/04: 905 flags at -0.4%, 5 losing days of 12. The fit mostly uses v4 probabilities, so refit weekly on v6 rows.

## 5. Calibration & pricing (reused verbatim from MLB/NFL — sport-agnostic)

`impliedProb`, `probToAmerican`, `evPerUnit`, `noVigProb`, `calibrateToMarket`,
`suggestedUnits` (quarter-Kelly stake sizing), the Negative-Binomial/Poisson/Gamma
Monte-Carlo primitives, and the whole "board log every candidate, settle it later,
retune `CALIB_KEEP` per category from real win-rate data" workflow port over
**unchanged**. `CALIB_KEEP` starts at a conservative uniform 0.40-0.50 for every NBA
category — Day-1 prior, same posture NFL took (MLB's per-category-tuned values took
months of settled bets to earn). Retune from the Stats tab once real graded volume
exists — do not hand-tune from vibes.

## 6. What's genuinely new vs. the MLB/NFL engines (don't try to reuse these)

1. **Pace as a shared, per-game multiplier** applied to both teams' counting stats
   at once (§3 step 3, §4) — no analog in NFL (play volume is more fixed) or MLB (no
   possession concept).
2. **Blowout-risk minutes reduction** (§3 step 1, §4) — a real NBA coaching pattern
   (garbage time) with no MLB/NFL equivalent.
3. **Back-to-back / rest-days as the dominant fatigue signal** (§4) — much stronger
   and much more common than NFL's short-week effect, and MLB has no equivalent at
   all (no true zero-rest scheduling quirk of comparable magnitude).
4. **A single unified per-player projector** instead of position-specific functions
   (§3) — NBA stat categories don't split by role the way NFL's passing/rushing/
   receiving or MLB's hitting/pitching do.
5. **Joint double-double/triple-double simulation** (§3 step 5) — a genuinely
   different technique (correlated multi-category Monte Carlo) vs. NFL's closed-form
   Anytime-TD union, needed because 3+ non-exclusive categories are involved.
6. **Daily cadence, not weekly** — Slate is keyed by calendar date like MLB, not by
   week like NFL, but NBA adds back-to-backs (§4) which MLB's daily cadence never
   produces (MLB teams get built-in rest via off-days/rotations in a way NBA
   schedules don't guarantee).

## 7. Known v1 simplifications (clearly marked in code, easy to extend)

Same posture as `INTEGRATION.md` §11 for the NFL app — deliberate scope cuts to ship
a working v1 fast, not bugs, each commented at its use site in `NBAApp.tsx`:

1. **Opponent-allowed-by-position/category splits are neutral (1.0×)** for
   rebounds/assists/threes/blocks/steals — only points uses a real opponent DRTG
   signal in v1. The plumbing (`ctx.oppReboundRateAllowed`, `ctx.oppAstAllowed`,
   `ctx.opp3ptPctAllowed`, etc.) is wired into every projection call and ready to
   receive real data once a verified per-category-allowed source is confirmed live.
2. **No live/in-game layer** (MLB's `fractionRemaining`/live-odds-reprice
   machinery) — pregame is where the model spends its effort, exactly like NFL's v1
   scope cut for the same reason (basketball's pace of state change makes live
   pricing valuable but pregame edge-finding is the higher-value place to start).
3. **`matchCurrentOdds`/line-refresh (CLV tracking) is ported but not wired into a
   UI button** — same as NFL's v1 note; the parsing functions it depends on already
   exist and are used elsewhere.
4. **Starter/bench minutes prior is depth-chart-rank-driven**, not learned from
   real rotation data beyond season/L10 MPG — a starting posture like everything
   else here, retune once the Stats tab has settled bets.
5. **`CALIB_KEEP` starts uniform ~0.40-0.50** for every category (§5) instead of
   MLB's category-tuned values, for the same "no settled-bet history yet" reason
   NFL's did.
6. **Back-to-back detection uses each team's own real schedule**
   (`fetchTeamSchedule`), which is a real signal, but travel distance/time-zone
   changes (the NBA equivalent of NFL's cross-country-travel flag) are **not**
   wired in v1 — the plumbing (`ctx.crossCountryTravel`) exists and defaults neutral.
7. **`player_field_goals`/`player_frees_made`/`player_frees_attempts`/
   `player_first_basket`/quarter markets are not wired** (§1) — same "ship the core
   props first" scope cut NFL made for CLV tracking.

## 8. What I could not verify from this environment

Exactly the caveat `INTEGRATION.md` gives for the NFL build: this was built in a
sandboxed environment with no network path to espn.com/the-odds-api.com, so none of
the ESPN NBA endpoint shapes above were confirmed live the way the NFL endpoints
were (verified August 2026). They follow the identical, well-documented URL
convention ESPN uses across every sport it serves (`site.api.espn.com/apis/site/v2/
sports/{sport}/{league}/...`, `sports.core.api.espn.com/v2/sports/{sport}/leagues/
{league}/...`) with `basketball/nba` substituted for `football/nfl`, and every
parser degrades to a neutral default instead of throwing if a field has moved — but
step 8 of `NBA_INTEGRATION.md` (real end-to-end testing) is where you'll find out if
anything has actually drifted, exactly like it was for the NFL rollout.

## 2026-12-01: v6.4 frozen as a pre-registered test (no model change)

- **The v6.4 engine and weights are frozen.** That covers Points 0.10, Assists 0.15, Steals 0.05, PRA 0.10 and Reb+Ast 0.05, with the disagreement weight.
  - Rows logged from 12/1 are untouched by any fit, so the review around 12/22 is a clean out-of-time evaluation.
  - That review is a checkpoint, not an automatic promotion.
  - `tests/nba-engine.test.ts` fails if any of 42 golden projections or probabilities changes.
- **Probability provenance and snapshots** are added around the engine (see `MODEL_GOVERNANCE.md`). They record how each probability was produced and never change one.
- **The ESPN parser now keeps shooting attempts:**
  - `fg3a`, `fga`, `ftm` and `fta` on game-log rows, plus the split halves in the box score.
  - The made counts the engine reads are unchanged.
  - This is input for the planned threes rebuild (3PA × regressed 3P%).
