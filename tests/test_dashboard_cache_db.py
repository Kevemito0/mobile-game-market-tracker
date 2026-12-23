"""Migration 0013: precomputed per-game tables behind the dashboard views."""
import time
from datetime import date, timedelta

import psycopg
import pytest

from tests.test_access_db import as_role, new_user  # noqa: F401
from tests.test_analytics_db import US, GB, Seeder

pytestmark = pytest.mark.usefixtures("db")

CACHED = {"analytics_app_genre": "cache_app_genre", "analytics_app_profile": "cache_app_profile",
          "app_names_en": "cache_app_names", "app_genre_main": "cache_genre_main", "app_store_release": "cache_store_release",
          "analytics_new_entries": "cache_new_entries"}


@pytest.fixture
def seed(db, pg_rpc):
    s = Seeder(db, pg_rpc)
    for i, (gid, rel) in enumerate((("7012", -3), ("7001", -400), ("7012", 12), ("7014", None))):
        for c in ("us", "gb"):
            s.app(f"g{i}", country=c, name=f"Game {i}", tags=["Games", "x"], raw={"genre_ids": ["6014", gid]},
                  release_date=(date.today() + timedelta(days=rel)) if rel is not None else None)
    s.day(US, 0, {"g0": 1, "g1": 2})
    s.day(GB, 0, {"g2": 4})
    s.store.rpc("refresh_analytics", {})
    return s


def rows(db, sql):
    return sorted(map(repr, db.execute(sql).fetchall()))


@pytest.mark.parametrize("view", list(CACHED))
def test_cached_view_equals_the_live_computation(seed, db, view):
    assert rows(db, f"select * from {view}") == rows(db, f"select * from {view}_live")
    if view != "analytics_new_entries":                 # one collected day: no new entries yet
        assert db.execute(f"select count(*) from {view}").fetchone()[0] > 0


def test_views_read_the_tables_and_refresh_picks_up_new_data(seed, db):
    for view, table in CACHED.items():
        deps = db.execute("select count(*) from pg_depend d join pg_rewrite r on r.oid = d.objid "
                          "where r.ev_class = %s::regclass and d.refobjid = %s::regclass", (view, table)).fetchone()[0]
        assert deps > 0, view
    seed.store.save_apps(seed.run, [])
    from tracker.models import AppInfo, now_utc
    seed.store.save_apps(seed.run, [AppInfo(store_id="apple_app_store", store_app_id="late", country="us",
                                            source_id="apple_lookup", collected_at=now_utc(), name="Late Game",
                                            release_date=date.today() - timedelta(days=1))])
    titles = lambda: {r[0] for r in db.execute("select title from release_calendar where kind = 'store_listing'")}
    assert "Late Game" not in titles()                         # until the run's refresh
    seed.store.rpc("refresh_analytics", {})                    # end of a collection run
    assert "Late Game" in titles()
    status = db.execute("select refreshed_at, row_counts from dashboard_cache_status").fetchone()
    assert status[0] is not None and status[1]["app_names"] >= 5


def test_main_genre_prefers_the_us_listing_on_a_tie(db, pg_rpc):
    s = Seeder(db, pg_rpc)
    # same game, US says Role Playing via label A, UK via label B: always the US one
    s.app("rp", country="gb", name="RP", tags=["Games", "Role-Playing"], raw={"genre_ids": ["6014", "7014"]})
    s.app("rp", country="us", name="RP", tags=["Games", "Roleplaying"], raw={"genre_ids": ["6014", "7014"]})
    got = db.execute("select original_genre from app_genre_main").fetchall()
    assert got == [("Roleplaying",)]


def test_refresh_is_owner_only_and_tables_are_closed(seed, db):
    uid = new_user(db, False)
    for role, user in (("anon", None), ("authenticated", uid)):
        for t in ("cache_app_names", "cache_store_release", "cache_genre_main", "cache_app_profile",
                  "cache_app_genre", "cache_new_entries", "dashboard_cache_status"):
            with as_role(db, role, user):
                try:
                    assert db.execute(f"select count(*) from {t}").fetchone()[0] == 0     # RLS: no rows
                except psycopg.errors.InsufficientPrivilege:
                    pass
        with as_role(db, role, user):
            with pytest.raises(psycopg.errors.InsufficientPrivilege):
                db.execute("select refresh_dashboard_cache()")


def test_dashboard_user_reads_calendar_quickly(seed, db):
    uid = new_user(db, True)
    with as_role(db, "authenticated", uid):
        t = time.perf_counter()
        got = db.execute("select count(*) from release_calendar where calendar_date between current_date - 30 "
                         "and current_date + 60").fetchone()[0]
        assert got == 2 and time.perf_counter() - t < 1.0


def test_new_entries_cache_matches_after_a_second_day(seed, db):
    seed.day(US, 1, {"g3": 1, "g0": 2})                    # g3 is new on the US chart on day 1
    seed.store.rpc("refresh_analytics", {})
    assert rows(db, "select * from analytics_new_entries") == rows(db, "select * from analytics_new_entries_live")
    got = {r[0] for r in db.execute("select a.store_app_id from analytics_new_entries e join apps a using (app_id)")}
    assert "g3" in got
