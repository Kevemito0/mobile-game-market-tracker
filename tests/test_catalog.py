"""The Python catalog must match the seed migration.

Runs against a real Postgres when TEST_DATABASE_URL is set (e.g. a throwaway local
instance); skipped otherwise. CI provides one through a service container.
"""
import os
import subprocess

import pytest

from tracker.catalog import build_catalog

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DB = os.environ.get("TEST_DATABASE_URL")


def _psql(sql_or_file, is_file=False):
    args = ["psql", DB, "-v", "ON_ERROR_STOP=1", "-q", "-At"] + (["-f", sql_or_file] if is_file else ["-c", sql_or_file])
    return subprocess.run(args, check=True, capture_output=True, text=True).stdout


def test_catalog_counts():
    charts = build_catalog()
    assert len(charts) == 70 and sum(c.active for c in charts) == 40
    assert not any(c.active for c in charts if c.source_id == "appbrain_web")      # D3
    assert all(c.country == "cn" for c in charts if c.store_id in ("taptap_cn", "xiaomi_cn", "9game_cn"))
    assert not any(c.country == "cn" for c in charts if c.store_id == "google_play")


@pytest.mark.skipif(not DB, reason="TEST_DATABASE_URL not set")
def test_catalog_matches_seed():
    assert "supabase" not in DB, "TEST_DATABASE_URL must be a throwaway database: this test drops the public schema"
    _psql("drop schema public cascade; create schema public;")
    for f in ("0001_init.sql", "0002_seed_reference.sql"):
        _psql(os.path.join(ROOT, "supabase", "migrations", f), is_file=True)
    rows = _psql("select chart_id, source_id, coalesce(expected_depth, 0), rank_basis, is_ranking, active from charts")
    db = {tuple(r.split("|")) for r in rows.strip().splitlines()}
    py = {(c.chart_id, c.source_id, str(c.expected_depth or 0), c.rank_basis, "t" if c.is_ranking else "f",
           "t" if c.active else "f") for c in build_catalog()}
    assert db == py
