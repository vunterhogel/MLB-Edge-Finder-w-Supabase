/* NBA projection engine. Methodology: NBA_PROJECTION_MODELS.md (v4: role model + fitted shapes, replay-validated). */
import { clamp, evPerUnit, gaussian, hashSeed, impliedProb, negativeBinomialPMF, noVigProb, poiCdf, probToAmerican, runMonteCarlo, sampleNegBin, sampleShiftedGammaCount, withSeededRng, disagreementWeight, oneSidedFair } from "../../core/math";
import { NBA_PTS_PHI } from "./config";

export function probabilityOver(family, line, side, seed, params) {
  let over;
  if (family === "poisson") over = 1 - poiCdf(Math.floor(line), params.mean);
  else over = runMonteCarlo(() => sampleNegBin(params.mean, params.phi), line, "over", seed);
  return side === "over" ? over : 1 - over;
}


// per-market calibration: DAY-1 PRIOR. No settled-bet history for basketball yet, so every
// category starts at a conservative, uniform "trust the market a lot" weight — same posture
// NFL launched with. Retune per-category from the Stats tab; don't hand-tune from vibes.
export const MODEL_VERSION = "nba-v6.5-2026-12-22";   // v6.5: weights only, a uniform 0.10 on every player prop (projections and raw probabilities identical to v6.4). v6.4: props conditional on playing, blowout minutes half weight, stl/blk/ast rate calibration, weights refit. v6.3: priced against the market consensus of other books (core/consensus.ts). v6.2: weights = measured information of the model lean (all 0 for now). v6.1: calibration refit (one-sided de-vig, disagreement-aware weights, OUT not priced). Bump on every model change (part of every board-log id). v3: opponent defense by position + real pace (matchups.ts). v4: role/minutes model, fitted spreads, points shape. v5: role settings refit on two seasons (bench minutes), DD/TD sim refit, fitted CALIB_KEEP. v6: starter signal = started his last game (+ depth-chart spot starters), role settings refit on that signal, steals/blocks shrink

/* v5: fitted on the 10/28-11/11 board logs (21.4k prop rows, 110 games), using v5's own probabilities for those
   games: the weight on the model that best predicts results by log-loss, rounded to 0.05. 0 = the model's lean
   adds nothing beyond the DraftKings no-vig price in that market yet (Points, Pts+Reb, Pts+Ast, game total,
   moneyline), so it produces no edge there. Only Double-Double and Triple-Double held up when fit on week 1 and
   tested on week 2; the rest are small-sample fits. Turnovers had no board rows and keep their old value.
   Refit as v5 board logs build up. */
/* v6.1 (2026-11-16) calibration, refit on the board logs 10/27-11/15 (28,600 settled pregame rows):
   1. One-sided markets de-vigged (ONE_SIDED_GAMMA): DD / TD were being priced against DK's posted Yes price with
      the hold still in it (DD hit 0.77x implied, TD 0.41x), so a model lean toward Yes looked like edge that wasn't.
   2. Disagreement-aware weight on player props (CALIB_TAU, core/math disagreementWeight).
   3. CALIB_KEEP refit with 1 and 2 in place (log-loss minimizing, 0.05 steps). Markets with < 500 rows are set
      halfway between the fit and the v5 value (small samples). A weight of 0 = the model's lean in that market
      carries no information beyond the market yet (it still prices and logs; it can earn weight back).
   Out of sample (fit through 11/08, tested 11/09-11/15): log-loss 0.6563 vs market 0.6565 (v5 weights 0.6575),
   flags 409 at +1.1% ROI vs 471 at -18.7%. Fitted mostly on v4 probabilities: refit weekly on v6 rows. */
/* v6.2 (2026-11-19): weights set to the information the model's lean has actually carried, measured directly.
   For each market: regress (result - no-vig) on (model raw - no-vig), clustered by player-game. The slope is the
   share of the model's disagreement with the line that shows up in results, which is the log-loss-optimal weight
   for this calibration form. Board logs 10/28-11/18, v4 + v5 + v6 probabilities (about 18,000 settled over-side rows):
     pooled across props -0.004 +/- 0.043, no market reliably different (Assists +0.19 +/- 0.14, Rebounds +0.09
     +/- 0.14, Points -0.08 +/- 0.12, PRA -0.12 +/- 0.12, Threes -0.16 +/- 0.15; v6 alone: Threes -1.07 +/- 0.31).
   Shrinking each market toward the pooled value (empirical Bayes) gives 0 everywhere. So every NBA market now prices
   at the no-vig market (one-sided DD / TD at their de-vigged fair): the model still projects, every row is still
   priced and logged with its raw probability, and a market gets weight back the moment its slope turns positive.
   Why v6.1 flooded unders: its weights (0.65-0.85 on points markets) were fit mostly on v4 probabilities and passed
   v6's systematic under lean (raw P(over) averaged 0.04 below the market, while overs hit at the market rate)
   straight into the flags: 306 of 317 tracked v6.1 bets were unders. */
export const CALIB_TAU = 0.08;
export const ONE_SIDED_GAMMA = { "Double-Double": 1.20, "Triple-Double": 1.32 };
/* v6.4 (2026-11-30) refit, same method, on every v6-model row 11/15-11/30 (17,700 rows; reference = the
   multi-book consensus where it exists, else DK no-vig): pooled +0.045 +/- 0.064, between-market spread 0.13.
   Assists +0.46 +/- 0.20, PRA +0.26 +/- 0.19, Points +0.18 +/- 0.18, Reb+Ast +0.13 +/- 0.20, Steals +0.14 +/- 0.50,
   Threes -0.54 +/- 0.22 (the lean points the wrong way: planned rebuild of the threes probability), the rest
   near 0. Empirical-Bayes shrunk, rounded to 0.05. These came from probabilities with the availability bug in
   them (fixed in v6.4), so refit after a week of v6.4 rows. */
/* v6.5 (2026-12-22 checkpoint, tools/replay/reports/boardlog-nba-2026-12-22.md). The pre-registered v6.4 weights
   failed their screen (weighted markets +0.454 +/- 0.333, lower bound -0.093 vs 0.048): Assists, the largest weight,
   went +0.83 / -0.73 / -1.44 by week. The lean over all props held steady: pooled +0.472 +/- 0.215 (weeks +0.53,
   +0.52, +0.58), between-market sd 0.16 (per-market differences mostly noise), and it predicts DK's move to the
   T-30 price in every market (+0.054 +/- 0.008). So v6.5 drops the per-market choice: 0.10 on every player prop,
   game lines stay 0. Pre-registered prospective test 12/23-1/12; shadow = a uniform 0.20 (the next step); rollback
   = v6.4 (CALIB_KEEP_V64). Uniform was chosen after seeing the data, which is why it gets a fresh window. */
export const CALIB_KEEP_V64 = {
  "Points": 0.10, "Rebounds": 0.00, "Assists": 0.15, "Three-Pointers Made": 0.00, "Steals": 0.05, "Blocks": 0.00, "Turnovers": 0.00,
  "Pts+Reb+Ast": 0.10, "Pts+Reb": 0.00, "Pts+Ast": 0.00, "Reb+Ast": 0.05, "Blocks+Steals": 0.00,
  "Double-Double": 0.00, "Triple-Double": 0.00, "Spread": 0.00, "Total": 0.00, "Moneyline": 0.00,
};
export const PROP_WEIGHT_V65 = 0.10, SHADOW_PROP_WEIGHT_V65 = 0.20;
const GAME_LINE_TYPES = new Set(["Spread", "Total", "Moneyline"]);
export const CALIB_KEEP = Object.fromEntries(Object.keys(CALIB_KEEP_V64).map((t) => [t, GAME_LINE_TYPES.has(t) ? 0 : PROP_WEIGHT_V65]));
export const CALIB_KEEP_DEFAULT = 0.0;
export function keepFor(type) { return (type != null && CALIB_KEEP[type] != null) ? CALIB_KEEP[type] : CALIB_KEEP_DEFAULT; }
const NO_TAU = new Set(["Double-Double", "Triple-Double", "Spread", "Total", "Moneyline"]);
export function calibrateToMarket(p, market, type, proj = null, line = null) {
  return calibrateWithKeep(keepFor(type), p, market, type, proj, line);
}
// the same calibration at any weight (the v6.5 shadow prices it at 0.20)
export function calibrateWithKeep(keep, p, market, type, proj = null, line = null) {
  if (p == null || market == null) return p;
  const w = proj == null || NO_TAU.has(type) ? 1 : disagreementWeight(proj, line, CALIB_TAU);
  return clamp(market + keep * w * (p - market), 0.001, 0.999);
}

/* ============================================================
   TEAM SCORING MODEL — game lines (Moneyline / Spread / Total)
   Doc §2. Two-team Negative Binomial grid, same shape as MLB's
   run grid / NFL's points grid, tuned for NBA: bigger grid (NBA
   teams routinely score 90-140), much lower relative overdispersion
   (NBA_PTS_PHI=1.3 vs NFL's 6.5), and a shared pace multiplier
   applied once to BOTH teams rather than per-team.
   ============================================================ */
export function teamPtsPmf(k, lambda) { return negativeBinomialPMF(k, Math.max(lambda, 1e-6), NBA_PTS_PHI); }
export function gameProbs(lh, la) {
  const N = 180; let pH = 0, pA = 0, pT = 0;
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const pr = teamPtsPmf(i, lh) * teamPtsPmf(j, la);
    if (i > j) pH += pr; else if (j > i) pA += pr; else pT += pr;
  }
  return { home: pH + pT / 2, away: pA + pT / 2, tie: pT, totalLambda: lh + la };   // tied after 48 -> OT, ~50/50
}
export function jointGameProbs(lhEff, laEff, hc, ac, totalLine) {
  const N = 180; let pH = 0, pA = 0, pT = 0, over = 0, under = 0;
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const pr = teamPtsPmf(i, lhEff) * teamPtsPmf(j, laEff);
    const hs = hc + i, as = ac + j;
    if (hs > as) pH += pr; else if (as > hs) pA += pr; else pT += pr;
    if (totalLine != null) { const tot = hs + as; if (tot > totalLine) over += pr; else if (tot < totalLine) under += pr; }
  }
  return { home: pH + pT / 2, away: pA + pT / 2, tie: pT, over, under };
}
export function marginProb(lhEff, laEff, hc, ac, cmp) {
  const N = 180; let p = 0;
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    if (cmp((hc + i) - (ac + j))) p += teamPtsPmf(i, lhEff) * teamPtsPmf(j, laEff);
  }
  return p;
}

/* ============================================================
   PLAYER PROJECTION — v4 role model (doc §3, "v4" section)
   Validated by replaying 2024-25 (tuning) and 2025-26 (held out) game by game from hoopR box scores,
   each player's inputs built only from games before that night, same as the page.
   ============================================================ */
// minutes and per-minute rates from the player's own games: this season's games count by recency (a game's
// weight halves every V4.minHalfLife games for minutes, every V4.rateHalfLife for rates), and last season's
// average is an anchor worth a fixed number of recent games, so a real role change (a young player's
// minutes growing, a veteran's shrinking) shows up within a few games instead of being held back by last
// season. A team change discounts last season (and in-season games for a former team). Players with under
// 10 games last season fall back to the season before. Fitted on 2024-25; see NBA_PROJECTION_MODELS.md.
// v5 values: refit on 2024-25 + 2025-26 together and checked on 2026-27 to date (out of time). v4 (fit on
// 2024-25 alone) projected bench players' minutes ~3-7% high; v5's bench/starter role prior fixes that.
// v6: refit with the starter signal the app actually has pregame (did he start his LAST game), not "did he
// start tonight" (box-score truth, which v5 was tuned on and which made it lean too hard on the flag).
export const V4 = {
  minHalfLife: 2,       // games (v5: 3)
  priorMinGames: 0.5,   // last season's minutes average counts as this many recent games
  rateHalfLife: 25,     // games (rates are far more stable than minutes) (v5: 50)
  priorRateGames: 10,   // last season's per-minute rates count as this many games of his minutes
  teamChange: 0.25,     // last-season (and former-team) weight after a team change
  roleMpg: { starter: 28, bench: 12 }, roleGames: 0.1, // fallback minutes by role, and its weight in games (v5: 34 / 12, 0.25)
  starterShift: 1,      // minutes: + this x (starter signal - his recent share of starts) (v5: 6)
  spotMinutes: 5,       // minutes: a spot starter (didn't start his last game, steps in for a regular starter who's OUT)
  posShrinkMin: 100,    // per-minute rates shrink toward the position prior by this many minutes...
  posShrinkBy: { stl: 400, blk: 200 }, // ...except steals and blocks, whose small-sample rates regress much harder
  // per regular starter OUT tonight beyond how many were missing in the games his numbers came from:
  // teammates' minutes, and pts/ast/3PM/TO per minute (missBase: assumed count when a game's isn't known)
  perStarterOut: { minutes: 0.06, usage: 0.04 }, missBase: 0.5, // usage v5: 0.02
  blowoutMargin: 20, blowoutWeight: 0.5, // v6.4: minutes from 20+ point games count half
  /* v6.4: per-minute rate calibration for the players the books post props on. On the v6 board logs, with actual
     minutes put back in (hoopR), per-minute actual / projected was stable across both halves of 11/15-11/30:
     steals 0.897 / 0.868 (231 rows), assists 1.027 / 1.063 (698), blocks 0.796 / 1.171 (96, noisy); points,
     rebounds and threes ~1.00. Books post steals / blocks props on high-rate defenders whose rates regress harder
     than the position shrink allows, and assist props on rising playmakers. Each factor is the observed ratio
     shrunk toward 1 by n / (n + 100 rows). Refit as rows build up. */
  rateCalib: { stl: 0.92, blk: 0.93, ast: 1.03 },
};
// v6 starter signal: did he start his most recent game with a known flag (hoopR box scores); no flagged game
// this season -> last season's start share; neither -> the depth chart; nothing at all -> null (neutral)
export function lastGameStarter(ctx) {
  const cur = (ctx && ctx.hist && ctx.hist.cur) || [];
  for (const x of cur) if (x.starter != null) return { v: x.starter ? 1 : 0, src: "last game" };
  if (ctx && ctx.priorStartShare != null && !cur.length) return { v: ctx.priorStartShare >= 0.5 ? 1 : 0, src: "last season" };
  if (ctx && ctx.isStarter != null) return { v: ctx.isStarter ? 1 : 0, src: "depth chart" };
  return { v: null, src: "unknown" };
}
// dispersion, fitted on 2024-25 (var = phi x mean). Points and point combos use a shifted-gamma count
// (SG_SHIFT): the negative binomial at their spread is too right-skewed and priced overs ~4 points low.
export const NB_PHI = { reb: 1.45, ast: 1.25, fg3m: 1.2, stl: 1.1, blk: 1.1, tov: 1.05, "Reb+Ast": 1.7, "Blocks+Steals": 1.15 };
export const SG = { pts: { phi: 3.5, shift: 12 }, "Pts+Reb+Ast": { phi: 3.55, shift: 12 }, "Pts+Reb": { phi: 3.5, shift: 10 }, "Pts+Ast": { phi: 3.4, shift: 10 } };
// double/triple-double sim (v5): the same shapes as the single-stat props (points shifted gamma, the rest NB at
// their fitted spreads) and a smaller shared hot/cold-night factor (sd 0.10, v4 0.18). v4's sim ran ~10-17% high
// (2025-26: 0.095 vs 0.088 actual; 2026-27: 0.088 vs 0.075); v5: 0.080 / 0.075, better log-loss in all 3 seasons.
const DD_SHARED_SD = 0.10;
// position-group league priors (per-36) — only stabilize thin samples (a rookie's first games)
export const POS_PRIOR = {
  G: { pts36: 16.5, reb36: 3.8, ast36: 5.2, stl36: 1.3, blk36: 0.3, tov36: 2.3, fg3m36: 2.4 },
  F: { pts36: 16.0, reb36: 6.5, ast36: 3.0, stl36: 1.0, blk36: 0.6, tov36: 2.0, fg3m36: 1.6 },
  C: { pts36: 15.5, reb36: 9.5, ast36: 2.2, stl36: 0.8, blk36: 1.4, tov36: 1.9, fg3m36: 0.6 },
};
export function posGroup(pos) {
  const p = String(pos || "").toUpperCase();
  if (p === "C") return "C";
  if (p === "PF" || p === "SF" || p === "F") return "F";
  return "G"; // PG, SG, G, or unknown default
}
const RATE_KEYS = ["pts", "reb", "ast", "fg3m", "stl", "blk", "tov"];
const avg = (a) => a.reduce((s, x) => s + x, 0) / (a.length || 1);

/* -------- injury adjustment (doc §4) --------
   NBA's daily injury report: Out | Doubtful | Questionable | Day-To-Day | Probable | null. */
export function calculateInjuryAvailability(status) {
  const s = String(status || "").toUpperCase();
  if (s === "OUT" || s === "SUSPENDED" || s === "INJURED_RESERVE") return 0;
  if (s === "DOUBTFUL") return 0.25;
  if (s === "QUESTIONABLE" || s === "DAY_TO_DAY" || s === "DAY-TO-DAY") return 0.85;
  if (s === "PROBABLE") return 0.95;
  return 1;
}
/* v6.4: a player prop is void if he doesn't play, so its projection must be CONDITIONAL on playing. Through v6.3
   the expected-availability factor above (0.85 questionable / day-to-day, 0.95 probable) scaled the minutes of
   every listed player, a built-in under lean: on the v6 board logs (11/15-11/30, 957 player-games, hoopR box
   scores) projected minutes ran 2.5-4% below actual for players who played, both halves of the window, and the
   strongest under leans had the largest minutes misses (actual / projected minutes 1.14 on rows leaning 15+ points
   under). Statuses still matter for teammates (starters out) and for game lines; for the player's own props only
   a small restriction remains for doubtful players who do suit up. The status is logged in the board-log tag. */
export function propPlayFactor(status) {
  const s = String(status || "").toUpperCase();
  if (s === "OUT" || s === "SUSPENDED" || s === "INJURED_RESERVE") return 0;
  if (s === "DOUBTFUL") return 0.9;
  return 1;
}
// v6.4: minutes from a blowout (final margin 20+) say little about his normal role (starters sit the 4th quarter),
// so they count at half weight in the minutes average. Mini-replay on the v6 board players (hoopR 2026-27, 957
// player-games): bias +0.29 -> +0.05 min, MAE 4.058 -> 4.036 (2-game half-life, 0.5-game prior).
export function gameMargin(score) {
  const m = String(score || "").match(/(\d+)\D+(\d+)/);
  return m ? Math.abs(Number(m[1]) - Number(m[2])) : null;
}

/* ctx.hist = { cur, prior, prior2 } regular-season rows (minutes > 0), newest first: { min, pts, reb, ast,
   fg3m, stl, blk, tov, team?, starter? } (team / starter come from the hoopR box scores; null = unknown,
   treated as his current team / ignored). ctx.teamId, ctx.priorTeam, ctx.priorStartShare (hoopR, or null),
   ctx.isStarter (tonight, depth chart; null = unknown). */
export function playerRoleRates(ctx) {
  const h = ctx.hist || {}; const team = ctx.teamId != null ? Number(ctx.teamId) : null;
  const cur = h.cur || [];
  let prior = h.prior || [], priorW = 1, priorLabel = "last season", priorStart = ctx.priorStartShare;
  if (prior.length < 10 && (h.prior2 || []).length >= 10) { prior = h.prior2; priorLabel = "2 seasons ago"; priorStart = null; }
  const teamChange = priorLabel === "last season" && ctx.priorTeam != null && team != null && Number(ctx.priorTeam) !== team;
  if (teamChange) priorW *= V4.teamChange;
  if (!prior.length) { priorW = 0; priorLabel = "none"; }
  const pMpg = prior.length ? avg(prior.map((x) => x.min)) : 0;
  const sig = lastGameStarter(ctx), tonight = sig.v;
  let wS = 0, mS = 0, sW = 0, sS = 0, rW = 0, rMin = 0; const st = {}; for (const k of RATE_KEYS) st[k] = 0;
  let qW = 0, qS = 0, qrW = 0, qrS = 0; // missing-starter counts behind his minutes / rates (own-team games)
  for (let i = 0; i < cur.length; i++) {
    const x = cur[i], own = x.team == null || team == null || Number(x.team) === team, tw = own ? 1 : V4.teamChange;
    if (own) { const q = x.miss != null ? x.miss : V4.missBase, a = Math.pow(0.5, i / V4.minHalfLife), b = Math.pow(0.5, i / V4.rateHalfLife); qW += a; qS += a * q; qrW += b; qrS += b * q; }
    const mg = gameMargin(x.score), bw = mg != null && mg >= V4.blowoutMargin ? V4.blowoutWeight : 1;
    const w = Math.pow(0.5, i / V4.minHalfLife) * tw * bw; wS += w; mS += w * x.min;
    if (x.starter != null) { sW += w; sS += w * (x.starter ? 1 : 0); }
    const wr = Math.pow(0.5, i / V4.rateHalfLife) * tw; rW += wr; rMin += wr * x.min; for (const k of RATE_KEYS) st[k] += wr * (x[k] || 0);
  }
  const kp = V4.priorMinGames * priorW;
  // role prior: by the starter signal; unknown -> halfway (v5 fell through to the bench prior here)
  const role = tonight == null ? (V4.roleMpg.starter + V4.roleMpg.bench) / 2 : tonight ? V4.roleMpg.starter : V4.roleMpg.bench;
  const minutesBase = (mS + kp * pMpg + V4.roleGames * role) / (wS + kp + V4.roleGames);
  let startShare = null, shift = 0;
  if (tonight != null) {
    const kps = priorStart != null ? kp : 0;
    startShare = (sS + kps * (priorStart || 0) + V4.roleGames * tonight) / (sW + kps + V4.roleGames);
    shift = V4.starterShift * (tonight - startShare);
  }
  const spot = ctx.spotStarter && tonight !== 1 ? V4.spotMinutes : 0;
  const minutes0 = clamp(minutesBase + shift + spot, 4, 42);
  const pp = POS_PRIOR[posGroup(ctx.pos)];
  const kpr = V4.priorRateGames * priorW, pMin = prior.reduce((s, x) => s + x.min, 0);
  const rates = {};
  for (const k of RATE_KEYS) {
    const pr = pMin ? prior.reduce((s, x) => s + (x[k] || 0), 0) / pMin : 0;
    const den = rMin + kpr * pMpg;
    const r36 = den ? ((st[k] + pr * kpr * pMpg) / den) * 36 : pp[`${k}36`];
    const n = rMin + pMin * priorW; // minutes actually seen
    const sk = V4.posShrinkBy[k] != null ? V4.posShrinkBy[k] : V4.posShrinkMin;
    rates[`${k}36`] = ((r36 * n + pp[`${k}36`] * sk) / (n + sk)) * (V4.rateCalib[k] != null ? V4.rateCalib[k] : 1);
  }
  const kq = kp + V4.roleGames;
  const missMin = (qS + kq * V4.missBase) / (qW + kq), missRate = (qrS + kpr * V4.missBase) / (qrW + kpr || 1);
  return { minutes0, minutesBase, shift, spot, startSig: sig, startShare, missMin, missRate, curGames: cur.length, priorGames: prior.length, priorLabel, priorMpg: pMpg, teamChange, ...rates };
}

// v3: a matchup multiplier for this player's position from ctx.mx (matchups.ts: what this opponent
// allows to the position per possession of floor time / league), clamped; null -> neutral
export function mxDef(ctx, stat, lo, hi) {
  const v = ctx && ctx.mx && ctx.mx.def ? (ctx.mx.def[posGroup(ctx.pos)] || {})[stat] : null;
  return v == null || !Number.isFinite(v) ? null : clamp(v, lo, hi);
}
function probFor(t, line, seed) {
  if (t.fam === "sg") return runMonteCarlo(() => sampleShiftedGammaCount(t.mean, t.phi, t.shift), line, "over", seed);
  return probabilityOver("nb", line, "over", seed, t);
}
// the projected mean of every stat (and the pieces behind it) for one player tonight
export function playerMeans(ctx) {
  const base = playerRoleRates(ctx);
  const pace = ctx && ctx.mx && Number.isFinite(ctx.mx.pace) ? clamp(ctx.mx.pace, 0.92, 1.08) : 1;
  const avail = propPlayFactor(ctx.injuryStatus); // v6.4: conditional on playing (props void on a DNP)
  const out = ctx.startersOut || 0;
  const minBoost = Math.max(0.5, 1 + V4.perStarterOut.minutes * (out - base.missMin)), usage = Math.max(0.5, 1 + V4.perStarterOut.usage * (out - base.missRate));
  const or = (v) => (v != null ? v : 1);
  const opp = { pts: or(mxDef(ctx, "pts", 0.88, 1.12)), reb: or(mxDef(ctx, "reb", 0.85, 1.15)), ast: or(mxDef(ctx, "ast", 0.85, 1.15)),
    fg3m: or(mxDef(ctx, "fg3m", 0.80, 1.20)), stl: or(mxDef(ctx, "stl", 0.75, 1.25)), blk: or(mxDef(ctx, "blk", 0.75, 1.25)), tov: or(mxDef(ctx, "tov", 0.80, 1.20)) };
  const minutes = base.minutes0 * avail * minBoost;
  const m36 = minutes / 36;
  const usageOn = { pts: 1, ast: 1, fg3m: 1, tov: 1 };
  const mean = {};
  for (const k of RATE_KEYS) mean[k] = m36 * base[`${k}36`] * pace * opp[k] * (usageOn[k] ? usage : 1);
  return { base, minutes, pace, avail, out, minBoost, usage, opp, ...mean };
}
export function projectPlayer(ctx, type, line) {
  const M = playerMeans(ctx);
  const { base, minutes, pace, avail, out, minBoost, usage, pts, reb, ast, fg3m, stl, blk, tov } = M;
  // v6.1: a player who is OUT (availability 0) isn't priced: a 0 projection is an input, not a model view
  if (!(avail > 0) || !(minutes > 0)) return { pOver: null, proj: null, calc: null };
  const oppPts = M.opp.pts, oppReb = M.opp.reb, oppAst = M.opp.ast, opp3 = M.opp.fg3m, oppStl = M.opp.stl, oppBlk = M.opp.blk, oppTov = M.opp.tov;

  const pg = posGroup(ctx.pos);
  const mults = [["pace", pace], ["availability", avail], [`starters out (${out} vs ${base.missMin.toFixed(1)} usual): minutes`, minBoost]];
  const um = [["starters out: usage", usage]];
  const baseStr = `${base.minutes0.toFixed(1)} min base (recent ${base.minutesBase.toFixed(1)}${base.shift ? `, role ${base.shift > 0 ? "+" : ""}${base.shift.toFixed(1)}` : ""}${base.spot ? `, spot starter +${base.spot}` : ""}${base.teamChange ? ", new team" : ""}) · ${base.curGames} gm this season + ${base.priorLabel === "none" ? "no prior season" : `${base.priorGames} gm ${base.priorLabel}`}`;
  // board-log tag (v6): the minutes and starter inputs behind this row, so a bad projection can be traced to its input
  const logTag = `min=${minutes.toFixed(1)};start=${base.startSig.v == null ? "?" : base.startSig.v}(${base.startSig.src});spot=${base.spot ? 1 : 0};out=${out};status=${ctx.injuryStatus || "-"}`;
  const sg = (k, mean) => ({ fam: "sg", mean, phi: SG[k].phi, shift: SG[k].shift });
  const nb = (k, mean) => ({ fam: "nb", mean, phi: NB_PHI[k] });
  const single = {
    "Points": { ...sg("pts", pts), mults: [...mults, ...um, [`opp pts allowed vs ${pg}`, oppPts]] },
    "Rebounds": { ...nb("reb", reb), mults: [...mults, [`opp reb allowed vs ${pg}`, oppReb]] },
    "Assists": { ...nb("ast", ast), mults: [...mults, ...um, [`opp ast allowed vs ${pg}`, oppAst]] },
    "Three-Pointers Made": { ...nb("fg3m", fg3m), mults: [...mults, ...um, [`opp 3PM allowed vs ${pg}`, opp3]] },
    "Steals": { ...nb("stl", stl), mults: [...mults, [`opp steals given vs ${pg}`, oppStl]] },
    "Blocks": { ...nb("blk", blk), mults: [...mults, [`opp blocks given vs ${pg}`, oppBlk]] },
    "Turnovers": { ...nb("tov", tov), mults: [...mults, ...um, [`opp TOs forced vs ${pg}`, oppTov]] },
  };
  // combos: sum of the means with their own fitted spread (the stats move together through minutes)
  const combo = {
    "Pts+Reb+Ast": { ...sg("Pts+Reb+Ast", pts + reb + ast), mults: [...mults, ...um, [`opp pts allowed vs ${pg}`, oppPts], [`opp reb allowed vs ${pg}`, oppReb], [`opp ast allowed vs ${pg}`, oppAst]] },
    "Pts+Reb": { ...sg("Pts+Reb", pts + reb), mults: [...mults, ...um, [`opp pts allowed vs ${pg}`, oppPts], [`opp reb allowed vs ${pg}`, oppReb]] },
    "Pts+Ast": { ...sg("Pts+Ast", pts + ast), mults: [...mults, ...um, [`opp pts allowed vs ${pg}`, oppPts], [`opp ast allowed vs ${pg}`, oppAst]] },
    "Reb+Ast": { ...nb("Reb+Ast", reb + ast), mults: [...mults, [`opp reb allowed vs ${pg}`, oppReb], [`opp ast allowed vs ${pg}`, oppAst]] },
    "Blocks+Steals": { ...nb("Blocks+Steals", blk + stl), mults: [...mults, [`opp blocks given vs ${pg}`, oppBlk], [`opp steals given vs ${pg}`, oppStl]] },
  };
  const t = single[type] || combo[type];
  if (t) {
    const seed = hashSeed(`${single[type] ? "p" : "c"}|${type}|${line}|${minutes.toFixed(2)}|${t.mean.toFixed(2)}`);
    const pOver = probFor(t, line, seed);
    const dist = t.fam === "sg" ? "Shifted Gamma·MC" : "Neg.Binom·MC";
    const params = t.fam === "sg" ? `μ=${t.mean.toFixed(2)}, φ=${t.phi}, shift ${t.shift}` : `μ=${t.mean.toFixed(2)}, φ=${t.phi}`;
    return { pOver, proj: t.mean, calc: { ...fullCalc(dist, params, t.mean, baseStr, t.mults), logTag } };
  }
  if (type === "Double-Double" || type === "Triple-Double") {
    const need = type === "Double-Double" ? 2 : 3;
    const p = simulateDoubleTriple({ pts, reb, ast, stl, blk, minutesMean: minutes }, need);
    return { pOver: p, proj: p, calc: { ...fullCalc("Joint MC", "≥N of {pts,reb,ast,stl,blk} ≥10, shared-minutes-correlated", p, `${need} of 5 stat lines ≥ 10 · ${baseStr}`, mults), logTag } };
  }
  return { pOver: null, proj: null, calc: null };
}
// -------- joint double-double / triple-double simulation (doc §3 step 5, NEW vs NFL/MLB) --------
// Each simulated game draws ONE shared minutes-multiplier (captures the "big-night/foul-trouble"
// correlation across every category at once), then draws each stat conditional on that game's
// scaled means. Counts how many of {points, rebounds, assists, steals, blocks} land >= 10.
export function simulateDoubleTriple(means, need, seed, N = 20000) {
  const s0 = (seed >>> 0) || hashSeed(`dd|${means.pts.toFixed(2)}|${means.reb.toFixed(2)}|${means.ast.toFixed(2)}`);
  return withSeededRng(s0, () => {
    let hits = 0;
    const cats = [["pts", null], ["reb", NB_PHI.reb], ["ast", NB_PHI.ast], ["stl", NB_PHI.stl], ["blk", NB_PHI.blk]];
    for (let i = 0; i < N; i++) {
      // shared per-game noise (bounded so it can't flip means negative): a hot/cold/foul-trouble night
      const shared = clamp(1 + gaussian() * DD_SHARED_SD, 0.5, 1.7);
      let count = 0;
      for (const [k, phi] of cats) {
        const mean = Math.max((means[k] || 0) * shared, 0.01);
        if ((phi == null ? sampleShiftedGammaCount(mean, SG.pts.phi, SG.pts.shift) : sampleNegBin(mean, phi)) >= 10) count++;
      }
      if (count >= need) hits++;
    }
    return hits / N;
  });
}
export function fullCalc(dist, params, proj, baseStr, mults) { return { dist, params, proj, baseStr, mults, live: null }; }

/* full evaluation of a single priced bet (model + market) — verbatim from MLB/NFL */
export function evalBet(b, pre) {
  const { pOver, proj, calc } = pre || projectPlayer(b.ctx, b.type, parseFloat(b.line));
  // a missing/invalid model probability stays missing on BOTH sides (was 1 - null = 1: a fake 100% under)
  if (pOver == null || !isFinite(pOver)) return { modelP: null, rawModelP: null, proj, calc, imp: null, novig: null, edge: null, ev: null, b: 0, fair: "—", devigged: false };
  const rawP = b.side === "over" ? pOver : 1 - pOver;
  const odds = Number(b.odds);
  const imp = isNaN(odds) ? null : impliedProb(odds);
  const twoSided = b.overOdds != null && b.underOdds != null;
  const novig = twoSided ? noVigProb(b.overOdds, b.underOdds, b.side) : (ONE_SIDED_GAMMA[b.type] ? oneSidedFair(imp, ONE_SIDED_GAMMA[b.type]) : (b.overOdds != null || b.underOdds != null) ? noVigProb(b.overOdds, b.underOdds, b.side) : imp);
  const fairRef = novig != null ? novig : imp;
  const modelP = calibrateToMarket(rawP, fairRef, b.type, proj, parseFloat(b.line));
  const bmult = isNaN(odds) ? 0 : (odds > 0 ? odds / 100 : 100 / -odds);
  const edge = (modelP != null && fairRef != null) ? modelP - fairRef : null;
  const ev = (modelP != null && !isNaN(odds)) ? evPerUnit(modelP, odds) : null;
  return { modelP, rawModelP: rawP, proj, calc, imp, novig, edge, ev, b: bmult, fair: modelP != null ? probToAmerican(modelP) : "—", devigged: b.overOdds != null && b.underOdds != null };
}
