"""Check the LIVE Supabase project the way an anonymous visitor would.

    SUPABASE_URL=... SUPABASE_PUBLISHABLE_KEY=... python tools/verify_access.py

Uses only the publishable key (what the public dashboard bundle contains) and
no user session. Every table, view and function the project has must refuse
or return nothing, and open sign-up must be switched off. Read-only: it never
writes and never creates an account. Exits 1 on any finding.
"""
import os
import sys

import requests

RELATIONS = ["stores", "sources", "charts", "collection_runs", "chart_snapshots", "chart_entries", "apps",
             "app_snapshots", "app_metrics", "dashboard_users", "watchlist",
             "chart_snapshot_completeness", "chart_freshness", "latest_chart_entries", "latest_complete_chart_entries",
             "storage_usage", "analytics_trends", "analytics_config", "genre_map", "analytics_game_stats",
             "analytics_genre_current", "analytics_game_days", "analytics_game_chart_stats", "analytics_app_profile",
             "analytics_chart_events", "analytics_history_coverage"]
FUNCTIONS = ["start_collection_run", "finish_collection_run", "ingest_chart_snapshot", "ingest_app_snapshots",
             "storage_report", "refresh_analytics", "dashboard_status", "is_dashboard_user"]


def main() -> int:
    url = os.environ["SUPABASE_URL"].rstrip("/")
    key = os.environ["SUPABASE_PUBLISHABLE_KEY"]
    if key.startswith("sb_secret_") or key.startswith("eyJ"):
        print("refusing: this check must run with the publishable key only")
        return 2
    h = {"apikey": key}
    bad = []
    for rel in RELATIONS:
        r = requests.get(f"{url}/rest/v1/{rel}", params={"select": "*", "limit": "1"}, headers=h, timeout=20)
        ok = r.status_code in (401, 403, 404) or (r.status_code == 200 and r.json() == [])
        print(f"GET  {rel:<32} {r.status_code} {'ok' if ok else 'EXPOSED'}")
        if not ok:
            bad.append(rel)
    for fn in FUNCTIONS:
        # an empty payload: refused calls never run; a function that did run would fail validation
        r = requests.post(f"{url}/rest/v1/rpc/{fn}", json={}, headers=h, timeout=20)
        ok = r.status_code in (401, 403, 404)
        print(f"RPC  {fn:<32} {r.status_code} {'ok' if ok else 'CALLABLE'}")
        if not ok:
            bad.append(fn)
    s = requests.get(f"{url}/auth/v1/settings", headers=h, timeout=20)
    signup_off = s.ok and s.json().get("disable_signup") is True
    print(f"AUTH sign-up disabled: {signup_off}")
    if not signup_off:
        bad.append("open sign-up")
    print("RESULT:", "pass" if not bad else f"FAIL {bad}")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
