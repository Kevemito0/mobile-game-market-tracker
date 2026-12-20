from tracker.models import AppInfo, ChartDef, ChartResult, Entry
from tracker.validate import merge_app_infos, validate_app, validate_chart

CHART = ChartDef("apple_app_store:us:top_free", "apple_app_store", "us", "top_free", "apple_itunes_rss_legacy", 100)


def _res(entries, **kw):
    return ChartResult(chart=CHART, collected_at=None, entries=entries, **kw)


def test_short_chart_is_partial_but_kept():
    res = validate_chart(_res([Entry(i, f"id{i}") for i in range(1, 31)]))
    assert res.status == "partial" and len(res.entries) == 30


def test_full_chart_ok_and_gaps_kept():
    # a missing rank (source gap) is stored as-is, never renumbered
    res = validate_chart(_res([Entry(i, f"id{i}") for i in range(1, 101) if i != 22]))
    assert res.status == "ok" and 22 not in [e.rank for e in res.entries]


def test_bad_rows_dropped():
    res = validate_chart(_res([Entry(1, "a"), Entry(1, "b"), Entry(2, ""), Entry(0, "c")]))
    assert [(e.rank, e.store_app_id) for e in res.entries] == [(1, "a")]
    assert sum("dropped" in w for w in res.warnings) == 3
    assert res.status == "partial"


def test_empty_chart_fails():
    res = validate_chart(_res([]))
    assert res.status == "failed" and res.error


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
