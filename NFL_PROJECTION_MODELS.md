# NFL Edge Finder — Projection Methodology

This is the design spec for the NFL clone of MLB Edge Finder. It mirrors the MLB
engine's philosophy exactly: build a per-player/per-team base rate from real data,
walk it through a chain of contextual multipliers (matchup, weather, game script,
injuries, pace), convert the resulting mean into a probability distribution, price
it against the sportsbook's no-vig market, and blend model-vs-market by category
(`CALIB_KEEP`) because the model is unproven until the Stats tab has a settled
sample to calibrate against. Every constant below is a **starting prior**, tagged
for retuning — the same posture the MLB file takes ("reasonable but uncalibrated
until real data comes in").

## 1. Data sources (all browser/edge-function reachable, no paid API required)

| Source | Use | Access pattern |
|---|---|---|
| `site.api.espn.com` / `sports.core.api.espn.com` (ESPN hidden API) | schedule, scores, rosters, athlete gamelogs/splits, injuries, depth charts, team stats/standings | direct `fetch()` from the browser — ESPN's site API is public and CORS-open, same posture as `statsapi.mlb.com` in the MLB app |
| `api.the-odds-api.com` v4 | live player-prop + game-line odds | through the **existing `odds-proxy` edge function, unmodified** — it's already sport-agnostic (takes `path`/`query`, just change the sport key to `americanfootball_nfl`) |
| `api.open-meteo.com` | game-time weather at outdoor stadiums | direct `fetch()`, same call shape as MLB |
| `nflverse-data` GitHub releases (Next Gen Stats CSVs: `ngs_{year}_{passing,rushing,receiving}.csv.gz`) | optional advanced-metrics enhancer (air yards, aDOT, separation, time-to-throw, YAC over expected) — the NFL equivalent of the Statcast layer | through a new **`nfl-stats-proxy`** edge function (generic `?url=` passthrough + gzip inflate, mirrors `statcast-proxy`) |

Nothing here needs a paid key except The Odds API, which the project already pays
for and already proxies generically.

### ESPN endpoints actually used

```
Scoreboard/schedule : site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?week={w}&seasontype={st}&year={yr}
Team list           : site.api.espn.com/apis/site/v2/sports/football/nfl/teams
Roster               : site.api.espn.com/apis/site/v2/sports/football/nfl/teams/{teamId}/roster
Athlete gamelog       : site.web.api.espn.com/apis/common/v3/sports/football/nfl/athletes/{athleteId}/gamelog
Athlete splits        : site.web.api.espn.com/apis/common/v3/sports/football/nfl/athletes/{athleteId}/splits
Team injuries         : sports.core.api.espn.com/v2/sports/football/leagues/nfl/teams/{teamId}/injuries
Depth chart           : sports.core.api.espn.com/v2/sports/football/leagues/nfl/seasons/{yr}/teams/{teamId}/depthcharts
Standings (PF/PA)     : site.api.espn.com/apis/v2/sports/football/nfl/standings?season={yr}
Boxscore (settling)   : site.api.espn.com/apis/site/v2/sports/football/nfl/summary?event={eventId}
Player search          : site.api.espn.com/apis/search/v2?query={name}&limit=20&type=player
```

Player search powers the Player Analysis tab's free-text lookup (any NFL player,
not just this week's featured slate players). It's ESPN's cross-sport search —
results are filtered client-side to `defaultLeagueSlug === "nfl"` to drop
name collisions from other sports/leagues (NCAAF, soccer, etc.), and each
hit's `subtitle` (the player's current team full name, e.g. "Kansas City
Chiefs") is resolved back to our internal ESPN team id by a nickname match
against `TEAMS`. Verified live August 2026.

NFL doesn't run daily like MLB — it runs by **week**. The Slate tab is keyed by
`(seasonType, week)` instead of a calendar date: `seasonType` 1 = preseason, 2 =
regular season, 3 = postseason. A small date→week resolver defaults to "the
current week" the way MLB defaults to "today."

### The Odds API — sport key & markets

Sport keys: `americanfootball_nfl` (regular/postseason) and
`americanfootball_nfl_preseason` (Aug). Game lines: `h2h`, `spreads`, `totals`
(identical to MLB — reuse `GAME_MARKETS` unchanged). Player props (confirmed
market key strings):

```
Passing:   player_pass_yds, player_pass_tds, player_pass_interceptions,
           player_pass_completions, player_pass_attempts, player_pass_longest_completion
Rushing:   player_rush_yds, player_rush_tds, player_rush_longest
Receiving: player_receptions, player_reception_yds, player_reception_tds, player_reception_longest
Touchdown: player_anytime_td, player_first_td, player_last_td
Kicking:   player_kicking_points, player_field_goals
Defense:   player_sacks, player_tackles_assists, player_defensive_interceptions
```

## 2. Team scoring model (game lines: Moneyline / Spread / Total)

MLB modeled each team's runs as an overdispersed count (Negative Binomial,
`RUNS_PHI=2.0`) and cross-tabbed home×away over a run grid to get win/total/RL
probabilities. NFL scoring is lumpier (TD=6/7/8, FG=3, safety=2) but the same
two-team-NB-grid approach works and stays explainable:

```
teamLambda = LG_PPG * offRating * oppDefRating * homeFieldMult * paceMult
offRating  = team points-for/game ÷ league-avg PPG (last-8-game weighted blend, like MLB's L15)
oppDefRating = opponent points-against/game ÷ league-avg PPG
homeFieldMult = 1.015 (home), 0.985 (away) — small, well-documented NFL home edge (~1-1.5 pts)
paceMult   = team plays/game ÷ league-avg plays/game (fast/slow-pace teams shift both teams' totals)
```

`LG_PPG ≈ 22.0` (prior — retune from settled Stats data). Points/game variance
runs well above Poisson (`phi = var/mean`, prior `NFL_PTS_PHI = 6.5`, i.e. team
points variance ≈ 6.5× the mean — retune once games settle). Grid the same way
`gameProbs`/`jointGameProbs` do in MLB (0..70 in steps of 1, since football
scores are integers), producing:

- **Moneyline**: `P(home points > away points)` (+ push handling for ties, which
  exist in the NFL — unlike MLB).
- **Spread**: `P(home margin > -spread)` via the margin-of-two-NB-variables grid
  (`marginProb` ports directly).
- **Total**: `P(final total > line)` off the same joint grid (`jointGameProbs`
  ports directly, generalized for the live/in-game case using elapsed-game
  fraction instead of innings-remaining).

Injuries feed in as an explicit multiplier on `offRating`/`oppDefRating`: a
starting QB out is the single biggest single-player value swing in football —
see §6.

## 3. Player projection models by position

Every position follows the MLB pattern: **season rate, shrunk toward a league
prior for thin samples** (`shrinkRate`/`shrinkValue`, reused verbatim) **blended
with a recent-form window** (last 4 games instead of MLB's L15 — an NFL season is
17 games, not 162, so the recency window has to be much shorter), then multiplied
by matchup/weather/game-script/injury adjustments, then converted to a
distribution and priced.

### Quarterback (QB)

| Prop | Base rate | Mean formula | Distribution |
|---|---|---|---|
| Pass Attempts | attempts/game | `season attempts/g` blended with L4, × `gameScriptMult` (trailing teams pass more, leading teams run more — derived from Vegas spread: team expected to trail throws more) | Negative Binomial, `phi≈1.3` |
| Pass Completions | attempts × comp% | `attempts × compPct`, compPct adjusted by opponent pass defense comp% allowed | NB, `phi≈1.2` |
| Pass Yards | attempts × Y/A | `compAtt × yardsPerCompletion` (more stable than attempts×Y/A directly — mirrors MLB's per-AB decomposition for hits/TB) adjusted by opponent pass-yards-allowed/game vs league avg, weather (wind ≥15mph knocks down deep passing, heavy rain/snow knocks down all passing — same shape as MLB's `calculateWeatherAdjustment` but keyed off wind speed + precip type, no "hot ball travels further" HR-style term) | NB, `phi≈2.2` (game-to-game QB yardage is far more volatile than a single rate stat) |
| Pass TDs | TD rate per attempt | `attempts × (szn TD/att blended w/ L4) × oppPassTDAllowedMult × redZoneMult` | Poisson/NB, `phi≈1.4` |
| INTs | INT rate per attempt | `attempts × (szn INT/att) × oppDefTakeawayMult × pressureMult` (pressure proxy = opponent sack rate, since pressure forces bad throws) | Poisson |
| Longest completion | correlated with pass yards & opposing secondary big-play rate allowed | empirical percentile off the yards distribution (same trick MLB uses to back into hit-type fractions from TB) | derived, not simulated independently |
| Rush Yards/Rush TDs (mobile QBs) | same RB formula, gated to QBs with meaningful career rush share | see RB | NB |

`gameScriptMult` is the one genuinely new concept vs. MLB (baseball has no
game-script analog): pull the Vegas spread for the QB's team, convert it to
implied point differential, and scale pass-attempt share up/down from a league
baseline (e.g. team favored by 7+ → pass-attempt mult ≈0.93; team underdog by 7+
→ ≈1.07). This directly extends the "de-vig, don't just take the raw market"
philosophy MLB already applies to the odds side — here it's applied to play-calling.

### Running Back (RB)

| Prop | Mean formula | Distribution |
|---|---|---|
| Rush Attempts | season carries/g blended w/ L4, × `touchShareMult` from current depth chart (a committee backfield caps any one RB's ceiling — pull depth chart, not just season average, exactly the way MLB pulls the *posted* lineup instead of trusting a static roster) × inverse game-script (leading teams run more) | NB, `phi≈1.3` |
| Rush Yards | `attempts × YPC`, YPC adjusted by opponent run-defense yards/carry allowed vs league avg, O-line-strength proxy (team YPC over league avg, same shape as MLB's team-run-environment factor) | NB, `phi≈2.0` |
| Rush TDs | `attempts × goal-line-share × oppRunTDAllowedMult` — goal-line/red-zone carry share is pulled from recent game logs (red-zone touches ÷ red-zone team plays), the single highest-leverage RB input | NB |
| Receptions / Rec. Yards | target share × team pass attempts (RB receiving work rides the *team's* passing volume, so it inherits `gameScriptMult` from the QB side) | NB |

### Wide Receiver / Tight End (WR/TE)

| Prop | Mean formula | Distribution |
|---|---|---|
| Receptions | `targets × catchRate`, targets = season target-share × team pass attempts (this ties every WR/TE prop to the SAME team pass-volume number the QB props use — one consistent pace/game-script read across the whole game, exactly mirroring how MLB's hitter and pitcher props both key off the same `lambdaH`/`lambdaA` team run environment) | NB, `phi≈1.6` |
| Receiving Yards | `targets × yardsPerTarget` (yardsPerTarget baked from aDOT × catchRate × YAC — when the optional NGS layer is present, aDOT/YAC-over-expected refine this the same optional-enhancer way Statcast's xwOBA/barrel% refine MLB's hit/TB/HR rates) adjusted by opponent pass-yards-allowed-to-position vs league avg | NB, `phi≈2.4` |
| Receiving TDs | `targets × redZoneTargetShare × oppPassTDAllowedMult` | NB |
| Longest reception | derived from the yards distribution's upper tail, same as QB's longest completion | derived |

### Kicker (K)

| Prop | Mean formula |
|---|---|
| Kicking Points | `impliedTeamPoints × (1 − redZoneTDRate) × fgPointsPerDrive` — i.e., a kicker's ceiling is capped by how often his OWN offense scores TDs instead of settling for FGs, so this is the one prop that's a *negative* function of the team's red-zone efficiency, not a positive one. Weather (wind, cold) and stadium (dome vs. outdoor) cut into long-FG make% the way MLB's weather layer cuts into HR distance. |
| Field Goals Made | `driveCount × fgAttemptRate × makePct(distance-adjusted)` |

### Defense/Special Teams (DST) — team-level prop, not a single player

| Prop | Mean formula |
|---|---|
| Sacks | `oppSackRateAllowed × oppPassAttempts` |
| Def. Interceptions | `oppINTThrowRate × oppPassAttempts` |
| Points Allowed / Fantasy DST score | direct function of the opponent's `teamLambda` from §2 — DST is the mirror image of the opponent's offense, so it should NEVER be projected independently of the game-line model (a common mistake in cheap DFS tools) |

## 4. Adjustment layers (the multiplier chain — mirrors MLB's calculate* functions)

Each ported 1:1 in spirit from an MLB function, NFL-flavored:

- `calculateOppDefenseAdjustment` (↔ MLB `calculateOppPitchingAdjustment`): opponent's position-specific yards/TDs-allowed vs league average, innings-weighted... here, **snap-share weighted** — if the primary defender for that WR's role (e.g. the CB likely covering him, from ESPN's depth chart) is out hurt, blend toward the backup's/team's aggregate allowed rate instead of just the starter's, exactly the way MLB falls back from starter-FIP to team-RA/G when the starter sample is thin.
- `calculateWeatherAdjustment`: wind (passing yards/deep TDs down, FG range down), temperature (cold suppresses passing efficiency mildly, has ~no effect on rushing), precipitation (turnover rate up, passing down, rushing share up) — dome/retractable-roof stadiums get `dome:true` and skip this layer entirely, same boolean MLB uses per park.
- `calculateGameScriptAdjustment`: NEW vs MLB — derived from the Vegas spread for that team, shifts pass/rush attempt shares. This is the single most important NFL-specific addition, because unlike MLB's fairly fixed 4 AB/PA-per-game structure, NFL play-calling volume is highly game-state-dependent.
- `calculateInjuryAdjustment`: NEW vs MLB (MLB only has same-day scratches via posted lineups; NFL has a graded weekly injury report — Questionable/Doubtful/Out). Pulled from the ESPN injuries endpoint: `Out`/injured-reserve → player excluded from the slate entirely (same treatment as an MLB scratch); `Doubtful` → heavy shrink toward backup usage; `Questionable` → light shrink. A starting-QB injury additionally re-runs the team's `offRating` in §2, because it changes the whole game environment, not just one prop.
- `calculateRestTravelAdjustment`: small, well-documented mult for short weeks (Thursday night off a Sunday game) and cross-country travel — MLB has no analog (every game is daily-cadence), this is purely additive for NFL.
- `calculateRecentFormAdjustment`: L4-game blend, same shrinkage math as MLB's L15 (`blendRate`, `MIN_L15_AB`-style gate — rename to `MIN_L4_SNAPS`), just a shorter window because the season is shorter.

### v3 (nfl-v3-2026-10-27): opponent positional matchups

Backend only; nothing on the page changes. Edge Finder computes everything itself and depends on no other project. Code: `src/sports/nfl/matchups.ts`, wired through `loadGameDetail` (`d.matchups`), `playerCtx` (`ctx.mx`) and the projectors in `engine.ts`. The approach (opponent strength and weakness by position, from summed exposures) is the one the NFL Matchup Lab research uses.

- **Source.** nflverse's public weekly stat files, `stats_team_week_{season}.csv` (team passing per game) and `stats_player_week_{season}.csv` (per player per game, with position). They're fetched through Edge Finder's own `nfl-stats-proxy` function, because a browser can't read GitHub release downloads directly. nflverse updates them during the season, so there's no manual refresh. Data is cached in the browser for 6 hours.
- **Sample.** For a game in week N, each opponent is profiled from weeks 1 to N-1 only. Postseason uses nflverse weeks 19 to 22, and preseason gets no adjustment. Rates are summed numerators over summed denominators.
- **Shrinkage.** Each rate is shrunk toward the league rate over the same weeks: `(num + k·lg) / (den + k)`. Efficiency rates use the research minimum samples. TD and INT rates use a heavier prior (120 to 250 opportunities) because they are rare events. Each result is a multiplier, opponent rate / league rate, clamped in the engine.
- **QB:** completion % allowed × yards per completion allowed (together, yards per attempt allowed, applied once; v2 applied its factor to completions and again to yards), pass TDs per attempt, INTs per attempt.
- **RB:** yards and TDs per RB carry allowed, catch rate, yards and TDs per RB target allowed.
- **WR / TE:** catch rate, yards per target and TDs per target allowed to that position group specifically (v2 used the team-wide pass yards allowed per game for every position, and never adjusted receptions).
- **DST:** the opposing offense's sacks per dropback and INTs per attempt.
- **Fallback.** If the files can't load, or the game has no earlier weeks (week 1), every multiplier is null and that game uses its v2 inputs.
- **Volume.** Pass and rush volume is unchanged: game script and implied team points still drive it.
- **Calibration.** It starts fresh under the v3 model version, the same way as MLB.

### v4 (nfl-v4-2026-11-12): replay-fit priors, QB volume from starts, team totals

**How it was fit.**
- The 2025 regular season was replayed week by week from nflverse box scores (weekly player stats, plus play-by-play for the "longest" stats). Each game's inputs came only from earlier weeks, built the way `context.ts` and `fetchAthleteGamelog` build them.
- Featured players followed the page's depth-chart picks: the QB who started, RB1-2 and WR1-3 by recent usage, TE1, and K.
- The replay reproduces the app: on the 2026 board, app projections / replay projections have a median of 1.000 in every market.
- Settings were fit on 2025 and checked on 2026 weeks 1-9, which were held out.

**What v3 got wrong (2025 replay and 2026 held out).**

| Market | Issue | Actual / projected |
|---|---|---|
| QB volume | About 6% low overall; bottom fifth 1.45-1.5. A QB's per-game average and prior counted backup games, so a backup thrust into a start (Minshew 6.4 att vs a 34.5 line, Milton 6 vs 31.5) or a QB with partial games was badly under-projected. | 1.05-1.08 |
| Pass TDs | Bottom fifth very low | 2.0 |
| INTs | Bottom fifth very low | 3.4 |
| Anytime TD | 20% low overall; low-volume players far too low (bottom fifth 2.9-3.5), from shrinking TD rates toward small own samples and an NB spread wider than reality | 1.21-1.23 |
| Longest Reception | Too high: v3 shrank 60 games toward the role prior, so it was always about the prior (WR1 32) | 0.86 overall, top fifth 0.80 |
| Field Goals Made | Too low | 1.12-1.15 |
| Pass Yards spread | var/mean 30, not 20 | — |
| Receiving Yards spread | var/mean 30, not 22 | — |
| Rushing Yards spread | var/mean 27, not 20 | — |

**Changes.** All values are in `V4` / `NB_PHI` in `engine.ts`.

- **QB volume (starts only).** Volume uses his starts this season: games with 15+ attempts (`season.qbAtt`, every game's attempts, added in `data.ts`). It shrinks 4 starts toward his last-season per-start average when he had 3+ starts, otherwise toward 30 attempts. A depth-chart starter with no starts projects as a starter. Recent-form weight is 0.15.
- **Hierarchical priors.** A player's last-season rate, used as the prior, is itself shrunk toward the league / role default, with the same weight as the rate it feeds (`priorRate(..., k)`). Three backup games can't set a starter's completion %, INT rate or rush-TD rate any more. This one change doubled the Pass TD, INT and Anytime TD gains.
- **Rates and volume.**
  - QB: comp% / yds per completion shrink 60 attempts; TD / INT 150.
  - RB carries: shrink 3 games, recent weight 0.30, default share RB1 0.65 / RB2 0.20.
  - Targets: shrink 3 games, recent weight 0.45, default share WR1 0.16 / WR2 0.13 / WR3 0.06 / TE 0.14 / RB 0.07, catch rate and yds/target shrink 30.
  - TD rates: shrink 60.
  - Goal-line share: RB1 1.0 / RB2 0.85.
  - QB rush-TD prior 0.20/g.
- **Longest stats.** Shrink 8 games (was 60) toward his last-season average (itself shrunk 8 games) or the role prior × 0.9.
- **Team implied total.** From the market: total / 2 − spread / 2. Means scale by (team total / 22.25)^e, with exponents:

  | Input | e |
  |---|---|
  | Pass attempts | 0.3 |
  | Yards per completion | 0.2 |
  | Pass-TD rate | 0.3 |
  | INT rate | −0.2 |
  | Targets | 0.3 |
  | Rec-TD rate | 0.5 |
  | Rush TDs | 0.8 |
  | QB rush TDs | 0.8 |

  Rushing volume and kicking showed no effect. In v3, high-total games ran 4-7% above projection and low-total games 2-4% below. This is shown as "team total" in the QB math panel.
- **Kicker.** FG make rate 0.88 (was 0.85); extra points ×0.9.
- **Distributions (variance / mean; 1 = Poisson).**

  | Market | v3 | v4 |
  |---|---|---|
  | Pass yds | 20 | 27 |
  | Pass att | 3.0 | 2.0 |
  | Completions | 2.0 | 1.6 |
  | Pass TDs | 1.4 | Poisson |
  | INTs | 1.3 | Poisson |
  | Longest completion | 7 | 5 |
  | Rush yds | 20 | 27 |
  | Longest rush | 6 | 7 |
  | Receptions | 1.4 | 1.3 |
  | Rec yds | 22 | 30 |
  | Rush / rec TDs (and Anytime TD) | 1.5 | Poisson |
  | Kicking points | 3.5 | 2 |
  | FG made | 1.3 | Poisson |

**Validation (held-out 2026 weeks 1-9, log-likelihood gain per game vs v3).**

| Market | Gain | z |
|---|---|---|
| Pass Attempts | +0.28 | 3.9 |
| Pass Completions | +0.25 | 3.2 |
| Pass Yards | +0.24 | 3.3 |
| Pass TDs | +0.11 | 2.9 |
| INTs | +0.11 | 2.7 |
| Kicking Points | +0.07 | 3.9 |
| Receiving Yards | +0.066 | 5.0 |
| Longest Rush | +0.052 | 4.1 |
| Longest Completion | +0.046 | 2.0 |
| Anytime TD | +0.041 | 4.6 |
| Longest Reception | +0.039 | 4.7 |
| Rush Yards | +0.039 | 2.4 |
| FG Made | +0.038 | 4.3 |
| Receptions | +0.026 | 3.1 |

- Every market is better.
- QB volume actual / projected is about 1.00, and the bottom-fifth miss is gone (1.51 → 1.08).
- Anytime TD goes from 1.21 to 1.04.
- On the 17-game live board, log-loss across all markets goes from 0.692 (v3) to 0.679. The market's no-vig price is 0.651, so the model still trails the market on the board.

**Known limits.**
- Low-usage receivers and backs whose role suddenly grows are still under-projected. Box-score usage alone can't see a role change before it shows up.
- There is no snap / route data.
- CALIB_KEEP is unchanged until v4 board logs build up week by week.

## 5. Calibration & pricing (reused verbatim from MLB — sport-agnostic)

`impliedProb`, `probToAmerican`, `evPerUnit`, `noVigProb`, `calibrateToMarket`,
`suggestedUnits` (quarter-Kelly stake sizing), the Negative-Binomial/Poisson/Gamma
Monte-Carlo primitives, and the whole "board log every candidate, settle it
later, retune `CALIB_KEEP` per category from real win-rate data" workflow port
over **unchanged**. `CALIB_KEEP` starts at a conservative uniform 0.4-0.5 for
every NFL category (vs. MLB's per-category-tuned values, which took months of
settled bets to arrive at) — this is explicitly a Day-1 prior, and the Stats tab
is what lets it get tuned the same way MLB's did.

## 6. What's genuinely new vs. the MLB engine (don't try to reuse these)

1. **Game script** (§4) — no baseball analog.
2. **Graded weekly injury report** driving both player AND team-level projections.
3. **Weekly cadence** (Slate keyed by week, not date) and **bye weeks** (a team
   simply has no game that week — the slate for that team is empty, not an error).
4. **Depth-chart-driven touch share** for RB/WR (MLB has a *lineup*, which is a
   strict batting order; NFL has a depth chart, which is a soft usage prior that
   the recent-snap-share data should override when it disagrees — the season is
   too short to wait out a stale depth chart).
5. **Ties** in the game-line model (rare, but the grid math has to allow
   `home == away` as a genuine outcome, not just a rounding push).

## v4.1 (nfl-v4.1-2026-11-16): Anytime TD de-vig

Anytime TD is one-sided (DK posts only "Yes"), so its posted price still carried the hold, and the model was being calibrated toward a number that was too high. On 256 settled ATD board rows, players scored at 0.865× the posted implied probability. The fair price is now implied^1.12 (power de-vig, core/math oneSidedFair). The sample is small, so refit as NFL rows build up. Nothing else changed; calibration weights stay until there are enough v4 rows to refit.

## v4.3 (nfl-v4.3-2026-11-30): props conditional on playing, weights refit

- **Props conditional on playing.** A prop is void on a DNP, so his own prop projections no longer scale by expected availability: questionable 0.85 → 1, doubtful 0.30 → 0.9, OUT 0. `propPlayFactor` in engine.ts; the analysis view shows it.
- **Weights set to the measured information slope**, the NBA and NHL method. All v4 rows 11/15-11/30, about 2,500 rows: pooled +0.11 ± 0.11. Receiving Yards +0.27 ± 0.25 → 0.15; Kicking Points +1.96 ± 0.64 (41 rows) → 0.15; Receptions −0.13 ± 0.24 → 0.05; everything else 0.10. The 0.35-0.45 weights before had no measured basis, and NFL flags lost 10% over 541 bets, 11/22-11/30.
- **Biases seen on 16 games, not yet corrected** (too few games). Actual/projected: Receiving Yards 1.16, Receptions 1.06, Field Goals Made 1.13, Pass TDs 0.77. These need the nflverse replay (see the 11/30 review).

## v4.4 (nfl-v4.4-2026-12-01): Option A, production at the market

- **Production weights 0 for every market.** Pricing comes from the consensus where at least 2 other books price both sides of the line, else DK no-vig. Anytime TD uses its one-sided de-vig.
- **Why.** Held out of time, the weighted markets measured +0.12 ± 0.21 (9 games) and +0.06 ± 0.16 (12 games), game-clustered. That isn't enough to support any weight. At full weight the raw model is far worse than the market: −45 ± 18 log-loss per 1,000 rows.
- **The v4.3 weights become the shadow policy** (`SHADOW_KEEP`, label `nfl-v4.3-weights`). They are logged on every row as `shadowP` and scored on the same rows, but never shown as a flag.
- **The projection and raw probability are unchanged** and are still shown and logged.
- **The way forward** is the planned rebuild, not weight tuning: the nflverse season replay, dispersion, and an opportunity budget. The promotion gate is in `MODEL_GOVERNANCE.md`.

## v4.5 (nfl-v4.5-2026-12-01): anchored on DraftKings' own no-vig

- **The consensus is still computed and logged** on every row (`fairP`, `fairBooks`, `fairBookKeys`), but it is no longer the production anchor.
- **Why:** it has shown no information over DK no-vig in NFL (+0.26 ± 0.95 log-loss per 1,000 rows, 16 games).
- **This matches the shared probability engine's NFL source order.**
- **The consensus becomes the anchor only by passing the promotion gate.**
