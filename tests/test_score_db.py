"""Phase 3C.4 opportunity scores on a database (migration 0025)."""
import datetime as dt
import json

import pytest
from psycopg import errors

from tracker.intel import gaps, mechanics, score
from tests.test_gaps_db import TODAY, gap  # noqa: F401  (fixture)
from tests.test_genre_lists import LISTS, put
from tests.test_intel_db import OWNER, STRANGER, VIEWER, as_user, intel, reset  # noqa: F401  (fixture)

W = {"demand": 25, "competition": 20, "momentum": 15, "needs": 15, "comparable": 10, "novelty": 10, "feasibility": 5}
TABLES = ("score_configs", "score_runs", "score_runs_valid", "opportunities", "opportunities_latest", "opportunity_history", "opportunity_snapshots",
          "opportunity_watch", "opportunity_notes", "opportunity_feedback", "genre_list_rotation")


def clear(db):
    db.execute("truncate score_runs, opportunities, opportunity_days, opportunity_ids, opportunity_history, opportunity_watch, opportunity_notes, opportunity_feedback cascade")
    db.execute("truncate genre_list_snapshots cascade")
    db.execute("delete from score_configs where version > 1")


@pytest.fixture
def scored(gap):  # noqa: F811
    clear(gap["db"])
    mechanics.run(gap["store"])
    gaps.run(gap["store"], today=TODAY)
    yield gap
    reset(gap["db"])
    clear(gap["db"])


def rows(db, cols="opp_key, contribution, coverage, provisional, status"):
    return db.execute(f"select {cols} from opportunities_latest order by opp_key").fetchall()


def test_job_publishes_reproducible_checked_results(scored):
    db = scored["db"]
    a = score.run(scored["store"])
    first = rows(db)
    b = score.run(scored["store"])
    assert first and rows(db) == first and a["input_version"] == b["input_version"] and a["run_id"] != b["run_id"]
    assert not {k: v for k, v in b["integrity"].items() if k != "opportunities" and v}
    # Google Play only, no charts, no reviews: these stay unavailable and nothing is recommended
    assert db.execute("select count(*) from opportunities_latest where demand is not null or momentum is not null or needs is not null").fetchone()[0] == 0
    assert {r[4] for r in first} == {"insufficient_data"}
    assert db.execute("select count(*) from opportunities_latest where position is not null").fetchone()[0] == 0
    assert db.execute("select count(*), count(distinct opp_key) from opportunities_latest").fetchone()[0] == len(first) == len({r[0] for r in first})
    h = db.execute("select pipeline_health('{}')").fetchone()[0]
    assert next(x for x in h["steps"] if x["step"] == "opportunity scores")["ok"] is True


def test_scores_cannot_be_computed_for_another_day(scored):
    with pytest.raises(ValueError, match="current day"):
        score.run(scored["store"], today=dt.date(2020, 1, 1))


# --- storage ----------------------------------------------------------------------------------------

def opp(key="all|trait|x", scope="all", s=None, **kw):
    s = {"demand": 70, "competition": 60, "comparable": 50, "feasibility": 80, **(s or {})}
    return {"opp_key": key, "scope": scope, "name": key, "opp_type": "trait", "items": [key.split("|")[-1]], "genres": [], "traits": [], "n_games": 20,
            **{k: s.get(k) for k in W}, **score.combine(s, W), "band": "60-80", "position": 1, "status": "early_signal", "confidence": "low", "quality": {},
            "sections": ["ranked"], "genre_list_extra": 0, "provisional_comparison": False, "group_key": key, "group_size": 1, "is_primary": True,
            "comparables": [], "detail": {}, **kw}


def save(rpc, *rs, algorithm="score1", config=1, chart=False):
    rid = rpc("score_store", {"algorithm_version": algorithm, "config_version": config, "input_version": "i1", "sources": {}, "rows": list(rs)})["run_id"]
    return rpc("score_store", {"run_id": rid, "stats": {}})


@pytest.fixture
def plain(db, pg_rpc):
    clear(db)
    yield db, pg_rpc
    reset(db)
    clear(db)


def test_history_survives_new_algorithms_and_configurations(plain):
    db, rpc = plain
    assert save(rpc, opp())["published"]
    save(rpc, opp(s={"demand": 72}))                                              # same day and versions: replaced, not doubled
    save(rpc, opp(s={"demand": 40}), algorithm="score2")
    db.execute("insert into score_configs (note, weights, params) select 'x', weights, params from score_configs where version = 1")
    v = db.execute("select max(version) from score_configs").fetchone()[0]
    save(rpc, opp(s={"demand": 10}), config=v)
    got = db.execute("select algorithm_version, config_version = 1, demand, missing, input_version from opportunity_snapshots order by run_id").fetchall()
    assert [(g[0], g[1], g[2]) for g in got] == [("score1", True, 72), ("score2", True, 40), ("score1", False, 10)]
    assert set(got[0][3]) == {"momentum", "needs", "novelty"} and got[0][4] == "i1"
    assert db.execute("select count(distinct run_id) from opportunities").fetchone()[0] == 2          # detail of the last runs only


def test_snapshots_are_frozen(plain):
    db, rpc = plain
    rid = save(rpc, opp())["run_id"]
    for sql in ("update opportunity_days set demand = 99", "delete from opportunity_days"):            # not even on the same day
        with pytest.raises(errors.CheckViolation):
            with db.transaction():
                db.execute(sql)
    db.execute("update score_runs set calc_date = calc_date - 1")
    with pytest.raises(errors.CheckViolation):
        with db.transaction():
            db.execute("insert into opportunity_days (opp_id, run_id, contribution, coverage, n_games, status, confidence, is_primary) "
                       "select opp_id + 1000, run_id, 1, 1, 1, 0, 0, true from opportunity_days")
    save(rpc, opp())
    assert db.execute("select count(*), count(distinct calc_date) from opportunity_snapshots").fetchone() == (2, 2) and rid


def test_snapshots_of_the_first_day_stay_as_they_were(plain):
    """opportunity_history (without the opportunities that had too little data) is kept, shown, and not filled up."""
    db, rpc = plain
    rid = save(rpc, opp())["run_id"]
    db.execute("alter table opportunity_days disable trigger snapshot_guard")
    db.execute("delete from opportunity_days")
    db.execute("alter table opportunity_days enable trigger snapshot_guard")
    db.execute("insert into opportunity_history (calc_date, algorithm_version, config_version, opp_key, run_id, demand, contribution, coverage, status, confidence, n_games) "
               "select calc_date, 'score1', 1, 'all|trait|x', run_id, 70, 17.5, 25, 'early_signal', 'low', 20 from score_runs where run_id = %s", [rid])
    one = db.execute("select demand, eligible, exclusion_reasons, b_top from opportunity_snapshots").fetchall()
    assert one == [(70, None, None, None)]                                          # unknown stays unknown
    save(rpc, opp(s={"demand": 80}))                                                  # a later run of that day speaks for the day
    assert db.execute("select demand from opportunity_snapshots").fetchall() == [(80,)]
    assert db.execute("select demand from opportunity_history").fetchall() == [(70,)]


def test_every_opportunity_gets_a_snapshot_with_its_reasons(plain):
    db, rpc = plain
    save(rpc, opp(), opp("all|trait|few", s={"demand": None, "competition": None}, n_games=2, status="insufficient_data", confidence="none", position=None, band=None),
         opp("all|trait|twin", is_primary=False, group_key="all|trait|x", position=None),
         opp("store:google_play|trait|g", scope="store:google_play", s={"demand": None}, status="insufficient_data", position=None, band=None))
    got = {r[0]: r[1:] for r in db.execute("select opp_key, eligible, exclusion_reasons, status, confidence, provisional, contribution from opportunity_snapshots").fetchall()}
    assert len(got) == 4 and got["all|trait|x"][:3] == (True, [], "early_signal")
    assert got["all|trait|few"][:4] == (False, ["few_games", "no_demand_measured", "low_evidence_coverage"], "insufficient_data", "none")
    assert got["all|trait|twin"][1] == ["duplicate_of_larger_idea"] and "store_without_ranking" in got["store:google_play|trait|g"][1]
    o = db.execute("select provisional, contribution from opportunities_latest where opp_key = 'all|trait|x'").fetchone()
    assert (float(got["all|trait|x"][4]), round(got["all|trait|x"][5], 2)) == (float(o[0]), float(o[1]))


@pytest.mark.parametrize("bad, check", [
    ({"contribution": 90}, "contribution_not_the_weighted_sum"), ({"coverage": 100}, "coverage_not_the_available_weight"),
    ({"missing": []}, "missing_list_wrong"), ({"full_high": 100}, "range_wrong"), ({"n_games": 3}, "score_from_too_few_games"),
    ({"is_primary": False}, "group_without_one_primary")])
def test_a_run_that_breaks_a_rule_is_not_shown(plain, bad, check):
    db, rpc = plain
    good = save(rpc, opp())["run_id"]
    r = save(rpc, opp(**bad))
    assert r["published"] is False and r["integrity"][check] == 1
    assert db.execute("select max(run_id) from score_runs_valid").fetchone()[0] == good
    assert db.execute("select count(*) from opportunity_days").fetchone()[0] == 1


def test_invented_momentum_needs_and_foreign_demand_are_refused(plain):
    db, rpc = plain
    db.execute("truncate app_reviews cascade")
    r = save(rpc, opp("all|trait|m", s={"momentum": 60}), opp("all|trait|n", s={"needs": 60}), opp("store:nochart|trait|d", scope="store:nochart"))
    assert r["published"] is False
    assert (r["integrity"]["momentum_without_history"], r["integrity"]["needs_without_reviews"], r["integrity"]["demand_without_ranking_source"]) == (1, 1, 1)
    for row in (opp("store:google_play|trait|g", scope="store:google_play"), opp("all|trait|p", status="prototype_candidate")):
        with pytest.raises(errors.CheckViolation):                                  # not even storable
            with db.transaction():
                save(rpc, row)


# --- configuration ----------------------------------------------------------------------------------

def test_configuration_is_versioned(scored):
    db, rpc = scored["db"], lambda p: db.execute("select score_config_add(%s::jsonb)", [json.dumps(p)]).fetchone()[0]
    as_user(db, OWNER)
    v = rpc({"weights": {**W, "demand": 30, "competition": 15}, "note": "more demand"})
    for w in ({**W, "demand": 26}, {"demand": 100}, {**W, "demand": 45, "needs": -5}, {**W, "demand": "25"}, {**W, "luck": 0}):
        with pytest.raises(errors.InvalidParameterValue):
            with db.transaction():
                rpc({"weights": w})
    as_user(db, VIEWER)
    with pytest.raises(errors.InsufficientPrivilege):
        with db.transaction():
            rpc({"weights": W})
    reset(db)
    assert v > 1 and db.execute("select weights from score_configs where version = 1").fetchone()[0] == W        # the old version stays
    s = score.run(scored["store"])
    assert s["config_version"] == v and not {k: x for k, x in s["integrity"].items() if k != "opportunities" and x}


# --- chart history and genre lists --------------------------------------------------------------------

@pytest.fixture
def charts(plain):
    """Four App Store charts: days 1-4 complete, day 5 only one of them."""
    db, rpc = plain
    db.execute("truncate chart_snapshots cascade")
    run = rpc("start_collection_run", {"trigger": "manual"})
    db.execute("insert into apps (store_id, store_app_id) select 'apple_app_store', 's' || i from generate_series(1, 100) i on conflict do nothing")
    ids = [r[0] for r in db.execute("select app_id from apps where store_app_id ~ '^s[0-9]+$' and store_id = 'apple_app_store' order by app_id limit 100")]
    ch = [r[0] for r in db.execute("select chart_id from charts where store_id = 'apple_app_store' and is_ranking and active order by chart_id limit 4")]
    today = dt.datetime.now(dt.timezone.utc).date()
    for k in range(1, 6):
        for c in ch if k < 5 else ch[:1]:
            sid = db.execute("insert into chart_snapshots (run_id, chart_id, collected_at, status, entry_count) values (%s, %s, %s, 'ok', 100) returning snapshot_id",
                             [run, c, dt.datetime.combine(today - dt.timedelta(days=5 - k), dt.time(0, 0), dt.timezone.utc)]).fetchone()[0]
            db.cursor().executemany("insert into chart_entries (snapshot_id, rank, app_id) values (%s, %s, %s)", [(sid, i, a) for i, a in enumerate(ids, 1)])
    rpc("mech_refresh", {})
    yield {"db": db, "rpc": rpc, "ids": ids, "today": today, "run": run}
    db.execute("truncate chart_snapshots cascade")


def series(db, **p):
    r = db.execute("select concept_id, days from score_series(%s::jsonb)", [json.dumps(p)]).fetchall()
    return {c: d for c, d in r}


def test_series_uses_complete_days_of_a_fixed_panel(charts):
    db, today = charts["db"], charts["today"]
    s = series(db)
    assert len(s) == 100
    day = lambda k: str(today - dt.timedelta(days=5 - k))  # noqa: E731
    assert all(d == {day(k): 4 for k in range(1, 5)} for d in s.values())            # the partial day is not a drop


def test_series_reads_nothing_after_the_given_day(charts):
    db, today = charts["db"], charts["today"]
    cut = today - dt.timedelta(days=3)
    before = series(db, as_of=str(cut))
    assert before and max(k for d in before.values() for k in d) == str(cut)
    db.execute("delete from chart_entries e using chart_snapshots s where s.snapshot_id = e.snapshot_id and s.collected_at::date > %s", [cut])
    assert series(db, as_of=str(cut)) == before                                       # later data changes nothing


def test_genre_list_games_are_kept_apart(charts):
    db, rpc = charts["db"], charts["rpc"]
    now = dt.datetime.now(dt.timezone.utc)
    put(rpc, charts["run"], LISTS[0]["list_id"], ["g1", "g2", "s1"], now)
    db.execute("update apps set first_seen_at = %s where store_app_id in ('g1', 'g2')", [now])
    rpc("mech_refresh", {})
    c = rpc("score_cohort", {})
    new = {r[0] for r in db.execute("select app_id from apps where store_app_id in ('g1', 'g2')")}
    got = {a for cid in c["genre_only"] for a in db.execute("select app_ids from mech_concepts where concept_id = %s", [cid]).fetchone()[0]}
    assert got == new and (c["genres"], c["genres_read"], c["rotations"]) == (16, 1, 0)         # s1 was on a chart before
    assert not new & set(series(db))                                                  # genre lists are never chart history
    # a second reading of one list does not complete a rotation of all lists
    db.execute("update genre_list_snapshots set collected_at = collected_at - interval '2 days'")
    put(rpc, charts["run"], LISTS[0]["list_id"], ["g1"], now)
    assert rpc("score_cohort", {})["rotations"] == 0
    r = db.execute("select readings, new_games, first_collected < last_collected from genre_list_rotation where list_id = %s", [LISTS[0]["list_id"]]).fetchone()
    assert r == (2, 2, True)
    for (lst,) in db.execute("select list_id from genre_list_rotation where readings = 0").fetchall():
        put(rpc, charts["run"], lst, ["g1"], now)
    assert rpc("score_cohort", {})["rotations"] == 1


# --- access -----------------------------------------------------------------------------------------

@pytest.mark.parametrize("rel", TABLES)
def test_closed_to_visitors(db, rel):
    with pytest.raises(errors.InsufficientPrivilege):
        with db.transaction():
            db.execute("set local role anon")
            db.execute(f"select * from {rel}")


def test_signed_in_users_read_results_and_never_write_them(scored):
    db = scored["db"]
    score.run(scored["store"])
    as_user(db, VIEWER)
    assert db.execute("select count(*) from opportunities_latest").fetchone()[0] > 0
    for sql in ("delete from opportunities", "update score_configs set note = 'x'", "insert into opportunity_history select * from opportunity_history",
                "select score_store('{}')", "select score_context('{}')", "select * from score_series('{}')"):
        with pytest.raises(errors.InsufficientPrivilege):
            with db.transaction():
                db.execute(sql)
    as_user(db, STRANGER)                                                             # signed in, not on the list
    for rel in TABLES:
        assert db.execute(f"select count(*) from {rel}").fetchone()[0] == 0, rel
    with pytest.raises(errors.InsufficientPrivilege):
        with db.transaction():
            db.execute("insert into opportunity_watch (opp_key) values ('all|trait|x')")


def test_personal_rows_belong_to_one_user(scored):
    db = scored["db"]
    score.run(scored["store"])
    key = rows(db)[0][0]
    as_user(db, OWNER)
    db.execute("insert into opportunity_watch (opp_key) values (%s)", [key])
    db.execute("insert into opportunity_notes (opp_key, note) values (%s, 'mine')", [key])
    db.execute("insert into opportunity_feedback (opp_key, kind) values (%s, 'interested')", [key])
    db.execute("insert into opportunity_feedback (opp_key, kind) values (%s, 'too_expensive')", [key])
    got = db.execute("select kind, context->>'algorithm', context ? 'coverage' from opportunity_feedback order by event_id").fetchall()
    assert got == [("interested", score.ALGORITHM, True), ("too_expensive", score.ALGORITHM, True)]
    with pytest.raises(errors.InsufficientPrivilege):                                   # events are append-only
        with db.transaction():
            db.execute("update opportunity_feedback set kind = 'interested'")
    with pytest.raises(errors.CheckViolation):
        with db.transaction():
            db.execute("insert into opportunity_feedback (opp_key, kind) values (%s, 'love it')", [key])
    as_user(db, VIEWER)
    for t in ("opportunity_watch", "opportunity_notes", "opportunity_feedback"):
        assert db.execute(f"select count(*) from {t}").fetchone()[0] == 0
    with pytest.raises(errors.InsufficientPrivilege):
        with db.transaction():
            db.execute("insert into opportunity_watch (user_id, opp_key) values (%s, 'all|trait|x')", [OWNER])


def test_feedback_never_changes_a_score(scored):
    db = scored["db"]
    a = score.run(scored["store"])
    before = rows(db)
    as_user(db, OWNER)
    for r in before[:5]:
        db.execute("insert into opportunity_feedback (opp_key, kind) values (%s, 'interested')", [r[0]])
    reset(db)
    assert score.run(scored["store"])["input_version"] == a["input_version"] and rows(db) == before


def test_rating_growth_compares_a_game_with_itself_a_week_apart(charts):
    db, today, (a, b, c) = charts["db"], charts["today"], charts["ids"][:3]
    db.execute("delete from app_metrics where app_id = any(%s)", [[a, b, c]])
    db.execute("alter table app_metrics disable trigger user")
    src = db.execute("select source_id from sources limit 1").fetchone()[0]
    put_ = lambda app, ago, n: db.execute("insert into app_metrics (app_id, source_id, country, collected_at, rating_count) values (%s, %s, 'us', %s, %s)",  # noqa: E731
                                          [app, src, dt.datetime.combine(today - dt.timedelta(days=ago), dt.time(1), dt.timezone.utc), n])
    put_(a, 10, 1000); put_(a, 0, 2000)                      # noqa: E702  doubled in ten days
    put_(b, 3, 1000); put_(b, 0, 2000)                       # noqa: E702  too short
    put_(c, 0, 5000)                                         # read once
    got = {r[0]: r[1] for r in db.execute("select concept_id, growth from score_rating_growth('{}')").fetchall()}
    cid = {x: db.execute("select concept_id from mech_concept_map where app_id = %s", [x]).fetchone()[0] for x in (a, b, c)}
    assert got[cid[a]]["apple_app_store"] == pytest.approx(0.0693, abs=1e-4) and cid[b] not in got and cid[c] not in got
    old = db.execute("select count(*) from score_rating_growth(%s::jsonb)", [json.dumps({"as_of": str(today - dt.timedelta(days=1))})]).fetchone()[0]
    assert old == len(got) - 1                               # the later reading is not known yet on that day
    db.execute("delete from app_metrics where app_id = any(%s)", [[a, b, c]])
    db.execute("alter table app_metrics enable trigger user")
