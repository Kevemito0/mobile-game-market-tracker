"""TapTap China (taptap.cn) PoC collector - robots.txt-compliant HTML only.

FINDING: TapTap's ranking JSON API lives under /webapiv2/, which
taptap.cn/robots.txt disallows ('Disallow: /webapiv2/'), so it is NOT used.
The server-rendered /top/<chart> HTML pages (allowed) each show a 'deck' of
4 chart columns with the TOP 10 entries per chart. Visiting several /top/
pages covers ~9 charts. App detail pages (/app/<id>, allowed) expose
schema.org JSON-LD with publisher, genre tags, rating (1-10), rating count,
and download count.

SCOPE WARNING: TapTap rankings describe TapTap users only. They are NOT
nationwide China Android rankings (China's Android market is split across
Huawei, Xiaomi, OPPO, vivo, Tencent MyApp, TapTap, Bilibili and others).
"""
from __future__ import annotations

import json
import re

from bs4 import BeautifulSoup

from .common import ChartRecord, TestResult, polite_get, field_coverage, now_iso

BASE = "https://www.taptap.cn"
PAGES = ["/top/download", "/top/reserve", "/top/played", "/top/sell"]
CHART_NAMES = {"hot": "热门榜 Hot", "reserve": "预约榜 Pre-registration", "pop": "热玩榜 Most played",
               "new": "新品榜 New releases", "sell": "热卖榜 Best-selling (paid)",
               "in_app_event_reserve": "新版本榜 New version", "exclusive": "独家榜 Exclusive",
               "action": "动作榜 Action genre"}
SCOPE = "TapTap China platform only (NOT nationwide China Android)"


def charts():
    """Fetch the allowed /top/ pages; return (test_results, {chart: [records]})."""
    by_chart: dict[str, list[ChartRecord]] = {}
    page_results = []
    for path in PAGES:
        r, ms, err = polite_get(BASE + path)
        status = r.status_code if r is not None else None
        found = {}
        if r is not None and r.ok:
            soup = BeautifulSoup(r.text, "lxml")
            collected = now_iso()
            for card in soup.select("a.ranking-card"):
                anchor = card.get("data-scroll-restore-anchor", "")
                chart, _, app_id = anchor.partition(":")
                if not chart or not app_id:
                    m = re.search(r"/app/(\d+)", card.get("href", ""))
                    app_id = m.group(1) if m else None
                rank_el = card.select_one(".ranking-card__rank-number")
                title_el = card.select_one(".ranking-card__title")
                rating_el = card.select_one(".tap-rating__number")
                hint_el = card.select_one(".ranking-card__hint")
                plat_el = card.select_one(".ranking-card__platform-tag")
                tags = [t.get_text(strip=True) for t in card.select("[class*='ranking-card__tag']") if t.get_text(strip=True)]
                try:
                    rating = float(rating_el.get_text(strip=True)) if rating_el else None
                except ValueError:
                    rating = None
                rank = int(rank_el.get_text(strip=True)) if rank_el and rank_el.get_text(strip=True).isdigit() else None
                lst = by_chart.setdefault(chart, [])
                if any(x.store_app_id == app_id for x in lst):
                    continue  # same chart column seen on another /top/ page
                lst.append(ChartRecord(
                    source="taptap_cn_html", store="taptap_cn", country="cn", market_scope=SCOPE,
                    chart=f"taptap_{chart}", rank=rank if rank is not None else len(lst) + 1,
                    store_app_id=app_id, name=title_el.get_text(strip=True) if title_el else None,
                    rating=rating, store_url=f"{BASE}/app/{app_id}", collected_at=collected,
                    extra={"rating_scale": "1-10", "hint": hint_el.get_text(" ", strip=True) if hint_el else None,
                           "platform_tag": plat_el.get_text(strip=True) if plat_el else None,
                           "card_tags": tags or None, "found_on_page": path,
                           "rank_from_card": rank is not None},
                ))
                found[chart] = found.get(chart, 0) + 1
        page_results.append({"page": BASE + path, "http_status": status, "latency_ms": ms,
                             "error": err, "chart_columns_found": found})
    results = []
    for chart, recs in by_chart.items():
        results.append(TestResult("taptap_cn_html", "taptap_cn", "cn", f"taptap_{chart}", BASE + "/top/*", 100,
                                  bool(recs), 200, len(recs), 0, None, fields_present=field_coverage(recs),
                                  notes=f"{CHART_NAMES.get(chart, chart)}; HTML shows top 10 only; "
                                        f"deeper ranks need /webapiv2/ (robots-disallowed)").to_dict())
    return results, by_chart, page_results


def details(app_id: str):
    """Parse schema.org JSON-LD from the public app page."""
    r, ms, err = polite_get(f"{BASE}/app/{app_id}")
    if r is None or not r.ok:
        return None, err or f"HTTP {r.status_code}"
    soup = BeautifulSoup(r.text, "lxml")
    for sc in soup.select('script[type="application/ld+json"]'):
        try:
            d = json.loads(sc.get_text())
        except ValueError:
            continue
        if "VideoGame" in str(d.get("@type")) or "MobileApplication" in str(d.get("@type")):
            agg = d.get("aggregateRating") or {}
            return {
                "publisher": (d.get("publisher") or {}).get("name"),
                "author": (d.get("author") or {}).get("name"),
                "genre": d.get("genre"), "sub_category": d.get("applicationSubCategory"),
                "rating": agg.get("ratingValue"), "rating_count": agg.get("ratingCount"),
                "download_count": (d.get("interactionStatistic") or {}).get("userInteractionCount"),
                "date_published": d.get("datePublished"), "date_modified": d.get("dateModified"),
                "price": (d.get("offers") or {}).get("price"),
                "currency": (d.get("offers") or {}).get("priceCurrency"),
            }, None
    return None, "No VideoGame JSON-LD block found"


def enrich(records: list[ChartRecord], max_apps: int = 3):
    stats = {"attempted": 0, "ok": 0, "errors": []}
    for rec in records[:max_apps]:
        stats["attempted"] += 1
        d, err = details(rec.store_app_id)
        if not d:
            stats["errors"].append(f"{rec.store_app_id}: {err}")
            continue
        stats["ok"] += 1
        rec.developer = d["publisher"] or d["author"]
        rec.genre = ", ".join(d["genre"]) if isinstance(d["genre"], list) else d["genre"]
        rec.rating = d["rating"] if d["rating"] is not None else rec.rating
        rec.review_count = d["rating_count"]
        # datePublished on TapTap equals dateModified in tests -> NOT treated as release date
        rec.extra.update({"jsonld": d, "release_date_note": "TapTap JSON-LD datePublished appears to track "
                          "the latest update, so release_date is left empty"})
    return stats
