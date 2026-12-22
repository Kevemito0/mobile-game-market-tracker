"""Apple App Store: legacy iTunes RSS (charts) + iTunes Lookup API (enrichment). Decision D1."""
from __future__ import annotations

from ..http import BudgetExceeded, FetchError, HttpClient
from ..models import AppInfo, ChartDef, ChartResult, Entry, SourceOutput, now_utc, parse_iso_date

STORE = "apple_app_store"
GAMES_GENRE_ID = "6014"
FEEDS = {
    "top_free": "topfreeapplications",
    "top_paid": "toppaidapplications",
    "top_grossing": "topgrossingapplications",
    "new_releases": "newapplications",   # ignores the genre filter; filtered to games below
}
LOOKUP_URL = "https://itunes.apple.com/lookup"
LOOKUP_BATCH = 100


def _g(d, *keys):
    for k in keys:
        if not isinstance(d, dict):
            return None
        d = d.get(k)
    return d


def _float(v):
    try:
        return float(v) if v not in (None, "") else None
    except (TypeError, ValueError):
        return None


def feed_url(country: str, chart_type: str, limit: int = 100) -> str:
    return f"https://itunes.apple.com/{country}/rss/{FEEDS[chart_type]}/limit={limit}/genre={GAMES_GENRE_ID}/json"


def parse_rss(data: dict, chart: ChartDef, collected_at) -> tuple[list[Entry], list[AppInfo], str | None]:
    entries_raw = _g(data, "feed", "entry") or []
    if isinstance(entries_raw, dict):
        entries_raw = [entries_raw]
    entries, apps = [], []
    for position, e in enumerate(entries_raw, start=1):
        app_id = _g(e, "id", "attributes", "im:id")
        genre_id = _g(e, "category", "attributes", "im:id")
        if chart.chart_type == "new_releases" and genre_id != GAMES_GENRE_ID:
            continue  # the new-apps feed is all genres
        name = _g(e, "im:name", "label")
        # rank = position in Apple's feed. In the new-releases list (filtered to games)
        # this leaves gaps where non-game apps were; they are kept, not closed up.
        entries.append(Entry(rank=position, store_app_id=str(app_id or ""), name=name))
        if not app_id:
            continue   # the validator drops and reports the row
        released_raw = _g(e, "im:releaseDate", "label")
        apps.append(AppInfo(
            store_id=STORE, store_app_id=str(app_id), country=chart.country,
            source_id="apple_itunes_rss_legacy", collected_at=collected_at,
            name=name, developer=_g(e, "im:artist", "label"),
            genre=_g(e, "category", "attributes", "label"), genre_id=genre_id,
            release_date=parse_iso_date(released_raw), release_date_raw=released_raw,
            price=_float(_g(e, "im:price", "attributes", "amount")),
            currency=_g(e, "im:price", "attributes", "currency"),
            store_url=_g(e, "id", "label"),
            raw={"bundle_id": _g(e, "id", "attributes", "im:bundleId")},
        ))
    return entries, apps, _g(data, "feed", "updated", "label")


def parse_lookup(data: dict, country: str, collected_at) -> list[AppInfo]:
    out = []
    for r in data.get("results", []):
        if r.get("wrapperType") not in (None, "software") or not r.get("trackId"):
            continue
        released_raw = r.get("releaseDate")
        rating = r.get("averageUserRating")
        out.append(AppInfo(
            store_id=STORE, store_app_id=str(r["trackId"]), country=country, source_id="apple_lookup",
            collected_at=collected_at, name=r.get("trackName"), developer=r.get("artistName"),
            genre=r.get("primaryGenreName"),
            genre_id=str(r["primaryGenreId"]) if r.get("primaryGenreId") is not None else None,
            tags=r.get("genres") or None,
            release_date=parse_iso_date(released_raw), release_date_raw=released_raw,
            rating=float(rating) if rating is not None else None,
            rating_scale_max=5 if rating is not None else None,
            rating_count=r.get("userRatingCount"),   # Apple exposes rating count, not written reviews
            price=r.get("price"), currency=r.get("currency"), store_url=r.get("trackViewUrl"),
            raw={**{k: r.get(k) for k in ("bundleId", "sellerName", "currentVersionReleaseDate",
                                           "contentAdvisoryRating", "version") if r.get(k) is not None},
                 **({"icon_url": r["artworkUrl100"]} if r.get("artworkUrl100") else {}),
                 # language-independent genre ids, aligned with `tags` (localised names); used by genre_map
                 **({"genre_ids": [str(g) for g in r["genreIds"]]} if r.get("genreIds") else {})},
        ))
    return out


HOST = "itunes.apple.com"   # capped at 49 requests per run: config.HOST_REQUEST_LIMITS (D1)


def collect(http: HttpClient, charts: list[ChartDef]) -> SourceOutput:
    out = SourceOutput()
    results, apps = out.results, out.apps
    ids_by_country: dict[str, list[str]] = {}
    for chart in charts:
        collected_at = now_utc()
        res = ChartResult(chart=chart, collected_at=collected_at)
        try:
            r = http.get(feed_url(chart.country, chart.chart_type))
            res.http_status = r.status_code
            entries, chart_apps, res.source_updated = parse_rss(r.json(), chart, collected_at)
            res.entries = entries
            apps.extend(chart_apps)
            seen = ids_by_country.setdefault(chart.country, [])
            seen.extend(e.store_app_id for e in entries if e.store_app_id not in seen)
        except (FetchError, ValueError) as e:
            res.status, res.error = "failed", str(e)
            res.http_status = getattr(e, "status", None)
        results.append(res)
    # Lookup enrichment: ratings, rating counts, genres for apps seen today, within the
    # per-run cap of decision D1. The HTTP client enforces the cap on every request,
    # retries included; apps past it keep their feed data only.
    for country, ids in ids_by_country.items():
        for i in range(0, len(ids), LOOKUP_BATCH):
            if http.remaining(HOST) <= 0:
                out.notes.append(f"apple lookup {country}: {len(ids) - i} apps not enriched (D1 request cap)")
                break
            try:
                r = http.get(LOOKUP_URL, params={"id": ",".join(ids[i:i + LOOKUP_BATCH]),
                                                 "country": country, "entity": "software"})
                apps.extend(parse_lookup(r.json(), country, now_utc()))
            except BudgetExceeded:
                out.notes.append(f"apple lookup {country}: {len(ids) - i} apps not enriched (D1 request cap)")
                break
            except (FetchError, ValueError) as e:
                # chart data is kept; enrichment for this country is simply missing today
                out.notes.append(f"apple lookup {country} stopped at id {i}: {e}")
                break
    return out
