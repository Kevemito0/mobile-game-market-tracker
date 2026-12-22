"""Checks applied to every chart and app record before it is stored.

Bad values are dropped (set to None or removed), never repaired or guessed.
"""
from __future__ import annotations

from .models import AppInfo, ChartResult


def validate_chart(res: ChartResult) -> ChartResult:
    """Drop rows that cannot be stored truthfully; never renumber the rest.

    * empty app id, rank < 1, rank above the chart's max_rank or a rank seen before: row dropped
    * an app id seen before in the same chart: later row dropped (first rank kept)
    * any dropped row, a collector error, or fewer rows than the chart's
      source-specific minimum (ChartDef.min_complete_rows): 'partial'
    * no rows left: 'failed'
    Ranks are stored exactly as the source gave them, gaps included.
    """
    if res.status == "failed":
        res.entries = []
        return res
    clean, seen_ranks, seen_ids, dropped = [], set(), {}, 0
    for e in res.entries:
        app_id = str(e.store_app_id).strip() if e.store_app_id is not None else ""
        if not app_id:
            res.warnings.append(f"rank {e.rank}: empty app id, dropped")
        elif not isinstance(e.rank, int) or e.rank <= 0:
            res.warnings.append(f"rank {e.rank!r}: invalid rank, dropped")
        elif res.chart.max_rank is not None and e.rank > res.chart.max_rank:
            res.warnings.append(f"rank {e.rank}: outside the valid range 1-{res.chart.max_rank}, dropped")
        elif e.rank in seen_ranks:
            res.warnings.append(f"rank {e.rank}: duplicate rank, dropped")
        elif app_id in seen_ids:
            res.warnings.append(f"rank {e.rank}: duplicate app {app_id} (already at rank {seen_ids[app_id]}), dropped")
        else:
            seen_ranks.add(e.rank)
            seen_ids[app_id] = e.rank
            e.store_app_id = app_id
            clean.append(e)
            continue
        dropped += 1
    res.entries = sorted(clean, key=lambda e: e.rank)
    if not clean:
        res.status = "failed"
        res.error = res.error or "no valid entries parsed (page layout may have changed)"
        return res
    need = res.chart.min_complete_rows
    if len(clean) < need:
        res.status = "partial"
        res.warnings.append(f"{len(clean)} rows, fewer than the {need} this source normally serves")
    if dropped or res.error:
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
