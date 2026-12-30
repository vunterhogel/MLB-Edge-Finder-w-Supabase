/* Shared table rows used by every sport's page: the Board row with its math panel, and the Trends row.
   Sport-specific bits (which markets are game lines or yes/no, the signal thresholds) come in as cfg. */
import React, { useState } from "react";
import { Check, Plus } from "lucide-react";
import { impliedProb, suggestedUnits } from "./math";
import { projMeta } from "./ui";
import { ordinal } from "./lab/dvp";
import { GoalieTag, withGoalie } from "./lab/GoalieTag";
import { Badge, Btn, cap, cx, Edge, Expander, fDelta, fOdds, fPct, fSigned, GameTag, HBar, MStripRow, pickLabel, tone } from "../ui/kit";

export function TrackBtn({ tracked, onTrack, onUntrack = null, compact = false }) {
  if (tracked) return <Btn sm on icon={compact} disabled={!onUntrack} onClick={onUntrack || undefined} title={onUntrack ? "Tracked. Click to remove it from My bets." : "Tracked"} aria-label="Tracked"><Check />{compact ? null : <span className="hide-s hide-m">Tracked</span>}</Btn>;
  return <Btn sm icon={compact} onClick={onTrack} title="Track this play" aria-label="Track this play"><Plus />{compact ? null : <span className="hide-s hide-m">Track</span>}</Btn>;
}

/* The full calculation behind one priced play: how the projection was built, then the price check. */
export function MathPanel({ r, bookLabel = null, onPlayer = null }) {
  const p = r.modelP;
  if (p == null) return null;
  const q = 1 - p, calc = r.calc || null, live = calc && calc.live;
  const mults = (calc && calc.mults ? calc.mults : []).filter(([, v]) => Math.abs(Number(v) - 1) > 0.0005);
  const pm = projMeta(r.proj, r.line, r.side);
  const sug = suggestedUnits(p, Number(r.odds)), rl = rawLean(r), pl = r.line !== "" && r.line != null ? `${r.side} ${r.line}` : r.name;
  return (
    <div className="mathgrid">
      <div>
        <div className="h2" style={{ marginBottom: 8 }}>How the projection was built</div>
        {calc ? (<>
          <p className="mid">{calc.baseStr}</p>
          {live ? <p className="mid" style={{ marginTop: 6 }}>Live: has <b style={{ color: "var(--ink)" }}>{live.current}</b>, {Math.round(live.fr * 100)}% of the game left, needs {(parseFloat(r.line) - live.current).toFixed(1)} more.</p> : null}
          {live ? null : mults.length ? (
            <table className="tbl inset tight" style={{ marginTop: 8 }}><tbody>{mults.map(([name, v]) => (
              <tr key={name}><td style={{ paddingLeft: 0 }}>{cap(name)}</td><td className="r num mid">{"×"}{Number(v).toFixed(3)}</td><td className="r" style={{ paddingRight: 0 }}><Edge value={Number(v) - 1} scale={0.1} /></td></tr>
            ))}</tbody></table>
          ) : <p className="note" style={{ marginTop: 6 }}>Neutral context: no adjustment moved the base rate.</p>}
          <p className="mid num" style={{ marginTop: 10 }}>{live ? "Final" : "Expected"} {r.type}: <b style={{ color: "var(--ink)" }}>{r.proj != null ? Number(r.proj).toFixed(2) : "–"}</b></p>
          <p className="note num">{calc.dist}({calc.params})</p>
        </>) : <p className="note">No projection detail was saved with this play.</p>}
      </div>
      <div>
        <div className="h2" style={{ marginBottom: 8 }}>Price check</div>
        <dl className="kv num">
          <dt>{bookLabel || "Book"} price</dt><dd>{fOdds(r.odds)}{r.b != null ? <span className="dim"> pays ${Number(r.b).toFixed(2)} per $1</span> : null}</dd>
          <dt>Implied by that price</dt><dd>{fPct(impliedProb(Number(r.odds)))}</dd>
          <dt>{r.devigged ? "Market with the vig removed" : "Market (one side only, vig left in)"}</dt><dd>{fPct(r.novig)}</dd>
          {rl ? <><dt>Model, raw: P({pl})</dt><dd>{fPct(rl.raw)} <span className="dim">({fDelta(rl.lean * 100, 1)} pts vs market)</span></dd><dt>How much of that counts</dt><dd className="dim" style={{ whiteSpace: "normal" }}>{rl.use}</dd></> : null}
          <dt>{rl ? "Price used" : "Model"}: P({pl})</dt><dd style={{ fontWeight: 640 }}>{fPct(p)}</dd>
          <dt>Fair price at {rl ? "the price used" : "the model"}</dt><dd>{r.fair}</dd>
          <dt>Edge (model minus market)</dt><dd className={tone(r.edge)}>{r.edge != null ? `${fDelta(r.edge * 100, 1)} pts` : "–"}</dd>
          <dt>Expected return per unit</dt><dd className={tone(r.ev)} style={{ fontWeight: 640 }}>{fSigned(r.ev)}</dd>
          <dt>Suggested stake (quarter Kelly)</dt><dd>{sug ? `${sug}u` : "No bet"}</dd>
        </dl>
        {r.b != null && r.ev != null ? <p className="note num" style={{ marginTop: 8 }}>EV = p{"·"}b {"−"} (1{"−"}p) = ({p.toFixed(3)})({Number(r.b).toFixed(2)}) {"−"} ({q.toFixed(3)})</p> : null}
      </div>
      <div>
        <div className="h2" style={{ marginBottom: 8 }}>Projection against the line</div>
        {pm ? (<>
          <div className="projbar" title={`Projection ${Number(r.proj).toFixed(2)} against a line of ${r.line}`}><i style={{ width: `${pm.projPct}%`, background: pm.delta < 0 ? "var(--neg)" : "var(--pos)" }} /><b style={{ left: `${pm.linePct}%` }} /></div>
          <p className="mid num" style={{ marginTop: 8 }}>Projection {Number(r.proj).toFixed(2)}, line {r.line}. {pm.delta >= 0 ? "Clears" : "Misses"} this side by {Math.abs(pm.delta).toFixed(2)}.</p>
        </>) : <p className="note">{r.proj != null ? "This market is priced as a probability, so there is no line to clear." : "No projection for this market."}</p>}
        {(r.outsSanityFailed || r.suppressNote) ? <p className="warn" style={{ marginTop: 8 }}>{r.suppressNote || "Stale innings data"}: the edge on this play is not trusted.</p> : null}
        {onPlayer ? <Btn sm style={{ marginTop: 10 }} onClick={onPlayer}>Open player</Btn> : null}
      </div>
    </div>
  );
}

/* The model's own raw probability, beside the one EV uses (Hunter, 12/2: nothing hidden). Production prices are
   ref + w x (raw - ref), where w is the share of the model's lean a market has earned (core/provenance.ts); for a
   market at weight 0 the price is the market's and the raw estimate is shown here, grey, for reference only. */
export function rawLean(r) {
  if (r.rawModelP == null || r.modelP == null) return null;
  const raw = Number(r.rawModelP), lean = raw - Number(r.ref != null ? r.ref : r.novig != null ? r.novig : r.modelP);
  if (Math.abs(raw - Number(r.modelP)) < 0.005) return null;
  const w = r.effW != null ? Number(r.effW) : 0;
  const v = r.validation || (w > 0 ? "" : "market-only");
  const use = w > 0 ? `${Math.round(w * 100)}% of its lean counts toward EV${v === "pre-registered" ? " (weight under test)" : v === "legacy" ? " (legacy weight)" : ""}`
    : v === "unvalidated" ? "Not used in EV: this market has no model weight set" : "Not used in EV: the model hasn't shown it beats the market here yet";
  return { raw, lean, w, use };
}

/* One Board play as a table row. `wide` adds the Player and Game columns (the Board); the player page leaves them out. */
export const BoardRow = React.memo(function BoardRow({ e, sportId, cfg, tracked, onTrack, onUntrack = null, onPlayer = null, bookLabel = null, wide = true }) {
  const [open, setOpen] = useState(false);
  const isLine = cfg.isLineType(e.type), yn = !!(cfg.isYesNoType && cfg.isYesNoType(e.type));
  const pm = !isLine && !yn ? projMeta(e.proj, e.line, e.side) : null;
  const sig = cfg.getDeltaSignal(e.type, e.proj, e.line);
  const suppressed = e.outsSanityFailed || e.suppressNote;
  const pick = pickLabel(e, cfg), n = (wide ? 12 : 10) - (cfg.hasSignals === false ? 1 : 0), rl = rawLean(e);
  return (<>
    <tr className={open ? "open" : ""}>
      <td><Expander open={open} onClick={() => setOpen((o) => !o)} label={open ? "Hide the math" : "Show the math"} /></td>
      {wide ? <td>{isLine ? <span className="dim">Game line</span> : onPlayer ? <button type="button" className="name trunc" style={{ maxWidth: 200 }} onClick={() => onPlayer(e)} title="Open player">{e.name}</button> : <span className="name">{e.name}</span>}{e.calc && e.calc.live ? <> <Badge kind="live">Live</Badge></> : null}<div className="show-s sub"><b>{pick}</b> {e.type}</div></td> : null}
      {wide ? <td className="hide-s"><GameTag sport={sportId} game={e.game} /></td> : null}
      <td className={cx("pick", wide && "hide-s")}><b>{pick}</b> <span className="mid">{e.type}</span></td>
      <td className="r num">{fOdds(e.odds)}</td>
      <td className="r num hide-s">{yn ? fPct(e.proj) : e.proj == null ? "–" : <>{Number(e.proj).toFixed(2)}{pm ? <span className={pm.strength === "miss" ? "neg" : pm.strength === "thin" ? "dim" : "pos"} style={{ display: "inline-block", minWidth: 44 }} title="How far the projection sits on this side of the line"> {fDelta(pm.delta)}</span> : null}</>}</td>
      <td className="r num mid hide-s hide-m">{fPct(e.novig)}</td>
      <td className="r num hide-s">{fPct(e.modelP)} <span className="dim">{e.fair}</span>{rl ? <div className="subl" title={`The model's own estimate. ${rl.use}.`}>raw {fPct(rl.raw)}</div> : null}</td>
      <td className="r hide-s">{suppressed ? <span className="dim">{"–"}</span> : <Edge value={e.edge} />}</td>
      <td className={cx("r num", suppressed ? "warn" : tone(e.ev))} style={{ fontWeight: 620 }}>{suppressed ? <Badge kind="warn" title={`${e.suppressNote || "Stale innings data"}: edge suppressed`}>Check</Badge> : fSigned(e.ev)}</td>
      {cfg.hasSignals === false ? null : <td className="c hide-s hide-m">{sig ? <span className={cx("sig", sig)} title={`${sig === "strong" ? "Strong" : "Moderate"} projection signal`} /> : null}</td>}
      <td className="r"><TrackBtn tracked={tracked} onTrack={() => onTrack(e)} onUntrack={onUntrack ? () => onUntrack(e) : null} /></td>
    </tr>
    {<MStripRow cols={n} lead={1} items={[
          wide ? ["", <GameTag key="g" sport={sportId} game={e.game} />, "mgame"] : null,
          ["Proj", yn ? fPct(e.proj) : e.proj == null ? null : <>{Number(e.proj).toFixed(2)}{pm ? <span className={pm.strength === "miss" ? "neg" : pm.strength === "thin" ? "dim" : "pos"}> {fDelta(pm.delta)}</span> : null}</>],
          ["Market", e.novig != null ? fPct(e.novig) : null],
          ["Model", e.modelP != null ? <>{fPct(e.modelP)} <span className="dim">{e.fair}</span></> : null],
          ["Edge", suppressed || e.edge == null ? null : fSigned(e.edge), tone(e.edge)],
          sig ? ["Signal", sig === "strong" ? "Strong" : "Moderate", "pos"] : null,
        ]} />}
    {open ? <tr className="detail"><td colSpan={n}><MathPanel r={e} bookLabel={bookLabel} onPlayer={onPlayer && !isLine ? () => onPlayer(e) : null} /></td></tr> : null}
  </>);
});
export function BoardHead({ sort = null, onSort = null, wide = true, signals = true }) {
  const H = ({ k, children, ...p }) => (sort && onSort ? <ThSort k={k} sort={sort} onSort={onSort} {...p}>{children}</ThSort> : <th className={cx(p.r && "r", p.c && "c", p.className)} title={p.title}>{children}</th>);
  return (
    <thead><tr>
      <th style={{ width: 36 }} />
      {wide ? <H k="name">Player</H> : null}
      {wide ? <H k="game" className="hide-s">Game</H> : null}
      <H k="type" className={wide ? "hide-s" : ""}>Pick</H>
      <H k="odds" r>Odds</H>
      <H k="delta" r className="hide-s" title="Model projection, and how far it sits on this side of the line">Projection</H>
      <H k="novig" r className="hide-s hide-m" title="Market probability with the vig removed">Market</H>
      <H k="modelP" r className="hide-s" title="The probability EV uses, and its fair price. Grey: the model's own raw estimate, where it differs">Model</H>
      <H k="edge" r className="hide-s" title="Model minus market">Edge</H>
      <H k="ev" r title="Expected return per unit staked">EV</H>
      {signals ? <th className="c hide-s hide-m" title="Projection signal">Signal</th> : null}
      <th className="trk" />
    </tr></thead>
  );
}
function ThSort({ k, sort, onSort, r = false, c = false, className = "", title, children }) {
  const on = sort.k === k;
  return <th className={cx(r && "r", c && "c", on && "sorted", className)} title={title} aria-sort={on ? (sort.d > 0 ? "ascending" : "descending") : "none"}><button type="button" onClick={() => onSort({ k, d: on ? -sort.d : -1 })}>{children}{on ? <span aria-hidden="true">{sort.d > 0 ? " ↑" : " ↓"}</span> : null}</button></th>;
}

// phones: "7/8 88%" for a split, or nothing when he has no games in it
const rateText = (s) => (s && s.n ? `${s.hits}/${s.n} ${fPct(s.pct, 0)}` : null);
// "BUF @ FLA"
export const gameText = (g) => (g ? String(g).replace(/\s*@\s*/, " @ ") : null);
const Rate = ({ s, tag = null }) => (s && s.n
  ? <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>{tag ? <span className="dim" style={{ fontSize: 12 }}>{tag}</span> : null}<span className="num mid">{s.hits}/{s.n}</span><span className="rate-bar"><HBar value={s.pct} width={34} /></span><span className="num" style={{ minWidth: 34, textAlign: "right" }}>{fPct(s.pct, 0)}</span></span>
  : <span className="dim">{tag ? `${tag}: ` : ""}no games</span>);

/* One trend as a table row: the pick, then its hit rate in three splits. */
export function TrendRow({ c, entry, sportId, cfg, tracked, onTrack, onUntrack = null, onPlayer = null, onLab = null, target = 0.8 }) {
  const yn = !!(cfg.isYesNoType && cfg.isYesNoType(c.type));
  const pick = yn ? (c.side === "over" ? "Yes" : "No") : `${c.side === "over" ? "Over" : "Under"} ${c.line}`;
  const open = onLab ? () => onLab(c) : onPlayer ? () => onPlayer(c) : null;
  const at = c.atTarget == null ? null : yn ? (c.side === "over" ? "Yes" : "No") : `${c.side === "over" ? "o" : "u"}${Number(Number(c.atTarget).toFixed(1))}`;
  return (<>
    <tr>
      <td>{open ? <button type="button" className="name trunc linkbtn" style={{ maxWidth: 180 }} title="Open his ladder in the Trend Lab" onClick={open}>{c.name}</button> : <span className="name">{c.name}</span>}<div className="show-s sub"><b>{pick}</b> {c.type}{c.sourced !== "book" ? <span className="quiet"> · no book line</span> : null}</div></td>
      <td className="hide-s"><GameTag sport={sportId} game={c.game} /></td>
      <td className="pick hide-s">{open ? <button type="button" className="linkbtn" title="Open this ladder in the Trend Lab" onClick={open}><b>{pick}</b> <span className="mid">{c.type}</span></button> : <><b>{pick}</b> <span className="mid">{c.type}</span></>}{c.sourced !== "book" ? <> <span className="quiet" title="No book line pulled yet. This line is set from the player's own recent results.">no book line</span></> : null}</td>
      <td className="r num hide-s hide-m">{c.odds != null ? fOdds(c.odds) : "–"}</td>
      <td className="r"><Rate s={c.recentForm} /></td>
      <td className="r num" title={at ? `The toughest line he cleared at least ${Math.round(target * 100)}% of the time over the same games${c.cushion != null && !yn ? ` (${c.cushion >= 0 ? "+" : ""}${Number(c.cushion.toFixed(1))} vs this line)` : ""}` : `No line cleared ${Math.round(target * 100)}% of the time`}>{at ? <><b>{at}</b>{c.cushion != null && !yn && Math.abs(c.cushion) > 1e-9 ? <span className={cx("lab-cush", c.cushion > 0 ? "pos" : "neg")}>{c.cushion > 0 ? "+" : ""}{Number(c.cushion.toFixed(1))}</span> : null}</> : <span className="dim">–</span>}</td>
      <td className={cx("r num hide-s", c.oppTier ? `opp-${c.oppTier}` : "dim")} title={withGoalie(c.oppText, c.goalie, "No defense-vs-position number for this market")}>{c.oppRank != null ? ordinal(c.oppRank) : "–"}<GoalieTag g={c.goalie} /></td>
      <td className="r hide-s hide-t"><Rate s={c.vsOpp} tag={c.opp || null} /></td>
      <td className="r hide-s hide-m"><Rate s={c.homeAway} tag={c.isHome ? "Home" : "Away"} /></td>
      <td className="r num hide-s hide-m hide-l">{entry ? fPct(entry.modelP) : "–"}</td>
      <td className={cx("r num hide-s", entry ? tone(entry.ev) : "dim")} style={{ fontWeight: 620 }}>{entry ? fSigned(entry.ev) : "–"}</td>
      <td className="r">{entry ? <TrackBtn compact tracked={tracked} onTrack={() => onTrack(entry)} onUntrack={onUntrack ? () => onUntrack(entry) : null} /> : null}</td>
    </tr>
    <MStripRow cols={12} items={[
          ["", <GameTag key="g" sport={sportId} game={c.game} />, "mgame"],
          ["Odds", c.odds != null ? fOdds(c.odds) : null],
          ["Opp D", c.oppRank != null ? <>{ordinal(c.oppRank)}{c.goalie ? <> · <GoalieTag inline g={c.goalie} /></> : null}</> : null, c.oppTier ? `opp-${c.oppTier}` : ""],
          [c.opp ? `Vs ${c.opp}` : "Vs opp", rateText(c.vsOpp)],
          [c.isHome ? "Home" : "Away", rateText(c.homeAway)],
          ["Model", entry ? fPct(entry.modelP) : null],
          ["EV", entry ? fSigned(entry.ev) : null, entry ? tone(entry.ev) : ""],
        ]} />
  </>);
}
