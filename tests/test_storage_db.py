"""Database behaviour against a scratch PostgreSQL with all migrations applied.

Skipped unless TEST_DATABASE_URL and TRACKER_DESTRUCTIVE_DB_TESTS=1 are set (tests/dbguard.py).
"""
from collections import Counter
from datetime import datetime, timedelta, timezone

import pytest

from tracker.catalog import build_catalog
from tracker.models import AppInfo, ChartResult, Entry
from tracker.pipeline import run
from tracker.storage import RpcStore, StorageError

CHARTS = {c.chart_id: c for c in build_catalog()}
TOP = CHARTS["apple_app_store:us:top_free"]
NOW = datetime.now(timezone.utc).replace(microsecond=0)


def _res(chart, n, at=NOW, status="ok", skip=()):
    return ChartResult(chart=chart, collected_at=at, status=status,
                       entries=[Entry(i, f"app{i}", f"Game {i}") for i in range(1, n + 1) if i not in skip])


def _count(db, table):
    return db.execute(f"select count(*) from {table}").fetchone()[0]


# --- finding 1: a snapshot and its entries are stored together or not at all -------

def test_chart_snapshot_is_atomic_on_duplicate_rank(db, pg_rpc):
    store = RpcStore(pg_rpc)
    run_id = store.start_run("test", None)
    bad = _res(TOP, 100)
    bad.entries[60] = Entry(5, "app999")                 # rank 5 twice: violates the primary key mid-insert
    with pytest.raises(Exception):
        store.save_chart(run_id, bad)
    assert _count(db, "chart_snapshots") == 0 and _count(db, "chart_entries") == 0


def test_chart_snapshot_is_atomic_on_duplicate_app(db, pg_rpc):
    store = RpcStore(pg_rpc)
    run_id = store.start_run("test", None)
    bad = _res(TOP, 100)
    bad.entries[70] = Entry(71, "app3")                  # same app twice in one snapshot
    with pytest.raises(Exception):
        store.save_chart(run_id, bad)
    assert _count(db, "chart_snapshots") == 0 and _count(db, "chart_entries") == 0


def test_chart_snapshot_stored_with_source_ranks(db, pg_rpc):
    store = RpcStore(pg_rpc)
    run_id = store.start_run("test", None)
    store.save_chart(run_id, _res(TOP, 100, skip={22}))
    ranks = [r[0] for r in db.execute("select rank from chart_entries order by rank")]
    assert len(ranks) == 99 and 22 not in ranks and ranks[-1] == 100
    assert db.execute("select entry_count from chart_snapshots").fetchone()[0] == 99


def test_ok_status_without_entries_refused(db, pg_rpc):
    store = RpcStore(pg_rpc)
    run_id = store.start_run("test", None)
    with pytest.raises(Exception):
        store.save_chart(run_id, _res(TOP, 0))
    store.save_chart(run_id, _res(TOP, 0, status="failed"))   # a recorded failure is fine
    assert _count(db, "chart_snapshots") == 1


# --- finding 7: completeness, freshness, latest complete snapshot -------------------

def test_views_keep_latest_complete_snapshot(db, pg_rpc):
    store = RpcStore(pg_rpc)
    run_id = store.start_run("test", None)
    store.save_chart(run_id, _res(TOP, 100, at=NOW - timedelta(hours=2)))                  # complete
    store.save_chart(run_id, _res(TOP, 40, at=NOW - timedelta(hours=1), status="partial"))  # newer, partial
    comp = db.execute("select entry_count, completeness_ratio, is_complete from chart_snapshot_completeness "
                      "where chart_id = %s order by collected_at", [TOP.chart_id]).fetchall()
    assert [(c[0], float(c[1]), c[2]) for c in comp] == [(100, 1.0, True), (40, 0.4, False)]

    latest = db.execute("select count(*), bool_and(is_complete) from latest_chart_entries where chart_id = %s",
                        [TOP.chart_id]).fetchone()
    assert latest == (40, False)                       # newest usable snapshot, flagged incomplete
    complete = db.execute("select count(*), min(collected_at) from latest_complete_chart_entries "
                          "where chart_id = %s", [TOP.chart_id]).fetchone()
    assert complete == (100, NOW - timedelta(hours=2))

    f = db.execute("select last_attempt_status, last_attempt_rows, last_complete_rows, is_stale "
                   "from chart_freshness where chart_id = %s", [TOP.chart_id]).fetchone()
    assert f == ("partial", 40, 100, False)


def test_freshness_flags_stale_and_never_collected(db, pg_rpc):
    store = RpcStore(pg_rpc)
    run_id = store.start_run("test", None)
    store.save_chart(run_id, _res(TOP, 100, at=NOW - timedelta(hours=40)))
    rows = dict(db.execute("select chart_id, is_stale from chart_freshness where chart_id in (%s, %s)",
                           [TOP.chart_id, "taptap_cn:cn:hot"]).fetchall())
    assert rows == {TOP.chart_id: True, "taptap_cn:cn:hot": True}


# --- finding 8: change-only app metadata, daily metrics ---------------------------

def _app(at, rating_count, name="Game"):
    return AppInfo(store_id="apple_app_store", store_app_id="app1", country="us", source_id="apple_lookup",
                   collected_at=at, name=name, developer="Dev", rating=4.5, rating_scale_max=5,
                   rating_count=rating_count, raw={"version": "1.0"})


def test_app_metadata_stored_only_when_changed(db, pg_rpc):
    store = RpcStore(pg_rpc)
    r1 = store.start_run("test", None)
    assert store.save_apps(r1, [_app(NOW - timedelta(days=2), 100)]) == {"inserted": 1, "unchanged": 0, "metrics": 1}
    r2 = store.start_run("test", None)
    assert store.save_apps(r2, [_app(NOW - timedelta(days=1), 150)]) == {"inserted": 0, "unchanged": 1, "metrics": 1}
    r3 = store.start_run("test", None)
    assert store.save_apps(r3, [_app(NOW, 170, name="Game 2")]) == {"inserted": 1, "unchanged": 0, "metrics": 1}
    snaps = db.execute("select name, collected_at from app_snapshots order by collected_at").fetchall()
    assert snaps == [("Game", NOW - timedelta(days=2)), ("Game 2", NOW)]
    counts = [r[0] for r in db.execute("select rating_count from app_metrics order by collected_at")]
    assert counts == [100, 150, 170]                     # every day's metrics kept


def test_same_app_in_several_countries_and_sources(db, pg_rpc):
    store = RpcStore(pg_rpc)
    run_id = store.start_run("test", None)
    rows = [AppInfo(store_id="apple_app_store", store_app_id="app1", country=cc, source_id=src, collected_at=NOW,
                    name="Game") for cc in ("us", "de") for src in ("apple_lookup", "apple_itunes_rss_legacy")]
    assert store.save_apps(run_id, rows) == {"inserted": 4, "unchanged": 0, "metrics": 0}
    assert _count(db, "apps") == 1


# --- finding 4: storage failures change the run status ----------------------------

class FlakyRpc:
    """Passes calls to the database, but fails the ones named in `fail`."""

    def __init__(self, rpc, fail):
        self.rpc, self.fail, self.calls = rpc, fail, Counter()

    def __call__(self, name, payload):
        self.calls[name] += 1
        if self.fail(name, payload):
            raise StorageError(f"simulated failure in {name}")
        return self.rpc(name, payload)


def _fake_http(fixture_text):
    from tests.test_http import FakeResp, FakeSession
    from tracker.http import HttpClient
    return HttpClient(sleep=lambda s: None, session=FakeSession({
        "robots.txt": [FakeResp(404)],
        "a.9game.cn/rank/": [FakeResp(200, fixture_text("9game_daily.html"))]}))


def test_chart_write_failure_makes_run_partial_and_is_recorded(db, pg_rpc, fixture_text):
    from tracker.config import Settings
    rpc = FlakyRpc(pg_rpc, lambda n, p: n == "ingest_chart_snapshot" and p["chart_id"].endswith("weekly")
                   and p["status"] != "failed")
    summary = run(RpcStore(rpc), Settings(supabase_url=None, supabase_key=None), only=["9game"],
                  trigger="test", http=_fake_http(fixture_text))
    assert summary["status"] == "partial" and summary["storage_errors"] == 1
    assert summary["charts"] == {"ok": 2, "failed": 1} and summary["chart_entries"] == 40
    status, err = db.execute("select status, error from chart_snapshots where chart_id = '9game_cn:cn:weekly'").fetchone()
    assert status == "failed" and "not stored" in err
    assert db.execute("select status from collection_runs").fetchone()[0] == "partial"


def test_app_write_failure_makes_run_partial(db, pg_rpc, fixture_text):
    from tracker.config import Settings
    rpc = FlakyRpc(pg_rpc, lambda n, p: n == "ingest_app_snapshots")
    summary = run(RpcStore(rpc), Settings(supabase_url=None, supabase_key=None), only=["9game"],
                  trigger="test", http=_fake_http(fixture_text))
    assert summary["charts"] == {"ok": 3} and summary["status"] == "partial" and summary["storage_errors"] == 1


def test_finish_failure_exits_nonzero(db, pg_rpc, fixture_text, monkeypatch):
    import tracker.__main__ as cli
    rpc = FlakyRpc(pg_rpc, lambda n, p: n == "finish_collection_run")
    monkeypatch.setattr(cli, "SupabaseStore", lambda url, key: RpcStore(rpc))
    monkeypatch.setattr(cli, "run", lambda store, *a, **k: run(store, *a, http=_fake_http(fixture_text), **k))
    monkeypatch.setenv("SUPABASE_URL", "http://unused")
    monkeypatch.setenv("SUPABASE_SERVICE_ROLE_KEY", "unused")
    assert cli.main(["collect", "--only", "9game", "--trigger", "test"]) == 1


def test_storage_report_and_warning(db, pg_rpc, fixture_text):
    from tracker.config import Settings
    rep = RpcStore(pg_rpc).storage_report()
    assert rep["database_bytes"] > 0 and "chart_entries" in rep["tables"]
    size = rep["database_bytes"] / 2 ** 20
    db.execute("update dataset_config set value = %s where key = 'storage_limit_mb'", [size / 0.8])
    summary = run(RpcStore(pg_rpc), Settings(supabase_url=None, supabase_key=None), only=["9game"],
                  trigger="test", http=_fake_http(fixture_text))
    db.execute("update dataset_config set value = 500 where key = 'storage_limit_mb'")
    assert summary["status"] == "success" and any("% of its plan (warning)" in n for n in summary["notes"])
    assert summary["storage"]["level"] == "warning"
    assert summary["analytics"]["trends"] == {}           # one day of data: no trends yet
