"""Runtime settings. Secrets come only from environment variables."""
from __future__ import annotations

import os
from dataclasses import dataclass, field
from datetime import date

USER_AGENT = "MobileGameMarketTracker/0.2 (low-volume daily chart collector)"

# Minimum seconds between two requests to the same host.
HOST_INTERVALS: dict[str, float] = {
    "itunes.apple.com": 3.5,      # <= ~17 calls/min, under Apple's ~20/min guidance (D1)
    "www.taptap.cn": 2.0,
    "app.xiaomi.com": 5.0,        # robots.txt Crawl-delay: 5
    "a.9game.cn": 2.0,
    "www.appbrain.com": 10.0,     # 429 seen at 1.5 s in Phase 1
    "play.google.com": 2.0,
}
DEFAULT_INTERVAL = 2.0

# Supabase Free plan database limit is 500 MB. Past this size every run adds a
# warning to its notes: time to archive old months (HARDENING.md, storage strategy).
STORAGE_WARN_BYTES = 350 * 1024 * 1024

# Hard cap on requests to a host in one run, counting retries and robots.txt.
# itunes.apple.com: decision D1 ("under 50 requests per daily run").
HOST_REQUEST_LIMITS: dict[str, int] = {
    "itunes.apple.com": 49,
}

# Pilot approved 2026-12-23 (D1): App Store Top Free by game genre, US only, inside the cap above.
# It ends by itself; going on needs a new decision.
GENRE_LISTS_PER_DAY = 5
GENRE_PILOT_LAST_DAY = date(2026, 12, 30)

# Rows a chart must have to count as complete ('ok'); fewer rows -> 'partial'.
# Set per source from what each source actually serves (Phase 1 + live runs):
#   Apple RSS top charts: 100 requested; a few apps pulled from sale can leave 98-99.
#   Apple new releases: a release list of varying length; any games at all is complete.
#   TapTap /top/ pages: always exactly 10 cards per chart.
#   Xiaomi game top list: ~105 over 3 pages; fewer than 100 means a page went missing.
#   9Game ranking pages: always 20.
#   AppBrain: 100 per page; same tolerance as Apple.
MIN_COMPLETE_ROWS: dict[str, dict[str, int]] = {   # source_id -> chart_type ("*" = any) -> rows
    "apple_itunes_rss_legacy": {"*": 95, "new_releases": 1},
    "taptap_html": {"*": 10},
    "xiaomi_html": {"*": 100},
    "9game_html": {"*": 20},
    "appbrain_web": {"*": 95},
}


# Highest rank a chart can have. A rank above it is impossible for that source
# and the row is rejected. None = the depth varies (Xiaomi list length).
#   Apple RSS: limit=100, so feed positions 1-100 (new releases included).
#   TapTap /top/: 10 cards. 9Game: 20 rows. AppBrain: 100 rows.
# Applies to ranking charts only (catalog.py); release lists keep raw feed positions.
MAX_RANK: dict[str, int | None] = {
    "apple_itunes_rss_legacy": 100,
    "taptap_html": 10,
    "xiaomi_html": None,
    "9game_html": 20,
    "appbrain_web": 100,
}


def min_complete_rows(source_id: str, chart_type: str) -> int:
    rule = MIN_COMPLETE_ROWS[source_id]
    return rule.get(chart_type, rule["*"])

# Paths that robots.txt disallows for crawlers but which the project uses by
# explicit decision D1 (documented Apple feeds/API, low volume).
ROBOTS_EXEMPT: dict[str, tuple[str, ...]] = {
    "itunes.apple.com": ("/us/rss/", "/cn/rss/", "/gb/rss/", "/de/rss/", "/fr/rss/", "/es/rss/", "/it/rss/",
                         "/tr/rss/", "/jp/rss/", "/kr/rss/", "/lookup"),
}


@dataclass
class Settings:
    supabase_url: str | None = field(default_factory=lambda: os.environ.get("SUPABASE_URL") or None)
    supabase_key: str | None = field(default_factory=lambda: os.environ.get("SUPABASE_SERVICE_ROLE_KEY") or None)
    # AppBrain stays off until its terms of use are confirmed (DECISIONS.md D3).
    enable_appbrain: bool = field(default_factory=lambda: os.environ.get("ENABLE_APPBRAIN", "").lower() in ("1", "true", "yes"))
    # Google Play (detail pages + editorial lists; charts are not collectable, see google_play.py)
    play_max_details: int = field(default_factory=lambda: int(os.environ.get("PLAY_MAX_DETAILS", "120")))
    play_max_probes: int = field(default_factory=lambda: int(os.environ.get("PLAY_MAX_PROBES", "130")))
    timeout_s: int = 30
    max_retries: int = 2
    taptap_max_details: int = 80
    # Xiaomi detail pages (game description) per run; 5 s apart (robots.txt Crawl-delay)
    xiaomi_max_details: int = field(default_factory=lambda: int(os.environ.get("XIAOMI_MAX_DETAILS", "40")))
