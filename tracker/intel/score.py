"""Opportunity scoring (Phase 3C.4). Runs after the gap job; the dashboard only reads results.

An opportunity is a trait, theme, store genre, genre + trait, or pair of traits inside one scope
(all games, one store, one storefront). Seven components of 0-100 with the versioned weights of
score_configs. docs/OPPORTUNITY_SCORING.md has every formula; the rules that matter most:

  * A component that cannot be measured is None with a reason. Its weight is never given to others:
      contribution = sum(score x weight / 100)     coverage = sum(weights available)
      full score lies in [contribution, contribution + 100 - coverage]   (missing-data bounds)
      provisional = 100 x contribution / coverage  (available evidence only, shown apart)
  * Evidence belongs to a scope (gaps.View): no store ever reads another store's rankings or ratings.
  * Demand reads the opportunity's own games; comparable performance reads only games that are NOT
    in it. The two can therefore not count the same game twice.
  * Few games: scores are pulled towards 50 by n / (n + shrink_games). Little known about a market:
    a "low competition" score is pulled down further, "high competition" is not.
  * Games known only from the App Store genre lists are left out until every genre was read once.
  * A score describes evidence. It is not a probability of success.
"""
from __future__ import annotations

import hashlib
import itertools
import json
import logging
import math
import time
from collections import Counter, defaultdict

import numpy as np

from . import bayes, gaps, trends
from .gaps import APPLE, LEVELS, STORE_NAMES, Games, Union, View, pct_rank

log = logging.getLogger(__name__)
ALGORITHM = "score2"         # score1 + momentum from the trend test (Phase 3C.6); every other component is unchanged
COMPONENTS = ("demand", "competition", "momentum", "needs", "comparable", "novelty", "feasibility")
NAMES = {"demand": "Market demand", "competition": "Low competition", "momentum": "Trend momentum", "needs": "Unmet player needs",
         "comparable": "Comparable games", "novelty": "Novelty", "feasibility": "Indie feasibility"}
STATUSES = ("insufficient_data", "early_signal", "provisional_opportunity", "research_candidate", "prototype_candidate")
DEMAND_GROUPS = {"presence": ("rep_ratio", "countries"), "strength": ("top10",), "audience": ("rating_pct",), "growth": ("rating_growth",)}
FACTORS = ("networking", "backend", "art", "animation", "content", "liveops", "technical")
MIN_GAMES = 5


# --- small pieces ---------------------------------------------------------------------------------

def shrink(score: float, n: float, k: float) -> float:
    """Pull a 0-100 score towards the neutral 50 when it rests on few games."""
    return 50 + (score - 50) * n / (n + k) if n > 0 else 50.0


def combine(scores: dict[str, float | None], weights: dict[str, float]) -> dict:
    """Weighted evidence. Missing components stay missing; their weight is reported, not redistributed."""
    have = {k: float(scores[k]) for k in COMPONENTS if scores.get(k) is not None}
    contribution = sum(v * float(weights[k]) / 100 for k, v in have.items())
    coverage = sum(float(weights[k]) for k in have)
    return {"contribution": round(contribution, 2), "coverage": round(coverage, 2), "full_low": round(contribution, 2),
            "full_high": round(contribution + 100 - coverage, 2),
            "provisional": round(100 * contribution / coverage, 1) if coverage else None,
            "missing": [k for k in COMPONENTS if k not in have]}


def band_of(coverage: float, cuts: list[float]) -> str | None:
    """Opportunities are ranked only against others of the same evidence-coverage band."""
    cuts = sorted(cuts, reverse=True)
    for i, c in enumerate(cuts):
        if coverage >= c:
            return f"{c:g}-100" if i == 0 else f"{c:g}-{cuts[i - 1]:g}"
    return None


def level_ok(level: str | None, need: str) -> bool:
    return LEVELS.index(level or "none") >= LEVELS.index(need)


def feasibility(items: list[str], factors: dict[str, dict], profile: dict, themes: frozenset[str] = frozenset()) -> tuple[float | None, dict]:
    """Heaviest value of each factor over the traits, eased by the developer profile, weighted."""
    traits = [x for x in items if not x.startswith("genre_") and x not in themes]
    known = [t for t in traits if t in factors]
    if not traits or len(known) < len(traits):
        what = "A genre or theme alone says nothing about effort" if not traits else "No effort factors for " + ", ".join(sorted(set(traits) - set(known)))
        return None, {"reason": what + "."}
    exp = set(profile.get("experience") or [])
    f = {}
    for k in FACTORS:
        vals = [max(0, int(factors[t].get(k) or 0) - (1 if k == "technical" and t in exp else 0)) for t in known]
        f[k] = max(vals)
        if k in ("art", "animation") and profile.get("asset_reuse"):
            f[k] = max(0, f[k] - 1)
    w = {k: float((profile.get("feasibility_weights") or {}).get(k, 1)) for k in FACTORS}
    score = 100 * (1 - sum(w[k] * f[k] for k in FACTORS) / (3 * sum(w.values()) or 1))
    total = sum(f.values())
    scope = "S" if total <= 5 else "M" if total <= 9 else "L" if total <= 14 else "XL"
    team = {"S": "1 person", "M": "1-3 people", "L": "3-8 people", "XL": "10+ people"}[scope]
    # read off the same factors, shown but not scored again
    derived = {"prototype_difficulty": max(f["technical"], f["networking"]), "maintenance": max(f["liveops"], f["backend"], f["networking"]),
               "content_burden": f["content"]}
    return round(score, 1), {"factors": f, "derived": derived, "scope": scope, "team": team}


# --- momentum -------------------------------------------------------------------------------------

def ewma(y: np.ndarray, span: int) -> np.ndarray:
    a = 2 / (span + 1)
    out = np.empty(len(y))
    out[0] = y[0]
    for i in range(1, len(y)):
        out[i] = a * y[i] + (1 - a) * out[i - 1]
    return out


def momentum_v1(member: np.ndarray, cohort: np.ndarray, days: list, p: dict) -> tuple[float | None, dict]:
    """Change of the group's share of chart slots, as in score1. Kept only to compare it with trends.momentum.

    member, cohort: slots per collected day of the group and of all games with known traits, over one
    fixed panel of general charts. Shares are used, and today's classification is applied to every
    day, so more collection or more classification does not look like growth. Genre lists are not charts
    and never enter.  t_h = (EWMA now - EWMA h days ago) / (robust daily noise x sqrt(h));
    score = 50 + 50 tanh(mean t / 2)."""
    need, span = int(p["momentum_min_days"]), int(p["momentum_span"])
    n = len(days)
    if n < need:
        return None, {"reason": f"{n} of {need} collected chart days.", "days": n, "days_needed": need}
    length = (days[-1] - days[0]).days + 1
    if n / length < p["momentum_min_coverage"]:
        return None, {"reason": f"Only {n} of {length} calendar days were collected.", "days": n, "days_needed": need}
    if member.sum() < 2 * n:
        return None, {"reason": "Too few chart positions over time.", "days": n, "days_needed": need}
    share = (member + 0.5) / (cohort + 1)
    y = np.log(share)
    e = ewma(y, span)
    d = np.diff(y)
    noise = max(1.4826 * float(np.median(np.abs(d - np.median(d)))), 0.02)
    at = {x: i for i, x in enumerate(days)}
    import datetime as dt
    ch, ts = {}, []
    for h in p["momentum_horizons"]:
        # the day h days ago, or up to one day earlier when that one was not collected
        i = next((at[x] for x in (days[-1] - dt.timedelta(days=h), days[-1] - dt.timedelta(days=h + 1)) if x in at), None)
        if i is None or i < min(3, n - 1):          # the average needs a few days to settle
            ch[str(h)] = None
            continue
        delta = float(e[-1] - e[i])
        ch[str(h)] = round(math.exp(delta) - 1, 4)
        ts.append(delta / (noise * math.sqrt(h)))
    if not ts:
        return None, {"reason": "No earlier day to compare with.", "days": n, "days_needed": need}
    vel = float(np.polyfit(range(7), e[-7:], 1)[0])
    prev = float(np.polyfit(range(7), e[-14:-7], 1)[0]) if n >= 14 else None
    return round(50 + 50 * math.tanh(float(np.mean(ts)) / 2), 1), {
        "changes": ch, "velocity": round(vel, 5), "acceleration": None if prev is None else round(vel - prev, 5),
        "noise": round(noise, 4), "days": n, "days_needed": need, "share_now": round(float(share[-1]), 5)}


def trend_notes(tl: dict, items: list[str]) -> dict:
    """What the last trend run says about the same traits. Notes only: they change no score."""
    run, seg = tl.get("run") or {}, (tl.get("segments") or {}).get(trends.seg_key("all", items))
    need = int((((tl.get("config") or {}).get("params") or {}).get("gates") or {}).get("lifecycle", 28))
    if not seg or int(run.get("days") or 0) < need:
        return {"warnings": ["insufficient_history"], "days": run.get("days"), "days_needed": need, "stage": None}
    w = [k for k, on in (("accelerating", seg["stage"] == "accelerating"), ("declining", seg["trend"] == "down"), ("saturation", "saturation" in seg["warnings"]),
                         ("single_game", "single_game" in seg["warnings"]), ("single_publisher", "single_publisher" in seg["warnings"]), ("collection_change", "collection_change" in seg["warnings"])) if on]
    ms = {m: x for m, x in (seg.get("markets") or {}).items() if m.startswith("market:")}
    up = [x["share"] for x in ms.values() if x["trend"] == "up"]
    if up and any(x["trend"] != "up" and x["share"] <= max(up) / 2 for x in ms.values()):
        w.append("regional")
    return {"warnings": w, "days": run.get("days"), "days_needed": need, "stage": seg["stage"], "trend": seg["trend"], "quality": seg["quality"]}


# --- one scope ------------------------------------------------------------------------------------

class Scorer:
    def __init__(self, v: View, segs: list[dict], ctx: dict, p: dict, tax: dict[str, dict], coverage: float, verified: set[int],
                 growth: dict[int, dict], markets: dict[str, "Scorer"]):
        self.v, self.G, self.segs, self.ctx, self.p, self.tax = v, v.G, segs, ctx, p, tax
        self.coverage, self.verified, self.markets = coverage, verified, markets
        self.cfg = ctx.get("config") or {}
        self.members = v.members()
        n = len(self.G.ids)
        self.k = float(p["shrink_games"])
        support = set(p["support_traits"])
        self.keys = sorted({t for s in self.G.items for t in s})
        self.ti = {t: j for j, t in enumerate(self.keys)}
        self.T = np.zeros((n, len(self.keys)), dtype=bool)
        for i, its in enumerate(self.G.items):
            for t in its:
                self.T[i, self.ti[t]] = True
        dim = [tax.get(t, {}).get("dimension") for t in self.keys]
        self.dims = {"mechanics": np.array([d in ("mechanic", "subgenre") and t not in support for t, d in zip(self.keys, dim)], dtype=bool),
                     "loop": np.array([d == "core_loop" for d in dim], dtype=bool), "theme": np.array([d == "setting" for d in dim], dtype=bool)}
        size = next((len(x) for x in v.vecs.values()), 1)
        self.X = np.zeros((n, size))
        self.has_x = np.zeros(n, dtype=bool)
        for i, cid in enumerate(self.G.ids):
            if cid in v.vecs:
                self.X[i], self.has_x[i] = v.vecs[cid], True
        self.inside = np.zeros(n, dtype=bool)
        self.inside[self.members] = True
        self.genre = np.array([g or "" for g in v.genre], dtype=object)
        self.growth = np.array([np.nan if (g := (growth.get(c) or {}).get(v.ev)) is None else float(g) for c in self.G.ids])
        base = v.slots[self.members]
        self.avg_slots = float(np.nanmean(base)) if np.isfinite(base).any() else 0.0
        self._performance()
        self._references()
        self._trait_profiles()

    # what one game achieves in this scope's own store: chart slots and rating count, as percentiles
    def _performance(self):
        v, m = self.v, self.members
        perf = np.full(len(self.G.ids), np.nan)
        if v.has_ranking:
            ok = m[~np.isnan(v.slots[m])]
            pos = pct_rank(np.sort(v.slots[ok]), v.slots[ok])
            r = v.rating[ok]
            perf[ok] = np.where(np.isnan(r), pos, (pos + np.nan_to_num(r)) / 2)
        else:
            perf[m] = v.rating[m]
        # publisher size: compared with games of publishers of a similar size (tracked games)
        count = Counter(v.dev[i] for i in m if v.dev[i])
        size = np.array([0 if not d else count[d] for d in v.dev])
        self.large = size >= int(self.p["large_publisher_games"])
        band = np.where(size >= int(self.p["large_publisher_games"]), 2, np.where(size >= 2, 1, 0))
        self.perf = perf.copy()
        for b in range(3):
            idx = m[(band[m] == b) & ~np.isnan(perf[m])]
            if len(idx) >= 20:
                self.perf[idx] = pct_rank(np.sort(perf[idx]), perf[idx])

    def _supply(self, s: dict) -> dict[str, float | None]:
        v, sel = self.v, s["_sel"]
        n, devs = len(sel), [v.dev[i] for i in sel if v.dev[i]]
        known = len(devs)
        hhi = s["hhi"]
        out: dict[str, float | None] = {"games": n, "developers": s["developers"], "similarity": s["density"],
                                        "release_rate": s["rel_365"] / s["rel_known"] if s["rel_known"] >= MIN_GAMES else None,
                                        # HHI cannot be below 1/n, so small groups look concentrated: corrected
                                        "hhi": (hhi - 1 / known) / (1 - 1 / known) if hhi is not None and known >= MIN_GAMES else None,
                                        "large_publishers": float(self.large[sel].mean()), "top3_slots": None}
        if v.has_ranking:
            by = Counter()
            for i in sel:
                if v.dev[i] and v.slots[i] > 0:
                    by[v.dev[i]] += v.slots[i]
            if sum(by.values()) >= 5:
                out["top3_slots"] = sum(x for _, x in by.most_common(3)) / sum(by.values())
        return out

    def _raw(self, rows: np.ndarray, min_n: int) -> dict[str, np.ndarray]:
        raw = gaps.raw_demand(rows, self.v, self.avg_slots, min_n)
        g = self.growth[np.atleast_2d(rows)]
        ok = ~np.isnan(g)
        k = ok.sum(axis=1)
        raw["rating_growth"] = np.where(k >= max(min_n, 1), np.where(ok, g, 0).sum(axis=1) / np.maximum(k, 1), np.nan)
        return raw

    def _references(self):
        """Percentiles are taken among groups of the same type and scope with enough games."""
        self.ref: dict[str, dict[str, np.ndarray]] = {}
        for st in {s["seg_type"] for s in self.segs}:
            group = [s for s in self.segs if s["seg_type"] == st and s["n_games"] >= MIN_GAMES]
            raws = [self._raw(s["_sel"], MIN_GAMES) for s in group]
            sup = [self._supply(s) for s in group]
            r = {k: np.sort([x[k][0] for x in raws if not np.isnan(x[k][0])]) for g in DEMAND_GROUPS.values() for k in g}
            for k in ("games", "developers", "similarity", "release_rate", "hhi", "large_publishers", "top3_slots"):
                r["s_" + k] = np.sort([x[k] for x in sup if x[k] is not None])
            r["distance"] = np.sort([d for s in group if (d := self._distance(s["_sel"])) is not None])
            self.ref[st] = r

    def _trait_profiles(self):
        """Which traits and genres go together: shares per genre, PPMI context of each trait."""
        M = self.T[self.members].astype(float)
        n = max(len(M), 1)
        c = M.T @ M
        f = np.maximum(M.sum(axis=0), 1e-9)
        with np.errstate(divide="ignore", invalid="ignore"):
            pm = np.log(np.maximum(c * n, 1e-9) / np.outer(f, f))
        np.fill_diagonal(pm, 0)
        self.count = M.sum(axis=0)
        self.co = c
        self.ppmi = np.maximum(pm, 0)
        big = np.flatnonzero(self.count >= 10)
        P = self.ppmi / np.maximum(np.linalg.norm(self.ppmi, axis=1, keepdims=True), 1e-9)
        self.ctx_sim = P @ P.T
        iu = np.triu_indices(len(big), 1)
        self.ctx_ref = np.sort(self.ctx_sim[np.ix_(big, big)][iu]) if len(big) > 2 else np.array([])
        g = self.genre[self.members]
        self.gn = {x: int((g == x).sum()) for x in set(g) if x}
        self.gshare = {x: M[g == x].mean(axis=0) for x in self.gn}

    # --- components: each returns (score or None, detail with inputs or a reason) ---

    def demand(self, s: dict) -> tuple[float | None, dict]:
        v = self.v
        if s["n_games"] < MIN_GAMES:
            return None, {"reason": f"{s['n_games']} observed games; at least {MIN_GAMES} are needed."}
        if not v.has_ranking:
            return None, {"reason": f"{STORE_NAMES.get(v.ev, v.ev)} has no ranking we can use. Another store's rankings are never used instead."}
        ref = self.ref[s["seg_type"]]
        raw = self._raw(s["_sel"], MIN_GAMES)
        keys = [k for g in DEMAND_GROUPS.values() for k in g if not np.isnan(raw[k][0]) and len(ref[k]) >= 3]

        def score(r: dict[str, np.ndarray]) -> np.ndarray:
            parts = []
            for g in DEMAND_GROUPS.values():
                ps = [np.where(np.isnan(r[k]), np.nan, pct_rank(ref[k], np.nan_to_num(r[k]))) for k in g if k in keys]
                if ps:
                    P = np.stack(ps)
                    c = (~np.isnan(P)).sum(axis=0)
                    parts.append(np.where(c > 0, np.nansum(P, axis=0) / np.maximum(c, 1), np.nan))
            Q = np.stack(parts)
            c = (~np.isnan(Q)).sum(axis=0)
            return np.where(c > 0, 100 * np.nansum(Q, axis=0) / np.maximum(c, 1), np.nan)

        groups = [g for g, ks in DEMAND_GROUPS.items() if any(k in keys for k in ks)]
        if len(groups) < 2 or not {"presence", "strength"} & set(groups):
            return None, {"reason": "Fewer than two independent demand signals have enough games."}
        n = min(s["n_games"], max(s["rank_games"] or 0, s["rating_n"]))
        x = shrink(float(score(raw)[0]), n, self.k)
        rng = np.random.default_rng(7)
        sel = s["_sel"]
        b = score(self._raw(sel[rng.integers(0, len(sel), size=(int(self.p["bootstrap"]), len(sel)))], 1))
        b = b[~np.isnan(b)]
        low, high = (shrink(float(np.percentile(b, q)), n, self.k) for q in (5, 95)) if len(b) else (x, x)
        s["_low"], s["_high"] = round(low, 1), round(high, 1)
        miss = [g for g in DEMAND_GROUPS if g not in groups]
        return round(x, 1), {"signals": {k: {"value": round(float(raw[k][0]), 4), "percentile": round(float(pct_rank(ref[k], raw[k])[0]), 3)} for k in keys},
                             "groups": groups, "not_available": miss, "games_with_evidence": n, "observed": "Chart positions and rating counts",
                             "inferred": "Demand is inferred from them; downloads and revenue are unknown"}

    def competition(self, s: dict) -> tuple[float | None, dict]:
        if s["n_games"] < MIN_GAMES:
            return None, {"reason": f"{s['n_games']} observed games. Few observed games is missing data, not proof of low competition."}
        ref, x = self.ref[s["seg_type"]], self._supply(s)
        ps = {k: float(pct_rank(ref["s_" + k], np.array([val]))[0]) for k, val in x.items() if val is not None and len(ref["s_" + k]) >= 3}

        def mean(*ks):
            got = [ps[k] for k in ks if k in ps]
            return float(np.mean(got)) if got else None
        groups = {"crowding": mean("games", "developers"), "new_releases": mean("release_rate"), "similarity": mean("similarity"),
                  "dominance": mean("hhi", "large_publishers", "top3_slots")}
        have = {k: g for k, g in groups.items() if g is not None}
        if len(have) < int(self.p["competition_min_groups"]) or "crowding" not in have:
            return None, {"reason": "Too few supply facts are known."}
        raw = 100 * (1 - float(np.mean(list(have.values()))))
        score = shrink(raw, s["n_games"], self.k)
        if score > 50:                 # unknown games can only make a market more crowded than it looks
            score = 50 + (score - 50) * self.coverage
        return round(score, 1), {"groups": {k: round(100 * g, 1) for k, g in have.items()}, "facts": {k: None if a is None else round(float(a), 4) for k, a in x.items()},
                                 "raw": round(raw, 1), "market_known": round(self.coverage, 3), "releases_90": s["rel_90"], "releases_365": s["rel_365"],
                                 "release_dates_known": s["rel_known"]}

    def _centroid(self, s: dict) -> np.ndarray | None:
        idx = [i for i in s["_sel"] if self.has_x[i]]
        if len(idx) >= 3:
            c = self.X[idx].mean(axis=0)
        else:                          # hardly any game has both: halfway between its ingredients
            parts = []
            for it in s["items"]:
                w = (self.genre == it) if it.startswith("genre_") else self.T[:, self.ti[it]] if it in self.ti else np.zeros(len(self.X), dtype=bool)
                j = np.flatnonzero(w & self.has_x & self.inside)
                if len(j) < 3:
                    return None
                m = self.X[j].mean(axis=0)
                parts.append(m / (np.linalg.norm(m) or 1))
            c = np.mean(parts, axis=0)
        return c / (np.linalg.norm(c) or 1)

    def comparable(self, s: dict, labels: dict) -> tuple[float | None, dict]:
        """Performance of the most similar games that are not part of the opportunity."""
        v, p = self.v, self.p
        out = self.inside.copy()
        out[s["_sel"]] = False
        cand = np.flatnonzero(out & self.has_x & ~np.isnan(self.perf))
        c = self._centroid(s)
        need = int(p["comparable_min"])
        if c is None or len(cand) < need:
            return None, {"reason": "Too few described games to compare with."}
        prof = self.T[s["_sel"]].mean(axis=0) >= 0.5 if s["n_games"] >= 3 else np.zeros(len(self.keys), dtype=bool)
        for it in s["items"]:
            if it in self.ti:
                prof[self.ti[it]] = True
        gc = Counter(self.genre[i] for i in s["_sel"] if self.genre[i])
        genre = next((x for x in s["items"] if x.startswith("genre_")), None) or (gc.most_common(1)[0][0] if gc else None)
        text = np.clip(self.X[cand] @ c, 0, 1)
        w = p["similarity"]
        tot, num = np.full(len(cand), float(w["text"])), w["text"] * text
        for d, mask in self.dims.items():
            a = prof & mask
            if a.any():                # a dimension the opportunity says nothing about is left out of the similarity
                B = self.T[cand] & mask
                num = num + w[d] * (B & a).sum(axis=1) / np.maximum((B | a).sum(axis=1), 1)
                tot = tot + w[d]
        if genre:
            num, tot = num + w["genre"] * (self.genre[cand] == genre), tot + w["genre"]
        sim = num / tot
        ids = np.array([self.G.ids[i] for i in cand])
        picked, per = [], Counter()
        for j in np.lexsort((ids, -sim)):
            if sim[j] < p["comparable_min_similarity"] or len(picked) >= int(p["comparable_max"]):
                break
            i = cand[j]
            if v.dev[i] and per[v.dev[i]] >= int(p["comparable_per_developer"]):
                continue               # one publisher or franchise cannot fill the list
            per[v.dev[i]] += 1
            shared = [labels.get(self.keys[t], self.keys[t]) for t in np.flatnonzero(self.T[i] & prof)]
            picked.append({"game": int(ids[j]), "similarity": round(float(sim[j]), 3), "text": round(float(text[j]), 3), "shared": shared[:4],
                           "same_genre": bool(genre and self.genre[i] == genre), "performance": round(100 * float(self.perf[i]), 1),
                           "best_position": int(v.best[i]) if np.isfinite(v.best[i]) else None, "large_publisher": bool(self.large[i])})
        s["_comparables"] = [x["game"] for x in picked]
        if len(picked) < need:
            return None, {"reason": f"Only {len(picked)} similar games outside this group; {need} are needed.", "games": picked}
        med = float(np.median([x["performance"] for x in picked]))
        return round(shrink(med, len(picked), 5), 1), {"games": picked, "median": round(med, 1),
                                                       "basis": "chart positions and rating counts" if v.has_ranking else "rating counts only"}

    def _distance(self, sel: np.ndarray) -> float | None:
        idx = [i for i in sel if self.has_x[i]]
        out = self.inside & self.has_x
        out[sel] = False
        if len(idx) < 3 or out.sum() < 10:
            return None
        return float(1 - (self.X[idx] @ self.X[out].T).max(axis=1).mean())

    def compatibility(self, s: dict) -> tuple[float | None, dict]:
        """Do the ingredients belong together? Judged apart from how rare the mix is."""
        a, b = s["items"][0], s["items"][-1]
        if s["seg_type"] == "genre_trait":
            if a not in self.gshare or b not in self.ti:
                return None, {}
            j = self.ti[b]
            names = [g for g, n in self.gn.items() if n >= 20 and g != a]
            if len(names) < 3:
                return None, {}
            me = np.delete(self.gshare[a], j)
            sims = sorted(((float(me @ np.delete(self.gshare[g], j) / ((np.linalg.norm(me) * np.linalg.norm(np.delete(self.gshare[g], j))) or 1)), g) for g in names),
                          reverse=True)[:3]
            near = {g: float(self.gshare[g][j]) for _, g in sims}
            overall = self.count[j] / max(len(self.members), 1)
            return float(min(1.0, np.mean(list(near.values())) / overall)) if overall > 0 else None, {"similar_genres": {g: round(x, 3) for g, x in near.items()},
                                                                                                    "share_overall": round(float(overall), 3)}
        if a not in self.ti or b not in self.ti or len(self.ctx_ref) < 10:
            return None, {}
        i, j = self.ti[a], self.ti[b]
        if min(self.count[i], self.count[j]) < 10:
            return None, {}
        # without each other: does what usually comes with one also come with the other?
        A, B = np.delete(self.ppmi[i], [i, j]), np.delete(self.ppmi[j], [i, j])
        sim = float(A @ B / ((np.linalg.norm(A) * np.linalg.norm(B)) or 1))
        both = [self.keys[t] for t in np.argsort(-np.minimum(self.ppmi[i], self.ppmi[j])) if t not in (i, j) and min(self.ppmi[i][t], self.ppmi[j][t]) > 0.2]
        # nothing in common is no fit at all, whatever the rank of zero is
        return float(pct_rank(self.ctx_ref, np.array([sim]))[0]) if sim > 0 else 0.0, {"often_with_both": both[:3]}

    def expected(self, s: dict) -> tuple[float, float] | None:
        """(observed, expected) games if the ingredients met by chance within each genre."""
        a, b = s["items"][0], s["items"][-1]
        if b not in self.ti:
            return None
        if s["seg_type"] == "genre_trait":
            rest = len(self.members) - self.gn.get(a, 0)
            other = self.count[self.ti[b]] - self.gn.get(a, 0) * self.gshare.get(a, np.zeros(len(self.keys)))[self.ti[b]]
            return float(s["n_games"]), float(self.gn.get(a, 0) * other / rest) if rest > 0 else 0.0
        if a not in self.ti:
            return None
        return float(s["n_games"]), float(sum(n * self.gshare[g][self.ti[a]] * self.gshare[g][self.ti[b]] for g, n in self.gn.items()))

    def novelty(self, s: dict) -> tuple[float | None, dict]:
        p, v = self.p, self.v
        if s.get("verdict") in ("classification_gap", "store_coverage", "taxonomy"):
            return None, {"reason": "The mix looks rare because of gaps in our data, not because it is new."}
        if s["seg_type"] in ("pair", "genre_trait"):
            oe = self.expected(s)
            if oe is None or oe[1] < p["novelty_min_expected"]:
                return None, {"reason": "The ingredients are too rare to tell whether the mix is unusual."}
            comp, why = self.compatibility(s)
            if comp is None:
                return None, {"reason": "Whether the ingredients fit together cannot be judged yet."}
            rarity = 1 - min(1.0, (oe[0] + 1) / (oe[1] + 1))
            d = self._distance(s["_sel"])
            ref = self.ref.get(s["seg_type"], {}).get("distance", np.array([]))
            dist = float(pct_rank(ref, np.array([d]))[0]) if d is not None and len(ref) >= 3 else None
            parts = [rarity] if dist is None else [rarity, dist]
            # below the minimum the mix gets no credit for being rare; above it the credit grows with the fit
            gate = 0.0 if comp < p["novelty_min_compatibility"] else comp
            return round(100 * float(np.mean(parts)) * gate, 1), {
                "observed": oe[0], "expected": round(oe[1], 1), "rarity": round(100 * rarity, 1), "text_distance": None if dist is None else round(100 * dist, 1),
                "compatibility": round(100 * comp, 1), "compatible": comp >= p["novelty_min_compatibility"], **why}
        if v.market and s["seg_type"] == "trait":
            store = v.market.split(":")[0]
            t = s["items"][0]
            here = set(self.members.tolist())
            rest = sorted({int(i) for m, o in self.markets.items() if m != v.market and m.split(":")[0] == store for i in o.members} - here)
            if len(rest) < 30:
                return None, {"reason": "No other country of this store to compare with."}
            share = sum(t in self.G.items[i] for i in rest) / len(rest)
            exp = share * len(here)
            if exp < p["novelty_min_expected"]:
                return None, {"reason": "Too rare in other countries to compare."}
            rarity = 1 - min(1.0, (s["n_games"] + 1) / (exp + 1))
            return round(100 * rarity, 1), {"observed": s["n_games"], "expected": round(exp, 1), "rarity": round(100 * rarity, 1),
                                            "other_countries_share": round(share, 3)}
        return None, {"reason": "Not applicable: a single trait or genre is not a combination."}


# --- statuses, texts ------------------------------------------------------------------------------

def status_of(o: dict, p: dict, rotation_done: bool) -> tuple[str, list[dict]]:
    """Every criterion of every status, passed or not. A status needs all criteria of the ones below it."""
    c, q = p["status"], o["quality"]
    lv = {k: (q.get(k) or {}).get("level") for k in ("classification", "sample", "history", "coverage")}
    single = bool((q.get("sample") or {}).get("single_game_driven"))

    def n(x):
        return -1 if x is None else x
    pr = c["provisional"]
    rules = {
        "early_signal": [
            (f"At least {c['early']['games']} observed games", o["n_games"] >= c["early"]["games"]),
            ("Demand could be measured", o["demand"] is not None),
            (f"Evidence coverage of {c['early']['coverage']}% or more", o["coverage"] >= c["early"]["coverage"])],
        "provisional_opportunity": [
            (f"Evidence coverage of {pr['coverage']}% or more", o["coverage"] >= pr["coverage"]),
            (f"Provisional score of {pr['score']} or more", n(o["provisional"]) >= pr["score"]),
            (f"Demand of {pr['demand']} or more", n(o["demand"]) >= pr["demand"]),
            (f"Low-competition score of {pr['competition']} or more", n(o["competition"]) >= pr["competition"]),
            ("20 or more games with evidence", level_ok(lv["sample"], "medium")),
            ("Not carried by one game", not single),
            ("At least half of the traits stated by a store or checked", level_ok(lv["classification"], "medium")),
            ("Traits known for at least 40% of the market", level_ok(lv["coverage"], "medium"))],
        "research_candidate": [
            (f"Evidence coverage of {c['research']['coverage']}% or more", o["coverage"] >= c["research"]["coverage"]),
            (f"Provisional score of {c['research']['score']} or more", n(o["provisional"]) >= c["research"]["score"]),
            ("14 or more days of chart history", level_ok(lv["history"], "medium")),
            ("Momentum could be measured", o["momentum"] is not None),
            (f"Demand stays at {c['research']['demand_low']} or more at the low end of its range", n(o["demand_low"]) >= c["research"]["demand_low"]),
            ("All App Store genre lists were read once", rotation_done)],
        "prototype_candidate": [
            (f"Evidence coverage of {c['prototype']['coverage']}% or more", o["coverage"] >= c["prototype"]["coverage"]),
            (f"Provisional score of {c['prototype']['score']} or more", n(o["provisional"]) >= c["prototype"]["score"]),
            (f"Feasibility of {c['prototype']['feasibility']} or more", n(o["feasibility"]) >= c["prototype"]["feasibility"]),
            (f"{c['prototype']['verified_games']} or more of its games checked by hand",
             ((q.get("classification") or {}).get("verified_games") or 0) >= c["prototype"]["verified_games"]),
            ("Overall confidence medium or high", level_ok(o["confidence"], "medium"))]}
    status, checks, open_ = "insufficient_data", [], True
    for name in STATUSES[1:]:
        ok = all(r for _, r in rules[name])
        open_ = open_ and ok
        if open_:
            status = name
        checks += [{"status": name, "text": t, "ok": bool(r)} for t, r in rules[name]]
    return status, checks


def explain(o: dict, name: str, det: dict, labels: dict, s: dict, extra: int, rotation_done: bool) -> tuple[list[str], list[str]]:
    """(why this opportunity, why this might fail), only from computed facts."""
    why, bad = [], []
    d, c, k, nv, f = (det[x] for x in ("demand", "competition", "comparable", "novelty", "feasibility"))
    if o["demand"] is not None:
        sg = d["signals"]
        if o["demand"] >= 55:
            best = max(sg, key=lambda x: sg[x]["percentile"])
            word = {"rep_ratio": f"its games hold {sg.get('rep_ratio', {}).get('value', 0):.1f} times the average number of chart positions",
                    "countries": "its games reach many App Store countries", "top10": f"{100 * sg.get('top10', {}).get('value', 0):.0f}% of its charted games are in a top 10",
                    "rating_pct": "its games have many ratings", "rating_growth": "its games gain ratings quickly"}[best]
            why.append(f"Good demand signs: {word}. Demand {o['demand']:.0f} of 100, from {d['games_with_evidence']} games.")
        elif o["demand"] < 45:
            bad.append(f"Its games are placed worse than most groups (demand {o['demand']:.0f} of 100).")
        if o["demand_high"] - o["demand_low"] >= 25:
            bad.append(f"The demand estimate is uncertain: {o['demand_low']:.0f} to {o['demand_high']:.0f}.")
    if o["competition"] is not None:
        if o["competition"] >= 55:
            why.append(f"Few or loosely spread competitors: {s['n_games']} observed games by {s['developers']} developers.")
        elif o["competition"] < 45:
            bad.append(f"Crowded: {s['n_games']} observed games by {s['developers']} developers"
                       + (f", {s['rel_365']} released in the last year." if s["rel_known"] else "."))
        if (c["groups"].get("dominance") or 0) >= 70:
            bad.append("A few publishers hold much of this group, which makes entering harder.")
    if o["comparable"] is not None:
        if o["comparable"] >= 55:
            why.append(f"The {len(k['games'])} most similar games outside this group also do well (median {k['median']:.0f} of 100).")
        elif o["comparable"] < 45:
            bad.append(f"The most similar games outside this group do below average (median {k['median']:.0f} of 100).")
    if o["novelty"] is not None:
        if nv.get("compatible") is False:
            bad.append("The ingredients rarely appear in the same kind of game. The mix may be rare because it does not work.")
        elif o["novelty"] >= 10 and nv["observed"] <= 0.7 * nv["expected"]:
            why.append(f"Unusual: {nv['observed']:.0f} games where {nv['expected']:.0f} would be expected.")
        elif o["novelty"] >= 30:
            why.append("Its games read differently from the other games we track.")
    if o["feasibility"] is not None:
        heavy = [{"networking": "networking", "backend": "a backend", "art": "a lot of art", "animation": "a lot of animation", "content": "a lot of content",
                  "liveops": "live operation after launch", "technical": "difficult programming"}[x] for x, y in f["factors"].items() if y >= 3]
        if heavy:
            bad.append("Needs " + ", ".join(heavy) + ".")
        elif o["feasibility"] >= 70:
            why.append(f"Within reach of a small team by our effort rules (size {f['scope']}).")
    if s["n_games"] < MIN_GAMES:
        parts = o["_parts"]
        if parts is not None and parts >= 55:
            why.append(f"Its traits are well placed in other games (mean demand {parts:.0f} of 100), but only {s['n_games']} observed games have this mix.")
        bad.append("Nobody may have built it because players do not want it. There is no direct demand evidence.")
    q = o["quality"]
    if (q.get("sample") or {}).get("single_game_driven"):
        bad.append("One game carries much of the demand signal.")
    if 0 < s["n_games"] < 20:
        bad.append(f"Small sample: {s['n_games']} games.")
    cs = (q.get("classification") or {}).get("confirmed_share") or 0
    if cs < 0.5 and s["n_games"]:
        bad.append(f"{100 * (1 - cs):.0f}% of its games have traits suggested by AI, not stated by a store.")
    if (q.get("history") or {}).get("days", 0) < 14:
        bad.append(f"Only {(q.get('history') or {}).get('days', 0)} days of chart history: nobody can tell yet whether this lasts.")
    if extra:
        bad.append(f"{extra} more such games are known from the App Store genre lists and are not counted yet, so competition is higher than shown.")
    elif not rotation_done and o["scope"] in ("all", f"store:{APPLE}"):
        bad.append("Not every App Store genre list was read yet: more competing games may appear.")
    bad.append("Only games on tracked charts and lists are observed. Failed games are mostly invisible.")
    return why, bad


def sections_of(o: dict) -> list[str]:
    out = []
    n = lambda x: -1 if o[x] is None else o[x]  # noqa: E731
    if o["status"] != "insufficient_data":
        out.append("ranked")
        if n("momentum") >= 60 and (((o.get("detail") or {}).get("components") or {}).get("momentum") or {}).get("p", 1) <= 0.1:
            out.append("emerging")
        if o["opp_type"] == "trait" and n("demand") >= 55 and n("competition") >= 50:
            out.append("underserved")
        if n("feasibility") >= 70 and n("demand") >= 50:
            out.append("indie")
        if o["opp_type"] in ("pair", "genre_trait") and n("demand") >= 50:
            out.append("hybrid")
        if o["scope"].startswith("market:") and o["opp_type"] == "trait" and n("demand") >= 50:
            out.append("regional")
    # a mix almost nobody made needs other evidence: ingredients that fit together and do well elsewhere
    supported = n("novelty") > 0 and (o["_parts"] or 0) >= 50
    if ((o["n_games"] < MIN_GAMES and supported) or (o["demand_low"] is not None and o["demand_high"] - o["demand_low"] >= 25)
            ):
        out.append("experimental")
    return out


def group_opportunities(rows: list[dict], fam: dict[str, str], overlap: float) -> None:
    """Opportunities of one scope about nearly the same games are one idea: the largest is shown, the rest listed under it."""
    u = Union()
    for i in range(len(rows)):
        u.find(i)
    for a, b in itertools.combinations(range(len(rows)), 2):
        A, B = rows[a]["_games"], rows[b]["_games"]
        same = frozenset(fam.get(x, x) for x in rows[a]["items"]) == frozenset(fam.get(x, x) for x in rows[b]["items"])
        if same or (A and B and min(len(A), len(B)) >= overlap * max(len(A), len(B)) and len(A & B) >= overlap * len(A | B)):
            u.join(a, b)
    groups = defaultdict(list)
    for i in range(len(rows)):
        groups[u.find(i)].append(i)
    for idx in groups.values():
        idx.sort(key=lambda i: (-rows[i]["n_games"], len(rows[i]["items"]), rows[i]["opp_key"]))
        for i in idx:
            rows[i].update(group_key=rows[idx[0]]["opp_key"], group_size=len(idx), is_primary=i == idx[0])
        rows[idx[0]]["detail"]["related"] = [{"key": rows[i]["opp_key"], "name": rows[i]["name"], "games": rows[i]["n_games"]} for i in idx[1:]][:12]


def rank(rows: list[dict]) -> None:
    """Position among primary opportunities of the same scope and evidence band, by contribution
    (the lower bound of the full score), so more evidence is never a disadvantage inside a band."""
    by = defaultdict(list)
    for o in rows:
        o["position"] = None
        if o["is_primary"] and o["status"] != "insufficient_data" and o["band"]:
            by[(o["scope"], o["band"])].append(o)
    for g in by.values():
        g.sort(key=lambda o: (-o["contribution"], o["opp_key"]))
        for i, o in enumerate(g):
            o["position"] = i + 1


def needs_score(traits: list[str], ctx: dict, games: set[int], p: dict) -> tuple[float | None, dict]:
    """Share of real reviews that name an unmet need, against all reviewed traits. None without reviews."""
    rows = ctx.get("needs") or []
    if not rows:
        return None, {"reason": "No player reviews are collected."}
    if len(games & {int(x) for x in ctx.get("reviewed_games") or []}) < int(p["needs_min_games"]):
        return None, {"reason": "Too few of its games have player reviews."}
    rate: dict[str, dict[str, float]] = defaultdict(dict)
    size: dict[str, int] = {}
    for r in rows:
        if r["aspect"] != "bugs":      # technical faults are not an unmet need
            rate[r["trait"]][r["aspect"]] = r["mentions"] / max(r["reviews"], 1)
            size[r["trait"]] = max(size.get(r["trait"], 0), int(r["reviews"]))
    mine = [t for t in traits if size.get(t, 0) >= p["needs_min_reviews"]]
    pop = [t for t in rate if size[t] >= p["needs_min_reviews"]]
    if not mine or len(mine) < len(traits) or len(pop) < 5:
        return None, {"reason": "Too few player reviews mention games of this kind."}
    ref = np.sort([sum(rate[t].values()) for t in pop])
    v = float(np.mean([sum(rate[t].values()) for t in mine]))
    top = Counter({a: float(np.mean([rate[t].get(a, 0) for t in mine])) for a in {a for t in mine for a in rate[t]}}).most_common(4)
    return round(100 * float(pct_rank(ref, np.array([v]))[0]), 1), {"aspects": {a: round(x, 4) for a, x in top}, "reviews": min(size[t] for t in mine)}


# --- job ------------------------------------------------------------------------------------------

def core_cohort(concepts: list[dict], cohort: dict) -> tuple[list[dict], list[dict]]:
    """(games that count, games known only from genre lists while not every genre was read once)."""
    if int(cohort.get("rotations") or 0) >= 1:
        return concepts, []
    only = {int(x) for x in cohort.get("genre_only") or []}
    return [c for c in concepts if int(c["concept_id"]) not in only], [c for c in concepts if int(c["concept_id"]) in only]


def run(store, today=None) -> dict:
    import datetime as dt
    t0 = time.time()
    sc = store.rpc("score_context", {}) or {}
    now = dt.date.fromisoformat(sc["today"])
    if today is not None and today != now:
        # games, traits and ratings exist only as they are now: an earlier date would read the future
        raise ValueError("scores can only be computed for the current day")
    today = now
    conf = sc["config"]
    p, weights = conf["params"], conf["weights"]
    bc = store.rpc("bayes_context", {}) or {}
    bp = {**bayes.DEFAULTS, **((bc.get("config") or {}).get("params") or {})}
    tl = store.rpc("trend_links", {}) or {}
    tp = (tl.get("config") or {}).get("params")
    ctx = store.rpc("gap_context", {}) or {}
    cohort = store.rpc("score_cohort", {}) or {}
    rotation_done = int(cohort.get("rotations") or 0) >= 1
    tax = {t["attr_key"]: t for t in ctx.get("taxonomy") or []}
    labels = {k: t["label"] for k, t in tax.items()}
    cfg = {**(ctx.get("config") or {}), "gap_bootstrap": 0}
    same_tag = gaps.same_tag_pairs(list(tax.values()))
    everything = gaps._paged(store, "gap_concepts")
    concepts, held = core_cohort(everything, cohort)
    genre_only = {int(x) for x in cohort.get("genre_only") or []}
    slots = {int(r["concept_id"]): r["slots"] for r in gaps._paged(store, "gap_slots")}
    by_app = {int(a): (int(c["concept_id"]), st) for c in concepts for st, x in (c.get("per_store") or {}).items() for a in x["apps"]}
    vecs = gaps.concept_vectors(store, ctx.get("embedding_model"), by_app)
    history = ctx.get("history") or {}
    ranking_days = {k: int(d) for k, d in (history.get("ranking_days") or {}).items()}
    verified = {int(x) for x in ctx.get("verified_games") or []}
    growth = {int(r["concept_id"]): r["growth"] for r in gaps._paged(store, "score_rating_growth")}
    G = Games(concepts, slots, "supported", today)
    show = {int(c["concept_id"]): int(c.get("review_app_id") or c["app_ids"][0]) for c in concepts}
    app = show.__getitem__      # the listing the dashboard opens for a game
    held_items = [(set(c["items_supported"]), {x.get("genre") for x in (c.get("per_store") or {}).values()}) for c in held]

    # chart history: read only when there is enough of it
    days, S, known = [], np.zeros((len(G.ids), 0)), np.zeros(0)
    have = ranking_days.get(APPLE, 0)
    if have > int(bp["kept_days"]):          # momentum() itself still asks for its own number of days
        ser = {int(r["concept_id"]): r["days"] for r in gaps._paged(store, "score_series")}
        days = sorted({dt.date.fromisoformat(d) for x in ser.values() for d in x})
        di = {str(d): j for j, d in enumerate(days)}
        S = np.zeros((len(G.ids), len(days)))
        for i, cid in enumerate(G.ids):
            for d, n in (ser.get(cid) or {}).items():
                S[i, di[d]] = n
        every = np.zeros(len(days))
        for x in ser.values():
            for d, n in x.items():
                every[di[d]] += n
        known = S.sum(axis=0) / np.maximum(every, 1)      # share of the positions held by games with known traits

    total = Counter({"all": len(concepts)})
    for c in concepts:
        total.update(f"store:{st}" for st in c.get("stores") or [])
        total.update({f"market:{x['m']}" for x in slots.get(int(c["concept_id"]), [])})
    markets = sorted({x["m"] for sl in G.slots for x in sl})
    scopes = ["all", *(f"market:{m}" for m in markets), *(f"store:{st}" for st in sorted({s for ss in G.stores for s in ss}))]
    fam = gaps.trait_families(G, same_tag, float(p["group_overlap"]))
    support = set(p["support_traits"])
    kinds = {"subgenre", "mechanic", "core_loop", "setting"}
    themes = frozenset(k for k, t in tax.items() if t["dimension"] == "setting")
    views: dict[str, View] = {}
    for scope in scopes:
        v = View(G, scope, ranking_days, vecs)
        if v.ev == APPLE:
            # genre lists are not charts: their games count as supply, never as "listed but not charted"
            for i, cid in enumerate(G.ids):
                if cid in genre_only:
                    v.slots[i] = v.ctry[i] = np.nan
        if scope == "all" or len(v.members()) >= 30:
            views[scope] = v
    scorers: dict[str, Scorer] = {}
    by_market: dict[str, Scorer] = {}
    for scope, v in views.items():
        segs = gaps.build_segments(v, cfg, same_tag)
        # every trait is a reference for the percentiles; only game ideas become opportunities
        scorers[scope] = Scorer(v, segs, ctx, p, tax, len(v.members()) / max(total[scope], 1), verified, growth, by_market)
        if v.market:
            by_market[v.market] = scorers[scope]

    def idea(items: list[str]) -> bool:
        ts = [x for x in items if not x.startswith("genre_")]
        return all(tax.get(t, {}).get("dimension") in kinds for t in ts) and (not ts or any(t not in support for t in ts))

    rows: list[dict] = []
    for scope, sr in scorers.items():
        v = sr.v
        cand = [s for s in sr.segs if s["n_games"] >= MIN_GAMES and idea(s["items"])]
        if scope == "all":
            have_keys = {(s["seg_type"], frozenset(s["items"])) for s in cand}
            for i in sc.get("ideas") or []:
                st = "genre_trait" if i["type"] == "missing_in_related_genre" else "pair"
                items = list(i["items"])
                if (st, frozenset(items)) in have_keys or not idea(items):
                    for s in cand:
                        if (s["seg_type"], frozenset(s["items"])) == (st, frozenset(items)):
                            s["verdict"] = i.get("verdict")
                    continue
                sel = np.array([j for j in sr.members if all((v.genre[j] == x) if x.startswith("genre_") else x in G.items[j] for x in items)], dtype=int)
                dv = Counter(v.dev[j] for j in sel if v.dev[j])
                cand.append({"seg_type": st, "items": items, "n_games": len(sel), "_sel": sel, "verdict": i.get("verdict"), "developers": len(dv), "rel_365": 0,
                             "rel_known": 0, "rank_games": None, "rating_n": 0, "confirmed_share": gaps.confirmed_part(G, sel, [x for x in items if not x.startswith("genre_")])})
        cohort_slots = S[sr.members].sum(axis=0) if len(days) else None
        part, single = [], {}
        for s in sorted(cand, key=lambda s: len(s["items"])):
            items, sel = s["items"], s["_sel"]
            typ = "theme" if s["seg_type"] == "trait" and tax.get(items[0], {}).get("dimension") == "setting" else s["seg_type"]
            det: dict[str, dict] = {}
            sco: dict[str, float | None] = {}
            sco["demand"], det["demand"] = sr.demand(s)
            sco["competition"], det["competition"] = sr.competition(s)
            if v.ev != APPLE or v.market:
                sco["momentum"], det["momentum"] = None, {"reason": "Momentum is measured over all App Store countries together." if v.ev == APPLE and v.market else
                                                         "This store has no chart history we can use." if not v.has_ranking else "Not enough charts in this store."}
            elif s["n_games"] < MIN_GAMES or not len(days):
                sco["momentum"], det["momentum"] = None, {"reason": f"{have} of {int(p['momentum_min_days'])} collected chart days.", "days": have,
                                                         "days_needed": int(p["momentum_min_days"])}
            else:
                if tp is None:
                    sco["momentum"], det["momentum"] = None, {"reason": "The trend settings are missing."}
                else:
                    sco["momentum"], det["momentum"] = trends.momentum(S[sel], cohort_slots, days, [v.dev[i] for i in sel], known, tp)
                    det["momentum"]["previous_method"] = momentum_v1(S[sel].sum(axis=0), cohort_slots, days, p)[0]
                if sco["momentum"] is not None:
                    first = np.array([np.flatnonzero(S[i])[0] if S[i].any() else -1 for i in sel])
                    # new on the charts and also newly released: not just newly noticed by us
                    fresh = [i for i, f in zip(sel, first) if f >= max(1, len(days) - 14) and not np.isnan(v.age[i]) and v.age[i] <= 60]
                    det["momentum"]["new_entrants"] = len(fresh)
                    sco["momentum"] = round(shrink(sco["momentum"], int((S[sel] > 0).any(axis=1).sum()), float(p["shrink_games"])), 1)
            ids = {G.ids[i] for i in sel}
            traits = [x for x in items if not x.startswith("genre_")]
            sco["needs"], det["needs"] = needs_score(traits, sc, ids, p)
            sco["comparable"], det["comparable"] = sr.comparable(s, labels)
            for x in det["comparable"].get("games", []):
                x["game"] = app(x["game"])
            sco["novelty"], det["novelty"] = sr.novelty(s)
            sco["feasibility"], det["feasibility"] = feasibility(items, ctx.get("feasibility") or {}, ctx.get("profile") or {}, themes)
            usable = min(s["n_games"], max(s["rank_games"] or 0, s["rating_n"])) if sco["demand"] is not None else s["n_games"]
            q, confidence = gaps.quality(s["confirmed_share"], len(ids & verified), usable, v.days, sr.coverage, cfg, bool(s.get("single_game_driven")))
            share = sr.T[sel].mean(axis=0) if len(sel) else np.zeros(len(sr.keys))
            common = [sr.keys[j] for j in np.argsort(-share, kind="stable") if share[j] >= 0.3 and tax.get(sr.keys[j], {}).get("dimension") in kinds]
            loops = [t for t in [*traits, *common] if tax.get(t, {}).get("dimension") == "core_loop"]
            gs = Counter(v.genre[i] for i in sel if v.genre[i])
            genres = [x for x in items if x.startswith("genre_")] or [g for g, n in gs.most_common(3) if n / max(len(sel), 1) >= 0.15]
            extra = sum(set(traits) <= t and all(g in ge for g in items if g.startswith("genre_")) for t, ge in held_items) if v.ev == APPLE and not v.market else 0
            name = " + ".join(labels.get(x, x) for x in items)
            o = {"opp_key": "|".join([scope, typ, *items]), "scope": scope, "opp_type": typ, "items": items, "name": name, "genres": genres,
                 "traits": list(dict.fromkeys([*traits, *common]))[:12], "core_loop": loops[0] if loops else None, "n_games": s["n_games"],
                 **sco, **combine(sco, weights), "demand_low": s.get("_low"), "demand_high": s.get("_high"),
                 "confidence": confidence, "quality": q, "feas_scope": det["feasibility"].get("scope"), "feas_team": det["feasibility"].get("team"),
                 "genre_list_extra": extra, "provisional_comparison": not rotation_done and v.ev == APPLE and not v.market,
                 "comparables": [app(x) for x in s.get("_comparables", [])], "_games": ids, "_sel": sel}
            if len(items) == 1:
                single[items[0]] = sco["demand"]
            ps = [single.get(t) for t in traits]
            o["_parts"] = float(np.mean(ps)) if traits and None not in ps else None
            o["band"] = band_of(o["coverage"], p["rank_bands"])
            o["status"], checks = status_of(o, p, rotation_done)
            why, fail = explain(o, name, det, labels, s, extra, rotation_done)
            best = sorted(sel, key=lambda i: (v.best[i], -(0 if np.isnan(v.rating[i]) else v.rating[i]), G.ids[i]))[:8]
            o["detail"] = {"parts_demand": o["_parts"], "components": det, "checks": checks, "why": why, "fail": fail, "examples": [app(G.ids[i]) for i in best],
                           "supply": {k: s.get(k) for k in ("developers", "hhi", "top_developer_share", "rel_30", "rel_90", "rel_365", "rel_known", "ranked", "top10")},
                           "cross_store": s.get("cross_store"),
                           "data_until": {"charts": (sc.get("rank_days") or {}).get(v.ev), "ratings": (sc.get("rating_days") or {}).get(v.ev)}}
            o["detail"]["trend"] = trend_notes(tl, items) if scope == "all" else None
            o["sections"] = sections_of(o)
            part.append(o)
        group_opportunities(part, fam, float(p["group_overlap"]))
        rows += part
    rank(rows)

    # estimates beside the scores (Phase 3C.5); they change no score, status or original position
    t1 = time.time()
    week = None
    if len(days):
        j = next((k for k in range(len(days)) if 0 <= (days[-1] - dt.timedelta(days=int(bp["kept_days"])) - days[k]).days <= 1), None)
        week = None if j is None else (S[:, j], S[:, -1])
    est, checks = bayes.run(rows, scorers, by_market, bp, week, app)
    bayes_s = round(time.time() - t1, 1)

    # how alike the demand signals are (they are grouped because of this)
    corr = {}
    a = [s["_raw"] for s in scorers["all"].segs if s["seg_type"] == "trait" and all(s["_raw"].get(k) is not None for k in gaps.DEMAND_KEYS)]
    if len(a) >= 10:
        R = np.argsort(np.argsort(np.array([[x[k] for k in gaps.DEMAND_KEYS] for x in a]), axis=0), axis=0).astype(float)
        with np.errstate(invalid="ignore", divide="ignore"):
            C = np.corrcoef(R.T)
        corr = {f"{x}~{y}": round(float(np.nan_to_num(C[i, j])), 2) for (i, x), (j, y) in itertools.combinations(enumerate(gaps.DEMAND_KEYS), 2)}
    sources = {"rank_days": sc.get("rank_days"), "rating_days": sc.get("rating_days"), "ranking_history_days": ranking_days,
               "genre_lists": {k: x for k, x in cohort.items() if k != "genre_only"}, "genre_only_games": len(cohort.get("genre_only") or []),
               "cohort": "all observed games" if rotation_done else "without games known only from genre lists", "gap_run": sc.get("gap_run"),
               "games": len(everything), "games_scored": len(G.ids), "classified_share": round(len(G.ids) / max(len(concepts), 1), 4)}
    primary = [o for o in rows if o["is_primary"]]
    stats = {"opportunities": len(rows), "primary": len(primary), "scopes": len(scorers), "signal_correlation": corr,
             "status": dict(Counter(o["status"] for o in primary)), "confidence": dict(Counter(o["confidence"] for o in primary)),
             "available": {k: sum(o[k] is not None for o in primary) for k in COMPONENTS},
             "sections": dict(Counter(x for o in primary for x in o["sections"]))}
    clean = [{k: x for k, x in o.items() if not k.startswith("_")} for o in rows]
    digest = hashlib.sha256(json.dumps([sc.get("inputs"), concepts, slots, ctx.get("feasibility"), ctx.get("profile"), sorted(verified), cohort,
                                        sc.get("needs"), sc.get("ideas")], sort_keys=True, default=str).encode())
    for st in sorted(vecs):
        for cid in sorted(vecs[st]):
            digest.update(np.round(vecs[st][cid], 5).tobytes())
    input_version = digest.hexdigest()[:16]
    rid = store.rpc("score_store", {"algorithm_version": ALGORITHM, "config_version": conf["version"], "input_version": input_version, "sources": sources,
                                    "bayes_version": bayes.MODEL, "bayes_config": (bc.get("config") or {}).get("version"), "bayes_checks": checks,
                                    "classification_version": bc.get("classification_version"), "data_until": bc.get("data_until")})["run_id"]
    for i in range(0, len(clean), 200):
        store.rpc("score_store", {"run_id": rid, "rows": clean[i:i + 200]})
    keep = [{k: x for k, x in r.items() if not k.startswith("_") and k != "primary"} for r in est]
    for i in range(0, len(keep), 200):
        store.rpc("score_store", {"run_id": rid, "bayes": keep[i:i + 200]})
    stats["bayes"] = {"seconds": bayes_s, "estimated": {k: sum(k in r["estimates"] for r in est) for k in bayes.OUTCOMES},
                      "prior_led": sum(r["primary"] is not None and r["primary"]["own"] < 0.5 for r in est), "careful": sum(r["careful_position"] is not None for r in est),
                      "explore": sum(r["explore_position"] is not None for r in est)}
    stats["duration_s"] = round(time.time() - t0, 1)
    res = store.rpc("score_store", {"run_id": rid, "stats": stats})
    if not res["published"]:
        raise RuntimeError(f"score run {rid} not published, integrity checks failed: { {k: x for k, x in res['integrity'].items() if x and k != 'opportunities'} }")
    return {"run_id": rid, "algorithm": ALGORITHM, "config_version": conf["version"], "input_version": input_version, **stats, "integrity": res["integrity"],
            "sources": sources}
