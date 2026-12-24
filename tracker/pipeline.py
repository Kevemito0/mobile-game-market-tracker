"""One collection run: fetch every active chart, validate, store, summarise.

A failure in one source never stops the others; it is recorded on its charts.
A failed database write is never silent: it makes the run 'partial' (or
'failed' when nothing could be stored) and is listed in the run's notes.
"""
from __future__ import annotations

import logging
from collections import Counter

from .catalog import build_catalog
from .config import Settings
from .http import HttpClient
from .models import ChartResult, SourceOutput, now_utc
from .sources import apple, appbrain, google_play, ninegame, taptap, xiaomi
from .validate import merge_app_infos, validate_app, validate_chart

log = logging.getLogger("tracker")

# source group name -> (source_id of its charts, collect(http, charts, settings))
SOURCES = {
    "apple": ("apple_itunes_rss_legacy",
              lambda http, charts, s, st: apple.collect(http, charts, getattr(st, "fresh_lookups", None), st)),
    "taptap": ("taptap_html", lambda http, charts, s, st: taptap.collect(http, charts, s.taptap_max_details)),
    "xiaomi": ("xiaomi_html", lambda http, charts, s, st: xiaomi.collect(http, charts, st, s.xiaomi_max_details)),
    "9game": ("9game_html", lambda http, charts, s, st: ninegame.collect(http, charts)),
    "appbrain": ("appbrain_web", lambda http, charts, s, st: appbrain.collect(http, charts)),
    # no charts: detail pages, editorial lists and iOS links (google_play.py explains why)
    "google_play": (None, lambda http, charts, s, st: google_play.collect(
        http, st, max_details=s.play_max_details, max_probes=s.play_max_probes)),
}


def run(store, settings: Settings | None = None, only: list[str] | None = None, trigger: str = "manual",
        code_version: str | None = None, http: HttpClient | None = None) -> dict:
    settings = settings or Settings()
    http = http or HttpClient(timeout_s=settings.timeout_s, max_retries=settings.max_retries)
    catalog = [c for c in build_catalog(settings.enable_appbrain) if c.active]
    run_id = store.start_run(trigger, code_version)
    started = now_utc()
    statuses: Counter = Counter()
    notes: list[str] = []
    storage_errors = 0
    entries_total = 0
    app_totals: Counter = Counter()

    for group, (source_id, fn) in SOURCES.items():
        if only and group not in only:
            continue
        charts = [c for c in catalog if c.source_id == source_id]
        if not charts and source_id is not None:
            continue
        log.info("collecting %s (%d charts)", group, len(charts))
        try:
            out: SourceOutput = fn(http, charts, settings, store)
        except Exception as e:  # unexpected bug in a source: record it, keep going
            log.exception("source %s crashed", group)
            out = SourceOutput(results=[ChartResult(chart=c, collected_at=now_utc(), status="failed",
                                                    error=f"collector error: {type(e).__name__}: {e}"[:500])
                                        for c in charts])
        notes.extend(out.notes)
        for res in out.results:
            validate_chart(res)
            try:
                store.save_chart(run_id, res)
                entries_total += len(res.entries)
            except Exception as e:
                storage_errors += 1
                notes.append(f"storage error {res.chart.chart_id}: {e}"[:500])
                log.error("storage error %s: %s", res.chart.chart_id, e)
                # Nothing of this snapshot was stored (one transaction). Record the failure itself.
                lost = len(res.entries)
                res.status, res.entries = "failed", []
                res.error = f"not stored: {e}"[:1000]
                res.warnings.append(f"{lost} collected rows lost to a storage error")
                try:
                    store.save_chart(run_id, res)
                except Exception as e2:
                    notes.append(f"storage error recording failure of {res.chart.chart_id}: {e2}"[:500])
            statuses[res.status] += 1
            log.info("  %-40s %-7s %3d rows %s", res.chart.chart_id, res.status, len(res.entries), res.error or "")
        for res in out.genre_lists:      # before save_apps, so that new games can be counted
            validate_chart(res)
            try:
                got = store.save_genre_list(run_id, res) or {}
                app_totals.update({f"genre_list_{k}": v for k, v in got.items()})
            except Exception as e:
                storage_errors += 1
                notes.append(f"storage error {res.chart.chart_id}: {e}"[:500])
                log.error(notes[-1])
            log.info("  %-40s %-7s %3d rows %s", res.chart.chart_id, res.status, len(res.entries), res.error or "")
        apps = [a for a in (validate_app(x) for x in out.apps) if a]
        apps = merge_app_infos(apps)
        try:
            app_totals.update(store.save_apps(run_id, apps) or {"records": len(apps)})
        except Exception as e:
            storage_errors += 1
            notes.append(f"storage error app snapshots ({group}): {e}"[:500])
            log.error("storage error app snapshots (%s): %s", group, e)
        for what, rows, method in (("featured lists", out.featured, "save_featured"),
                                   ("store links", out.links, "save_links")):
            if rows and hasattr(store, method):
                try:
                    res = getattr(store, method)(run_id, rows) if method == "save_featured" else store.save_links(rows)
                    app_totals.update({f"{method[5:]}_{k}": v for k, v in (res or {}).items()})
                except Exception as e:
                    storage_errors += 1
                    notes.append(f"storage error {what} ({group}): {e}"[:500])
                    log.error(notes[-1])
        if out.assets and hasattr(store, "save_assets"):
            try:
                app_totals.update({f"assets_{k}": v for k, v in (store.save_assets(out.assets) or {}).items()})
            except Exception as e:   # media and texts are extras: noted, the run's chart data is unaffected
                notes.append(f"asset storage failed ({group}): {e}"[:300])
                log.error(notes[-1])

        if out.related and hasattr(store, "save_related"):
            try:
                app_totals.update({f"related_{k}": v for k, v in (store.save_related(out.related, out.related_pages) or {}).items()})
            except Exception as e:   # extra discovery: the main collection is unaffected
                notes.append(f"discovery storage failed ({group}): {e}"[:300])
                log.error(notes[-1])

    analytics = None
    if hasattr(store, "cohort_refresh"):
        try:
            store.cohort_refresh()
        except Exception as e:
            notes.append(f"discovery paths not recorded: {e}"[:300])
            log.error(notes[-1])
    if hasattr(store, "refresh_analytics"):
        try:
            analytics = store.refresh_analytics()
        except Exception as e:   # derived data only: noted, the collected data is already stored
            notes.append(f"analytics refresh failed: {e}"[:300])
            log.error(notes[-1])

    storage = None
    if hasattr(store, "storage_report"):
        try:
            storage = store.storage_report()
            st = store.storage_snapshot()
            storage = {**storage, "pct": st.get("pct"), "level": st.get("level")}
            if st.get("level") not in (None, "ok"):
                notes.append(f"database is at {st['pct']} % of its plan ({st['level']}): see docs/STORAGE.md")
                log.warning(notes[-1])
        except Exception as e:   # a report, not a write: noted, does not change the run status
            notes.append(f"storage report unavailable: {e}"[:300])

    status = run_status(statuses, storage_errors)
    stats = {"charts": dict(statuses), "chart_entries": entries_total, "app_records": dict(app_totals),
             "storage_errors": storage_errors, "storage": storage, "analytics": analytics,
             "requests_per_host": dict(http.requests_per_host), "blocked_hosts": http.blocked,
             "notes": notes[:100], "duration_s": int((now_utc() - started).total_seconds())}
    where = store.finish_run(run_id, status, stats)   # a failure here propagates: the CLI exits 1
    return {"run_id": run_id, "status": status, "stored_at": where, **stats}


def run_status(statuses: Counter, storage_errors: int = 0) -> str:
    """success: every chart ok and every write stored; failed: no chart stored; else partial."""
    stored = statuses["ok"] + statuses["partial"]
    if not stored:
        return "failed"
    if statuses["partial"] or statuses["failed"] or storage_errors:
        return "partial"
    return "success"
