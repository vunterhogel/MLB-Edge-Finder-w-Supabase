import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { lazyPage } from "../ui/lazy";
import { BookmarkPlus, Bug, Check, ChevronDown, ChevronLeft, ChevronRight, Download, ListFilter, MoreHorizontal, Plus, RefreshCw, Trash2, X } from "lucide-react";
import { probToAmerican, suggestedUnits } from "./math";
import { applyConsensus, consensusBooks } from "./consensus";
import { annotateEntry } from "./provenance";
import { appliedPulls, fetchServerPull, listServerPulls, pullsForRebuild, saveAppliedPulls } from "./autopull";
import { BoardHead, BoardRow, TrendRow } from "./cards";
import { makeDeltaSignal } from "./signals";
import { Chip, GameDetail, SlateFacts, slateFacts } from "./slate";
import { PlayerAnalysis, PlayerAnalysisIntro } from "./analysis";
import { ModelPage } from "./model";
import { readTarget } from "./lab/target";
// the Trend Lab panel loads the first time a player is opened (2026-12-26: a smaller first download)
const LabPanel = lazyPage(() => import("./lab/LabPanel").then((m) => ({ default: m.LabPanel })));
import { DvpView, seasonTable } from "./lab/DvpView";
import { ScreenerView } from "./lab/ScreenerView";
import { ruleFilter } from "./lab/screener";
import { describeCell, inTier } from "./lab/dvp";
import { DEFAULT_FILTER, filterGames, labGames, ladder, ladderLines, lineAtTarget } from "./lab/engine";
import { altLines as altLinesOf, altMarketKey, fetchAlt, linePrice, saveAlt, usePrices } from "./lab/prices";
import { MAX_CARD, addLabPick } from "../optimizer/picks";
import { getBets, setBets, useBets } from "./betStore";
import { linePatchesFromOdds } from "./bets";
import { betFromEntry, clearBoard, getBoard, peekPullRequest, saveBoard, setLiveCredits, setSlate, takePullRequest } from "./live";
import { clearBoardLog as wipeBoardLog, downloadBoardLogCsv, downloadSnapshotsCsv, settleBoardLog as gradeBoardLog } from "./boardlog";
import { Badge, Banner, Btn, Empty, Expander, Field, MenuBtn, Panel, Pop, SearchField, Seg, Select, SortPicker, SubNav, Switch, Team, TextIn, Th, confirmDialog, cx, fOdds, fPct, fSigned, fTime, readLS, toast, writeLS } from "../ui/kit";

/* SportApp: the shared Edge Finder shell (Slate / Board / Trends / Players / Model).
   Tracked bets and their stats live in the hub (src/hub); this page tracks into the same shared store.
   Everything sport-specific comes from the `sport` adapter (see sports/mlb/adapter.tsx); this file holds
   no sport logic of its own, so every sport looks and behaves the same. */

const TABS = [["slate", "Slate"], ["board", "Board"], ["trends", "Trends"], ["analysis", "Players"], ["log", "Model"]];
// Board filters. Saved per sport (except the search text and the game, which belong to one slate).
const EMPTY_F = { q: "", cls: "all", cat: "all", game: "all", side: "all", minEdge: "", minModel: "", minEV: "", minOdds: "", maxOdds: "", minDelta: "", maxDelta: "", aligned: false, signal: "all", evOnly: false, best: false };
const BUILT_IN_PRESETS = [
  { id: "all", name: "Everything", f: {} },
  { id: "ev", name: "+EV, best side", f: { evOnly: true, best: true } },
  { id: "signal", name: "Strong signal, projection agrees", f: { signal: "strong", aligned: true }, needsSignals: true },
  // sports with no calibrated signal thresholds yet (config.SIGNAL_RULES empty) get this one instead
  { id: "aligned", name: "+EV, projection agrees", f: { evOnly: true, aligned: true }, noSignals: true },
];
const LS_PRESETS = "ef_board_presets_v1", LS_VIEW = "ef_board_view_v1";
const SHARED_FRESH_MIN = 10;   // a shared manual pull this recent stands in for a new one
const CHIP = {
  cls: (v) => (v === "lines" ? "Game lines" : "Player props"), minEV: (v) => `EV at least ${v}%`, minEdge: (v) => `Edge at least ${v}%`, minModel: (v) => `Model at least ${v}%`,
  minOdds: (v) => `No shorter than ${fOdds(Number(v))}`, maxOdds: (v) => `No longer than ${fOdds(Number(v))}`, minDelta: (v) => `Projection gap at least ${v}`, maxDelta: (v) => `Projection gap at most ${v}`,
  aligned: () => "Projection agrees", signal: (v) => (v === "strong" ? "Strong signal" : "Moderate signal or better"),
};
const amToB = (o) => (o > 0 ? o / 100 : 100 / -o);
const getDelta = (e) => (e.proj ?? 0) - parseFloat(e.line ?? 0);
const clock = (iso) => fTime(iso);

/* ============================================================ */
// tab / onTabChange (optional): lets the app frame drive the active tab from the page address
// (#/mlb/board). Without them the shell keeps its own tab state exactly as before.
// when "Clear pulled odds" was used, per sport: the server rebuild leaves pulls from before it alone
const LS_CLEARED = (id) => `ef_board_cleared_v1_${id}`;

export default function SportApp({ sport, tab: routeTab = null, onTabChange = null }) {
  const { ALL_PROPS, BOOKS, BOOK_LABELS, CATEGORY_ORDER, DEFAULT_LINE, ODDS_TESTING_LIMIT, isLineType, matchesQuery, STAT_ORDER, TREND_PROPS } = sport.config;
  const { LS_CREDITS, MODEL_VERSION, appendBoardLog, boardLogReady, getBoardLogSaveError, loadBoardLog, loadBookOverrides, loadCredits, loadShowCoverage, saveBookOverrides, saveShowCoverage } = sport.storage;
  const { fetchSchedule, fetchOddsEvents, fetchEventOdds, matchEvent, oddsDebug, parseEventOdds, parseGameOdds, buildGameLineEntries, searchPlayers, fetchPlayerAnalysisProfile, findPlayerInSlate, buildTrendCard } = sport.api;
  const { projectProp } = sport.model;
  // Every page element is the shared component; a sport supplies only data. Rows get the sport's
  // game-line / yes-no market lists and its calibrated signal thresholds (config.SIGNAL_RULES).
  const isYesNoType = sport.config.isYesNoType || null;
  const getDeltaSignal = useMemo(() => makeDeltaSignal(sport.config.SIGNAL_RULES), [sport]);
  // the projection signal (delta gate) only exists for a sport with calibrated thresholds; without them the column,
  // filter and preset would never show anything, so they're left out rather than shown empty
  const hasSignals = Object.keys(sport.config.SIGNAL_RULES || {}).length > 0;
  const rowCfg = useMemo(() => ({ isLineType, isYesNoType, getDeltaSignal, hasSignals }), [sport, getDeltaSignal, hasSignals]);
  const meta = sport.meta;
  const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  const [date, setDate] = useState(todayStr());
  // previous / next day: shifts by calendar day using Date's own rollover, so month and year
  // boundaries are handled for free.
  function shiftDate(days) {
    setDate((cur) => {
      const [y, m, d] = cur.split("-").map(Number);
      const nd = new Date(y, (m || 1) - 1, d || 1);
      nd.setDate(nd.getDate() + days);
      return `${nd.getFullYear()}-${String(nd.getMonth() + 1).padStart(2, "0")}-${String(nd.getDate()).padStart(2, "0")}`;
    });
  }
  const season = date.slice(0, 4);
  const [games, setGames] = useState([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");
  const [stamp, setStamp] = useState(null);
  const [ownTab, setOwnTab] = useState(routeTab || "slate");
  const tab = routeTab || ownTab;
  const setTab = (k) => { setOwnTab(k); if (onTabChange) onTabChange(k); };
  const [open, setOpen] = useState(null);
  const [detail, setDetail] = useState({});
  const [book, setBook] = useState("draftkings");
  const [bookOverrides, setBookOverrides] = useState(() => loadBookOverrides());
  const [showCoverage, setShowCoverage] = useState(() => loadShowCoverage());
  function toggleShowCoverage() { setShowCoverage((v) => { const n = !v; saveShowCoverage(n); return n; }); }
  function setBookOverride(type, bk) {
    setBookOverrides((prev) => {
      const next = { ...prev };
      if (!bk) delete next[type]; else next[type] = bk;
      saveBookOverrides(next);
      return next;
    });
  }
  const [board, setBoard] = useState({});            // pk -> entries[]
  const [pulledAt, setPulledAt] = useState({});      // pk -> when its odds were pulled
  const [oddsLoading, setOddsLoading] = useState(null);
  const [pullingAll, setPullingAll] = useState(null); // null | { done, total } while "pull all" runs
  const [credits, setCredits] = useState(loadCredits());
  const [pullCost, setPullCost] = useState(null);     // credits the last odds pull used
  const fetchesRef = useRef(0);
  const creditsRef = useRef(credits);
  creditsRef.current = credits;
  const [logRows, setLogRows] = useState(() => loadBoardLog());
  const [boardLogSettling, setBoardLogSettling] = useState(false);
  const [boardLogSettleMsg, setBoardLogSettleMsg] = useState("");
  const [f, setFRaw] = useState(() => ({ ...EMPTY_F, ...readLS(`ef_board_filters_v1_${sport.id}`, {}), q: "", game: "all" }));
  const [boardSort, setBoardSort] = useState({ k: "ev", d: -1 });
  const [boardView, setBoardViewRaw] = useState(() => readLS(LS_VIEW, "flat"));
  const [shown, setShown] = useState(80);
  const [presets, setPresets] = useState(() => readLS(LS_PRESETS, []));
  const [filterSheet, setFilterSheet] = useState(false);   // the phone's Board filter sheet
  useEffect(() => { if (!filterSheet) return; const k = (e) => { if (e.key === "Escape") setFilterSheet(false); }; document.addEventListener("keydown", k); return () => document.removeEventListener("keydown", k); }, [filterSheet]);
  const [presetName, setPresetName] = useState("");
  const setF = (patch) => { setShown(80); setFRaw((p) => { const n = { ...p, ...patch }; const { q: _q, game: _game, ...keep } = n; writeLS(`ef_board_filters_v1_${sport.id}`, keep); return n; }); };
  const setBoardView = (v) => { setBoardViewRaw(v); writeLS(LS_VIEW, v); };
  const [coverage, setCoverage] = useState({});   // pk -> { game, book, returned[], matched[] }
  const [trendSearch, setTrendSearch] = useState("");
  const [trendCatFilter, setTrendCatFilter] = useState("all"); // prop type, mirrors the Board's market filter
  const [trendGameFilter, setTrendGameFilter] = useState("all");
  const [trendSideFilter, setTrendSideFilter] = useState("all"); // all | over | under
  const [trendSplit, setTrendSplit] = useState("recentForm"); // which of the 3 splits the minimum hit rate applies to
  const [trendRecentN, setTrendRecentN] = useState(10); // "recent form" sample size
  const [trendMinHit, setTrendMinHit] = useState("");
  const [trendSourceFilter, setTrendSourceFilter] = useState("all"); // all | book | model
  const [trendSort, setTrendSort] = useState({ k: "recentForm", d: -1 });
  const [trendBulkLoading, setTrendBulkLoading] = useState(null);
  const [labOpen, setLabOpen] = useState(null); // { pk, pid, market, side, line }: the Trend Lab drawer
  const [labTarget, setLabTarget] = useState(readTarget); // target hit rate for the "Clears X%+" column
  // Trend Lab step 2: defense vs position. Built from the season files the model already loads (no credits).
  const [trendsView, setTrendsViewState] = useState(() => readLS(`ef_trends_view_v1_${sport.id}`, "players"));
  const setTrendsView = (v) => { setTrendsViewState(v); writeLS(`ef_trends_view_v1_${sport.id}`, v); };
  const [dvpSrc, setDvpSrc] = useState(null); // { date, src }
  const [dvpLoading, setDvpLoading] = useState(false);
  const [dvpMode, setDvpModeState] = useState(() => readLS(`ef_dvp_mode_v1_${sport.id}`, "exact"));
  const setDvpMode = (m) => { setDvpModeState(m); writeLS(`ef_dvp_mode_v1_${sport.id}`, m); }; // null | { done, total } while a bulk "load trends" pass is running
  const [analysisQuery, setAnalysisQuery] = useState("");
  const [analysisSearching, setAnalysisSearching] = useState(false);
  const [analysisResults, setAnalysisResults] = useState([]);
  const [analysisProfile, setAnalysisProfile] = useState(null);
  const [analysisLoading, setAnalysisLoading] = useState(false);
  const [analysisErr, setAnalysisErr] = useState("");
  const [stakeMode] = useState("flat");      // flat | kelly (default for NEW tracked bets)
  // tracked bets live in the shared per-sport store (core/betStore.ts), so the hub and this page
  // edit the same list; the store saves every change and writes settled results into the board log
  const [myBets, setMyBets] = useBets(sport);
  const [draft, setDraft] = useState(null);
  const [showManual, setShowManual] = useState(false);
  const eventsRef = useRef({ date: null, events: null });
  const inflight = useRef(new Set());

  // The board log lives in IndexedDB and loads async: read it once it is ready.
  // the Model tab reads the stored board log directly: current on open, and live as anything settles or appends
  useEffect(() => {
    boardLogReady.then(() => setLogRows(loadBoardLog()));
    return sport.storage.onBoardLogChange ? sport.storage.onBoardLogChange((rows) => setLogRows(rows)) : undefined;
  }, []);
  useEffect(() => { if (tab === "log") boardLogReady.then(() => setLogRows(loadBoardLog())); }, [tab]);
  useEffect(() => { if (credits != null) { try { localStorage.setItem(LS_CREDITS, String(credits)); } catch { /* ignore */ } } }, [credits]);
  useEffect(() => { setLiveCredits(credits); }, [credits]);
  async function refreshCredits() { try { const ev = await fetchOddsEvents(); if (ev.remaining != null) setCredits(ev.remaining); } catch { /* ignore */ } }
  useEffect(() => { refreshCredits(); /* free /events call, no quota cost; eslint-disable-next-line */ }, []);

  // Odds pulled for a date are kept (core/live.ts), so Refresh and a page reload reload the schedule and
  // stats without throwing the board away. Changing to another date starts that date's board empty.
  async function loadSchedule(d) {
    setLoading(true); setErr(""); setOpen(null); setDetail({});
    const saved = getBoard(sport.id);
    const keep = !!(saved && saved.date === d && saved.board && Object.keys(saved.board).length);
    if (!keep) setFRaw((p) => (p.game === "all" ? p : { ...p, game: "all" }));
    setBoard(keep ? saved.board : {}); setCoverage(keep ? saved.coverage || {} : {}); setPulledAt(keep ? saved.pulledAt || {} : {});
    eventsRef.current = { date: null, events: null };
    try {
      const gs = await fetchSchedule(d); setGames(gs); setStamp(new Date());
      if (!gs.length) setErr("No games on this date.");
    } catch (e) { setErr(`The schedule could not be loaded (${e.message}).`); setGames([]); }
    finally { setLoading(false); }
  }
  useEffect(() => { loadSchedule(date); /* eslint-disable-next-line */ }, [date]);
  useEffect(() => { setSlate(sport.id, { date, games }); /* eslint-disable-next-line */ }, [games]);
  useEffect(() => { if (Object.keys(board).length) saveBoard(sport.id, { date, book, board, coverage, pulledAt }); /* eslint-disable-next-line */ }, [board, coverage, pulledAt]);
  function clearPulledOdds() {
    setBoard({}); setCoverage({}); setPulledAt({}); clearBoard(sport.id);
    try { localStorage.setItem(LS_CLEARED(sport.id), JSON.stringify({ date, at: new Date().toISOString() })); } catch { /* storage unavailable */ }
  }

  async function loadDetail(g) {
    if (detail[g.pk] && detail[g.pk].ready) return detail[g.pk];
    if (inflight.current.has(g.pk)) return null;
    inflight.current.add(g.pk);
    setDetail((p) => ({ ...p, [g.pk]: { loading: true } }));
    const obj = await sport.loadGameDetail(g, { season, date });
    setDetail((p) => ({ ...p, [g.pk]: obj }));
    inflight.current.delete(g.pk);
    return obj;
  }
  async function expand(g) {
    if (open === g.pk) { setOpen(null); return; }
    setOpen(g.pk);
    if (!g.manual) await loadDetail(g);
  }
  /* model game line is read-only (computed from team run env × park) */

  // Trends "load all" button: load games one at a time, not all at once (games.forEach with no
  // await) — the exact lesson from NFL's debugging saga, where firing every game's loadDetail
  // concurrently was suspected (wrongly, as it turned out, but it's still the safer pattern) of
  // tripping a rate limit across hundreds of simultaneous requests. Applied here proactively.
  async function loadTrendsForGames(list) {
    if (trendBulkLoading) return;
    const todo = list.filter((g) => !(detail[g.pk] && detail[g.pk].ready) && !g.manual);
    if (!todo.length) return;
    setTrendBulkLoading({ done: 0, total: todo.length });
    for (let i = 0; i < todo.length; i++) {
      await loadDetail(todo[i]).catch(() => {});
      setTrendBulkLoading({ done: i + 1, total: todo.length });
    }
    setTrendBulkLoading(null);
  }
  // Trends-only: merges the current season's real gamelog with the prior-season fallback (when
  // loadDetail fetched one because the current season's sample was thin) so "last N games" doesn't
  // dead-end at a season boundary early in the year. Pure read of already-fetched state.
  function trendGamelogFor(d, pid) {
    const cur = (d && d.gamelogs && d.gamelogs[pid]) || [];
    const prior = (d && d.priorGamelogs && d.priorGamelogs[pid]) || [];
    if (!cur.length && !prior.length) return null;
    return [...cur, ...prior];
  }


  async function runAnalysisSearch() {
    const q = analysisQuery.trim();
    if (!q) return;
    setAnalysisSearching(true); setAnalysisErr("");
    try {
      const res = await searchPlayers(q, season);
      setAnalysisResults(res);
      if (!res.length) setAnalysisErr(`No ${meta.league} players matched "${q}".`);
    } catch (e) {
      setAnalysisResults([]);
      setAnalysisErr(`Player search failed (${String((e && e.message) || e)}).`);
    } finally { setAnalysisSearching(false); }
  }
  async function selectAnalysisPlayer(player) {
    setAnalysisLoading(true); setAnalysisErr(""); setAnalysisProfile(null);
    try {
      const profile = await fetchPlayerAnalysisProfile(player, season, date);
      setAnalysisProfile(profile);
      const spot = findPlayerInSlate(profile.player.id, games);
      if (spot && !spot.game.manual) await loadDetail(spot.game);
    } catch (e) {
      setAnalysisErr(`Could not load player profile (${String((e && e.message) || e)}).`);
    } finally { setAnalysisLoading(false); }
  }

  function goToAnalysis(player) {
    setAnalysisQuery(player.name || "");
    setAnalysisResults([]);
    setTab("analysis");
    selectAnalysisPlayer(player);
  }

  /* ---- odds fetch for one game -> board entries. Returns an error message, or null when it worked. ---- */
  const autoTypesRef = useRef({});   // pk -> market types the last automatic pull priced (none: last price was manual)
  // the books one pull asks for: the primary book, any per-market override books, and the consensus books
  // (core/consensus.ts): up to 10 books per call costs the same credits as one
  function pullBooks() {
    const validOverrides = Object.fromEntries(Object.entries(bookOverrides).filter(([t, bk]) => bk && bk !== book && BOOKS.some((b) => b.key === bk) && ALL_PROPS.includes(t)));
    const booksNeeded = [...new Set([book, ...Object.values(validOverrides)])];
    return { validOverrides, booksNeeded, consBooks: consensusBooks(booksNeeded) };
  }
  // price one game's odds response (from a manual pull, or an automatic one: core/autopull.ts) and put it on the
  // board; recordOnly stores the snapshots only (an automatic pull from a game that has since started)
  // merge: an automatic pull covers the core stat lines only (supabase odds-collector, markets.json "auto"), so the
  // board keeps its earlier plays of any market type the pull didn't bring back (combos, rare markets), each with
  // its own older price time
  // hydrate: rebuilding the board from a pull saved on the server (no new information), so no snapshot is recorded,
  // and a game that has already started keeps its rows out of the board log (they'd be priced with stats from after
  // the price was captured)
  function priceOdds(g, d, resData, booksNeeded, validOverrides, consBooks, { pricedAt, recordOnly, merge = false, hydrate = false }) {
    const allBms = (resData && resData.bookmakers) || [];
    const dataFor = (keys) => ({ ...resData, bookmakers: allBms.filter((b) => keys.includes(b.key)) });
    const data = dataFor(booksNeeded);
    const dbg = oddsDebug(data, book);
    // rows are parsed per book, then merged type by type: a type with an override sources its rows
    // from that book instead of the primary one, but only when the primary book is missing that market.
    const rowsByBook = {}; for (const bk of booksNeeded) rowsByBook[bk] = parseEventOdds(data, bk);
    const rows = [];
    for (const t of ALL_PROPS) {
      const overrideBook = validOverrides[t];
      const primaryHasIt = (rowsByBook[book] || []).some((r) => r.type === t);
      const effectiveBook = overrideBook && !primaryHasIt ? overrideBook : book;
      const bkRows = (rowsByBook[effectiveBook] || []).filter((r) => r.type === t);
      for (const r of bkRows) rows.push({ ...r, srcBook: effectiveBook });
    }
    const hrOverrideBook = validOverrides[meta.diagnosticsType];
    const hrDbg = hrOverrideBook ? oddsDebug(data, hrOverrideBook) : null;
    const gl = parseGameOdds(data, book, g);          // moneyline / spread / total
    const entries0 = sport.buildPropEntries(g, d, rows, book, gl);
    const lineEntries0 = buildGameLineEntries(g, d, gl, book);
    // price every row against the rest of the market: each other book's de-vigged price at the same line
    const byBook = {};
    for (const bk of [...booksNeeded, ...consBooks]) {
      if (!allBms.some((b) => b.key === bk)) continue;
      const one = dataFor([bk]);
      byBook[bk] = { rows: parseEventOdds(one, bk), gl: parseGameOdds(one, bk, g) };
    }
    const anchor = !sport.policy || sport.policy.consensusAnchor !== false;   // NHL / NFL: consensus logged, not the anchor
    const withCons = (e) => applyConsensus(e, Object.fromEntries(Object.entries(byBook).filter(([bk]) => bk !== (e.book || book))), sport.api.matchCurrentOdds, anchor);
    // provenance (core/provenance.ts): where each probability came from, the shadow policy's price, and when the
    // book last updated the quote (The Odds API's per-book last_update). Changes no probability.
    const quoteAtOf = Object.fromEntries(allBms.map((b) => [b.key, b.last_update || null]));
    const annotate = (e) => (sport.policy ? annotateEntry(e, { policy: sport.policy, modelVersion: MODEL_VERSION, quoteAt: quoteAtOf[e.book || book] || null, pricedAt }) : e);
    const noLog = hydrate && Date.parse(g.gameTimeIso || "") <= Date.now();
    const tag = (e) => (noLog ? { ...e, noLog: true } : e);
    const entries = entries0.map(withCons).map(annotate).map(tag);
    const lineEntries = lineEntries0.map(withCons).map(annotate).map(tag);
    entries.push(...lineEntries);
    // an automatic pull applied after the start was still a pregame price: record it as one, and leave the board alone
    const snapEntries = recordOnly ? entries.map((e) => ({ ...e, calc: e.calc ? { ...e.calc, live: null } : e.calc })) : entries;
    // every pull is a snapshot checkpoint (core/snapshots.ts): new information is stored, unchanged quotes only
    // move their last-seen time forward. Separate from the board log, which keeps first-seen rows.
    if (!hydrate && sport.storage.snapshots && snapEntries.length) void sport.storage.snapshots.recordPull(sport.id, snapEntries, { date, at: pricedAt });
    if (recordOnly) return entries.length;
    const returned = [...new Set(rows.map((r) => r.type)), ...lineEntries.map((e) => e.type)];
    const matched = [...new Set(entries.map((e) => e.type))];
    const hrUsedBook = (rows.find((r) => r.type === meta.diagnosticsType) || {}).srcBook || null;
    const hrFellBack = !!(hrOverrideBook && hrUsedBook === hrOverrideBook);
    setCoverage((c) => ({ ...c, [g.pk]: { game: `${g.away}@${g.home}`, book, returned, matched, rawKeys: dbg.rawKeys, hasHR: dbg.hasHR, hrSample: dbg.hrSample, books: dbg.books, usedBook: dbg.usedBook, hrUsedBook, hrFellBack, hrOverrideAvailable: hrDbg ? hrDbg.hasHR : null, statcast: d.statcastCoverage || (d.statcast && d.statcast.verification) } }));
    const types = new Set(entries.map((e) => e.type));
    setBoard((b) => ({ ...b, [g.pk]: merge ? [...entries, ...(b[g.pk] || []).filter((e) => !types.has(e.type))] : entries }));
    // which market types the game's latest prices cover: an automatic pull only some, a manual pull all of them
    if (merge) autoTypesRef.current[g.pk] = types; else delete autoTypesRef.current[g.pk];
    setPulledAt((p) => ({ ...p, [g.pk]: pricedAt }));
    return entries.length;
  }
  async function pullOne(g) {
    if (fetchesRef.current >= ODDS_TESTING_LIMIT) return `The limit of ${ODDS_TESTING_LIMIT} odds pulls per session was reached. Reload the page to reset it.`;
    setOddsLoading(g.pk);
    try {
      const d = await loadDetail(g);
      if (!d) return null;
      if (!eventsRef.current.events || eventsRef.current.date !== date) {
        const ev = await fetchOddsEvents(); eventsRef.current = { date, events: ev.events }; if (ev.remaining != null) setCredits(ev.remaining);
      }
      const ev = matchEvent(eventsRef.current.events, g);
      if (!ev) return `No odds event matched ${g.away} at ${g.home}.`;
      // pull the primary book PLUS any per-market override books in one call: the odds API charges per
      // (region, market) however many bookmakers you list, so this costs the same as a single-book fetch.
      const { validOverrides, booksNeeded, consBooks } = pullBooks();
      const before = creditsRef.current;
      const res = await fetchEventOdds(ev.id, [...booksNeeded, ...consBooks].join(","));
      if (res.remaining != null) { setCredits(res.remaining); if (before != null && before - res.remaining > 0) setPullCost(before - res.remaining); creditsRef.current = res.remaining; }
      fetchesRef.current += 1;
      // the call also returns the consensus books: the board's own parsing only ever sees the books it asked for
      // (MLB / NFL parsers fall back to the first book returned when one is missing), and each consensus book
      // is parsed on its own, so no price is ever read under another book's name
      ownPullRef.current[g.pk] = new Date().toISOString();
      const n = priceOdds(g, d, res.data, booksNeeded, validOverrides, consBooks, { pricedAt: ownPullRef.current[g.pk], recordOnly: false });
      if (!n) return `Odds came back for ${g.away} at ${g.home} but no players matched. Try closer to lineup lock, or another book.`;
      return null;
    } catch (e) {
      return `The odds pull failed (${e.message}). Check the key, the credits, or the connection.`;
    } finally { setOddsLoading(null); }
  }
  // priced from a shared manual pull (another device or access code) in the last SHARED_FRESH_MIN minutes, and not
  // pulled here since: a new pull would buy the same prices
  const sharedFresh = (g) => {
    const at = sharedAtRef.current[g.pk], own = ownPullRef.current[g.pk];
    return !!at && Date.now() - Date.parse(at) < SHARED_FRESH_MIN * 60000 && !(own && Date.parse(own) >= Date.parse(at));
  };
  const minsAgo = (iso) => Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  async function getOdds(g) {
    setErr("");
    await syncServerPulls();
    if (sharedFresh(g)) {
      const m = minsAgo(sharedAtRef.current[g.pk]);
      confirmDialog({
        title: "These odds are already fresh",
        body: `${g.away} at ${g.home} was priced ${m < 1 ? "under a minute" : `${m} minute${m === 1 ? "" : "s"}`} ago from a pull made on another device or by another access code, so no credits were used. Pull again anyway? That uses about ${(pullCost || 9).toLocaleString()} credits.`,
        confirm: "Pull again", cancel: "Keep these",
        onConfirm: async () => { const problem = await pullOne(g); if (problem) setErr(problem); },
      });
      return;
    }
    const problem = await pullOne(g); if (problem) setErr(problem);
  }
  // every upcoming game that has no odds yet, one at a time
  const unpulled = games.filter((g) => !g.manual && g.status !== "FINAL" && !(board[g.pk] || []).length);
  async function pullAll(list0) {
    setErr("");
    // games just priced from a shared pull are skipped: no credits for the same prices twice
    await syncServerPulls();
    const list = list0.filter((g) => !sharedFresh(g)), saved = list0.length - list.length;
    if (!list.length) { toast(`${saved === 1 ? "That game was" : `All ${saved} games were`} priced in the last ${SHARED_FRESH_MIN} minutes from a shared pull. No credits used.`); return; }
    setPullingAll({ done: 0, total: list.length });
    const problems = [];
    for (let i = 0; i < list.length; i++) {
      const problem = await pullOne(list[i]);
      if (problem) problems.push(problem);
      setPullingAll({ done: i + 1, total: list.length });
      if (fetchesRef.current >= ODDS_TESTING_LIMIT) break;
    }
    setPullingAll(null);
    if (problems.length) setErr(problems.length === 1 ? problems[0] : `${problems.length} of ${list.length} pulls had a problem. First: ${problems[0]}`);
    toast(`Pulled odds for ${list.length - problems.length} of ${list.length} games.${saved ? ` ${saved} more ${saved === 1 ? "was" : "were"} already fresh from a shared pull (no credits).` : ""}`);
  }
  function askPullAll() {
    const n = unpulled.length, left = ODDS_TESTING_LIMIT - fetchesRef.current;
    const each = pullCost || 9;
    confirmDialog({
      title: `Pull odds for ${n} game${n === 1 ? "" : "s"}?`,
      body: `This uses about ${(n * each).toLocaleString()} odds credits (${pullCost ? `the last pull used ${pullCost}` : "around 9 per game"}).${credits != null ? ` You have ${credits.toLocaleString()} left.` : ""}${n > left ? ` Only ${Math.max(0, left)} more pulls fit under this session's limit of ${ODDS_TESTING_LIMIT}.` : ""}`,
      confirm: "Pull odds", onConfirm: () => pullAll(unpulled),
    });
  }

  // automatic pre-game pulls (core/autopull.ts, supabase odds-collector): about 3 hours and 30 minutes before each
  // game. They are priced here as they arrive, exactly like a manual pull, with no credits spent in the app. A pull
  // from a game that has since started only goes to the snapshot store (its pregame close), not the board.
  // 2026-12-26: shared manual pulls come through the same way: a game pulled on another device, or by another access
  // code, is priced here too, and a pull from the last SHARED_FRESH_MIN minutes stands in for a new one (no credits).
  const appliedRef = useRef(null);
  const syncingRef = useRef(false);
  const sharedAtRef = useRef({});   // pk -> capturedAt of the last shared manual pull that priced the board
  const ownPullRef = useRef({});    // pk -> when this page last pulled the game itself
  const [autoTick, setAutoTick] = useState(0);
  const [autoNote, setAutoNote] = useState(null);   // { at, games } of the last automatic pull applied
  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState !== "hidden") setAutoTick((x) => x + 1); }, 2 * 60000);
    // a phone brings the app back from the background: look for new pulls right away
    const vis = () => { if (document.visibilityState === "visible") setAutoTick((x) => x + 1); };
    document.addEventListener("visibilitychange", vis);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", vis); };
  }, []);
  // pk -> capturedAt for each game whose board this sync priced
  async function syncServerPulls() {
    const updated = new Map();
    if (syncingRef.current || !games.length) return updated;
    syncingRef.current = true;
    try {
      // first, any game this page has no prices for gets its board back from the pulls saved on the server
      // (2026-12-31). Every pull, manual or automatic, from any device, is kept there, so a reload, a closed tab or
      // a relaunched home-screen app never loses the odds and never needs credits to get them back.
      const all = await listServerPulls(sport.id, date);
      const latest = { ...pulledAt };
      await rebuildFromServer(all, latest);
      if (date !== todayStr()) return updated;   // new pulls are only priced in on today's slate
      if (!appliedRef.current) appliedRef.current = appliedPulls(sport.id);
      const done = appliedRef.current;
      const list = all.filter((p) => !done.has(p.id));
      if (!list.length) return updated;
      const { validOverrides, booksNeeded, consBooks } = pullBooks();
      let last = null;
      for (const p of list) {
        const g = games.find((x) => !x.manual && matchEvent([{ id: p.oddsEventId, home_team: p.home, away_team: p.away, commence_time: p.commence }], x));
        if (!g) continue;   // not on this slate (yet): try again next time
        // the board takes it unless a later manual pull already has newer prices; your open bets in the game take
        // it either way (the 30-minute pull is their close: free CLV)
        // (a shared manual pull logged within 90 seconds after this page's own pull is almost always that same pull)
        const slack = p.kind === "manual" && ownPullRef.current[g.pk] ? 90000 : 0;
        const forBoard = !(latest[g.pk] && Date.parse(latest[g.pk]) + slack >= Date.parse(p.capturedAt));
        const bets = betsForPull(g, p);
        if (!forBoard && !bets.length) { done.add(p.id); continue; }
        const started = Date.parse(g.gameTimeIso || p.commence || "") <= Date.now();
        const data = await fetchServerPull(p.id);
        if (forBoard) {
          const d = await loadDetail(g);
          if (!d) continue;
          priceOdds(g, d, data, booksNeeded, validOverrides, consBooks, { pricedAt: p.capturedAt, recordOnly: started, merge: true });
          if (!started) {
            latest[g.pk] = p.capturedAt; updated.set(String(g.pk), p.capturedAt); last = p.capturedAt;
            if (p.kind === "manual") sharedAtRef.current[g.pk] = p.capturedAt;
          }
        }
        applyBetLines(g, data, p, bets);
        done.add(p.id);
      }
      saveAppliedPulls(sport.id, done);
      if (updated.size) setAutoNote({ at: last, games: updated.size });
    } catch { /* offline, or the table isn't reachable: manual pulls still work */ }
    finally { syncingRef.current = false; }
    return updated;
  }
  // For each game on the slate with no prices yet: its newest manual pull (all markets), plus any automatic pull after
  // it (core stat lines), applied oldest first; a game with only automatic pulls gets those. Each game is tried once
  // per date per page, and pulls from before a "Clear pulled odds" are left alone. latest (pk -> priced at) is updated.
  const rebuiltRef = useRef({ date: null, pks: new Set() });
  async function rebuildFromServer(all, latest) {
    if (rebuiltRef.current.date !== date) rebuiltRef.current = { date, pks: new Set() };
    const tried = rebuiltRef.current.pks;
    const cleared = readLS(LS_CLEARED(sport.id), null);
    const since = cleared && cleared.date === date ? Date.parse(cleared.at) : 0;
    const todo = games.filter((g) => !g.manual && !tried.has(String(g.pk)) && !latest[g.pk]);
    if (!todo.length) return;
    const { validOverrides, booksNeeded, consBooks } = pullBooks();
    for (const g of todo) {
      const { use, full } = pullsForRebuild(all.filter((p) => matchEvent([{ id: p.oddsEventId, home_team: p.home, away_team: p.away, commence_time: p.commence }], g)), since);
      if (!use.length) { tried.add(String(g.pk)); continue; }
      const d = await loadDetail(g);
      if (!d) continue;   // details still loading elsewhere: try again on the next sync
      tried.add(String(g.pk));
      for (const [i, p] of use.entries()) {
        try {
          const data = await fetchServerPull(p.id);
          priceOdds(g, d, data, booksNeeded, validOverrides, consBooks, { pricedAt: p.capturedAt, merge: !(i === 0 && full), hydrate: true });
          latest[g.pk] = p.capturedAt;
          if (p.kind === "manual") sharedAtRef.current[g.pk] = p.capturedAt;
        } catch { /* that one pull couldn't be read: the rest still apply */ }
      }
    }
  }
  // open pregame bets in this game that this pull can price: tracked before it was captured, not already at their
  // close, and not priced more recently (a later price never overwrites an earlier one)
  function betsForPull(g, p) {
    const at = Date.parse(p.capturedAt);
    return getBets(sport).filter((b) => b.status === "open" && !b.live && String(b.gamePk) === String(g.pk) && b.book && b.book !== "manual"
      && !b.closing && !(b.trackedAt && Date.parse(b.trackedAt) >= at) && !(b.oddsCheckedAt && Date.parse(b.oddsCheckedAt) >= at));
  }
  function applyBetLines(g, data, p, bets) {
    const priced = bets.filter((b) => (data.bookmakers || []).some((bk) => bk.key === b.book));
    if (!priced.length) return;
    const { updates } = linePatchesFromOdds(sport, priced, data, g, { at: p.capturedAt, closing: p.kind === "close" });
    // a bet whose line has moved off the board keeps its last good price
    const patch = Object.fromEntries(Object.entries(updates).filter(([, u]) => u.currentOdds != null));
    if (Object.keys(patch).length) setBets(sport, (prev) => prev.map((b) => (patch[b.key] ? { ...b, ...patch[b.key] } : b)));
  }
  useEffect(() => { void syncServerPulls(); }, [games, date, autoTick, routeTab]); // eslint-disable-line react-hooks/exhaustive-deps

  // a re-pull request from the Picks optimizer (core/live.ts): asked here, once this sport's page is showing.
  // The automatic pulls go first (free); only games still priced more than 30 minutes ago need credits.
  useEffect(() => {
    if (!routeTab) return;
    const req = peekPullRequest(sport.id);
    if (!req) return;
    if (date !== req.date) { setDate(req.date); return; }
    if (loading || !games.length) return;
    takePullRequest(sport.id);
    void (async () => {
      const fresh = await syncServerPulls();
      const recent = (pk) => pulledAt[pk] && Date.now() - Date.parse(pulledAt[pk]) < 30 * 60000;
      // the automatic pull covers only core stat lines: a pick in another market (a combo, say) still needs a manual pull
      const covers = (pk) => { const need = (req.types && req.types[String(pk)]) || [], got = autoTypesRef.current[pk]; return !got || need.every((t) => got.has(t)); };
      const list = games.filter((g) => req.pks.includes(String(g.pk)) && !g.manual && g.status !== "FINAL" && !((fresh.has(String(g.pk)) || recent(g.pk)) && covers(g.pk)));
      if (!list.length) { toast(fresh.size ? `Updated ${fresh.size} game${fresh.size === 1 ? "" : "s"} from a shared or automatic pull. No credits used.` : "Those games were priced in the last 30 minutes."); return; }
      const each = pullCost || 9;
      confirmDialog({
        title: `Re-pull odds for ${list.length} game${list.length === 1 ? "" : "s"} on your optimizer card?`,
        body: `${fresh.size ? `${fresh.size} game${fresh.size === 1 ? " was" : "s were"} updated from a shared or automatic pull for free. ` : ""}This refreshes the prices of every play in ${list.length === 1 ? "that game" : "those games"} and uses about ${(list.length * each).toLocaleString()} odds credits.${credits != null ? ` You have ${credits.toLocaleString()} left.` : ""} The Picks optimizer picks up the new prices automatically.`,
        confirm: "Pull odds", onConfirm: () => pullAll(list),
      });
    })();
  }, [routeTab, date, loading, games]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---- board (flattened, filtered, grouped, sorted) ---- */
  const boardEntries = useMemo(() => Object.values(board).flat(), [board]);
  const analysisSpot = useMemo(() => analysisProfile ? findPlayerInSlate(analysisProfile.player.id, games) : null, [analysisProfile, games]);
  const analysisDetail = analysisSpot ? detail[analysisSpot.game.pk] : null;
  const analysisCtx = useMemo(() => {
    if (!analysisProfile || !analysisSpot || !analysisDetail || !analysisDetail.ready) return null;
    return sport.analysisCtx(analysisDetail, analysisSpot, analysisProfile);
  }, [analysisProfile, analysisSpot, analysisDetail]);
  const analysisProjections = useMemo(() => {
    if (!analysisCtx) return [];
    const props = sport.propsForKind(analysisCtx.kind);
    return props.map((type) => {
      const line = DEFAULT_LINE[type] || "0.5";
      const pr = projectProp(analysisCtx, type, parseFloat(line));
      return { type, line, ...pr, overP: pr.pOver, underP: pr.pOver != null ? 1 - pr.pOver : null, overFair: pr.pOver != null ? probToAmerican(pr.pOver) : "\u2013", underFair: pr.pOver != null ? probToAmerican(1 - pr.pOver) : "\u2013" };
    });
  }, [analysisCtx]);
  const analysisBoardEntries = useMemo(() => {
    if (!analysisProfile) return [];
    const pid = String(analysisProfile.player.id);
    return boardEntries.filter((e) => String(e.playerId) === pid);
  }, [analysisProfile, boardEntries]);
  const analysisBoardGameCount = analysisSpot ? ((board[analysisSpot.game.pk] || []).length) : 0;

  // Board Snapshot Logger: fires whenever the board updates (new game loaded or refreshed).
  // Logs ALL candidates — not just ones above the edge threshold — so we have unbiased
  // data for calibration analysis, CLV measurement, and residual model training.
  useEffect(() => {
    const loggable = boardEntries.filter((e) => !e.noLog);
    if (loggable.length > 0) {
      appendBoardLog(loggable, MODEL_VERSION, date).then(() => {
        setLogRows(loadBoardLog());
        const err = getBoardLogSaveError();
        if (err) setBoardLogSettleMsg(err);
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boardEntries]);

  const boardGames = useMemo(() => {
    const seen = {}; const out = [];
    for (const e of boardEntries) if (!seen[e.gamePk]) { seen[e.gamePk] = 1; out.push({ pk: String(e.gamePk), label: e.game }); }
    return out;
  }, [boardEntries]);
  /* ---- board: filtered, sorted, optionally grouped by market ---- */
  const boardRows = useMemo(() => {
    const minE = parseFloat(f.minEdge), minM = parseFloat(f.minModel), minEv = parseFloat(f.minEV);
    const minB = f.minOdds === "" || isNaN(Number(f.minOdds)) ? null : amToB(Number(f.minOdds));
    const maxB = f.maxOdds === "" || isNaN(Number(f.maxOdds)) ? null : amToB(Number(f.maxOdds));
    const minD = parseFloat(f.minDelta), maxD = parseFloat(f.maxDelta);
    let rows = boardEntries.filter((e) => {
      if (e.modelP == null) return false;
      if (e.modelP >= 0.999 || e.modelP <= 0.001) return false; // already-decided live prop / blowout line: price is stale + unbettable, edge is fake
      if (!isNaN(minE) && !(e.edge != null && e.edge * 100 >= minE)) return false;
      if (!isNaN(minM) && !(e.modelP * 100 >= minM)) return false;
      if (!isNaN(minEv) && !(e.ev != null && e.ev * 100 >= minEv)) return false;
      if (f.evOnly && !(e.ev != null && e.ev > 0)) return false;
      if (f.cat !== "all" && e.type !== f.cat) return false;
      if (f.game !== "all" && String(e.gamePk) !== f.game) return false;
      if (f.side !== "all" && e.side !== f.side) return false;
      if (f.cls === "props" && isLineType(e.type)) return false;
      if (f.cls === "lines" && !isLineType(e.type)) return false;
      if (minB != null || maxB != null) { const b = amToB(Number(e.odds)); if (minB != null && b < minB) return false; if (maxB != null && b > maxB) return false; }
      if (!isNaN(minD) && getDelta(e) < minD) return false;
      if (!isNaN(maxD) && getDelta(e) > maxD) return false;
      if (f.aligned) { const d = getDelta(e); if (e.side === "over" && d <= 0) return false; if (e.side === "under" && d >= 0) return false; }
      if (hasSignals && f.signal !== "all") { const sig = getDeltaSignal(e.type, e.proj, e.line); if (f.signal === "strong" && sig !== "strong") return false; if (f.signal === "moderate" && sig == null) return false; }
      if (!matchesQuery(e, f.q)) return false;
      return true;
    });
    // best side: of the two sides of one market, keep the one with the higher expected return
    if (f.best) { const top = new Map(); for (const e of rows) { const k = `${e.gamePk}|${e.playerId}|${e.type}|${e.line}`; const c = top.get(k); if (!c || (e.ev ?? -9) > (c.ev ?? -9)) top.set(k, e); } rows = [...top.values()]; }
    const key = boardSort.k, val = (e) => (key === "delta" ? getDelta(e) : key === "odds" ? amToB(Number(e.odds)) : e[key]);
    return rows.sort((a, b) => { const x = val(a), y = val(b); if (x == null && y == null) return 0; if (x == null) return 1; if (y == null) return -1; return (typeof x === "string" ? x.localeCompare(String(y)) : x - y) * boardSort.d; });
  }, [boardEntries, boardSort, f, hasSignals]);
  const boardGroups = useMemo(() => (boardView === "grouped" ? STAT_ORDER.map((t) => [t, boardRows.filter((e) => e.type === t)]).filter((g) => g[1].length) : [[null, boardRows]]), [boardRows, boardView]);
  const activeKeys = Object.keys(EMPTY_F).filter((k) => f[k] !== EMPTY_F[k] && (hasSignals || k !== "signal"));
  const chipKeys = activeKeys.filter((k) => CHIP[k]);
  const allPresets = [...BUILT_IN_PRESETS.filter((p) => (hasSignals ? !p.noSignals : !p.needsSignals)), ...presets];
  const samePreset = (p) => Object.keys(EMPTY_F).every((k) => k === "q" || k === "game" || f[k] === ({ ...EMPTY_F, ...p.f })[k]);
  const currentPreset = allPresets.find(samePreset) || null;
  function savePreset() {
    const name = presetName.trim(); if (!name) return;
    const { q: _q, game: _game, ...rest } = f;
    const next = [...presets, { id: `u${Date.now()}`, name, f: Object.fromEntries(Object.entries(rest).filter(([k, v]) => v !== EMPTY_F[k])) }];
    setPresets(next); writeLS(LS_PRESETS, next); setPresetName(""); toast("Preset saved. It works on every sport.");
  }
  function removePreset(id) { const next = presets.filter((p) => p.id !== id); setPresets(next); writeLS(LS_PRESETS, next); }
  function clearFilters() { setF({ ...EMPTY_F }); }

  /* ---- Trends (recent form / head-to-head / home-away hit rates): a pure client-side view over
     detail[g.pk].gamelogs. The adapter's trendSubjects() says which players and props get cards. ---- */
  const trendDebug = useMemo(() => {
    let players = 0, withCurGames = 0, withAnyGames = 0, propAttempts = 0, cardsBuilt = 0;
    for (const g of games) {
      const d = detail[g.pk];
      if (!d || !d.ready) continue;
      const bEntriesForGame = boardEntries.filter((e) => String(e.gamePk) === String(g.pk));
      for (const t of sport.trendSubjects(g, d)) {
        players++;
        const cur = (d.gamelogs && d.gamelogs[t.pid]) || [];
        if (cur.length) withCurGames++;
        const merged = trendGamelogFor(d, t.pid);
        if (merged && merged.length) withAnyGames++;
        for (const type of t.props) {
          propAttempts++;
          if (buildTrendCard(t.player, t.pid, type, merged, g, t.isHome, bEntriesForGame, trendRecentN)) cardsBuilt++;
        }
      }
    }
    return { players, withCurGames, withAnyGames, propAttempts, cardsBuilt };
  }, [games, detail, boardEntries, trendRecentN]);
  useEffect(() => {
    if (tab !== "trends" || !sport.dvp || !date || (dvpSrc && dvpSrc.date === date) || dvpLoading) return;
    let live = true; setDvpLoading(true);
    Promise.resolve(sport.dvp(date)).catch(() => null).then((src) => { if (live) { setDvpSrc({ date, src }); setDvpLoading(false); } });
    return () => { live = false; setDvpLoading(false); };
  }, [tab, date, sport]); // eslint-disable-line react-hooks/exhaustive-deps
  const dvp = dvpSrc && dvpSrc.src ? dvpSrc.src : null;
  const dvpSeason = useMemo(() => seasonTable(dvp, dvpMode), [dvp, dvpMode]);
  // where tonight's opponent ranks against a player's position for one market: { most, n, cell, text } or null
  // NHL: the goalie a skater faces tonight (sport.lab.oppGoalie), shown in the Lab, the screener and Trends rows
  const oppGoalieOf = useCallback((d, isHome) => (sport.lab && sport.lab.oppGoalie ? sport.lab.oppGoalie(d, isHome) : null), [sport]);
  // NHL Opp D table: each team's goalie tonight (full numbers once the game is loaded, else ESPN's name and status)
  const todayGoalies = useMemo(() => {
    if (!(sport.lab && sport.lab.oppGoalie)) return {};
    const out = {};
    const basic = (x) => (x ? { name: x.name, id: x.id, confirmed: /CONFIRM/i.test(String(x.status || "")), role: null, rawSvPct: null, svPct: null, lgSvPct: 0.9, starts: null } : null);
    for (const g of games) {
      const d = detail[g.pk], ok = d && d.ready;
      out[g.away] = (ok && oppGoalieOf(d, true)) || basic(g.awayGoalie);
      out[g.home] = (ok && oppGoalieOf(d, false)) || basic(g.homeGoalie);
    }
    return out;
  }, [sport, games, detail, oppGoalieOf]);
  const defenseFor = useCallback((opp, pos, market, pid = null) => {
    if (!dvp || !dvpSeason || !opp) return null;
    const posKey = dvp.playerPos(pos, dvpSeason.mode.key, pid) || (dvpSeason.mode.key !== "group" ? dvp.playerPos(pos, "group", pid) : null);
    const stat = dvp.marketStat(market);
    if (!posKey || !stat) return null;
    // a position the exact view doesn't have (a player listed only as G) reads from the G / F / C table
    const T = dvpSeason.mode.positions.some((p) => p.key === posKey) ? dvpSeason : seasonTable(dvp, "group");
    if (!T || !T.mode.positions.some((p) => p.key === posKey)) return null;
    const st = dvp.stats.find((x) => x.key === stat), P = T.mode.positions.find((p) => p.key === posKey);
    const rankedN = T.table.teams.filter((t) => T.table.cells[t] && T.table.cells[t][posKey] && T.table.cells[t][posKey][stat] && T.table.cells[t][posKey][stat].perGame != null).length;
    const cellOf = (team) => (T.table.cells[team] && T.table.cells[team][posKey] && T.table.cells[team][posKey][stat]) || null;
    const c = cellOf(opp);
    return {
      // defense rank, the usual way: 1st = allows the least (the best defense), last = allows the most (the softest)
      n: rankedN, cell: c, rank: c && c.rank != null ? c.rank : null, posLabel: P.label.toLowerCase(), statLabel: st.label,
      text: c ? `${opp} ${describeCell(c, rankedN, st.label, P.label.toLowerCase(), st.side === "offense")}` : "",
      rankOf: (team) => { const x = cellOf(team); return x ? x.rank : null; },
      inTier: (team, tier) => { const x = cellOf(team); return inTier(x ? x.rank : null, rankedN, tier); },
    };
  }, [dvp, dvpSeason]);
  const trendCards = useMemo(() => {
    const out = [];
    for (const g of games) {
      const d = detail[g.pk];
      if (!d || !d.ready) continue;
      const bEntriesForGame = boardEntries.filter((e) => String(e.gamePk) === String(g.pk));
      for (const t of sport.trendSubjects(g, d)) {
        const merged = trendGamelogFor(d, t.pid);
        for (const type of t.props) {
          const card = buildTrendCard(t.player, t.pid, type, merged, g, t.isHome, bEntriesForGame, trendRecentN);
          if (!card) continue;
          card.pos = t.player && t.player.pos;
          const df = defenseFor(card.opp, card.pos, type, t.pid);
          card.oppRank = df && df.rank != null ? df.rank : null; card.oppN = df ? df.n : null; card.oppTier = df && df.cell ? df.cell.tier : null; card.oppText = df ? df.text : "";
          card.oppSoft = card.oppRank; // a higher rank is a softer defense: sorting it high to low puts the softest first
          card.goalie = oppGoalieOf(d, t.isHome); // NHL: tonight's opposing goalie (display only)
          // Trend Lab: the toughest line he clears at the target rate over the same last-N games
          if (sport.lab) {
            const lg = labGames((d.gamelogs && d.gamelogs[t.pid]) || [], (d.priorGamelogs && d.priorGamelogs[t.pid]) || [], sport.lab.value, type, sport.lab.meta);
            const base = lg.filter((x) => x.value != null).map((x) => x.value);
            const vals = filterGames(lg, { ...DEFAULT_FILTER, window: "all" }).slice(0, trendRecentN).map((x) => x.value);
            const lines = isYesNoType && isYesNoType(type) ? [0.5] : ladderLines(base, [Number(card.line)]);
            const at = lineAtTarget(ladder(vals, base, card.side, lines), labTarget, card.side);
            card.atTarget = at ? at.line : null;
            card.cushion = at ? (card.side === "under" ? Number(card.line) - at.line : at.line - Number(card.line)) : null;
          }
          out.push(card);
        }
      }
    }
    return out;
  }, [games, detail, boardEntries, trendRecentN, labTarget, defenseFor, oppGoalieOf]);
  // the Trend Lab drawer's player: his game rows (this season and, when loaded, last), his markets and the opponent
  const labSubject = useMemo(() => {
    if (!labOpen || !sport.lab) return null;
    const g = games.find((x) => String(x.pk) === labOpen.pk), d = g && detail[g.pk];
    if (!g || !d || !d.ready) return null;
    const t = sport.trendSubjects(g, d).find((x) => String(x.pid) === labOpen.pid);
    if (!t) return null;
    return { name: t.player.name, pid: String(t.pid), pos: t.player.pos || null, game: `${g.away}@${g.home}`, gamePk: String(g.pk), gameTimeIso: g.gameTimeIso || null, opp: t.isHome ? g.away : g.home, isHome: t.isHome, props: t.props, goalie: oppGoalieOf(d, t.isHome),
      // NFL Trends extras (12/24): why a player outside the depth chart's top spots is listed
      listNote: t.player.usageAdded ? `Listed for recent usage: ${t.player.usage3} targets and carries over his team's last ${t.player.usageWeeks} games. ESPN's depth chart ranks him lower, so he isn't on the Board or the Slate.` : null,
      cur: (d.gamelogs && d.gamelogs[t.pid]) || [], prior: (d.priorGamelogs && d.priorGamelogs[t.pid]) || [] };
  }, [labOpen, games, detail, sport, oppGoalieOf]);
  // the screener's players: every loaded game's trend subjects, with their game rows per market (built lazily)
  // and the Board's lines per market
  const priceVer = usePrices();   // a typed price or an alt pull re-runs the screener
  const screenSubjects = useMemo(() => {
    if (!sport.lab || tab !== "trends") return [];
    const out = [];
    for (const g of games) {
      const d = detail[g.pk];
      if (!d || !d.ready) continue;
      const entries = boardEntries.filter((e) => String(e.gamePk) === String(g.pk));
      for (const t of sport.trendSubjects(g, d)) {
        const cur = (d.gamelogs && d.gamelogs[t.pid]) || [], prior = (d.priorGamelogs && d.priorGamelogs[t.pid]) || [];
        const gm = new Map(), bk = new Map();
        const mine = entries.filter((e) => String(e.playerId) === String(t.pid));
        const pc = (m) => ({ sport: sport.id, date, pid: String(t.pid), name: t.player.name, gamePk: String(g.pk), market: m });
        out.push({ pid: String(t.pid), name: t.player.name, game: `${g.away}@${g.home}`, gamePk: String(g.pk), gameTimeIso: g.gameTimeIso || null, opp: t.isHome ? g.away : g.home, isHome: t.isHome, pos: (t.player && t.player.pos) || null, props: t.props, goalie: oppGoalieOf(d, t.isHome),
          price: (m, side, line, be) => linePrice(pc(m), side, line, be), altLines: (m, side) => altLinesOf(pc(m), side),
          games: (m) => { if (!gm.has(m)) gm.set(m, labGames(cur, prior, sport.lab.value, m, sport.lab.meta)); return gm.get(m); },
          book: (m) => { if (!bk.has(m)) { const x = new Map(); for (const e of mine) if (e.type === m) { const l = Number(e.line); const o = x.get(l) || {}; o[e.side] = e; x.set(l, o); } bk.set(m, x); } return bk.get(m); } });
      }
    }
    return out;
  }, [sport, tab, games, detail, boardEntries, date, priceVer, oppGoalieOf]);
  const yesNoFn = useCallback((t) => !!(isYesNoType && isYesNoType(t)), [isYesNoType]);
  const screenDefense = useCallback((opp, pos, market, pid) => defenseFor(opp, pos, market, pid), [defenseFor]);
  const labEntries = useMemo(() => (labSubject ? boardEntries.filter((e) => String(e.playerId) === labSubject.pid && String(e.gamePk) === labSubject.gamePk) : []), [labSubject, boardEntries]);
  const trendGames = useMemo(() => {
    const seen = {}; const out = [];
    for (const c of trendCards) if (!seen[c.gamePk]) { seen[c.gamePk] = 1; out.push({ pk: String(c.gamePk), label: c.game }); }
    return out;
  }, [trendCards]);
  const entryById = useMemo(() => new Map(boardEntries.map((e) => [e.id, e])), [boardEntries]);
  const filteredTrends = useMemo(() => {
    const minHit = parseFloat(trendMinHit);
    const rows = trendCards.filter((c) => {
      if (trendCatFilter !== "all" && c.type !== trendCatFilter) return false;
      if (trendGameFilter !== "all" && String(c.gamePk) !== trendGameFilter) return false;
      if (trendSideFilter !== "all" && c.side !== trendSideFilter) return false;
      if (trendSourceFilter !== "all" && c.sourced !== trendSourceFilter) return false;
      if (trendSearch && !`${c.name} ${c.game}`.toLowerCase().includes(trendSearch.toLowerCase())) return false;
      if (!isNaN(minHit)) { const s = c[trendSplit]; if (!(s && s.pct != null && s.pct * 100 >= minHit)) return false; }
      return true;
    });
    const k = trendSort.k, entry = (c) => (c.boardEntryId ? entryById.get(c.boardEntryId) : null);
    const val = (c) => (k === "recentForm" || k === "vsOpp" || k === "homeAway" ? (c[k] && c[k].pct != null ? c[k].pct : null) : k === "modelP" || k === "ev" ? (entry(c) ? entry(c)[k] : null) : k === "odds" ? (c.odds != null ? amToB(Number(c.odds)) : null) : c[k]);
    return rows.sort((a, b) => { const x = val(a), y = val(b); if (x == null && y == null) return 0; if (x == null) return 1; if (y == null) return -1; return (typeof x === "string" ? x.localeCompare(String(y)) : x - y) * trendSort.d; });
  }, [trendCards, trendCatFilter, trendGameFilter, trendSideFilter, trendSourceFilter, trendSearch, trendMinHit, trendSplit, trendSort, entryById]);
  const trendFiltersActive = trendCatFilter !== "all" || trendGameFilter !== "all" || trendSideFilter !== "all" || trendSourceFilter !== "all" || trendSearch !== "" || trendMinHit !== "";
  function clearTrendFilters() { setTrendCatFilter("all"); setTrendGameFilter("all"); setTrendSideFilter("all"); setTrendSourceFilter("all"); setTrendSearch(""); setTrendMinHit(""); }

  /* ---- tracking ---- */
  const trackedKeys = useMemo(() => new Set(myBets.map((b) => b.key)), [myBets]);
  function recordFor(e) {
    const sug = suggestedUnits(e.modelP, Number(e.odds));
    const units = stakeMode === "kelly" ? (sug > 0 ? sug : 1) : 1;
    const gtrk = games.find((x) => x.pk === e.gamePk);
    const liveBet = !!((e.calc && e.calc.live) || (gtrk && gtrk.status === "LIVE")); // was the game in progress when placed?
    return betFromEntry(e, date, units, sug, liveBet);
  }
  function trackBet(e) {
    if (myBets.some((b) => b.key === e.id)) return;
    const rec = recordFor(e);
    setMyBets((p) => (p.some((b) => b.key === rec.key) ? p : [rec, ...p]));
    // the exact forecast and price the bet was tracked at (bet-time checkpoint)
    if (sport.storage.snapshots) void sport.storage.snapshots.recordBet(sport.id, e, rec.key, { date, at: rec.trackedAt });
  }
  // Untrack from the Board, with an undo. A bet that has already settled is left for My bets to manage.
  function untrackBet(e) {
    const i = myBets.findIndex((b) => b.key === e.id);
    if (i < 0) return;
    const bet = myBets[i];
    if (bet.status !== "open") { toast("That bet has already settled. Remove it from My bets if you need to."); return; }
    setMyBets((p) => p.filter((b) => b.key !== bet.key));
    toast(`Removed ${isLineType(bet.type) ? bet.game : bet.name} from My bets.`, () => setMyBets((p) => (p.some((b) => b.key === bet.key) ? p : [...p.slice(0, i), bet, ...p.slice(i)])));
  }
  // Tracks every play currently passing the Board's filters in one batch (deduped against the stored list).
  function trackAllFiltered() {
    const all = boardRows;
    if (!all.length) { toast("No plays match the current filters."); return; }
    // the new records are built once, outside the state updater, so each bet-time snapshot is written exactly once
    const seen = new Set(myBets.map((b) => b.key));
    const additions: any[] = [];
    for (const e of all) {
      if (seen.has(e.id)) continue; seen.add(e.id);
      const rec = recordFor(e); additions.push(rec);
      if (sport.storage.snapshots) void sport.storage.snapshots.recordBet(sport.id, e, rec.key, { date, at: rec.trackedAt });
    }
    if (additions.length) setMyBets((prev) => { const have = new Set(prev.map((b) => b.key)); const fresh = additions.filter((r) => !have.has(r.key)); return fresh.length ? [...fresh, ...prev] : prev; });
    toast(additions.length ? `Tracked ${additions.length} new bet${additions.length === 1 ? "" : "s"} from the current filters.` : "Every play in view is already tracked.");
  }
  const untrackedCount = boardRows.reduce((n, e) => n + (trackedKeys.has(e.id) ? 0 : 1), 0);
  // stable handlers, so the memoised Board rows only re-render when their own data changes
  const fns = useRef({});
  fns.current = { trackBet, untrackBet, goToAnalysis, openLab: (c) => setLabOpen({ pk: String(c.gamePk), pid: String(c.playerId), market: c.type, side: c.side, line: Number(c.line) }) };
  const onTrack = useCallback((e) => fns.current.trackBet(e), []);
  const onUntrack = useCallback((e) => fns.current.untrackBet(e), []);
  const onPlayer = useCallback((e) => fns.current.goToAnalysis({ id: e.playerId, name: e.name }), []);
  const onLab = useCallback((c) => fns.current.openLab(c), []);
  // a line tracked from the Trend Lab: the Board's own play when the price matches it, otherwise the typed price.
  // Tagged as a trend pick, with the reason, so My stats can tell how trend picks do on their own.
  function trackLab(e, note) {
    if (myBets.some((b) => b.key === e.id)) return;
    const rec = { ...recordFor(e), source: "trend", trendNote: note, priceSrc: e.priceSrc || "board" };
    setMyBets((p) => (p.some((b) => b.key === rec.key) ? p : [rec, ...p]));
    if (boardEntries.some((x) => x.id === e.id) && sport.storage.snapshots) void sport.storage.snapshots.recordBet(sport.id, e, rec.key, { date, at: rec.trackedAt });
    toast(`Tracked ${e.name} ${e.side === "under" ? "under" : "over"} ${e.line} ${e.type}.`);
  }
  /* ---- Trend Lab: DraftKings' alt ladder for one stat in one game, on demand (core/lab/prices.ts) ---- */
  const [altBusy, setAltBusy] = useState(null);
  const gameStarted = (g) => !g || g.status === "LIVE" || g.status === "FINAL" || (g.gameTimeIso && Date.parse(g.gameTimeIso) <= Date.now());
  function labAlt(gamePk) {
    const g = games.find((x) => String(x.pk) === String(gamePk));
    const reason = date !== todayStr() ? "Alt lines can only be pulled for today's games. Type DraftKings' price to check one." : gameStarted(g) ? "This game has started, so alt lines aren't pulled. Type DraftKings' price to check one." : null;
    return { has: (m) => !!altMarketKey(sport.config.TYPE_TO_MARKET, m) && !(isYesNoType && isYesNoType(m)), busy: altBusy, reason, pull: (m) => askAltPull(g, m) };
  }
  function askAltPull(g, market) {
    const key = altMarketKey(sport.config.TYPE_TO_MARKET, market);
    if (!g || !key || !sport.api.oddsSport) return;
    confirmDialog({
      title: `Price the ${market} alt ladder?`, confirm: "Pull alt lines",
      body: `Pulls DraftKings' alternate ${market} lines for ${g.away} at ${g.home}, for every player in the game. About 1 odds credit (none if DraftKings hasn't posted them).${credits != null ? ` You have ${credits.toLocaleString()} left.` : ""}`,
      onConfirm: () => { void pullAltLadder(g, market, key); },
    });
  }
  async function pullAltLadder(g, market, key) {
    if (fetchesRef.current >= ODDS_TESTING_LIMIT) { toast(`The limit of ${ODDS_TESTING_LIMIT} odds pulls per session was reached. Reload the page to reset it.`); return; }
    setAltBusy(market);
    try {
      if (!eventsRef.current.events || eventsRef.current.date !== date) {
        const ev = await fetchOddsEvents(); eventsRef.current = { date, events: ev.events }; if (ev.remaining != null) setCredits(ev.remaining);
      }
      const ev = matchEvent(eventsRef.current.events, g);
      if (!ev) { toast(`No odds event matched ${g.away} at ${g.home}.`); return; }
      const before = creditsRef.current;
      const res = await fetchAlt(sport.api.oddsSport(), ev.id, key, date);
      if (!res.shared) fetchesRef.current += 1;
      let cost = res.shared ? ` Reused a pull from ${minsAgo(res.pull.at)} min ago (no credits).` : "";
      if (res.remaining != null) { setCredits(res.remaining); if (before != null) cost = ` Used ${Math.max(0, before - res.remaining)} credit${before - res.remaining === 1 ? "" : "s"}.`; creditsRef.current = res.remaining; }
      saveAlt(sport.id, date, String(g.pk), market, res.pull);
      const n = Object.keys(res.pull.players).length;
      toast(n ? `DraftKings alt ${market} lines for ${n} player${n === 1 ? "" : "s"} in ${g.away} at ${g.home}.${cost}` : `DraftKings has no alt ${market} lines for ${g.away} at ${g.home} right now.${cost}`);
    } catch (e) { toast(`The alt pull failed (${e.message}).`); }
    finally { setAltBusy(null); }
  }
  // a Lab or screener line to the Picks optimizer, with the Lab's realistic rate as your %
  function sendToOptimizer(e, myP) {
    const g = games.find((x) => String(x.pk) === String(e.gamePk));
    const r = addLabPick(sport.id, { ...e, gameTimeIso: e.gameTimeIso || (g && g.gameTimeIso) || null }, myP, g);
    if (!r) { toast("That line has no price yet."); return; }
    if (r.full) { toast(`The optimizer's card holds ${MAX_CARD} picks. Remove one there first.`); return; }
    const what = `${e.name} ${e.side === "under" ? "under" : "over"} ${e.line} ${e.type}`;
    const open = { label: "Open", fn: () => { window.location.hash = "#/optimizer"; } };
    toast(r.replaced ? `Added ${what} to the optimizer at ${fPct(myP, 0)}, replacing ${r.replaced.name} (one pick per game).` : r.already ? `Updated ${what} on the optimizer's card (${fPct(myP, 0)}).` : `Added ${what} to the optimizer at ${fPct(myP, 0)}.`, null, open);
  }
  function addManualBet() {
    if (!draft || draft.odds === "") return;
    const key = `m-${Date.now()}`;
    let modelP = null, proj = null;
    if (draft.ctx) { const pr = projectProp(draft.ctx, draft.type, parseFloat(draft.line)); modelP = draft.side === "over" ? pr.pOver : 1 - pr.pOver; proj = pr.proj; }
    const sug = suggestedUnits(modelP, Number(draft.odds));
    const units = stakeMode === "kelly" ? (sug > 0 ? sug : 1) : 1;
    const rec = { key, date, gamePk: draft.pk, game: draft.game, playerId: draft.playerId, name: draft.name, type: draft.type, line: draft.line, side: draft.side, odds: Number(draft.odds), book: "manual", modelP, proj, novig: null, units, suggested: sug, status: "open", actual: null };
    setMyBets((p) => [rec, ...p]); setDraft(null);
  }

  /* ---- board log (the Model tab): settle, download, clear. The work itself is in core/boardlog.ts ---- */
  async function settleFullBoardLog() {
    setBoardLogSettling(true); setBoardLogSettleMsg("");
    try {
      const r = await gradeBoardLog(sport, setBoardLogSettleMsg);
      setLogRows(loadBoardLog()); setBoardLogSettleMsg(r.message);
    } catch (e) { setBoardLogSettleMsg(`Settling failed: ${String((e && e.message) || e)}`); }
    finally { setBoardLogSettling(false); }
  }
  function exportBoardLogCSV() { if (!downloadBoardLogCsv(sport)) toast("The board log is empty. Pull odds for a game to start logging."); }
  async function exportSnapshotsCSV() {
    try { const n = await downloadSnapshotsCsv(sport); if (!n) toast("No snapshots yet. Every odds pull from now on stores one."); }
    catch (e) { toast(`Snapshot download failed (${e instanceof Error ? e.message : String(e)}).`); }
  }
  function clearLog() {
    confirmDialog({
      title: `Clear the ${meta.title} board log?`, danger: true, confirm: "Clear log",
      body: `${logRows.length.toLocaleString()} logged plays will be deleted. This cannot be undone, so download the CSV first if you want a copy. Tracked bets are not affected.`,
      onConfirm: () => { wipeBoardLog(sport); setLogRows([]); setBoardLogSettleMsg(""); toast("Board log cleared."); },
    });
  }

  /* draft from a board entry's player (manual line/odds) */
  function draftFromGame(g, kind, pid, name) {
    const ctx = sport.draftCtx(detail[g.pk], g, kind, pid);
    const dd = sport.draftDefaults(kind);
    setDraft({ pk: g.pk, game: `${g.away}@${g.home}`, playerId: pid, name, kind, type: dd.type, line: dd.line, side: "over", odds: "", ctxKind: kind, ctx });
  }

  /* manual game add (failsafe) */
  const [mg, setMg] = useState({ away: "", home: "", time: "" });
  function addManualGame() {
    if (!mg.away || !mg.home) return;
    setGames((p) => [...p, { pk: "m" + Date.now(), manual: true, status: "MANUAL", home: mg.home.toUpperCase(), away: mg.away.toUpperCase(), homeName: "", awayName: "", time: mg.time || "TBD", venue: "Manual", homeSP: null, awaySP: null, homeLineup: [], awayLineup: [], homeId: null, awayId: null }]);
    setMg({ away: "", home: "", time: "" });
  }

  const trackedByGame = useMemo(() => { const m = {}; for (const b of myBets) if (b.status === "open") m[b.gamePk] = (m[b.gamePk] || 0) + 1; return m; }, [myBets]);

  /* ============================ UI ============================ */
  const overrideCount = Object.keys(bookOverrides).length;
  const liveCount = games.filter((g) => g.status === "LIVE").length;
  const pulledCount = games.filter((g) => (board[g.pk] || []).length).length;
  const moreCount = chipKeys.length;
  const sortOptions = [["ev:-1", "EV, high to low"], ["edge:-1", "Edge, high to low"], ["modelP:-1", "Model, high to low"], ["delta:-1", "Projection gap, high to low"], ["delta:1", "Projection gap, low to high"], ["odds:-1", "Longest odds first"], ["odds:1", "Shortest odds first"], ["name:1", "Player, A to Z"]].concat([[`${boardSort.k}:${boardSort.d}`, "Sorted by a column"]].filter(([v]) => !["ev:-1", "edge:-1", "modelP:-1", "delta:-1", "delta:1", "odds:-1", "odds:1", "name:1"].includes(v)));
  const onSort = (v) => { const [k, d] = v.split(":"); setBoardSort({ k, d: Number(d) }); };
  const askTrackAll = (always = false) => ((always || untrackedCount > 25) ? confirmDialog({ title: `Track ${untrackedCount} plays?`, body: "Every play in the current view that you are not already tracking is added to My bets at 1 unit.", confirm: "Track all", onConfirm: trackAllFiltered }) : trackAllFiltered());
  // the Board's extra filters: in the Filters popover on a computer, in the filter sheet on a phone
  const advancedFields = (<>
    <Field label="Minimum EV %"><TextIn value={f.minEV} onChange={(minEV) => setF({ minEV })} /></Field>
    <Field label="Minimum edge %"><TextIn value={f.minEdge} onChange={(minEdge) => setF({ minEdge })} /></Field>
    <Field label="Minimum model %"><TextIn value={f.minModel} onChange={(minModel) => setF({ minModel })} placeholder="e.g. 65" /></Field>
    <Field label="Projection gap, at least" title="Projection minus the line"><TextIn value={f.minDelta} onChange={(minDelta) => setF({ minDelta })} placeholder="e.g. 0.5" /></Field>
    <Field label="Projection gap, at most" title="Projection minus the line"><TextIn value={f.maxDelta} onChange={(maxDelta) => setF({ maxDelta })} placeholder="e.g. 2.0" /></Field>
    <Field label="Odds no shorter than"><TextIn value={f.minOdds} onChange={(minOdds) => setF({ minOdds })} placeholder="e.g. -300" /></Field>
    <Field label="Odds no longer than"><TextIn value={f.maxOdds} onChange={(maxOdds) => setF({ maxOdds })} placeholder="e.g. +300" /></Field>
    {hasSignals ? <Field label="Projection signal"><Select sm label="Projection signal" value={f.signal} onChange={(signal) => setF({ signal })} options={[["all", "Any"], ["moderate", "Moderate +"], ["strong", "Strong"]]} /></Field> : null}
    <Field label="Type"><Select sm label="Type" value={f.cls} onChange={(cls) => setF({ cls })} options={[["all", "All"], ["props", "Props"], ["lines", "Lines"]]} /></Field>
    <Switch on={f.aligned} onChange={(aligned) => setF({ aligned })} title="Only plays where the projection sits on the bet's side of the line">Projection agrees with the side</Switch>
  </>);
  const gamesReady = games.filter((g) => detail[g.pk] && detail[g.pk].ready).length;
  const trendMore = (trendMinHit !== "" ? 1 : 0) + (trendSourceFilter !== "all" ? 1 : 0);
  // a phone's Filters button also holds the market, game and side
  const trendPhoneMore = trendMore + (trendCatFilter !== "all" ? 1 : 0) + (trendGameFilter !== "all" ? 1 : 0) + (trendSideFilter !== "all" ? 1 : 0);
  let budget = shown;
  return (
    <>
      <header className="top">
        <MenuBtn />
        <h1>{meta.title}</h1>
        <div className="tabs" role="tablist">
          {TABS.map(([k, l]) => (
            <button type="button" role="tab" aria-selected={tab === k} key={k} className={cx("tab", tab === k && "on")} onClick={() => setTab(k)}>
              {l}{k === "board" && boardEntries.length ? <small className="num">{boardEntries.length.toLocaleString()}</small> : null}{k === "trends" && trendCards.length ? <small className="num">{trendCards.length.toLocaleString()}</small> : null}
            </button>
          ))}
        </div>
        <span className="grow" />
        <div className="row" style={{ gap: 2 }}>
          <Btn sm icon kind="ghost" aria-label="Previous day" title="Previous day" onClick={() => shiftDate(-1)}><ChevronLeft /></Btn>
          <input type="date" className="field datefield num" aria-label="Slate date" value={date} onChange={(e) => { if (e.target.value) setDate(e.target.value); }} />
          <Btn sm icon kind="ghost" aria-label="Next day" title="Next day" onClick={() => shiftDate(1)}><ChevronRight /></Btn>
          {date !== todayStr() ? <Btn sm onClick={() => setDate(todayStr())}>Today</Btn> : null}
        </div>
        <span className="hide-s"><Select label="Sportsbook" value={book} onChange={setBook} options={BOOKS.map((b) => [b.key, b.label])} /></span>
        <span>
          <Pop right width={380} button={(o, t) => <Btn icon on={o || overrideCount > 0} onClick={t} aria-label="More options" title={meta.overrideTitle}><MoreHorizontal /></Btn>}>
            {(close) => (<>
              {/* on a phone the sportsbook picker lives in here (2026-12-30) */}
              <div className="show-s"><label className="frow" style={{ gridTemplateColumns: "1fr 170px", marginBottom: 10 }}><span>Sportsbook</span><Select sm label="Sportsbook" value={book} onChange={setBook} options={BOOKS.map((b) => [b.key, b.label])} /></label></div>
              <div className="h2">Per-market books{overrideCount ? ` (${overrideCount})` : ""}</div>
              <p className="note">Sources one market's odds from another book, but only when {BOOK_LABELS[book]} does not carry that market for the game. It costs no extra credits: both books come back in one pull.</p>
              <div style={{ maxHeight: 300, overflow: "auto", display: "grid", gap: 6 }}>
                {ALL_PROPS.map((t) => (
                  <label key={t} className="frow" style={{ gridTemplateColumns: "1fr 170px" }}><span>{t}</span>
                    <select className="field sm" value={bookOverrides[t] || ""} onChange={(e) => setBookOverride(t, e.target.value)}>
                      <option value="">Same as {BOOK_LABELS[book]}</option>
                      {BOOKS.filter((b) => b.key !== book).map((b) => <option key={b.key} value={b.key}>{b.label}</option>)}
                    </select>
                  </label>
                ))}
              </div>
              <div style={{ borderTop: "1px solid var(--line)", paddingTop: 10 }}>
                <Btn sm kind="danger" disabled={!boardEntries.length} onClick={() => { close(); confirmDialog({ title: "Clear the pulled odds?", body: `The ${meta.title} board for this date is emptied. Pulling the odds again uses credits. Tracked bets and the board log are kept.`, confirm: "Clear odds", danger: true, onConfirm: clearPulledOdds }); }}><Trash2 />Clear pulled odds</Btn>
              </div>
            </>)}
          </Pop>
        </span>
        <Btn kind="primary" disabled={loading} onClick={() => loadSchedule(date)} title="Reload the schedule and stats. Odds already pulled for this date are kept."><RefreshCw /><span className="hide-s">{loading ? "Loading" : "Refresh"}</span></Btn>
      </header>

      {err ? <Banner onClose={() => setErr("")}>{err}</Banner> : null}

      {/* ---------------- SLATE ---------------- */}
      {tab === "slate" && (
        <div className="screen">
          <div className="bar">
            <span className="mid">{loading && !games.length ? "Loading the schedule" : `${games.length} game${games.length === 1 ? "" : "s"}${liveCount ? `, ${liveCount} live` : ""}. Odds pulled for ${pulledCount}.`}</span>
            {autoNote ? <span className="note hide-s" title="Odds are pulled automatically about 3 hours and 30 minutes before each game, and priced here with no credits spent">Auto pull {clock(autoNote.at)}: {autoNote.games} game{autoNote.games === 1 ? "" : "s"} updated</span> : <span className="note hide-s" title="Odds are pulled automatically about 3 hours and 30 minutes before each game, and priced here with no credits spent">Auto pulls: 3 h and 30 min before each game</span>}
            <span className="grow" />
            <span className="note num show-s" style={{ width: "100%" }}>Credits {credits != null ? credits.toLocaleString() : "–"}{autoNote ? ` · auto pull ${clock(autoNote.at)}` : ""}</span>
            <span className="note num hide-s">Odds credits <b className={credits != null && credits < 1000 ? "warn" : ""} style={{ fontWeight: 620, color: credits != null && credits < 1000 ? undefined : "var(--ink)" }}>{credits != null ? credits.toLocaleString() : "–"}</b>{stamp ? `, schedule loaded ${stamp.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : ""}</span>
            <Btn disabled={!unpulled.length || !!pullingAll || oddsLoading != null} onClick={askPullAll}><Download />{pullingAll ? `Pulling ${pullingAll.done} of ${pullingAll.total}` : unpulled.length ? `Pull odds for all ${unpulled.length}` : "All games pulled"}</Btn>
          </div>
          <div className="scroll">
            {games.map((g) => {
              const d = detail[g.pk], isOpen = open === g.pk, hasOdds = (board[g.pk] || []).length;
              const scored = (g.status === "LIVE" || g.status === "FINAL") && g.homeScore != null;
              const fin = g.status === "FINAL", busy = oddsLoading === g.pk;
              return (
                <div key={g.pk} className={cx("game", isOpen && "open")}>
                  <div className="game-row" onClick={() => expand(g)}>
                    <div className="num game-when">
                      {g.status === "LIVE" ? <span className="row" style={{ gap: 6, color: "var(--live)" }}><span className="livedot" />{scored ? sport.game.liveLabel(g) : "Live"}</span> : fin ? <span className="mid">Final{sport.game.finalSuffix(g) || ""}</span> : g.time}
                    </div>
                    <div className="matchup">
                      <Team sport={sport.id} ab={g.away} lg /><span className={cx("num", fin && g.awayScore < g.homeScore && "lose")}>{scored ? g.awayScore : ""}</span>
                      <span className="at">at</span>
                      <Team sport={sport.id} ab={g.home} lg /><span className={cx("num", fin && g.homeScore < g.awayScore && "lose")}>{scored ? g.homeScore : ""}</span>
                    </div>
                    <div className="hide-s"><Chip s={g.status} label={sport.game.statusLabel ? sport.game.statusLabel(g) : null} /></div>
                    <div className="hide-s game-facts">{g.manual ? <span className="mid">Added by hand</span> : <SlateFacts facts={slateFacts(sport, g)} sportId={sport.id} />}</div>
                    <div className="game-actions" onClick={(e) => e.stopPropagation()}>
                      <span className="hide-s">{trackedByGame[g.pk] ? <Badge kind="accent" title={`${trackedByGame[g.pk]} open tracked bet${trackedByGame[g.pk] === 1 ? "" : "s"} on this game`}>{trackedByGame[g.pk]} tracked</Badge> : null}</span>
                      {g.manual || fin ? <span /> : hasOdds
                        ? <Btn disabled={busy || !!pullingAll} title={`${hasOdds} priced plays on the Board. Pull this game's odds again.`} onClick={() => getOdds(g)}><RefreshCw />{busy ? "Pulling" : pulledAt[g.pk] ? <><span className="hide-s">Pulled </span>{clock(pulledAt[g.pk])}</> : "Pull again"}</Btn>
                        : <Btn kind="primary" disabled={busy || !!pullingAll} onClick={() => getOdds(g)}><Download />{busy ? "Pulling" : "Pull odds"}</Btn>}
                    </div>
                    <Expander open={isOpen} label={isOpen ? "Hide lineups" : "Show lineups"} onClick={(e) => { e.stopPropagation(); expand(g); }} />
                    {/* phones: the same team lines under the matchup; the status chip only when the lines carry no
                        confirmed/expected tags of their own (2026-12-30) */}
                    {/* phones: the team lines replace the big matchup (one line per team, score once it starts), with the
                        venue, status chip and tracked count beside the time (2026-12-30) */}
                    {g.manual ? <div className="show-s game-meta note">Added by hand</div> : (() => {
                      const fx = slateFacts(sport, g), tagged = (fx.rows || []).some((r) => r.tag);
                      const chip = tagged || g.status === "LIVE" || fin ? null : <Chip s={g.status} label={sport.game.statusLabel ? sport.game.statusLabel(g) : null} />;
                      return (<>
                        <div className="show-s game-meta"><SlateFacts part="note" facts={fx} sportId={sport.id} tracked={trackedByGame[g.pk] || 0} chip={chip} /></div>
                        <div className="show-s game-sub"><SlateFacts part="rows" facts={fx} sportId={sport.id} scores={scored ? [g.awayScore, g.homeScore, fin] : null} /></div>
                      </>);
                    })()}
                  </div>
                  {isOpen ? (
                    <div className="game-detail">
                      {d && d.loading ? <div className="note" style={{ padding: "12px 0" }}>Loading lineups and stats.</div> : null}
                      {g.manual ? <div className="note" style={{ padding: "12px 0" }}>A game added by hand has no model context. Track its bets by hand from My bets.</div> : null}
                      {d && d.ready ? (<>
                        <GameDetail g={g} view={sport.slateView(g, d)} sportId={sport.id} onDraft={(dr) => draftFromGame(g, dr.kind, dr.id, dr.name)} onAnalysis={goToAnalysis} />
                        {hasOdds ? <div className="row"><span className="mid">{hasOdds} priced plays from this game are on the Board.</span><Btn sm onClick={() => { setF({ game: String(g.pk) }); setTab("board"); }}>Open them on the Board</Btn></div>
                          : !fin ? <div className="row"><span className="mid">No odds pulled for this game yet.</span><Btn sm kind="primary" disabled={busy || !!pullingAll} onClick={() => getOdds(g)}><Download />{busy ? "Pulling" : `Pull ${BOOK_LABELS[book] || book} odds`}</Btn></div> : null}
                      </>) : null}
                    </div>
                  ) : null}
                </div>
              );
            })}
            {!games.length && !loading ? <Empty title="No games on this date">Pick another date, or add a game by hand below.</Empty> : null}
            <div style={{ padding: "14px 20px" }}>
              <Btn sm kind="ghost" onClick={() => setShowManual((s) => !s)}><Plus />{showManual ? "Hide" : "Add a game by hand"}</Btn>
              {showManual ? (
                <div className="row wrap" style={{ marginTop: 10 }}>
                  {[["away", "Away"], ["home", "Home"], ["time", "Time"]].map(([k, ph]) => <TextIn key={k} num={false} width={96} placeholder={ph} aria-label={ph} value={mg[k]} onChange={(v) => setMg((p) => ({ ...p, [k]: v }))} />)}
                  <Btn sm kind="primary" disabled={!mg.away || !mg.home} onClick={addManualGame}>Add game</Btn>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      )}

      {/* ---------------- BOARD ---------------- */}
      {tab === "board" && (boardEntries.length === 0 ? (
        <div className="scroll"><Empty title="No odds pulled yet" action={<Btn kind="primary" onClick={() => setTab("slate")}>Go to the slate</Btn>}>The board fills in as you pull odds for each game. Every pull is also saved to the board log for the Model tab.</Empty></div>
      ) : (
        <div className="screen">
          <div className="bar">
            <SearchField value={f.q} onChange={(q) => setF({ q })} placeholder="Search player or team" />
            {/* on a phone everything but the search moves into one filter sheet (2026-12-26) */}
            <span className="show-s"><Btn on={activeKeys.filter((k) => k !== "q").length > 0} onClick={() => setFilterSheet(true)}><ListFilter />Filters{activeKeys.filter((k) => k !== "q").length ? ` (${activeKeys.filter((k) => k !== "q").length})` : ""}</Btn></span>
            <span className="hide-s"><Select label="Market" value={f.cat} onChange={(cat) => setF({ cat })} options={[["all", "All markets"], ...CATEGORY_ORDER.map((c) => [c, c])]} /></span>
            <span className="hide-s"><Select label="Game" value={f.game} onChange={(game) => setF({ game })} options={[["all", "All games"], ...boardGames.map((x) => [x.pk, x.label.replace("@", " at ")])]} /></span>
            <span className="hide-s"><Seg label="Side" value={f.side} onChange={(side) => setF({ side })} options={[["all", "Both"], ["over", "Over"], ["under", "Under"]]} /></span>
            <span className="hide-s"><Pop width={320} button={(o, t) => <Btn on={o || moreCount > 0} onClick={t}><ListFilter />Filters{moreCount ? ` (${moreCount})` : ""}</Btn>}>
              {advancedFields}
            </Pop></span>
            {/* on a phone the sortable columns are hidden, so sorting moves here */}
            <span className="show-s" />
            <span className="grow hide-s" />
            {Object.keys(coverage).length > 0 ? <span className="hide-s"><Btn icon on={showCoverage} onClick={toggleShowCoverage} aria-label="Odds feed diagnostics" title="Odds feed diagnostics for each pulled game"><Bug /></Btn></span> : null}
            <span className="hide-s"><Pop right width={300} button={(o, t) => <Btn on={o} onClick={t} className="presetbtn" title={currentPreset ? `Preset: ${currentPreset.name}` : "Presets"}><BookmarkPlus /><span className="trunc grow" style={{ textAlign: "left" }}>{currentPreset ? currentPreset.name : "Custom filters"}</span><ChevronDown /></Btn>}>
              {(close) => (<>
                <div style={{ display: "grid", gap: 2 }}>
                  {allPresets.map((p) => (
                    <div className="row" key={p.id} style={{ gap: 2 }}>
                      <button type="button" className="menu-item" onClick={() => { setF({ ...EMPTY_F, ...p.f, q: f.q, game: f.game }); close(); }}>{currentPreset && currentPreset.id === p.id ? <Check size={14} /> : <span style={{ width: 14 }} />}<span className="trunc">{p.name}</span></button>
                      {String(p.id).startsWith("u") ? <Btn sm icon kind="ghost" aria-label={`Delete preset ${p.name}`} title="Delete preset" onClick={() => removePreset(p.id)}><X /></Btn> : null}
                    </div>
                  ))}
                </div>
                <div style={{ borderTop: "1px solid var(--line)", paddingTop: 10 }} className="row">
                  <TextIn num={false} className="field sm grow" placeholder="Name the current filters" value={presetName} onChange={setPresetName} />
                  <Btn sm kind="primary" disabled={!presetName.trim()} onClick={() => { savePreset(); close(); }}>Save</Btn>
                </div>
              </>)}
            </Pop></span>
            <span className="hide-s"><Btn kind="primary" style={{ minWidth: 132 }} disabled={!untrackedCount} title="Track every play in the current view" onClick={() => askTrackAll()}>Track all ({untrackedCount})</Btn></span>
          </div>
          <div className="bar tight">
            <span className="hide-s"><Switch on={f.evOnly} onChange={(evOnly) => setF({ evOnly })}>+EV only</Switch></span>
            <span className="hide-s"><Switch on={f.best} onChange={(best) => setF({ best })} title="Of the two sides of a market, show the one with the higher expected return">Best side only</Switch></span>
            {chipKeys.length ? <span className="sep hide-s" /> : null}
            {chipKeys.map((k) => <span className="chip" key={k}>{CHIP[k](f[k])}<button type="button" aria-label="Remove filter" onClick={() => setF({ [k]: EMPTY_F[k] })}><X /></button></span>)}
            {activeKeys.length ? <Btn sm kind="ghost" onClick={clearFilters}>Clear all</Btn> : null}
            <span className="grow" />
            <span className="note num">{boardRows.length === boardEntries.length ? `${boardRows.length.toLocaleString()} plays` : `${boardRows.length.toLocaleString()} of ${boardEntries.length.toLocaleString()} plays`}</span>
            <span className="hide-s"><Seg label="Layout" value={boardView} onChange={setBoardView} options={[["flat", "Flat"], ["grouped", "By market"]]} /></span>
          </div>
          {filterSheet ? (
            <div className="sheet-wrap" onPointerDown={(e) => { if (e.target === e.currentTarget) setFilterSheet(false); }}>
              <div className="sheet" role="dialog" aria-modal="true" aria-label="Board filters">
                <div className="sheet-head"><b className="grow">Filters</b>{activeKeys.length ? <Btn sm kind="ghost" onClick={clearFilters}>Clear all</Btn> : null}<Btn sm icon kind="ghost" aria-label="Close" onClick={() => setFilterSheet(false)}><X /></Btn></div>
                <div className="sheet-body">
                  <Field label="Preset"><Select sm label="Preset" value={currentPreset ? String(currentPreset.id) : ""} onChange={(id) => { const p = allPresets.find((x) => String(x.id) === id); if (p) setF({ ...EMPTY_F, ...p.f, q: f.q, game: f.game }); }} options={[...(currentPreset ? [] : [["", "Custom filters"]]), ...allPresets.map((p) => [String(p.id), p.name])]} /></Field>
                  <Field label="Market"><Select sm label="Market" value={f.cat} onChange={(cat) => setF({ cat })} options={[["all", "All markets"], ...CATEGORY_ORDER.map((c) => [c, c])]} /></Field>
                  <Field label="Game"><Select sm label="Game" value={f.game} onChange={(game) => setF({ game })} options={[["all", "All games"], ...boardGames.map((x) => [x.pk, x.label.replace("@", " at ")])]} /></Field>
                  <Field label="Side"><Seg label="Side" value={f.side} onChange={(side) => setF({ side })} options={[["all", "Both"], ["over", "Over"], ["under", "Under"]]} /></Field>
                  <Field label="Sort"><Select sm label="Sort" value={`${boardSort.k}:${boardSort.d}`} onChange={onSort} options={sortOptions} /></Field>
                  <Field label="Layout"><Seg label="Layout" value={boardView} onChange={setBoardView} options={[["flat", "Flat"], ["grouped", "By market"]]} /></Field>
                  <div className="row wrap"><Switch on={f.evOnly} onChange={(evOnly) => setF({ evOnly })}>+EV only</Switch><Switch on={f.best} onChange={(best) => setF({ best })}>Best side only</Switch></div>
                  {advancedFields}
                  <div className="sheet-sep" />
                  <Btn disabled={!untrackedCount} onClick={() => { setFilterSheet(false); askTrackAll(true); }}><Plus />Track all {untrackedCount.toLocaleString()} plays in this view</Btn>
                </div>
                <div className="sheet-foot"><Btn kind="primary" style={{ width: "100%" }} onClick={() => setFilterSheet(false)}>Show {boardRows.length.toLocaleString()} plays</Btn></div>
              </div>
            </div>
          ) : null}
          <div className="scroll">
            {showCoverage && Object.keys(coverage).length > 0 ? (
              <div style={{ padding: "12px 20px", borderBottom: "1px solid var(--line)" }}>
                <Panel title="Odds feed diagnostics" sub="What each pull returned. Mostly useful when a market is missing." actions={<Btn sm kind="ghost" onClick={toggleShowCoverage}>Hide</Btn>}>
                  <div className="grid" style={{ gap: 12 }}>
                    {Object.values(coverage).map((c, i) => (
                      <div key={i} className="note num" style={{ display: "grid", gap: 2 }}>
                        <div><b style={{ color: "var(--ink)" }}>{c.game.replace("@", " at ")}</b>, {BOOK_LABELS[c.usedBook || c.book] || c.usedBook || c.book}: <span className="mid">{c.matched.length ? c.matched.join(", ") : "no players matched"}</span></div>
                        <div>Raw markets returned: {c.rawKeys && c.rawKeys.length ? c.rawKeys.join(", ") : "none"}</div>
                        <div>{c.hasHR
                          ? <span className="pos">{meta.diagnosticsMarketKey} is present{c.hrSample ? `. Sample: name "${c.hrSample.name}", description "${c.hrSample.description}", point ${c.hrSample.point}` : ""}</span>
                          : <span className="warn">{meta.diagnosticsMarketKey} was not returned by {BOOK_LABELS[c.usedBook || c.book] || c.usedBook || c.book} (the book or feed did not carry it for this game)</span>}</div>
                        {c.hrFellBack ? <div className="accent-t">{meta.diagnosticsType} odds fell back to {BOOK_LABELS[c.hrUsedBook] || c.hrUsedBook} for this game (the primary book did not carry it)</div> : null}
                        {!c.hasHR && !c.hrFellBack && c.hrOverrideAvailable === false ? <div className="warn">The fallback book did not carry {meta.diagnosticsType} odds for this game either</div> : null}
                        {c.statcast ? <div className={c.statcast.verdict === "statcast_confirmed" ? "pos" : ""}>Statcast: {c.statcast.verdict}, exit-velocity balls {c.statcast.battedBallsWithExitVelo || 0}, xBA balls {c.statcast.battedBallsWithXBA || 0}</div> : null}
                        {c.statcast && c.statcast.sources ? <div>Source: {c.statcast.sources}</div> : null}
                        {c.books && c.books.length > 1 ? <div>Books in the response: {c.books.join(", ")}</div> : null}
                      </div>
                    ))}
                  </div>
                </Panel>
              </div>
            ) : null}
            {!boardRows.length ? <Empty title="Nothing matches these filters" action={<Btn onClick={clearFilters}>Clear filters</Btn>}>{boardEntries.length.toLocaleString()} plays are on the board for {boardGames.length} game{boardGames.length === 1 ? "" : "s"}.</Empty> : (
              <table className="tbl">
                <BoardHead sort={boardSort} onSort={setBoardSort} signals={hasSignals} />
                <tbody>
                  {boardGroups.map(([t, list]) => {
                    if (budget <= 0) return null;
                    const slice = list.slice(0, budget); budget -= slice.length;
                    return (
                      <React.Fragment key={t || "all"}>
                        {t ? <tr className="group"><td colSpan={12}>{t}<span className="dim num" style={{ fontWeight: 480 }}> &nbsp;{list.length} play{list.length === 1 ? "" : "s"}, best EV {fSigned(Math.max(...list.map((e) => e.ev ?? -9)))}</span></td></tr> : null}
                        {slice.map((e) => <BoardRow key={e.id} e={e} sportId={sport.id} cfg={rowCfg} bookLabel={BOOK_LABELS[e.book] || e.book} tracked={trackedKeys.has(e.id)} onTrack={onTrack} onUntrack={onUntrack} onPlayer={onPlayer} />)}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            )}
            {boardRows.length > shown ? <div className="more"><Btn onClick={() => setShown((n) => n + 100)}>Show 100 more ({(boardRows.length - shown).toLocaleString()} left)</Btn></div> : null}
          </div>
        </div>
      ))}

      {/* ---------------- TRENDS ---------------- */}
      {tab === "trends" && (
        <div className="screen">
          {sport.lab ? <SubNav label="Trends view" value={trendsView} onChange={setTrendsView} options={[["players", "Player trends"], ["screener", "Screener"], ...(sport.dvp ? [["defense", "Defense vs position"]] : [])]} /> : null}
          {trendsView === "screener" && sport.lab ? <ScreenerView sportId={sport.id} markets={sport.config.TREND_PROPS || []} timeLabel={sport.lab.timeLabel} hasDefense={!!dvp}
            subjects={screenSubjects} loadedGames={gamesReady} totalGames={games.filter((g) => !g.manual).length} onLoadAll={() => loadTrendsForGames(games)} loadingAll={!!trendBulkLoading}
            defense={screenDefense} yesNo={yesNoFn} trackedKeys={trackedKeys} onTrack={trackLab} onUntrack={untrackBet} onOptimize={sendToOptimizer}
            onOpenLab={(r, rule) => { const su = screenSubjects.find((x) => x.pid === r.pid && x.gamePk === r.gamePk); setLabOpen({ pk: String(r.gamePk), pid: String(r.pid), market: r.market, side: r.side, line: r.line, filter: ruleFilter(rule, su ? su.isHome : true) }); }} /> :
          trendsView === "defense" && sport.dvp ? <DvpView src={dvp} loading={dvpLoading || !dvpSrc} modeKey={dvpSeason ? dvpSeason.mode.key : dvpMode} onMode={setDvpMode} todayTeams={Object.fromEntries(games.flatMap((g) => [[g.home, `vs ${g.away}`], [g.away, `at ${g.home}`]]))} todayGoalies={todayGoalies} /> : <>
          <div className="bar">
            <SearchField value={trendSearch} onChange={setTrendSearch} placeholder="Search player or team" />
            <span className="hide-s"><Select label="Market" value={trendCatFilter} onChange={setTrendCatFilter} options={[["all", "All markets"], ...TREND_PROPS.map((t) => [t, t])]} /></span>
            <span className="hide-s"><Select label="Game" value={trendGameFilter} onChange={setTrendGameFilter} options={[["all", "All games"], ...trendGames.map((g) => [g.pk, g.label.replace("@", " at ")])]} /></span>
            <span className="hide-s"><Seg label="Side" value={trendSideFilter} onChange={setTrendSideFilter} options={[["all", "Both"], ["over", "Over"], ["under", "Under"]]} /></span>
            <span className="label hide-s">Sample</span>
            <span className="hide-s"><Seg label="Sample size" value={trendRecentN} onChange={setTrendRecentN} options={[5, 8, 10, 15, 20].map((n) => [n, `Last ${n}`])} /></span>
            <Pop width={320} button={(o, t) => <Btn on={o || trendMore > 0 || trendPhoneMore > 0} onClick={t}><ListFilter />Filters<span className="hide-s">{trendMore ? ` (${trendMore})` : ""}</span><span className="show-si">{trendPhoneMore ? ` (${trendPhoneMore})` : ""}</span></Btn>}>
              {/* on a phone the toolbar's market, game, side and sample move in here, with a sort (2026-12-30) */}
              <div className="show-s"><div className="grid" style={{ gap: 10, paddingBottom: 10, marginBottom: 2, borderBottom: "1px solid var(--line)" }}>
                <Field label="Market"><Select sm label="Market" value={trendCatFilter} onChange={setTrendCatFilter} options={[["all", "All markets"], ...TREND_PROPS.map((t) => [t, t])]} /></Field>
                <Field label="Game"><Select sm label="Game" value={trendGameFilter} onChange={setTrendGameFilter} options={[["all", "All games"], ...trendGames.map((g) => [g.pk, g.label.replace("@", " at ")])]} /></Field>
                <Field label="Side"><Seg label="Side" value={trendSideFilter} onChange={setTrendSideFilter} options={[["all", "Both"], ["over", "Over"], ["under", "Under"]]} /></Field>
                <Field label="Sample"><Select sm label="Sample size" value={String(trendRecentN)} onChange={(v) => setTrendRecentN(Number(v))} options={[5, 8, 10, 15, 20].map((n) => [String(n), `Last ${n} games`])} /></Field>
                <Field label="Sort"><SortPicker sort={trendSort} onSort={setTrendSort} fields={[["recentForm", `Last ${trendRecentN} hit rate`], ["cushion", `Clears ${Math.round(labTarget * 100)}%`], ["oppSoft", "Opp D softness"], ["vsOpp", "Vs opponent"], ["homeAway", "Home or away"], ["ev", "EV"], ["modelP", "Model"], ["odds", "Odds"], ["name", "Player"], ["game", "Game"], ["type", "Market"]]} /></Field>
              </div></div>
              <label className="frow" style={{ gridTemplateColumns: "1fr 150px" }}><span>Target hit rate</span><Select sm label="Target hit rate" value={String(labTarget)} onChange={(v) => { setLabTarget(Number(v)); writeLS("ef_lab_target_v1", Number(v)); }} options={[0.5, 0.6, 0.65, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95].map((t) => [String(t), `${Math.round(t * 100)}%`])} /></label>
              <Field label="Minimum hit rate %"><TextIn value={trendMinHit} onChange={setTrendMinHit} /></Field>
              <label className="frow" style={{ gridTemplateColumns: "1fr 150px" }}><span>Measured on</span><Select sm label="Hit rate measured on" value={trendSplit} onChange={setTrendSplit} options={[["recentForm", "Recent form"], ["vsOpp", "Vs opponent"], ["homeAway", "Home or away"]]} /></label>
              <label className="frow" style={{ gridTemplateColumns: "1fr 150px" }}><span>Line source</span><Select sm label="Line source" value={trendSourceFilter} onChange={setTrendSourceFilter} options={[["all", "Any"], ["book", "Book line"], ["model", "No book line"]]} /></label>
            </Pop>
            {trendFiltersActive ? <Btn sm kind="ghost" onClick={clearTrendFilters}>Clear</Btn> : null}
            <span className="grow" />
            {games.length > 0 ? <span className="note num">{trendBulkLoading ? `Loading ${trendBulkLoading.done} of ${trendBulkLoading.total}` : `${gamesReady} of ${games.length} games loaded`}, {filteredTrends.length.toLocaleString()} trends</span> : null}
            {games.some((g) => !g.manual && !(detail[g.pk] && detail[g.pk].ready)) ? <Btn sm disabled={!!trendBulkLoading} onClick={() => loadTrendsForGames(games)}>Load the rest</Btn> : null}
          </div>
          <div className="scroll">
            {games.length === 0 ? <Empty title="No slate loaded">Trends are built from the games on the Slate.</Empty>
              : trendCards.length === 0 ? (
                trendDebug.players === 0 ? (
                  <Empty title="No game data loaded yet" action={<Btn kind="primary" disabled={!!trendBulkLoading} onClick={() => loadTrendsForGames(games)}>{trendBulkLoading ? `Loading ${trendBulkLoading.done} of ${trendBulkLoading.total}` : "Load trends for all games"}</Btn>}>
                    Trends read the same lineups and game logs the Slate and Board use ({meta.statsSource}). Loading them is free and uses no odds credits.
                  </Empty>
                ) : (
                  <Empty title="Games are loaded, but no trends came out">
                    <div className="num">Game log this season: {trendDebug.withCurGames} of {trendDebug.players} players. With last season as a fallback: {trendDebug.withAnyGames} of {trendDebug.players}. Prop checks run: {trendDebug.propAttempts}. Trends built: {trendDebug.cardsBuilt}.</div>
                    <div style={{ marginTop: 8 }}>{trendDebug.withAnyGames === 0
                      ? "Every player's game log came back empty. Press Refresh, then load trends again. If it is still zero after that, check the browser console for warnings."
                      : "Game logs are loading, but no player cleared a line in any split. Try a wider sample, or this slate's players may have too short a history."}</div>
                  </Empty>
                )
              ) : filteredTrends.length === 0 ? <Empty title="No trends match these filters" action={<Btn onClick={clearTrendFilters}>Clear filters</Btn>} />
              : (
                <table className="tbl dense">
                  <thead><tr>
                    <Th k="name" sort={trendSort} onSort={setTrendSort}>Player</Th><Th k="game" sort={trendSort} onSort={setTrendSort} className="hide-s">Game</Th><Th k="type" sort={trendSort} onSort={setTrendSort} className="hide-s">Pick</Th>
                    <Th k="odds" sort={trendSort} onSort={setTrendSort} r className="hide-s hide-m">Odds</Th><Th k="recentForm" sort={trendSort} onSort={setTrendSort} r>Last {trendRecentN}</Th><Th k="cushion" sort={trendSort} onSort={setTrendSort} r title={`The toughest line he cleared at least ${Math.round(labTarget * 100)}% of the time over the same games, and how far it sits from this line (sort by that gap)`}>Clears {Math.round(labTarget * 100)}%</Th>
                    <Th k="oppSoft" sort={trendSort} onSort={setTrendSort} r className="hide-s" title="Tonight's opponent's defense rank against his position for this market: 1st = the best defense (allows the least, red), last = the softest (allows the most, green).">Opp D</Th><Th k="vsOpp" sort={trendSort} onSort={setTrendSort} r className="hide-s hide-t" title="His record against this opponent">Vs opponent</Th><Th k="homeAway" sort={trendSort} onSort={setTrendSort} r className="hide-s hide-m" title="His record in the same home or away spot as this game">Home or away</Th>
                    <Th k="modelP" sort={trendSort} onSort={setTrendSort} r className="hide-s hide-m hide-l">Model</Th><Th k="ev" sort={trendSort} onSort={setTrendSort} r className="hide-s">EV</Th><th style={{ width: 52 }} />
                  </tr></thead>
                  <tbody>{filteredTrends.slice(0, 400).map((c) => { const entry = c.boardEntryId ? entryById.get(c.boardEntryId) : null; return <TrendRow key={c.id} c={c} entry={entry} sportId={sport.id} cfg={rowCfg} tracked={entry ? trackedKeys.has(entry.id) : false} onTrack={onTrack} onUntrack={onUntrack} onPlayer={onPlayer} onLab={onLab} target={labTarget} />; })}</tbody>
                </table>
              )}
            {filteredTrends.length > 400 ? <div className="note" style={{ padding: 14, textAlign: "center" }}>Showing the first 400 of {filteredTrends.length.toLocaleString()}. Narrow the filters to see the rest.</div> : null}
          </div>
          </>}
          {labSubject ? <React.Suspense fallback={null}><LabPanel key={`${labSubject.gamePk}-${labSubject.pid}-${JSON.stringify(labOpen.filter || {})}`} sportId={sport.id} date={date} lab={sport.lab} yesNo={(t) => !!(isYesNoType && isYesNoType(t))} subject={labSubject}
            init={{ market: labOpen.market, side: labOpen.side, line: labOpen.line, filter: labOpen.filter || null }} entries={labEntries} trackedKeys={trackedKeys}
            defense={(m) => defenseFor(labSubject.opp, labSubject.pos, m, labSubject.pid)} alt={labAlt(labSubject.gamePk)} onOptimize={sendToOptimizer}
            onTrack={trackLab} onUntrack={untrackBet} onProfile={() => { const n = labSubject.name, id = labSubject.pid; setLabOpen(null); goToAnalysis({ id, name: n }); }} onClose={() => setLabOpen(null)} /></React.Suspense> : null}
        </div>
      )}

      {/* ---------------- PLAYERS ---------------- */}
      {tab === "analysis" && (
        <div className="screen">
          <div className="bar">
            <SearchField value={analysisQuery} onChange={setAnalysisQuery} onEnter={runAnalysisSearch} placeholder={`Search any ${meta.league} player, for example ${meta.searchPlaceholder}`} width={340} />
            <Btn kind="primary" disabled={analysisSearching || !analysisQuery.trim()} onClick={runAnalysisSearch}>{analysisSearching ? "Searching" : "Search"}</Btn>
            {(analysisProfile || analysisResults.length > 0 || analysisQuery) ? <Btn kind="ghost" onClick={() => { setAnalysisQuery(""); setAnalysisResults([]); setAnalysisProfile(null); setAnalysisErr(""); }}>Clear</Btn> : null}
            <span className="grow" />
            <span className="note hide-s">A player on the selected slate also gets matchup context, projections and his board markets.</span>
          </div>
          <div className="scroll"><div className="page" style={{ display: "grid", gap: 16 }}>
            {analysisErr ? <Banner onClose={() => setAnalysisErr("")}>{analysisErr}</Banner> : null}
            {analysisResults.length > 0 ? (
              <Panel title="Search results" sub={`${analysisResults.length} player${analysisResults.length === 1 ? "" : "s"}`}>
                <div className="grid g3" style={{ gap: 8 }}>
                  {analysisResults.map((p) => { const selected = analysisProfile && String(analysisProfile.player.id) === String(p.id); return (
                    <button type="button" key={p.id} className={cx("ticket pickable", selected && "on")} onClick={() => selectAnalysisPlayer(p)}><span className="name">{p.name}</span><span className="note num">{String(meta.searchResultLine(p)).replace(/ · /g, ", ").replace(/—/g, "–")}</span></button>
                  ); })}
                </div>
              </Panel>
            ) : null}
            {!analysisProfile && !analysisLoading && analysisResults.length === 0 ? <PlayerAnalysisIntro games={games} boardEntries={boardEntries} intro={meta.intro} sportId={sport.id} onPick={(p) => selectAnalysisPlayer(p)} /> : null}
            {analysisLoading ? <div className="note" style={{ padding: "40px 0", textAlign: "center" }}>Loading the player.</div> : null}
            {analysisProfile && !analysisLoading ? (
              <PlayerAnalysis
                view={sport.playerView({ profile: analysisProfile, spot: analysisSpot, detail: analysisDetail, projections: analysisProjections })}
                rowCfg={rowCfg} sportId={sport.id} statusLabel={sport.game.statusLabel || null}
                profile={analysisProfile} spot={analysisSpot} detail={analysisDetail}
                projections={analysisProjections} boardEntries={analysisBoardEntries} boardGameCount={analysisBoardGameCount}
                bookLabel={BOOK_LABELS[book] || book} oddsLoading={oddsLoading}
                oddsReady={!!(analysisSpot && (board[analysisSpot.game.pk] || []).length > 0 && coverage[analysisSpot.game.pk]?.book === book)}
                onFetchOdds={() => { if (analysisSpot) getOdds(analysisSpot.game); }}
                trackedKeys={trackedKeys} onTrack={onTrack} onUntrack={onUntrack}
              />
            ) : null}
          </div></div>
        </div>
      )}

      {/* ---------------- MODEL (board log) ---------------- */}
      {tab === "log" && <ModelPage sport={sport} rows={logRows} settling={boardLogSettling} message={boardLogSettleMsg} onSettle={settleFullBoardLog} onDownload={exportBoardLogCSV} onDownloadSnapshots={exportSnapshotsCSV} onClear={clearLog} />}

      {/* manual bet tray */}
      {draft ? (
        <div className="tray">
          <div><div className="name">{draft.name}</div><div className="note">{String(meta.draftKindLabel(draft.ctxKind) || "").toLowerCase()}, manual bet, {draft.game.replace("@", " at ")}</div></div>
          <label className="stack"><span className="label">Market</span><Select label="Market" value={draft.type} onChange={(v) => setDraft((p) => ({ ...p, type: v, line: DEFAULT_LINE[v] || "0.5" }))} options={sport.propsForKind(draft.ctxKind)} /></label>
          <label className="stack"><span className="label">Line</span><TextIn className="field num" width={84} value={draft.line} onChange={(v) => setDraft((p) => ({ ...p, line: v }))} placeholder="0.5" /></label>
          <label className="stack"><span className="label">Side</span><Seg label="Side" value={draft.side} onChange={(v) => setDraft((p) => ({ ...p, side: v }))} options={[["over", "Over"], ["under", "Under"]]} /></label>
          <label className="stack"><span className="label">Odds</span><TextIn className="field num" width={84} value={draft.odds} onChange={(v) => setDraft((p) => ({ ...p, odds: v }))} placeholder="-115" /></label>
          <span className="grow" />
          <Btn kind="ghost" onClick={() => setDraft(null)}>Cancel</Btn>
          <Btn kind="primary" disabled={draft.odds === ""} onClick={() => { addManualBet(); toast("Bet tracked. It is in My bets."); }}>Track bet</Btn>
        </div>
      ) : null}
    </>
  );
}
