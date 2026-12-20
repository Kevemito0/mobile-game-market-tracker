"""Runtime settings. Secrets come only from environment variables."""
from __future__ import annotations

import os
from dataclasses import dataclass, field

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

# Paths that robots.txt disallows for crawlers but which the project uses by
# explicit decision D1 (documented Apple feeds/API, low volume).
ROBOTS_EXEMPT: dict[str, tuple[str, ...]] = {
    "itunes.apple.com": ("/us/rss/", "/cn/rss/", "/gb/rss/", "/de/rss/", "/fr/rss/", "/es/rss/", "/it/rss/", "/lookup"),
}


@dataclass
class Settings:
    supabase_url: str | None = field(default_factory=lambda: os.environ.get("SUPABASE_URL") or None)
    supabase_key: str | None = field(default_factory=lambda: os.environ.get("SUPABASE_SERVICE_ROLE_KEY") or None)
    # AppBrain stays off until its terms of use are confirmed (DECISIONS.md D3).
    enable_appbrain: bool = field(default_factory=lambda: os.environ.get("ENABLE_APPBRAIN", "").lower() in ("1", "true", "yes"))
    timeout_s: int = 30
    max_retries: int = 2
    taptap_max_details: int = 80
