"""Xiaomi App Store (China): game top list /catTopList/15, ~105 entries over 3 pages.

Ranking methodology is not published; rank = display order (rank_basis 'display_order').
robots.txt Crawl-delay: 5 is enforced by tracker.config.HOST_INTERVALS.
"""
from __future__ import annotations

import re

from bs4 import BeautifulSoup

from ..http import FetchError, HttpClient
from ..models import AppInfo, ChartDef, ChartResult, Entry, SourceOutput, now_utc

STORE = "xiaomi_cn"
BASE = "https://app.xiaomi.com"
MAX_PAGES = 5


def parse_list_page(html: str) -> list[tuple[str, str | None, str | None]]:
    """[(package, name, genre), ...] for every list item, in display order.

    package is None when an item has no app link; it keeps its place so the
    display positions of the other items are not shifted.
    """
    out = []
    for li in BeautifulSoup(html, "lxml").select("ul.applist li"):
        a = li.select_one("a[href*='/details?id=']")
        m = re.search(r"id=([\w.]+)", a["href"]) if a else None
        name = li.select_one("h5 a")
        genre = li.select_one("p.app-desc a")
        out.append((m.group(1) if m else None, name.get_text(strip=True) if name else None,
                    genre.get_text(strip=True) if genre else None))
    return out


def collect(http: HttpClient, charts: list[ChartDef]) -> SourceOutput:
    out = SourceOutput()
    for chart in charts:  # only 'game_top_list'
        collected_at = now_utc()
        rows, error = [], None
        for page in range(1, MAX_PAGES + 1):
            try:
                r = http.get(f"{BASE}/catTopList/15", params={"page": page})
            except FetchError as e:
                error = f"page {page}: {e}"
                break
            items = parse_list_page(r.text)
            if not items:
                break
            rows.extend(items)   # duplicates across pages are left for the validator to reject
        res = ChartResult(chart=chart, collected_at=collected_at, http_status=200 if rows else None,
                          entries=[Entry(n + 1, pkg or "", name) for n, (pkg, name, _) in enumerate(rows)])
        if error:
            res.error = error
            res.status = "partial" if rows else "failed"
        out.results.append(res)
        for pkg, name, genre in rows:
            if not pkg:
                continue
            out.apps.append(AppInfo(store_id=STORE, store_app_id=pkg, country="cn", source_id="xiaomi_html",
                                    collected_at=collected_at, name=name, genre=genre,
                                    store_url=f"{BASE}/details?id={pkg}"))
    return out
