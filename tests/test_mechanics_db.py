"""Phase 3C.2 mechanic intelligence (migration 0019 + tracker/intel/mechanics.py).

Unit tests check the association-rule metrics and the rare-combination test on hand-made
transactions; database tests run the intelligence pipeline (hash test encoder) and then the
mechanic job on the themed test games."""
import json

import pytest
from psycopg import errors

from tracker.intel import mechanics
from tracker.models import AppInfo, now_utc
from tracker.storage import RpcStore
from tests.test_intel_db import OWNER, STRANGER, as_user, intel, reset, run as intel_run  # noqa: F401  (fixture)


# --- unit: rules and rare pairs -----------------------------------------------------------------

def test_rule_metrics_match_their_definitions():
    tx = [["a", "b"]] * 6 + [["a"]] * 2 + [["b", "c"]] * 2 + [["c"]] * 10          # 20 games
    sets, rules = mechanics.frequent_and_rules(tx, min_count=2, min_conf=0.1, max_len=3, max_rules=100)
    ab = next(s for s in sets if s["items"] == ["a", "b"])
    assert ab["games"] == 6 and ab["support"] == pytest.approx(0.3)
    r = next(r for r in rules if r["antecedent"] == ["a"] and r["consequent"] == ["b"])
    # share(a) = 8/20, share(b) = 8/20, share(a,b) = 6/20
    assert r["games"] == 6 and r["antecedent_games"] == 8
    assert r["confidence"] == pytest.approx(6 / 8)
    assert r["lift"] == pytest.approx((6 / 8) / (8 / 20))
    assert r["leverage"] == pytest.approx(6 / 20 - (8 / 20) * (8 / 20))
    assert r["conviction"] == pytest.approx((1 - 8 / 20) / (1 - 6 / 8))
    # below the minimum count: no itemset, no rule
    assert not any(s["items"] == ["a", "c"] for s in sets)


def test_same_tag_pairs_are_left_out():
    tx = [["a", "b", "c"]] * 6 + [["c"]] * 4
    st = {frozenset(("a", "b"))}
    sets, rules = mechanics.frequent_and_rules(tx, 2, 0.1, 3, 100, st)
    assert not any({"a", "b"} <= set(s["items"]) for s in sets)
    assert not any({"a", "b"} <= set(r["antecedent"]) | set(r["consequent"]) for r in rules)
    assert any(r["antecedent"] == ["a"] and r["consequent"] == ["c"] for r in rules)


def test_benjamini_hochberg():
    q = mechanics._bh([0.01, 0.04, 0.03, 0.5])
    assert q == pytest.approx([0.04, 0.04 * 4 / 3, 0.04 * 4 / 3, 0.5], rel=1e-6)


def _tx(genre, items, n, store="google_play"):
    return [{"main_genre": genre, "store": store, "items": list(items)} for _ in range(n)]


def test_rare_pair_uses_genre_baseline():
    # a and b are common in genre G but never together: rarer than expected
    tx = _tx("G", ["a"], 40) + _tx("G", ["b"], 40) + _tx("G", ["c"], 20)
    rows = {(r["a"], r["b"]): r for r in mechanics.rare_pairs(tx, {}, 5, 0.1, 5)}
    ab = rows[("a", "b")]
    assert ab["observed"] == 0 and ab["expected"] == pytest.approx(40 * 40 / 100)
    assert ab["verdict"] == "rarer" and ab["ratio_high"] < 1 and ab["q_value"] < 0.1

    # a only in genre X, b only in genre Y: they never meet, but nothing is expected either
    tx = _tx("X", ["a"], 50) + _tx("Y", ["b"], 50)
    rows = {(r["a"], r["b"]): r for r in mechanics.rare_pairs(tx, {}, 5, 0.1, 5)}
    assert ("a", "b") not in rows or rows[("a", "b")]["verdict"] == "too_little_evidence"


def test_rare_pair_needs_evidence_and_skips_single_valued_dimensions():
    tx = _tx("G", ["a", "b"], 3) + _tx("G", ["a"], 3) + _tx("G", ["b"], 3)
    r = mechanics.rare_pairs(tx, {}, 5, 0.1, 3)[0]
    assert r["verdict"] == "too_little_evidence" and r["p_value"] is None
    tx = _tx("G", ["short", "x"], 30) + _tx("G", ["long", "x"], 30)
    rows = mechanics.rare_pairs(tx, {"short": "session", "long": "session"}, 5, 0.1, 5)
    assert not any({r["a"], r["b"]} == {"short", "long"} for r in rows)


# --- database -----------------------------------------------------------------------------------

@pytest.fixture
def mech(intel):
    db = intel["db"]
    db.execute("truncate mech_runs restart identity cascade")
    db.execute("truncate analytics_game_stats")          # chart statistics left by other tests
    intel_run(intel)
    return intel


def test_job_builds_transactions_rules_and_status(mech):
    db = mech["db"]
    s = mechanics.run(mech["store"])
    assert s["refresh"]["games"] == 42 and s["refresh"]["games_with_confirmed"] == 42
    assert s["modes"]["confirmed"]["transactions"] == 42
    # match 3 mechanic and match 3 subgenre come from the same store tag: no rule between them
    assert db.execute("select count(*) from mech_rules_latest where 'match3' = any (antecedent || consequent) "
                      "and 'match3_sub' = any (antecedent || consequent)").fetchone()[0] == 0
    assert db.execute("select count(*) from mech_pairs_latest where a = 'match3' and b = 'match3_sub'").fetchone()[0] == 0
    assert db.execute("select games, group_games from mech_breakdown where mode = 'confirmed' and facet = 'all' "
                      "and attr_key = 'tower_defense'").fetchone() == (14, 42)
    by_genre = db.execute("select share, lift from mech_breakdown where mode = 'confirmed' and facet = 'genre' "
                          "and facet_value = 'genre_puzzle' and attr_key = 'match3'").fetchone()
    assert by_genre == (1, pytest.approx(3, rel=1e-2))
    st = db.execute("select stats from mech_status").fetchone()[0]
    assert st["growth_available"] is False and st["history_days"] < st["growth_min_days"]
    # nothing is ever labelled "no": traits that are unknown are simply absent
    assert db.execute("select count(*) from mech_items where evidence not in ('confirmed', 'supported')").fetchone()[0] == 0
    # results of earlier runs are pruned (last 3 kept)
    for _ in range(3):
        mechanics.run(mech["store"])
    assert db.execute("select count(*) from mech_runs").fetchone()[0] == 3


def test_cross_store_twins_count_once(mech, pg_rpc):
    db, ids = mech["db"], mech["ids"]
    store = RpcStore(pg_rpc)
    r = store.start_run("test", None)
    store.save_apps(r, [AppInfo(store_id="apple_app_store", store_app_id="9001", country="us", source_id="apple_lookup",
                                collected_at=now_utc(), name="M3 Game 0", genre="Puzzle", price=0)])
    apple = db.execute("select app_id from apps where store_app_id = '9001'").fetchone()[0]
    db.execute("insert into cross_store_links (apple_app_id, play_app_id, status, method) values (%s, %s, 'verified', 'test')",
               [apple, ids["m30"]])
    mechanics.run(mech["store"])
    row = db.execute("select concept_id, app_ids, stores from mech_concepts where %s = any (app_ids)", [ids["m30"]]).fetchone()
    assert row[0] == apple and sorted(row[1]) == sorted([apple, ids["m30"]])
    assert sorted(row[2]) == ["apple_app_store", "google_play"]
    assert db.execute("select count(*) from mech_concepts").fetchone()[0] == 42       # 43 apps, 42 games
    # the Play twin's traits belong to the merged game
    assert db.execute("select count(*) from mech_items where concept_id = %s and attr_key = 'match3'", [apple]).fetchone()[0] == 1


def test_evidence_rule_and_manual_rejection(mech):
    db = mech["db"]
    mechanics.run(mech["store"])
    # an AI suggestion that only one text method found is not used
    single = db.execute("""
        select c.app_id, c.attr_key from intel_classifications c join intel_taxonomy t using (attr_key)
        where t.dimension = 'mechanic' and c.method in ('keyword', 'zero_shot')
          and not exists (select 1 from intel_official o where o.app_id = c.app_id and o.attr_key = c.attr_key)
        group by 1, 2 having count(distinct c.method) = 1 limit 1""").fetchone()
    if single:
        assert db.execute("select count(*) from mech_items where concept_id = %s and attr_key = %s", list(single)).fetchone()[0] == 0
    # a suggestion confirmed by two methods is "supported"; a person's rejection removes it
    both = db.execute("""
        select c.app_id, c.attr_key from intel_classifications c join intel_taxonomy t using (attr_key)
        where t.dimension in ('mechanic', 'subgenre', 'setting', 'core_loop') and c.method in ('keyword', 'zero_shot')
          and not exists (select 1 from intel_official o where o.app_id = c.app_id and o.attr_key = c.attr_key)
        group by 1, 2 having count(distinct c.method) = 2 limit 1""").fetchone()
    if not both:
        db.execute("update intel_config set value = 1 where key = 'mech_min_methods'")
        mechanics.run(mech["store"])
        both = db.execute("select concept_id, attr_key from mech_items where evidence = 'supported' limit 1").fetchone()
    assert both, "test data should produce at least one supported trait"
    assert db.execute("select evidence from mech_items where concept_id = %s and attr_key = %s", list(both)).fetchone() == ("supported",)
    as_user(db, OWNER)
    db.execute("select intel_review(%s::jsonb)", [json.dumps({"app_id": both[0], "decisions": [{"attr_key": both[1], "decision": "reject"}]})])
    reset(db)
    mechanics.run(mech["store"])
    assert db.execute("select count(*) from mech_items where concept_id = %s and attr_key = %s", list(both)).fetchone()[0] == 0
    db.execute("update intel_config set value = 2 where key = 'mech_min_methods'")


def test_combination_explorer(mech):
    db = mech["db"]
    mechanics.run(mech["store"])
    as_user(db, OWNER)
    res = db.execute("select mech_combo(%s::jsonb)", [json.dumps({"items": ["match3", "match3_sub"], "mode": "confirmed"})]).fetchone()[0]
    assert res["all_count"] == 14 and res["population"] == 42
    assert {s["matched"]: s["games"] for s in res["some"]} == {2: 14}
    assert len(res["games"]) == 14 and all(g["all_confirmed"] for g in res["games"])
    assert res["competition"]["games"] == 14
    assert res["performance"]["ranked"] == 0          # the test games are on no ranking chart
    none = db.execute("select mech_combo(%s::jsonb)", [json.dumps({"items": ["match3", "tower_defense"]})]).fetchone()[0]
    assert none["all_count"] == 0 and {s["matched"] for s in none["some"]} == {1}
    with pytest.raises(errors.InvalidParameterValue):
        db.execute("select mech_combo('{\"items\": []}'::jsonb)")
    reset(db)
    as_user(db, STRANGER)
    with pytest.raises(errors.InsufficientPrivilege):
        db.execute("select mech_combo(%s::jsonb)", [json.dumps({"items": ["match3"]})])
    reset(db)


def test_access_rules(mech):
    db = mech["db"]
    mechanics.run(mech["store"])
    for obj in ("mech_items", "mech_concepts", "mech_breakdown", "mech_status", "mech_rules", "mech_pairs",
                "mech_itemsets", "mech_runs", "mech_rules_latest", "mech_pairs_latest", "mech_itemsets_latest"):
        as_user(db, STRANGER)
        assert db.execute(f"select count(*) from {obj}").fetchone()[0] == 0, obj      # signed in, not authorised
        reset(db)
        as_user(db, OWNER)
        assert db.execute(f"select count(*) from {obj}").fetchone()[0] > 0 or obj in ("mech_pairs", "mech_pairs_latest"), obj
        reset(db)
    db.execute("set role anon")
    for obj in ("mech_items", "mech_breakdown", "mech_rules"):
        with pytest.raises(errors.InsufficientPrivilege):
            db.execute(f"select 1 from {obj} limit 1")
    for fn in ("mech_refresh", "mech_store_results", "mech_transactions", "mech_combo"):
        with pytest.raises(errors.InsufficientPrivilege):
            db.execute(f"select {fn}('{{}}'::jsonb)")
    reset(db)
    db.execute("set role authenticated")
    for fn in ("mech_refresh", "mech_store_results", "mech_transactions"):
        with pytest.raises(errors.InsufficientPrivilege):
            db.execute(f"select {fn}('{{}}'::jsonb)")
    reset(db)
