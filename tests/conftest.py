import json
import os
import sys
import uuid
from datetime import datetime, timezone

import pytest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
FIXTURES = os.path.join(ROOT, "tests", "fixtures")
MIGRATIONS = sorted(os.path.join(ROOT, "supabase", "migrations", f)
                    for f in os.listdir(os.path.join(ROOT, "supabase", "migrations")) if f.endswith(".sql"))

from tests.dbguard import UnsafeTestDatabase, check_admin_url, check_scratch_name, with_dbname  # noqa: E402


@pytest.fixture
def fixture_text():
    def _read(name: str) -> str:
        with open(os.path.join(FIXTURES, name), encoding="utf-8") as fh:
            return fh.read()
    return _read


@pytest.fixture
def ts():
    return datetime(2026, 12, 20, 20, 0, tzinfo=timezone.utc)


# ---------------------------------------------------------------------------
# Disposable database (see tests/dbguard.py for the rules)
# ---------------------------------------------------------------------------

@pytest.fixture(scope="session")
def scratch_db_url():
    url = os.environ.get("TEST_DATABASE_URL")
    if not url and os.environ.get("TRACKER_DESTRUCTIVE_DB_TESTS") != "1":
        pytest.skip("database tests need TEST_DATABASE_URL and TRACKER_DESTRUCTIVE_DB_TESTS=1")
    try:
        admin = check_admin_url(url)
    except UnsafeTestDatabase as e:
        pytest.fail(f"unsafe test database configuration: {e}")   # loud, never silently skipped
    psycopg = pytest.importorskip("psycopg")
    name = check_scratch_name(f"tracker_test_{uuid.uuid4().hex[:8]}")
    with psycopg.connect(admin, autocommit=True) as c:
        c.execute(f'create database "{name}"')
    url = with_dbname(admin, name)
    try:
        with psycopg.connect(url, autocommit=True) as c:
            with open(os.path.join(ROOT, "tests", "supabase_stub.sql"), encoding="utf-8") as fh:
                c.execute(fh.read())          # roles and auth.uid() as on Supabase
            for path in MIGRATIONS:
                with open(path, encoding="utf-8") as fh:
                    c.execute(fh.read())
        yield url
    finally:
        with psycopg.connect(admin, autocommit=True) as c:
            c.execute(f'drop database if exists "{check_scratch_name(name)}" with (force)')


@pytest.fixture
def db(scratch_db_url):
    """Connection to the scratch database; collected data is wiped before each test."""
    import psycopg
    with psycopg.connect(scratch_db_url, autocommit=True) as c:
        c.execute("truncate collection_runs, chart_snapshots, chart_entries, app_snapshots, app_metrics, apps "
                  "restart identity cascade")
        if c.execute("select to_regclass('public.external_reports')").fetchone()[0]:
            c.execute("truncate external_reports, game_mechanics restart identity cascade")
        if c.execute("select to_regclass('public.text_translations')").fetchone()[0]:
            c.execute("truncate text_translations, game_releases restart identity cascade")
        if c.execute("select to_regclass('public.featured_pages')").fetchone()[0]:
            c.execute("truncate featured_pages, store_probes, cross_store_links restart identity cascade")
            c.execute("truncate description_attempts, external_match_suggestions restart identity cascade")
        if c.execute("select to_regclass('public.cache_app_names')").fetchone()[0]:
            c.execute("truncate cache_app_genre, cache_app_profile, cache_app_names, cache_genre_main, cache_store_release")
        if c.execute("select to_regclass('public.cache_new_entries')").fetchone()[0]:
            c.execute("truncate cache_new_entries")
        if c.execute("select to_regclass('public.trait_versions')").fetchone()[0]:
            c.execute("truncate trait_versions, discovery_log, company_accounts, company_stats, review_queue, import_batches, quality_findings, "
                      "health_daily, health_report, storage_daily restart identity cascade")
        yield c


RPC_FUNCTIONS = {"start_collection_run", "finish_collection_run", "ingest_chart_snapshot", "ingest_app_snapshots", "storage_report",
                 "refresh_analytics",
                 # 0008: collector-only (service role)
                 "ingest_app_assets", "apple_lookups_fresh", "translation_queue", "store_translations",
                 # 0010: Google Play (service role)
                 "ingest_featured", "store_play_probes", "play_probe_queue", "play_details_due",
                 # 0011: description queue, external match suggestions (service role)
                 "apple_description_queue", "record_description_attempts", "refresh_external_matches",
                 # 0013: precomputed dashboard tables (service role)
                 "refresh_dashboard_cache",
                 # 0019: mechanic intelligence (service role)
                 "mech_refresh", "mech_store_results",
                 # 0021: market gaps, derived core loops, reviews (service role)
                 "intel_derive_rules", "gap_store_results", "gap_apply_feasibility", "ingest_reviews",
                 # 0022: verification queue (service role)
                 "gap_store_queue", "trend_ingest", "trend_panel", "trend_context", "trend_links", "trend_store", "trend_integrity", "score_context", "score_cohort", "score_series", "score_rating_growth", "score_store", "score_integrity",
                 # 0026: estimates and training data (service role)
                 "bayes_context", "training_step",
                 # 0024: genre lists (service role)
                 "ingest_genre_list", "genre_list_queue",
                 # 0029-0031: storage, discovery, companies, history of knowledge, checks (service role)
                 "storage_snapshot", "storage_status", "cohort_refresh", "ingest_related", "related_due", "store_developer_ids", "company_refresh",
                 "trait_snapshot", "traits_known_on", "leakage_checks", "text_labels_page", "relabel_texts", "review_queue_build", "quality_refresh", "health_refresh", "search_refresh", "briefing_context", "briefing_store",
                 # 0036: maps
                 "atlas_context", "view_store",
                 # 0038: idea lab
                 "lab_refresh"}


@pytest.fixture
def pg_rpc(db):
    """Calls the database functions the way PostgREST does: one transaction per call."""
    def rpc(name, payload):
        assert name in RPC_FUNCTIONS
        row = db.execute(f"select {name}(%s::jsonb)", [json.dumps(payload, default=str)]).fetchone()
        return row[0]
    return rpc
