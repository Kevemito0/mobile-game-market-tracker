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
             "analytics_chart_events", "analytics_history_coverage",
             # 0007: external market intelligence
             "external_sources", "external_reports", "external_metrics", "external_metrics_full",
             "mechanic_vocab", "game_mechanics",
             # 0008: media, texts, translations, dataset import, release discovery
             "app_media", "app_texts", "text_translations", "external_source_hosts", "external_metric_defs",
             "external_subjects", "game_releases", "game_release_sources", "app_names_en", "app_descriptions_en",
             "label_translations", "game_releases_full",
             # 0010: Google Play
             "featured_pages", "featured_collections", "featured_entries", "store_probes", "cross_store_links",
             "featured_latest", "play_latest", "cross_store_games", "ios_chart_play_coverage",
             # 0011: Phase 3B
             "app_localized_names", "app_description_any", "description_coverage", "description_attempts",
             "app_genre_main", "app_tags", "genre_subgenres", "loop_templates", "app_store_release",
             "release_calendar", "release_verification", "genre_release_stats", "external_match_suggestions",
             "external_match_open", "game_catalog",
             # 0012
             "app_rating_history",
             # 0013: precomputed per-game tables and the original definitions
             "cache_app_genre", "cache_app_profile", "cache_app_names", "cache_genre_main", "cache_store_release",
             "dashboard_cache_status", "analytics_app_genre_live", "analytics_app_profile_live", "app_names_en_live",
             "app_genre_main_live", "app_store_release_live",
             # 0014
             "cache_new_entries", "analytics_new_entries_live",
             # 0015 game intelligence
             "intel_taxonomy", "intel_config", "intel_runs", "intel_embeddings", "intel_classifications", "intel_official",
             "intel_reviews", "intel_verified_games", "intel_attr_stats", "intel_cluster_runs", "intel_clusters",
             "intel_cluster_members", "intel_eval", "intel_main_genre", "intel_manual_latest", "intel_game_attributes",
             "intel_review_queue", "intel_coverage", "intel_manual_quality", "intel_official_quality",
             "intel_clusters_latest", "intel_eval_latest",
             # 0019 mechanic intelligence
             "mech_items", "mech_concepts", "mech_breakdown", "mech_status", "mech_runs", "mech_itemsets", "mech_rules",
             "mech_pairs", "mech_concept_map", "mech_rules_latest", "mech_pairs_latest", "mech_itemsets_latest",
             # 0021 market gaps and review infrastructure
             "intel_derivation_rules", "gap_feasibility", "gap_profile", "gap_runs", "gap_segments", "gap_findings",
             "gap_segments_latest", "gap_findings_latest", "app_reviews", "review_aspects", "review_aspect_stats",
             # 0022 data integrity
             "gap_runs_valid", "intel_verification_queue",
             # 0025 opportunity scores and personal rows
             "genre_list_rotation",
             "trend_configs", "trend_chart_days", "trend_runs", "trend_runs_valid", "trend_segments", "trend_segments_latest", "trend_games", "trend_games_latest", "trend_ids",
             "trend_days", "trend_state", "trend_events", "trend_forecasts", "trend_forecast_errors", "trend_alerts", "trend_alert_state",
             "score_configs", "score_runs", "score_runs_valid", "opportunities", "opportunities_latest", "opportunity_history",
             "opportunity_snapshots", "opportunity_watch", "opportunity_notes", "opportunity_feedback",
             # 0026 estimates, snapshots, training data, review gate
             "bayes_configs", "opportunity_bayes", "opportunity_bayes_latest", "opportunity_ids", "opportunity_days", "opportunity_outcomes",
             "training_fields", "training_labels", "training_games", "training_horizons", "training_outcomes", "training_readiness",
             "review_sources", "review_labels",
             # 0024 genre lists
             "genre_lists", "genre_list_snapshots", "genre_list_entries",
             # 0029-0031 storage budget, discovery, companies, history of knowledge, review queue, imports, checks
             "dataset_config", "intel_passages", "storage_daily", "discovery_cohorts", "app_cohorts", "discovery_log", "app_first_cohort", "discovery_only_apps",
             "app_developer_ids", "company_accounts", "app_accounts", "company_relations", "company_relations_open", "company_stats", "taxonomy_versions", "attr_ids",
             "trait_versions", "review_queue", "import_batches", "import_rows", "external_metric_audit", "quality_checks", "quality_findings", "health_daily", "health_report",
             # 0035 page data and private workspace
             "lab_vectors", "lab_profiles", "lab_concepts", "lab_versions", "lab_experiments", "lab_feedback", "taste_models",   # 0038, 0039
             "view_data", "market_briefings", "user_prefs", "research_folders", "research_items", "preference_events",
             # 0036 history of the map
             "projection_runs"]
FUNCTIONS = ["taste_activate", "taste_reset", "taste_similar", "preference_event_stamp", "lab_profile_log", "preference_copy", "taste_model_guard", "intel_review_stamp", "lab_similar", "lab_refresh", "lab_concept_change", "lab_experiment_change", "replay_chart", "replay_day", "similarity_matrix", "atlas_context", "view_store", "briefing_store", "briefing_context", "search_refresh", "research_item_log", "storage_snapshot", "storage_status", "cohort_refresh", "ingest_related", "related_due", "store_developer_ids", "company_refresh", "company_decide", "trait_snapshot",
             "traits_known_on", "leakage_checks", "text_labels_page", "relabel_texts", "review_queue_build", "quick_review_cards", "quick_review_submit", "import_preview", "import_run",
             "import_undo", "import_decide", "quality_refresh", "health_refresh", "trend_ingest", "trend_panel", "trend_context", "trend_links", "trend_store", "trend_integrity",
             "start_collection_run", "finish_collection_run", "ingest_chart_snapshot", "ingest_app_snapshots",
             "storage_report", "refresh_analytics", "dashboard_status", "is_dashboard_user",
             "can_import_external", "import_external_report", "delete_external_report", "record_game_mechanic",
             "delete_game_mechanic", "opportunity_genre_inputs",
             "ingest_app_assets", "apple_lookups_fresh", "translation_queue", "store_translations",
             "import_external_dataset", "link_external_game",
             "ingest_featured", "store_play_probes", "play_probe_queue", "play_details_due", "set_cross_store_link",
             "apple_description_queue", "record_description_attempts", "refresh_external_matches",
             "decide_external_match", "refresh_external_matches_now", "similar_games",
             "analytics_genre_history", "analytics_genre_by_country", "analytics_release_counts",
             "analytics_entries_after_release", "analytics_rank_movement", "analytics_country_games", "analytics_coverage",
             "refresh_dashboard_cache",
             "can_review_intel", "intel_similar_games", "intel_review", "intel_sync_taxonomy", "intel_refresh_official",
             "intel_start_run", "intel_finish_run", "intel_work", "intel_store_embeddings", "intel_store_classifications",
             "intel_embeddings_page", "intel_labels", "intel_store_attr_stats", "intel_store_clusters", "intel_store_eval",
             "intel_snapshot_quality", "mech_refresh", "mech_transactions", "mech_store_results", "mech_combo",
             "intel_derive_rules", "gap_concepts", "gap_slots", "gap_context", "gap_store_results", "gap_apply_feasibility",
             "score_context", "score_cohort", "score_series", "score_rating_growth", "score_integrity", "score_store", "score_config_add",
             "bayes_context", "bayes_integrity", "training_step",
             "gap_edit", "ingest_reviews", "gap_integrity", "gap_store_queue", "pipeline_health", "store_description_queue",
             "ingest_genre_list", "genre_list_queue"]
# real argument names, so a refused call is refused for permission, not for a wrong signature
BODIES = {"dashboard_status": {}, "is_dashboard_user": {}, "can_import_external": {}, "opportunity_genre_inputs": {},
          "delete_external_report": {"p_report_id": 0}, "delete_game_mechanic": {"p_mechanic_id": 0}}


def _msg(r) -> str:
    try:
        return str(r.json().get("message", ""))[:80]
    except Exception:
        return r.text[:80]


def main() -> int:
    url = os.environ["SUPABASE_URL"].rstrip("/")
    key = os.environ["SUPABASE_PUBLISHABLE_KEY"]
    if key.startswith("sb_secret_") or key.startswith("eyJ"):
        print("refusing: this check must run with the publishable key only")
        return 2
    h = {"apikey": key}
    # The key itself must work, or every refusal below would prove nothing.
    probe = requests.get(f"{url}/auth/v1/settings", headers=h, timeout=20)
    if not probe.ok:
        print(f"INCONCLUSIVE: the publishable key was rejected ({probe.status_code} {_msg(probe)})")
        return 1
    bad = []
    for rel in RELATIONS:
        r = requests.get(f"{url}/rest/v1/{rel}", params={"select": "*", "limit": "1"}, headers=h, timeout=20)
        denied = r.status_code in (401, 403) and "Invalid API key" not in r.text
        ok = denied or r.status_code == 404 or (r.status_code == 200 and r.json() == [])
        print(f"GET  {rel:<32} {r.status_code} {'ok' if ok else 'EXPOSED'}  {_msg(r)}")
        if not ok:
            bad.append(rel)
    for fn in FUNCTIONS:
        # the real signature: refused calls never run (a call that ran would fail on the empty payload)
        body = BODIES.get(fn, {"payload": {}})
        r = requests.post(f"{url}/rest/v1/rpc/{fn}", json=body, headers=h, timeout=20)
        # 404 = function not installed yet (e.g. before migration 0007): nothing to call
        ok = (r.status_code in (401, 403) and "Invalid API key" not in r.text) or r.status_code == 404
        print(f"RPC  {fn:<32} {r.status_code} {'ok' if ok else 'CALLABLE'}  {_msg(r)}")
        if not ok:
            bad.append(fn)
    signup_off = probe.json().get("disable_signup") is True
    print(f"AUTH sign-up disabled: {signup_off}")
    if not signup_off:
        bad.append("open sign-up")
    print("RESULT:", "pass" if not bad else f"FAIL {bad}")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
