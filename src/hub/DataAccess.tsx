/* Sidebar: "Data and access". Your odds access code, sync across devices (core/syncSetup.ts, 2026-12-26), the shared
   odds-pull switch (owner's code only), and moving all of this browser's data by file (core/transfer.ts). */
import React, { useEffect, useState } from "react";
import { HardDriveDownload, HardDriveUpload, KeyRound, RefreshCw } from "lucide-react";
import { getAccessCode, setAccessCode } from "../core/odds";
import { exportAll, importAll } from "../core/transfer";
import { getPullSettings, nextMonthStartET, setPullSettings, switchOwner, syncNow, useSyncStatus, type PullSettings } from "../core/syncSetup";
import { Btn, Seg, Select, confirmDialog, toast } from "../ui/kit";

const FOREVER = "2099-01-01T05:00:00.000Z";
const isPaused = (iso: string | null) => !!iso && Date.parse(iso) > Date.now();
const untilText = (iso: string | null) => !iso ? "" : Date.parse(iso) > Date.parse("2090-01-01") ? "until you turn them back on" : `until ${new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}`;
const agoText = (iso: string | null) => { if (!iso) return "not yet"; const m = Math.round((Date.now() - Date.parse(iso)) / 60000); return m < 1 ? "just now" : `${m} min ago`; };

function SyncSection() {
  const st = useSyncStatus();
  const code = getAccessCode();
  return (
    <div className="grid" style={{ gap: 6 }}>
      <div className="label">Sync across devices</div>
      <p className="note">Your bets, parlays, optimizer card, presets, board logs and snapshots follow your access code to every device you use. Each code's data is its own.</p>
      {st.switched ? (
        <div className="grid" style={{ gap: 8 }}>
          <p className="note" style={{ color: "var(--warn)" }}>This device has been syncing as {st.switched.from}, and the code now belongs to {st.switched.to}. Sync is paused so the two don't mix.</p>
          <div className="row wrap">
            <Btn onClick={() => void switchOwner(false)}>Replace with {st.switched.to}'s data</Btn>
            <Btn kind="ghost" onClick={() => void switchOwner(true)}>Move this device's data to {st.switched.to}</Btn>
          </div>
        </div>
      ) : (
        <div className="row wrap" style={{ alignItems: "center" }}>
          <span className="note grow">{!code ? "Add your access code above to turn sync on." : st.error ? st.error : st.owner ? `Synced as ${st.owner}, ${agoText(st.at)}.` : st.busy ? "Syncing…" : "Waiting for the first sync."}</span>
          <Btn sm disabled={!code || st.busy} onClick={() => void syncNow("manual").then(() => toast("Synced."))}><RefreshCw />{st.busy ? "Syncing…" : "Sync now"}</Btn>
        </div>
      )}
    </div>
  );
}

function PullsSection() {
  const [s, setS] = useState<PullSettings | null>(null);
  const [err, setErr] = useState("");
  const [until, setUntil] = useState("month");
  const [saving, setSaving] = useState(false);
  // the duration picker starts at whatever the server has (a pause past 2090 is "until I turn them back on")
  const load = (r: PullSettings) => { setS(r); const p = r.manualPausedUntil || r.autoPausedUntil; if (isPaused(p)) setUntil(new Date(p!).getUTCFullYear() >= 2090 ? "forever" : "month"); };
  useEffect(() => { if (getAccessCode()) getPullSettings().then(load).catch((e) => setErr(e.message)); }, []);
  if (!getAccessCode()) return null;
  const mode = !s ? null : isPaused(s.manualPausedUntil) ? "off" : isPaused(s.autoPausedUntil) ? "manual" : "auto";
  const pausedUntil = s ? (mode === "off" ? s.manualPausedUntil : s.autoPausedUntil) : null;
  async function choose(next: string, dur = until) {
    const t = dur === "month" ? nextMonthStartET() : FOREVER;
    setSaving(true);
    try {
      const r = await setPullSettings(next === "auto" ? { autoPausedUntil: null, manualPausedUntil: null } : next === "manual" ? { autoPausedUntil: t, manualPausedUntil: null } : { autoPausedUntil: t, manualPausedUntil: t });
      load(r);
      const howLong = dur === "forever" ? " until you turn them back on" : " until the 1st";
      toast(next === "auto" ? "Automatic and manual odds pulls are on." : next === "manual" ? `Automatic pulls paused${howLong}. Manual pulls still work.` : `All odds pulls paused${howLong}. No credits will be spent.`);
    } catch (e) { toast(`Couldn't change it: ${(e as Error).message}`); }
    setSaving(false);
  }
  return (
    <div className="grid" style={{ gap: 6 }}>
      <div className="label">Odds pulls</div>
      <p className="note">Automatic pulls run about 3 hours and 30 minutes before each game. The Odds API plan is shared with PropLeague, so pulls can be paused for everyone using Edge Finder.</p>
      {err ? <p className="note">{err}</p> : !s ? <p className="note">Loading…</p> : s.admin ? (
        <div className="grid" style={{ gap: 8 }}>
          <Seg label="Odds pulls" value={mode} onChange={(v) => { if (!saving && v !== mode) void choose(v); }} options={[["auto", "Automatic + manual"], ["manual", "Manual only"], ["off", "Paused"]]} />
          <div className="row wrap" style={{ alignItems: "center" }}>
            <span className="note">When pausing:</span>
            <Select sm label="How long to pause" value={until} onChange={(v) => { setUntil(v); if (mode !== "auto" && !saving) void choose(mode, v); }} options={[["month", "Until the 1st (plan resets)"], ["forever", "Until I turn them back on"]]} />
          </div>
          {mode !== "auto" ? <p className="note">{mode === "off" ? "No pulls" : "No automatic pulls"} {untilText(pausedUntil)}.</p> : null}
        </div>
      ) : (
        <p className="note">{mode === "auto" ? "Automatic and manual pulls are on." : mode === "manual" ? `Automatic pulls are paused ${untilText(pausedUntil)}. Manual pulls work.` : `All pulls are paused ${untilText(pausedUntil)}.`} Only the owner's code can change this.</p>
      )}
    </div>
  );
}

function download(text: string, name: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const a = document.createElement("a"); a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function Panel() {
  const [code, setCode] = useState(getAccessCode());
  const [busy, setBusy] = useState("");
  const saveCode = () => { setAccessCode(code); toast(code.trim() ? "Access code saved in this browser." : "Access code removed from this browser."); if (code.trim()) void syncNow("manual"); };
  async function downloadAll() {
    setBusy("Packing");
    try {
      const data = await exportAll();
      const rows = data.dbs.reduce((a, d) => a + d.stores.reduce((b, s) => b + s.entries.reduce((c, [, v]) => c + (Array.isArray(v) ? v.length : v && typeof v === "object" && Array.isArray((v as { rows?: unknown[] }).rows) ? (v as { rows: unknown[] }).rows.length : 1), 0), 0), 0);
      download(JSON.stringify(data), `edge-finder-all-data-${new Date().toISOString().slice(0, 10)}.json`);
      toast(`Downloaded ${Object.keys(data.local).length} settings and lists and ${rows.toLocaleString()} board log and snapshot rows.`);
    } catch (e) { toast(`Couldn't pack the data: ${(e as Error).message}`); }
    setBusy("");
  }
  function restoreAll(file: File | undefined) {
    if (!file) return;
    setBusy("Restoring");
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const r = await importAll(JSON.parse(String(reader.result)));
        toast(`Restored ${r.keys} settings and lists and ${r.dbRows.toLocaleString()} board log and snapshot rows. Reloading.`);
        setTimeout(() => location.reload(), 1200);
      } catch (e) { toast(`Couldn't restore: ${(e as Error).message}`); setBusy(""); }
    };
    reader.onerror = () => { toast("Couldn't read that file."); setBusy(""); };
    reader.readAsText(file);
  }
  return (
    <div className="grid" style={{ gap: 16, marginTop: 4 }}>
      <div className="grid" style={{ gap: 6 }}>
        <div className="label">Odds access code</div>
        <p className="note">Odds pulls spend a shared Odds API plan, so each person has their own code. It stays in this browser.</p>
        <div className="row">
          <input className="field grow" aria-label="Access code" placeholder="EF-XXXX-XXXX" value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") saveCode(); }} />
          <Btn onClick={saveCode}><KeyRound />Save</Btn>
        </div>
      </div>
      <SyncSection />
      <PullsSection />
      <div className="grid" style={{ gap: 6 }}>
        <div className="label">Back up to a file</div>
        <p className="note">A copy of everything in this browser, as one file. Restoring merges: nothing already here is lost.</p>
        <div className="row wrap">
          <Btn disabled={!!busy} onClick={downloadAll}><HardDriveDownload />{busy === "Packing" ? "Packing…" : "Download all data"}</Btn>
          <label className="btn filebtn" tabIndex={0} aria-disabled={!!busy}><HardDriveUpload />{busy === "Restoring" ? "Restoring…" : "Restore all data"}
            <input type="file" accept="application/json,.json" disabled={!!busy} onChange={(e) => { restoreAll(e.target.files ? e.target.files[0] : undefined); e.target.value = ""; }} />
          </label>
        </div>
      </div>
    </div>
  );
}

export const openDataAccess = () => confirmDialog({ title: "Data and access", content: <Panel />, confirm: "Done" });
