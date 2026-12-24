/* Trend Lab player context (12/24): team changes, games missed and why, games he left early. Pure: no React, no
   network (core/lab/playerContext.ts fetches; this file decides). Display only: nothing here feeds a projection.

   Sources, all ESPN:
   - Team per game: every gamelog row carries the team he played for (core/espn fetchGamelog, NFL's own parser).
     A change of team inside a season is a trade, waiver claim or signing; between seasons, an offseason move.
   - Games missed: his team's schedule minus the games in his gamelog, this season only.
   - Why: the player news feed (Rotowire notes: "Jones (knee) has been ruled out for Monday's game"). For a heavily
     covered player the feed only reaches back two or three weeks, so older absences fall back to the game's box
     score: listed with a DNP reason (e.g. coach's decision), or not listed at all (inactive, reason not reported).

   Honesty rule: a reason is shown only when a source says it. Anything else reads "reason not reported". */
import type { LabGame } from "./engine";

export interface Stint { team: string; teamId: string | null; season: "cur" | "prior"; from: string | null; to: string | null; n: number }
export interface NewsItem { at: string; headline: string; story?: string }
export interface SchedGame { eventId: string; date: string; opp: string | null; home: boolean | null; completed: boolean; post?: boolean }
export interface Absence { eventId: string; date: string; opp: string | null; home: boolean | null; team: string; reason: string | null; source: "news" | "box" | null; note: string | null }
export interface Exit { eventId: string | null; date: string; reason: string | null; note: string; returned: boolean }
export interface BoxEntry { listed: boolean; dnp: boolean; reason: string | null }
export interface TeamMove { from: string; to: string; season: "cur" | "prior" | "offseason"; lastOld: string | null; firstNew: string | null; at: string | null; note: string | null }

const day = (d: string | null | undefined) => { if (!d) return null; const t = Date.parse(String(d)); return isNaN(t) ? null : t; };
const DAY = 86400000;

/** stints, oldest first: consecutive games for one team within one season */
export function stints(games: LabGame[]): Stint[] {
  const rows = games.filter((g) => g.team).slice().sort((a, b) => (day(a.date) ?? 0) - (day(b.date) ?? 0));
  const out: Stint[] = [];
  for (const g of rows) {
    const last = out[out.length - 1];
    if (last && last.team === g.team && last.season === g.season) { last.to = g.date; last.n++; }
    else out.push({ team: g.team as string, teamId: g.teamId, season: g.season, from: g.date, to: g.date, n: 1 });
  }
  return out;
}

const TRADE_RX = /\b(traded|acquired|dealt|trade (?:sending|that sent)|claimed|signed|waived|released|re-signed)\b/i;
// he joined a team: traded to / acquired / claimed off waivers / signed with (not an extension or re-signing)
const JOIN_RX = /(\bsigned with\b|\bsigned \w+ to (?:its|the|their) (?:practice squad|53-man|active)|signed .{0,40}practice squad|\bclaimed\b.{0,40}waivers|\bacquired\b|\btraded to\b|\bwas traded\b|trade that sent)/i;
const isJoin = (h: string) => JOIN_RX.test(h) && !/extension|re-sign|elevated/i.test(h);
/** team changes: inside a season (trade, claim, signing) or between seasons (offseason), with the news item if any */
export function teamMoves(st: Stint[], news: NewsItem[] = []): TeamMove[] {
  const out: TeamMove[] = [];
  for (let i = 1; i < st.length; i++) {
    const a = st[i - 1], b = st[i];
    if (a.team === b.team) continue;
    const season = a.season === b.season ? b.season : "offseason";
    const lo = day(a.to), hi = day(b.from);
    // the trade note: published between his last game for the old team and his first for the new one (a little slack)
    const inWin = lo != null && hi != null ? news.filter((n) => { const t = day(n.at); return t != null && t >= lo - DAY && t <= hi + DAY; }) : [];
    // the latest "joined" note wins (waived, then claimed: the claim is the move); else the first move note
    const joins = inWin.filter((n) => isJoin(n.headline)).sort((x, y) => (day(y.at) ?? 0) - (day(x.at) ?? 0));
    const hit = joins[0] || inWin.filter((n) => TRADE_RX.test(n.headline)).sort((x, y) => (day(x.at) ?? 0) - (day(y.at) ?? 0))[0];
    out.push({ from: a.team, to: b.team, season, lastOld: a.to, firstNew: b.from, at: hit ? hit.at : null, note: hit ? hit.headline : null });
  }
  return out;
}

/* what kind of absence a news line describes, and the parenthetical it names ("(knee)", "(trade pending)") */
const OUT_RX = /\b(ruled out|won't play|will not play|won't suit up|not play|out for|out Monday|out Tuesday|out Wednesday|out Thursday|out Friday|out Saturday|out Sunday|inactive|sidelined|will miss|missed|miss(?:es)? (?:the|his|\w+day)|sit(?:s|ting)? out|healthy scratch|scratched|DNP|did not play|didn't play|not dress|rest(?:ing|ed)?\b|suspend|personal|illness|recalled|called up|sent down|assigned|reassigned|loaned|optioned|G League|AHL|placed on (?:injured reserve|IR)|on IR|injured reserve|designation to return|practice window|PUP|physically unable|non-football|NFI|out indefinitely)\b/i;
const EXIT_RX = /\b(exited|left (?:the |\w+'s )?(?:game|contest)|did not return|didn't return|won't return|will not return|left early|for the rest of)\b/i;
const KIND: [RegExp, string][] = [
  [/healthy scratch/i, "healthy scratch"], [/\brest(?:ing|ed)?\b|load management/i, "rest"], [/suspend/i, "suspension"],
  [/personal/i, "personal"], [/illness|sick/i, "illness"], [/coach'?s decision|DNP-CD/i, "coach's decision"],
  [/recalled|called up|sent down|assigned|reassigned|loaned|optioned|G League|AHL/i, "minors / G League"],
  [/trade/i, "trade pending"],
];
export function reasonOf(headline: string): string | null {
  const paren = String(headline).match(/\(([^)]{2,40})\)/);
  if (paren) return paren[1].toLowerCase();
  for (const [rx, word] of KIND) if (rx.test(headline)) return word;
  return null;
}

/** games missed this season: each stint's team games he isn't in, between the previous stint's last game and this
    stint's last game (the current stint runs to `now`). Postseason only counts for the team's own postseason. */
export function missedGames(st: Stint[], played: Set<string>, schedules: Record<string, SchedGame[]>, now: number): Absence[] {
  const cur = st.filter((s) => s.season === "cur");
  const out: Absence[] = [];
  cur.forEach((s, i) => {
    const sched = (s.teamId && schedules[s.teamId]) || [];
    const lo = i === 0 ? -Infinity : (day(cur[i - 1].to) ?? -Infinity);
    const hi = i === cur.length - 1 ? now : (day(s.to) ?? now);
    for (const g of sched) {
      const t = day(g.date);
      if (!g.completed || t == null || t <= lo || t > hi + DAY / 2 || played.has(String(g.eventId))) continue;
      out.push({ eventId: String(g.eventId), date: g.date, opp: g.opp, home: g.home, team: s.team, reason: null, source: null, note: null });
    }
  });
  return out.sort((a, b) => (day(b.date) ?? 0) - (day(a.date) ?? 0));
}

/** attach a reason from the news feed: the closest "out" note from three days before the game to a day after */
export function reasonsFromNews(abs: Absence[], news: NewsItem[]): Absence[] {
  return abs.map((a) => {
    const t = day(a.date);
    if (t == null) return a;
    const cands = news.filter((n) => { const nt = day(n.at); return nt != null && nt >= t - 3 * DAY && nt <= t + DAY && OUT_RX.test(n.headline) && !EXIT_RX.test(n.headline); })
      .sort((x, y) => Math.abs((day(x.at) ?? 0) - t) - Math.abs((day(y.at) ?? 0) - t));
    const n = cands[0];
    return n ? { ...a, reason: reasonOf(n.headline) || "out (reason not given)", source: "news", note: n.headline } : a;
  });
}

/** games before he joined the team don't count as missed. The join date comes from the latest "joined" note
    (traded to, acquired, claimed off waivers, signed with) between his previous team's last game (or 45 days before
    his first game, for his first team this season) and his first game for this team. Without one, games of the new
    team before his first game read "between teams". */
export function adjustForJoins(abs: Absence[], st: Stint[], news: NewsItem[]): Absence[] {
  const cur = st.filter((s) => s.season === "cur");
  let out = abs;
  cur.forEach((s, i) => {
    const first = day(s.from); if (first == null) return;
    const lo = i > 0 ? (day(cur[i - 1].to) ?? first - 45 * DAY) : first - 45 * DAY;
    const join = news.filter((n) => { const t = day(n.at); return t != null && t > lo && t <= first + DAY && isJoin(n.headline); })
      .sort((x, y) => (day(y.at) ?? 0) - (day(x.at) ?? 0))[0];
    const jt = join ? day(join.at) : null;
    out = out.filter((a) => !(a.team === s.team && jt != null && (day(a.date) ?? 0) < jt));
    if (i > 0 && !join) out = out.map((a) => (a.team === s.team && !a.source && (day(a.date) ?? 0) < first
      ? { ...a, reason: "between teams", source: "news", note: `He moved from ${cur[i - 1].team} to ${s.team}; the date he joined isn't in his news feed.` } : a));
  });
  return out;
}

/** one absence that spans several games (IR, a multi-week injury) gets one reason: games with no note of their own
    take the streak's reason, or a status note from up to three weeks before the streak began ("will begin the season
    on IR"). A streak ends at any game he played. */
export function fillStreaks(abs: Absence[], games: LabGame[], news: NewsItem[]): Absence[] {
  const playedT = games.filter((g) => g.season === "cur" && g.date).map((g) => day(g.date) as number).sort((a, b) => a - b);
  const asc = abs.slice().sort((a, b) => (day(a.date) ?? 0) - (day(b.date) ?? 0));
  const streaks: Absence[][] = [];
  for (const a of asc) {
    const last = streaks[streaks.length - 1], t = day(a.date) ?? 0;
    const prevT = last ? day(last[last.length - 1].date) ?? 0 : null;
    if (last && prevT != null && !playedT.some((p) => p > prevT && p < t)) last.push(a); else streaks.push([a]);
  }
  const fixed = new Map<string, Absence>();
  for (const sk of streaks) {
    const withReason = sk.find((a) => a.source === "news" && a.reason && a.reason !== "between teams");
    let reason = withReason ? withReason.reason : null, note = withReason ? withReason.note : null;
    if (!reason) {
      const t0 = day(sk[0].date) ?? 0, t1 = day(sk[sk.length - 1].date) ?? 0;
      const n = news.filter((x) => { const t = day(x.at); return t != null && t >= t0 - 21 * DAY && t <= t1 + DAY && OUT_RX.test(x.headline) && !EXIT_RX.test(x.headline); })
        .sort((x, y) => Math.abs((day(x.at) ?? 0) - t0) - Math.abs((day(y.at) ?? 0) - t0))[0];
      if (n) { reason = reasonOf(n.headline) || "out (reason not given)"; note = n.headline; }
    }
    if (!reason) continue;
    for (const a of sk) if (!a.source) fixed.set(a.eventId, { ...a, reason, source: "news", note: sk.length > 1 ? `Same absence (${sk.length} games): ${note}` : note });
  }
  return abs.map((a) => fixed.get(a.eventId) || a);
}

/** a box-score answer for an absence the news didn't explain: listed as DNP with a reason, or not listed at all */
export function reasonFromBox(a: Absence, box: BoxEntry | null, sport = ""): Absence {
  if (!box) return a;
  if (box.listed && box.dnp) return { ...a, reason: box.reason ? box.reason.toLowerCase() : "did not play", source: "box", note: `Box score: DNP${box.reason ? ` (${box.reason.toLowerCase()})` : ""}` };
  if (box.listed) return a;   // he has a stat line: the caller drops it as a gamelog lag
  // NFL box scores list only players who recorded a stat, so "not listed" can also mean active without a touch
  if (sport === "nfl") return { ...a, reason: null, source: "box", note: "No stats in the box score: inactive, or active without recording a stat. Reason not reported" };
  return { ...a, reason: null, source: "box", note: "Not in the box score: inactive, reason not reported" };
}

/** games he played but left early, from the news feed (same day, or the next morning) */
export function exitsFromNews(games: LabGame[], news: NewsItem[]): Exit[] {
  const out: Exit[] = [];
  for (const n of news) {
    if (!EXIT_RX.test(n.headline) || /\breturned to\b/i.test(n.headline)) continue;
    const t = day(n.at); if (t == null) continue;
    const g = games.find((x) => { const gt = day(x.date); return gt != null && t >= gt - DAY / 4 && t <= gt + DAY; });
    if (!g || out.some((e) => e.eventId === g.eventId)) continue;
    // "Jones (ankle) returned to Wednesday's game": hurt, but came back in the same game
    const back = news.some((m) => /\breturned to\b/i.test(m.headline) && Math.abs((day(m.at) ?? 0) - t) <= DAY);
    out.push({ eventId: g.eventId, date: g.date as string, reason: reasonOf(n.headline), note: n.headline, returned: back });
  }
  return out;
}

/** average of the stat by stint (this season and last), for the "with DEN vs with LAC" line */
export function stintAverages(games: LabGame[], st: Stint[]) {
  return st.map((s) => {
    const vs = games.filter((g) => g.team === s.team && g.season === s.season && g.value != null).map((g) => g.value as number);
    return { ...s, games: vs.length, avg: vs.length ? vs.reduce((a, b) => a + b, 0) / vs.length : null };
  });
}

/** short date "12/17", in local time (an evening game in ET is the next day in UTC) */
export const md = (d: string | null | undefined) => { const t = day(d); if (t == null) return ""; const x = new Date(t); return `${x.getMonth() + 1}/${x.getDate()}`; };
