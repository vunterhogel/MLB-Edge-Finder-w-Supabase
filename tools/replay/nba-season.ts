/* NBA season replay (joint plan, phase 1): the production v6.4 engine, game by game, with every input built only from
   box scores of games before that date, scored against what actually happened.

     node tools/run-ts.mjs tools/replay/nba-season.ts --season 2027 --data tools/replay/data/hoopr \
       [--from 2026-10-20] [--to 2026-11-29] [--board tools/replay/data/nba.csv ...] [--label baseline] [--every 1]

   Data: sportsdataverse hoopR box scores (ESPN ids, the files the app itself reads), in --data:
     player_box/parquet/player_box_{season}.parquet for the season and the two before it,
     team_box/parquet/team_box_{season}.parquet for the season and the one before it.
   Get them with: tools/replay/fetch-hoopr.sh

   What is production-equivalent: the engine (projectPlayer / playerMeans / probabilities, src/sports/nba/engine.ts),
   the matchup and role inputs (buildSeasonData / nbaMatchupInputs / nbaRoleInputs, src/sports/nba/matchups.ts), the
   game-log rows (same fields as data.ts toRow) and the per-player context (same as adapter.tsx playerCtx).
   What is not, and why (reported in every output):
     - no depth chart (not archived): isStarter = null, so the starter signal is his last game's start (as in the app
       whenever a start flag exists), and spot starters are off;
     - no injury report (not archived): every evaluated player played, so props are scored conditional on playing,
       the semantics a prop settles on. The doubtful workload factor (0.9) is never applied;
     - starters out tonight = regular starters who didn't play (box score), which also counts late scratches the
       pregame injury report would not have had.
   Outputs: <out>/nba-season-<season>-<label>.md and .json (metrics + manifest), and per-row CSV in
   tools/replay/data/out (not committed). */
import { createHash } from "node:crypto";
import { execSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { readParquet } from "../../src/core/dataProxy";
import { PLAYER_COLUMNS, TEAM_COLUMNS, buildSeasonData, nbaMatchupInputs, nbaRoleInputs } from "../../src/sports/nba/matchups";
import { MODEL_VERSION, NB_PHI, SG, playerMeans, projectPlayer } from "../../src/sports/nba/engine";
import { sampleNegBin, sampleShiftedGammaCount, withSeededRng, hashSeed } from "../../src/core/math";

const SCRIPT_VERSION = "nba-season-replay-1.0";
const arg = (k, d = null) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const argList = (k) => { const i = process.argv.indexOf(`--${k}`); if (i < 0) return []; const out = []; for (let j = i + 1; j < process.argv.length && !process.argv[j].startsWith("--"); j++) out.push(process.argv[j]); return out; };
const SEASON = Number(arg("season", "2027"));
const DATA = arg("data", "tools/replay/data/hoopr");
const FROM = arg("from", null), TO = arg("to", null);
const EVERY = Number(arg("every", "1"));          // evaluate every Nth game date (1 = all)
const LABEL = arg("label", new Date().toISOString().slice(0, 10));
const OUT = arg("out", "tools/replay/reports");
const ROWS_OUT = "tools/replay/data/out";
const BOARD = argList("board");
const DRAWS = 1000;                                // predictive draws per player-stat for interval coverage

const STATS = ["pts", "reb", "ast", "fg3m", "stl", "blk", "tov"];
const TYPE_OF = { pts: "Points", reb: "Rebounds", ast: "Assists", fg3m: "Three-Pointers Made", stl: "Steals", blk: "Blocks", tov: "Turnovers", pra: "Pts+Reb+Ast" };

const sha = (p) => createHash("sha256").update(readFileSync(p)).digest("hex");
async function parquet(path, cols) {
  const b = readFileSync(path);
  return readParquet(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), cols);
}
const day = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d || "").slice(0, 10));
const PCOLS = [...new Set([...PLAYER_COLUMNS, "three_point_field_goals_attempted", "field_goals_made", "field_goals_attempted", "free_throws_made", "free_throws_attempted", "team_score", "opponent_team_score", "home_away", "athlete_display_name"])];

async function loadSeason(season, withTeams) {
  const pf = join(DATA, "player_box/parquet", `player_box_${season}.parquet`), tf = join(DATA, "team_box/parquet", `team_box_${season}.parquet`);
  if (!existsSync(pf)) return null;
  const players = (await parquet(pf, PCOLS)).filter((x) => x.season_type === 2);
  const teams = withTeams && existsSync(tf) ? (await parquet(tf, TEAM_COLUMNS)).filter((x) => x.season_type === 2) : null;
  for (const x of players) x.game_date = day(x.game_date);
  if (teams) for (const t of teams) t.game_date = day(t.game_date);
  return { players, teams, files: [pf, ...(teams ? [tf] : [])] };
}
// a game-log row, same fields as data.ts toRow (ESPN game log) plus team / starter from the box score
const logRow = (x) => ({
  eventId: String(x.game_id), date: x.game_date, min: x.minutes || 0, pts: x.points || 0, reb: x.rebounds || 0, ast: x.assists || 0,
  stl: x.steals || 0, blk: x.blocks || 0, tov: x.turnovers || 0, fg3m: x.three_point_field_goals_made || 0, fgm: x.field_goals_made || 0,
  score: x.team_score != null && x.opponent_team_score != null ? `${x.team_score}-${x.opponent_team_score}` : null,
});
function byPlayer(players) {
  const m = new Map();
  for (const x of players) { if (x.did_not_play || !(x.minutes > 0)) continue; (m.get(x.athlete_id) || m.set(x.athlete_id, []).get(x.athlete_id)).push(x); }
  for (const list of m.values()) list.sort((a, b) => (a.game_date < b.game_date ? 1 : a.game_date > b.game_date ? -1 : 0)); // newest first
  return m;
}

// board log (optional): which players had props that night, and the real lines
const logged = new Map(); // date|pid|type -> { proj, ver } of the first logged over row (the app's own projection)
function loadBoard(paths) {
  const lines = new Map(); // date|pid -> { type: Set(lines) }
  for (const p of paths) {
    const txt = readFileSync(p, "utf8").split("\n"); const head = txt[0].split(",");
    const ix = (k) => head.indexOf(k);
    const iD = ix("date"), iP = ix("playerId"), iT = ix("type"), iL = ix("line"), iS = ix("side"), iLive = ix("live"), iPj = ix("proj"), iV = ix("modelVersion"), iAt = ix("loggedAt");
    for (let i = 1; i < txt.length; i++) {
      const c = txt[i].split(","); if (c.length < head.length || c[iS] !== "over" || c[iLive] === "true") continue;
      const k = `${c[iD]}|${c[iP]}`; const o = lines.get(k) || lines.set(k, {}).get(k);
      (o[c[iT]] = o[c[iT]] || new Set()).add(Number(c[iL]));
      const lk = `${k}|${c[iT]}`, prev = logged.get(lk);
      if (c[iPj] !== "" && (!prev || c[iAt] < prev.at)) logged.set(lk, { proj: Number(c[iPj]), ver: (c[iV].match(/nba-v[\d.]+/) || [c[iV]])[0], at: c[iAt] });
    }
  }
  return lines;
}

// the engine's own 10th-90th percentile interval, and the share of its own draws inside it (counts are discrete, so an
// inclusive integer interval holds more than 80%: observed coverage is judged against this, not against 80%)
function quantiles(draws, lo = 0.1, hi = 0.9) {
  const s = draws.slice().sort((a, b) => a - b), q10 = s[Math.floor(lo * (s.length - 1))], q90 = s[Math.ceil(hi * (s.length - 1))];
  return [q10, q90, s.filter((x) => x >= q10 && x <= q90).length / s.length];
}
function predictiveInterval(key, mean, seedStr) {
  return withSeededRng(hashSeed(seedStr), () => {
    const d: number[] = [];
    for (let i = 0; i < DRAWS; i++) d[i] = key === "pts" ? sampleShiftedGammaCount(mean, SG.pts.phi, SG.pts.shift) : key === "pra" ? sampleShiftedGammaCount(mean, SG["Pts+Reb+Ast"].phi, SG["Pts+Reb+Ast"].shift) : sampleNegBin(mean, NB_PHI[key]);
    return quantiles(d);
  });
}

async function main() {
  const t0 = Date.now();
  const cur = await loadSeason(SEASON, true), prior = await loadSeason(SEASON - 1, true), prior2 = await loadSeason(SEASON - 2, false);
  if (!cur || !prior) throw new Error(`Missing box scores for ${SEASON} or ${SEASON - 1} in ${DATA}. Run tools/replay/fetch-hoopr.sh`);
  const priorData = buildSeasonData(prior.teams, prior.players);
  const priorBy = byPlayer(prior.players), prior2By = prior2 ? byPlayer(prior2.players) : new Map();
  const board = loadBoard(BOARD);
  let dates = [...new Set(cur.players.map((x) => x.game_date))].sort();
  if (FROM) dates = dates.filter((d) => d >= FROM); if (TO) dates = dates.filter((d) => d <= TO);
  dates = dates.filter((_, i) => i % EVERY === 0);
  const rows = [];
  for (const D of dates) {
    const before = (xs) => xs.filter((x) => x.game_date < D);
    const asof = buildSeasonData(before(cur.teams), before(cur.players));
    const data = { cur: asof.rows, prior: priorData.rows, curRoles: asof.roles, priorRoles: priorData.roles, curMiss: asof.miss };
    // starters out tonight: regular starters (3+ of the team's last 5) who didn't play tonight (box-score proxy)
    const tonight = buildSeasonData(cur.teams.filter((x) => x.game_date <= D), cur.players.filter((x) => x.game_date <= D)).miss;
    const curBy = byPlayer(before(cur.players));
    const games = new Map();
    for (const x of cur.players) if (x.game_date === D) (games.get(x.game_id) || games.set(x.game_id, []).get(x.game_id)).push(x);
    for (const [gid, list] of games) {
      const home = list.find((x) => x.home_away === "home"), away = list.find((x) => x.home_away === "away");
      if (!home || !away) continue;
      const g = { homeId: home.team_id, awayId: away.team_id };
      const mx = nbaMatchupInputs(data, g, D);
      for (const x of list) {
        if (x.did_not_play || !(x.minutes > 0)) continue;
        const side = x.home_away === "home" ? "home" : "away";
        const role = nbaRoleInputs(data, x.athlete_id);
        const pr = (priorBy.get(x.athlete_id) || []).map(logRow), pr2 = (prior2By.get(x.athlete_id) || []).map(logRow);
        const ctx = {
          kind: "player", pos: x.athlete_position_abbreviation, isStarter: null, spotStarter: false, injuryStatus: null,
          hist: { cur: (curBy.get(x.athlete_id) || []).map(logRow).map(role.tag), prior: pr, prior2: pr.length < 10 ? pr2 : [] },
          teamId: x.team_id, priorTeam: role.priorTeam, priorStartShare: role.priorStartShare,
          startersOut: tonight[`${gid}:${x.team_id}`] || 0, mx: mx ? mx[side] : null,
        };
        const M = playerMeans(ctx);
        if (!(M.minutes > 0)) continue;
        const act = { pts: x.points || 0, reb: x.rebounds || 0, ast: x.assists || 0, fg3m: x.three_point_field_goals_made || 0, stl: x.steals || 0, blk: x.blocks || 0, tov: x.turnovers || 0 };
        act.pra = act.pts + act.reb + act.ast;
        const mean = { pts: M.pts, reb: M.reb, ast: M.ast, fg3m: M.fg3m, stl: M.stl, blk: M.blk, tov: M.tov, pra: M.pts + M.reb + M.ast };
        const bl = board.get(`${D}|${x.athlete_id}`) || null;
        const base = { date: D, game: String(gid), pid: String(x.athlete_id), name: x.athlete_display_name, team: x.team_id, starter: !!x.starter, boardLike: !!bl,
          projMin: +M.minutes.toFixed(2), actMin: x.minutes, curGames: M.base.curGames, startSig: M.base.startSig.v };
        for (const k of [...STATS, "pra"]) {
          const type = TYPE_OF[k];
          const [q10, q90, expCov] = predictiveInterval(k, mean[k], `${D}|${x.athlete_id}|${k}`);
          // probability at the real board line(s) when he had props, else at a synthetic line next to his projection
          const lines = bl && bl[type] ? [...bl[type]] : [Math.floor(mean[k]) + 0.5];
          const lg = logged.get(`${D}|${x.athlete_id}|${type}`) || null;
          for (const line of lines) {
            const p = projectPlayer(ctx, type, line).pOver;
            rows.push({ ...base, stat: k, proj: +mean[k].toFixed(3), appProj: lg ? lg.proj : null, appVersion: lg ? lg.ver : null, actual: act[k], q10, q90, expCov: +expCov.toFixed(4), line, lineSource: bl && bl[type] ? "board" : "synthetic", pOver: p, over: act[k] > line ? 1 : 0 });
          }
        }
      }
    }
    process.stderr.write(`\r${D}: ${rows.length.toLocaleString()} rows`);
  }
  process.stderr.write("\n");
  summarize(rows, { cur, prior, prior2, dates, seconds: (Date.now() - t0) / 1000 });
}

// ---------------------------------------------------------------- summary
const mean = (a) => a.reduce((s, x) => s + x, 0) / (a.length || 1);
function clusterSE(vals, keys) {
  const m = mean(vals); const S = new Map();
  vals.forEach((v, i) => S.set(keys[i], (S.get(keys[i]) || 0) + (v - m)));
  const G = S.size; if (G < 2) return NaN;
  let ss = 0; for (const v of S.values()) ss += v * v;
  return Math.sqrt(ss * G / (G - 1)) / vals.length;
}
function projection(rows) {
  // one row per player-game-stat (the first line), so extra board lines don't duplicate projection errors
  const seen = new Set(); const u = rows.filter((r) => { const k = `${r.date}|${r.pid}|${r.stat}`; if (seen.has(k)) return false; seen.add(k); return true; });
  const err = u.map((r) => r.actual - r.proj);
  return { n: u.length, games: new Set(u.map((r) => r.game)).size, meanProj: mean(u.map((r) => r.proj)), meanActual: mean(u.map((r) => r.actual)),
    bias: mean(err), biasSE: clusterSE(err, u.map((r) => r.game)), ratio: u.reduce((s, r) => s + r.actual, 0) / u.reduce((s, r) => s + r.proj, 0),
    mae: mean(err.map(Math.abs)), rmse: Math.sqrt(mean(err.map((e) => e * e))), coverage: mean(u.map((r) => (r.actual >= r.q10 && r.actual <= r.q90 ? 1 : 0))), coverageExpected: mean(u.map((r) => r.expCov)) };
}
function probability(rows) {
  const ok = rows.filter((r) => r.pOver != null && Number.isFinite(r.pOver));
  if (!ok.length) return null;
  const cl = (p) => Math.min(Math.max(p, 1e-3), 1 - 1e-3);
  const ll = ok.map((r) => -(r.over * Math.log(cl(r.pOver)) + (1 - r.over) * Math.log(1 - cl(r.pOver))));
  const gap = ok.map((r) => r.over - r.pOver);
  return { n: ok.length, meanP: mean(ok.map((r) => r.pOver)), hit: mean(ok.map((r) => r.over)), gap: mean(gap), gapSE: clusterSE(gap, ok.map((r) => r.game)),
    logloss: mean(ll), brier: mean(ok.map((r) => (r.pOver - r.over) ** 2)) };
}
function minutes(rows) {
  const seen = new Set(); const u = rows.filter((r) => { const k = `${r.date}|${r.pid}`; if (seen.has(k)) return false; seen.add(k); return true; });
  const err = u.map((r) => r.actMin - r.projMin);
  return { n: u.length, bias: mean(err), biasSE: clusterSE(err, u.map((r) => r.game)), ratio: u.reduce((s, r) => s + r.actMin, 0) / u.reduce((s, r) => s + r.projMin, 0), mae: mean(err.map(Math.abs)) };
}
function gitCommit() {
  try { const h = execSync("git rev-parse HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim(); const dirty = execSync("git status --porcelain --untracked-files=no", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim(); return h + (dirty ? "+uncommitted" : ""); } catch { return null; }
}
function summarize(rows, meta) {
  const cohorts = {
    "all who played": rows,
    "rotation (projected 15+ min)": rows.filter((r) => r.projMin >= 15),
    "board-like (had props that night)": rows.filter((r) => r.boardLike),
  };
  const out = { script: SCRIPT_VERSION, engine: MODEL_VERSION, season: SEASON, label: LABEL, generated: new Date().toISOString(), git_commit: gitCommit(), seconds: Math.round(meta.seconds),
    window: [meta.dates[0], meta.dates[meta.dates.length - 1]], dates: meta.dates.length, every: EVERY, draws: DRAWS,
    inputs: [...meta.cur.files, ...meta.prior.files, ...(meta.prior2 ? meta.prior2.files : []), ...BOARD].map((f) => ({ file: basename(f), sha256: sha(f) })),
    limitations: ["no depth chart: isStarter null, spot starters off", "no injury report: evaluated players all played (conditional on playing); doubtful workload factor never applied", "starters out tonight from box-score absences (includes late scratches)"],
    cohorts: {} };
  const md = [`# NBA season replay: ${SEASON - 1}-${String(SEASON).slice(2)} (${LABEL})`, "",
    `Engine \`${MODEL_VERSION}\`, script \`${SCRIPT_VERSION}\`, commit \`${out.git_commit || "unknown"}\`. ${out.dates} game dates, ${out.window[0]} to ${out.window[1]}${EVERY > 1 ? ` (every ${EVERY}th date)` : ""}. Inputs built only from games before each date.`, "",
    "Limitations (no archive exists for these): " + out.limitations.join("; ") + ".", "",
    "Projection rows: one per player-game-stat. Bias = actual − projected (game-clustered SE). Coverage = share of actuals inside the engine's own 10th-90th percentile interval, against the share the engine's own distribution puts there (counts are discrete, so that is above 80%). Observed below expected = the engine's spread is too narrow; above = too wide.",
    "Probability rows: P(over) from the production engine at the real board line(s) when he had props that night, else at a synthetic line (floor(projection) + 0.5). Gap = hit rate − mean P(over).", ""];
  for (const [name, rs] of Object.entries(cohorts)) {
    const c = { minutes: minutes(rs), stats: {} };
    md.push(`## ${name}`, "", `Minutes: ${c.minutes.n.toLocaleString()} player-games, bias ${c.minutes.bias >= 0 ? "+" : ""}${c.minutes.bias.toFixed(2)} ± ${c.minutes.biasSE.toFixed(2)} min, actual / projected ${c.minutes.ratio.toFixed(3)}, MAE ${c.minutes.mae.toFixed(2)}.`, "",
      "| Stat | Rows | Projected | Actual | Bias | Act / proj | MAE | Coverage (expected) | P rows | Mean P(over) | Hit | Gap | Log-loss | Brier |",
      "|---|---:|---:|---:|---|---:|---:|---:|---:|---:|---:|---|---:|---:|");
    for (const k of [...STATS, "pra"]) {
      const r = rs.filter((x) => x.stat === k); if (!r.length) continue;
      const pj = projection(r), pb = probability(r);
      c.stats[k] = { projection: pj, probability: pb, board_lines: probability(r.filter((x) => x.lineSource === "board")) };
      md.push(`| ${TYPE_OF[k]} | ${pj.n.toLocaleString()} | ${pj.meanProj.toFixed(2)} | ${pj.meanActual.toFixed(2)} | ${pj.bias >= 0 ? "+" : ""}${pj.bias.toFixed(2)} ± ${pj.biasSE.toFixed(2)} | ${pj.ratio.toFixed(3)} | ${pj.mae.toFixed(2)} | ${(100 * pj.coverage).toFixed(1)}% (${(100 * pj.coverageExpected).toFixed(1)}%) | ${pb ? pb.n.toLocaleString() : 0} | ${pb ? (100 * pb.meanP).toFixed(1) + "%" : "–"} | ${pb ? (100 * pb.hit).toFixed(1) + "%" : "–"} | ${pb ? `${pb.gap >= 0 ? "+" : ""}${(100 * pb.gap).toFixed(1)} ± ${(100 * pb.gapSE).toFixed(1)}` : "–"} | ${pb ? pb.logloss.toFixed(4) : "–"} | ${pb ? pb.brier.toFixed(4) : "–"} |`);
    }
    const bl = rs.filter((x) => x.lineSource === "board");
    if (bl.length) {
      md.push("", "At the real board lines only:", "", "| Stat | Rows | Mean P(over) | Hit | Gap | Log-loss |", "|---|---:|---:|---:|---|---:|");
      for (const k of [...STATS, "pra"]) { const p = probability(bl.filter((x) => x.stat === k)); if (p) md.push(`| ${TYPE_OF[k]} | ${p.n.toLocaleString()} | ${(100 * p.meanP).toFixed(1)}% | ${(100 * p.hit).toFixed(1)}% | ${p.gap >= 0 ? "+" : ""}${(100 * p.gap).toFixed(1)} ± ${(100 * p.gapSE).toFixed(1)} | ${p.logloss.toFixed(4)} |`); }
    }
    md.push("");
    out.cohorts[name] = c;
  }
  // replay vs the app: the same player, night and market, projected by the replay and as logged by the app at the
  // time (with the app's version). Differences = version changes since + inputs the replay lacks (depth, injuries).
  const withApp = rows.filter((r) => r.appProj != null && r.appProj > 0);
  if (withApp.length) {
    const seen = new Set(); const u = withApp.filter((r) => { const k = `${r.date}|${r.pid}|${r.stat}`; if (seen.has(k)) return false; seen.add(k); return true; });
    const med = (a) => { const s = a.slice().sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : NaN; };
    const vers = [...new Set(u.map((r) => r.appVersion))].sort();
    out.replay_vs_app = {};
    md.push("## Replay vs the app's logged projections", "", "Same player, night and market (rows where the app logged a prop). Median replay / app projection by the app's version at the time, and actual / projected on those rows (the population the market is actually priced on).", "",
      `| Stat | ${vers.join(" | ")} | Rows | Actual / app | Actual / replay |`, `|---|${vers.map(() => "---:").join("|")}|---:|---:|---:|`);
    for (const k of [...STATS, "pra"]) {
      const r = u.filter((x) => x.stat === k); if (!r.length) continue;
      const byV = vers.map((v) => { const g = r.filter((x) => x.appVersion === v); return g.length >= 20 ? med(g.map((x) => x.proj / x.appProj)) : NaN; });
      const sa = r.reduce((s, x) => s + x.actual, 0);
      const rec = { rows: r.length, median_ratio_by_version: Object.fromEntries(vers.map((v, i) => [v, byV[i]])), actual_over_app: sa / r.reduce((s, x) => s + x.appProj, 0), actual_over_replay: sa / r.reduce((s, x) => s + x.proj, 0) };
      out.replay_vs_app[k] = rec;
      md.push(`| ${TYPE_OF[k]} | ${byV.map((x) => (Number.isFinite(x) ? x.toFixed(3) : "–")).join(" | ")} | ${r.length.toLocaleString()} | ${rec.actual_over_app.toFixed(3)} | ${rec.actual_over_replay.toFixed(3)} |`);
    }
    md.push("");
  }
  mkdirSync(OUT, { recursive: true }); mkdirSync(ROWS_OUT, { recursive: true });
  const base = join(OUT, `nba-season-${SEASON}-${LABEL}`);
  writeFileSync(`${base}.json`, JSON.stringify(out, (_, v) => (typeof v === "number" && !Number.isFinite(v) ? null : v), 1));
  writeFileSync(`${base}.md`, md.join("\n") + "\n");
  const cols = Object.keys(rows[0] || {});
  writeFileSync(join(ROWS_OUT, `nba-season-${SEASON}-${LABEL}-rows.csv`), [cols.join(","), ...rows.map((r) => cols.map((c) => (r[c] == null ? "" : String(r[c]).includes(",") ? `"${r[c]}"` : r[c])).join(","))].join("\n"));
  console.log(`wrote ${base}.md / .json (${rows.length.toLocaleString()} rows, ${Math.round(meta.seconds)}s)`);
}

main().catch((e) => { console.error(e); process.exit(1); });
