"""Trend intelligence (Phase 3C.6): what is growing or shrinking on the charts, per store and market.

Every number is a share of the chart positions of a fixed set of charts. Today's traits are applied to every past
day, so classifying more games or finding new ones cannot look like growth. A day on which one of these charts
could not be read is a missing day, never a zero. Methods and limits: docs/TRENDS.md.
"""
from __future__ import annotations

import datetime as dt
import itertools
import math
import time
from collections import Counter, defaultdict

import numpy as np

from . import gaps
from . import trendmath as tm
from .gaps import APPLE, STORE_NAMES

ALGORITHM = "trend1"
STAGES = ("insufficient_data", "inconclusive", "experimental", "emerging", "accelerating", "growing", "established", "saturating", "declining", "resurging")
KINDS = ("subgenre", "mechanic", "setting", "core_loop")
METHODS = (  # key, gate, what it gives
    ("descriptive", "Shares, new and returning games, countries", "charts"),
    ("movement", "First movements over a week", "charts"),
    ("direction", "Up or down with a test (Theil-Sen)", "charts"),
    ("persistence", "How long new games stay", "charts"),
    ("cusum", "Early change alarm (CUSUM)", "charts"),
    ("change_points", "Dates of past changes (PELT)", "charts"),
    ("acceleration", "Speeding up or slowing down", "charts"),
    ("lifecycle", "Life-cycle stage", "charts"),
    ("saturation", "Market saturation", "charts"),
    ("resurgence", "Comebacks", "charts"),
    ("lead_lag", "Which market moves first", "charts"),
    ("forecast", "Forecast test", "charts"),
    ("adoption_curve", "Time until a trend arrives in a market", "charts"),
    ("seasonality", "Repeating yearly or monthly patterns", "charts"),
)


def seg_key(scope: str, items) -> str:
    return scope + "|" + "+".join(sorted(items))


# --- the charts of one scope --------------------------------------------------------------------------

class Board:
    """A fixed set of charts of one store or market and the days on which all of them were read."""

    def __init__(self, scope: str, rows: list[dict], where: dict[int, int], n_games: int, panel_share: float):
        self.scope = scope
        by_day: dict[int, dict[str, dict]] = defaultdict(dict)
        for r in rows:
            by_day[dt.date.fromisoformat(str(r["day"])).toordinal()][r["chart_id"]] = r
        seen = sorted(by_day)
        n = Counter(c for d in seen for c in by_day[d])
        self.charts = sorted(c for c, k in n.items() if k >= panel_share * len(seen))
        self.left_out = sorted(set(n) - set(self.charts))
        self.first, self.last = (seen[0], seen[-1]) if seen else (0, 0)
        good = [d for d in seen if self.charts and all(c in by_day[d] for c in self.charts)]
        self.days = np.array(good, dtype=float)
        self.missing = [d for d in range(self.first, self.last + 1) if d not in set(good)] if seen else []
        self.coverage = len(good) / (self.last - self.first + 1) if seen else 0.0
        D = len(good)
        self.slots = np.zeros((n_games, D), dtype=np.float32)
        self.power = np.zeros((n_games, D), dtype=np.float32)
        self.best = np.full((n_games, D), np.inf, dtype=np.float32)
        self.total = np.zeros(D)
        lands: list[set[tuple[int, str]]] = [set() for _ in range(D)]
        for j, d in enumerate(good):
            for c in self.charts:
                r = by_day[d][c]
                rk = np.array(r["ranks"] or range(1, len(r["app_ids"]) + 1), dtype=float)
                w = 1 / np.log2(rk + 1)
                w /= w.sum() * len(self.charts)
                self.total[j] += len(rk)
                g = np.array([where.get(int(a), -1) for a in r["app_ids"]])
                k = g >= 0
                np.add.at(self.slots, (g[k], j), 1)
                np.add.at(self.power, (g[k], j), w[k])
                np.minimum.at(self.best, (g[k], j), rk[k])
                lands[j] |= {(int(x), r["country"]) for x in g[k]}
        self.lands = np.zeros((n_games, D), dtype=np.int16)
        for j, s in enumerate(lands):
            for g, _ in s:
                self.lands[g, j] += 1
        self.now_in: dict[int, set[str]] = defaultdict(set)
        for g, c in (lands[-1] if D else ()):
            self.now_in[g].add(c)
        on = self.slots > 0
        self.on = on
        self.first_seen = np.where(on.any(axis=1), on.argmax(axis=1), -1) if D else np.full(n_games, -1)
        before = np.cumsum(on, axis=1) - on
        prev = np.hstack([np.zeros((n_games, 1), bool), on[:, :-1]]) if D else on
        self.entrant = on & (before == 0)
        if D:
            self.entrant[:, 0] = False            # already there when we started looking
        self.back = on & ~prev & (before > 0)
        self.gone = prev & ~on                    # below the last position we can see, not "out of the market"

    @property
    def n(self) -> int:
        return len(self.days)

    def recent(self, window: int) -> np.ndarray:
        """Indices of the complete days within the last `window` calendar days."""
        return np.flatnonzero(self.days > self.last - window) if self.n else np.zeros(0, int)


def ready(board: Board, need: int, p: dict) -> bool:
    return board.n >= need and board.coverage >= p["min_coverage"]


# --- one group on one board ---------------------------------------------------------------------------

def logshare(part: np.ndarray, whole: np.ndarray) -> np.ndarray:
    return np.log((part + 0.5) / (whole + 1))


def opp_keys(items: list[str]) -> list[str]:
    """The names the same idea can have on the Opportunity Radar (a setting is listed there as trait or as theme)."""
    gs, ts = [x for x in items if x.startswith("genre_")], sorted(x for x in items if not x.startswith("genre_"))
    if gs:
        return ["|".join(["all", "genre_trait" if ts else "genre", *gs, *ts])]
    return ["|".join(["all", k, *ts]) for k in (("pair",) if len(ts) > 1 else ("trait", "theme"))]


def shifted(known: np.ndarray) -> float:
    """How far the share of positions we can classify moved from the first to the last third of the period."""
    k = len(known) // 3
    return float(abs(known[-k:].mean() - known[:k].mean())) if k >= 2 else float(np.ptp(known)) if len(known) else 0.0


def pct(x: float) -> float:
    return float(math.expm1(min(max(x, -20), 20)))


def contributors(slots: np.ndarray, whole: np.ndarray, dev: np.ndarray, p: dict) -> dict:
    """Who carries the change: the change again without the strongest game and without the strongest publisher."""
    k = max(1, slots.shape[1] // 4)
    a, b = slots[:, :k].mean(axis=1), slots[:, -k:].mean(axis=1)
    wa, wb = whole[:k].mean(), whole[-k:].mean()
    def change(drop):
        x, y = a[drop].sum(), b[drop].sum()
        return float(logshare(b.sum() - y, wb - y) - logshare(a.sum() - x, wa - x))
    base = change(np.zeros(len(a), bool))
    move = b / max(wb, 1) - a / max(wa, 1)
    s = 1 if base >= 0 else -1
    order = np.argsort(-s * move, kind="stable")[:5]
    kept = lambda drop: 1.0 if abs(base) < 1e-9 else change(drop) / base
    game = min((kept(np.arange(len(a)) == i) for i in order), default=1.0)
    names = [d for d, _ in Counter({d: float((s * move)[dev == d].sum()) for d in set(dev.tolist()) if d}).most_common(5)]
    pub = min((kept(dev == d) for d in names), default=1.0)
    rising = s * move > 0
    devs = len({d for d, r in zip(dev, rising) if r and d})
    if abs(base) < math.log1p(p["min_change"]):
        driver = None
    elif game <= 1 - p["single_share"]:
        driver = "single_game"
    elif pub <= 1 - p["single_share"]:
        driver = "single_publisher"
    elif devs >= p["broad_developers"] and min(game, pub) >= p["broad_keep"]:
        driver = "broad"
    else:
        driver = "few_games"
    return {"driver": driver, "without_top_game": round(game, 3), "without_top_publisher": round(pub, 3), "games_moving": int(rising.sum()), "developers_moving": devs,
            "change": round(pct(base), 4), "_order": order}


def acceleration(t: np.ndarray, y: np.ndarray, noise: float) -> dict:
    """Weekly change in the last 7 collected days against the 7 before them, on the 7-day average."""
    e = tm.ewma(t, y, 7)
    def slope(i, j):
        return tm.sen(t[i:j], e[i:j], 0.0)["slope"] * 7
    now, was = slope(-7, None), slope(-14, -7)
    z = (now - was) / (math.sqrt(14) * max(noise, 1e-9))
    return {"now": pct(now), "before": pct(was), "change": pct(now) - pct(was), "z": round(z, 2), "supported": abs(z) >= 1.645}


def saturation(bd: Board, idx: np.ndarray, whole_games: np.ndarray, power: np.ndarray, whole_power: np.ndarray, new: np.ndarray, hhi: list[float], sim: list, p: dict) -> dict:
    """Six separate signs. Many games alone are never a sign; an unmeasured sign stays unmeasured."""
    t = bd.days
    demand = tm.direction(t, logshare(power * 1000, whole_power * 1000))
    supply = tm.direction(t, logshare(bd.on[idx].sum(axis=0), whole_games))
    fresh = tm.direction(t, np.log(new + 0.5)) if new.max(initial=0) >= 3 else None
    half = bd.n // 2
    def after(lo, hi):
        """rank strength in, and presence after, the first week of games that entered between lo and hi"""
        st, stay = [], []
        for g in idx:
            f = bd.first_seen[g]
            if 0 < f and lo <= f < hi and f + 7 < bd.n:
                st.append(float(bd.power[g, f:f + 7].mean()))
                stay.append(bool(bd.on[g, f + 7]))
        return st, stay
    a, b = after(1, half), after(half, bd.n)
    enough = min(len(a[0]), len(b[0])) >= 8
    worse = weaker = None
    if enough:
        from scipy.stats import fisher_exact, mannwhitneyu
        weaker = bool(mannwhitneyu(b[0], a[0], alternative="less").pvalue < 0.05)
        worse = bool(fisher_exact([[sum(b[1]), len(b[1]) - sum(b[1])], [sum(a[1]), len(a[1]) - sum(a[1])]], alternative="less").pvalue < 0.05)
    up = lambda d: None if d is None else bool(d["p"] <= p["fdr"] and d["slope"] > 0)
    conc = tm.direction(t, np.array(hhi)) if len(hhi) == bd.n else None
    sims = [x for x in sim if x[1] is not None]
    signs = {
        "more_competitors": up(supply), "more_new_releases": up(fresh), "newcomers_weaker": weaker, "newcomers_leave_sooner": worse,
        "supply_faster_than_demand": bool(supply["slope"] > max(demand["slope"], 0) and up(supply)),
        "releases_more_alike": bool(tm.direction(np.arange(len(sims), dtype=float), np.array([x[1] for x in sims]))["p"] <= p["fdr"] and sims[-1][1] > sims[0][1]) if len(sims) >= 28 else None}
    known = [v for v in signs.values() if v is not None]
    n = sum(known)
    level = None if len(known) < 4 else "high" if n >= 4 else "medium" if n >= 2 else "low"
    return {"signs": signs, "measured": len(known), "level": level, "demand_growth": pct(demand["slope"] * 7), "supply_growth": pct(supply["slope"] * 7), "demand_p": demand["p"],
            "supply_p": supply["p"], "concentration_change": None if conc is None else round(conc["slope"] * 7, 4), "newcomers": [len(a[0]), len(b[0])]}


def lifecycle(f: dict, p: dict) -> tuple[str, list[str]]:
    """Stage from measured facts, with the facts that led to it. 'inconclusive' is an answer too."""
    g = p["gates"]
    miss = []
    if f["days"] < g["lifecycle"]:
        miss.append(f"{f['days']} of {g['lifecycle']} complete chart days")
    if f["coverage"] < p["min_coverage"]:
        miss.append(f"only {f['coverage']:.0%} of the days could be read")
    if f["games"] < p["min_games"]:
        miss.append(f"{f['games']} of {p['min_games']} games")
    if f["developers"] < p["min_developers"]:
        miss.append(f"{f['developers']} of {p['min_developers']} developers")
    if f["blocked"]:
        miss.append("our own collection changed in this period")
    if miss:
        return "insufficient_data", miss
    small, large = f["size"] <= p["stage_small"], f["size"] >= p["stage_large"]
    grow = f"{f['growth']:+.0%} a week"
    if f["trend"] == "up":
        if f["driver"] in ("single_game", "single_publisher"):
            return "inconclusive", [grow, "but one game or one publisher makes most of it"]
        if f["earlier_drop"] and f["days"] >= g["resurgence"]:
            return "resurging", [grow, f"after falling {f['earlier_drop']:.0%} from its earlier level"]
        if f["accelerating"]:
            return "accelerating", [grow, "and the last week was faster than the week before"]
        if small and f["developers_moving"] >= p["broad_developers"]:
            return "emerging", [grow, "still small", f"{f['developers_moving']} developers moving"]
        if small:
            return "inconclusive", [grow, "but too few developers are moving"]
        return "growing", [grow, f"{f['games_moving']} games moving"]
    if f["trend"] == "down":
        return "declining", [grow, f"{f['games_moving']} games moving"]
    if f["saturation"] == "high":
        return "saturating", ["no measured growth", "at least four signs of a filling market"]
    steady = f["volatility"] is not None and f["volatility"] <= 0.15 and abs(f["growth"]) * 4 <= p["min_change"]
    if large and steady:
        return "established", ["large share", "steady over the whole period"]
    if small and steady and f["new_share"] >= 0.3:
        return "experimental", ["small and flat", f"{f['new_share']:.0%} of its games were released in the last year"]
    return "inconclusive", ["no direction that stands out from normal day-to-day movement"]


def confirm(old: dict | None, stage: str, day: str, days: int) -> dict:
    """A new stage is shown only after it was measured on `days` different collection days in a row."""
    if old and str(old["last_day"]) >= day:
        return old
    if stage == "insufficient_data" or old is None and days <= 1:
        return {"stage": stage, "stage_since": day, "candidate": None, "candidate_days": 0, "last_day": day}
    if old is None:
        old = {"stage": "inconclusive", "stage_since": day, "candidate": None, "candidate_days": 0}
    if stage == old["stage"]:
        return {**old, "candidate": None, "candidate_days": 0, "last_day": day}
    n = old["candidate_days"] + 1 if old["candidate"] == stage else 1
    if n >= days:
        return {"stage": stage, "stage_since": day, "candidate": None, "candidate_days": 0, "last_day": day}
    shown = "inconclusive" if old["stage"] == "insufficient_data" else old["stage"]
    return {"stage": shown, "stage_since": old["stage_since"] if shown == old["stage"] else day, "candidate": stage, "candidate_days": n, "last_day": day}


def momentum(member: np.ndarray, whole: np.ndarray, days: list, dev: list, known: np.ndarray, p: dict) -> tuple[float | None, dict]:
    """Trend momentum for the opportunity score (15 %). It uses only the change of the share, never its size: the
    size is already in demand and comparable performance. member: positions per game and day.
    score = 50 + 50 tanh(z / 2), z = trend statistic, the weaker of all games and all but the strongest one."""
    n, need = len(days), int(p["gates"]["direction"])
    base = {"days": n, "days_needed": need, "method": ALGORITHM}
    if n < need:
        return None, {**base, "reason": f"{n} of {need} collected chart days."}
    t = np.array([d.toordinal() for d in days], dtype=float)
    keep = t > t[-1] - p["trend_window"]
    if keep.sum() < need or keep.sum() / (t[-1] - t[keep][0] + 1) < p["min_coverage"]:
        return None, {**base, "reason": "Too many missing chart days."}
    t, member, whole, known = t[keep], member[:, keep], whole[keep], known[keep]
    if shifted(known) > p["coverage_jump"]:
        return None, {**base, "reason": "The share of games we could classify changed too much in this period."}
    dv = np.array([d or "" for d in dev], dtype=object)
    if (member > 0).any(axis=1).sum() < p["min_games"] or len({d for d, m in zip(dv, member) if d and m.any()}) < p["min_developers"] or member.sum(axis=0).mean() < p["min_positions"]:
        return None, {**base, "reason": "Too few charted games or developers."}
    d = tm.direction(t, logshare(member.sum(axis=0), whole))
    c = contributors(member, whole, dv, p)
    i = c.pop("_order")[0]
    rest = np.arange(len(member)) != i
    r = tm.direction(t, logshare(member[rest].sum(axis=0), whole - member[i]))
    span = t[-1] - t[0]
    def weight(x):                    # a tiny but very regular change is not momentum
        return x["z"] * min(1.0, abs(pct(x["slope"] * span)) / p["min_change"])
    z = 0.0 if d["z"] * r["z"] <= 0 else math.copysign(min(abs(weight(d)), abs(weight(r))), d["z"])
    return round(50 + 50 * math.tanh(z / 2), 1), {**base, "weekly_change": round(pct(d["slope"] * 7), 4), "p": round(d["p"], 4), "z": round(d["z"], 2), "z_without_top_game": round(r["z"], 2),
        "noise": round(d["noise"], 4), "share_now": round(float(member[:, -1].sum() / max(whole[-1], 1)), 5), **c}


# --- the whole run --------------------------------------------------------------------------------------

def read_panel(store, since: str) -> list[dict]:
    out, cur = [], {}
    while True:
        page = store.rpc("trend_panel", {"since": since, "limit": 400, **cur}) or []
        out += page
        if len(page) < 400:
            return out
        cur = {"after_day": str(page[-1]["day"]), "after_chart": page[-1]["chart_id"]}


def day(x: float) -> str:
    return dt.date.fromordinal(int(x)).isoformat()


def rnd(x, k: int = 4):
    return None if x is None or not math.isfinite(x) else round(float(x), k)


class Engine:
    def __init__(self, concepts: list[dict], panel: list[dict], ctx: dict, gctx: dict, growth: dict[int, dict], vecs: dict, held: set[int]):
        self.p = p = ctx["config"]["params"]
        self.ctx, self.growth, self.vecs, self.held = ctx, growth, vecs, held
        self.tax = {t["attr_key"]: t for t in gctx.get("taxonomy") or []}
        self.same = gaps.same_tag_pairs(list(self.tax.values()))
        self.C = concepts
        self.where = {int(a): i for i, c in enumerate(concepts) for a in c["app_ids"]}
        self.items = [frozenset(x for x in c["items_supported"] if self.tax.get(x, {}).get("dimension") in KINDS) for c in concepts]
        self.boards: dict[str, Board] = {}
        by_store: dict[str, list[dict]] = defaultdict(list)
        for r in panel:
            by_store[r["store_id"]].append(r)
        for st, rows in sorted(by_store.items()):
            if st == APPLE:
                self._board("all", rows)
                for c in sorted({r["country"] for r in rows}):
                    self._board(f"market:{APPLE}:{c}", [r for r in rows if r["country"] == c])
            else:
                self._board(f"store:{st}", rows)
        self.rows: list[dict] = []
        self.games: list[dict] = []

    def _board(self, scope, rows):
        b = Board(scope, rows, self.where, len(self.C), self.p["panel_share"])
        if b.n:
            b.store = rows[0]["store_id"]
            own = [(c.get("per_store") or {}).get(b.store) or {} for c in self.C]
            b.genre = np.array([o.get("genre") or "" for o in own], dtype=object)
            b.dev = np.array([o.get("developer") or "" for o in own], dtype=object)
            b.release = np.array([np.nan if not o.get("release") else dt.date.fromisoformat(str(o["release"])).toordinal() for o in own])
            b.app = [int(o["apps"][0]) if o.get("apps") else None for o in own]
            b.traits = np.array([bool(x) for x in self.items])
            b.whole = {"genre": b.slots[b.genre != ""], "trait": b.slots[b.traits], "developer": b.slots[b.dev != ""]}
            b.wholep = {"genre": b.power[b.genre != ""], "trait": b.power[b.traits], "developer": b.power[b.dev != ""]}
            b.wholeg = {k: (v > 0).sum(axis=0) for k, v in b.whole.items()}
            b.whole = {k: v.sum(axis=0).astype(float) for k, v in b.whole.items()}
            b.wholep = {k: v.sum(axis=0).astype(float) for k, v in b.wholep.items()}
            b.known = {k: v / np.maximum(b.total, 1) for k, v in b.whole.items()}
            w = b.recent(self.p["trend_window"])
            b.shift = {k: shifted(v[w]) for k, v in b.known.items()}
            self.boards[scope] = b

    def segments(self, b: Board) -> list[tuple[str, list[str], np.ndarray]]:
        """(type, items, indices of the games ever seen on this board)"""
        ever = np.flatnonzero(b.on.any(axis=1))
        out = []
        for g in sorted(set(b.genre[ever]) - {""}):
            out.append(("genre", [g], ever[b.genre[ever] == g]))
        has = defaultdict(list)
        for i in ever:
            for x in self.items[i]:
                has[x].append(i)
        for x in sorted(has):
            out.append((self.tax[x]["dimension"], [x], np.array(has[x])))
        for d, n in sorted(Counter(b.dev[ever]).items()):
            if d and n >= 3:
                out.append(("developer", ["dev:" + d], ever[b.dev[ever] == d]))
        if b.scope == "all":
            pairs: dict[tuple, list[int]] = defaultdict(list)
            for i in ever:
                xs = sorted(self.items[i])
                for a, c in itertools.combinations(xs, 2):
                    if frozenset((a, c)) not in self.same and self.tax[a].get("parent_key") != c and self.tax[c].get("parent_key") != a:
                        pairs[(a, c)].append(i)
                if b.genre[i]:
                    for a in xs:
                        pairs[(b.genre[i], a)].append(i)
            big = sorted((k for k, v in pairs.items() if len(v) >= 8), key=lambda k: (-len(pairs[k]), k))[:400]
            out += [("hybrid", list(k), np.array(pairs[k])) for k in sorted(big)]
        return out

    def measure(self, b: Board, typ: str, items: list[str], idx: np.ndarray) -> dict | None:
        p, g = self.p, self.p["gates"]
        fam = "genre" if typ == "genre" else "developer" if typ == "developer" else "trait"
        slots, power = b.slots[idx], b.power[idx]
        s, w = slots.sum(axis=0).astype(float), b.whole[fam]
        on = b.on[idx]
        games = on.sum(axis=0)
        if not games[-1] and b.n < g["movement"]:
            return None
        dev = b.dev[idx]
        share, strength = s / np.maximum(w, 1), power.sum(axis=0) / np.maximum(b.wholep[fam], 1e-9)
        bestr = b.best[idx]
        old = b.days[None, :] - b.release[idx][:, None]
        fresh = (on & (old <= 30) & (old >= -1)).sum(axis=0)
        code = np.unique(dev, return_inverse=True)[1]
        by = np.zeros((code.max(initial=0) + 1, b.n))
        np.add.at(by, code, slots)
        conc = ((by / np.maximum(by.sum(axis=0), 1)) ** 2).sum(axis=0).tolist()
        t, y = b.days, logshare(s, w)
        rec = b.recent(p["trend_window"])
        r = {"seg_key": seg_key(b.scope, items), "scope": b.scope, "seg_type": typ, "items": items,
             "name": " + ".join(x[4:] if x.startswith("dev:") else self.tax.get(x, {}).get("label", x) for x in items), "games": int(games[-1]), "developers": len({d for d, o in zip(dev, on[:, -1]) if o and d}),
             "countries": len(set().union(*(b.now_in[i] for i in idx[on[:, -1]]))) if on[:, -1].any() else 0, "days": b.n, "share": rnd(share[-1], 6), "strength": rnd(min(strength[-1], 1), 6),
             "trend": "unknown", "growth": None, "growth_lo": None, "growth_hi": None, "change_pp": None, "velocity": None, "acceleration": None, "driver": None, "stage_since": None}
        top = idx[np.lexsort((idx, bestr[:, -1], -power[:, -1]))][:6]
        r["top_games"] = [b.app[i] for i in top if b.on[i, -1] and b.app[i]]
        now = slots[:, -1]
        d = {"first_day": day(t[0]), "last_day": day(t[-1]), "coverage": rnd(b.coverage, 3), "known_share": rnd(b.known[fam][-1], 3), "games_seen": len(idx),
             "top_game_share": rnd(now.max() / max(now.sum(), 1), 3), "hhi": rnd(conc[-1], 3),
             "tops": {str(k): int((bestr[:, -1] <= k).sum()) for k in (10, 25, 50, 100)}, "median_best": rnd(np.median(bestr[on[:, -1], -1]), 1) if on[:, -1].any() else None,
             "entrants": int(b.entrant[idx].sum()), "returns": int(b.back[idx].sum()), "exits": int(b.gone[idx].sum()), "new_releases": int(fresh[-1])}
        gr = [self.growth.get(int(self.C[i]["concept_id"]), {}).get(b.store) for i in idx]
        gr = [x for x in gr if x is not None]
        d["ratings"] = {"games": len(gr), "weekly_change": rnd(pct(float(np.median(gr)) * 7), 4) if len(gr) >= p["min_games"] else None}
        warn = []
        # what we did, not what the market did
        blocked = b.shift[fam] > p["coverage_jump"]
        if blocked:
            warn.append("collection_change")
        # a group that has almost left the charts was still a group at the start of the period
        q = max(1, len(rec) // 4)
        was = on[:, rec[:q]].any(axis=1) if len(rec) >= g["movement"] else np.zeros(len(idx), bool)
        size = max(r["games"], int(np.median(games[rec[:q]])) if was.any() else 0)
        devs = max(r["developers"], len({x for x, o in zip(dev, was) if o and x}))
        f = {"days": b.n, "coverage": b.coverage, "games": size, "developers": devs, "blocked": blocked, "growth": 0.0, "driver": None, "accelerating": False,
             "earlier_drop": None, "saturation": None, "volatility": None, "games_moving": 0, "developers_moving": 0,
             "new_share": float(np.mean((b.last - b.release[idx]) <= 365)) if len(idx) else 0.0}
        if b.n >= 2:
            r["change_pp"] = rnd((share[-1] - share[0]) * 100, 3)
        enough = size >= p["min_games"] and devs >= (1 if typ == "developer" else p["min_developers"]) and s[rec].mean() >= p["min_positions"] if len(rec) else False
        if ready(b, g["movement"], p) and enough:
            c = contributors(slots[:, rec], w[rec], dev, p)
            c.pop("_order")
            d["contributors"] = c
            r["driver"] = c["driver"]
            f.update(driver=c["driver"], games_moving=c["games_moving"], developers_moving=c["developers_moving"])
        if ready(b, g["direction"], p) and enough and len(rec) >= g["direction"]:
            tr, yr = t[rec], y[rec]
            x = tm.direction(tr, yr)
            r["_p"] = x["p"]
            r.update(growth=rnd(pct(x["slope"] * 7)), growth_lo=rnd(pct(x["lo"] * 7)) if x["lo"] is not None else None, growth_hi=rnd(pct(x["hi"] * 7)) if x["hi"] is not None else None)
            half = max(1, len(rec) // 4)
            r["change_pp"] = rnd((share[rec][-half:].mean() - share[rec][:half].mean()) * 100, 3)
            r["_total"] = pct(x["slope"] * (tr[-1] - tr[0]))
            f.update(growth=r["growth"], volatility=tm.mad(np.diff(yr)))
            d["direction"] = {"window": p["trend_window"], "days": len(rec), "p": rnd(x["p"]), "p_mann_kendall": rnd(x["p_mk"]), "carry_over": rnd(x["rho"], 2), "noise": rnd(x["noise"]),
                              "straight_line": rnd(pct(x["ols"] * 7)), "outlier_effect": rnd(tm.outlier_shift(tr, yr) * 7), "volatility": rnd(f["volatility"]), "total_change": rnd(r["_total"])}
            d["windows"] = {}
            for k in p["windows"]:
                i = b.recent(k)
                if len(i) >= 7 and len(i) >= 0.7 * k:
                    d["windows"][str(k)] = {"weekly": rnd(pct(tm.sen(t[i], y[i])["slope"] * 7)), "points": rnd((share[i][-3:].mean() - share[i][:3].mean()) * 100, 3), "days": len(i)}
            spans = {k: tm.ewma(t, y, k) for k in p["spans"]}
            slow = 30 if b.n >= 30 else 14
            gap = spans[7] - spans[slow]
            kind, at = tm.crossover(gap, p["crossover_days"])
            d["averages"] = {"fast_vs_slow": rnd(pct(gap[-1])), "slow_days": slow, "crossover": kind, "crossover_day": day(t[at]) if at is not None else None, "above_share": rnd(float(np.mean((spans[3] - spans[14])[-14:] > 0)), 2)}
            sp = tm.spikes(t, y)
            d["spikes"] = [[day(t[i]), day(t[j])] for i, j in sp][-3:]
        if ready(b, g["acceleration"], p) and enough and "direction" in d:
            a = acceleration(t, y, d["direction"]["noise"] or 0)
            r["velocity"], r["acceleration"] = rnd(a["now"]), rnd(a["change"])
            d["acceleration"] = {k: rnd(v) if isinstance(v, float) else v for k, v in a.items()}
            f["accelerating"] = a["supported"] and a["change"] > 0
        if ready(b, g["cusum"], p) and enough:
            m = min(b.n - 14, 28)
            c = tm.cusum(y[-(m + 14):], m)
            off = b.n - (m + 14)
            r["_cp"] = c["p"]
            d["cusum"] = {"side": "up" if c["side"] > 0 else "down", "p": rnd(c["p"], 5), "changed_on": day(t[off + min(c["start"], m + 13)]), "noticed_on": day(t[off + c["detected"]]) if c["detected"] is not None else None,
                          "active": c["active"], "reference_days": m, "watched_days": 14}
        if ready(b, g["change_points"], p) and enough:
            i = b.recent(90)
            before = {x["changed_on"]: x for x in (self.ctx.get("changes") or {}).get(r["seg_key"]) or []}
            d["changes"] = []
            for c in tm.change_points(t[i], y[i]):
                on_day = t[i][c]
                known = next((x for k, x in before.items() if abs(dt.date.fromisoformat(k).toordinal() - on_day) <= 2), None)
                art = any(abs(dt.date.fromisoformat(str(e["day"])).toordinal() - on_day) <= 2 for e in self.events if e["blocks"] and e["scope"] in (b.scope, "everything"))
                d["changes"].append({"changed_on": day(on_day), "found_on": known["found_on"] if known else day(t[-1]), "change": rnd(pct(y[i][c:c + 14].mean() - y[i][max(0, c - 14):c].mean())), "our_collection": art})
        if ready(b, g["saturation"], p) and enough and typ != "developer":
            sat = saturation(b, idx, b.wholeg[fam].astype(float), power.sum(axis=0), b.wholep[fam], fresh, conc, (self.ctx.get("similarity") or {}).get(r["seg_key"]) or [], p)
            d["saturation"] = {k: rnd(v) if isinstance(v, float) else v for k, v in sat.items()}
            f["saturation"] = sat["level"]
        if ready(b, g["persistence"], p):
            ent = [(b.first_seen[i], i) for i in idx if b.first_seen[i] > 0]
            if len(ent) >= 8:
                tt, ev = [], []
                for j, i in ent:
                    out = np.flatnonzero(~b.on[i, j:])
                    ev.append(len(out) > 0)
                    tt.append(b.days[j + out[0]] - b.days[j] if len(out) else b.last - b.days[j] + 1)
                km = tm.kaplan_meier(np.array(tt), np.array(ev))
                stay = [x for x in km if x[0] <= 7]
                d["staying"] = {"newcomers": len(ent), "after_7_days": rnd(stay[-1][1] if stay else 1.0, 3)}
        if ready(b, g["resurgence"], p) and enough:
            e = tm.ewma(t, y, 14)
            lo = int(e.argmin())
            hi = int(e[:lo + 1].argmax())
            drop = 1 - math.exp(e[lo] - e[hi])
            if drop >= 0.3 and lo - hi >= 14 and lo < b.n - 7:
                fall = tm.direction(t[hi:lo + 1], y[hi:lo + 1])       # a real fall, not the usual wandering
                if fall["p"] <= p["fdr"] and fall["slope"] < 0:
                    f["earlier_drop"] = drop
        if b.scope == "all" and typ != "developer":
            v = self.vecs.get("all") or {}
            new = [v[int(self.C[i]["concept_id"])] for i in idx if b.last - b.release[i] <= 365 and int(self.C[i]["concept_id"]) in v]
            d["similarity"] = rnd(gaps.density(np.array(new), 5), 4) if len(new) >= 8 else None
        if b.n < g["direction"]:
            warn.append("short_history")
        if r["games"] < 10:
            warn.append("few_games")
        if r["driver"] in ("single_game", "single_publisher"):
            warn.append(r["driver"])
        elif d["top_game_share"] >= p["single_share"] and r["games"] > 1:
            warn.append("one_game_dominates")
        if b.known[fam][-1] < 0.6:
            warn.append("many_unclassified")
        extra = sum(1 for i in self.held if set(x for x in items if not x.startswith("genre_")) <= set(self.C[i]["items_supported"])) if b.store == APPLE and fam == "trait" else 0
        d["genre_list_only_games"] = extra
        r["warnings"], r["detail"], r["_f"], r["_b"], r["_idx"] = warn, d, f, b, idx
        n = min(b.n, 120)
        r["series"] = {"share": [rnd(x, 5) for x in share[-n:]], "strength": [rnd(x, 5) for x in strength[-n:]], "games": games[-n:].tolist(), "top25": (bestr <= 25).sum(axis=0)[-n:].tolist(),
                       "in": b.entrant[idx].sum(axis=0)[-n:].tolist(), "back": b.back[idx].sum(axis=0)[-n:].tolist(), "out": b.gone[idx].sum(axis=0)[-n:].tolist(), "new": fresh[-n:].tolist(), "hhi": [rnd(x, 3) for x in conc[-n:]]}
        r["_y"] = y
        r["_day"] = {"share": rnd(share[-1], 6), "strength": rnd(min(strength[-1], 1), 6), "games": int(games[-1]), "developers": r["developers"], **{f"top{k}": int(d["tops"][str(k)]) for k in (10, 25, 50, 100)},
                     "entrants": int(b.entrant[idx, -1].sum()) if b.n > 1 else None, "returns": int(b.back[idx, -1].sum()) if b.n > 1 else None, "exits": int(b.gone[idx, -1].sum()) if b.n > 1 else None,
                     "new_releases": int(fresh[-1]), "similarity": d.get("similarity")}
        return r

    def find_events(self) -> None:
        """Changes of our collection. Only 'blocks' = true hides a trend; the others are already handled by the method."""
        ev = []
        starts = {b.scope: b.first for b in self.boards.values()}
        for c, d in (self.ctx.get("charts") or {}).items():
            st, land, _ = c.split(":", 2)
            sc = f"market:{st}:{land}" if st == APPLE else f"store:{st}"
            if sc in starts and dt.date.fromisoformat(d).toordinal() > starts[sc]:
                ev.append({"day": d, "kind": f"chart_added:{c}", "scope": sc, "detail": f"The chart {c} was added. It is left out until it covers {self.p['panel_share']:.0%} of the days.", "blocks": False})
        prev = None
        for x in self.ctx.get("classifiers") or []:
            if prev:
                ev.append({"day": x["day"], "kind": "classifier_changed:" + str(x["version"])[-20:], "scope": "everything", "detail": "The trait suggestions were computed in a new way. Today's traits are used for every past day.", "blocks": False})
            prev = x
        for x in self.ctx.get("genre_lists") or []:
            ev.append({"day": x["day"], "kind": "genre_lists_read", "scope": "all", "detail": f"{x['n']} Apple genre lists read. Their games are not chart positions and enter no trend.", "blocks": False})
        for b in self.boards.values():
            for d in b.missing:
                ev.append({"day": day(d), "kind": "missing_day", "scope": b.scope, "detail": "Not every chart could be read on this day. The day is a gap, not a zero.", "blocks": False})
            for k, v in b.shift.items():
                if v > self.p["coverage_jump"] and b.n > 1:
                    w = b.recent(self.p["trend_window"])
                    j = w[1:][int(np.abs(np.diff(b.known[k][w])).argmax())]
                    ev.append({"day": day(b.days[j]), "kind": f"known_share_changed:{k}", "scope": b.scope, "detail": f"The share of positions whose {k} we know moved by {v * 100:.0f} points. No direction is shown for this group of results.", "blocks": True})
        self.events = ev

    def run(self) -> None:
        p, g = self.p, self.p["gates"]
        self.find_events()
        state = self.ctx.get("state") or {}
        self.state = []
        for b in self.boards.values():
            rows = [r for typ, items, idx in self.segments(b) if (r := self.measure(b, typ, items, idx))]
            if b.scope != "all":
                rows = [r for r in rows if r["seg_type"] != "developer" or r["games"] >= 3]
            # corrected for the number of groups tested: per scope, for genres, traits, combinations and developers
            for key, out in (("_p", "q"), ("_cp", "cq")):
                for fam in (("genre",), KINDS, ("hybrid",), ("developer",)):
                    t = [r for r in rows if key in r and r["seg_type"] in fam]
                    for r, q in zip(t, tm.bh([r[key] for r in t])):
                        r["_" + out] = q
            for typ in {r["seg_type"] for r in rows}:
                xs = sorted(r["share"] for r in rows if r["seg_type"] == typ)
                for r in rows:
                    if r["seg_type"] == typ:
                        r["_f"]["size"] = (np.searchsorted(xs, r["share"], side="right") - 0.5) / len(xs)
            for r in rows:
                f, d = r["_f"], r["detail"]
                if "_q" in r:
                    hit = r["_q"] <= p["fdr"] and abs(r["_total"]) >= p["min_change"] and not f["blocked"]
                    r["trend"] = "unclear" if not hit else "up" if r["growth"] > 0 else "down"
                    d["direction"]["q"] = rnd(r["_q"])
                if "_cq" in r:
                    d["cusum"]["alarm"] = bool(r["_cq"] <= p["fdr"] and d["cusum"]["active"] and not f["blocked"])
                    d["cusum"]["q"] = rnd(r["_cq"], 5)
                f["trend"] = r["trend"]
                stage, why = lifecycle(f, p)
                s = confirm(state.get(r["seg_key"]), stage, day(b.last), int(p["stage_confirm_days"]))
                r["stage"], r["stage_since"] = s["stage"], str(s["stage_since"])
                if r["stage"] not in ("insufficient_data", "inconclusive") and stage == "insufficient_data":
                    r["stage"] = "insufficient_data"
                d["why"], d["measured_stage"], d["candidate"] = why, stage, [s["candidate"], s["candidate_days"]] if s.get("candidate") else None
                n, k = b.n, r["games"]
                r["quality"] = "none" if n < g["movement"] else "high" if n >= 60 and k >= 20 and b.coverage >= 0.85 and r["developers"] >= 10 else "medium" if n >= 28 and k >= 10 and r["developers"] >= 5 else "low"
                if d.get("saturation", {}).get("level") == "high":
                    r["warnings"].append("saturation")
                if stage != "insufficient_data" or r["seg_key"] in state:
                    self.state.append({"seg_key": r["seg_key"], **{k: v for k, v in s.items()}})
            self.rows += rows
            self.breakouts(b)
        self.markets()

    # --- between markets ---------------------------------------------------------------------------
    def markets(self) -> None:
        p, g = self.p, self.p["gates"]
        by = {(r["scope"], tuple(sorted(r["items"]))): r for r in self.rows}
        apple = [s for s in self.boards if s.startswith("market:")]
        tests = []
        for r in [x for x in self.rows if x["scope"] == "all" and x["seg_type"] not in ("hybrid", "developer")]:
            k = tuple(sorted(r["items"]))
            m = {s: by[(s, k)] for s in self.boards if s != "all" and (s, k) in by}
            r["detail"]["markets"] = {s: {"share": x["share"], "games": x["games"], "trend": x["trend"], "growth": x["growth"], "days": x["days"]} for s, x in m.items()}
            up = [s for s in apple if s in m and m[s]["trend"] == "up"]
            r["detail"]["markets_up"] = len(up)
            here = {s: x for s, x in m.items() if s in apple}
            long = {s: x for s, x in here.items() if ready(x["_b"], g["direction"], p) and max(x["series"]["games"]) >= p["min_games"]}      # one or two games are not an arrival
            if len(long) >= 2:
                level = float(np.median([np.exp(x["_y"]).max() for x in long.values()])) / 2
                r["detail"]["arrival"] = {"level": rnd(level, 5), "markets": {s: {**a, "day": day(a["day"])} if "day" in (a := tm.adoption(x["_b"].days, np.exp(x["_y"]), level)) else a for s, x in long.items()}}
            far = [s for s, x in here.items() if ready(x["_b"], g["lead_lag"], p) and x["games"] >= p["min_games"]]
            for a, c in itertools.combinations(far, 2):
                A, B = here[a], here[c]
                both, ia, ib = np.intersect1d(A["_b"].days, B["_b"].days, return_indices=True)
                if len(both) >= g["lead_lag"]:
                    tests.append((r, a, c, tm.lead_lag(A["_y"][ia], B["_y"][ib], seed=len(tests) + 1)))
        for (r, a, c, x), q in zip(tests, tm.bh([t[3]["p"] for t in tests])):
            if q <= p["fdr"] and x["r"] > 0 and x["lag"] != 0:
                first, then = (a, c) if x["lag"] > 0 else (c, a)
                r["detail"].setdefault("lead_lag", []).append({"first": first, "then": then, "days": abs(x["lag"]), "r": rnd(x["r"], 2), "q": rnd(q, 3)})
        self.pairs_tested = len(tests)

    # --- single games --------------------------------------------------------------------------------
    def breakouts(self, b: Board) -> None:
        p = self.p
        if b.scope.startswith("market:"):
            return
        now = np.flatnonzero(b.on[:, -1])
        age = b.last - b.release
        power = b.power.sum(axis=1)
        k = max(1, min(3, b.n // 3))
        lp = np.log(b.power + 1e-4)
        rise = lp[:, -k:].mean(axis=1) - lp[:, :k].mean(axis=1)
        long = ready(b, p["breakout_min_days"], p)
        z = np.full(len(rise), np.nan)
        if long and len(now) >= 30:
            z[now] = (rise[now] - np.median(rise[now])) / max(tm.mad(rise[now]), 0.05)
        out = []
        upd = {int(a): d for a, d in (self.ctx.get("updated") or {}).items()}
        def place(i, among):
            x = np.sort(b.power[among, -1])
            return rnd((np.searchsorted(x, b.power[i, -1], side="right") - 0.5) / len(x), 3) if len(among) >= p["breakout_peers"] else None
        for i in now:
            new = bool(age[i] <= p["breakout_new_days"])
            on = b.on[i]
            if not new and not (np.isfinite(z[i]) and z[i] >= 2):
                continue
            if b.app[i] is None:
                continue
            f = int(b.first_seen[i])
            since = b.n - f
            stay = float(on[f:].mean())
            u = upd.get(b.app[i])
            updated = u is not None and b.last - dt.date.fromisoformat(str(u)).toordinal() <= 14
            hist = int(np.flatnonzero(on)[0]) < b.n - 7 and not on[-7:-3].any() if b.n >= 10 else False
            kind = "new_release" if new else "returning" if hist else "after_update" if updated else "unexplained"
            gap = sorted(np.flatnonzero(on))
            brief = b.n >= 7 and len(gap) <= 3
            pg = place(i, now[b.genre[now] == b.genre[i]]) if b.genre[i] else None
            pa = place(i, now[age[now] <= 90]) if age[i] <= 90 else None
            same = now[(b.dev[now] == b.dev[i]) & (now != i)] if b.dev[i] else np.zeros(0, int)
            best = b.best[i]
            status = "watching"
            strong = max(pg or 0, pa or 0) >= p["breakout_percentile"]
            if long and since >= p["breakout_min_days"] and stay >= p["breakout_persistence"] and strong and not brief:
                status = "candidate"
                if b.n >= p["breakout_confirm_days"] and since >= p["breakout_confirm_days"] and (np.isfinite(z[i]) and z[i] >= 3 or new and stay >= 0.9):
                    status = "breakout"
            ctry = b.lands[i]
            season = dt.date.fromordinal(int(b.last))
            det = {"days": b.n, "days_seen": int(on.sum()), "present_since": day(b.days[f]), "from_start": f == 0, "best_now": int(best[-1]), "best_first": int(best[f]), "countries_now": int(ctry[-1]), "countries_first": int(ctry[f]),
                   "positions": int(b.slots[i, -1]), "place_in_genre": pg, "place_among_new": pa, "other_games_of_developer": len(same), "developer_median_best": rnd(np.median(b.best[same, -1]), 0) if len(same) else None,
                   "age_days": int(age[i]) if np.isfinite(age[i]) else None, "release": day(b.release[i]) if np.isfinite(b.release[i]) else None, "updated": str(u) if u else None, "staying": rnd(stay, 2),
                   "rise": rnd(z[i], 2), "rating_growth": rnd(pct(g7 * 7)) if (g7 := self.growth.get(int(self.C[i]["concept_id"]), {}).get(b.store)) is not None else None,
                   "genre": b.genre[i] or None, "traits": sorted(self.items[i])[:6], "holiday_period": season.month == 12 and season.day >= 10 or season.month == 1 and season.day <= 7,
                   "history": [None if not np.isfinite(x) else int(x) for x in best[-60:]], "brief": brief}
            out.append({"scope": b.scope, "app_id": b.app[i], "status": status, "kind": "brief_spike" if brief and not new else kind, "detail": det, "_o": (-("watching", "candidate", "breakout").index(status), -float(b.power[i, -1]), b.app[i])})
        out.sort(key=lambda x: x["_o"])
        self.games += [{**{k: v for k, v in x.items() if k != "_o"}, "position": n + 1} for n, x in enumerate(out[:60])]

    # --- forecasts ----------------------------------------------------------------------------------
    def forecasts(self) -> tuple[list[dict], list[dict]]:
        p = self.p
        b = self.boards.get("all")
        need = p["gates"]["forecast"]
        if b is None or not ready(b, need, p) or b.missing and max(b.missing) > b.last - need and b.coverage < 0.9:
            return [{"horizon": h, "state": "not_enough_history", "days": b.n if b else 0, "days_needed": need} for h in p["forecast_horizons"]], []
        rows = [r for r in self.rows if r["scope"] == "all" and r["seg_type"] not in ("hybrid", "developer") and r["games"] >= p["min_games"] and not r["_f"]["blocked"]]
        full = np.arange(b.days[0], b.last + 1)
        def daily(y):
            return y[np.searchsorted(b.days, full, side="right") - 1]          # a missing day keeps the last known value, for the forecasts only
        # The test may only see what was written down on each day: today's view of an old day already contains
        # games and traits we learned about later (docs/DATASET.md, point in time).
        rec = {k: {dt.date.fromisoformat(str(d)).toordinal(): s for d, s in v if s is not None} for k, v in (self.ctx.get("recorded") or {}).items()}
        have = {r["seg_key"]: [d for d in full if d in rec.get(r["seg_key"], {})] for r in rows}
        rows = [r for r in rows if have[r["seg_key"]] and full[-1] - have[r["seg_key"]][0] + 1 >= need and len(have[r["seg_key"]]) >= 0.9 * need]
        if not rows:
            return [{"horizon": h, "state": "not_enough_history", "days": max((len(x) for x in have.values()), default=0), "days_needed": need, "basis": "recorded"} for h in p["forecast_horizons"]], []
        def written(r):
            at = np.array(have[r["seg_key"]])
            y = np.log(np.maximum([rec[r["seg_key"]][d] for d in at], 1e-6))
            return y[np.searchsorted(at, np.arange(at[0], full[-1] + 1), side="right") - 1]
        ys = [written(r) for r in rows]
        evals, new = [], []
        for h in p["forecast_horizons"]:
            e = tm.evaluate(ys, h)
            evals.append({k: rnd(v) if isinstance(v, float) else v for k, v in e.items() if k != "models"} | {"models": {m: {k: rnd(x) if isinstance(x, float) else x for k, x in v.items()} for m, v in e.get("models", {}).items()}})
            if e["state"] == "not_enough_history":
                continue
            for r, y in zip(rows, ys):
                v = tm.MODELS[e["model"]](y, h)
                w = e["width"] * max(float(np.mean(np.abs(np.diff(y)))), 1e-6)
                lo, mid, hi = (min(max(math.exp(x), 0.0), 1.0) for x in (v - w, v, v + w))
                new.append({"seg_key": r["seg_key"], "horizon": h, "model": e["model"], "value": mid, "low": min(lo, mid), "high": max(hi, mid), "last_value": min(math.exp(y[-1]), 1.0)})
                if e["state"] == "beats_baseline":
                    r["detail"].setdefault("forecast", {})[str(h)] = {"value": rnd(mid, 5), "low": rnd(lo, 5), "high": rnd(hi, 5), "model": e["model"]}
        return evals, new

    # --- readiness and alerts --------------------------------------------------------------------------
    def maturity(self, evals: list[dict], ratings: int) -> dict:
        out = []
        for key, label, _ in METHODS:
            need = int(self.p["gates"][key])
            per = {}
            for s, b in self.boards.items():
                ok = ready(b, need, self.p)
                per[s] = {"have": b.n, "state": "ready" if ok else "waiting", "earliest": None if ok else day(b.last + max(need - b.n, 1))}
            missing = []
            main = per.get("all") or next(iter(per.values()), None)
            state = main["state"] if main else "waiting"
            if key == "forecast" and state == "ready" and not any(e["state"] == "beats_baseline" for e in evals):
                state, missing = "tested_not_reliable", ["No model beats the simple forecast 'nothing changes' yet."]
            if key == "adoption_curve" and state == "ready":
                n = sum(a.get("state") == "reached" for r in self.rows for a in (r["detail"].get("arrival") or {}).get("markets", {}).values())
                if n < 10:
                    state, missing = "waiting", [f"{n} of 10 observed arrivals"]
            out.append({"key": key, "label": label, "need": need, "have": main["have"] if main else 0, "state": state, "earliest": main["earliest"] if main else None, "missing": missing, "scopes": per})
        out.append({"key": "ratings", "label": "Growth of rating counts", "need": 7, "have": None, "state": "ready" if ratings >= 30 else "waiting", "earliest": None,
                    "missing": [] if ratings >= 30 else [f"{ratings} games have two readings at least a week apart; 30 are needed"], "scopes": {}})
        return {"methods": out}

    def alerts(self, mat: dict) -> list[dict]:
        out = []
        def add(kind, subject, scope, title, method, evidence, confidence, apps=(), opps=()):
            out.append({"kind": kind, "subject": subject, "scope": scope, "title": title, "method": method, "evidence": evidence, "confidence": confidence, "app_ids": [a for a in apps if a], "opp_keys": list(opps)})
        old = self.ctx.get("state") or {}
        for r in self.rows:
            d, b = r["detail"], r["_b"]
            if b.missing and b.missing[-1] == b.last:
                continue                                     # never on a day with missing charts
            just = r["seg_key"] in old and r["stage"] != old[r["seg_key"]]["stage"]
            ev = {"weekly_change": r["growth"], "games": r["games"], "developers": r["developers"], "days": r["days"], "why": d["why"]}
            conf = {"high": "high", "medium": "medium"}.get(r["quality"], "low")
            opp = opp_keys(r["items"]) if r["scope"] == "all" else []
            if just and r["stage"] == "emerging":
                add("emerging", r["seg_key"], r["scope"], f"{r['name']} is emerging", "Life-cycle stage, confirmed on three days", ev, conf, r["top_games"], opp)
            elif just and r["stage"] == "accelerating":
                add("accelerating", r["seg_key"], r["scope"], f"{r['name']} is speeding up", "Life-cycle stage, confirmed on three days", ev, conf, r["top_games"], opp)
            elif just and r["stage"] == "saturating":
                add("saturation", r["seg_key"], r["scope"], f"{r['name']} shows signs of a full market", "Saturation signs, confirmed on three days", {**ev, "signs": d.get("saturation", {}).get("signs")}, conf, r["top_games"], opp)
            elif just and {old[r["seg_key"]]["stage"], r["stage"]} & {"declining"} and {old[r["seg_key"]]["stage"], r["stage"]} & {"growing", "emerging", "accelerating", "resurging"}:
                add("reversal", r["seg_key"], r["scope"], f"{r['name']} changed direction", "Life-cycle stage, confirmed on three days", {**ev, "before": old[r["seg_key"]]["stage"]}, conf, r["top_games"], opp)
            for s, a in ((d.get("arrival") or {}).get("markets") or {}).items():
                if a.get("state") == "reached" and (d["markets"].get(s) or {}).get("trend") == "up" and dt.date.fromisoformat(a["day"]).toordinal() > b.last - 7 and b.n >= self.p["gates"]["lifecycle"]:
                    add("regional", r["seg_key"] + ">" + s, s, f"{r['name']} arrived in {s.split(':')[-1].upper()}", "Passed half of its usual share in the other markets and stayed for three days", {"level": d["arrival"]["level"], "since": a["day"], **ev}, conf, r["top_games"], opp)
        for x in [x for x in self.games if x["status"] == "breakout" and x["position"] <= 5]:      # the five strongest of a store, not every one
            add("breakout", f"{x['scope']}:{x['app_id']}", x["scope"], "Unusually strong game", "Chart strength against games of the same genre and age", {k: x["detail"][k] for k in ("best_now", "countries_now", "staying", "place_in_genre", "place_among_new", "days")}, "medium", [x["app_id"]])
        for x in self.ctx.get("improved") or []:
            add("evidence", x["opp_key"], "all", f"Better evidence for {x['name']}", "Higher status on two days in a row", {"from": x["from"], "to": x["to"]}, "medium", opps=[x["opp_key"]])
        was = {m["key"]: m["state"] for m in ((self.ctx.get("maturity") or {}).get("methods") or [])}
        for m in mat["methods"]:
            if was.get(m["key"]) and was[m["key"]] != "ready" and m["state"] == "ready":
                add("metric_available", m["key"], "all", f"Now available: {m['label']}", "Enough complete chart days", {"days": m["have"], "needed": m["need"]}, "high")
        return out


def run(store) -> dict:
    t0 = time.time()
    ing = store.rpc("trend_ingest", {}) or {}
    ctx = store.rpc("trend_context", {}) or {}
    p = ctx["config"]["params"]
    today = dt.date.fromisoformat(str(ctx["today"]))
    panel = read_panel(store, (today - dt.timedelta(days=int(p["window_days"]))).isoformat())
    if not panel:
        return {"skipped": "no complete ranking chart yet"}
    gctx = store.rpc("gap_context", {}) or {}
    cohort = store.rpc("score_cohort", {}) or {}
    concepts = gaps._paged(store, "gap_concepts")
    growth = {int(r["concept_id"]): r["growth"] for r in gaps._paged(store, "score_rating_growth")}
    by_app = {int(a): (int(c["concept_id"]), st) for c in concepts for st, x in (c.get("per_store") or {}).items() for a in x["apps"]}
    vecs = gaps.concept_vectors(store, gctx.get("embedding_model"), by_app)
    only = {int(x) for x in cohort.get("genre_only") or []}
    held = {i for i, c in enumerate(concepts) if int(c["concept_id"]) in only}
    read_s = time.time() - t0
    e = Engine(concepts, panel, ctx, gctx, growth, vecs, held)
    e.run()
    evals, new_fc = e.forecasts()
    ratings = sum(int(x) for x in ((gctx.get("history") or {}).get("rating_repeat_games") or {}).values())
    mat = e.maturity(evals, ratings)
    al = e.alerts(mat)
    last = max(b.last for b in e.boards.values())
    scopes = {s: {"store": b.store, "store_name": STORE_NAMES.get(b.store, b.store), "days": [day(x) for x in b.days[-120:]], "complete_days": b.n, "first_day": day(b.first), "last_day": day(b.last), "missing": [day(x) for x in b.missing],
                  "coverage": rnd(b.coverage, 3), "charts": len(b.charts), "left_out": b.left_out, "known": {k: [rnd(x, 3) for x in v[-120:]] for k, v in b.known.items()},
                  "games": int(b.on[:, -1].sum()), "entrants": b.entrant.sum(axis=0)[-120:].tolist(), "returns": b.back.sum(axis=0)[-120:].tolist(), "exits": b.gone.sum(axis=0)[-120:].tolist(),
                  "genre_list_only": int(sum(b.on[i].any() for i in e.held))} for s, b in e.boards.items()}
    stats = {"segments": len(e.rows), "by_type": dict(Counter(r["seg_type"] for r in e.rows)), "stages": dict(Counter(r["stage"] for r in e.rows)), "trends": dict(Counter(r["trend"] for r in e.rows)),
             "games": dict(Counter(f"{x['scope']}:{x['status']}" for x in e.games)), "market_pairs_tested": e.pairs_tested, "alerts_proposed": len(al), "genre_list_only_games": len(held), "read_s": round(read_s, 1), "ingest": ing,
             "events": len(e.events)}
    rid = store.rpc("trend_store", {"algorithm": ALGORITHM, "config_version": ctx["config"]["version"], "day": day(last), "scopes": scopes, "maturity": mat, "forecasts": evals})["run_id"]
    clean = [{k: v for k, v in r.items() if not k.startswith("_")} for r in e.rows]
    for i in range(0, len(clean), 250):
        store.rpc("trend_store", {"run_id": rid, "rows": clean[i:i + 250]})
    if e.games:
        store.rpc("trend_store", {"run_id": rid, "games": e.games})
    keep = [r for r in e.rows if r["games"] >= p["min_games"] and r["_b"].last == last]
    days = [{"seg_key": r["seg_key"], **r["_day"], "stage": STAGES.index(r["stage"])} for r in keep]
    stats["duration_s"] = round(time.time() - t0, 1)
    res = store.rpc("trend_store", {"run_id": rid, "finish": True, "stats": stats, "events": e.events, "days": days, "state": e.state, "alerts": al, "new_forecasts": new_fc})
    if not res["published"]:
        raise RuntimeError(f"trend run {rid} not published, integrity checks failed: { {k: v for k, v in res['integrity'].items() if v and k != 'segments'} }")
    return {**res, "algorithm": ALGORITHM, "day": day(last), **stats}
