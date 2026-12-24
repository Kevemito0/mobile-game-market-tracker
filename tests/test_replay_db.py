"""Phase 3C.9C database rules (migration 0037): a recorded day as it was, and the comparison of a few descriptions."""
import json

import pytest
from psycopg import errors

from tests.test_dataset_db import OTHER, UID, d  # noqa: F401  (fixture)
from tests.test_intel_db import STRANGER
from tests.test_mechanics_db import intel, mech  # noqa: F401  (fixtures)
from tests.test_views_db import as_


@pytest.fixture
def days(d):
    chart, other = (r[0] for r in d.db.execute("select chart_id from charts where is_ranking and store_id = 'apple_app_store' order by 1 limit 2").fetchall())
    a, b = d.app("apple_app_store", "1", "Merge Garden", "Dev A"), d.app("apple_app_store", "2", "Bus Jam", "Dev B")
    d.names()
    put = lambda day, c, apps: d.db.execute("insert into trend_chart_days (day, chart_id, snapshot_id, collected_at, app_ids) values (%s, %s, 1, %s::date + time '10:16', %s)", [day, c, day, apps])
    put("2026-12-20", chart, [a]); put("2026-12-22", chart, [b, a]); put("2026-12-22", other, [b])
    return d, chart, other, a, b


def test_only_recorded_days_are_replayed(days):
    d, chart, other, a, b = days
    r = d.user("replay_chart", {"chart_id": chart})
    assert [(x[0], x[2]) for x in r["days"]] == [("2026-12-20", [a]), ("2026-12-22", [b, a])]      # the 21st is missing and stays missing
    assert d.user("replay_chart", {"chart_id": "no-such-list"})["days"] == []
    r = d.user("replay_day", {"day": "2026-12-22"})
    assert set(r["lists"]) == {chart, other} and r["days"] == [["2026-12-20", 1], ["2026-12-22", 2]]
    assert d.user("replay_day", {"day": "2026-12-21"})["lists"] == {}


def test_a_day_shows_only_what_was_known_on_it(days):
    d, chart, _, a, _ = days
    g = d.one("select concept_id from mech_concept_map where app_id = %s", a)
    d.db.execute("truncate trait_versions")
    d.db.execute("insert into trait_versions (concept_id, known_from, known_to, genre, confirmed, supported) values (%s, '2026-12-21', '2026-12-23', null, '{}', '{7}'), (%s, '2026-12-23', null, null, '{7}', '{7}')", [g, g])
    assert d.user("replay_day", {"day": "2026-12-20"})["known"] == []
    assert d.user("replay_day", {"day": "2026-12-22"})["known"] == [[g, None, [], [7]]]            # confirmed one day later: not shown yet
    v = d.user("replay_chart", {"chart_id": chart})
    assert v["traits_since"] == "2026-12-21" and [x[1:3] for x in v["versions"]] == [["2026-12-21", "2026-12-23"], ["2026-12-23", None]]


def test_similarity_is_limited_and_never_invented(days):
    d, _, _, a, b = days
    ask = lambda ids: as_(d.db, UID, "select * from similarity_matrix(%s::jsonb)", json.dumps({"apps": ids}))
    assert ask([a, b]) == []                                                                       # no description, so no number
    for bad in ([], list(range(1, 14))):
        with pytest.raises(errors.RaiseException):
            ask(bad)


def test_only_dashboard_users_may_ask(days):
    d = days[0]
    for f in ("replay_chart", "replay_day", "similarity_matrix"):
        with pytest.raises(errors.InsufficientPrivilege):
            as_(d.db, STRANGER, f"select * from {f}('{{\"apps\": [1]}}')")
