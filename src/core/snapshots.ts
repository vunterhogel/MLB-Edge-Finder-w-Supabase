/* Prediction snapshots (2026-12-01, phase 0 of the joint plan; schema in MODEL_GOVERNANCE.md).

   The board log keeps exactly what it always kept: the first time each (date, game, player, market, line, side) was
   seen, frozen, settled once. It can't say what happened after that first sighting. This separate, append-only store
   records every later observation of a selection's forecast and price, so the plan's checkpoints become measurable:
   first pull, pregame updates, manual refreshes and the price a bet was actually tracked at.

   Storage: its own IndexedDB database per sport (`${prefix}_snapshots_db`), one record per slate date
   ("day:YYYY-MM-DD" -> { date, rows, last }), so a pull rewrites only today's record. Records older than
   SNAPSHOT_RETENTION_DAYS are dropped.

   A pull writes a row for a selection only when something about it changed since the last row for that selection
   at that book (odds, either reference, either model probability, projection, model version, policy). When nothing
   changed, that last row's lastSeenAt moves forward instead, so the last pregame time each quote was still observed
   is known (a closing-price proxy is then labeled by how close lastSeenAt was to the start: see
   closingQuality). A bet tracked from the board always writes a "bet" row with the exact forecast and price.

   Rows are never back-filled: history before 2026-12-01 has first pulls only (the board log). */
import { outcomeKey, selectionKey } from "./provenance";

export const SNAPSHOT_RETENTION_DAYS = 180;

const r4 = (x) => (x == null || x === "" || !Number.isFinite(Number(x)) ? null : +Number(x).toFixed(4));
const r2 = (x) => (x == null || x === "" || !Number.isFinite(Number(x)) ? null : +Number(x).toFixed(2));

// one snapshot row from an annotated board entry (core/provenance annotateEntry)
export function snapshotRow(sportId, e, { at, date, checkpoint, betKey = null }) {
  const book = e.book || null;
  const sel = selectionKey(sportId, e);
  const gameMs = e.gameTimeIso ? Date.parse(e.gameTimeIso) : NaN;
  return {
    snapshotId: `${at}|${sel}|${book || ""}${betKey ? `|bet:${betKey}` : ""}`,
    checkpoint, at, lastSeenAt: at, date,
    outcomeKey: outcomeKey(sportId, e), selectionKey: sel,
    gamePk: String(e.gamePk), playerId: e.playerId != null ? String(e.playerId) : "", name: e.name || "", type: e.type, line: e.line != null ? String(e.line) : "", side: e.side,
    gameTimeIso: e.gameTimeIso || null,
    minsToStart: Number.isFinite(gameMs) ? Math.round((gameMs - Date.parse(at)) / 60000) : null,
    book, quoteAt: e.quoteAt || null, odds: e.odds != null ? Number(e.odds) : null,
    novig: r4(e.novig), fairP: r4(e.fairP), fairBooks: e.fairBooks != null ? e.fairBooks : null,
    rawModelP: r4(e.rawModelP), calibratedP: r4(e.modelP), proj: r2(e.proj),
    modelVersion: e.modelVersion || null, policy: e.policy || null, refSource: e.refSource || null, effW: e.effW != null ? e.effW : null,
    validation: e.validation || null, shadowP: r4(e.shadowP), shadowLabel: e.shadowLabel || null, cond: e.cond || null,
    live: !!(e.calc && (e.calc.live || /live/i.test(String(e.calc.dist || "")))),
    tag: e.calc && e.calc.logTag ? String(e.calc.logTag) : null,
    betKey,
  };
}

// the fields that make an observation "new information"
const SIGNATURE = ["odds", "novig", "fairP", "fairBooks", "rawModelP", "calibratedP", "proj", "modelVersion", "policy", "shadowP"];
export const sameObservation = (a, b) => !!a && !!b && SIGNATURE.every((k) => (a[k] ?? null) === (b[k] ?? null));
const lastKey = (row) => `${row.selectionKey}|${row.book || ""}`;

/* Merge one pull's rows into a day record. Pure: returns { record, added, confirmed }.
   record = { date, rows: [...], last: { "selectionKey|book": index into rows } } */
export function mergePull(record, rows) {
  const rec = { date: record.date, rows: record.rows.slice(), last: { ...record.last } };
  let added = 0, confirmed = 0;
  for (const row of rows) {
    const k = lastKey(row), i = rec.last[k];
    const prev = i != null ? rec.rows[i] : null;
    if (prev && sameObservation(prev, row)) {
      if (row.at > prev.lastSeenAt) rec.rows[i] = { ...prev, lastSeenAt: row.at };
      confirmed++;
      continue;
    }
    rec.rows.push({ ...row, checkpoint: prev ? "update" : "first" });
    rec.last[k] = rec.rows.length - 1;
    added++;
  }
  return { record: rec, added, confirmed };
}

/* How much a stored price can say about the close: the last time it was still observed relative to the start.
   "close"          observed within 5 minutes of the start
   "proxy-15m"      within 15 minutes
   "proxy-60m"      within an hour
   "last-observed"  earlier than that (not a closing price)
   null             start time unknown or observed after the start */
export function closingQuality(lastSeenAt, gameTimeIso) {
  const t = Date.parse(gameTimeIso || ""), s = Date.parse(lastSeenAt || "");
  if (!Number.isFinite(t) || !Number.isFinite(s) || s > t) return null;
  const m = (t - s) / 60000;
  return m <= 5 ? "close" : m <= 15 ? "proxy-15m" : m <= 60 ? "proxy-60m" : "last-observed";
}

export const SNAPSHOT_CSV_HEADERS = ["snapshotId", "checkpoint", "at", "lastSeenAt", "closingQuality", "date", "outcomeKey", "selectionKey", "gamePk", "playerId", "name", "type", "line", "side", "gameTimeIso", "minsToStart", "book", "quoteAt", "odds", "novig", "fairP", "fairBooks", "rawModelP", "calibratedP", "proj", "modelVersion", "policy", "refSource", "effW", "validation", "shadowP", "shadowLabel", "cond", "live", "tag", "betKey"];

export function createSnapshotStore(prefix) {
  const DB = `${prefix}_snapshots_db`, STORE = "days";
  const hasIdb = typeof indexedDB !== "undefined";
  const open = () => new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => { req.result.createObjectStore(STORE); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  async function tx(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest | void) {
    const db = await open();
    try {
      return await new Promise<any>((resolve, reject) => {
        const t = db.transaction(STORE, mode); const req = fn(t.objectStore(STORE));
        let result: any;
        if (req) req.onsuccess = () => { result = req.result; };
        t.oncomplete = () => resolve(result);
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error || new Error("IndexedDB transaction aborted"));
      });
    } finally { db.close(); }
  }
  let lastError: string | null = null;
  // told after every write (sync, 2026-12-26)
  const listeners = new Set<(date: string) => void>();
  const changed = (date: string) => { for (const fn of listeners) { try { fn(date); } catch { /* never blocks a save */ } } };
  let queue: Promise<unknown> = Promise.resolve(); // writes run one at a time, so two pulls never race on a day record
  const enqueue = (fn) => { const p = queue.then(fn, fn); queue = p.catch(() => {}); return p; };
  const dayKey = (date) => `day:${date}`;
  const emptyDay = (date) => ({ date, rows: [], last: {} });

  async function prune() {
    const keys = (await tx("readonly", (s) => s.getAllKeys())) || [];
    const cutoff = new Date(Date.now() - SNAPSHOT_RETENTION_DAYS * 86400000).toISOString().slice(0, 10);
    for (const k of keys) if (String(k).slice(4) < cutoff) await tx("readwrite", (s) => { s.delete(k); });
  }
  // one pull's annotated entries -> stored observations. -> { added, confirmed } (never throws)
  function recordPull(sportId, entries, { date, at }) {
    if (!hasIdb || !entries || !entries.length) return Promise.resolve({ added: 0, confirmed: 0 });
    const rows = entries.filter((e) => e && e.modelP != null && e.odds != null).map((e) => snapshotRow(sportId, e, { at, date, checkpoint: "pull" }));
    return enqueue(async () => {
      try {
        const cur = (await tx("readonly", (s) => s.get(dayKey(date)))) || emptyDay(date);
        const { record, added, confirmed } = mergePull(cur, rows);
        if (added || confirmed) { await tx("readwrite", (s) => { s.put(record, dayKey(date)); }); changed(date); }
        if (Math.random() < 0.05) await prune();
        lastError = null;
        return { added, confirmed };
      } catch (err) { lastError = `Snapshot save failed: ${err instanceof Error ? err.message : String(err)}`; return { added: 0, confirmed: 0 }; }
    });
  }
  // the exact forecast and price a bet was tracked at (always written)
  function recordBet(sportId, e, betKey, { date, at }) {
    if (!hasIdb || !e) return Promise.resolve(false);
    const row = snapshotRow(sportId, e, { at, date, checkpoint: "bet", betKey });
    return enqueue(async () => {
      try {
        const cur = (await tx("readonly", (s) => s.get(dayKey(date)))) || emptyDay(date);
        await tx("readwrite", (s) => { s.put({ ...cur, rows: [...cur.rows, row] }, dayKey(date)); });
        changed(date);
        return true;
      } catch (err) { lastError = `Snapshot save failed: ${err instanceof Error ? err.message : String(err)}`; return false; }
    });
  }
  async function loadAll() {
    if (!hasIdb) return [];
    const recs = (await tx("readonly", (s) => s.getAll())) || [];
    return recs.sort((a, b) => String(a.date).localeCompare(String(b.date))).flatMap((r) => r.rows || []);
  }
  async function count() { return (await loadAll()).length; }
  async function clear() { if (hasIdb) await tx("readwrite", (s) => { s.clear(); }); }
  async function csv() {
    const rows = await loadAll();
    const esc = (v) => { if (v == null) return ""; const s = String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const out = [SNAPSHOT_CSV_HEADERS.join(",")];
    for (const r of rows) {
      const withQ = { ...r, closingQuality: r.checkpoint === "bet" ? null : closingQuality(r.lastSeenAt, r.gameTimeIso) };
      out.push(SNAPSHOT_CSV_HEADERS.map((h) => esc(typeof withQ[h] === "boolean" ? (withQ[h] ? "true" : "false") : withQ[h])).join(","));
    }
    return { text: out.join("\n"), rows: rows.length };
  }
  /* ---- sync (core/sync.ts): whole day records ---- */
  async function days(): Promise<Record<string, any>> {
    if (!hasIdb) return {};
    const recs = (await tx("readonly", (s) => s.getAll())) || [];
    return Object.fromEntries(recs.filter((r) => r && r.date).map((r) => [r.date, r]));
  }
  async function getDay(date: string) { return hasIdb ? (await tx("readonly", (s) => s.get(dayKey(date)))) || undefined : undefined; }
  // merge remote day records in, one at a time behind any pull being recorded
  function mergeDays(remotes: Record<string, any>, merge: (have: any, incoming: any) => any) {
    if (!hasIdb) return Promise.resolve();
    return enqueue(async () => {
      for (const [date, rec] of Object.entries(remotes)) {
        const cur = (await tx("readonly", (s) => s.get(dayKey(date)))) || undefined;
        await tx("readwrite", (s) => { s.put(merge(cur, rec), dayKey(date)); });
      }
    });
  }
  const onChange = (fn: (date: string) => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
  return { recordPull, recordBet, loadAll, count, clear, csv, getError: () => lastError, days, getDay, mergeDays, onChange };
}
