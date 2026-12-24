"""Where collected data goes.

SupabaseStore writes through Supabase's REST API (PostgREST) with the
service-role key, which only ever comes from the environment.
JsonStore writes one JSON file per run, for dry runs and local testing.
"""
from __future__ import annotations

import json
import time
import os
from datetime import datetime, timezone

import requests

from .models import AppInfo, ChartResult, now_utc


class StorageError(Exception):
    pass


class JsonStore:
    def __init__(self, out_dir: str = "output"):
        self.out_dir = out_dir
        self.data: dict = {}

    def start_run(self, trigger: str, code_version: str | None) -> int:
        self.data = {"trigger": trigger, "code_version": code_version, "started_at": now_utc().isoformat(),
                     "charts": [], "apps": [], "assets": []}
        return 0

    def save_chart(self, run_id: int, res: ChartResult):
        self.data["charts"].append({
            "chart_id": res.chart.chart_id, "collected_at": res.collected_at.isoformat(), "status": res.status,
            "http_status": res.http_status, "source_updated": res.source_updated, "error": res.error,
            "warnings": res.warnings, "entries": [e.__dict__ for e in res.entries]})

    def save_apps(self, run_id: int, apps: list[AppInfo]) -> dict:
        self.data["apps"].extend(a.to_row() for a in apps)
        return {"records": len(apps)}

    def save_assets(self, rows: list[dict]) -> dict:
        self.data.setdefault("assets", []).extend(rows)
        return {"rows": len(rows)}

    def save_featured(self, run_id: int, pages: list[dict]) -> dict:
        self.data.setdefault("featured", []).extend(pages)
        return {"pages": len(pages)}

    def save_links(self, rows: list[dict]) -> dict:
        self.data.setdefault("links", []).extend(rows)
        return {"probes": len(rows)}

    def finish_run(self, run_id: int, status: str, stats: dict) -> str:
        self.data.update(finished_at=now_utc().isoformat(), status=status, stats=stats)
        os.makedirs(self.out_dir, exist_ok=True)
        path = os.path.join(self.out_dir, f"run_{datetime.now(timezone.utc):%Y%m%dT%H%M%SZ}.json")
        with open(path, "w", encoding="utf-8") as fh:
            json.dump(self.data, fh, ensure_ascii=False, indent=1, default=str)
        return path


class RpcStore:
    """Writes through the database functions of migration 0003.

    Each call is one database transaction: a chart snapshot and its entries are
    stored together or not at all. ``rpc(name, payload)`` performs the call.
    """
    BATCH = 500

    def __init__(self, rpc):
        self.rpc = rpc

    def start_run(self, trigger: str, code_version: str | None) -> int:
        return int(self.rpc("start_collection_run", {"trigger": trigger, "code_version": code_version}))

    def save_chart(self, run_id: int, res: ChartResult) -> int:
        return int(self.rpc("ingest_chart_snapshot", {
            "run_id": run_id, "chart_id": res.chart.chart_id, "collected_at": res.collected_at.isoformat(),
            "status": res.status, "http_status": res.http_status, "source_updated": res.source_updated,
            "error": "; ".join(x for x in [res.error] + res.warnings if x)[:4000] or None,
            "entries": [{"rank": e.rank, "store_app_id": e.store_app_id, "name": e.name} for e in res.entries]}))

    def save_apps(self, run_id: int, apps: list[AppInfo]) -> dict:
        totals = {"inserted": 0, "unchanged": 0, "metrics": 0}
        rows = [a.to_row() for a in apps]
        for i in range(0, len(rows), self.BATCH):
            got = self.rpc("ingest_app_snapshots", {"run_id": run_id, "rows": rows[i:i + self.BATCH]}) or {}
            for k in totals:
                totals[k] += int(got.get(k, 0))
        devs = list({(a.store_id, a.store_app_id): {"store_id": a.store_id, "store_app_id": a.store_app_id, "developer_id": a.developer_id}
                     for a in apps if a.developer_id}.values())
        for i in range(0, len(devs), 2000):
            self.rpc("store_developer_ids", {"rows": devs[i:i + 2000]})
        return totals

    def save_related(self, rows: list[dict], pages: int) -> dict:
        """Games shown under other games on Google Play (0030): a random part of the unknown ones is taken."""
        got = self.rpc("ingest_related", {"rows": rows, "pages": pages}) or {}
        return {k: v for k, v in got.items() if isinstance(v, int)}

    def related_due(self) -> list[str]:
        return self.rpc("related_due", {}) or []

    def cohort_refresh(self) -> dict:
        return self.rpc("cohort_refresh", {}) or {}

    def storage_snapshot(self) -> dict:
        """Today's size per table, and where the database stands in its budget (0029)."""
        return self.rpc("storage_snapshot", {}) or {}

    def save_assets(self, rows: list[dict]) -> dict:
        """Official store media and texts (migration 0008)."""
        totals = {"media": 0, "texts": 0}
        for i in range(0, len(rows), 200):
            got = self.rpc("ingest_app_assets", {"rows": rows[i:i + 200]}) or {}
            for k in totals:
                totals[k] += int(got.get(k, 0))
        return totals

    def fresh_lookups(self, country: str, ids: list[str], hours: int = 60) -> set[str]:
        """Apple ids looked up in this storefront within `hours` (metadata cache, migration 0008)."""
        return set(self.rpc("apple_lookups_fresh", {"country": country, "ids": ids, "hours": hours}) or [])

    def apple_description_queue(self, limit: int) -> list[dict]:
        """App Store games with no description yet (migration 0011), best-charting first."""
        return self.rpc("apple_description_queue", {"limit": limit}) or []

    def record_description_attempts(self, country: str, ids: list[str], store_id: str = "apple_app_store") -> None:
        self.rpc("record_description_attempts", {"store_id": store_id, "country": country, "ids": ids})

    def genre_list_queue(self, limit: int) -> list[dict]:
        """App Store genre lists to read now, at most `limit` per day (migration 0024)."""
        return self.rpc("genre_list_queue", {"limit": limit}) or []

    def save_genre_list(self, run_id: int, res: ChartResult) -> dict:
        return self.rpc("ingest_genre_list", {
            "run_id": run_id, "list_id": res.chart.chart_id, "collected_at": res.collected_at.isoformat(),
            "status": res.status, "http_status": res.http_status,
            "error": "; ".join(x for x in [res.error] + res.warnings if x)[:4000] or None,
            "entries": [{"rank": e.rank, "store_app_id": e.store_app_id} for e in res.entries]}) or {}

    def store_description_queue(self, store_id: str, limit: int) -> list[str]:
        """Listings of one store that have no description yet (migration 0022)."""
        return self.rpc("store_description_queue", {"store_id": store_id, "limit": limit}) or []

    def pipeline_health(self, max_age_hours: int = 36) -> dict:
        return self.rpc("pipeline_health", {"max_age_hours": max_age_hours}) or {}

    def save_featured(self, run_id: int, pages: list[dict]) -> dict:
        """Google Play editorial collections (migration 0010)."""
        totals = {"collections": 0, "entries": 0}
        for page in pages:
            got = self.rpc("ingest_featured", {"run_id": run_id, **page}) or {}
            for k in totals:
                totals[k] += int(got.get(k, 0))
        return totals

    def save_links(self, rows: list[dict]) -> dict:
        """iOS bundle id -> Play package probe results and verified links (migration 0010)."""
        totals = {"probes": 0, "verified": 0, "candidates": 0}
        for i in range(0, len(rows), 200):
            got = self.rpc("store_play_probes", {"rows": rows[i:i + 200]}) or {}
            for k in totals:
                totals[k] += int(got.get(k, 0))
        return totals

    def play_details_due(self, featured: list[str], limit: int, days: int) -> list[dict]:
        """Play apps whose detail page is missing or older than `days`; featured ones first."""
        return self.rpc("play_details_due", {"featured": featured, "limit": limit, "days": days}) or []

    def play_probe_queue(self, limit: int) -> list[dict]:
        """iOS games to look up on Google Play by bundle id, best-charting first."""
        return self.rpc("play_probe_queue", {"limit": limit}) or []

    def refresh_analytics(self) -> dict:
        """Recompute trend results (migration 0004) from the data stored so far."""
        return self.rpc("refresh_analytics", {}) or {}

    def storage_report(self) -> dict:
        return self.rpc("storage_report", {}) or {}

    def finish_run(self, run_id: int, status: str, stats: dict) -> str:
        self.rpc("finish_collection_run", {"run_id": run_id, "status": status, "stats": stats})
        return f"collection_runs.run_id={run_id}"


# Steps that rebuild their own tables in one transaction, so a second attempt is safe. The free database slows
# down by up to 100 times when its CPU allowance is used up, and then recovers.
REPEATABLE = {"intel_derive_rules", "mech_refresh", "training_step", "trend_ingest", "cohort_refresh", "company_refresh", "trait_snapshot",
              "quality_refresh", "health_refresh", "review_queue_build", "search_refresh", "briefing_context", "briefing_store", "atlas_context", "view_store", "lab_refresh"}
RETRY_PAUSE = 90


class SupabaseStore(RpcStore):
    """RpcStore over Supabase's REST API (PostgREST /rest/v1/rpc/<function>).

    The service-role key only ever comes from the environment.
    """

    def __init__(self, url: str, key: str, session=None):
        if not url or not key:
            raise StorageError("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set")
        self.rest = url.rstrip("/") + "/rest/v1"
        self.s = session or requests.Session()
        self.s.headers.update({"apikey": key, "Content-Type": "application/json"})
        if key.startswith("eyJ"):   # legacy JWT service_role key; new sb_secret_ keys go in apikey only
            self.s.headers["Authorization"] = f"Bearer {key}"
        super().__init__(self._post_rpc)

    def _post_rpc(self, name: str, payload: dict, again: bool = True):
        try:
            r = self.s.post(f"{self.rest}/rpc/{name}", data=json.dumps({"payload": payload}, default=str),
                            timeout=120)
        except requests.RequestException as e:
            raise StorageError(f"rpc {name}: {type(e).__name__}: {e}"[:500]) from e
        if r.status_code >= 300:
            if again and name in REPEATABLE and '"57014"' in r.text:       # statement timeout: one more try, later
                time.sleep(RETRY_PAUSE)
                return self._post_rpc(name, payload, again=False)
            raise StorageError(f"rpc {name}: HTTP {r.status_code}: {r.text[:500]}")
        return r.json() if r.text else None
