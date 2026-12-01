import type { JointMarginal, JointScenario } from "./joint-types.js";
import type { Outcome, Result } from "./types.js";
import { fail, ok, MASS_TOLERANCE } from "./validate.js";

export function sharesOrderedStatistic(group: readonly JointMarginal[]): boolean {
  const first = group[0]?.selection;
  return !!first && group.every(({ selection }) =>
    selection.propositionId === first.propositionId &&
    selection.settlementRuleId === first.settlementRuleId && selection.ruleVersion === first.ruleVersion &&
    selection.line !== undefined && (selection.side === "over" || selection.side === "under"));
}

function thresholdOutcome(side: string, position: number): Outcome {
  if (position === 0) return "push";
  return (side === "over" ? position > 0 : position < 0) ? "win" : "loss";
}

export function isPossibleThresholdPair(group: readonly JointMarginal[], outcomes: readonly Outcome[]): boolean {
  if (!sharesOrderedStatistic(group) || outcomes.includes("void")) return true;
  const [a, b] = group.map(m => m.selection);
  const low = Math.min(a!.line!, b!.line!);
  const high = Math.max(a!.line!, b!.line!);
  // Rank a statistic relative to all thresholds without arithmetic on the line itself.
  return [-1, 0, ...(low === high ? [] : [1, 2]), 3].some(rank =>
    [a!, b!].every((pick, i) => {
      const lineRank = pick.line === low ? 0 : 2;
      return thresholdOutcome(pick.side, rank - lineRank) === outcomes[i];
    }));
}

export function buildThresholdScenarios(group: readonly JointMarginal[]): Result<readonly JointScenario[]> {
  if (!sharesOrderedStatistic(group)) {
    return fail("invalid-dependence", "Shared-statistic construction needs over/under selections on one statistic with matching grading rules.");
  }
  const voidMass = group[0]!.estimate.outcomes.void;
  if (group.some(({ estimate }) => Math.abs(estimate.outcomes.void - voidMass) > MASS_TOLERANCE)) {
    return fail("infeasible-dependence", "A shared void event requires matching void marginals.");
  }
  const activeMass = 1 - voidMass;
  const sorted = group.map(({ selection, estimate }, index) => {
    const before = selection.side === "over" ? estimate.outcomes.loss : estimate.outcomes.win;
    return { index, line: selection.line!, before, through: before + estimate.outcomes.push };
  }).sort((a, b) => a.line - b.line);
  const cuts: { line: number; before: number; through: number }[] = [];
  const cutByIndex: number[] = [];
  let previousThrough = 0;
  for (const cut of sorted) {
    const previous = cuts.at(-1);
    if (previous?.line === cut.line) {
      if (Math.abs(previous.before - cut.before) > MASS_TOLERANCE ||
          Math.abs(previous.through - cut.through) > MASS_TOLERANCE) {
        return fail("infeasible-dependence", "Estimates at a shared threshold disagree about the CDF or push mass.");
      }
    } else {
      if (cut.before < previousThrough - MASS_TOLERANCE || cut.through > activeMass + MASS_TOLERANCE) {
        return fail("infeasible-dependence", "Threshold marginals imply a non-monotone or out-of-range CDF.");
      }
      // Coalesce differences within the shared numerical mass tolerance.
      const before = Math.min(activeMass, Math.max(previousThrough, cut.before));
      const through = Math.min(activeMass, Math.max(before, cut.through));
      cuts.push({ line: cut.line, before, through });
      previousThrough = through;
    }
    cutByIndex[cut.index] = cuts.length - 1;
  }
  const rows: JointScenario[] = [];
  let start = 0;
  const ends = cuts.flatMap(cut => [cut.before, cut.through]).concat(activeMass);
  for (const [position, end] of ends.entries()) {
    if (end > start) {
      rows.push({ probability: end - start,
        outcomes: group.map(({ selection }, i) => thresholdOutcome(selection.side, position - (2 * cutByIndex[i]! + 1))) });
    }
    start = end;
  }
  if (voidMass > 0) rows.push({ probability: voidMass, outcomes: group.map(() => "void") });
  return ok(rows);
}
