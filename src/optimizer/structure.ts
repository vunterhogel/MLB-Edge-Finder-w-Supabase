/* Picks Optimizer: structure search. Pure math, no UI, no package types.

   The question it answers: given a card of picks (each with a win probability and a DraftKings price), how
   should a budget be split between straights, round robins and the full parlay?

   Search space ("families", not individual tickets):
     - a straight on each pick (its own stake each)
     - a round robin by k (k = 2 .. m-1) over the combo set: every k-leg parlay, same stake on each ticket
     - the full parlay of the combo set
   The combo set is the picks with a positive edge (dropping a weak pick from it is tried too). Equal stake per
   ticket inside a round robin is how DraftKings sells it, and it keeps the search small (m-1 combo numbers).

   Outcomes: every pick wins or loses. Every leg is assumed to play (DK voids a leg whose player sits) and picks
   come from different games, treated as independent. Half lines have no push; whole lines are treated as
   no-push and flagged by the caller. The outcomes are enumerated exactly (2^n, up to MAX_PICKS = 12 picks).

   Per unit staked on a k-leg family over m picks, the gross return in an outcome is
     e_k(decimal odds of the winning picks in the set) / C(m, k)
   (e_k = elementary symmetric polynomial: the sum over every winning k-subset of its product of prices).

   Objective (Grow bankroll): maximize E[ log(c*B + profit) ], c = Kelly fraction (Safe/Balanced/Aggressive),
   B = bankroll, stakes >= 0. This is fractional Kelly over simultaneous bets. It is concave in the stakes, so the
   projected Newton search below reaches the optimum. The best mix does not depend on c*B (only its size does), so
   a budget below the Kelly total scales the whole mix down (a smaller Kelly fraction) instead of tilting it toward
   long parlays. "Bet nothing" is a valid answer: it is what the objective says when nothing beats keeping the money.
   Every round robin ticket must get at least the minimum ticket stake; a family that can't is left out and the
   rest re-solved.

   The final numbers shown to the user are recomputed by the shared probability engine (engine.ts, analyzeCard).
   Tests check that these family payoffs equal the engine's ticket-by-ticket settlement. */

export interface OptLeg {
  id: string;
  /** Win probability, all legs playing (no push, no void). */
  p: number;
  /** DraftKings decimal price. */
  decimal: number;
  /** may go in a round robin / parlay (false for a pick priced at another book: a parlay is one book's ticket) */
  comboOk?: boolean;
}
export type FamilyKind = "straight" | "rr" | "parlay";
export interface Family {
  key: string;
  kind: FamilyKind;
  /** Legs per ticket. */
  size: number;
  /** Picks the family draws from (one pick for a straight). */
  legIds: string[];
  /** Number of tickets: C(m, size). */
  tickets: number;
}
export interface FamilyStake { family: Family; stake: number; perTicket: number }
export interface Outcomes {
  legIds: string[];
  /** win masks (bit i = leg i won) and their probabilities */
  masks: Uint32Array;
  prob: Float64Array;
}
export interface StructureMetrics {
  stake: number;
  ev: number;
  roi: number;
  pProfit: number;
  pLoss: number;
  pTotalLoss: number;
  /** certainty equivalent at the chosen Kelly fraction, in units (what the bet is "worth" as a sure gain) */
  ce: number;
  growth: number;
  sd: number;
  worst: number;
  best: number;
  /** if k of the picks hit: probability and the range / mean of profit */
  hits: { wins: number; prob: number; min: number; max: number; mean: number }[];
}
export interface Structure {
  id: string;
  label: string;
  note?: string;
  stakes: FamilyStake[];
  metrics: StructureMetrics;
}
export interface OptimizeInput {
  legs: OptLeg[];
  budget: number;
  bankroll: number;
  /** Kelly fraction, e.g. 0.125 / 0.25 / 0.5 */
  kelly: number;
  /** per-ticket stake rounding (units) */
  step?: number;
  /** smallest stake on one ticket (units) */
  minTicket?: number;
  /** let the search use round robins and the parlay (false: straights only) */
  combos?: boolean;
  /** largest round robin / parlay size considered */
  maxComboSize?: number;
}
export interface OptimizeResult {
  outcomes: { count: number };
  comboSet: string[];
  /** what the style's Kelly fraction alone would stake, before the budget cap */
  kellyTotal: number;
  capped: boolean;
  recommended: Structure;
  references: Structure[];
  /** what happened to each pick, and why */
  fates: PickFate[];
  /** the exact optimum before rounding and the minimum ticket: what each family would get */
  ideal: { family: Family; stake: number; perTicket: number }[];
  /** the best parlay of each size from the picks, ranked by expected return */
  parlays: BestParlay[];
  notes: string[];
}
export interface PickFate {
  id: string;
  ev: number;
  /** bet: has a straight; combo: only inside round robins / the parlay; thin: positive edge but its ideal
      stake is below the minimum ticket; none: no edge at this probability */
  status: "bet" | "combo" | "thin" | "none";
  inCombos: boolean;
  /** the exact optimum's straight stake on this pick (units), before rounding */
  ideal: number;
}
export interface BestParlay {
  legIds: string[];
  decimal: number;
  /** chance every leg wins */
  p: number;
  ev: number;
  /** stake this parlay would get as your only bet, at your style (fractional Kelly), units */
  aloneStake: number;
  /** the best stake to add on top of the recommendation (the straights already carry most of these picks' edge) */
  addStake: number;
  /** the stake used for the what-if: addStake rounded, at least one minimum ticket */
  stake: number;
  /** change in "worth to you" if this parlay is added to the recommendation at that stake */
  worthDelta: number;
}

export const MAX_PICKS = 12;

/* ---------------- small helpers ---------------- */
export function choose(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  k = Math.min(k, n - k);
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return Math.round(r);
}
const round = (x: number, step: number) => Math.round(x / step) * step;
const clean = (x: number) => Math.round(x * 1e9) / 1e9;

/* ---------------- outcomes ---------------- */
export function buildOutcomes(legs: OptLeg[]): Outcomes {
  const n = legs.length;
  if (n > MAX_PICKS) throw new Error(`At most ${MAX_PICKS} picks.`);
  const count = 1 << n;
  const masks = new Uint32Array(count), prob = new Float64Array(count);
  for (let m = 0; m < count; m++) {
    let p = 1;
    for (let i = 0; i < n; i++) p *= m & (1 << i) ? legs[i]!.p : 1 - legs[i]!.p;
    masks[m] = m; prob[m] = p;
  }
  return { legIds: legs.map((l) => l.id), masks, prob };
}

/* ---------------- families ---------------- */
export function makeFamilies(legs: OptLeg[], comboIds: string[], maxComboSize = 99): Family[] {
  const fams: Family[] = legs.map((l) => ({ key: `S:${l.id}`, kind: "straight", size: 1, legIds: [l.id], tickets: 1 }));
  const m = comboIds.length;
  if (m >= 2) {
    for (let k = 2; k <= Math.min(m, maxComboSize); k++) {
      fams.push({ key: k === m ? "P" : `R${k}`, kind: k === m ? "parlay" : "rr", size: k, legIds: [...comboIds], tickets: choose(m, k) });
    }
  }
  return fams;
}

/** per-unit gross return of each family in each outcome: Float64Array[outcome * J + family] */
export function grossMatrix(legs: OptLeg[], out: Outcomes, fams: Family[]): Float64Array {
  const idx = new Map(legs.map((l, i) => [l.id, i]));
  const S = out.masks.length, J = fams.length;
  const G = new Float64Array(S * J);
  // combo families share one leg set; compute e_k for it once per outcome
  const comboFam = fams.filter((f) => f.kind !== "straight");
  const setIdx = comboFam.length ? comboFam[0]!.legIds.map((id) => idx.get(id)!) : [];
  const m = setIdx.length;
  const e = new Float64Array(m + 1);
  for (let s = 0; s < S; s++) {
    const mask = out.masks[s]!;
    if (m) {
      e.fill(0); e[0] = 1;
      let w = 0;
      for (const i of setIdx) {
        if (!(mask & (1 << i))) continue;
        const d = legs[i]!.decimal;
        w++;
        for (let k = w; k >= 1; k--) e[k] = e[k]! + e[k - 1]! * d;
      }
    }
    for (let j = 0; j < J; j++) {
      const f = fams[j]!;
      if (f.kind === "straight") { const i = idx.get(f.legIds[0]!)!; G[s * J + j] = mask & (1 << i) ? legs[i]!.decimal : 0; }
      else G[s * J + j] = e[f.size]! / f.tickets;
    }
  }
  return G;
}

/* ---------------- growth optimizer ----------------
   maximize sum_s pi_s log(W + sum_j x_j R_sj), x >= 0, with R = G - 1 (projected Newton on the free variables). */
interface Problem { S: number; J: number; R: Float64Array; pi: Float64Array; W: number }

function solve(P: Problem, x0: Float64Array, allowed: boolean[]): Float64Array {
  const { S, J, R, pi, W } = P;
  const x = Float64Array.from(x0);
  const w = new Float64Array(S);
  const recompute = () => { for (let s = 0; s < S; s++) { let v = W; for (let j = 0; j < J; j++) v += x[j]! * R[s * J + j]!; w[s] = v; } };
  const objective = (xx: Float64Array) => {
    let f = 0;
    for (let s = 0; s < S; s++) {
      let v = W; for (let j = 0; j < J; j++) v += xx[j]! * R[s * J + j]!;
      if (v <= 0) return -Infinity;
      if (pi[s]! > 0) f += pi[s]! * Math.log(v);
    }
    return f;
  };
  recompute();
  let f = objective(x);
  const g = new Float64Array(J), H = new Float64Array(J * J);
  for (let iter = 0; iter < 200; iter++) {
    g.fill(0); H.fill(0);
    for (let s = 0; s < S; s++) {
      const p = pi[s]!; if (!(p > 0)) continue;
      const iw = 1 / w[s]!, iw2 = iw * iw;
      for (let a = 0; a < J; a++) {
        const ra = R[s * J + a]!;
        g[a] = g[a]! + p * ra * iw;
        const pa = p * ra * iw2;
        for (let b = a; b < J; b++) H[a * J + b] = H[a * J + b]! + pa * R[s * J + b]!;
      }
    }
    for (let a = 0; a < J; a++) for (let b = 0; b < a; b++) H[a * J + b] = H[b * J + a]!;
    // free set: positive stakes, or zero stakes whose gradient points inward
    const free: number[] = [];
    for (let j = 0; j < J; j++) if (allowed[j] && (x[j]! > 1e-12 || g[j]! > 1e-12)) free.push(j);
    if (!free.length) break;
    // Newton direction on the free set: (sum pi R R^T / w^2) d = g  (H here is the negated Hessian)
    const k = free.length;
    const A = new Float64Array(k * k), bvec = new Float64Array(k);
    let trace = 0;
    for (let a = 0; a < k; a++) { bvec[a] = g[free[a]!]!; for (let b = 0; b < k; b++) A[a * k + b] = H[free[a]! * J + free[b]!]!; trace += A[a * k + a]!; }
    const ridge = 1e-10 * (trace / k || 1);
    for (let a = 0; a < k; a++) A[a * k + a] = A[a * k + a]! + ridge;
    const d = cholSolve(A, bvec, k);
    const dir = new Float64Array(J);
    if (d) for (let a = 0; a < k; a++) dir[free[a]!] = d[a]!;
    else for (let a = 0; a < k; a++) dir[free[a]!] = bvec[a]!; // gradient step fallback
    // projected backtracking line search
    let t = 1, improved = false;
    const xn = new Float64Array(J);
    for (let ls = 0; ls < 60; ls++) {
      for (let j = 0; j < J; j++) xn[j] = allowed[j] ? Math.max(0, x[j]! + t * dir[j]!) : 0;
      const fn = objective(xn);
      if (fn > f + 1e-15 * Math.abs(f)) { improved = true; break; }
      t *= 0.5;
    }
    if (!improved) break;
    let change = 0;
    for (let j = 0; j < J; j++) change = Math.max(change, Math.abs(xn[j]! - x[j]!));
    x.set(xn); f = objective(x); recompute();
    if (change < 1e-8 * W) break;
  }
  return x;
}
function cholSolve(A: Float64Array, b: Float64Array, n: number): Float64Array | null {
  const L = new Float64Array(n * n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let s = A[i * n + j]!;
      for (let k = 0; k < j; k++) s -= L[i * n + k]! * L[j * n + k]!;
      if (i === j) { if (!(s > 0)) return null; L[i * n + i] = Math.sqrt(s); }
      else L[i * n + j] = s / L[j * n + j]!;
    }
  }
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) { let s = b[i]!; for (let k = 0; k < i; k++) s -= L[i * n + k]! * y[k]!; y[i] = s / L[i * n + i]!; }
  const x = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) { let s = y[i]!; for (let k = i + 1; k < n; k++) s -= L[k * n + i]! * x[k]!; x[i] = s / L[i * n + i]!; }
  return x;
}

/** Growth-optimal stakes per family (continuous), total <= budget.
    Log growth is scale-free: the best stakes for wealth W are W times the best stakes for wealth 1. So the mix
    depends only on the picks (edges and prices); style and bankroll set the size. When that size is over budget
    the whole mix is scaled down, which is the same as betting a smaller Kelly fraction: a tight budget makes the
    card more conservative, never more parlay-heavy. */
export function growthStakes(G: Float64Array, pi: Float64Array, J: number, W: number, budget: number, allowed?: boolean[],
  warm?: Float64Array): { x: Float64Array; unit: Float64Array; kellyTotal: number } {
  const S = pi.length;
  const R = new Float64Array(G.length);
  for (let i = 0; i < G.length; i++) R[i] = G[i]! - 1;
  const ok = allowed ?? Array.from({ length: J }, () => true);
  const x0 = warm ? warm.map((v, j) => (ok[j] ? v : 0)) : new Float64Array(J);
  const unit = solve({ S, J, R, pi, W: 1 }, x0, ok);
  const kellyTotal = unit.reduce((a, v) => a + v, 0) * W;
  const scale = kellyTotal > budget ? budget / kellyTotal : 1;
  return { x: unit.map((v) => v * W * scale), unit, kellyTotal };
}

/* ---------------- metrics ---------------- */
export function metricsFor(stakes: Float64Array, G: Float64Array, out: Outcomes, J: number, W: number): StructureMetrics {
  const S = out.prob.length;
  const total = stakes.reduce((a, v) => a + v, 0);
  const n = out.legIds.length;
  let ev = 0, ev2 = 0, pP = 0, pL = 0, pT = 0, growth = 0, worst = Infinity, best = -Infinity;
  const hits = Array.from({ length: n + 1 }, (_, k) => ({ wins: k, prob: 0, min: Infinity, max: -Infinity, mean: 0 }));
  const tol = 1e-9 * Math.max(1, total);
  for (let s = 0; s < S; s++) {
    const p = out.prob[s]!;
    let gross = 0;
    for (let j = 0; j < J; j++) gross += stakes[j]! * G[s * J + j]!;
    const profit = gross - total;
    ev += p * profit; ev2 += p * profit * profit;
    if (profit > tol) pP += p;
    if (profit < -tol) pL += p;
    if (total > 0 && gross <= tol) pT += p;
    growth += p > 0 ? p * Math.log(Math.max(W + profit, 1e-300)) : 0;
    if (p > 0) { worst = Math.min(worst, profit); best = Math.max(best, profit); }
    let k = 0; for (let m = out.masks[s]!; m; m &= m - 1) k++;
    const h = hits[k]!;
    h.prob += p; h.mean += p * profit;
    if (p > 0) { h.min = Math.min(h.min, profit); h.max = Math.max(h.max, profit); }
  }
  for (const h of hits) { h.mean = h.prob > 0 ? h.mean / h.prob : 0; if (h.prob === 0) { h.min = 0; h.max = 0; } }
  return {
    stake: clean(total), ev, roi: total > 0 ? ev / total : 0, pProfit: pP, pLoss: pL, pTotalLoss: pT,
    ce: Math.exp(growth) - W, growth: growth - Math.log(W), sd: Math.sqrt(Math.max(0, ev2 - ev * ev)),
    worst: total > 0 ? worst : 0, best: total > 0 ? best : 0, hits,
  };
}

/* ---------------- the search ---------------- */
export function optimizeStructure(input: OptimizeInput): OptimizeResult {
  const { budget, bankroll, kelly } = input;
  const step = input.step ?? 0.01;
  const minTicket = Math.max(step, input.minTicket ?? step);
  const notes: string[] = [];
  const legs = input.legs.slice(0, MAX_PICKS);
  if (input.legs.length > MAX_PICKS) notes.push(`Only the first ${MAX_PICKS} picks are used.`);
  const W = Math.max(kelly * bankroll, 1e-9);
  const out = buildOutcomes(legs);
  const edge = (l: OptLeg) => l.p * l.decimal - 1;
  const positive = legs.filter((l) => edge(l) > 0).sort((a, b) => edge(b) - edge(a));
  const combosOn = input.combos !== false;
  const maxK = input.maxComboSize ?? 99;

  const evalSet = (comboIds: string[]) => {
    const fams = makeFamilies(legs, comboIds.length >= 2 && combosOn ? comboIds : [], maxK);
    const G = grossMatrix(legs, out, fams);
    const allowed = fams.map((f) => f.kind !== "straight" || edge(legs.find((l) => l.id === f.legIds[0])!) > 0);
    let sol = growthStakes(G, out.prob, fams.length, W, budget, allowed);
    // a family (straight or combo) whose tickets would get less than the minimum is left out, the rest re-solved
    for (let guard = 0; guard < fams.length; guard++) {
      let worst = -1, worstPer = Infinity;
      for (let j = 0; j < fams.length; j++) {
        const per = sol.x[j]! / fams[j]!.tickets;
        if (sol.x[j]! > 0 && per < minTicket - 1e-12 && per < worstPer) { worstPer = per; worst = j; }
      }
      if (worst < 0) break;
      allowed[worst] = false;
      sol = growthStakes(G, out.prob, fams.length, W, budget, allowed, sol.unit);
    }
    const m = metricsFor(sol.x, G, out, fams.length, W);
    return { fams, G, x: sol.x, kellyTotal: sol.kellyTotal, m };
  };
  // combo set: the best k picks by edge, for every k (a smaller set can fund combos that the minimum ticket
  // rules out over a big one); the best growth wins
  let comboIds: string[] = [];
  let cur = evalSet([]);
  if (combosOn) {
    const pool = positive.filter((l) => l.comboOk !== false);
    for (let k = pool.length; k >= 2; k--) {
      const ids = pool.slice(0, k).map((l) => l.id);
      const trial = evalSet(ids);
      if (trial.m.growth > cur.m.growth + 1e-12) { comboIds = ids; cur = trial; }
    }
  }
  // the combo set only matters if a combo is funded
  if (!cur.fams.some((f, j) => f.kind !== "straight" && cur.x[j]! > 0)) comboIds = [];

  // round to tickets: per-ticket stake to the step; families below one step per ticket drop out
  const rounded = roundStakes(cur.x, cur.fams, step, budget, minTicket);
  const recM = metricsFor(rounded, cur.G, out, cur.fams.length, W);

  // the exact optimum with every positive DK pick in the combos and no minimum ticket: shows what the math
  // wanted from each family, so a combo that rounds away is visible instead of silently missing
  const idealIds = combosOn ? positive.filter((l) => l.comboOk !== false).map((l) => l.id) : [];
  const idealFams = makeFamilies(legs, idealIds.length >= 2 ? idealIds : [], maxK);
  const idealG = grossMatrix(legs, out, idealFams);
  const idealSol = growthStakes(idealG, out.prob, idealFams.length, W, budget,
    idealFams.map((f) => f.kind !== "straight" || edge(legs.find((l) => l.id === f.legIds[0])!) > 0));
  const ideal = idealFams.map((f, j) => ({ family: f, stake: idealSol.x[j]!, perTicket: idealSol.x[j]! / f.tickets }));
  const recStakes = toStakes(rounded, cur.fams);
  const fates: PickFate[] = legs.map((l) => {
    const ev = edge(l);
    const straight = recStakes.some((fs) => fs.family.kind === "straight" && fs.family.legIds[0] === l.id);
    const inCombos = recStakes.some((fs) => fs.family.kind !== "straight" && fs.family.legIds.includes(l.id));
    const id = ideal.find((x) => x.family.kind === "straight" && x.family.legIds[0] === l.id);
    return { id: l.id, ev, inCombos, ideal: id ? id.stake : 0,
      status: ev <= 0 ? "none" : straight ? "bet" : inCombos ? "combo" : "thin" };
  });

  // best parlay of each size from the DK picks with an edge, and what adding it would do to the recommendation
  const parlays: BestParlay[] = [];
  if (combosOn) {
    const pool = legs.map((l, i) => ({ l, i })).filter((x) => x.l.comboOk !== false && edge(x.l) > 0);
    const m = pool.length;
    const best = new Map<number, { mask: number; ev: number; p: number; d: number }>();
    for (let mask = 1; mask < 1 << m; mask++) {
      let k = 0, p = 1, d = 1;
      for (let i = 0; i < m; i++) if (mask & (1 << i)) { k++; p *= pool[i]!.l.p; d *= pool[i]!.l.decimal; }
      if (k < 2) continue;
      const ev = p * d - 1, b = best.get(k);
      if (ev > 0 && (!b || ev > b.ev)) best.set(k, { mask, ev, p, d });
    }
    // the recommendation's profit in each outcome, for the worth-to-you change
    const recProfit = new Float64Array(out.prob.length);
    for (let sIdx = 0; sIdx < out.prob.length; sIdx++) {
      let g = 0; for (let j = 0; j < cur.fams.length; j++) g += rounded[j]! * cur.G[sIdx * cur.fams.length + j]!;
      recProfit[sIdx] = g - recM.stake;
    }
    const ce = (extra: (s: number) => number) => {
      let gr = 0;
      for (let sIdx = 0; sIdx < out.prob.length; sIdx++) { const pr = out.prob[sIdx]!; if (pr > 0) gr += pr * Math.log(Math.max(W + recProfit[sIdx]! + extra(sIdx), 1e-300)); }
      return Math.exp(gr) - W;
    };
    const base = ce(() => 0);
    for (const [, b] of [...best.entries()].sort((x, y) => x[0] - y[0])) {
      const ids = pool.filter((_, i) => b.mask & (1 << i)).map((x) => x.l.id);
      const legMask = pool.filter((_, i) => b.mask & (1 << i)).reduce((a, x) => a | (1 << x.i), 0);
      const aloneStake = W * Math.max(0, b.ev / (b.d - 1));
      const win = (sIdx: number) => (out.masks[sIdx]! & legMask) === legMask;
      // best added stake: the growth slope in the stake is decreasing, so bisect on its sign
      const slope = (st: number) => {
        let g = 0;
        for (let sIdx = 0; sIdx < out.prob.length; sIdx++) {
          const pr = out.prob[sIdx]!; if (!(pr > 0)) continue;
          const r = win(sIdx) ? b.d - 1 : -1;
          g += pr * r / (W + recProfit[sIdx]! + st * r);
        }
        return g;
      };
      let addStake = 0;
      if (slope(0) > 0) {
        let lo = 0, hi = Math.max(1e-9, (W + Math.min(...recProfit)) * 0.999);
        if (slope(hi) > 0) lo = hi;
        else for (let it = 0; it < 80; it++) { const mid = (lo + hi) / 2; if (slope(mid) > 0) lo = mid; else hi = mid; }
        addStake = lo;
      }
      const stake = Math.max(minTicket, round(addStake, step));
      const delta = ce((sIdx) => (win(sIdx) ? stake * (b.d - 1) : -stake)) - base;
      parlays.push({ legIds: ids, decimal: b.d, p: b.p, ev: b.ev, aloneStake, addStake, stake, worthDelta: delta });
    }
  }
  const recommended: Structure = {
    id: "growth", label: recM.stake > 0 ? "Recommended" : "Bet nothing",
    note: recM.stake > 0 ? undefined : positive.length
      ? "The edges are too thin for this style and bankroll to beat keeping the money."
      : "No pick clears its break-even at these probabilities.",
    stakes: recStakes, metrics: recM,
  };

  // reference structures, all at the same total so they compare like for like
  const T = recM.stake > 0 ? recM.stake : budget;
  const refs: Structure[] = [];
  const allIds = legs.filter((l) => l.comboOk !== false).map((l) => l.id);
  const refFams = makeFamilies(legs, allIds.length >= 2 ? allIds : [], 99);
  const refG = grossMatrix(legs, out, refFams);
  const J = refFams.length;
  const mk = (id: string, label: string, set: (x: Float64Array) => void, note?: string) => {
    const x = new Float64Array(J); set(x);
    const r = roundStakes(x, refFams, step, Infinity, step);
    if (r.reduce((a, v) => a + v, 0) <= 0) return;
    refs.push({ id, label, note, stakes: toStakes(r, refFams), metrics: metricsFor(r, refG, out, J, W) });
  };
  const famIdx = (key: string) => refFams.findIndex((f) => f.key === key);
  mk("straights", "Straights, even", (x) => { for (const l of legs) x[famIdx(`S:${l.id}`)] = T / legs.length; });
  if (allIds.length >= 3) mk("rr2", "Round robin by 2s", (x) => { x[famIdx("R2")] = T; });
  if (allIds.length >= 2) mk("parlay", `${allIds.length}-leg parlay`, (x) => { x[famIdx("P")] = T; });
  // max EV: everything on the family with the best return per unit
  {
    let bj = -1, bv = -Infinity;
    for (let j = 0; j < J; j++) {
      let v = 0; for (let s = 0; s < out.prob.length; s++) v += out.prob[s]! * refG[s * J + j]!;
      if (v > bv) { bv = v; bj = j; }
    }
    if (bj >= 0 && bv > 1) mk("maxev", "Max EV", (x) => { x[bj] = T; }, `All on ${famLabel(refFams[bj]!, legs)}`);
  }
  // best chance of profit among single families and the references above
  {
    let bj = -1, bp = -1;
    for (let j = 0; j < J; j++) {
      const x = new Float64Array(J); x[j] = T;
      const m = metricsFor(x, refG, out, J, W);
      if (m.pProfit > bp) { bp = m.pProfit; bj = j; }
    }
    const f = refFams[bj]!;
    if (f.kind !== "straight") mk("maxprob", "Best chance of profit", (x) => { x[bj] = T; }, `All on ${famLabel(f, legs)}`);
  }
  // the same split under two names shows once ("5-leg parlay · Max EV")
  const sig = (x: Structure) => x.stakes.map((f) => `${f.family.key}=${f.stake}`).join(",");
  const merged: Structure[] = [];
  for (const r of refs) {
    const same = merged.find((m) => sig(m) === sig(r));
    if (same) same.label = `${same.label} · ${r.label}`;
    else merged.push(r);
  }
  return { outcomes: { count: out.prob.length }, comboSet: comboIds, kellyTotal: cur.kellyTotal,
    capped: cur.kellyTotal > budget + 1e-9, recommended, references: merged, fates, ideal, parlays, notes };
}

function roundStakes(x: Float64Array, fams: Family[], step: number, budget: number, minTicket: number): Float64Array {
  const r = new Float64Array(x.length);
  for (let j = 0; j < x.length; j++) {
    const per = round(x[j]! / fams[j]!.tickets, step);
    r[j] = per >= minTicket - 1e-12 ? clean(per * fams[j]!.tickets) : 0;
  }
  // rounding up can push the total past the budget; trim the largest per-ticket stakes a step at a time
  let total = r.reduce((a, v) => a + v, 0);
  for (let guard = 0; total > budget + 1e-9 && guard < 10000; guard++) {
    let bj = -1, bv = 0;
    for (let j = 0; j < r.length; j++) if (r[j]! > 0 && r[j]! / fams[j]!.tickets > bv) { bv = r[j]! / fams[j]!.tickets; bj = j; }
    if (bj < 0) break;
    const per = clean(r[bj]! / fams[bj]!.tickets - step);
    r[bj] = per >= minTicket - 1e-12 ? clean(per * fams[bj]!.tickets) : 0;
    total = r.reduce((a, v) => a + v, 0);
  }
  return r;
}
function toStakes(x: Float64Array, fams: Family[]): FamilyStake[] {
  const out: FamilyStake[] = [];
  for (let j = 0; j < fams.length; j++) if (x[j]! > 0) out.push({ family: fams[j]!, stake: x[j]!, perTicket: clean(x[j]! / fams[j]!.tickets) });
  return out;
}
export function famLabel(f: Family, legs?: OptLeg[]): string {
  if (f.kind === "straight") return legs ? `straight ${legs.findIndex((l) => l.id === f.legIds[0]) + 1}` : "straight";
  if (f.kind === "parlay") return `the ${f.size}-leg parlay`;
  return `round robin by ${f.size}s`;
}

/** expected gross return per unit staked on a family (exact: legs independent, all play) */
export function familyReturn(f: Family, legs: OptLeg[]): number {
  const by = new Map(legs.map((l) => [l.id, l]));
  const e: number[] = [1];
  for (const id of f.legIds) {
    const l = by.get(id)!;
    const v = l.p * l.decimal;
    for (let k = e.length; k >= 1; k--) e[k] = (e[k] ?? 0) + e[k - 1]! * v;
  }
  return (e[f.size] ?? 0) / f.tickets;
}
