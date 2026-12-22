"""Time the analytics views on a year of synthetic history (scratch local PostgreSQL).

    TRACKER_DESTRUCTIVE_DB_TESTS=1 python tools/perf_analytics.py postgresql://postgres@localhost/postgres [days]

Fills every active chart with one complete snapshot per day for `days` days
(default 365). Ranks drift randomly and ~3% of rows change daily, which is
roughly what the live charts do. Prints the run time of the queries the
dashboard and refresh_analytics() use, then drops the scratch database.
Synthetic data is used only for timing; nothing here is stored anywhere else.
"""
from __future__ import annotations

import os
import sys
import time
import uuid

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import psycopg  # noqa: E402

from tests.dbguard import check_admin_url, check_scratch_name, with_dbname  # noqa: E402

FILL = """
insert into collection_runs (trigger, status) select 'test', 'success' from generate_series(1, %(days)s);
insert into apps (store_id, store_app_id)
select c.store_id, c.chart_id || ':' || n from charts c, generate_series(1, 400) n where c.active;
insert into chart_snapshots (run_id, chart_id, collected_at, status, entry_count)
select dd, c.chart_id, timestamptz '2025-01-01 06:00+00' + (dd - 1) * interval '1 day', 'ok',
       coalesce(c.max_rank, c.expected_depth, 100)
from charts c, generate_series(1, %(days)s) dd where c.active;
-- each day: ranks 1..depth filled from a pool of 400 apps per chart, slowly rotating
insert into chart_entries (snapshot_id, rank, app_id, name)
select s.snapshot_id, r.rank, a.app_id, 'Game'
from chart_snapshots s
join charts c on c.chart_id = s.chart_id
cross join lateral generate_series(1, s.entry_count) as r(rank)
join apps a on a.store_app_id = c.chart_id || ':' ||
    (1 + ((r.rank * 7 + (s.run_id / 30)::int * 13 + (s.run_id %% 3) * (r.rank %% 5)) %% 400));
"""

QUERIES = {
    "game stats, one chart": "select count(*) from analytics_game_chart_stats where chart_id = 'apple_app_store:us:top_free'",
    "game stats, all charts": "select count(*) from analytics_game_chart_stats",
    "ranking history, one game": "select count(*) from analytics_game_days where app_id = 5",
    "latest complete chart": "select count(*) from latest_complete_chart_entries where chart_id = 'apple_app_store:us:top_free'",
    "events, one chart": "select count(*) from analytics_chart_events where chart_id = 'apple_app_store:us:top_free'",
    "genre latest, all": "select count(*) from analytics_genre_latest",
    "chart freshness": "select count(*) from chart_freshness",
    "refresh_analytics()": "select refresh_analytics()",
    "stored game stats, one chart": "select count(*) from analytics_game_stats where chart_id = 'apple_app_store:us:top_free'",
    "stored game stats, one game": "select count(*) from analytics_game_stats where app_id = 5",
    "stored genre mix, all": "select count(*) from analytics_genre_current",
}


def main(admin_url: str, days: int):
    admin = check_admin_url(admin_url)
    name = check_scratch_name(f"tracker_test_{uuid.uuid4().hex[:8]}")
    root = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "supabase", "migrations")
    with psycopg.connect(admin, autocommit=True) as c:
        c.execute(f'create database "{name}"')
    try:
        with psycopg.connect(with_dbname(admin, name), autocommit=True) as c:
            c.execute(open(os.path.join(os.path.dirname(root), "..", "tests", "supabase_stub.sql"), encoding="utf-8").read())
            for f in sorted(os.listdir(root)):
                c.execute(open(os.path.join(root, f), encoding="utf-8").read())
            t = time.time()
            for stmt in (x.strip() for x in FILL.split(";")):
                if stmt and not stmt.startswith("--") or "insert" in stmt:
                    c.execute(stmt.replace("%(days)s", str(int(days))).replace("%%", "%"))
            c.execute("vacuum analyze")
            n = c.execute("select count(*) from chart_entries").fetchone()[0]
            size = c.execute("select pg_size_pretty(pg_total_relation_size('chart_entries'))").fetchone()[0]
            print(f"filled {days} days: {n:,} chart rows ({size}) in {time.time() - t:.0f} s\n")
            for label, sql in QUERIES.items():
                t = time.time()
                c.execute(sql).fetchall()
                print(f"{label:<28}{time.time() - t:8.2f} s")
    finally:
        with psycopg.connect(admin, autocommit=True) as c:
            c.execute(f'drop database if exists "{name}" with (force)')


if __name__ == "__main__":
    main(sys.argv[1], int(sys.argv[2]) if len(sys.argv) > 2 else 365)
