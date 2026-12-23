"""Phase 3A (migration 0008): dataset import, store media and texts, translations, new storefronts."""
import json
import os

import psycopg
import pytest
from psycopg.types.json import Jsonb

from tests.test_access_db import as_role, market, new_user  # noqa: F401  (fixture re-export)
from tracker.models import AppInfo, now_utc
from tracker.storage import RpcStore

pytestmark = pytest.mark.usefixtures("db")

SAMPLE = os.path.join(os.path.dirname(__file__), "fixtures", "external_dataset_sample.json")


def dataset():
    with open(SAMPLE, encoding="utf-8") as fh:
        return json.load(fh)


def importer(db):
    uid = new_user(db, authorized=True)
    db.execute("update dashboard_users set can_import_external = true where user_id = %s", [uid])
    return uid


def do_import(db, uid, payload):
    with db.transaction():
        db.execute("set local role authenticated")
        db.execute("select set_config('request.jwt.claim.sub', %s, true)", [uid])
        return db.execute("select import_external_dataset(%s)", [Jsonb(payload)]).fetchone()[0]


# --- dataset import ------------------------------------------------------------------------

def test_dataset_import_counts_and_rejects(db):
    uid = importer(db)
    res = do_import(db, uid, dataset())
    assert res["accepted"] == {"sources": 7, "game_metrics": 2, "market_metrics": 3, "benchmarks": 2, "releases": 3}
    reasons = {(r["section"], r["id"]): r["reason"] for r in res["rejected"]}
    assert res["rejected_count"] == 5 == len(reasons)
    assert "no evaluated source for host" in reasons[("sources", "bad_host")]
    assert "unknown or rejected source_id" in reasons[("game_metrics", "Orphan")]
    assert "not defined in external_metric_defs" in reasons[("game_metrics", "Odd metric")]
    assert "not mapped in external_subjects" in reasons[("market_metrics", "Atlantis")]
    assert "none of its source_ids" in reasons[("release_discovery", "No Source Game")]


def test_dataset_import_is_idempotent(db):
    uid = importer(db)
    first = do_import(db, uid, dataset())
    second = do_import(db, uid, dataset())
    assert first["newly_created"] == {"sources": 7, "metrics": 7, "releases": 3}
    assert second["newly_created"] == {"sources": 0, "metrics": 0, "releases": 0}
    assert db.execute("select count(*) from external_reports").fetchone()[0] == 7
    assert db.execute("select count(*) from external_metrics").fetchone()[0] == 7
    assert db.execute("select count(*) from game_releases").fetchone()[0] == 3


def test_dataset_keeps_provenance_and_never_invents(db):
    uid = importer(db)
    do_import(db, uid, dataset())
    rows = {r[0]: r[1:] for r in db.execute(
        "select source_key, publication_date, original_provider, published_via, retrieved_on "
        "from external_reports").fetchall()}
    # Sensor Tower's post has no publication date in the file: stored as unknown, not invented
    assert rows["sensor_tower_reports"][0] is None
    assert rows["mobilegamer_biz"][1:3] == ("AppMagic", "Mobilegamer.biz")
    ga = db.execute("select metric_name, value, value_qualifier, value_low, value_high, period_start, source_locator "
                    "from external_metrics_full where source_key = 'gameanalytics_benchmarks' order by metric_name").fetchall()
    # "just under 4%" is kept as < 4 with the source wording, the 75th percentile as a 6-7 range
    assert ga[0][1:3] == (4, "less_than") and "just under 4%" in ga[0][6]
    assert ga[1][2:5] == ("range", 6, 7)
    # game figures stay unmatched (no verified store id in the file) and keep the source's rank
    g = db.execute("select game_name, source_rank, match_status, data_class, unit, country "
                   "from external_metrics where subject_kind = 'game' order by source_rank").fetchall()
    assert g[0] == ("Free Fire: Storm Arena", 1, "unmatched", "estimated", "count", "ww")


def test_release_dates_stay_in_their_own_columns(db):
    uid = importer(db)
    do_import(db, uid, dataset())
    r = {x[0]: x[1:] for x in db.execute(
        "select title, official_release_date, announced_release_date, regional_release_date, release_region, "
        "observed_available_by, calendar_date_basis, match_status, first_observed_in_db from game_releases_full").fetchall()}
    # an announced global date is not a release date
    assert r["Petit Planet"][:3] == (None, r["Petit Planet"][1], None) and r["Petit Planet"][5] == "announced"
    # a Southeast Asia launch is regional, never global
    mh = r["Monster Hunter Outlanders"]
    assert mh[0] is None and mh[2] is not None and mh[3] == "Southeast Asia" and mh[5] == "regional_release"
    # editorial "available by" is kept apart from the announced date
    sp = r["Silver Palace"]
    assert sp[1] is not None and sp[4] is not None and sp[3] == "Unverified"
    assert all(v[6] == "unmatched" and v[7] is None for v in r.values())


def test_only_flagged_importers_can_import(db):
    viewer = new_user(db, authorized=True)
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        do_import(db, viewer, dataset())
    with as_role(db, "anon") as c, pytest.raises(psycopg.errors.InsufficientPrivilege):
        c.execute("select import_external_dataset(%s)", [Jsonb(dataset())])


def test_link_requires_a_real_store_id(db, pg_rpc):
    uid = importer(db)
    do_import(db, uid, dataset())
    store = RpcStore(pg_rpc)
    run = store.start_run("test", None)
    store.save_apps(run, [AppInfo(store_id="apple_app_store", store_app_id="1300146617", country="us",
                                  source_id="apple_lookup", collected_at=now_utc(), name="Free Fire")])
    mid = db.execute("select metric_id from external_metrics where game_name = 'Free Fire: Storm Arena'").fetchone()[0]

    def link(payload):
        with db.transaction():
            db.execute("set local role authenticated")
            db.execute("select set_config('request.jwt.claim.sub', %s, true)", [uid])
            return db.execute("select link_external_game(%s)", [Jsonb(payload)]).fetchone()[0]

    with pytest.raises(psycopg.errors.InvalidParameterValue):
        link({"kind": "metric", "id": mid, "store_id": "apple_app_store", "store_app_id": "999"})
    assert link({"kind": "metric", "id": mid, "store_id": "apple_app_store", "store_app_id": "1300146617"})["linked"] == 1
    assert db.execute("select match_status from external_metrics where metric_id = %s", [mid]).fetchone()[0] == "matched_verified"


# --- store media and texts -------------------------------------------------------------------

def _apps(pg_rpc, rows):
    store = RpcStore(pg_rpc)
    run = store.start_run("test", None)
    store.save_apps(run, rows)
    return store


def test_assets_are_stored_once_and_refreshed(db, pg_rpc):
    t = now_utc()
    store = _apps(pg_rpc, [AppInfo(store_id="apple_app_store", store_app_id="1", country="us",
                                   source_id="apple_lookup", collected_at=t, name="A")])
    row = {"store_id": "apple_app_store", "store_app_id": "1", "country": "us", "source_id": "apple_lookup",
           "collected_at": t.isoformat(),
           "media": [{"kind": "screenshot", "url": "https://is1.example/1.jpg", "position": 0},
                     {"kind": "screenshot", "url": "http://insecure.example/2.jpg", "position": 1}],
           "texts": [{"field": "description", "lang": "en", "body": "A puzzle game."}]}
    assert store.save_assets([row]) == {"media": 1, "texts": 1}
    store.save_assets([row, {**row, "store_app_id": "unknown"}])       # unknown apps are skipped
    assert db.execute("select count(*) from app_media").fetchone()[0] == 1   # https only, no duplicates
    assert db.execute("select count(*) from app_texts").fetchone()[0] == 1


def test_lookup_cache_names_recent_ids_only(db, pg_rpc):
    store = _apps(pg_rpc, [AppInfo(store_id="apple_app_store", store_app_id="1", country="tr",
                                   source_id="apple_lookup", collected_at=now_utc(), name="A", rating=4.5,
                                   rating_scale_max=5)])
    assert store.fresh_lookups("tr", ["1", "2"]) == {"1"}
    assert store.fresh_lookups("us", ["1", "2"]) == set()        # per storefront


# --- translations ----------------------------------------------------------------------------

def test_official_english_name_wins_over_machine_translation(db, pg_rpc):
    t = now_utc()
    store = _apps(pg_rpc, [
        AppInfo(store_id="apple_app_store", store_app_id="9", country="cn", source_id="apple_lookup",
                collected_at=t, name="王者荣耀", tags=["游戏", "策略"]),
        AppInfo(store_id="apple_app_store", store_app_id="9", country="us", source_id="apple_lookup",
                collected_at=t, name="Honor of Kings"),
        AppInfo(store_id="taptap_cn", store_app_id="77", country="cn", source_id="taptap_html",
                collected_at=t, name="白银之城", tags=["二次元"]),
    ])
    store.rpc("refresh_analytics", {})
    queue = {q["text"]: q["kind"] for q in store.rpc("translation_queue", {"limit": 50})}
    assert "王者荣耀" not in queue                       # it has an official English listing
    assert queue["白银之城"] == "name" and queue["二次元"] == "label"
    store.rpc("store_translations", {"engine": "test-engine", "rows": [
        {"src_text": "白银之城", "tgt_text": "City of Silver"}, {"src_text": "二次元", "tgt_text": ""}]})
    store.rpc("refresh_dashboard_cache", {})          # what the translation job does after storing
    names = {r[0]: r[1:] for r in db.execute(
        "select a.store_app_id, en_name, en_name_basis, machine_engine from app_names_en join apps a using (app_id)").fetchall()}
    assert names["77"] == ("City of Silver", "machine", "test-engine")
    # 0011: a game with a US listing is named by it (canonical name), never by a machine translation
    assert names["9"][:2] == ("Honor of Kings", "original")
    assert "白银之城" not in {q["text"] for q in store.rpc("translation_queue", {"limit": 50})}
    assert "二次元" in {q["text"] for q in store.rpc("translation_queue", {"limit": 50})}   # empty output not cached


# --- storefronts and access -------------------------------------------------------------------

def test_turkiye_storefront_is_registered(db):
    rows = db.execute("select chart_id from charts where country in ('tr', 'jp', 'kr') and active order by 1").fetchall()
    assert [r[0] for r in rows] == [
        "apple_app_store:jp:top_free", "apple_app_store:jp:top_grossing",
        "apple_app_store:kr:top_free", "apple_app_store:kr:top_grossing",
        "apple_app_store:tr:new_releases", "apple_app_store:tr:top_free",
        "apple_app_store:tr:top_grossing", "apple_app_store:tr:top_paid"]
    assert not db.execute("select 1 from charts where store_id = 'google_play' and country = 'tr'").fetchone()


@pytest.mark.parametrize("rel", ["app_media", "app_texts", "text_translations", "game_releases", "game_releases_full",
                                 "app_names_en", "external_metric_defs", "external_subjects"])
def test_new_relations_are_closed_to_anon_and_strangers(db, rel):
    with as_role(db, "anon") as c, pytest.raises(psycopg.errors.InsufficientPrivilege):
        c.execute(f"select * from {rel} limit 1")
    stranger = new_user(db, authorized=False)
    uid = importer(db)
    do_import(db, uid, dataset())
    with as_role(db, "authenticated", stranger) as c:
        assert c.execute(f"select count(*) from {rel}").fetchone()[0] == 0
    with as_role(db, "authenticated", stranger) as c, pytest.raises(psycopg.errors.InsufficientPrivilege):
        c.execute("select ingest_app_assets('{}'::jsonb)")


def test_japanese_or_korean_names_are_not_sent_to_the_chinese_translator(db, pg_rpc):
    t = now_utc()
    store = _apps(pg_rpc, [
        AppInfo(store_id="apple_app_store", store_app_id="31", country="jp", source_id="apple_lookup",
                collected_at=t, name="戦略ゲーム", tags=["戦略"]),          # Japanese (kana)
        AppInfo(store_id="apple_app_store", store_app_id="32", country="jp", source_id="apple_lookup",
                collected_at=t, name="三国志", tags=["戦略"]),              # all-kanji, but a Japanese listing
        AppInfo(store_id="apple_app_store", store_app_id="33", country="kr", source_id="apple_lookup",
                collected_at=t, name="리니지", tags=["게임"]),
    ])
    store.rpc("refresh_analytics", {})
    assert store.rpc("translation_queue", {"limit": 50}) == []
    rows = db.execute("select original_is_chinese, en_name_basis from app_names_en").fetchall()
    assert rows and all(r == (False, "original") for r in rows)
