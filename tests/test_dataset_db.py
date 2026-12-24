"""Phase 3C.8 database rules (migrations 0029-0031): storage budget, discovery paths, companies, what was known
when, imports, checks and the Data Health report. Each test names the promise it protects."""
import json
import os

import psycopg
import pytest
from psycopg import errors

from tests.test_intel_db import OWNER, STRANGER, as_user, reset
from tests.test_mechanics_db import intel, mech  # noqa: F401  (fixtures)
from tracker import dataset
from tracker.intel import mechanics

UID = "00000000-0000-0000-0000-0000000000d8"
OTHER = "00000000-0000-0000-0000-0000000000d9"


@pytest.fixture
def d(db, pg_rpc):
    db.execute("truncate analytics_game_stats, trend_runs, trend_chart_days, score_runs, training_games, training_horizons, training_outcomes, mech_items, mech_concepts, intel_reviews, intel_verified_games cascade")
    for u in (UID, OTHER):
        db.execute("insert into auth.users (id, email) values (%s, %s) on conflict do nothing", [u, f"{u[-4:]}@test.invalid"])
        db.execute("insert into dashboard_users (user_id, can_import_external, can_review_intel) values (%s, %s, %s) on conflict do nothing", [u, u == UID, u == UID])

    class D:
        rpc = staticmethod(pg_rpc)

        def __init__(self):
            self.db, self.n = db, 0

        def app(self, store, sid, name=None, dev=None, dev_id=None, site=None, days_ago=0, country="us"):
            i = db.execute("insert into apps (store_id, store_app_id, first_seen_at, last_seen_at) values (%s, %s, now() - make_interval(days => %s), now()) returning app_id", [store, sid, days_ago]).fetchone()[0]
            if name:
                run = db.execute("insert into collection_runs (trigger, status) values ('test', 'success') returning run_id").fetchone()[0]
                db.execute("insert into app_snapshots (app_id, run_id, source_id, country, collected_at, name, developer, genre, raw, content_hash) values (%s, %s, %s, %s, now(), %s, %s, 'Puzzle', %s, %s)",
                           [i, run, "google_play_details" if store == "google_play" else "apple_lookup", country, name, dev,
                            json.dumps({k: v for k, v in {"developer_id": dev_id if store == "google_play" else None, "website": site}.items() if v}), sid])
                if dev_id and store != "google_play":
                    pg_rpc("store_developer_ids", {"rows": [{"store_id": store, "store_app_id": sid, "developer_id": dev_id}]})
            return i

        def one(self, sql, *a):
            return db.execute(sql, a).fetchone()[0]

        def user(self, name, payload, uid=UID):
            as_user(db, uid)
            try:
                return db.execute(f"select {name}(%s::jsonb)", [json.dumps(payload)]).fetchone()[0]
            finally:
                reset(db)

        def names(self):
            pg_rpc("refresh_dashboard_cache", {})
            pg_rpc("mech_refresh", {})
    yield D()
    db.execute("update dataset_config set value = 500 where key = 'storage_limit_mb'")


# --- storage -----------------------------------------------------------------------------------------

def test_warning_marks_and_the_stop_for_extra_discovery(d):
    mb = d.rpc("storage_snapshot", {})["bytes"] / 2 ** 20
    for share, level, allowed in ((0.4, "ok", True), (0.62, "notice", True), (0.78, "warning", False), (0.88, "high", False), (0.97, "critical", False)):
        d.db.execute("update dataset_config set value = %s where key = 'storage_limit_mb'", [mb / share])
        st = d.rpc("storage_status", {})
        assert (st["level"], st["discovery_allowed"]) == (level, allowed), share
    assert st["basis"] == "estimate"                                   # too few measured days for a trend


def test_growth_is_measured_once_there_are_enough_days(d):
    d.rpc("storage_snapshot", {})
    size = d.one("select bytes from storage_daily")
    d.db.execute("insert into storage_daily (day, bytes, games, texts, tables) select current_date - i, %s - i * 1048576, 0, 0, '{}' from generate_series(1, 9) i", [size])
    st = d.rpc("storage_status", {})
    assert st["basis"] == "measured" and st["per_day"] == pytest.approx(1048576, rel=0.05)


# --- discovery ---------------------------------------------------------------------------------------

def related(*ids, rel="similar", seed="com.seed.game"):
    return [{"seed": seed, "relation": rel, "store_app_id": x} for x in ids]


def test_unknown_games_are_drawn_at_random_and_counted(d):
    d.app("google_play", "com.known.game")
    rows = related("com.known.game", *[f"com.new.g{i}" for i in range(60)]) + related(*[f"com.dev.g{i}" for i in range(20)], rel="same_developer") + related("not valid", "com.new.g1")
    got = d.rpc("ingest_related", {"rows": rows, "pages": 7})
    assert (got["shown"], got["unknown"], got["accepted"]) == (81, 80, 25)
    log = {c: (s, u, a) for c, s, u, a in d.db.execute("select cohort, shown, unknown, accepted from discovery_log").fetchall()}
    assert log["similar"][:2] == (61, 60) and log["developer_catalogue"][:2] == (20, 20) and log["similar"][2] + log["developer_catalogue"][2] == 25
    assert d.rpc("ingest_related", {"rows": related(*[f"com.more.g{i}" for i in range(9)]), "pages": 1})["accepted"] == 0       # the day's share is used
    assert len(d.rpc("related_due", {})) == 25


def test_no_discovery_over_budget_or_with_a_full_queue(d):
    d.db.execute("update dataset_config set value = 1 where key = 'storage_limit_mb'")
    got = d.rpc("ingest_related", {"rows": related("com.a.b"), "pages": 1})
    assert got["accepted"] == 0 and "storage" in got["note"]
    d.db.execute("update dataset_config set value = 5000 where key = 'storage_limit_mb'")
    d.db.execute("update dataset_config set value = 1 where key = 'discovery_max_waiting'")
    try:
        assert d.rpc("ingest_related", {"rows": related("com.a.b"), "pages": 1})["accepted"] == 1
        d.db.execute("update discovery_log set accepted = 0")
        assert "wait" in d.rpc("ingest_related", {"rows": related("com.a.c"), "pages": 1})["note"]
    finally:
        d.db.execute("update dataset_config set value = 60 where key = 'discovery_max_waiting'")


def test_found_games_stay_out_of_supply_until_a_list_shows_them(d):
    a = d.app("apple_app_store", "1", "Listed", "Dev")
    d.rpc("cohort_refresh", {})
    d.rpc("ingest_related", {"rows": related("com.quiet.game"), "pages": 1})
    q = d.one("select app_id from apps where store_app_id = 'com.quiet.game'")
    d.names()
    assert [r[0] for r in d.db.execute("select concept_id from mech_concepts").fetchall()] == [a]
    assert d.one("select count(*) from mech_concept_map where app_id = %s", q) == 1                           # known, just not analysed
    page = d.one("insert into featured_pages (run_id, store_id, country, collected_at, status) select max(run_id), 'google_play', 'us', now(), 'ok' from collection_runs returning page_id")
    col = d.one("insert into featured_collections (page_id, collection_key, kind, title, position) values (%s, 'k', 'editorial', 'K', 1) returning collection_id", page)
    d.db.execute("insert into featured_entries (collection_id, position, app_id) values (%s, 1, %s)", [col, q])
    d.rpc("cohort_refresh", {})
    d.rpc("mech_refresh", {})
    assert d.one("select count(*) from mech_concepts") == 2
    assert d.one("select cohort from app_first_cohort where app_id = %s", q) == "similar"                      # the first path is remembered
    assert d.one("select count(*) from analytics_game_stats where app_id = %s", q) == 0                        # and nothing became a rank
    d.rpc("health_refresh", {})
    assert ["google_play:us", 1] in [r[:2] for r in d.one("select report->'coverage'->'country' from health_report")]


# --- companies ---------------------------------------------------------------------------------------

def link(d, a, p, *conf):
    d.db.execute("insert into cross_store_links (apple_app_id, play_app_id, status, method, evidence, first_checked_at) values (%s, %s, 'verified', 'bundle_id', %s, now())",
                 [a, p, json.dumps({"confirmations": list(conf)})])


def test_similar_names_never_join_and_store_numbers_do(d):
    d.app("apple_app_store", "1", "A", "Voodoo", "11")
    d.app("apple_app_store", "2", "B", "Voodoo", "22")                    # same name, another account
    d.app("apple_app_store", "3", "C", "VOODOO Games", "33")
    d.app("apple_app_store", "4", "D", "Renamed Ltd", "11")               # new name, same account
    d.app("google_play", "com.v.e", "E", "Voodoo", "99")                  # same name in another store
    d.names()
    d.rpc("company_refresh", {})
    got = sorted(d.db.execute("select games, jsonb_array_length(accounts) from company_stats").fetchall())
    assert got == [(1, 1), (1, 1), (1, 1), (2, 1)]


def test_a_shared_game_joins_accounts_only_with_the_same_developer_name(d):
    a, p = d.app("apple_app_store", "1", "A", "Studio One", "1"), d.app("google_play", "com.a", "A", "Studio One", "71")
    b, q = d.app("apple_app_store", "2", "B", "Publisher X", "2"), d.app("google_play", "com.b", "B", "Studio Y", "72")
    link(d, a, p, "developer name", "game title")
    link(d, b, q, "game title")
    d.names()
    d.rpc("company_refresh", {})
    assert d.one("select count(*) from company_stats where jsonb_array_length(accounts) = 2") == 1
    rid = d.one("select relation_id from company_relations_open")
    with pytest.raises(errors.InsufficientPrivilege):
        d.user("company_decide", {"relation_id": rid, "decision": "confirmed"}, OTHER)
    d.user("company_decide", {"relation_id": rid, "decision": "rejected"})
    d.rpc("company_refresh", {})
    assert d.one("select count(*) from company_relations_open") == 0 and d.one("select count(*) from company_stats") == 3      # a "no" is not asked again
    d.user("company_decide", {"relation_id": rid, "decision": "confirmed"})
    d.rpc("company_refresh", {})
    assert d.one("select count(*) from company_stats") == 2


def test_a_name_becomes_a_number_without_a_second_company(d):
    d.app("apple_app_store", "1", "A", "Late Id")
    d.names()
    d.rpc("company_refresh", {})
    before = d.one("select account_id from company_accounts")
    d.rpc("store_developer_ids", {"rows": [{"store_id": "apple_app_store", "store_app_id": "1", "developer_id": "5"}]})
    d.rpc("company_refresh", {})
    assert d.db.execute("select account_id, account_key from company_accounts").fetchall() == [(before, "id:5")]


@pytest.mark.parametrize("ratings,small", [(500, True), (200_000, False), (None, False)])
def test_a_widely_played_game_is_not_from_a_small_company(d, ratings, small):
    a = d.app("apple_app_store", "1", "A", "Dev")
    d.names()
    d.db.execute("update cache_app_profile set rating_count = %s where app_id = %s", [ratings, a])
    d.db.execute("insert into analytics_game_stats select (jsonb_populate_record(null::analytics_game_stats, jsonb_build_object('app_id', %s::bigint, 'chart_id', chart_id, 'store_id', store_id, 'country', country, 'chart_type', chart_type, "
                 "'best_rank', 4, 'on_chart_now', true, 'days_on_chart', 1))).* from charts where store_id = 'apple_app_store' and is_ranking and chart_type = 'top_free' and country in ('us', 'gb', 'de')", [a])
    d.rpc("company_refresh", {})
    assert d.db.execute("select best_rank, small_strong from company_stats").fetchone() == (4, small)


def test_unknown_facts_about_a_company_stay_empty(d):
    d.app("google_play", "com.solo", "Solo", "Tiny", "8")
    d.names()
    d.rpc("company_refresh", {})
    r = d.db.execute("select best_rank, charted, first_release, diversity, small_strong, parent_id from company_stats").fetchone()
    assert r == (None, 0, None, None, False, None)


# --- what was known when -------------------------------------------------------------------------------

def test_history_of_traits_is_written_once_and_read_as_of_a_day(mech):  # noqa: F811
    db, rpc = mech["db"], mech["store"].rpc
    db.execute("truncate trait_versions, training_games, training_horizons, training_outcomes")
    mechanics.run(mech["store"])
    first = rpc("trait_snapshot", {})
    assert first["new_versions"] == first["games"] > 0 and rpc("trait_snapshot", {})["new_versions"] == 0
    c, had = db.execute("select concept_id, supported from trait_versions where cardinality(supported) > 0 limit 1").fetchone()
    db.execute("alter table trait_versions disable trigger user; update trait_versions set known_from = known_from - 5; alter table trait_versions enable trigger user")
    db.execute("delete from mech_items where concept_id = %s", [c])                       # a correction today
    got = rpc("trait_snapshot", {})
    assert (got["closed"], got["new_versions"]) == (1, 1)
    seen = {day: db.execute("select cardinality(supported) from traits_known_on(jsonb_build_object('day', current_date - %s, 'after', %s)) where concept_id = %s", [day, c - 1, c]).fetchone() for day in (0, 1, 9)}
    assert seen == {0: (0,), 1: (len(had),), 9: None}                                     # before the first record nothing is claimed
    for sql in ("update trait_versions set supported = '{}' where known_to is not null", "delete from trait_versions",
                "update trait_versions set confirmed = '{1}' where known_to is null and known_from < current_date"):
        with pytest.raises(errors.RaiseException):
            db.execute(sql)
    assert set(rpc("leakage_checks", {}).values()) == {0}


@pytest.mark.parametrize("check,sql", [
    ("game_not_known_yet", "insert into training_games (obs_date, app_id, traits, charts_on, chart_day, charts_complete, genre_only, missing) select current_date - 30, {a}, '{{}}', 0, current_date - 30, 0, false, '{{}}'"),
    ("trait_known_only_later", "insert into trait_versions (concept_id, known_from, confirmed, supported) select {a}, current_date - 40, '{{}}', '{{}}'; "
                               "update trait_versions set known_to = current_date - 5 where concept_id = {a}; insert into attr_ids (attr_key) values ('merge') on conflict do nothing; "
                               "insert into trait_versions (concept_id, known_from, confirmed, supported) select {a}, current_date - 5, '{{}}', array[id] from attr_ids where attr_key = 'merge'; "
                               "insert into training_games (obs_date, app_id, traits, charts_on, chart_day, charts_complete, genre_only, missing) select current_date - 10, {a}, '{{merge}}', 0, current_date - 10, 0, false, '{{}}'"),
    ("trait_versions_overlap", "insert into trait_versions (concept_id, known_from, confirmed, supported) values ({a}, current_date - 9, '{{}}', '{{}}'), ({a}, current_date - 3, '{{}}', '{{}}')"),
    ("trait_version_in_future", "insert into trait_versions (concept_id, known_from, confirmed, supported) values ({a}, current_date + 3, '{{}}', '{{}}')"),
])
def test_leaks_are_found(d, check, sql):
    a = d.app("apple_app_store", "1", "A", "Dev", days_ago=0 if check == "game_not_known_yet" else 60)
    d.names()
    assert set(d.rpc("leakage_checks", {}).values()) == {0}
    d.db.execute("set session_replication_role = replica; " + sql.format(a=a) + "; set session_replication_role = origin")
    got = d.rpc("leakage_checks", {})
    assert got.pop(check) > 0 and set(got.values()) == {0}
    d.rpc("quality_refresh", {})
    assert d.one("select count(*) from quality_findings where check_key = 'leakage' and closed_at is null") == 1


# --- review queue ----------------------------------------------------------------------------------------

def test_random_games_measure_and_chosen_games_teach(mech):  # noqa: F811
    db, rpc = mech["db"], mech["store"].rpc
    mechanics.run(mech["store"])
    db.execute("truncate intel_reviews, intel_verified_games, intel_verification_queue cascade")
    ids = [r[0] for r in db.execute("select concept_id from mech_concepts order by 1").fetchall()]
    db.execute("insert into intel_verification_queue (app_id, concept_id, position, priority, influence, uncertainty, findings, chart_slots, unconfirmed, candidates, reasons) "
               "select c, c, row_number() over (), 1, 1, 1, 0, 0, '{}', '{}', '{why}' from unnest(%s::bigint[]) c", [ids])
    got = rpc("review_queue_build", {})
    assert got["random_added"] == 5 and rpc("review_queue_build", {})["random_added"] == 0
    rnd = db.execute("select app_id, chance from review_queue where purpose = 'random' order by position").fetchall()
    assert all(0 < c <= 1 for _, c in rnd)
    as_user(db, OWNER)
    cards = db.execute("select quick_review_cards('{}')").fetchone()[0]["cards"]
    assert all(s["confidence"] is None and s["methods"] is None for c in cards if c["purpose"] == "random" for s in c["suggestions"])      # no hint of the AI's certainty
    app = rnd[0][0]
    db.execute("select quick_review_submit(%s)", [json.dumps({"app_id": app, "action": "done", "complete": True, "decisions": [{"attr_key": "merge", "decision": "add"}, {"attr_key": "sorting", "decision": "unknown"}]})])
    reset(db)
    assert db.execute("select is_validation from intel_verified_games where app_id = %s", [app]).fetchone() == (True,)
    manual = [r for r in rpc("intel_labels", {"model_version": "x"})["manual"] if r["app_id"] == app]
    assert manual == []                                                                    # neither the measured game nor "not sure" is learned from
    as_user(db, STRANGER)
    with pytest.raises(psycopg.Error):
        db.execute("select quick_review_submit(%s)", [json.dumps({"app_id": app, "action": "skipped"})])
    reset(db)


# --- imports ---------------------------------------------------------------------------------------------

ROWS = [{"title": "Gem Quest", "developer": "Dev", "apple_id": "123456789", "downloads": "1,2 Mio."}, {"title": "Gem Quest", "developer": "Dev"}, {"title": "Gem Quest"},
        {"title": "Nobody Knows"}, {"note": "?"}, {"title": "Bad", "package_name": "not valid"}]
FILE = {"kind": "games", "file_name": "f.csv", "source": "My research", "licence": "own_research"}


def test_looking_at_a_file_stores_nothing_and_guesses_stay_guesses(d):
    a = d.app("apple_app_store", "123456789", "Gem Quest", "Dev")
    d.names()
    p = d.user("import_preview", {**FILE, "rows": ROWS})
    assert (p["rows"], p["usable"], p["matched"], p["suggested"], p["unknown_game"], p["without_store_id"]) == (6, 4, 1, 2, 1, 5)
    assert d.one("select count(*) from import_batches") == 0 and p["licence_problem"] is None and p["fits"]
    got = d.user("import_run", {**FILE, "rows": ROWS})
    rows = d.db.execute("select match_basis, match_status, app_id, original->>'downloads' from import_rows order by row_no").fetchall()
    assert rows == [("store_id", "matched", a, "1,2 Mio."), ("title_and_developer", "suggested", a, None), ("title", "suggested", a, None), (None, "none", None, None)]
    assert d.one("select name from cache_app_profile where app_id = %s", a) == "Gem Quest" and d.one("select count(*) from app_snapshots") == 1       # store data untouched
    assert d.user("import_undo", {"batch_id": got["batch_id"]})["removed"] == 4 and d.one("select status from import_batches") == "undone"
    with pytest.raises(errors.InvalidParameterValue):
        d.user("import_undo", {"batch_id": got["batch_id"]})


@pytest.mark.parametrize("change", [{"licence": "cc_by_nc"}, {"licence": "unknown"}, {"source": ""}, {"rows": [{"note": "x"}]}])
def test_files_without_a_clear_right_or_content_are_refused(d, change):
    with pytest.raises(errors.InvalidParameterValue):
        d.user("import_run", {**FILE, "rows": ROWS, **change})
    with pytest.raises(errors.InsufficientPrivilege):
        d.user("import_run", {**FILE, "rows": ROWS}, OTHER)
    assert d.one("select count(*) from import_batches") == 0


def test_undoing_figures_removes_only_what_the_file_created(d):
    data = json.load(open(os.path.join(os.path.dirname(__file__), "fixtures", "external_dataset_sample.json"), encoding="utf-8"))
    count = lambda: d.db.execute("select (select count(*) from external_metrics), (select count(*) from external_reports), (select count(*) from game_releases)").fetchone()
    payload = {"kind": "figures", "file_name": "s.json", "source": "Seed", "licence": "own_research", "data": data}
    d.user("import_preview", payload)
    assert count() == (0, 0, 0)
    first = d.user("import_run", payload)
    full = count()
    assert full[0] > 0
    again = d.user("import_run", payload)                    # the same file again creates nothing, so undoing it removes nothing
    assert count() == full and d.user("import_undo", {"batch_id": again["batch_id"]})["removed"] == 0 and count() == full
    d.user("import_undo", {"batch_id": first["batch_id"]})
    assert count()[0] == 0 and count()[2] == 0


def test_outside_figures_never_feed_a_score(d):
    assert d.one("select count(*) from external_metric_audit where in_scores") == 0


# --- checks and report --------------------------------------------------------------------------------------

def test_a_problem_is_opened_once_and_closed_when_gone(d):
    a, p, q = d.app("apple_app_store", "1", "A", "Dev"), d.app("google_play", "com.a", "A", "Dev"), d.app("google_play", "com.b", "B", "Dev")
    link(d, a, p, "game title")
    link(d, a, q, "game title")
    find = "select count(*), count(closed_at) from quality_findings where check_key = 'conflicting_links'"
    d.rpc("quality_refresh", {})
    d.rpc("quality_refresh", {})
    assert d.db.execute(find).fetchone() == (1, 0)
    d.db.execute("delete from cross_store_links where play_app_id = %s", [q])
    d.rpc("quality_refresh", {})
    assert d.db.execute(find).fetchone() == (1, 1)
    link(d, a, q, "game title")
    d.rpc("quality_refresh", {})
    assert d.db.execute(find).fetchone() == (2, 1)                          # the earlier case stays in the history


def test_play_rankings_and_pilot_outside_its_limits_are_reported(d):
    d.db.execute("update charts set active = true where chart_id = (select min(chart_id) from charts where store_id = 'google_play' and is_ranking)")
    try:
        d.rpc("quality_refresh", {})
        assert d.one("select count(*) from quality_findings where check_key = 'play_rankings'") == 1
    finally:
        d.db.execute("update charts set active = false where store_id = 'google_play'")
    assert d.one("select count(*) from quality_findings where check_key = 'genre_pilot'") == 0


def test_daily_step_writes_the_report_and_survives_a_failing_part(d):
    d.app("apple_app_store", "1", "Gem Quest", "Dev", "5")
    d.names()
    db = d.db
    app = d.one("select app_id from apps")
    it = "Benvenuto nel gioco di calcio: gioca con i tuoi amici, crea la tua squadra e vinci ogni partita con le stelle del mondo. Il gioco è gratis."
    db.execute("insert into app_texts (app_id, field, lang, body, source_id, content_hash, collected_at) values (%s, 'description', 'en', %s, 'apple_lookup', 'h', now())", [app, it])

    class Store:
        def rpc(self, name, payload):
            if name == "company_refresh":
                raise RuntimeError("down")
            r = db.execute(f"select * from {name}(%s::jsonb)", [json.dumps(payload)])
            return [dict(zip([c.name for c in r.description], x)) for x in r.fetchall()] if name == "text_labels_page" else r.fetchone()[0]
    out = dataset.run(Store())
    assert list(out["errors"]) == ["company_refresh"] and out["languages_relabelled"] == 1
    assert db.execute("select lang, body from app_texts").fetchone() == ("it", it)
    rep = d.one("select report from health_report")
    assert rep["totals"]["listings"] == 1 and rep["totals"]["english"] == 0 and rep["coverage"]["store"][0][:3] == ["apple_app_store", 1, 1]
    assert rep["coverage"]["ranking"][0][0] == "never seen ranked" and rep["leakage"] and rep["gaps"]
    assert "manual_checks" in {g["key"] for g in rep["gaps"]}


def test_only_dashboard_users_read_and_only_the_service_writes(d):
    d.rpc("health_refresh", {})
    as_user(d.db, "00000000-0000-0000-0000-00000000dead")
    try:
        assert d.db.execute("select count(*) from health_report").fetchone()[0] == 0
        assert d.db.execute("select quick_review_cards('{}')").fetchone()[0] is None
        with pytest.raises(errors.InsufficientPrivilege):
            d.db.execute("select health_refresh('{}')")
        with pytest.raises(errors.InsufficientPrivilege):
            d.db.execute("insert into quality_findings (check_key, subject, detail) values ('storage', 'x', 'y')")
    finally:
        reset(d.db)


def test_new_games_per_day_uses_the_days_since_the_first_collection(d):
    for i, ago in enumerate([2, 2, 2, 1, 0, 0, 0]):          # three on the first day do not count; four on the two days after it
        a = d.app("apple_app_store", str(i + 1), f"G{i}", "Dev")
        d.db.execute("update apps set first_seen_at = ((now() at time zone 'UTC')::date - %s + time '00:00') at time zone 'UTC' where app_id = %s", [ago, a])
    assert d.rpc("storage_status", {})["new_games_per_day"] == 2
