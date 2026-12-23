"""Data shapes shared by sources, validation and storage.

None always means "the source did not provide it". Estimated values go in
AppInfo.estimates, never in the actual-value fields.
"""
from __future__ import annotations

import re

from dataclasses import dataclass, field, asdict
from datetime import date, datetime, timezone


def now_utc() -> datetime:
    return datetime.now(timezone.utc).replace(microsecond=0)


@dataclass(frozen=True)
class ChartDef:
    chart_id: str
    store_id: str
    country: str
    chart_type: str
    source_id: str
    expected_depth: int | None
    rank_basis: str = "source"          # 'source' | 'display_order'
    is_ranking: bool = True
    active: bool = True
    min_complete_rows: int = 1          # fewer rows than this -> 'partial' (config.MIN_COMPLETE_ROWS)
    max_rank: int | None = None         # ranks above this are impossible -> rejected (config.MAX_RANK)


@dataclass
class Entry:
    rank: int
    store_app_id: str
    name: str | None = None


@dataclass
class ChartResult:
    chart: ChartDef
    collected_at: datetime
    status: str = "ok"                  # ok | partial | failed
    entries: list[Entry] = field(default_factory=list)
    http_status: int | None = None
    source_updated: str | None = None
    error: str | None = None
    warnings: list[str] = field(default_factory=list)


@dataclass
class AppInfo:
    store_id: str
    store_app_id: str
    country: str
    source_id: str
    collected_at: datetime
    name: str | None = None
    developer: str | None = None
    genre: str | None = None
    genre_id: str | None = None
    tags: list[str] | None = None
    release_date: date | None = None
    release_date_raw: str | None = None
    rating: float | None = None
    rating_scale_max: float | None = None
    rating_count: int | None = None
    review_count: int | None = None
    price: float | None = None
    currency: str | None = None
    store_url: str | None = None
    estimates: dict = field(default_factory=dict)
    raw: dict = field(default_factory=dict)

    def to_row(self) -> dict:
        d = asdict(self)
        d["collected_at"] = self.collected_at.isoformat()
        d["release_date"] = self.release_date.isoformat() if self.release_date else None
        return d


@dataclass
class SourceOutput:
    results: list[ChartResult] = field(default_factory=list)
    apps: list[AppInfo] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)   # non-fatal problems, e.g. enrichment skipped
    # official store media and texts: [{store_id, store_app_id, country, source_id, collected_at,
    #                                    media: [{kind, url, position}], texts: [{field, lang, body}]}]
    assets: list[dict] = field(default_factory=list)
    # genre lists (0024): positions within one genre, stored apart from the charts
    genre_lists: list[ChartResult] = field(default_factory=list)
    # Google Play editorial collections per country: [{store_id, country, collected_at, status, error,
    #   collections: [{key, kind, title, subtitle, items: [{store_app_id, name, genre, developer, icon}]}]}]
    featured: list[dict] = field(default_factory=list)
    # iOS bundle id -> Play package probe results: [{apple_app_id, bundle_id, outcome, play_app_id?,
    #   status?, evidence?}]
    links: list[dict] = field(default_factory=list)


def parse_iso_date(value: str | None) -> date | None:
    """'2023-04-11T00:00:00-07:00' or '2023-04-11T07:00:00Z' -> date(2023, 4, 11). Calendar date as given."""
    if not value or len(value) < 10:
        return None
    try:
        return date.fromisoformat(value[:10])
    except ValueError:
        return None


_CJK = re.compile(r"[\u3400-\u9fff\uf900-\ufaff]")
_KANA_HANGUL = re.compile(r"[\u3040-\u30ff\u31f0-\u31ff\uac00-\ud7af\u1100-\u11ff]")


def text_lang(text: str | None) -> str | None:
    """'zh' when a text is mostly Chinese, 'en' when it has no CJK at all, else None (not guessed)."""
    if not text or not text.strip():
        return None
    letters = [c for c in text if c.isalpha()]
    if not letters or _KANA_HANGUL.search(text):
        return None
    cjk = sum(1 for c in letters if _CJK.match(c))
    if cjk / len(letters) >= 0.3:
        return "zh"
    if cjk == 0 and all(ord(c) < 0x250 for c in letters):
        # Turkish letters, or many accented letters in a long text, mean another language: not guessed.
        # (A name such as 'Pokémon GO' stays English.)
        if any(c in "ğĞşŞıİ" for c in letters):
            return None
        accented = sum(1 for c in letters if ord(c) > 0x7f)
        return None if len(letters) >= 200 and accented / len(letters) >= 0.01 else "en"
    return None


_HANGUL = re.compile(r"[\uac00-\ud7af]")
_KANA = re.compile(r"[\u3040-\u30ff]")


def description_lang(text: str | None) -> str | None:
    """Language tag for a store description: 'en' / 'zh' as text_lang, 'ko' / 'ja' from their own
    scripts, 'und' (not identified) for anything else. Never guessed from the storefront."""
    if not text or not text.strip():
        return None
    lang = text_lang(text)
    if lang:
        return lang
    letters = [c for c in text if c.isalpha()]
    if letters and sum(1 for c in letters if _HANGUL.match(c)) / len(letters) >= 0.3:
        return "ko"
    if letters and sum(1 for c in letters if _KANA.match(c) or _CJK.match(c)) / len(letters) >= 0.3 and _KANA.search(text):
        return "ja"
    return "und"
