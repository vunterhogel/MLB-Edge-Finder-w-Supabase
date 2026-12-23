/* Tonight's opposing goalie, for the Trend Lab, the screener and Trends rows (NHL only; 12/18).
   A sport supplies it through sport.lab.oppGoalie(detail, isHome). Display only: it changes no rate or price. */
export interface OppGoalie {
  name: string; id?: string;
  confirmed: boolean;               // the team named him (ESPN status "Confirmed"); otherwise ESPN's expected starter
  role: "starter" | "backup" | null; // backup = a teammate has started more games this season; null = not loaded yet
  rawSvPct: number | null;          // his save % (this season, last season blended in early)
  svPct: number | null;             // the model's version, shrunk toward league average
  lgSvPct: number;                  // league average
  starts: number | null;
}
const sv = (x: number | null) => (x == null ? "—" : x.toFixed(3).replace(/^0/, ""));
const lastName = (n: string) => { const p = String(n || "").trim().split(/\s+/); return p.length > 1 ? p.slice(1).join(" ") : p[0] || ""; };

/** "Vasilevskiy (expected, starter): .915 save %, .908 as the model uses it, league .900" */
export function goalieText(g: OppGoalie | null | undefined): string {
  if (!g) return "";
  const who = [g.confirmed ? "confirmed" : "expected", g.role ? (g.role === "backup" ? "backup" : "usual starter") : "", g.starts != null ? `${g.starts} start${g.starts === 1 ? "" : "s"}` : ""].filter(Boolean).join(", ");
  if (g.svPct == null && g.rawSvPct == null) return `${g.name} (${who}); open the game to load his save %`;
  return `${g.name} (${who}): ${sv(g.rawSvPct)} save %, ${sv(g.svPct)} as the model uses it, league ${sv(g.lgSvPct)}`;
}
/** compact tag for table rows: last name, then "exp" until confirmed, and "BU" for a backup */
export function goalieShort(g: OppGoalie | null | undefined): string {
  if (!g) return "";
  return `${lastName(g.name)}${g.confirmed ? "" : " exp"}${g.role === "backup" ? " BU" : ""}`;
}
/** a tone for his save % as the model uses it: a weak goalie is good for the shooter (green), a strong one red */
export function goalieTone(g: OppGoalie | null | undefined): "" | "pos" | "neg" {
  if (!g || g.svPct == null) return "";
  const d = g.svPct - g.lgSvPct;
  return d <= -0.004 ? "pos" : d >= 0.004 ? "neg" : "";
}
