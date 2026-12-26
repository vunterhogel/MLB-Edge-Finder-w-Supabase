/* How two devices' copies of a day are merged (sync, 2026-12-26). Pure, so tests cover them.

   Board log rows (by logId): the board log keeps the FIRST time a selection was seen, so the earlier loggedAt row is
   the one kept; whatever the other copy learned later (settlement, closing price, a start time filled in afterwards)
   is added to it.
   Snapshot rows (by snapshotId): the same observation seen longer on one device has the later lastSeenAt; that copy
   is kept. The day's "last row per selection" index is rebuilt. */

type Row = Record<string, any>;

const LATER_FIELDS = ["settled", "actualStat", "result", "closingNovig", "clv", "gameTimeIso"] as const;
export function mergeLogRow(a: Row, b: Row): Row {
  const [first, second] = String(a.loggedAt || "") <= String(b.loggedAt || "") ? [a, b] : [b, a];
  const out = { ...first };
  // settlement travels together, from whichever copy is settled
  if (!first.settled && second.settled) { out.settled = true; out.actualStat = second.actualStat; out.result = second.result; }
  for (const k of LATER_FIELDS) if ((out[k] == null || out[k] === "") && second[k] != null && second[k] !== "") out[k] = second[k];
  return out;
}
/** one day's board-log rows from two devices -> merged rows (local order kept, new rows appended) */
export function mergeLogDay(local: Row[], remote: Row[]): Row[] {
  const out = local.slice(), at = new Map<string, number>();
  out.forEach((r, i) => { if (r && r.logId) at.set(r.logId, i); });
  for (const r of remote) {
    if (!r || !r.logId) continue;
    const i = at.get(r.logId);
    if (i == null) { at.set(r.logId, out.length); out.push(r); } else out[i] = mergeLogRow(out[i]!, r);
  }
  return out;
}
/** a board-log day's signature: changes when rows are added, settled, or get a close or start time */
export function logDaySig(rows: Row[]): string {
  let n = 0, settled = 0, close = 0, start = 0, last = "";
  for (const r of rows) { n++; if (r.settled) settled++; if (r.closingNovig != null) close++; if (r.gameTimeIso) start++; if (r.loggedAt > last) last = r.loggedAt; }
  return `${n}|${settled}|${close}|${start}|${last}`;
}
/** split a whole board log into days */
export function logByDay(log: Row[]): Record<string, Row[]> {
  const out: Record<string, Row[]> = {};
  for (const r of log) { const d = r && r.date ? String(r.date) : "unknown"; (out[d] ||= []).push(r); }
  return out;
}

export interface SnapDay { date: string; rows: Row[]; last: Record<string, number> }
export function mergeSnapDay(have: SnapDay | undefined, incoming: SnapDay): SnapDay {
  const byId = new Map<string, Row>();
  const put = (r: Row) => {
    const k = String(r.snapshotId ?? JSON.stringify(r));
    const cur = byId.get(k);
    if (!cur || String(r.lastSeenAt || "") > String(cur.lastSeenAt || "")) byId.set(k, r);
  };
  for (const r of have ? have.rows : []) put(r);
  for (const r of incoming.rows || []) put(r);
  const rows = [...byId.values()].sort((x, y) => String(x.at).localeCompare(String(y.at)));
  const last: Record<string, number> = {};
  rows.forEach((r, i) => { if (r.checkpoint !== "bet") last[`${r.selectionKey}|${r.book || ""}`] = i; });
  return { date: incoming.date || (have && have.date), rows, last };
}
export function snapDaySig(rec: SnapDay | undefined): string {
  if (!rec || !rec.rows) return "0|";
  let last = "";
  for (const r of rec.rows) if (String(r.lastSeenAt || "") > last) last = String(r.lastSeenAt || "");
  return `${rec.rows.length}|${last}`;
}
