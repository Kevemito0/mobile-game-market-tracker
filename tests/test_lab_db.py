"""Phase 3C.10 database rules (migration 0038): private ideas, version history, tests that cannot be erased, and the trait directions."""
import json

import pytest
from psycopg import errors

from tests.test_dataset_db import OTHER, UID, d  # noqa: F401  (fixture)
from tests.test_intel_db import STRANGER
from tests.test_mechanics_db import intel, mech  # noqa: F401  (fixtures)
from tests.test_views_db import as_

DESIGN = {"title": "Beacon", "pitch": "x"}
TABLES = ("lab_profiles", "lab_concepts", "lab_versions", "lab_experiments", "lab_feedback")


def concept(db, who=UID, **design):
    return as_(db, who, "insert into lab_concepts (title, design) values ('Beacon', %s) returning concept_id", json.dumps({**DESIGN, **design}))[0][0]


@pytest.fixture()
def lab(d):
    yield d.db
    for t in ("lab_experiments", *TABLES, "preference_events"):
        d.db.execute(f"delete from {t}")


def test_ideas_belong_to_one_user(lab):
    c = concept(lab)
    as_(lab, UID, "update lab_concepts set design = design || '{\"pitch\": \"y\"}' where concept_id = %s", c)
    as_(lab, UID, "insert into lab_profiles (name, data, active) values ('Solo', '{}', true)")
    as_(lab, UID, "insert into lab_feedback (action, traits) values ('less', '{merge}')")
    as_(lab, UID, "insert into lab_experiments (concept_id, name) values (%s, 'First test')", c)
    for who in (OTHER, STRANGER):
        for t in TABLES:
            assert as_(lab, who, f"select count(*) from {t}")[0][0] == 0
        assert as_(lab, who, "update lab_concepts set title = 'mine'") == 0 and as_(lab, who, "delete from lab_concepts") == 0
    with pytest.raises(errors.InsufficientPrivilege):
        as_(lab, OTHER, "insert into lab_concepts (user_id, title, design) values (%s, 'x', '{}')", UID)
    with pytest.raises(errors.ForeignKeyViolation):          # a test cannot hang on somebody else's idea
        as_(lab, OTHER, "insert into lab_experiments (concept_id, name) values (%s, 'x')", c)
    with pytest.raises(errors.InsufficientPrivilege):        # not approved: nothing can be stored either
        concept(lab, STRANGER)


def test_every_earlier_design_is_kept_and_cannot_be_rewritten(lab):
    c = concept(lab)
    for i in (1, 2):
        as_(lab, UID, "update lab_concepts set title = %s, design = design || jsonb_build_object('pitch', %s::text), change = %s where concept_id = %s", f"T{i}", str(i), f"change {i}", c)
    as_(lab, UID, "update lab_concepts set favorite = true, status = 'researching', version = 99, note = 'n' where concept_id = %s", c)   # no new version
    assert as_(lab, UID, "select version, change, design->>'pitch' from lab_concepts") == [(3, "change 2", "2")]
    assert as_(lab, UID, "select version, title, change, design->>'pitch' from lab_versions order by 1") == [(1, "Beacon", None, "x"), (2, "T1", "change 1", "1")]
    for sql in ("update lab_versions set title = 'x'", "delete from lab_versions", "insert into lab_versions select * from lab_versions"):
        with pytest.raises(errors.InsufficientPrivilege):
            as_(lab, UID, sql)
    assert [r[0] for r in as_(lab, UID, "select action from preference_events where kind = 'concept' order by event_id")] == ["status_researching", "favorite"]


def test_failed_tests_stay(lab):
    c = concept(lab)
    e = as_(lab, UID, "insert into lab_experiments (concept_id, name, decision, results) values (%s, 'Merge feel', 'archive', '{\"testers\": 5}') returning experiment_id", c)[0][0]
    with pytest.raises(errors.InsufficientPrivilege):
        as_(lab, UID, "delete from lab_experiments where experiment_id = %s", e)
    with pytest.raises(errors.ForeignKeyViolation):          # an idea with tests is archived, not deleted
        as_(lab, UID, "delete from lab_concepts where concept_id = %s", c)
    assert as_(lab, UID, "update lab_concepts set status = 'archived' where concept_id = %s", c) == 1
    lab.execute("delete from auth.users where id = %s", [UID])   # the whole account can still be removed
    assert lab.execute("select count(*) from lab_experiments").fetchone()[0] == 0


def test_limits_on_what_is_stored(lab):
    with pytest.raises(errors.CheckViolation):
        as_(lab, UID, "insert into lab_concepts (title, design, status) values ('x', '{}', 'successful')")
    with pytest.raises(errors.CheckViolation):
        import random
        as_(lab, UID, "insert into lab_concepts (title, design) values ('x', %s)", json.dumps({"x": "".join(chr(random.randint(33, 126)) for _ in range(200000))}))
    as_(lab, UID, "insert into lab_profiles (name, data, active) values ('A', '{}', true)")
    with pytest.raises(errors.UniqueViolation):              # one active profile
        as_(lab, UID, "insert into lab_profiles (name, data, active) values ('B', '{}', true)")


def test_similar_games_need_access_and_known_traits(lab, d):
    ask = lambda who, p: as_(lab, who, "select lab_similar(%s::jsonb)", json.dumps(p))[0][0]
    with pytest.raises(errors.InsufficientPrivilege):
        ask(STRANGER, {"sets": [["merge"]]})
    assert ask(UID, {"sets": [["merge"], []]}) == [None, None]       # no directions yet: unknown, not zero
    assert ask(UID, {"sets": []}) == []
    for bad in ({}, {"sets": "merge"}, {"sets": [["merge"]] * 13}):
        with pytest.raises(errors.InvalidParameterValue):
            ask(UID, bad)
    assert d.rpc("lab_refresh", {})["traits"] >= 0


def test_directions_come_from_the_descriptions(lab, d):
    lab.execute("delete from lab_vectors")
    apps = [d.app("apple_app_store", f"lab{i}", f"Lab {i}", "Dev") for i in range(12)]
    vec = lambda i: "[" + ",".join("1" if j == (0 if i < 6 else 1) else ("0.2" if j == 2 + i else "0") for j in range(384)) + "]"
    lab.execute("delete from intel_embeddings")
    for i, a in enumerate(apps):
        lab.execute("insert into intel_embeddings (app_id, model, text_hash, text_kind, chunks, embedding) values (%s, 'm', 'h', 'description', 1, %s::extensions.halfvec)", [a, vec(i)])
    lab.execute("insert into view_data (view_key, version, data) values ('atlas', '1', %s) on conflict (view_key) do update set data = excluded.data",
                [json.dumps({"traits": ["merge", "fishing"], "genres": ["genre_puzzle"], "games": [[a, 0, [0 if i < 6 else 1], [], [], [], None, None] for i, a in enumerate(apps)]})])
    assert d.rpc("lab_refresh", {})["traits"] == 3
    merge, both, none = as_(lab, UID, "select lab_similar(%s::jsonb)", json.dumps({"sets": [["merge"], ["merge", "unknown_thing"], ["unknown_thing"]], "limit": 6}))[0][0]
    assert {g[0] for g in merge["games"]} == set(apps[:6]) and merge["used"] == ["merge"]
    assert both["used"] == ["merge"] and none is None
    lab.execute("delete from view_data"); lab.execute("delete from lab_vectors"); lab.execute("delete from intel_embeddings")


def test_no_analysis_reads_the_users_ideas(lab):
    readers = lab.execute("""select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'
        and p.prosrc ~ '(lab_profiles|lab_concepts|lab_versions|lab_experiments|lab_feedback)'""").fetchall()
    assert {r[0] for r in readers} == {"lab_concept_change", "lab_experiment_change", "preference_event_stamp", "lab_profile_log", "taste_activate", "taste_reset", "taste_model_guard"}   # they only touch the owner's rows
