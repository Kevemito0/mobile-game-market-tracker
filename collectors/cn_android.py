"""Other Chinese Android stores - robots.txt-compliant HTML PoC collectors.

Each store's ranking is that STORE's ranking only. None of these is a
nationwide China Android ranking, and they must not be merged into one.

Xiaomi App Store (app.xiaomi.com): /catTopList/15 = game top list, about 35
  items per page, 3 pages (~105). robots.txt allows it with Crawl-delay: 5.
  Ranking methodology is not disclosed; rank = display order.
9Game / 九游 (a.9game.cn, Alibaba): /rank/ (daily), /rank/week/, /rank/month/,
  top 20 each. robots.txt disallows query strings, which these paths avoid.

Checked and excluded (see DATA_SOURCE_REPORT.md): Huawei AppGallery (robots.txt
disallows everything but / and /Featured), Tencent MyApp sj.qq.com (blocked by
EdgeOne security, HTTP 567), Bilibili Game (JS-only shell, no server data).
"""
from __future__ import annotations

import re
import time

from bs4 import BeautifulSoup

from . import common
from .common import ChartRecord, TestResult, polite_get, field_coverage, now_iso

XIAOMI = "https://app.xiaomi.com"
NINEGAME = "https://a.9game.cn"


def xiaomi_games(max_pages: int = 5):
    records: list[ChartRecord] = []
    status, total_ms, err = None, 0, None
    collected = now_iso()
    old = common.POLITE_DELAY_S
    common.POLITE_DELAY_S = 5.0  # honour robots.txt Crawl-delay: 5
    try:
        for page in range(1, max_pages + 1):
            r, ms, e = polite_get(f"{XIAOMI}/catTopList/15", params={"page": page})
            total_ms += ms
            status = r.status_code if r is not None else None
            if r is None or not r.ok:
                err = e or f"HTTP {status}"
                break
            items = BeautifulSoup(r.text, "lxml").select("ul.applist li")
            if not items:
                break
            for li in items:
                a = li.select_one("a[href*='/details?id=']")
                if not a:
                    continue
                pkg = re.search(r"id=([\w.]+)", a["href"]).group(1)
                name_a = li.select_one("h5 a")
                genre_a = li.select_one("p.app-desc a")
                records.append(ChartRecord(
                    source="xiaomi_web_html", store="xiaomi_app_store_cn", country="cn",
                    market_scope="Xiaomi App Store China only (NOT nationwide China Android)",
                    chart="xiaomi_game_top_list", rank=len(records) + 1, store_app_id=pkg,
                    name=name_a.get_text(strip=True) if name_a else None,
                    genre=genre_a.get_text(strip=True) if genre_a else None,
                    store_url=f"{XIAOMI}/details?id={pkg}", collected_at=collected,
                    extra={"page": page, "rank_basis": "display order (methodology undisclosed)"},
                ))
    finally:
        common.POLITE_DELAY_S = old
    res = TestResult("xiaomi_web_html", "xiaomi_app_store_cn", "cn", "xiaomi_game_top_list",
                     f"{XIAOMI}/catTopList/15?page=N", 100, bool(records), status, len(records), total_ms,
                     err if not records else None, fields_present=field_coverage(records),
                     notes="Single game top list; no free/paid/grossing split; Crawl-delay 5s honoured")
    return res, records


NINEGAME_CHARTS = {"daily": "/rank/", "weekly": "/rank/week/", "monthly": "/rank/month/"}


def ninegame(chart: str):
    url = NINEGAME + NINEGAME_CHARTS[chart]
    r, ms, err = polite_get(url)
    status = r.status_code if r is not None else None
    records: list[ChartRecord] = []
    collected = now_iso()
    if r is not None and r.ok:
        soup = BeautifulSoup(r.text, "lxml")
        for a in soup.select("a[class^='gameBaseInfo']"):
            name = a.select_one("[class^='gameName']")
            score = a.select_one("[class^='gameScore']")
            tags = [s.get_text(strip=True) for s in a.select("[class^='gameTags'] > span") if s is not score]
            slug = a.get("href", "").rstrip("/").split("/")[-1]
            try:
                rating = float(score.get_text(strip=True)) if score else None
            except ValueError:
                rating = None
            records.append(ChartRecord(
                source="9game_web_html", store="9game_cn", country="cn",
                market_scope="9Game (九游) China only (NOT nationwide China Android)",
                chart=f"9game_{chart}", rank=len(records) + 1, store_app_id=slug,
                name=name.get_text(strip=True) if name else None, rating=rating,
                genre=" / ".join(t for t in tags if t) or None, store_url=a.get("href"), collected_at=collected,
                extra={"rating_scale": "0-10", "rank_basis": "display order"},
            ))
    elif r is not None:
        err = f"HTTP {status}"
    res = TestResult("9game_web_html", "9game_cn", "cn", f"9game_{chart}", url, 100, bool(records), status,
                     len(records), ms, err if not records else None, fields_present=field_coverage(records))
    return res, records
