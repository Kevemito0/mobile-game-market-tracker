"""Phase 3C.5 estimates without a database (tracker/intel/bayes.py)."""
import datetime as dt
import math

import numpy as np
import pytest
from scipy.integrate import quad
from scipy.stats import beta, betabinom

from tests.test_score import CFG, P as SCORE_P
from tests.test_gaps_db import TODAY, _concept
from tracker.intel import bayes, gaps, score

P = bayes.DEFAULTS


def post(k, n, m=0.4, K=20.0, base=0.4, base_n=300.0, kind="binary", s2=0.0):
    return bayes.posterior(kind, k / n if kind == "binary" else k, n, m, K, s2, base, base_n, base_n, P)


# --- known solutions --------------------------------------------------------------------------------

@pytest.mark.parametrize("k, n, m, K", [(3, 4, 0.5, 20), (0, 6, 0.3, 10), (6, 6, 0.3, 10), (90, 150, 0.5, 20), (0, 1, 0.3, 4), (1, 1, 0.9, 200)])
def test_beta_posterior_matches_the_integral(k, n, m, K):
    """Bayes' rule written out and integrated numerically, against the closed form."""
    a0, b0 = m * K, (1 - m) * K
    e = post(k, n, m, K)
    f = lambda p: betabinom.pmf(k, n, a0, b0) * 0 + math.comb(n, k) * p**k * (1 - p)**(n - k) * beta.pdf(p, a0, b0)  # noqa: E731
    top = (k + a0) / (n + K)
    z = quad(f, 0, 1, points=[top], limit=200)[0]
    assert z == pytest.approx(betabinom.pmf(k, n, a0, b0), rel=1e-4)                       # evidence
    assert e["mean"] == pytest.approx(quad(lambda p: p * f(p), 0, 1, points=[top], limit=200)[0] / z, abs=2e-4)
    inside = quad(f, e["lo90"], e["hi90"], points=[min(max(top, e["lo90"] + 1e-6), e["hi90"] - 1e-6)], limit=200)[0] / z
    assert inside == pytest.approx(0.90, abs=0.004)
    assert e["lo95"] <= e["lo90"] < e["mean"] < e["hi90"] <= e["hi95"]


def test_normal_posterior_is_precision_weighted():
    mean, var = bayes.normal_posterior(0.8, 10, 0.5, 30, 0.04)
    prior_v, data_v = 0.04 / 30, 0.04 / 10
    assert mean == pytest.approx((0.5 / prior_v + 0.8 / data_v) / (1 / prior_v + 1 / data_v)) and var == pytest.approx(1 / (1 / prior_v + 1 / data_v))


def test_the_small_sample_does_not_outrank_the_large_one():
    small, large = post(3, 4, 0.5, 20, base=0.5), post(90, 150, 0.5, 20, base=0.5)       # the example of the brief
    assert small["raw"] > large["raw"] and small["mean"] < large["mean"] and small["lo90"] < large["lo90"]
    assert small["own"] == pytest.approx(4 / 24, abs=1e-3) and large["own"] > 0.85 and small["hi90"] - small["lo90"] > large["hi90"] - large["lo90"]


def test_zero_and_all_successes_never_become_certain():
    none, every = post(0, 5), post(5, 5)
    assert 0 < none["lo90"] and none["mean"] > 0.2 and every["hi90"] < 1 and every["mean"] < 0.6
    big = post(2000, 2000)
    assert big["mean"] > 0.99 and big["own"] > 0.98


def test_a_wrong_prior_is_overruled_by_data_and_reported_when_it_matters():
    for n in (5, 5000):
        a, b = post(0.7 * n, n, m=0.05), post(0.7 * n, n, m=0.95)
        assert abs(a["mean"] - b["mean"]) < (0.01 if n == 5000 else 1) and (n == 5000 or abs(a["mean"] - b["mean"]) > 0.5)
    lead = post(5, 5, m=0.6, base=0.4)
    assert lead["own"] < 0.5 and lead["sens"][0] < lead["mean"] < lead["sens"][1]


# --- repeated and correlated games ------------------------------------------------------------------

def test_effective_sample_size():
    assert bayes.effective_n(np.ones(30), 0.9) == pytest.approx(30)                          # one game each: independent
    assert bayes.effective_n(np.array([10, 10]), 1.0) == pytest.approx(2) and bayes.effective_n(np.array([10, 10]), 0.0) == pytest.approx(20)
    assert bayes.effective_n(np.array([]), 0.3) == 0
    rng = np.random.default_rng(1)
    g = np.repeat(np.arange(200), 5)
    same, free = np.repeat(rng.random(200) < 0.5, 5).astype(float), (rng.random(1000) < 0.5).astype(float)
    assert bayes.icc_anova(same, list(g)) > 0.98 and bayes.icc_anova(free, list(g)) < 0.08


# --- simulation ---------------------------------------------------------------------------------------

def test_strength_is_recovered_and_intervals_cover():
    rng = np.random.default_rng(3)
    m = 0.4
    for true_k in (8.0, 60.0):
        p = rng.beta(m * true_k, (1 - m) * true_k, 1500)
        n = rng.integers(5, 60, 1500).astype(float)
        x = rng.binomial(n.astype(int), p) / n
        ll = bayes.strength_loglik("binary", x, n, np.full(1500, m), 0)
        K, how = bayes.fit_strength(ll, np.ones(1500, dtype=bool), 1.0, P)
        assert how == "estimated" and 0.7 < K / true_k < 1.4
        a, b = m * K + x * n, (1 - m) * K + n - x * n
        cover = np.mean((p >= beta.ppf(0.05, a, b)) & (p <= beta.ppf(0.95, a, b)))
        assert 0.87 < cover < 0.93
        assert np.mean((a / (a + b) - p) ** 2) < np.mean((x - p) ** 2)                     # pooling beats the raw share
    few = bayes.fit_strength(ll, np.arange(1500) < 5, 1.0, P)
    assert few == (20.0, "fallback")


def test_probability_against_a_baseline_that_is_itself_uncertain():
    rng = np.random.default_rng(5)
    ps, base = (12.0, 9.0), (0.4, 40.0)
    mc = np.mean(rng.beta(*ps, 400_000) > rng.beta(base[0] * base[1], (1 - base[0]) * base[1], 400_000) + 0.05)
    assert bayes.p_exceeds("binary", ps, *base, 0.05) == pytest.approx(mc, abs=0.004)
    assert bayes.p_exceeds("binary", (40, 60), 0.4, 1e6, 0) == pytest.approx(0.49, abs=0.02)      # equal: a coin flip, no winner


def test_superiority_counts_shared_games_once():
    """Two groups share 30 of 40 games and do not differ: a claim at 90 % must stay rare. Counting the shared
    games as separate evidence would blur the comparison, so the overlap makes it sharper."""
    rng = np.random.default_rng(11)
    n_a, n_b, s, K = 40, 40, 30, 20.0
    e = {"n": 40.0, "own": 40 / 60}
    res = {True: [], False: []}
    for _ in range(4000):
        shared = rng.binomial(s, 0.5)
        a, b = shared + rng.binomial(n_a - s, 0.5), shared + rng.binomial(n_b - s, 0.5)
        A, B = ({**e, "mean": (0.5 * K + k) / (K + 40), "sd": math.sqrt(0.25 / 61)} for k in (a, b))
        for use in res:
            res[use].append(bayes.superiority(A, B, s if use else 0))
    wrong = {u: np.mean((np.array(v) > 0.9) | (np.array(v) < 0.1)) for u, v in res.items()}
    assert wrong[False] < wrong[True] < 0.20
    same = {**e, "mean": 0.6, "sd": 0.06}
    assert bayes.superiority(same, same, 40) == 0.5


def test_expected_loss_is_the_known_integral():
    rng = np.random.default_rng(2)
    x = rng.normal(0.5, 0.1, 500_000)
    assert bayes.expected_loss(0.5, 0.1, 0.55) == pytest.approx(np.mean(np.maximum(x - 0.55, 0)), abs=3e-4)
    assert bayes.expected_loss(0.9, 0.01, 0.5) == pytest.approx(0, abs=1e-6) and bayes.expected_loss(0.5, 0, 0.4) == 0


# --- a whole market -----------------------------------------------------------------------------------

FULL = ("us", "gb", "de", "fr", "tr")


def market(n=200, extra=None, boost=()):
    """n App Store games; trait t0..t9 by index, genres A/B. Best position depends on the game, not the trait, except boost."""
    rng = np.random.default_rng(4)
    con, slots = [], {}
    for i in range(1, n + 1):
        tr = [f"t{i % 10}"] + (["wide"] if i % 2 else [])
        c = _concept(i, tr, dev=f"d{i % 150}")
        c["main_genre"] = c["per_store"]["apple_app_store"]["genre"] = "genre_a" if i % 3 else "genre_b"
        c["per_store"]["apple_app_store"]["rating"] = float(rng.random())
        c["ratings"] = {f"apple_app_store:{m}": float(rng.random()) for m in FULL}
        r = int(rng.integers(1, 101))
        if set(tr) & set(boost):
            r = 1 + r // 5
        con.append(c)
        slots[i] = [{"m": f"apple_app_store:{m}", "c": "x", "r": r} for m in FULL[: 1 + (i // 10) % 5]]
    if extra:
        extra(con, slots)
    return con, slots


def solve(con, slots, scopes=("all",), week=None, days=2):
    G = gaps.Games(con, slots, "supported", TODAY)
    ctx, tax, out, scorers, mk = {"config": {}}, {}, [], {}, {}
    for sc in ("all", "store:apple_app_store", *scopes):
        v = gaps.View(G, sc, {"apple_app_store": days}, {})
        segs = gaps.build_segments(v, CFG, set())
        scorers[sc] = score.Scorer(v, segs, ctx, SCORE_P, tax, 1.0, set(), {}, mk)
        if v.market:
            mk[v.market] = scorers[sc]
        for s in segs:
            out.append({"opp_key": "|".join([sc, s["seg_type"], *s["items"]]), "scope": sc, "opp_type": s["seg_type"], "items": s["items"], "_sel": s["_sel"], "n_games": s["n_games"],
                        "is_primary": True, "status": "early_signal", "band": "60-80", "position": None, "quality": {"classification": {"confirmed_share": 0.5}},
                        "competition": 50, "comparable": 50, "novelty": None, "feasibility": 80, "feas_team": "1-3 people", "comparables": [1]})
    recs, checks = bayes.run(out, scorers, mk, {}, week, lambda x: x)
    return {r["opp_key"]: r for r in recs}, checks


def test_market_without_differences_has_strong_pooling_and_few_claims():
    r, c = solve(*market())
    top = [x["estimates"]["top"] for k, x in r.items() if k.startswith("all|")]
    assert np.mean([e["p_material"] > 0.9 for e in top]) < 0.05 and np.mean([e["own"] for e in top if e["games"] <= 20]) < 0.55
    assert 0.8 <= c["all"]["top"]["prior_predictive_90"] <= 1 and c["all"]["top"]["games"] == 200


def test_a_real_difference_survives_pooling():
    r, _ = solve(*market(boost=("t3",)))
    e = r["all|trait|t3"]["estimates"]["top"]
    assert e["raw"] > 0.9 and e["base"] < e["mean"] < e["raw"] and e["p_above"] > 0.95
    first = min((x for k, x in r.items() if k.startswith("all|") and x["careful_position"]), key=lambda x: x["careful_position"])
    assert "t3" in first["opp_key"]


def test_results_are_reproducible():
    a, b = solve(*market()), solve(*market())
    assert a[1] == b[1] and all(a[0][k]["estimates"] == b[0][k]["estimates"] for k in a[0])


def test_country_repeats_are_one_observation():
    con, slots = market()
    r, _ = solve(con, slots)
    twice = {i: s + [{**x, "c": "y"} for x in s] for i, s in slots.items()}                 # every chart position seen twice
    r2, _ = solve(con, twice)
    k = "all|trait|t3"
    assert r[k]["estimates"]["top"]["n"] == r2[k]["estimates"]["top"]["n"] <= r[k]["estimates"]["top"]["games"] == 20
    assert r[k]["estimates"]["top"]["mean"] == r2[k]["estimates"]["top"]["mean"]


def test_parent_excludes_the_group_itself():
    con, slots = market()
    base = solve(con, slots)[0]["all|trait|t3"]["estimates"]["top"]
    for i in range(3, 200, 10):
        slots[i] = [{**x, "r": 1} for x in slots[i]]                                         # only the group's own results change
    new = solve(con, slots)[0]["all|trait|t3"]["estimates"]["top"]
    assert new["raw"] == 1 and new["base"] == base["base"]
    # only the publisher correlation, one number for the whole market, sees the group
    assert new["parent"] == pytest.approx(base["parent"], abs=0.003) and new["strength"] == pytest.approx(base["strength"], rel=0.25)


def test_other_stores_never_enter_an_estimate():
    def twins(con, slots, r=1):
        for i in range(1, 201):
            con[i - 1]["stores"] = ["apple_app_store", "taptap_cn"]
            con[i - 1]["per_store"]["taptap_cn"] = {"release": "2025-01-01", "developer": "z", "genre": "genre_z", "apps": [9000 + i], "rating": 0.99, "rating_n": 1}
            slots[i] = slots[i] + [{"m": "taptap_cn:cn", "c": "t", "r": r}]
    a, b = solve(*market(extra=twins)), solve(*market(extra=lambda c, s: twins(c, s, 90)))
    plain = solve(*market())
    for k in ("all|trait|t3", "store:apple_app_store|trait|t3"):
        assert a[0][k]["estimates"]["top"] == b[0][k]["estimates"]["top"] == plain[0][k]["estimates"]["top"]


def test_play_only_games_have_no_chart_estimate():
    con = [_concept(i, ["t1"], store="google_play", dev=f"d{i}") for i in range(1, 60)]
    r, _ = solve(con, {}, days=0)
    for x in r.values():
        assert not {"top", "reach", "kept"} & set(x["estimates"]) and x["careful_position"] is None and x["research"] is None and "ranking" in x["unavailable"]["top"]


def test_history_outcomes_stay_unavailable_until_there_is_history():
    con, slots = market()
    r, _ = solve(con, slots)
    x = r["all|trait|t3"]
    assert "kept" not in x["estimates"] and "7 days apart" in x["unavailable"]["kept"] and "week apart" in x["unavailable"]["growing"] and x["unavailable"]["satisfaction"]
    now = np.array([float(i % 4 > 0) for i in range(1, 201)])
    r, _ = solve(con, slots, week=(np.ones(200), now))
    e = r["all|trait|t3"]["estimates"]["kept"]
    assert e["games"] == 20 and e["raw"] == pytest.approx(now[[i - 1 for i in range(3, 201, 10)]].mean(), abs=1e-4)


def test_games_without_the_fact_are_left_out_not_counted_as_failures():
    def drop(con, slots):
        for i in range(3, 100, 10):
            slots[i] = []                                                                   # listed, on no chart
            con[i - 1]["per_store"]["apple_app_store"]["rating"] = None
    e = solve(*market(extra=drop))[0]["all|trait|t3"]["estimates"]
    assert e["top"]["games"] == 10 and e["audience"]["games"] == 10


def test_an_outcome_nearly_everyone_reaches_is_not_used():
    r, _ = solve(*market(extra=lambda con, slots: slots.update({i: [{**x, "r": 1} for x in s] for i, s in slots.items()})))
    assert "tell groups apart" in r["all|trait|t3"]["unavailable"]["top"]


def test_country_borrows_only_from_games_that_are_not_in_it():
    con, slots = market(n=300, boost=("t3",))
    here = {i for i, sl in slots.items() if any(x["m"].endswith(":tr") for x in sl)}
    key = "market:apple_app_store:tr|trait|t3"
    run = lambda sl: solve(con, sl, scopes=("market:apple_app_store:us", "market:apple_app_store:tr"))[0][key]["estimates"]  # noqa: E731
    a = run(slots)
    assert "other countries" in a["top"]["parent_from"] and a["top"]["games"] == 6 and a["top"]["parent"] > a["top"]["base"] + 0.1
    # what the group's Turkish games do in OTHER countries is not a second piece of evidence
    b = run({i: [{**x, "r": 99} if i in here and i % 10 == 3 and not x["m"].endswith(":tr") else x for x in sl] for i, sl in slots.items()})
    assert b["top"]["parent"] == pytest.approx(a["top"]["parent"], abs=0.01) and b["top"]["raw"] == a["top"]["raw"]
    assert a["adoption"]["raw"] == pytest.approx(0.1, abs=0.01) and a["adoption"]["parent"] == pytest.approx(0.1, abs=0.01) and 0.2 < a["adoption"]["p_above"] < 0.8


def test_outliers_cannot_dominate_the_rating_estimate():
    """Rating counts enter as percentiles, so the size of an extreme value does not matter."""
    x = np.sort(np.array([10.0, 20, 30, 40, 1e9]))
    assert gaps.pct_rank(x, x).tolist() == gaps.pct_rank(np.array([10.0, 20, 30, 40, 50]), np.array([10.0, 20, 30, 40, 50])).tolist()


# --- rankings and research ------------------------------------------------------------------------------

def rec(key, lo, hi, mean=0.6, own=0.6, status="early_signal", band="60-80", pos=1, **kw):
    e = {**post(3, 5), "lo90": lo, "lo_plain": lo, "hi90": hi, "mean": mean, "own": own, "base": 0.5, "shift": 0.0, "games": 5, "parent_from": "x"}
    return {"opp_key": key, "primary": e, "_o": {"scope": "all", "is_primary": True, "status": status, "band": band, "position": pos, "competition": 70, "comparable": None,
                                                 "novelty": None, "feasibility": 80, "feas_team": "1 person", "comparables": [], "n_games": 5, "quality": {}, **kw}}


def test_careful_and_explore_orders():
    rows = [rec("solid", 0.55, 0.65, pos=2), rec("wide", 0.35, 0.90, pos=1), rec("thin", 0.40, 0.95, status="insufficient_data", band=None, pos=None),
            rec("below", 0.2, 0.7, mean=0.4, pos=3), rec("other band", 0.5, 0.6, band="50-60", pos=1)]
    bayes.rank_views(rows, P)
    c, x = ({r["opp_key"]: r[v] for r in rows} for v in ("careful_position", "explore_position"))
    assert c == {"solid": 1, "wide": 2, "thin": None, "below": 3, "other band": 1}
    assert x == {"solid": None, "wide": 1, "thin": 1, "below": None, "other band": None}
    text = " ".join(bayes.moves(rows[0], P))
    assert "Moves up in the careful order (2 → 1)" in text and "5 points above" in text and "not a finding" in " ".join(bayes.moves(rows[1], P))


def test_borrowed_evidence_alone_cannot_lead_the_careful_order():
    """Two lucky games among strong neighbours against a well observed, moderately better group."""
    thin, solid = post(2, 2, m=0.6, K=30, base=0.3), post(60, 140, m=0.3, K=30, base=0.3)
    assert thin["lo90"] > solid["lo90"] and thin["lo_plain"] < 0.3 < solid["lo_plain"]
    rows = [rec("thin", 0, 0), rec("solid", 0, 0)]
    for r, e in zip(rows, (thin, solid)):
        r["primary"].update(e)
    bayes.rank_views(rows, P)
    assert [r["careful_position"] for r in rows] == [2, 1] and "without help from similar games" in bayes.moves(rows[0], P)[0]


def test_checks_compare_labelled_games_with_all_charted_games():
    def hide(con, slots):
        for i in range(1, 201):
            if min(x["r"] for x in slots[i]) > 40:                                         # only well placed games got their traits
                con[i - 1]["items_supported"] = con[i - 1]["items_confirmed"] = []
    c = solve(*market(extra=hide))[1]["all"]["top"]
    assert c["charted_all"] == 200 and c["games"] < 200 and c["baseline"] > c["charted_all_share"] + 0.05


def test_research_priority_is_a_labelled_heuristic_with_real_actions():
    r = rec("a", 0.4, 0.8, quality={"classification": {"confirmed_share": 0.4}}, comparable=60, comparables=[1, 2])
    out = bayes.research(r, P, 2)
    assert 0 <= out["priority"] <= 100 and out["priority"] == pytest.approx(100 * sum(P["research_weights"][k] * v for k, v in out["parts"].items()), abs=0.2)
    keys = [a["key"] for a in out["actions"]]
    assert "verify" in keys and "regions" in keys and "3 of its 5 games" in out["actions"][0]["why"]
    assert sum(P["research_weights"].values()) == pytest.approx(1) and bayes.research({**r, "primary": None}, P, 2) is None


def test_training_dates_are_split_in_time_without_overlap():
    from tracker import training
    for h in (7, 14, 30, 60, 90):
        weeks = 5 * math.ceil(h / 7) + 15                                                    # what training_readiness asks for
        days = [dt.date(2026, 12, 24) + dt.timedelta(days=7 * i) for i in range(weeks)]
        s = training.split(days, h)
        assert min(len(s[k]) for k in ("train", "validation", "test")) >= 3
        assert max(s["train"]) + dt.timedelta(days=h) < min(s["validation"]) and max(s["validation"]) + dt.timedelta(days=h) < min(s["test"])
        assert not set(s["train"]) & set(s["test"]) and sorted(sum(s.values(), [])) == days
    assert training.split(days[:3], 90)["train"] == []


def test_feature_sets_keep_what_is_known_before_launch_apart():
    from tracker import training
    fields = [{"field": "genre", "phase": "pre_release"}, {"field": "best_rank", "phase": "post_release"}, {"field": "app_id", "phase": "key"}, {"field": "missing", "phase": "availability"}]
    assert training.features(fields, released=False) == ["genre"] and training.features(fields, released=True) == ["genre", "best_rank"]
