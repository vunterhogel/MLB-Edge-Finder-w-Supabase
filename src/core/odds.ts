 // a hitter faces the opposing STARTER for ~60% of the game; bullpen (team RA/G) covers the rest

import { confirmDialog, toast } from "../ui/kit";

// Supabase project — URL is safe to expose client-side; the Odds API key lives as a server-side secret.
// Get SUPABASE_ANON_KEY from: Supabase Dashboard → Project Settings → API → "anon public"
export const SUPABASE_URL = "https://jkpctgapbsyzqjfiiuoe.supabase.co";
export const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImprcGN0Z2FwYnN5enFqZmlpdW9lIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODc4NzE5MDMsImV4cCI6MjEwMzQ0NzkwM30.9UT8ILqf6Xpk9LNangxZKfQZmv6Woa7WlbzRVyxdttg"; // safe to expose — grants only public access
export const ODDS_PROXY_URL = `${SUPABASE_URL}/functions/v1/odds-proxy`;

/* ---------------------- The Odds API ---------------------- */
export function normName(s) {
  return (s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z ]/g, " ").replace(/\b(jr|sr|ii|iii|iv)\b/g, "").replace(/\s+/g, " ").trim();
}
/* Access code (2026-12-01). The odds proxy spends the shared Odds API plan, so each person using the app has their
   own code: it is sent with every odds request, the proxy checks it (and that code's monthly credit limit) and logs
   the credits under its name. The code is kept in this browser only. */
const LS_ACCESS = "ef_access_code_v1";
export function getAccessCode(): string { try { return localStorage.getItem(LS_ACCESS) || ""; } catch { return ""; } }
export function setAccessCode(code: string) { try { if (code) localStorage.setItem(LS_ACCESS, code.trim()); else localStorage.removeItem(LS_ACCESS); } catch { /* storage unavailable */ } }
let asking: Promise<boolean> | null = null;
function askAccessCode(message: string): Promise<boolean> {
  if (!asking) {
    asking = new Promise<boolean>((resolve) => {
      confirmDialog({
        title: "Enter your access code", confirm: "Save", body: message,
        input: { label: "Access code", placeholder: "EF-...", value: getAccessCode() },
        onConfirm: (v) => { setAccessCode(v || ""); resolve(!!v); },
        onCancel: () => resolve(false),
      });
    }).finally(() => { asking = null; });
  }
  return asking;
}
export async function oddsProxyFetch(path: string, query: string) {
  const url = `${ODDS_PROXY_URL}?path=${encodeURIComponent(path)}&query=${encodeURIComponent(query)}`;
  const go = () => { const code = getAccessCode(); return fetch(url, { headers: { apikey: SUPABASE_ANON_KEY, ...(code ? { "x-ef-access": code } : {}) } }); };
  let r = await go();
  if (r.status === 401) {
    const body = await r.clone().json().catch(() => null);
    if (body && body.error === "access-code" && (await askAccessCode(body.message || "Odds pulls need an access code."))) r = await go();
  } else if (r.status === 423) {
    // pulls paused from Data and access (2026-12-26)
    const body = await r.clone().json().catch(() => null);
    toast((body && body.message) || "Odds pulls are paused right now.");
  } else if (r.status === 429) {
    const body = await r.clone().json().catch(() => null);
    if (body && body.error === "code-cap") toast(body.message || "This access code's monthly credit limit is used up.");
  }
  return r;
}
// -> [{ type, player, point, over, under }]
// Robust to: Over/Under markets, Yes/No markets (HR), missing point (->0.5),
// and the side appearing in EITHER the name or description field.
export const sideOf = (s) => { s = (s || "").toLowerCase().trim(); if (s === "over" || s === "yes") return "over"; if (s === "under" || s === "no") return "under"; return null; };
