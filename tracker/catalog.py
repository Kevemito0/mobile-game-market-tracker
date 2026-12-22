"""The charts the collectors track.

Must stay identical to supabase/migrations/0002_seed_reference.sql;
tests/test_catalog.py checks that against a real Postgres when one is available.
"""
from __future__ import annotations

from dataclasses import replace

from .config import MAX_RANK, min_complete_rows
from .models import ChartDef

APPLE_COUNTRIES = ["us", "cn", "gb", "de", "fr", "es", "it", "tr", "jp", "kr"]
# Japan and South Korea: comparison markets, ranking lists only (migration 0008; request cap D1)
APPLE_CHART_SUBSET = {"jp": ("top_free", "top_grossing"), "kr": ("top_free", "top_grossing")}
PLAY_COUNTRIES = ["us", "gb", "de", "fr", "es", "it"]   # Google Play does not operate in mainland China

APPLE_CHARTS = {  # chart_type -> (expected_depth, is_ranking)
    "top_free": (100, True),
    "top_paid": (100, True),
    "top_grossing": (100, True),
    "new_releases": (None, False),
}
PLAY_CHARTS = ["top_free", "top_paid", "top_grossing", "new_free", "new_paid"]
TAPTAP_CHARTS = ["hot", "new", "reserve", "pop", "sell", "in_app_event_reserve", "exclusive", "action"]
NINEGAME_CHARTS = ["daily", "weekly", "monthly"]


def build_catalog(enable_appbrain: bool = False) -> list[ChartDef]:
    charts: list[ChartDef] = []
    for c in APPLE_COUNTRIES:
        for t, (depth, ranking) in APPLE_CHARTS.items():
            if c in APPLE_CHART_SUBSET and t not in APPLE_CHART_SUBSET[c]:
                continue
            charts.append(ChartDef(f"apple_app_store:{c}:{t}", "apple_app_store", c, t,
                                   "apple_itunes_rss_legacy", depth, "source", ranking))
    for c in PLAY_COUNTRIES:
        for t in PLAY_CHARTS:
            charts.append(ChartDef(f"google_play:{c}:{t}", "google_play", c, t, "appbrain_web", 100,
                                   "source", True, active=enable_appbrain))
    for t in TAPTAP_CHARTS:
        charts.append(ChartDef(f"taptap_cn:cn:{t}", "taptap_cn", "cn", t, "taptap_html", 10))
    charts.append(ChartDef("xiaomi_cn:cn:game_top_list", "xiaomi_cn", "cn", "game_top_list", "xiaomi_html",
                           105, "display_order"))
    for t in NINEGAME_CHARTS:
        charts.append(ChartDef(f"9game_cn:cn:{t}", "9game_cn", "cn", t, "9game_html", 20, "display_order"))
    # completeness thresholds are source-specific (config.MIN_COMPLETE_ROWS)
    return [replace(c, min_complete_rows=min_complete_rows(c.source_id, c.chart_type),
                    max_rank=MAX_RANK[c.source_id] if c.is_ranking else None) for c in charts]
