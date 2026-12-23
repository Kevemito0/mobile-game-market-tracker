"""Parser tests against real pages saved during Phase 1/2 (trimmed to the parts the parsers read)."""
import json
from datetime import date

import pytest

from tracker.models import ChartDef, now_utc
from tracker.sources import apple, appbrain, google_play, ninegame, taptap, xiaomi

APPLE_GROSSING = ChartDef("apple_app_store:us:top_grossing", "apple_app_store", "us", "top_grossing",
                          "apple_itunes_rss_legacy", 100)
APPLE_NEW = ChartDef("apple_app_store:us:new_releases", "apple_app_store", "us", "new_releases",
                     "apple_itunes_rss_legacy", None, is_ranking=False)


def test_apple_rss_chart(fixture_text, ts):
    entries, apps, updated = apple.parse_rss(json.loads(fixture_text("apple_rss_top_grossing.json")), APPLE_GROSSING, ts)
    assert [e.rank for e in entries] == [1, 2, 3, 4, 5]
    assert entries[0].store_app_id.isdigit() and entries[0].name
    a = apps[0]
    assert a.genre_id == "6014" and a.developer and a.store_url.startswith("https://apps.apple.com/")
    assert isinstance(a.release_date, date) and a.release_date_raw
    assert a.rating is None and a.rating_count is None   # the feed has no ratings: stays None
    assert updated


def test_apple_new_releases_filtered_to_games(fixture_text, ts):
    data = json.loads(fixture_text("apple_rss_new.json"))
    feed = data["feed"]["entry"]
    game_positions = [i for i, e in enumerate(feed, 1) if e["category"]["attributes"]["im:id"] == "6014"]
    entries, apps, _ = apple.parse_rss(data, APPLE_NEW, ts)
    assert 0 < len(entries) == len(game_positions) < len(feed)
    assert all(a.genre_id == "6014" for a in apps)
    # finding 3: ranks are Apple's feed positions, gaps where non-games were, never renumbered
    assert [e.rank for e in entries] == game_positions
    assert game_positions != list(range(1, len(entries) + 1))


def test_apple_entry_without_id_keeps_other_ranks(fixture_text, ts):
    data = json.loads(fixture_text("apple_rss_top_grossing.json"))
    del data["feed"]["entry"][1]["id"]["attributes"]["im:id"]
    entries, _, _ = apple.parse_rss(data, APPLE_GROSSING, ts)
    assert [(e.rank, bool(e.store_app_id)) for e in entries] == [(1, True), (2, False), (3, True), (4, True), (5, True)]


def test_apple_lookup(fixture_text, ts):
    apps = apple.parse_lookup(json.loads(fixture_text("apple_lookup.json")), "us", ts)
    assert len(apps) == 3
    for a in apps:
        assert a.source_id == "apple_lookup" and a.rating_scale_max == 5
        assert 0 < a.rating <= 5 and a.rating_count > 0
        assert a.genre and a.release_date and a.developer
        assert a.review_count is None    # Apple gives rating counts, not written-review counts
        assert a.raw["icon_url"].startswith("https://is1-ssl.mzstatic.com/")


def test_play_details(fixture_text):
    d = google_play.parse_details(fixture_text("play_details.html"))
    assert d["name"] == "Royal Match"
    assert d["genre"] == "Puzzle" and d["genre_id"] == "GAME_PUZZLE"
    assert google_play._release_date(d["released"]) == date(2021, 2, 25)
    assert 1 <= d["rating"] <= 5 and d["rating_count"] > 1_000_000
    assert d["installs"].endswith("+")    # a bucket: stored as an estimate only


def test_appbrain_page(fixture_text):
    rows = appbrain.parse_ranking_page(fixture_text("appbrain_us_top_free.html"), "us")
    assert len(rows) == 100 and rows[0]["rank"] == 1
    assert rows[1]["package"] == "com.roblox.client" and rows[1]["developer"] == "Roblox Corporation"
    assert rows[1]["installs_total"]      # rounded estimate such as '1.8 B'


def test_appbrain_country_guard(fixture_text):
    # AppBrain answers unsupported countries with the US chart; it must never be stored as that country.
    with pytest.raises(appbrain.CountryMismatch):
        appbrain.parse_ranking_page(fixture_text("appbrain_us_top_free.html"), "de")
    with pytest.raises(appbrain.CountryMismatch):
        appbrain.parse_ranking_page(fixture_text("appbrain_us_top_free.html"), "cn")


def test_taptap_top_pages(fixture_text):
    charts = taptap.parse_top_page(fixture_text("taptap_top_download.html"))
    assert set(charts) == {"hot", "reserve", "pop", "new"}
    hot = charts["hot"]
    assert [e.rank for e, _, _ in hot] == list(range(1, 11))
    entry, rating, _ = hot[0]
    assert entry.store_app_id == "754910" and entry.name == "白银之城" and rating == 6.2
    sell = taptap.parse_top_page(fixture_text("taptap_top_sell.html"))
    assert {"sell", "in_app_event_reserve", "exclusive", "action"} <= set(sell)


def test_taptap_app_page(fixture_text):
    d = taptap.parse_app_page(fixture_text("taptap_app.html"))
    assert d["developer"] == "乐元素" and d["rating"] == 6.2 and d["rating_max"] == 10
    assert d["rating_count"] == 26212 and "二次元" in d["tags"]
    assert d["icon_url"].endswith("_tap_appicon.jpg")   # the app icon, not a screenshot


def test_xiaomi_list(fixture_text):
    rows = xiaomi.parse_list_page(fixture_text("xiaomi_page1.html"))
    assert len(rows) >= 30
    assert rows[0] == ("com.tencent.tmgp.sgame", "王者荣耀", "网游RPG")
    assert xiaomi.parse_list_page(fixture_text("xiaomi_page_empty.html")) == []


def test_9game_daily(fixture_text):
    rows = ninegame.parse_rank_page(fixture_text("9game_daily.html"))
    assert len(rows) == 20
    assert rows[0]["slug"] == "wjmtjq" and rows[0]["name"] == "我叫MT：崛起" and rows[0]["rating"] == 8.6
    assert rows[0]["tags"] == ["放置挂机", "即时战斗"]


# --- finding 3: display-order sources keep every item's position ------------

def test_xiaomi_item_without_link_keeps_positions(fixture_text):
    from bs4 import BeautifulSoup
    soup = BeautifulSoup(fixture_text("xiaomi_page1.html"), "lxml")
    items = soup.select("ul.applist li")
    original = xiaomi.parse_list_page(str(soup))
    for a in items[2].select("a"):
        a.unwrap()                                   # third item loses its app link
    rows = xiaomi.parse_list_page(str(soup))
    assert len(rows) == len(original)
    assert rows[2][0] is None and rows[3] == original[3]


def test_xiaomi_duplicate_across_pages_rejected(fixture_text):
    from tests.test_http import FakeResp, FakeSession
    from tracker.catalog import build_catalog
    from tracker.http import HttpClient
    from tracker.validate import validate_chart
    page = fixture_text("xiaomi_page1.html")
    session = FakeSession({"robots.txt": [FakeResp(404)],
                           "catTopList/15": [FakeResp(200, page), FakeResp(200, page),
                                             FakeResp(200, fixture_text("xiaomi_page_empty.html"))]})
    chart = next(c for c in build_catalog() if c.store_id == "xiaomi_cn")
    res = validate_chart(xiaomi.collect(HttpClient(sleep=lambda s: None, session=session), [chart]).results[0])
    n = len(xiaomi.parse_list_page(page))
    assert [e.rank for e in res.entries] == list(range(1, n + 1))     # page 2 repeats page 1: all rejected
    assert res.status == "partial" and any("duplicate app" in w for w in res.warnings)


def test_9game_item_without_slug_keeps_positions(fixture_text):
    html = fixture_text("9game_daily.html")
    original = ninegame.parse_rank_page(html)
    broken = html.replace(f'href="{original[1]["url"]}"', 'href=""', 1)
    rows = ninegame.parse_rank_page(broken)
    assert len(rows) == 20 and rows[1]["slug"] is None and rows[2]["slug"] == original[2]["slug"]


def test_taptap_card_without_rank_is_not_given_one(fixture_text):
    html = fixture_text("taptap_top_download.html").replace("ranking-card__rank-number", "x-rank", 1)
    hot = taptap.parse_top_page(html)["hot"]
    assert hot[0][0].rank == 0                       # unknown: the validator drops and reports it
    assert [e.rank for e, _, _ in hot[1:]] == list(range(2, 11))


# --- finding 6: Apple's 49-request cap, retries included ---------------------

def _apple_session(lookup_status):
    from tests.test_http import FakeResp, FakeSession
    calls = []

    class Apple(FakeSession):
        def get(self, url, **kw):
            calls.append(url)
            if "/rss/" in url:   # disjoint ids per feed, so every country needs 4 lookup batches
                base = len(calls) * 1000
                feed = {"feed": {"entry": [{"id": {"attributes": {"im:id": str(base + i)}}, "im:name": {"label": "g"},
                                            "category": {"attributes": {"im:id": "6014"}}} for i in range(100)]}}
                return FakeResp(200, json.dumps(feed), "application/json")
            return FakeResp(lookup_status, '{"results": []}', "application/json")
    return Apple({}), calls


def _apple_charts():
    from tracker.catalog import build_catalog
    return [c for c in build_catalog() if c.store_id == "apple_app_store" and c.active]


def test_apple_request_cap():
    from tracker.http import HttpClient
    session, calls = _apple_session(200)
    http = HttpClient(sleep=lambda s: None, session=session)
    out = apple.collect(http, _apple_charts())
    assert len(calls) == 49 and http.requests_per_host["itunes.apple.com"] == 49
    assert any("D1 request cap" in n for n in out.notes)
    assert all(r.status == "ok" or r.chart.chart_type == "new_releases" for r in out.results)


def test_apple_request_cap_counts_retries():
    from tracker.http import HttpClient
    session, calls = _apple_session(503)            # every Lookup call fails and is retried
    http = HttpClient(sleep=lambda s: None, session=session, max_retries=2)
    apple.collect(http, _apple_charts())
    assert len(calls) == 49                          # 28 feeds + 21 lookup attempts, retries included


# --- official store media and texts (migration 0008) -------------------------------------

def test_apple_assets_from_lookup(fixture_text):
    data = json.loads(fixture_text("apple_lookup_media.json"))
    us = [r for r in data["results"] if r["_storefront"] == "us"]
    cn = [r for r in data["results"] if r["_storefront"] == "cn"]
    a = apple.parse_assets({"results": us}, "us", now_utc())[0]
    kinds = [m["kind"] for m in a["media"]]
    assert kinds.count("icon_large") == 1 and kinds.count("screenshot") == 8
    assert all(m["url"].startswith("https://is") for m in a["media"])
    assert a["texts"] == [{"field": "description", "lang": "en", "body": us[0]["description"]}]
    zh = apple.parse_assets({"results": cn}, "cn", now_utc())[0]
    assert zh["texts"][0]["lang"] == "zh" and zh["store_app_id"] == "989673964"
    # other storefronts: the text is kept with the language it is written in (the database keeps a
    # non-English one only when the game has no description at all)
    de = apple.parse_assets({"results": us}, "de", now_utc())[0]
    assert [t["lang"] for t in de["texts"]] == ["en"] and de["media"]
    # the Chinese description of a cn listing is never filed as English, and vice versa
    assert [t["lang"] for t in apple.parse_assets({"results": cn}, "us", now_utc())[0]["texts"]] == ["zh"]
    assert [t["lang"] for t in apple.parse_assets({"results": us}, "cn", now_utc())[0]["texts"]] == ["en"]


def test_text_lang_is_not_guessed():
    from tracker.models import text_lang
    assert text_lang("王者荣耀：5v5团队公平竞技游戏") == "zh"
    assert text_lang("Build and decorate a planet") == "en"
    assert text_lang("") is None and text_lang("12345") is None
    assert text_lang("Pokémon GO") == "en"
    assert text_lang("ドラゴンクエスト") is None          # Japanese kana: not Chinese, not English


def test_taptap_app_page_media(fixture_text):
    d = taptap.parse_app_page(fixture_text("taptap_app.html"))
    assert 1 <= len(d["screenshots"]) <= 8 and all(u.startswith("https://") for u in d["screenshots"])
    assert d["description"] and "白银之城" in d["description"]


def test_xiaomi_description_uses_the_introduction_not_the_update_note():
    html = '<div class="app-text"><h3>Intro</h3><p class="pslide">经营农场。<br>种植作物。</p><h3>New</h3><p class="pslide">优化游戏内容</p></div>'
    assert xiaomi.parse_description(html) == "经营农场。\n种植作物。"
    assert xiaomi.parse_description("<div></div>") is None


def test_xiaomi_descriptions_are_fetched_once_and_attempts_recorded():
    from tracker.models import SourceOutput
    from tracker.http import FetchError

    class Http:
        def get(self, url, params=None):
            if params["id"] == "gone":
                raise FetchError("not found", 404)
            if params["id"] == "blocked":
                raise FetchError("blocked", 403)
            return type("R", (), {"text": '<div class="app-text"><p class="pslide">经营农场，种植作物。</p></div>'})()

    class Store:
        def store_description_queue(self, store_id, limit):
            assert (store_id, limit) == ("xiaomi_cn", 5)
            return ["a", "gone", "blocked", "never"]

        def record_description_attempts(self, country, ids, store_id):
            self.rec = (country, ids, store_id)
    out, st = SourceOutput(), Store()
    xiaomi._descriptions(Http(), st, out, 5)
    assert [a["store_app_id"] for a in out.assets] == ["a"] and out.assets[0]["texts"][0]["lang"] == "zh"
    assert st.rec == ("cn", ["a", "gone"], "xiaomi_cn")            # stops at a block and does not record it


def test_apple_lookup_storefronts_rotate():
    for c in (list("abcdefghij"), list("abcdefghi"), ["us"]):
        assert sorted(apple.rotated(c, d)[0] for d in range(len(c))) == c
        assert sorted(apple.rotated(c, 5)) == c
    assert apple.rotated([], 3) == []
