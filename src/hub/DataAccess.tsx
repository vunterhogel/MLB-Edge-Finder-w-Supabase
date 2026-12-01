/* Sidebar: "Data and access". Your odds access code, and moving all of this browser's data to another site
   address or device (core/transfer.ts). */
import React, { useState } from "react";
import { HardDriveDownload, HardDriveUpload, KeyRound } from "lucide-react";
import { getAccessCode, setAccessCode } from "../core/odds";
import { exportAll, importAll } from "../core/transfer";
import { Btn, confirmDialog, toast } from "../ui/kit";

function download(text: string, name: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const a = document.createElement("a"); a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function Panel() {
  const [code, setCode] = useState(getAccessCode());
  const [busy, setBusy] = useState("");
  const saveCode = () => { setAccessCode(code); toast(code.trim() ? "Access code saved in this browser." : "Access code removed from this browser."); };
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
      <div className="grid" style={{ gap: 6 }}>
        <div className="label">Move your data</div>
        <p className="note">Everything is stored in this browser, separately for each site address. To move to a new address or device, download here and restore there. Restoring merges: nothing already there is lost.</p>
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
