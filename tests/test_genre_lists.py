"""App Store genre lists (pilot, D1a) and descriptions from the chart feeds."""
import json
from datetime import date, datetime, timedelta, timezone

import pytest

from tracker import pipeline
from tracker.config import GENRE_PILOT_LAST_DAY
from tracker.http import HttpClient
from tracker.sources import apple
from tracker.storage import RpcStore

from tests.test_http import FakeResp, FakeSession

LISTS = [{"list_id": f"apple_app_store:us:top_free:{g}", "country": "us", "chart_type": "top_free",
          "genre_id": g, "genre_name": n} for g, n in (("7012", "Puzzle"), ("7003", "Casual"), ("7015", "Simulation"),
                                                       ("7017", "Strategy"), ("7014", "Role Playing"))]


def feed(ids, text="Match tiles and solve puzzles."):
    return json.dumps({"feed": {"entry": [
        {"id": {"attributes": {"im:id": str(i)}}, "im:name": {"label": f"G{i}"}, "summary": {"label": text},
         "category": {"attributes": {"im:id": "6014", "label": "Games"}}} for i in ids]}})


def session(refuse=()):
    calls = []

    class Apple(FakeSession):
        def get(self, url, **kw):
            calls.append(url)
            if any(f"genre={g}/" in url for g in refuse):
                return FakeResp(403, "no")
            if "/rss/" in url:
                base = len(calls) * 1000
                return FakeResp(200, feed(range(base, base + 100)), "application/json")
            return FakeResp(200, '{"results": []}', "application/json")
    return Apple({}), calls


class Store:
    def genre_list_queue(self, limit):
        return LISTS[:limit]


@pytest.fixture(autouse=True)
def in_pilot(monkeypatch):
    monkeypatch.setattr(apple, "GENRE_PILOT_LAST_DAY", date(9999, 1, 1))


def charts():
    from tracker.catalog import build_catalog
    return [c for c in build_catalog() if c.store_id == "apple_app_store" and c.active]


def test_genre_lists_run_last_inside_the_same_cap():
    s, calls = session()
    out = apple.collect(HttpClient(sleep=lambda s: None, session=s), charts(), store=Store())
    assert len(calls) == 49 and len(out.genre_lists) == 5
    assert all("genre=6014" not in u and "/rss/" in u for u in calls[-5:])     # after charts and lookups
    assert sum("/lookup" in u for u in calls) == 49 - len(charts()) - 5
    assert not {r.chart.chart_id for r in out.genre_lists} & {r.chart.chart_id for r in out.results}


def test_a_refusal_stops_the_genre_lists_and_nothing_else():
    s, calls = session(refuse=("7003",))
    out = apple.collect(HttpClient(sleep=lambda s: None, session=s), charts(), store=Store())
    assert [r.status for r in out.genre_lists] == ["ok", "failed"] and out.genre_lists[1].http_status == 403
    assert "genre=7003" in calls[-1]
    assert all(r.status == "ok" for r in out.results)


def test_pilot_ends_by_itself(monkeypatch):
    monkeypatch.setattr(apple, "GENRE_PILOT_LAST_DAY", GENRE_PILOT_LAST_DAY)
    out = apple.SourceOutput()
    assert apple._genre_queue(Store(), out, GENRE_PILOT_LAST_DAY)
    assert apple._genre_queue(Store(), out, GENRE_PILOT_LAST_DAY + timedelta(days=1)) == []


def test_descriptions_come_from_the_feed_with_their_own_language():
    at = datetime(2026, 12, 24, tzinfo=timezone.utc)
    a = apple.feed_assets(json.loads(feed([1])), "tr", at)[0]
    assert a["texts"] == [{"field": "description", "lang": "en", "body": "Match tiles and solve puzzles."}]
    assert a["source_id"] == "apple_itunes_rss_legacy" and a["country"] == "tr"
    tr = "Şehrini kur, düşmanlarını yen ve arkadaşlarınla yarış. Ağaçları kes, köyünü büyüt."
    assert apple.feed_assets(json.loads(feed([1], tr)), "tr", at)[0]["texts"][0]["lang"] == "und"
    assert apple.feed_assets(json.loads(feed([1], "")), "tr", at) == []
    other = json.loads(feed([1]))
    other["feed"]["entry"][0]["category"]["attributes"]["im:id"] = "6008"      # not a game
    assert apple.feed_assets(other, "us", at) == []


# --- database ---------------------------------------------------------------

def put(rpc, run, lst, ids, at, status="ok", http=200):
    return rpc("ingest_genre_list", {"run_id": run, "list_id": lst, "collected_at": at.isoformat(), "status": status,
                                     "http_status": http, "entries": [{"rank": i, "store_app_id": x} for i, x in enumerate(ids, 1)]})


def test_queue_rotates_limits_per_day_and_stops_after_two_refusals(db, pg_rpc):
    db.execute("truncate genre_list_snapshots cascade")
    run = pg_rpc("start_collection_run", {"trigger": "manual"})
    now = datetime.now(timezone.utc)
    q = lambda: [x["genre_name"] for x in pg_rpc("genre_list_queue", {"limit": 5})]
    assert q() == ["Puzzle", "Casual", "Simulation", "Strategy", "Role Playing"]
    assert put(pg_rpc, run, LISTS[0]["list_id"], ["1", "2"], now) == {"entries": 2, "new_games": 2}
    assert q() == ["Casual", "Simulation", "Strategy", "Role Playing"]             # 4 left today
    assert put(pg_rpc, run, LISTS[1]["list_id"], ["2", "3"], now)["new_games"] == 1
    db.execute("update genre_list_snapshots set collected_at = collected_at - interval '3 days'")
    assert len(q()) == 5 and "Puzzle" not in q()                                   # unread lists first
    put(pg_rpc, run, LISTS[2]["list_id"], [], now - timedelta(days=2), "failed", 403)
    assert q()
    put(pg_rpc, run, LISTS[3]["list_id"], [], now - timedelta(days=1), "failed", 403)
    assert q() == []


def test_genre_lists_never_reach_rankings(db, pg_rpc, monkeypatch):
    db.execute("truncate genre_list_snapshots cascade")
    s, _ = session()
    store = RpcStore(pg_rpc)
    monkeypatch.setattr(pipeline, "build_catalog", lambda _=False: charts()[:1])
    r = pipeline.run(store, only=["apple"], http=HttpClient(sleep=lambda s: None, session=s))
    assert r["status"] == "success" and r["app_records"]["genre_list_new_games"] == 500
    assert db.execute("select count(*) from genre_list_entries").fetchone()[0] == 500
    only_genre = "select app_id from genre_list_entries"
    for rel in ("chart_entries", "analytics_game_stats", "analytics_new_entries", "analytics_chart_events"):
        assert db.execute(f"select count(*) from {rel} where app_id in ({only_genre})").fetchone()[0] == 0, rel
    # but they are known games with a description
    assert db.execute(f"select count(*) from app_texts where field = 'description' and app_id in ({only_genre})").fetchone()[0] == 500


@pytest.mark.parametrize("rel", ["genre_lists", "genre_list_snapshots", "genre_list_entries"])
def test_closed_to_visitors(db, rel):
    import psycopg
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        with db.transaction():
            db.execute("set local role anon")
            db.execute(f"select * from {rel}")
