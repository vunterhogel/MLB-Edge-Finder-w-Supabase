/* The automatic pre-game pulls, read back by the app (2026-12-01).

   The odds-collector edge function (supabase/functions/odds-collector) pulls every game twice on game day,
   about 3 hours and about 30 minutes before the start, and stores The Odds API's raw response (gzipped) in
   odds_pulls. A sport page that is open picks those up (SportApp: syncServerPulls) and prices them exactly as
   if it had pulled them itself: the board and the Picks optimizer get the new prices, and the snapshot store
   records them at the time they were captured, which is what gives the closing-line scoreboard its closes.
   No credits are spent in the app for these. */
import { SUPABASE_ANON_KEY, SUPABASE_URL } from "./odds";

export interface ServerPullMeta {
  id: number;
  sport: string;
  oddsEventId: string;
  kind: "open" | "close";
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

/** the automatic pulls for one sport's games on a local date, oldest first (no payloads) */
export async function listServerPulls(sport: string, date: string): Promise<ServerPullMeta[]> {
  const [a, b] = dayRange(date);
  const q = `odds_pulls?select=id,sport,odds_event_id,kind,captured_at,commence_time,home_team,away_team,credits&sport=eq.${encodeURIComponent(sport)}`
    + `&commence_time=gte.${encodeURIComponent(a)}&commence_time=lt.${encodeURIComponent(b)}&order=captured_at.asc`;
  const r = await rest(q);
  if (!r.ok) throw new Error(`auto pulls ${r.status}`);
  return ((await r.json()) as Record<string, unknown>[]).map((x) => ({
    id: Number(x.id), sport: String(x.sport), oddsEventId: String(x.odds_event_id), kind: x.kind as "open" | "close",
    capturedAt: String(x.captured_at), commence: (x.commence_time as string) || null, home: String(x.home_team || ""), away: String(x.away_team || ""),
    credits: x.credits == null ? null : Number(x.credits),
  }));
}

export async function gunzipBase64(b64: string): Promise<string> {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return await new Response(stream).text();
}

/** one pull's raw Odds API response (the same shape the app's own event-odds call returns) */
export async function fetchServerPull(id: number): Promise<unknown> {
  const r = await rest(`odds_pulls?select=payload_gz&id=eq.${id}`);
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
