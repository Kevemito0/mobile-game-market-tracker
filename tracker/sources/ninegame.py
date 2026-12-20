"""9Game / 九游 (China): daily, weekly and monthly rankings, 20 each.

Paths only; robots.txt disallows query strings. Rank = display order.
"""
from __future__ import annotations

from bs4 import BeautifulSoup

from ..http import FetchError, HttpClient
from ..models import AppInfo, ChartDef, ChartResult, Entry, SourceOutput, now_utc

STORE = "9game_cn"
BASE = "https://a.9game.cn"
PATHS = {"daily": "/rank/", "weekly": "/rank/week/", "monthly": "/rank/month/"}


def parse_rank_page(html: str) -> list[dict]:
    out = []
    for a in BeautifulSoup(html, "lxml").select("a[class^='gameBaseInfo']"):
        slug = a.get("href", "").rstrip("/").split("/")[-1] or None   # None keeps its place
        name = a.select_one("[class^='gameName']")
        score = a.select_one("[class^='gameScore']")
        tags = [s.get_text(strip=True) for s in a.select("[class^='gameTags'] > span")
                if s is not score and s.get_text(strip=True)]
        try:
            rating = float(score.get_text(strip=True)) if score else None
        except ValueError:
            rating = None
        out.append({"slug": slug, "name": name.get_text(strip=True) if name else None, "rating": rating,
                    "tags": [t.strip() for tag in tags for t in tag.split("·") if t.strip()] or None,
                    "url": a.get("href")})
    return out


def collect(http: HttpClient, charts: list[ChartDef]) -> SourceOutput:
    out = SourceOutput()
    for chart in charts:
        collected_at = now_utc()
        try:
            rows = parse_rank_page(http.get(BASE + PATHS[chart.chart_type]).text)
        except FetchError as e:
            out.results.append(ChartResult(chart=chart, collected_at=collected_at, status="failed",
                                           error=str(e), http_status=e.status))
            continue
        out.results.append(ChartResult(chart=chart, collected_at=collected_at, http_status=200,
                                       entries=[Entry(n + 1, r["slug"] or "", r["name"]) for n, r in enumerate(rows)]))
        for r in rows:
            if not r["slug"]:
                continue
            out.apps.append(AppInfo(store_id=STORE, store_app_id=r["slug"], country="cn", source_id="9game_html",
                                    collected_at=collected_at, name=r["name"], tags=r["tags"],
                                    rating=r["rating"], rating_scale_max=10 if r["rating"] is not None else None,
                                    store_url=r["url"]))
    return out
