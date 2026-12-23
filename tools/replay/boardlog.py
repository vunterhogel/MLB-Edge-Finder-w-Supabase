#!/usr/bin/env python3
"""Board-log replay: market-relative evaluation of every logged model version (joint plan, phase 1).

Scores the probabilities each production engine actually generated, as logged in the app's board log. Logged
probabilities are the evidence of what each version did on real-time inputs, which a replay could not reconstruct
(no as-of injury or lineup history). The method and the promotion gate are in MODEL_GOVERNANCE.md.

Usage
  python3 tools/replay/boardlog.py --sport nba --csv nba-board-log-*.csv [--snapshots nba-snapshots-*.csv]
      [--out tools/replay/reports] [--label 2026-12-01]

Requires Python 3.9+, pandas and numpy (pip install pandas numpy).

Outputs (in --out): boardlog-<sport>-<label>.md (report) and boardlog-<sport>-<label>.json (metrics + manifest:
input file hashes and row counts, git commit, parameters).

Conventions
  - Pregame rows only (live != true), graded won / lost. Duplicate logIds across exports: the graded copy.
  - Proposition cohort: one row per (date, game, player, market, side), the first line logged (a moved line is
    the same sporting outcome). Probability metrics use the over / home / yes side only: one row per outcome.
  - ref = the anchor each row used: consensus fairP where the row was anchored on it (refSource), else the book no-vig.
  - Standard errors are clustered by game (gamePk).
  - Information slope b: OLS slope of (y - ref) on the lean (raw - ref; NBA props: times the disagreement weight
    exp(-(ln(proj/line)/0.08)^2), the form the NBA engine applies). Production p = ref + w x lean, and to first order
    held-out log-loss improves exactly when b > w/2.
"""
import argparse, datetime, hashlib, json, math, os, subprocess, sys
import numpy as np
import pandas as pd

SCRIPT_VERSION = "boardlog-replay-1.1"   # 1.1 (12/22): weekly slopes, line-movement screen, T-30 closes
GAME = {"Moneyline", "Spread", "Total", "Puck Line", "Run Line"}
YESNO = {"Double-Double", "Triple-Double", "Anytime TD", "Home Run"}
NBA_NO_TAU = {"Double-Double", "Triple-Double", "Spread", "Total", "Moneyline"}
NBA_TAU = 0.08

# Production weights per logged model version (markets with w > 0; all others 0). Source: each engine's CALIB_KEEP at
# that version. A version's weights are always fit on rows logged BEFORE it shipped, so the rows that version itself
# logged are held out by construction; a pre-registered test additionally fixes the evaluation window in advance.
# Add an entry here whenever a version ships with nonzero weights.
POLICIES = {
    "nba-v6.4-2026-11-30": {"weights": {"Points": .10, "Assists": .15, "Steals": .05, "Pts+Reb+Ast": .10, "Reb+Ast": .05},
                            "preregistered": {"from": "2026-12-01", "review": "2026-12-22"}},   # 12/22: screen failed (Assists)
    # v6.5 (12/22 checkpoint): a uniform 0.10 on every player prop, shadow a uniform 0.20
    "nba-v6.5-2026-12-22": {"weights": {t: .10 for t in ["Points", "Rebounds", "Assists", "Three-Pointers Made", "Steals", "Blocks", "Turnovers", "Pts+Reb+Ast", "Pts+Reb", "Pts+Ast", "Reb+Ast", "Blocks+Steals", "Double-Double", "Triple-Double"]},
                            "preregistered": {"from": "2026-12-23", "review": "2027-01-12"}, "shadow": "nba-uniform-0.20"},
    "nhl-v3.4-2026-11-30": {"weights": {"Shots on Goal": .08, "Points": .08, "Goals": .08, "Assists": .08, "Power Play Points": .08}},
    "nhl-v3.5-2026-12-01": {"weights": {}, "shadow": "nhl-v3.4-weights"},
    "nfl-v4.3-2026-11-30": {"weights": {t: .10 for t in ["Pass Yards", "Pass TDs", "Interceptions", "Pass Completions", "Pass Attempts", "Longest Completion", "Rush Yards", "Rush TDs", "Longest Rush", "Receiving TDs", "Longest Reception", "Anytime TD", "Field Goals Made", "Sacks", "Def. Interceptions"]} | {"Receptions": .05, "Receiving Yards": .15, "Kicking Points": .15}},
    "nfl-v4.4-2026-12-01": {"weights": {}, "shadow": "nfl-v4.3-weights"},
    "nhl-v3.6-2026-12-01": {"weights": {}, "shadow": "nhl-v3.4-weights"},   # anchored on DK no-vig, consensus logged
    "nfl-v4.5-2026-12-01": {"weights": {}, "shadow": "nfl-v4.3-weights"},
}
GATE = {"z_one_sided": 1.645, "calendar_days": 21, "min_games": 60, "max_step": 0.10}


# ---------------------------------------------------------------- loading
def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def load(paths):
    frames, manifest = [], []
    for p in paths:
        d = pd.read_csv(p, low_memory=False)
        manifest.append({"file": os.path.basename(p), "sha256": sha256(p), "rows": int(len(d))})
        frames.append(d)
    d = pd.concat(frames, ignore_index=True)
    for c in ["fairP", "fairBooks", "tag", "loggedAt", "shadowP", "effW", "validation", "refSource", "policy", "book", "quoteAt"]:
        if c not in d:
            d[c] = np.nan
    d = d[d["live"].astype(str).str.lower() != "true"]
    d["y"] = np.where(d.result == "won", 1.0, np.where(d.result == "lost", 0.0, np.nan))
    graded = d[d.y.notna() & d.novig.notna()].copy()
    graded = graded.sort_values("loggedAt").drop_duplicates("logId")
    for c in ["line", "proj", "fairP", "rawModelP", "calibratedP", "novig", "fairBooks", "odds", "ev", "shadowP", "effW"]:
        graded[c] = pd.to_numeric(graded[c], errors="coerce")
    # the reference each row was actually anchored on: rows with provenance say so (refSource); older rows were anchored
    # on the consensus wherever one existed. Since 2026-12-01 NHL / NFL log the consensus without anchoring on it.
    anchored = graded.refSource.astype(str).eq("consensus") | (graded.refSource.isna() & graded.fairP.notna())
    graded["ref"] = np.where(anchored, graded.fairP, graded.novig)
    graded["pid"] = pd.to_numeric(graded.playerId, errors="coerce").astype("Int64").astype(str)
    graded["game"] = graded.gamePk.astype(str)
    return graded, manifest, int(len(d))


def first_per_outcome(d):
    key = ["date", "game", "pid", "type", "side"]
    return d.sort_values("loggedAt").drop_duplicates(key)


def one_side(d):
    keep = d.side.isin(["over", "yes", "home"]) | (d.type.isin(list(YESNO)) & (d.side != "under"))
    return d[keep]


# ---------------------------------------------------------------- statistics
def ll(p, y):
    p = np.clip(np.asarray(p, float), 1e-3, 1 - 1e-3)
    y = np.asarray(y, float)
    return -(y * np.log(p) + (1 - y) * np.log(1 - p))


def brier(p, y):
    return (np.asarray(p, float) - np.asarray(y, float)) ** 2


def cluster_mean(v, cl):
    """mean of v with a cluster-robust SE"""
    v = np.asarray(v, float)
    m = np.isfinite(v)
    v, cl = v[m], np.asarray(cl)[m]
    if len(v) < 2:
        return (float("nan"), float("nan"), int(len(v)), 0)
    S = pd.Series(v - v.mean()).groupby(cl).sum()
    G = S.size
    se = math.sqrt((S ** 2).sum() * G / (G - 1)) / len(v) if G >= 2 else float("nan")   # one game: not estimable
    return (float(v.mean()), float(se), int(len(v)), int(G))


def slope(x, y, cl):
    """OLS slope of y on x (with intercept), cluster-robust SE"""
    x, y, cl = np.asarray(x, float), np.asarray(y, float), np.asarray(cl)
    m = np.isfinite(x) & np.isfinite(y)
    x, y, cl = x[m], y[m], cl[m]
    if len(x) < 30 or np.var(x) < 1e-10:
        return (float("nan"), float("nan"), int(len(x)), 0)
    xc = x - x.mean()
    b = (xc * (y - y.mean())).sum() / (xc ** 2).sum()
    S = pd.Series(xc * (y - y.mean() - b * xc)).groupby(cl).sum()
    G = S.size
    se = math.sqrt((S ** 2).sum() * G / (G - 1)) / (xc ** 2).sum() if G >= 2 else float("nan")
    return (float(b), float(se), int(len(x)), int(G))


def eb(rows):
    """empirical-Bayes shrinkage of per-market slopes toward the precision-weighted pool"""
    R = [r for r in rows if np.isfinite(r["b"]) and np.isfinite(r["se"]) and r["se"] > 0]
    if not R:
        return rows, float("nan"), float("nan"), float("nan")
    w = np.array([1 / r["se"] ** 2 for r in R])
    b = np.array([r["b"] for r in R])
    se = np.array([r["se"] for r in R])
    mu = (w * b).sum() / w.sum()
    tau2 = max(0.0, (w * ((b - mu) ** 2 - se ** 2)).sum() / w.sum())
    for r in rows:
        r["eb"] = float(max(0.0, mu + (r["b"] - mu) * tau2 / (tau2 + r["se"] ** 2))) if r in R else float("nan")
    return rows, float(mu), float(math.sqrt(1 / w.sum())), float(math.sqrt(tau2))


def lean(d, sport):
    x = d.rawModelP - d.ref
    if sport != "nba":
        return x
    r = np.log(np.clip(d.proj, 0.05, None) / d.line.where(d.line > 0))
    dis = np.exp(-(r / NBA_TAU) ** 2)
    dis = np.where(d.type.isin(list(NBA_NO_TAU)) | ~np.isfinite(dis), 1.0, dis)
    return x * dis


def profit(d):
    o = d.odds.astype(float)
    pay = np.where(o > 0, o / 100, 100 / o.abs())
    return np.where(d.y == 1, pay, -1.0)


# ---------------------------------------------------------------- report sections
def accuracy(o):
    """log-loss / Brier of each probability source on the same rows; differences vs DK no-vig, clustered"""
    out = {}
    base = o.novig.values
    for name, col in [("book no-vig", "novig"), ("consensus", "fairP"), ("raw model", "rawModelP"), ("production", "calibratedP"), ("shadow", "shadowP")]:
        m = o[col].notna() & o.novig.notna()
        if m.sum() < 30:
            continue
        sub = o[m]
        d_ll = ll(sub.novig, sub.y) - ll(sub[col], sub.y)
        g, gse, n, G = cluster_mean(d_ll * 1000, sub.game)
        out[name] = {"rows": n, "games": G, "logloss": float(ll(sub[col], sub.y).mean()), "brier": float(brier(sub[col], sub.y).mean()),
                     "logloss_book_same_rows": float(ll(sub.novig, sub.y).mean()), "gain_vs_book_x1000": g, "gain_se": gse}
    # the model's own contribution: production vs the reference it is anchored to (consensus or book no-vig)
    m = o.calibratedP.notna() & o.ref.notna()
    if m.sum() >= 30:
        sub = o[m]
        g, gse, n, G = cluster_mean((ll(sub.ref, sub.y) - ll(sub.calibratedP, sub.y)) * 1000, sub.game)
        out["_model_over_ref"] = {"rows": n, "games": G, "gain_x1000": g, "se": gse}
    return out


def reliability(o, col="calibratedP"):
    rows = []
    for lo in np.arange(0, 1, 0.1):
        s = o[(o[col] >= lo) & (o[col] < lo + 0.1)]
        if len(s) >= 20:
            rows.append({"bin": f"{lo:.1f}-{lo + 0.1:.1f}", "rows": int(len(s)), "predicted": float(s[col].mean()), "hit": float(s.y.mean())})
    return rows


def market_slopes(o, sport):
    rows = []
    for t, g in o.groupby("type"):
        if t in GAME:
            continue
        b, se, n, G = slope(lean(g, sport), g.y - g.ref, g.game)
        rows.append({"type": t, "b": b, "se": se, "rows": n, "games": G})
    rows, mu, mse, tau = eb(rows)
    return rows, {"pooled": mu, "pooled_se": mse, "between_market_sd": tau}


def weekly_slopes(o, sport):
    """pooled props slope in 7-day blocks from the version's first date: a signal that is real holds week to week"""
    if not len(o):
        return []
    start = pd.to_datetime(o.date.min())
    blk = ((pd.to_datetime(o.date) - start).dt.days // 7).values
    out = []
    for k in sorted(set(blk)):
        s = o[blk == k]
        b, se, n, G = slope(lean(s, sport), s.y - s.ref, s.game)
        out.append({"from": str(s.date.min()), "to": str(s.date.max()), "rows": n, "games": G, "b": b, "se": se})
    return out


def flags(d):
    f = d[(d.ev > 0)]
    if not len(f):
        return {"flags": 0}
    m, se, n, G = cluster_mean(profit(f), f.game)
    return {"flags": n, "games": G, "flat_roi": m, "roi_se": se, "hit": float(f.y.mean())}


def gate(o, sport, weights, since=None):
    """screen: held-out slope lower bound > w/2 on the weighted markets; final: held-out log-loss and Brier"""
    if since:
        o = o[o.date >= since]
    wm = o[o.type.isin(list(weights))]
    res = {"rows": int(len(o)), "games": int(o.game.nunique()), "dates": [str(o.date.min()) if len(o) else None, str(o.date.max()) if len(o) else None]}
    if len(o):
        span = (pd.to_datetime(o.date.max()) - pd.to_datetime(o.date.min())).days + 1
        res["calendar_days"] = int(span)
    if not len(wm):
        res["status"] = "no rows for weighted markets yet"
        return res
    b, se, n, G = slope(lean(wm, sport), wm.y - wm.ref, wm.game)
    wbar = float(np.average([weights[t] for t in wm.type]))
    lb = b - GATE["z_one_sided"] * se if np.isfinite(se) else float("nan")
    g, gse, gn, gG = cluster_mean((ll(wm.ref, wm.y) - ll(wm.calibratedP, wm.y)) * 1000, wm.game)
    bg, bse, _, _ = cluster_mean((brier(wm.ref, wm.y) - brier(wm.calibratedP, wm.y)) * 1000, wm.game)
    res.update({"weighted_rows": n, "weighted_games": G, "slope": b, "slope_se": se, "lower_bound": lb, "mean_weight": wbar,
                "screen_pass": bool(np.isfinite(lb) and lb > wbar / 2), "heldout_logloss_gain_x1000": g, "heldout_logloss_se": gse,
                "heldout_brier_gain_x1000": bg, "heldout_brier_se": bse,
                "calendar_pass": bool(res.get("calendar_days", 0) >= GATE["calendar_days"]), "games_pass": bool(G >= GATE["min_games"])})
    res["status"] = "pass" if (res["screen_pass"] and g >= 0 and res["calendar_pass"] and res["games_pass"]) else "not yet"
    return res


def shadow_vs_production(o):
    m = o.shadowP.notna() & o.calibratedP.notna()
    if m.sum() < 30:
        return None
    s = o[m]
    g, se, n, G = cluster_mean((ll(s.calibratedP, s.y) - ll(s.shadowP, s.y)) * 1000, s.game)
    return {"rows": n, "games": G, "shadow_gain_over_production_x1000": g, "se": se}


def snapshot_metrics(path, sport):
    """closing-price coverage and line movement from the app's Snapshots CSV"""
    s = pd.read_csv(path, low_memory=False)
    pre = s[(s.checkpoint != "bet") & (s.live.astype(str).str.lower() != "true")].copy()
    for c in ["novig", "fairP", "odds"]:
        pre[c] = pd.to_numeric(pre[c], errors="coerce")
    pre = pre.sort_values("at")
    key = ["selectionKey", "book"]
    first = pre.groupby(key).first()
    last = pre.groupby(key).last()
    j = first[["novig", "at"]].join(last[["novig", "lastSeenAt", "closingQuality"]], lsuffix="_first", rsuffix="_last")
    j["move"] = j.novig_last - j.novig_first
    out = {"file": os.path.basename(path), "sha256": sha256(path), "rows": int(len(s)), "selections": int(len(j)),
           "bets": int((s.checkpoint == "bet").sum()), "closing_quality": j.closingQuality.fillna("unknown").value_counts().to_dict()}
    # the automatic close pull runs about 35 minutes before the start, so proxy-60m is the T-30 close
    q = j[j.closingQuality.isin(["close", "proxy-15m", "proxy-60m"])]
    out["moved_toward_side_share_near_close"] = float((q.move > 0).mean()) if len(q) else None
    out["mean_novig_move_near_close"] = float(q.move.mean()) if len(q) else None
    out["move_screen"] = move_screen(pre, sport)
    return out


def move_screen(pre, sport):
    """line-movement screen: does the model's lean (and the consensus) at the first DK price predict where DK's own
    no-vig goes by the T-30 close? Over side, one row per selection, game-clustered. Far more power than outcomes;
    predicting the move is necessary for an edge, not sufficient (the outcome gate still decides)."""
    s = pre[(pre.book == "draftkings") & (pre.side == "over")].copy()
    if not len(s):
        return None
    for c in ["rawModelP", "proj", "line"]:
        s[c] = pd.to_numeric(s[c], errors="coerce")
    s = s.sort_values("at")
    f, l = s.groupby("selectionKey").first(), s.groupby("selectionKey").last()
    j = f.join(l[["novig", "closingQuality"]], rsuffix="_close")
    j = j[j.closingQuality_close.isin(["close", "proxy-15m", "proxy-60m"]) & j.novig.notna() & j.novig_close.notna()].reset_index()
    if len(j) < 30:
        return None
    j["ref"] = j.novig
    mv = j.novig_close - j.novig
    out = {"rows": int(len(j)), "games": int(j.gamePk.nunique())}
    b, se, n, G = slope(lean(j, sport), mv, j.gamePk.astype(str))
    out["lean_slope"], out["lean_se"] = b, se
    b, se, n, G = slope(j.fairP - j.novig, mv, j.gamePk.astype(str))
    out["consensus_slope"], out["consensus_se"] = b, se
    out["by_market"] = []
    for t, g in j.groupby("type"):
        b, se, n, G = slope(lean(g, sport), (g.novig_close - g.novig), g.gamePk.astype(str))
        if np.isfinite(b):
            out["by_market"].append({"type": t, "rows": n, "b": b, "se": se})
    return out


# ---------------------------------------------------------------- main
def git_commit():
    """HEAD commit, with "+uncommitted" when the working tree has changes (the report then reflects local code)"""
    try:
        head = subprocess.check_output(["git", "rev-parse", "HEAD"], stderr=subprocess.DEVNULL, text=True).strip()
        dirty = subprocess.check_output(["git", "status", "--porcelain", "--untracked-files=no"], stderr=subprocess.DEVNULL, text=True).strip()
        return head + ("+uncommitted" if dirty else "")
    except Exception:
        return None


def fmt(x, nd=3, signed=True):
    if x is None or (isinstance(x, float) and not np.isfinite(x)):
        return "–"
    return f"{x:+.{nd}f}" if signed else f"{x:.{nd}f}"


def run(args):
    d, manifest, total_rows = load(args.csv)
    sport = args.sport
    versions = sorted(d.modelVersion.dropna().unique())
    report = {"script": SCRIPT_VERSION, "sport": sport, "generated": datetime.datetime.now(datetime.timezone.utc).isoformat(), "git_commit": git_commit(),
              "inputs": manifest, "pregame_rows_read": total_rows, "graded_rows": int(len(d)), "gate_parameters": GATE, "versions": {}}
    md = [f"# Board-log replay: {sport.upper()} ({args.label})", "",
          f"Script `{SCRIPT_VERSION}`, commit `{report['git_commit'] or 'unknown'}`, generated {report['generated'][:19]}Z.",
          f"Inputs: {', '.join(m['file'] for m in manifest)} ({len(d):,} graded pregame rows after dedupe).", "",
          "Rows: one per outcome and side, first line logged; probability metrics on the over / home / yes side. "
          "Errors are game-clustered. Gains are per 1,000 rows vs the book's no-vig (positive = better than the book).", ""]
    for v in versions:
        dv = first_per_outcome(d[d.modelVersion == v])
        o = one_side(dv)
        props = o[~o.type.isin(GAME)]
        rec = {"rows_all_lines": int((d.modelVersion == v).sum()), "rows_outcome": int(len(dv)), "games": int(dv.game.nunique()),
               "dates": [str(dv.date.min()), str(dv.date.max())], "consensus_coverage": float(o.fairP.notna().mean()) if len(o) else None,
               "accuracy": accuracy(o), "reliability": reliability(o), "flags": flags(dv)}
        rows, pooled = market_slopes(props, sport)
        rec["market_slopes"], rec["pooled_slope"] = rows, pooled
        rec["weekly_slopes"] = weekly_slopes(props, sport)
        pol = POLICIES.get(v)
        if pol and pol.get("weights"):
            pre = pol.get("preregistered")
            rec["gate"] = gate(props, sport, pol["weights"], since=pre["from"] if pre else None)
            if pre:
                rec["gate"]["preregistered"] = pre
        sv = shadow_vs_production(props)
        if sv:
            rec["shadow_vs_production"] = sv
        report["versions"][v] = rec

        md += [f"## {v}", "",
               f"{rec['games']} games, {rec['dates'][0]} to {rec['dates'][1]}. {rec['rows_outcome']:,} outcome rows ({rec['rows_all_lines']:,} including moved lines). "
               f"Consensus on {fmt(100 * (rec['consensus_coverage'] or 0), 0, False)}% of outcomes.", "",
               "| Probability | Rows | Games | Log-loss | Book log-loss, same rows | Brier | Gain vs book ×1000 |", "|---|---:|---:|---:|---:|---:|---|"]
        for name, a in rec["accuracy"].items():
            if name == "book no-vig" or name.startswith("_"):
                continue
            md.append(f"| {name} | {a['rows']:,} | {a['games']} | {a['logloss']:.4f} | {a['logloss_book_same_rows']:.4f} | {a['brier']:.4f} | {fmt(a['gain_vs_book_x1000'], 2)} ± {fmt(a['gain_se'], 2, False)} |")
        mo = rec["accuracy"].get("_model_over_ref")
        if mo:
            md += ["", f"Model lean's own contribution (production vs its reference, consensus or book no-vig): {fmt(mo['gain_x1000'], 2)} ± {fmt(mo['se'], 2, False)} per 1,000 rows ({mo['rows']:,} rows)."]
        f = rec["flags"]
        md += ["", f"Flags (EV > 0, both sides): {f.get('flags', 0)}" + (f", flat ROI {fmt(100 * f['flat_roi'], 1)}% ± {fmt(100 * f['roi_se'], 1, False)}, hit {100 * f['hit']:.1f}%." if f.get("flags") else "."), ""]
        md += [f"Information slope of the model's lean over ref, props: pooled {fmt(pooled['pooled'])} ± {fmt(pooled['pooled_se'], 3, False)}, between-market sd {fmt(pooled['between_market_sd'], 3, False)}.", "",
               "| Market | Rows | Games | Slope | EB |", "|---|---:|---:|---|---|"]
        for r in sorted(rows, key=lambda r: -r["rows"]):
            md.append(f"| {r['type']} | {r['rows']:,} | {r['games']} | {fmt(r['b'])} ± {fmt(r['se'], 3, False)} | {fmt(r.get('eb'), 2, False)} |")
        if rec["weekly_slopes"]:
            md += ["", "By week (pooled props slope): " + ", ".join(f"{w['from'][5:]}-{w['to'][5:]} {fmt(w['b'], 2)} ± {fmt(w['se'], 2, False)} ({w['games']} g)" for w in rec["weekly_slopes"]) + "."]
        if "gate" in rec:
            g = rec["gate"]
            md += ["", "**Promotion gate on this version's production weights**" + (f" (pre-registered: rows from {g['preregistered']['from']}, review {g['preregistered']['review']})" if g.get("preregistered") else "") + ":", ""]
            if g.get("status", "").startswith("no rows"):
                md.append(f"- No rows for the weighted markets in the evaluation window yet ({g['rows']} rows, {g['games']} games).")
            else:
                md += [f"- Weighted markets: {g['weighted_rows']:,} rows, {g['weighted_games']} games, {g.get('calendar_days', 0)} calendar days.",
                       f"- Screen: slope {fmt(g['slope'])} ± {fmt(g['slope_se'], 3, False)}, one-sided 95% lower bound {fmt(g['lower_bound'])} vs needed {g['mean_weight'] / 2:.3f} → {'pass' if g['screen_pass'] else 'not passed'}.",
                       f"- Held-out log-loss gain {fmt(g['heldout_logloss_gain_x1000'], 2)} ± {fmt(g['heldout_logloss_se'], 2, False)} per 1,000 rows; Brier gain {fmt(g['heldout_brier_gain_x1000'], 2)} ± {fmt(g['heldout_brier_se'], 2, False)}.",
                       f"- Calendar floor ({GATE['calendar_days']} days): {'met' if g['calendar_pass'] else 'not met'}. Games ({GATE['min_games']}+): {'met' if g['games_pass'] else 'not met'}.",
                       f"- Status: **{g['status']}**."]
        if "shadow_vs_production" in rec:
            s = rec["shadow_vs_production"]
            md += ["", f"Shadow vs production on the same rows: shadow log-loss gain {fmt(s['shadow_gain_over_production_x1000'], 2)} ± {fmt(s['se'], 2, False)} per 1,000 rows ({s['rows']:,} rows, {s['games']} games)."]
        if rec["reliability"]:
            md += ["", "Reliability (production probability):", "", "| Bin | Rows | Predicted | Hit |", "|---|---:|---:|---:|"]
            md += [f"| {r['bin']} | {r['rows']:,} | {100 * r['predicted']:.1f}% | {100 * r['hit']:.1f}% |" for r in rec["reliability"]]
        md.append("")
    if args.snapshots:
        report["snapshots"] = [snapshot_metrics(p, sport) for p in args.snapshots]
        md += ["## Snapshots", ""]
        for s in report["snapshots"]:
            md.append(f"- {s['file']}: {s['rows']:,} rows, {s['selections']:,} selection-books, {s['bets']} bet rows. Closing quality: {s['closing_quality']}. "
                      f"Mean no-vig move to the T-30 close: {fmt(s['mean_novig_move_near_close'], 4)} (share that moved up: {fmt(s['moved_toward_side_share_near_close'], 3, False)}).")
            m = s.get("move_screen")
            if m:
                md += ["", f"**Line-movement screen** (DK over side, first price to the T-30 close, {m['rows']:,} selections, {m['games']} games): "
                       f"the model's lean predicts DK's move with slope {fmt(m['lean_slope'])} ± {fmt(m['lean_se'], 3, False)}; the consensus gap, {fmt(m['consensus_slope'])} ± {fmt(m['consensus_se'], 3, False)}.", "",
                       "| Market | Selections | Lean → move slope |", "|---|---:|---|"]
                md += [f"| {r['type']} | {r['rows']:,} | {fmt(r['b'])} ± {fmt(r['se'], 3, False)} |" for r in sorted(m["by_market"], key=lambda r: -r["rows"])]
    os.makedirs(args.out, exist_ok=True)
    base = os.path.join(args.out, f"boardlog-{sport}-{args.label}")
    with open(base + ".json", "w") as f:
        json.dump(report, f, indent=1, default=lambda x: None if isinstance(x, float) and not np.isfinite(x) else x)
    with open(base + ".md", "w") as f:
        f.write("\n".join(md) + "\n")
    print(f"wrote {base}.md and {base}.json")
    return report


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--sport", required=True, choices=["nba", "nhl", "nfl", "mlb"])
    ap.add_argument("--csv", nargs="+", required=True, help="board-log CSV exports (any number, any overlap)")
    ap.add_argument("--snapshots", nargs="*", default=[], help="Snapshots CSV exports (optional)")
    ap.add_argument("--out", default="tools/replay/reports")
    ap.add_argument("--label", default=datetime.date.today().isoformat())
    run(ap.parse_args())
