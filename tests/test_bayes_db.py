"""Phase 3C.5 on a database (migration 0026): publishing, training data, review gate, access."""
import datetime as dt
import json

import pytest
from psycopg import errors

from tests.test_gaps_db import gap  # noqa: F401  (fixture)
from tests.test_intel_db import STRANGER, VIEWER, as_user, intel, reset  # noqa: F401  (fixture)
from tests.test_score_db import clear, opp, plain, rows, scored  # noqa: F401  (fixtures)
from tracker import reviews
from tracker.intel import bayes, score

READ = ("bayes_configs", "opportunity_bayes", "opportunity_bayes_latest", "opportunity_ids", "opportunity_days", "training_fields", "training_labels", "training_games",
        "training_horizons", "training_outcomes", "training_readiness", "opportunity_outcomes", "review_sources", "review_labels")
SERVICE = ("bayes_context", "bayes_integrity", "training_step", "score_store", "ingest_reviews")


def est(k=6, n=10.0, **kw):
    e = bayes.posterior("binary", k / n, n, 0.4, 20.0, 0, 0.4, 100, 100, bayes.DEFAULTS)
    return {**e, "games": 10, "parent_from": "x", "strength_from": "fallback", "shift": 0, **kw}


def publish(rpc, opps, recs):
    rid = rpc("score_store", {"algorithm_version": "score1", "config_version": 1, "input_version": "i", "sources": {}, "rows": opps, "bayes_version": "bayes1", "bayes_config": 1})["run_id"]
    rpc("score_store", {"run_id": rid, "bayes": recs})
    return rpc("score_store", {"run_id": rid, "stats": {}})


def b(key="all|trait|x", e=None, **kw):
    return {"opp_key": key, "estimates": {"top": e or est()}, "unavailable": {}, "games": [], "careful_position": None, "explore_position": None, "moves": [], "research": None, **kw}


def test_job_publishes_estimates_and_leaves_the_scores_alone(scored):
    db = scored["db"]
    s = score.run(scored["store"])
    first = rows(db)
    n = db.execute("select count(*) from opportunities_latest").fetchone()[0]
    assert db.execute("select count(*) from opportunity_bayes_latest").fetchone()[0] == n == s["opportunities"]
    assert db.execute("select count(*) from opportunity_snapshots").fetchone()[0] == n                  # every one, also without enough data
    r = db.execute("select bayes_version, bayes_config, data_until is not null, classification_version from score_runs_valid").fetchone()
    assert r[0] == bayes.MODEL and r[1] == 1 and "mech" in (r[3] or "")
    assert "top" not in {k for (x,) in db.execute("select estimates from opportunity_bayes_latest").fetchall() for k in x}                     # Google Play only
    before = db.execute("select opp_key, estimates from opportunity_bayes_latest order by 1").fetchall()
    score.run(scored["store"])
    assert rows(db) == first and db.execute("select opp_key, estimates from opportunity_bayes_latest order by 1").fetchall() == before


@pytest.mark.parametrize("change, check", [
    ({"mean": 0.9}, "posterior_not_from_prior_and_data"), ({"lo90": 0.7}, "interval_out_of_order"), ({"games": 3}, "effective_n_above_games"), ({"own": 0.9}, "own_share_wrong")])
def test_a_wrong_estimate_stops_the_run(plain, change, check):
    db, rpc = plain
    r = publish(rpc, [opp()], [b(e=est(**change))])
    assert r["published"] is False and r["integrity"][check] == 1 and db.execute("select count(*) from opportunity_days").fetchone()[0] == 0


def test_missing_rows_foreign_evidence_and_early_history_stop_the_run(plain):
    db, rpc = plain
    assert publish(rpc, [opp(), opp("all|trait|y")], [b()])["integrity"]["opportunity_without_estimate_row"] == 1
    g = opp("store:google_play|trait|g", scope="store:google_play", s={"demand": None}, status="insufficient_data", position=None, band=None)
    assert publish(rpc, [g], [b(g["opp_key"])])["integrity"]["chart_estimate_without_ranking_source"] == 1
    assert publish(rpc, [opp()], [b(estimates={"kept": est()})])["integrity"]["kept_without_history"] == 1
    assert publish(rpc, [g], [b(g["opp_key"], estimates={}, careful_position=1)])["integrity"]["careful_rank_without_status"] == 1


def test_snapshot_keeps_prior_and_posterior_parameters(plain):
    db, rpc = plain
    e = est()
    assert publish(rpc, [opp()], [b(e=e)])["published"]
    top = db.execute("select b_top from opportunity_snapshots").fetchone()[0]
    assert top == pytest.approx([e[k] for k in ("games", "n", "raw", "parent", "base", "base_n", "strength", "lo90", "hi90")], abs=1e-3)
    games, n, raw, m, _, _, K, lo, hi = top
    assert bayes.beta_interval(*bayes.beta_posterior(raw * n, n, m, K), 0.90) == pytest.approx((lo, hi), abs=2e-4)


# --- training data -----------------------------------------------------------------------------------

@pytest.fixture
def history(plain):
    """Three charts read daily for the last 9 days. s1 stays first, s2 climbs, s3 falls, s4 leaves, s60 enters the top 25."""
    db, rpc = plain
    db.execute("truncate chart_snapshots, app_metrics, training_horizons, training_games, training_outcomes cascade")
    db.execute("alter table app_metrics disable trigger user")
    run = rpc("start_collection_run", {"trigger": "manual"})
    db.execute("insert into apps (store_id, store_app_id) select 'apple_app_store', 's' || i from generate_series(1, 100) i on conflict do nothing")
    ids = {int(n[1:]): a for a, n in db.execute("select app_id, store_app_id from apps where store_app_id ~ '^s[0-9]+$' and store_id = 'apple_app_store'").fetchall()}
    was = [r[0] for r in db.execute("select chart_id from charts where active").fetchall()]
    db.execute("update charts set active = chart_id in (select chart_id from charts where store_id = 'apple_app_store' and is_ranking order by chart_id limit 3)")
    ch = [r[0] for r in db.execute("select chart_id from charts where active order by 1")]
    today = dt.datetime.now(dt.timezone.utc).date()

    def day(ago, order, only=None):
        for c in ch[:only]:
            t = dt.datetime.combine(today - dt.timedelta(days=ago), dt.time(0, 0), dt.timezone.utc)
            sid = db.execute("insert into chart_snapshots (run_id, chart_id, collected_at, status, entry_count) values (%s, %s, %s, 'ok', 100) returning snapshot_id", [run, c, t]).fetchone()[0]
            db.cursor().executemany("insert into chart_entries (snapshot_id, rank, app_id) values (%s, %s, %s)", [(sid, i, ids[g]) for i, g in enumerate(order, 1) if g in ids])

    def rating(g, ago, n):
        src = db.execute("select source_id from sources limit 1").fetchone()[0]
        db.execute("insert into app_metrics (app_id, source_id, country, collected_at, rating_count) values (%s, %s, 'us', %s, %s)",
                   [ids[g], src, dt.datetime.combine(today - dt.timedelta(days=ago), dt.time(0), dt.timezone.utc), n])
    yield {"db": db, "rpc": rpc, "ids": ids, "today": today, "day": day, "rating": rating}
    db.execute("truncate chart_snapshots, app_metrics, training_horizons, training_games, training_outcomes cascade")
    db.execute("alter table app_metrics enable trigger user")
    db.execute("update charts set active = chart_id = any(%s)", [was])


START = list(range(1, 100))


def later(moved):
    o = [g for g in START if g not in moved]
    for g, pos in sorted(((g, p) for g, p in moved.items() if p), key=lambda x: x[1]):
        o.insert(pos - 1, g)
    return o


def observe(h, ago):
    """What the job did `ago` days ago: written with today's date, then moved back."""
    db = h["db"]
    r = h["rpc"]("training_step", {})
    assert r["observed_games"] > 0
    db.execute("alter table training_outcomes disable trigger all"); db.execute("alter table training_horizons disable trigger all"); db.execute("alter table training_games disable trigger all")  # noqa: E702
    db.execute("update training_horizons set obs_date = obs_date - %s", [ago])
    db.execute("update training_games set obs_date = obs_date - %s, chart_day = chart_day - %s", [ago, ago])
    db.execute("update chart_snapshots set collected_at = collected_at - make_interval(days => %s)", [ago])
    db.execute("update app_metrics set collected_at = collected_at - make_interval(days => %s)", [ago])
    db.execute("alter table training_outcomes enable trigger all"); db.execute("alter table training_horizons enable trigger all"); db.execute("alter table training_games enable trigger all")  # noqa: E702


def outcome(h, g, *cols):
    return h["db"].execute(f"select {', '.join(cols)} from training_outcomes where app_id = %s and horizon = 7", [h["ids"][g]]).fetchone()


def test_features_are_written_once_a_week_with_their_gaps(history):
    h = history
    h["day"](0, START)
    h["rating"](1, 0, 100)
    assert h["rpc"]("training_step", {})["waiting"] == 5
    assert h["rpc"]("training_step", {})["observed_games"] == 0                                    # same week
    r = h["db"].execute("select charts_on, best_rank, rating_count, missing, chart_day <= obs_date from training_games where app_id = %s", [h["ids"][1]]).fetchone()
    assert r[:3] == (3, 1, 100) and {"genre", "developer", "release"} <= set(r[3]) and "rating" not in r[3] and r[4]
    r = h["db"].execute("select charts_on, best_rank, rating_count from training_games where app_id = %s", [h["ids"][100]]).fetchone()
    assert r == (0, None, None)                                                                   # on no chart: unknown position, not a bad one


def test_labels_appear_only_when_their_day_has_come(history):
    h = history
    h["day"](0, START)
    observe(h, 6)
    for a in range(5, -1, -1):
        h["day"](a, START)
    r = h["rpc"]("training_step", {})
    assert r["labelled_horizons"] == 0 and h["db"].execute("select count(*) from training_outcomes").fetchone()[0] == 0


def test_labels_say_what_was_seen_and_nothing_more(history):
    h = history
    h["day"](0, START)
    for g in (1, 2):
        h["rating"](g, 0, 1000)
    observe(h, 7)
    end = later({40: 20, 10: 60, 4: None, 60: 24})
    for a in range(6, -1, -1):
        h["day"](a, end)
    h["rating"](1, 0, 1100)
    assert h["rpc"]("training_step", {})["labelled_horizons"] == 1
    cols = ("entered_top25", "kept_presence", "improved_rank", "declined")
    assert outcome(h, 40, *cols) == (True, True, True, False)
    assert outcome(h, 10, *cols) == (None, True, False, True)                                    # was in the top 25 already
    assert outcome(h, 60, "entered_top25") == (True,) and outcome(h, 90, "entered_top25") == (False,)
    gone = outcome(h, 4, "kept_presence", "improved_rank", "declined", "censored")
    assert gone[:3] == (False, None, None) and "left_charts" in gone[3]                            # leaving our charts is not a decline or a failure
    assert outcome(h, 1, "ratings_grew") == (True,)
    r = outcome(h, 2, "ratings_grew", "censored")
    assert r[0] is None and "rating_not_read" in r[1]
    assert outcome(h, 100, *cols, "ratings_grew") == (False, None, None, None, None)                # never on a chart
    ready = h["db"].execute("select weeks, games, yes, no, need_weeks, ready from training_readiness where horizon = 7 and label = 'kept_presence'").fetchone()
    assert ready[0] == 1 and ready[1] == 99 and ready[3] == 1 and ready[4] == 20 and ready[5] is False


def test_failed_collection_gives_no_label(history):
    h = history
    h["day"](0, START)
    observe(h, 10)
    h["day"](9, START)
    h["day"](3, START, only=1)                                                                     # one of three charts: not a complete day
    r = h["rpc"]("training_step", {})
    assert r["unavailable_horizons"] == 1
    assert h["db"].execute("select count(*) from training_outcomes where coalesce(entered_top25, kept_presence, improved_rank, declined, ratings_grew, more_countries) is not null").fetchone()[0] == 0
    assert set(outcome(h, 1, "censored")[0]) >= {"no_complete_charts", "too_few_days"}
    assert h["db"].execute("select state from training_horizons where horizon = 7").fetchone()[0] == "unavailable"


def test_later_data_never_changes_an_observation(history):
    h = history
    h["day"](0, START)
    observe(h, 7)
    before = h["db"].execute("select * from training_games order by app_id").fetchall()
    for a in range(6, -1, -1):
        h["day"](a, later({40: 1}))
    h["rpc"]("training_step", {})
    old = h["db"].execute("select * from training_games where obs_date = (select min(obs_date) from training_games) order by app_id").fetchall()
    assert old == before


# --- reviews -------------------------------------------------------------------------------------------

def test_no_review_enters_from_a_source_that_is_not_approved(plain):
    db, rpc = plain
    db.execute("insert into apps (store_id, store_app_id) values ('apple_app_store', 'r1') on conflict do nothing")
    asp = [{"aspect_key": k, "keywords": w, "kind": t} for k, w, t in db.execute("select aspect_key, keywords, kind from review_aspects").fetchall()]
    raw = {"title": "Fun", "body": "Too many ads. Please add an offline mode.", "rating": 2}
    lab = reviews.labels(raw, asp)
    row = {"store_id": "apple_app_store", "store_app_id": "r1", "source_id": "apple_reviews_rss", "external_id": "1", "country": "us", "lang": "en", **raw, "labels": lab, "author": "Someone"}
    assert db.execute("select count(*) from review_sources where status = 'approved'").fetchone()[0] == 0
    with pytest.raises(errors.InsufficientPrivilege):
        with db.transaction():
            rpc("ingest_reviews", {"reviews": [row]})
    db.execute("update review_sources set status = 'approved', retention_days = 30 where source_id = 'apple_reviews_rss'")
    try:
        assert rpc("ingest_reviews", {"reviews": [row]}) == 1
        got = {r[0]: r[1:] for r in db.execute("select aspect_key, sentiment, requested_feature, complaint_category from review_labels").fetchall()}
        assert got["ads"] == (-1, None, "ads") and "offline" in got["offline"][1]
        assert "Someone" not in json.dumps(db.execute("select to_jsonb(r) from app_reviews r").fetchone()[0])
        db.execute("update app_reviews set collected_at = now() - interval '31 days'")
        rpc("ingest_reviews", {"reviews": []})
        assert db.execute("select count(*) from app_reviews").fetchone()[0] == 0                  # kept no longer than allowed
    finally:
        db.execute("update review_sources set status = 'not_approved', retention_days = null where source_id = 'apple_reviews_rss'")
        db.execute("truncate app_reviews cascade")


# --- access ----------------------------------------------------------------------------------------------

def test_access(plain):
    db, rpc = plain
    publish(rpc, [opp()], [b()])
    for rel in READ:
        with pytest.raises(errors.InsufficientPrivilege):
            with db.transaction():
                db.execute("set local role anon")
                db.execute(f"select * from {rel}")
    as_user(db, VIEWER)
    assert db.execute("select count(*) from opportunity_bayes_latest").fetchone()[0] == 1 and db.execute("select b_top from opportunity_snapshots").fetchone()[0]
    for sql in ("delete from opportunity_days", "insert into bayes_configs (note, params) values ('x', '{}')", "update review_sources set status = 'approved'", "delete from training_games",
                *(f"select {f}('{{}}')" for f in SERVICE)):
        with pytest.raises(errors.InsufficientPrivilege):
            with db.transaction():
                db.execute(sql)
    as_user(db, STRANGER)
    for rel in READ:
        assert db.execute(f"select count(*) from {rel}").fetchone()[0] in ((0,) if rel != "training_readiness" else (0, 5)), rel
    reset(db)
