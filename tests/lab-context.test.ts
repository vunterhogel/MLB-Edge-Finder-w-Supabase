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

/* NFL cases from today's HOU @ PHI slate (real 2026 schedules and news lines, 12/24) */
import { adjustForJoins, fillStreaks } from "../src/core/lab/context";
const HOU = ["2026-09-13T17:00Z", "2026-09-20T17:00Z", "2026-09-27T17:00Z", "2026-10-04T17:00Z", "2026-10-11T17:00Z", "2026-10-18T13:30Z", "2026-10-25T17:00Z", "2026-11-08T21:00Z"]
  .map((d, i) => ({ eventId: `h${i}`, date: d, opp: ["BUF", "CIN", "IND", "DAL", "TEN", "JAX", "NYG", "LAC"][i], home: true, completed: true }));
const pipe = (games: any[], news: any[], sched: any[]) => {
  const st = stints(games), played = new Set(games.filter((g: any) => g.season === "cur").map((g: any) => g.eventId));
  return fillStreaks(adjustForJoins(reasonsFromNews(missedGames(st, played, { "34": sched } as any, NOW), news), st, news), games, news);
};

test("Tank Dell: one knee absence covers the whole IR stretch, from a note before the season", () => {
  const games = [G("2026-10-25T17:00Z", "HOU", "34", "h6", 4), G("2026-11-08T21:00Z", "HOU", "34", "h7", 5)].reverse();
  const news = [
    { at: "2026-08-30T15:00Z", headline: "Dell (knee) will begin the season on IR with a designation to return, Jonathan M. Alexander of the Houston Chronicle reports." },
    { at: "2026-10-09T18:00Z", headline: "Dell (knee) has been ruled out for Sunday's game against the Titans." },
  ];
  const abs = pipe(games, news, HOU);
  assert.equal(abs.length, 6);
  assert.ok(abs.every((a) => a.reason === "knee"), JSON.stringify(abs.map((a) => a.reason)));
  assert.match(abs.find((a) => a.eventId === "h0")!.note || "", /^Same absence \(6 games\): Dell \(knee\)/);
});

test("Demercado: Houston games before the waiver claim aren't missed games", () => {
  const games = [G("2026-09-14T00:20Z", "DAL", "6", "x1", 7), G("2026-09-20T17:00Z", "DAL", "6", "x2", 8), G("2026-11-08T21:00Z", "HOU", "34", "h7", 30)].reverse();
  const news = [
    { at: "2026-10-08T18:00Z", headline: "Demercado was waived by the Cowboys on Thursday, Adam Schefter of ESPN  reports." },
    { at: "2026-10-13T18:00Z", headline: "Dallas signed Demercado to its 53-man roster Tuesday, Tommy Yarrish of the Cowboys' official site reports." },
    { at: "2026-10-27T18:00Z", headline: "The Cowboys waived Demercado on Tuesday." },
    { at: "2026-10-28T18:00Z", headline: "The Texans claimed Demercado off waivers Wednesday." },
  ];
  assert.deepEqual(pipe(games, news, HOU).map((a) => a.eventId), []);
  const mv = teamMoves(stints(games as any), news)[0];
  assert.equal(mv.at, "2026-10-28T18:00Z"); assert.match(mv.note || "", /claimed Demercado off waivers/);
});

test("Harrison Jr.: the game Houston played the day he was acquired isn't a missed game", () => {
  const games = [G("2026-10-04T20:00Z", "ARI", "22", "a1", 12), G("2026-10-18T13:30Z", "HOU", "34", "h5", 34), G("2026-10-25T17:00Z", "HOU", "34", "h6", 50), G("2026-11-08T21:00Z", "HOU", "34", "h7", 61)].reverse();
  const news = [{ at: "2026-10-11T23:00Z", headline: "The Texans acquired Harrison and a 2027 sixth-round pick from the Cardinals on Sunday in exchange for 2027 second- and seventh-round selections." }];
  assert.deepEqual(pipe(games, news, HOU).map((a) => a.eventId), []);
  assert.equal(teamMoves(stints(games as any), news)[0].at, "2026-10-11T23:00Z");
  // with no note at all, Houston's 10/11 game reads "between teams", not an injury
  const bare = pipe(games, [], HOU);
  assert.deepEqual(bare.map((a) => [a.eventId, a.reason]), [["h4", "between teams"]]);
});

test("Ertz: games before he signed aren't missed; the NFL box-score fallback says it can't tell inactive from no stats", () => {
  const games = [G("2026-09-29T00:15Z", "HOU", "34", "h2", 3), G("2026-10-04T17:00Z", "HOU", "34", "h3", 2)].reverse();
  const news = [{ at: "2026-09-22T18:00Z", headline: "Ertz signed with the Eagles' practice squad Tuesday, Chris McPherson of the team's official site reports." }];
  assert.deepEqual(pipe(games, news, HOU.slice(0, 4)).map((a) => a.eventId), []);
  const a = { eventId: "e", date: "2026-11-01T17:00Z", opp: "WSH", home: true, team: "PHI", reason: null, source: null, note: null } as any;
  assert.match(reasonFromBox(a, { listed: false, dnp: false, reason: null }, "nfl").note || "", /inactive, or active without recording a stat/);
});
