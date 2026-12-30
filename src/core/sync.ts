/* Sync: each access code's own data, the same on every device (2026-12-26).

   Everything still lives in the browser first (localStorage, IndexedDB), so the app works offline and nothing about
   how pages read their data changes. This engine keeps a copy per access code on the server (edge function ef-sync,
   table ef_sync) and brings each device up to date:

     items   lists merged item by item: each tracked bet, each parlay (a deletion travels as a tombstone)
     value   one stored value, last write wins: book overrides, the optimizer's card, board presets
     days    big append-mostly logs, one gzipped chunk per day: board logs, snapshots. A chunk is written only if nobody
             changed it since this device last read it (base_rev); otherwise the device pulls, merges and tries again.

   A cycle pulls first (everything after the last rev this device saw), then pushes what changed here. The engine
   remembers, per item and per day, what the server last had (a hash, a signature), so it only sends real changes and
   can tell a local deletion from an item it never had. The code is the identity: if this device's code changes to a
   different person's, sync pauses instead of mixing two people's data (see switchOwner). */

export type Json = any;

export interface ItemsColl { kind: "items"; name: string; read(): Record<string, Json>; apply(upserts: Record<string, Json>, deletes: string[]): void; clear?(): void | Promise<void> }
/** isBlank: an untouched default (no overrides set, an empty card). Until this device has synced the value once, a
    blank never replaces a real value in either direction: a brand-new device can't push its defaults over the server's
    real value, and a blank already on the server (pushed by such a device) can't overwrite real values here (2026-12-30). */
export interface ValueColl { kind: "value"; name: string; read(): Json | undefined; apply(v: Json): void; isBlank?(v: Json): boolean; clear?(): void | Promise<void> }
export interface DaysColl {
  kind: "days"; name: string;
  /** dayId -> signature of what this device has for that day */
  sigs(): Promise<Record<string, string>>;
  read(id: string): Promise<Json | undefined>;
  /** the signature of a day's data, computed the same way sigs() does */
  sigOf(data: Json): string;
  /** merge remote days into local storage */
  merge(remotes: Record<string, Json>): Promise<void>;
  clear?(): void | Promise<void>;
}
export type Coll = ItemsColl | ValueColl | DaysColl;

export interface SyncState {
  owner: string | null;
  cursor: number;
  items: Record<string, Record<string, string>>;
  values: Record<string, string>;
  days: Record<string, Record<string, { rev: number | null; sig: string }>>;
}
export const emptyState = (owner: string | null = null): SyncState => ({ owner, cursor: 0, items: {}, values: {}, days: {} });

export interface Transport { (body: Json): Promise<Json> }   // throws SyncError
export class SyncError extends Error { constructor(msg: string, public status = 0) { super(msg); } }

/* ---------- hashing ---------- */
// canonical JSON (sorted keys), so the server's jsonb key order never looks like a change
export function canon(v: Json): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v) ?? "null";
  if (Array.isArray(v)) return `[${v.map(canon).join(",")}]`;
  return `{${Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(",")}}`;
}
export function hash(v: Json): string {
  const s = canon(v);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return `${(h >>> 0).toString(36)}.${s.length}`;
}

/* ---------- gzip ---------- */
export async function gzipBase64(text: string): Promise<string> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
  const buf = new Uint8Array(await new Response(stream).arrayBuffer());
  let bin = "";
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(bin);
}
export async function gunzipBase64(b64: string): Promise<string> {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).text();
}

/* ---------- the engine ---------- */
const PUSH_BYTES = 1_500_000, PUSH_ROWS = 400, GET_KEYS = 40;

export interface CycleResult { owner: string; pulled: number; pushed: number; conflicts: number }

export class SyncEngine {
  colls = new Map<string, Coll>();
  dirtyDays = new Set<string>();
  constructor(public transport: Transport, public loadState: () => SyncState | null, public saveState: (s: SyncState) => void) {}
  register(c: Coll) { this.colls.set(c.name, c); this.dirtyDays.add(c.name); }
  markDirty(name: string) { if (this.colls.get(name)?.kind === "days") this.dirtyDays.add(name); }

  /** one pull + push. `owner` is learned from the server; a change of owner returns { switched } without touching data */
  async cycle({ push = true }: { push?: boolean } = {}): Promise<CycleResult | { switched: { from: string; to: string } }> {
    let st = this.loadState() || emptyState();
    // pull
    let pulled = 0;
    const needDays: { coll: string; id: string; rev: number }[] = [];
    const ups: Record<string, Record<string, Json>> = {}, dels: Record<string, string[]> = {};
    for (let guard = 0; guard < 500; guard++) {
      const res = await this.transport({ op: "pull", since: st.cursor, limit: 500 });
      if (st.owner == null) st.owner = res.owner;
      else if (res.owner !== st.owner) return { switched: { from: st.owner, to: res.owner } };
      for (const r of res.rows || []) {
        st.cursor = Math.max(st.cursor, Number(r.rev));
        const c = this.colls.get(r.coll);
        if (!c) continue;
        if (c.kind === "items") {
          const seen = (st.items[c.name] ||= {});
          if (r.deleted) { (dels[c.name] ||= []).push(r.id); delete seen[r.id]; pulled++; continue; }
          const h = hash(r.data);
          if (seen[r.id] === h) continue;   // our own push coming back
          (ups[c.name] ||= {})[r.id] = r.data; seen[r.id] = h; pulled++;
        } else if (c.kind === "value") {
          const h = hash(r.data);
          if (st.values[c.name] === h) continue;
          // first sync of this value here: a blank on the server doesn't replace a real local value (pushed next)
          if (st.values[c.name] === undefined && c.isBlank && c.isBlank(r.data)) { const mine = c.read(); if (mine !== undefined && !c.isBlank(mine)) continue; }
          c.apply(r.data); st.values[c.name] = h; pulled++;
        } else {
          const have = (st.days[c.name] ||= {})[r.id];
          if (have && have.rev === Number(r.rev)) continue;
          needDays.push({ coll: c.name, id: r.id, rev: Number(r.rev) });
        }
      }
      if (!res.more) break;
    }
    for (const [name, u] of Object.entries(ups)) (this.colls.get(name) as ItemsColl).apply(u, dels[name] || []);
    for (const [name, d] of Object.entries(dels)) if (!ups[name]) (this.colls.get(name) as ItemsColl).apply({}, d);
    // day chunks: fetch, merge in, and remember what the server had (its signature), so a merge that added local rows
    // is pushed back
    let queue = needDays.map((x) => ({ coll: x.coll, id: x.id }));
    while (queue.length) {
      const batch = queue.slice(0, GET_KEYS); queue = queue.slice(GET_KEYS);
      const res = await this.transport({ op: "get", keys: batch });
      if (res.rest && res.rest.length) queue = [...res.rest, ...queue];
      const byColl: Record<string, Record<string, Json>> = {};
      for (const r of res.rows || []) {
        const c = this.colls.get(r.coll) as DaysColl | undefined;
        if (!c || !r.gz) continue;
        const data = JSON.parse(await gunzipBase64(r.gz));
        (byColl[r.coll] ||= {})[r.id] = data;
        (st.days[r.coll] ||= {})[r.id] = { rev: Number(r.rev), sig: c.sigOf(data) };
        pulled++;
      }
      for (const [name, remotes] of Object.entries(byColl)) { await (this.colls.get(name) as DaysColl).merge(remotes); this.dirtyDays.add(name); }
      if (!res.rows || !res.rows.length) break;
    }
    this.saveState(st);
    if (!push) return { owner: st.owner!, pulled, pushed: 0, conflicts: 0 };

    // push
    // each row carries what to remember once the server accepts it (_done; never sent)
    const rows: Json[] = [];
    for (const c of this.colls.values()) {
      if (c.kind === "items") {
        const cur = c.read(), seen = (st.items[c.name] ||= {});
        for (const [id, item] of Object.entries(cur)) {
          const h = hash(item);
          if (seen[id] !== h) rows.push({ coll: c.name, id, data: item, _done: () => { seen[id] = h; } });
        }
        for (const id of Object.keys(seen)) if (!(id in cur)) rows.push({ coll: c.name, id, deleted: true, _done: () => { delete seen[id]; } });
      } else if (c.kind === "value") {
        const v = c.read();
        if (v === undefined) continue;
        if (st.values[c.name] === undefined && c.isBlank && c.isBlank(v)) continue;   // never seed the server with a blank
        const h = hash(v);
        if (st.values[c.name] !== h) rows.push({ coll: c.name, id: "v", data: v, _done: () => { st.values[c.name] = h; } });
      } else if (this.dirtyDays.has(c.name)) {
        const sigs = await c.sigs(), seen = (st.days[c.name] ||= {});
        for (const [id, sig] of Object.entries(sigs)) {
          if (seen[id] && seen[id].sig === sig) continue;
          const data = await c.read(id);
          if (data === undefined) continue;
          rows.push({ coll: c.name, id, gz: await gzipBase64(JSON.stringify(data)), base_rev: seen[id] ? seen[id].rev : null, _done: (rev: number) => { seen[id] = { rev, sig }; } });
        }
      }
    }
    let pushed = 0, conflicts = 0;
    const byKey = new Map(rows.map((r, i) => [`${r.coll}\u0000${r.id}`, i]));
    for (let i = 0; i < rows.length;) {
      const batch: Json[] = [];
      let bytes = 0;
      while (i < rows.length && batch.length < PUSH_ROWS) {
        const n = rows[i].gz ? rows[i].gz.length : canon(rows[i].data ?? null).length;
        if (batch.length && bytes + n > PUSH_BYTES) break;
        batch.push(rows[i]); bytes += n; i++;
      }
      const res = await this.transport({ op: "push", rows: batch.map(({ _done, ...r }) => r) });
      if (res.owner !== st.owner) return { switched: { from: st.owner!, to: res.owner } };
      for (const a of res.accepted || []) {
        const idx = byKey.get(`${a.coll}\u0000${a.id}`);
        if (idx == null) continue;
        rows[idx]._done(Number(a.rev));
        pushed++;
      }
      conflicts += (res.conflicts || []).length;
    }
    // a day whose push conflicted stays dirty: the next cycle pulls the newer chunk, merges and pushes again
    if (!conflicts) this.dirtyDays.clear();
    this.saveState(st);
    return { owner: st.owner!, pulled, pushed, conflicts };
  }
}
