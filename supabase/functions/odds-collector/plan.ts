/* odds-collector: which games to pull on this tick, within the credit budget. Pure (no Deno, no network), so the
   repo's tests run it (tests/autopull.test.ts).

   Two automatic pulls per game (Hunter, 2026-12-01):
     open   about 3 hours before the start
     close  about 30 minutes before the start (the closing line, and fresh prices to bet)
   Anything else is a manual pull from the app. A manual pull of the same game shortly before a scheduled one
   replaces it (no credits spent twice).

   Budget: at most MONTHLY_CAP credits a month (7,500 by default: the Odds API plan is shared with PropLeague).
     - close pulls come first: they run while the month's total stays under the cap
     - open pulls only spend today's share: (cap - used before today) / days left in the month, keeping enough
       back for the close pulls still to come today
     - nothing runs when the account itself is below ACCOUNT_FLOOR credits
     - 2026-12-26: the account is shared (PropLeague), so a day's pulls also stay within an even share of what the
       account has left above the floor until the plan resets (the 1st), and no pull may take it below the floor
   The cron ticks every 5 minutes; each window is 10 minutes wide, so every game gets two chances per pull. */

export const OPEN_WINDOW: [number, number] = [175, 185];   // minutes before the start
export const CLOSE_WINDOW: [number, number] = [25, 35];
export const MANUAL_COVERS_OPEN_MINS = 150;   // a manual pull this recent replaces the open pull
export const MANUAL_COVERS_CLOSE_MINS = 20;   // and this recent, the close pull
export const DEFAULT_COST = 12;               // credits per pull until real ones are measured

export interface PlanEvent { sport: string; eventId: string; commence: string; home: string; away: string }
export interface PlanInput {
  now: string;
  events: PlanEvent[];
  /** pulls already done this month: sport|eventId|kind -> credits */
  done: { sport: string; eventId: string; kind: string; credits: number; at: string }[];
  /** manual pulls from the app (odds-proxy log): latest time per sport|eventId */
  manual: Record<string, string>;
  cap: number;
  accountRemaining: number | null;
  accountFloor: number;
  /** the time zone the "day" and "month" follow */
  tz?: string;
}
export interface PlanPull { sport: string; eventId: string; kind: "open" | "close"; minsToStart: number; estCost: number }
export interface PlanSkip { sport: string; eventId: string; kind: "open" | "close"; why: string }
export interface Plan {
  pulls: PlanPull[];
  skipped: PlanSkip[];
  budget: { cap: number; usedMonth: number; usedToday: number; allowanceToday: number; reserveToday: number; estCost: number; daysLeft: number };
}

const dayIn = (iso: string, tz: string) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));

export function planTick(inp: PlanInput): Plan {
  const tz = inp.tz || "America/New_York";
  const now = Date.parse(inp.now);
  const today = dayIn(inp.now, tz), month = today.slice(0, 7);
  const [y, m] = month.split("-").map(Number) as [number, number];
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const daysLeft = daysInMonth - Number(today.slice(8)) + 1;
  const monthRows = inp.done.filter((d) => dayIn(d.at, tz).slice(0, 7) === month);
  const usedMonth = monthRows.reduce((a, d) => a + (d.credits || 0), 0);
  const usedToday = monthRows.filter((d) => dayIn(d.at, tz) === today).reduce((a, d) => a + (d.credits || 0), 0);
  const recent = inp.done.filter((d) => d.credits > 0).slice(-30);
  const estCost = recent.length ? Math.ceil(recent.reduce((a, d) => a + d.credits, 0) / recent.length) : DEFAULT_COST;
  // today's share of the account's own credits above the floor (what's left now, plus what today already used)
  const accountShare = inp.accountRemaining == null ? Infinity : usedToday + Math.max(0, inp.accountRemaining - inp.accountFloor) / daysLeft;
  const allowanceToday = Math.max(0, Math.min((inp.cap - (usedMonth - usedToday)) / daysLeft, accountShare));
  const doneKey = new Set(inp.done.map((d) => `${d.sport}|${d.eventId}|${d.kind}`));
  const mins = (e: PlanEvent) => (Date.parse(e.commence) - now) / 60000;
  const manualAgo = (e: PlanEvent) => { const t = inp.manual[`${e.sport}|${e.eventId}`]; return t ? (now - Date.parse(t)) / 60000 : Infinity; };
  // close pulls still to come today (not yet in their window), kept back from the open pulls' share
  const laterCloses = inp.events.filter((e) => dayIn(e.commence, tz) === today && mins(e) > CLOSE_WINDOW[1] && !doneKey.has(`${e.sport}|${e.eventId}|close`)).length;
  const reserveToday = laterCloses * estCost;

  const pulls: PlanPull[] = [], skipped: PlanSkip[] = [];
  const budget = { cap: inp.cap, usedMonth, usedToday, allowanceToday, reserveToday, estCost, daysLeft };
  const floorHit = inp.accountRemaining != null && inp.accountRemaining < inp.accountFloor;
  let spent = 0;
  const due = (kind: "open" | "close") => inp.events.filter((e) => {
    const w = kind === "open" ? OPEN_WINDOW : CLOSE_WINDOW, x = mins(e);
    return x > w[0] && x <= w[1] && !doneKey.has(`${e.sport}|${e.eventId}|${kind}`);
  }).sort((a, b) => mins(a) - mins(b));
  for (const kind of ["close", "open"] as const) {
    for (const e of due(kind)) {
      const base = { sport: e.sport, eventId: e.eventId, kind };
      if (floorHit) { skipped.push({ ...base, why: `account below ${inp.accountFloor} credits` }); continue; }
      if (manualAgo(e) <= (kind === "open" ? MANUAL_COVERS_OPEN_MINS : MANUAL_COVERS_CLOSE_MINS)) { skipped.push({ ...base, why: "pulled manually just before" }); continue; }
      if (usedMonth + spent + estCost > inp.cap) { skipped.push({ ...base, why: "monthly cap reached" }); continue; }
      if (inp.accountRemaining != null && inp.accountRemaining - spent - estCost < inp.accountFloor) { skipped.push({ ...base, why: `would take the account below ${inp.accountFloor} credits` }); continue; }
      if (kind === "open" && usedToday + spent + estCost + reserveToday > allowanceToday) { skipped.push({ ...base, why: "today's share is kept for the close pulls" }); continue; }
      pulls.push({ ...base, minsToStart: Math.round(mins(e)), estCost });
      spent += estCost;
    }
  }
  return { pulls, skipped, budget };
}
