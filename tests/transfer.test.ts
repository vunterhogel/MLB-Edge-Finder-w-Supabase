// Moving data between site addresses (src/core/transfer.ts): the merge rules never lose a row.
import test from "node:test";
import assert from "node:assert/strict";
import { mergeLists, mergeLocal, mergeSnapshotDay } from "../src/core/transfer";

test("lists merge by id; the incoming copy wins a tie (it may be settled)", () => {
  const have = [{ logId: "a", result: null }, { logId: "b", result: null }];
  const incoming = [{ logId: "b", result: "won" }, { logId: "c", result: null }];
  assert.deepEqual(mergeLists(have, incoming), [{ logId: "a", result: null }, { logId: "b", result: "won" }, { logId: "c", result: null }]);
  assert.deepEqual(mergeLists([{ key: "x" }], [{ key: "x" }, { key: "y" }]).length, 2, "bets merge by key");
});

test("a setting already on the new address is kept; a list merges; a missing key is added", () => {
  assert.equal(mergeLocal(null, "1"), "1");
  assert.equal(mergeLocal("draftkings", "fanduel"), "draftkings");
  assert.equal(mergeLocal(JSON.stringify({ a: 1 }), JSON.stringify({ a: 2 })), JSON.stringify({ a: 1 }));
  assert.deepEqual(JSON.parse(mergeLocal(JSON.stringify([{ id: 1 }]), JSON.stringify([{ id: 2 }]))), [{ id: 1 }, { id: 2 }]);
});

test("snapshot days keep every observation in time order and rebuild the last-row index", () => {
  const r = (id: string, at: string, sel: string, checkpoint = "first") => ({ snapshotId: id, at, selectionKey: sel, book: "draftkings", checkpoint });
  const have = { date: "2026-12-01", rows: [r("1", "2026-12-01T20:00:00Z", "s1")], last: { "s1|draftkings": 0 } };
  const inc = { date: "2026-12-01", rows: [r("0", "2026-12-01T18:00:00Z", "s1"), r("2", "2026-12-01T23:30:00Z", "s2"), r("3", "2026-12-01T23:40:00Z", "s1", "bet")], last: {} };
  const m = mergeSnapshotDay(have, inc);
  assert.deepEqual(m.rows.map((x) => x.snapshotId), ["0", "1", "2", "3"]);
  assert.deepEqual(m.last, { "s1|draftkings": 1, "s2|draftkings": 2 }, "bet rows never become the last observation");
});
