"""Phase 3B.1 (migration 0012): the Analytics dashboard aggregates, checked against numbers worked out by hand."""
from datetime import date, timedelta

import psycopg
import pytest
from psycopg.types.json import Jsonb

from tests.test_access_db import as_role, new_user  # noqa: F401
from tests.test_analytics_db import GB, US, Seeder, d

pytestmark = pytest.mark.usefixtures("db")


@pytest.fixture
def seed(db, pg_rpc):
    return Seeder(db, pg_rpc)


def call(seed, fn, payload):
    return seed.one(f"select {fn}(%s)", Jsonb(payload))[0]


def test_genre_history_sums_charts_per_day(seed):
    # two games with a genre (Puzzle 7012, Action 7001) on the US and UK charts on two days
    for app, gid, name in (("p1", "7012", "Puzzle"), ("a1", "7001", "Action")):
        for c in ("us", "gb"):
            seed.app(app, country=c, name=app, tags=["Games", name], raw={"genre_ids": ["6014", gid]})
    for n in (0, 1):
        seed.day(US, n, {"p1": 1, "a1": 2})
        seed.day(GB, n, {"p1": 3})
    rows = call(seed, "analytics_genre_history", {"from": str(d(0)), "to": str(d(1))})
    day0 = {r["genre"]: r for r in rows if r["date"] == str(d(0))}
    assert day0["Puzzle"]["games"] == 2 and day0["Action"]["games"] == 1
    assert day0["Puzzle"]["charts"] == 2
    assert day0["Puzzle"]["entries"] == (US.max_rank or US.expected_depth) + (GB.max_rank or GB.expected_depth)
    only_us = call(seed, "analytics_genre_history", {"from": str(d(0)), "to": str(d(0)), "countries": ["us"]})
    assert {r["genre"]: r["games"] for r in only_us}["Puzzle"] == 1
    assert call(seed, "analytics_genre_history", {"from": str(d(5)), "to": str(d(6))}) == []


def test_release_counts_keep_kinds_apart(seed):
    today = date.today()
    seed.store.save_apps(seed.run, [])
    from tracker.models import AppInfo, now_utc
    seed.store.save_apps(seed.run, [
        AppInfo(store_id="apple_app_store", store_app_id="r1", country="us", source_id="apple_lookup", collected_at=now_utc(),
                name="Released", release_date=today - timedelta(days=2)),
        AppInfo(store_id="apple_app_store", store_app_id="r2", country="us", source_id="apple_lookup", collected_at=now_utc(),
                name="Old", release_date=today - timedelta(days=900)),
        AppInfo(store_id="apple_app_store", store_app_id="r3", country="us", source_id="apple_lookup", collected_at=now_utc(),
                name="Soon", release_date=today + timedelta(days=5)),
    ])
    seed.refresh()
    rows = call(seed, "analytics_release_counts", {"from": str(today - timedelta(days=10)), "to": str(today + timedelta(days=10))})
    kinds = {}
    for r in rows:
        kinds[r["kind"]] = kinds.get(r["kind"], 0) + r["n"]
    assert kinds["store_released"] == 1          # the 900-day-old game is not a recent release
    assert kinds["store_scheduled"] == 1
    assert kinds["first_seen"] == 3              # all three were discovered today: a separate series


def test_country_games_count_other_countries(seed):
    seed.day(US, 0, {"x": 1, "y": 2})
    seed.day(GB, 0, {"x": 5})
    seed.store.rpc("refresh_analytics", {})
    rows = {r["app_id"]: r for r in call(seed, "analytics_country_games", {"country": "us"})}
    x = seed.one("select app_id from apps where store_app_id = 'x'")[0]
    y = seed.one("select app_id from apps where store_app_id = 'y'")[0]
    assert rows[x]["other_countries"] == 1 and rows[y]["other_countries"] == 0
    assert rows[x]["rank"] == 1


def test_movement_needs_a_reference_day(seed):
    seed.day(US, 0, {"x": 3})
    seed.store.rpc("refresh_analytics", {})
    m = {r["chart_id"]: r for r in call(seed, "analytics_rank_movement", {"countries": ["us"]})}[US.chart_id]
    assert m["with_reference"] == 0 and m["up"] == 0 and m["new_entries"] == 0     # one day: nothing to compare
    seed.day(US, 1, {"x": 1})
    seed.store.rpc("refresh_analytics", {})
    m = {r["chart_id"]: r for r in call(seed, "analytics_rank_movement", {"countries": ["us"]})}[US.chart_id]
    assert m["up"] >= 1 and m["with_reference"] > 0


def test_coverage_reports_history_days(seed):
    seed.day(US, 0, {"x": 1})
    seed.day(US, 1, {"x": 1})
    cov = call(seed, "analytics_coverage", {})
    assert cov["history_days"] == 2 and cov["first_day"] == str(d(0))


def test_filter_helpers_ignore_bad_input(seed):
    assert seed.one("select af_day('{\"from\": \"2026-13-45x\"}'::jsonb, 'from', date '2026-01-01')")[0] == date(2026, 1, 1)
    assert seed.one("select af_in('{\"stores\": []}'::jsonb, 'stores', 'x')")[0] is True
    assert seed.one("select af_in('{\"stores\": [\"a\"]}'::jsonb, 'stores', 'x')")[0] is False


@pytest.mark.parametrize("fn", ["analytics_genre_history", "analytics_release_counts", "analytics_coverage",
                                "analytics_country_games", "analytics_rank_movement"])
def test_aggregates_closed_to_anon_and_empty_for_strangers(seed, fn):
    seed.day(US, 0, {"x": 1})
    with as_role(seed.db, "anon") as c:
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            c.execute(f"select {fn}('{{\"country\": \"us\"}}'::jsonb)")
    stranger = new_user(seed.db, authorized=False)
    with as_role(seed.db, "authenticated", stranger) as c:
        out = c.execute(f"select {fn}('{{\"country\": \"us\"}}'::jsonb)").fetchone()[0]
        if isinstance(out, list):
            assert out == []
        else:
            assert out["history_days"] == 0
