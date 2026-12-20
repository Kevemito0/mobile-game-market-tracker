"""Apple App Store collectors (all official, free, unauthenticated).

1. Legacy iTunes RSS (itunes.apple.com/{cc}/rss/...): supports a genre filter
   (6014 = Games) and Top Free / Top Paid / Top Grossing / New feeds.
2. Apple Marketing Tools RSS v2 (rss.applemarketingtools.com): official
   successor, but app feeds are ALL apps (no games filter) and only
   top-free / top-paid.
3. iTunes Lookup API (itunes.apple.com/lookup): enrichment by app id
   (genre, release date, rating, rating count, developer, URL).
"""
from __future__ import annotations

from .common import ChartRecord, TestResult, polite_get, field_coverage, now_iso

GAMES_GENRE_ID = 6014

# chart key -> legacy feed name
LEGACY_FEEDS = {
    "top_free": "topfreeapplications",
    "top_paid": "toppaidapplications",
    "top_grossing": "topgrossingapplications",
    "new_apps": "newapplications",
    "new_free": "newfreeapplications",
    "new_paid": "newpaidapplications",
    "top_free_ipad": "topfreeipadapplications",
    "top_paid_ipad": "toppaidipadapplications",
    "top_grossing_ipad": "topgrossingipadapplications",
}


def _lbl(d, *keys):
    for k in keys:
        if not isinstance(d, dict):
            return None
        d = d.get(k)
    return d


def legacy_rss(country: str, chart: str, limit: int = 100, genre: int | None = GAMES_GENRE_ID):
    feed = LEGACY_FEEDS[chart]
    g = f"/genre={genre}" if genre else ""
    url = f"https://itunes.apple.com/{country}/rss/{feed}/limit={limit}{g}/json"
    r, ms, err = polite_get(url)
    records: list[ChartRecord] = []
    status = r.status_code if r is not None else None
    collected = now_iso()
    if r is not None and r.ok:
        try:
            data = r.json()
            entries = _lbl(data, "feed", "entry") or []
            if isinstance(entries, dict):  # single entry case
                entries = [entries]
            for i, e in enumerate(entries, start=1):
                records.append(ChartRecord(
                    source="apple_itunes_rss_legacy", store="apple_app_store", country=country,
                    market_scope="national App Store storefront (iPhone)" if "ipad" not in chart else "national App Store storefront (iPad)",
                    chart=chart, rank=i,
                    store_app_id=_lbl(e, "id", "attributes", "im:id"),
                    name=_lbl(e, "im:name", "label"),
                    developer=_lbl(e, "im:artist", "label"),
                    genre=_lbl(e, "category", "attributes", "label"),
                    release_date=_lbl(e, "im:releaseDate", "label"),
                    store_url=_lbl(e, "id", "label"),
                    collected_at=collected,
                    extra={"price": _lbl(e, "im:price", "attributes", "amount"),
                           "currency": _lbl(e, "im:price", "attributes", "currency"),
                           "bundle_id": _lbl(e, "id", "attributes", "im:bundleId"),
                           "feed_updated": _lbl(data, "feed", "updated", "label")},
                ))
        except ValueError as e:
            err = f"JSON decode error: {e}"
    ok = bool(records)
    res = TestResult("apple_itunes_rss_legacy", "apple_app_store", country, chart, url, limit, ok,
                     status, len(records), ms, err if not ok else None,
                     fields_present=field_coverage(records))
    if r is not None and not r.ok:
        res.error = f"HTTP {r.status_code}: {r.text[:200]}"
    return res, records


V2_CHARTS = {"top_free": "top-free", "top_paid": "top-paid"}


def marketing_rss_v2(country: str, chart: str, limit: int = 100):
    url = f"https://rss.applemarketingtools.com/api/v2/{country}/apps/{V2_CHARTS[chart]}/{limit}/apps.json"
    r, ms, err = polite_get(url)
    records: list[ChartRecord] = []
    status = r.status_code if r is not None else None
    collected = now_iso()
    if r is not None and r.ok:
        try:
            data = r.json()
            for i, e in enumerate(data.get("feed", {}).get("results", []), start=1):
                genres = [g.get("name") for g in e.get("genres", []) if isinstance(g, dict)]
                records.append(ChartRecord(
                    source="apple_marketing_rss_v2", store="apple_app_store", country=country,
                    market_scope="national App Store storefront (ALL apps, not games-only)",
                    chart=chart + "_all_apps", rank=i, store_app_id=e.get("id"), name=e.get("name"),
                    developer=e.get("artistName"), genre=", ".join(genres) or None,
                    release_date=e.get("releaseDate"), store_url=e.get("url"), collected_at=collected,
                    extra={"feed_updated": data.get("feed", {}).get("updated")},
                ))
        except ValueError as e:
            err = f"JSON decode error: {e}"
    ok = bool(records)
    res = TestResult("apple_marketing_rss_v2", "apple_app_store", country, chart + "_all_apps", url, limit,
                     ok, status, len(records), ms, err if not ok else None,
                     fields_present=field_coverage(records))
    if r is not None and not r.ok:
        res.error = f"HTTP {r.status_code}: {r.text[:200]}"
    return res, records


def lookup(ids: list[str], country: str):
    """iTunes Lookup API. Returns (dict id->result, http_status, latency_ms, error)."""
    url = "https://itunes.apple.com/lookup"
    out, status, total_ms, err = {}, None, 0, None
    for i in range(0, len(ids), 100):
        chunk = ids[i:i + 100]
        r, ms, e = polite_get(url, params={"id": ",".join(chunk), "country": country, "entity": "software"})
        total_ms += ms
        status = r.status_code if r is not None else None
        if r is None or not r.ok:
            err = e or f"HTTP {status}: {r.text[:200] if r is not None else ''}"
            break
        for item in r.json().get("results", []):
            out[str(item.get("trackId"))] = item
    return out, status, total_ms, err


def enrich_with_lookup(records: list[ChartRecord], country: str):
    """Fill rating / review_count (and missing genre/date) from Lookup. Actual data only."""
    found, status, ms, err = lookup([r.store_app_id for r in records if r.store_app_id], country)
    for rec in records:
        item = found.get(str(rec.store_app_id))
        if not item:
            continue
        rec.rating = item.get("averageUserRating")
        rec.review_count = item.get("userRatingCount")  # rating count (Apple does not expose written-review count)
        rec.genre = rec.genre or item.get("primaryGenreName")
        rec.release_date = rec.release_date or item.get("releaseDate")
        rec.developer = rec.developer or item.get("artistName")
        rec.extra.update({
            "lookup_genres": item.get("genres"),
            "lookup_release_date": item.get("releaseDate"),
            "current_version_release_date": item.get("currentVersionReleaseDate"),
            "rating_current_version": item.get("averageUserRatingForCurrentVersion"),
            "rating_count_current_version": item.get("userRatingCountForCurrentVersion"),
            "seller_name": item.get("sellerName"),
            "content_rating": item.get("contentAdvisoryRating"),
        })
    return {"requested": len(records), "matched": len(found), "http_status": status,
            "latency_ms": ms, "error": err}
