"""Google Play: parsers, verified matching rules and migration 0010."""
import os

import psycopg
import pytest
from psycopg.types.json import Jsonb

from tracker.models import AppInfo, ChartDef, ChartResult, Entry, SourceOutput, now_utc
from tracker.sources import google_play as gp
from tracker.storage import RpcStore

FIX = os.path.join(os.path.dirname(__file__), "fixtures")


def read(name):
    with open(os.path.join(FIX, name), encoding="utf-8") as fh:
        return fh.read()


# --- parsers ---------------------------------------------------------------------------------

def test_details_page_fields():
    d = gp.parse_details(read("play_details_coc.html"))
    assert d["name"] == "Clash of Clans" and d["developer"] == "Supercell"
    assert d["genre"] == "Strategy" and d["genre_id"] == "GAME_STRATEGY"
    assert d["tags"][:2] == ["Strategy", "Build & battle"] and "Multiplayer" in d["tags"]
    assert d["installs"] == "500,000,000+" and d["installs_min"] == 500_000_000
    assert d["released"] == "Sep 30, 2013" and d["rating_count"] > 1_000_000
    assert d["price_micros"] == 0
    assert d["icon"].startswith("https://play-lh.googleusercontent.com/")
    assert 1 <= len(d["screenshots"]) <= gp.MAX_SCREENSHOTS
    assert d["trailer"].startswith("https://www.youtube.com/watch?v=")
    assert "<br>" not in d["description"]


def test_details_become_snapshot_and_assets():
    d = gp.parse_details(read("play_details_coc.html"))
    app, asset = gp.details_to_app("com.supercell.clashofclans", d, "tr", now_utc())
    assert app.store_id == "google_play" and app.source_id == "google_play_details"
    assert str(app.release_date) == "2013-09-30" and app.price == 0
    # the install range is an estimate (lower bound), never a main column
    assert app.estimates == {"installs": "500,000,000+", "installs_min": 500_000_000}
    kinds = {m["kind"] for m in asset["media"]}
    assert {"icon_large", "screenshot", "trailer"} <= kinds
    assert all(m["url"].startswith("https://") for m in asset["media"])
    assert asset["texts"] and asset["texts"][0]["lang"] == "en"


def test_missing_rating_is_not_zero():
    d = gp.parse_details(read("play_details_coc.html"))
    d["rating"] = 0
    app, _ = gp.details_to_app("x.y", d, "us", now_utc())
    assert app.rating is None and app.rating_scale_max is None


def test_featured_collections_keep_store_order_and_kind():
    cols = gp.parse_featured(read("play_featured_tr.html"))
    kinds = {c["kind"]: c for c in cols}
    assert {"pre_registration", "early_access", "live_events", "made_in_country"} <= set(kinds)
    assert kinds["made_in_country"]["title"] == "Made in Turkey"
    pre = kinds["pre_registration"]["items"]
    assert len(pre) == len({i["store_app_id"] for i in pre}) > 5
    # the empty 'Top charts' frame is not a collection: Play charts are not collected
    assert not any("top chart" in c["title"].lower() for c in cols)


def test_collection_kind_rules():
    assert gp.collection_kind("promotion_3000000d51_pre_registration_games", "x") == "pre_registration"
    assert gp.collection_kind("promotion_30029b2_earlyaccessgames", "x") == "early_access"
    assert gp.collection_kind("1non_personalized_mid_stream_popular_live_ops_GAME", "x") == "live_events"
    assert gp.collection_kind("promotion_editorialevergreen_made_in_games", "Made in Turkey") == "made_in_country"
    assert gp.collection_kind("promotion_300297e_games_we_are_playing", "In everyone's hands") == "editorial"
    assert gp.collection_kind("promotion_x_made_in_games", "Games to stay entertained") == "editorial"
    assert gp.collection_kind("promotion_x_made_in_games", "Homegrown games") == "made_in_country"


# --- matching rules --------------------------------------------------------------------------

@pytest.mark.parametrize("ios_dev,play_dev,ok", [
    ("Dream Games", "Dream Games, Ltd.", True),
    ("Crazy Labs", "CrazyLabs LTD", True),
    ("Circle Games", "Circle Games Teknoloji A.Ş.", True),
    ("MELIH KAZANCIOGLU", "Melih Kazancıoğlu", True),
    ("Game Duo Co.,Ltd.", "Gameduo", True),
    ("Tencent Mobile International", "Level Infinite", False),
    ("Games Inc", "Mobile Games Ltd", False),        # only legal/generic words in common
])
def test_developer_agreement(ios_dev, play_dev, ok):
    assert gp.developer_agrees(ios_dev, play_dev) is ok


def test_identifier_plus_confirmation_is_verified():
    play = {"name": "PUBG MOBILE", "developer": "Level Infinite", "website": None}
    status, ev = gp.verify_match({"bundle_id": "com.tencent.ig", "name": "PUBG MOBILE",
                                  "developer": "Tencent Mobile International"}, play)
    assert status == "verified" and ev["confirmations"] == ["game title"]


def test_identifier_alone_stays_candidate():
    status, ev = gp.verify_match({"bundle_id": "com.example.game", "name": "Space Cats", "developer": "Alpha"},
                                 {"name": "Totally Different", "developer": "Beta Corp", "website": None})
    assert status == "candidate" and ev["confirmations"] == []


# --- collection with a fake HTTP client --------------------------------------------------------

class FakeResp:
    def __init__(self, text):
        self.text, self.status_code, self.headers = text, 200, {"Content-Type": "text/html"}


class FakeHttp:
    def __init__(self, missing=()):
        self.calls, self.missing = [], set(missing)

    def get(self, url, params=None, headers=None):
        from tracker.http import FetchError
        self.calls.append((url, dict(params or {})))
        if "category/GAME" in url:
            return FakeResp(read("play_featured_tr.html"))
        if params["id"] in self.missing:
            raise FetchError("HTTP 404", 404)
        return FakeResp(read("play_details_coc.html"))


class FakeStore:
    def play_details_due(self, featured, limit, days):
        return [{"store_app_id": featured[0], "country": "tr"}]

    def play_probe_queue(self, limit):
        return [{"apple_app_id": 7, "bundle_id": "com.supercell.clashofclans", "country": "gb",
                 "name": "Clash of Clans", "developer": "Supercell"},
                {"apple_app_id": 8, "bundle_id": "com.nobody.missing", "country": "us", "name": "X", "developer": "Y"},
                {"apple_app_id": 9, "bundle_id": "not a package", "country": "us"}]


def test_collect_featured_details_and_probes():
    http = FakeHttp(missing={"com.nobody.missing"})
    out = gp.collect(http, FakeStore(), countries=("tr", "us"), max_details=5, max_probes=5)
    assert len(out.featured) == 2 and all(p["status"] == "ok" for p in out.featured)
    assert sum(1 for u, _ in http.calls if "category/GAME" in u) == 2
    probes = {r["apple_app_id"]: r for r in out.links}
    assert probes[7]["outcome"] == "found" and probes[7]["status"] == "verified"
    assert probes[8]["outcome"] == "not_found" and probes[9]["outcome"] == "invalid_id"
    assert not out.results          # never any chart: Play ranks are not collected
    # probes ask the storefront where the iOS game charts
    assert ("https://play.google.com/store/apps/details", {"id": "com.supercell.clashofclans", "hl": "en", "gl": "gb"}) in http.calls


# --- database (migration 0010) ------------------------------------------------------------------

db_tests = pytest.mark.usefixtures("db")


def _seed(pg_rpc):
    store = RpcStore(pg_rpc)
    run = store.start_run("test", None)
    t = now_utc()
    store.save_chart(run, ChartResult(chart=ChartDef("apple_app_store:tr:top_free", "apple_app_store", "tr", "top_free",
                                                     "apple_itunes_rss_legacy", 100), collected_at=t,
                                      entries=[Entry(1, "111", "Clash"), Entry(2, "222", "Other")]))
    store.save_apps(run, [
        AppInfo(store_id="apple_app_store", store_app_id="111", country="tr", source_id="apple_lookup", collected_at=t,
                name="Clash of Clans", developer="Supercell", genre="Strategy", raw={"bundleId": "com.supercell.clashofclans"}),
        AppInfo(store_id="apple_app_store", store_app_id="222", country="tr", source_id="apple_lookup", collected_at=t,
                name="Other", developer="Someone", raw={"bundleId": "com.someone.other"})])
    return store, run


@db_tests
def test_probe_queue_links_and_coverage(db, pg_rpc):
    store, run = _seed(pg_rpc)
    q = store.play_probe_queue(10)
    assert [x["bundle_id"] for x in q] == ["com.supercell.clashofclans", "com.someone.other"]
    assert q[0]["country"] == "tr" and q[0]["developer"] == "Supercell"

    out = gp.collect(FakeHttp(missing={"com.someone.other"}), type("S", (), {
        "play_details_due": lambda self, f, l, d: [], "play_probe_queue": lambda self, l: q})(),
        countries=(), max_details=0, max_probes=10)
    store.save_apps(run, out.apps)
    got = store.save_links(out.links)
    assert got == {"probes": 2, "verified": 1, "candidates": 0}
    assert store.play_probe_queue(10) == []          # both checked: nothing re-probed within 30 days
    row = db.execute("select apple_store_app_id, play_store_app_id, installs, play_genre from cross_store_games").fetchone()
    assert row == ("111", "com.supercell.clashofclans", "500,000,000+", "Strategy")
    cov = db.execute("select games, looked_up, on_play_verified from ios_chart_play_coverage").fetchone()
    assert cov == (2, 2, 1)


@db_tests
def test_link_needs_identical_identifier(db, pg_rpc):
    store, run = _seed(pg_rpc)
    store.save_apps(run, [AppInfo(store_id="google_play", store_app_id="com.other.pkg", country="us",
                                  source_id="google_play_details", collected_at=now_utc(), name="Clash of Clans")])
    aid = db.execute("select app_id from apps where store_app_id = '111'").fetchone()[0]
    got = store.save_links([{"apple_app_id": aid, "bundle_id": "com.supercell.clashofclans", "outcome": "found",
                             "play_app_id": "com.other.pkg", "status": "verified", "evidence": {}}])
    assert got["verified"] == 0
    assert db.execute("select count(*) from cross_store_links").fetchone()[0] == 0


@db_tests
def test_featured_lists_are_stored_as_display_order(db, pg_rpc):
    store, run = _seed(pg_rpc)
    page = gp.collect(FakeHttp(), None, countries=("tr",), max_details=0, max_probes=0).featured
    got = store.save_featured(run, page)
    assert got["collections"] >= 4 and got["entries"] > 50
    again = store.save_featured(run, page)                 # same run again: replaced, not duplicated
    assert again == got
    assert db.execute("select count(distinct collection_id) from featured_latest").fetchone()[0] == got["collections"]
    assert db.execute("select title from featured_latest where kind = 'made_in_country' limit 1").fetchone()[0] == "Made in Turkey"
    # no Play chart snapshot was written
    assert db.execute("select count(*) from chart_snapshots cs join charts c using (chart_id) "
                      "where c.store_id = 'google_play'").fetchone()[0] == 0


@db_tests
def test_due_details_prefer_featured_and_skip_fresh(db, pg_rpc):
    store, run = _seed(pg_rpc)
    store.save_featured(run, gp.collect(FakeHttp(), None, countries=("tr",), max_details=0, max_probes=0).featured)
    due = store.play_details_due(["be.joon.nuts"], 500, 7)
    assert due[0]["store_app_id"] == "be.joon.nuts" and len(due) > 50
    store.save_apps(run, [AppInfo(store_id="google_play", store_app_id="be.joon.nuts", country="tr",
                                  source_id="google_play_details", collected_at=now_utc(), name="NUTS")])
    assert "be.joon.nuts" not in {x["store_app_id"] for x in store.play_details_due(["be.joon.nuts"], 500, 7)}


@db_tests
def test_manual_link_only_for_importers(db, pg_rpc):
    from tests.test_access_db import new_user
    store, run = _seed(pg_rpc)
    store.save_apps(run, [AppInfo(store_id="google_play", store_app_id="com.someone.android", country="us",
                                  source_id="google_play_details", collected_at=now_utc(), name="Other")])
    payload = {"apple_store_app_id": "222", "play_store_app_id": "com.someone.android", "status": "verified_manual"}

    def call(uid):
        with db.transaction():
            db.execute("set local role authenticated")
            db.execute("select set_config('request.jwt.claim.sub', %s, true)", [uid])
            return db.execute("select set_cross_store_link(%s)", [Jsonb(payload)]).fetchone()[0]

    viewer = new_user(db, authorized=True)
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        call(viewer)
    imp = new_user(db, authorized=True)
    db.execute("update dashboard_users set can_import_external = true where user_id = %s", [imp])
    assert call(imp)["status"] == "verified_manual"
    assert db.execute("select count(*) from cross_store_games").fetchone()[0] == 1


@db_tests
@pytest.mark.parametrize("rel", ["featured_pages", "featured_entries", "cross_store_links", "store_probes",
                                 "featured_latest", "play_latest", "cross_store_games", "ios_chart_play_coverage"])
def test_play_relations_closed_to_anon_and_strangers(db, rel):
    from tests.test_access_db import as_role, new_user
    with as_role(db, "anon") as c, pytest.raises(psycopg.errors.InsufficientPrivilege):
        c.execute(f"select * from {rel} limit 1")
    stranger = new_user(db, authorized=False)
    with as_role(db, "authenticated", stranger) as c:
        assert c.execute(f"select count(*) from {rel}").fetchone()[0] == 0
    with as_role(db, "authenticated", stranger) as c, pytest.raises(psycopg.errors.InsufficientPrivilege):
        c.execute("select play_probe_queue('{}'::jsonb)")
