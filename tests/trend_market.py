"""Synthetic markets for the trend tests. Nothing here ever reaches the production database."""
import datetime as dt
import json
import os
import re

import numpy as np

from tracker.intel import trends

START = dt.date(2027, 1, 1)
SQL = open(os.path.join(os.path.dirname(__file__), "..", "supabase", "migrations", "0028_trend_intelligence.sql"), encoding="utf-8").read()
PARAMS = json.loads(re.search(r"Initial settings \(Phase 3C.6\)', '(\{.*?\})'\)", SQL, re.S).group(1))
TAX = [{"attr_key": "genre_a", "dimension": "genre", "label": "A"}, {"attr_key": "genre_b", "dimension": "genre", "label": "B"}] + [
    {"attr_key": k, "dimension": "mechanic", "label": k.upper()} for k in ("m0", "m1", "m2", "m3", "m4", "m5", "m6", "m7", "m8", "m9", "x")]


class Market:
    """`n` games with a wandering strength on `lands` charts of `depth` places. Games of the trait "x" can be pushed."""

    def __init__(self, days=60, n=320, depth=60, lands=("us", "de", "fr"), seed=1, x_games=30, x_devs=20, wander=0.12, base_x=-0.6, store="apple_app_store"):
        g = np.random.default_rng(seed)
        self.g, self.days, self.n, self.depth, self.lands, self.store = g, days, n, depth, lands, store
        self.level = np.empty((n, days))
        self.level[:, 0] = g.normal(size=n)
        for d in range(1, days):
            self.level[:, d] = 0.985 * self.level[:, d - 1] + g.normal(size=n) * wander
        self.x = np.arange(x_games)
        self.dev = [f"x{i % x_devs}" if i < x_games else f"d{i % 150}" for i in range(n)]
        self.level[self.x] += base_x
        self.release = [START - dt.timedelta(days=int(k)) for k in g.integers(100, 1500, n)]
        self.traits = [sorted({"x"} if i < x_games else {f"m{int(k)}" for k in g.integers(0, 10, 2)}) for i in range(n)]
        self.offset = {c: g.normal(size=n) * 0.3 for c in lands}
        self.push = {c: np.zeros((n, days)) for c in lands}
        self.skip: set[tuple[int, str]] = set()         # (day, chart) that could not be read

    def lift(self, idx, by, lands=None):
        """by: function of the day number, or an array"""
        v = np.array([by(d) for d in range(self.days)]) if callable(by) else by
        for c in lands or self.lands:
            self.push[c][idx] += v
        return self

    def panel(self, until=None):
        out = []
        for d in range(until or self.days):
            for c in self.lands:
                name = f"{self.store}:{c}:top_free"
                if (d, name) in self.skip:
                    continue
                o = np.argsort(-(self.level[:, d] + self.offset[c] + self.push[c][:, d]), kind="stable")[: self.depth]
                out.append({"day": str(START + dt.timedelta(days=d)), "chart_id": name, "store_id": self.store, "country": c, "chart_type": "top_free", "app_ids": [int(i) + 1 for i in o], "ranks": None})
        return out

    def concepts(self):
        return [{"concept_id": i + 1, "app_ids": [i + 1], "items_supported": self.traits[i], "items_confirmed": [], "stores": [self.store], "per_store": {self.store: {
            "genre": "genre_a" if i % 2 else "genre_b", "developer": self.dev[i], "release": str(self.release[i]), "apps": [i + 1]}}} for i in range(self.n)]


def analyse(m, until=None, ctx=None, panel=None, held=(), concepts=None):
    c = {"config": {"version": 1, "params": PARAMS}, "charts": {}, "state": {}, **(ctx or {})}
    e = trends.Engine(concepts or m.concepts(), m.panel(until) if panel is None else panel, c, {"taxonomy": TAX}, {}, {}, set(held))
    e.run()
    return e


def seg(e, key="x", scope="all"):
    return next((r for r in e.rows if r["seg_key"] == trends.seg_key(scope, [key])), None)


def replay(m, first, last, ctx=None, step=1):
    """One run per day with the state carried on, as in production: (stage of x per day, every stage given to other traits)."""
    state, xs, others, p, C = {}, [], [], m.panel(), m.concepts()
    for d in range(first, last + 1, step):
        lim = str(START + dt.timedelta(days=d - 1))
        e = analyse(m, ctx={"state": state, **(ctx or {})}, panel=[r for r in p if r["day"] <= lim], concepts=C)
        state = {**state, **{s["seg_key"]: {k: str(v) if k in ("last_day", "stage_since") else v for k, v in s.items() if k != "seg_key"} for s in e.state}}
        r = seg(e)
        xs.append((d, r["stage"], r["trend"]))
        others += [(d, q["name"], q["stage"], q["trend"]) for q in e.rows if q["scope"] == "all" and q["seg_type"] in ("mechanic", "genre") and q["name"] != "X"]
    return xs, others
