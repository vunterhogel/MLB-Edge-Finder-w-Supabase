// Picks Optimizer: the structure search (src/optimizer/structure.ts) and its bridge to the shared probability
// engine (src/optimizer/engine.ts). The search's own payoffs and metrics must equal the engine's ticket-by-ticket
// settlement, so the numbers the page shows (from the engine) describe exactly the split the search chose.
import test from "node:test";
import assert from "node:assert/strict";
import {
  buildOutcomes, choose, grossMatrix, growthStakes, makeFamilies, metricsFor, optimizeStructure, type OptLeg,
} from "../src/optimizer/structure";
import { analyzeSplit, appProbability, headline, selectionOf, type CardLeg, type PickInput } from "../src/optimizer/engine";
import { generateCombinations, settleWager, type WagerDefinition } from "../src/vendor/probability/index";

const dec = (o: number) => (o > 0 ? 1 + o / 100 : 1 + 100 / -o);
const near = (a: number, b: number, tol = 1e-9, msg = "") => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} vs ${b}`);

function pick(i: number, over: Partial<PickInput> = {}): PickInput {
  return {
    id: `e${i}`, sport: "NBA", gamePk: String(4000 + i), game: "A @ B", subject: `player-${i}`, market: "Points", side: "over",
    line: 20.5 + i, odds: -110, book: "draftkings", quoteAt: "2026-12-01T18:04:11Z", pricedAt: "2026-12-01T18:05:00.123Z",
    novig: 0.5, novigMethod: "two-way", consensusP: 0.53, consensusBooks: ["fanduel", "pinnacle"], boardP: null, boardLabel: "", live: false,
    ...over,
  };
}
const MIX: OptLeg[] = [
  { id: "a", p: 0.45, decimal: 2.5 }, { id: "b", p: 0.6, decimal: 1.8 }, { id: "c", p: 0.36, decimal: 3.1 },
  { id: "d", p: 0.53, decimal: 1.95 }, { id: "e", p: 0.5, decimal: 1.87 },
];

test("one pick at even money: the growth optimum is the Kelly stake", () => {
  const r = optimizeStructure({ legs: [{ id: "a", p: 0.6, decimal: 2 }], budget: 1000, bankroll: 100, kelly: 1 });
  assert.equal(r.recommended.stakes.length, 1);
  near(r.recommended.stakes[0]!.stake, 20, 1e-9, "full Kelly 20% of 100");
  const q = optimizeStructure({ legs: [{ id: "a", p: 0.6, decimal: 2 }], budget: 1000, bankroll: 100, kelly: 0.25 });
  near(q.recommended.stakes[0]!.stake, 5, 1e-9, "quarter Kelly");
});

test("two picks plus their parlay: the search matches a brute-force grid", () => {
  const legs: OptLeg[] = [{ id: "a", p: 0.6, decimal: 2 }, { id: "b", p: 0.55, decimal: 2.1 }];
  const out = buildOutcomes(legs), fams = makeFamilies(legs, ["a", "b"]), G = grossMatrix(legs, out, fams);
  const { x } = growthStakes(G, out.prob, fams.length, 100, 1e9);
  const g = metricsFor(x, G, out, 3, 100).growth;
  let best = -Infinity;
  for (let a = 0; a <= 30; a += 0.25) for (let b = 0; b <= 20; b += 0.25) for (let c = 0; c <= 8; c += 0.25) {
    best = Math.max(best, metricsFor(new Float64Array([a, b, c]), G, out, 3, 100).growth);
  }
  assert.ok(g >= best - 1e-12, `search ${g} below grid ${best}`);
  assert.ok(x[2]! > 0, "independent edges: Kelly funds the parlay too");
});

test("optimality conditions hold: every funded family has the same marginal growth, unfunded ones less", () => {
  const ids = MIX.filter((l) => l.p * l.decimal > 1).map((l) => l.id);
  const out = buildOutcomes(MIX), fams = makeFamilies(MIX, ids), G = grossMatrix(MIX, out, fams), J = fams.length;
  const allowed = fams.map((f) => f.kind !== "straight" || ids.includes(f.legIds[0]!));
  const { x } = growthStakes(G, out.prob, J, 1, 1e9, allowed);
  const grad: number[] = Array.from({ length: J }, () => 0);
  for (let s = 0; s < out.prob.length; s++) {
    let w = 1; for (let j = 0; j < J; j++) w += x[j]! * (G[s * J + j]! - 1);
    for (let j = 0; j < J; j++) grad[j] += out.prob[s]! * (G[s * J + j]! - 1) / w;
  }
  for (let j = 0; j < J; j++) {
    if (!allowed[j]) continue;
    if (x[j]! > 1e-9) near(grad[j], 0, 1e-7, `funded ${fams[j]!.key}`);
    else assert.ok(grad[j] <= 1e-7, `unfunded ${fams[j]!.key} has gradient ${grad[j]}`);
  }
});

test("a budget below the Kelly total scales the same mix down (never tilts toward parlays)", () => {
  const free = optimizeStructure({ legs: MIX, budget: 1e6, bankroll: 100, kelly: 0.5, step: 1e-6 });
  const capped = optimizeStructure({ legs: MIX, budget: 3, bankroll: 100, kelly: 0.5, step: 1e-6 });
  assert.equal(capped.capped, true);
  near(capped.kellyTotal, free.recommended.metrics.stake, 1e-4);
  near(capped.recommended.metrics.stake, 3, 1e-4);
  const ratio = 3 / free.recommended.metrics.stake;
  for (const fs of capped.recommended.stakes) {
    const f = free.recommended.stakes.find((x) => x.family.key === fs.family.key)!;
    near(fs.stake, f.stake * ratio, 2e-5, fs.family.key);
  }
});

test("no edge anywhere: bet nothing", () => {
  const r = optimizeStructure({ legs: [{ id: "a", p: 0.5, decimal: 1.91 }, { id: "b", p: 0.52, decimal: 1.87 }], budget: 10, bankroll: 100, kelly: 0.25 });
  assert.equal(r.recommended.metrics.stake, 0);
  assert.equal(r.recommended.label, "Bet nothing");
  assert.ok(r.references.length > 0, "comparisons still show what each structure would cost");
  assert.ok(r.references.every((x) => x.metrics.ev < 0));
});

test("tickets respect the minimum and the step, and the total never passes the budget", () => {
  const legs = Array.from({ length: 10 }, (_, i) => ({ id: `l${i}`, p: 0.535 + 0.006 * (i % 5), decimal: 1.91 }));
  for (const budget of [2, 5, 10, 40]) {
    const r = optimizeStructure({ legs, budget, bankroll: 100, kelly: 0.25, step: 0.01, minTicket: 0.05 });
    const m = r.recommended.metrics;
    assert.ok(m.stake <= budget + 1e-9, `total ${m.stake} over ${budget}`);
    for (const fs of r.recommended.stakes) {
      assert.ok(fs.perTicket >= 0.05 - 1e-9, `${fs.family.key} ${fs.perTicket} per ticket`);
      near(Math.round(fs.perTicket * 100), fs.perTicket * 100, 1e-6, "step");
      near(fs.stake, fs.perTicket * fs.family.tickets, 1e-9);
    }
  }
});

test("a pick priced at another book is never put in a combo", () => {
  const legs = MIX.map((l) => (l.id === "b" ? { ...l, comboOk: false } : l));
  const r = optimizeStructure({ legs, budget: 10, bankroll: 100, kelly: 0.25 });
  for (const s of [r.recommended, ...r.references]) for (const fs of s.stakes) {
    if (fs.family.kind !== "straight") assert.ok(!fs.family.legIds.includes("b"), `${s.label} ${fs.family.key}`);
  }
});

test("family payoffs equal the engine's settlement of every real ticket, in every outcome", () => {
  const odds = [-110, 125, -135, 240, -105];
  const picks = odds.map((o, i) => pick(i, { odds: o }));
  const legs: OptLeg[] = picks.map((p) => ({ id: p.id, p: 0.5, decimal: dec(p.odds) }));
  const ids = legs.map((l) => l.id);
  const fams = makeFamilies(legs, ids);
  const out = buildOutcomes(legs), G = grossMatrix(legs, out, fams), J = fams.length;
  const sel = new Map(picks.map((p) => [p.id, selectionOf(p)]));
  const rule = { settlementRuleId: "dk-2025-08-18", ruleVersion: "1" };
  const price = (p: PickInput) => ({ status: "manual" as const, odds: { format: "american" as const, value: p.odds } });
  for (let j = 0; j < J; j++) {
    const f = fams[j]!;
    const combos = f.kind === "straight" ? [[f.legIds[0]!]] : (generateCombinations(f.legIds, f.size) as { value: string[][] }).value;
    assert.equal(combos.length, f.tickets);
    assert.equal(f.tickets, choose(f.legIds.length, f.size));
    for (let s = 0; s < out.masks.length; s++) {
      let gross = 0;
      for (const c of combos) {
        const ps = c.map((id) => picks.find((p) => p.id === id)!);
        const w: WagerDefinition = c.length === 1
          ? { wagerId: "t", selectionIds: [sel.get(c[0]!)!.status === "ok" ? (sel.get(c[0]!) as { value: { selectionId: string } }).value.selectionId : ""], price: price(ps[0]!), settlement: { kind: "ordinary-straight", ...rule } }
          : { wagerId: "t", selectionIds: ps.map((p) => (sel.get(p.id) as { value: { selectionId: string } }).value.selectionId),
              price: { status: "theoretical", odds: { format: "decimal", value: ps.reduce((a, p) => a * dec(p.odds), 1) } },
              settlement: { kind: "multiplicative-parlay", ...rule, legPrices: ps.map((p) => ({ selectionId: (sel.get(p.id) as { value: { selectionId: string } }).value.selectionId, price: price(p) })) } };
        const outcomes = c.map((id) => (out.masks[s]! & (1 << ids.indexOf(id)) ? "win" : "loss") as "win" | "loss");
        const r = settleWager(w, outcomes);
        assert.equal(r.status, "ok", JSON.stringify(r));
        gross += (r as { value: { grossMultiplier: number } }).value.grossMultiplier;
      }
      near(G[s * J + j]!, gross / combos.length, 1e-12, `${f.key} outcome ${s}`);
    }
  }
});

test("the engine's analysis of the chosen split equals the search's own numbers (exact cards)", () => {
  const odds = [-110, 120, -105, 150, -120];
  const ps = [0.56, 0.48, 0.55, 0.43, 0.6];
  const picks = odds.map((o, i) => pick(i, { odds: o }));
  const legs: CardLeg[] = picks.map((p, i) => ({ pick: p, p: ps[i]!, selection: (selectionOf(p) as { value: CardLeg["selection"] }).value }));
  const r = optimizeStructure({ legs: legs.map((l) => ({ id: l.pick.id, p: l.p, decimal: dec(l.pick.odds) })), budget: 10, bankroll: 100, kelly: 0.25, minTicket: 0.05 });
  assert.ok(r.recommended.stakes.some((s) => s.family.kind !== "straight"), "this card funds a combo");
  for (const s of [r.recommended, ...r.references]) {
    const a = analyzeSplit(legs, s.stakes, "2026-12-01T18:10:00.000Z");
    assert.equal(a.status, "ok", JSON.stringify(a.status === "ok" ? "" : a.diagnostics));
    const h = headline((a as { value: Parameters<typeof headline>[0] }).value);
    assert.equal(h.method, "exact");
    near(h.stake, s.metrics.stake, 1e-9, `${s.label} stake`);
    near(h.ev, s.metrics.ev, 1e-9, `${s.label} EV`);
    near(h.pProfit, s.metrics.pProfit, 1e-12, `${s.label} P(profit)`);
    near(h.pTotalLoss, s.metrics.pTotalLoss, 1e-12, `${s.label} P(total loss)`);
    near(h.sd, s.metrics.sd, 1e-9, `${s.label} sd`);
  }
});

test("large round robins: exact EV plus sampled risk whose interval holds the exact chance of profit", () => {
  const picks = Array.from({ length: 10 }, (_, i) => pick(i));
  const legs: CardLeg[] = picks.map((p, i) => ({ pick: p, p: 0.55 + 0.002 * i, selection: (selectionOf(p) as { value: CardLeg["selection"] }).value }));
  const opt = legs.map((l) => ({ id: l.pick.id, p: l.p, decimal: dec(l.pick.odds) }));
  const ids = opt.map((l) => l.id);
  const fams = makeFamilies(opt, ids);
  const stakes = fams.filter((f) => f.key === "R3" || f.key === "R4").map((f) => ({ family: f, stake: f.tickets * 0.1, perTicket: 0.1 }));
  const out = buildOutcomes(opt), G = grossMatrix(opt, out, fams);
  const x = new Float64Array(fams.length); for (const s of stakes) x[fams.indexOf(s.family)] = s.stake;
  const mine = metricsFor(x, G, out, fams.length, 25);
  const a = analyzeSplit(legs, stakes, "2026-12-01T18:10:00.000Z");
  assert.equal(a.status, "ok");
  const h = headline((a as { value: Parameters<typeof headline>[0] }).value);
  assert.equal(h.method, "sampled");
  near(h.ev, mine.ev, 1e-8, "EV stays exact");
  assert.ok(h.pProfitCI![0] <= mine.pProfit && mine.pProfit <= h.pProfitCI![1], `${mine.pProfit} outside ${h.pProfitCI}`);
});

test("the app's probability follows the package policy", () => {
  const nba = appProbability(pick(1));
  assert.equal(nba.kind, "consensus"); near(nba.p!, 0.53);
  const nbaThin = appProbability(pick(2, { consensusBooks: ["fanduel"] }));
  assert.equal(nbaThin.kind, "book-no-vig"); near(nbaThin.p!, 0.5);
  for (const sport of ["NHL", "NFL", "MLB"] as const) {
    const r = appProbability(pick(3, { sport }));
    assert.equal(r.kind, "book-no-vig", sport); near(r.p!, 0.5);
  }
  const bad = appProbability(pick(4, { consensusBooks: ["draftkings", "fanduel"] }));
  assert.equal(bad.kind, "book-no-vig", "a consensus that contains the bet book is not used");
  const none = appProbability(pick(5, { novig: null, consensusP: null, consensusBooks: [] }));
  assert.equal(none.kind, "none"); assert.equal(none.p, null);
});

test("Hunter's 12/1 card: every pick's fate is explained and the combos the math wanted are reported", () => {
  const card: [string, number, number][] = [["sheppard", 131, 0.448], ["bridges", 131, 0.433], ["booker", 112, 0.47], ["dort", 139, 0.431], ["siakam", -121, 0.549]];
  const legs = card.map(([id, o, p]) => ({ id, p, decimal: dec(o) }));
  const r = optimizeStructure({ legs, budget: 10, bankroll: 100, kelly: 0.5, minTicket: 0.05 });
  const fate = Object.fromEntries(r.fates.map((f) => [f.id, f.status]));
  assert.deepEqual(fate, { sheppard: "bet", bridges: "thin", booker: "none", dort: "bet", siakam: "bet" });
  const combos = r.ideal.filter((x) => x.family.kind !== "straight" && x.stake > 0);
  assert.ok(combos.length > 0, "the exact optimum does put something on combos");
  assert.ok(combos.every((x) => x.perTicket < 0.05), "and every combo ticket is below the minimum");
  // best parlays: brute force over the positive picks
  const pos = legs.filter((l) => l.p * l.decimal > 1);
  for (const bp of r.parlays) {
    let best = -Infinity;
    for (let m = 1; m < 1 << pos.length; m++) {
      const s = pos.filter((_, i) => m & (1 << i));
      if (s.length !== bp.legIds.length) continue;
      best = Math.max(best, s.reduce((a, l) => a * l.p, 1) * s.reduce((a, l) => a * l.decimal, 1) - 1);
    }
    near(bp.ev, best, 1e-12, `${bp.legIds.length}-leg`);
    assert.ok(bp.addStake <= bp.aloneStake + 1e-12, "straights already hold most of the edge");
    assert.ok(bp.stake >= 0.05 - 1e-12);
  }
  assert.deepEqual(r.parlays[0]!.legIds.sort(), ["dort", "sheppard"]);
});
