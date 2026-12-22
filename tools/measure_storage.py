"""Measure database growth from a real dry-run file, on a scratch local PostgreSQL.

    TRACKER_DESTRUCTIVE_DB_TESTS=1 python tools/measure_storage.py \\
        postgresql://postgres@localhost/postgres run_a.json [run_b.json ...] [--days N]

Creates a scratch database (tracker_test_<random>, same guard as the tests),
applies the migrations and ingests the given real runs as consecutive days
through the same database functions production uses (collected_at shifted by
one day per file). With --days N the last run is repeated until N days.
It prints how many app records were new or unchanged each day, table sizes
after day 1 and the average growth per later day, then drops the scratch database.

Repeated days re-use identical app metadata, so they show the floor of app
metadata growth; real day-to-day changes are measured only between different
run files. Day 1 app_snapshots size is the no-deduplication upper bound.
"""
from __future__ import annotations

import json
import os
import sys
import uuid
from datetime import datetime, timedelta

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import psycopg  # noqa: E402

from tests.dbguard import check_admin_url, check_scratch_name, with_dbname  # noqa: E402
from tracker.catalog import build_catalog  # noqa: E402
from tracker.models import AppInfo, ChartResult, Entry  # noqa: E402
from tracker.storage import RpcStore  # noqa: E402

TABLES = ["chart_entries", "chart_snapshots", "app_snapshots", "app_metrics", "apps", "collection_runs"]


def sizes(c) -> dict[str, int]:
    return {t: c.execute("select pg_total_relation_size(%s)", [t]).fetchone()[0] for t in TABLES}


def ingest(store: RpcStore, data: dict, shift: timedelta):
    charts = {c.chart_id: c for c in build_catalog(True)}
    run_id = store.start_run("test", "measure")
    for ch in data["charts"]:
        at = datetime.fromisoformat(ch["collected_at"]) + shift
        res = ChartResult(chart=charts[ch["chart_id"]], collected_at=at, status=ch["status"],
                          http_status=ch["http_status"], source_updated=ch["source_updated"], error=ch["error"],
                          warnings=ch["warnings"], entries=[Entry(**e) for e in ch["entries"]])
        store.save_chart(run_id, res)
    apps = []
    for a in data["apps"]:
        a = dict(a)
        a["collected_at"] = datetime.fromisoformat(a["collected_at"]) + shift
        a["release_date"] = None if not a["release_date"] else datetime.fromisoformat(a["release_date"]).date()
        apps.append(AppInfo(**a))
    totals = store.save_apps(run_id, apps)
    store.finish_run(run_id, "success", {})
    return totals


def main(admin_url: str, paths: list[str], days: int):
    admin = check_admin_url(admin_url)
    runs = [json.load(open(p, encoding="utf-8")) for p in paths]
    runs += [runs[-1]] * max(0, days - len(runs))
    root = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "supabase", "migrations")
    name = check_scratch_name(f"tracker_test_{uuid.uuid4().hex[:8]}")
    with psycopg.connect(admin, autocommit=True) as c:
        c.execute(f'create database "{name}"')
    try:
        with psycopg.connect(with_dbname(admin, name), autocommit=True) as c:
            c.execute(open(os.path.join(os.path.dirname(root), "..", "tests", "supabase_stub.sql"), encoding="utf-8").read())
            for f in sorted(os.listdir(root)):
                c.execute(open(os.path.join(root, f), encoding="utf-8").read())
            base = sizes(c)

            def rpc(fn, payload):
                return c.execute(f"select {fn}(%s::jsonb)", [json.dumps(payload, default=str)]).fetchone()[0]

            store = RpcStore(rpc)
            for d, data in enumerate(runs):
                print(f"day {d + 1}:", ingest(store, data, timedelta(days=d)))
                c.execute("vacuum analyze")          # what autovacuum does between daily runs
                if d == 0:
                    day1 = sizes(c)
            last = sizes(c)
    finally:
        with psycopg.connect(admin, autocommit=True) as c:
            c.execute(f'drop database if exists "{name}" with (force)')

    n = max(len(runs) - 1, 1)
    print(f"\n{'table':<18}{'day 1 (bytes)':>15}{'per later day':>15}")
    for t in TABLES:
        print(f"{t:<18}{day1[t] - base[t]:>15,}{(last[t] - day1[t]) / n:>15,.0f}")
    print(f"{'total':<18}{sum(day1[t] - base[t] for t in TABLES):>15,}"
          f"{sum(last[t] - day1[t] for t in TABLES) / n:>15,.0f}")


if __name__ == "__main__":
    args = sys.argv[1:]
    days = 0
    if "--days" in args:
        i = args.index("--days")
        days = int(args[i + 1])
        del args[i:i + 2]
    main(args[0], args[1:], days)
