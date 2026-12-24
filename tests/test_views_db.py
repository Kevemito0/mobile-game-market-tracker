"""Phase 3C.9A database rules (migration 0035): page data, the briefing's history and the private workspace."""
import pytest
from psycopg import errors

from tests.test_dataset_db import OTHER, UID, d  # noqa: F401  (fixture)
from tests.test_intel_db import STRANGER, as_user, reset
from tests.test_mechanics_db import intel, mech  # noqa: F401  (fixtures)
from tracker import views


def as_(db, uid, sql, *a):
    as_user(db, uid)
    try:
        c = db.execute(sql, a)
        return c.fetchall() if c.description else c.rowcount
    finally:
        reset(db)


def test_views_run_and_search_has_one_row_per_game(d):
    a = d.app("apple_app_store", "1", "Merge Garden", "Dev A")
    d.names()
    out = views.run(type("S", (), {"rpc": staticmethod(d.rpc)}))
    assert out["errors"] == {} and out["search"]["games"] == d.one("select count(*) from mech_concepts")
    g = d.one("select data->'games' from view_data where view_key = 'search'")
    assert [x[:2] for x in g if x[0] == a] == [[a, "Merge Garden"]]


def test_an_older_briefing_is_never_rewritten(d):
    d.db.execute("truncate market_briefings")
    row = lambda day, x: {"day": day, "previous_day": None, "method": "t", "data": {"x": x}}
    assert d.rpc("briefing_store", row("2026-12-23", 1))["stored"] and d.rpc("briefing_store", row("2026-12-24", 1))["stored"]
    assert not d.rpc("briefing_store", row("2026-12-23", 2))["stored"]
    assert d.rpc("briefing_store", row("2026-12-24", 3))["stored"]
    assert d.db.execute("select day::text, data->>'x' from market_briefings order by 1").fetchall() == [("2026-12-23", "1"), ("2026-12-24", "3")]


def test_workspace_is_private_and_logged(d):
    db = d.db
    folder = as_(db, UID, "insert into research_folders (name) values ('Merge ideas') returning folder_id")[0][0]
    item = as_(db, UID, "insert into research_items (kind, ref, title, folder_id, tags) values ('trait', 'merge', 'Merging', %s, '{small}') returning item_id", folder)[0][0]
    assert as_(db, UID, "update research_items set rating = 4, favorite = true, archived = true where item_id = %s", item) == 1
    as_(db, UID, "insert into user_prefs (prefs) values ('{\"home\": [\"movers\"]}')")
    for who in (OTHER, STRANGER):
        for t in ("research_items", "research_folders", "user_prefs", "preference_events"):
            assert as_(db, who, f"select count(*) from {t}")[0][0] == 0
        assert as_(db, who, "update research_items set note = 'x'") == 0 and as_(db, who, "delete from research_items") == 0
    with pytest.raises(errors.InsufficientPrivilege):
        as_(db, OTHER, "insert into research_items (user_id, kind, ref, title) values (%s, 'game', '1', 'x')", UID)
    with pytest.raises(errors.ForeignKeyViolation):          # somebody else's folder
        as_(db, OTHER, "insert into research_items (kind, ref, title, folder_id) values ('game', '1', 'x', %s)", folder)
    with pytest.raises(errors.InsufficientPrivilege):        # nobody writes into somebody else's log (0039: into one's own, yes)
        as_(db, OTHER, "insert into preference_events (user_id, kind, ref, action) values (%s, 'game', '1', 'saved')", UID)
    assert as_(db, UID, "delete from research_folders where folder_id = %s", folder) == 1
    assert as_(db, UID, "select folder_id, user_id::text from research_items") == [(None, UID)]
    assert as_(db, UID, "delete from research_items") == 1
    assert [r[0] for r in as_(db, UID, "select action from preference_events order by event_id")] == ["saved", "rated", "favorite", "archived", "removed"]
    db.execute("delete from auth.users where id = %s", [UID])


def test_no_analysis_reads_personal_rows(d):
    """A personal taste must never become market evidence."""
    bad = d.db.execute("""select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname <> all (array['research_item_log', 'lab_concept_change', 'lab_experiment_change', 'lab_profile_log', 'preference_copy', 'taste_activate', 'taste_reset'])   -- they write or clear the user's own rows
        and p.prosrc ~ '(research_items|research_folders|preference_events|user_prefs)'""").fetchall()
    assert bad == []
    assert d.db.execute("""select viewname from pg_views where schemaname = 'public' and definition ~ '(research_items|preference_events|user_prefs)'""").fetchall() == []
    import glob
    for f in glob.glob("tracker/**/*.py", recursive=True):
        assert not any(t in open(f, encoding="utf-8").read() for t in ("research_items", "preference_events", "user_prefs", "lab_concepts", "lab_feedback", "lab_experiments", "taste_models")), f
