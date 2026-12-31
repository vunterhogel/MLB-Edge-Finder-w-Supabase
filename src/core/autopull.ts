/* The automatic pre-game pulls, read back by the app (2026-12-01).

   The odds-collector edge function (supabase/functions/odds-collector) pulls every game twice on game day,
   about 3 hours and about 30 minutes before the start, and stores The Odds API's raw response (gzipped) in
   odds_pulls. A sport page that is open picks those up (SportApp: syncServerPulls) and prices them exactly as
   if it had pulled them itself: the board and the Picks optimizer get the new prices, and the snapshot store
   records them at the time they were captured, which is what gives the closing-line scoreboard its closes.
   No credits are spent in the app for these.

   2026-12-26: manual pulls are shared too. odds-proxy stores every manual whole-game pull (odds_manual_pulls, scope
   "board"), from any device and any access code, and this file lists them alongside the automatic ones. Their ids
   are negative here (-id) so they never collide with an automatic pull's id. */
import { SUPABASE_ANON_KEY, SUPABASE_URL } from "./odds";

export interface ServerPullMeta {
  id: number;
  sport: string;
  oddsEventId: string;
  kind: "open" | "close" | "manual";
  capturedAt: string;
  commence: string | null;
  home: string;
  away: string;
  credits: number | null;
}

const rest = (path: string) => fetch(`${SUPABASE_URL}/rest/v1/${path}`, { headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` } });

/** a local calendar day as a UTC range */
export function dayRange(date: string): [string, string] {
  const start = new Date(`${date}T00:00:00`);
  const end = new Date(start.getTime() + 86400000);
  return [start.toISOString(), end.toISOString()];
}

/** the automatic and shared manual pulls for one sport's games on a local date, oldest first (no payloads) */
export async function listServerPulls(sport: string, date: string): Promise<ServerPullMeta[]> {
  const [a, b] = dayRange(date);
  const day = `&commence_time=gte.${encodeURIComponent(a)}&commence_time=lt.${encodeURIComponent(b)}`;
  const q = `odds_pulls?select=id,sport,odds_event_id,kind,captured_at,commence_time,home_team,away_team,credits&sport=eq.${encodeURIComponent(sport)}${day}&order=captured_at.asc`;
  const qm = `odds_manual_pulls?select=id,odds_event_id,pulled_at,commence_time,home_team,away_team,credits&sport=eq.${encodeURIComponent(sport)}&scope=eq.board&payload_gz=not.is.null${day}&order=pulled_at.asc`;
  const [r, rm] = await Promise.all([rest(q), rest(qm).catch(() => null)]);
  if (!r.ok) throw new Error(`auto pulls ${r.status}`);
  const auto = ((await r.json()) as Record<string, unknown>[]).map((x) => ({
    id: Number(x.id), sport: String(x.sport), oddsEventId: String(x.odds_event_id), kind: x.kind as "open" | "close",
    capturedAt: String(x.captured_at), commence: (x.commence_time as string) || null, home: String(x.home_team || ""), away: String(x.away_team || ""),
    credits: x.credits == null ? null : Number(x.credits),
  }));
  // the shared manual pulls are optional: if that table can't be read, the automatic ones still come through
  const manual = rm && rm.ok ? ((await rm.json()) as Record<string, unknown>[]).map((x) => ({
    id: -Number(x.id), sport, oddsEventId: String(x.odds_event_id), kind: "manual" as const,
    capturedAt: String(x.pulled_at), commence: (x.commence_time as string) || null, home: String(x.home_team || ""), away: String(x.away_team || ""),
    credits: x.credits == null ? null : Number(x.credits),
  })) : [];
  return [...auto, ...manual].sort((x, y) => x.capturedAt.localeCompare(y.capturedAt));
}

/** the newest shared pull of one event and scope ("board", or "alt:<market>") captured since a time, or null */
export async function latestSharedPull(oddsEventId: string, scope: string, sinceIso: string): Promise<{ id: number; capturedAt: string } | null> {
  try {
    const q = `odds_manual_pulls?select=id,pulled_at&odds_event_id=eq.${encodeURIComponent(oddsEventId)}&scope=eq.${encodeURIComponent(scope)}`
      + `&payload_gz=not.is.null&pulled_at=gte.${encodeURIComponent(sinceIso)}&order=pulled_at.desc&limit=1`;
    const r = await rest(q);
    if (!r.ok) return null;
    const rows = (await r.json()) as { id: number; pulled_at: string }[];
    return rows.length ? { id: -Number(rows[0]!.id), capturedAt: rows[0]!.pulled_at } : null;
  } catch { return null; }
}

/** Which of one game's saved pulls (oldest first) rebuild its board (2026-12-31): the newest manual pull (it has every
    market) and any automatic pull after it (core stat lines only), or every automatic pull when there's no manual one.
    Pulls captured at or before sinceMs (a "Clear pulled odds") are skipped. full: the first one replaces the board
    rather than merging into it. */
export function pullsForRebuild(pulls: ServerPullMeta[], sinceMs = 0): { use: ServerPullMeta[]; full: boolean } {
  const mine = pulls.filter((p) => Date.parse(p.capturedAt) > sinceMs);
  const lastManual = mine.map((p) => p.kind).lastIndexOf("manual");
  return lastManual >= 0 ? { use: mine.slice(lastManual), full: true } : { use: mine, full: false };
}

export async function gunzipBase64(b64: string): Promise<string> {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return await new Response(stream).text();
}

/** one pull's raw Odds API response (the same shape the app's own event-odds call returns); a negative id is a
    shared manual pull */
export async function fetchServerPull(id: number): Promise<unknown> {
  const r = await rest(id < 0 ? `odds_manual_pulls?select=payload_gz&id=eq.${-id}` : `odds_pulls?select=payload_gz&id=eq.${id}`);
  if (!r.ok) throw new Error(`auto pull ${id}: ${r.status}`);
  const rows = (await r.json()) as { payload_gz: string }[];
  if (!rows.length) throw new Error(`auto pull ${id} not found`);
  return JSON.parse(await gunzipBase64(rows[0]!.payload_gz));
}

/** the pull ids this browser has already applied, per sport (so a reload doesn't re-price them) */
const LS_APPLIED = (sport: string) => `ef_autopull_applied_v1_${sport}`;
export function appliedPulls(sport: string): Set<number> {
  try { return new Set((JSON.parse(localStorage.getItem(LS_APPLIED(sport)) || "[]") as number[]).slice(-500)); } catch { return new Set(); }
}
export function saveAppliedPulls(sport: string, ids: Set<number>) {
  try { localStorage.setItem(LS_APPLIED(sport), JSON.stringify([...ids].slice(-500))); } catch { /* storage unavailable */ }
}
