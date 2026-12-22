"""External market intelligence (migration 0007): provenance rules, import access, opportunity inputs."""
import copy
import datetime as dt

import psycopg
import pytest
from psycopg.types.json import Jsonb

from tests.test_access_db import as_role, market, new_user  # noqa: F401  (fixture re-export)
from tracker.models import AppInfo, now_utc
from tracker.storage import RpcStore

TODAY = dt.date.today()

REPORT = {
    "source_key": "gameanalytics_benchmarks",
    "title": "Mobile Gaming Benchmarks (test fixture)",
    "url": "https://example.invalid/benchmarks.pdf",
    "publication_date": "2026-01-27",
    "retrieved_on": "2026-12-20",
    "market_scope": "Worldwide, iOS and Android, games using the GameAnalytics SDK",
    "methodology": "Classic retention across games that use the provider SDK.",
    "limitations": "Sample is SDK users only; not the whole market.",
    "metrics": [{
        "metric_type": "industry_benchmark", "metric_name": "D1 retention, top 25% of games", "unit": "percent",
        "value": 30, "value_qualifier": "approx", "data_class": "actual",
        "period_start": "2025-01-01", "period_end": "2025-12-31", "country": "ww", "platform": "ios_android",
    }],
}


def importer(db):
    uid = new_user(db, authorized=True)
    db.execute("update dashboard_users set can_import_external = true where user_id = %s", [uid])
    return uid


def call(db, uid, fn, arg):
    with as_role(db, "authenticated", uid) as c:
        return c.execute(f"select {fn}(%s)", [Jsonb(arg) if isinstance(arg, dict) else arg]).fetchone()[0]


def commit_import(db, uid, payload):
    with db.transaction():
        db.execute("set local role authenticated")
        db.execute("select set_config('request.jwt.claim.sub', %s, true)", [uid])
        return db.execute("select import_external_report(%s)", [Jsonb(payload)]).fetchone()[0]


def test_import_stores_full_provenance(market):
    uid = importer(market)
    res = commit_import(market, uid, REPORT)
    assert res["metrics"] == 1
    with as_role(market, "authenticated", uid) as db:
        row = db.execute("select source_name, source_url, publication_date, period_start, period_end, market_scope, "
                         "metric_type, unit, data_class, methodology, limitations from external_metrics_full").fetchone()
    assert all(v is not None for v in row)
    assert row[0] == "GameAnalytics Benchmarks" and row[6:9] == ("industry_benchmark", "percent", "actual")
    # market scope inherited from the report when the metric does not give one
    assert row[5].startswith("Worldwide")


@pytest.mark.parametrize("mutate, message", [
    (lambda p: p.pop("methodology"), "methodology"),
    (lambda p: p.update(limitations="short"), "limitations"),
    (lambda p: p.update(url="not a url"), "url"),
    (lambda p: p.pop("publication_date"), "publication_date"),
    (lambda p: p["metrics"][0].pop("data_class"), "data_class"),
    (lambda p: p["metrics"][0].update(data_class="guessed"), "data_class"),
    (lambda p: p["metrics"][0].pop("unit"), "unit"),
    (lambda p: p["metrics"][0].pop("period_end"), "period_end"),
    (lambda p: p["metrics"][0].update(period_start="2026-01-01", period_end="2025-01-01"), "check"),
    (lambda p: (p.pop("market_scope"), p["metrics"][0].pop("market_scope", None)), "market_scope"),
    (lambda p: p["metrics"][0].pop("value"), "check"),
    (lambda p: p["metrics"][0].update(metric_type="revenue", unit="count"), "check"),
    (lambda p: p["metrics"][0].update(metric_type="search_interest", unit="count"), "check"),
    (lambda p: p["metrics"][0].update(normalized_genre="Made Up Genre"), "unknown normalized genre"),
    (lambda p: p.update(metrics=[]), "at least one metric"),
    (lambda p: p.update(publication_date=str(TODAY + dt.timedelta(days=3)), retrieved_on=str(TODAY + dt.timedelta(days=3))), "future"),
])
def test_incomplete_or_invalid_metrics_are_refused(market, mutate, message):
    uid = importer(market)
    payload = copy.deepcopy(REPORT)
    mutate(payload)
    with pytest.raises(psycopg.Error, match=message):
        call(market, uid, "import_external_report", payload)


def test_range_and_less_than_values_are_kept_as_given(market):
    uid = importer(market)
    payload = copy.deepcopy(REPORT)
    payload["source_key"] = "google_trends_csv"
    payload["metrics"] = [
        {**REPORT["metrics"][0], "metric_type": "search_interest", "unit": "index_0_100", "value": 1,
         "value_qualifier": "less_than", "data_class": "derived", "keyword": "merge game"},
        {**REPORT["metrics"][0], "metric_type": "downloads", "unit": "count", "value": None,
         "value_qualifier": "range", "value_low": 1000000, "value_high": 5000000, "data_class": "estimated"},
    ]
    commit_import(market, uid, payload)
    with as_role(market, "authenticated", uid) as db:
        rows = db.execute("select value, value_qualifier, value_low, value_high from external_metrics_full order by metric_id").fetchall()
    assert rows == [(1, "less_than", None, None), (None, "range", 1000000, 5000000)]


@pytest.mark.parametrize("source", ["tiktok_creative_center", "diandian", "youtube_data_api", "appbrain_api", "google_trends_api"])
def test_sources_without_permission_cannot_be_imported(market, source):
    uid = importer(market)
    with pytest.raises(psycopg.Error, match="not permitted"):
        call(market, uid, "import_external_report", {**REPORT, "source_key": source})


def test_only_flagged_dashboard_users_can_import(market):
    reader = new_user(market, authorized=True)                 # can read, cannot import
    stranger = new_user(market, authorized=False)
    for uid in (reader, stranger):
        with pytest.raises(psycopg.errors.InsufficientPrivilege, match="not authorized"):
            call(market, uid, "import_external_report", REPORT)
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            call(market, uid, "record_game_mechanic", {"app_id": 1, "mechanic": "merge"})
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        with as_role(market, "anon") as db:
            db.execute("select import_external_report(%s)", [Jsonb(REPORT)])


def test_no_direct_writes_and_stranger_sees_nothing(market):
    uid = importer(market)
    commit_import(market, uid, REPORT)
    for sql in ["insert into external_sources (source_key) values ('x')",
                "update external_sources set import_status = 'allowed'",
                "delete from external_metrics", "update external_reports set title = 'x'",
                "insert into game_mechanics (app_id, mechanic) values (1, 'merge')",
                "update dashboard_users set can_import_external = true"]:
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            with as_role(market, "authenticated", uid) as db:
                db.execute(sql)
    stranger = new_user(market, authorized=False)
    with as_role(market, "authenticated", stranger) as db:
        for rel in ["external_sources", "external_reports", "external_metrics", "external_metrics_full", "game_mechanics"]:
            assert db.execute(f"select count(*) from {rel}").fetchone()[0] == 0, rel
        assert db.execute("select count(*) from opportunity_genre_inputs()").fetchone()[0] == 0
    for rel in ["external_metrics_full", "external_sources"]:
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            with as_role(market, "anon") as db:
                db.execute(f"select * from {rel}")


def test_delete_report_removes_its_metrics(market):
    uid = importer(market)
    rid = commit_import(market, uid, REPORT)["report_id"]
    with market.transaction():
        market.execute("set local role authenticated")
        market.execute("select set_config('request.jwt.claim.sub', %s, true)", [uid])
        assert market.execute("select delete_external_report(%s)", [rid]).fetchone()[0] is True
    assert market.execute("select count(*) from external_metrics").fetchone()[0] == 0


def test_mechanics_need_evidence(market):
    uid = importer(market)
    app_id = market.execute("select min(app_id) from apps").fetchone()[0]
    ok = {"app_id": app_id, "mechanic": "merge", "evidence_url": "https://example.invalid/store-page",
          "evidence_note": "Store description and gameplay video show merging items.", "verified_on": str(TODAY)}
    assert call(market, uid, "record_game_mechanic", ok) > 0
    for bad in [{**ok, "evidence_url": None}, {**ok, "evidence_note": ""}, {**ok, "mechanic": "made_up"},
                {**ok, "verified_on": str(TODAY + dt.timedelta(days=2))}]:
        with pytest.raises(psycopg.Error):
            call(market, uid, "record_game_mechanic", bad)


def test_opportunity_inputs_without_genres_are_empty(market):
    """Fixture games have no store category: no genre is guessed, so there is nothing to show."""
    uid = new_user(market, authorized=True)
    with as_role(market, "authenticated", uid) as db:
        cols = [d.name for d in db.execute("select * from opportunity_genre_inputs() limit 0").description]
        assert db.execute("select count(*) from opportunity_genre_inputs()").fetchone()[0] == 0
    assert not any("score" in c for c in cols)


def _with_genres(db, pg_rpc):
    """Give the ten TapTap fixture games a real TapTap category: 6 role-playing, 4 action."""
    store = RpcStore(pg_rpc)
    run = store.start_run("test", None)
    apps = [AppInfo(store_id="taptap_cn", store_app_id=f"tt{r}", country="cn", source_id="taptap_html",
                    collected_at=now_utc(), name=f"Game {r}", genre="角色扮演" if r <= 6 else "动作")
            for r in range(1, 11)]
    store.save_apps(run, apps)
    store.finish_run(run, "success", {})
    store.rpc("refresh_analytics", {})


def test_opportunity_inputs_report_insufficient_components(market, pg_rpc):
    _with_genres(market, pg_rpc)
    uid = new_user(market, authorized=True)
    with as_role(market, "authenticated", uid) as db:
        rows = {r[0]: r[1:] for r in db.execute(
            "select genre, coverage, momentum, external_growth, external_interest, mechanics, ready_components, missing "
            "from opportunity_genre_inputs()").fetchall()}
    assert set(rows) == {"Role Playing", "Action"}
    cov, mom, eg, ei, mech, ready, missing = rows["Role Playing"]
    assert cov["status"] == "available" and cov["games_on_charts"] == 6 and cov["charts_present"] == 1
    # one day of one chart: no 7-day comparison, so no momentum value at all
    assert mom["status"] == "insufficient" and "avg_share_change_7d" not in mom
    assert eg["status"] == ei["status"] == mech["status"] == "insufficient"
    assert ready == 1 and missing == ["ranking momentum", "external genre growth", "external interest", "verified mechanics"]


def test_opportunity_uses_imported_figures_with_provenance(market, pg_rpc):
    _with_genres(market, pg_rpc)
    uid = importer(market)
    payload = copy.deepcopy(REPORT)
    payload["source_key"] = "sensor_tower_reports"
    payload["metrics"] = [{**REPORT["metrics"][0], "metric_type": "genre_growth", "metric_name": "RPG downloads YoY",
                           "unit": "percent", "value": 12, "data_class": "estimated", "normalized_genre": "Role Playing"}]
    commit_import(market, uid, payload)
    app_id = market.execute("select app_id from apps where store_app_id = 'tt1'").fetchone()[0]
    call_commit = {"app_id": app_id, "mechanic": "gacha", "evidence_url": "https://example.invalid/p",
                   "evidence_note": "Store page lists character draws.", "verified_on": str(TODAY)}
    with market.transaction():
        market.execute("set local role authenticated")
        market.execute("select set_config('request.jwt.claim.sub', %s, true)", [uid])
        market.execute("select record_game_mechanic(%s)", [Jsonb(call_commit)])
    with as_role(market, "authenticated", uid) as db:
        eg, mech, ready = db.execute("select external_growth, mechanics, ready_components from opportunity_genre_inputs() "
                                     "where genre = 'Role Playing'").fetchone()
        action_eg = db.execute("select external_growth from opportunity_genre_inputs() where genre = 'Action'").fetchone()[0]
    assert eg["status"] == "available" and eg["value"] == 12 and eg["data_class"] == "estimated"
    assert eg["source_name"].startswith("Sensor Tower") and eg["source_url"] == REPORT["url"] and eg["unit"] == "percent"
    assert mech["mechanics"] == [{"mechanic": "gacha", "games": 1}] and ready == 3
    assert action_eg["status"] == "insufficient"          # a figure for one genre is never spread to another


def test_old_external_figures_are_not_used(market, pg_rpc):
    _with_genres(market, pg_rpc)
    uid = importer(market)
    payload = copy.deepcopy(REPORT)
    payload.update(publication_date="2020-01-01", retrieved_on="2026-12-01")
    payload["metrics"] = [{**REPORT["metrics"][0], "metric_type": "genre_growth", "unit": "percent", "value": 5,
                           "period_start": "2019-01-01", "period_end": "2019-12-31", "normalized_genre": "Action"}]
    commit_import(market, uid, payload)
    with as_role(market, "authenticated", uid) as db:
        eg = db.execute("select external_growth from opportunity_genre_inputs() where genre = 'Action'").fetchone()[0]
    assert eg["status"] == "insufficient"
