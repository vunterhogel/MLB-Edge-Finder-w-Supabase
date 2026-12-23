/* Trend Lab screener (step 3, 2026-12-03). Pure: no React, no network.

   A rule scans every player and market on today's slate and keeps the lines that pass it:
     - the sample: which past games count (window, venue, playing time, rest, games vs defenses in a tier)
     - the bar: hit rate at least X (raw, or the realistic rate shrunk toward his longer history), in at least
       N games
     - the line: either the Board's line ("at the book line"), or the toughest line he clears at the bar
       ("find the line": the alt-ladder question), with an optional floor and a cushion past the book line
     - tonight: the opponent's tier against his position for that market (defense vs position)
   Output rows say which line, how often, on what sample, and the Board's price when it has one. */
import type { OppGoalie } from "./goalie";
import { DEFAULT_FILTER, filterGames, hitRate, ladder, ladderLines, lineAtTarget, priceCheck, shrunkRate, wilson } from "./engine";
import type { LabFilter, LabGame, Side } from "./engine";
import type { OppTier } from "./dvp";
import type { LinePrice } from "./prices";

export interface ScreenRule {
  id: string; name: string;
  markets: string[];                       // empty = every market
  side: "over" | "under" | "both";
  window: LabFilter["window"];
  venue: "all" | "home" | "away" | "tonight"; // "tonight" = the same spot as tonight's game
  minMin: number | null;
  rest: LabFilter["rest"];
  sampleTier: OppTier;                     // only past games vs defenses in this tier (at his position)
  minGames: number;
  target: number;                          // hit rate at least
  measure: "rate" | "real";
  lineMode: "book" | "find";
  minLine: number | null;                  // find mode: the line found must be at least this (over) / at most (under)
  minCushion: number | null;               // find mode: at least this far past the book line
  tonight: OppTier;                        // tonight's opponent, at his position for that market
  needPrice: boolean;                      // only lines with a DraftKings price (the Board's, an alt pull or typed in)
}
export const DEFAULT_RULE: ScreenRule = { id: "custom", name: "Custom rule", markets: [], side: "over", window: "cur", venue: "all", minMin: null, rest: "all", sampleTier: "all", minGames: 8, target: 0.8, measure: "rate", lineMode: "find", minLine: null, minCushion: null, tonight: "all", needPrice: false };

// built-in rules: every sport
export const BUILT_IN_RULES: ScreenRule[] = [
  { ...DEFAULT_RULE, id: "b-book80", name: "Clears the book line 80%+ (last 10)", side: "both", window: "l10", lineMode: "book", target: 0.8, minGames: 8 },
  { ...DEFAULT_RULE, id: "b-ladder90", name: "Alt ladder: 90%+ this season", side: "over", window: "cur", lineMode: "find", target: 0.9, minGames: 10 },
  { ...DEFAULT_RULE, id: "b-soft", name: "Soft matchup, 80%+ at the book line", side: "over", window: "cur", lineMode: "book", target: 0.8, minGames: 10, tonight: "soft10" },
  { ...DEFAULT_RULE, id: "b-softsoft", name: "Feasts on soft defenses, faces one tonight", side: "over", window: "cur", sampleTier: "soft10", lineMode: "find", target: 0.85, minGames: 4, tonight: "soft10" },
  { ...DEFAULT_RULE, id: "b-tough-under", name: "Unders vs tough defenses", side: "under", window: "cur", lineMode: "book", target: 0.7, minGames: 10, tonight: "tough10" },
];

export interface ScreenSubject {
  pid: string; name: string; game: string; gamePk: string; opp: string | null; isHome: boolean; pos: string | null; gameTimeIso?: string | null;
  props: string[];
  games: (market: string) => LabGame[];                               // his game rows for that market, newest first
  book: (market: string) => Map<number, { over?: any; under?: any }>;  // the Board's lines for that market
  // a line's DraftKings price: typed > the Board's play > an alt pull (core/lab/prices.ts). Without it, the Board only.
  price?: (market: string, side: Side, line: number, boardEntry: any | null) => LinePrice;
  altLines?: (market: string, side: Side) => number[];                // lines an alt pull priced (added to the ladder)
  goalie?: OppGoalie | null;                                          // NHL: tonight's opposing goalie (display only)
}
export interface ScreenDefense { inTier: (team: string | null, tier: OppTier) => boolean; rank: number | null; tier: string | null; text: string } // rank: 1 = the best defense
export interface ScreenRow {
  key: string; pid: string; name: string; game: string; gamePk: string; opp: string | null; market: string; side: Side; line: number;
  hits: number; n: number; rate: number | null; real: number | null; range: [number, number] | null; avg: number | null;
  bookLine: number | null; cushion: number | null; entry: any | null; odds: number | null; edge: number | null;
  price: LinePrice | null; gameTimeIso: string | null;
  oppRank: number | null; oppTier: string | null; oppText: string;
  goalie: OppGoalie | null;
}

/** the Lab filter a rule's sample means, for one player (venue "tonight" resolves to his spot tonight) */
export function ruleFilter(rule: ScreenRule, isHome: boolean): LabFilter {
  return { ...DEFAULT_FILTER, window: rule.window, venue: rule.venue === "tonight" ? (isHome ? "home" : "away") : rule.venue, minMin: rule.minMin, rest: rule.rest, oppTier: rule.sampleTier };
}

export function screen(subjects: ScreenSubject[], rule: ScreenRule, defense: (opp: string | null, pos: string | null, market: string, pid?: string) => ScreenDefense | null, yesNo: (m: string) => boolean): ScreenRow[] {
  const out: ScreenRow[] = [];
  const sides: Side[] = rule.side === "both" ? ["over", "under"] : [rule.side];
  for (const s of subjects) {
    const f = ruleFilter(rule, s.isHome);
    for (const market of s.props) {
      if (rule.markets.length && !rule.markets.includes(market)) continue;
      const def = defense(s.opp, s.pos, market, s.pid);
      // tonight's matchup and the sample's defense tier both need defense numbers for this market
      if (rule.tonight !== "all" && !(def && def.inTier(s.opp, rule.tonight))) continue;
      if (rule.sampleTier !== "all" && !def) continue;
      const games = s.games(market);
      const sample = filterGames(games, f, def ? (t) => def.inTier(t, rule.sampleTier) : null);
      if (sample.length < Math.max(1, rule.minGames)) continue;
      const values = sample.map((g) => g.value as number);
      const base = games.filter((g) => g.value != null).map((g) => g.value as number);
      const avg = values.reduce((a, b) => a + b, 0) / values.length;
      const book = s.book(market), yn = yesNo(market);
      for (const side of sides) {
        if (yn && side === "under" && rule.lineMode === "find") continue;
        // the row for a line, or null when the rule needs a price and there isn't one
        const row = (line: number, hits: number, n: number, rate: number | null, real: number | null): ScreenRow | null => {
          const b = book.get(line), be = b ? b[side] || null : null;
          const p: LinePrice | null = s.price ? s.price(market, side, line, be) : be ? { odds: Number(be.odds), text: "", src: "board", fromBoard: be, at: null } : null;
          const odds = p && p.odds != null ? p.odds : null;
          if (rule.needPrice && odds == null) return null;
          const bookLines = [...book.keys()];
          const bookLine = bookLines.length ? bookLines.reduce((a, x) => (Math.abs(x - line) < Math.abs(a - line) ? x : a)) : null;
          const cushion = bookLine == null ? null : side === "under" ? bookLine - line : line - bookLine;
          const chk = priceCheck(real, odds);
          return { key: `${s.gamePk}|${s.pid}|${market}|${side}|${line}`, pid: s.pid, name: s.name, game: s.game, gamePk: s.gamePk, opp: s.opp, market, side, line, hits, n, rate, real, range: wilson(hits, n), avg,
            bookLine, cushion, entry: p && p.fromBoard ? p.fromBoard : null, odds, edge: chk ? chk.edge : null, price: p && p.odds != null ? p : null, gameTimeIso: s.gameTimeIso || null,
            oppRank: def ? def.rank : null, oppTier: def ? def.tier : null, oppText: def ? def.text : "", goalie: s.goalie || null };
        };
        if (rule.lineMode === "book") {
          for (const line of book.keys()) {
            const e = book.get(line)![side];
            if (!e) continue;
            const h = hitRate(values, line, side), b = hitRate(base, line, side);
            const real = shrunkRate(h.hits, h.n, b.n >= 5 ? b.rate : null);
            if (((rule.measure === "real" ? real : h.rate) ?? -1) < rule.target - 1e-9) continue;
            const x = row(line, h.hits, h.n, h.rate, real);
            if (x) out.push(x);
          }
        } else {
          const lines = yn ? [0.5] : ladderLines(base, [...book.keys(), ...(s.altLines ? s.altLines(market, side) : [])]);
          const rungs = ladder(values, base, side, lines);
          // "priced lines only": the toughest PRICED line that still clears the bar
          const r = lineAtTarget(rule.needPrice ? rungs.filter((x) => row(x.line, x.hits, x.n, x.rate, x.real)) : rungs, rule.target, side, rule.measure);
          if (!r) continue;
          if (rule.minLine != null && (side === "under" ? r.line > rule.minLine : r.line < rule.minLine)) continue;
          const x = row(r.line, r.hits, r.n, r.rate, r.real);
          if (!x || (rule.minCushion != null && (x.cushion == null || x.cushion < rule.minCushion))) continue;
          out.push(x);
        }
      }
    }
  }
  return out;
}

/** a short summary of a rule for headers and tracked-bet notes */
export function describeRule(r: ScreenRule): string {
  const w = { l5: "last 5", l10: "last 10", l15: "last 15", l20: "last 20", cur: "this season", prior: "last season", all: "both seasons", dates: "custom dates" }[r.window];
  const tier = (t: OppTier) => ({ all: "", soft5: "the 5 softest", soft10: "the 10 softest", tough10: "the 10 toughest", tough5: "the 5 toughest" }[t]);
  const parts = [`${Math.round(r.target * 100)}%+ ${r.measure === "real" ? "realistic " : ""}${r.lineMode === "book" ? "at the book line" : "at the toughest line"}`, `${w}, ${r.minGames}+ games`];
  if (r.side !== "both") parts.push(`${r.side}s`);
  if (r.venue !== "all") parts.push(r.venue === "tonight" ? "same venue as tonight" : `${r.venue} games`);
  if (r.sampleTier !== "all") parts.push(`games vs ${tier(r.sampleTier)} defenses`);
  if (r.tonight !== "all") parts.push(`tonight vs ${tier(r.tonight)}`);
  if (r.minLine != null && r.lineMode === "find") parts.push(`line ${r.side === "under" ? "at most" : "at least"} ${r.minLine}`);
  if (r.minCushion != null && r.lineMode === "find") parts.push(`${r.minCushion}+ past the book line`);
  if (r.needPrice) parts.push("priced lines only");
  if (r.markets.length) parts.push(r.markets.length <= 2 ? r.markets.join(", ") : `${r.markets.length} markets`);
  return parts.join("; ");
}
