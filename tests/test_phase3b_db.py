"""Phase 3B (migration 0011): canonical names, description queue, external identity suggestions,
tags and similar games, release calendar and verification."""
from datetime import date, timedelta

import psycopg
import pytest
from psycopg.types.json import Jsonb

from tests.test_access_db import as_role, new_user  # noqa: F401
from tests.test_phase3a_db import dataset, do_import, importer
from tracker.models import AppInfo, Entry, ChartResult, description_lang, now_utc
from tracker.catalog import build_catalog
from tracker.storage import RpcStore

pytestmark = pytest.mark.usefixtures("db")


def _store(pg_rpc):
    store = RpcStore(pg_rpc)
    return store, store.start_run("test", None)


def app(store_app_id, country, name, store_id="apple_app_store", source_id="apple_lookup", **kw):
    return AppInfo(store_id=store_id, store_app_id=store_app_id, country=country, source_id=source_id,
                   collected_at=now_utc(), name=name, **kw)


# --- canonical names ---------------------------------------------------------------------------

def test_canonical_name_is_stable_and_localized_titles_are_kept(db, pg_rpc):
    store, run = _store(pg_rpc)
    # the Korean listing is the newest: before 0011 it became the game's name everywhere
    store.save_apps(run, [app("100", "us", "Tidy Room!"), app("100", "tr", "Tidy Room!"),
                          app("100", "jp", "お部屋のお片付け"), app("100", "kr", "방 정리!"),
                          app("200", "kr", "쿠키런"), app("200", "tr", "Cookie Run: Kingdom"),
                          app("300", "kr", "리니지M"),
                          app("400", "cn", "王者荣耀"), app("400", "us", "Honor of Kings")])
    store.rpc("refresh_dashboard_cache", {})
    names = {r[0]: r[1:] for r in db.execute(
        "select a.store_app_id, n.canonical_name, n.canonical_basis, n.en_name, n.original_is_chinese "
        "from app_names_en n join apps a using (app_id)").fetchall()}
    assert names["100"] == ("Tidy Room!", "us_app_store", "Tidy Room!", False)
    assert names["200"][:2] == ("Cookie Run: Kingdom", "latin_script_listing")
    assert names["300"][:2] == ("리니지M", "other_listing")            # nothing else to go on: kept as it is
    assert names["400"][:2] == ("Honor of Kings", "us_app_store")
    local = {(r[0], r[1]) for r in db.execute(
        "select l.country, l.name from app_localized_names l join apps a using (app_id) where a.store_app_id = '100'")}
    assert local == {("us", "Tidy Room!"), ("tr", "Tidy Room!"), ("jp", "お部屋のお片付け"), ("kr", "방 정리!")}


def test_china_only_game_keeps_its_chinese_name_with_labelled_english(db, pg_rpc):
    store, run = _store(pg_rpc)
    store.save_apps(run, [app("77", "cn", "白银之城", store_id="taptap_cn", source_id="taptap_html")])
    store.rpc("store_translations", {"engine": "test", "rows": [{"src_text": "白银之城", "tgt_text": "City of Silver"}]})
    store.rpc("refresh_dashboard_cache", {})
    row = db.execute("select canonical_name, canonical_basis, original_is_chinese, en_name, en_name_basis "
                     "from app_names_en").fetchone()
    assert row == ("白银之城", "china_listing", True, "City of Silver", "machine")


# --- descriptions ------------------------------------------------------------------------------

def test_description_language_is_identified_not_guessed():
    assert description_lang("Match tiles and decorate your room.") == "en"
    assert description_lang("방을 정리하고 꾸미세요. 퍼즐을 풀어 보상을 받으세요.") == "ko"
    assert description_lang("お部屋をきれいに片付けよう！パズルを解いてご褒美をもらおう。") == "ja"
    assert description_lang("Odanı topla, bulmacaları çöz ve ödüller kazan.") == "und"


def _chart(store, run, chart_id, app_ids):
    chart = next(c for c in build_catalog() if c.chart_id == chart_id)
    res = ChartResult(chart=chart, collected_at=now_utc(), http_status=200)
    res.entries = [Entry(rank=i + 1, store_app_id=a, name=a) for i, a in enumerate(app_ids)]
    store.save_chart(run, res)


def test_description_queue_tries_us_first_then_where_the_game_charts(db, pg_rpc):
    store, run = _store(pg_rpc)
    store.save_apps(run, [app("1", "tr", "A"), app("2", "tr", "B"), app("3", "tr", "C")])
    _chart(store, run, "apple_app_store:tr:top_free", ["1", "2", "3"])
    store.save_assets([{"store_id": "apple_app_store", "store_app_id": "3", "country": "us", "source_id": "apple_lookup",
                        "collected_at": now_utc().isoformat(), "media": [],
                        "texts": [{"field": "description", "lang": "en", "body": "Has one."}]}])
    assert store.apple_description_queue(10) == [{"store_app_id": "1", "country": "us"}, {"store_app_id": "2", "country": "us"}]
    store.record_description_attempts("us", ["1"])
    # US tried recently without a description: next, the storefront where it charts
    assert store.apple_description_queue(10) == [{"store_app_id": "1", "country": "tr"}, {"store_app_id": "2", "country": "us"}]
    store.record_description_attempts("tr", ["1"])
    assert store.apple_description_queue(10) == [{"store_app_id": "2", "country": "us"}]


def test_other_language_description_only_fills_a_gap(db, pg_rpc):
    store, run = _store(pg_rpc)
    store.save_apps(run, [app("1", "kr", "A"), app("2", "kr", "B")])
    t = now_utc().isoformat()
    row = lambda sid, lang, body: {"store_id": "apple_app_store", "store_app_id": sid, "country": "kr",
                                   "source_id": "apple_lookup", "collected_at": t, "media": [],
                                   "texts": [{"field": "description", "lang": lang, "body": body}]}
    store.save_assets([row("1", "ko", "한국어 설명"), row("1", "ko", "두 번째 설명")])
    store.save_assets([row("2", "en", "English text"), row("2", "und", "Texte français")])
    got = db.execute("select a.store_app_id, t.lang from app_texts t join apps a using (app_id) order by 1, 2").fetchall()
    assert got == [("1", "ko"), ("2", "en")]
    best = dict(db.execute("select a.store_app_id, d.lang from app_description_any d join apps a using (app_id)").fetchall())
    assert best == {"1": "ko", "2": "en"}


# --- external identity: suggestions, confirmed by a person -----------------------------------

def _decide(db, uid, payload):
    with db.transaction():
        db.execute("set local role authenticated")
        db.execute("select set_config('request.jwt.claim.sub', %s, true)", [uid])
        return db.execute("select decide_external_match(%s)", [Jsonb(payload)]).fetchone()[0]


def test_external_names_get_suggestions_not_silent_links(db, pg_rpc):
    uid = importer(db)
    do_import(db, uid, dataset())
    store, run = _store(pg_rpc)
    store.save_apps(run, [app("1300146617", "us", "Free Fire: Storm Arena", developer="Garena")])
    res = store.rpc("refresh_external_matches", {})
    assert res["new_suggestions"] >= 1
    s = db.execute("select suggestion_id, method, status from external_match_suggestions "
                   "where target_name = 'Free Fire: Storm Arena'").fetchone()
    assert s[1:] == ("exact_title", "open")
    # nothing is linked until a person confirms
    assert db.execute("select match_status from external_metrics where game_name = 'Free Fire: Storm Arena'").fetchone()[0] == "unmatched"
    stranger = new_user(db, authorized=True)                  # a dashboard user who may not import
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        _decide(db, stranger, {"suggestion_id": s[0], "decision": "confirm"})
    assert _decide(db, uid, {"suggestion_id": s[0], "decision": "confirm"})["linked"] >= 1
    assert db.execute("select match_status from external_metrics where game_name = 'Free Fire: Storm Arena'").fetchone()[0] == "matched_verified"
    assert store.rpc("refresh_external_matches", {})["new_suggestions"] == 0     # matched names leave the queue


def test_a_name_shared_by_two_games_gets_no_suggestion(db, pg_rpc):
    uid = importer(db)
    do_import(db, uid, dataset())
    store, run = _store(pg_rpc)
    store.save_apps(run, [app("1", "us", "Free Fire: Storm Arena"), app("2", "gb", "Free Fire - Storm Arena")])
    store.rpc("refresh_external_matches", {})
    assert not db.execute("select 1 from external_match_suggestions where target_name = 'Free Fire: Storm Arena'").fetchone()


def test_subtitle_needs_a_separator(db, pg_rpc):
    uid = importer(db)
    do_import(db, uid, dataset())
    store, run = _store(pg_rpc)
    store.save_apps(run, [app("1", "us", "Free Fire: Storm Arenas")])       # a different, longer title
    store.rpc("refresh_external_matches", {})
    assert not db.execute("select 1 from external_match_suggestions").fetchone()


# --- tags, genres, similar games -----------------------------------------------------------------

def test_similar_games_share_tags_and_explain_why(db, pg_rpc):
    store, run = _store(pg_rpc)
    store.save_apps(run, [
        app("a", "us", "Merge Town", store_id="google_play", source_id="google_play_details", genre="Puzzle",
            genre_id="GAME_PUZZLE", tags=["Merge", "Casual", "Renovation"]),
        app("b", "us", "Merge Farm", store_id="google_play", source_id="google_play_details", genre="Puzzle",
            genre_id="GAME_PUZZLE", tags=["Merge", "Renovation", "Farming"]),
        app("c", "us", "Shooter", store_id="google_play", source_id="google_play_details", genre="Action",
            genre_id="GAME_ACTION", tags=["Shooter", "Casual"]),
    ])
    store.rpc("refresh_dashboard_cache", {})
    me = db.execute("select app_id from apps where store_app_id = 'a'").fetchone()[0]
    rows = db.execute("select a.store_app_id, s.shared_tags, s.same_genre from similar_games(%s) s join apps a using (app_id)",
                      [Jsonb({"app_id": me})]).fetchall()
    assert [(r[0], sorted(r[1]), r[2]) for r in rows] == [("b", ["Merge", "Renovation"], True)]   # one shared tag is not enough
    genre = db.execute("select normalized_genre, basis from app_genre_main where app_id = %s", [me]).fetchone()
    assert genre == ("Puzzle", "store_genre_id")
    sub = {r[0]: r[1] for r in db.execute("select tag, games from genre_subgenres where normalized_genre = 'Puzzle'")}
    assert sub["Merge"] == 2 and "Puzzle" not in sub


# --- release calendar and verification ------------------------------------------------------------

def test_release_calendar_keeps_store_dates_and_first_observed_apart(db, pg_rpc):
    store, run = _store(pg_rpc)
    released = date.today() - timedelta(days=400)
    store.save_apps(run, [app("old", "us", "Old Game", release_date=released),
                          app("new", "us", "New Game", release_date=date.today() - timedelta(days=3)),
                          app("soon", "us", "Soon", release_date=date.today() + timedelta(days=10))])
    store.rpc("refresh_dashboard_cache", {})
    rows = {r[0]: r[1:] for r in db.execute(
        "select title, calendar_date, date_basis, status, first_observed from release_calendar where kind = 'store_listing'")}
    assert rows["Old Game"][0] == released and rows["Old Game"][1] == "store_listing"
    assert rows["Old Game"][3] == date.today()           # first observed today, released long ago: kept apart
    assert rows["Soon"][2] == "scheduled"
    ver = dict(db.execute("select a.store_app_id, v.verification from release_verification v join apps a using (app_id)").fetchall())
    assert ver == {"old": "store_listing_only", "new": "store_listing_only", "soon": "scheduled"}
    stats = db.execute("select released_30d, scheduled from genre_release_stats").fetchall()
    assert sum(r[0] for r in stats) == 1 and sum(r[1] for r in stats) == 1


@pytest.mark.parametrize("rel", ["app_localized_names", "app_description_any", "release_calendar", "release_verification",
                                 "external_match_suggestions", "external_match_open", "app_tags", "genre_subgenres",
                                 "loop_templates", "description_attempts", "genre_release_stats", "game_catalog"])
def test_phase3b_relations_are_closed_to_anon_and_strangers(db, rel):
    with as_role(db, "anon") as c:
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            c.execute(f"select * from {rel} limit 1")
    stranger = new_user(db, authorized=False)
    with as_role(db, "authenticated", stranger) as c:
        try:
            assert c.execute(f"select count(*) from {rel}").fetchone()[0] == 0
        except psycopg.errors.InsufficientPrivilege:
            pass


def test_apple_description_pass_uses_its_share_and_records_attempts():
    from tracker.sources import apple

    class Resp:
        def __init__(self, data):
            self.data, self.status_code = data, 200

        def json(self):
            return self.data

    class Http:
        calls = []

        def remaining(self, host):
            return 49 - len(self.calls)

        def get(self, url, params=None):
            self.calls.append(params)
            ids = params["id"].split(",")
            return Resp({"results": [{"wrapperType": "software", "trackId": int(i), "trackName": f"G{i}",
                                      "description": "Build towers and defend your castle."} for i in ids]})

    class Store:
        attempts = []

        def apple_description_queue(self, limit):
            return [{"store_app_id": str(i), "country": "us"} for i in range(1, 251)]

        def record_description_attempts(self, country, ids):
            self.attempts.append((country, len(ids)))

    http, store = Http(), Store()
    out = apple.collect(http, [], store=store, description_requests=2)
    assert len(http.calls) == 2 and all(c["country"] == "us" for c in http.calls)
    assert store.attempts == [("us", 100), ("us", 100)]
    assert sum(1 for a in out.assets if a["texts"]) == 200
