"""Phase 3 analytics against known fixtures (scratch PostgreSQL, all migrations).

Every scenario is built through the production write functions, with fixed
dates, so the expected numbers can be worked out by hand.
"""
from datetime import date, datetime, timedelta, timezone

import pytest

from tracker.catalog import build_catalog
from tracker.models import AppInfo, ChartResult, Entry
from tracker.storage import RpcStore

CHARTS = {c.chart_id: c for c in build_catalog()}
US = CHARTS["apple_app_store:us:top_free"]
GB = CHARTS["apple_app_store:gb:top_free"]
D0 = date(2026, 1, 1)


def d(n: int) -> date:
    return D0 + timedelta(days=n)


class Seeder:
    def __init__(self, db, rpc):
        self.db, self.store = db, RpcStore(rpc)
        self.run = self.store.start_run("test", None)

    def day(self, chart, n, placements=None, status="ok", rows=None, hour=6):
        """Store one snapshot of `chart` on day n. placements: {app: rank}; other ranks get stable fillers."""
        placements = placements or {}
        rows = rows if rows is not None else (chart.max_rank or chart.expected_depth)
        by_rank = {r: a for a, r in placements.items()}
        entries = [Entry(r, by_rank.get(r, f"fill{r}"), by_rank.get(r, f"Filler {r}")) for r in range(1, rows + 1)]
        if status == "failed":
            entries = []
        at = datetime(d(n).year, d(n).month, d(n).day, hour, tzinfo=timezone.utc)
        self.store.save_chart(self.run, ChartResult(chart=chart, collected_at=at, status=status, entries=entries))
        self.refresh()

    def days(self, chart, ns, placements_fn):
        for n in ns:
            self.day(chart, n, placements_fn(n))

    def app(self, app, country="us", n=0, **kw):
        at = datetime(d(n).year, d(n).month, d(n).day, 7, tzinfo=timezone.utc)
        self.store.save_apps(self.run, [AppInfo(store_id="apple_app_store", store_app_id=app, country=country,
                                                source_id="apple_lookup", collected_at=at, **kw)])
        self.refresh()

    def refresh(self):
        """What the end of a collection run does: rebuild the precomputed per-game tables (0013)."""
        self.store.rpc("refresh_dashboard_cache", {})

    def q(self, sql, *args):
        return self.db.execute(sql, args).fetchall()

    def one(self, sql, *args):
        return self.db.execute(sql, args).fetchone()


@pytest.fixture
def seed(db, pg_rpc):
    return Seeder(db, pg_rpc)


def _app_id(seed, app):
    return seed.one("select app_id from apps where store_app_id = %s", app)[0]


def stats(seed, app, chart=US):
    cols = ("days_on_chart", "best_rank", "current_rank", "consecutive_days", "change_1d", "ref_1d",
            "change_7d", "ref_7d", "change_30d", "first_observed", "on_chart_now")
    row = seed.one(f"select {', '.join(cols)} from analytics_game_chart_stats s join apps a using (app_id) "
                   "where s.chart_id = %s and a.store_app_id = %s", chart.chart_id, app)
    return dict(zip(cols, row)) if row else None


def events(seed, chart=US):
    return [(r[0], r[1], r[2]) for r in seed.q(
        "select e.obs_date, a.store_app_id, e.event from analytics_chart_events e join apps a using (app_id) "
        "where e.chart_id = %s and a.store_app_id not like 'fill%%' order by 1, 2", chart.chart_id)]


# --- rank validation -----------------------------------------------------------------

def test_rank_above_fixed_depth_rejected_by_database(seed):
    with pytest.raises(Exception, match="valid range"):
        seed.day(US, 0, rows=101)
    assert seed.one("select count(*) from chart_snapshots")[0] == 0


def test_release_list_positions_above_limit_accepted(seed):
    nr = CHARTS["apple_app_store:gb:new_releases"]
    seed.store.save_chart(seed.run, ChartResult(chart=nr, collected_at=datetime(2026, 1, 1, 6, tzinfo=timezone.utc),
                                                status="ok", entries=[Entry(1, "a"), Entry(110, "b")]))
    assert seed.one("select max(rank) from chart_entries")[0] == 110


# --- missing days, partial snapshots, duplicates -------------------------------------

def test_failed_collection_day_is_not_a_chart_exit(seed):
    seed.day(US, 0, {"g": 10})
    seed.day(US, 1, {"g": 12})
    seed.day(US, 2, status="failed")                 # collection failed: unobserved, not "left"
    seed.day(US, 3, {"g": 8})
    assert events(seed) == []
    s = stats(seed, "g")
    assert s["days_on_chart"] == 3 and s["consecutive_days"] == 3
    assert s["ref_1d"] == d(1) and s["change_1d"] == 4              # 12 -> 8, compared with the last observed day
    gaps = seed.q("select distinct days_since_prev_observation from analytics_chart_events "
                  "where chart_id = %s and obs_date = %s", US.chart_id, d(3))
    assert gaps == [(2,)]                     # day 3 is compared with day 1, and the gap is reported


def test_partial_snapshot_is_ignored(seed):
    seed.day(US, 0, {"g": 10})
    seed.day(US, 1, {}, status="partial", rows=40)   # g missing from an incomplete snapshot
    seed.day(US, 2, {"g": 11})
    assert events(seed) == []
    assert seed.one("select count(*) from analytics_chart_days where chart_id = %s", US.chart_id)[0] == 2
    assert stats(seed, "g")["days_on_chart"] == 2


def test_two_snapshots_same_day_count_once(seed):
    seed.day(US, 0, {"g": 10}, hour=6)
    seed.day(US, 0, {"g": 20}, hour=18)              # duplicate day: the later snapshot is used
    seed.day(US, 1, {"g": 15})
    s = stats(seed, "g")
    assert s["days_on_chart"] == 2 and s["best_rank"] == 15 and s["change_1d"] == 5


# --- re-entry and events ---------------------------------------------------------------

def test_chart_reentry(seed):
    for n in range(3):
        seed.day(US, n, {"g": 30})
    seed.day(US, 3, {})
    seed.day(US, 4, {})
    seed.day(US, 5, {"g": 25})
    assert events(seed) == [(d(3), "g", "left"), (d(5), "g", "returning")]
    s = stats(seed, "g")
    assert s["days_on_chart"] == 4 and s["consecutive_days"] == 1 and s["best_rank"] == 25


def test_first_day_is_baseline_and_new_entries_are_not_releases(seed):
    seed.day(US, 0, {"old": 5})
    seed.day(US, 1, {"old": 5, "fresh": 50, "veteran": 60})
    seed.app("fresh", release_date=d(-10), name="Fresh")
    seed.app("veteran", release_date=date(2019, 5, 1), name="Veteran")
    rows = dict((r[0], r[1]) for r in seed.q(
        "select a.store_app_id, n.release_status from analytics_new_entries n join apps a using (app_id) "
        "where n.chart_id = %s and a.store_app_id not like 'fill%%'", US.chart_id))
    assert rows == {"fresh": "recent_release", "veteran": "older_game_newly_observed"}
    assert "old" not in rows                          # present since the first (baseline) day


# --- 7/30-day references -----------------------------------------------------------------

def test_seven_day_reference_uses_tolerance_and_never_guesses(seed):
    seed.day(US, 0, {"g": 40})                       # 8 days before day 8: inside the 2-day tolerance
    seed.day(US, 8, {"g": 20})
    s = stats(seed, "g")
    assert s["ref_7d"] == d(0) and s["change_7d"] == 20


def test_seven_day_reference_missing_when_too_old(seed):
    seed.day(US, 0, {"g": 40})
    seed.day(US, 11, {"g": 20})                      # 11 days: beyond 7 + 2 tolerance
    s = stats(seed, "g")
    assert s["ref_7d"] is None and s["change_7d"] is None and s["change_1d"] == 20


# --- trends -----------------------------------------------------------------------------

def trends(seed, as_of, kind=None):
    rows = seed.q("select t.trend_type, a.store_app_id, t.country, t.explanation, t.coverage, t.observed_days, "
                  "t.period_start, t.period_end, t.evidence from analytics_compute_trends(%s) t "
                  "left join apps a using (app_id)", as_of)
    out = [r for r in rows if r[1] is None or not r[1].startswith("fill")]
    return [r for r in out if kind is None or r[0] == kind]


def test_insufficient_history_produces_no_trends(seed):
    for n in range(5):                                # 5 days < 7-day window
        seed.day(US, n, {"g": 60 - n * 10})
    assert trends(seed, d(4)) == []
    ready = seed.one("select short_window_ready from analytics_history_coverage where chart_id = %s", US.chart_id)[0]
    assert ready is False
    res = seed.store.rpc("refresh_analytics", {})
    assert res["trends"] == {} and res["charts_ready_short"] == 0


def test_rising_and_declining(seed):
    for n in range(7):
        seed.day(US, n, {"up": 60 - n * 7, "down": 10 + n * 6, "flat": 50 + (n % 2)})
    got = {r[1]: r for r in trends(seed, d(6)) if r[0] in ("rising", "declining")}
    assert set(got) == {"up", "down"}
    up = got["up"]
    assert up[0] == "rising" and up[4] == 1 and up[5] == 7 and (up[6], up[7]) == (d(0), d(6))
    assert up[8]["positions_gained"] == 42 and "Up 42 positions" in up[3]
    assert got["down"][0] == "declining" and got["down"][8]["end_rank"] == 46


def test_low_coverage_window_produces_no_trends(seed):
    for n in (0, 3, 6):                               # 3 of 7 days observed (< 70%)
        seed.day(US, n, {"up": 60 - n * 7})
    assert trends(seed, d(6)) == []


def test_emerging_requires_prior_tracking(seed):
    for n in range(8):
        seed.day(US, n, {})                            # chart tracked 8 days without the game
    for n in range(8, 12):
        seed.day(US, n, {"new": 30 - n})
    em = trends(seed, d(11), "emerging")
    assert [r[1] for r in em] == ["new"] and em[0][8]["chart_days_before_entry"] == 8


def test_no_emerging_when_game_predates_tracking(seed):
    for n in range(10):
        seed.day(US, n, {"g": 30 - n})                 # present since tracking began
    assert trends(seed, d(9), "emerging") == []


def test_consistently_popular_and_short_lived(seed):
    for n in range(30):
        p = {"star": 3 + (n % 3)}
        if 10 <= n < 13:
            p["blip"] = 40                             # three days, then gone
        seed.day(US, n, p)
    by = {r[0]: r for r in trends(seed, d(29)) if r[1] in ("star", "blip")}
    assert by["consistently_popular"][1] == "star" and by["consistently_popular"][5] == 30
    assert by["short_lived"][1] == "blip" and by["short_lived"][8]["days_on_chart"] == 3


def test_multi_country_rising(seed):
    for chart in (US, GB):
        for n in range(7):
            seed.day(chart, n, {"world": 70 - n * 8})
    mc = trends(seed, d(6), "multi_country_rising")
    assert len(mc) == 1 and mc[0][1] == "world" and mc[0][2] is None
    assert [c["country"] for c in mc[0][8]["countries"]] == ["gb", "us"]


def test_refresh_stores_trends(seed):
    for n in range(7):
        seed.day(US, n, {"up": 60 - n * 7})
    res = seed.store.rpc("refresh_analytics", {})
    assert res["as_of"] == str(d(6)) and res["trends"].get("rising") == 1
    assert seed.one("select count(*) from analytics_trends where trend_type = 'rising'")[0] == 1
    stored = seed.one("select current_rank, change_1d from analytics_game_stats s join apps a using (app_id) "
                      "where a.store_app_id = 'up'")
    assert stored == (18, 7)                          # same values as the live view
    assert seed.one("select count(*) from analytics_genre_current")[0] > 0


# --- ratings and genres ----------------------------------------------------------------

def test_rating_count_change(seed):
    seed.app("g", n=0, rating=4.1, rating_scale_max=5, rating_count=100)
    seed.app("g", n=7, rating=4.3, rating_scale_max=5, rating_count=150)
    row = seed.one("select rating_count_change_7d, rating_change_7d, ref_7d from analytics_rating_changes r "
                   "join apps a using (app_id) where a.store_app_id = 'g'")
    assert row[0] == 150 - 100 and float(row[1]) == pytest.approx(0.2) and row[2] == d(0)


def test_genres_original_and_normalized(seed):
    seed.day(US, 0, {"puz": 1, "nogenre": 2, "odd": 3})
    seed.app("puz", tags=["Games", "Puzzle", "Entertainment"], raw={"genre_ids": ["6014", "7012", "6016"]})
    seed.app("odd", tags=["Games", "Entertainment"], raw={"genre_ids": ["6014", "6016"]})   # no game sub-genre
    g = {r[0]: r[1:] for r in seed.q(
        "select a.store_app_id, g.original_genre, g.normalized_genre, g.original_basis from analytics_app_genre g "
        "join apps a using (app_id) where a.store_app_id in ('puz', 'odd', 'nogenre')")}
    assert g["puz"] == ("Puzzle", "Puzzle", "apple_genre_id")
    assert g["odd"][0] is None and g["odd"][1] is None              # never guessed
    mix = dict(seed.q("select genre, games from analytics_genre_daily where chart_id = %s and genre <> 'No genre data'",
                      US.chart_id))
    assert mix == {"Puzzle": 1}


def test_localised_apple_label_mapping_for_rows_without_ids(seed):
    seed.day(CHARTS["apple_app_store:de:top_free"], 0, {"k": 1})
    seed.app("k", country="de", tags=["Spiele", "Gelegenheits\u00adspiele"])
    row = seed.one("select original_genre, normalized_genre, original_basis from analytics_app_genre g "
                   "join apps a using (app_id) where a.store_app_id = 'k'")
    assert row == ("Gelegenheits\u00adspiele", "Casual", "apple_label")


def test_emerging_genre(seed):
    def mix(n):
        k = 3 if n < 3 else 12                         # puzzle games jump from 3 to 12 rows
        return {f"p{i}": i for i in range(1, k + 1)}
    for n in range(7):
        seed.day(US, n, mix(n))
    for i in range(1, 13):
        seed.app(f"p{i}", tags=["Games", "Puzzle"], raw={"genre_ids": ["6014", "7012"]})
    eg = trends(seed, d(6), "emerging_genre")
    assert len(eg) == 1 and eg[0][8]["games_now"] == 12 and eg[0][8]["games_before"] == 3


def test_functions_pass_pg_safeupdate(db):
    """Supabase's API runs with pg_safeupdate: no DELETE/UPDATE without WHERE in any function."""
    import re
    bodies = db.execute("select p.proname, p.prosrc from pg_proc p join pg_namespace n on n.oid = p.pronamespace "
                        "where n.nspname = 'public'").fetchall()
    bad = [name for name, src in bodies
           if re.search(r"\b(delete\s+from|update)\s+\w+\s*;", src, re.I)]
    assert bad == []
