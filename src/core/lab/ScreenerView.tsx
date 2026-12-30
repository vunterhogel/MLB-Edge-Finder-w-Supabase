/* Trend Lab screener (step 3, 2026-12-03): rules that scan today's whole slate for lines a player clears at a
   chosen rate, with tonight's defensive matchup. Rules save as presets (per sport, in this browser). Results open
   the player's ladder in the Lab with the rule's sample applied. A line with a DraftKings price (the Board's, an
   alt pull or typed in the Lab) can be tracked or sent to the Picks optimizer from here. */
import React, { useMemo, useState } from "react";
import { BookmarkPlus, Check, ChevronDown, ChevronUp, FlaskConical, Pencil, Sparkles, X } from "lucide-react";
import { Btn, Field, GameTag, MStripRow, MultiPick, Pop, Seg, Select, SortPicker, Switch, TextIn, Th, cx, fOdds, fPct, fSigned, readLS, tone, writeLS } from "../../ui/kit";
import { TrackBtn } from "../cards";
import { BUILT_IN_RULES, DEFAULT_RULE, describeRule, screen } from "./screener";
import type { ScreenDefense, ScreenRule, ScreenRow, ScreenSubject } from "./screener";
import { OPP_TIERS, ordinal } from "./dvp";
import { labEntry } from "./prices";
import { GoalieTag, withGoalie } from "./GoalieTag";

const pct = [0.5, 0.55, 0.6, 0.65, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95, 1].map((t) => [String(t), `${Math.round(t * 100)}%`]);
const numOrNull = (v: string) => (v === "" || isNaN(Number(v)) ? null : Number(v));
const lineStr = (l: number) => String(Number(l.toFixed(1)));

interface Props {
  sportId: string; markets: string[]; timeLabel: string; hasDefense: boolean;
  subjects: ScreenSubject[]; loadedGames: number; totalGames: number; onLoadAll: (() => void) | null; loadingAll: boolean;
  defense: (opp: string | null, pos: string | null, market: string, pid?: string) => ScreenDefense | null;
  yesNo: (m: string) => boolean;
  trackedKeys: Set<string>; onTrack: (entry: any, note: string) => void; onUntrack: (entry: any) => void;
  onOpenLab: (row: ScreenRow, rule: ScreenRule) => void;
  onOptimize?: ((entry: any, myP: number | null) => void) | null;
}

export function ScreenerView({ sportId, markets, timeLabel, hasDefense, subjects, loadedGames, totalGames, onLoadAll, loadingAll, defense, yesNo, trackedKeys, onTrack, onUntrack, onOpenLab, onOptimize = null }: Props) {
  const LS_RULES = `ef_screen_rules_v1_${sportId}`, LS_CUR = `ef_screen_current_v1_${sportId}`;
  const [saved, setSaved] = useState<ScreenRule[]>(() => readLS(LS_RULES, []));
  const [rule, setRuleState] = useState<ScreenRule>(() => ({ ...DEFAULT_RULE, ...readLS(LS_CUR, BUILT_IN_RULES[1]) }));
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState("");
  // until a column is clicked: "find the line" sorts by closeness to the book line (a 95% line far under the
  // book's is easy and usually worthless), "the book line" by the realistic rate
  const [sortPick, setSort] = useState<{ k: string; d: number } | null>(null);
  const setRule = (patch: Partial<ScreenRule>) => setRuleState((r) => { const n = { ...r, ...patch, id: patch.id || "custom", name: patch.name || (patch.id ? r.name : "Custom rule") }; writeLS(LS_CUR, n); return n; });
  const useRule = (r: ScreenRule) => { setRuleState(r); writeLS(LS_CUR, r); };
  const allRules = [...BUILT_IN_RULES, ...saved];
  function save() {
    const r = { ...rule, id: `u${Date.now()}`, name: name.trim() };
    const next = [...saved, r]; setSaved(next); writeLS(LS_RULES, next); useRule(r); setName("");
  }
  function remove(id: string) { const next = saved.filter((r) => r.id !== id); setSaved(next); writeLS(LS_RULES, next); }

  const rows = useMemo(() => screen(subjects, rule, defense, yesNo), [subjects, rule, defense, yesNo]);
  const sort = sortPick || (rule.lineMode === "find" ? { k: "cushion", d: -1 } : { k: "real", d: -1 });
  const sorted = useMemo(() => {
    const v = (r: ScreenRow) => (sort.k === "name" ? r.name : sort.k === "oppSoft" ? r.oppRank : (r as any)[sort.k]);
    return [...rows].sort((a, b) => {
      const x = v(a), y = v(b);
      if (x == null && y == null) return 0; if (x == null) return 1; if (y == null) return -1;
      return typeof x === "string" ? x.localeCompare(y) * sort.d : (x - y) * sort.d;
    });
  }, [rows, sort]);
  const find = rule.lineMode === "find";
  const sideWord = (r: ScreenRow) => (yesNo(r.market) ? (r.side === "over" ? "Yes" : "No") : `${r.side === "over" ? "Over" : "Under"} ${lineStr(r.line)}`);
  const note = (r: ScreenRow) => `${r.hits}/${r.n} (screener: ${describeRule(rule)}), realistic ${fPct(r.real, 0)}`;
  // the entry to track or send on: the Board's play, or the line off the Board at its alt-pulled or typed price
  const entryOf = (r: ScreenRow) => (r.entry ? { ...r.entry, labNote: note(r), priceSrc: "board" }
    : r.price && r.odds != null ? labEntry({ gamePk: r.gamePk, game: r.game, pid: r.pid, name: r.name, gameTimeIso: r.gameTimeIso }, r.market, r.side, r.line, r.odds, r.real, r.avg, r.price, note(r)) : null);
  const SRC: Record<string, string> = { alt: "alt", typed: "typed", board: "" };

  return (
    <>
      <div className="bar">
        <Pop width={340} button={(o, t) => <Btn on={o} onClick={t} className="presetbtn" style={{ width: 260 }} title={`Rule: ${rule.name}`}><BookmarkPlus /><span className="trunc grow" style={{ textAlign: "left" }}>{rule.name}</span><ChevronDown /></Btn>}>
          {(close) => (<>
            <div style={{ display: "grid", gap: 2 }}>
              {allRules.map((r) => (
                <div className="row" key={r.id} style={{ gap: 2 }}>
                  <button type="button" className="menu-item" title={describeRule(r)} onClick={() => { useRule(r); close(); }}>{rule.id === r.id ? <Check size={14} /> : <span style={{ width: 14 }} />}<span className="trunc">{r.name}</span></button>
                  {r.id.startsWith("u") ? <Btn sm icon kind="ghost" aria-label={`Delete rule ${r.name}`} title="Delete rule" onClick={() => remove(r.id)}><X /></Btn> : null}
                </div>
              ))}
            </div>
            <div style={{ borderTop: "1px solid var(--line)", paddingTop: 10 }} className="row">
              <TextIn num={false} className="field sm grow" placeholder="Name the current rule" value={name} onChange={setName} />
              <Btn sm kind="primary" disabled={!name.trim()} onClick={() => { save(); close(); }}>Save</Btn>
            </div>
          </>)}
        </Pop>
        <Btn on={editing} onClick={() => setEditing((e) => !e)}><Pencil />Edit rule{editing ? <ChevronUp /> : <ChevronDown />}</Btn>
        {/* phones can't tap column headers to sort (2026-12-30) */}
        <span className="show-s"><SortPicker sort={sort} onSort={setSort} fields={[["real", "Realistic"], ["rate", "Hit rate"], ["edge", "Edge"], ["odds", "Price"], ...(hasDefense ? [["oppSoft", "Opp D softness"]] : []), ...(find ? [["cushion", "Vs book"]] : []), ["name", "Player"]]} /></span>
        <span className="grow" />
        <span className="note">{loadedGames < totalGames ? `${loadedGames} of ${totalGames} games loaded` : `${totalGames} games`}{`, ${rows.length.toLocaleString()} line${rows.length === 1 ? "" : "s"}`}</span>
        {onLoadAll && loadedGames < totalGames ? <Btn sm disabled={loadingAll} onClick={onLoadAll}>{loadingAll ? "Loading…" : "Load the rest"}</Btn> : null}
      </div>
      <div className="scroll">
      {editing ? (
        <div className="screen-rule">
          <div className="rule-grid">
            <Field label="Markets"><MultiPick label="All markets" selected={rule.markets} options={markets} onChange={(markets) => setRule({ markets })} /></Field>
            <Field label="Side"><Seg label="Side" value={rule.side} onChange={(side) => setRule({ side })} options={[["over", "Over"], ["under", "Under"], ["both", "Both"]]} /></Field>
            <Field label="Line"><Seg label="Line" value={rule.lineMode} onChange={(lineMode) => setRule({ lineMode })} options={[["find", "Find the line"], ["book", "The book line"]]} /></Field>
            <Field label="Hit rate at least"><span className="row wrap" style={{ gap: 6 }}><Select sm label="Hit rate at least" value={String(rule.target)} onChange={(v) => setRule({ target: Number(v) })} options={pct} /><Seg label="Measured on" value={rule.measure} onChange={(measure) => setRule({ measure })} options={[["rate", "Raw"], ["real", "Realistic"]]} /></span></Field>
            <Field label="Games"><Select sm label="Games" value={rule.window} onChange={(window) => setRule({ window })} options={[["l5", "Last 5"], ["l10", "Last 10"], ["l15", "Last 15"], ["l20", "Last 20"], ["cur", "This season"], ["prior", "Last season"], ["all", "Both seasons"]]} /></Field>
            <Field label="At least (games)"><TextIn value={String(rule.minGames)} onChange={(v) => setRule({ minGames: Math.max(1, Number(v) || 1) })} /></Field>
            <Field label="Venue"><Select sm label="Venue" value={rule.venue} onChange={(venue) => setRule({ venue })} options={[["all", "Any"], ["tonight", "Same as tonight"], ["home", "Home games"], ["away", "Away games"]]} /></Field>
            <Field label="Rest"><Select sm label="Rest" value={rule.rest} onChange={(rest) => setRule({ rest })} options={[["all", "Any"], ["b2b", "Back-to-backs"], ["1", "1 day off"], ["2+", "2+ days off"]]} /></Field>
            {timeLabel ? <Field label={`At least (${timeLabel})`}><TextIn value={rule.minMin == null ? "" : String(rule.minMin)} onChange={(v) => setRule({ minMin: numOrNull(v) })} /></Field> : null}
            {hasDefense ? <Field label="Past games vs" title="Only count his past games against defenses in this tier at his position"><Select sm label="Past games vs" value={rule.sampleTier} onChange={(sampleTier) => setRule({ sampleTier })} options={OPP_TIERS.map(([k, l]) => [k, k === "all" ? "Any defense" : `${l} D`])} /></Field> : null}
            {hasDefense ? <Field label="Tonight's opponent" title="Tonight's opponent's tier against his position for that market"><Select sm label="Tonight's opponent" value={rule.tonight} onChange={(tonight) => setRule({ tonight })} options={OPP_TIERS.map(([k, l]) => [k, k === "all" ? "Any defense" : `${l} D`])} /></Field> : null}
            {find ? <Field label={rule.side === "under" ? "Line at most" : "Line at least"}><TextIn value={rule.minLine == null ? "" : String(rule.minLine)} onChange={(v) => setRule({ minLine: numOrNull(v) })} /></Field> : null}
            {find ? <Field label="Past the book line by" title="How far past the Board's line the found line must be (positive = a tougher line than the book's)"><TextIn value={rule.minCushion == null ? "" : String(rule.minCushion)} onChange={(v) => setRule({ minCushion: numOrNull(v) })} /></Field> : null}
            {find ? <Switch on={rule.needPrice} onChange={(needPrice) => setRule({ needPrice })} title="Only lines with a DraftKings price: the Board's, an alt pull from the Lab, or one you typed">Priced lines only</Switch> : null}
          </div>
        </div>
      ) : null}
        <div className="note" style={{ padding: "10px 20px 0" }}>{describeRule(rule)}. Hit rates are history: the price is the test. Open a line in the Lab to price DraftKings' alt ladder (or type the price) and see the edge.</div>
        {rows.length === 0 ? (
          <div className="page"><div className="panel" style={{ padding: 24 }}><div className="note">{loadedGames === 0 ? "Load today's games to scan them." : "No lines pass this rule. Try a lower hit rate, a longer window or fewer conditions."}</div></div></div>
        ) : (
          <table className="tbl screen-tbl">
            <thead><tr>
              <Th k="name" sort={sort} onSort={setSort}>Player</Th><th className="hide-s hide-t">Game</th><th className="hide-s">Pick</th>
              <Th k="rate" sort={sort} onSort={setSort} r>Hit</Th><Th k="real" sort={sort} onSort={setSort} r title="Shrunk toward his longer history; the range is in the tooltip">Realistic</Th>
              <th className="r hide-s hide-t" title="The Board's line for this market">Book</th>
              {find ? <Th k="cushion" sort={sort} onSort={setSort} r className="hide-s" title="How far past the Board's line this line is (positive = tougher than the book's)">Vs book</Th> : null}
              {hasDefense ? <Th k="oppSoft" sort={sort} onSort={setSort} r className="hide-s" title="Tonight's opponent's defense rank against his position for this market: 1st = the best defense (red), last = the softest (green)">Opp D</Th> : null}
              <Th k="odds" sort={sort} onSort={setSort} r className="hide-s" title="DraftKings' price for this exact line: the Board's, an alt pull, or typed in the Lab">Price</Th>
              <Th k="edge" sort={sort} onSort={setSort} r className="hide-s" title="Realistic rate minus the price's break-even">Edge</Th>
              <th style={{ width: 112 }} />
            </tr></thead>
            <tbody>{sorted.slice(0, 400).map((r) => {
              const e = entryOf(r), tracked = e ? trackedKeys.has(e.id) : false;
              return (
                <React.Fragment key={r.key}><tr>
                  <td><button type="button" className="name trunc linkbtn" style={{ maxWidth: 180 }} onClick={() => onOpenLab(r, rule)} title="Open his ladder in the Trend Lab with this rule's sample">{r.name}</button>
                    <div className="show-s sub"><b>{sideWord(r)}</b> {r.market}</div></td>
                  <td className="hide-s hide-t"><GameTag sport={sportId} game={r.game} /></td>
                  <td className="pick hide-s"><b>{sideWord(r)}</b> <span className="mid">{r.market}</span></td>
                  <td className="r num"><span className="mid">{r.hits}/{r.n}</span> {fPct(r.rate, 0)}</td>
                  <td className="r num" style={{ fontWeight: 640 }} title={r.range ? `Range ${fPct(r.range[0], 0)} to ${fPct(r.range[1], 0)}` : ""}>{fPct(r.real, 0)}</td>
                  <td className="r num hide-s hide-t">{r.bookLine != null ? (yesNo(r.market) ? "Yes" : lineStr(r.bookLine)) : <span className="dim">–</span>}</td>
                  {find ? <td className={cx("r num hide-s", r.cushion != null ? (r.cushion > 0 ? "pos" : r.cushion < 0 ? "neg" : "mid") : "dim")}>{r.cushion != null ? `${r.cushion > 0 ? "+" : ""}${Number(r.cushion.toFixed(1))}` : "–"}</td> : null}
                  {hasDefense ? <td className={cx("r num hide-s", r.oppTier ? `opp-${r.oppTier}` : "dim")} title={withGoalie(r.oppText, r.goalie, "")}>{r.oppRank != null ? ordinal(r.oppRank) : "–"}<GoalieTag g={r.goalie} /></td> : null}
                  <td className="r num hide-s">{r.odds != null ? <>{fOdds(r.odds)}{r.price && SRC[r.price.src || ""] ? <div className="note">{SRC[r.price.src || ""]}</div> : null}</> : <span className="dim">–</span>}</td>
                  <td className={cx("r num hide-s", r.edge != null ? tone(r.edge) : "dim")} style={{ fontWeight: 620 }} title={r.odds != null ? `At ${fOdds(r.odds)}` : "No price yet: open the Lab to price this line"}>{r.edge != null ? fSigned(r.edge) : "–"}</td>
                  <td className="r"><span className="row" style={{ gap: 4, justifyContent: "flex-end" }}>
                    <span className="hide-s"><Btn sm icon kind="ghost" aria-label="Open in the Trend Lab" title="Open in the Trend Lab" onClick={() => onOpenLab(r, rule)}><FlaskConical /></Btn></span>
                    {e && onOptimize ? <Btn sm icon kind="ghost" aria-label="Add to the Picks optimizer" title={`Add to the Picks optimizer at the realistic rate (${fPct(r.real, 0)})`} onClick={() => onOptimize(e, r.real)}><Sparkles /></Btn> : null}
                    {e ? <TrackBtn compact tracked={tracked} onTrack={() => onTrack(e, note(r))} onUntrack={() => onUntrack(e)} /> : null}
                  </span></td>
                </tr>
                {/* phones: the columns that don't fit (2026-12-30) */}
                <MStripRow cols={12} items={[
                  ["", <GameTag key="g" sport={sportId} game={r.game} />, "mgame"],
                  ["Book", r.bookLine != null ? (yesNo(r.market) ? "Yes" : lineStr(r.bookLine)) : null],
                  find ? ["Vs book", r.cushion != null ? `${r.cushion > 0 ? "+" : ""}${Number(r.cushion.toFixed(1))}` : null, r.cushion > 0 ? "pos" : r.cushion < 0 ? "neg" : ""] : null,
                  hasDefense ? ["Opp D", r.oppRank != null ? <>{ordinal(r.oppRank)}{r.goalie ? <> · <GoalieTag inline g={r.goalie} /></> : null}</> : null, r.oppTier ? `opp-${r.oppTier}` : ""] : null,
                  ["Price", r.odds != null ? <>{fOdds(r.odds)}{r.price && SRC[r.price.src || ""] ? <span className="mk"> {SRC[r.price.src || ""]}</span> : null}</> : null],
                  ["Edge", r.edge != null ? fSigned(r.edge) : null, r.edge != null ? tone(r.edge) : ""],
                ]} /></React.Fragment>
              );
            })}</tbody>
          </table>
        )}
        {sorted.length > 400 ? <div className="note" style={{ padding: 14, textAlign: "center" }}>Showing the first 400 of {sorted.length.toLocaleString()}. Tighten the rule to see the rest.</div> : null}
      </div>
    </>
  );
}
