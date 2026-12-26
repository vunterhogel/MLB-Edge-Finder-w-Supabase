// Automatic pre-game pulls: the collector's planning (supabase/functions/odds-collector/plan.ts) and its market
// list, which must match what the app's own pull asks for.
import test from "node:test";
import assert from "node:assert/strict";
import { planTick, type PlanInput } from "../supabase/functions/odds-collector/plan";
import CONFIG from "../supabase/functions/odds-collector/markets.json";
import * as nba from "../src/sports/nba/config";
import * as nhl from "../src/sports/nhl/config";
import * as nfl from "../src/sports/nfl/config";
import * as mlb from "../src/sports/mlb/config";
import { CONSENSUS_BOOKS, MAX_BOOKS_PER_CALL } from "../src/core/consensus";

const NOW = "2026-12-10T22:00:00.000Z";   // 5:00 PM ET, Dec 10
const at = (minsFromNow: number) => new Date(Date.parse(NOW) + minsFromNow * 60000).toISOString();
const ev = (id: string, mins: number, sport = "nba") => ({ sport, eventId: id, commence: at(mins), home: "H", away: "A" });
const base = (o: Partial<PlanInput> = {}): PlanInput => ({ now: NOW, events: [], done: [], manual: {}, cap: 7500, accountRemaining: 50000, accountFloor: 1000, ...o });

test("the collector's markets match the app's: the automatic pulls ask for a subset that includes the game lines", () => {
  const app = { nba, nhl, nfl, mlb } as Record<string, { ODDS_SPORT: string; TYPE_TO_MARKET: Record<string, string>; GAME_MARKETS: string[] }>;
  for (const [id, c] of Object.entries(app)) {
    const s = (CONFIG.sports as Record<string, { oddsSport: string; markets: string[]; auto: string[] }>)[id]!;
    assert.equal(s.oddsSport, c.ODDS_SPORT, id);
    assert.deepEqual(s.markets, [...Object.values(c.TYPE_TO_MARKET), ...c.GAME_MARKETS], id);
    assert.ok(s.auto.every((m) => s.markets.includes(m)), `${id}: every automatic market is one the app reads`);
    assert.ok(c.GAME_MARKETS.every((m) => s.auto.includes(m)), `${id}: the automatic pulls keep the game lines`);
  }
  assert.deepEqual(CONFIG.books, ["draftkings", ...CONSENSUS_BOOKS].slice(0, MAX_BOOKS_PER_CALL));
});

test("games in their windows get an open (3 h) or close (30 min) pull; others wait", () => {
  const p = planTick(base({ events: [ev("a", 180), ev("b", 30), ev("c", 100), ev("d", 22)] }));
  assert.deepEqual(p.pulls.map((x) => `${x.eventId}:${x.kind}`), ["b:close", "a:open"]);
});

test("a pull already done, or a manual pull just before, is not repeated", () => {
  const p = planTick(base({
    events: [ev("a", 180), ev("b", 30), ev("c", 32)],
    done: [{ sport: "nba", eventId: "b", kind: "close", credits: 12, at: at(-3) }],
    manual: { "nba|a": at(-60), "nba|c": at(-90) },
  }));
  assert.deepEqual(p.pulls.map((x) => x.eventId), ["c"], "c's manual pull was 90 min ago: too old to stand in for the close");
  assert.equal(p.skipped.find((s) => s.eventId === "a")!.why, "pulled manually just before");
});

test("the monthly cap stops everything; close pulls outrank open pulls in today's share", () => {
  const full = planTick(base({ events: [ev("b", 30)], done: [{ sport: "nba", eventId: "x", kind: "close", credits: 7495, at: at(-600) }] }));
  assert.equal(full.pulls.length, 0); assert.equal(full.skipped[0]!.why, "monthly cap reached");
  // 7,500 cap, 22 days left including today, nothing used: 341 credits a day. 30 games still to close today
  // at 12 each (360) is more than the share, so the open pull waits but the close pull runs.
  const later = Array.from({ length: 30 }, (_, i) => ev(`g${i}`, 60 + i * 5));
  const p = planTick(base({ events: [ev("a", 180), ev("b", 30), ...later] }));
  assert.equal(p.budget.daysLeft, 22);
  assert.deepEqual(p.pulls.map((x) => `${x.eventId}:${x.kind}`), ["b:close"]);
  assert.equal(p.skipped.find((s) => s.eventId === "a")!.why, "today's share is kept for the close pulls");
});

test("near the floor: open pulls get only an even share of what's left, and no pull crosses the floor", () => {
  // Dec 10: 22 days left. 1,100 credits -> 100 above the floor -> about 4.5 a day: no room for a 12-credit open pull
  const p = planTick(base({ events: [ev("o", 180), ev("c", 30)], accountRemaining: 1100 }));
  assert.deepEqual(p.pulls.map((x) => x.kind), ["close"]);
  assert.match(p.skipped.find((x) => x.kind === "open")!.why, /today's share/);
  // 1,010 credits: even the close pull would cross the floor
  const q = planTick(base({ events: [ev("c", 30)], accountRemaining: 1010 }));
  assert.equal(q.pulls.length, 0);
  assert.match(q.skipped[0]!.why, /below 1000/);
  // plenty left: unchanged
  assert.equal(planTick(base({ events: [ev("o", 180), ev("c", 30)] })).pulls.length, 2);
});

test("the account floor protects the shared Odds API plan", () => {
  const p = planTick(base({ events: [ev("b", 30)], accountRemaining: 900 }));
  assert.equal(p.pulls.length, 0);
  assert.match(p.skipped[0]!.why, /account below/);
});

test("the cost estimate follows the real pulls", () => {
  const done = [10, 14, 18].map((c, i) => ({ sport: "nhl", eventId: `z${i}`, kind: "close", credits: c, at: at(-100 - i) }));
  assert.equal(planTick(base({ done })).budget.estCost, 14);
});

test("a stored pull decodes back to the exact response (collector gzip+base64, app gunzip)", async () => {
  const { gunzipBase64, dayRange } = await import("../src/core/autopull");
  // the collector's encoder, as written in supabase/functions/odds-collector/index.ts
  async function gzipBase64(text: string): Promise<string> {
    const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
    const buf = new Uint8Array(await new Response(stream).arrayBuffer());
    let bin = "";
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return btoa(bin);
  }
  const payload = JSON.stringify({ id: "e1", bookmakers: Array.from({ length: 10 }, (_, b) => ({ key: `book${b}`, last_update: "2026-12-01T23:40:11Z",
    markets: Array.from({ length: 15 }, (_, m) => ({ key: `player_m${m}`, outcomes: Array.from({ length: 60 }, (_, o) => ({ name: o % 2 ? "Over" : "Under", description: `Player ${o >> 1} Ünïcode`, price: -110 - o, point: 10.5 + o })) })) })) });
  const b64 = await gzipBase64(payload);
  assert.ok(b64.length < payload.length / 4, "compresses");
  assert.equal(await gunzipBase64(b64), payload);
  const [a, b] = dayRange("2026-12-01");
  assert.equal(Date.parse(b) - Date.parse(a), 86400000);
});

test("an automatic pull prices tracked bets: the 30-minute pull marks their close", async () => {
  const { linePatchesFromOdds } = await import("../src/core/bets");
  const nba = await import("../src/sports/nba/data");
  const sport = { api: { parseEventOdds: nba.parseEventOdds, parseGameOdds: nba.parseGameOdds, matchCurrentOdds: nba.matchCurrentOdds } };
  const data = { id: "e1", home_team: "Cleveland Cavaliers", away_team: "Indiana Pacers", bookmakers: [{ key: "draftkings", last_update: "2026-12-01T23:40:00Z", markets: [
    { key: "player_points", outcomes: [{ name: "Over", description: "Donovan Mitchell", price: -125, point: 26.5 }, { name: "Under", description: "Donovan Mitchell", price: 105, point: 26.5 }] },
    { key: "totals", outcomes: [{ name: "Over", price: -110, point: 228.5 }, { name: "Under", price: -110, point: 228.5 }] },
  ] }] };
  const g = { pk: "401", home: "CLE", away: "IND", homeName: "Cleveland Cavaliers", awayName: "Indiana Pacers" };
  const bets = [
    { key: "a", book: "draftkings", name: "Donovan Mitchell", type: "Points", line: "26.5", side: "over", odds: -110 },
    { key: "b", book: "draftkings", name: "Donovan Mitchell", type: "Points", line: "27.5", side: "over", odds: -110 },   // line moved off
    // Trend Lab lines off the Board: an alt line the standard market doesn't carry is left alone (not "No line");
    // one that happens to be the standard line is priced like any bet
    { key: "401-p-Points-34.5-over-lab", book: "draftkings", name: "Donovan Mitchell", type: "Points", line: "34.5", side: "over", odds: 240 },
    { key: "401-p-Points-26.5-over-lab", book: "draftkings", name: "Donovan Mitchell", type: "Points", line: "26.5", side: "over", odds: -120 },
  ];
  const r = linePatchesFromOdds(sport, bets, data, g, { at: "2026-12-01T23:40:00Z", closing: true });
  assert.deepEqual(r.updates.a, { currentOdds: -125, oddsCheckedAt: "2026-12-01T23:40:00Z", lineMissing: false, closing: true });
  assert.equal(r.updates.b!.lineMissing, true);
  assert.equal(r.updates["401-p-Points-34.5-over-lab"], undefined);
  assert.equal(r.updates["401-p-Points-26.5-over-lab"]!.currentOdds, -125);
  assert.deepEqual([r.matched, r.missed], [2, 1]);
});
