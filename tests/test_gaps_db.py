"""Phase 3C.3 market gaps (migration 0021, tracker/intel/gaps.py, tracker/reviews.py)."""
import datetime as dt
import json

import numpy as np
import pytest
from psycopg import errors

from tracker import reviews
from tracker.intel import gaps, mechanics
from tests.test_intel_db import OWNER, STRANGER, VIEWER, as_user, intel, reset, run as intel_run  # noqa: F401  (fixture)

TODAY = dt.date(2026, 12, 23)


# --- statistics -----------------------------------------------------------------------------------

def test_wilson_katz_and_percentiles():
    lo, hi = gaps.wilson(5, 10)
    assert lo == pytest.approx(0.2366, abs=1e-3) and hi == pytest.approx(0.7634, abs=1e-3)
    assert gaps.wilson(0, 0) == (None, None)
    r, lo, hi = gaps.katz_ratio(20, 100, 10, 100)
    assert r == pytest.approx(2.0) and lo < 2 < hi
    ref = np.sort(np.array([1, 2, 3, 4]))
    assert gaps.pct_rank(ref, np.array([2.5]))[0] == pytest.approx(0.5)
    assert gaps.bh([0.01, 0.04, 0.03, 0.5]) == pytest.approx([0.04, 0.05333, 0.05333, 0.5], rel=1e-3)


def _concept(cid, items, genre="genre_puzzle", store="apple_app_store", rating=0.5, released=None, dev=None, confirmed=None, ratings=None):
    return {"concept_id": cid, "main_genre": genre, "stores": [store], "developer": dev or f"dev{cid}", "release_date": released, "app_ids": [cid],
            "items_confirmed": confirmed if confirmed is not None else items, "items_supported": items, "trait_stores": {t: [store] for t in items},
            "per_store": {store: {"release": released, "developer": dev or f"dev{cid}", "genre": genre, "apps": [cid], "rating": rating, "rating_n": 1}},
            "ratings": ratings or {f"{store}:us": rating}, "candidates": [], "review_app_id": cid}


def _twin(cid, items, apple_rating, play_rating, released_apple, released_play):
    """One game listed on the App Store and on Google Play, with different facts in each."""
    c = _concept(cid, items, rating=apple_rating, released=min(released_apple, released_play))
    c["stores"] = ["apple_app_store", "google_play"]
    c["app_ids"] = [cid, cid + 1000]
    c["per_store"]["apple_app_store"]["release"] = released_apple
    c["per_store"]["google_play"] = {"release": released_play, "developer": f"playdev{cid}", "genre": "genre_word", "apps": [cid + 1000],
                                     "rating": play_rating, "rating_n": 1}
    c["ratings"] = {"apple_app_store:us": apple_rating, "google_play:us": play_rating}
    return c


APPLE_DAYS = {"apple_app_store": 2}
CFG = {"gap_min_games": 5, "gap_bootstrap": 50, "gap_min_indicators": 2}


def _segs(concepts, slots, scope, days=APPLE_DAYS, vecs=None, mode="supported"):
    G = gaps.Games(concepts, slots, mode, TODAY)
    v = gaps.View(G, scope, days, vecs or {})
    return {(s["seg_type"], tuple(s["items"])): s for s in gaps.build_segments(v, CFG, set())}


def _world():
    """60 games: trait 'hot' (10 games) holds top chart spots, 'cold' (30) is rarely charted."""
    concepts, slots = [], {}
    for i in range(1, 61):
        items = ["hot"] if i <= 10 else (["cold"] if i <= 40 else ["other"])
        concepts.append(_concept(i, items, rating=0.9 if i <= 10 else 0.3, released="2026-06-01" if i % 2 else "2020-01-01"))
        if i <= 10:
            slots[i] = [{"m": "apple_app_store:us", "t": "top_free", "r": i, "d": 100}, {"m": "apple_app_store:tr", "t": "top_free", "r": i, "d": 100}]
        elif i <= 40 and i % 5 == 0:
            slots[i] = [{"m": "apple_app_store:us", "t": "top_free", "r": 50 + i, "d": 100}]
    return concepts, slots


def test_segments_supply_and_demand_indicators():
    concepts, slots = _world()
    by = _segs(concepts, slots, "all")
    hot, cold = by[("trait", ("hot",))], by[("trait", ("cold",))]
    assert hot["n_games"] == 10 and hot["population"] == 60 and hot["developers"] == 10 and hot["hhi"] == pytest.approx(0.1)
    assert hot["rel_365"] == 5 and hot["rel_known"] == 10
    total_slots = 20 + 6
    assert hot["rep_ratio"] == pytest.approx((20 / 10) / (total_slots / 60), rel=1e-3)
    assert hot["top10"] == 10 and hot["ranked"] == 10 and hot["top10_low"] > 0.6
    assert cold["ranked"] == 6 and cold["top10"] == 0
    assert hot["demand_index"] > cold["demand_index"] and hot["demand_status"] == "ok"
    assert hot["demand_low"] <= hot["demand_index"] <= hot["demand_high"]
    assert hot["comparable"][:3] == [1, 2, 3]                      # best ranked first
    # nothing is computed for segments below the minimum size
    small = [s for s in by.values() if s["n_games"] < 5]
    assert all(s["demand_index"] is None and s["demand_status"] == "too_few_games" for s in small)


def test_single_game_driven_segment_is_flagged():
    concepts, slots = [], {}
    for i in range(1, 41):
        concepts.append(_concept(i, ["solo"] if i <= 6 else [f"x{i % 4}"], rating=0.2))
    slots[1] = [{"m": f"apple_app_store:c{k}", "t": "top_free", "r": 1, "d": 100} for k in range(10)]
    for i in range(7, 41, 3):
        slots[i] = [{"m": "apple_app_store:c0", "t": "top_free", "r": 30 + i, "d": 100}]
    solo = _segs(concepts, slots, "all")[("trait", ("solo",))]
    assert solo["single_game_driven"] is True and solo["loo_drop"] > 0.15
    q, conf = gaps.quality(1.0, 10, 60, 40, 0.9, CFG, single_game=True)
    assert q["sample"]["level"] == "low" and conf == "low"


# --- cross-store contamination (3C.3.1) -------------------------------------------------------------

def _twins():
    """30 games in both stores: top App Store positions and huge App Store ratings, tiny Play ratings."""
    concepts = [_twin(i, ["hot" if i <= 10 else "cold"], 0.95 if i <= 10 else 0.6, 0.05, "2026-06-01", "2015-01-01") for i in range(1, 31)]
    concepts += [_concept(100 + i, ["cold"], store="google_play", rating=0.5, released="2016-01-01") for i in range(10)]
    slots = {i: [{"m": f"apple_app_store:{c}", "t": "top_free", "r": i, "d": 100} for c in ("us", "tr")] for i in range(1, 31)}
    return concepts, slots


def test_google_play_scope_has_no_evidence_from_app_store_twins():
    concepts, slots = _twins()
    vecs = {"google_play": {i: np.eye(40)[i - 1] for i in range(1, 11)}, "all": {i: np.ones(40) / 40 ** .5 for i in range(1, 11)}}
    for s in _segs(concepts, slots, "store:google_play", vecs=vecs).values():
        for k in ("ranked", "slots", "slot_share", "rank_games", "top10", "top10_low", "rep_ratio", "countries_mean"):
            assert s[k] is None, (s["items"], k)                     # unavailable, not zero
        assert s["demand_index"] is None and s["demand_status"] == "no_ranking_source"
        assert set(s["demand_components"]) <= {"rating_pct"} and s["evidence_stores"] == ["google_play"]
    hot = _segs(concepts, slots, "store:google_play", vecs=vecs)[("trait", ("hot",))]
    assert hot["rating_pct"] == pytest.approx(0.05)                 # Play ratings, not the App Store's 0.95
    assert hot["rel_365"] == 0 and hot["rel_known"] == 10           # Play release dates (2015)
    assert hot["density"] == pytest.approx(0.0)                     # Play descriptions, not the mean over twins
    assert ("genre", ("genre_word",)) in _segs(concepts, slots, "store:google_play")   # Play genre
    # the App Store result is there, but only as labelled comparison
    assert hot["cross_store"] == {"apple_app_store": {"games": 10, "ranked": 10, "top10": 10}}


def test_changing_app_store_facts_never_changes_google_play_results():
    concepts, slots = _twins()
    before = _segs(concepts, slots, "store:google_play")
    for c in concepts:
        if "apple_app_store" in c["per_store"]:
            c["per_store"]["apple_app_store"].update(rating=0.01, release="2001-01-01", genre="genre_card", developer="one")
            c["ratings"]["apple_app_store:us"] = 0.01
    after = _segs(concepts, {}, "store:google_play")
    drop = {"cross_store", "_sel", "_raw"}
    assert {k: {a: b for a, b in s.items() if a not in drop} for k, s in before.items()} \
        == {k: {a: b for a, b in s.items() if a not in drop} for k, s in after.items()}


def test_app_store_scope_uses_its_own_evidence():
    concepts, slots = _twins()
    hot = _segs(concepts, slots, "store:apple_app_store")[("trait", ("hot",))]
    assert hot["ranked"] == 10 and hot["top10"] == 10 and hot["rating_pct"] == pytest.approx(0.95)
    assert hot["rel_365"] == 10 and hot["countries_mean"] == pytest.approx(1.0) and hot["evidence_stores"] == ["apple_app_store"]


def test_all_scope_leaves_unlisted_games_out_instead_of_counting_zero():
    concepts, slots = _twins()
    cold = _segs(concepts, slots, "all")[("trait", ("cold",))]
    assert cold["n_games"] == 30 and cold["rank_games"] == 20       # ten games are on Google Play only
    assert cold["rep_ratio"] == pytest.approx(1.0)                  # every listed game holds two slots


def test_market_scope_uses_its_own_storefront():
    concepts = [_concept(i, ["a" if i % 2 else "b"], ratings={"apple_app_store:us": 0.9, "apple_app_store:tr": 0.1}) for i in range(1, 41)]
    slots = {i: [{"m": "apple_app_store:us", "t": "top_free", "r": i, "d": 100}, {"m": "apple_app_store:tr", "t": "top_free", "r": 41 - i, "d": 100},
                 {"m": "taptap_cn:cn", "t": "hot", "r": 1, "d": 10}] for i in range(1, 41)}
    a = _segs(concepts, slots, "market:apple_app_store:tr")[("trait", ("a",))]
    assert a["rating_pct"] == pytest.approx(0.1) and a["slots"] == 20 and a["countries_mean"] is None
    # TapTap positions are not App Store positions
    assert _segs(concepts, slots, "store:apple_app_store")[("trait", ("a",))]["slots"] == 40


def test_regional_findings_compare_countries_of_one_store_only():
    concepts = [_concept(i, ["x"] if (i <= 40) == (i % 8 > 0) else ["y"]) for i in range(1, 81)]
    G = gaps.Games(concepts, {}, "supported", TODAY)
    labels, one = {}, lambda scope: (lambda c, n, idx: ({}, "low"))
    fam = {"x": "x", "y": "y"}
    split = {"apple_app_store:us": np.arange(0, 40), "taptap_cn:cn": np.arange(40, 80)}
    assert gaps.finding_regional(G, "supported", split, {}, labels, fam, one) == []
    same = {"apple_app_store:us": np.arange(0, 40), "apple_app_store:cn": np.arange(40, 80)}
    assert {f["scope"] for f in gaps.finding_regional(G, "supported", same, {}, labels, fam, one)} == {"market:apple_app_store:us", "market:apple_app_store:cn"}


# --- evidence quality, families, queue --------------------------------------------------------------

def test_quality_parts_are_separate_and_confidence_is_the_weakest():
    q, conf = gaps.quality(1.0, 0, 200, 2, 0.95, {})
    assert {k: v["level"] for k, v in q.items()} == {"classification": "medium", "sample": "high", "history": "low", "coverage": "high"}
    assert conf == "low"                                            # two days of history cannot be outweighed
    assert gaps.quality(1.0, 5, 200, 30, 0.95, {})[1] == "high"
    assert gaps.quality(1.0, 0, 200, 30, 0.95, {})[1] == "medium"    # nobody has checked any game
    assert gaps.quality(1.0, 5, 200, 0, 0.95, {})[1] == "none"       # no ranking source


def test_traits_with_the_same_meaning_are_one_family_and_one_finding():
    concepts = [_concept(i, ["open_world", "open_world_sub"] if i <= 8 else ["open_world"] if i <= 20 else ["racing"]) for i in range(1, 41)]
    G = gaps.Games(concepts, {}, "supported", TODAY)
    fam = gaps.trait_families(G, set(), 0.6)
    assert fam["open_world_sub"] == fam["open_world"] == "open_world" and fam["racing"] == "racing"

    def f(items, scope="all", n=10, games=(), typ="high_demand_low_supply", q=None):
        return {"mode": "supported", "scope": scope, "gap_type": typ, "items": items, "n": n, "effect": 1, "confidence": "low",
                "q_value": q, "_games": set(games)}
    fs = [f(["open_world"], n=20, games=range(1, 21)), f(["open_world_sub"], n=8, games=range(1, 9)),
          f(["open_world"], "store:apple_app_store", 18, range(1, 19)), f(["racing"], games=range(21, 41)),
          f(["open_world"], typ="recent_concentration", q=0.01)]
    assert gaps.group_findings(fs, {"supported": fam}, 0.6) == 3
    assert [x["is_primary"] for x in fs] == [True, False, False, True, True]
    assert fs[0]["group_size"] == 3 and len(fs[0]["related"]) == 2 and fs[1]["items"] == ["open_world_sub"]   # taxonomy unchanged


def test_family_members_are_not_tested_as_independent_evidence():
    tests = [("g", "open_world"), ("g", "open_world_sub"), ("g", "racing")]
    fam = {"open_world": "open_world", "open_world_sub": "open_world", "racing": "racing"}
    ps = [0.01, 0.012, 0.9]
    q = gaps.family_bh(tests, ps, fam, lambda t: t)
    assert q[0] == pytest.approx(0.02) and q[1] is None             # two tests, not three
    assert gaps.family_pass(tests, ps, q, fam, lambda t: t, 0.1) == [True, True, False]


def test_verification_queue_prefers_influential_uncertain_games():
    concepts = [_concept(1, ["a"], confirmed=["a"]), _concept(2, ["a"], confirmed=[]), _concept(3, []), _concept(4, ["a"], confirmed=[]), _concept(5, ["a"], confirmed=[])]
    concepts[1]["candidates"] = ["b", "c"]
    slots = {1: [{"m": "apple_app_store:us", "r": 1}], 2: [{"m": "apple_app_store:us", "r": 2}], 3: [{"m": "apple_app_store:us", "r": 50}],
             5: [{"m": "apple_app_store:us", "r": 3}]}
    rows = gaps.verification_queue(concepts, slots, [], verified={5}, limit=10)
    assert [r["concept_id"] for r in rows] == [2, 3]                # 1 is certain, 4 has no influence, 5 is already checked
    assert rows[0]["position"] == 1 and "best position #2" in rows[0]["reasons"][0]
    assert rows[1]["uncertainty"] == 1 and "Nothing is known" in rows[1]["reasons"][1]


def test_rarity_diagnosis_finds_classification_gaps():
    concepts = [_concept(i, ["fantasy"] if i <= 10 else ["shooting"]) for i in range(1, 21)]
    G = gaps.Games(concepts, {}, "supported", TODAY)
    tax = {"fantasy": {"keywords": ["fantasy"], "official_tags": []}, "shooting": {"keywords": ["shoot"], "official_tags": ["Shooter"]}}
    texts = {i: "A fantasy world where you shoot monsters" for i in range(1, 7)}
    d = gaps.diagnose_pair(G, "fantasy", "shooting", texts, tax, expected=5)
    assert d["verdict"] == "classification_gap" and d["text_mentions_both"] == 6 and d["classified_both"] == 0
    d = gaps.diagnose_pair(G, "fantasy", "shooting", {}, tax, expected=5)
    assert d["verdict"] == "observed_scarcity"


def test_review_aspects():
    aspects = [{"aspect_key": "ads", "kind": "complaint", "keywords": ["too many ads"]},
               {"aspect_key": "offline", "kind": "request", "keywords": ["offline"]}]
    rs = [{"rating": 1, "title": "Ugh", "body": "Too many ads. I quit."},
          {"rating": 5, "body": "Love it! Please make it work offline."},
          {"rating": 4, "body": "Great game"}]
    out = reviews.analyze(rs, aspects)
    assert out["ads"] == {"reviews": 3, "mentions": 1, "negative": 1, "examples": ["Too many ads."]}
    assert out["offline"]["mentions"] == 1 and out["offline"]["negative"] == 1       # a request is an unmet need
    feed = {"feed": {"entry": [{"id": {"label": "9"}, "im:rating": {"label": "2"}, "title": {"label": "t"},
                                "content": {"label": "b"}, "updated": {"label": "2026-12-22T00:00:00-07:00"}}]}}
    assert reviews.parse_apple_reviews(feed, "123", "us")[0]["rating"] == 2
    assert reviews.collect_enabled() is False


# --- database -----------------------------------------------------------------------------------

@pytest.fixture
def gap(intel):
    db = intel["db"]
    for t in ("mech_runs", "gap_runs", "app_reviews"):
        db.execute(f"truncate {t} restart identity cascade")
    db.execute("truncate analytics_game_stats")
    intel_run(intel)
    return intel


def test_core_loops_are_derived_from_store_traits(gap):
    db = gap["db"]
    s = mechanics.run(gap["store"])
    assert s["derived"]["derived"] >= 14
    row = db.execute("select method, source, evidence_text from intel_classifications where attr_key = 'loop_solve_progress_decorate' "
                     "and app_id = %s", [gap["ids"]["m30"]]).fetchone()
    assert row[0] == "derived_rule" and row[1] == "derived:confirmed" and "Match-3 (store or checked)" in row[2]
    # machine-inferred, never official: it reaches the mechanic analysis as "supported"
    assert db.execute("select evidence from mech_items where concept_id = %s and attr_key = 'loop_solve_progress_decorate'",
                      [gap["ids"]["m30"]]).fetchone() == ("supported",)
    assert db.execute("select provenance from intel_game_attributes where app_id = %s and attr_key = 'loop_solve_progress_decorate'",
                      [gap["ids"]["m30"]]).fetchone() == ("machine_inferred",)


def test_gap_job_stores_segments_feasibility_and_components(gap):
    db = gap["db"]
    mechanics.run(gap["store"])
    s = gaps.run(gap["store"], today=TODAY)
    assert s["segments"] > 0 and s["components"]["player_needs"]["available"] is False
    assert s["components"]["persistence"]["available"] is False and s["components"]["rating_growth"]["available"] is False
    seg = db.execute("select n_games, demand_index, demand_status, feas_scope, feas_known, confidence, ranked from gap_segments_latest "
                     "where mode = 'confirmed' and scope = 'all' and seg_type = 'trait' and items = '{tower_defense}'").fetchone()
    assert seg[0] == 14
    assert seg[1] is None and seg[2] == "no_ranking_source" and seg[5] == "none" and seg[6] is None                 # no ranking charts in the test data: no demand
    assert seg[3] in ("S", "M", "L", "XL") and seg[4] is True
    # no finding is produced without demand evidence
    assert db.execute("select count(*) from gap_findings_latest where gap_type = 'high_demand_low_supply'").fetchone()[0] == 0


def test_integrity_check_blocks_contaminated_results(gap):
    db = gap["db"]
    mechanics.run(gap["store"])
    s = gaps.run(gap["store"], today=TODAY)
    assert not {k: v for k, v in s["integrity"].items() if k != "segments" and v}
    assert s["queue"] == 0                                             # no charts, no findings: nothing influential to check
    assert db.execute("select count(*) from gap_segments_latest where scope = 'store:google_play'").fetchone()[0] > 0
    db.execute("update gap_segments set rep_ratio = 1.2, ranked = 3, evidence_stores = '{apple_app_store}' where run_id = %s "
               "and scope = 'store:google_play' and items = '{tower_defense}' and mode = 'confirmed'", [s["run_id"]])
    bad = db.execute("select gap_integrity(%s::jsonb)", [json.dumps({"run_id": s["run_id"]})]).fetchone()[0]
    assert bad["rank_evidence_without_ranking_source"] == 1 and bad["evidence_from_another_store"] == 1 and bad["more_ranked_than_store_has"] == 1

    class Broken:                                                      # a job that breaks a rule publishes nothing
        def rpc(self, name, payload):
            return {"rank_evidence_without_ranking_source": 2} if name == "gap_integrity" else gap["store"].rpc(name, payload)
    with pytest.raises(RuntimeError, match="not published"):
        gaps.run(Broken(), today=TODAY)
    assert db.execute("select max(run_id) from gap_runs_valid").fetchone()[0] == s["run_id"]


def test_store_inputs_are_kept_per_store(gap):
    db = gap["db"]
    mechanics.run(gap["store"])
    row = gap["store"].rpc("gap_concepts", {"limit": 1})[0]
    assert set(row["per_store"]) == {"google_play"} and set(row["trait_stores"]) == set(row["items_supported"])
    h = db.execute("select pipeline_health('{}')").fetchone()[0]
    assert {x["step"] for x in h["steps"]} >= {"ratings", "descriptions", "embeddings", "game intelligence", "mechanics", "market gaps"}


def test_feasibility_edits_and_access(gap):
    db = gap["db"]
    mechanics.run(gap["store"])
    gaps.run(gap["store"], today=TODAY)
    before = db.execute("select feas_total from gap_segments_latest where mode = 'confirmed' and scope = 'all' "
                        "and seg_type = 'trait' and items = '{tower_defense}'").fetchone()[0]
    as_user(db, OWNER)
    db.execute("select gap_edit(%s::jsonb)", [json.dumps({"factors": [{"attr_key": "tower_defense", "networking": 3, "backend": 3, "art": 3,
                                                                        "animation": 3, "content": 3, "liveops": 3, "technical": 3}],
                                                          "profile": {"max_scope": "S"}})])
    reset(db)
    after = db.execute("select feas_total, feas_scope from gap_segments_latest where mode = 'confirmed' and scope = 'all' "
                       "and seg_type = 'trait' and items = '{tower_defense}'").fetchone()
    assert after == (21, "XL") and after[0] != before
    assert db.execute("select profile->>'max_scope', source from gap_profile, gap_feasibility where attr_key = 'tower_defense'").fetchone() == ("S", "edited")
    as_user(db, VIEWER)
    with pytest.raises(errors.InsufficientPrivilege):
        db.execute("select gap_edit('{\"profile\": {}}'::jsonb)")
    reset(db)
    for obj in ("gap_segments", "gap_findings", "gap_runs", "gap_profile", "gap_feasibility", "app_reviews", "review_aspects",
                "review_aspect_stats", "intel_derivation_rules", "gap_segments_latest", "gap_findings_latest", "gap_runs_valid", "intel_verification_queue"):
        as_user(db, STRANGER)
        assert db.execute(f"select count(*) from {obj}").fetchone()[0] == 0, obj
        reset(db)
    db.execute("set role anon")
    for obj in ("gap_segments", "gap_profile", "app_reviews"):
        with pytest.raises(errors.InsufficientPrivilege):
            db.execute(f"select 1 from {obj} limit 1")
    reset(db)
    db.execute("set role authenticated")
    for fn in ("gap_store_results", "gap_apply_feasibility", "ingest_reviews", "intel_derive_rules", "gap_context", "gap_concepts", "gap_slots",
               "gap_integrity", "gap_store_queue", "pipeline_health", "store_description_queue"):
        with pytest.raises(errors.InsufficientPrivilege):
            db.execute(f"select {fn}('{{}}'::jsonb)")
    reset(db)
