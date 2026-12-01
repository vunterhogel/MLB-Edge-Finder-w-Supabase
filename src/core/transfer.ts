/* Move all of this browser's Edge Finder data to another site address or device (2026-12-01).

   Everything the app keeps lives in the browser, separately for each site address: tracked bets and parlays,
   settings, the optimizer card (localStorage) and the board logs and snapshots (IndexedDB). "Download all
   data" puts all of it in one file; "Restore all data" on the new address merges it in, then reloads.

   Merging never deletes anything already on the new address:
     - a board log keeps every row from both sides (by logId; the incoming copy wins a tie, since it may be settled)
     - snapshot days keep every observation from both sides (by snapshotId), in time order
     - a list stored in localStorage (bets, parlays...) keeps every item from both sides (by id / key)
     - any other setting already present on the new address is kept as it is */

export const TRANSFER_APP = "edge-finder-all-data";
type Json = unknown;
interface DbDump { name: string; version: number; stores: { name: string; entries: [IDBValidKey, Json][] }[] }
export interface AllData { app: string; v: 1; exported: string; origin: string; local: Record<string, string>; dbs: DbDump[] }

// the app's IndexedDB databases: each sport's board log and snapshot store
const isAppDb = (name: string) => /_(boardlog|snapshots)_db$/.test(name);
// per-browser keys that must not travel
const SKIP_LOCAL = new Set(["ef_access_code_v1"]);

function openDb(name: string, version?: number, stores: string[] = []): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = version ? indexedDB.open(name, version) : indexedDB.open(name);
    req.onupgradeneeded = () => { for (const s of stores) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
// open a database only if it already exists (never creates an empty one the app would then trip over)
function openExisting(name: string): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    const req = indexedDB.open(name);
    req.onupgradeneeded = (ev) => { if ((ev as IDBVersionChangeEvent).oldVersion === 0) req.transaction?.abort(); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
    req.onblocked = () => resolve(null);
  });
}
function reqP<T>(r: IDBRequest<T>): Promise<T> { return new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }

async function appDbNames(): Promise<string[]> {
  const known: string[] = [];
  try { for (const d of await indexedDB.databases()) if (d.name && isAppDb(d.name)) known.push(d.name); } catch { /* older browsers */ }
  // fall back to the names every sport uses
  for (const p of ["mlbef", "nfief", "nbaef", "nhlef"]) for (const k of ["boardlog", "snapshots"]) known.push(`${p}_${k}_db`);
  return [...new Set(known)];
}

export async function exportAll(): Promise<AllData> {
  const local: Record<string, string> = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && !SKIP_LOCAL.has(k)) local[k] = localStorage.getItem(k) ?? "";
  }
  const dbs: DbDump[] = [];
  for (const name of await appDbNames()) {
    const db = await openExisting(name);
    if (!db) continue;
    try {
      if (!db.objectStoreNames.length) continue;
      const stores: DbDump["stores"] = [];
      for (const s of Array.from(db.objectStoreNames)) {
        const tx = db.transaction(s, "readonly"), os = tx.objectStore(s);
        const [keys, vals] = await Promise.all([reqP(os.getAllKeys()), reqP(os.getAll())]);
        stores.push({ name: s, entries: keys.map((k, i) => [k, vals[i]]) });
      }
      dbs.push({ name, version: db.version, stores });
    } finally { db.close(); }
  }
  return { app: TRANSFER_APP, v: 1, exported: new Date().toISOString(), origin: location.origin, local, dbs };
}

/* ---------- merging (pure, tested) ---------- */
const idOf = (x: Json) => {
  if (!x || typeof x !== "object") return null;
  const o = x as Record<string, unknown>;
  const v = o.logId ?? o.snapshotId ?? o.id ?? o.key;
  return v == null ? null : String(v);
};
/** union of two lists by id; the incoming copy replaces an existing one with the same id */
export function mergeLists(have: Json[], incoming: Json[]): Json[] {
  const out = have.slice();
  const at = new Map<string, number>();
  out.forEach((x, i) => { const k = idOf(x); if (k != null) at.set(k, i); });
  for (const x of incoming) {
    const k = idOf(x);
    if (k != null && at.has(k)) out[at.get(k)!] = x;
    else if (k != null || !out.some((y) => JSON.stringify(y) === JSON.stringify(x))) { out.push(x); if (k != null) at.set(k, out.length - 1); }
  }
  return out;
}
/** a localStorage value: lists merge, anything else already present is kept */
export function mergeLocal(have: string | null, incoming: string): string {
  if (have == null) return incoming;
  try {
    const a = JSON.parse(have), b = JSON.parse(incoming);
    if (Array.isArray(a) && Array.isArray(b)) return JSON.stringify(mergeLists(a, b));
  } catch { /* not JSON */ }
  return have;
}
interface DayRec { date: string; rows: Record<string, unknown>[]; last: Record<string, number> }
/** a snapshot day: every observation from both, in time order, with the "last row per selection" index rebuilt */
export function mergeSnapshotDay(have: DayRec | undefined, incoming: DayRec): DayRec {
  const rows = mergeLists(have ? have.rows : [], incoming.rows) as Record<string, unknown>[];
  rows.sort((x, y) => String(x.at).localeCompare(String(y.at)));
  const last: Record<string, number> = {};
  rows.forEach((r, i) => { if (r.checkpoint !== "bet") last[`${r.selectionKey}|${r.book || ""}`] = i; });
  return { date: incoming.date, rows, last };
}

export async function importAll(data: AllData): Promise<{ keys: number; dbRows: number }> {
  if (!data || data.app !== TRANSFER_APP) throw new Error("This isn't an Edge Finder all-data file.");
  let keys = 0, dbRows = 0;
  for (const [k, v] of Object.entries(data.local || {})) {
    if (SKIP_LOCAL.has(k)) continue;
    const next = mergeLocal(localStorage.getItem(k), v);
    if (next !== localStorage.getItem(k)) { localStorage.setItem(k, next); keys++; }
  }
  for (const d of data.dbs || []) {
    if (!isAppDb(d.name)) continue;
    const storeNames = d.stores.map((s) => s.name);
    // a fresh address may not have this database yet: create it at the same version the app opens it with
    let db: IDBDatabase;
    try { db = await openDb(d.name, d.version, storeNames); } catch { db = await openDb(d.name); }
    if (storeNames.some((s) => !db.objectStoreNames.contains(s))) { db.close(); continue; }
    try {
      for (const s of d.stores) {
        const tx = db.transaction(s.name, "readwrite"), os = tx.objectStore(s.name);
        for (const [key, val] of s.entries) {
          const cur = await reqP(os.get(key));
          let next: Json = val;
          if (Array.isArray(val)) { next = mergeLists(Array.isArray(cur) ? cur : [], val); dbRows += val.length; }
          else if (val && typeof val === "object" && Array.isArray((val as DayRec).rows)) { next = mergeSnapshotDay(cur as DayRec | undefined, val as DayRec); dbRows += (val as DayRec).rows.length; }
          else if (cur !== undefined) continue;
          await reqP(os.put(next, key));
        }
        await new Promise((res, rej) => { tx.oncomplete = () => res(undefined); tx.onerror = () => rej(tx.error); });
      }
    } finally { db.close(); }
  }
  return { keys, dbRows };
}
