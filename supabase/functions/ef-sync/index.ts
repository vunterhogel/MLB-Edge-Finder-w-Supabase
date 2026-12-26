// ef-sync: each access code's own data, kept the same on every device (2026-12-26).
//
// The app (src/core/sync.ts) keeps bets, parlays, settings, board logs and snapshots in the browser as before; this
// function stores a copy per access code in public.ef_sync so a second device (a phone) sees the same data. The code
// is the identity: header x-ef-access is checked with public.proxy_access (the same check odds-proxy uses) and its
// label is the owner of the rows. Two people with two codes never see each other's rows.
//
// POST JSON bodies:
//   { op: "pull", since, limit }   rows changed after rev `since`, oldest first (day chunks without their gz)
//   { op: "get", keys: [{coll,id}] }   the gzipped day chunks asked for
//   { op: "push", rows: [...] }    upserts; a row with base_rev is written only if unchanged since that rev
//   { op: "settings-get" }         shared app settings: { autoPausedUntil, manualPausedUntil, admin } (2026-12-26)
//   { op: "settings-set", autoPausedUntil?, manualPausedUntil? }   pause (a time) or resume (null) the automatic and/or
//                                  manual odds pulls; admin codes only
// Every answer carries { owner } so the app can show whose data it is.

import "@supabase/functions-js/edge-runtime.d.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-ef-access",
};
const SB_URL = Deno.env.get("SUPABASE_URL");
const SRK = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const sbHeaders = () => ({ apikey: SRK!, Authorization: `Bearer ${SRK}`, "content-type": "application/json" });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "content-type": "application/json" } });

const MAX_BODY = 6 * 1024 * 1024;     // one push
const MAX_GET_BYTES = 5 * 1024 * 1024; // one get answer (the app asks again for the rest)

const owners = new Map<string, { at: number; label: string | null }>();
async function ownerFor(code: string): Promise<string | null> {
  if (!code) return null;
  const hit = owners.get(code);
  if (hit && Date.now() - hit.at < 60000) return hit.label;
  const r = await fetch(`${SB_URL}/rest/v1/rpc/proxy_access`, { method: "POST", headers: sbHeaders(), body: JSON.stringify({ code }), signal: AbortSignal.timeout(4000) });
  if (!r.ok) return null;
  const a = await r.json();
  const label = a && a.label && a.active ? String(a.label) : null;
  owners.set(code, { at: Date.now(), label });
  return label;
}
async function isAdmin(label: string): Promise<boolean> {
  const r = await fetch(`${SB_URL}/rest/v1/access_codes?select=admin&label=eq.${encodeURIComponent(label)}`, { headers: sbHeaders(), signal: AbortSignal.timeout(4000) });
  if (!r.ok) return false;
  const rows = await r.json();
  return !!(rows[0] && rows[0].admin);
}
async function rpc(name: string, args: Record<string, unknown>) {
  const r = await fetch(`${SB_URL}/rest/v1/rpc/${name}`, { method: "POST", headers: sbHeaders(), body: JSON.stringify(args), signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`${name}: ${r.status} ${(await r.text()).slice(0, 200)}`);
  return await r.json();
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  if (!SB_URL || !SRK) return json({ error: "not configured" }, 500);
  const owner = await ownerFor((req.headers.get("x-ef-access") || "").trim()).catch(() => null);
  if (!owner) return json({ error: "access-code", message: "Syncing needs a valid access code." }, 401);
  const len = Number(req.headers.get("content-length") || 0);
  if (len > MAX_BODY) return json({ error: "too-large" }, 413);
  let body: any;
  try { body = await req.json(); } catch { return json({ error: "bad json" }, 400); }
  try {
    if (body.op === "pull") {
      const since = Math.max(0, Number(body.since) || 0), limit = Math.min(1000, Math.max(1, Number(body.limit) || 500));
      const rows = await rpc("ef_sync_pull", { p_owner: owner, p_since: since, p_limit: limit });
      return json({ owner, rows, more: rows.length >= limit });
    }
    if (body.op === "get") {
      const keys = (Array.isArray(body.keys) ? body.keys : []).slice(0, 200).map((k: any) => ({ coll: String(k.coll), id: String(k.id) }));
      if (!keys.length) return json({ owner, rows: [] });
      const all = await rpc("ef_sync_get", { p_owner: owner, p_keys: keys });
      // keep one answer under the cap; whatever is left is listed so the app asks again
      const rows: any[] = [], rest: any[] = [];
      let bytes = 0;
      for (const r of all) { const n = (r.gz || "").length; if (rows.length && bytes + n > MAX_GET_BYTES) rest.push({ coll: r.coll, id: r.id }); else { rows.push(r); bytes += n; } }
      return json({ owner, rows, rest });
    }
    if (body.op === "push") {
      const rows = (Array.isArray(body.rows) ? body.rows : []).slice(0, 2000).filter((r: any) => r && r.coll && r.id != null)
        .map((r: any) => {
          const o: Record<string, unknown> = { coll: String(r.coll).slice(0, 80), id: String(r.id).slice(0, 300) };
          if (r.data !== undefined) o.data = r.data;
          if (r.gz != null) o.gz = String(r.gz);
          if (r.deleted) o.deleted = true;
          if ("base_rev" in r) o.base_rev = r.base_rev == null ? null : Number(r.base_rev);
          return o;
        });
      if (!rows.length) return json({ owner, accepted: [], conflicts: [] });
      const res = await rpc("ef_sync_push", { p_owner: owner, p_rows: rows });
      return json({ owner, ...res });
    }
    if (body.op === "settings-get" || body.op === "settings-set") {
      const admin = await isAdmin(owner);
      if (body.op === "settings-set") {
        if (!admin) return json({ error: "admin-only", message: "Only the account owner's code can change this." }, 403);
        const patch: Record<string, string | null> = {};
        for (const [k, col] of [["autoPausedUntil", "auto_paused_until"], ["manualPausedUntil", "manual_paused_until"]] as const) {
          if (!(k in body)) continue;
          const until = body[k] == null ? null : new Date(String(body[k]));
          if (until && isNaN(until.getTime())) return json({ error: "bad time" }, 400);
          patch[col] = until ? until.toISOString() : null;
        }
        if (Object.keys(patch).length) {
          const r = await fetch(`${SB_URL}/rest/v1/proxy_settings?id=eq.1`, { method: "PATCH", headers: { ...sbHeaders(), Prefer: "return=minimal" }, body: JSON.stringify(patch) });
          if (!r.ok) throw new Error(`settings: ${r.status}`);
        }
      }
      const r = await fetch(`${SB_URL}/rest/v1/proxy_settings?id=eq.1&select=auto_paused_until,manual_paused_until`, { headers: sbHeaders() });
      const rows = r.ok ? await r.json() : [];
      return json({ owner, admin, autoPausedUntil: rows[0] ? rows[0].auto_paused_until : null, manualPausedUntil: rows[0] ? rows[0].manual_paused_until : null });
    }
    if (body.op === "hello") return json({ owner });
    return json({ error: "unknown op" }, 400);
  } catch (e) {
    return json({ error: String((e as Error)?.message || e) }, 500);
  }
});
