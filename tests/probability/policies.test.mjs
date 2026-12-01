import assert from "node:assert/strict";
import test from "node:test";
import { breakEven, DEFAULT_POLICY, selectProbabilitySource, validateProbabilitySource } from "edge-finder-probability";
import { at, code, decisive, observed, quote, selection, value } from "./fixtures.mjs";

const nba = selection();
const selectedQuote = quote(nba);
const books = ["ref-a", "ref-b"].map(sportsbookId => ({ sportsbookId, observedAt: observed }));
const base = {
  sourceId: "consensus", selectionId: nba.selectionId, kind: "cross-book-consensus",
  estimate: decisive(), generatedAt: observed, validationStatus: "provisional", quality: "usable",
  dataQualityFlags: [], referenceBooks: books, devigMethod: "multiplicative-v1",
};
const book = {
  ...base, sourceId: "book", kind: "selected-book-no-vig", selectedQuoteId: selectedQuote.quoteId,
  referenceBooks: [{ sportsbookId: selectedQuote.sportsbookId, observedAt: observed }],
};
const model = {
  ...base, sourceId: "model", kind: "calibrated-model", modelVersion: "v6.4", calibrationVersion: "shadow-1",
  validationEvidenceId: "nba-points-held-out", validationStatus: "validated",
};
const manual = { ...base, sourceId: "manual", kind: "manual", referenceBooks: undefined, validationStatus: "unvalidated" };
const implied = { ...base, sourceId: "price", kind: "raw-implied", selectedQuoteId: selectedQuote.quoteId,
  estimate: decisive(value(breakEven(selectedQuote.odds)).value), referenceBooks: undefined };
const auto = { asOf: at, mode: "auto", selectedQuote };
const pickSource = (sources, context = {}, policy) =>
  selectProbabilitySource(nba, sources, { ...auto, ...context }, policy);

test("NBA defaults to credible consensus and promotes only evidence-backed calibration", () => {
  const provisional = { ...model, validationStatus: "provisional" };
  const result = pickSource([book, provisional, base]);
  assert.equal(value(result).source.sourceId, "consensus");
  assert.equal(value(result).policyVersion, DEFAULT_POLICY.version);
  assert.ok(result.diagnostics.some(d => d.code === "policy-ineligible" && d.sourceId === "model"));
  assert.equal(value(pickSource([book, base, model])).source.sourceId, "model");
  code(validateProbabilitySource({ ...model, validationEvidenceId: undefined }), "invalid", "invalid-source");
});

test("NBA no-vig fallback preserves reasons for rejected consensus", () => {
  for (const [fields, issue] of [
    [{ referenceBooks: books.slice(0, 1) }, "insufficient-books"],
    [{ referenceBooks: [books[0], { ...books[1], sportsbookId: "selected" }] }, "selected-book-in-consensus"],
    [{ referenceBooks: [books[0], { ...books[1], observedAt: "2026-01-01T17:29:59Z" }] }, "stale-source"],
    [{ generatedAt: "2026-01-01T18:00:01Z" }, "future-source"],
    [{ quality: "degraded" }, "low-quality"],
    [{ selectionId: "other" }, "selection-mismatch"],
    [{ referenceBooks: [books[0], books[0]] }, "invalid-source"],
    [{ referenceBooks: [{ ...books[0], observedAt: at }, books[1]] }, "invalid-time"],
  ]) {
    const result = pickSource([{ ...base, ...fields }, book]);
    assert.equal(value(result).source.sourceId, "book");
    assert.ok(result.diagnostics.some(d => d.sourceId === base.sourceId && d.code === issue));
  }
  const boundary = { ...base, referenceBooks: [books[0], { ...books[1], observedAt: "2026-01-01T17:30:00Z" }] };
  assert.equal(value(pickSource([boundary])).source.sourceId, "consensus");
  const absentBook = pickSource([base], { selectedQuote: undefined });
  code(absentBook, "unavailable", "missing-input");
});

test("mode boundaries and override failures are explicit", () => {
  assert.equal(value(pickSource([model, base], { mode: "market-only" })).source.kind, "cross-book-consensus");
  assert.equal(value(pickSource([manual, base], { mode: "manual" })).source.kind, "manual");
  assert.equal(value(pickSource([implied, model], { mode: "odds-only" })).source.kind, "raw-implied");
  code(pickSource([{ ...implied, estimate: decisive(.9) }], { mode: "odds-only" }), "unavailable", "invalid-source");
  code(pickSource([implied, { ...model, kind: "raw-model" }]), "unavailable", "no-eligible-source");
  const chosen = value(pickSource([manual, base], { overrideSourceId: manual.sourceId }));
  assert.equal(chosen.reason, "explicit-override");
  assert.equal(chosen.source.kind, "manual");
  code(pickSource([manual, base], { mode: "market-only", overrideSourceId: manual.sourceId }), "invalid", "invalid-override");
  code(pickSource([base], { overrideSourceId: "missing" }), "invalid", "invalid-override");
  const rejected = pickSource([{ ...base, quality: "unusable" }, book], { overrideSourceId: base.sourceId });
  code(rejected, "invalid", "invalid-override");
  code(rejected, "invalid", "low-quality");
});

test("book freshness, selected quote binding and policy errors are checked", () => {
  code(pickSource([book], { selectedQuote: quote(nba, { status: "stale" }) }), "unavailable", "invalid-source");
  code(pickSource([book], { selectedQuote: quote(nba, { observedAt: at }) }), "unavailable", "invalid-source");
  code(pickSource([book], { asOf: "2026-01-01T17:30:00Z" }), "invalid", "invalid-time");
  code(pickSource([book], { selectedQuote: quote(selection({ line: 99 })) }), "invalid", "selection-mismatch");
  code(pickSource([base, base]), "invalid", "duplicate-source");
  code(pickSource([base], {}, { ...DEFAULT_POLICY, minimumConsensusBooks: 1 }), "invalid", "invalid-policy");
  code(pickSource([base], {}, { ...DEFAULT_POLICY, automaticOrder: { ...DEFAULT_POLICY.automaticOrder,
    NBA: ["cross-book-consensus", "cross-book-consensus"] } }), "invalid", "invalid-policy");
});

test("rank is deterministic across order, timestamp and ID, with custom policy version", () => {
  const older = { ...base, sourceId: "0" };
  const a = { ...base, sourceId: "a", generatedAt: at };
  const b = { ...base, sourceId: "b", generatedAt: at };
  assert.equal(value(pickSource([b, older, a])).source.sourceId, "a");
  assert.equal(value(pickSource([a, older, b])).source.sourceId, "a");
  const custom = { ...DEFAULT_POLICY, version: "2.0.0-example", automaticOrder: {
    ...DEFAULT_POLICY.automaticOrder, NBA: ["selected-book-no-vig", "cross-book-consensus"],
  } };
  const picked = value(pickSource([base, book], {}, custom));
  assert.equal(picked.source.kind, "selected-book-no-vig");
  assert.equal(picked.policyVersion, custom.version);
});

test("other sport defaults retain selected-book reference and explicit market mode", () => {
  const nfl = selection({ sport: "NFL" });
  const nflQuote = quote(nfl);
  const nflConsensus = { ...base, selectionId: nfl.selectionId };
  const nflBook = { ...book, selectionId: nfl.selectionId, selectedQuoteId: nflQuote.quoteId };
  const context = { ...auto, selectedQuote: nflQuote };
  assert.equal(value(selectProbabilitySource(nfl, [nflConsensus, nflBook], context)).source.kind, "selected-book-no-vig");
  code(selectProbabilitySource(nfl, [nflConsensus], context), "unavailable", "no-eligible-source");
  assert.equal(value(selectProbabilitySource(nfl, [nflConsensus], { ...context, mode: "market-only" })).source.kind,
    "cross-book-consensus");
});
