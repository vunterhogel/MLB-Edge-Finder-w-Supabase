/* Defense vs position (Trend Lab step 2, 2026-12-03). Pure: no React, no network.

   Every sport hands over the same thing: one row per team per game saying what that team's players at each
   position produced, and against whom:
     { d: date or week (sorts in time order), off: offense team, def: defense team, pace?: possessions,
       pos: { G: { pts: 31, reb: 9, ... }, F: {...}, ... } }
   (team abbreviations as ESPN writes them, so they match game logs and the slate). From those rows:
   for every defense, position and stat, what it allowed per game over the season or its last N games,
   ranked across the league (1 = allows the least: the toughest). A stat marked side "offense" is ranked by
   what a team PRODUCES instead (an NHL goalie's saves depend on the shooting team, not on a defense).

   Ranks use the whole window as it stands today, the way defense-vs-position tables are usually read. The
   Lab's "vs the softest / toughest defenses" filter applies those ranks to a player's past games. */

export interface DvpRow { d: string | number; off: string; def: string; pace?: number | null; pos: Record<string, Record<string, number>> }
export interface DvpStat { key: string; label: string; parts?: string[]; side?: "defense" | "offense"; short?: string; minor?: boolean }
export interface DvpPosition { key: string; label: string }
export interface DvpCell { games: number; perGame: number | null; rank: number | null; tier: "tough" | "solid" | "mid" | "weak" | "soft" | null }
export interface DvpTable { teams: string[]; window: "season" | "recent"; recentN: number; paceAdj: boolean; league: Record<string, Record<string, number | null>>; cells: Record<string, Record<string, Record<string, DvpCell>>> }

const val = (s: Record<string, number> | undefined, st: DvpStat) => {
  if (!s) return null;
  if (st.parts) { let t = 0, any = false; for (const p of st.parts) if (s[p] != null) { t += s[p]; any = true; } return any ? t : null; }
  return s[st.key] != null ? s[st.key] : null;
};

/** tiers by rank among n teams: the 5 toughest, the next quarter, the middle, the next quarter, the 5 softest */
export function tierOf(rank: number | null, n: number): DvpCell["tier"] {
  if (rank == null || !n) return null;
  const edge = Math.min(5, Math.max(1, Math.round(n / 6)));
  if (rank <= edge) return "tough";
  if (rank > n - edge) return "soft";
  if (rank <= Math.round(n * 0.4)) return "solid";
  if (rank > n - Math.round(n * 0.4)) return "weak";
  return "mid";
}

/** the table: every team x position x stat, over the season or each team's last `recentN` games */
export function buildDvp(rows: DvpRow[], positions: DvpPosition[], stats: DvpStat[], opts: { window?: "season" | "recent"; recentN?: number; paceAdj?: boolean } = {}): DvpTable {
  const window = opts.window || "season", recentN = opts.recentN || 10, paceAdj = !!opts.paceAdj;
  const sorted = [...rows].sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0));
  const teams = [...new Set(sorted.flatMap((r) => [r.off, r.def]))].filter(Boolean).sort();
  // the rows that describe a team, by side: what it allowed (def) or what it produced (off)
  const byTeam = (side: "def" | "off") => { const m = new Map<string, DvpRow[]>(); for (const r of sorted) { const t = r[side]; (m.get(t) || m.set(t, []).get(t)!).push(r); } return m; };
  const asDef = byTeam("def"), asOff = byTeam("off");
  const pick = (list: DvpRow[] | undefined) => (!list ? [] : window === "recent" ? list.slice(-recentN) : list);
  const lgPace = (() => { const ps = sorted.map((r) => r.pace).filter((x): x is number => x != null && x > 0); return ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : null; })();
  const cells: DvpTable["cells"] = {}, league: DvpTable["league"] = {};
  for (const P of positions) {
    league[P.key] = {};
    for (const st of stats) {
      const per: { team: string; v: number | null; n: number }[] = [];
      for (const team of teams) {
        const list = pick((st.side === "offense" ? asOff : asDef).get(team));
        let tot = 0, n = 0, pace = 0;
        for (const r of list) { const v = val(r.pos[P.key], st); if (v == null) continue; tot += v; n++; pace += r.pace || 0; }
        let v = n ? tot / n : null;
        if (v != null && paceAdj && lgPace && pace > 0) v = (tot / pace) * lgPace; // per game at league-average pace
        per.push({ team, v, n });
      }
      const ok = per.filter((x) => x.v != null);
      league[P.key][st.key] = ok.length ? ok.reduce((a, x) => a + (x.v as number), 0) / ok.length : null;
      // rank 1 = allows the least (toughest); for an offense-side stat, 1 = produces the least
      const order = [...ok].sort((a, b) => (a.v as number) - (b.v as number));
      const rank = new Map(order.map((x, i) => [x.team, i + 1]));
      for (const x of per) {
        const c = ((cells[x.team] = cells[x.team] || {})[P.key] = cells[x.team][P.key] || {});
        const r = rank.get(x.team) ?? null;
        c[st.key] = { games: x.n, perGame: x.v, rank: r, tier: tierOf(r, ok.length) };
      }
    }
  }
  return { teams, window, recentN, paceAdj, league, cells };
}

export function cellFor(t: DvpTable | null, team: string | null, pos: string | null, stat: string | null): DvpCell | null {
  if (!t || !team || !pos || !stat) return null;
  return (t.cells[team] && t.cells[team][pos] && t.cells[team][pos][stat]) || null;
}
/** "3rd", "22nd" */
export const ordinal = (n: number | null) => { if (n == null) return "–"; const s = ["th", "st", "nd", "rd"], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };
/** plain words for a cell, e.g. "allows the 3rd most points to guards (28.4 a game)" */
export function describeCell(c: DvpCell | null, n: number, statLabel: string, posLabel: string, offense = false): string {
  if (!c || c.rank == null || c.perGame == null) return "";
  const most = n - c.rank + 1, fewest = c.rank;
  const what = offense ? `${statLabel.toLowerCase()} (as an offense)` : `${statLabel.toLowerCase()} to ${posLabel}`;
  const verb = offense ? "produces" : "allows";
  const head = most <= fewest ? `${verb} the ${most === 1 ? "" : `${ordinal(most)} `}most` : `${verb} the ${fewest === 1 ? "" : `${ordinal(fewest)} `}fewest`;
  return `${head} ${what} (${c.perGame.toFixed(1)} a game)`;
}

/* ---- the Lab's opponent filter ---- */
export type OppTier = "all" | "soft5" | "soft10" | "tough10" | "tough5";
export const OPP_TIERS: [OppTier, string][] = [["all", "Any defense"], ["soft5", "5 softest"], ["soft10", "10 softest"], ["tough10", "10 toughest"], ["tough5", "5 toughest"]];
/** does a defense with this rank (1 = toughest, of n) fall in the tier? */
export function inTier(rank: number | null, n: number, tier: OppTier) {
  if (tier === "all") return true;
  if (rank == null || !n) return false;
  if (tier === "tough5") return rank <= 5;
  if (tier === "tough10") return rank <= 10;
  if (tier === "soft5") return rank > n - 5;
  return rank > n - 10;
}
