import assert from "node:assert/strict";
import { identifySelection, identifyQuote } from "edge-finder-probability";

export const at = "2026-01-01T18:00:00Z";
export const observed = "2026-01-01T17:45:00Z";
export const rule = { settlementRuleId: "ordinary", ruleVersion: "1" };
export const settlement = { ...rule, nonParticipation: "refund" };
export const decimal = value => ({ format: "decimal", value });
export const american = value => ({ format: "american", value });
export const value = result => {
  assert.equal(result.status, "ok", JSON.stringify(result));
  return result.value;
};
export const code = (result, status, expected) => {
  assert.equal(result.status, status, JSON.stringify(result));
  assert.ok(result.diagnostics.some(diagnostic => diagnostic.code === expected), JSON.stringify(result));
};
export const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-12, `${actual} vs ${expected}`);
export const selection = (fields = {}) => value(identifySelection({
  sport: "NBA", eventId: "game-1", subjectId: "player-1", marketType: "points",
  period: "full-game", statisticScope: "including-overtime", line: 20, side: "over", ...rule, ...fields,
}));
export const quote = (pick, fields = {}) => value(identifyQuote({
  selectionId: pick.selectionId, status: "observed", odds: american(-110),
  sportsbookId: "selected", observedAt: observed, isLive: false, ...fields,
}));
export const decisive = (win = .58) => ({
  kind: "conditional", conditioning: "given-decisive-outcome",
  outcomes: { win, loss: 1 - win, push: 0, void: 0 },
});
