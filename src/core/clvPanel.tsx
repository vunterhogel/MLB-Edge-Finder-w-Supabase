/* Model page: the closing-line scoreboard (core/clv.ts), read from this sport's snapshot store. */
import React, { useEffect, useMemo, useState } from "react";
import { RefreshCw } from "lucide-react";
import { Badge, Btn, Empty, Panel, cx, fDay, fNum, fPct, tone } from "../ui/kit";
import { CLOSE_MINS, clvReport, type ClvReport, type ClvStat } from "./clv";

const pts = (x: number | null | undefined, d = 2) => (x == null || !Number.isFinite(x) ? "–" : `${x > 0 ? "+" : x < 0 ? "−" : ""}${fNum(Math.abs(x) * 100, d)}`);
const se = (x: number) => (Number.isFinite(x) ? `±${fNum(x * 100, 2)}` : "");
// how sure: the estimate over its standard error
function Verdict({ s }: { s: ClvStat | null }) {
  if (!s || s.n < 30 || !Number.isFinite(s.moveSe) || s.moveSe <= 0) return <span className="note">{s && s.n < 30 ? "too few" : ""}</span>;
  const z = s.move / s.moveSe;
  return z >= 2 ? <Badge kind="won" title={`${fNum(z, 1)} standard errors toward this side`}>Market follows</Badge>
    : z <= -2 ? <Badge kind="lost" title={`${fNum(-z, 1)} standard errors away from this side`}>Market disagrees</Badge>
    : <span className="note" title={`${fNum(z, 1)} standard errors`}>not yet clear</span>;
}

export function ClosingLinePanel({ sport }: { sport: { storage: { snapshots?: { loadAll: () => Promise<unknown[]> } }; meta: { title: string } } }) {
  const store = sport.storage.snapshots;
  const [rows, setRows] = useState<unknown[] | null>(null);
  const [loading, setLoading] = useState(false);
  const load = () => {
    if (!store) return;
    setLoading(true);
    store.loadAll().then((r) => setRows(r)).catch(() => setRows([])).finally(() => setLoading(false));
  };
  useEffect(load, [store]); // eslint-disable-line react-hooks/exhaustive-deps
  const rep: ClvReport | null = useMemo(() => (rows ? clvReport(rows) : null), [rows]);
  if (!store) return null;
  const lm = rep?.lineMoves;
  return (
    <Panel title="Closing line" sub={`Does the market move toward the side a signal picked? A real edge shows up here within days, long before wins and losses can tell. Graded on prices still seen within ${CLOSE_MINS} minutes of the start.`} flush
      actions={<Btn sm onClick={load} disabled={loading}><RefreshCw />{loading ? "Loading" : "Refresh"}</Btn>}>
      {!rep ? <p className="note" style={{ padding: 16 }}>Loading snapshots…</p> : !rep.graded ? (
        <div style={{ padding: 16 }}><Empty title="No closing prices yet">{rep.selections
          ? `${rep.selections.toLocaleString()} prices stored over ${rep.days.length} day${rep.days.length === 1 ? "" : "s"}, but none was seen within ${CLOSE_MINS} minutes of its start. Pull odds again shortly before games (the automatic pre-game pulls will do this) and they get graded here.`
          : "Snapshots start with your next odds pull. Pull again within an hour of the start to give each price a close."}</Empty></div>
      ) : (<>
        <div className="note" style={{ padding: "10px 20px 0" }}>{rep.graded.toLocaleString()} prices graded from {fDay(rep.days[0]!)} to {fDay(rep.days[rep.days.length - 1]!)}. {rep.noClose.toLocaleString()} had no price near the start (not re-pulled, or the line moved).</div>
        <div style={{ overflowX: "auto" }}><table className="tbl dense">
          <thead><tr><th>Signal</th><th className="r">Plays</th><th className="r" title="Closing no-vig minus opening no-vig for the picked side, in probability points">Market moved</th><th className="r hide-s" title="Share of plays whose no-vig price moved toward the picked side">Moved its way</th><th className="r" title="The opening bet's value at the closing fair price. Above zero beats the close; the vig alone puts it below zero.">Value at close</th><th className="r hide-s">Beat the close</th><th /></tr></thead>
          <tbody>{rep.signals.map((s) => (
            <tr key={s.id}>
              <td title={s.note}><b>{s.label}</b><div className="note" style={{ whiteSpace: "normal" }}>{s.note}</div></td>
              <td className="r num">{s.n.toLocaleString()}</td>
              <td className={cx("r num", tone(s.move))}>{pts(s.move)}<span className="dim"> {se(s.moveSe)}</span></td>
              <td className="r num hide-s">{fPct(s.toward)}</td>
              <td className={cx("r num", tone(s.clvEv))}>{pts(s.clvEv, 1)}%<span className="dim"> {se(s.clvSe)}</span></td>
              <td className="r num hide-s">{fPct(s.beat)}</td>
              <td className="r">{s.id === "all" ? null : <Verdict s={s} />}</td>
            </tr>
          ))}</tbody>
        </table></div>
        {lm && lm.your + lm.against ? <p className="note" style={{ padding: "10px 20px 0" }}>Lines that moved before the start (over/under markets): {lm.your} toward the side, {lm.against} against. On the model's side: {lm.byModel.your} toward, {lm.byModel.against} against. On the consensus side: {lm.byConsensus.your} toward, {lm.byConsensus.against} against.</p> : null}
        <div className="label" style={{ padding: "14px 20px 6px" }}>By market: how far the market moved toward each signal's side (points)</div>
        <div style={{ overflowX: "auto" }}><table className="tbl dense">
          <thead><tr><th>Market</th><th className="r">Prices</th><th className="r">Model's side</th><th /><th className="r">Consensus side</th><th /></tr></thead>
          <tbody>{rep.markets.map((m) => (
            <tr key={m.type}>
              <td className="name">{m.type}</td><td className="r num">{m.all.toLocaleString()}</td>
              <td className={cx("r num", tone(m.model?.move))}>{m.model ? <>{pts(m.model.move)}<span className="dim"> {se(m.model.moveSe)} ({m.model.n})</span></> : "–"}</td><td><Verdict s={m.model} /></td>
              <td className={cx("r num", tone(m.consensus?.move))}>{m.consensus ? <>{pts(m.consensus.move)}<span className="dim"> {se(m.consensus.moveSe)} ({m.consensus.n})</span></> : "–"}</td><td><Verdict s={m.consensus} /></td>
            </tr>
          ))}</tbody>
        </table></div>
        <p className="note" style={{ padding: "10px 20px 14px" }}>"Market follows" means the move is at least two standard errors toward the side (clustered by game). That's the evidence a signal needs before it gets any weight on the board, and then it still goes through the promotion gate.</p>
      </>)}
    </Panel>
  );
}
