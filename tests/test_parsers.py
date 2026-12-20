"""Parser tests against real pages saved during Phase 1/2 (trimmed to the parts the parsers read)."""
import json
from datetime import date

import pytest

from tracker.models import ChartDef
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
    games_in_feed = sum(1 for e in data["feed"]["entry"] if e["category"]["attributes"]["im:id"] == "6014")
    entries, apps, _ = apple.parse_rss(data, APPLE_NEW, ts)
    assert 0 < len(entries) == games_in_feed < len(data["feed"]["entry"])
    assert all(a.genre_id == "6014" for a in apps)
    assert [e.rank for e in entries] == list(range(1, len(entries) + 1))


def test_apple_lookup(fixture_text, ts):
    apps = apple.parse_lookup(json.loads(fixture_text("apple_lookup.json")), "us", ts)
    assert len(apps) == 3
    for a in apps:
        assert a.source_id == "apple_lookup" and a.rating_scale_max == 5
        assert 0 < a.rating <= 5 and a.rating_count > 0
        assert a.genre and a.release_date and a.developer
        assert a.review_count is None    # Apple gives rating counts, not written-review counts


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


def test_apple_request_budget(fixture_text):
    """D1: never more than 49 requests to itunes.apple.com in one run."""
    from tests.test_http import FakeResp, FakeSession
    from tracker.catalog import build_catalog
    from tracker.http import HttpClient

    rows = [{"id": {"attributes": {"im:id": str(n)}}, "im:name": {"label": f"g{n}"},
             "category": {"attributes": {"im:id": "6014"}}} for n in range(100)]
    calls = {"n": 0}

    class Counting(FakeSession):
        def get(self, url, **kw):
            calls["n"] += 1
            if "/rss/" in url:
                # disjoint ids per feed, so every country needs 4 lookup batches
                base = calls["n"] * 1000
                feed = {"feed": {"entry": [dict(r, id={"attributes": {"im:id": str(base + i)}}) for i, r in enumerate(rows)]}}
                return FakeResp(200, json.dumps(feed), "application/json")
            return FakeResp(200, '{"results": []}', "application/json")

    http = HttpClient(sleep=lambda s: None, session=Counting({}))
    charts = [c for c in build_catalog() if c.store_id == "apple_app_store" and c.active]
    out = apple.collect(http, charts)
    assert calls["n"] <= apple.MAX_REQUESTS_PER_RUN < 50
    assert any("D1 request budget" in n for n in out.notes)
