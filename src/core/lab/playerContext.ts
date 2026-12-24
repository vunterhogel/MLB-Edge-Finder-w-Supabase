/* Trend Lab player context loader (12/24): the ESPN calls behind core/lab/context.ts, made only when a player's
   panel is open, and cached:
     news          the player news feed (Rotowire notes), 3 hours
     schedules     each team he played for this season, 6 hours
     box scores    only for absences the news didn't explain, at most 8 per player, kept for good (a final box score
                   doesn't change)
   ESPN sends CORS headers, so calls go straight from the browser; on a failure they retry through Edge Finder's
   own proxy (nfl-stats-proxy, which allows ESPN's hosts). */
import { useEffect, useMemo, useState } from "react";
import { espnSite, jget } from "../espn";
import { cacheGet, cacheSet, fetchViaProxy } from "../dataProxy";
import type { LabGame } from "./engine";
import { adjustForJoins, exitsFromNews, fillStreaks, missedGames, reasonFromBox, reasonsFromNews, stints, teamMoves } from "./context";
import type { Absence, BoxEntry, Exit, NewsItem, SchedGame, Stint, TeamMove } from "./context";

const SPORTS: Record<string, { path: string; fantasy: string }> = {
  nba: { path: "basketball/nba", fantasy: "fba" },
  nfl: { path: "football/nfl", fantasy: "ffl" },
  nhl: { path: "hockey/nhl", fantasy: "fhl" },
};
export const hasPlayerContext = (sportId: string) => !!SPORTS[sportId];
const H = 3600000, MAX_BOX = 8;

async function getJson(url: string) {
  try { return await jget(url); } catch { return JSON.parse(await fetchViaProxy(url)); }
}
async function cached<T>(key: string, maxAge: number, load: () => Promise<T>): Promise<T> {
  const hit = cacheGet(key, maxAge);
  if (hit != null) return hit as T;
  const v = await load();
  cacheSet(key, v);
  return v;
}

export async function fetchNews(sportId: string, pid: string): Promise<NewsItem[]> {
  const s = SPORTS[sportId]; if (!s) return [];
  return cached(`ef_news_${sportId}_${pid}`, 3 * H, async () => {
    const d = await getJson(`https://site.api.espn.com/apis/fantasy/v2/games/${s.fantasy}/news/players?limit=100&playerId=${pid}`);
    return ((d && d.feed) || []).filter((f: any) => f && f.type !== "Media" && f.headline && f.published)
      .map((f: any) => ({ at: String(f.published), headline: String(f.headline).slice(0, 300) }));
  });
}

export async function fetchSchedule(sportId: string, teamId: string): Promise<SchedGame[]> {
  const s = SPORTS[sportId]; if (!s) return [];
  return cached(`ef_sched_${sportId}_${teamId}`, 6 * H, async () => {
    const d = await getJson(`${espnSite(s.path)}/teams/${teamId}/schedule`);
    const out: SchedGame[] = [];
    for (const e of (d && d.events) || []) {
      const c = e.competitions && e.competitions[0];
      const mine = c && (c.competitors || []).find((x: any) => String(x.id ?? (x.team && x.team.id)) === String(teamId));
      const opp = c && (c.competitors || []).find((x: any) => x !== mine);
      const st = (c && c.status && c.status.type) || (e.status && e.status.type) || {};
      out.push({ eventId: String(e.id), date: String(e.date), opp: (opp && opp.team && opp.team.abbreviation) || null, home: mine ? mine.homeAway === "home" : null, completed: !!st.completed });
    }
    return out;
  });
}

/** is he in the game's box score, and with what DNP reason (if any) */
export async function fetchBoxEntry(sportId: string, eventId: string, pid: string): Promise<BoxEntry | null> {
  const s = SPORTS[sportId]; if (!s) return null;
  try {
    return await cached(`ef_box_${sportId}_${eventId}_${pid}`, 365 * 24 * H, async () => {
      const d = await getJson(`${espnSite(s.path)}/summary?event=${eventId}`);
      for (const t of (d && d.boxscore && d.boxscore.players) || []) for (const cat of t.statistics || []) for (const a of cat.athletes || []) {
        if (!a.athlete || String(a.athlete.id) !== String(pid)) continue;
        if (a.didNotPlay || a.athlete.scratched) return { listed: true, dnp: true, reason: a.reason || (a.athlete.scratched ? "scratched" : null) };
        return { listed: true, dnp: false, reason: null };   // listed with a stat line: he did play (the gamelog lagged)
      }
      return { listed: false, dnp: false, reason: null };
    });
  } catch { return null; }
}

export interface PlayerContext { loading: boolean; stints: Stint[]; moves: TeamMove[]; absences: Absence[]; exits: Exit[]; scheduled: boolean; failed: boolean }

/** the context for one player's panel: games (any market; only team, date and event id are read) */
export function usePlayerContext(sportId: string, pid: string, games: LabGame[]): PlayerContext {
  const st = useMemo(() => stints(games), [games]);
  const curTeams = useMemo(() => [...new Set(st.filter((s) => s.season === "cur" && s.teamId).map((s) => s.teamId as string))], [st]);
  const played = useMemo(() => new Set(games.filter((g) => g.season === "cur" && g.eventId && (g.min == null || g.min > 0)).map((g) => g.eventId as string)), [games]);
  const [state, setState] = useState<{ key: string; news: NewsItem[]; absences: Absence[]; scheduled: boolean; failed: boolean; loading: boolean }>({ key: "", news: [], absences: [], scheduled: false, failed: false, loading: false });
  const key = `${sportId}|${pid}|${curTeams.join(",")}`;

  useEffect(() => {
    if (!hasPlayerContext(sportId) || !pid) return;
    let dead = false;
    setState((p) => ({ ...p, key, loading: true }));
    (async () => {
      const [news, scheds] = await Promise.all([
        fetchNews(sportId, pid).catch(() => null),
        Promise.all(curTeams.map((t) => fetchSchedule(sportId, t).then((g) => [t, g] as const).catch(() => [t, null] as const))),
      ]);
      const schedules: Record<string, SchedGame[]> = {};
      for (const [t, g] of scheds) if (g) schedules[t] = g;
      const scheduled = curTeams.length > 0 && curTeams.every((t) => schedules[t]);
      const nw = news || [];
      let abs = fillStreaks(adjustForJoins(reasonsFromNews(missedGames(st, played, schedules, Date.now()), nw), st, nw), games, nw);
      if (!dead) setState({ key, news: news || [], absences: abs, scheduled, failed: news == null && !scheduled, loading: true });
      // box scores, newest first, for absences the news didn't explain
      const todo = abs.filter((a) => !a.source).slice(0, MAX_BOX);
      const boxes = await Promise.all(todo.map((a) => fetchBoxEntry(sportId, a.eventId, pid)));
      const byId = new Map(todo.map((a, i) => [a.eventId, boxes[i]]));
      // a box score that shows him playing means the gamelog lagged: not an absence
      abs = abs.filter((a) => { const b = byId.get(a.eventId); return !(b && b.listed && !b.dnp); })
        .map((a) => (byId.has(a.eventId) ? reasonFromBox(a, byId.get(a.eventId) || null, sportId) : a));
      if (!dead) setState({ key, news: news || [], absences: abs, scheduled, failed: news == null && !scheduled, loading: false });
    })();
    return () => { dead = true; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  const fresh = state.key === key;
  const news = fresh ? state.news : [];
  return {
    loading: !fresh || state.loading, stints: st, moves: teamMoves(st, news),
    absences: fresh ? state.absences : [], exits: exitsFromNews(games, news), scheduled: fresh && state.scheduled, failed: fresh && state.failed,
  };
}
