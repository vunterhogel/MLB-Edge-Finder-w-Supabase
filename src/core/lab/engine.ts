/* Trend Lab engine (2026-12-02). Pure: no React, no network. Every sport feeds it the same thing, a player's
   own game rows (newest first) plus two small functions from its adapter:
     value(row, market)  the stat for that market in that game (each sport's trendValueForGame)
     meta(row)           date, opponent, home or away, playing time, margin, playoff game
   From those it filters a sample (window, venue, opponent, playing time, rest, margin), then builds a ladder:
   for every line, how often he cleared it, a realistic rate and range, and how that compares with a price.

   Honesty rules (Hunter, 12/2: "a 90% hit rate isn't an edge until the price says so"):
   - "Realistic rate" shrinks the sample's hit rate toward the same line's rate over his whole loaded history
     (this season and last), K games' worth, so a 9-for-10 run isn't taken at face value.
   - The range is an 80% Wilson interval on the raw sample: how much the true rate could differ from it.
   - A price is compared with the realistic rate, never the raw one. */

export interface LabMeta { date: string | null; opp: string | null; home: boolean | null; min: number | null; margin: number | null; post: boolean }
// team / teamId / eventId are read straight off the row (ESPN gamelog rows carry them; 12/24), null where a sport's rows don't
export interface LabGame extends LabMeta { value: number | null; season: "cur" | "prior"; rest: number | null; row: unknown; team: string | null; teamId: string | null; eventId: string | null }
export type Side = "over" | "under";
export interface LabFilter {
  window: "l5" | "l10" | "l15" | "l20" | "cur" | "prior" | "all" | "dates";
  from?: string | null; to?: string | null;
  venue: "all" | "home" | "away";
  opp: string | null;            // only games against this opponent
  minMin: number | null;         // playing time at least
  rest: "all" | "b2b" | "1" | "2+"; // days off before the game: back-to-back = 0 days off
  margin: "all" | "close" | "blowout"; marginPts: number;
  post: boolean;                 // include playoff games
  oppTier?: "all" | "soft5" | "soft10" | "tough10" | "tough5"; // only games against defenses in this tier (core/lab/dvp.ts)
  team?: string | null;          // only games he played for this team (12/24: e.g. since a trade)
}
export const DEFAULT_FILTER: LabFilter = { window: "l10", from: null, to: null, venue: "all", opp: null, minMin: null, rest: "all", margin: "all", marginPts: 10, post: true, oppTier: "all" };
/** for the defense filter: is a game's opponent in the chosen tier? (rank lookups live in dvp.ts) */
export type OppCheck = (opp: string | null) => boolean;
export const SHRINK_K = 6;       // games of his longer history mixed into a sample's rate
const Z80 = 1.2816;

const dayNum = (d: string | null) => { if (!d) return null; const t = Date.parse(String(d).slice(0, 10)); return isNaN(t) ? null : Math.round(t / 86400000); };

/** one row per game, newest first, with days of rest before each game (counted across both seasons) */
export function labGames(cur: unknown[], prior: unknown[], value: (row: any, market: string) => number | null, market: string, meta: (row: any) => LabMeta): LabGame[] {
  const all: LabGame[] = [];
  const add = (rows: unknown[], season: "cur" | "prior") => { for (const r of rows || []) { const m = meta(r), x = (r || {}) as any; all.push({ ...m, value: value(r, market), season, rest: null, row: r, team: x.team ?? null, teamId: x.teamId != null ? String(x.teamId) : null, eventId: x.eventId != null ? String(x.eventId) : null }); } };
  add(cur, "cur"); add(prior, "prior");
  // newest first by date (rows without a date keep their order at the end of their season)
  all.sort((a, b) => (dayNum(b.date) ?? -1) - (dayNum(a.date) ?? -1));
  for (let i = 0; i < all.length - 1; i++) {
    const a = dayNum(all[i].date), b = dayNum(all[i + 1].date);
    if (a != null && b != null && a - b > 0 && a - b < 40) all[i].rest = a - b - 1; // days off in between
  }
  return all;
}

/** the games the sample uses: every filter first, then the window (so "last 10 home games" means 10 home games) */
export function filterGames(games: LabGame[], f: LabFilter, oppOk: OppCheck | null = null): LabGame[] {
  let out = games.filter((g) => g.value != null);
  if (f.oppTier && f.oppTier !== "all" && oppOk) out = out.filter((g) => oppOk(g.opp));
  if (!f.post) out = out.filter((g) => !g.post);
  if (f.venue !== "all") out = out.filter((g) => g.home === (f.venue === "home"));
  if (f.opp) out = out.filter((g) => g.opp === f.opp);
  if (f.team) out = out.filter((g) => g.team === f.team);
  if (f.minMin != null && !isNaN(f.minMin)) out = out.filter((g) => g.min != null && g.min >= f.minMin!);
  if (f.rest !== "all") out = out.filter((g) => g.rest != null && (f.rest === "b2b" ? g.rest === 0 : f.rest === "1" ? g.rest === 1 : g.rest >= 2));
  if (f.margin !== "all") out = out.filter((g) => g.margin != null && (f.margin === "close" ? Math.abs(g.margin) <= f.marginPts : Math.abs(g.margin) > f.marginPts));
  if (f.window === "cur") out = out.filter((g) => g.season === "cur");
  else if (f.window === "prior") out = out.filter((g) => g.season === "prior");
  else if (f.window === "dates") { const a = dayNum(f.from || null), b = dayNum(f.to || null); out = out.filter((g) => { const d = dayNum(g.date); return d != null && (a == null || d >= a) && (b == null || d <= b); }); }
  else if (f.window !== "all") out = out.slice(0, Number(f.window.slice(1)));
  return out;
}

export const clears = (v: number, line: number, side: Side) => (side === "under" ? v < line : v > line);
export function hitRate(values: number[], line: number, side: Side) {
  const hits = values.filter((v) => clears(v, line, side)).length;
  return { n: values.length, hits, rate: values.length ? hits / values.length : null };
}
/** 80% Wilson interval for hits out of n */
export function wilson(hits: number, n: number, z = Z80): [number, number] | null {
  if (!n) return null;
  const p = hits / n, d = 1 + (z * z) / n, c = p + (z * z) / (2 * n), w = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [Math.max(0, (c - w) / d), Math.min(1, (c + w) / d)];
}
/** the sample's rate, shrunk toward his longer history at the same line (K games' worth) */
export function shrunkRate(hits: number, n: number, baseRate: number | null, k = SHRINK_K) {
  const p0 = baseRate == null ? 0.5 : baseRate;
  return (hits + k * p0) / (n + k);
}

/** sensible lines to show: half-points over his range, in steps that keep the ladder to about 30 rungs */
export function ladderLines(values: number[], extra: number[] = []): number[] {
  const vs = values.filter((v) => v != null && isFinite(v));
  if (!vs.length) return [...new Set(extra)].sort((a, b) => a - b);
  const lo = Math.min(...vs), hi = Math.max(...vs), range = Math.max(1, hi - lo);
  const step = [1, 2, 5, 10, 25, 50].find((s) => range / s <= 30) || 100;
  // whole-number steps sit on the half point above (0.5, 1.5 ...); bigger steps on the half point below a round
  // number (49.5, 54.5 ...), the way books post yardage and combo lines
  const lines: number[] = [];
  for (let x = Math.floor(lo / step) * step; x <= hi + step; x += step) lines.push(step === 1 ? x + 0.5 : Math.max(0.5, x - 0.5));
  return [...new Set([...lines, ...extra.filter((x) => x != null && isFinite(x))])].sort((a, b) => a - b);
}

export interface Rung { line: number; n: number; hits: number; rate: number | null; real: number | null; range: [number, number] | null; baseRate: number | null }
/** the ladder for one side: sample = the filtered games, base = his whole loaded history (for the shrink) */
export function ladder(sample: number[], base: number[], side: Side, lines: number[]): Rung[] {
  return lines.map((line) => {
    const s = hitRate(sample, line, side), b = hitRate(base, line, side);
    return { line, n: s.n, hits: s.hits, rate: s.rate, real: s.n ? shrunkRate(s.hits, s.n, b.n >= 5 ? b.rate : null) : null, range: wilson(s.hits, s.n), baseRate: b.rate };
  });
}
/** the toughest line he still clears at least `target` of the time (raw sample rate): highest for an over, lowest for an under */
export function lineAtTarget(rungs: Rung[], target: number, side: Side, by: "rate" | "real" = "rate"): Rung | null {
  const ok = rungs.filter((r) => r.n > 0 && (r[by] ?? -1) >= target - 1e-9);
  if (!ok.length) return null;
  return side === "under" ? ok.reduce((a, b) => (b.line < a.line ? b : a)) : ok.reduce((a, b) => (b.line > a.line ? b : a));
}

/* ---- prices ---- */
export const decimal = (american: number) => (american > 0 ? 1 + american / 100 : 1 + 100 / -american);
export const implied = (american: number) => 1 / decimal(american);
/** a price against a rate: break-even %, edge (rate - break-even) and EV per unit at that rate */
export function priceCheck(rate: number | null, american: number | null) {
  if (american == null || isNaN(american) || american === 0 || (american > -100 && american < 100)) return null;
  const be = implied(american);
  return { breakEven: be, edge: rate == null ? null : rate - be, ev: rate == null ? null : rate * decimal(american) - 1 };
}
/** the fair American price for a probability */
export function fairAmerican(p: number | null) {
  if (p == null || p <= 0 || p >= 1) return null;
  return p >= 0.5 ? -Math.round((100 * p) / (1 - p)) : Math.round((100 * (1 - p)) / p);
}
/** parse what someone types as odds: "-150", "+120", "120", "1.83" (decimal) */
export function parseOdds(s: string): number | null {
  const t = String(s || "").trim().replace(/\s/g, "").replace(/[\u2212\u2013\u2014]/g, "-");
  if (!t) return null;
  const x = Number(t);
  if (isNaN(x)) return null;
  if (/^[+-]/.test(t) || Math.abs(x) >= 100) return Math.abs(x) >= 100 ? Math.round(x) : null;
  if (x > 1 && x < 100) return x >= 2 ? Math.round((x - 1) * 100) : -Math.round(100 / (x - 1)); // decimal odds
  return null;
}

/* ---- per-row margin from ESPN's result + score ("W" + "112-104") ---- */
export function marginOf(result: unknown, score: unknown): number | null {
  const m = String(score || "").match(/(\d+)\s*-\s*(\d+)/);
  if (!m) return null;
  const d = Math.abs(Number(m[1]) - Number(m[2])), r = String(result || "").toUpperCase();
  return r.startsWith("W") ? d : r.startsWith("L") ? -d : r.startsWith("T") ? 0 : null;
}

/** a short plain-language summary of a filter, for headers and tracked-bet notes */
export function describeFilter(f: LabFilter, timeLabel = "minutes"): string {
  const w = { l5: "last 5", l10: "last 10", l15: "last 15", l20: "last 20", cur: "this season", prior: "last season", all: "both seasons", dates: `${f.from || "start"} to ${f.to || "today"}` }[f.window];
  const parts = [w];
  if (f.venue !== "all") parts.push(f.venue === "home" ? "home" : "away");
  if (f.opp) parts.push(`vs ${f.opp}`);
  if (f.team) parts.push(`with ${f.team}`);
  if (f.minMin != null) parts.push(`${f.minMin}+ ${timeLabel}`);
  if (f.rest !== "all") parts.push(f.rest === "b2b" ? "back-to-backs" : f.rest === "1" ? "1 day off" : "2+ days off");
  if (f.margin !== "all") parts.push(f.margin === "close" ? `margin ${f.marginPts} or less` : `margin over ${f.marginPts}`);
  if (f.oppTier && f.oppTier !== "all") parts.push({ soft5: "vs the 5 softest defenses", soft10: "vs the 10 softest defenses", tough10: "vs the 10 toughest defenses", tough5: "vs the 5 toughest defenses" }[f.oppTier] + " at his position");
  if (!f.post) parts.push("regular season");
  return parts.join(", ");
}
