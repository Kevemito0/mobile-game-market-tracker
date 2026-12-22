from collections import Counter

from tracker.models import AppInfo, ChartDef, ChartResult, Entry
from tracker.pipeline import run_status
from tracker.validate import merge_app_infos, validate_app, validate_chart

APPLE = ChartDef("apple_app_store:us:top_free", "apple_app_store", "us", "top_free", "apple_itunes_rss_legacy",
                 100, min_complete_rows=95)
TAPTAP = ChartDef("taptap_cn:cn:hot", "taptap_cn", "cn", "hot", "taptap_html", 10, min_complete_rows=10)


def _res(entries, chart=APPLE, **kw):
    return ChartResult(chart=chart, collected_at=None, entries=entries, **kw)


def _n(n, skip=()):
    return [Entry(i, f"id{i}") for i in range(1, n + 1) if i not in skip]


# --- finding 2: source-specific completeness -------------------------------

def test_apple_98_of_100_is_complete():
    assert validate_chart(_res(_n(98))).status == "ok"


def test_apple_60_of_100_is_partial():
    # the old generic 50% rule called this complete
    res = validate_chart(_res(_n(60)))
    assert res.status == "partial" and len(res.entries) == 60


def test_taptap_9_of_10_is_partial():
    # the old generic 50% rule called this complete
    assert validate_chart(_res(_n(9), TAPTAP)).status == "partial"
    assert validate_chart(_res(_n(10), TAPTAP)).status == "ok"


# --- finding 3: duplicates rejected, ranks preserved -----------------------

def test_gaps_are_kept_not_renumbered():
    res = validate_chart(_res(_n(100, skip={22})))
    assert res.status == "ok" and 22 not in [e.rank for e in res.entries] and res.entries[-1].rank == 100


def test_duplicate_app_id_rejected_first_rank_kept():
    entries = _n(100)
    entries[49] = Entry(50, "id3")       # id3 already at rank 3
    res = validate_chart(_res(entries))
    assert [e.rank for e in res.entries if e.store_app_id == "id3"] == [3]
    assert 50 not in [e.rank for e in res.entries]           # dropped, not shifted up
    assert res.entries[49].rank == 51
    assert res.status == "partial" and any("duplicate app id3" in w for w in res.warnings)


def test_rank_outside_fixed_depth_rejected():
    capped = ChartDef("taptap_cn:cn:hot", "taptap_cn", "cn", "hot", "taptap_html", 10, min_complete_rows=10, max_rank=10)
    res = validate_chart(_res(_n(10) + [Entry(11, "id11"), Entry(250, "id250")], capped))
    assert [e.rank for e in res.entries] == list(range(1, 11))
    assert sum("outside the valid range 1-10" in w for w in res.warnings) == 2 and res.status == "partial"


def test_release_list_keeps_feed_positions_above_limit():
    from tracker.catalog import build_catalog
    nr = next(c for c in build_catalog() if c.chart_id == "apple_app_store:gb:new_releases")
    assert nr.max_rank is None                         # live feed returned position 110 with limit=100
    res = validate_chart(_res([Entry(1, "a"), Entry(48, "b"), Entry(110, "c")], nr))
    assert [e.rank for e in res.entries] == [1, 48, 110] and res.status == "ok"


def test_variable_depth_chart_has_no_rank_cap():
    xiaomi = ChartDef("xiaomi_cn:cn:game_top_list", "xiaomi_cn", "cn", "game_top_list", "xiaomi_html", 105,
                      "display_order", min_complete_rows=100, max_rank=None)
    assert validate_chart(_res(_n(140), xiaomi)).status == "ok"


def test_bad_rows_dropped():
    res = validate_chart(_res([Entry(1, "a"), Entry(1, "b"), Entry(2, ""), Entry(0, "c"), Entry(3, "a")]))
    assert [(e.rank, e.store_app_id) for e in res.entries] == [(1, "a")]
    assert sum("dropped" in w for w in res.warnings) == 4
    assert res.status == "partial"


def test_empty_chart_fails():
    res = validate_chart(_res([]))
    assert res.status == "failed" and res.error


# --- finding 4: run status ---------------------------------------------------

def test_run_status_rules():
    assert run_status(Counter(ok=40)) == "success"
    assert run_status(Counter(ok=40), storage_errors=1) == "partial"
    assert run_status(Counter(ok=39, failed=1)) == "partial"
    assert run_status(Counter(failed=40)) == "failed"
    assert run_status(Counter()) == "failed"


# --- app records -------------------------------------------------------------

def _app(**kw):
    base = dict(store_id="apple_app_store", store_app_id="1", country="us", source_id="apple_lookup",
                collected_at=None)
    base.update(kw)
    return AppInfo(**base)


def test_rating_outside_scale_dropped_not_clamped():
    a = validate_app(_app(rating=7.5, rating_scale_max=5))
    assert a.rating is None and a.rating_scale_max is None and a.raw["dropped_rating"] == 7.5


def test_rating_without_scale_dropped():
    assert validate_app(_app(rating=4.0)).rating is None


def test_merge_first_non_null_wins_per_source():
    rss1 = _app(source_id="apple_itunes_rss_legacy", name="A", genre=None)
    rss2 = _app(source_id="apple_itunes_rss_legacy", name="A2", genre="Games")
    lookup = _app(rating=4.5, rating_scale_max=5)
    merged = merge_app_infos([rss1, rss2, lookup])
    assert len(merged) == 2                      # sources are never mixed
    rss = next(m for m in merged if m.source_id == "apple_itunes_rss_legacy")
    assert rss.name == "A" and rss.genre == "Games"
