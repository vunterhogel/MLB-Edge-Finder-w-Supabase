/* Edge Finder interface kit: the shared building blocks every page uses (buttons, selects, tables,
   popovers, toasts, dialogs, team tiles, icons) plus the number formatters. Styling lives in
   ui/styles.css. Nothing here knows about a sport or a model. */
import React, { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { ArrowDown, ArrowUp, Check, ChevronDown, ChevronRight, Menu, Search, X } from "lucide-react";
import { teamColor } from "./teams";

export const cx = (...a) => a.filter(Boolean).join(" ");

/* ---------- formatting ---------- */
const M = "−", DASH = "–";
export const fOdds = (o) => (o == null || o === "" || isNaN(Number(o)) ? DASH : Number(o) > 0 ? `+${Number(o)}` : `${M}${Math.abs(Number(o))}`);
export const fPct = (x, d = 1) => (x == null || isNaN(x) ? DASH : `${(x * 100).toFixed(d)}%`);
export const fSigned = (x, d = 1) => (x == null || isNaN(x) ? DASH : `${x > 0 ? "+" : x < 0 ? M : ""}${Math.abs(x * 100).toFixed(d)}%`);
export const fUnits = (x, d = 2) => (x == null || isNaN(x) ? DASH : `${x > 0 ? "+" : x < 0 ? M : ""}${Math.abs(x).toFixed(d)}u`);
export const fNum = (x, d = 1) => (x == null || x === "" || isNaN(Number(x)) ? DASH : Number(x).toFixed(d));
export const fDelta = (x, d = 2) => (x == null || isNaN(x) ? "" : `${x > 0 ? "+" : x < 0 ? M : ""}${Math.abs(x).toFixed(d)}`);
export const tone = (x) => (x == null || isNaN(x) || Math.abs(x) < 1e-9 ? "mid" : x > 0 ? "pos" : "neg");
export const fDay = (ymd) => { if (!ymd) return ""; const [y, m, d] = String(ymd).split("-").map(Number); if (!y || !m || !d) return String(ymd); return new Date(y, m - 1, d).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" }); };
export const fTime = (iso) => { const t = iso ? new Date(iso) : null; return t && !isNaN(t.getTime()) ? t.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : ""; };
export const todayYmd = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
export const cmp = (k, d) => (a, b) => { const x = a[k], y = b[k]; if (x == null && y == null) return 0; if (x == null) return 1; if (y == null) return -1; return (typeof x === "string" ? x.localeCompare(y) : x - y) * d; };
export const cap = (s) => (s ? String(s)[0].toUpperCase() + String(s).slice(1) : "");
// "Over 1.5" / "Yes" / a game-line pick, in plain words
export function pickLabel(e, { isLineType, isYesNoType }) {
  if (isLineType && isLineType(e.type)) return e.side === "over" ? `Over ${e.line}` : e.side === "under" ? `Under ${e.line}` : (e.name || cap(e.side));
  if (isYesNoType && isYesNoType(e.type)) return e.side === "over" ? "Yes" : "No";
  return `${e.side === "over" ? "Over" : e.side === "under" ? "Under" : cap(e.side)} ${e.line}`;
}

/* ---------- small saved settings ---------- */
export const readLS = (k, fb) => { try { const v = localStorage.getItem(k); return v == null ? fb : JSON.parse(v); } catch { return fb; } };
export const writeLS = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ } };

/* ---------- app chrome state: theme, sidebar, toasts, confirm dialog ---------- */
const chrome = { v: 0, theme: readLS("ef_theme_v1", "dark"), navMin: readLS("ef_nav_min_v1", false), navOpen: false, toasts: [], dialog: null };
const subs = new Set();
const bump = () => { chrome.v++; subs.forEach((f) => f()); };
export function useChrome() { useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => chrome.v); return chrome; }
export function applyTheme() {
  try {
    document.documentElement.dataset.theme = chrome.theme;
    // the phone's status bar and app switcher follow the theme (Add to Home Screen)
    const m = document.querySelector('meta[name="theme-color"]');
    if (m) m.setAttribute("content", chrome.theme === "light" ? "#f4f5f7" : "#0e1012");
  } catch { /* ignore */ }
}
export function setTheme(t) { chrome.theme = t; writeLS("ef_theme_v1", t); applyTheme(); bump(); }
export function setNavMin(v) { chrome.navMin = v; writeLS("ef_nav_min_v1", v); bump(); }
export function setNavOpen(v) { chrome.navOpen = v; bump(); }
let toastId = 0;
// toast("Tracked 12 plays") or toast("Removed bet", undoFn)
// action: { label, fn }, a link-style button (e.g. "Open the optimizer")
export function toast(text, undo = null, action = null) {
  const id = ++toastId;
  chrome.toasts = [...chrome.toasts, { id, text, undo, action }]; bump();
  setTimeout(() => dismissToast(id), undo || action ? 7000 : 3600);
}
export function dismissToast(id) { if (!chrome.toasts.some((t) => t.id === id)) return; chrome.toasts = chrome.toasts.filter((t) => t.id !== id); bump(); }
// in-app replacement for window.confirm: confirmDialog({ title, body, confirm, cancel, danger, onConfirm })
export function confirmDialog(d) { chrome.dialog = d; bump(); }
const closeDialog = () => { chrome.dialog = null; bump(); };
// cancel: close, and tell the caller (Escape, the scrim and the Cancel button all count)
const cancelDialog = () => { const d = chrome.dialog; closeDialog(); if (d && d.onCancel) d.onCancel(); };

export function Toasts() {
  const c = useChrome();
  return (
    <div className="toasts" role="status" aria-live="polite">
      {c.toasts.map((t) => (
        <div className="toast" key={t.id}>
          <span className="grow">{t.text}</span>
          {t.undo ? <button type="button" onClick={() => { t.undo(); dismissToast(t.id); }}>Undo</button> : null}
          {t.action ? <button type="button" onClick={() => { t.action.fn(); dismissToast(t.id); }}>{t.action.label}</button> : null}
          <button type="button" className="dim" aria-label="Dismiss" onClick={() => dismissToast(t.id)} style={{ color: "var(--ink-3)" }}><X size={14} /></button>
        </div>
      ))}
    </div>
  );
}
/* A dialog: title, body text, optional content (any element), optional text input (d.input: { label,
   placeholder, value, type }) whose value goes to onConfirm, and onCancel for Escape / the scrim / Cancel. */
export function DialogHost() {
  const c = useChrome(), d = c.dialog;
  const [text, setText] = useState("");
  useEffect(() => { setText(d && d.input ? d.input.value || "" : ""); }, [d]);
  useEffect(() => { if (!d) return; const k = (e) => { if (e.key === "Escape") cancelDialog(); }; document.addEventListener("keydown", k); return () => document.removeEventListener("keydown", k); }, [d]);
  if (!d) return null;
  const confirm = () => { closeDialog(); if (d.onConfirm) d.onConfirm(d.input ? text.trim() : undefined); };
  return (
    <div className="scrim" onPointerDown={(e) => { if (e.target === e.currentTarget) cancelDialog(); }}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label={d.title}>
        <h2>{d.title}</h2>
        {d.body ? <p>{d.body}</p> : null}
        {d.content || null}
        {d.input ? <input className="field" style={{ width: "100%", marginTop: 12 }} aria-label={d.input.label} placeholder={d.input.placeholder || ""} type={d.input.type || "text"} autoFocus value={text}
          onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && text.trim()) confirm(); }} /> : null}
        <footer>
          {d.onConfirm ? <Btn onClick={cancelDialog}>{d.cancel || "Cancel"}</Btn> : null}
          <Btn kind={d.danger ? "danger" : "primary"} autoFocus={!d.input} disabled={!!d.input && !text.trim()} onClick={confirm}>{d.confirm || "OK"}</Btn>
        </footer>
      </div>
    </div>
  );
}
export const MenuBtn = () => <Btn icon kind="ghost" className="menu-btn" aria-label="Open menu" onClick={(e) => { e.stopPropagation(); setNavOpen(true); }}><Menu /></Btn>;

/* ---------- controls ---------- */
export function Btn({ kind = "", sm = false, icon = false, on = false, className = "", ...p }) {
  return <button type="button" className={cx("btn", kind, sm && "sm", icon && "icon", on && "on", className)} {...p} />;
}
export function Seg({ value, onChange, options, label }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map((o) => { const [v, l] = Array.isArray(o) ? o : [o, o]; return <button type="button" key={v} className={value === v ? "on" : ""} aria-pressed={value === v} onClick={() => onChange(v)}>{l}</button>; })}
    </div>
  );
}
export function Switch({ on, onChange, children, title }) {
  return <button type="button" role="switch" aria-checked={on} title={title} className={cx("sw", on && "on")} onClick={() => onChange(!on)}><i />{children}</button>;
}
export function SearchField({ value, onChange, placeholder, width = 220, sm = false, onEnter = null }) {
  return (
    <label className={cx("field", sm && "sm")} style={{ width }}>
      <Search />
      <input value={value} onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && onEnter) onEnter(); }} placeholder={placeholder} aria-label={placeholder} />
      {value ? <button type="button" aria-label="Clear search" onClick={() => onChange("")}><X /></button> : null}
    </label>
  );
}
// options: ["a", "b"] or [["value", "Label"], ...]
export function Select({ value, onChange, options, label, sm = false, width, title }) {
  return (
    <select className={cx("field", sm && "sm")} style={{ width }} value={value} aria-label={label} title={title || label} onChange={(e) => onChange(e.target.value)}>
      {options.map((o) => { const [v, l] = Array.isArray(o) ? o : [o, o]; return <option key={v} value={v}>{l}</option>; })}
    </select>
  );
}
// a labelled field in a filter popover or form
export const Field = ({ label, children, title }) => <label className="frow" title={title}><span>{label}</span>{children}</label>;
export const TextIn = ({ value, onChange, placeholder = "any", width, num = true, ...p }) => <input className={cx("field sm", num && "num")} style={{ width }} value={value} placeholder={placeholder} inputMode={num ? "decimal" : undefined} onChange={(e) => onChange(e.target.value)} {...p} />;
/* A popover (filters, menus, pickers). It renders on top of the page (a portal), placed under its button and kept
   inside the screen, so a scrolling table or toolbar can never cut it off. On a phone it opens as a sheet from the
   bottom of the screen. */
const OPEN_POPS = [];
export function Pop({ button, children, right = false, width }) {
  const [open, setOpen] = useState(false), ref = useRef(null), popRef = useRef(null);
  const [pos, setPos] = useState(null);
  useEffect(() => {
    if (!open) return;
    const me = { pop: popRef };
    OPEN_POPS.push(me);
    // a click inside this popover, its button, or a popover opened from inside it (a picker in a filter panel) keeps it open
    const inside = (t) => (ref.current && ref.current.contains(t)) || OPEN_POPS.slice(OPEN_POPS.indexOf(me)).some((o) => o.pop.current && o.pop.current.contains(t));
    const h = (e) => { if (!inside(e.target)) setOpen(false); };
    const k = (e) => { if (e.key === "Escape" && OPEN_POPS[OPEN_POPS.length - 1] === me) setOpen(false); };
    document.addEventListener("pointerdown", h); document.addEventListener("keydown", k);
    return () => { document.removeEventListener("pointerdown", h); document.removeEventListener("keydown", k); OPEN_POPS.splice(OPEN_POPS.indexOf(me), 1); };
  }, [open]);
  // place it: under the button, flipped above when there's more room there, clamped to the screen
  useLayoutEffect(() => {
    if (!open) { setPos(null); return; }
    const place = () => {
      const b = ref.current && ref.current.getBoundingClientRect(), el = popRef.current;
      if (!b || !el) return;
      const W = window.innerWidth, H = window.innerHeight, M = 8;
      if (W <= 600) { setPos({ sheet: true }); return; }
      const w = Math.min(el.offsetWidth, W - 2 * M);
      let left = right ? b.right - w : b.left;
      left = Math.max(M, Math.min(left, W - M - w));
      const below = H - b.bottom - M - 6, above = b.top - M - 6;
      const up = el.scrollHeight > below && above > below;
      const maxH = Math.max(160, up ? above : below);
      setPos(up ? { left, bottom: H - b.top + 6, maxH } : { left, top: b.bottom + 6, maxH });
    };
    place();
    const onMove = () => place();
    window.addEventListener("resize", onMove); window.addEventListener("scroll", onMove, true);
    return () => { window.removeEventListener("resize", onMove); window.removeEventListener("scroll", onMove, true); };
  }, [open, right]);
  const style = pos && pos.sheet ? {} : { width, left: pos ? pos.left : -9999, top: pos ? pos.top : 0, bottom: pos ? pos.bottom : undefined, maxHeight: pos ? pos.maxH : undefined, visibility: pos ? "visible" : "hidden" };
  return (
    <span className="pop-wrap" ref={ref}>
      {button(open, () => setOpen((o) => !o))}
      {open ? createPortal(<>
        {pos && pos.sheet ? <div className="pop-scrim" onPointerDown={() => setOpen(false)} /> : null}
        <div ref={popRef} className={cx("pop", pos && pos.sheet && "sheet")} style={style as React.CSSProperties}>{typeof children === "function" ? children(() => setOpen(false)) : children}</div>
      </>, document.body) : null}
    </span>
  );
}
// pick several values from a list (games, categories, books)
export function MultiPick({ label, selected, options, labels = null, onChange }) {
  const lab = (o) => (labels && labels[o] != null ? labels[o] : o);
  const summary = selected.length === 0 ? label : selected.length === 1 ? lab(selected[0]) : `${label}: ${selected.length}`;
  return (
    <Pop width={240} button={(open, t) => <Btn on={open || selected.length > 0} onClick={t}><span className="trunc" style={{ maxWidth: 150 }}>{summary}</span><ChevronDown /></Btn>}>
      <div style={{ maxHeight: 280, overflow: "auto", display: "grid", gap: 2 }}>
        {options.length === 0 ? <span className="note">Nothing to pick yet.</span> : null}
        {options.map((o) => { const on = selected.includes(o); return (
          <button type="button" className="menu-item" key={o} onClick={() => onChange(on ? selected.filter((x) => x !== o) : [...selected, o])}>{on ? <Check size={14} /> : <span style={{ width: 14 }} />}<span className="trunc">{lab(o)}</span></button>
        ); })}
      </div>
      {selected.length ? <Btn sm kind="ghost" onClick={() => onChange([])}>Clear</Btn> : null}
    </Pop>
  );
}

/* ---------- data display ---------- */
export const Team = ({ sport, ab, lg = false }) => <span className={cx("team", lg && "lg")} style={teamColor(sport, ab)}>{ab}</span>;
export function GameTag({ sport, game }) {
  const parts = String(game || "").split("@");
  if (parts.length !== 2) return <span className="mid">{game}</span>;
  return <span className="row" style={{ gap: 4 }}><Team sport={sport} ab={parts[0].trim()} /><span className="dim" style={{ fontSize: 11 }}>@</span><Team sport={sport} ab={parts[1].trim()} /></span>;
}
/* a page's own sections below the top tabs (e.g. Trends: Player trends / Screener / Defense vs position):
   navigation, so it reads as tabs, not as a filter */
export function SubNav({ value, onChange, options, label }) {
  return (
    <nav className="subnav" aria-label={label}>
      {options.map(([k, l]) => <button key={k} type="button" className={cx("subtab", value === k && "on")} aria-current={value === k ? "page" : undefined} onClick={() => onChange(k)}>{l}</button>)}
    </nav>
  );
}
export const Badge = ({ kind = "", children, title }) => <span className={cx("badge", kind)} title={title}>{children}</span>;
export function StatusBadge({ status }) {
  const map = { open: ["line", "Open"], won: ["won", "Won"], lost: ["lost", "Lost"], push: ["", "Push"], void: ["", "Void"] };
  const [k, l] = map[status] || ["", cap(status)];
  return <Badge kind={k}>{l}</Badge>;
}
// sortable column header. sort = { k, d } with d = 1 ascending, -1 descending
export function Th({ k, sort, onSort, r = false, c = false, children, className = "", title, style }) {
  if (!k) return <th className={cx(r && "r", c && "c", className)} title={title} style={style}>{children}</th>;
  const on = sort.k === k;
  return (
    <th className={cx(r && "r", c && "c", on && "sorted", className)} aria-sort={on ? (sort.d > 0 ? "ascending" : "descending") : "none"} title={title} style={style}>
      <button type="button" onClick={() => onSort({ k, d: on ? -sort.d : -1 })}>{children}{on ? (sort.d > 0 ? <ArrowUp /> : <ArrowDown />) : null}</button>
    </th>
  );
}
export const Expander = ({ open, onClick, label }) => <button type="button" className="exp" aria-expanded={open} aria-label={label} title={label} onClick={onClick}><ChevronRight style={open ? { transform: "rotate(90deg)" } : undefined} /></button>;
/* Edge as a number plus a diverging bar: the market is the centre tick, the bar runs toward the model. */
/* Phones (2026-12-30): a list row's columns that don't fit become a strip of small labeled chips under the name, so
   everything the desktop table shows is still there. items: [label, value, className?]; empty values are left out. */
export function MStrip({ items }) {
  const xs = items.filter((x) => x && x[1] != null && x[1] !== "" && x[1] !== false);
  return xs.length ? <div className="mstrip">{xs.map(([k, v, cls], i) => <span key={i} className={cx("mchip", cls)}>{k ? <span className="mk">{k}</span> : null}{v}</span>)}</div> : null;
}
/* the same strip as its own full-width table row under the row it belongs to (phones only) */
export function MStripRow({ cols, items, lead = 0 }) {
  const xs = items.filter((x) => x && x[1] != null && x[1] !== "" && x[1] !== false);
  return xs.length ? <tr className="mstrip-row">{lead ? <td colSpan={lead} /> : null}<td colSpan={cols - lead}><MStrip items={xs} /></td></tr> : null;
}
/* Phones: column headers can't be tapped to sort, so each list's Filters sheet gets this. fields: [key, label] */
export function SortPicker({ sort, onSort, fields, label = "Sort by" }) {
  return (
    <span className="row" style={{ gap: 6, flexWrap: "nowrap" }}>
      <Select sm label={label} value={sort.k} onChange={(k) => onSort({ k, d: sort.k === k ? sort.d : -1 })} options={fields.some(([k]) => k === sort.k) ? fields : [[sort.k, "Sorted by a column"], ...fields]} />
      <Btn sm icon kind="ghost" aria-label={sort.d > 0 ? "Low to high. Tap for high to low." : "High to low. Tap for low to high."} title={sort.d > 0 ? "Low to high" : "High to low"} onClick={() => onSort({ k: sort.k, d: -sort.d })}>{sort.d > 0 ? <ArrowUp /> : <ArrowDown />}</Btn>
    </span>
  );
}
export function Edge({ value, scale = 0.12, digits = 1 }) {
  const w = Math.min(50, (Math.abs(value || 0) / scale) * 50);
  return (
    <span className="edge">
      <span className={cx("num", tone(value))}>{fSigned(value, digits)}</span>
      <span className="edgebar" aria-hidden="true"><i className={value >= 0 ? "p" : "n"} style={{ width: `${w}%` }} /></span>
    </span>
  );
}
export const HBar = ({ value, max = 1, width = 72, color }) => <span className="hbar" style={{ width }} aria-hidden="true"><i style={{ width: `${Math.max(0, Math.min(1, (value || 0) / max)) * 100}%`, background: color }} /></span>;
export const Stat = ({ k, v, s, cls = "", title }) => <div className="stat" title={title}><div className="k">{k}</div><div className={cx("v", cls)}>{v}</div>{s ? <div className="s">{s}</div> : null}</div>;
export function Panel({ title, sub, actions, children, flush = false, style, className = "" }) {
  return (
    <section className={cx("panel", className)} style={style}>
      {title ? <header><div className="grow"><h2>{title}</h2>{sub ? <p>{sub}</p> : null}</div>{actions}</header> : null}
      {flush ? children : <div className="body">{children}</div>}
    </section>
  );
}
export const Empty = ({ title, children, action }) => <div className="empty"><b>{title}</b>{children ? <div style={{ maxWidth: 520 }}>{children}</div> : null}{action}</div>;
export const Banner = ({ kind = "warn", children, onClose = null }) => <div className={cx("banner", kind)}><span className="grow">{children}</span>{onClose ? <button type="button" aria-label="Dismiss" onClick={onClose}><X size={14} /></button> : null}</div>;

/* ---------- marks ---------- */
// Edge Finder's EF monogram (Hunter's logo, 2026-12-30), traced to an exact outline. currentColor, so it's white on
// the dark theme and ink on the light one. The same outline makes the favicon and the home-screen icons in public/.
export const LOGO_PATH = "M0 0 1435 0 1325.5 164.5 802 164.5 802 329 1249 329 1139.5 493 802 493 802 823 181 823 290.5 657.5 630 657.5 630 493 293.5 493 184 329 630 329 630 164.5 109.5 164.5Z";
export const Logo = () => (
  <svg className="mark" viewBox="0 0 1435 823" aria-hidden="true"><path d={LOGO_PATH} fill="currentColor" /></svg>
);
const I = (p) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...p} />;
export function SportIcon({ sport, size = 17 }) {
  const s = { width: size, height: size, flex: "none" };
  if (sport === "mlb") return <I style={s}><circle cx="12" cy="12" r="9" /><path d="M6.2 5.2c2.4 2 2.4 11.6 0 13.6M17.8 5.2c-2.4 2-2.4 11.6 0 13.6" /></I>;
  if (sport === "nfl") return <I style={s}><path d="M4 20c-1-7 3-15 16-16 1 7-3 15-16 16z" /><path d="M9.5 14.5l5-5M11 11l2 2" /></I>;
  if (sport === "nba") return <I style={s}><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3v18M5.6 5.6c3 2.8 3 10 0 12.8M18.4 5.6c-3 2.8-3 10 0 12.8" /></I>;
  if (sport === "nhl") return <I style={s}><path d="M5 4l6 12c.6 1.3 1.6 2 3 2h6v3h-7c-2.2 0-3.8-1-4.700-3L3 6" /><ellipse cx="18" cy="13" rx="3" ry="1.3" /></I>;
  return <I style={s}><rect x="4" y="5" width="16" height="14" rx="2" /><path d="M8 5v14M16 5v14" /></I>;
}
export const SportTag = ({ sport, label, icon = false }) => <span className="row mid" style={{ gap: 6 }} title={label}><SportIcon sport={sport} size={15} />{icon ? null : label}</span>;
