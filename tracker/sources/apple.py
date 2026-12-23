"""Apple App Store: legacy iTunes RSS (charts) + iTunes Lookup API (enrichment). Decision D1."""
from __future__ import annotations

from ..http import BudgetExceeded, FetchError, HttpClient
from ..models import AppInfo, ChartDef, ChartResult, Entry, SourceOutput, now_utc, parse_iso_date, text_lang, description_lang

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


MAX_SCREENSHOTS = 8
DESCRIPTION_STOREFRONTS = {"us": "en", "gb": "en", "cn": "zh"}   # kept only when the text is in that language


def parse_assets(data: dict, country: str, collected_at) -> list[dict]:
    """Official media (icon, iPhone screenshots) and the store description from Lookup results."""
    out = []
    for r in data.get("results", []):
        if r.get("wrapperType") not in (None, "software") or not r.get("trackId"):
            continue
        media = []
        if r.get("artworkUrl512"):
            media.append({"kind": "icon_large", "url": r["artworkUrl512"], "position": 0})
        for i, u in enumerate((r.get("screenshotUrls") or [])[:MAX_SCREENSHOTS]):
            media.append({"kind": "screenshot", "url": u, "position": i})
        texts = []
        want = DESCRIPTION_STOREFRONTS.get(country)
        if want and r.get("description") and text_lang(r["description"]) == want:
            texts.append({"field": "description", "lang": want, "body": r["description"][:4000]})
        elif r.get("description"):
            # other storefronts: kept with the language it is in (or 'und'); the database stores it
            # only when the game has no description at all (migration 0011)
            lang = description_lang(r["description"])
            if lang:
                texts.append({"field": "description", "lang": lang, "body": r["description"][:4000]})
        if media or texts:
            out.append({"store_id": STORE, "store_app_id": str(r["trackId"]), "country": country,
                        "source_id": "apple_lookup", "collected_at": collected_at.isoformat(),
                        "media": [m for m in media if str(m["url"]).startswith("https://")], "texts": texts})
    return out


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
            raw={**{k: r.get(k) for k in ("bundleId", "sellerName", "sellerUrl", "currentVersionReleaseDate",
                                           "contentAdvisoryRating", "version") if r.get(k) is not None},
                 **({"icon_url": r["artworkUrl100"]} if r.get("artworkUrl100") else {}),
                 # language-independent genre ids, aligned with `tags` (localised names); used by genre_map
                 **({"genre_ids": [str(g) for g in r["genreIds"]]} if r.get("genreIds") else {})},
        ))
    return out


def rotated(countries: list[str], day: int, step: int = 3) -> list[str]:
    """The same storefronts, starting `step` further every day (each one leads once in len() days
    when step and len() have no common factor)."""
    n = len(countries)
    while n and any(step % f == 0 and n % f == 0 for f in range(2, step + 1)):
        step += 1
    k = day * step % n if n else 0
    return countries[k:] + countries[:k]


HOST = "itunes.apple.com"   # capped at 49 requests per run: config.HOST_REQUEST_LIMITS (D1)


DESCRIPTION_REQUESTS = 5     # Lookup calls per run kept for games without any description (of the D1 cap)


def collect(http: HttpClient, charts: list[ChartDef], fresh=None, store=None,
            description_requests: int = DESCRIPTION_REQUESTS) -> SourceOutput:
    """``fresh(country, ids) -> set`` names ids looked up recently in that storefront (metadata
    cache): they are skipped so the request cap covers more apps over consecutive days.
    ``store`` (optional) gives the description queue: games seen in our charts with no description
    yet, looked up in the US storefront first, then where they chart (migration 0011)."""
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
    done: set[tuple[str, str]] = set()
    if store is not None and description_requests > 0 and hasattr(store, "apple_description_queue"):
        done = _description_pass(http, store, out, description_requests)
    # Lookup enrichment: ratings, rating counts, genres for apps seen today, within the
    # per-run cap of decision D1. The HTTP client enforces the cap on every request,
    # retries included; apps past it keep their feed data only.
    # The cap covers only a few storefronts a day, so the first one rotates daily: every
    # storefront gets a rating refresh about weekly (rating growth needs repeated readings of the
    # same game). Within a storefront, chart order (top charts first).
    for country in rotated(list(ids_by_country), now_utc().toordinal()):
        ids = ids_by_country[country]
        if fresh is not None:
            try:
                recent = fresh(country, ids)
            except Exception as e:       # the cache is an optimisation: without it, look everything up
                recent = set()
                out.notes.append(f"apple lookup cache unavailable: {e}"[:200])
            skipped = len([x for x in ids if x in recent])
            ids = [x for x in ids if x not in recent]
            if skipped:
                out.notes.append(f"apple lookup {country}: {skipped} apps looked up recently, skipped (cache)")
        ids = [x for x in ids if (country, x) not in done]
        for i in range(0, len(ids), LOOKUP_BATCH):
            if http.remaining(HOST) <= 0:
                out.notes.append(f"apple lookup {country}: {len(ids) - i} apps not enriched (D1 request cap)")
                break
            try:
                r = http.get(LOOKUP_URL, params={"id": ",".join(ids[i:i + LOOKUP_BATCH]),
                                                 "country": country, "entity": "software"})
                data, t = r.json(), now_utc()
                apps.extend(parse_lookup(data, country, t))
                out.assets.extend(parse_assets(data, country, t))
            except BudgetExceeded:
                out.notes.append(f"apple lookup {country}: {len(ids) - i} apps not enriched (D1 request cap)")
                break
            except (FetchError, ValueError) as e:
                # chart data is kept; enrichment for this country is simply missing today
                out.notes.append(f"apple lookup {country} stopped at id {i}: {e}")
                break
    return out


def _description_pass(http: HttpClient, store, out: SourceOutput, max_requests: int) -> set[tuple[str, str]]:
    """Look up games that have no store description yet, 100 per request, at most `max_requests`
    requests. Each attempt is recorded so a game missing from a storefront is retried weekly, not daily."""
    try:
        queue = store.apple_description_queue(max_requests * LOOKUP_BATCH)
    except Exception as e:      # optional: without the queue the normal lookups still run
        out.notes.append(f"apple description queue unavailable: {e}"[:200])
        return set()
    done: set[tuple[str, str]] = set()
    by_country: dict[str, list[str]] = {}
    for q in queue:
        by_country.setdefault(q["country"], []).append(str(q["store_app_id"]))
    used = found = 0
    for country, ids in by_country.items():
        for i in range(0, len(ids), LOOKUP_BATCH):
            if used >= max_requests or http.remaining(HOST) <= 0:
                out.notes.append(f"apple descriptions: request share used, {len(queue)} queued")
                return done
            batch = ids[i:i + LOOKUP_BATCH]
            try:
                used += 1
                r = http.get(LOOKUP_URL, params={"id": ",".join(batch), "country": country, "entity": "software"})
                data, t = r.json(), now_utc()
            except BudgetExceeded:
                return done
            except (FetchError, ValueError) as e:
                out.notes.append(f"apple descriptions {country}: {e}"[:200])
                return done
            done.update((country, x) for x in batch)
            out.apps.extend(parse_lookup(data, country, t))
            assets = parse_assets(data, country, t)
            found += sum(1 for a in assets if a["texts"])
            out.assets.extend(assets)
            try:
                store.record_description_attempts(country, batch)
            except Exception as e:
                out.notes.append(f"apple description attempts not recorded: {e}"[:200])
    out.notes.append(f"apple descriptions: {used} requests, {found} descriptions found")
    return done
