// Rebuilding a game's board from the pulls saved on the server (a reload, a closed tab or a relaunched home-screen
// app never loses the odds, and never spends credits to get them back).
import test from "node:test";
import assert from "node:assert/strict";
import { pullsForRebuild, type ServerPullMeta } from "../src/core/autopull";

const P = (id: number, kind: ServerPullMeta["kind"], at: string): ServerPullMeta => ({ id, sport: "nba", oddsEventId: "e1", kind, capturedAt: at, commence: null, home: "", away: "", credits: null });
test("rebuild uses the newest manual pull plus the automatic pulls after it", () => {
  const pulls = [P(1, "open", "2026-12-31T15:00:00Z"), P(-2, "manual", "2026-12-31T16:00:00Z"), P(-3, "manual", "2026-12-31T18:00:00Z"), P(4, "close", "2026-12-31T23:30:00Z")];
  const r = pullsForRebuild(pulls);
  assert.deepEqual(r.use.map((p) => p.id), [-3, 4]);
  assert.equal(r.full, true, "the manual pull replaces the board, the automatic one merges into it");
});
test("rebuild with only automatic pulls merges them all, oldest first", () => {
  const r = pullsForRebuild([P(1, "open", "2026-12-31T15:00:00Z"), P(2, "close", "2026-12-31T23:30:00Z")]);
  assert.deepEqual(r.use.map((p) => p.id), [1, 2]);
  assert.equal(r.full, false);
});
test("rebuild skips pulls from before a Clear pulled odds, and a game with no pulls gets nothing", () => {
  const pulls = [P(-2, "manual", "2026-12-31T16:00:00Z"), P(4, "close", "2026-12-31T23:30:00Z")];
  const r = pullsForRebuild(pulls, Date.parse("2026-12-31T17:00:00Z"));
  assert.deepEqual(r.use.map((p) => p.id), [4]);
  assert.equal(r.full, false);
  assert.deepEqual(pullsForRebuild([]).use, []);
});
