/* What syncs, and when (2026-12-26). The engine is core/sync.ts; the server is the ef-sync edge function.

   Synced per access code (each person's own):
     bets:<sport>        tracked bets, item by item (by key)
     parlays             tracked parlays (by id)
     overrides:<sport>   per-market book overrides
     optimizer-card      the Picks optimizer's card
     board-presets       saved Board filter presets
     boardlog:<sport>    board logs, one chunk per day
     snaps:<sport>       prediction snapshots, one chunk per day
   Kept on each device: theme, sidebar, filters, last page, caches, the odds pulls already applied, the access code.

   When: a minute after load and then every minute while the app is showing; a few seconds after a bet, parlay or
   card change; when the app comes back to the screen; and when it is hidden (to send the last changes). Day chunks
   (the big ones) go at most every 2 minutes unless the app is being hidden.

   Also here: the shared odds-pull settings (pause the automatic and/or manual pulls), which only an admin code
   (Hunter's) can change. */
import { useSyncExternalStore } from "react";
import { HUB_SPORTS } from "../hub/sports";
import { getBets, setBets, subscribeBets } from "./betStore";
import { getParlays, setParlays, subscribeParlays } from "../parlay/store";
import { getCard, replaceCard, subscribeCard } from "../optimizer/picks";
import { getAccessCode, SUPABASE_ANON_KEY, SUPABASE_URL } from "./odds";
import { SyncEngine, SyncError, canon, emptyState, type Coll, type SyncState } from "./sync";
import { logByDay, logDaySig, mergeLogDay, mergeSnapDay, snapDaySig } from "./syncMerge";

const URL_SYNC = `${SUPABASE_URL}/functions/v1/ef-sync`;
const LS_STATE = "ef_sync_state_v1";
const LS_PRESETS = "ef_board_presets_v1";

async function call(body: unknown) {
  const code = getAccessCode();
  if (!code) throw new SyncError("no access code", 401);
  let r: Response;
  try {
    r = await fetch(URL_SYNC, { method: "POST", headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}`, "content-type": "application/json", "x-ef-access": code }, body: JSON.stringify(body) });
  } catch { throw new SyncError("offline", 0); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new SyncError(j.message || j.error || `sync ${r.status}`, r.status);
  return j;
}

/* ---------- status, for Data and access and the sidebar ---------- */
export interface SyncStatus { owner: string | null; at: string | null; busy: boolean; error: string | null; switched: { from: string; to: string } | null; last: { pulled: number; pushed: number } | null }
let status: SyncStatus = { owner: null, at: null, busy: false, error: null, switched: null, last: null };
const subs = new Set<() => void>();
const setStatus = (p: Partial<SyncStatus>) => { status = { ...status, ...p }; subs.forEach((f) => f()); };
export const getSyncStatus = () => status;
export function useSyncStatus(): SyncStatus { return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => status); }

/* ---------- collections ---------- */
const readJson = (k: string) => { try { const v = localStorage.getItem(k); return v == null ? undefined : JSON.parse(v); } catch { return undefined; } };
const loadState = (): SyncState | null => readJson(LS_STATE) || null;
const saveState = (s: SyncState) => { try { localStorage.setItem(LS_STATE, JSON.stringify(s)); } catch { /* storage full: next cycle starts from the server again */ } };

export const engine = new SyncEngine(call, loadState, saveState);

// snapshot days changed since the last check, per sport ("all" = read every day: at start, and after a failed cycle).
// The engine treats days left out of sigs() as unchanged, so only these are re-read.
const snapDirty = new Map<string, Set<string> | "all">();
const markSnap = (id: string, date: string) => { const cur = snapDirty.get(id); if (cur !== "all") (cur || snapDirty.set(id, new Set()).get(id) as Set<string>).add(date); };

function collections(): Coll[] {
  const out: Coll[] = [];
  for (const { sport } of HUB_SPORTS) {
    const id = sport.id, st = sport.storage;
    out.push({
      kind: "items", name: `bets:${id}`,
      read: () => Object.fromEntries(getBets(sport).filter((b) => b && b.key != null).map((b) => [String(b.key), b])),
      apply: (ups, dels) => setBets(sport, (prev) => {
        const gone = new Set(dels), seen = new Set();
        const next = prev.filter((b) => !gone.has(String(b.key))).map((b) => { const k = String(b.key); if (ups[k]) { seen.add(k); return ups[k]; } return b; });
        for (const [k, b] of Object.entries(ups)) if (!seen.has(k)) next.push(b);
        return next;
      }),
      clear: () => setBets(sport, []),
    });
    out.push({ kind: "value", name: `overrides:${id}`, read: () => st.loadBookOverrides(), apply: (v) => st.saveBookOverrides(v), isBlank: (v) => canon(v ?? {}) === canon(st.defaultBookOverrides()) });
    out.push({
      kind: "days", name: `boardlog:${id}`,
      sigs: async () => { await st.boardLogReady; return Object.fromEntries(Object.entries(logByDay(st.loadBoardLog())).map(([d, rows]) => [d, logDaySig(rows)])); },
      read: async (day) => { await st.boardLogReady; const rows = st.loadBoardLog().filter((r) => String(r.date) === day); return rows.length ? rows : undefined; },
      sigOf: (rows) => logDaySig(rows || []),
      merge: async (remotes) => {
        await st.boardLogReady;
        const log = st.loadBoardLog(), byDay = logByDay(log);
        let changed = false;
        for (const [day, rows] of Object.entries(remotes)) {
          const merged = mergeLogDay(byDay[day] || [], rows as any[]);
          if (merged.length !== (byDay[day] || []).length || logDaySig(merged) !== logDaySig(byDay[day] || [])) { byDay[day] = merged; changed = true; }
        }
        if (changed) st.saveBoardLog(Object.keys(byDay).sort().flatMap((d) => byDay[d]));
      },
      clear: () => st.saveBoardLog([]),
    });
    out.push({
      kind: "days", name: `snaps:${id}`,
      sigs: async () => {
        const dirty = snapDirty.get(id) ?? "all";
        snapDirty.set(id, new Set());
        if (dirty === "all") return Object.fromEntries(Object.entries(await st.snapshots.days()).map(([d, rec]) => [d, snapDaySig(rec)]));
        const out: Record<string, string> = {};
        for (const d of dirty) { const rec = await st.snapshots.getDay(d); if (rec) out[d] = snapDaySig(rec); }
        return out;
      },
      read: (day) => st.snapshots.getDay(day),
      sigOf: (rec) => snapDaySig(rec),
      merge: async (remotes) => { await st.snapshots.mergeDays(remotes, mergeSnapDay); for (const d of Object.keys(remotes)) markSnap(id, d); },
      clear: () => st.snapshots.clear(),
    });
  }
  out.push({
    kind: "items", name: "parlays",
    read: () => Object.fromEntries(getParlays().filter((p) => p && p.id).map((p) => [String(p.id), p])),
    apply: (ups, dels) => setParlays((prev) => {
      const gone = new Set(dels), seen = new Set();
      const next = prev.filter((p) => !gone.has(String(p.id))).map((p) => { if (ups[p.id]) { seen.add(String(p.id)); return ups[p.id]; } return p; });
      for (const [k, p] of Object.entries(ups)) if (!seen.has(k)) next.push(p);
      return next;
    }),
    clear: () => setParlays([]),
  });
  out.push({ kind: "value", name: "optimizer-card", read: () => getCard(), apply: (v) => replaceCard(v), isBlank: (v) => !v || !Array.isArray(v.picks) || !v.picks.length, clear: () => replaceCard({ picks: [], settings: getCard().settings }) });
  out.push({ kind: "value", name: "board-presets", read: () => readJson(LS_PRESETS), isBlank: (v) => !v || (Array.isArray(v) ? !v.length : typeof v === "object" && !Object.keys(v).length), apply: (v) => { try { localStorage.setItem(LS_PRESETS, JSON.stringify(v)); } catch { /* storage full */ } } });
  return out;
}

/* ---------- scheduling ---------- */
let started = false, running: Promise<void> | null = null, again = false, timer: ReturnType<typeof setTimeout> | null = null;
let lastDays = 0;
const DAYS_EVERY = 2 * 60000;

async function runOnce(reason: string) {
  if (!getAccessCode()) { setStatus({ error: null, owner: null }); return; }
  if (status.switched) return;   // paused until the person decides (Data and access)
  // the big day chunks wait their turn unless the app is being hidden
  const daysDue = reason === "hidden" || reason === "manual" || Date.now() - lastDays > DAYS_EVERY;
  const keepDirty = daysDue ? null : new Set(engine.dirtyDays);
  if (!daysDue) engine.dirtyDays.clear();
  setStatus({ busy: true });
  try {
    const res = await engine.cycle();
    if ("switched" in res) { setStatus({ switched: res.switched, busy: false }); return; }
    if (daysDue) lastDays = Date.now();
    setStatus({ owner: res.owner, at: new Date().toISOString(), error: null, busy: false, last: { pulled: res.pulled, pushed: res.pushed } });
  } catch (e) {
    // anything this cycle meant to send is sent next time
    for (const { sport } of HUB_SPORTS) { snapDirty.set(sport.id, "all"); engine.markDirty(`snaps:${sport.id}`); engine.markDirty(`boardlog:${sport.id}`); }
    const err = e as SyncError;
    setStatus({ busy: false, error: err.status === 401 ? "Your access code isn't valid for syncing." : err.status === 0 ? "Offline. Changes stay on this device and sync when you're back." : `Sync failed: ${err.message}` });
  } finally {
    if (keepDirty) for (const n of keepDirty) engine.dirtyDays.add(n);
  }
}
export function syncNow(reason = "manual"): Promise<void> {
  if (running) { again = true; return running; }
  running = (async () => {
    try { await runOnce(reason); while (again) { again = false; await runOnce(reason); } }
    finally { running = null; }
  })();
  return running;
}
const soon = (ms = 4000) => { if (timer) clearTimeout(timer); timer = setTimeout(() => { timer = null; void syncNow("change"); }, ms); };

export function startSync() {
  if (started || typeof window === "undefined") return;
  started = true;
  for (const c of collections()) engine.register(c);
  for (const { sport } of HUB_SPORTS) {
    subscribeBets(sport, () => soon());
    sport.storage.onBoardLogChange(() => engine.markDirty(`boardlog:${sport.id}`));
    sport.storage.snapshots.onChange((date) => { markSnap(sport.id, date); engine.markDirty(`snaps:${sport.id}`); });
  }
  subscribeParlays(() => soon());
  subscribeCard(() => soon());
  setTimeout(() => void syncNow("start"), 1500);
  setInterval(() => { if (document.visibilityState !== "hidden") void syncNow("tick"); }, 60000);
  document.addEventListener("visibilitychange", () => void syncNow(document.visibilityState === "hidden" ? "hidden" : "visible"));
}

/** this device was syncing as one person and the code now belongs to another: replace this device's synced data
    with the new person's (keep = false), or carry it over into the new person's (keep = true) */
export async function switchOwner(keep: boolean) {
  const to = status.switched && status.switched.to;
  if (!to) return;
  if (!keep) for (const c of engine.colls.values()) if (c.clear) await c.clear();
  saveState(emptyState(null));
  for (const c of engine.colls.values()) if (c.kind === "days") engine.dirtyDays.add(c.name);
  setStatus({ switched: null, owner: null });
  await syncNow("manual");
}

/* ---------- shared odds-pull settings ---------- */
export interface PullSettings { admin: boolean; autoPausedUntil: string | null; manualPausedUntil: string | null }
export async function getPullSettings(): Promise<PullSettings> { const j = await call({ op: "settings-get" }); return { admin: !!j.admin, autoPausedUntil: j.autoPausedUntil || null, manualPausedUntil: j.manualPausedUntil || null }; }
export async function setPullSettings(p: Partial<Pick<PullSettings, "autoPausedUntil" | "manualPausedUntil">>): Promise<PullSettings> {
  const j = await call({ op: "settings-set", ...p });
  return { admin: !!j.admin, autoPausedUntil: j.autoPausedUntil || null, manualPausedUntil: j.manualPausedUntil || null };
}
/** midnight Eastern on the 1st of next month (when the Odds API plan resets) */
export function nextMonthStartET(now = new Date()): string {
  const et = new Date(now.toLocaleString("en-US", { timeZone: "America/New_York" }));
  const y = et.getMonth() === 11 ? et.getFullYear() + 1 : et.getFullYear(), m = (et.getMonth() + 1) % 12;
  // 05:00 UTC is midnight EST; the plan resets in winter or summer alike, so use the zone's offset that day
  const probe = new Date(Date.UTC(y, m, 1, 5));
  const off = new Date(probe.toLocaleString("en-US", { timeZone: "America/New_York" })).getHours();   // 0 in EST, 1 in EDT
  return new Date(Date.UTC(y, m, 1, 5 - off)).toISOString();
}
