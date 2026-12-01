import assert from "node:assert/strict";
import test from "node:test";
import { devigTwoWay } from "edge-finder-probability";
import { american, code, near, quote, selection, value } from "./fixtures.mjs";

const side = (selection, fields) => ({ selection, quote: quote(selection, fields) });
const over = side(selection());
const under = side(selection({ side: "under" }), { odds: american(120) });

test("proportional no-vig gives decisive probabilities at an integer line", () => {
  const fair = value(devigTwoWay(over, under));
  const overImplied = 11 / 21;
  const underImplied = 5 / 11;
  assert.equal(fair.conditioning, "given-decisive-outcome");
  assert.equal(fair.method, "multiplicative-v1");
  near(fair.sides[0].win, overImplied / (overImplied + underImplied));
  near(fair.sides[0].win + fair.sides[1].win, 1);
  near(fair.overround, overImplied + underImplied - 1);
  const symmetric = value(devigTwoWay(over, side(under.selection)));
  near(symmetric.sides[0].win, .5);
  near(symmetric.overround, 1 / 21);
});
test("rejects one-sided, stale, mismatched and forged market snapshots", () => {
  for (const candidate of [undefined, over, side(selection({ side: "under", line: 21 })), side(under.selection, { sportsbookId: "unrelated" }), side(under.selection, { status: "stale" }),
    side(under.selection, { observedAt: "2026-01-01T17:44:00Z" }),
    side(under.selection, { isLive: true }), side(selection({ side: "under", ruleVersion: "2" })),
    { ...under, quote: { ...under.quote, quoteId: "forged" } }]) {
    code(devigTwoWay(over, candidate), "invalid", "invalid-market");
  }
});
test("winner pair requires an explicit verified two-way market declaration", () => {
  const winner = (subjectId, eventId = "game-1") =>
    side(selection({ subjectId, eventId, marketType: "moneyline", side: "win", line: undefined }));
  code(devigTwoWay(winner("home"), winner("away")), "invalid", "invalid-market");
  code(devigTwoWay(winner("home"), winner("away", "game-2"), "verified-two-way-winner"), "invalid", "invalid-market");
  near(value(devigTwoWay(winner("home"), winner("away"), "verified-two-way-winner")).sides[0].win, .5);
});
