"""One collection run: fetch every active chart, validate, store, summarise.

A failure in one source never stops the others; it is recorded on its charts.
"""
from __future__ import annotations

import logging
from collections import Counter

from .catalog import build_catalog
from .config import Settings
from .http import HttpClient
from .models import ChartResult, SourceOutput, now_utc
from .sources import apple, appbrain, ninegame, taptap, xiaomi
from .validate import merge_app_infos, validate_app, validate_chart

log = logging.getLogger("tracker")

# source group name -> (source_id of its charts, collect(http, charts, settings))
SOURCES = {
    "apple": ("apple_itunes_rss_legacy", lambda http, charts, s: apple.collect(http, charts)),
    "taptap": ("taptap_html", lambda http, charts, s: taptap.collect(http, charts, s.taptap_max_details)),
    "xiaomi": ("xiaomi_html", lambda http, charts, s: xiaomi.collect(http, charts)),
    "9game": ("9game_html", lambda http, charts, s: ninegame.collect(http, charts)),
    "appbrain": ("appbrain_web", lambda http, charts, s: appbrain.collect(http, charts)),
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
    entries_total = apps_total = 0

    for group, (source_id, fn) in SOURCES.items():
        if only and group not in only:
            continue
        charts = [c for c in catalog if c.source_id == source_id]
        if not charts:
            continue
        log.info("collecting %s (%d charts)", group, len(charts))
        try:
            out: SourceOutput = fn(http, charts, settings)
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
            except Exception as e:
                res.status = "failed"
                notes.append(f"storage error {res.chart.chart_id}: {e}"[:500])
            statuses[res.status] += 1
            entries_total += len(res.entries)
            log.info("  %-40s %-7s %3d rows %s", res.chart.chart_id, res.status, len(res.entries), res.error or "")
        apps = [a for a in (validate_app(x) for x in out.apps) if a]
        apps = merge_app_infos(apps)
        try:
            store.save_apps(run_id, apps)
            apps_total += len(apps)
        except Exception as e:
            notes.append(f"storage error app snapshots ({group}): {e}"[:500])

    ok = statuses["ok"] + statuses["partial"]
    status = "success" if ok and not statuses["failed"] and not statuses["partial"] else (
        "partial" if ok else "failed")
    stats = {"charts": dict(statuses), "chart_entries": entries_total, "app_snapshots": apps_total,
             "requests_per_host": dict(http.requests_per_host), "blocked_hosts": http.blocked,
             "notes": notes[:100], "duration_s": int((now_utc() - started).total_seconds())}
    where = store.finish_run(run_id, status, stats)
    return {"run_id": run_id, "status": status, "stored_at": where, **stats}
