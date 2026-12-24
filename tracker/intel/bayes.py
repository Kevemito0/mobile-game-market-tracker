"""Bayesian estimates next to the opportunity scores (Phase 3C.5). docs/BAYESIAN.md has the maths.

Nothing here changes a score, a status or the original ranking. The unit is one distinct game in one
scope on the latest complete charts: a game on nine country charts is one observation, and days are
never counted as further observations. The reference population is the games we track, not all games.

Outcomes (each has its own denominator; a missing fact is never a "no"):
  top        a charted game has a position <= top_n on a chart of the scope            binary
  reach      a charted App Store game is on the charts of >= min_countries countries   binary
  kept       a game charted a week before is still charted                             binary, needs history
  growing    a game's rating count grows by >= growth_weekly a week                    binary, needs history
  adoption   a game of the scope has the trait / genre                                 binary
  audience   percentile of the game's rating count in its own storefront               continuous

Binary:      k ~ Binomial(n, p),  p ~ Beta(m K, (1 - m) K)   ->  Beta(m K + k, (1 - m) K + n - k)
Continuous:  mean ~ Normal(mu, s2/n),  mu ~ Normal(m, s2/K)   ->  Normal((K m + n x)/(K + n), s2/(K + n))
  n   effective sample size: games of one publisher resemble each other (intraclass correlation)
  m   parent mean, always from games that are NOT in the segment (partial pooling):
      scope -> genre mix -> trait -> combination of traits; a country also uses the same trait in the
      store's other countries, from games that are not in this country. Never another store.
  K   prior strength: empirical Bayes over the other segments of the kind, each without the games of the
      segment in question; every game counts once in that likelihood
Own share n / (n + K) is the reliability of the estimate: below one half the prior dominates.
"""
from __future__ import annotations

import math

import numpy as np
from scipy.special import betaln, ndtr, ndtri
from scipy.stats import beta as Beta
from scipy.stats import betabinom

from .gaps import APPLE

MODEL = "bayes2"     # bayes2: the careful order also has to hold when similar games are ignored
BINARY = ("top", "reach", "kept", "growing", "adoption")
OUTCOMES = ("top", "reach", "audience", "kept", "growing", "adoption")
GRID = np.exp(np.linspace(math.log(4), math.log(200), 40))
DEFAULTS = {"top_n": 25, "min_countries": 3, "material": 0.05, "growth_weekly": 0.02, "kept_days": 7,
            "fallback_strength": 20, "strength_sd": 1.0, "min_segments": 8, "parent_shrink": 10,
            "base_low": 0.05, "base_high": 0.95, "min_population": 30, "predict_games": 10,
            "explore_width": 0.20, "research_weights": {"promise": 0.35, "undecided": 0.30, "data_gap": 0.15, "comparable": 0.10, "cheap": 0.10}}


# --- exact pieces ---------------------------------------------------------------------------------

def beta_posterior(k: float, n: float, m: float, K: float) -> tuple[float, float]:
    return m * K + k, (1 - m) * K + n - k


def beta_interval(a: float, b: float, level: float) -> tuple[float, float]:
    t = (1 - level) / 2
    return float(Beta.ppf(t, a, b)), float(Beta.ppf(1 - t, a, b))


def normal_posterior(x: float, n: float, m: float, K: float, s2: float) -> tuple[float, float]:
    """(mean, variance). The prior is worth K observations."""
    return (K * m + n * x) / (K + n), s2 / (K + n)


def effective_n(sizes: np.ndarray, icc: float) -> float:
    """Kish: sizes = games per publisher; icc 0 -> n, icc 1 -> number of publishers (when equal)."""
    sizes = np.asarray(sizes, dtype=float)
    n = sizes.sum()
    return float(n * n / (sizes * (1 + (sizes - 1) * icc)).sum()) if n else 0.0


def icc_anova(x: np.ndarray, groups: list) -> float:
    """Intraclass correlation of an outcome within publishers (one-way ANOVA estimator, 0..1)."""
    by: dict = {}
    for v, g in zip(x, groups):
        by.setdefault(g, []).append(float(v))
    N, G = len(x), len(by)
    if G < 2 or N - G < 10:                     # too few publishers with several games: a cautious guess
        return 0.2
    mean = float(np.mean(x))
    sb = sum(len(v) * (np.mean(v) - mean) ** 2 for v in by.values()) / (G - 1)
    sw = sum(((np.array(v) - np.mean(v)) ** 2).sum() for v in by.values()) / (N - G)
    n0 = (N - sum(len(v) ** 2 for v in by.values()) / N) / (G - 1)
    d = sb + (n0 - 1) * sw
    return float(np.clip((sb - sw) / d, 0, 1)) if d > 0 else 0.0


def strength_loglik(kind: str, x: np.ndarray, n: np.ndarray, m: np.ndarray, s2: float) -> np.ndarray:
    """log p(segment data | prior strength) for every segment (rows) and grid value (columns)."""
    K = GRID[None, :]
    x, n, m = x[:, None], n[:, None], m[:, None]
    if kind == "binary":
        k = x * n
        return betaln(m * K + k, (1 - m) * K + n - k) - betaln(m * K, (1 - m) * K)
    var = s2 * (1 / K + 1 / n)
    return -0.5 * (np.log(var) + (x - m) ** 2 / var)


def fit_strength(ll: np.ndarray, use: np.ndarray, weight: float, p: dict) -> tuple[float, str]:
    """Posterior mean of log K under a weak prior around the fallback; the fallback when data are scarce."""
    if use.sum() < p["min_segments"]:
        return float(p["fallback_strength"]), "fallback"
    lp = weight * ll[use].sum(axis=0) - 0.5 * ((np.log(GRID) - math.log(p["fallback_strength"])) / p["strength_sd"]) ** 2
    w = np.exp(lp - lp.max())
    return float(np.exp((w * np.log(GRID)).sum() / w.sum())), "estimated"


NODES = (np.arange(64) + 0.5) / 64


def p_exceeds(kind: str, post: tuple, base: float, base_n: float, delta: float, s2: float = 0.0) -> float:
    """P(segment value > reference + delta), with the uncertainty of the reference itself."""
    if kind == "binary":
        ref = Beta.ppf(NODES, max(base * base_n, 1e-3), max((1 - base) * base_n, 1e-3))
        return float(Beta.sf(np.clip(ref + delta, 0, 1), *post).mean())
    return float(ndtr((post[0] - base - delta) / math.sqrt(post[1] + s2 / max(base_n, 1))))


def superiority(a: dict, b: dict, shared: int) -> float:
    """P(A > B) for two segments of one scope. Shared games are positively correlated evidence:
    corr = sqrt(own_a own_b) x shared / sqrt(n_a n_b), normal approximation of both posteriors."""
    r = math.sqrt(a["own"] * b["own"]) * shared / math.sqrt(a["n"] * b["n"])
    va, vb = a["sd"] ** 2, b["sd"] ** 2
    v = va + vb - 2 * r * a["sd"] * b["sd"]
    return 0.5 if v < 1e-12 else float(ndtr((a["mean"] - b["mean"]) / math.sqrt(v)))


def expected_loss(mean: float, sd: float, threshold: float) -> float:
    """Expected value of perfect information for the one question "is it above the threshold?", in outcome units."""
    if sd <= 0:
        return 0.0
    z = (mean - threshold) / sd
    return float(sd * (math.exp(-z * z / 2) / math.sqrt(2 * math.pi) + z * ndtr(z)) - max(0.0, mean - threshold))


# --- one outcome of one scope ---------------------------------------------------------------------

def logit(p):
    p = np.clip(p, 0.01, 0.99)
    return np.log(p / (1 - p))


class Field:
    """The games of a scope for which one outcome is known, and what is estimated from them."""

    def __init__(self, sr, kind: str, idx: np.ndarray, x: np.ndarray, p: dict):
        self.sr, self.kind, self.p = sr, kind, p
        n = len(sr.G.ids)
        self.ok = np.zeros(n, dtype=bool)
        self.ok[idx] = True
        self.x = np.zeros(n)
        self.x[idx] = x
        self.cluster = [d or f"?{i}" for i, d in enumerate(sr.v.dev)]
        self.icc = icc_anova(self.x[idx], [self.cluster[i] for i in idx]) if len(idx) else 0.0
        self.s2 = float(np.var(self.x[idx])) if len(idx) else 0.0
        self.overall = float(self.x[idx].mean()) if len(idx) else 0.0

    def n_eff(self, sel: np.ndarray) -> float:
        c: dict = {}
        for i in sel:
            c[self.cluster[i]] = c.get(self.cluster[i], 0) + 1
        return effective_n(np.array(list(c.values())), self.icc)

    def rate(self, sel: np.ndarray, towards: float, k: float) -> float:
        n = self.n_eff(sel)
        return towards if n <= 0 else (self.x[sel].mean() * n + towards * k) / (n + k)

    def reason(self) -> str | None:
        p = self.p
        if self.ok.sum() < p["min_population"]:
            return f"Only {int(self.ok.sum())} games of this market have this fact; {p['min_population']} are needed."
        if self.kind == "binary" and not p["base_low"] <= self.overall <= p["base_high"]:
            return f"{100 * self.overall:.0f}% of all games here reach this, so it does not tell groups apart."
        return None

    def parent(self, sel: np.ndarray, items: list[str], typ: str) -> tuple[float, float, str, float, float]:
        """(parent mean, its effective n, where it comes from, scope baseline, its effective n), without the segment's games."""
        sr, k = self.sr, float(self.p["parent_shrink"])
        rest = self.ok.copy()
        rest[sel] = False
        r = np.flatnonzero(rest)
        if not len(r):
            return self.overall, 1.0, "the whole market", self.overall, 1.0
        base, base_n = float(self.x[r].mean()), self.n_eff(r)
        m, mn, src = base, base_n, "the other games of this market"
        if typ in ("pair", "genre_trait"):
            near = np.zeros(len(rest), dtype=bool)
            for it in items:
                near |= (sr.genre == it) if it.startswith("genre_") else sr.T[:, sr.ti[it]] if it in sr.ti else False
            j = np.flatnonzero(near & rest)
            if len(j) >= 5:
                return float(self.rate(j, base, k)), self.n_eff(j) + k, "games with only one of the two ingredients", base, base_n
        if typ != "genre" and len(sel):
            tot = 0.0
            for g in {sr.genre[i] for i in sel}:
                j = np.flatnonzero(rest & (sr.genre == g)) if g else np.array([], dtype=int)
                tot += sum(sr.genre[i] == g for i in sel) * (self.rate(j, base, k) if len(j) else base)
            m, src = tot / len(sel), "other games of the same genres"
        return float(m), mn, src, base, base_n


def country_shift(store_field: Field, here: np.ndarray, items: list[str], k: float) -> tuple[float, int]:
    """How the same trait differs from the rest in the store's other countries (logit), from games that are not in this country."""
    sr, it = store_field.sr, items[0]
    w = (sr.genre == it) if it.startswith("genre_") else sr.T[:, sr.ti[it]] if it in sr.ti else np.zeros(len(here), dtype=bool)
    out = store_field.ok & ~here
    a, b = np.flatnonzero(out & w), np.flatnonzero(out & ~w)
    if len(a) < 5 or len(b) < 20:
        return 0.0, 0
    base = float(store_field.x[b].mean())
    return float(logit(store_field.rate(a, base, k)) - logit(base)), len(a)


def fields(sr, p: dict, chart_week: tuple | None) -> dict[str, "Field | str"]:
    """Every outcome of a scope, or the reason why it cannot be measured there."""
    v, m = sr.v, sr.members
    out: dict[str, Field | str] = {}
    no_rank = "This store has no ranking we can use. Another store's rankings are never used instead."
    if v.has_ranking:
        ch = m[np.isfinite(v.best[m]) & (np.nan_to_num(v.slots[m]) > 0)]
        out["top"] = Field(sr, "binary", ch, (v.best[ch] <= p["top_n"]).astype(float), p)
        if v.ev == APPLE and not v.market and len(sr.G.apple_markets) > p["min_countries"]:
            ch = ch[~np.isnan(v.ctry[ch])]
            out["reach"] = Field(sr, "binary", ch, (np.round(v.ctry[ch] * len(sr.G.apple_markets)) >= p["min_countries"]).astype(float), p)
        else:
            out["reach"] = "Measured over all App Store countries together."
    else:
        out["top"] = out["reach"] = no_rank
    r = m[~np.isnan(v.rating[m])]
    out["audience"] = Field(sr, "normal", r, v.rating[r], p) if len(r) else "No rating counts are published here."
    if v.ev != APPLE or v.market:
        out["kept"] = "Measured over all App Store countries together." if v.ev == APPLE else no_rank if not v.has_ranking else "Not enough charts in this store."
    elif chart_week is None:
        out["kept"] = f"Needs complete charts {p['kept_days']} days apart; {v.days} chart days are collected."
    else:
        before, now = chart_week
        c = m[before[m] > 0]
        out["kept"] = Field(sr, "binary", c, (now[c] > 0).astype(float), p)
    g = m[~np.isnan(sr.growth[m])]
    out["growing"] = Field(sr, "binary", g, (np.expm1(sr.growth[g] * 7) >= p["growth_weekly"]).astype(float), p) if len(g) else \
        "Needs two readings of the rating count a week apart."
    return {k: (f if isinstance(f, str) else f.reason() or f) for k, f in out.items()}


def estimate(f: Field, segs: list[dict], p: dict, others: Field | None = None) -> tuple[list[dict | None], dict]:
    """Posterior of every segment for one outcome. segs: [{sel, items, typ}]. Second result: model checks."""
    sel = [s["sel"][f.ok[s["sel"]]] for s in segs]
    M = np.zeros((len(segs), len(f.ok)), dtype=np.float32)
    for i, s in enumerate(sel):
        M[i, s] = 1
    size = M.sum(axis=1)
    par = [f.parent(s, g["items"], g["typ"]) for s, g in zip(sel, segs)]
    m = np.array([x[0] for x in par])
    src = [x[2] for x in par]
    if others is not None:                        # country scope: the same trait in the store's other countries
        here = f.sr.inside
        for i, g in enumerate(segs):
            if len(g["items"]) == 1:
                d, k = country_shift(others, here, g["items"], float(p["parent_shrink"]))
                if k:
                    m[i], src[i] = 1 / (1 + math.exp(-(logit(m[i]) + d))), "other games of the same genres and this kind of game in other countries"
    m = np.clip(m, 0.02, 0.98)
    n = np.array([f.n_eff(s) for s in sel])
    x = np.array([f.x[s].mean() if len(s) else np.nan for s in sel])
    use = size >= 5
    both = M @ M.T
    hits = (M * f.x[None, :].astype(np.float32)) @ M.T          # sum of the outcome over the games two segments share
    total = hits.diagonal()
    combo = np.array([len(g["items"]) > 1 for g in segs], dtype=bool)
    out: list[dict | None] = []
    zs, inside, tails = [], [], []
    for i, g in enumerate(segs):
        if size[i] < 1:
            out.append(None)
            continue
        # the other segments of the kind, each without this segment's games
        left = size - both[i]
        ref = np.flatnonzero(use & (combo == combo[i]) & (left >= 5))
        ref = ref[ref != i]
        ll = strength_loglik(f.kind, np.clip((total[ref] - hits[i, ref]) / left[ref], 0, 1), n[ref] * left[ref] / size[ref], m[ref], f.s2) if len(ref) else np.zeros((0, len(GRID)))
        # they still repeat games among each other: the likelihood is scaled so that each game counts once
        seen = M[ref].any(axis=0) & (M[i] == 0) if len(ref) else np.zeros(1)
        K, how = fit_strength(ll, np.ones(len(ref), dtype=bool), float(seen.sum()) / max(float(left[ref].sum()), 1), p)
        e = posterior(f.kind, x[i], n[i], m[i], K, f.s2, par[i][3], par[i][4], par[i][1], p)
        e.update(games=int(size[i]), parent_from=src[i], strength_from=how, sel=sel[i])
        e["shift"] = round(e["mean"] - e["raw"], 4)
        out.append(e)
        if use[i]:                                # prior predictive: was this group's result plausible before seeing it?
            sd0 = math.sqrt(m[i] * (1 - m[i]) * (1 / n[i] + 1 / K)) if f.kind == "binary" else math.sqrt(f.s2 * (1 / n[i] + 1 / K))
            z = (x[i] - m[i]) / max(sd0, 1e-9)
            zs.append(z)
            inside.append(abs(z) <= 1.645)
            # posterior predictive: would a repeat of this group look like the group?
            sdp = math.sqrt(e["sd"] ** 2 + (x[i] * (1 - x[i]) + 1e-3 if f.kind == "binary" else f.s2) / n[i])
            tails.append(abs(x[i] - e["mean"]) <= 1.645 * sdp)
    st = [e for e in out if e]
    check = {"games": int(f.ok.sum()), "baseline": round(f.overall, 4), "publisher_correlation": round(f.icc, 3), "groups": len(st),
             "strength": [round(float(np.quantile([e["strength"] for e in st], q)), 1) for q in (0, 0.5, 1)] if st else None,
             "strength_estimated": sum(e["strength_from"] == "estimated" for e in st),
             "prior_predictive_90": round(float(np.mean(inside)), 3) if inside else None, "prior_predictive_spread": round(float(np.std(zs)), 3) if len(zs) > 2 else None,
             "posterior_predictive_90": round(float(np.mean(tails)), 3) if tails else None}
    return out, check


def posterior(kind: str, x: float, n: float, m: float, K: float, s2: float, base: float, base_n: float, parent_n: float, p: dict) -> dict:
    def fit(m, K):
        if kind == "binary":
            a, b = beta_posterior(x * n, n, m, K)
            return a / (a + b), math.sqrt(a * b / ((a + b) ** 2 * (a + b + 1))), (a, b)
        mu, var = normal_posterior(x, n, m, K, s2)
        return mu, math.sqrt(var), (mu, var)
    mean, sd, post = fit(m, K)
    if kind == "binary":
        (l90, h90), (l95, h95) = beta_interval(*post, 0.90), beta_interval(*post, 0.95)
        q = int(p["predict_games"])
        pred = [int(betabinom.ppf(t, q, *post)) for t in (0.05, 0.95)]
    else:
        l90, h90, l95, h95 = (float(np.clip(mean + ndtri(t) * sd, 0, 1)) for t in (0.05, 0.95, 0.025, 0.975))
        pred = None
    d = float(p["material"])
    above = p_exceeds(kind, post, base, base_n, 0, s2)
    # how much the answer depends on the prior: half and double strength, and the plain market average as parent
    alt = [fit(m, K / 2), fit(m, K * 2), fit(float(np.clip(base, 0.02, 0.98)), K)]
    side = [p_exceeds(kind, a[2], base, base_n, 0, s2) >= 0.8 for a in alt]
    r = {"raw": x, "n": n, "parent": m, "base": base, "base_n": base_n, "strength": K, "mean": mean, "sd": sd, "lo90": l90, "hi90": h90, "lo95": l95, "hi95": h95,
         "own": n / (n + K), "p_above": above, "p_parent": p_exceeds(kind, post, m, parent_n, 0, s2), "p_material": p_exceeds(kind, post, base, base_n, d, s2)}
    r = {k: round(float(v), 4) for k, v in r.items()}
    if kind == "binary":                          # low end if we start from the market average instead of similar games
        r["lo_plain"] = round(beta_interval(*alt[2][2], 0.90)[0], 4)
    return {**r, "predicted": pred, "sens": [round(min(a[0] for a in alt), 4), round(max(a[0] for a in alt), 4)], "stable": all(s == (above >= 0.8) for s in side)}


def adoption(sr, segs: list[dict], markets: dict, p: dict) -> tuple[list[dict | None], dict]:
    """Share of the scope's games with a trait or genre. A country's parent is the same share in the store's other
    countries (games not in this one). Elsewhere there is no natural parent: Jeffreys prior Beta(1/2, 1/2)."""
    v, m = sr.v, sr.members
    f = Field(sr, "binary", m, np.zeros(len(m)), p)
    rest = np.zeros(len(sr.G.ids), dtype=bool)
    if v.market:
        st = v.market.split(":")[0]
        for k, o in markets.items():
            if k != v.market and k.split(":")[0] == st:
                rest |= o.inside
        rest &= ~sr.inside
    r = np.flatnonzero(rest)
    has = [np.array(sr.genre == s["items"][0]) if s["items"][0].startswith("genre_") else sr.T[:, sr.ti[s["items"][0]]] if len(s["items"]) == 1 and s["items"][0] in sr.ti
           else None for s in segs]
    has = [h if len(s["items"]) == 1 else None for h, s in zip(has, segs)]
    rows = []
    for h in has:
        if h is None or not len(m):
            rows.append(None)
            continue
        icc = icc_anova(h[m].astype(float), [f.cluster[i] for i in m])
        f.icc = icc
        rows.append((float(h[m].mean()), f.n_eff(m), float(h[r].mean()) if len(r) >= p["min_population"] else None, f.n_eff(r) if len(r) else 0.0, h))
    use = np.array([x is not None and x[2] is not None for x in rows], dtype=bool)
    ll = np.zeros((len(rows), len(GRID)))
    for i in np.flatnonzero(use):
        ll[i] = strength_loglik("binary", np.array([rows[i][0]]), np.array([rows[i][1]]), np.clip([rows[i][2]], 0.005, 0.98), 0)[0]
    out = []
    for i, x in enumerate(rows):
        if x is None:
            out.append(None)
            continue
        share, n, elsewhere, en, h = x
        if elsewhere is None:
            a, b = share * n + 0.5, (1 - share) * n + 0.5
            (l90, h90), (l95, h95) = beta_interval(a, b, 0.90), beta_interval(a, b, 0.95)
            r_ = {"raw": share, "n": n, "strength": 1.0, "parent": 0.5, "mean": a / (a + b), "sd": math.sqrt(a * b / ((a + b) ** 2 * (a + b + 1))), "lo90": l90, "hi90": h90,
                  "lo95": l95, "hi95": h95, "own": n / (n + 1)}
            e = {**{k: round(float(z), 4) for k, z in r_.items()}, "base": None, "p_above": None, "parent_from": "no comparison group (neutral prior)", "strength_from": "fixed"}
        else:
            ref = use.copy()
            ref[i] = False
            # one game has several traits; the traits of one market are weighted as one sample of its games
            K, how = fit_strength(ll, ref, 1 / max(float(np.mean([hh[m].sum() / len(m) for hh in has if hh is not None]) * ref.sum()), 1.0), p)
            e = posterior("binary", share, n, float(np.clip(elsewhere, 0.005, 0.98)), K, 0, elsewhere, en, en, p)
            e.update(parent_from="the store's other countries", strength_from=how)
        e.update(games=int(len(m)), shift=round(e["mean"] - e["raw"], 4), sel=np.flatnonzero(h & sr.inside))
        out.append(e)
    return out, {"games": int(len(m)), "groups": sum(e is not None for e in out)}


# --- rankings, research -----------------------------------------------------------------------------

def rank_views(rows: list[dict], p: dict) -> None:
    """careful: lower end of the 90 % range against the market average, taking the worse of two starting points (similar
    games, plain market average), so borrowed evidence alone cannot lead the list. Only within one evidence band and for
    opportunities that have a status. explore: upper end, only wide or prior-led estimates that are at least average."""
    by: dict = {}
    for o in rows:
        o["careful_position"] = o["explore_position"] = None
        e = o["primary"]
        if not e or not o["_o"]["is_primary"]:
            continue
        o["careful_key"], o["explore_key"] = round(min(e["lo90"], e.get("lo_plain", e["lo90"])) - e["base"], 4), round(e["hi90"] - e["base"], 4)
        band = o["_o"]["band"]
        if band and o["_o"]["status"] != "insufficient_data":
            by.setdefault(("careful", o["_o"]["scope"], band), []).append(o)
        if (e["hi90"] - e["lo90"] >= p["explore_width"] or e["own"] < 0.5) and e["mean"] >= e["base"]:
            by.setdefault(("explore", o["_o"]["scope"], band), []).append(o)
    for (view, _, _), g in by.items():
        g.sort(key=lambda o: (-o[view + "_key"], o["opp_key"]))
        for i, o in enumerate(g):
            o[view + "_position"] = i + 1


def pts(x: float) -> str:
    return f"{abs(100 * x):.0f} point{'' if round(abs(100 * x)) == 1 else 's'}"


def moves(o: dict, p: dict) -> list[str]:
    """Why the careful and explore positions differ from the original one: computed facts only."""
    e, src = o["primary"], o["_o"]
    if not e:
        return []
    out = []
    a, b = src["position"], o["careful_position"]
    plain = e.get("lo_plain", e["lo90"])
    d = min(plain, e["lo90"]) - e["base"]
    what = "low end of its range" if plain >= e["lo90"] else "low end, without help from similar games,"
    low = f"Even the {what} is {pts(d)} above the market average." if d >= 0 else f"The {what} is {pts(d)} below the market average."
    if a and b:
        word = "Same place in" if a == b else "Moves up in" if b < a else "Moves down in"
        out.append(f"{word} the careful order ({a} → {b}). {low}")
    if abs(e["shift"]) >= 0.03:
        out.append(f"Its own {e['games']} games alone would say {100 * e['raw']:.0f}%. {'With so few games the' if e['games'] < 20 else 'The'} estimate is pulled {'down' if e['shift'] < 0 else 'up'} to {100 * e['mean']:.0f}%, towards {e['parent_from']}.")
    if a and b and abs(a - b) >= 3:
        parts = sorted(((src[k], k) for k in ("competition", "comparable", "novelty", "feasibility") if src[k] is not None), reverse=True)
        names = {"competition": "low competition", "comparable": "similar games", "novelty": "novelty", "feasibility": "feasibility"}
        if b > a and parts and parts[0][0] >= 55:
            out.append(f"The original order also counts {names[parts[0][1]]} ({parts[0][0]:.0f} of 100). The careful order looks at chart positions only.")
    if o["explore_position"]:
        out.append(f"In the explore list because it could be as much as {pts(e['hi90'] - e['base'])} above average, but the range is wide. This is a question to research, not a finding.")
    return out


ACTIONS = {"verify": ("Check its games by hand", 0.8), "history": ("Wait for more chart history", 1.0), "comparables": ("Play and compare the most similar games", 0.7),
           "reviews": ("Get player reviews", 0.1), "regions": ("Look at more countries", 0.6), "prototype": ("Test a small prototype", 0.3)}


def research(o: dict, p: dict, countries: int | None) -> dict | None:
    """Transparent heuristic, not a formal expected value of information: priority = 100 x sum(weight x part)."""
    e, src = o["primary"], o["_o"]
    if not e:
        return None
    cs = (src["quality"].get("classification") or {}).get("confirmed_share") or 0
    acts = []
    todo = round((1 - cs) * src["n_games"])
    if todo:
        acts.append(("verify", f"{todo} of its {src['n_games']} games have traits suggested by AI. Checking them can change which games count."))
    if src["comparable"] is not None:
        acts.append(("comparables", f"{len(src['comparables'])} similar games outside the group are known."))
    if src["scope"] == "all" and countries is not None and countries < 5:
        acts.append(("regions", f"Only {countries} App Store countries have 5 charted games of this kind."))
    if src["feasibility"] is not None and src["feasibility"] >= 70 and e["p_above"] >= 0.8:
        acts.append(("prototype", f"Small enough for a cheap test ({src['feas_team']}). A prototype shows whether it is fun, not whether there is demand."))
    acts.append(("history", "Two weeks of charts are needed before anyone can tell whether this lasts. Collected daily without any work." ))
    acts.append(("reviews", "Would show what players miss. No review source is approved yet."))
    loss = expected_loss(e["mean"], e["sd"], e["base"] + p["material"])
    parts = {"promise": e["p_above"], "undecided": min(1.0, loss / p["material"]), "data_gap": max(1 - cs, 10 / (10 + e["n"])),
             "comparable": 1.0 if src["comparable"] is not None else 0.0, "cheap": max(ACTIONS[a][1] for a, _ in acts if a not in ("history", "reviews")) if len(acts) > 2 else 0.0}
    return {"priority": round(100 * sum(p["research_weights"][k] * v for k, v in parts.items()), 1), "parts": {k: round(v, 3) for k, v in parts.items()},
            "evpi": round(loss, 4), "actions": [{"key": a, "title": ACTIONS[a][0], "why": w} for a, w in acts]}


def run(rows: list[dict], scorers: dict, by_market: dict, p: dict, chart_week: tuple | None, app) -> tuple[list[dict], dict]:
    """rows: the scored opportunities (with _sel). Returns one record per opportunity and the model checks."""
    p = {**DEFAULTS, **p}
    checks: dict = {}
    by_scope: dict[str, list[dict]] = {}
    for o in rows:
        by_scope.setdefault(o["scope"], []).append(o)
    F = {scope: fields(sr, p, chart_week) for scope, sr in scorers.items() if scope in by_scope}
    recs: list[dict] = []
    for scope, os_ in by_scope.items():
        sr = scorers[scope]
        segs = [{"sel": np.asarray(o["_sel"], dtype=int), "items": o["items"], "typ": o["opp_type"]} for o in os_]
        res: dict[str, list] = {}
        why = {"satisfaction": "No player reviews are collected."}
        checks[scope] = {}
        for name, f in F[scope].items():
            if isinstance(f, str):
                why[name] = f
                continue
            up = F.get("store:" + sr.v.ev) or F.get("all") if sr.v.market and name == "top" else None
            other = up.get("top") if up else None
            if name == "top":                        # do the games with known traits stand for all charted games?
                at = sr.v.market or sr.v.ev + ":"
                best = [min(r) for sl in sr.G.every_slot.values() if (r := [x["r"] for x in sl if x["m"] == at or (not sr.v.market and x["m"].startswith(at))])]
                share = {"charted_all": len(best), "charted_all_share": round(float(np.mean([b <= p["top_n"] for b in best])), 4) if best else None}
            res[name], checks[scope][name] = estimate(f, segs, p, other if isinstance(other, Field) and other.sr.v.ev == sr.v.ev else None)
        if "top" in checks[scope]:
            checks[scope]["top"].update(share)
        res["adoption"], checks[scope]["adoption"] = adoption(sr, segs, by_market, p)
        for i, o in enumerate(os_):
            est = {k: r[i] for k, r in res.items() if r[i] is not None}
            miss = {**why, **{k: "None of its games has this fact." for k, r in res.items() if r[i] is None and k != "adoption"}}
            top = est.get("top")
            recs.append({"opp_key": o["opp_key"], "_o": o, "primary": top, "games": [app(sr.G.ids[j]) for j in top["sel"]] if top else [],
                         "estimates": {k: {a: b for a, b in e.items() if a != "sel"} for k, e in est.items()}, "unavailable": miss})
    rank_views(recs, p)
    seen: dict = {}
    for r in recs:                                   # in how many countries can this idea be measured?
        s = r["_o"]["scope"]
        if s.startswith("market:" + APPLE) and r["primary"] and r["primary"]["games"] >= 5:
            seen[tuple(r["_o"]["items"])] = seen.get(tuple(r["_o"]["items"]), 0) + 1
    for r in recs:
        o = r["_o"]
        r["moves"] = moves(r, p)
        r["research"] = research(r, p, seen.get(tuple(o["items"]), 0) if len(o["items"]) == 1 else None) if o["is_primary"] else None
    return recs, checks
