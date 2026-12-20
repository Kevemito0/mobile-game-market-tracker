"""Where collected data goes.

SupabaseStore writes through Supabase's REST API (PostgREST) with the
service-role key, which only ever comes from the environment.
JsonStore writes one JSON file per run, for dry runs and local testing.
"""
from __future__ import annotations

import json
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
                     "charts": [], "apps": []}
        return 0

    def save_chart(self, run_id: int, res: ChartResult):
        self.data["charts"].append({
            "chart_id": res.chart.chart_id, "collected_at": res.collected_at.isoformat(), "status": res.status,
            "http_status": res.http_status, "source_updated": res.source_updated, "error": res.error,
            "warnings": res.warnings, "entries": [e.__dict__ for e in res.entries]})

    def save_apps(self, run_id: int, apps: list[AppInfo]):
        self.data["apps"].extend(a.to_row() for a in apps)

    def finish_run(self, run_id: int, status: str, stats: dict) -> str:
        self.data.update(finished_at=now_utc().isoformat(), status=status, stats=stats)
        os.makedirs(self.out_dir, exist_ok=True)
        path = os.path.join(self.out_dir, f"run_{datetime.now(timezone.utc):%Y%m%dT%H%M%SZ}.json")
        with open(path, "w", encoding="utf-8") as fh:
            json.dump(self.data, fh, ensure_ascii=False, indent=1, default=str)
        return path


class SupabaseStore:
    BATCH = 500

    def __init__(self, url: str, key: str, session=None):
        if not url or not key:
            raise StorageError("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set")
        self.rest = url.rstrip("/") + "/rest/v1"
        self.s = session or requests.Session()
        self.s.headers.update({"apikey": key, "Content-Type": "application/json"})
        if key.startswith("eyJ"):   # legacy JWT service_role key; new sb_secret_ keys go in apikey only
            self.s.headers["Authorization"] = f"Bearer {key}"
        self._app_ids: dict[tuple[str, str], int] = {}

    def _req(self, method: str, path: str, *, json_body=None, params=None, prefer: str | None = None):
        headers = {"Prefer": prefer} if prefer else {}
        r = self.s.request(method, f"{self.rest}/{path}", json=json_body, params=params, headers=headers, timeout=60)
        if r.status_code >= 300:
            raise StorageError(f"{method} {path}: HTTP {r.status_code}: {r.text[:500]}")
        return r.json() if r.text else None

    def start_run(self, trigger: str, code_version: str | None) -> int:
        rows = self._req("POST", "collection_runs", json_body=[{"trigger": trigger, "code_version": code_version}],
                         prefer="return=representation")
        return rows[0]["run_id"]

    def _ensure_apps(self, pairs: set[tuple[str, str]]):
        todo = [p for p in pairs if p not in self._app_ids]
        now = now_utc().isoformat()
        for i in range(0, len(todo), self.BATCH):
            body = [{"store_id": s, "store_app_id": a, "last_seen_at": now} for s, a in todo[i:i + self.BATCH]]
            rows = self._req("POST", "apps", json_body=body, params={"on_conflict": "store_id,store_app_id"},
                             prefer="resolution=merge-duplicates,return=representation")
            for r in rows:
                self._app_ids[(r["store_id"], r["store_app_id"])] = r["app_id"]

    def save_chart(self, run_id: int, res: ChartResult):
        store = res.chart.store_id
        self._ensure_apps({(store, e.store_app_id) for e in res.entries})
        snap = self._req("POST", "chart_snapshots", prefer="return=representation", json_body=[{
            "run_id": run_id, "chart_id": res.chart.chart_id, "collected_at": res.collected_at.isoformat(),
            "status": res.status, "http_status": res.http_status, "entry_count": len(res.entries),
            "source_updated": res.source_updated,
            "error": "; ".join(x for x in [res.error] + res.warnings if x) or None}])[0]
        rows = [{"snapshot_id": snap["snapshot_id"], "rank": e.rank,
                 "app_id": self._app_ids[(store, e.store_app_id)], "name": e.name} for e in res.entries]
        for i in range(0, len(rows), self.BATCH):
            self._req("POST", "chart_entries", json_body=rows[i:i + self.BATCH], prefer="return=minimal")

    def save_apps(self, run_id: int, apps: list[AppInfo]):
        self._ensure_apps({(a.store_id, a.store_app_id) for a in apps})
        rows = []
        for a in apps:
            row = a.to_row()
            row["app_id"] = self._app_ids[(a.store_id, a.store_app_id)]
            row["run_id"] = run_id
            del row["store_id"], row["store_app_id"]
            rows.append(row)
        for i in range(0, len(rows), self.BATCH):
            self._req("POST", "app_snapshots", json_body=rows[i:i + self.BATCH], prefer="return=minimal")

    def finish_run(self, run_id: int, status: str, stats: dict) -> str:
        self._req("PATCH", "collection_runs", params={"run_id": f"eq.{run_id}"}, prefer="return=minimal",
                  json_body={"finished_at": now_utc().isoformat(), "status": status, "stats": stats})
        return f"collection_runs.run_id={run_id}"
