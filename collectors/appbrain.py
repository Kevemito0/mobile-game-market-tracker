"""AppBrain PoC probe.

AppBrain (appbrain.com) mirrors Google Play rankings on public web pages,
e.g. /stats/google-play-rankings/top_free/game/us. Its documented API is a
commercial product. This probe checks robots.txt FIRST and only fetches a
ranking page if robots.txt permits it for generic user agents. It never
retries around a block, challenge page, or CAPTCHA.
"""
from __future__ import annotations

from urllib import robotparser

from bs4 import BeautifulSoup

from .common import ChartRecord, TestResult, polite_get, field_coverage, now_iso, USER_AGENT

BASE = "https://www.appbrain.com"
COUNTRY_TITLES = {"us": "United States", "gb": "United Kingdom", "de": "Germany", "fr": "France",
                  "es": "Spain", "it": "Italy", "cn": "China"}
CHARTS = {"top_free": "top_free", "top_paid": "top_paid", "top_grossing": "top_grossing",
          "top_new_free": "top_new_free", "top_new_paid": "top_new_paid"}


_ROBOTS_CACHE: dict = {}


def robots_allows(path: str) -> tuple[bool | None, str]:
    if "r" not in _ROBOTS_CACHE:
        _ROBOTS_CACHE["r"] = polite_get(f"{BASE}/robots.txt")
    r, _, err = _ROBOTS_CACHE["r"]
    if r is None or not r.ok:
        return None, f"robots.txt unavailable: {err or r.status_code}"
    rp = robotparser.RobotFileParser()
    rp.parse(r.text.splitlines())
    return rp.can_fetch(USER_AGENT, BASE + path), r.text[:2000]


def chart(country: str, chart_key: str):
    path = f"/stats/google-play-rankings/{CHARTS[chart_key]}/game/{country}"
    url = BASE + path
    allowed, robots = robots_allows(path)
    if allowed is False:
        return TestResult("appbrain_web", "google_play (via AppBrain)", country, chart_key, url, 100, False,
                          None, 0, 0, "Disallowed by robots.txt - not fetched", notes=robots[:500]), []
    r, ms, err = polite_get(url)
    status = r.status_code if r is not None else None
    records: list[ChartRecord] = []
    collected = now_iso()
    if r is not None and r.ok:
        soup = BeautifulSoup(r.text, "lxml")
        title = soup.title.get_text(strip=True) if soup.title else ""
        expected = COUNTRY_TITLES.get(country, country)
        if expected not in title:
            # AppBrain silently serves the US chart for unsupported countries: never store it as this country
            return TestResult("appbrain_web", "google_play (via AppBrain)", country, chart_key, url, 100, False,
                              r.status_code, 0, ms, f"Country not supported: page title is '{title}' "
                              f"(silent fallback) - records discarded", notes=f"robots_allows={allowed}"), []
        if soup.find(string=lambda s: s and ("captcha" in s.lower() or "verify you are human" in s.lower())):
            err = "Bot-challenge page returned - stopped (no bypass attempted)"
        for row in soup.select("table tr"):
            rank_td = row.select_one("td.ranking-rank")
            app_a = row.select_one("td.ranking-app-cell > a[href*='/app/']")
            if not rank_td or not app_a:
                continue
            pkg = app_a.get("href", "").rstrip("/").split("/")[-1]
            dev_a = row.select_one(".ranking-app-cell-creator a")
            rating_sp = row.select_one("td.ranking-rating-cell span")
            plain = [td.get_text(" ", strip=True) for td in row.find_all("td", recursive=False)
                     if not td.get("class")]
            change_td = row.find_all("td", recursive=False)[1]
            try:
                rating = float(rating_sp.get_text(strip=True)) if rating_sp else None
            except ValueError:
                rating = None
            records.append(ChartRecord(
                source="appbrain_web", store="google_play", country=country,
                market_scope="Google Play storefront as mirrored by AppBrain (third party)", chart=chart_key,
                rank=int(rank_td.get_text(strip=True)), store_app_id=pkg, name=app_a.get_text(strip=True) or None,
                developer=dev_a.get_text(strip=True) if dev_a else None, rating=rating,
                store_url=f"https://play.google.com/store/apps/details?id={pkg}", collected_at=collected,
                data_type="actual (third-party mirror)",
                extra={"rank_change": change_td.get_text(strip=True), "change_class": change_td.get("class"),
                       "installs_total_estimate": plain[0] if len(plain) > 0 else None,
                       "installs_recent_estimate": plain[1] if len(plain) > 1 else None},
            ))
        if not records and not err:
            err = "Page fetched but no ranking rows parsed (JS-rendered, layout changed, or gated)"
    elif r is not None:
        err = f"HTTP {status}: {r.text[:200]}"
    res = TestResult("appbrain_web", "google_play (via AppBrain)", country, chart_key, url, 100, bool(records),
                     status, len(records), ms, err if not records else None, fields_present=field_coverage(records),
                     notes=f"robots_allows={allowed}")
    return res, records
