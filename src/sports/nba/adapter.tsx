/* NBA sport adapter for the shared SportApp shell (same shape as the MLB and NHL adapters).
   The projection model is the existing NBA engine, moved unchanged except for the fixes noted in
   engine.ts / data.ts (3PM parsing, preseason rows, season-boundary logs, OT ties, DNP settling). */
import { loadNbaMatchupData, nbaMatchupInputs, nbaRoleInputs } from "./matchups";
import { ALL_PLAYER_PROPS, BOOKS, BOOK_LABELS, CATEGORY_ORDER, DEFAULT_LINE, HOME_COURT_MULT, LG_PPG, ODDS_SPORT, ODDS_TESTING_LIMIT, SIGNAL_RULES, isLineType, isYesNoType, matchesQuery, TYPE_TO_MARKET } from "./config";
import { actualFor, buildGameLineEntries, buildPlayerLog, buildTrendCard, needsPrior2, computeRest, espnIdForTeamName, fetchDepthChart, fetchEventOdds, fetchGameSummary, fetchOddsEvents, fetchRoster, fetchSchedule, fetchSeasonRows, fetchStandings, fetchTeamSchedule, fetchTeamStats, matchCurrentOdds, matchEvent, nbaSeasonFor, parseEventOdds, parseGameOdds, playerTeam, searchPlayers as espnSearch, gradeLine, trendValueForGame } from "./data";
import { CALIB_KEEP, MODEL_VERSION, SHADOW_PROP_WEIGHT_V65, calibrateWithKeep, ONE_SIDED_GAMMA, calculateInjuryAvailability, evalBet, gameProbs, playerRoleRates, posGroup, projectPlayer } from "./engine";
import { clamp, gradeBet } from "../../core/math";
import { jget, espnWeb } from "../../core/espn";
import { normName } from "../../core/odds";
import { createStorage } from "../../core/storage";
import { marginOf } from "../../core/lab/engine";
import { loadNbaDvp } from "./dvp";
import { logSections } from "../../core/playerLog";
import { injuryChip } from "../../core/slate";

// same keys as the old NBA page (nbaef_*), so existing bets and board log carry over
const storage = createStorage("nbaef", MODEL_VERSION, {});
/* probability policy (core/provenance.ts): v6.5 = a uniform 0.10 on every player prop, a pre-registered prospective
   test 12/23-1/12 (12/22 checkpoint). Shadow: a uniform 0.20 on the same props (the next step), logged as shadowP. */
const policy = {
  id: "nba-v6.5-uniform",
  validation: (t) => (CALIB_KEEP[t] == null ? "unvalidated" : CALIB_KEEP[t] > 0 ? "pre-registered" : "market-only"),
  // same form as production (disagreement weight included), at 0.20
  shadowFn: (e, ref) => (CALIB_KEEP[e.type] > 0 ? calibrateWithKeep(SHADOW_PROP_WEIGHT_V65, Number(e.rawModelP), ref, e.type, e.proj != null ? Number(e.proj) : null, e.line != null ? Number(e.line) : null) : null),
  shadowKeep: null, shadowLabel: "nba-uniform-0.20",
  oneSided: new Set(Object.keys(ONE_SIDED_GAMMA)), isLineType,
};
const STAT_ORDER = CATEGORY_ORDER;
const TREND_PROPS = ALL_PLAYER_PROPS;

async function pool(items, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; await fn(items[k]).catch(() => {}); } }));
}
const cache = { standings: {}, sched: {} };
async function standingsFor(yr) { if (!cache.standings[yr]) cache.standings[yr] = fetchStandings(yr).catch(() => ({})); return cache.standings[yr]; }
async function schedFor(teamId, yr) { const k = `${teamId}-${yr}`; if (!cache.sched[k]) cache.sched[k] = fetchTeamSchedule(teamId, yr).catch(() => []); return cache.sched[k]; }

/* the ~10 rotation players shown first on the Slate: depth-chart starters + first bench (moved from the old page) */
function featuredFromRosterAndDepth(roster, depth) {
  const byPos = {};
  for (const p of roster) { const g = posGroup(p.pos); (byPos[g] = byPos[g] || []).push(p); }
  const rankOf = (p) => (depth[p.id] ? depth[p.id].rank : 99);
  const pick = (g, n) => {
    const sorted = (byPos[g] || []).slice().sort((a, b) => rankOf(a) - rankOf(b)).slice(0, n);
    const topConfirmed = sorted.length === 0 || rankOf(sorted[0]) < 99;
    return sorted.map((p, i) => ({ ...p, depthRank: rankOf(p), depthConfirmed: i === 0 ? topConfirmed : true, isStarter: rankOf(p) === 1 }));
  };
  return [...pick("G", 4), ...pick("F", 4), ...pick("C", 2)];
}

/* team points per game, shrunk toward last season's rate (then league) so week 1 isn't a 2-game sample */
function teamPpg(cur, prior) {
  const K = 10;
  const priorFor = prior && prior.ppgFor ? prior.ppgFor : LG_PPG, priorAg = prior && prior.ppgAgainst ? prior.ppgAgainst : LG_PPG;
  const g = cur && cur.g && (cur.pf != null) ? (cur.pf ? cur.g : 0) : 0;
  return {
    ppgFor: g ? (cur.pf + K * priorFor) / (g + K) : priorFor,
    ppgAgainst: g ? (cur.pa + K * priorAg) / (g + K) : priorAg,
    g,
  };
}

async function loadGameDetail(g, { date }) {
  const year = nbaSeasonFor(date);
  const [stCur, stPrior] = await Promise.all([standingsFor(year), standingsFor(year - 1)]);
  const [rosterH, rosterA, depthH, depthA, teamStatsH, teamStatsA, schedH, schedA, matchupData] = await Promise.all([
    fetchRoster(g.homeId).catch(() => []), fetchRoster(g.awayId).catch(() => []),
    fetchDepthChart(g.homeId, year).catch(() => ({})), fetchDepthChart(g.awayId, year).catch(() => ({})),
    fetchTeamStats(g.homeId).catch(() => ({ off: {}, def: {} })), fetchTeamStats(g.awayId).catch(() => ({ off: {}, def: {} })),
    schedFor(g.homeId, year), schedFor(g.awayId, year),
    loadNbaMatchupData(year),
  ]);
  const withDepth = (roster, depth) => roster.map((p) => ({ ...p, depthRank: depth[p.id] ? depth[p.id].rank : 99, isStarter: !!(depth[p.id] && depth[p.id].rank === 1) }));
  const rH = withDepth(rosterH, depthH), rA = withDepth(rosterA, depthA);
  const featH = featuredFromRosterAndDepth(rosterH, depthH), featA = featuredFromRosterAndDepth(rosterA, depthA);
  const logs = {}, gamelogs = {}, priorGamelogs = {};
  const everyone = [...rH.map((p) => ({ p, teamId: g.homeId })), ...rA.map((p) => ({ p, teamId: g.awayId }))];
  await pool(everyone, 8, async ({ p, teamId }) => {
    playerTeam[p.id] = teamId;
    const [cur, prior] = await Promise.all([fetchSeasonRows(p.id, year), fetchSeasonRows(p.id, year - 1)]);
    const prior2 = needsPrior2(prior) ? await fetchSeasonRows(p.id, year - 2) : null; // v4: thin last season -> the one before
    logs[p.id] = buildPlayerLog(cur, prior, prior2);
    gamelogs[p.id] = cur; priorGamelogs[p.id] = prior;
  });
  const sH = teamPpg(stCur[g.homeId], stPrior[g.homeId]), sA = teamPpg(stCur[g.awayId], stPrior[g.awayId]);
  const lambdaH = +clamp(LG_PPG * clamp(sH.ppgFor / LG_PPG, 0.75, 1.35) * clamp(sA.ppgAgainst / LG_PPG, 0.75, 1.35) * HOME_COURT_MULT.home, 85, 145).toFixed(2);
  const lambdaA = +clamp(LG_PPG * clamp(sA.ppgFor / LG_PPG, 0.75, 1.35) * clamp(sH.ppgAgainst / LG_PPG, 0.75, 1.35) * HOME_COURT_MULT.away, 85, 145).toFixed(2);
  const gameDate = g.gameTimeIso ? new Date(g.gameTimeIso) : new Date(`${date}T19:00:00`);
  // the team's last 5 completed games (to tell a regular starter who's OUT tonight from a long-term absence)
  const last5 = (sched) => sched.filter((e) => e.completed && e.date < gameDate).slice(-5).map((e) => e.date.getTime());
  return {
    ready: true, loading: false, pk: g.pk, roleData: matchupData,
    home: { teamId: g.homeId, roster: rH, depth: depthH, featured: featH, teamStats: teamStatsH, standings: sH, rest: computeRest(schedH, gameDate), last5: last5(schedH) },
    away: { teamId: g.awayId, roster: rA, depth: depthA, featured: featA, teamStats: teamStatsA, standings: sA, rest: computeRest(schedA, gameDate), last5: last5(schedA) },
    logs, gamelogs, priorGamelogs, lambdaH, lambdaA,
    // v3: opponent defense by position + matchup pace, from hoopR box scores (null -> v2 inputs)
    matchups: nbaMatchupInputs(matchupData, g, date),
  };
}

/* one player -> the ctx object projectPlayer consumes */
const SIX_HOURS = 6 * 3600 * 1000;
// this game's rows never feed its own projection (a live game can already be in the game log)
const histFor = (d, gl) => {
  const h = gl && gl.hist ? gl.hist : { cur: [], prior: [], prior2: [] };
  return { ...h, cur: h.cur.filter((r) => String(r.eventId) !== String(d.pk)) };
};
// a teammate OUT tonight counts as a missing regular starter if he played and started at least 3 of the
// team's last 5 games (starts from the hoopR box scores; the depth chart when those aren't loaded)
function outStarterIds(d, teamData) {
  const ids = [];
  for (const tp of teamData.roster || []) {
    if (calculateInjuryAvailability(tp.injuryStatus) !== 0) continue;
    const gl = d.logs[tp.id]; if (!gl || !gl.hist) continue;
    const played = gl.hist.cur.filter((r) => r.date && (teamData.last5 || []).some((t) => Math.abs(Date.parse(r.date) - t) < SIX_HOURS));
    if (played.length < 3) continue;
    const starts = nbaRoleInputs(d.roleData, tp.id).recentStarts(played.map((r) => String(r.eventId)));
    if (starts != null ? starts >= 3 : tp.isStarter) ids.push(tp.id);
  }
  return ids;
}
function startersOut(d, teamData, pid) { return outStarterIds(d, teamData).filter((id) => id !== pid).length; }
// did he start his most recent game with a known starter flag (hoopR box scores)? null = no flagged game
function startedLast(d, pid) {
  const gl = d.logs[pid]; if (!gl || !gl.hist) return null;
  const role = nbaRoleInputs(d.roleData, pid);
  for (const r of histFor(d, gl).cur) { const t = role.tag(r); if (t.starter != null) return t.starter; }
  return null;
}
/* v6 spot starters: for each regular starter OUT tonight, the next available player behind him at his
   depth-chart slot who didn't start his last game steps in (one per missing starter). A missing starter who's
   off the depth chart (ESPN already dropped him) -> that position group's healthy depth-chart #1 if he
   didn't start last game. Cached per game + side (the roster's injury statuses decide it). */
const spotCache = new WeakMap();
export function spotStarters(d, teamData) {
  const key = teamData.roster || teamData;
  if (spotCache.has(key)) return spotCache.get(key);
  const out = new Set(), depth = teamData.depth || {};
  const roster = teamData.roster || [];
  const avail = (p) => calculateInjuryAvailability(p.injuryStatus) > 0;
  const outIds = new Set(outStarterIds(d, teamData));
  const eligible = (p) => p && avail(p) && !outIds.has(p.id) && !out.has(p.id) && startedLast(d, p.id) !== true;
  for (const sid of outIds) {
    const sp = roster.find((p) => p.id === sid);
    const dEntry = depth[sid];
    let pick = null;
    if (dEntry) {
      const slot = dEntry.slots.slice().sort((a, b) => a.rank - b.rank)[0];
      const behind = roster
        .filter((p) => depth[p.id] && depth[p.id].slots.some((x) => x.pos === slot.pos && x.rank > slot.rank))
        .sort((a, b) => depth[a.id].slots.find((x) => x.pos === slot.pos).rank - depth[b.id].slots.find((x) => x.pos === slot.pos).rank);
      // the first one behind him who's healthy; if that player already started his last game he's a regular
      // starter elsewhere and nobody is promoted off this slot
      const first = behind.find((p) => avail(p) && !outIds.has(p.id) && !out.has(p.id));
      if (first && eligible(first)) pick = first;
    } else if (sp && Object.keys(depth).length) {
      const g = posGroup(sp.pos);
      const top = roster.find((p) => posGroup(p.pos) === g && p.depthRank === 1 && eligible(p));
      if (top) pick = top;
    }
    if (pick) out.add(pick.id);
  }
  spotCache.set(key, out);
  return out;
}
function playerCtx(d, side, p, logOverride) {
  const isHome = side === "home";
  const teamData = isHome ? d.home : d.away;
  const gl = logOverride || d.logs[p.id];
  const role = nbaRoleInputs(d.roleData, p.id);
  const h = histFor(d, gl);
  // depth chart says who starts tonight; with no depth chart for this team, unknown (no role shift)
  const depthKnown = Object.keys(teamData.depth || {}).length > 0;
  return {
    kind: "player", pos: p.pos, isStarter: depthKnown && p.depthRank < 99 ? !!p.isStarter : null,
    spotStarter: spotStarters(d, teamData).has(p.id), // v6: steps in for a regular starter who's OUT tonight
    season: gl ? gl.season : null, recent: gl ? gl.recent : null, games: gl ? gl.games : null,
    injuryStatus: p.injuryStatus, depthRank: p.depthRank,
    impliedTeamPts: isHome ? d.lambdaH : d.lambdaA, projSpreadAbs: Math.abs(d.lambdaH - d.lambdaA),
    // v4 role model inputs (engine playerRoleRates)
    hist: { cur: h.cur.map(role.tag), prior: h.prior, prior2: h.prior2 },
    teamId: teamData.teamId, priorTeam: role.priorTeam, priorStartShare: role.priorStartShare,
    startersOut: startersOut(d, teamData, p.id),
    // v3: this team's matchup (matchups.ts): opponent defense by position and the pace multiplier
    mx: d.matchups ? d.matchups[side] : null,
    daysRest: teamData.rest.daysRest, backToBack: teamData.rest.backToBack,
  };
}
const sideOfPlayer = (d, pid) => (d.home.roster.some((p) => p.id === pid) ? "home" : d.away.roster.some((p) => p.id === pid) ? "away" : null);
const rosterEntry = (d, pid) => d.home.roster.find((p) => p.id === pid) || d.away.roster.find((p) => p.id === pid) || null;

function buildPropEntries(g, d, rows, book) {
  const byName = {};
  for (const side of ["home", "away"]) for (const p of (side === "home" ? d.home : d.away).roster) byName[normName(p.name)] = { p, side };
  const entries = [];
  for (const row of rows) {
    const f = byName[normName(row.player)];
    if (!f) continue;
    const ctx = playerCtx(d, f.side, f.p);
    const pre = projectPlayer(ctx, row.type, parseFloat(row.point));
    for (const side of ["over", "under"]) {
      const odds = side === "over" ? row.over : row.under;
      if (odds == null) continue;
      const bet = { gamePk: g.pk, game: `${g.away}@${g.home}`, gameTimeIso: g.gameTimeIso || null, playerId: f.p.id, name: f.p.name, type: row.type, line: String(row.point), side, odds, overOdds: row.over, underOdds: row.under, ctx, book: row.srcBook || book };
      entries.push({ id: `${g.pk}-${f.p.id}-${row.type}-${row.point}-${side}`, ...bet, ...evalBet(bet, pre) });
    }
  }
  return entries;
}

// Trend Lab: what each game-log row says about the game (core/lab/engine.ts)
const labMeta = (r) => ({ date: r.date || null, opp: r.opp || null, home: r.atVs ? r.atVs !== "@" : null, min: r.min != null ? Number(r.min) : null, margin: marginOf(r.result, r.score), post: !!r.postseason });

function trendSubjects(g, d) {
  const out = [];
  for (const side of ["home", "away"]) {
    for (const p of (side === "home" ? d.home : d.away).roster) {
      const lg = d.logs[p.id];
      if (!lg || !lg.season.g || lg.season.min / lg.season.g < 12) continue;   // rotation players only
      out.push({ player: p, pid: p.id, props: ALL_PLAYER_PROPS, isHome: side === "home" });
    }
  }
  return out;
}

async function fetchPlayerAnalysisProfile(player, _season, date) {
  const year = nbaSeasonFor(date);
  const bio = await jget(`${espnWeb("basketball/nba")}/athletes/${player.id}`).catch(() => null);
  const a = (bio && bio.athlete) || {};
  const teamId = a.team ? Number(a.team.id) : player.teamId || null;
  if (teamId) playerTeam[String(player.id)] = teamId;
  const [cur, prior] = await Promise.all([fetchSeasonRows(player.id, year), fetchSeasonRows(player.id, year - 1)]);
  const prior2 = needsPrior2(prior) ? await fetchSeasonRows(player.id, year - 2) : null;
  return {
    kind: "player",
    player: { id: String(player.id), name: a.displayName || player.name, pos: (a.position && a.position.abbreviation) || "", jersey: a.jersey || "", teamId, teamAbbr: (a.team && a.team.abbreviation) || "", teamName: (a.team && a.team.displayName) || player.teamName || "" },
    logs: { cur, prior }, log: buildPlayerLog(cur, prior, prior2),
  };
}
function findPlayerInSlate(playerId, games) {
  const t = playerTeam[String(playerId)];
  if (t == null) return null;
  for (const g of games || []) {
    if (String(g.homeId) === String(t)) return { game: g, kind: "player", side: "home", player: { id: String(playerId) } };
    if (String(g.awayId) === String(t)) return { game: g, kind: "player", side: "away", player: { id: String(playerId) } };
  }
  return null;
}
function analysisCtx(d, spot, profile) {
  const pid = String(profile.player.id);
  const side = sideOfPlayer(d, pid) || spot.side;
  const p = rosterEntry(d, pid) || { id: pid, name: profile.player.name, pos: profile.player.pos, injuryStatus: null, isStarter: false, depthRank: 99 };
  return playerCtx(d, side, p, d.logs[pid] || profile.log);
}


/* ---- Slate: what the shared game panel shows for a basketball game ---- */
const game = {
  subtitle: (g) => (g.venue || "TBD") + (g.awayRec || g.homeRec ? ` · ${g.awayRec || "—"} / ${g.homeRec || "—"}` : ""),
  // expected vs confirmed (2026-12-30): the NBA's own lineups file (data.ts fetchOfficialLineups) lists each team's
  // expected five and flips it to confirmed about 30 minutes before tip. Without that file it's ESPN's depth chart.
  statusLabel: (g) => {
    if (g.status !== "SCHEDULED") return null;
    const n = [g.awayLineup, g.homeLineup].filter((l) => l && l.status === "confirmed").length;
    if (n === 2) return { t: "Lineups confirmed", k: "accent", title: "Both starting fives confirmed by the NBA" };
    if (n === 1) return { t: "1 lineup confirmed", k: "", title: "One team's starting five is confirmed; the other is still expected" };
    return { t: "Starters expected", k: "", title: g.awayLineup || g.homeLineup ? "The NBA's expected starting fives. They're confirmed about 30 minutes before tip." : "Starters are ESPN's depth chart plus the injury report. The NBA's lineups file wasn't available." };
  },
  // the Slate row's per-team lines: record, starting five confirmed or expected, venue
  facts: (g) => ({ note: g.venue || null, rows: [["away", g.away], ["home", g.home]].map(([s, ab]) => {
    const l = g[`${s}Lineup`];
    return { team: ab, main: g[`${s}Rec`] || "",
      tag: g.status !== "SCHEDULED" ? null : l && l.status === "confirmed" ? { t: "Confirmed", k: "accent", title: `Starting five confirmed: ${l.starters.map((p) => p.name).join(", ")}` }
        : { t: "Expected", k: "", title: l ? `Expected starting five: ${l.starters.map((p) => p.name).join(", ")}` : "ESPN's depth chart; the NBA's lineups file wasn't available" } };
  }) }),
  finalSuffix: (g) => (g.period && g.period > 4 ? `/${g.period === 5 ? "OT" : `${g.period - 4}OT`}` : ""),
  liveLabel: (g) => `${g.period > 4 ? "OT" : `Q${g.period}`} ${g.clock || ""}`,
};
const perG = (log, k) => (log && log.season && log.season.g ? log.season[k] / log.season.g : null);
const f1 = (x) => (x == null || isNaN(x) ? "—" : Number(x).toFixed(1));
// the official lineup's word on a player (display only; the model's starters are still the depth chart's)
function officialChip(p, lineup) {
  if (!lineup) return null;
  const me = normName(p.name);
  if (lineup.starters.some((s) => normName(s.name) === me)) return { text: lineup.status === "confirmed" ? "Starts" : "Exp. start", tone: lineup.status === "confirmed" ? "good" : "muted", title: lineup.status === "confirmed" ? "In the NBA's confirmed starting five" : "In the NBA's expected starting five" };
  if ((lineup.inactive || []).some((n) => normName(n) === me)) return { text: "Inactive", tone: "bad", title: "Listed inactive by the NBA" };
  if (p.isStarter) return { text: lineup.status === "confirmed" ? "Bench" : "Not in exp. five", tone: "warn", title: "The depth chart (which the model uses) has him starting, but the NBA's lineup doesn't" };
  return null;
}
function nbaRow(d, p, i, lineup = null) {
  const lg = d.logs[p.id];
  const r = lg && lg.recent && lg.recent.games ? lg.recent : null;
  const rg = (k) => (r ? f1(r[k] / r.games) : "—");
  return {
    id: p.id, idx: i + 1, name: p.name,
    chip: { text: `${p.pos}${p.isStarter ? "*" : ""}`, tone: "muted", title: p.isStarter ? "depth-chart starter" : "rotation" },
    chips: [officialChip(p, lineup), p.depthConfirmed === false ? { text: "?", tone: "warn", title: "No confirmed depth chart for this team, so the order is the roster listing, not verified starters" } : null, injuryChip(p.injuryStatus)].filter(Boolean),
    stat: `${f1(perG(lg, "min"))} · ${f1(perG(lg, "pts"))} · ${f1(perG(lg, "reb"))} · ${f1(perG(lg, "ast"))} · ${f1(perG(lg, "fg3m"))}`,
    detail: [
      { text: `model base: ${lg && lg.season ? Math.round(lg.season.g) : 0} gm · MIN/PTS/REB/AST/3PM per game` },
      ...(r ? [{ text: `L${r.games}: ${rg("min")} min, ${rg("pts")} pts, ${rg("reb")} reb, ${rg("ast")} ast`, strong: true }] : []),
    ],
    player: { id: p.id, name: p.name }, draft: { kind: "player", id: p.id, name: p.name },
  };
}
function teamColumn(title, team, d, lineup = null) {
  return { title, empty: "— roster unavailable —", right: lineup ? `Lineup ${lineup.status}` : null, rows: (team.featured || []).map((p, i) => nbaRow(d, p, i, lineup)) };
}
function slateView(g, d) {
  const gp = gameProbs(d.lambdaH, d.lambdaA);
  const rest = (r) => (r.backToBack ? "B2B" : `${r.daysRest}d`);
  const ppg = (s) => (s && s.ppgFor ? `${f1(s.ppgFor)}/${f1(s.ppgAgainst)}` : null);
  return {
    env: [
      { label: `${g.away} REST`, v: rest(d.away.rest), hot: d.away.rest.backToBack },
      { label: `${g.home} REST`, v: rest(d.home.rest), hot: d.home.rest.backToBack },
      ...(ppg(d.away.standings) ? [{ label: `${g.away} PPG`, v: ppg(d.away.standings) }] : []),
      ...(ppg(d.home.standings) ? [{ label: `${g.home} PPG`, v: ppg(d.home.standings) }] : []),
    ],
    gameLine: { lambdaA: d.lambdaA, lambdaH: d.lambdaH, home: gp.home, away: gp.away, total: gp.totalLambda, note: "team scoring environment (points for / against per game, shrunk to league) × home court. Win % splits regulation ties evenly for OT." },
    sections: [[teamColumn(`${g.away} (away)`, d.away, d, g.awayLineup), teamColumn(`${g.home} (home)`, d.home, d, g.homeLineup)]],
  };
}


/* ---- Player Analysis data (rendered by the shared core/analysis.tsx) ---- */
const NBA_ABBR = { "Points": "PTS", "Rebounds": "REB", "Assists": "AST", "Three-Pointers Made": "3PM", "Pts+Reb+Ast": "PRA", "Steals": "STL", "Blocks": "BLK", "Turnovers": "TOV" };
const NBA_FORM_TYPES = ["Points", "Rebounds", "Assists", "Three-Pointers Made", "Pts+Reb+Ast"];
function playerView({ profile, spot, detail }) {
  const p = profile.player;
  const log = profile.log, s = log.season;
  const pg = (k) => (s && s.g ? (s[k] / s.g).toFixed(1) : "—");
  const ready = spot && detail && detail.ready;
  const ctx = ready ? analysisCtx(detail, spot, profile) : null;
  const roster = ready ? rosterEntry(detail, String(p.id)) : null;
  const team = spot ? (spot.side === "home" ? detail && detail.home : detail && detail.away) : null;
  const rows = [...(profile.logs.cur || []), ...(profile.logs.prior || [])].filter((r) => r.min > 0);
  const curCount = (profile.logs.cur || []).filter((r) => r.min > 0).length;
  return {
    headshot: `https://a.espncdn.com/i/headshots/nba/players/full/${p.id}.png`,
    subtitle: `${p.teamAbbr || "FA"} · ${p.pos || "—"}${p.jersey ? ` · #${p.jersey}` : ""} · ${log.curGames} gm this season + ${log.priorGames} last season in the model base`,
    metrics: [["PTS/G", pg("pts")], ["REB/G", pg("reb")], ["AST/G", pg("ast")], ["MIN/G", pg("min")]],
    cards: [
      !spot ? { title: "SLATE MATCHUP", empty: "Not found on the selected date." } : {
        title: "SLATE MATCHUP", headline: { text: `${spot.game.away} @ ${spot.game.home}` },
        note: `${spot.side === "home" ? spot.game.home : spot.game.away} · vs ${spot.side === "home" ? spot.game.away : spot.game.home}`,
        lines: ready ? [
          `model score ${spot.game.away} ${detail.lambdaA.toFixed(1)} – ${detail.lambdaH.toFixed(1)} ${spot.game.home}`,
          `rest ${team.rest.backToBack ? "back-to-back" : `${team.rest.daysRest}d`}`,
          roster && roster.injuryStatus ? { text: `status ${roster.injuryStatus.replace(/_/g, " ")}`, tone: "warn" } : { text: "no injury designation", tone: "muted" },
        ] : [{ text: "loading detail…", tone: "muted" }],
      },
      { title: "SEASON BASELINE", empty: s && s.g ? null : "No games in the model base yet.", grid: [["G", s.g ? Math.round(s.g) : 0], ["MIN", pg("min")], ["PTS", pg("pts"), "sky"], ["REB", pg("reb"), "sky"], ["AST", pg("ast"), "sky"], ["3PM", pg("fg3m"), "sky"], ["STL", pg("stl")], ["BLK", pg("blk")], ["TOV", pg("tov")], ["FGM", pg("fgm")]] },
      !ctx ? { title: "MODEL CONTEXT", empty: spot ? "loading matchup context…" : "Available when the player is on the selected slate." } : {
        title: "MODEL CONTEXT", note: "inputs the projection uses for this game",
        grid: (() => {
          const rr = playerRoleRates(ctx);
          return [["proj minutes", rr.minutes0.toFixed(1), "sky"], ["recent min", rr.minutesBase.toFixed(1)],
            ["started last game", rr.startSig.v == null ? "unknown" : `${rr.startSig.v ? "yes" : "no"} (${rr.startSig.src})`], ["spot starter", rr.spot ? `yes, +${rr.spot} min` : "no", rr.spot ? "warn" : null], ["start share", rr.startShare != null ? `${Math.round(rr.startShare * 100)}%` : "—"],
            ["role shift", rr.shift ? `${rr.shift > 0 ? "+" : ""}${rr.shift.toFixed(1)} min` : "—"], ["starters out", ctx.startersOut || 0, ctx.startersOut ? "warn" : null],
            ["prior base", rr.priorLabel === "none" ? "none" : `${rr.priorGames} gm ${rr.priorLabel}`], ["team change", rr.teamChange ? "yes" : "no", rr.teamChange ? "warn" : null]];
        })(),
      },
    ],
    ...logSections({ rows, curCount, types: NBA_FORM_TYPES, valueFor: trendValueForGame, abbr: (t) => NBA_ABBR[t] || t, defaultLines: DEFAULT_LINE, title: "Scoring Form" }),
  };
}

/* settlement */
function gradeLineResult(type, side, line, res) { return gradeLine(type, side, line, res.homeScore, res.awayScore); }
function gradeProp(b, res, dnpActual) {
  const ps = res.players[b.playerId] || res.players[String(b.playerId)];
  if (!ps) return { status: "void", actual: dnpActual };   // DNP / inactive -> no action
  const actual = actualFor(b.type, ps);
  if (actual == null) return null;
  const st = isYesNoType(b.type) ? ((actual === 1) === (b.side === "over") ? "won" : "lost") : gradeBet(b.side, parseFloat(String(b.line)), actual);
  return st == null ? null : { status: st, actual };
}
function draftCtx(d, g, kind, pid) {
  if (!d || !d.ready) return null;
  const side = sideOfPlayer(d, pid);
  return side ? playerCtx(d, side, rosterEntry(d, pid)) : null;
}

const NBA = {
  id: "nba",
  meta: {
    title: "NBA", tagline: "live odds · de-vigged edge · Monte-Carlo props", emoji: "🏀", league: "NBA",
    analysisHint: "NBA-wide profile lookup. If the player is on the selected slate, this tab adds matchup context, model projections, and any pulled",
    statsSource: "ESPN", searchPlaceholder: "Jayson Tatum",
    csvPrefix: "nba-edge-finder", boardLogCsvPrefix: "nba-board-log", backupApp: "nba-edge-finder",
    overrideTitle: "Per-market book overrides: pull one market from a different book when your main book doesn't carry it",
    diagnosticsType: "Double-Double", diagnosticsMarketKey: "player_double_double",
    draftKindLabel: () => "PLAYER",
    searchResultLine: (p) => `${p.teamName || "FA"}`,
    intro: {
      file: "Search any NBA player by name.", fileSub: "season · last 10 · game log",
      slate: (games) => `${games.length} game(s) on this date, ${games.filter((g) => g.status === "LIVE").length} live.`,
      slateSub: "rest · blowout risk · injuries · usage",
    },
  },
  config: { TYPE_TO_MARKET, ALL_PROPS: ALL_PLAYER_PROPS, BOOKS, BOOK_LABELS, CATEGORY_ORDER, DEFAULT_LINE, ODDS_TESTING_LIMIT, isLineType, isYesNoType, matchesQuery, STAT_ORDER, TREND_PROPS, SIGNAL_RULES },
  storage, policy,
  api: {
    fetchSchedule, fetchOddsEvents: () => fetchOddsEvents(ODDS_SPORT), oddsSport: () => ODDS_SPORT, fetchEventOdds: (id, book) => fetchEventOdds(ODDS_SPORT, id, book), matchEvent,
    oddsDebug: (data, bookKey) => {
      const bms = data.bookmakers || []; const bm = bms.find((b) => b.key === bookKey);
      const mk = bm && (bm.markets || []).find((m) => m.key === "player_double_double");
      return { books: bms.map((b) => b.key), usedBook: bm ? bm.key : null, rawKeys: bm ? (bm.markets || []).map((m) => m.key) : [], hasHR: !!mk, hrSample: mk && mk.outcomes ? mk.outcomes[0] : null };
    },
    parseEventOdds, parseGameOdds, matchCurrentOdds, buildGameLineEntries, fetchGameResult: fetchGameSummary,
    searchPlayers: async (q) => (await espnSearch(q)).map((p) => ({ ...p, teamId: p.teamId || espnIdForTeamName(p.teamName) })),
    fetchPlayerAnalysisProfile, findPlayerInSlate,
    buildTrendCard: (p, pid, type, games, g, isHome, entries, n) => buildTrendCard({ ...p, id: pid }, type, { games }, g, isHome, entries, n),
  },
  model: { projectProp: projectPlayer },
  dvp: loadNbaDvp,
  lab: { value: trendValueForGame, meta: labMeta, timeLabel: "minutes" },
  loadGameDetail, buildPropEntries, analysisCtx, trendSubjects,
  propsForKind: () => ALL_PLAYER_PROPS,
  gradeLineResult,
  gradeTrackedProp: (b, res) => gradeProp(b, res, "DNP"),
  gradeLogProp: (e, res) => gradeProp(e, res, null),
  draftCtx,
  draftDefaults: () => ({ type: "Points", line: DEFAULT_LINE.Points || "19.5" }),
  game, slateView, playerView,
};
export default NBA;
