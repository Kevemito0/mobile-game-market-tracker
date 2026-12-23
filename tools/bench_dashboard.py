"""Time the dashboard's database queries as a signed-in dashboard user (role `authenticated`,
row-level security on), and fingerprint their results so an optimisation can be checked for
unchanged output.

    python tools/bench_dashboard.py "$DATABASE_URL" <dashboard-user-uuid> [--json out.json]

Every query is the one the web app sends (same view or function, filters, order and limit).
Runs each query three times in its own read-only transaction and reports the fastest and
slowest run. Read-only: nothing is written.
"""
from __future__ import annotations

import hashlib
import json
import sys
import time
from datetime import date, timedelta

import psycopg

TODAY = date.today()


def d(n: int) -> str:
    return (TODAY + timedelta(days=n)).isoformat()


CAL = ("select * from release_calendar where calendar_date between %s and %s "
       "order by calendar_date desc, kind, app_id nulls last, release_id nulls last, title limit 1000")


def payload(**k) -> str:
    return json.dumps(k)


QUERIES: list[tuple[str, str, tuple]] = [
    ("calendar 7 days", CAL, (d(-6), d(0))),
    ("calendar 30 days", CAL, (d(-29), d(0))),
    ("calendar 90 days", CAL, (d(-89), d(0))),
    ("calendar default (-30..+60)", CAL, (d(-30), d(60))),
    ("calendar custom 400 days", CAL, (d(-399), d(0))),
    ("calendar undated", "select * from release_calendar where calendar_date is null order by kind, title limit 300", ()),
    ("release_counts 7 days", "select analytics_release_counts(%s::jsonb)", (payload(**{"from": d(-6), "to": d(0)}),)),
    ("release_counts 30 days", "select analytics_release_counts(%s::jsonb)", (payload(**{"from": d(-29), "to": d(0)}),)),
    ("release_counts 90 days", "select analytics_release_counts(%s::jsonb)", (payload(**{"from": d(-89), "to": d(0)}),)),
    ("release_counts default", "select analytics_release_counts('{}'::jsonb)", ()),
    ("release_counts genre+store", "select analytics_release_counts(%s::jsonb)",
     (payload(**{"from": d(-89), "to": d(0), "genre": "Puzzle", "stores": ["apple_app_store"]}),)),
    ("new_entries", "select * from analytics_new_entries order by first_observed desc limit 1000", ()),
    ("entries_after_release", "select analytics_entries_after_release('{}'::jsonb)", ()),
    ("genre_history 30 days", "select analytics_genre_history(%s::jsonb)", (payload(**{"from": d(-29), "to": d(0)}),)),
    ("genre_by_country", "select analytics_genre_by_country('{}'::jsonb)", ()),
    ("rank_movement", "select analytics_rank_movement('{}'::jsonb)", ()),
    ("country_games tr", "select analytics_country_games(%s::jsonb)", (payload(country="tr"),)),
    ("coverage", "select analytics_coverage('{}'::jsonb)", ()),
    ("genre_release_stats", "select * from genre_release_stats", ()),
    ("game_catalog page", "select * from game_catalog order by app_id limit 1000", ()),
    ("app_names_en page", "select * from app_names_en order by app_id limit 1000", ()),
    ("external_match_open", "select * from external_match_open limit 500", ()),
    ("genre_subgenres", "select * from genre_subgenres order by games desc limit 1000", ()),
    ("featured_latest", "select * from featured_latest limit 1000", ()),
    ("play_latest", "select * from play_latest limit 1000", ()),
    ("dashboard_status", "select dashboard_status()", ()),
]


def run(dsn: str, uid: str) -> dict:
    claims = json.dumps({"sub": uid, "role": "authenticated"})
    out = {}
    with psycopg.connect(dsn, autocommit=False) as con:
        for name, sql, args in QUERIES:
            times, digest, rows, err = [], None, None, None
            for _ in range(3):
                try:
                    with con.cursor() as cur:
                        cur.execute("begin read only")
                        cur.execute("set local role authenticated")
                        cur.execute("select set_config('request.jwt.claims', %s, true), set_config('request.jwt.claim.sub', %s, true)", (claims, uid))
                        cur.execute("set local statement_timeout = '30s'")
                        t = time.perf_counter()
                        cur.execute(sql, args)
                        res = cur.fetchall()
                        times.append((time.perf_counter() - t) * 1000)
                        con.rollback()
                    rows = len(res) if not (len(res) == 1 and len(res[0]) == 1 and isinstance(res[0][0], (list, dict))) else len(res[0][0])
                    digest = hashlib.md5(json.dumps(res, default=str, sort_keys=True).encode()).hexdigest()[:10]
                except Exception as e:  # noqa: BLE001
                    con.rollback()
                    err = str(e).splitlines()[0]
                    break
            out[name] = {"min_ms": round(min(times), 1) if times else None, "max_ms": round(max(times), 1) if times else None,
                         "rows": rows, "digest": digest, "error": err}
            print(f"{name:32s} {out[name]['min_ms'] or '-':>9} {out[name]['max_ms'] or '-':>9} ms  rows={rows}  {digest or err}")
    return out


if __name__ == "__main__":
    res = run(sys.argv[1], sys.argv[2])
    if "--json" in sys.argv:
        json.dump(res, open(sys.argv[sys.argv.index("--json") + 1], "w"), indent=1)
