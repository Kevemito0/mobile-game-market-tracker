"""The daily market briefing: plain sentences written by rules from our own observations (docs/UX.md).

No language model writes here and nothing is guessed. Each sentence has a kind:
  fact        counted from complete lists we collected
  estimate    a number our analyses worked out, with its uncertainty
  hypothesis  something worth looking at, not shown to be true
  gap         what we do not know, or what could mislead
Each sentence links to the page that shows the data behind it. Days are compared only between the same complete lists."""
from __future__ import annotations

import math
from collections import Counter, defaultdict
from datetime import date, datetime

METHOD = "brief1"
MIN_PLACES = 5            # smaller moves are everyday noise
MIN_GENRE_PLACES = 5      # a genre must win or lose this many places to be named
COUNTRY = {"us": "United States", "cn": "China", "gb": "United Kingdom", "de": "Germany", "fr": "France", "es": "Spain", "it": "Italy",
           "tr": "Türkiye", "jp": "Japan", "kr": "South Korea"}
STORE = {"apple_app_store": "App Store", "taptap_cn": "TapTap", "xiaomi_cn": "Xiaomi Store", "9game_cn": "9Game"}
TYPE = {"top_free": "Top Free", "top_paid": "Top Paid", "top_grossing": "Top Grossing", "hot": "Hot", "new": "New releases", "reserve": "Pre-registration", "pop": "Most played", "sell": "Best-selling",
        "in_app_event_reserve": "New versions", "exclusive": "Exclusive", "action": "Action", "game_top_list": "Game ranking"}
COHORT = {"ranking": "rankings", "genre_list": "Apple's genre lists (a test we run)", "new_release": "New Releases lists", "editorial": "Google Play's featured lists",
          "cross_store": "the other store's page of a known game", "similar": "similar-game links", "developer": "developer pages"}


def _n(n: int, word: str) -> str:
    return f"{n:,} {word}{'' if n == 1 else 's'}"


def _day(d: str) -> str:
    x = date.fromisoformat(d)
    return f"{x.day} {x:%b}"


def _label(c: dict) -> str:
    kind = TYPE.get(c["type"], c["type"].replace("_", " ").capitalize())
    return f"{COUNTRY.get(c['country'], c['country'].upper())} · {kind}" if c["store"] == "apple_app_store" else f"{STORE.get(c['store'], c['store'])} · {kind}"


def _ranks(d: dict) -> list[int]:
    """Ranks are only stored for a list with holes; otherwise the order is the rank."""
    return d.get("ranks") or list(range(1, len(d["apps"]) + 1))


def compare(ctx: dict) -> dict:
    """The two newest days most lists share, and what changed on each list between them."""
    charts = [c for c in ctx.get("charts") or [] if c.get("days")]
    if not charts:
        return {"day": None, "previous": None, "lists": [], "left_out": []}
    day = max(c["days"][0]["day"] for c in charts)
    seconds = Counter(c["days"][1]["day"] for c in charts if len(c["days"]) > 1 and c["days"][0]["day"] == day)
    previous = seconds.most_common(1)[0][0] if seconds else None
    lists, left_out = [], []
    for c in charts:
        now = c["days"][0]
        if now["day"] != day:
            left_out.append({"chart_id": c["chart_id"], "why": f"last complete list is from {_day(now['day'])}"})
            continue
        row = {**{k: c[k] for k in ("chart_id", "store", "country", "type")}, "now": dict(zip(_ranks(now), now["apps"])), "collected_at": now["collected_at"], "compared": False}
        if previous and len(c["days"]) > 1 and c["days"][1]["day"] == previous:
            old = dict(zip(c["days"][1]["apps"], _ranks(c["days"][1])))
            new = dict(zip(now["apps"], _ranks(now)))
            row.update(compared=True, hours=(datetime.fromisoformat(now["collected_at"]) - datetime.fromisoformat(c["days"][1]["collected_at"])).total_seconds() / 3600, entered=sorted((r, a) for a, r in new.items() if a not in old), left=sorted((r, a) for a, r in old.items() if a not in new),
                       moved=[(a, old[a], r) for a, r in new.items() if a in old and old[a] != r], before={r: a for a, r in old.items()})
        elif previous:
            left_out.append({"chart_id": c["chart_id"], "why": f"no complete list on {_day(previous)}"})
        lists.append(row)
    return {"day": day, "previous": previous, "lists": lists, "left_out": left_out}


def weight(old: int, new: int) -> float:
    """How big a move is. 40 to 10 counts more than 95 to 65: near the top each place is harder to win."""
    return math.log2(old / new)


def movers(lists: list[dict]) -> tuple[list[dict], list[dict]]:
    """Each game once, on the list where it moved most."""
    best: dict[tuple, dict] = {}
    for c in lists:
        for app, old, new in c.get("moved") or []:
            if abs(old - new) < MIN_PLACES:
                continue
            w, up = weight(old, new), old > new
            cur = best.get((app, up))
            if cur is None or abs(w) > abs(cur["w"]):
                best[(app, up)] = {"app": app, "chart_id": c["chart_id"], "from": old, "to": new, "w": round(w, 3), "lists": (cur or {}).get("lists", 0) + 1}
            else:
                cur["lists"] += 1
    rows = sorted(best.values(), key=lambda m: (-abs(m["w"]), m["app"]))
    return [m for m in rows if m["w"] > 0], [m for m in rows if m["w"] < 0]


def write(ctx: dict) -> dict:
    c = compare(ctx)
    day, prev, lists = c["day"], c["previous"], c["lists"]
    names = {int(k): v for k, v in (ctx.get("apps") or {}).items()}
    by_id = {x["chart_id"]: x for x in lists}
    used: set[int] = set()

    def name(a: int) -> str:
        used.add(a)
        return (names.get(a) or [f"App {a}"])[0]

    def genre(a: int):
        g = (names.get(a) or [None, None])[1]
        return None if g in (None, "No genre data", "Unmapped", "Unknown", "Games") else g

    def rank_link(chart_id: str, label: str = "See the list") -> dict:
        return {"to": f"/rankings?chart={chart_id}&day={day}", "label": label}

    sections: dict[str, list] = defaultdict(list)

    def say(section: str, kind: str, text: str, links: list, apps: list | None = None):
        sections[section].append({"kind": kind, "text": text, "links": links, "apps": apps or []})

    totals, days_seen = ctx.get("totals") or {}, int((ctx.get("totals") or {}).get("chart_days") or 0)
    done = [x for x in lists if x["compared"]]
    since = f"{_day(prev)} and {_day(day)}" if prev else None
    up, down = movers(done)
    entered = [(r, a, x) for x in done for r, a in x["entered"]]
    left = [(r, a, x) for x in done for r, a in x["left"]]
    headline: list[str] = []

    # --- what changed ---------------------------------------------------------------
    if done:
        leaders = [(x, x["before"].get(1), x["now"].get(1)) for x in done if x["now"].get(1) and x["before"].get(1) and x["now"].get(1) != x["before"].get(1)]
        text = f"Between {since}, {_n(len({a for _, a, _ in entered}), 'game')} came onto a list we read and {len({a for _, a, _ in left}):,} left one, across {_n(len(done), 'list')}."
        say("changed", "fact", text, [{"to": f"/replay?day={day}", "label": "Replay the day"}])
        headline.append(text)
        for x, was, now in sorted(leaders, key=lambda v: (v[0]["store"] != "apple_app_store", v[0]["type"] != "top_free", v[0]["chart_id"]))[:6]:
            say("changed", "fact", f"New number one on {_label(x)}: {name(now)}, ahead of {name(was)}.", [rank_link(x["chart_id"])], [now, was])
        if not leaders:
            say("changed", "fact", "Every compared list kept the same number one.", [{"to": "/rankings", "label": "Rankings"}])
    else:
        say("changed", "gap", "There are not two complete days of the same lists yet, so nothing can be compared.", [{"to": "/status", "label": "Collection Status"}])

    # --- entrants and movers ------------------------------------------------------------
    seen: set[int] = set()
    for r, a, x in sorted(entered, key=lambda e: (e[0], e[1])):
        if a in seen or len(seen) >= 6:
            continue
        seen.add(a)
        rel = (names.get(a) or [None, None, None])[2]
        age = (date.fromisoformat(day) - date.fromisoformat(rel)).days if rel else None
        tail = "" if age is None else f" The store dates its release to {_day(rel)}." if 0 <= age <= 30 else f" It is not new: the store dates its release to {date.fromisoformat(rel):%b %Y}." if age > 30 else ""
        say("entered", "fact", f"{name(a)} came in at #{r} on {_label(x)}.{tail}", [rank_link(x["chart_id"])], [a])
    for m in up[:5]:
        say("moved", "fact", f"{name(m['app'])} rose from #{m['from']} to #{m['to']} on {_label(by_id[m['chart_id']])}" + (f", and moved up on {_n(m['lists'] - 1, 'other list')}." if m["lists"] > 1 else "."), [rank_link(m["chart_id"])], [m["app"]])
    for m in down[:5]:
        say("moved", "fact", f"{name(m['app'])} fell from #{m['from']} to #{m['to']} on {_label(by_id[m['chart_id']])}" + (f", and fell on {_n(m['lists'] - 1, 'other list')}." if m["lists"] > 1 else "."), [rank_link(m["chart_id"])], [m["app"]])
    if up:
        headline.append(f"Biggest climb: {name(up[0]['app'])}, #{up[0]['from']} to #{up[0]['to']} on {_label(by_id[up[0]['chart_id']])}.")

    # --- genres: places on the same App Store lists on both days --------------------------
    apple = [x for x in done if x["store"] == "apple_app_store"]
    was, now = Counter(), Counter()
    for x in apple:
        was.update(g for a in x["before"].values() if (g := genre(a)))
        now.update(g for a in x["now"].values() if (g := genre(a)))
    genre_moves = sorted(((now[g] - was[g], g) for g in now.keys() | was.keys() if abs(now[g] - was[g]) >= MIN_GENRE_PLACES), key=lambda v: (-abs(v[0]), v[1]))
    for d, g in genre_moves[:4]:
        say("genres", "fact", f"{g} games hold {now[g]:,} places on the {len(apple)} App Store lists, {abs(d)} {'more' if d > 0 else 'fewer'} than on {_day(prev)}.", [{"to": f"/genres/{g}", "label": g}, {"to": "/trend-radar", "label": "Trend Radar"}])
    if apple:
        say("genres", "gap" if days_seen < 28 else "fact", f"One day of change is not a trend. A direction needs at least 14 days of lists; we have {days_seen}." if days_seen < 14 else "See Trend Radar for changes that lasted.", [{"to": "/trend-radar", "label": "What is ready when"}])

    # --- worth investigating ----------------------------------------------------------------
    opps = ctx.get("opportunities") or []
    for o in [o for o in opps if o["opp_type"] != "genre"][:4]:
        span = f" Demand signs: {o['demand_low']:.0f} to {o['demand_high']:.0f} of 100." if o.get("demand_low") is not None else ""
        say("investigate", "hypothesis", f"“{o['name']}”: {_n(o['n_games'], 'observed game')}.{span} {o['coverage']:.0f}% of the evidence is there. Worth a look, not proven.", [{"to": f"/radar?opp={o['opp_key']}", "label": "Open in Opportunity Radar"}])
    rare = [f for f in ctx.get("findings") or [] if f["type"] == "rarely_combined" and f.get("verdict") == "observed_scarcity"]
    for f in rare[:2]:
        say("investigate", "hypothesis", f"{f['title']}: rarely seen together in our data. That can mean room, or that it does not work.", [{"to": "/market-gaps", "label": "Market gaps"}])
    better = [(o["coverage"] - o["before"]["coverage"], o) for o in opps if o.get("before") and o["before"].get("coverage") is not None and o["coverage"] - o["before"]["coverage"] >= 3]
    fresh_labels = bool(prev and (ctx.get("taxonomy_day") or "")[:10] > prev)
    for d, o in sorted(better, key=lambda v: (-v[0], v[1]["position"]))[:4]:
        say("stronger", "estimate", f"“{o['name']}” now has {o['coverage']:.0f}% of the evidence we look for, {d:.0f} points more than on the last run.", [{"to": f"/radar?opp={o['opp_key']}", "label": "Open"}])
    if better and fresh_labels:
        say("stronger", "gap", f"The list of traits changed on {_day(ctx['taxonomy_day'][:10])}. Part of these changes comes from better labels, not from the market.", [{"to": "/health", "label": "Data Health"}])
    if not better:
        say("stronger", "gap", "No idea gained clearly more evidence since the last run.", [{"to": "/radar", "label": "Opportunity Radar"}])

    # --- countries ---------------------------------------------------------------------------
    def country(section: str, code: str, rows: list[dict]):
        for x in rows:
            if x["type"] in ("top_free", "top_grossing") and x["now"].get(1):
                say(section, "fact", f"{_label(x)}: {name(x['now'][1])} leads" + (f"; {_n(len(x['entered']), 'game')} came in." if x["compared"] else "."), [rank_link(x["chart_id"])], [x["now"][1]])
    tr = [x for x in lists if x["store"] == "apple_app_store" and x["country"] == "tr"]
    country("turkiye", "tr", tr)
    elsewhere = {a for x in lists if x["store"] == "apple_app_store" and x["country"] != "tr" for a in x["now"].values()}
    only = sorted((r, a) for x in tr if x["type"] == "top_free" for r, a in x["now"].items() if a not in elsewhere)
    if only:
        say("turkiye", "fact", f"{_n(len(only), 'game')} on Türkiye's Top Free list are on none of the other App Store rankings we read. The highest: " + ", ".join(f"{name(a)} (#{r})" for r, a in only[:3]) + ".", [{"to": "/regions?compare=tr", "label": "Türkiye and other markets"}], [a for _, a in only[:3]])
        headline.append(f"In Türkiye, {len(only)} of the top free games are on no other ranking we read, led by {name(only[0][1])}.")
    for code in [k for k in COUNTRY if k != "tr"]:
        rows = [x for x in lists if x["store"] == "apple_app_store" and x["country"] == code and x["type"] == "top_free"]
        country("markets", code, rows)
    for store in ("taptap_cn", "xiaomi_cn", "9game_cn"):
        x = next((x for x in lists if x["store"] == store and x["now"].get(1)), None)
        if x:
            say("markets", "fact", f"{_label(x)}: {name(x['now'][1])} leads. One store's own list, not all of China.", [rank_link(x["chart_id"])], [x["now"][1]])

    # --- what could mislead ---------------------------------------------------------------------
    new = ctx.get("new_games") or []
    cohorts = Counter(g.get("cohort") or "other" for g in new)
    say("careful", "gap", f"We have {_n(days_seen, 'day')} of rankings. That is enough to see changes, not to call anything a trend.", [{"to": "/trend-radar", "label": "What is ready when"}]) if days_seen < 28 else None
    hours = sorted(x["hours"] for x in done)
    if hours and not 20 <= hours[len(hours) // 2] <= 28:
        say("careful", "gap", f"The two readings are about {hours[len(hours) // 2]:.0f} hours apart, not a full day. Moves are not the same size as day-to-day moves.", [{"to": "/status", "label": "Collection times"}])
    if not totals.get("verified"):
        say("careful", "gap", "No game has been checked by a person yet, so nobody knows how often the AI labels are right.", [{"to": "/review", "label": "Check a few games"}])
    if new:
        parts = ", ".join(f"{n:,} from {COHORT.get(k, k)}" for k, n in cohorts.most_common(4))
        say("careful", "fact", f"{len(new):,} store pages are new to us since the last collection: {parts}. New to us does not mean newly released.", [{"to": "/health", "label": "How games are found"}])
    for x in c["left_out"][:4]:
        ch = by_id.get(x["chart_id"]) or next(q for q in ctx["charts"] if q["chart_id"] == x["chart_id"])
        say("careful", "gap", f"{_label(ch)} is left out of the comparison: {x['why']}.", [{"to": "/status", "label": "Collection Status"}])
    for q in (ctx.get("quality") or [])[:3]:
        say("careful", "gap", f"{q['label']}: {STORE.get(q['subject'], q['subject'])}, {q['detail']}.", [{"to": "/health", "label": "Data Health"}])

    li = ctx.get("lists") or {}
    titles = [("changed", "What changed"), ("entered", "New on the lists"), ("moved", "Biggest moves"), ("genres", "Genres"), ("investigate", "Worth investigating"), ("stronger", "Ideas with more evidence"),
              ("turkiye", "Türkiye"), ("markets", "Other markets"), ("careful", "What could mislead you")]
    return {"day": day, "previous_day": prev, "method": METHOD, "data": {
        "headline": headline, "sections": [{"key": k, "title": t, "items": sections[k]} for k, t in titles if sections[k]],
        "compared": len(done), "hours": round(hours[len(hours) // 2], 1) if hours else None, "lists": len(lists) + sum(1 for x in c["left_out"] if x["chart_id"] not in by_id), "left_out": c["left_out"],
        "movers": {"up": up[:12], "down": down[:12]}, "entered": len({a for _, a, _ in entered}), "left": len({a for _, a, _ in left}),
        "stats": {**{k: totals.get(k) for k in ("games", "listings", "chart_days", "verified", "classified_pct", "descriptions")}, "new_listings": len(new), "new_by": dict(cohorts), "released_7d": ctx.get("releases"),
                  "lists_active": li.get("active"), "lists_fresh": li.get("fresh"), "last_list": li.get("last")},
        "names": {str(a): (names.get(a) or [f"App {a}"])[0] for a in sorted(used | {m["app"] for m in up[:12] + down[:12]})}}}


def run(store) -> dict:
    ctx = store.rpc("briefing_context", {}) or {}
    out = write(ctx)
    if not out["day"]:
        return {"stored": False, "reason": "no complete list yet"}
    got = store.rpc("briefing_store", out)
    d = out["data"]
    return {**got, "previous": out["previous_day"], "compared": d["compared"], "sentences": sum(len(s["items"]) for s in d["sections"]), "headline": d["headline"]}
