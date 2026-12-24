// Trend Lab player context (12/24): team changes, missed games and why, games he left early.
// Built on Derrick Jones Jr.'s real 2026-27 data (ESPN): LAC through 12/17, traded to DEN that day, missed 11/3 (knee)
// and DEN's 12/18 game (trade pending). Headlines are verbatim from his ESPN news feed.
import test from "node:test";
import assert from "node:assert/strict";
import { exitsFromNews, missedGames, reasonFromBox, reasonOf, reasonsFromNews, stintAverages, stints, teamMoves } from "../src/core/lab/context";
import { DEFAULT_FILTER, filterGames } from "../src/core/lab/engine";

const G = (date: string, team: string, teamId: string, eventId: string, value: number, season: "cur" | "prior" = "cur") =>
  ({ date, opp: "X", home: true, min: 28, margin: null, post: false, value, season, rest: null, row: {}, team, teamId, eventId });
const lacDates = ["2026-10-23T02:30Z", "2026-10-25T02:30Z", "2026-11-02T23:30Z", "2026-11-06T03:30Z", "2026-11-10T03:30Z", "2026-12-03T03:30Z", "2026-12-18T00:00Z"];
const games = [
  G("2025-04-10T02:30Z", "LAC", "12", "p1", 7, "prior"),
  ...lacDates.map((d, i) => G(d, "LAC", "12", `l${i}`, 8 + (i % 3))),
  G("2026-12-21T03:30Z", "DEN", "7", "d1", 12), G("2026-12-23T03:00Z", "DEN", "7", "d2", 20),
].reverse();   // newest first, as the Lab holds them
const news = [
  { at: "2026-12-17T21:10Z", headline: "Jones was traded to the Nuggets on Wednesday as part of a multi-player deal, Shams Charania of ESPN reports." },
  { at: "2026-12-18T19:00Z", headline: "Jones (trade pending) won't play Thursday against the Hawks, per Bennett Durando of The Denver Post." },
  { at: "2026-12-03T05:00Z", headline: "Jones (ankle) exited Wednesday's game against Minnesota, NBA writer Justin Russo reports." },
  { at: "2026-12-03T05:30Z", headline: "Jones (ankle) returned to Wednesday's game against Minnesota, Law Murray of The Athletic reports." },
  { at: "2026-11-03T01:00Z", headline: "Jones (right knee) has been ruled out for the rest of Sunday's game against the Warriors, Ohm Youngmisuk of ESPN reports." },
  { at: "2026-11-03T20:00Z", headline: "Jones (knee) has been ruled out for Monday's game against the Raptors." },
  { at: "2026-11-05T00:00Z", headline: "Jones (knee) has been removed from the injury report ahead of Wednesday's game against the Heat." },
];
const schedules = {
  "12": [{ eventId: "l0", date: lacDates[0], opp: "SAC", home: true, completed: true }, { eventId: "401909920", date: "2026-11-04T03:30Z", opp: "TOR", home: true, completed: true },
    ...lacDates.slice(1).map((d, i) => ({ eventId: `l${i + 1}`, date: d, opp: "X", home: true, completed: true })),
    { eventId: "lac-after", date: "2026-12-20T03:30Z", opp: "NO", home: true, completed: true }],
  "7": [{ eventId: "den-atl", date: "2026-12-19T00:00Z", opp: "ATL", home: true, completed: true }, { eventId: "d1", date: "2026-12-21T03:30Z", opp: "LAL", home: true, completed: true },
    { eventId: "d2", date: "2026-12-23T03:00Z", opp: "LAC", home: false, completed: true }, { eventId: "den-next", date: "2026-12-26T03:00Z", opp: "LAL", home: false, completed: false }],
};
const NOW = Date.parse("2026-12-24T18:00Z");

test("stints: one per team per season, oldest first", () => {
  const st = stints(games as any);
  assert.deepEqual(st.map((s) => [s.team, s.season, s.n]), [["LAC", "prior", 1], ["LAC", "cur", 7], ["DEN", "cur", 2]]);
});

test("a mid-season team change is a trade, dated by the news note", () => {
  const moves = teamMoves(stints(games as any), news);
  assert.equal(moves.length, 1);
  assert.equal(moves[0].from, "LAC"); assert.equal(moves[0].to, "DEN"); assert.equal(moves[0].season, "cur");
  assert.equal(moves[0].at, "2026-12-17T21:10Z");
  assert.match(moves[0].note || "", /traded to the Nuggets/);
  // without a note, the window between the two games
  const bare = teamMoves(stints(games as any), []);
  assert.equal(bare[0].at, null); assert.equal(bare[0].lastOld, "2026-12-18T00:00Z"); assert.equal(bare[0].firstNew, "2026-12-21T03:30Z");
});

test("missed games: each team's games he isn't in, only while he was on that team, completed games only", () => {
  const st = stints(games as any), played = new Set(games.filter((g) => g.season === "cur").map((g) => g.eventId));
  const abs = missedGames(st, played, schedules as any, NOW);
  assert.deepEqual(abs.map((a) => [a.eventId, a.team, a.opp]), [["den-atl", "DEN", "ATL"], ["401909920", "LAC", "TOR"]]);
  // LAC's game after he left (lac-after) and DEN's upcoming game (den-next) are not absences
});

test("reasons come from the news feed, the closest 'out' note, never an in-game exit note", () => {
  const st = stints(games as any), played = new Set(games.filter((g) => g.season === "cur").map((g) => g.eventId));
  const abs = reasonsFromNews(missedGames(st, played, schedules as any, NOW), news);
  assert.equal(abs[0].reason, "trade pending"); assert.equal(abs[0].source, "news");
  assert.equal(abs[1].reason, "knee"); assert.match(abs[1].note || "", /ruled out for Monday's game/);
});

test("the box score explains what the news didn't: a DNP reason, or not listed at all", () => {
  const a = { eventId: "e", date: "2026-11-04T03:30Z", opp: "TOR", home: true, team: "LAC", reason: null, source: null, note: null } as any;
  assert.equal(reasonFromBox(a, { listed: true, dnp: true, reason: "COACH'S DECISION" }).reason, "coach's decision");
  const inactive = reasonFromBox(a, { listed: false, dnp: false, reason: null });
  assert.equal(inactive.reason, null); assert.match(inactive.note || "", /inactive, reason not reported/);
  assert.equal(reasonFromBox(a, null), a);
});

test("left early: an exit note on a game he played, and whether he came back", () => {
  const ex = exitsFromNews(games as any, news);
  const dec3 = ex.find((e) => e.eventId === "l5");
  assert.ok(dec3); assert.equal(dec3!.reason, "ankle"); assert.equal(dec3!.returned, true);
  const nov2 = ex.find((e) => e.eventId === "l2");
  assert.ok(nov2); assert.equal(nov2!.reason, "right knee"); assert.equal(nov2!.returned, false);
});

test("reason words and the team filter", () => {
  assert.equal(reasonOf("Smith is a healthy scratch Tuesday."), "healthy scratch");
  assert.equal(reasonOf("Smith will rest Saturday against Boston."), "rest");
  assert.equal(reasonOf("Smith was recalled from the AHL on Monday."), "minors / G League");
  assert.equal(reasonOf("Smith won't play Friday."), null);
  const withDen = filterGames(games as any, { ...DEFAULT_FILTER, window: "all", team: "DEN" });
  assert.deepEqual(withDen.map((g) => g.eventId), ["d2", "d1"]);
  const avgs = stintAverages(games as any, stints(games as any));
  assert.deepEqual(avgs.map((s) => [s.team, s.season, s.games, s.avg]), [["LAC", "prior", 1, 7], ["LAC", "cur", 7, 8 + (0 + 1 + 2 + 0 + 1 + 2 + 0) / 7], ["DEN", "cur", 2, 16]]);
});
