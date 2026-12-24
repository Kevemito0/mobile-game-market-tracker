"""Trend tables, their guards and the whole step on a database (migration 0028)."""
import datetime as dt
import json

import pytest
from psycopg import errors

from tests.test_analytics_db import GB, US
from tests.test_intel_db import OWNER, STRANGER, VIEWER, as_user, reset
from tests.test_intel_db import intel, run as intel_run  # noqa: F401  (fixture: users and store data)
from tests.trend_market import PARAMS
from tracker.intel import score, trends
from tracker.models import AppInfo, ChartResult, Entry
from tracker.storage import RpcStore

TODAY = dt.datetime.now(dt.timezone.utc).date()
TABLES = ("trend_configs", "trend_chart_days", "trend_runs", "trend_runs_valid", "trend_segments", "trend_segments_latest", "trend_games", "trend_games_latest", "trend_ids", "trend_days", "trend_state",
          "trend_events", "trend_forecasts", "trend_forecast_errors", "trend_alerts")


def clear(db):
    reset(db)
    db.execute("truncate trend_runs, trend_segments, trend_games, trend_days, trend_ids, trend_state, trend_events, trend_forecasts, trend_alerts, trend_alert_state, trend_chart_days cascade")


@pytest.fixture
def charted(intel):  # noqa: F811
    db = intel["db"]
    clear(db)
    st = RpcStore(intel["store"].rpc)
    run = st.start_run("test", None)
    def day(ago, chart=US, status="ok", hour=6, shift=0, drop=()):
        at = dt.datetime.combine(TODAY - dt.timedelta(days=ago), dt.time(hour), dt.timezone.utc)
        rows = [Entry(r, f"g{(r + shift - 1) % 130}", f"Game {(r + shift - 1) % 130}") for r in range(1, (chart.max_rank or chart.expected_depth) + 1) if r not in drop]
        st.save_chart(run, ChartResult(chart=chart, collected_at=at, status=status, entries=[] if status == "failed" else rows))
    def genres():                                       # what the store says about the charted games
        at = dt.datetime.combine(TODAY, dt.time(0), dt.timezone.utc)
        st.save_apps(run, [AppInfo(store_id="apple_app_store", store_app_id=f"g{i}", country="us", source_id="apple_lookup", collected_at=at, name=f"Game {i}", developer=f"Studio {i % 40}",
                                   tags=["Games", "Puzzle" if i % 2 else "Action"], raw={"genre_ids": ["6014", "7012" if i % 2 else "7001"]}) for i in range(130)])
    yield {**intel, "day": day, "genres": genres}
    clear(db)


def one(db, sql, *a):
    return db.execute(sql, a).fetchone()[0]


def test_ingest_is_compact_and_incremental(charted):
    db, rpc, day = charted["db"], charted["store"].rpc, charted["day"]
    day(1, shift=0)
    day(0, shift=1, hour=0)
    day(0, shift=2, hour=1)
    day(0, chart=GB, status="failed", hour=1)
    assert rpc("trend_ingest", {})["chart_days_added"] == 2                              # last good reading per day; a failed one leaves nothing
    assert rpc("trend_ingest", {})["chart_days_added"] == 0
    last = db.execute("select app_ids[1], cardinality(app_ids), ranks from trend_chart_days order by day desc limit 1").fetchone()
    assert last[0] == one(db, "select app_id from apps where store_app_id = 'g2'") and last[1] == (US.max_rank or US.expected_depth) and last[2] is None
    day(0, shift=3, hour=2, drop=(4,))                                                   # a later reading on the same day replaces it; the empty place is kept
    assert rpc("trend_ingest", {})["chart_days_added"] == 1
    assert db.execute("select ranks[1:5] from trend_chart_days order by day desc limit 1").fetchone()[0] == [1, 2, 3, 5, 6]
    page = rpc("trend_panel", {"limit": 1})
    assert page is not None


def test_the_step_publishes_and_records_the_day_once(charted):
    db, day = charted["db"], charted["day"]
    for ago in (2, 1, 0):
        day(ago, shift=2 - ago, hour=0)
    charted["genres"]()
    charted["store"].rpc("refresh_dashboard_cache", {})
    intel_run(charted)
    charted["store"].rpc("mech_refresh", {})
    class Paged:                                # set-returning functions answer with rows, as over the web
        def rpc(self, name, payload):
            if name == "trend_panel":
                cur = db.execute("select * from trend_panel(%s)", [json.dumps(payload)])
                return [dict(zip([c.name for c in cur.description], r)) for r in cur.fetchall()]
            return charted["store"].rpc(name, payload)
    a = trends.run(Paged())
    assert a["published"] and a["segments"] > 0 and not {k: v for k, v in a["integrity"].items() if k != "segments" and v}
    assert one(db, "select count(*) from trend_segments_latest where trend <> 'unknown' or stage <> 'insufficient_data'") == 0
    days = one(db, "select count(*) from trend_days")
    b = trends.run(Paged())
    assert b["run_id"] != a["run_id"] and b["day_records"] == 0 and one(db, "select count(*) from trend_days") == days > 0
    trends.run(Paged())
    assert one(db, "select count(*) from trend_runs") == PARAMS["keep_runs"]
    h = one(db, "select pipeline_health('{}')")
    assert next(x for x in h["steps"] if x["step"] == "trends")["ok"] is True
    link = charted["store"].rpc("trend_links", {})
    note = score.trend_notes(link, [next(iter(link["segments"])).split("|")[1]])
    assert note["warnings"] == ["insufficient_history"] and note["days"] == 3


def new_run(rpc, **kw):
    return rpc("trend_store", {"algorithm": "trend1", "config_version": 1, "day": str(TODAY), "scopes": {"all": {"complete_days": kw.pop("days", 40)}}, "maturity": {"methods": []}})["run_id"]


def row(**kw):
    return {"seg_key": "all|x", "scope": "all", "seg_type": "mechanic", "items": ["x"], "name": "X", "games": 20, "developers": 12, "countries": 3, "days": 40, "share": 0.1, "strength": 0.1, "stage": "growing",
            "stage_since": str(TODAY), "trend": "up", "growth": 0.1, "quality": "medium", "warnings": [], "top_games": [], "detail": {}, "series": {}, **kw}


@pytest.mark.parametrize("bad, check", [
    ({"scope": "store:google_play"}, "store_without_ranking"), ({"days": 13}, "direction_without_history"), ({"days": 20}, "stage_without_history"),
    ({"warnings": ["collection_change"]}, "stage_despite_collection_change"), ({"trend": "unknown"}, "growth_without_direction_test"), ({"developers": 21}, "more_developers_than_games")])
def test_unsupported_claims_are_not_published(charted, bad, check):
    db, rpc = charted["db"], charted["store"].rpc
    rid = new_run(rpc)
    rpc("trend_store", {"run_id": rid, "rows": [row(**bad)]})
    r = rpc("trend_store", {"run_id": rid, "finish": True, "stats": {}, "days": [{"seg_key": "all|x"}]})
    assert r["published"] is False and r["integrity"][check] == 1
    assert one(db, "select count(*) from trend_segments_latest") == 0 and one(db, "select count(*) from trend_days") == 0


def finish(rpc, **kw):
    rid = new_run(rpc, days=kw.pop("run_days", 70))
    rpc("trend_store", {"run_id": rid, "rows": [row(days=70)]})
    return rpc("trend_store", {"run_id": rid, "finish": True, "stats": {}, **kw})


DAY = {"seg_key": "all|x", "share": 0.1, "strength": 0.1, "games": 20, "developers": 12, "top10": 1, "top25": 2, "top50": 3, "top100": 20, "new_releases": 0, "stage": 5}


def test_history_and_forecasts_cannot_be_rewritten(charted):
    db, rpc = charted["db"], charted["store"].rpc
    fc = {"seg_key": "all|x", "horizon": 7, "model": "last_value", "value": 0.1, "low": 0.05, "high": 0.2, "last_value": 0.1}
    assert finish(rpc, days=[DAY], new_forecasts=[fc])["forecasts"] == 1
    assert finish(rpc, days=[{**DAY, "share": 0.9}], new_forecasts=[{**fc, "value": 0.2}])["day_records"] == 0
    assert float(one(db, "select share from trend_days")) == pytest.approx(0.1)
    for sql in ("update trend_days set share = 0.5", "delete from trend_days", "insert into trend_days select day - 5, seg_id, share, strength, games, developers, top10, top25, top50, top100, entrants, returns, exits, new_releases, stage, similarity from trend_days",
                "update trend_forecasts set value = 0.11", "delete from trend_forecasts", "insert into trend_forecasts select made_on - 20, horizon, seg_id, made_on - 13, model, value, low, high, last_value from trend_forecasts"):
        with pytest.raises(errors.CheckViolation):
            db.execute(sql)
    db.execute("update trend_forecasts set actual = 0.12, scored_at = now()")                 # the outcome can be filled in once
    with pytest.raises(errors.CheckViolation):
        db.execute("update trend_forecasts set actual = 0.13")
    e = db.execute("select n, mae, baseline_mae, inside from trend_forecast_errors").fetchone()
    assert e[0] == 1 and e[1] == pytest.approx(0.02, abs=1e-6) and e[3] == 1
    early = finish(rpc, run_days=30, new_forecasts=[])
    assert early["published"] is False and early["integrity"]["forecast_before_gate"] > 0       # these forecasts would have been made too early


def alert(**kw):
    return {"kind": "emerging", "subject": "all|x", "scope": "all", "title": "X is emerging", "method": "m", "evidence": {}, "confidence": "low", "app_ids": [], "opp_keys": [], **kw}


def test_alerts_are_not_repeated_and_are_capped(charted):
    db, rpc = charted["db"], charted["store"].rpc
    assert finish(rpc, alerts=[alert(), alert(kind="breakout", subject="all:1")])["alerts"] == 2
    assert finish(rpc, alerts=[alert(), alert(subject="all|y")])["alerts"] == 1
    db.execute("update trend_alerts set day = day - 14 where subject = 'all|x'")
    assert finish(rpc, alerts=[alert()])["alerts"] == 1                                    # after the pause it may come again
    many = [alert(subject=f"all|{i}", confidence="high" if i == 39 else "low") for i in range(40)]
    n = one(db, "select count(*) from trend_alerts where day = %s", TODAY)
    assert finish(rpc, alerts=many)["alerts"] == PARAMS["alert_daily_cap"] - n
    assert one(db, "select count(*) from trend_alerts where subject = 'all|39'") == 1      # the best supported first


def test_access(charted):
    db, rpc = charted["db"], charted["store"].rpc
    finish(rpc, days=[DAY], alerts=[alert()])
    aid = one(db, "select alert_id from trend_alerts")
    as_user(db, STRANGER)
    for t in TABLES:
        assert one(db, f"select count(*) from {t}") == 0
    with pytest.raises(errors.InsufficientPrivilege):
        db.execute("insert into trend_alert_state (alert_id) values (%s)", [aid])
    reset(db)
    as_user(db, VIEWER)
    assert one(db, "select count(*) from trend_segments_latest") == 1
    db.execute("insert into trend_alert_state (alert_id) values (%s)", [aid])
    db.execute("update trend_alert_state set dismissed = true")
    for sql in ("delete from trend_alerts", "update trend_segments set share = 0", "select trend_store('{}')", "select trend_context('{}')", "select trend_panel('{}')"):
        with pytest.raises(errors.InsufficientPrivilege):
            db.execute(sql)
    reset(db)
    as_user(db, OWNER)
    assert one(db, "select count(*) from trend_alert_state") == 0                          # marks are personal
    reset(db)
    db.execute("set role anon")
    for t in (*TABLES, "trend_alert_state"):
        with pytest.raises(errors.InsufficientPrivilege):
            db.execute(f"select 1 from {t}")
    reset(db)
