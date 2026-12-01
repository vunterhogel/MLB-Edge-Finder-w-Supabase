import type { DependenceEstimate, DependenceProvenance, EventDependence, JointMarginal, JointScenario, PairConstraint } from "./joint-types.js";
import { isPossibleThresholdPair } from "./joint-logical.js";
import { validateJointDistribution } from "./joint-validate.js";
import type { Outcome, Result } from "./types.js";
import { fail, isProbability, isToken, ok, timestampMs } from "./validate.js";

export function jointWinBounds(a: number, b: number): Result<{ readonly lower: number; readonly upper: number }> {
  if (!isProbability(a) || !isProbability(b)) return fail("invalid-probability", "Marginal win probabilities must be in [0, 1].");
  const upper = Math.min(a, b);
  return ok({ lower: Math.max(0, upper - (1 - Math.max(a, b))), upper });
}

function isCoefficient(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n) && n >= -1 && n <= 1;
}

function validateProvenance(p: DependenceProvenance, asOf: number): Result<DependenceProvenance> {
  const start = timestampMs(p?.trainingStart);
  const end = timestampMs(p?.trainingEnd);
  const validatedAt = timestampMs(p?.validatedAt);
  if (!p || !isToken(p.version) || start === null || end === null || start > end || end > asOf ||
      !Number.isSafeInteger(p.uniqueGames) || p.uniqueGames < 1 ||
      (p.effectiveSampleSize !== undefined && (!Number.isFinite(p.effectiveSampleSize) || p.effectiveSampleSize <= 0)) ||
      (p.shrinkageFactor !== undefined && !isProbability(p.shrinkageFactor)) ||
      (p.evidenceId !== undefined && !isToken(p.evidenceId)) ||
      !["unvalidated", "provisional", "validated"].includes(p.validationStatus) ||
      (p.validatedAt !== undefined && (validatedAt === null || validatedAt < end || validatedAt > asOf)) ||
      (p.validationStatus === "validated" && (!isToken(p.evidenceId) || validatedAt === null))) {
    return fail("invalid-dependence", "Dependence provenance requires a valid training window, sample metadata and evidence for validated estimates.");
  }
  return ok(p);
}

export function validateDependenceEstimate(estimate: DependenceEstimate, asOf: string): Result<DependenceEstimate> {
  const time = timestampMs(asOf);
  if (time === null) return fail("invalid-time", "Dependence evaluation requires an explicit ISO UTC timestamp.");
  const provenance = validateProvenance(estimate, time);
  if (provenance.status !== "ok") return provenance;
  if (!isToken(estimate.relationshipType) || !isToken(estimate.selectionA) || !isToken(estimate.selectionB) ||
      estimate.selectionA === estimate.selectionB ||
      !["binary-outcomes", "standardized-residuals", "conditional-model", "shared-simulation"].includes(estimate.method) ||
      !isCoefficient(estimate.coefficient) ||
      (estimate.lowerBound !== undefined && (!isCoefficient(estimate.lowerBound) || estimate.lowerBound > estimate.coefficient)) ||
      (estimate.upperBound !== undefined && (!isCoefficient(estimate.upperBound) || estimate.upperBound < estimate.coefficient))) {
    return fail("invalid-dependence", "Pair IDs, method, coefficient and uncertainty bounds must be coherent.");
  }
  return ok(estimate);
}

const constraints = ["a-win-implies-b-win", "b-win-implies-a-win", "mutually-exclusive-wins", "shared-void"] as const;
function obeys(a: Outcome, b: Outcome, constraint: PairConstraint): boolean {
  switch (constraint) {
    case "a-win-implies-b-win": return a !== "win" || b === "win";
    case "b-win-implies-a-win": return b !== "win" || a === "win";
    case "mutually-exclusive-wins": return a !== "win" || b !== "win";
    case "shared-void": return (a === "void") === (b === "void");
  }
}

export function buildPair(
  group: readonly [JointMarginal, JointMarginal], config: Extract<EventDependence, { kind: "pair" }>, asOf: string,
): Result<{ readonly scenarios: readonly JointScenario[]; readonly method: string; readonly provenance?: DependenceProvenance }> {
  const [first, second] = group;
  const ids = [first.selection.selectionId, second.selection.selectionId];
  const { model } = config;
  const logical = config.constraints ?? [];
  if (!model || !Array.isArray(logical) || logical.some(value => !constraints.includes(value))) {
    return fail("invalid-dependence", "A pair model and recognized logical constraints are required.");
  }
  const a = first.estimate.outcomes;
  const b = second.estimate.outcomes;
  let scenarios: readonly JointScenario[];
  let provenance: DependenceProvenance | undefined;
  let method: string = model.kind;
  let adjustedRoundoff = false;
  if (model.kind === "joint-table") {
    if (model.basis === "validated-estimate") {
      const check = validateProvenance(model.provenance, timestampMs(asOf)!);
      if (check.status !== "ok") return check;
      if (check.value.validationStatus !== "validated") {
        return fail("unresolved-dependence", "Empirical pair tables require validated inputs.", "unavailable");
      }
      provenance = check.value;
    } else if (model.basis !== "explicit-scenario") {
      return fail("invalid-dependence", "Pair tables require a declared evidence or scenario basis.");
    }
    if (!Array.isArray(model.cells) || model.cells.length > 16) {
      return fail("invalid-joint-input", "A four-state pair table can have at most sixteen distinct rows.");
    }
    scenarios = model.cells;
    method = `joint-table:${model.basis}`;
  } else {
    if (a.push !== 0 || a.void !== 0 || b.push !== 0 || b.void !== 0) {
      return fail("unresolved-dependence", "A binary pair model cannot identify a joint distribution with push or void mass.", "unavailable");
    }
    const bounds = jointWinBounds(a.win, b.win);
    if (bounds.status !== "ok") return bounds;
    const { lower, upper } = bounds.value;
    let q: number;
    switch (model.kind) {
      case "exact-binary":
        switch (model.relation) {
          case "a-win-implies-b-win": q = a.win; break;
          case "b-win-implies-a-win": q = b.win; break;
          case "mutually-exclusive-wins": q = 0; break;
          default: return fail("invalid-dependence", "Unknown exact binary relation.");
        }
        method = `exact-binary:${model.relation}`;
        break;
      case "binary-sensitivity":
        if (!isProbability(model.jointWin)) return fail("invalid-probability", "Sensitivity joint-win mass must be in [0, 1].");
        q = model.jointWin;
        break;
      case "binary-correlation": {
        const checked = validateDependenceEstimate(model.estimate, asOf);
        if (checked.status !== "ok") return checked;
        const estimate = checked.value;
        if (![estimate.selectionA, estimate.selectionB].every(id => ids.includes(id))) {
          return fail("selection-mismatch", "Dependence evidence belongs to another pair.");
        }
        if (estimate.method !== "binary-outcomes" || estimate.validationStatus !== "validated") {
          return fail("unresolved-dependence", "Exact pair construction requires a validated binary-outcome correlation.", "unavailable");
        }
        const scale = Math.sqrt(a.win * (1 - a.win)) * Math.sqrt(b.win * (1 - b.win));
        if (scale === 0) return fail("invalid-dependence", "Binary correlation is undefined for a constant outcome.");
        q = a.win * b.win + estimate.coefficient * scale;
        provenance = estimate;
        break;
      }
      default: return fail("invalid-dependence", "Unknown pair model.");
    }
    if (q < lower || q > upper) {
      const bound = q < lower ? lower : upper;
      const tolerance = model.kind === "binary-correlation"
        ? 4 * Number.EPSILON
        : 4 * Number.EPSILON * Math.max(Math.abs(q), Math.abs(bound));
      if (Math.abs(q - bound) > tolerance) {
        return fail("infeasible-dependence", "Joint-win mass is outside the Fréchet bounds.");
      }
      q = bound;
      adjustedRoundoff = true;
    }
    scenarios = [
      { outcomes: ["win", "win"], probability: q },
      { outcomes: ["win", "loss"], probability: a.win - q },
      { outcomes: ["loss", "win"], probability: b.win - q },
      { outcomes: ["loss", "loss"], probability: Math.max(0, (1 - a.win) - (b.win - q)) },
    ];
  }
  const coherent = validateJointDistribution({ selectionIds: ids, scenarios }, group);
  if (coherent.status !== "ok") return coherent;
  if (scenarios.some(row => row.probability > 0 &&
      (!isPossibleThresholdPair(group, row.outcomes) ||
       logical.some(constraint => !obeys(row.outcomes[0]!, row.outcomes[1]!, constraint))))) {
    return fail("infeasible-dependence", "Positive scenario mass violates a known logical constraint.");
  }
  return ok({ scenarios: scenarios.filter(scenario => scenario.probability > 0), method,
    ...(provenance === undefined ? {} : { provenance }) },
    adjustedRoundoff ? [{ code: "numeric-roundoff", message: "Joint-win mass was aligned to a feasibility boundary within floating-point roundoff." }] : []);
}
