"""Google Play charts via AppBrain's public ranking pages.

DISABLED by default (DECISIONS.md D3) until AppBrain's terms of use are
confirmed. Enable with ENABLE_APPBRAIN=1 only after that check.
AppBrain silently serves the US chart for unsupported countries, so every page
title is checked against the requested country.
"""
from __future__ import annotations

from bs4 import BeautifulSoup

from ..http import FetchError, HttpClient
from ..models import AppInfo, ChartDef, ChartResult, Entry, SourceOutput, now_utc

STORE = "google_play"
BASE = "https://www.appbrain.com"
COUNTRY_TITLES = {"us": "United States", "gb": "United Kingdom", "de": "Germany", "fr": "France",
                  "es": "Spain", "it": "Italy"}
CHART_PATHS = {"top_free": "top_free", "top_paid": "top_paid", "top_grossing": "top_grossing",
               "new_free": "top_new_free", "new_paid": "top_new_paid"}


class CountryMismatch(ValueError):
    pass


def parse_ranking_page(html: str, country: str) -> list[dict]:
    soup = BeautifulSoup(html, "lxml")
    title = soup.title.get_text(strip=True) if soup.title else ""
    expected = COUNTRY_TITLES.get(country)
    if not expected or expected not in title:
        raise CountryMismatch(f"page title '{title}' does not match country '{country}' (silent fallback)")
    rows = []
    for tr in soup.select("table tr"):
        rank_td = tr.select_one("td.ranking-rank")
        app_a = tr.select_one("td.ranking-app-cell > a[href*='/app/']")
        if not rank_td or not app_a or not rank_td.get_text(strip=True).isdigit():
            continue
        dev = tr.select_one(".ranking-app-cell-creator a")
        rating_sp = tr.select_one("td.ranking-rating-cell span")
        plain = [td.get_text(" ", strip=True) for td in tr.find_all("td", recursive=False) if not td.get("class")]
        try:
            rating = float(rating_sp.get_text(strip=True)) if rating_sp else None
        except ValueError:
            rating = None
        rows.append({
            "rank": int(rank_td.get_text(strip=True)),
            "package": app_a.get("href", "").rstrip("/").split("/")[-1],
            "name": app_a.get_text(strip=True) or None,
            "developer": dev.get_text(strip=True) if dev else None,
            "rating": rating,
            # AppBrain's install figures are rounded estimates, never actual counts.
            "installs_total": plain[0] if len(plain) > 0 else None,
            "installs_recent": plain[1] if len(plain) > 1 else None,
        })
    return rows


def collect(http: HttpClient, charts: list[ChartDef]) -> SourceOutput:
    out = SourceOutput()
    for chart in charts:
        collected_at = now_utc()
        url = f"{BASE}/stats/google-play-rankings/{CHART_PATHS[chart.chart_type]}/game/{chart.country}"
        try:
            rows = parse_ranking_page(http.get(url).text, chart.country)
        except (FetchError, CountryMismatch) as e:
            out.results.append(ChartResult(chart=chart, collected_at=collected_at, status="failed",
                                           error=str(e), http_status=getattr(e, "status", None)))
            continue
        out.results.append(ChartResult(chart=chart, collected_at=collected_at, http_status=200,
                                       entries=[Entry(r["rank"], r["package"], r["name"]) for r in rows]))
        for r in rows:
            estimates = {k: r[k] for k in ("installs_total", "installs_recent") if r[k]}
            out.apps.append(AppInfo(store_id=STORE, store_app_id=r["package"], country=chart.country,
                                    source_id="appbrain_web", collected_at=collected_at, name=r["name"],
                                    developer=r["developer"], rating=r["rating"],
                                    rating_scale_max=5 if r["rating"] is not None else None,
                                    store_url=f"https://play.google.com/store/apps/details?id={r['package']}",
                                    estimates=estimates))
    return out
