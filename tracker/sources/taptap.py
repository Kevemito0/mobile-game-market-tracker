"""TapTap China: /top/* ranking pages (top 10 per chart) + /app/<id> JSON-LD.

/webapiv2/ is disallowed by robots.txt and is never called. Rankings describe
TapTap users only, never nationwide China Android (decision D2).
"""
from __future__ import annotations

import json
import re

from bs4 import BeautifulSoup

from ..http import FetchError, HttpClient
from ..models import AppInfo, ChartDef, ChartResult, Entry, SourceOutput, now_utc, text_lang

STORE = "taptap_cn"
BASE = "https://www.taptap.cn"
# Each page shows a deck of 4 chart columns; together these cover all 8 charts.
PAGES = ["/top/download", "/top/reserve", "/top/played", "/top/sell"]


def _float(v):
    try:
        return float(v) if v not in (None, "") else None
    except (TypeError, ValueError):
        return None


def parse_top_page(html: str) -> dict[str, list[tuple[Entry, float | None, str | None]]]:
    """Return {chart_type: [(entry, rating_out_of_10, hint), ...]} for every chart column on the page."""
    soup = BeautifulSoup(html, "lxml")
    charts: dict[str, list] = {}
    for card in soup.select("a.ranking-card"):
        chart_type, _, app_id = card.get("data-scroll-restore-anchor", "").partition(":")
        if not chart_type or not app_id:
            continue
        rows = charts.setdefault(chart_type, [])
        rank_el = card.select_one(".ranking-card__rank-number")
        rank_txt = rank_el.get_text(strip=True) if rank_el else ""
        title = card.select_one(".ranking-card__title")
        rating = card.select_one(".tap-rating__number")
        hint = card.select_one(".ranking-card__hint")
        rows.append((
            # rank 0 = the card shows no rank number; the validator drops and reports it
            Entry(rank=int(rank_txt) if rank_txt.isdigit() else 0, store_app_id=app_id,
                  name=title.get_text(strip=True) if title else None),
            _float(rating.get_text(strip=True)) if rating else None,
            hint.get_text(" ", strip=True) if hint else None,
        ))
    return charts


def parse_app_page(html: str) -> dict | None:
    soup = BeautifulSoup(html, "lxml")
    for sc in soup.select('script[type="application/ld+json"]'):
        try:
            d = json.loads(sc.get_text())
        except ValueError:
            continue
        types = d.get("@type")
        types = types if isinstance(types, list) else [types]
        if not ({"VideoGame", "MobileApplication"} & set(types)):
            continue
        agg = d.get("aggregateRating") or {}
        genre = d.get("genre")
        return {
            "name": d.get("name"),
            "developer": (d.get("author") or {}).get("name") or (d.get("publisher") or {}).get("name"),
            "publisher": (d.get("publisher") or {}).get("name"),
            "tags": genre if isinstance(genre, list) else ([genre] if genre else None),
            "sub_category": d.get("applicationSubCategory"),
            "rating": _float(agg.get("ratingValue")),
            "rating_max": _float(agg.get("bestRating")),
            "rating_count": agg.get("ratingCount"),
            "download_count": (d.get("interactionStatistic") or {}).get("userInteractionCount"),
            "price": _float((d.get("offers") or {}).get("price")),
            "currency": (d.get("offers") or {}).get("priceCurrency"),
            # datePublished always equals dateModified in tests: it is NOT a release date.
            "date_published": d.get("datePublished"),
            "icon_url": d.get("image") if isinstance(d.get("image"), str) else None,
            "screenshots": [x.get("url") for x in (d.get("screenshot") or []) if isinstance(x, dict)
                            and str(x.get("url", "")).startswith("https://")][:8],
            "description": d.get("description") if isinstance(d.get("description"), str) else None,
        }
    return None


def collect(http: HttpClient, charts: list[ChartDef], max_details: int = 80) -> SourceOutput:
    out = SourceOutput()
    wanted = {c.chart_type: c for c in charts}
    found: dict[str, list] = {}
    when: dict[str, object] = {}
    page_errors = []
    for path in PAGES:
        try:
            r = http.get(BASE + path)
        except FetchError as e:
            page_errors.append(f"{path}: {e}")
            continue
        t = now_utc()
        for chart_type, rows in parse_top_page(r.text).items():
            if chart_type not in found:          # first page that shows a column wins
                found[chart_type], when[chart_type] = rows, t
    for chart_type, chart in wanted.items():
        rows = found.get(chart_type)
        if not rows:
            out.results.append(ChartResult(chart=chart, collected_at=now_utc(), status="failed",
                                           error="chart column not found on /top/ pages"
                                                 + (f" ({'; '.join(page_errors)})" if page_errors else "")))
            continue
        out.results.append(ChartResult(chart=chart, collected_at=when[chart_type], http_status=200,
                                       entries=[e for e, _, _ in rows]))
        for e, rating, hint in rows:
            out.apps.append(AppInfo(store_id=STORE, store_app_id=e.store_app_id, country="cn",
                                    source_id="taptap_html", collected_at=when[chart_type], name=e.name,
                                    rating=rating, rating_scale_max=10 if rating is not None else None,
                                    store_url=f"{BASE}/app/{e.store_app_id}",
                                    raw={"hint": hint} if hint else {}))
    # Detail pages: developer, tags, rating count.
    ids = list(dict.fromkeys(a.store_app_id for a in out.apps if a.store_app_id))
    for app_id in ids[:max_details]:
        try:
            d = parse_app_page(http.get(f"{BASE}/app/{app_id}").text)
        except FetchError as e:
            out.notes.append(f"taptap details stopped at {app_id}: {e}")
            break
        if not d:
            out.notes.append(f"taptap details {app_id}: no JSON-LD")
            continue
        out.apps.append(AppInfo(
            store_id=STORE, store_app_id=app_id, country="cn", source_id="taptap_html", collected_at=now_utc(),
            name=d["name"], developer=d["developer"], genre=d["sub_category"], tags=d["tags"],
            rating=d["rating"], rating_scale_max=d["rating_max"] or (10 if d["rating"] is not None else None),
            rating_count=d["rating_count"], price=d["price"], currency=d["currency"],
            store_url=f"{BASE}/app/{app_id}",
            raw={k: d[k] for k in ("publisher", "download_count", "date_published", "icon_url") if d.get(k) is not None},
        ))
        media = [{"kind": "screenshot", "url": u, "position": i} for i, u in enumerate(d["screenshots"])]
        if (d.get("icon_url") or "").startswith("https://"):
            media.append({"kind": "icon", "url": d["icon_url"], "position": 0})
        texts = ([{"field": "description", "lang": "zh", "body": d["description"][:4000]}]
                 if text_lang(d["description"]) == "zh" else [])
        if media or texts:
            out.assets.append({"store_id": STORE, "store_app_id": app_id, "country": "cn", "source_id": "taptap_html",
                               "collected_at": now_utc().isoformat(), "media": media, "texts": texts})
    if len(ids) > max_details:
        out.notes.append(f"taptap details capped at {max_details} of {len(ids)} apps")
    return out
