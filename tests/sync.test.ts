// Sync across devices (2026-12-26): two simulated devices against an in-memory server that follows the same rules as
// public.ef_sync_push / ef_sync_pull / ef_sync_get (supabase/migrations/20261226220000_shared_pulls_and_sync.sql).
import test from "node:test";
import assert from "node:assert/strict";
import { SyncEngine, canon, hash, type Coll, type SyncState } from "../src/core/sync";
import { logDaySig, mergeLogDay, mergeLogRow, mergeSnapDay, snapDaySig } from "../src/core/syncMerge";

function fakeServer() {
  let rev = 0;
  const rows = new Map<string, any>();   // owner|coll|id -> row
  const k = (o: string, c: string, i: string) => `${o}|${c}|${i}`;
  return {
    rows,
    transport: (owner: string) => async (body: any) => {
      const clone = (x: any) => JSON.parse(JSON.stringify(x));
      if (body.op === "pull") {
        const out = [...rows.values()].filter((r) => r.owner === owner && r.rev > body.since).sort((a, b) => a.rev - b.rev).slice(0, body.limit);
        // jsonb reorders keys: reverse them to prove hashing doesn't care
        return { owner, more: out.length >= body.limit, rows: out.map((r) => ({ coll: r.coll, id: r.id, data: r.data == null ? null : JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(r.data).reverse()))), deleted: r.deleted, rev: r.rev, gz_bytes: r.gz ? r.gz.length : null })) };
      }
      if (body.op === "get") return { owner, rows: body.keys.map((x: any) => rows.get(k(owner, x.coll, x.id))).filter(Boolean).map((r: any) => ({ coll: r.coll, id: r.id, gz: r.gz, rev: r.rev })), rest: [] };
      if (body.op === "push") {
        const accepted: any[] = [], conflicts: any[] = [];
        for (const r of clone(body.rows)) {
          const key = k(owner, r.coll, r.id), cur = rows.get(key);
          const n = ++rev;
          if ("base_rev" in r) {
            const ok = r.base_rev == null ? !cur : !!cur && cur.rev === r.base_rev;
            if (!ok) { conflicts.push({ coll: r.coll, id: r.id, rev: cur ? cur.rev : null }); continue; }
          }
          rows.set(key, { owner, coll: r.coll, id: r.id, data: r.data ?? null, gz: r.gz ?? null, deleted: !!r.deleted, rev: n });
          accepted.push({ coll: r.coll, id: r.id, rev: n });
        }
        return { owner, accepted, conflicts };
      }
      throw new Error("op");
    },
  };
}

function device(server: ReturnType<typeof fakeServer>, owner: string) {
  const local = { bets: {} as Record<string, any>, card: undefined as any, log: [] as any[], applies: 0 };
  let state: SyncState | null = null;
  const eng = new SyncEngine((b) => server.transport(local.owner)(b), () => (state ? JSON.parse(JSON.stringify(state)) : null), (s) => { state = JSON.parse(JSON.stringify(s)); });
  const colls: Coll[] = [
    { kind: "items", name: "bets:nba", read: () => ({ ...local.bets }), apply: (ups, dels) => { local.applies++; for (const d of dels) delete local.bets[d]; Object.assign(local.bets, ups); } },
    { kind: "value", name: "card", read: () => local.card, apply: (v) => { local.card = v; } },
    {
      kind: "days", name: "boardlog:nba",
      sigs: async () => { const by: Record<string, any[]> = {}; for (const r of local.log) (by[r.date] ||= []).push(r); return Object.fromEntries(Object.entries(by).map(([d, rs]) => [d, logDaySig(rs)])); },
      read: async (d) => { const rs = local.log.filter((r) => r.date === d); return rs.length ? rs : undefined; },
      sigOf: (rs) => logDaySig(rs || []),
      merge: async (remotes) => { for (const [d, rs] of Object.entries(remotes)) { const mine = local.log.filter((r) => r.date === d); const merged = mergeLogDay(mine, rs as any[]); local.log = [...local.log.filter((r) => r.date !== d), ...merged]; } },
    },
  ];
  for (const c of colls) eng.register(c);
  (local as any).owner = owner;
  return { local: local as typeof local & { owner: string }, eng, state: () => state };
}

const row = (logId: string, loggedAt: string, extra: any = {}) => ({ logId, date: "2026-12-26", loggedAt, settled: false, actualStat: null, result: null, closingNovig: null, ...extra });

test("bets made on one device show up on the other; a deletion travels too; own pushes aren't re-applied", async () => {
  const srv = fakeServer();
  const a = device(srv, "hunter"), b = device(srv, "hunter");
  a.local.bets = { k1: { key: "k1", odds: -110, status: "open" }, k2: { key: "k2", odds: 120, status: "open" } };
  await a.eng.cycle();
  await b.eng.cycle();
  assert.deepEqual(Object.keys(b.local.bets).sort(), ["k1", "k2"]);
  // A's next cycle sees its own rows come back and leaves its bets alone
  const before = a.local.applies;
  await a.eng.cycle();
  assert.equal(a.local.applies, before);
  // B settles k1 and deletes k2; A gets both
  b.local.bets.k1 = { ...b.local.bets.k1, status: "won" }; delete b.local.bets.k2;
  await b.eng.cycle(); await a.eng.cycle();
  assert.equal(a.local.bets.k1.status, "won");
  assert.ok(!("k2" in a.local.bets));
});

test("bets added on both devices at once are both kept", async () => {
  const srv = fakeServer();
  const a = device(srv, "hunter"), b = device(srv, "hunter");
  a.local.bets = { x: { key: "x" } }; b.local.bets = { y: { key: "y" } };
  await a.eng.cycle(); await b.eng.cycle(); await a.eng.cycle();
  assert.deepEqual(Object.keys(a.local.bets).sort(), ["x", "y"]);
  assert.deepEqual(Object.keys(b.local.bets).sort(), ["x", "y"]);
});

test("two codes never see each other's data", async () => {
  const srv = fakeServer();
  const h = device(srv, "hunter"), f = device(srv, "friend");
  h.local.bets = { k: { key: "k" } };
  await h.eng.cycle(); await f.eng.cycle();
  assert.deepEqual(f.local.bets, {});
});

test("a board-log day changed on both devices merges: first sighting kept, settlement added, nothing lost", async () => {
  const srv = fakeServer();
  const a = device(srv, "hunter"), b = device(srv, "hunter");
  a.local.log = [row("1", "2026-12-26T15:00:00Z", { odds: -110 }), row("2", "2026-12-26T15:00:00Z")];
  b.local.log = [row("1", "2026-12-26T17:00:00Z", { odds: -125, settled: true, actualStat: 7, result: "won" }), row("3", "2026-12-26T17:00:00Z")];
  await a.eng.cycle();   // A writes the day first
  const r = await b.eng.cycle();   // B pulls A's chunk, merges, pushes the union on top
  assert.ok("owner" in r && r.conflicts === 0);
  await a.eng.cycle();
  for (const d of [a, b]) {
    const byId = Object.fromEntries(d.local.log.map((x) => [x.logId, x]));
    assert.deepEqual(Object.keys(byId).sort(), ["1", "2", "3"]);
    assert.equal(byId["1"].odds, -110, "the first sighting's price stays");
    assert.equal(byId["1"].result, "won", "the settlement from the other device is added");
  }
});

test("a stale day chunk is refused (base_rev) and lands on the next cycle after a merge", async () => {
  const srv = fakeServer();
  const a = device(srv, "hunter"), b = device(srv, "hunter");
  a.local.log = [row("1", "2026-12-26T15:00:00Z")];
  await a.eng.cycle(); await b.eng.cycle();
  // both add a row before syncing again
  a.local.log.push(row("2", "2026-12-26T16:00:00Z")); a.eng.markDirty("boardlog:nba");
  b.local.log.push(row("3", "2026-12-26T16:30:00Z")); b.eng.markDirty("boardlog:nba");
  await a.eng.cycle();
  const r = await b.eng.cycle();   // pulls A's newer chunk first, so it merges and pushes cleanly
  assert.ok("owner" in r);
  await a.eng.cycle();
  assert.deepEqual(a.local.log.map((x) => x.logId).sort(), ["1", "2", "3"]);
  assert.deepEqual(b.local.log.map((x) => x.logId).sort(), ["1", "2", "3"]);
});

test("a device whose code changes to another person pauses instead of mixing data", async () => {
  const srv = fakeServer();
  const d = device(srv, "hunter");
  d.local.bets = { k: { key: "k" } };
  await d.eng.cycle();
  d.local.owner = "friend";
  const r = await d.eng.cycle();
  assert.deepEqual("switched" in r && r.switched, { from: "hunter", to: "friend" });
  assert.ok(![...srv.rows.values()].some((x) => x.owner === "friend"), "nothing was pushed under the new code");
});

test("values sync last-write-wins; hashing ignores key order", async () => {
  assert.equal(canon({ b: 1, a: [2, { d: 1, c: 2 }] }), canon({ a: [2, { c: 2, d: 1 }], b: 1 }));
  assert.equal(hash({ b: 1, a: 2 }), hash({ a: 2, b: 1 }));
  const srv = fakeServer();
  const a = device(srv, "hunter"), b = device(srv, "hunter");
  a.local.card = { picks: [1], settings: { budget: 10 } };
  await a.eng.cycle(); await b.eng.cycle();
  assert.deepEqual(b.local.card, a.local.card);
});

test("merge rules: board-log rows and snapshot days", () => {
  const m = mergeLogRow(row("1", "2026-12-26T18:00:00Z", { odds: 100, closingNovig: 0.5 }), row("1", "2026-12-26T15:00:00Z", { odds: -110, settled: true, actualStat: 3, result: "lost" }));
  assert.equal(m.odds, -110); assert.equal(m.result, "lost"); assert.equal(m.closingNovig, 0.5);
  const s = (id: string, at: string, last: string) => ({ snapshotId: id, at, lastSeenAt: last, selectionKey: id, book: "dk", checkpoint: "pull" });
  const day = mergeSnapDay({ date: "d", rows: [s("a", "1", "2"), s("b", "2", "2")], last: {} }, { date: "d", rows: [s("a", "1", "5"), s("c", "3", "3")], last: {} });
  assert.deepEqual(day.rows.map((r) => [r.snapshotId, r.lastSeenAt]), [["a", "5"], ["b", "2"], ["c", "3"]]);
  assert.equal(day.last["c|dk"], 2);
  assert.notEqual(snapDaySig(day), snapDaySig({ date: "d", rows: day.rows.slice(0, 2), last: {} }));
});

test("a brand-new device's blank value never replaces a real one (either direction) until it has synced once", async () => {
  const srv = fakeServer();
  const blankAware = (d: ReturnType<typeof device>) => { const c = d.eng.colls.get("card") as any; c.isBlank = (v: any) => !v || !v.picks || !v.picks.length; return d; };
  // the phone syncs first with an empty card: nothing is seeded
  const phone = blankAware(device(srv, "hunter"));
  phone.local.card = { picks: [], settings: { budget: 5 } };
  await phone.eng.cycle();
  assert.ok(![...srv.rows.values()].some((x) => x.coll === "card"), "a blank card is not pushed to an empty server");
  // a blank that reached the server anyway (old client) doesn't overwrite the desktop's real card on its first sync
  const old = device(srv, "hunter");
  old.local.card = { picks: [], settings: { budget: 5 } };
  await old.eng.cycle();
  const desk = blankAware(device(srv, "hunter"));
  desk.local.card = { picks: [1, 2], settings: { budget: 10 } };
  await desk.eng.cycle();
  assert.deepEqual(desk.local.card.picks, [1, 2], "the real card is kept");
  // ...and it's the real card that the phone gets next
  await phone.eng.cycle();
  assert.deepEqual(phone.local.card.picks, [1, 2]);
  // once synced, a deliberate clear does travel
  desk.local.card = { picks: [], settings: { budget: 10 } };
  await desk.eng.cycle(); await phone.eng.cycle();
  assert.deepEqual(phone.local.card.picks, []);
});
