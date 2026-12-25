/* NFL game context: which players get priced, and the per-player ctx object the projection engine
   consumes. Moved verbatim from the old NFLApp component (loadDetail / playerCtx); shared by the adapter
   and the NFL UI so both build identical contexts. */
import { DST_PROPS, K_PROPS, QB_PROPS, RB_PROPS, WR_PROPS } from "./config";
import { LG } from "./engine";

export const posKey = (pos) => (pos === "PK" ? "K" : pos);
export const propsForPos = (pos) => pos === "QB" ? QB_PROPS : pos === "RB" ? RB_PROPS : (pos === "WR" || pos === "TE") ? WR_PROPS : pos === "K" ? K_PROPS : pos === "DST" ? DST_PROPS : [];
// every prop the model prices for a position (Anytime TD for anyone but K / DST), as the old page did
export const propsForKind = (pos) => [...propsForPos(posKey(pos)), ...(posKey(pos) !== "K" && posKey(pos) !== "DST" ? ["Anytime TD"] : [])];

/* The players the Board prices and Trends lists (12/13: wider, and skipping players who can't play): QB1, RB1-3,
   WR1-5, TE1-2 and the kicker, by offensive depth-chart rank, then roster order within a rank. Before, the list
   stopped at RB2 / WR3 / TE1, so a WR4 or RB3 DraftKings priced was dropped from the Board without a word.
   `core` marks the old starters set (QB1, RB1-2, WR1-3, TE1, K), which the Slate's game panel still shows.
   NFL has no "posted lineup" the way MLB does, so the depth chart is the closest analog. */
export const FEATURED_CAPS = { QB: [1, 1], RB: [3, 2], WR: [5, 3], TE: [2, 1], PK: [1, 1], K: [1, 1] }; // [listed, core]
// Out, injured reserve, suspended, PUP / NFI: not playing this week, so they don't take a spot
export const SIDELINED = /^(OUT|INJURED_RESERVE|IR|RESERVE|SUSPEN|PHYSICALLY_UNABLE|PUP|NON_FOOTBALL|NFI)/;
export function featuredFromRosterAndDepth(roster, depth) {
  const byPos = {};
  for (const p of roster) { (byPos[p.pos] = byPos[p.pos] || []).push(p); }
  const rankOf = (p) => (depth[p.id] ? depth[p.id].rank : 99);
  // depthConfirmed: whether the TOP pick in this position group actually came from
  // real depth-chart data (rank < 99), vs. fetchDepthChart returning nothing for this
  // team (network hiccup, missing data) and this "starter" really just being arbitrary
  // roster-listing order — surfaced to the UI instead of silently presenting either
  // case the same way.
  const pick = (pos) => {
    const [n, core] = FEATURED_CAPS[pos];
    const sorted = (byPos[pos] || []).filter((p) => !SIDELINED.test(String(p.injuryStatus || ""))).slice().sort((a, b) => rankOf(a) - rankOf(b)).slice(0, n);
    const topConfirmed = sorted.length === 0 || rankOf(sorted[0]) < 99;
    return sorted.map((p, i) => ({ ...p, depthRank: rankOf(p), depthConfirmed: i === 0 ? topConfirmed : true, core: i < core }));
  };
  return ["QB", "RB", "WR", "TE", "PK", "K"].flatMap(pick);
}
/* Trends extras (12/24): players the depth chart ranks too low but who have real recent usage (Zach Ertz behind
   Goedert, Stowers, Mundt and Calcaterra while getting targets). Trends only; the Board, the Slate panel and the
   model use the featured list above. Rules, so it adds signal and not clutter:
   - on the team's current ESPN roster and not sidelined (a player who was dropped isn't on it)
   - at least USAGE_MIN targets plus carries for THIS team over its last 3 weeks in the weekly file
   - at most USAGE_CAPS added per position, most used first */
export const USAGE_CAPS = { RB: 2, WR: 3, TE: 2 }, USAGE_MIN = 6, USAGE_WEEKS = 3;
export function trendExtrasFromUsage(roster, featured, usage, team) {
  if (!usage || !team) return [];
  const have = new Set((featured || []).map((p) => String(p.id)));
  const teamWeeks = new Set();
  for (const k in usage) if (k.startsWith(`${team}|`)) for (const w in usage[k].w) teamWeeks.add(Number(w));
  const last = [...teamWeeks].sort((a, b) => b - a).slice(0, USAGE_WEEKS);
  if (!last.length) return [];
  const norm = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z ]/g, " ").replace(/\b(jr|sr|ii|iii|iv|v)\b/g, "").replace(/\s+/g, " ").trim();
  const out = [];
  for (const pos of Object.keys(USAGE_CAPS)) {
    const cands = (roster || []).filter((p) => p.pos === pos && !have.has(String(p.id)) && !SIDELINED.test(String(p.injuryStatus || "")))
      .map((p) => { const u = usage[`${team}|${norm(p.name)}`]; const n = u ? last.reduce((s, w) => s + (u.w[w] || 0), 0) : 0; return { p, n }; })
      .filter((x) => x.n >= USAGE_MIN).sort((a, b) => b.n - a.n).slice(0, USAGE_CAPS[pos]);
    for (const { p, n } of cands) out.push({ ...p, depthRank: 99, depthConfirmed: true, core: false, usageAdded: true, usage3: n, usageWeeks: last.length });
  }
  return out;
}
export function playerCtx(d, g, side, p, logOverride = null) {
  const isHome = side === "home";
  const oppData = isHome ? d.away : d.home;
  // logOverride: Player Analysis for a player outside the featured set (old page fetched his log on
  // demand and used no prior-season log for him, which is kept here)
  const gl = logOverride || (d && d.logs ? d.logs[p.id] : null);
  const priorGl = !logOverride && d && d.priorLogs ? d.priorLogs[p.id] : null;
  const impliedTeamPts = isHome ? d.lambdaH : d.lambdaA;
  const marketSpread = g.marketSpreadHome != null ? (isHome ? g.marketSpreadHome : -g.marketSpreadHome) : null;
  const modelSpread = isHome ? (d.lambdaA - d.lambdaH) : (d.lambdaH - d.lambdaA); // signed FOR this team (positive = underdog)
  const teamSpread = marketSpread != null ? marketSpread : modelSpread;
  // v4: market implied team total (game total / 2 - this team's spread / 2); null without a market total
  const teamTotal = g.marketTotal != null && marketSpread != null ? g.marketTotal / 2 - marketSpread / 2 : null;
  return {
    kind: p.pos === "PK" ? "K" : p.pos, // shell uses ctx.kind to pick the prop list; same value as pos
    pos: p.pos === "PK" ? "K" : p.pos,
    season: gl ? gl.season : null, recent: gl ? gl.recent : null, games: gl ? gl.games : null,
    // last season's real, complete log — the shrinkage prior once this-season sample is thin/empty
    // (fetched only when it's needed, see loadDetail). null for rookies / no data available.
    priorSeason: priorGl ? priorGl.season : null,
    teamSpread, teamTotal, weather: d.weather, stadium: d.stadium,
    injuryStatus: p.injuryStatus, depthRank: p.depthRank,
    impliedTeamPts, teamDrivesPerGame: 10.8, redZoneTdRate: 0.58,
    oppPassAtt: LG.teamPassAtt, teamSackRate: LG.sackRatePerPassAtt, teamDefIntRate: LG.defIntRatePerPassAtt,
    // opponent-allowed splits: wired from fetchTeamStats' real per-team pass/rush yards-allowed-
    // per-game (ESPN team statistics, already fetched into detail[pk].home/away.teamStats — this
    // was sitting unused). No position-granular split source is available yet (ESPN's generic team
    // stats endpoint doesn't break out "yards allowed to WRs" vs "to RBs"), so oppPassYdsAllowedToRB/
    // ToPos reuse the team-wide pass-defense number as the best available proxy: a leaky pass D
    // gives up more to everyone, RBs and WRs alike, even without a position-specific number. TD-
    // allowed and takeaway splits aren't in this endpoint's response — still neutral (1x) until a
    // source is added. See INTEGRATION.md "known v1 simplifications".
    oppPassYdsAllowed: (oppData.teamStats && oppData.teamStats.def && oppData.teamStats.def.netPassingYardsAllowedPerGame) || null,
    lgPassYdsAllowed: LG.passYdsAllowedPerGame,
    oppPassTdAllowed: null, lgPassTdAllowed: null,
    oppDefTakeaways: null, lgDefTakeaways: null,
    oppRushYdsAllowed: (oppData.teamStats && oppData.teamStats.def && oppData.teamStats.def.rushingYardsAllowedPerGame) || null,
    lgRushYdsAllowed: LG.rushYdsAllowedPerGame,
    oppRushTdAllowed: null, lgRushTdAllowed: null,
    oppPassYdsAllowedToRB: (oppData.teamStats && oppData.teamStats.def && oppData.teamStats.def.netPassingYardsAllowedPerGame) || null,
    lgPassYdsAllowedToRB: LG.passYdsAllowedPerGame,
    oppPassYdsAllowedToPos: (oppData.teamStats && oppData.teamStats.def && oppData.teamStats.def.netPassingYardsAllowedPerGame) || null,
    lgPassYdsAllowedToPos: LG.passYdsAllowedPerGame,
    oppPassTdAllowedToPos: null, lgPassTdAllowedToPos: null,
    oppSackRateAllowed: (oppData.teamStats && oppData.teamStats.def && oppData.teamStats.def.sackRate) || null, lgSackRateAllowed: LG.sackRatePerPassAtt,
    oppQbIntRate: null, lgQbIntRate: LG.intRate,
    touchShare: p.pos === "RB" ? (p.depthRank === 1 ? 0.55 : 0.25) : undefined,
    touchShareMult: 1, goalLineShareMult: p.depthRank === 1 ? 1.15 : 0.7, redZoneShareMult: 1,
    shortWeek: !!g.shortWeek, crossCountryTravel: !!g.crossCountryTravel, onBye: false,
    // v3: this team's matchup vs the opponent (matchups.ts). mx.def = what the opposing defense allows
    // per opportunity by position; mx.off = the opposing offense's sack / INT rates (DST). null -> v2.
    mx: d && d.matchups ? d.matchups[side] : null,
  };
}

export function rosterSpot(d, pid) {
  for (const side of ["home", "away"]) {
    const team = side === "home" ? d.home : d.away;
    const p = team.roster.find((x) => String(x.id) === String(pid));
    if (p) { const depth = team.depth[p.id]; return { side, p: { ...p, depthRank: depth ? depth.rank : 99 } }; }
  }
  return null;
}
// same ctx the old page built for the Player Analysis tab
export function analysisCtx(d, spot, profile) {
  const pid = String(profile.player.id);
  if (pid.startsWith("dst-")) return playerCtx(d, spot.game, spot.side, { id: pid, pos: "DST", name: profile.player.name });
  const hit = rosterSpot(d, pid);
  if (!hit) return null;
  const featured = (hit.side === "home" ? d.home : d.away).featured.find((x) => String(x.id) === pid);
  const p = featured || hit.p;
  return playerCtx(d, spot.game, hit.side, p, d.logs[pid] ? null : (profile.log || null));
}

