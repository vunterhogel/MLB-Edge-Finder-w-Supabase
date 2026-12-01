import { OUTCOMES, type Diagnostic, type DiagnosticCode, type ProbabilityEstimate, type Result } from "./types.js";

export const MASS_TOLERANCE = 1e-12;

export function ok<T>(value: T, diagnostics: readonly Diagnostic[] = []): Result<T> {
  return { status: "ok", value, diagnostics };
}

export function fail(code: DiagnosticCode, message: string, status: "invalid" | "unavailable" = "invalid", field?: string): Result<never> {
  const diagnostic: Diagnostic = field === undefined ? { code, message } : { code, message, field };
  return { status, diagnostics: [diagnostic] };
}

export function isToken(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.trim() === value;
}

/** ISO UTC with seconds and optional three-digit milliseconds. Rejects rolled dates. */
export function timestampMs(value: unknown): number | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/.test(value)) return null;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return null;
  const canonical = value.length === 20 ? value.slice(0, -1) + ".000Z" : value;
  return new Date(ms).toISOString() === canonical ? ms : null;
}

export function isProbability(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;
}

export function validateEstimate(estimate: ProbabilityEstimate): Result<ProbabilityEstimate> {
  if (!estimate || !estimate.outcomes || !["complete", "conditional", "partial"].includes(estimate.kind) ||
      !["unconditional", "given-participation", "given-decisive-outcome"].includes(estimate.conditioning) ||
      (estimate.kind === "complete" && estimate.conditioning !== "unconditional") ||
      (estimate.kind === "conditional" && !["given-participation", "given-decisive-outcome"].includes(estimate.conditioning))) {
    return fail("invalid-estimate", "Estimate kind and conditioning must agree.");
  }
  let mass = 0;
  let unknowns = 0;
  for (const outcome of OUTCOMES) {
    const value = estimate.outcomes[outcome];
    if (estimate.conditioning === "given-decisive-outcome" && (outcome === "push" || outcome === "void") && value !== 0) {
      return fail("invalid-estimate", "Push and void are structural zeros within decisive outcomes.", "invalid", outcome);
    }
    if (value === null) {
      unknowns++;
      continue;
    }
    if (!isProbability(value)) return fail("invalid-probability", "Use a finite probability from 0 to 1 or an explicit null.", "invalid", outcome);
    mass += value;
  }
  if ((estimate.kind === "partial") !== (unknowns > 0)) {
    return fail("invalid-estimate", "Exactly the partial variant must contain explicit unknowns.");
  }
  if (mass > 1 + MASS_TOLERANCE || (unknowns === 0 && Math.abs(mass - 1) > MASS_TOLERANCE)) {
    return fail("invalid-mass", "Known mass cannot exceed one and fully specified mass must sum to one.");
  }
  return ok(estimate);
}

export function unresolvedOutcomes(estimate: ProbabilityEstimate): readonly (typeof OUTCOMES[number])[] {
  return OUTCOMES.filter(outcome => estimate.outcomes[outcome] === null);
}
