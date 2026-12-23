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


def _concept(cid, items, genre="genre_puzzle", store="apple_app_store", rating=0.5, released=None, dev=None, confirmed=None):
    return {"concept_id": cid, "main_genre": genre, "stores": [store], "markets": [], "developer": dev or f"dev{cid}",
            "release_date": released, "best_rank": None, "app_ids": [cid], "items_confirmed": confirmed if confirmed is not None else items,
            "items_supported": items, "rating_pct": rating, "rating_n": 1}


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
    G = gaps.Games(concepts, slots, "supported", TODAY)
    segs = gaps.build_segments(G, "all", np.arange(len(G.ids)), None, {"gap_min_games": 5, "gap_bootstrap": 50, "gap_min_indicators": 2},
                               {}, set())
    by = {(s["seg_type"], tuple(s["items"])): s for s in segs}
    hot, cold = by[("trait", ("hot",))], by[("trait", ("cold",))]
    assert hot["n_games"] == 10 and hot["population"] == 60 and hot["developers"] == 10 and hot["hhi"] == pytest.approx(0.1)
    assert hot["rel_365"] == 5 and hot["rel_known"] == 10
    total_slots = 20 + 6
    assert hot["rep_ratio"] == pytest.approx((20 / 10) / (total_slots / 60), rel=1e-3)
    assert hot["top10"] == 10 and hot["ranked"] == 10 and hot["top10_low"] > 0.6
    assert cold["ranked"] == 6 and cold["top10"] == 0
    assert hot["demand_index"] > cold["demand_index"]
    assert hot["demand_low"] <= hot["demand_index"] <= hot["demand_high"]
    assert hot["comparable"][:3] == [1, 2, 3]                      # best ranked first
    # nothing is computed for segments below the minimum size
    small = [s for s in segs if s["n_games"] < 5]
    assert all(s.get("demand_index") is None for s in small)


def test_single_game_driven_segment_is_flagged():
    concepts, slots = [], {}
    for i in range(1, 41):
        concepts.append(_concept(i, ["solo"] if i <= 6 else [f"x{i % 4}"], rating=0.2))
    slots[1] = [{"m": f"apple_app_store:c{k}", "t": "top_free", "r": 1, "d": 100} for k in range(10)]
    for i in range(7, 41, 3):
        slots[i] = [{"m": "apple_app_store:c0", "t": "top_free", "r": 30 + i, "d": 100}]
    G = gaps.Games(concepts, slots, "supported", TODAY)
    segs = gaps.build_segments(G, "all", np.arange(len(G.ids)), None, {"gap_min_games": 5, "gap_bootstrap": 30}, {}, set())
    solo = next(s for s in segs if s["items"] == ["solo"])
    assert solo["single_game_driven"] is True and solo["loo_drop"] > 0.15
    assert gaps.grade(solo, {}) == "C"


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
    seg = db.execute("select n_games, demand_index, evidence_grade, feas_scope, feas_known from gap_segments_latest "
                     "where mode = 'confirmed' and scope = 'all' and seg_type = 'trait' and items = '{tower_defense}'").fetchone()
    assert seg[0] == 14
    assert seg[1] is None and seg[2] == "insufficient"                 # no ranking charts in the test data: no demand
    assert seg[3] in ("S", "M", "L", "XL") and seg[4] is True
    # no finding is produced without demand evidence
    assert db.execute("select count(*) from gap_findings_latest where gap_type = 'high_demand_low_supply'").fetchone()[0] == 0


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
                "review_aspect_stats", "intel_derivation_rules", "gap_segments_latest", "gap_findings_latest"):
        as_user(db, STRANGER)
        assert db.execute(f"select count(*) from {obj}").fetchone()[0] == 0, obj
        reset(db)
    db.execute("set role anon")
    for obj in ("gap_segments", "gap_profile", "app_reviews"):
        with pytest.raises(errors.InsufficientPrivilege):
            db.execute(f"select 1 from {obj} limit 1")
    reset(db)
    db.execute("set role authenticated")
    for fn in ("gap_store_results", "gap_apply_feasibility", "ingest_reviews", "intel_derive_rules", "gap_context", "gap_concepts", "gap_slots"):
        with pytest.raises(errors.InsufficientPrivilege):
            db.execute(f"select {fn}('{{}}'::jsonb)")
    reset(db)
