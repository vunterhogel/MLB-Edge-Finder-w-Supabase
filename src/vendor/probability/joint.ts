import { buildThresholdScenarios, sharesOrderedStatistic } from "./joint-logical.js";
import { buildPair } from "./joint-pair.js";
import type { EventDependence, JointMarginal, JointOptions, JointResult, JointScenario } from "./joint-types.js";
import { collectMarginals, validateJointDistribution } from "./joint-validate.js";
import { OUTCOMES, type Diagnostic, type Result } from "./types.js";
import { fail, ok, timestampMs } from "./validate.js";

export const DEFAULT_MAX_SCENARIOS = 65_536;

export interface EventFactor {
  readonly eventId: string;
  readonly selectionIds: readonly string[];
  readonly rows: readonly JointScenario[];
}

export function buildEventFactors(marginals: readonly JointMarginal[], options: JointOptions): Result<{
  readonly factors: readonly EventFactor[]; readonly assumptions: JointResult["assumptions"];
}> {
  const checked = collectMarginals(marginals);
  if (checked.status !== "ok") return checked;
  if (timestampMs(options?.asOf) === null) {
    return fail("invalid-time", "Joint analysis requires an explicit ISO UTC evaluation time.");
  }
  const limit = options.maxScenarios ?? DEFAULT_MAX_SCENARIOS;
  if (!Number.isSafeInteger(limit) || limit < 1 ||
      (options.crossEvent !== undefined && options.crossEvent !== "assume-independent") ||
      (options.eventDependence !== undefined && !Array.isArray(options.eventDependence))) {
    return fail("invalid-joint-input", "Use a positive safe scenario limit and a supported cross-event assumption.");
  }

  const groups = new Map<string, JointMarginal[]>();
  for (const id of [...checked.value.keys()].sort()) {
    const marginal = checked.value.get(id)!;
    const { eventId, sport } = marginal.selection;
    const group = groups.get(eventId);
    if (group && group[0]!.selection.sport !== sport) {
      return fail("invalid-identity", "Use globally namespaced event IDs for mixed-sport scenarios.", "invalid", eventId);
    }
    if (group) group.push(marginal);
    else groups.set(eventId, [marginal]);
  }
  const configs = new Map<string, EventDependence>();
  for (const config of options.eventDependence ?? []) {
    if (!config || !groups.has(config.eventId) || configs.has(config.eventId) ||
        !["shared-statistic", "pair"].includes(config.kind)) {
      return fail("invalid-dependence", "Provide at most one supported dependence model per known event.");
    }
    configs.set(config.eventId, config);
  }
  if (groups.size > 1 && options.crossEvent !== "assume-independent") {
    return fail("independence-required", "Combining event factors requires explicit cross-event independence.", "unavailable");
  }

  const assumptions: JointResult["assumptions"][number][] = [];
  const diagnostics: Diagnostic[] = [];
  const factors: EventFactor[] = [];
  for (const [eventId, group] of [...groups].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) {
    const config = configs.get(eventId);
    let ids = group.map(marginal => marginal.selection.selectionId);
    let rows: readonly JointScenario[];
    if (group.length === 1 && !config) {
      const { outcomes } = group[0]!.estimate;
      rows = OUTCOMES.filter(outcome => outcomes[outcome] > 0)
        .map(outcome => ({ outcomes: [outcome], probability: outcomes[outcome] }));
    } else if (config?.kind === "shared-statistic" ||
        (!config && sharesOrderedStatistic(group) && group.every(m => m.estimate.outcomes.void === 0))) {
      const thresholds = buildThresholdScenarios(group);
      if (thresholds.status !== "ok") return thresholds;
      rows = thresholds.value;
      assumptions.push({ eventIds: [eventId], method: config ? "shared-statistic:shared-void" : "shared-statistic:no-void" });
    } else if (config?.kind === "pair") {
      if (group.length > 2) {
        return fail("unresolved-dependence", "A pair model cannot cover more than two unique selections in an event.", "unavailable", eventId);
      }
      if (group.length !== 2 || !Array.isArray(config.selectionIds) || config.selectionIds.length !== 2 ||
          new Set(config.selectionIds).size !== 2 || !config.selectionIds.every(id => ids.includes(id))) {
        return fail("selection-mismatch", "Pair model must cover both distinct selections in the event.", "invalid", eventId);
      }
      const pair = buildPair([checked.value.get(config.selectionIds[0])!, checked.value.get(config.selectionIds[1])!], config, options.asOf);
      if (pair.status !== "ok") return pair;
      rows = pair.value.scenarios;
      ids = [...config.selectionIds];
      const { method, provenance } = pair.value;
      assumptions.push({
        eventIds: [eventId],
        method,
        ...(config.constraints ? { constraints: [...config.constraints] } : {}),
        ...(provenance ? {
          provenance,
          version: provenance.version,
          ...(provenance.evidenceId ? { evidenceId: provenance.evidenceId } : {}),
        } : {}),
      });
      diagnostics.push(...pair.diagnostics);
    } else {
      return fail("unresolved-dependence", "Event needs a supported logical or pair model. No within-event independence is assumed.", "unavailable", eventId);
    }
    const coherent = validateJointDistribution({ selectionIds: ids, scenarios: rows }, group);
    if (coherent.status !== "ok") return coherent;
    factors.push({ eventId, selectionIds: ids, rows });
  }

  if (groups.size > 1) assumptions.push({ eventIds: [...groups.keys()].sort(), method: "cross-event-independence" });
  return ok({ factors, assumptions }, diagnostics);
}

export function enumerateFactors(factors: readonly EventFactor[], limit: number): Result<readonly JointScenario[]> {
  let count = 1;
  for (const factor of factors) {
    if (factor.rows.length > Math.floor(limit / count)) {
      return fail("scenario-limit", "Exact enumeration would exceed the configured scenario limit.", "unavailable", factor.eventId);
    }
    count *= factor.rows.length;
  }
  let scenarios: readonly JointScenario[] = [{ outcomes: [], probability: 1 }];
  for (const { rows } of factors) {
    scenarios = scenarios.flatMap(prefix => rows.map(row => ({
      outcomes: [...prefix.outcomes, ...row.outcomes], probability: prefix.probability * row.probability,
    })));
  }
  return ok(scenarios.filter(row => row.probability > 0));
}

/** Builds one distribution for the entire requested group. */
export function buildJointScenarios(marginals: readonly JointMarginal[], options: JointOptions): Result<JointResult> {
  const resolved = buildEventFactors(marginals, options);
  if (resolved.status !== "ok") return resolved;
  const { factors, assumptions } = resolved.value;
  const scenarios = enumerateFactors(factors, options.maxScenarios ?? DEFAULT_MAX_SCENARIOS);
  if (scenarios.status !== "ok") return scenarios;
  const result = { selectionIds: factors.flatMap(factor => factor.selectionIds), scenarios: scenarios.value, asOf: options.asOf, assumptions };
  const validated = validateJointDistribution(result, marginals);
  return validated.status === "ok" ? ok(result, resolved.diagnostics) : validated;
}
