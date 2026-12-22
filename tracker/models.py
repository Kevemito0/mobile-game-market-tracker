"""Data shapes shared by sources, validation and storage.

None always means "the source did not provide it". Estimated values go in
AppInfo.estimates, never in the actual-value fields.
"""
from __future__ import annotations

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


def parse_iso_date(value: str | None) -> date | None:
    """'2023-04-11T00:00:00-07:00' or '2023-04-11T07:00:00Z' -> date(2023, 4, 11). Calendar date as given."""
    if not value or len(value) < 10:
        return None
    try:
        return date.fromisoformat(value[:10])
    except ValueError:
        return None
