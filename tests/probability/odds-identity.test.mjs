import assert from "node:assert/strict";
import test from "node:test";
import { breakEven, breakEvenWinMass, identifySelection, identifyQuote, toAmericanOdds, toDecimalOdds } from "edge-finder-probability";
import { american, code, decimal, near, quote, selection, value } from "./fixtures.mjs";

test("American and decimal conversions preserve calculation precision", () => {
  near(value(toDecimalOdds(american(-110))), 21 / 11);
  assert.equal(value(toDecimalOdds(american(150))), 2.5);
  assert.equal(value(toAmericanOdds(decimal(21 / 11))), -110);
  assert.equal(value(toAmericanOdds(american(-100))), 100);
  assert.equal(value(toAmericanOdds(decimal(1.9999))), 100);
  assert.equal(value(toAmericanOdds(decimal(2.505))), 151);
  code(toAmericanOdds(decimal(Number.MAX_VALUE)), "invalid", "invalid-odds");
});
test("invalid odds and unconditional win mass are rejected", () => {
  for (const odds of [american(0), american(-99), american(110.5), american(2 ** 53),
    decimal(1), decimal(NaN), decimal(Infinity), { format: "fractional", value: 2 }]) {
    code(toDecimalOdds(odds), "invalid", "invalid-odds");
  }
  code(breakEvenWinMass(decimal(2), 1.1), "invalid", "invalid-probability");
});
test("price break-even and unconditional mass have distinct semantics", () => {
  const threshold = value(breakEven(american(-110)));
  assert.equal(threshold.kind, "raw-implied");
  assert.equal(threshold.conditioning, "given-decisive-outcome");
  near(threshold.value, 11 / 21);
  near(value(breakEvenWinMass(american(-110), .8)), .8 * 11 / 21);
  assert.equal(value(breakEvenWinMass(decimal(2), 0)), 0);
});
test("event, proposition, selection and quote encode separate changes", () => {
  const main = selection();
  for (const alternate of [selection({ line: 25.5 }), selection({ side: "under" }), selection({ ruleVersion: "2" })]) {
    assert.equal(alternate.eventId, main.eventId);
    assert.equal(alternate.propositionId, main.propositionId);
    assert.notEqual(alternate.selectionId, main.selectionId);
  }
  for (const other of [selection({ eventId: "game-2" }), selection({ statisticScope: "regulation" }), selection({ subjectId: "player-2" })]) {
    assert.notEqual(other.propositionId, main.propositionId);
  }
  const original = quote(main);
  for (const other of [quote(main, { odds: american(-115) }), quote(main, { sportsbookId: "another" }),
    quote(main, { observedAt: "2026-01-01T17:45:01Z" }), quote(main, { isLive: true })]) {
    assert.notEqual(other.quoteId, original.quoteId);
    assert.equal(other.selectionId, original.selectionId);
  }
  assert.equal(quote(main, { status: "stale" }).quoteId, original.quoteId);
  assert.equal(quote(main, { observedAt: "2026-01-01T17:45:00.000Z" }).quoteId, original.quoteId);
  code(identifySelection({ ...main, line: Infinity }), "invalid", "invalid-identity");
  code(identifyQuote({ ...original, observedAt: "2026-02-30T00:00:00Z" }), "invalid", "invalid-time");
  code(identifyQuote({ ...original, status: "unavailable" }), "invalid", "invalid-odds");
});
