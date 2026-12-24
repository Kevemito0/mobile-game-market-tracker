"""Phase 3C.11 database rules (migration 0039): one private log, tested models only, reset, prototypes, purpose of manual labels. All answers here are made up for the test."""
import json

import pytest
from psycopg import errors

from tests.test_dataset_db import OTHER, UID, d  # noqa: F401  (fixture)
from tests.test_intel_db import STRANGER
from tests.test_mechanics_db import intel, mech  # noqa: F401  (fixtures)
from tests.test_views_db import as_

EVENT = "insert into preference_events (kind, ref, action, source, session_id, reasons, shown) values ('pair', %s, %s, 'pairs', 's1', '{fun}', %s) returning event_id"


@pytest.fixture()
def taste(d):
    yield d.db
    for t in ("taste_models", "lab_experiments", "lab_concepts", "preference_events", "opportunity_feedback", "lab_feedback", "lab_profiles"):
        d.db.execute(f"delete from {t}")


def profile(db, name="Solo", active=True, who=UID):
    if active:
        as_(db, who, "update lab_profiles set active = false where active")
    return as_(db, who, "insert into lab_profiles (name, data, active) values (%s, '{\"risk\": \"balanced\"}', %s) returning profile_id", name, active)[0][0]


def model(db, p, version=1, passed="true", status="candidate", who=UID, kind="build"):
    return as_(db, who, "insert into taste_models (profile_id, kind, version, feature_version, cutoff, n, config, weights, metrics, status) values (%s, %s, %s, 'f1', 5, 60, '{}', '{\"merge\": 0.4}', %s, %s) returning model_id",
               p, kind, version, json.dumps({"passed": passed == "true"}), status)[0][0]


def test_the_database_stamps_what_the_browser_cannot_be_trusted_with(taste):
    p = profile(taste)
    e = as_(taste, UID, EVENT, "a|b", "prefer_a", json.dumps({"traits": ["merge"], "chance": 0.1, "position": "left"}))[0][0]
    row = as_(taste, UID, "select profile_id, now() - created_at < interval '1 minute', retracted_at, reasons, shown from preference_events where event_id = %s", e)[0]
    assert row[0] == p and row[1] and row[2] is None and row[3] == ["fun"] and row[4]["chance"] == 0.1
    with pytest.raises(errors.InsufficientPrivilege):       # what was shown is not rewritten later
        as_(taste, UID, "update preference_events set shown = '{}' where event_id = %s", e)
    with pytest.raises(errors.InsufficientPrivilege):
        as_(taste, UID, "update preference_events set action = 'prefer_b' where event_id = %s", e)
    assert as_(taste, UID, "update preference_events set retracted_at = now() where event_id = %s", e) == 1
    as_(taste, UID, "insert into preference_events (kind, ref, action, created_at) values ('game', '1', 'enjoy', '2020-01-01')")
    assert as_(taste, UID, "select count(*) from preference_events where created_at < now() - interval '1 day'")[0][0] == 0
    assert as_(taste, UID, "delete from preference_events where event_id = %s", e) == 1


def test_answers_belong_to_one_user_and_one_profile(taste):
    mine, theirs = profile(taste), profile(taste, "Theirs", who=OTHER)
    e = as_(taste, UID, EVENT, "a|b", "prefer_a", "{}")[0][0]
    m = model(taste, mine)
    for who in (OTHER, STRANGER):
        assert as_(taste, who, "select count(*) from preference_events where profile_id = %s", mine)[0][0] == 0
        assert as_(taste, who, "select count(*) from taste_models")[0][0] == 0
        assert as_(taste, who, "delete from preference_events where event_id = %s", e) == 0
    with pytest.raises(errors.InsufficientPrivilege):       # an answer cannot be put into somebody else's profile
        as_(taste, UID, "insert into preference_events (kind, ref, action, profile_id) values ('game', '1', 'enjoy', %s)", theirs)
    with pytest.raises(errors.InsufficientPrivilege):
        model(taste, mine, who=OTHER)
    with pytest.raises(errors.InvalidParameterValue):
        as_(taste, OTHER, "select taste_activate(%s)", json.dumps({"model_id": m}))
    for fn in ("taste_activate", "taste_reset", "taste_similar"):
        with pytest.raises(errors.InsufficientPrivilege):
            as_(taste, STRANGER, f"select {fn}('{{\"confirm\": \"RESET\", \"games\": []}}')")
    second = profile(taste, "Studio")                       # a second profile starts empty
    as_(taste, UID, EVENT, "c|d", "prefer_b", "{}")
    assert as_(taste, UID, "select ref from preference_events where profile_id = %s and kind = 'pair'", second) == [("c|d",)]


def test_the_first_profile_takes_over_earlier_answers(taste):
    as_(taste, UID, EVENT, "a|b", "prefer_a", "{}")
    assert as_(taste, UID, "select profile_id from preference_events") == [(None,)]
    p = profile(taste)
    assert as_(taste, UID, "select profile_id from preference_events") == [(p,)]
    profile(taste, "Second")
    assert as_(taste, UID, "select distinct profile_id from preference_events where kind = 'pair'") == [(p,)]


def test_a_changed_wish_is_history_not_a_loss(taste):
    p = profile(taste)
    as_(taste, UID, "update lab_profiles set data = data || '{\"risk\": \"experimental\"}' where profile_id = %s", p)
    as_(taste, UID, "update lab_profiles set updated_at = now() where profile_id = %s", p)                       # nothing changed, nothing logged
    rows = as_(taste, UID, "select action, shown->'changed' from preference_events where kind = 'profile'")
    assert rows == [("stated", {"risk": ["balanced", "experimental"]})]


def test_buttons_with_their_own_table_are_copied_once_and_taken_back(taste):
    as_(taste, UID, "insert into opportunity_feedback (opp_key, kind) values ('merge|genre_puzzle', 'weak_evidence')")
    as_(taste, UID, "insert into lab_feedback (action, traits) values ('less', '{merge,idle}')")
    assert as_(taste, UID, "select kind, ref, action, retracted_at is null from preference_events order by event_id") == [("opportunity", "merge|genre_puzzle", "weak_evidence", True), ("traits", "merge|idle", "less", True)]
    assert as_(taste, OTHER, "delete from opportunity_feedback") == 0
    as_(taste, UID, "delete from opportunity_feedback")
    assert as_(taste, UID, "select action, retracted_at is null from preference_events order by event_id") == [("weak_evidence", False), ("less", True)]


def test_only_a_tested_model_is_used_and_the_one_before_stays(taste):
    p = profile(taste)
    good, bad = model(taste, p), model(taste, p, 2, "false")
    with pytest.raises(errors.CheckViolation):
        model(taste, p, 3, "false", "active")
    with pytest.raises(errors.InvalidParameterValue):
        as_(taste, UID, "select taste_activate(%s)", json.dumps({"model_id": bad}))
    go = lambda x: as_(taste, UID, "select taste_activate(%s)", json.dumps(x))[0][0]
    assert go({"model_id": good}) == {"active": good, "before": None}
    third = model(taste, p, 3)
    assert go({"model_id": third}) == {"active": third, "before": good}
    assert as_(taste, UID, "select model_id, status, previous_id from taste_models order by 1") == [(good, "retired", None), (bad, "candidate", None), (third, "active", good)]
    assert go({"model_id": good})["active"] == good                                                             # back to the version before
    assert go({"kind": "build"}) == {"active": None, "before": good}                                            # or none at all
    with pytest.raises(errors.RaiseException):
        as_(taste, UID, "update taste_models set metrics = '{\"passed\": true}' where model_id = %s", bad)
    with pytest.raises(errors.RaiseException):
        as_(taste, UID, "update taste_models set weights = '{}' where model_id = %s", good)


def test_reset_needs_a_clear_yes_and_leaves_ideas_and_tests(taste):
    p = profile(taste)
    model(taste, p); as_(taste, UID, EVENT, "a|b", "prefer_a", "{}")
    c = as_(taste, UID, "insert into lab_concepts (title, design) values ('Beacon', '{}') returning concept_id")[0][0]
    as_(taste, UID, "insert into lab_experiments (concept_id, name) values (%s, 'First')", c)
    for bad in ({}, {"confirm": "yes"}, {"confirm": True}):
        with pytest.raises(errors.InvalidParameterValue):
            as_(taste, UID, "select taste_reset(%s)", json.dumps(bad))
    assert as_(taste, UID, "select taste_reset('{\"confirm\": \"RESET\"}')")[0][0] == {"models": 1, "answers": 0}
    assert as_(taste, UID, "select action from preference_events order by event_id") == [("prefer_a",), ("reset",)]
    assert as_(taste, UID, "select taste_reset('{\"confirm\": \"RESET\", \"erase\": true}')")[0][0] == {"models": 0, "answers": 2}
    assert as_(taste, UID, "select action from preference_events") == [("reset",)]
    assert as_(taste, UID, "select count(*) from lab_concepts")[0][0] == 1 and as_(taste, UID, "select count(*) from lab_experiments")[0][0] == 1


def test_a_reset_touches_one_profile(taste):
    a = profile(taste); as_(taste, UID, EVENT, "a|b", "prefer_a", "{}"); model(taste, a)
    b = profile(taste, "Studio"); as_(taste, UID, EVENT, "c|d", "prefer_a", "{}"); model(taste, b)
    as_(taste, UID, "select taste_reset('{\"confirm\": \"RESET\", \"erase\": true}')")
    assert as_(taste, UID, "select profile_id from taste_models") == [(a,)]
    assert as_(taste, UID, "select ref from preference_events where kind = 'pair'") == [("a|b",)]


def test_a_cancelled_prototype_is_kept_and_logged(taste):
    profile(taste)
    c = as_(taste, UID, "insert into lab_concepts (title, design) values ('Beacon', '{}') returning concept_id")[0][0]
    e = as_(taste, UID, "insert into lab_experiments (concept_id, concept_version, name) values (%s, 1, 'First') returning experiment_id", c)[0][0]
    as_(taste, UID, "update lab_experiments set decision = 'cancel', results = '{\"build\": {\"actual_days\": 4}}' where experiment_id = %s", e)
    as_(taste, UID, "update lab_experiments set interpretation = 'x' where experiment_id = %s", e)
    assert as_(taste, UID, "select ref, action, concept_version from preference_events where kind = 'prototype'") == [(str(e), "decided_cancel", 1)]


def test_similarity_answers_unknown_instead_of_zero(taste):
    ask = lambda p: as_(taste, UID, "select taste_similar(%s::jsonb)", json.dumps(p))[0][0]
    assert ask({"games": [[], [999999]]}) == [None, None] and ask({"games": []}) == []
    for bad in ({}, {"games": [[1]] * 5}, {"games": [list(range(41))]}, {"games": [1]}):
        with pytest.raises(errors.InvalidParameterValue):
            ask(bad)


def test_manual_labels_say_what_they_are_for(d):
    a, b, c = (d.app("apple_app_store", f"lb{i}", f"Label {i}", "Dev") for i in range(3))
    d.db.execute("insert into review_queue (app_id, day, purpose, position, reason) values (%s, current_date, 'random', 1, 'r'), (%s, current_date, 'active', 2, 'r')", [a, b])
    key = "merge"
    d.db.execute("insert into intel_taxonomy (attr_key, dimension, label) values ('merge', 'mechanic', 'Merge') on conflict do nothing")
    for app in (a, b, c):
        d.db.execute("insert into intel_reviews (app_id, attr_key, decision, role, reviewed_by) values (%s, %s, 'approve', 'main', %s)", [app, key, UID])
    assert d.db.execute("select purpose, role from intel_reviews where app_id = any (%s) order by review_id", [[a, b, c]]).fetchall() == [("validation", "main"), ("active_learning", "main"), ("training", "main")]
    d.db.execute("delete from intel_reviews where app_id = any (%s)", [[a, b, c]]); d.db.execute("delete from review_queue where app_id = any (%s)", [[a, b]])
    assert "nullif(d->>'role'" in d.db.execute("select pg_get_functiondef('intel_review(jsonb)'::regprocedure)").fetchone()[0]


def test_no_analysis_reads_personal_taste(taste):
    readers = {r[0] for r in taste.execute("""select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prosrc ~ '(taste_models|preference_events)'""").fetchall()}
    assert readers == {"taste_activate", "taste_reset", "preference_copy", "lab_profile_log", "lab_concept_change", "lab_experiment_change", "research_item_log"}
    assert taste.execute("select viewname from pg_views where schemaname = 'public' and definition ~ '(taste_models|preference_events)'").fetchall() == []
