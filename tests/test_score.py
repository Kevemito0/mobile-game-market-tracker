"""Phase 3C.4 scoring engine without a database (tracker/intel/score.py)."""
import datetime as dt
import json

import numpy as np
import pytest

from tracker.intel import gaps, score
from tests.test_gaps_db import APPLE_DAYS, TODAY, _concept, _twins

W = {"demand": 25, "competition": 20, "momentum": 15, "needs": 15, "comparable": 10, "novelty": 10, "feasibility": 5}
P = {"shrink_games": 10, "bootstrap": 50, "group_overlap": 0.6, "competition_min_groups": 3, "large_publisher_games": 5,
     "momentum_min_days": 14, "momentum_span": 7, "momentum_horizons": [7, 14, 30], "momentum_min_games": 5, "momentum_min_coverage": 0.7,
     "needs_min_reviews": 200, "needs_min_games": 5, "comparable_max": 12, "comparable_min": 5, "comparable_per_developer": 2,
     "comparable_min_similarity": 0.35, "similarity": {"text": 0.35, "mechanics": 0.3, "genre": 0.15, "loop": 0.1, "theme": 0.1},
     "novelty_min_expected": 3, "novelty_min_compatibility": 0.3, "rank_bands": [80, 60, 50], "support_traits": [],
     "status": {"early": {"coverage": 50, "games": 5}, "provisional": {"coverage": 60, "score": 55, "demand": 50, "competition": 40},
                "research": {"coverage": 75, "score": 60, "demand_low": 50}, "prototype": {"coverage": 85, "score": 70, "feasibility": 60, "verified_games": 5}}}
CFG = {"gap_min_games": 5, "gap_bootstrap": 0, "gap_min_indicators": 2}


def none(**kw):
    return {**{k: None for k in score.COMPONENTS}, **kw}


# --- missing data ---------------------------------------------------------------------------------

def test_missing_components_are_reported_and_never_redistributed():
    r = score.combine(none(demand=80, competition=60, comparable=50), W)
    assert r["contribution"] == pytest.approx(20 + 12 + 5) and r["coverage"] == 55
    assert (r["full_low"], r["full_high"]) == (37, 82) and r["provisional"] == pytest.approx(67.3)
    assert r["missing"] == ["momentum", "needs", "novelty", "feasibility"]
    # the brief's example: 42 points from 60 % of the weight -> 42 to 82
    ex = score.combine(none(demand=70, competition=70, novelty=70, feasibility=70), W)
    assert (ex["contribution"], ex["coverage"], ex["full_low"], ex["full_high"]) == (42, 60, 42, 82)


def test_zero_is_a_score_and_none_is_not():
    a, b = score.combine(none(demand=50, novelty=0), W), score.combine(none(demand=50), W)
    assert a["coverage"] == 35 and b["coverage"] == 25 and a["contribution"] == b["contribution"]
    assert "novelty" not in a["missing"] and "novelty" in b["missing"]
    nothing = score.combine(none(), W)
    assert nothing["provisional"] is None and nothing["full_high"] == 100


def test_weights_change_the_result_without_code():
    s = none(demand=100, competition=0)
    assert score.combine(s, W)["contribution"] == 25
    assert score.combine(s, {**W, "demand": 40, "competition": 5})["contribution"] == 40


def test_only_similar_evidence_coverage_is_ranked_together():
    assert [score.band_of(c, [80, 60, 50]) for c in (85, 80, 70, 60, 55, 49)] == ["80-100", "80-100", "60-80", "60-80", "50-60", None]
    row = lambda k, cov, c, **kw: {"opp_key": k, "scope": "all", "is_primary": True, "status": "early_signal", "band": score.band_of(cov, [80, 60, 50]),  # noqa: E731
                                   "contribution": c, **kw}
    rows = [row("a", 60, 30), row("b", 85, 50), row("c", 70, 35), row("d", 60, 99, status="insufficient_data"), row("e", 60, 98, is_primary=False)]
    score.rank(rows)
    assert {r["opp_key"]: r["position"] for r in rows} == {"a": 2, "b": 1, "c": 1, "d": None, "e": None}


def test_small_samples_are_pulled_to_neutral():
    assert score.shrink(100, 0, 10) == 50 and score.shrink(100, 5, 10) == pytest.approx(66.7, abs=0.1)
    assert score.shrink(100, 1000, 10) > 99 and score.shrink(0, 5, 10) == pytest.approx(33.3, abs=0.1)


# --- momentum -------------------------------------------------------------------------------------

def series(n, f, start=dt.date(2026, 12, 1)):
    days = [start + dt.timedelta(days=i) for i in range(n)]
    return np.array([f(i) for i in range(n)], dtype=float), days


def test_momentum_needs_two_weeks_of_history():
    for n in (2, 3, 13):
        m, days = series(n, lambda i: 10 + 10 * i)
        s, d = score.momentum_v1(m, np.full(n, 1000.0), days, P)
        assert s is None and d["days"] == n and d["days_needed"] == 14


def test_momentum_direction_and_noise():
    rng = np.random.default_rng(1)
    noise = rng.normal(0, 1, 40)
    up, days = series(40, lambda i: 50 + 3 * i + noise[i])
    down, _ = series(40, lambda i: 170 - 3 * i + noise[i])
    flat, _ = series(40, lambda i: 100 + noise[i])
    c = np.full(40, 2000.0)
    su, d = score.momentum_v1(up, c, days, P)
    assert su > 75 and score.momentum_v1(down, c, days, P)[0] < 25 and 35 < score.momentum_v1(flat, c, days, P)[0] < 65
    assert set(d["changes"]) == {"7", "14", "30"} and d["changes"]["7"] > 0


def test_more_collection_is_not_growth():
    """Everything doubles because more is collected: the group's share, and so momentum, stays."""
    m, days = series(20, lambda i: 50 if i < 10 else 100)
    c, _ = series(20, lambda i: 1000 if i < 10 else 2000)
    s, _ = score.momentum_v1(m, c, days, P)
    assert s == pytest.approx(50, abs=3)


def test_momentum_with_holes_in_the_history():
    m, days = series(14, lambda i: 50.0)
    sparse = [days[0] + dt.timedelta(days=3 * i) for i in range(14)]
    s, d = score.momentum_v1(m, np.full(14, 900.0), sparse, P)
    assert s is None and "calendar days" in d["reason"]


# --- feasibility, needs ---------------------------------------------------------------------------

FACT = {"easy": dict.fromkeys(score.FACTORS, 0), "online": {**dict.fromkeys(score.FACTORS, 1), "networking": 3, "backend": 3, "liveops": 3},
        "arty": {**dict.fromkeys(score.FACTORS, 0), "art": 3, "technical": 2}}


def test_feasibility_profile_is_configurable():
    assert score.feasibility(["easy"], FACT, {})[0] == 100
    online, d = score.feasibility(["easy", "online"], FACT, {})
    assert online < 45 and d["factors"]["networking"] == 3 and d["derived"]["maintenance"] == 3
    plain = score.feasibility(["arty"], FACT, {})[0]
    assert score.feasibility(["arty"], FACT, {"asset_reuse": True})[0] > plain
    assert score.feasibility(["arty"], FACT, {"experience": ["arty"]})[0] > plain
    assert score.feasibility(["online"], FACT, {"feasibility_weights": {"networking": 5}})[0] < score.feasibility(["online"], FACT, {})[0]


def test_feasibility_unknown_is_not_easy():
    assert score.feasibility(["easy", "nofactors"], FACT, {})[0] is None
    assert score.feasibility(["genre_puzzle"], FACT, {})[0] is None
    assert score.feasibility(["easy"], FACT, {}, frozenset({"easy"}))[0] is None          # a theme alone says nothing about effort
    assert "weeks" not in json.dumps(score.feasibility(["online"], FACT, {})[1])          # no time estimates


def test_needs_only_from_real_reviews():
    s, d = score.needs_score(["t1"], {"needs": []}, {1, 2, 3, 4, 5}, P)
    assert s is None and "No player reviews" in d["reason"]
    rows = [{"trait": f"t{i}", "aspect": a, "reviews": 300, "mentions": 10 * i if a == "ads" else 5} for i in range(1, 7) for a in ("ads", "bugs")]
    ctx = {"needs": rows, "reviewed_games": [1, 2, 3, 4, 5]}
    high, d = score.needs_score(["t6"], ctx, {1, 2, 3, 4, 5}, P)
    assert high > 80 and "bugs" not in d["aspects"] and score.needs_score(["t1"], ctx, {1, 2, 3, 4, 5}, P)[0] < 20
    assert score.needs_score(["t6"], ctx, {1, 2}, P)[0] is None                            # too few reviewed games
    assert score.needs_score(["t6", "other"], ctx, {1, 2, 3, 4, 5}, P)[0] is None


# --- scorer ---------------------------------------------------------------------------------------

TAX = {t: {"attr_key": t, "dimension": "mechanic", "label": t, "parent_key": None} for t in ("hot", "cold", "warm", "other", "rare")}


def scorer(concepts, slots, scope="all", days=APPLE_DAYS, vecs=None, coverage=1.0, p=P):
    G = gaps.Games(concepts, slots, "supported", TODAY)
    v = gaps.View(G, scope, days, vecs or {})
    segs = gaps.build_segments(v, CFG, set())
    return score.Scorer(v, segs, {"config": {}}, p, TAX, coverage, set(), {}, {}), {(s["seg_type"], tuple(s["items"])): s for s in segs}


def world(n_hot=12, hot_dev=None):
    """hot: strong charts; warm, cold and other: weaker. Vectors: every group has its own direction."""
    concepts, slots, vec = [], {}, {}
    rng = np.random.default_rng(3)
    kinds = ["hot"] * n_hot + ["warm"] * 14 + ["cold"] * 16 + ["other"] * 18
    base = {k: np.eye(8)[i] + 0.4 for i, k in enumerate(["hot", "warm", "cold", "other"])}
    for i, k in enumerate(kinds, 1):
        concepts.append(_concept(i, [k], genre=f"genre_{'puzzle' if i % 2 else 'action'}", rating={"hot": .9, "warm": .7, "cold": .4, "other": .2}[k],
                                 released="2026-06-01" if i % 3 == 0 else "2020-01-01", dev=(hot_dev if k == "hot" else None)))
        n = {"hot": 6, "warm": 3, "cold": 1, "other": i % 2}[k]
        slots[i] = [{"m": f"apple_app_store:c{j}", "t": "top_free", "r": (i % 9) + 1 if k == "hot" else 30 + i, "d": 100} for j in range(n)]
        x = base[k] + rng.normal(0, .1, 8)
        vec[i] = x / np.linalg.norm(x)
    return concepts, slots, {"all": vec, "apple_app_store": vec}


def test_demand_and_its_range():
    c, s, v = world()
    sr, segs = scorer(c, s, vecs=v)
    hot, d = sr.demand(segs[("trait", ("hot",))])
    other, _ = sr.demand(segs[("trait", ("other",))])
    assert hot > 60 > 45 > other
    seg = segs[("trait", ("hot",))]
    assert seg["_low"] <= hot <= seg["_high"]
    # chart presence and country reach are one signal group: they move together
    assert "growth" in d["not_available"] and set(d["groups"]) == {"presence", "strength", "audience"}


def test_small_group_gets_no_demand_or_competition_score():
    c, s, v = world(n_hot=3)
    sr, segs = scorer(c, s, vecs=v)
    seg = segs.get(("trait", ("hot",))) or {**segs[("trait", ("warm",))], "n_games": 3}
    assert sr.demand(seg)[0] is None
    x, d = sr.competition(seg)
    assert x is None and "not proof of low competition" in d["reason"]
    assert sr.competition({**seg, "n_games": 0})[0] is None                 # zero competitors is missing data too


def test_low_competition_is_discounted_when_the_market_is_mostly_unknown():
    c, s, v = world()
    known = {k: scorer(c, s, vecs=v, coverage=1.0)[0].competition(x)[0] for k, x in scorer(c, s, vecs=v)[1].items() if k[0] == "trait"}
    dark = {k: scorer(c, s, vecs=v, coverage=0.4)[0].competition(x)[0] for k, x in scorer(c, s, vecs=v)[1].items() if k[0] == "trait"}
    assert any(x > 50 for x in known.values())
    for k, x in known.items():
        assert dark[k] == pytest.approx(50 + (x - 50) * 0.4, abs=0.1) if x > 50 else dark[k] == x


def test_one_publisher_makes_a_group_look_dominated():
    many, one = (scorer(*world(hot_dev=d)[:2], vecs=world()[2]) for d in (None, "Giant"))
    a = many[0].competition(many[1][("trait", ("hot",))])
    b = one[0].competition(one[1][("trait", ("hot",))])
    assert b[1]["groups"]["dominance"] > a[1]["groups"]["dominance"]
    assert b[1]["facts"]["hhi"] == pytest.approx(1) and a[1]["facts"]["hhi"] == pytest.approx(0)      # corrected for group size


def test_one_outlier_game_does_not_make_demand():
    c, s, v = world()
    s[27 + 5] = [{"m": f"apple_app_store:c{j}", "t": "top_free", "r": 1, "d": 100} for j in range(12)] * 40       # one 'cold' game everywhere
    sr, segs = scorer(c, s, vecs=v)
    cold = segs[("trait", ("cold",))]
    x, _ = sr.demand(cold)
    assert cold["_high"] - cold["_low"] > 10 and x < sr.demand(segs[("trait", ("hot",))])[0]


def test_comparables_never_include_the_opportunity_itself():
    c, s, v = world()
    sr, segs = scorer(c, s, vecs=v)
    seg = segs[("trait", ("hot",))]
    x, d = sr.comparable(seg, {})
    ids = {g["game"] for g in d["games"]}
    assert x is not None and len(ids) == len(d["games"]) and not ids & {sr.G.ids[i] for i in seg["_sel"]}


def test_one_publisher_cannot_fill_the_comparables():
    c, s, v = world()
    for x in c[12:26]:
        x["developer"] = "Giant"
    sr, segs = scorer(c, s, vecs=v)
    _, d = sr.comparable(segs[("trait", ("hot",))], {})
    dev = {x["concept_id"]: x["developer"] for x in c}
    assert sum(dev[g["game"]] == "Giant" for g in d["games"]) <= 2


def test_google_play_has_no_demand_or_momentum():
    concepts, slots = _twins()
    sr, segs = scorer(concepts, slots, "store:google_play", vecs={"google_play": {i: np.eye(40)[i % 40] for i in range(1, 31)}})
    for s in segs.values():
        if s["n_games"] >= 5:
            x, d = sr.demand(s)
            assert x is None and "never used instead" in d["reason"]
            assert not any(k.startswith("rep_") for k in d.get("signals", {}))
            assert (sr._supply(s))["top3_slots"] is None
    # the performance of a game there is its Play rating, never its App Store position
    assert np.nanmax(np.nan_to_num(sr.v.slots)) == 0


def test_rare_is_not_enough_for_novelty():
    """Two mixes are equally rare; only the one whose parts share a context gets credit."""
    concepts, i = [], 0

    def add(n, items, genre):
        nonlocal i
        for _ in range(n):
            i += 1
            concepts.append(_concept(i, items, genre=f"genre_{genre}"))
    add(25, ["a", "x"], "puzzle"); add(25, ["b", "x"], "puzzle"); add(25, ["c", "y"], "puzzle"); add(25, ["d", "z"], "puzzle")  # noqa: E702
    add(15, ["x"], "action"); add(15, ["y"], "action"); add(15, ["z"], "action")  # noqa: E702
    sr, _ = scorer(concepts, {})
    mk = lambda a, b: {"seg_type": "pair", "items": [a, b], "n_games": 0, "_sel": np.array([], dtype=int)}  # noqa: E731
    good, dg = sr.novelty(mk("a", "b"))
    bad, db = sr.novelty(mk("a", "c"))
    assert dg["rarity"] == pytest.approx(db["rarity"], abs=1) and dg["compatible"] and not db["compatible"]
    assert good > 40 and bad == 0
    assert sr.novelty({**mk("a", "b"), "verdict": "classification_gap"})[0] is None      # rare because of our data
    assert sr.novelty(mk("a", "nowhere"))[0] is None


# --- status ---------------------------------------------------------------------------------------

def opp(**kw):
    q = {"classification": {"level": "high", "verified_games": 9}, "sample": {"level": "high"}, "history": {"level": "high", "days": 40}, "coverage": {"level": "high"}}
    s = {**{k: 85.0 for k in score.COMPONENTS}, **{k: kw.pop(k) for k in list(kw) if k in score.COMPONENTS}}
    o = {"n_games": 60, **s, **score.combine(s, W), "demand_low": 80, "quality": q, "confidence": "high"}
    for k, v in kw.items():
        if k in q:
            q[k] = {**q[k], "level": v}
            o["confidence"] = min((x["level"] for x in q.values()), key=gaps.LEVELS.index)
        else:
            o[k] = v
    return o


def test_status_ladder():
    st = lambda rot=True, **kw: score.status_of(opp(**kw), P, rot)[0]  # noqa: E731
    assert st() == "prototype_candidate"
    assert st(classification="low") == "early_signal"
    assert st(classification="medium") == "prototype_candidate"
    assert st(sample="low") == "early_signal" and st(coverage_="x") == "prototype_candidate"
    assert st(rot=False) == "provisional_opportunity"                      # genre lists not read once
    assert st(momentum=None, history="low") == "provisional_opportunity"
    assert st(needs=None) == "prototype_candidate"                         # exactly 85 % coverage
    assert st(needs=None, novelty=None) == "research_candidate"
    assert st(demand=None) == "insufficient_data" and st(n_games=4) == "insufficient_data"
    assert st(feasibility=20.0) == "research_candidate"


def test_low_confidence_never_reaches_the_top():
    for part in ("classification", "sample", "history"):
        o = opp(**{part: "low"})
        assert o["confidence"] == "low" and score.status_of(o, P, True)[0] in ("early_signal", "provisional_opportunity")
    checks = score.status_of(opp(sample="low"), P, True)[1]
    assert {c["status"] for c in checks} == set(score.STATUSES[1:]) and any(not c["ok"] for c in checks)


def test_same_games_are_one_opportunity():
    mk = lambda k, items, games: {"opp_key": k, "items": items, "n_games": len(games), "_games": set(games), "name": k, "detail": {}}  # noqa: E731
    rows = [mk("match3", ["match3"], range(20)), mk("match3_sub", ["match3_sub"], range(18)), mk("racing", ["racing"], range(50, 70)), mk("tiny", ["tiny"], range(3))]
    score.group_opportunities(rows, {"match3_sub": "match3"}, 0.6)
    assert [r["is_primary"] for r in rows] == [True, False, True, True] and rows[0]["group_size"] == 2
    assert [r["key"] for r in rows[0]["detail"]["related"]] == ["match3_sub"]


def test_genre_list_games_wait_for_a_full_rotation():
    c = [{"concept_id": i} for i in range(5)]
    keep, held = score.core_cohort(c, {"rotations": 0, "genre_only": [3, 4]})
    assert [x["concept_id"] for x in keep] == [0, 1, 2] and len(held) == 2
    assert score.core_cohort(c, {"rotations": 1, "genre_only": [3, 4]}) == (c, [])


def test_a_mix_as_common_as_expected_is_not_called_unusual():
    det = {k: {} for k in score.COMPONENTS}
    det["novelty"] = {"observed": 7, "expected": 6.0, "compatible": True}
    o = {**none(novelty=38.0), "quality": {}, "scope": "all", "_parts": None}
    s = {"n_games": 7, "items": ["a", "b"]}
    assert not any("Unusual" in x for x in score.explain(o, "a + b", det, {}, s, 0, True)[0])
    det["novelty"] = {"observed": 2, "expected": 6.0, "compatible": True}
    assert any("Unusual: 2 games where 6" in x for x in score.explain(o, "a + b", det, {}, s, 0, True)[0])
