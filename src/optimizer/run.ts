/* Picks Optimizer: one full run (search, then the engine's numbers for every split shown). Pure: runs in the
   worker (worker.ts) or, where workers are unavailable, on the page. */
import { analyzeSplit, headline, selectionOf, type CardLeg, type Headline, type PickInput } from "./engine";
import { buildOutcomes, grossMatrix, makeFamilies, metricsFor, optimizeStructure, type FamilyStake, type OptimizeResult, type StructureMetrics } from "./structure";

export interface RunSettings { budget: number; bankroll: number; kelly: number; minTicket: number; combos: boolean }
export interface OptimizeRequest { kind: "optimize"; picks: PickInput[]; ps: number[]; settings: RunSettings; asOf: string }
export interface EvaluateRequest { kind: "evaluate"; picks: PickInput[]; ps: number[]; settings: RunSettings; asOf: string; stakes: FamilyStake[] }
export type Engine = { ok: true; h: Headline; tickets: number } | { ok: false; why: string };
export interface OptimizeResponse { kind: "optimize"; result: OptimizeResult; engine: Record<string, Engine>; ms: number }
export interface EvaluateResponse { kind: "evaluate"; metrics: StructureMetrics; engine: Engine; ms: number }

const americanToDecimal = (o: number) => (o > 0 ? 1 + o / 100 : 1 + 100 / -o);

export function cardLegs(picks: PickInput[], ps: number[]): CardLeg[] {
  return picks.map((pick, i) => {
    const s = selectionOf(pick);
    if (s.status !== "ok") throw new Error(`${pick.subject} ${pick.market}: ${s.diagnostics.map((d) => d.message).join(" ")}`);
    return { pick, p: ps[i]!, selection: s.value };
  });
}
export const optLegs = (legs: CardLeg[]) => legs.map((l) => ({ id: l.pick.id, p: l.p, decimal: americanToDecimal(l.pick.odds), comboOk: (l.pick.book || "draftkings") === "draftkings" }));
function engineOf(legs: CardLeg[], stakes: FamilyStake[], asOf: string): Engine {
  if (!stakes.length) return { ok: false, why: "Nothing staked." };
  try {
    const a = analyzeSplit(legs, stakes, asOf);
    if (a.status !== "ok") return { ok: false, why: a.diagnostics.map((d) => d.message).join(" ") };
    return { ok: true, h: headline(a.value), tickets: a.tickets!.length };
  } catch (e) { return { ok: false, why: String((e as Error).message || e) }; }
}

export function runOptimize(req: OptimizeRequest): OptimizeResponse {
  const t0 = Date.now();
  const legs = cardLegs(req.picks, req.ps);
  const s = req.settings;
  const result = optimizeStructure({ legs: optLegs(legs), budget: s.budget, bankroll: s.bankroll, kelly: s.kelly, minTicket: s.minTicket, combos: s.combos });
  const engine: Record<string, Engine> = {};
  for (const st of [result.recommended, ...result.references]) engine[st.id] = engineOf(legs, st.stakes, req.asOf);
  return { kind: "optimize", result, engine, ms: Date.now() - t0 };
}

/** your own split (Customize): the same metrics, and the engine's numbers */
export function runEvaluate(req: EvaluateRequest): EvaluateResponse {
  const t0 = Date.now();
  const legs = cardLegs(req.picks, req.ps);
  const ol = optLegs(legs);
  const comboIds = req.stakes.find((x) => x.family.kind !== "straight")?.family.legIds ?? [];
  const fams = makeFamilies(ol, comboIds);
  const out = buildOutcomes(ol), G = grossMatrix(ol, out, fams);
  const x = new Float64Array(fams.length);
  for (const fs of req.stakes) { const j = fams.findIndex((f) => f.key === fs.family.key); if (j >= 0) x[j] = fs.stake; }
  const metrics = metricsFor(x, G, out, fams.length, Math.max(req.settings.kelly * req.settings.bankroll, 1e-9));
  return { kind: "evaluate", metrics, engine: engineOf(legs, req.stakes, req.asOf), ms: Date.now() - t0 };
}
