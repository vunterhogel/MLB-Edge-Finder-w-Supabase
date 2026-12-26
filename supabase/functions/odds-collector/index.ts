// odds-collector: the automatic pre-game odds pulls for every sport (2026-12-01).
//
// pg_cron calls this every 5 minutes with {"job":"tick"}. Each tick:
//   1. lists the next few hours of games for each sport (The Odds API events endpoint, no credits)
//   2. plans which games are due an "open" (about 3 h before) or "close" (about 30 min before) pull, within the
//      monthly credit cap (plan.ts)
//   3. pulls each due game the way the app's own odds pull does (DraftKings plus the consensus books, one call =
//      one region of credits), for the core stat-line markets only (markets.json "auto"), and stores the raw
//      response, gzipped, in odds_pulls
// The app reads odds_pulls and prices those responses itself, so boards, the Picks optimizer and the snapshot
// store (closing-line scoreboard) stay current with no manual pull and no second spend.
//
// {"job":"tick","dryRun":true} returns the plan without pulling anything.
// Auth: header x-collector-token (or x-ef-key), checked by public.check_collector_token.

import { createClient } from "npm:@supabase/supabase-js@2";
import CONFIG from "./markets.json" with { type: "json" };
import { planTick, type PlanEvent } from "./plan.ts";

const ODDS = "https://api.the-odds-api.com/v4";
const CAP = Number(Deno.env.get("EF_AUTO_MONTHLY_CAP") ?? 7500);
const FLOOR = Number(Deno.env.get("ODDS_ACCOUNT_FLOOR") ?? 1000);
const LOOKAHEAD_MIN = 200;
const RETAIN_DAYS = 21;
// "markets" is everything the app's manual pull asks for; "auto" is the core stat lines the automatic pulls ask for
// (Hunter, 12/1: combos and rare markets stay manual-only; a pull costs one credit per market returned)
const SPORTS = CONFIG.sports as Record<string, { oddsSport: string; markets: string[]; auto: string[] }>;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "content-type, x-ef-key, x-collector-token, authorization, apikey, x-client-info",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "content-type": "application/json" } });
const redact = (s: string) => s.replace(/apiKey=[^&]+/, "apiKey=***");

async function gzipBase64(text: string): Promise<string> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
  const buf = new Uint8Array(await new Response(stream).arrayBuffer());
  let bin = "";
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(bin);
}

async function tick(sb: any, key: string, dryRun: boolean, notes: any) {
  const now = new Date();
  // paused from the app (proxy_settings.auto_paused_until, 2026-12-26): nothing is listed or pulled until then
  const { data: setting } = await sb.from("proxy_settings").select("auto_paused_until").eq("id", 1).maybeSingle();
  const pausedUntil = setting && setting.auto_paused_until ? Date.parse(setting.auto_paused_until) : NaN;
  if (Number.isFinite(pausedUntil) && pausedUntil > now.getTime()) { notes.paused = setting.auto_paused_until; return { credits: 0, remaining: null }; }
  const to = new Date(now.getTime() + LOOKAHEAD_MIN * 60000);
  const iso = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, "Z");
  // 1. upcoming games, every sport (the events endpoint costs no credits)
  const events: PlanEvent[] = [];
  let accountRemaining: number | null = null;
  for (const [sport, cfg] of Object.entries(SPORTS)) {
    const url = `${ODDS}/sports/${cfg.oddsSport}/events?apiKey=${key}&dateFormat=iso&commenceTimeFrom=${iso(now)}&commenceTimeTo=${iso(to)}`;
    const r = await fetch(url, { signal: AbortSignal.timeout(15000) });
    const rem = r.headers.get("x-requests-remaining");
    if (rem != null) accountRemaining = Number(rem);
    notes.eventsCost = (notes.eventsCost || 0) + Number(r.headers.get("x-requests-last") || 0);
    if (!r.ok) { notes.errors.push(`events ${sport}: ${r.status}`); continue; }
    for (const e of (await r.json()) as any[]) events.push({ sport, eventId: e.id, commence: e.commence_time, home: e.home_team, away: e.away_team });
  }
  // 2. what is already done this month, and the app's manual pulls
  const monthStart = new Date(now.getTime() - 32 * 86400000).toISOString();
  const { data: done } = await sb.from("odds_pulls").select("sport, odds_event_id, kind, credits, captured_at").gte("captured_at", monthStart).order("captured_at");
  // only whole-game pulls stand in for an automatic one: an alternate-line ladder (scope "alt:...", 2026-12-26) prices
  // one market, so it doesn't. Rows logged before scopes existed (scope null) were whole-game pulls.
  const { data: manualRows } = await sb.from("odds_manual_pulls").select("sport_key, odds_event_id, pulled_at").gte("pulled_at", new Date(now.getTime() - 4 * 3600000).toISOString()).or("scope.is.null,scope.eq.board");
  const keyToSport = Object.fromEntries(Object.entries(SPORTS).map(([s, c]) => [c.oddsSport, s]));
  const manual: Record<string, string> = {};
  for (const m of manualRows || []) { const k = `${keyToSport[m.sport_key] ?? m.sport_key}|${m.odds_event_id}`; if (!manual[k] || m.pulled_at > manual[k]) manual[k] = m.pulled_at; }
  const plan = planTick({
    now: now.toISOString(), events, manual, cap: CAP, accountRemaining, accountFloor: FLOOR,
    done: (done || []).map((d: any) => ({ sport: d.sport, eventId: d.odds_event_id, kind: d.kind, credits: d.credits || 0, at: d.captured_at })),
  });
  notes.plan = { pulls: plan.pulls, skipped: plan.skipped, budget: plan.budget, events: events.length, accountRemaining };
  if (dryRun) return { credits: 0, remaining: accountRemaining };
  // 3. pull each due game the way the app does
  let credits = 0, remaining = accountRemaining;
  for (const p of plan.pulls) {
    const cfg = SPORTS[p.sport]!;
    const ev = events.find((e) => e.sport === p.sport && e.eventId === p.eventId)!;
    const url = `${ODDS}/sports/${cfg.oddsSport}/events/${p.eventId}/odds?apiKey=${key}&regions=us&markets=${cfg.auto.join(",")}&oddsFormat=american&bookmakers=${CONFIG.books.join(",")}`;
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(20000) });
      const cost = Number(r.headers.get("x-requests-last") || 0);
      const rem = r.headers.get("x-requests-remaining");
      if (rem != null) remaining = Number(rem);
      credits += cost;
      if (!r.ok) { notes.errors.push(`${redact(url)} -> ${r.status}`); continue; }
      const text = await r.text();
      const data = JSON.parse(text);
      const { error } = await sb.from("odds_pulls").upsert({
        sport: p.sport, odds_event_id: p.eventId, kind: p.kind, captured_at: new Date().toISOString(), commence_time: ev.commence,
        home_team: ev.home, away_team: ev.away, credits: cost, remaining, books: (data.bookmakers || []).map((b: any) => b.key).join(","),
        markets: new Set((data.bookmakers || []).flatMap((b: any) => (b.markets || []).map((m: any) => m.key))).size,
        payload_gz: await gzipBase64(text),
      }, { onConflict: "sport,odds_event_id,kind" });
      if (error) notes.errors.push(`store ${p.sport} ${p.eventId}: ${error.message}`);
      else notes.pulled.push({ sport: p.sport, kind: p.kind, game: `${ev.away} @ ${ev.home}`, minsToStart: p.minsToStart, credits: cost });
    } catch (e) { notes.errors.push(`${p.sport} ${p.eventId}: ${String((e as Error)?.message || e)}`); }
  }
  await sb.from("odds_pulls").delete().lt("captured_at", new Date(now.getTime() - RETAIN_DAYS * 86400000).toISOString());
  return { credits, remaining };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const token = req.headers.get("x-ef-key") || req.headers.get("x-collector-token") || "";
  const { data: ok } = await sb.rpc("check_collector_token", { t: token });
  if (!ok) return json({ error: "unauthorized" }, 401);
  const key = Deno.env.get("ODDS_API_KEY");
  if (!key) return json({ error: "ODDS_API_KEY secret not set" }, 500);
  const body = await req.json().catch(() => ({}));
  const dryRun = body.dryRun === true;
  const notes: any = { errors: [], pulled: [] };
  const { data: run } = dryRun ? { data: null } : await sb.from("collector_runs").insert({ sport: "auto", job: "tick" }).select("id").single();
  let credits = 0, remaining: number | null = null, error: string | null = null;
  try { ({ credits, remaining } = await tick(sb, key, dryRun, notes)); }
  catch (e) { error = String((e as Error)?.message || e); }
  // keep the run log small: only ticks that did something or failed
  if (run) {
    if (credits || notes.pulled.length || notes.errors.length || error) await sb.from("collector_runs").update({ finished_at: new Date().toISOString(), credits_used: credits, credits_remaining: remaining, notes, error }).eq("id", run.id);
    else await sb.from("collector_runs").delete().eq("id", run.id);
  }
  return json({ ok: !error, error, credits, remaining, notes }, error ? 500 : 200);
});
