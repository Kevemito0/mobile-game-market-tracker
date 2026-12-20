"""Checks applied to every chart and app record before it is stored.

Bad values are dropped (set to None or removed), never repaired or guessed.
"""
from __future__ import annotations

from .models import AppInfo, ChartResult

PARTIAL_THRESHOLD = 0.5   # a ranking with fewer than half its expected rows is marked 'partial'


def validate_chart(res: ChartResult) -> ChartResult:
    if res.status == "failed":
        res.entries = []
        return res
    clean, seen_ranks = [], set()
    for e in res.entries:
        if not e.store_app_id or not str(e.store_app_id).strip():
            res.warnings.append(f"rank {e.rank}: empty app id, dropped")
            continue
        if e.rank <= 0 or e.rank in seen_ranks:
            res.warnings.append(f"rank {e.rank}: invalid or duplicate rank, dropped")
            continue
        seen_ranks.add(e.rank)
        e.store_app_id = str(e.store_app_id).strip()
        clean.append(e)
    res.entries = clean
    if not clean:
        res.status = "failed"
        res.error = res.error or "no entries parsed (page layout may have changed)"
        return res
    depth = res.chart.expected_depth
    if res.chart.is_ranking and depth and len(clean) < depth * PARTIAL_THRESHOLD:
        res.status = "partial"
        res.warnings.append(f"{len(clean)} of {depth} expected rows")
    if res.error:
        res.status = "partial"
    return res


def validate_app(app: AppInfo) -> AppInfo | None:
    if not app.store_app_id or not str(app.store_app_id).strip():
        return None
    app.store_app_id = str(app.store_app_id).strip()
    if app.rating is not None:
        top = app.rating_scale_max
        if top is None or not (0 <= app.rating <= top):
            app.raw["dropped_rating"] = app.rating
            app.rating, app.rating_scale_max = None, None
    for f in ("rating_count", "review_count"):
        v = getattr(app, f)
        if v is not None and (not isinstance(v, int) or v < 0):
            app.raw[f"dropped_{f}"] = v
            setattr(app, f, None)
    if app.currency is not None and len(app.currency) != 3:
        app.currency = None
    return app


_MERGE_FIELDS = ("name", "developer", "genre", "genre_id", "tags", "release_date", "release_date_raw",
                 "rating_count", "review_count", "price", "currency", "store_url")


def merge_app_infos(apps: list[AppInfo]) -> list[AppInfo]:
    """One record per (store, app, country, source) per run: first non-null value of each field wins.

    The same app often appears in several charts of one feed; storing it once keeps history compact.
    Records from different sources are kept apart so every value stays traceable to its source.
    """
    merged: dict[tuple, AppInfo] = {}
    for a in apps:
        key = (a.store_id, a.store_app_id, a.country, a.source_id)
        if key not in merged:
            merged[key] = a
            continue
        m = merged[key]
        if m.rating is None and a.rating is not None:   # rating and its scale always travel together
            m.rating, m.rating_scale_max = a.rating, a.rating_scale_max
        for f in _MERGE_FIELDS:
            if getattr(m, f) is None and getattr(a, f) is not None:
                setattr(m, f, getattr(a, f))
        for k, v in a.estimates.items():
            m.estimates.setdefault(k, v)
        for k, v in a.raw.items():
            m.raw.setdefault(k, v)
    return list(merged.values())
