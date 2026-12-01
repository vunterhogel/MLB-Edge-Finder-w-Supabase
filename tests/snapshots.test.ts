import { test } from "node:test";
import assert from "node:assert/strict";
import { closingQuality, mergePull, sameObservation, snapshotRow } from "../src/core/snapshots";

const entry = (over = {}) => ({ gamePk: "1", playerId: "9", name: "X", type: "Points", line: "21.5", side: "over", book: "draftkings", odds: -110, novig: 0.5, fairP: 0.51, fairBooks: 4, rawModelP: 0.47, modelP: 0.505, proj: 20.6, gameTimeIso: "2026-12-02T00:30:00Z", modelVersion: "nba-v6.4-2026-11-30", policy: "p", ...over });
const row = (at, over = {}) => snapshotRow("nba", entry(over), { at, date: "2026-12-01", checkpoint: "pull" });

test("first pull stores a 'first' row; an unchanged later pull only moves lastSeenAt", () => {
  let rec = { date: "2026-12-01", rows: [], last: {} };
  let r = mergePull(rec, [row("2026-12-01T15:00:00Z")]); rec = r.record;
  assert.equal(r.added, 1); assert.equal(rec.rows[0].checkpoint, "first");
  r = mergePull(rec, [row("2026-12-01T23:50:00Z")]); rec = r.record;
  assert.equal(r.added, 0); assert.equal(r.confirmed, 1);
  assert.equal(rec.rows.length, 1);
  assert.equal(rec.rows[0].lastSeenAt, "2026-12-01T23:50:00Z");
  assert.equal(rec.rows[0].at, "2026-12-01T15:00:00Z", "the original observation time is kept");
});

test("a changed price or probability appends an 'update' row; history is never rewritten", () => {
  let rec = mergePull({ date: "2026-12-01", rows: [], last: {} }, [row("2026-12-01T15:00:00Z")]).record;
  rec = mergePull(rec, [row("2026-12-01T23:40:00Z", { odds: -125, novig: 0.53 })]).record;
  assert.equal(rec.rows.length, 2);
  assert.equal(rec.rows[1].checkpoint, "update");
  assert.equal(rec.rows[0].odds, -110);
  assert.equal(rec.rows[0].lastSeenAt, "2026-12-01T15:00:00Z");
});

test("the same selection at another book is tracked separately", () => {
  const rec = mergePull({ date: "d", rows: [], last: {} }, [row("t1"), row("t1", { book: "fanduel" })]).record;
  assert.equal(rec.rows.length, 2);
});

test("observation signature", () => {
  assert.ok(sameObservation(row("a"), row("b")));
  assert.ok(!sameObservation(row("a"), row("b", { rawModelP: 0.48 })));
  assert.ok(!sameObservation(row("a"), row("b", { fairP: null })));
});

test("closing quality labels by how close the last observation was to the start", () => {
  const start = "2026-12-02T00:30:00Z";
  assert.equal(closingQuality("2026-12-02T00:27:00Z", start), "close");
  assert.equal(closingQuality("2026-12-02T00:20:00Z", start), "proxy-15m");
  assert.equal(closingQuality("2026-12-01T23:45:00Z", start), "proxy-60m");
  assert.equal(closingQuality("2026-12-01T15:00:00Z", start), "last-observed");
  assert.equal(closingQuality("2026-12-02T00:40:00Z", start), null, "after the start is not a pregame price");
  assert.equal(closingQuality("2026-12-01T15:00:00Z", null), null);
});

test("snapshot row carries the identities and minutes to start", () => {
  const r = row("2026-12-01T23:30:00Z");
  assert.equal(r.outcomeKey, "nba|1|9|Points");
  assert.equal(r.selectionKey, "nba|1|9|Points|21.5|over");
  assert.equal(r.minsToStart, 60);
});
