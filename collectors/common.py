"""Shared helpers for Phase 1 proof-of-concept collectors.

Rules enforced here:
  * Never fabricate values: a field the source does not return stays None.
  * Every record carries the collection timestamp and the source it came from.
  * Requests are polite: identifying User-Agent, timeouts, a fixed delay
    between calls, and no attempt to evade blocking (no proxy rotation,
    no header spoofing beyond a normal UA, no CAPTCHA solving).
"""
from __future__ import annotations

import json
import time
from dataclasses import dataclass, field, asdict
from datetime import datetime, timezone
from typing import Any

import requests

USER_AGENT = (
    "MobileGameMarketTracker-PoC/0.1 (data-source validation; "
    "low-volume research collector)"
)
DEFAULT_TIMEOUT = 30
POLITE_DELAY_S = 1.5  # seconds between requests to the same host

COUNTRIES = ["us", "cn", "gb", "de", "fr", "es", "it"]

_session = requests.Session()
_session.headers.update({"User-Agent": USER_AGENT, "Accept": "application/json, text/html;q=0.9, */*;q=0.5"})
_last_call: dict[str, float] = {}


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def polite_get(url: str, *, params: dict | None = None, headers: dict | None = None,
               timeout: int = DEFAULT_TIMEOUT) -> tuple[requests.Response | None, float, str | None]:
    """GET with per-host throttling. Returns (response, latency_ms, error)."""
    host = requests.utils.urlparse(url).netloc
    wait = POLITE_DELAY_S - (time.monotonic() - _last_call.get(host, 0))
    if wait > 0:
        time.sleep(wait)
    t0 = time.monotonic()
    try:
        r = _session.get(url, params=params, headers=headers, timeout=timeout)
        err = None
    except requests.RequestException as e:  # network / proxy / TLS errors
        r, err = None, f"{type(e).__name__}: {e}"[:300]
    _last_call[host] = time.monotonic()
    return r, round((time.monotonic() - t0) * 1000), err


def polite_post(url: str, *, data: Any = None, params: dict | None = None,
                headers: dict | None = None, timeout: int = DEFAULT_TIMEOUT):
    host = requests.utils.urlparse(url).netloc
    wait = POLITE_DELAY_S - (time.monotonic() - _last_call.get(host, 0))
    if wait > 0:
        time.sleep(wait)
    t0 = time.monotonic()
    try:
        r = _session.post(url, data=data, params=params, headers=headers, timeout=timeout)
        err = None
    except requests.RequestException as e:
        r, err = None, f"{type(e).__name__}: {e}"[:300]
    _last_call[host] = time.monotonic()
    return r, round((time.monotonic() - t0) * 1000), err


@dataclass
class ChartRecord:
    """One ranked entry. None means 'not provided by this source' (never guessed)."""
    source: str
    store: str
    country: str          # ISO-3166 alpha-2 lower-case, or 'cn-taptap' style market id
    market_scope: str     # e.g. 'national-store' or 'single-store (TapTap only)'
    chart: str
    rank: int
    store_app_id: str | None
    name: str | None
    developer: str | None = None
    genre: str | None = None
    release_date: str | None = None
    rating: float | None = None
    review_count: int | None = None
    store_url: str | None = None
    collected_at: str = field(default_factory=now_iso)
    data_type: str = "actual"  # actual | estimated  (unavailable == field is None)
    extra: dict = field(default_factory=dict)

    def to_dict(self):
        return asdict(self)


@dataclass
class TestResult:
    source: str
    store: str
    country: str
    chart: str
    url: str
    requested: int
    ok: bool
    http_status: int | None
    count: int
    latency_ms: float
    error: str | None
    tested_at: str = field(default_factory=now_iso)
    fields_present: dict = field(default_factory=dict)
    notes: str = ""

    def to_dict(self):
        return asdict(self)


TRACKED_FIELDS = ["store_app_id", "name", "developer", "rank", "country", "chart", "genre",
                  "release_date", "rating", "review_count", "store_url", "collected_at"]


def field_coverage(records: list[ChartRecord]) -> dict:
    """Fraction of records where each tracked field is non-null."""
    if not records:
        return {f: 0.0 for f in TRACKED_FIELDS}
    out = {}
    for f in TRACKED_FIELDS:
        n = sum(1 for r in records if getattr(r, f) not in (None, ""))
        out[f] = round(n / len(records), 3)
    return out


def write_json(path: str, obj: Any):
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(obj, fh, ensure_ascii=False, indent=2, default=str)
