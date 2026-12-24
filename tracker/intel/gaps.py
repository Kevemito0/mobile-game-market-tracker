"""Market gap detection (Phase 3C.3, corrected in 3C.3.1). Runs after the mechanic job; the
dashboard only reads results.

A *segment* is a set of games sharing a trait (seg_type trait), two traits (pair), a main store
genre (genre) or a genre plus a trait (genre_trait), inside a *scope*: all tracked games, one
ranking market (store:country, China stores separate), or one store. Each distinct game counts
once (verified App Store / Google Play twins merged). Two evidence modes are computed separately
(confirmed: store data and checked; supported: plus AI traits that meet the evidence rule).
Unknown traits are absent, never "no".

EVIDENCE BELONGS TO A SCOPE (class View)
  store:X      rankings, ratings, country reach, release dates, genres, developers and descriptions
               of store X only. A store without a ranking source has no ranking indicators: they are
               null (unavailable), never 0 and never taken from a twin in another store.
  market:X:c   as store:X, with the rankings and rating counts of storefront c only.
  all          supply counts every tracked game; ranking and rating indicators come from the App Store
               alone (the only store with full charts) and only from games listed there.
  How a segment's games do in other stores is reported in cross_store, for comparison; it never
  enters an index. What a game *is* (its traits) may come from its verified twin's listing;
  twin_trait_share says how often.

OBSERVED SUPPLY (tracked games only, not the whole store)
  n_games, unique developers, releases in the last 30 / 90 / 365 days (store release date),
  HHI = sum over developers of (games_dev / games_with_known_developer)^2, top developer share,
  similar-game density = mean over the segment's games of the mean cosine similarity to their
  k nearest segment neighbours (description embeddings).

DEMAND INDICATORS (store positions, never downloads or revenue; Google Play lists are editorial)
  rep_ratio   = mean ranking slots of the segment's games / mean ranking slots of the population
                in the latest complete ranking snapshots (games listed in the ranking store only)
  top10       = share of the segment's charted games with a position <= 10 (Wilson 95 % interval)
  rating_pct  = mean percentile of the game's rating count among games of the same store and storefront
  countries   = mean share of App Store countries where the game is on a ranking chart (App Store evidence)
  related     = mean demand index of the segment's single traits (pairs, genre_trait); shown, not in the index
  Not available until history exists: ranking persistence, ranking improvement, rating growth.

  demand_index = mean of the indicators' percentile ranks among segments of the same type and scope
                 with at least gap_min_games games; needs gap_min_indicators indicators.
                 Interval: bootstrap over the segment's games (percentiles against the fixed reference).
  competition_index = mean percentile rank of n_games, releases in 365 days and density.
These indices are exploratory coordinates for the dashboard, not opportunity scores (Phase 3C.4).

EVIDENCE QUALITY (four separate levels; confidence = the weakest one)
  classification  high: >= 80 % store-stated or checked traits AND enough manually verified games;
                  medium: >= 50 % store-stated or checked; low otherwise
  sample          games with usable evidence; at most low when one game carries the signal
  history         collected ranking days of the evidence store; none without a ranking source
  coverage        share of the scope's games whose traits are known

FINDINGS
  high_demand_low_supply      demand >= gap_high_demand, lower bound >= 0.5, competition <= gap_low_competition
  missing_in_related_genre    a popular trait is rarer in a genre than in its most similar genres
                              (Poisson lower tail, expected >= 5, Benjamini-Hochberg)
  rarely_combined             pairs the mechanic job found rarer than expected, with a diagnosis of why
  regional_gap / regional_strength  a trait's share among one market's charted games vs the other
                              markets of the same store (exact binomial, BH, and a Katz 95 % interval of
                              the ratio that excludes 1)
  recent_concentration        a trait's share among releases of the last 365 days vs older games
                              (same tests). Not a trend: charted games only.
  Each finding carries its evidence, sample size, risks and a stability share from a sensitivity
  analysis (thresholds, evidence mode, leaving out each demand indicator).
  Traits that name the same thing (same store tag, same meaning, nearly the same games) form a
  family: only its largest member is tested, and findings about one family are one group.
"""
from __future__ import annotations

import itertools
import logging
import math
import time
from collections import Counter, defaultdict

import numpy as np

from .keywords_i18n import SAME_WORDS
from .pipeline import load_embeddings
from .text import keyword_hits

log = logging.getLogger(__name__)
METHOD_VERSION = "gap2"
MODES = ("confirmed", "supported")
DEMAND_KEYS = ("rep_ratio", "top10", "rating_pct", "countries")
APPLE = "apple_app_store"
STORE_NAMES = {APPLE: "App Store", "taptap_cn": "TapTap", "xiaomi_cn": "Xiaomi", "9game_cn": "9Game", "google_play": "Google Play"}
LEVELS = ("none", "low", "medium", "high")
QUALITY_PARTS = ("classification", "sample", "history", "coverage")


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
    """The games of one evidence mode with the facts of each store kept apart."""

    def __init__(self, concepts: list[dict], slots: dict[int, list[dict]], mode: str, today):
        key = "items_confirmed" if mode == "confirmed" else "items_supported"
        self.rows = [c for c in concepts if c[key]]
        self.ids = [int(c["concept_id"]) for c in self.rows]
        self.items = [set(c[key]) for c in self.rows]
        self.confirmed = [set(c["items_confirmed"]) for c in self.rows]
        self.trait_stores = [c.get("trait_stores") or {} for c in self.rows]
        self.genre = [c.get("main_genre") for c in self.rows]
        self.stores = [set(c.get("stores") or []) for c in self.rows]
        self.slots = [slots.get(cid, []) for cid in self.ids]
        self.every_slot = slots                     # also of games without known traits
        self.today = today
        self.age = self._ages(c.get("release_date") for c in self.rows)     # earliest date in any store
        self.apple_markets = {x["m"] for sl in slots.values() for x in sl if x["m"].startswith(APPLE + ":")}

    def _ages(self, dates) -> np.ndarray:
        return np.array([np.nan if not d else (self.today - _date(d)).days for d in dates], dtype=float)


class View:
    """What one scope may look at. sid is the store of a store / market scope (None for "all");
    ev is the only store whose rankings and ratings are read."""

    def __init__(self, G: Games, scope: str, ranking_days: dict[str, int], vecs: dict[str, dict[int, np.ndarray]]):
        self.G, self.scope = G, scope
        kind, _, rest = scope.partition(":")
        self.sid = None if kind == "all" else rest.split(":")[0]
        self.ev = self.sid or APPLE
        market = rest if kind == "market" else None
        self.market = market
        self.days = int(ranking_days.get(self.ev, 0))
        self.has_ranking = self.days > 0
        self.vecs = vecs.get(self.sid or "all", {})
        n = len(G.ids)
        per = [(c.get("per_store") or {}) for c in G.rows]
        own = [p.get(self.sid) or {} for p in per]
        if self.sid is None:
            self.genre, self.dev, self.age = G.genre, [c.get("developer") for c in G.rows], G.age
        else:
            self.genre = [o.get("genre") for o in own]
            self.dev = [o.get("developer") for o in own]
            self.age = G._ages(o.get("release") for o in own)
        rating = [((c.get("ratings") or {}).get(market) if market else (p.get(self.ev) or {}).get("rating")) for c, p in zip(G.rows, per)]
        self.rating = np.array([np.nan if r is None else float(r) for r in rating], dtype=float)
        # nan = the game cannot have a position here (not listed, or the store publishes no ranking)
        self.slots = np.full(n, np.nan)
        self.best = np.full(n, np.inf)
        self.ctry = np.full(n, np.nan)
        for i, sl in enumerate(G.slots):
            if not self.has_ranking or self.ev not in G.stores[i]:
                continue
            mine = [x for x in sl if (x["m"] == market if market else x["m"].startswith(self.ev + ":"))]
            self.slots[i] = len(mine)
            if mine:
                self.best[i] = min(int(x["r"]) for x in mine)
            if self.ev == APPLE and not market and G.apple_markets:
                self.ctry[i] = len({x["m"] for x in mine}) / len(G.apple_markets)

    def members(self) -> np.ndarray:
        G = self.G
        if self.market:
            keep = [i for i in range(len(G.ids)) if self.slots[i] > 0]
        else:
            keep = [i for i in range(len(G.ids)) if self.sid is None or self.sid in G.stores[i]]
        return np.array(keep, dtype=int)

    def cross_store(self, idx: list[int]) -> dict | None:
        """The same games in other stores: counts of positions there, for comparison only."""
        if self.sid is None or self.market:
            return None
        out: dict[str, dict] = {}
        for i in idx:
            for st in self.G.stores[i] - {self.sid}:
                o = out.setdefault(st, {"games": 0, "ranked": 0, "top10": 0})
                o["games"] += 1
                rs = [int(x["r"]) for x in self.G.slots[i] if x["m"].startswith(st + ":")]
                o["ranked"] += bool(rs)
                o["top10"] += bool(rs) and min(rs) <= 10
        return out or None


def _date(d):
    import datetime as dt
    return d if isinstance(d, dt.date) else dt.date.fromisoformat(str(d)[:10])


# --- segment statistics ---------------------------------------------------------------------------

def raw_demand(sel: np.ndarray, v: View, avg_slots: float, min_n: int) -> dict[str, np.ndarray]:
    """Indicators of each row of sel (rows x games); nan where fewer than min_n games have the fact."""
    sel = np.atleast_2d(sel)

    def mean(x: np.ndarray, ok: np.ndarray) -> np.ndarray:
        n = ok.sum(axis=1)
        return np.where(n >= max(min_n, 1), np.where(ok, x, 0).sum(axis=1) / np.maximum(n, 1), np.nan)

    s, b, r, c = v.slots[sel], v.best[sel], v.rating[sel], v.ctry[sel]
    return {"rep_ratio": mean(s, ~np.isnan(s)) / avg_slots if avg_slots > 0 else np.full(len(sel), np.nan),
            "top10": mean(b <= 10, np.isfinite(b)),
            "rating_pct": mean(r, ~np.isnan(r)), "countries": mean(c, ~np.isnan(c))}


def density(vecs: np.ndarray, k: int) -> float | None:
    if len(vecs) < k + 1:
        return None
    S = vecs @ vecs.T
    np.fill_diagonal(S, -np.inf)
    top = np.sort(S, axis=1)[:, -k:]
    return float(top.mean())


def concept_vectors(store, model: str | None, games_by_app: dict[int, tuple[int, str]]) -> dict[str, dict[int, np.ndarray]]:
    """Description vector of each game per store, and under "all" the mean over its listings."""
    if not model:
        return {}
    ids, _, X = load_embeddings(store, model)
    acc: dict[str, dict[int, list[np.ndarray]]] = defaultdict(lambda: defaultdict(list))
    for i, a in enumerate(ids):
        if a in games_by_app:
            cid, st = games_by_app[a]
            acc["all"][cid].append(X[i])
            acc[st][cid].append(X[i])
    out: dict[str, dict[int, np.ndarray]] = {}
    for st, games in acc.items():
        out[st] = {}
        for cid, vs in games.items():
            m = np.mean(vs, axis=0)
            out[st][cid] = m / (np.linalg.norm(m) or 1)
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


class Union:
    def __init__(self):
        self.p: dict = {}

    def find(self, x):
        while self.p.setdefault(x, x) != x:
            x = self.p[x]
        return x

    def join(self, a, b):
        a, b = sorted((self.find(a), self.find(b)))
        self.p[b] = a


def trait_families(G: Games, same_tag: set[frozenset], overlap: float) -> dict[str, str]:
    """trait -> representative (the member with most games) of the traits that describe the same thing:
    same store tag, same meaning (SAME_WORDS), or nearly the same games. The taxonomy is untouched."""
    sets: dict[str, set[int]] = defaultdict(set)
    for i, its in enumerate(G.items):
        for t in its:
            sets[t].add(i)
    u = Union()
    for a, b in itertools.combinations(sorted(sets), 2):
        A, B = sets[a], sets[b]
        same = SAME_WORDS.get(a) == b or SAME_WORDS.get(b) == a or frozenset((a, b)) in same_tag
        if same or (min(len(A), len(B)) >= 5 and len(A & B) / len(A | B) >= overlap):
            u.join(a, b)
    fam = defaultdict(list)
    for t in sets:
        fam[u.find(t)].append(t)
    return {t: max(sorted(ts), key=lambda x: len(sets[x])) for ts in fam.values() for t in ts}


def build_segments(v: View, cfg: dict, same_tag: set[frozenset], today_rel=(30, 90, 365)) -> list[dict]:
    """Segments of one scope, from that scope's own evidence."""
    G, scope = v.G, v.scope
    min_n = int(cfg.get("gap_min_games", 5))
    k = int(cfg.get("gap_density_k", 5))
    members = v.members()
    pop = len(members)
    if not pop:
        return []
    base = v.slots[members]
    base = base[~np.isnan(base)]
    avg_slots = float(base.mean()) if len(base) else 0.0
    groups: dict[tuple[str, tuple[str, ...]], list[int]] = defaultdict(list)
    for i in members:
        its = sorted(G.items[i])
        for t in its:
            groups[("trait", (t,))].append(i)
        g = v.genre[i]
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
        devs = [v.dev[i] for i in idx if v.dev[i]]
        dc = Counter(devs)
        hhi = sum((c / len(devs)) ** 2 for c in dc.values()) if devs else None
        ages = v.age[sel]
        known = ~np.isnan(ages)
        traits = {x for x in items if not x.startswith("genre_")}
        conf = sum(traits <= G.confirmed[i] for i in idx) / len(idx)
        twin = None
        if v.sid and traits:
            twin = round(sum(any(v.sid not in (G.trait_stores[i].get(t) or [v.sid]) for t in traits) for i in idx) / len(idx), 4)
        vv = [v.vecs[G.ids[i]] for i in idx if G.ids[i] in v.vecs]
        listed = int((~np.isnan(v.slots[sel])).sum())
        ranked = int(np.isfinite(v.best[sel]).sum())
        top = int((v.best[sel] <= 10).sum())
        lo, hi = wilson(top, ranked) if ranked >= min_n else (None, None)
        raw = {key: (None if np.isnan(x[0]) else float(x[0])) for key, x in raw_demand(sel, v, avg_slots, min_n).items()}
        rating_n = int((~np.isnan(v.rating[sel])).sum())
        order = sorted(idx, key=lambda i: (v.best[i], -(0 if np.isnan(v.rating[i]) else v.rating[i])))

        def r4(x):
            return None if x is None else round(x, 4)
        segs.append({
            "scope": scope, "seg_type": st, "items": list(items), "n_games": len(idx), "population": pop,
            "share": round(len(idx) / pop, 5), "confirmed_share": round(conf, 4), "twin_trait_share": twin,
            "developers": len(dc), "developer_known": len(devs), "hhi": r4(hhi),
            "top_developer_share": round(max(dc.values()) / len(devs), 4) if devs else None,
            "rel_30": int((ages[known] <= today_rel[0]).sum()), "rel_90": int((ages[known] <= today_rel[1]).sum()),
            "rel_365": int((ages[known] <= today_rel[2]).sum()), "rel_known": int(known.sum()),
            "density": None if len(vv) < k + 1 else r4(density(np.stack(vv), k)), "density_n": len(vv),
            # no ranking source: unavailable (null), not zero
            "rank_games": listed if v.has_ranking else None,
            "ranked": ranked if v.has_ranking else None, "slots": int(np.nansum(v.slots[sel])) if v.has_ranking else None,
            "slot_share": round(float(np.nansum(v.slots[sel]) / max(base.sum(), 1)), 5) if v.has_ranking else None,
            "rep_ratio": r4(raw["rep_ratio"]), "top10": top if v.has_ranking else None, "top10_low": r4(lo), "top10_high": r4(hi),
            "rating_pct": r4(raw["rating_pct"]), "rating_n": rating_n, "countries_mean": r4(raw["countries"]),
            "evidence_stores": [v.ev] if ranked or rating_n else [],
            "cross_store": v.cross_store(idx), "comparable": [G.ids[i] for i in order[:8]],
            "_sel": sel, "_raw": raw,
        })
    _indices(segs, v, avg_slots, cfg)
    return segs


def _indices(segs: list[dict], v: View, avg_slots: float, cfg: dict) -> None:
    """Percentile-based demand and competition indices, bootstrap interval, leave-one-out check."""
    min_n = int(cfg.get("gap_min_games", 5))
    min_ind = int(cfg.get("gap_min_indicators", 2))
    B = int(cfg.get("gap_bootstrap", 200))
    drop = float(cfg.get("gap_single_game_drop", 0.15))
    rng = np.random.default_rng(7)
    for s in segs:
        s["demand_index"] = None
        s["demand_status"] = "too_few_games" if s["n_games"] < min_n else ("too_few_signals" if v.has_ranking else "no_ranking_source")
    for st in sorted({s["seg_type"] for s in segs}):
        group = [s for s in segs if s["seg_type"] == st and s["n_games"] >= min_n]
        refs = {k: np.sort([s["_raw"][k] for s in group if s["_raw"][k] is not None]) for k in DEMAND_KEYS}
        crefs = {"n_games": np.sort([s["n_games"] for s in group]), "rel_365": np.sort([s["rel_365"] for s in group]),
                 "density": np.sort([s["density"] for s in group if s["density"] is not None])}

        def resampled(rows: np.ndarray, keys) -> np.ndarray:
            """Index of each resampled game set; the indicators the segment has, at least min_ind of them."""
            raw = raw_demand(rows, v, avg_slots, 1)
            P = np.stack([np.where(np.isnan(raw[k]), np.nan, pct_rank(refs[k], np.nan_to_num(raw[k]))) for k in keys])
            n = (~np.isnan(P)).sum(axis=0)
            val = np.nansum(P, axis=0) / np.maximum(n, 1)
            return val[n >= min_ind]

        for s in group:
            ps = {k: float(pct_rank(refs[k], np.array([s["_raw"][k]]))[0]) for k in DEMAND_KEYS
                  if s["_raw"][k] is not None and len(refs[k]) >= 3}
            s["demand_indicators"] = len(ps)
            s["_pcts"] = ps
            s["demand_components"] = {k: {"value": s["_raw"][k], "percentile": round(p, 3)} for k, p in ps.items()}
            cps = {}
            for k in ("n_games", "rel_365", "density"):
                # releases without any known date are unknown, not zero
                if s[k] is not None and len(crefs[k]) >= 3 and not (k == "rel_365" and not s["rel_known"]):
                    cps[k] = round(float(pct_rank(crefs[k], np.array([s[k]]))[0]), 3)
            s["competition_index"] = round(float(np.mean(list(cps.values()))), 4) if len(cps) >= 2 else None
            s["competition_components"] = {k: {"value": s[k], "percentile": p} for k, p in cps.items()}
            if len(ps) < min_ind:
                continue
            idxv = float(np.mean(list(ps.values())))
            s["demand_index"], s["demand_status"] = round(idxv, 4), "ok"
            sel, n = s["_sel"], s["n_games"]
            vals = resampled(sel[rng.integers(0, n, size=(B, n))], list(ps))       # bootstrap over the segment's games
            if len(vals):
                s["demand_low"], s["demand_high"] = round(float(np.percentile(vals, 5)), 4), round(float(np.percentile(vals, 95)), 4)
            if n <= 400:                                                           # does a single game carry the demand?
                left = resampled(np.stack([np.delete(sel, j) for j in range(n)]), list(ps))
                worst = max(0.0, float(idxv - left.min())) if len(left) else 0.0
                s["loo_drop"] = round(worst, 4)
                s["single_game_driven"] = worst > drop
            x = v.slots[sel]                                                       # robust outliers in chart slots
            x = x[~np.isnan(x)]
            mad = np.median(np.abs(x - np.median(x))) if len(x) else 0
            s["demand_components"]["outliers"] = int((np.abs(x - np.median(x)) / (1.4826 * mad) > 3.5).sum()) if mad else 0


# --- evidence quality -----------------------------------------------------------------------------

def _level(x: float, medium: float, high: float) -> str:
    return "high" if x >= high else "medium" if x >= medium else "low"


def quality(confirmed_share: float, verified: int, n: int, days: int, coverage: float, cfg: dict, single_game: bool = False) -> tuple[dict, str]:
    """Four separate levels and the weakest of them. Nothing averages a weak part away."""
    need = int(cfg.get("gap_q_manual_games", 5))
    min_n = int(cfg.get("gap_min_games", 5))
    cls = "high" if confirmed_share >= 0.8 and verified >= need else "medium" if confirmed_share >= 0.5 else "low"
    smp = "none" if n < min_n else "low" if single_game else _level(n, cfg.get("gap_q_sample_medium", 20), cfg.get("gap_q_sample_high", 50))
    his = "none" if not days else _level(days, cfg.get("gap_q_history_medium", 14), cfg.get("gap_q_history_high", 28))
    cov = _level(coverage, cfg.get("gap_q_coverage_medium", 0.4), cfg.get("gap_q_coverage_high", 0.7))
    q = {"classification": {"level": cls, "confirmed_share": round(confirmed_share, 3), "verified_games": verified},
         "sample": {"level": smp, "games": n, "single_game_driven": bool(single_game)},
         "history": {"level": his, "days": days},
         "coverage": {"level": cov, "share": round(coverage, 3)}}
    return q, min((x["level"] for x in q.values()), key=LEVELS.index)


def confirmed_part(G: Games, idx, traits) -> float:
    """Share of the games idx whose given traits are all store-stated or checked."""
    idx = list(idx)
    return sum(set(traits) <= G.confirmed[i] for i in idx) / len(idx) if idx else 0.0


def quadrant(s: dict) -> str:
    d, c = s.get("demand_index"), s.get("competition_index")
    if d is None or c is None:
        return "insufficient"
    return f"{'high' if d >= 0.5 else 'low'}_demand_{'high' if c >= 0.5 else 'low'}_competition"


# --- findings -------------------------------------------------------------------------------------

def risks_for(s: dict, cfg: dict, ctx: dict, scope_cov: float | None) -> list[str]:
    out = []
    rel = int(cfg.get("gap_q_sample_medium", 20))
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
    if s["scope"] == "all":
        out.append(f"Demand signals come from the App Store only ({s.get('rank_games') or 0} of {s['n_games']} games are listed there).")
    out.append(f"No persistence or growth data yet ({s['quality']['history']['days']} collected chart days).")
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
                                                   "rating_pct", "countries_mean", "density", "demand_components", "competition_components",
                                                           "rank_games", "evidence_stores", "cross_store")},
                "risks": risks_for(s, cfg, ctx, cov.get((mode, s["scope"]))), "stability": round(stab, 3), "n": s["n_games"],
                "effect": s["demand_index"], "ci_low": s.get("demand_low"), "ci_high": s.get("demand_high"),
                "quality": s["quality"], "confidence": s["confidence"], "comparable": s["comparable"][:6], "_games": s["_cids"],
                "sort_key": round(s["demand_index"] - s["competition_index"] + 0.2 * stab, 4)})
    return out


def family_bh(tests: list[tuple], ps: list[float], fam: dict[str, str], key) -> list[float | None]:
    """Benjamini-Hochberg over one representative per trait family: traits that name the same thing are
    not independent tests. key(test) -> (context, trait). The representative is the tested member with
    most games overall (fixed before looking at p). Others get None: reported only next to it."""
    lead: dict[tuple, int] = {}
    for i, t in enumerate(tests):
        c, trait = key(t)
        f = (c, fam.get(trait, trait))
        if f not in lead or trait == fam.get(trait, trait):
            lead[f] = i
    idx = sorted(lead.values())
    q: list[float | None] = [None] * len(tests)
    for i, x in zip(idx, bh([ps[i] for i in idx])):
        q[i] = x
    return q


def family_pass(tests, ps, q, fam, key, fdr, side=lambda t: 0) -> list[bool]:
    """A representative passes on its q-value; a family member needs it to pass, in the same direction, and its own p < fdr."""
    won = {(key(t)[0], fam.get(key(t)[1], key(t)[1])): side(t) for t, x in zip(tests, q) if x is not None and x < fdr}
    out = []
    for t, p, x in zip(tests, ps, q):
        f = (key(t)[0], fam.get(key(t)[1], key(t)[1]))
        out.append(x < fdr if x is not None else (f in won and won[f] == side(t) and p < fdr))
    return out


def finding_related_genre(G: Games, segs: list[dict], mode: str, cfg: dict, labels: dict, fam: dict[str, str], qual) -> list[dict]:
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
    ps = [x[4] for x in tests]
    def key(x):
        return x[0], x[1]
    q = family_bh(tests, ps, fam, key)
    out = []
    for (g, t, o, e, p, rel, rel_share, n), qq, ok in zip(tests, q, family_pass(tests, ps, q, fam, key, fdr)):
        if not ok:
            continue
        having = [i for i in range(len(G.ids)) if G.genre[i] in rel and t in G.items[i]]
        ex = [G.ids[i] for i in having][:6]
        ql, conf = qual(confirmed_part(G, having, [t]), n, having)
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
            "n": n, "effect": round(o / e, 3), "q_value": None if qq is None else round(qq, 6), "comparable": ex,
            "quality": ql, "confidence": conf, "_games": {G.ids[i] for i in having}, "sort_key": round(1 - o / e, 4)})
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
                       texts_by_concept: dict[int, str], cfg: dict, qual) -> list[dict]:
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
        ia = [i for i in range(len(G.ids)) if a in G.items[i]]
        ib = [i for i in range(len(G.ids)) if b in G.items[i]]
        # the sample is the smaller of the two traits; both traits must be well classified
        ql, conf = qual(min(confirmed_part(G, ia, [a]), confirmed_part(G, ib, [b])), min(len(ia), len(ib)), ia + ib)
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
            "quality": ql, "confidence": conf, "_games": set(),
            "sort_key": (1 if both_popular else 0) + (1 if d["verdict"] == "observed_scarcity" else 0)})
    return out


def _binom_ps(rows) -> list[float]:
    from scipy.stats import binomtest
    return [binomtest(k, n, p0).pvalue if 0 < p0 < 1 else 1.0 for (k, n, p0, *_rest) in rows]


def finding_regional(G: Games, mode: str, market_members: dict[str, np.ndarray], cfg: dict, labels: dict,
                     fam: dict[str, str], qual_of) -> list[dict]:
    """Countries are compared within one store only: a TapTap top 10 against App Store charts would
    measure the store, not the country."""
    fdr = float(cfg.get("gap_fdr", 0.1))
    min_n = int(cfg.get("gap_min_games", 5))
    rows = []
    for m, mem in market_members.items():
        memset = set(mem.tolist())
        rest = [i for mm, me in market_members.items() if mm != m and mm.split(":")[0] == m.split(":")[0]
                for i in me.tolist() if i not in memset]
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
            rows.append((k, n, p0, m, t, kr, nr, [i for i in mem if t in G.items[i]]))
    if not rows:
        return []
    ps = _binom_ps(rows)
    def key(x):
        return x[3], x[4]
    q = family_bh(rows, ps, fam, key)
    out = []
    for (k, n, p0, m, t, kr, nr, having), qq, p, ok in zip(rows, q, ps, family_pass(rows, ps, q, fam, key, fdr, lambda x: x[0] / x[1] < x[2])):
        if not ok:
            continue
        ex = [G.ids[i] for i in having][:6]
        everywhere = [i for i in range(len(G.ids)) if t in G.items[i]]
        # the comparison is only as large as the smaller of "have it" and "do not have it"
        ql, conf = qual_of(f"market:{m}")(confirmed_part(G, everywhere, [t]), max(min(k, n - k), min(round(n * p0), n)), everywhere)
        r, lo, hi = katz_ratio(k, n, kr, nr)
        if lo is None or lo <= 1 <= hi:      # the binomial test takes the other markets' share as exact; the interval does not
            continue
        under = k / n < p0
        store, country = m.split(":", 1)
        out.append({
            "mode": mode, "scope": f"market:{m}", "gap_type": "regional_gap" if under else "regional_strength", "items": [t],
            "title": f"{labels.get(t, t)} in {country.upper()} ({store})",
            "explanation": (f"{k} of {n} charted games in this market have {labels.get(t, t)} ({pct(k / n)}), against "
                            f"{pct(p0)} of charted games in the other countries of the same store."
                            + (" It is under-represented here." if under else " It is over-represented here.")),
            "evidence": {"games": k, "market_games": n, "share": round(k / n, 4), "other_share": round(p0, 4),
                         "other_games": kr, "other_market_games": nr, "p_value": round(p, 6)},
            "risks": ["Chart composition differs by country for many reasons (localisation, publishers, regulation).",
                      "Under-representation can mean low local demand rather than an unserved market.",
                      "Traits are often unknown: absent traits are not proof of absence."],
            "n": n, "effect": None if r is None else round(r, 3), "ci_low": None if lo is None else round(lo, 3),
            "ci_high": None if hi is None else round(hi, 3), "q_value": None if qq is None else round(qq, 6), "comparable": ex,
            "quality": ql, "confidence": conf, "_games": {G.ids[i] for i in having}, "sort_key": round(abs(math.log(r or 1)), 4)})
    return out


def finding_recent(G: Games, mode: str, cfg: dict, labels: dict, tax_by: dict, fam: dict[str, str], qual) -> list[dict]:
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
        rows.append((k, n, p0, t, co[t], [i for i in rec if t in G.items[i]]))
    if not rows:
        return []
    ps = _binom_ps(rows)
    def key(x):
        return "", x[3]
    q = family_bh(rows, ps, fam, key)
    out = []
    for (k, n, p0, t, ko, having), qq, p, ok in zip(rows, q, ps, family_pass(rows, ps, q, fam, key, fdr, lambda x: x[0] / x[1] < x[2])):
        if not ok or k / n <= p0:
            continue
        ex = [G.ids[i] for i in having][:6]
        ql, conf = qual(confirmed_part(G, having, [t]), k, having)
        r, lo, hi = katz_ratio(k, n, ko, len(old))
        if lo is None or lo <= 1 <= hi:
            continue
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
            "ci_high": None if hi is None else round(hi, 3), "q_value": None if qq is None else round(qq, 6), "comparable": ex,
            "quality": ql, "confidence": conf, "_games": {G.ids[i] for i in having}, "sort_key": round(math.log(r or 1), 4)})
    return out


def group_findings(findings: list[dict], fams: dict[str, dict[str, str]], overlap: float) -> int:
    """Findings that say the same thing twice become one group with one primary finding.

    Same evidence mode, same type, same place (one market; "all", the App Store and its countries
    share the App Store evidence, so for demand they count as one place) and either the same trait families or nearly the same games.
    Returns the number of groups."""
    u = Union()
    place = []
    for i, f in enumerate(findings):
        u.find(i)
        fam = fams.get(f["mode"], {})
        sc = f["scope"] if f["scope"].startswith("market:") else "all"
        if f["gap_type"] == "high_demand_low_supply" and sc.startswith(f"market:{APPLE}:"):
            sc = "all"      # one country's App Store charts are part of the App Store evidence of "all"
        # a pair that crosses one family twice (open_world + open_world_sub) is about that family
        place.append(((f["mode"], f["gap_type"], sc, f.get("genre") if f["gap_type"] == "missing_in_related_genre" else None),
                      frozenset(fam.get(x, x) for x in f["items"])))
    by_place = defaultdict(list)
    for i, (p, _) in enumerate(place):
        by_place[p].append(i)
    for idx in by_place.values():
        for a, b in itertools.combinations(idx, 2):
            A, B = findings[a].get("_games") or set(), findings[b].get("_games") or set()
            if place[a][1] == place[b][1] or (A and B and len(A & B) / len(A | B) >= overlap):
                u.join(a, b)
    groups = defaultdict(list)
    for i in range(len(findings)):
        groups[u.find(i)].append(i)
    for idx in groups.values():
        # first: independently tested, then better evidence, then more games
        idx.sort(key=lambda i: (findings[i].get("q_value") is None and findings[i]["gap_type"] not in ("high_demand_low_supply", "rarely_combined"),
                                -LEVELS.index(findings[i]["confidence"]), findings[i]["scope"] != "all", len(findings[i]["items"]),
                                -(findings[i].get("n") or 0), i))
        top = findings[idx[0]]
        gkey = "|".join([top["gap_type"], top["scope"], *top["items"]])
        rel = [{"items": findings[i]["items"], "scope": findings[i]["scope"], "n": findings[i].get("n"), "effect": findings[i].get("effect")} for i in idx[1:]]
        for i in idx:
            findings[i].update(group_key=gkey, group_size=len(idx), is_primary=i == idx[0], related=rel if i == idx[0] else [])
    return len(groups)


def verification_queue(concepts: list[dict], slots: dict[int, list[dict]], findings: list[dict], verified: set[int], limit: int) -> list[dict]:
    """Games whose manual check helps most: influence x uncertainty. An ordering, not a probability.

    influence    0.6 x chart weight + 0.4 x min(1, finding groups / 3). Chart weight = sum of
                 1 / log2(1 + position) over the game's slots, as a percentile within each store
                 (stores are not mixed; a game in two stores takes the higher one).
    uncertainty  mean over the game's traits of 0 (store-stated or checked), 0.5 (two methods agree,
                 nobody checked) and 1 (one method only); 1 when nothing is known about the game."""
    by_store: dict[str, dict[int, float]] = defaultdict(dict)
    for cid, sl in slots.items():
        for x in sl:
            st = x["m"].split(":")[0]
            by_store[st][cid] = by_store[st].get(cid, 0) + 1 / math.log2(1 + int(x["r"]))
    weight: dict[int, tuple[float, str]] = {}
    for st, w in by_store.items():
        ref = np.sort(list(w.values()))
        for cid, x in w.items():
            weight[cid] = max(weight.get(cid, (0.0, "")), (float(pct_rank(ref, np.array([x]))[0]), st))
    groups: dict[int, set] = defaultdict(set)
    for f in findings:
        for cid in f.get("_games") or ():
            groups[cid].add((f["mode"] == "supported", f["group_key"]))
    rows = []
    for c in concepts:
        cid = int(c["concept_id"])
        if cid in verified:
            continue
        sure = set(c["items_confirmed"])
        half = sorted(set(c["items_supported"]) - sure)
        cand = sorted(c.get("candidates") or [])
        total = len(sure) + len(half) + len(cand)
        unc = 1.0 if not total else (0.5 * len(half) + len(cand)) / total
        ng = len({k for _, k in groups.get(cid, ())})
        cw, st = weight.get(cid, (0.0, ""))
        inf = 0.6 * cw + 0.4 * min(1.0, ng / 3)
        if inf <= 0 or unc <= 0:
            continue
        sl = slots.get(cid, [])
        why = []
        if sl:
            pos = [int(x["r"]) for x in sl if x["m"].startswith(st + ":")]
            why.append(f"On {len(pos)} {STORE_NAMES.get(st, st)} ranking list{'s' if len(pos) > 1 else ''}, best position #{min(pos)}")
        if ng:
            why.append(f"Part of {ng} finding{'s' if ng > 1 else ''}")
        if not total:
            why.append("Nothing is known about its gameplay yet")
        if cand:
            why.append(f"{len(cand)} trait{'s' if len(cand) > 1 else ''} suggested by one method only")
        if half:
            why.append(f"{len(half)} trait{'s' if len(half) > 1 else ''} in use without a store label or a check")
        rows.append({"app_id": int(c.get("review_app_id") or cid), "concept_id": cid, "priority": round(inf * unc, 4), "influence": round(inf, 4),
                     "uncertainty": round(unc, 4), "findings": ng, "chart_slots": len(sl), "unconfirmed": half, "candidates": cand, "reasons": why})
    rows.sort(key=lambda r: (-r["priority"], r["concept_id"]))
    return [{**r, "position": i + 1} for i, r in enumerate(rows[:limit])]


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
    by_app = {int(a): (int(c["concept_id"]), st) for c in concepts for st, p in (c.get("per_store") or {}).items() for a in p["apps"]}
    model = ctx.get("embedding_model")
    vecs = concept_vectors(store, model, by_app)
    texts_app = _texts(store, model)
    texts = defaultdict(str)
    for a, tx in texts_app.items():
        if a in by_app:
            texts[by_app[a][0]] += "\n" + tx
    history = ctx.get("history") or {}
    ranking_days = {k: int(d) for k, d in (history.get("ranking_days") or {}).items()}
    verified = {int(x) for x in ctx.get("verified_games") or []}
    overlap = float(cfg.get("gap_group_overlap", 0.6))
    components = {
        "chart_representation": {"available": True, "note": "Per store. Not available for Google Play, which publishes no ranking we can use"},
        "rank_strength": {"available": True, "note": "Per store, as above"},
        "rating_volume": {"available": True, "note": "Percentile of cumulative rating counts within each store and storefront"},
        "cross_country": {"available": True, "note": "App Store countries only"},
        "persistence": {"available": history.get("chart_days", 0) >= int(cfg.get("mech_sustained_min_days", 14)),
                        "reason": f"{history.get('chart_days', 0)} of {int(cfg.get('mech_sustained_min_days', 14))} collected chart days"},
        "ranking_improvement": {"available": False,
                                "reason": f"{history.get('chart_days', 0)} of {int(cfg.get('gap_rank_change_min_days', 7))} collected chart days"},
        "rating_growth": {"available": False,
                          "reason": f"{sum((history.get('rating_repeat_games') or {}).values())} games have two rating counts at least 7 days apart"},
        "review_growth": {"available": False, "reason": "No review data collected"},
        "external": {"available": False,
                     "reason": f"{ctx.get('external_linked', 0)} of {ctx.get('external_total', 0)} external metrics are linked to games; "
                               f"{len(ctx.get('external') or [])} are linked to a genre (context only, never in an index)"},
        "growing_demand": {"available": False, "reason": f"Needs {int(cfg.get('mech_growth_min_days', 28))} collected days"},
        "player_needs": {"available": history.get("review_count", 0) > 0, "reason": "No review source enabled (terms decision pending)"},
    }
    # persistence/growth are never computed from the 2-day history; they become available in 3C.6
    components["persistence"]["available"] = False
    stats: dict = {"games": len(concepts), "with_embeddings": len(vecs.get("all", {})), "with_text": len(texts), "components": components,
                   "history": history, "modes": {}}
    segs_by_mode: dict[str, list[dict]] = {}
    cov: dict = {}
    all_findings: list[dict] = []
    fams: dict[str, dict[str, str]] = {}
    for mode in MODES:
        G = Games(concepts, slots, mode, today)
        n = len(G.ids)
        if not n:
            stats["modes"][mode] = {"games": 0}
            continue
        fam = fams[mode] = trait_families(G, same_tag, overlap)
        markets = {x["m"] for sl in G.slots for x in sl}
        scopes = ["all", *(f"market:{m}" for m in sorted(markets)), *(f"store:{st}" for st in sorted({s for ss in G.stores for s in ss}))]
        total_by_scope = Counter({"all": len(concepts)})
        for c in concepts:
            total_by_scope.update(f"store:{st}" for st in c.get("stores") or [])
            total_by_scope.update({f"market:{x['m']}" for x in slots.get(int(c["concept_id"]), [])})
        segs, views, market_members = [], {}, {}
        for scope in scopes:
            v = View(G, scope, ranking_days, vecs)
            mem = v.members()
            if scope != "all" and len(mem) < 30:
                continue
            views[scope] = v
            if v.market:
                market_members[v.market] = mem
            cov[(mode, scope)] = len(mem) / max(total_by_scope[scope], 1)
            ss = build_segments(v, cfg, same_tag)
            for s in ss:
                s["mode"] = mode
                s["_cids"] = {G.ids[i] for i in s["_sel"]}
                # the sample of a demand statement is the games that carry evidence, not every game counted
                usable = s["n_games"] if s["demand_index"] is None else min(s["n_games"], max(s["rank_games"] or 0, s["rating_n"]))
                s["quality"], s["confidence"] = quality(s["confirmed_share"], len(s["_cids"] & verified), usable, v.days, cov[(mode, scope)],
                                                        cfg, bool(s.get("single_game_driven")))
                s["quadrant"] = quadrant(s)
            segs += ss

        def qual_of(scope, mode=mode, G=G, views=views):
            return lambda confirmed, size, idx: quality(confirmed, len({G.ids[i] for i in idx} & verified), int(size), views[scope].days,
                                                        cov[(mode, scope)], cfg)
        # related demand: mean demand of a pair's / genre_trait's single traits
        td = {(s["scope"], s["items"][0]): s.get("demand_index") for s in segs if s["seg_type"] == "trait"}
        for s in segs:
            if s["seg_type"] in ("pair", "genre_trait"):
                parts = [td.get((s["scope"], x)) for x in (s["items"] if s["seg_type"] == "pair" else s["items"][1:])]
                parts = [p for p in parts if p is not None]
                s["related_demand"] = round(float(np.mean(parts)), 4) if parts else None
        segs_by_mode[mode] = segs
        f = finding_related_genre(G, segs, mode, cfg, labels, fam, qual_of("all"))
        f += finding_rare_pairs(G, mode, segs, ctx, labels, tax_by, texts, cfg, qual_of("all"))
        f += finding_regional(G, mode, market_members, cfg, labels, fam, qual_of)
        f += finding_recent(G, mode, cfg, labels, tax_by, fam, qual_of("all"))
        all_findings += f
        stats["modes"][mode] = {"games": n, "scopes": len(views), "segments": len(segs),
                                "with_demand_index": sum(s.get("demand_index") is not None for s in segs),
                                "coverage_all": round(cov[(mode, "all")], 4)}
    all_findings += finding_hdls(segs_by_mode, cfg, ctx, labels, cov)
    stats["finding_groups"] = group_findings(all_findings, fams, overlap)
    for mode in MODES:
        m = stats["modes"].setdefault(mode, {})
        m["findings"] = dict(Counter(f["gap_type"] for f in all_findings if f["mode"] == mode))
        m["finding_groups"] = dict(Counter(f["gap_type"] for f in all_findings if f["mode"] == mode and f["is_primary"]))
        m["confidence"] = dict(Counter(s["confidence"] for s in segs_by_mode.get(mode, [])))
        m["demand_status"] = dict(Counter(s["demand_status"] for s in segs_by_mode.get(mode, [])))

    # store
    rows = [{"demand_components": {}, "competition_components": {}, **{k: v for k, v in s.items() if not k.startswith("_")}}
            for ss in segs_by_mode.values() for s in ss]
    run_id = store.rpc("gap_store_results", {"method_version": METHOD_VERSION,
                                             "params": {k: v for k, v in cfg.items() if k.startswith(("gap_", "mech_"))}})
    for i in range(0, len(rows), 500):
        store.rpc("gap_store_results", {"run_id": run_id, "segments": rows[i:i + 500]})
    found = [{k: v for k, v in f.items() if not k.startswith("_")} for f in all_findings]
    for i in range(0, len(found), 300):
        store.rpc("gap_store_results", {"run_id": run_id, "findings": found[i:i + 300]})
    # checked in the database, from the raw tables, before the run becomes visible (stats still empty)
    stats["integrity"] = store.rpc("gap_integrity", {"run_id": run_id}) or {}
    broken = {k: v for k, v in stats["integrity"].items() if k != "segments" and v}
    if broken:
        raise RuntimeError(f"gap run {run_id} not published, integrity checks failed: {broken}")
    stats["queue"] = store.rpc("gap_store_queue", {"rows": verification_queue(concepts, slots, all_findings, verified,
                                                                              int(cfg.get("gap_queue_size", 200)))})
    stats["feasibility_rows"] = store.rpc("gap_apply_feasibility", {"run_id": run_id})
    stats["segments"] = len(rows)
    stats["findings"] = len(all_findings)
    stats["duration_s"] = round(time.time() - t0, 1)
    store.rpc("gap_store_results", {"run_id": run_id, "stats": stats})
    return {"run_id": run_id, **stats}
