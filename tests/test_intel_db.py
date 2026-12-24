"""Phase 3C.1 game intelligence (migration 0015 + tracker/intel) against a scratch database.

The pipeline runs end to end with the hashing test encoder (the real model runs in GitHub
Actions); these tests check storage, incremental processing, provenance, manual review,
access rules, similar-game search, trained classifiers and the quality views."""
import json
import uuid

import numpy as np
import pytest

from tracker.intel import classify, encoders, pipeline, taxonomy
from tracker.intel.text import chunks, keyword_hits
from tracker.models import AppInfo, now_utc
from tracker.storage import RpcStore

OWNER = "11111111-1111-4111-8111-111111111111"
VIEWER = "22222222-2222-4222-8222-222222222222"
STRANGER = "33333333-3333-4333-8333-333333333333"

THEMES = {
    "m3": ("Swap candies and match 3 in a row to clear the board. Match-3 puzzle levels with boosters. "
           "Decorate your garden with stars from every level.", ["Match 3", "Casual"], "Puzzle"),
    "td": ("Build towers along the path to stop waves of enemies. Tower defense strategy with heroes and "
           "upgrades. Plan your defense and defeat the boss.", ["Tower defense", "Strategy"], "Strategy"),
    "fa": ("Plant crops, harvest and raise animals on your farm. Farming simulation: grow your farm, trade "
           "with neighbors and decorate. Play offline anytime.", ["Farming", "Offline"], "Simulation"),
}


class PgStore:
    """The pipeline's store interface over a direct connection (PostgREST semantics)."""

    def __init__(self, db):
        self.db = db

    def rpc(self, name, payload):
        setof = self.db.execute("select proretset from pg_proc where proname = %s", [name]).fetchone()[0]
        arg = json.dumps(payload, default=str)
        if setof:
            return self.db.execute(f"select coalesce(json_agg(t), '[]'::json) from {name}(%s::jsonb) t", [arg]).fetchone()[0]
        return self.db.execute(f"select {name}(%s::jsonb)", [arg]).fetchone()[0]


@pytest.fixture
def intel(db, pg_rpc):
    for t in ("intel_runs", "intel_reviews", "intel_verified_games", "intel_attr_stats", "intel_official",
              "intel_classifications", "intel_embeddings"):
        db.execute(f"truncate {t} restart identity cascade")
    db.execute("delete from dashboard_users")
    for uid in (OWNER, VIEWER, STRANGER):
        db.execute("insert into auth.users (id, email) values (%s, %s) on conflict do nothing", [uid, f"{uid[:8]}@test.invalid"])
    db.execute("insert into dashboard_users (user_id, can_import_external, can_review_intel) values (%s, true, true), (%s, false, false)",
               [OWNER, VIEWER])
    db.execute("update intel_config set value = 4 where key = 'cluster_min_size'")
    db.execute("update intel_config set value = 2 where key = 'cluster_min_samples'")
    db.execute("update intel_config set value = 10 where key = 'store_label_min_examples'")
    store = RpcStore(pg_rpc)
    run = store.start_run("test", None)
    apps, assets, ids = [], [], {}
    t = now_utc()
    for theme, (desc, tags, genre) in THEMES.items():
        for i in range(14):
            sid = f"{theme}{i}"
            apps.append(AppInfo(store_id="google_play", store_app_id=sid, country="us", source_id="google_play_details",
                                collected_at=t, name=f"{theme.upper()} Game {i}", genre=genre,
                                genre_id="GAME_" + genre.upper(), tags=tags, price=0))
            body = desc + f" Variant {i}: " + " ".join(desc.split()[i % 5: i % 5 + 6])
            assets.append({"store_id": "google_play", "store_app_id": sid, "country": "us",
                           "source_id": "google_play_details", "collected_at": t.isoformat(), "media": [],
                           "texts": [{"field": "description", "lang": "en", "body": body}]})
    store.save_apps(run, apps)
    store.save_assets(assets)
    pg_rpc("refresh_dashboard_cache", {})
    for r in db.execute("select store_app_id, app_id from apps").fetchall():
        ids[r[0]] = r[1]
    return {"db": db, "store": PgStore(db), "ids": ids}


def run(intel, **kw):
    return pipeline.run(intel["store"], encoders.HashEncoder(), **kw)


def as_user(db, uid):
    db.execute("set role authenticated")
    db.execute("select set_config('request.jwt.claim.sub', %s, false)", [uid])


def reset(db):
    db.execute("reset role")
    db.execute("select set_config('request.jwt.claim.sub', '', false)")


# --- text helpers -------------------------------------------------------------------------------

def test_chunks_fit_the_model_window_and_skip_links():
    body = ("Build your kingdom. " * 40) + "\nPrivacy policy: https://example.com/privacy"
    cs = chunks(body)
    assert cs and all(len(c) <= 400 for c in cs)
    assert not any("http" in c for c in cs)
    zh = "建造你的王国。" * 60
    assert all(len(c) <= 120 for c in chunks(zh))


def test_keywords_whole_words_and_case_rules():
    assert keyword_hits("A great MOBA for everyone", ["MOBA"])[0][0] == "MOBA"
    assert keyword_hits("a moba-like name", ["MOBA"]) == []                # capitals: case-sensitive
    assert keyword_hits("Merge items", ["merge"]) and not keyword_hits("emerge victorious", ["merge"])
    assert keyword_hits("这是一款三消游戏", ["三消"])[0][1] == "这是一款三消游戏"


def test_keywords_cover_the_store_languages_and_core_loops():
    attrs = {a["key"]: a for a in taxonomy.attributes()}
    for text, key in (("Löse knifflige Denkspiele", "logic_puzzles"), ("Un jeu de mots croisés", "word"), ("Juego de defensa de torres", "tower_defense"),
                      ("Kule savunma oyunu", "tower_defense"), ("本格タワーディフェンス", "tower_defense"), ("방치형 RPG", "idle"),
                      ("Build your city and expand", "loop_build_produce_expand"), ("Serve customers fast", "loop_serve_earn_upgrade")):
        assert keyword_hits(text, attrs[key]["keywords"]), key
    # everyday words that agreed poorly with the store tags stay out
    assert not keyword_hits("A magical war with a wizard", attrs["fantasy"]["keywords"] + attrs["military"]["keywords"])


def test_taxonomy_is_consistent():
    attrs = taxonomy.attributes()
    keys = [a["key"] for a in attrs]
    assert len(keys) == len(set(keys))
    assert {a["parent"] for a in attrs if a["parent"]} <= set(keys)
    cats = {a["category"] for a in attrs if a["dimension"] == "mechanic"}
    assert {"Combat", "Progression", "Economy", "Puzzle", "Social", "Meta systems"} <= cats
    # 0007 mechanic_vocab keys are reused unchanged, so verified game_mechanics count as manual labels
    assert {"match3", "merge", "gacha", "idle", "tower_defense", "live_events"} <= set(keys)


def test_validation_games_are_never_trained_on():
    attrs = {a.key: a for a in classify.attrs_from(taxonomy.attributes())}
    labels = {"manual": [{"app_id": 1, "attr_key": "match3", "decision": "approve"},
                         {"app_id": 2, "attr_key": "match3", "decision": "approve"}],
              "verified": [{"app_id": 2, "dimensions": ["mechanic"], "is_validation": True},
                           {"app_id": 3, "dimensions": ["mechanic"], "is_validation": False}],
              "game_mechanics": []}
    sets = classify.training_sets(labels, attrs)
    pos, neg = sets["match3"]
    assert pos == {1} and 2 not in neg and 3 in neg        # 3: fully reviewed without match3 -> negative


# --- pipeline -----------------------------------------------------------------------------------

def test_pipeline_stores_embeddings_suggestions_official_and_clusters(intel):
    db, ids = intel["db"], intel["ids"]
    s = run(intel)
    assert s["processed"] == 42 and s["embedded"] == 42
    assert db.execute("select count(*) from intel_taxonomy where active").fetchone()[0] == len(taxonomy.attributes())
    assert db.execute("select extensions.vector_dims(embedding) from intel_embeddings limit 1").fetchone()[0] == 384
    # keyword suggestion with its evidence sentence, labelled machine-inferred and unreviewed
    row = db.execute("""select method, evidence_text, provenance, verification_status from intel_game_attributes
                        where app_id = %s and attr_key = 'match3' and pri = 3 and method = 'keyword'""", [ids["m30"]]).fetchone()
    assert row[0] == "keyword" and "match 3" in row[1].lower() and row[2:] == ("machine_inferred", "unreviewed")
    # official attributes from store tags and price
    off = {r[0] for r in db.execute("select attr_key from intel_official where app_id = %s", [ids["fa1"]])}
    assert {"farming", "offline", "free_to_play", "genre_simulation"} <= off
    assert db.execute("select count(*) from intel_cluster_runs").fetchone()[0] == 1
    assert db.execute("select max(finished_at) is not null from intel_runs where status = 'success'").fetchone()[0]


def test_pipeline_is_incremental(intel):
    db, ids = intel["db"], intel["ids"]
    run(intel, clusters=False)
    assert run(intel, clusters=False)["processed"] == 0
    db.execute("update app_texts set body = body || ' Now with a new tower.' where app_id = %s", [ids["td3"]])
    s = run(intel, clusters=False)
    assert s["processed"] == 1 and s["embedded"] == 1


def test_manual_decisions_win_and_survive_reruns(intel):
    db, ids = intel["db"], intel["ids"]
    run(intel, clusters=False)
    g = ids["m31"]
    as_user(db, OWNER)
    db.execute("select intel_review(%s::jsonb)", [json.dumps({"app_id": g, "decisions": [
        {"attr_key": "match3", "decision": "reject"}, {"attr_key": "gacha", "decision": "add", "note": "seen in game"}]})])
    reset(db)
    attrs = lambda: {(r[0], r[1]) for r in db.execute(
        "select attr_key, provenance from intel_game_attributes where app_id = %s", [g])}
    assert ("gacha", "manually_verified") in attrs()
    assert ("match3", "machine_inferred") not in attrs()     # rejected: hidden...
    assert ("match3", "official") in attrs()                 # ...but the store tag still stands
    run(intel, clusters=False, full=True)
    assert db.execute("select count(*) from intel_reviews where app_id = %s", [g]).fetchone()[0] == 2
    assert ("gacha", "manually_verified") in attrs() and ("match3", "machine_inferred") not in attrs()


def test_similar_games_for_a_dashboard_user(intel):
    db, ids = intel["db"], intel["ids"]
    run(intel, clusters=False)
    as_user(db, VIEWER)
    rows = db.execute("select app_id, similarity from intel_similar_games(%s::jsonb)",
                      [json.dumps({"app_id": ids["td2"], "limit": 5})]).fetchall()
    reset(db)
    assert len(rows) == 5 and ids["td2"] not in [r[0] for r in rows]
    assert all(-1 <= float(r[1]) <= 1 for r in rows) and rows == sorted(rows, key=lambda r: -r[1])
    td = {v for k, v in ids.items() if k.startswith("td")}
    assert rows[0][0] in td


def test_trained_classifier_needs_verified_examples_and_is_calibrated(intel):
    db, ids = intel["db"], intel["ids"]
    run(intel, clusters=False)
    assert not db.execute("select count(*) from intel_classifications where method = 'trained_classifier'").fetchone()[0]
    as_user(db, OWNER)
    for k, g in ids.items():
        if k[:2] in ("m3", "td") and int(k[2:]) < 10:
            d = "approve" if k.startswith("m3") else "reject"
            db.execute("select intel_review(%s::jsonb)", [json.dumps({"app_id": g, "decisions": [{"attr_key": "match3", "decision": d}]})])
    reset(db)
    s = run(intel, clusters=False)
    assert s["classifiers"]["trained"] == ["match3"]
    conf = db.execute("select min(calibrated_confidence), max(calibrated_confidence), count(*) from intel_classifications "
                      "where method = 'trained_classifier' and attr_key = 'match3'").fetchone()
    assert 0 <= conf[0] <= conf[1] <= 1 and conf[2] >= 10
    ev = db.execute("select support, note from intel_eval where eval_set = 'manual_cv' and attr_key = 'match3'").fetchone()
    assert ev[0] == 10 and "cross-validation" in ev[1]


def test_quality_views(intel):
    db, ids = intel["db"], intel["ids"]
    run(intel, clusters=False)
    as_user(db, OWNER)
    # fully review some games (mechanics); about a quarter become validation games
    for k, g in ids.items():
        if k.startswith("m3"):
            db.execute("select intel_review(%s::jsonb)", [json.dumps({"app_id": g, "fully_reviewed": True,
                       "dimensions": ["mechanic"], "decisions": [{"attr_key": "match3", "decision": "approve"}]})])
    as_user(db, VIEWER)
    val = db.execute("select count(*) from intel_verified_games where is_validation").fetchone()[0]
    q = db.execute("select support, tp, recall from intel_manual_quality where attr_key = 'match3' and method = 'keyword'").fetchone()
    off = db.execute("select support, recall from intel_eval_latest where eval_set = 'official_tags' and attr_key = 'match3' "
                     "and method = 'keyword'").fetchone()
    reset(db)
    if val:
        assert q[0] == val and q[1] <= q[0]
    assert off[0] == 14 and float(off[1]) > 0


def test_access_rules(intel):
    db, ids = intel["db"], intel["ids"]
    run(intel, clusters=False)
    import psycopg
    db.execute("set role anon")
    for t in ("intel_embeddings", "intel_classifications", "intel_game_attributes", "intel_taxonomy", "intel_reviews"):
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            db.execute(f"select count(*) from {t}")
    reset(db)
    as_user(db, STRANGER)                                      # signed in, not a dashboard user: RLS hides rows
    assert db.execute("select count(*) from intel_embeddings").fetchone()[0] == 0
    assert db.execute("select count(*) from intel_similar_games(%s::jsonb)", [json.dumps({"app_id": ids["m30"]})]).fetchone()[0] == 0
    as_user(db, VIEWER)                                        # dashboard user without review permission
    assert db.execute("select count(*) from intel_embeddings").fetchone()[0] == 42
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        db.execute("select intel_review(%s::jsonb)", [json.dumps({"app_id": ids["m30"], "decisions": []})])
    reset(db)
    as_user(db, VIEWER)
    for fn in ("intel_store_embeddings", "intel_store_classifications", "intel_work", "intel_sync_taxonomy", "intel_labels"):
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            db.execute(f"select {fn}('{{}}'::jsonb)")
        reset(db)
        as_user(db, VIEWER)
    reset(db)


def test_store_label_classifier_is_evaluated_out_of_fold(intel):
    db, ids = intel["db"], intel["ids"]
    s = run(intel, clusters=False)
    assert s["store_label_models"]["attributes"] >= 2
    ev = db.execute("select eval_set, support, note from intel_eval where method = 'store_label_classifier' "
                    "and attr_key = 'genre_puzzle'").fetchone()
    assert ev[0] == "store_genre_cv" and ev[1] == 14 and "cross-validation" in ev[2]
    # never suggests what the store already says
    assert not db.execute("""select count(*) from intel_classifications c join intel_official o using (app_id, attr_key)
                             where c.method = 'store_label_classifier'""").fetchone()[0]
    assert db.execute("select bool_and(calibrated_confidence between 0 and 1) from intel_classifications "
                      "where method = 'store_label_classifier'").fetchone()[0] in (True, None)


def test_a_classifier_without_a_pattern_is_measured_but_not_used():
    import numpy as np
    from tracker.intel import classify
    rng = np.random.default_rng(3)
    noise = {i: rng.normal(size=16) for i in range(60)}
    rows, evals, used = classify.train_and_predict({"merge": (set(range(30)), set(range(30, 60)))}, noise, {}, "t")
    assert used == [] and rows == [] and "not better" in evals[0]["note"] and evals[0]["support"] == 30
    real = {i: rng.normal(size=16) + (3 if i < 30 else 0) for i in range(60)}
    rows, evals, used = classify.train_and_predict({"merge": (set(range(30)), set(range(30, 60)))}, real, {}, "t")
    assert used == ["merge"] and rows and evals[0]["f1"] > 0.9
