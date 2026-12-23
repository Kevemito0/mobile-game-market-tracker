"""Market gap detection (Phase 3C.3). Runs after the mechanic job; the dashboard only reads results.

A *segment* is a set of games sharing a trait (seg_type trait), two traits (pair), a main store
genre (genre) or a genre plus a trait (genre_trait), inside a *scope*: all tracked games, one
ranking market (store:country, China stores separate), or one store. Each distinct game counts
once (verified App Store / Google Play twins merged). Two evidence modes are computed separately
(confirmed: store data and checked; supported: plus AI traits that meet the evidence rule).
Unknown traits are absent, never "no".

OBSERVED SUPPLY (tracked games only, not the whole store)
  n_games, unique developers, releases in the last 30 / 90 / 365 days (store release date),
  HHI = sum over developers of (games_dev / games_with_known_developer)^2, top developer share,
  similar-game density = mean over the segment's games of the mean cosine similarity to their
  k nearest segment neighbours (description embeddings).

DEMAND INDICATORS (store positions, never downloads or revenue; Google Play lists are editorial)
  rep_ratio   = (ranking slots held by the segment / n_games) / (slots of the population / population)
                in the latest complete ranking snapshots of the scope
  top10       = share of the segment's charted games with a position <= 10 (Wilson 95 % interval)
  rating_pct  = mean percentile of the game's rating count among games of the same store and storefront
  countries   = mean share of App Store countries where the game is on a ranking chart (scope all / store)
  related     = mean demand index of the segment's single traits (pairs, genre_trait); shown, not in the index
  Not available until history exists: ranking persistence, ranking improvement, rating growth.

  demand_index = mean of the indicators' percentile ranks among segments of the same type and scope
                 with at least gap_min_games games; needs gap_min_indicators indicators.
                 Interval: bootstrap over the segment's games (percentiles against the fixed reference).
  competition_index = mean percentile rank of n_games, releases in 365 days and density.
These indices are exploratory coordinates for the dashboard, not opportunity scores (Phase 3C.4).

FINDINGS
  high_demand_low_supply      demand >= gap_high_demand, lower bound >= 0.5, competition <= gap_low_competition
  missing_in_related_genre    a popular trait is rarer in a genre than in its most similar genres
                              (Poisson lower tail, expected >= 5, Benjamini-Hochberg)
  rarely_combined             pairs the mechanic job found rarer than expected, with a diagnosis of why
  regional_gap / regional_strength  a trait's share among one market's charted games vs all other
                              markets (exact binomial, BH; ratio with a Katz 95 % interval)
  recent_concentration        a trait's share among releases of the last 365 days vs older games
                              (exact binomial, BH). Not a trend: charted games only.
  Each finding carries its evidence, sample size, risks and a stability share from a sensitivity
  analysis (thresholds, evidence mode, leaving out each demand indicator).
"""
from __future__ import annotations

import itertools
import logging
import math
import time
from collections import Counter, defaultdict

import numpy as np

from .pipeline import load_embeddings
from .text import keyword_hits

log = logging.getLogger(__name__)
METHOD_VERSION = "gap1"
MODES = ("confirmed", "supported")
DEMAND_KEYS = ("rep_ratio", "top10", "rating_pct", "countries")
APPLE = "apple_app_store"


# --- small statistics -----------------------------------------------------------------------------

def wilson(k: int, n: int, z: float = 1.96) -> tuple[float | None, float | None]:
    if n <= 0:
        return None, None
    p = k / n
    d = 1 + z * z / n
    c = p + z * z / (2 * n)
    h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))
    return max(0.0, (c - h) / d), min(1.0, (c + h) / d)


def bh(p: list[float]) -> list[float]:
    m = len(p)
    if not m:
        return []
    order = sorted(range(m), key=lambda i: p[i])
    q = [1.0] * m
    prev = 1.0
    for rank, i in reversed(list(enumerate(order, start=1))):
        prev = min(prev, p[i] * m / rank)
        q[i] = prev
    return q


def katz_ratio(k1: int, n1: int, k2: int, n2: int) -> tuple[float | None, float | None, float | None]:
    """Risk ratio (k1/n1)/(k2/n2) with a Katz log 95 % interval (0.5 added when a count is 0)."""
    if not n1 or not n2:
        return None, None, None
    a, b = (k1 or 0.5), (k2 or 0.5)
    r = (a / n1) / (b / n2)
    se = math.sqrt(max(1 / a - 1 / n1 + 1 / b - 1 / n2, 0))
    return r, r * math.exp(-1.96 * se), r * math.exp(1.96 * se)


def pct_rank(ref: np.ndarray, v: np.ndarray) -> np.ndarray:
    """Mid-rank percentile of values v against the sorted reference ref (0..1)."""
    if not len(ref):
        return np.full(np.shape(v), np.nan)
    lo = np.searchsorted(ref, v, side="left")
    hi = np.searchsorted(ref, v, side="right")
    return (lo + hi) / (2 * len(ref))


# --- data -----------------------------------------------------------------------------------------

def _paged(store, fn: str, key: str = "concept_id") -> list[dict]:
    out, after = [], 0
    while True:
        page = store.rpc(fn, {"after": after, "limit": 1000}) or []
        out += page
        if len(page) < 1000:
            return out
        after = int(page[-1][key])


def _texts(store, model: str | None) -> dict[int, str]:
    """Store name + description of each analysed game (the intelligence job's work list)."""
    out, after = {}, 0
    while model:
        page = store.rpc("intel_work", {"model": model, "model_version": "", "full": True, "after": after, "limit": 1000}) or []
        for w in page:
            out[int(w["app_id"])] = f'{w.get("name") or ""}\n{w.get("body") or ""}'
        if len(page) < 1000:
            break
        after = int(page[-1]["app_id"])
    return out


class Games:
    """Per-game arrays for one evidence mode."""

    def __init__(self, concepts: list[dict], slots: dict[int, list[dict]], mode: str, today):
        self.rows = [c for c in concepts if c["items_confirmed" if mode == "confirmed" else "items_supported"]]
        self.ids = [int(c["concept_id"]) for c in self.rows]
        self.idx = {cid: i for i, cid in enumerate(self.ids)}
        self.items = [set(c["items_confirmed" if mode == "confirmed" else "items_supported"]) for c in self.rows]
        self.confirmed = [set(c["items_confirmed"]) for c in self.rows]
        self.genre = [c.get("main_genre") for c in self.rows]
        self.stores = [set(c.get("stores") or []) for c in self.rows]
        self.dev = [c.get("developer") for c in self.rows]
        self.rating = np.array([np.nan if c.get("rating_pct") is None else float(c["rating_pct"]) for c in self.rows])
        age = []
        for c in self.rows:
            d = c.get("release_date")
            age.append(np.nan if not d else (today - _date(d)).days)
        self.age = np.array(age, dtype=float)
        self.slots = [slots.get(cid, []) for cid in self.ids]

    def market_arrays(self, markets: set[str] | None):
        """slots, best rank (inf when not charted) and App Store country share per game within the markets."""
        n = len(self.ids)
        s = np.zeros(n)
        best = np.full(n, np.inf)
        apple_c = set()
        for sl in self.slots:
            for x in sl:
                if x["m"].startswith(APPLE + ":"):
                    apple_c.add(x["m"])
        ctry = np.full(n, np.nan)
        for i, sl in enumerate(self.slots):
            mine = [x for x in sl if markets is None or x["m"] in markets]
            s[i] = len(mine)
            if mine:
                best[i] = min(int(x["r"]) for x in mine)
            if APPLE in self.stores[i] and apple_c:
                ctry[i] = len({x["m"] for x in sl if x["m"].startswith(APPLE + ":")}) / len(apple_c)
        return s, best, ctry


def _date(d):
    import datetime as dt
    return d if isinstance(d, dt.date) else dt.date.fromisoformat(str(d)[:10])


# --- segment statistics ---------------------------------------------------------------------------

def raw_demand(sel: np.ndarray, slots: np.ndarray, best: np.ndarray, rating: np.ndarray, ctry: np.ndarray,
               avg_slots: float, use_ctry: bool, min_n: int) -> dict:
    n = len(sel)
    out = {k: None for k in DEMAND_KEYS}
    if n < min_n:
        return out
    if avg_slots > 0:
        out["rep_ratio"] = float(slots[sel].mean() / avg_slots)
    charted = np.isfinite(best[sel])
    if charted.sum() >= min_n:
        out["top10"] = float((best[sel][charted] <= 10).mean())
    r = rating[sel]
    r = r[~np.isnan(r)]
    if len(r) >= min_n:
        out["rating_pct"] = float(r.mean())
    if use_ctry:
        c = ctry[sel]
        c = c[~np.isnan(c)]
        if len(c) >= min_n:
            out["countries"] = float(c.mean())
    return out


def density(vecs: np.ndarray, k: int) -> float | None:
    if len(vecs) < k + 1:
        return None
    S = vecs @ vecs.T
    np.fill_diagonal(S, -np.inf)
    top = np.sort(S, axis=1)[:, -k:]
    return float(top.mean())


def concept_vectors(store, model: str | None, games_by_app: dict[int, int]) -> dict[int, np.ndarray]:
    if not model:
        return {}
    ids, _, X = load_embeddings(store, model)
    acc: dict[int, list[np.ndarray]] = defaultdict(list)
    for i, a in enumerate(ids):
        if a in games_by_app:
            acc[games_by_app[a]].append(X[i])
    out = {}
    for cid, vs in acc.items():
        v = np.mean(vs, axis=0)
        out[cid] = v / (np.linalg.norm(v) or 1)
    return out


def same_tag_pairs(tax: list[dict]) -> set[frozenset]:
    by_tag = defaultdict(set)
    for t in tax:
        for g in t.get("official_tags") or []:
            by_tag[g.lower()].add(t["attr_key"])
    out = set()
    for keys in by_tag.values():
        for a, b in itertools.combinations(sorted(keys), 2):
            out.add(frozenset((a, b)))
    return out


def build_segments(G: Games, scope: str, members: np.ndarray, markets: set[str] | None, cfg: dict,
                   vecs: dict[int, np.ndarray], same_tag: set[frozenset], today_rel=(30, 90, 365)) -> list[dict]:
    """Segments of one scope. members: indices of the scope's population."""
    min_n = int(cfg.get("gap_min_games", 5))
    k = int(cfg.get("gap_density_k", 5))
    slots, best, ctry = G.market_arrays(markets)
    pop = len(members)
    if not pop:
        return []
    avg_slots = float(slots[members].mean())
    use_ctry = scope == "all" or scope.startswith("store:")
    groups: dict[tuple[str, tuple[str, ...]], list[int]] = defaultdict(list)
    for i in members:
        its = sorted(G.items[i])
        for t in its:
            groups[("trait", (t,))].append(i)
        g = G.genre[i]
        if g:
            groups[("genre", (g,))].append(i)
        if scope == "all":
            if g:
                for t in its:
                    groups[("genre_trait", (g, t))].append(i)
            for a, b in itertools.combinations(its, 2):
                if frozenset((a, b)) not in same_tag:
                    groups[("pair", (a, b))].append(i)
    segs = []
    for (st, items), idx in groups.items():
        if len(idx) < 3:
            continue
        sel = np.array(idx)
        devs = [G.dev[i] for i in idx if G.dev[i]]
        dc = Counter(devs)
        hhi = sum((c / len(devs)) ** 2 for c in dc.values()) if devs else None
        ages = G.age[sel]
        known = ~np.isnan(ages)
        conf = sum(1 for i in idx if set(x for x in items if not x.startswith("genre_")) <= G.confirmed[i]) / len(idx)
        vv = np.stack([vecs[G.ids[i]] for i in idx if G.ids[i] in vecs]) if any(G.ids[i] in vecs for i in idx) else np.zeros((0, 1))
        charted = np.isfinite(best[sel])
        top = int((best[sel] <= 10).sum())
        lo, hi = wilson(top, int(charted.sum())) if charted.sum() >= min_n else (None, None)
        raw = raw_demand(sel, slots, best, G.rating, ctry, avg_slots, use_ctry, min_n)
        order = sorted(idx, key=lambda i: (best[i], -(0 if np.isnan(G.rating[i]) else G.rating[i])))
        segs.append({
            "scope": scope, "seg_type": st, "items": list(items), "n_games": len(idx), "population": pop,
            "share": round(len(idx) / pop, 5), "confirmed_share": round(conf, 4),
            "developers": len(dc), "developer_known": len(devs), "hhi": None if hhi is None else round(hhi, 4),
            "top_developer_share": round(max(dc.values()) / len(devs), 4) if devs else None,
            "rel_30": int((ages[known] <= today_rel[0]).sum()), "rel_90": int((ages[known] <= today_rel[1]).sum()),
            "rel_365": int((ages[known] <= today_rel[2]).sum()), "rel_known": int(known.sum()),
            "density": None if len(vv) < k + 1 else round(density(vv, k), 4), "density_n": int(len(vv)),
            "ranked": int(charted.sum()), "slots": int(slots[sel].sum()),
            "slot_share": round(float(slots[sel].sum() / max(slots[members].sum(), 1)), 5),
            "rep_ratio": None if raw["rep_ratio"] is None else round(raw["rep_ratio"], 4),
            "top10": top, "top10_low": None if lo is None else round(lo, 4), "top10_high": None if hi is None else round(hi, 4),
            "rating_pct": None if raw["rating_pct"] is None else round(raw["rating_pct"], 4),
            "rating_n": int((~np.isnan(G.rating[sel])).sum()),
            "countries_mean": None if raw["countries"] is None else round(raw["countries"], 4),
            "comparable": [G.ids[i] for i in order[:8]],
            "_sel": sel, "_raw": raw,
        })
    _indices(segs, G, slots, best, ctry, avg_slots, use_ctry, cfg)
    return segs


def _indices(segs, G, slots, best, ctry, avg_slots, use_ctry, cfg):
    """Percentile-based demand and competition indices, bootstrap interval, leave-one-out check."""
    min_n = int(cfg.get("gap_min_games", 5))
    min_ind = int(cfg.get("gap_min_indicators", 2))
    B = int(cfg.get("gap_bootstrap", 200))
    drop = float(cfg.get("gap_single_game_drop", 0.15))
    rng = np.random.default_rng(7)
    for st in {s["seg_type"] for s in segs}:
        group = [s for s in segs if s["seg_type"] == st and s["n_games"] >= min_n]
        refs = {k: np.sort([s["_raw"][k] for s in group if s["_raw"][k] is not None]) for k in DEMAND_KEYS}
        crefs = {"n_games": np.sort([s["n_games"] for s in group]), "rel_365": np.sort([s["rel_365"] for s in group]),
                 "density": np.sort([s["density"] for s in group if s["density"] is not None])}

        def index_of(raw: dict, keys=DEMAND_KEYS):
            ps = {k: float(pct_rank(refs[k], np.array([raw[k]]))[0]) for k in keys if raw.get(k) is not None and len(refs[k]) >= 3}
            return (float(np.mean(list(ps.values()))) if len(ps) >= min_ind else None), ps

        for s in group:
            idxv, ps = index_of(s["_raw"])
            s["demand_index"] = None if idxv is None else round(idxv, 4)
            s["demand_indicators"] = len(ps)
            s["_pcts"] = ps
            s["demand_components"] = {k: {"value": s["_raw"][k], "percentile": round(v, 3)} for k, v in ps.items()}
            cps = {}
            for k in ("n_games", "rel_365", "density"):
                v = s[k]
                if v is not None and len(crefs[k]) >= 3:
                    cps[k] = round(float(pct_rank(crefs[k], np.array([v]))[0]), 3)
            s["competition_index"] = round(float(np.mean(list(cps.values()))), 4) if len(cps) >= 2 else None
            s["competition_components"] = {k: {"value": s[k], "percentile": v} for k, v in cps.items()}
            if idxv is None:
                continue
            sel = s["_sel"]
            n = len(sel)
            # bootstrap over the segment's games
            samp = sel[rng.integers(0, n, size=(B, n))]
            vals = []
            for row in samp:
                r = raw_demand(row, slots, best, G.rating, ctry, avg_slots, use_ctry, 1)
                v, _ = index_of({k: r[k] for k in ps})
                if v is not None:
                    vals.append(v)
            if vals:
                s["demand_low"], s["demand_high"] = round(float(np.percentile(vals, 5)), 4), round(float(np.percentile(vals, 95)), 4)
            # leave one game out: does a single game carry the demand?
            if n <= 400:
                worst = 0.0
                for j in range(n):
                    r = raw_demand(np.delete(sel, j), slots, best, G.rating, ctry, avg_slots, use_ctry, 1)
                    v, _ = index_of({k: r[k] for k in ps})
                    if v is not None:
                        worst = max(worst, idxv - v)
                s["loo_drop"] = round(worst, 4)
                s["single_game_driven"] = worst > drop
            # robust outliers in chart slots (median absolute deviation)
            x = slots[sel]
            mad = np.median(np.abs(x - np.median(x))) or 0
            s["demand_components"]["outliers"] = int((np.abs(x - np.median(x)) / (1.4826 * mad) > 3.5).sum()) if mad else 0
        for s in segs:
            s.setdefault("demand_index", None)


def grade(s: dict, cfg: dict) -> str:
    rel = int(cfg.get("gap_min_games_reliable", 20))
    if s.get("demand_index") is None:
        return "insufficient"
    if s["n_games"] >= rel and s.get("demand_indicators", 0) >= 3 and s["confirmed_share"] >= 0.5 and not s.get("single_game_driven"):
        return "A"
    if s["n_games"] >= 10 and s.get("demand_indicators", 0) >= 2 and not s.get("single_game_driven"):
        return "B"
    return "C"


def quadrant(s: dict) -> str:
    d, c = s.get("demand_index"), s.get("competition_index")
    if d is None or c is None:
        return "insufficient"
    return f"{'high' if d >= 0.5 else 'low'}_demand_{'high' if c >= 0.5 else 'low'}_competition"


# --- findings -------------------------------------------------------------------------------------

def risks_for(s: dict, cfg: dict, ctx: dict, scope_cov: float | None) -> list[str]:
    out = []
    rel = int(cfg.get("gap_min_games_reliable", 20))
    if s["n_games"] < rel:
        out.append(f"Small sample: {s['n_games']} games.")
    if s.get("single_game_driven"):
        out.append("One game carries much of the demand signal (leaving it out lowers the index by "
                   f"{s.get('loo_drop', 0):.2f}).")
    if s["confirmed_share"] < 0.5:
        out.append(f"{round((1 - s['confirmed_share']) * 100)}% of these games rely on AI-supported traits, not store data or checks.")
    if s.get("demand_low") is not None and s.get("demand_high") is not None and s["demand_high"] - s["demand_low"] > 0.4:
        out.append("Wide uncertainty in the demand estimate.")
    if s.get("top_developer_share") and s["top_developer_share"] >= 0.3 and s.get("developer_known", 0) >= 5:
        out.append(f"One developer makes {round(s['top_developer_share'] * 100)}% of these games.")
    if scope_cov is not None and scope_cov < 0.5:
        out.append(f"Only {round(scope_cov * 100)}% of games in this scope have known traits: absent traits are unknown, not missing.")
    if s["scope"].startswith("store:google_play"):
        out.append("Google Play lists here are editorial, not rankings: chart-based demand is not available.")
    h = ctx.get("history", {})
    out.append(f"No persistence or growth data yet ({h.get('chart_days', 0)} collected chart days).")
    out.append("Only games visible in tracked charts and store lists are observed (survivorship); total store supply is larger.")
    return out


def finding_hdls(segs_by_mode: dict, cfg: dict, ctx: dict, labels: dict, cov: dict) -> list[dict]:
    hi, lo = float(cfg.get("gap_high_demand", 0.7)), float(cfg.get("gap_low_competition", 0.3))
    out = []
    variants = [(0.6, 0.4), (hi, lo), (0.8, 0.2)]
    for mode, segs in segs_by_mode.items():
        other = segs_by_mode.get("confirmed" if mode == "supported" else "supported", [])
        omap = {(s["scope"], s["seg_type"], tuple(s["items"])): s for s in other}
        for s in segs:
            if s["seg_type"] == "genre" or s.get("demand_index") is None or s.get("competition_index") is None:
                continue
            if not (s["demand_index"] >= hi and (s.get("demand_low") or 0) >= 0.5 and s["competition_index"] <= lo):
                continue
            # sensitivity: thresholds x evidence mode x leaving out one demand indicator
            checks = []
            for (h2, l2) in variants:
                for src in (s, omap.get((s["scope"], s["seg_type"], tuple(s["items"])))):
                    if src is None or src.get("demand_index") is None or src.get("competition_index") is None:
                        checks.append(False)
                        continue
                    checks.append(src["demand_index"] >= h2 and src["competition_index"] <= l2)
            for k in s.get("_pcts", {}):
                rest = [v for kk, v in s["_pcts"].items() if kk != k]
                checks.append(bool(rest) and np.mean(rest) >= hi and s["competition_index"] <= lo)
            stab = sum(checks) / len(checks)
            name = " + ".join(labels.get(x, x) for x in s["items"])
            out.append({
                "mode": mode, "scope": s["scope"], "gap_type": "high_demand_low_supply", "items": s["items"],
                "genre": s["items"][0] if s["seg_type"] == "genre_trait" else None,
                "title": name,
                "explanation": (f"{s['n_games']} tracked games ({pct(s['share'])} of the scope) — fewer and less crowded than most "
                                f"segments (competition {s['competition_index']:.2f}) — yet they hold strong chart and rating positions "
                                f"(demand {s['demand_index']:.2f}, 90% range {s.get('demand_low', 0):.2f}–{s.get('demand_high', 0):.2f}). "
                                "Low observed supply can also mean the segment is hard to build or its traits are under-classified."),
                "evidence": {k: s.get(k) for k in ("n_games", "population", "developers", "hhi", "rel_365", "ranked", "top10", "rep_ratio",
                                                   "rating_pct", "countries_mean", "density", "demand_components", "competition_components")},
                "risks": risks_for(s, cfg, ctx, cov.get((mode, s["scope"]))), "stability": round(stab, 3), "n": s["n_games"],
                "effect": s["demand_index"], "ci_low": s.get("demand_low"), "ci_high": s.get("demand_high"),
                "evidence_grade": s["evidence_grade"], "comparable": s["comparable"][:6],
                "sort_key": round(s["demand_index"] - s["competition_index"] + 0.2 * stab, 4)})
    return out


def finding_related_genre(G: Games, segs: list[dict], mode: str, cfg: dict, ctx: dict, labels: dict) -> list[dict]:
    from scipy.stats import poisson
    min_group = int(cfg.get("mech_min_group", 20))
    k = int(cfg.get("gap_related_genres", 3))
    popular = float(cfg.get("gap_popular_trait", 0.6))
    fdr = float(cfg.get("gap_fdr", 0.1))
    trait_demand = {s["items"][0]: s.get("demand_index") for s in segs if s["scope"] == "all" and s["seg_type"] == "trait"}
    genres = Counter(g for g in G.genre if g)
    genres = [g for g, n in genres.items() if n >= min_group]
    traits = sorted({t for its in G.items for t in its})
    if len(genres) < k + 1 or not traits:
        return []
    M = np.zeros((len(genres), len(traits)))
    ng = np.zeros(len(genres))
    ti = {t: j for j, t in enumerate(traits)}
    for i, g in enumerate(G.genre):
        if g in genres:
            gi = genres.index(g)
            ng[gi] += 1
            for t in G.items[i]:
                M[gi, ti[t]] += 1
    share = M / ng[:, None]
    norm = share / (np.linalg.norm(share, axis=1, keepdims=True) + 1e-9)
    sim = norm @ norm.T
    tests = []
    for gi, g in enumerate(genres):
        rel = [x for x in np.argsort(-sim[gi]) if x != gi][:k]
        for t in traits:
            if (trait_demand.get(t) or 0) < popular:
                continue
            j = ti[t]
            rate = M[rel, j].sum() / ng[rel].sum()
            e = ng[gi] * rate
            o = M[gi, j]
            if e < 5 or o >= e * 0.5:
                continue
            tests.append((g, t, int(o), float(e), float(poisson.cdf(o, e)), [genres[x] for x in rel],
                          {genres[x]: round(float(share[x, j]), 3) for x in rel}, int(ng[gi])))
    q = bh([x[4] for x in tests])
    out = []
    for (g, t, o, e, p, rel, rel_share, n), qq in zip(tests, q):
        if qq >= fdr:
            continue
        ex = [G.ids[i] for i in range(len(G.ids)) if G.genre[i] in rel and t in G.items[i]][:6]
        out.append({
            "mode": mode, "scope": "all", "gap_type": "missing_in_related_genre", "items": [g, t], "genre": g,
            "title": f"{labels.get(t, t)} in {labels.get(g, g)}",
            "explanation": (f"{labels.get(t, t)} is a well-placed trait overall, common in similar genres "
                            f"({', '.join(labels.get(x, x) for x in rel)}), but only {o} of {n} {labels.get(g, g)} games have it "
                            f"where {e:.1f} would be expected from those genres."),
            "evidence": {"observed": o, "expected": round(e, 2), "genre_games": n, "related_genres": rel,
                         "related_share": rel_share, "trait_demand_index": trait_demand.get(t), "p_value": round(p, 6)},
            "risks": [f"Only {n} {labels.get(g, g)} games with known traits.",
                      "The genre may avoid this trait for good design reasons.",
                      "Traits are often unknown: a missing trait is not proof that games lack it.",
                      "Only games visible in tracked charts and store lists are observed (survivorship)."],
            "n": n, "effect": round(o / e, 3), "q_value": round(qq, 6), "comparable": ex,
            "evidence_grade": "B" if n >= 50 else "C", "sort_key": round(1 - o / e, 4)})
    return out


def diagnose_pair(G: Games, a: str, b: str, texts_by_concept: dict[int, str], tax_by: dict, expected: float) -> dict:
    """Why is a pair rare? classification gap, store coverage, taxonomy or observed scarcity."""
    kw = {x: (tax_by.get(x, {}).get("keywords") or []) for x in (a, b)}
    both_text = classified_both = only_one = 0
    examples = []
    for i, cid in enumerate(G.ids):
        tx = texts_by_concept.get(cid)
        if not tx:
            continue
        ha = bool(kw[a]) and bool(keyword_hits(tx, kw[a]))
        hb = bool(kw[b]) and bool(keyword_hits(tx, kw[b]))
        if ha and hb:
            both_text += 1
            has = (a in G.items[i], b in G.items[i])
            if all(has):
                classified_both += 1
            elif any(has):
                only_one += 1
            if len(examples) < 6:
                examples.append(cid)
    by_store = {}
    for x in (a, b):
        c = Counter()
        cc = Counter()
        for i in range(len(G.ids)):
            if x in G.items[i]:
                for st in G.stores[i]:
                    c[st] += 1
                    if x in G.confirmed[i]:
                        cc[st] += 1
        by_store[x] = {"all": dict(c), "confirmed": dict(cc)}
    tax_ok = {x: {"keywords": len(kw[x]), "store_tags": len(tax_by.get(x, {}).get("official_tags") or [])} for x in (a, b)}
    stores_a = set(by_store[a]["all"])
    stores_b = set(by_store[b]["all"])

    def frac(x, sts):
        tot = sum(by_store[x]["all"].values()) or 1
        return sum(v for s, v in by_store[x]["all"].items() if s in sts) / tot

    if both_text >= max(3, 0.5 * expected) and classified_both < both_text:
        verdict, why = "classification_gap", (f"{both_text} store descriptions mention both, but only {classified_both} games are "
                                               "classified with both: missing classifications, not missing games.")
    elif frac(a, stores_b) < 0.25 or frac(b, stores_a) < 0.25:
        verdict, why = "store_coverage", "The two traits are mostly known from different stores, so they can rarely meet in the data."
    elif any(v["keywords"] == 0 and v["store_tags"] == 0 for v in tax_ok.values()):
        verdict, why = "taxonomy", "One trait has no keywords or store tags and depends on the AI alone."
    else:
        verdict, why = "observed_scarcity", ("Descriptions rarely mention both and both traits are known in the same stores: "
                                             "the pair is genuinely scarce among tracked games (which still says nothing about demand).")
    return {"verdict": verdict, "why": why, "text_mentions_both": both_text, "classified_both": classified_both,
            "classified_one": only_one, "by_store": by_store, "taxonomy": tax_ok, "examples": examples}


def finding_rare_pairs(G: Games, mode: str, segs: list[dict], ctx: dict, labels: dict, tax_by: dict,
                       texts_by_concept: dict[int, str], cfg: dict) -> list[dict]:
    popular = float(cfg.get("gap_popular_trait", 0.6))
    trait_demand = {s["items"][0]: s.get("demand_index") for s in segs if s["scope"] == "all" and s["seg_type"] == "trait"}
    out = []
    for p in ctx.get("rare_pairs") or []:
        if p.get("mode") != mode:
            continue
        a, b = p["a"], p["b"]
        d = diagnose_pair(G, a, b, texts_by_concept, tax_by, float(p["expected"]))
        pop_a, pop_b = trait_demand.get(a), trait_demand.get(b)
        both_popular = (pop_a or 0) >= popular and (pop_b or 0) >= popular
        out.append({
            "mode": mode, "scope": "all", "gap_type": "rarely_combined", "items": [a, b],
            "title": f"{labels.get(a, a)} + {labels.get(b, b)}",
            "explanation": (f"{p['observed']} games have both where {float(p['expected']):.1f} would be expected for their genres and stores. "
                            f"Likely cause: {d['why']}"),
            "evidence": {"observed": p["observed"], "expected": p["expected"], "ratio": p.get("ratio"), "ratio_high": p.get("ratio_high"),
                         "games_a": p["games_a"], "games_b": p["games_b"], "demand_a": pop_a, "demand_b": pop_b,
                         "both_popular": both_popular},
            "risks": ["Rare is not the same as wanted: players may not want this mix.",
                      "Only games visible in tracked charts and store lists are observed (survivorship)."]
                     + ([] if d["verdict"] == "observed_scarcity" else [f"Rarity is probably a data artefact ({d['verdict'].replace('_', ' ')})."]),
            "n": p["observed"], "effect": p.get("ratio"), "ci_low": p.get("ratio_low"), "ci_high": p.get("ratio_high"),
            "q_value": p.get("q_value"), "diagnostics": d, "comparable": d["examples"],
            "evidence_grade": "C" if d["verdict"] != "observed_scarcity" else "B",
            "sort_key": (1 if both_popular else 0) + (1 if d["verdict"] == "observed_scarcity" else 0)})
    return out


def _binom_tests(rows, fdr):
    from scipy.stats import binomtest
    ps = [binomtest(k, n, p0).pvalue if 0 < p0 < 1 else 1.0 for (k, n, p0, *_rest) in rows]
    return bh(ps), ps


def finding_regional(G: Games, mode: str, market_members: dict[str, np.ndarray], cfg: dict, labels: dict) -> list[dict]:
    fdr = float(cfg.get("gap_fdr", 0.1))
    min_n = int(cfg.get("gap_min_games", 5))
    rows = []
    for m, mem in market_members.items():
        memset = set(mem.tolist())
        rest = [i for mm, me in market_members.items() if mm != m for i in me.tolist() if i not in memset]
        rest = sorted(set(rest))
        if len(mem) < 30 or len(rest) < 30:
            continue
        cm = Counter(t for i in mem for t in G.items[i])
        cr = Counter(t for i in rest for t in G.items[i])
        for t in set(cm) | set(cr):
            k, n, kr, nr = cm[t], len(mem), cr[t], len(rest)
            p0 = kr / nr
            if n * p0 < min_n and k < min_n:
                continue
            rows.append((k, n, p0, m, t, kr, nr, [G.ids[i] for i in mem if t in G.items[i]][:6]))
    if not rows:
        return []
    q, ps = _binom_tests(rows, fdr)
    out = []
    for (k, n, p0, m, t, kr, nr, ex), qq, p in zip(rows, q, ps):
        if qq >= fdr:
            continue
        r, lo, hi = katz_ratio(k, n, kr, nr)
        under = k / n < p0
        store, country = m.split(":", 1)
        out.append({
            "mode": mode, "scope": f"market:{m}", "gap_type": "regional_gap" if under else "regional_strength", "items": [t],
            "title": f"{labels.get(t, t)} in {country.upper()} ({store})",
            "explanation": (f"{k} of {n} charted games in this market have {labels.get(t, t)} ({pct(k / n)}), against "
                            f"{pct(p0)} of charted games in the other markets."
                            + (" It is under-represented here." if under else " It is over-represented here.")),
            "evidence": {"games": k, "market_games": n, "share": round(k / n, 4), "other_share": round(p0, 4),
                         "other_games": kr, "other_market_games": nr, "p_value": round(p, 6)},
            "risks": ["Chart composition differs by country for many reasons (localisation, publishers, regulation).",
                      "Under-representation can mean low local demand rather than an unserved market.",
                      "Traits are often unknown: absent traits are not proof of absence."],
            "n": n, "effect": None if r is None else round(r, 3), "ci_low": None if lo is None else round(lo, 3),
            "ci_high": None if hi is None else round(hi, 3), "q_value": round(qq, 6), "comparable": ex,
            "evidence_grade": "B" if min(k, n - k) >= 10 else "C", "sort_key": round(abs(math.log(r or 1)), 4)})
    return out


def finding_recent(G: Games, mode: str, cfg: dict, labels: dict, tax_by: dict) -> list[dict]:
    fdr = float(cfg.get("gap_fdr", 0.1))
    recent_days = int(cfg.get("mech_recent_days", 365))
    known = [i for i in range(len(G.ids)) if not np.isnan(G.age[i])]
    rec = [i for i in known if G.age[i] <= recent_days]
    old = [i for i in known if G.age[i] > recent_days]
    if len(rec) < 20 or len(old) < 20:
        return []
    cr = Counter(t for i in rec for t in G.items[i])
    co = Counter(t for i in old for t in G.items[i])
    rows = []
    for t in cr:
        if tax_by.get(t, {}).get("dimension") not in ("subgenre", "mechanic", "setting", "core_loop"):
            continue
        k, n, p0 = cr[t], len(rec), co[t] / len(old)
        if k < 5:
            continue
        rows.append((k, n, p0, t, co[t], [G.ids[i] for i in rec if t in G.items[i]][:6]))
    if not rows:
        return []
    q, ps = _binom_tests(rows, fdr)
    out = []
    for (k, n, p0, t, ko, ex), qq, p in zip(rows, q, ps):
        if qq >= fdr or k / n <= p0:
            continue
        r, lo, hi = katz_ratio(k, n, ko, len(old))
        out.append({
            "mode": mode, "scope": "all", "gap_type": "recent_concentration", "items": [t],
            "title": f"{labels.get(t, t)} among recent releases",
            "explanation": (f"{k} of {n} tracked games released in the last {recent_days} days have {labels.get(t, t)} ({pct(k / n)}), "
                            f"against {pct(p0)} of older tracked games. This is a snapshot of games visible today, not a trend."),
            "evidence": {"recent_games": k, "recent_total": n, "older_games": ko, "older_total": len(old), "p_value": round(p, 6)},
            "risks": ["Older games that are still charted are survivors; the comparison is biased towards traits of lasting games.",
                      "Release dates come from stores and may be re-release or regional dates.",
                      "No chart history yet: this is not growth."],
            "n": n, "effect": None if r is None else round(r, 3), "ci_low": None if lo is None else round(lo, 3),
            "ci_high": None if hi is None else round(hi, 3), "q_value": round(qq, 6), "comparable": ex,
            "evidence_grade": "B" if k >= 15 else "C", "sort_key": round(math.log(r or 1), 4)})
    return out


def pct(v: float) -> str:
    return f"{v * 100:.0f}%"


# --- job ------------------------------------------------------------------------------------------

def run(store, today=None) -> dict:
    import datetime as dt
    t0 = time.time()
    today = today or dt.date.today()
    ctx = store.rpc("gap_context", {}) or {}
    cfg = ctx.get("config") or {}
    tax = ctx.get("taxonomy") or []
    tax_by = {t["attr_key"]: t for t in tax}
    labels = {t["attr_key"]: t["label"] for t in tax}
    same_tag = same_tag_pairs(tax)
    concepts = _paged(store, "gap_concepts")
    slots = {int(r["concept_id"]): r["slots"] for r in _paged(store, "gap_slots")}
    by_app = {int(a): int(c["concept_id"]) for c in concepts for a in (c.get("app_ids") or [])}
    model = ctx.get("embedding_model")
    vecs = concept_vectors(store, model, by_app)
    texts_app = _texts(store, model)
    texts = defaultdict(str)
    for a, tx in texts_app.items():
        if a in by_app:
            texts[by_app[a]] += "\n" + tx
    history = ctx.get("history") or {}
    components = {
        "chart_representation": {"available": True},
        "rank_strength": {"available": True},
        "rating_volume": {"available": True, "note": "Percentile of cumulative rating counts within each store and storefront"},
        "cross_country": {"available": True, "note": "App Store countries only"},
        "persistence": {"available": history.get("chart_days", 0) >= int(cfg.get("mech_sustained_min_days", 14)),
                        "reason": f"{history.get('chart_days', 0)} of {int(cfg.get('mech_sustained_min_days', 14))} collected chart days"},
        "ranking_improvement": {"available": False,
                                "reason": f"{history.get('chart_days', 0)} of {int(cfg.get('gap_rank_change_min_days', 7))} collected chart days"},
        "rating_growth": {"available": False,
                          "reason": f"{history.get('rating_days', 0)} of {int(cfg.get('gap_rating_min_days', 7))} days of rating counts"},
        "review_growth": {"available": False, "reason": "No review data collected"},
        "external": {"available": bool(ctx.get("external")),
                     "reason": f"{ctx.get('external_linked', 0)} of {ctx.get('external_total', 0)} external metrics are linked to games; "
                               f"{len(ctx.get('external') or [])} are linked to a genre (shown as context only)"},
        "growing_demand": {"available": False, "reason": f"Needs {int(cfg.get('mech_growth_min_days', 28))} collected days"},
        "player_needs": {"available": history.get("review_count", 0) > 0, "reason": "No review source enabled (terms decision pending)"},
    }
    # persistence/growth are never computed from the 2-day history; they become available in 3C.6
    components["persistence"]["available"] = False
    stats: dict = {"games": len(concepts), "with_embeddings": len(vecs), "with_text": len(texts), "components": components,
                   "history": history, "modes": {}}
    segs_by_mode: dict[str, list[dict]] = {}
    cov: dict = {}
    all_findings: list[dict] = []
    games_by_mode = {}
    for mode in MODES:
        G = Games(concepts, slots, mode, today)
        games_by_mode[mode] = G
        n = len(G.ids)
        if not n:
            stats["modes"][mode] = {"games": 0}
            continue
        scopes: list[tuple[str, np.ndarray, set | None]] = [("all", np.arange(n), None)]
        markets = Counter(x["m"] for sl in G.slots for x in {y["m"]: y for y in sl}.values())
        market_members = {}
        for m in sorted(markets):
            mem = np.array([i for i in range(n) if any(x["m"] == m for x in G.slots[i])])
            if len(mem) >= 30:
                scopes.append((f"market:{m}", mem, {m}))
                market_members[m] = mem
        for st in sorted({s for ss in G.stores for s in ss}):
            mem = np.array([i for i in range(n) if st in G.stores[i]])
            if len(mem) >= 30:
                scopes.append((f"store:{st}", mem, None))
        segs = []
        total_by_scope = {"all": len(concepts)}
        for c in concepts:
            for st in c.get("stores") or []:
                total_by_scope[f"store:{st}"] = total_by_scope.get(f"store:{st}", 0) + 1
            for m in {x["m"] for x in slots.get(int(c["concept_id"]), [])}:
                total_by_scope[f"market:{m}"] = total_by_scope.get(f"market:{m}", 0) + 1
        for scope, mem, mk in scopes:
            ss = build_segments(G, scope, mem, mk, cfg, vecs, same_tag)
            for s in ss:
                s["mode"] = mode
                s["evidence_grade"] = grade(s, cfg)
                s["quadrant"] = quadrant(s)
            segs += ss
            cov[(mode, scope)] = len(mem) / max(total_by_scope.get(scope, len(mem)), 1)
        # related demand: mean demand of a pair's / genre_trait's single traits
        td = {(s["scope"], s["items"][0]): s.get("demand_index") for s in segs if s["seg_type"] == "trait"}
        for s in segs:
            if s["seg_type"] in ("pair", "genre_trait"):
                parts = [td.get((s["scope"], x)) for x in (s["items"] if s["seg_type"] == "pair" else s["items"][1:])]
                parts = [p for p in parts if p is not None]
                s["related_demand"] = round(float(np.mean(parts)), 4) if parts else None
        segs_by_mode[mode] = segs
        f = finding_related_genre(G, segs, mode, cfg, ctx, labels)
        f += finding_rare_pairs(G, mode, segs, ctx, labels, tax_by, texts, cfg)
        f += finding_regional(G, mode, market_members, cfg, labels)
        f += finding_recent(G, mode, cfg, labels, tax_by)
        all_findings += f
        stats["modes"][mode] = {"games": n, "scopes": len(scopes), "segments": len(segs),
                                "with_demand_index": sum(s.get("demand_index") is not None for s in segs),
                                "coverage_all": round(cov[(mode, "all")], 4)}
    all_findings += finding_hdls(segs_by_mode, cfg, ctx, labels, cov)
    for mode in MODES:
        stats["modes"].setdefault(mode, {})["findings"] = dict(Counter(f["gap_type"] for f in all_findings if f["mode"] == mode))

    # store
    rows = [{"demand_components": {}, "competition_components": {}, **{k: v for k, v in s.items() if not k.startswith("_")}}
            for ss in segs_by_mode.values() for s in ss]
    run_id = store.rpc("gap_store_results", {"method_version": METHOD_VERSION,
                                             "params": {k: v for k, v in cfg.items() if k.startswith(("gap_", "mech_"))}})
    for i in range(0, len(rows), 500):
        store.rpc("gap_store_results", {"run_id": run_id, "segments": rows[i:i + 500]})
    for i in range(0, len(all_findings), 300):
        store.rpc("gap_store_results", {"run_id": run_id, "findings": all_findings[i:i + 300]})
    stats["feasibility_rows"] = store.rpc("gap_apply_feasibility", {"run_id": run_id})
    stats["segments"] = len(rows)
    stats["findings"] = len(all_findings)
    stats["duration_s"] = round(time.time() - t0, 1)
    store.rpc("gap_store_results", {"run_id": run_id, "stats": stats})
    return {"run_id": run_id, **stats}
