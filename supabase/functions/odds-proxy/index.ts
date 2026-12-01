// odds-proxy — server-side Odds API proxy.
// The ODDS_API_KEY secret never reaches the browser; the edge function appends it before forwarding.
// Set the secret with: supabase secrets set ODDS_API_KEY=<your-key>
//
// 2026-12-01: access codes. The Odds API plan is shared (Edge Finder and PropLeague), so every request carries the
// person's access code (header x-ef-access). public.proxy_access checks it, says whether codes are enforced yet
// (proxy_settings.enforce) and how many credits that code's manual pulls used this month (its monthly cap).
// Each event-odds pull is logged in odds_manual_pulls with the code's label, which also lets the automatic
// pre-game pulls (odds-collector) skip a game you just pulled yourself.

import "@supabase/functions-js/edge-runtime.d.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-ef-access",
};

const ODDS_BASE = "https://api.the-odds-api.com/v4";
const SB_URL = Deno.env.get("SUPABASE_URL");
const SRK = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const sbHeaders = () => ({ apikey: SRK!, Authorization: `Bearer ${SRK}`, "content-type": "application/json" });

interface Access { enforce: boolean; label: string | null; active: boolean; cap: number | null; used: number }
// a short cache per code, so a burst of pulls doesn't hit the database every time
const cache = new Map<string, { at: number; a: Access }>();
async function accessFor(code: string): Promise<Access | null> {
  const hit = cache.get(code);
  if (hit && Date.now() - hit.at < 30000) return hit.a;
  if (!SB_URL || !SRK) return null;
  try {
    const r = await fetch(`${SB_URL}/rest/v1/rpc/proxy_access`, { method: "POST", headers: sbHeaders(), body: JSON.stringify({ code }), signal: AbortSignal.timeout(4000) });
    if (!r.ok) return null;
    const a = (await r.json()) as Access;
    cache.set(code, { at: Date.now(), a });
    return a;
  } catch { return null; }
}

// best effort: a logging failure never touches the response
async function logManualPull(path: string, upstream: Response, label: string | null) {
  const m = path.match(/^\/sports\/([^/]+)\/events\/([^/]+)\/odds$/);
  if (!m || !upstream.ok || !SB_URL || !SRK) return;
  const credits = Number(upstream.headers.get("x-requests-last") || 0);
  try {
    await fetch(`${SB_URL}/rest/v1/odds_manual_pulls`, {
      method: "POST", signal: AbortSignal.timeout(3000), headers: { ...sbHeaders(), Prefer: "return=minimal" },
      body: JSON.stringify({ sport_key: m[1], odds_event_id: m[2], credits, code_label: label }),
    });
    const hit = label ? [...cache.values()].find((c) => c.a.label === label) : null;
    if (hit) hit.a.used += credits;
  } catch { /* logging is optional */ }
}

export default {
  fetch: async (req: Request): Promise<Response> => {
    // CORS preflight
    if (req.method === "OPTIONS") {
      return new Response(null, { headers: CORS });
    }

    const key = Deno.env.get("ODDS_API_KEY");
    if (!key) {
      return Response.json({ error: "ODDS_API_KEY secret not set" }, { status: 500, headers: CORS });
    }

    const { searchParams } = new URL(req.url);
    const path = searchParams.get("path");   // e.g. /sports/baseball_mlb/events
    const query = searchParams.get("query"); // e.g. dateFormat=iso

    if (!path) {
      return Response.json({ error: "missing path param" }, { status: 400, headers: CORS });
    }

    // access code
    const code = (req.headers.get("x-ef-access") || "").trim();
    const access = await accessFor(code);
    const valid = !!(access && access.label && access.active);
    if (access && access.enforce && !valid) {
      return Response.json({ error: "access-code", message: code ? "That access code isn't valid. Check it and try again." : "Odds pulls need an access code. Enter the code you were given." }, { status: 401, headers: CORS });
    }
    const isOddsPull = /\/events\/[^/]+\/odds$/.test(path);
    if (valid && isOddsPull && access!.cap != null && access!.used >= access!.cap) {
      return Response.json({ error: "code-cap", message: `This access code's limit of ${access!.cap.toLocaleString()} odds credits this month is used up.` }, { status: 429, headers: CORS });
    }

    const targetUrl = `${ODDS_BASE}${path}?apiKey=${key}${query ? `&${query}` : ""}`;

    let upstream: Response;
    try {
      upstream = await fetch(targetUrl);
    } catch (e) {
      return Response.json({ error: `upstream fetch failed: ${e}` }, { status: 502, headers: CORS });
    }

    const body = await upstream.arrayBuffer();
    await logManualPull(path, upstream, valid ? access!.label : null);
    const remaining = upstream.headers.get("x-requests-remaining");

    const resHeaders: Record<string, string> = { ...CORS, "Content-Type": "application/json" };
    if (remaining !== null) resHeaders["x-requests-remaining"] = remaining;

    return new Response(body, { status: upstream.status, headers: resHeaders });
  },
};
