"""Google Play app detail pages (enrichment only).

Play charts are NOT collected: they load through /_/ which robots.txt
disallows. Detail pages (/store/apps/details) are allowed and give genre,
release date, rating, rating and review counts, and an install bucket
(an estimate: a lower bound such as '100,000,000+').
"""
from __future__ import annotations

import json
import re
from datetime import datetime

from ..http import FetchError, HttpClient
from ..models import AppInfo, SourceOutput, now_utc

STORE = "google_play"
BASE = "https://play.google.com"
_SCRIPT_RE = re.compile(r">AF_initDataCallback[\s\S]*?</script")
_KEY_RE = re.compile(r"(ds:.*?)'")
_VAL_RE = re.compile(r"data:([\s\S]*?), sideChannel: \{\}\}\);</")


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


def _release_date(text: str | None):
    try:
        return datetime.strptime(text, "%b %d, %Y").date() if text else None
    except ValueError:
        return None


def parse_details(html: str) -> dict | None:
    d = _path(_ds_blocks(html), "ds:5", 1, 2)
    if d is None:
        return None
    return {
        "name": _path(d, 0, 0), "developer": _path(d, 68, 0),
        "genre": _path(d, 79, 0, 0, 0), "genre_id": _path(d, 79, 0, 0, 2),
        "released": _path(d, 10, 0), "rating": _path(d, 51, 0, 1),
        "rating_count": _path(d, 51, 2, 1), "review_count": _path(d, 51, 3, 1),
        "installs": _path(d, 13, 0),
    }


def enrich(http: HttpClient, app_ids: list[str], country: str, limit: int = 50) -> SourceOutput:
    """One request per app: call only for apps that are new or due a refresh."""
    out = SourceOutput()
    for app_id in app_ids[:limit]:
        try:
            r = http.get(f"{BASE}/store/apps/details", params={"id": app_id, "hl": "en", "gl": country})
        except FetchError as e:
            out.notes.append(f"play details stopped at {app_id}: {e}")
            break
        d = parse_details(r.text)
        if not d:
            out.notes.append(f"play details {app_id}: data block not found")
            continue
        out.apps.append(AppInfo(
            store_id=STORE, store_app_id=app_id, country=country, source_id="google_play_details",
            collected_at=now_utc(), name=d["name"], developer=d["developer"], genre=d["genre"],
            genre_id=d["genre_id"], release_date=_release_date(d["released"]), release_date_raw=d["released"],
            rating=d["rating"], rating_scale_max=5 if d["rating"] is not None else None,
            rating_count=d["rating_count"], review_count=d["review_count"],
            store_url=f"{BASE}/store/apps/details?id={app_id}",
            estimates={"installs": d["installs"]} if d["installs"] else {},
        ))
    return out
