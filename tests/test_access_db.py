"""Dashboard access rules (migration 0005), checked as the Supabase API roles.

anon          = a visitor with only the public publishable key
authenticated = a signed-in user; only users in dashboard_users may read data
"""
import uuid
from contextlib import contextmanager

import psycopg
import pytest

from tracker.catalog import build_catalog
from tracker.models import ChartResult, Entry, now_utc
from tracker.storage import RpcStore

DASHBOARD_FUNCTIONS = {"taste_activate", "taste_reset", "taste_similar",   # 0039: own rows only (tests/test_taste_db.py)
                       "lab_similar",   # 0038: read-only, for the owner
                       "replay_chart", "replay_day", "similarity_matrix",   # 0037: read-only, for the owner
                       "company_decide", "quick_review_cards", "quick_review_submit", "import_preview", "import_run", "import_undo", "import_decide",
                       "is_dashboard_user", "dashboard_status", "analytics_cfg",
                       # 0025: checks can_review_intel() itself
                       "score_config_add",
                       # 0026: pure helper of the view opportunity_snapshots
                       "bayes_unpack",
                       # 0007: each checks can_import_external() itself; tables stay read-only
                       "can_import_external", "import_external_report", "delete_external_report",
                       "record_game_mechanic", "delete_game_mechanic", "opportunity_genre_inputs",
                       # 0008: each checks can_import_external(); has_cjk is a pure helper
                       "import_external_dataset", "link_external_game", "has_cjk", "is_chinese",
                       # 0010: checks can_import_external itself
                       "set_cross_store_link",
                       # 0011
                       "decide_external_match", "refresh_external_matches_now", "similar_games", "name_script_rank",
                       # 0012: read-only aggregates (caller's rights) and their pure filter helpers
                       "af_in", "af_day", "analytics_genre_history", "analytics_genre_by_country", "analytics_release_counts",
                       "analytics_entries_after_release", "analytics_rank_movement", "analytics_country_games", "analytics_coverage",
                       # 0015: similar games (caller's rights, RLS); intel_review checks can_review_intel() itself
                       "can_review_intel", "intel_similar_games", "intel_review",
                       # 0019: combination explorer (caller's rights, checks is_dashboard_user itself)
                       "mech_combo",
                       # 0021: feasibility / developer-profile edits (checks can_review_intel itself)
                       "gap_edit"}


@contextmanager
def as_role(db, role, user=None):
    """One transaction as an API role, like a PostgREST request; rolled back afterwards."""
    tx = db.transaction(force_rollback=True)
    with tx:
        db.execute(f"set local role {role}")
        if user:
            db.execute("select set_config('request.jwt.claim.sub', %s, true)", [user])
        yield db


def new_user(db, authorized):
    uid = str(uuid.uuid4())
    db.execute("insert into auth.users (id, email) values (%s, %s)", [uid, f"{uid[:8]}@test.invalid"])
    if authorized:
        db.execute("insert into dashboard_users (user_id) values (%s)", [uid])
    return uid


@pytest.fixture
def market(db, pg_rpc):
    store = RpcStore(pg_rpc)
    run = store.start_run("test", None)
    chart = next(c for c in build_catalog() if c.chart_id == "taptap_cn:cn:hot")
    store.save_chart(run, ChartResult(chart=chart, collected_at=now_utc(), status="ok",
                                      entries=[Entry(r, f"tt{r}", f"Game {r}") for r in range(1, 11)]))
    store.finish_run(run, "success", {})
    store.rpc("refresh_analytics", {})
    return db


def relations(db):
    return [r[0] for r in db.execute(
        "select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace "
        "where n.nspname = 'public' and c.relkind in ('r', 'v', 'm', 'p') order by 1").fetchall()]


def readable(db, role):
    return {r[0] for r in db.execute(
        "select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace "
        "where n.nspname = 'public' and c.relkind in ('r', 'v', 'm', 'p') "
        "and has_table_privilege(%s, c.oid, 'select')", [role]).fetchall()}


# --- anonymous visitors --------------------------------------------------------------

def test_anon_has_no_privilege_on_anything(market):
    db = market
    privs = "select, insert, update, delete, truncate, references, trigger"
    bad = db.execute(
        "select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace "
        "where n.nspname = 'public' and c.relkind in ('r', 'v', 'm', 'p', 'S') and "
        f"has_table_privilege('anon', c.oid, '{privs.replace(', ', ',')}')").fetchall()
    assert bad == []
    funcs = db.execute(
        "select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace "
        "where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute')").fetchall()
    assert funcs == []


@pytest.mark.parametrize("sql", ["select * from latest_complete_chart_entries", "select * from charts",
                                 "select * from apps", "select * from watchlist", "select dashboard_status()",
                                 "select storage_report('{}'::jsonb)"])
def test_anon_requests_are_refused(market, sql):
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        with as_role(market, "anon") as db:
            db.execute(sql)


# --- signed in, but not authorized ---------------------------------------------------

def test_unauthorized_account_sees_no_rows(market):
    stranger = new_user(market, authorized=False)
    names = sorted(readable(market, "authenticated"))
    assert "charts" in names and "latest_complete_chart_entries" in names
    with as_role(market, "authenticated", stranger) as db:
        assert db.execute("select is_dashboard_user()").fetchone()[0] is False
        for rel in names:
            assert db.execute(f'select count(*) from "{rel}"').fetchone()[0] == 0, rel
    with pytest.raises(psycopg.errors.InsufficientPrivilege, match="not authorized"):
        with as_role(market, "authenticated", stranger) as db:
            db.execute("select dashboard_status()")
    app_id = market.execute("select min(app_id) from apps").fetchone()[0]
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        with as_role(market, "authenticated", stranger) as db:
            db.execute("insert into watchlist (app_id) values (%s)", [app_id])


def test_signed_out_authenticated_role_sees_nothing(market):
    with as_role(market, "authenticated") as db:            # no user id in the token
        assert db.execute("select count(*) from charts").fetchone()[0] == 0


# --- authorized user -------------------------------------------------------------------

def test_authorized_user_reads_market_data(market):
    owner = new_user(market, authorized=True)
    with as_role(market, "authenticated", owner) as db:
        assert db.execute("select count(*) from charts").fetchone()[0] == len(build_catalog())
        assert db.execute("select count(*) from latest_complete_chart_entries").fetchone()[0] == 10
        assert db.execute("select count(*) from chart_freshness where last_complete_at is not null").fetchone()[0] == 1
        assert db.execute("select count(*) from analytics_game_stats").fetchone()[0] == 10
        assert db.execute("select count(*) from analytics_history_coverage").fetchone()[0] > 0
        status = db.execute("select dashboard_status()").fetchone()[0]
        assert status["analytics_installed"] is True and "database_bytes" in status


@pytest.mark.parametrize("sql", [
    "insert into stores (store_id, name, platform) values ('x', 'x', 'ios')",
    "update charts set active = false",
    "delete from chart_entries",
    "update apps set store_app_id = 'x'",
    "insert into analytics_trends select * from analytics_trends",
    "select * from dashboard_users",
    "insert into dashboard_users (user_id) values (gen_random_uuid())",
    "select ingest_chart_snapshot('{}'::jsonb)",
    "select start_collection_run('{}'::jsonb)",
    "select refresh_analytics('{}'::jsonb)",
    "select storage_report('{}'::jsonb)",
])
def test_authorized_user_cannot_write_or_escalate(market, sql):
    owner = new_user(market, authorized=True)
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        with as_role(market, "authenticated", owner) as db:
            db.execute(sql)


def test_authenticated_privileges_are_exactly_the_dashboard_set(market):
    writes = market.execute(
        "select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace "
        "where n.nspname = 'public' and c.relkind in ('r', 'v', 'm', 'p') "
        "and has_table_privilege('authenticated', c.oid, 'insert,update,delete,truncate')").fetchall()
    # personal rows only (own-row policies: test_watchlist_is_private_per_user, test_score_db.test_personal_rows_belong_to_one_user, test_trends_db.test_access)
    assert {w[0] for w in writes} == {"watchlist", "opportunity_watch", "opportunity_notes", "opportunity_feedback", "trend_alert_state",
                                       "user_prefs", "research_folders", "research_items",   # 0035: tests/test_views_db.py
                                       "lab_profiles", "lab_concepts", "lab_experiments", "lab_feedback",   # 0038: tests/test_lab_db.py
                                       "preference_events", "taste_models"}   # 0039: tests/test_taste_db.py
    funcs = {r[0] for r in market.execute(
        "select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace "
        "where n.nspname = 'public' and has_function_privilege('authenticated', p.oid, 'execute')").fetchall()}
    assert funcs == DASHBOARD_FUNCTIONS
    assert "dashboard_users" not in readable(market, "authenticated")


# --- watchlist ---------------------------------------------------------------------------

def test_watchlist_is_private_per_user(market):
    owner, other = new_user(market, True), new_user(market, True)
    app_id = market.execute("select min(app_id) from apps").fetchone()[0]
    with market.transaction():
        market.execute("set local role authenticated")
        market.execute("select set_config('request.jwt.claim.sub', %s, true)", [owner])
        market.execute("insert into watchlist (app_id, note) values (%s, 'mine')", [app_id])
    with as_role(market, "authenticated", other) as db:
        assert db.execute("select count(*) from watchlist").fetchone()[0] == 0
        assert db.execute("delete from watchlist").rowcount == 0
        assert db.execute("update watchlist set note = 'x'").rowcount == 0
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        with as_role(market, "authenticated", other) as db:
            db.execute("insert into watchlist (user_id, app_id) values (%s, %s)", [owner, app_id])
    with as_role(market, "authenticated", owner) as db:
        assert db.execute("select note from watchlist").fetchall() == [("mine",)]
    # access removed: the saved rows stay but are no longer readable
    market.execute("delete from dashboard_users where user_id = %s", [owner])
    with as_role(market, "authenticated", owner) as db:
        assert db.execute("select count(*) from watchlist").fetchone()[0] == 0
