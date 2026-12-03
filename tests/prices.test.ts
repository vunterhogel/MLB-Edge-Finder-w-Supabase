// Trend Lab prices (src/core/lab/prices.ts) and the screener using them.
import test from "node:test";
import assert from "node:assert/strict";
import { labGames } from "../src/core/lab/engine";
import { DEFAULT_RULE, screen } from "../src/core/lab/screener";
import { altLines, altMarketKey, labEntry, linePrice, parseAlt, prunePrices, saveAlt, setTyped, typedKey } from "../src/core/lab/prices";

// an alt-market response as The Odds API returns it (DraftKings posts mostly overs on alt ladders)
const resp = {
  bookmakers: [
    { key: "fanduel", markets: [{ key: "player_points_rebounds_assists_alternate", outcomes: [{ name: "Over", description: "Jalen Brunson", point: 29.5, price: -900 }] }] },
    { key: "draftkings", markets: [{ key: "player_points_rebounds_assists_alternate", outcomes: [
      { name: "Over", description: "Jalen Brunson", point: 29.5, price: -650 },
      { name: "Over", description: "Jalen Brunson", point: 34.5, price: -250 },
      { name: "Over", description: "Jalen Brunson", point: 39.5, price: 120 },
      { name: "Under", description: "Jalen Brunson", point: 39.5, price: -160 },
      { name: "Over", description: "Josh Hart", point: 19.5, price: -300 },
      { name: "Over", description: "Josh Hart", point: null, price: 100 },
    ] }] },
  ],
};

test("alt market keys exist only where The Odds API has an alt ladder", () => {
  const nba = { "Pts+Reb+Ast": "player_points_rebounds_assists", "Blk+Stl": "player_blocks_steals" };
  assert.equal(altMarketKey(nba, "Pts+Reb+Ast"), "player_points_rebounds_assists_alternate");
  assert.equal(altMarketKey(nba, "Blk+Stl"), null);
  assert.equal(altMarketKey({ "Anytime TD": "player_anytime_td" }, "Anytime TD"), null);
  assert.equal(altMarketKey({ "Outs": "pitcher_outs" }, "Outs"), "pitcher_outs_alternate");
});

test("parse: DraftKings only, by player, line and side; outcomes without a line are skipped", () => {
  const p = parseAlt(resp, "player_points_rebounds_assists_alternate", "2026-12-03T15:00:00Z", "2026-12-03");
  assert.deepEqual(p.players["jalen brunson"], { "29.5": { over: -650 }, "34.5": { over: -250 }, "39.5": { over: 120, under: -160 } });
  assert.deepEqual(p.players["josh hart"], { "19.5": { over: -300 } });
});

test("a line's price: typed beats the Board, the Board beats the alt pull; names match loosely", () => {
  prunePrices("2026-12-03");
  const pull = parseAlt(resp, "player_points_rebounds_assists_alternate", "2026-12-03T15:00:00Z", "2026-12-03");
  saveAlt("nba", "2026-12-03", "401", "Pts+Reb+Ast", pull);
  const c = { sport: "nba", date: "2026-12-03", pid: "3934672", name: "Jalen Brunson", gamePk: "401", market: "Pts+Reb+Ast" };
  assert.deepEqual([linePrice(c, "over", 34.5, null).odds, linePrice(c, "over", 34.5, null).src], [-250, "alt"]);
  const board = { id: "b1", odds: -115, line: "34.5", side: "over" };
  assert.equal(linePrice(c, "over", 34.5, board).src, "board");
  setTyped(typedKey("nba", "3934672", "Pts+Reb+Ast", "over", 34.5, "2026-12-03"), "-240");
  assert.deepEqual([linePrice(c, "over", 34.5, board).odds, linePrice(c, "over", 34.5, board).src, linePrice(c, "over", 34.5, board).fromBoard], [-240, "typed", null]);
  // ESPN's "J. Brunson Jr." style differences: last name + first initial when unique
  assert.equal(linePrice({ ...c, name: "Jalen Brunson Jr." }, "over", 39.5, null).odds, 120);
  assert.equal(linePrice({ ...c, name: "Jalen Brunson" }, "under", 34.5, null).odds, null);
  assert.deepEqual(altLines(c, "over").sort((a, b) => a - b), [29.5, 34.5, 39.5]);
  // a typed price for another day is dropped
  prunePrices("2026-12-04");
  assert.equal(linePrice(c, "over", 34.5, board).src, "board");
  // an entry for a line off the Board carries the price's source and the reason
  const e = labEntry({ gamePk: "401", game: "NYK@BOS", pid: "3934672", name: "Jalen Brunson" }, "Pts+Reb+Ast", "over", 34.5, -250, 0.82, 38.1, { odds: -250, text: "-250", src: "alt", fromBoard: null, at: "2026-12-03T15:00:00Z" }, "9/10");
  assert.equal(e.id, "401-3934672-Pts+Reb+Ast-34.5-over-lab"); assert.equal(e.pricedAt, "2026-12-03T15:00:00Z"); assert.equal(e.labNote, "9/10");
  assert.ok(Math.abs((e.ev as number) - (0.82 * 1.4 - 1)) < 1e-9);
});

test("screener: alt prices count as priced lines, and find mode picks the toughest priced line", () => {
  const meta = (r: any) => ({ date: r.date, opp: r.opp, home: true, min: 30, margin: null, post: false });
  const log = [40, 38, 31, 45, 36, 39, 33, 41, 30, 44, 37, 42].map((v, i) => ({ date: `2026-11-${String(30 - i).padStart(2, "0")}`, v, opp: "AAA" }));
  const alt: Record<number, number> = { 29.5: -650, 34.5: -250 };
  const s = {
    pid: "p", name: "Jalen Brunson", game: "NYK@BOS", gamePk: "401", opp: "BOS", isHome: false, pos: "PG", props: ["Pts+Reb+Ast"],
    games: (m: string) => labGames(log, [], (r: any) => r.v, m, meta),
    book: () => new Map([[37.5, { over: { id: "b-o", odds: -110, line: "37.5", side: "over" } }]]),
    price: (_m: string, side: any, line: number, be: any) => (be ? { odds: Number(be.odds), text: "", src: "board" as const, fromBoard: be, at: null }
      : side === "over" && alt[line] != null ? { odds: alt[line]!, text: "", src: "alt" as const, fromBoard: null, at: "t" } : { odds: null, text: "", src: null, fromBoard: null, at: null }),
    altLines: () => [29.5, 34.5],
  };
  const rule = { ...DEFAULT_RULE, window: "all" as const, target: 0.75, minGames: 10 };
  // unpriced: the toughest line at 75%+ is 35.5 (9 of 12; 36.5 is 8 of 12)
  assert.equal(screen([s], rule, () => null, () => false)[0].line, 35.5);
  // priced only: 35.5 has no price; 34.5 (alt, 9 of 12) is the toughest priced line at 75%+
  const r = screen([s], { ...rule, needPrice: true }, () => null, () => false)[0];
  assert.deepEqual([r.line, r.odds, r.price && r.price.src, r.entry], [34.5, -250, "alt", null]);
  // at 90%: only 29.5 (12 of 12) is priced and clears it
  assert.equal(screen([s], { ...rule, target: 0.9, needPrice: true }, () => null, () => false)[0].line, 29.5);
  assert.ok(r.edge != null);
});
