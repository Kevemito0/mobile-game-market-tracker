"""The trend engine on synthetic markets (Phase 3C.6). See trend_market.py."""
import datetime as dt
from collections import Counter

import numpy as np
import pytest

from tests.trend_market import PARAMS, START, Market, analyse, replay, seg
from tracker.intel import trends

X = np.arange(30)


def ramp(start, by):
    return lambda d: max(0, d - start) * by


def test_three_days_describe_and_claim_nothing():
    e = analyse(Market(3, base_x=0))
    assert e.rows and {r["trend"] for r in e.rows} == {"unknown"} and {r["stage"] for r in e.rows} == {"insufficient_data"}
    assert all(r["growth"] is None and r["acceleration"] is None and r["driver"] is None for r in e.rows)
    assert {g["status"] for g in e.games} <= {"watching"}
    m = {x["key"]: x for x in e.maturity(e.forecasts()[0], 0)["methods"]}
    assert m["descriptive"]["state"] == "ready" and {x["state"] for k, x in m.items() if k != "descriptive"} == {"waiting"}
    assert m["direction"]["earliest"] == str(START + dt.timedelta(days=13)) and m["direction"]["have"] == 3
    assert e.alerts({"methods": []}) == [] and e.forecasts()[1] == []


def test_growth_decline_and_a_quiet_market():
    up = seg(analyse(Market(60).lift(X, ramp(25, 0.05))))
    assert (up["trend"], up["driver"], up["detail"]["measured_stage"]) == ("up", "broad", "growing") and up["growth"] > 0.1 and up["change_pp"] > 0
    assert up["detail"]["contributors"]["developers_moving"] >= 3 and up["detail"]["direction"]["q"] <= PARAMS["fdr"]
    down = seg(analyse(Market(60, base_x=0.6).lift(X, ramp(25, -0.05))))
    assert down["trend"] == "down" and down["detail"]["measured_stage"] == "declining" and down["growth"] < -0.1
    quiet = [r for s in (11, 12, 13) for r in analyse(Market(60, seed=s, base_x=0)).rows]
    tested = [r for r in quiet if r["trend"] != "unknown"]
    assert len(tested) > 100 and sum(r["trend"] != "unclear" for r in tested) / len(tested) <= 0.05


def test_a_short_spike_is_not_growth():
    r = seg(analyse(Market(60, base_x=0).lift(X, lambda d: 2.0 * (48 <= d < 50))))
    assert r["trend"] == "unclear" and r["detail"]["spikes"]
    first, last = r["detail"]["spikes"][-1]
    assert first == str(START + dt.timedelta(days=48)) and last == str(START + dt.timedelta(days=49))


def test_comeback_after_a_real_fall():
    r = seg(analyse(Market(84, base_x=1.0, seed=4).lift(X, lambda d: -min(d, 42) * 0.05 + max(0, d - 54) * 0.07)))
    assert r["trend"] == "up" and r["detail"]["measured_stage"] == "resurging"


def test_who_carries_the_change():
    whole = np.full(28, 400.0)
    dev = np.array(["a", "b", "c", "d", "e", "e"], dtype=object)
    base = np.full((6, 28), 4.0)
    one, many, pub = base.copy(), base.copy(), base.copy()
    one[0] += np.linspace(0, 20, 28)
    many[:5] += np.linspace(0, 5, 28)
    pub[4:] += np.linspace(0, 9, 28)
    assert trends.contributors(one, whole, dev, PARAMS)["driver"] == "single_game"
    assert trends.contributors(many, whole, dev, PARAMS)["driver"] == "broad"
    assert trends.contributors(pub, whole, dev, PARAMS)["driver"] == "single_publisher"
    assert trends.contributors(base, whole, dev, PARAMS)["driver"] is None


def test_one_publisher_is_never_a_market_trend():
    r = seg(analyse(Market(60, x_devs=1).lift(X, ramp(25, 0.05))))
    assert r["trend"] == "unknown" and r["stage"] == "insufficient_data" and any("developers" in w for w in r["detail"]["why"])


def test_missing_days_are_gaps_and_failed_charts_hide_the_day():
    m = Market(40, base_x=0)
    full = seg(analyse(m))
    m.skip = {(d, "apple_app_store:de:top_free") for d in (10, 11, 30)}
    e = analyse(m)
    b, r = e.boards["all"], seg(e)
    assert b.n == 37 and len(b.missing) == 3 and e.boards["market:apple_app_store:us"].n == 40
    assert min(r["series"]["games"]) > 0 and abs(r["share"] - full["share"]) < 1e-9       # no zero on the missing days
    assert sum(ev["kind"] == "missing_day" and ev["scope"] == "all" for ev in e.events) == 3
    m.skip = {(d, "apple_app_store:de:top_free") for d in range(0, 40, 2)}                # half of the chart is missing: it is left out of the fixed set
    assert analyse(m).boards["all"].charts == ["apple_app_store:fr:top_free", "apple_app_store:us:top_free"]


def test_a_new_chart_does_not_create_growth():
    m = Market(60, lands=("us", "de", "fr"), base_x=-0.6)
    m.lift(X, lambda d: 2.5, ["fr"])                                                     # x is big in France, and France is only read from day 40
    m.skip = {(d, "apple_app_store:fr:top_free") for d in range(40)}
    e = analyse(m, ctx={"charts": {"apple_app_store:us:top_free": str(START), "apple_app_store:de:top_free": str(START), "apple_app_store:fr:top_free": str(START + dt.timedelta(days=40))}})
    assert e.boards["all"].left_out == ["apple_app_store:fr:top_free"] and seg(e)["trend"] in ("unclear", "unknown")


def test_classifying_more_games_does_not_create_growth():
    m = Market(60, base_x=0)
    p, few, all_ = m.panel(), m.concepts(), m.concepts()
    for i in range(0, 30, 2):
        few[i]["items_supported"] = []
    a, b = seg(analyse(m, panel=p, concepts=few)), seg(analyse(m, panel=p, concepts=all_))
    assert b["games"] > a["games"] and b["trend"] == "unclear"                            # more games, on every day alike
    # games that entered late are not classified yet: the known share falls and no direction is shown
    for i in range(30, 200):
        m.push["us"][i, 40:] += 3 * (i % 2)
        m.push["de"][i, 40:] += 3 * (i % 2)
        m.push["fr"][i, 40:] += 3 * (i % 2)
    late = m.concepts()
    for i in range(31, 200, 2):
        late[i]["items_supported"] = []
    e = analyse(m, concepts=late)
    assert "collection_change" in seg(e)["warnings"] and seg(e)["trend"] == "unclear" and seg(e)["detail"]["measured_stage"] == "insufficient_data"
    assert any(x["blocks"] and x["kind"].startswith("known_share_changed") for x in e.events)


def test_genre_list_games_never_enter_a_trend():
    m = Market(30, base_x=0)
    p, c = m.panel(), m.concepts()
    more = c + [{"concept_id": 5000 + i, "app_ids": [5000 + i], "items_supported": ["x"], "items_confirmed": [], "stores": ["apple_app_store"],
                 "per_store": {"apple_app_store": {"genre": "genre_a", "developer": f"n{i}", "release": str(START), "apps": [5000 + i]}}} for i in range(100)]
    a, b = analyse(m, panel=p), analyse(m, panel=p, concepts=more, held=range(len(c), len(more)))
    strip = lambda e: [{k: v for k, v in r.items() if k in ("seg_key", "share", "games", "developers", "growth", "trend", "stage")} for r in e.rows]
    assert strip(a) == strip(b) and seg(b)["detail"]["genre_list_only_games"] == 100


def test_stores_stay_apart_and_google_play_has_none():
    a, t = Market(30, base_x=0), Market(30, base_x=2, seed=9, lands=("cn",), store="taptap_cn")
    ca, ct = a.concepts(), t.concepts()
    for c in ct:
        c["concept_id"] += 1000
        c["app_ids"] = [c["app_ids"][0] + 1000]
        c["per_store"]["taptap_cn"]["apps"] = c["app_ids"]
    pt = [{**r, "app_ids": [x + 1000 for x in r["app_ids"]]} for r in t.panel()]
    e = analyse(a, panel=a.panel() + pt, concepts=ca + ct)
    alone = analyse(a)
    assert seg(e)["share"] == seg(alone)["share"] and seg(e)["games"] == seg(alone)["games"]
    assert seg(e, scope="store:taptap_cn")["share"] > 2 * seg(e)["share"]
    assert not any("google_play" in s for s in e.boards)


def test_arrival_in_other_markets_is_dated():
    m = Market(90, seed=5).lift(X, ramp(25, 0.05), ["us"]).lift(X, ramp(37, 0.05), ["de", "fr"])
    a = seg(analyse(m))["detail"]["arrival"]["markets"]
    d = {k[-2:]: dt.date.fromisoformat(v["day"]) for k, v in a.items() if v["state"] == "reached"}
    assert 6 <= (d["de"] - d["us"]).days <= 18 and 6 <= (d["fr"] - d["us"]).days <= 18


def test_breakouts_need_time_and_strength():
    m = Market(30, seed=8)
    star, brief, old = 200, 201, 202
    m.release[star] = START + dt.timedelta(days=9)
    m.lift([star], lambda d: 9.0 * (d >= 10) - 9 * (d < 10))
    m.release[brief] = START - dt.timedelta(days=900)
    m.lift([brief], lambda d: 9.0 * (d >= 28) - 9 * (d < 28))
    m.lift([old], lambda d: 9.0 * (d >= 12) - 9 * (d < 12))
    g = {x["app_id"]: x for x in analyse(m).games}
    assert (g[star + 1]["status"], g[star + 1]["kind"]) == ("breakout", "new_release") and g[star + 1]["detail"]["countries_now"] == 3
    assert g[brief + 1]["status"] == "watching" and g[brief + 1]["kind"] == "brief_spike"
    assert g[old + 1]["kind"] in ("unexplained", "returning") and g[old + 1]["detail"]["days"] == 30
    assert {x["app_id"]: x["status"] for x in analyse(m, until=14).games}[star + 1] == "watching"      # four days on the chart


def test_saturation_signs():
    m = Market(70, base_x=-0.2, x_games=80, x_devs=60)
    for i in range(30, 80):                                             # one new game after the other; the later ones are weaker and gone sooner
        s, early = 2 + int((i - 30) * 1.2), i < 55
        m.release[i] = START + dt.timedelta(days=s - 1)
        m.lift([i], lambda d, i=i, s=s, early=early: (4.0 if early else 1.6) - m.level[i, d] if s <= d < s + (30 if early else 5) else -9)
    sat = seg(analyse(m))["detail"]["saturation"]
    assert sat["measured"] >= 4 and sat["level"] in ("medium", "high") and sat["signs"]["newcomers_weaker"] and sat["signs"]["newcomers_leave_sooner"]
    calm = seg(analyse(Market(60, base_x=0)))["detail"]["saturation"]
    assert calm["level"] in (None, "low")                               # many games alone say nothing


def test_stage_changes_need_three_days_in_a_row():
    s = trends.confirm(None, "growing", "2027-02-01", 3)
    assert (s["stage"], s["candidate_days"]) == ("inconclusive", 1)
    s = trends.confirm(s, "growing", "2027-02-02", 3)
    again = trends.confirm(s, "growing", "2027-02-02", 3)              # a second run on the same day does not count
    assert again == s and s["stage"] == "inconclusive"
    other = trends.confirm(s, "declining", "2027-02-03", 3)
    assert (other["candidate"], other["candidate_days"]) == ("declining", 1)
    s = trends.confirm(s, "growing", "2027-02-03", 3)
    assert (s["stage"], s["stage_since"]) == ("growing", "2027-02-03")


@pytest.mark.parametrize("seed", [1, 2])
def test_day_by_day_replay(seed):
    """Production conditions: one run per collection day, knowing only the days before it."""
    xs, others = replay(Market(62, seed=seed, n=260).lift(X, ramp(28, 0.07)), 38, 62, step=2)
    up = [d for d, _, t in xs if t == "up"]
    assert up and min(up) - 28 >= 7 and "growing" in {s for _, s, _ in xs} | {"growing" if s == "accelerating" else "" for _, s, _ in xs}
    quiet_x, quiet = replay(Market(50, seed=seed + 20, n=260, base_x=0), 30, 50, step=2)
    c = Counter(s for *_, s, _ in quiet)
    assert (c["growing"] + c["emerging"] + c["declining"] + c["accelerating"] + c["resurging"]) / sum(c.values()) <= 0.03


def test_momentum_for_the_score():
    days = [START + dt.timedelta(days=i) for i in range(28)]
    g = np.random.default_rng(1)
    dev, whole, known = list("abcdefgh"), np.full(28, 900.0), np.full(28, 0.8)
    up = 5 + np.outer(np.ones(8), np.linspace(0, 6, 28)) + g.normal(size=(8, 28)) * 0.3
    s, d = trends.momentum(up, whole, days, dev, known, PARAMS)
    assert s > 80 and d["driver"] == "broad" and d["p"] < 0.05
    assert trends.momentum(up[:, ::-1], whole, days, dev, known, PARAMS)[0] < 20
    one = np.full((8, 28), 5.0) + g.normal(size=(8, 28)) * 0.3
    one[0] += np.linspace(0, 40, 28)
    one[1:] *= 1 - np.linspace(0, 40, 28) / 900                # the places it takes are lost by everybody else
    assert 30 < trends.momentum(one, whole, days, dev, known, PARAMS)[0] < 65              # one game is not momentum
    for bad in ((up[:, :13], whole[:13], days[:13], dev, known[:13]), (up, whole, days, ["a"] * 8, known), (up, whole, days, dev, np.linspace(0.5, 0.9, 28)), (up[:3], whole, days, dev[:3], known)):
        s, d = trends.momentum(*bad, PARAMS)
        assert s is None and d["reason"]
    small = up / 5
    assert trends.momentum(small, whole, days, dev, known, PARAMS)[0] == pytest.approx(trends.momentum(up, whole, days, dev, known, PARAMS)[0], abs=8)   # the size itself does not count


def test_alerts_name_the_matching_ideas():
    assert trends.opp_keys(["genre_action"]) == ["all|genre|genre_action"] and trends.opp_keys(["genre_action", "shooting"]) == ["all|genre_trait|genre_action|shooting"]
    assert trends.opp_keys(["b", "a"]) == ["all|pair|a|b"] and trends.opp_keys(["zombie"]) == ["all|trait|zombie", "all|theme|zombie"]
