"""Google Play PoC collector (robots.txt-compliant subset only).

FINDING: Google offers NO public API for Play Store charts (the Google Play
Developer API only covers apps you own). The Play website's Top charts tabs
are populated client-side through /_/PlayStoreUi/data/batchexecute, and
play.google.com/robots.txt has 'Disallow: /_'. This project therefore does NOT
call that endpoint. The public /store/games HTML (allowed) was verified to
contain only the tab definitions, not the ranked entries (see chart_probe()).

What IS used: public app detail pages (/store/apps/details, allowed by
robots.txt) for metadata enrichment of apps found through other sources.
"""
from __future__ import annotations

import json
import re

from .common import ChartRecord, TestResult, polite_get, now_iso

BASE = "https://play.google.com"


def _path(obj, *p):
    for k in p:
        try:
            obj = obj[k]
        except (IndexError, KeyError, TypeError):
            return None
    return obj


def _ds_blocks(html: str) -> dict:
    ds = {}
    for block in _SCRIPT_RE.findall(html):
        k, v = _KEY_RE.search(block), _VAL_RE.search(block)
        if k and v:
            try:
                ds[k.group(1)] = json.loads(v.group(1))
            except ValueError:
                pass
    return ds


def _app_ids(o, acc):
    if isinstance(o, list):
        if len(o) == 2 and isinstance(o[0], str) and o[1] == 7 and "." in o[0]:
            acc.append(o[0])
            return acc
        for e in o:
            _app_ids(e, acc)
    return acc


def chart_probe(country: str, chart_param: str = "apps_topselling_paid"):
    """Fetch the public /store/games page and report whether ranked chart entries are embedded."""
    url = f"{BASE}/store/games"
    r, ms, err = polite_get(url, params={"hl": "en", "gl": country.upper(), "chart": chart_param})
    status = r.status_code if r is not None else None
    tabs, clusters = [], []
    if r is not None and r.ok:
        blocks = _path(_ds_blocks(r.text), "ds:4", 0, 1) or []
        for i, c in enumerate(blocks):
            s = json.dumps(c)
            tabs += re.findall(r'\[2, "(apps_[a-z_]+)", "GAME"\]', s)
            ids = _app_ids(c, [])
            if ids:
                clusters.append({"cluster": i, "n_apps": len(ids), "first_ids": ids[:3]})
    res = TestResult("google_play_web_html", "google_play", country, chart_param, url, 100, False, status, 0, ms,
                     err or "Top charts tab IDs present but ranked entries are NOT in the HTML; they load via "
                            "/_/PlayStoreUi/data/batchexecute which robots.txt disallows ('Disallow: /_'). Not fetched.",
                     notes=json.dumps({"tabs_found": sorted(set(tabs)), "other_clusters": clusters})[:1500])
    return res


_SCRIPT_RE = re.compile(r">AF_initDataCallback[\s\S]*?</script")
_KEY_RE = re.compile(r"(ds:.*?)'")
_VAL_RE = re.compile(r"data:([\s\S]*?), sideChannel: \{\}\}\);</")


def details(app_id: str, country: str, lang: str = "en"):
    """Fetch public details page; extract genre, release date, rating, rating/review counts, installs."""
    url = f"{BASE}/store/apps/details"
    r, ms, err = polite_get(url, params={"id": app_id, "hl": lang, "gl": country})
    if r is None or not r.ok:
        return None, (r.status_code if r is not None else None), ms, err or f"HTTP {r.status_code}"
    d = _path(_ds_blocks(r.text), "ds:5", 1, 2)
    if d is None:
        return None, r.status_code, ms, "ds:5 block not found"
    return {
        "title": _path(d, 0, 0), "developer": _path(d, 68, 0), "genre": _path(d, 79, 0, 0, 0),
        "genre_id": _path(d, 79, 0, 0, 2), "released": _path(d, 10, 0), "score": _path(d, 51, 0, 1),
        "ratings": _path(d, 51, 2, 1), "reviews": _path(d, 51, 3, 1), "installs": _path(d, 13, 0),
        "min_installs": _path(d, 13, 1), "updated_epoch": _path(d, 145, 0, 1, 0),
    }, r.status_code, ms, None


def enrich_with_details(records: list[ChartRecord], country: str, max_apps: int = 5):
    """Detail pages are one request per app: only sample a few in the PoC."""
    stats = {"attempted": 0, "ok": 0, "errors": []}
    for rec in records[:max_apps]:
        stats["attempted"] += 1
        d, status, ms, err = details(rec.store_app_id, country)
        if not d:
            stats["errors"].append(f"{rec.store_app_id}: {err}")
            continue
        stats["ok"] += 1
        rec.genre = d["genre"]
        rec.release_date = d["released"]
        rec.rating = d["score"] if d["score"] is not None else rec.rating
        rec.review_count = d["ratings"]  # total ratings; d['reviews'] = written reviews
        rec.extra.update({"written_reviews": d["reviews"], "installs_bucket": d["installs"],
                          "min_installs": d["min_installs"], "genre_id": d["genre_id"]})
    return stats
