"""Google Play: app detail pages, Google's editorial game lists, and verified iOS <-> Android links.

What is NOT collected, and why
------------------------------
Google Play's Top Free / Top Grossing / Top Paid charts are not collected. The store page shows
an empty "Top charts" frame and fills it through ``/_/`` (batchexecute), which robots.txt disallows;
``/store/xhr`` and ``/store/search`` are disallowed too. Google has no public charts API (the Play
Developer API covers only a developer's own apps). Google's Terms of Service allow automated access
only where robots.txt permits it, so Play rankings stay unavailable here and are never estimated.

What is collected (robots.txt allows these paths)
-------------------------------------------------
- ``/store/apps/category/GAME?gl=<country>``: one page per country. It lists Google's editorial
  game collections, e.g. "Pre-registration games", "Games in open beta", "Events happening now",
  "Made in <country>". Their order is the order shown in the store, NOT a ranking.
- ``/store/apps/details?id=<package>``: name, developer, category and store tags, release date,
  last update, rating and rating/review counts, the published install range (a lower bound such
  as "10,000,000+"), price, icon, screenshots, trailer and description.

iOS <-> Android matching (verified identifiers only)
----------------------------------------------------
An iOS game's bundle id is looked up as a Play package name. A Play listing with that exact id is
accepted as the same game ('verified') only when an independent field also agrees: the developer
name or the game title (see ``verify_match``). An exact id without such a confirmation stays a
'candidate' and is never used in comparisons. Titles alone never create a link.
"""
from __future__ import annotations

import base64
import json
import re
import unicodedata
from datetime import datetime
from urllib.parse import urlparse

from ..http import FetchError, HttpClient
from ..models import AppInfo, SourceOutput, now_utc, text_lang

STORE = "google_play"
BASE = "https://play.google.com"
# Countries collected for Google Play (priority list); each costs one featured-page request.
PLAY_COUNTRIES = ("tr", "us", "gb", "de", "fr", "es", "it", "jp", "kr", "in", "br")
MAX_SCREENSHOTS = 8

_SCRIPT_RE = re.compile(r">AF_initDataCallback[\s\S]*?</script")
_KEY_RE = re.compile(r"(ds:.*?)'")
_VAL_RE = re.compile(r"data:([\s\S]*?), sideChannel: \{\}\}\);</")
_PACKAGE_RE = re.compile(r"^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)+$")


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


# Google Play's own game categories: a list under a game also shows apps that are not games.
GAME_GENRES = {"Action", "Adventure", "Arcade", "Board", "Card", "Casino", "Casual", "Educational", "Music", "Puzzle",
               "Racing", "Role Playing", "Simulation", "Sports", "Strategy", "Trivia", "Word"}


def parse_related(html: str) -> list[dict]:
    """The lists under a game's page: "Similar games" and "More by <developer>". Games only. These are Google's
    suggestions, no ranking; no extra request is made for them."""
    out: list[dict] = []
    seen: set[tuple[str, str]] = set()

    def section(sec, title: str) -> None:
        rel = "similar" if title == "Similar games" else "same_developer" if title.startswith("More by ") else None
        for it in _items(sec) if rel else []:
            if it.get("genre") in GAME_GENRES and (rel, it["store_app_id"]) not in seen:
                seen.add((rel, it["store_app_id"]))
                out.append({"relation": rel, "store_app_id": it["store_app_id"], "name": it["name"], "genre": it["genre"]})

    def walk(o) -> None:                   # [items, [title, ...]] at any depth
        if isinstance(o, list):
            if len(o) > 1 and isinstance(o[0], list) and isinstance(o[1], list) and isinstance(_path(o, 1, 0), str) \
                    and (o[1][0] == "Similar games" or o[1][0].startswith("More by ")):
                section(o[0], o[1][0])
                return
            for x in o:
                walk(x)
    for k, block in _ds_blocks(html).items():
        if k != "ds:5":                    # the page's own game
            walk(block)
    return out


def _release_date(text: str | None):
    try:
        return datetime.strptime(text, "%b %d, %Y").date() if text else None
    except ValueError:
        return None


def _img(node) -> str | None:
    url = _path(node, 3, 2)
    return url if isinstance(url, str) and url.startswith("https://") else None


def _store_tags(node) -> list[str]:
    """Play's own category and descriptor chips, in the order shown ('Strategy', 'Build & battle')."""
    out: list[str] = []

    def walk(o):
        if isinstance(o, list):
            if len(o) >= 2 and isinstance(o[0], str) and isinstance(o[1], list) and "/store/" in json.dumps(o[1]):
                if o[0] not in out:
                    out.append(o[0])
                return
            for x in o:
                walk(x)
    walk(node)
    return out


def _clean_text(html_text: str | None) -> str | None:
    if not html_text:
        return None
    t = re.sub(r"<br\s*/?>", "\n", html_text)
    t = re.sub(r"<[^>]+>", "", t)
    t = (t.replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", '"')
         .replace("&#39;", "'"))
    return t.strip() or None


def parse_details(html: str) -> dict | None:
    d = _path(_ds_blocks(html), "ds:5", 1, 2)
    if d is None or not _path(d, 0, 0):
        return None
    trailer = _path(d, 100, 0, 0, 2)
    website = _path(d, 69, 0, 5, 2)
    price = _path(d, 57, 0, 0, 0, 0, 1, 0)
    return {
        "name": _path(d, 0, 0), "developer": _path(d, 68, 0), "developer_id": _path(d, 68, 2),
        "genre": _path(d, 79, 0, 0, 0), "genre_id": _path(d, 79, 0, 0, 2),
        "tags": _store_tags(_path(d, 118)) or None,
        "released": _path(d, 10, 0), "updated": _path(d, 145, 0, 0),
        "rating": _path(d, 51, 0, 1),
        "rating_count": _path(d, 51, 2, 1), "review_count": _path(d, 51, 3, 1),
        "installs": _path(d, 13, 0), "installs_min": _path(d, 13, 1),
        "content_rating": _path(d, 9, 0),
        "price_micros": price[0] if isinstance(price, list) and price and isinstance(price[0], int) else None,
        "currency": price[1] if isinstance(price, list) and len(price) > 1 and isinstance(price[1], str) else None,
        "iap": _path(d, 19, 0),
        "icon": _img(_path(d, 95, 0)),
        "feature_graphic": _img(_path(d, 96, 0)),
        "screenshots": [u for u in (_img(s) for s in (_path(d, 78, 0) or [])) if u][:MAX_SCREENSHOTS],
        "trailer": f"https://www.youtube.com/watch?v={trailer}" if isinstance(trailer, str)
                   and re.fullmatch(r"[A-Za-z0-9_-]{6,20}", trailer) else None,
        "description": _clean_text(_path(d, 72, 0, 1)),
        "website": website if isinstance(website, str) and website.startswith("http") else None,
    }


def details_to_app(app_id: str, d: dict, country: str, collected_at) -> tuple[AppInfo, dict]:
    """One detail page -> an app snapshot plus its official media and texts."""
    price = d["price_micros"] / 1_000_000 if d.get("price_micros") is not None else None
    app = AppInfo(
        store_id=STORE, store_app_id=app_id, country=country, source_id="google_play_details",
        collected_at=collected_at, name=d["name"], developer=d["developer"], genre=d["genre"],
        genre_id=d["genre_id"], tags=d.get("tags"),
        release_date=_release_date(d["released"]), release_date_raw=d["released"],
        rating=d["rating"] if d["rating"] else None,   # 0 means "no ratings yet" on Play
        rating_scale_max=5 if d["rating"] else None,
        rating_count=d["rating_count"], review_count=d["review_count"],
        price=price, currency=d.get("currency") if price is not None else None,
        store_url=f"{BASE}/store/apps/details?id={app_id}",
        # The install range is Google's published lower bound, an estimate of reach, not a count.
        estimates={"installs": d["installs"], "installs_min": d.get("installs_min")} if d.get("installs") else {},
        developer_id=d.get("developer_id"),
        raw={k: v for k, v in {
            "developer_id": d.get("developer_id"), "updated": d.get("updated"),
            "content_rating": d.get("content_rating"), "iap": d.get("iap"), "website": d.get("website"),
            "icon_url": d.get("icon")}.items() if v is not None},
    )
    media = []
    if d.get("icon"):
        media.append({"kind": "icon_large", "url": d["icon"], "position": 0})
    for i, u in enumerate(d.get("screenshots") or []):
        media.append({"kind": "screenshot", "url": u, "position": i})
    if d.get("feature_graphic"):
        media.append({"kind": "artwork", "url": d["feature_graphic"], "position": 0})
    if d.get("trailer"):
        media.append({"kind": "trailer", "url": d["trailer"], "position": 0})
    texts = []
    if d.get("description") and text_lang(d["description"]) == "en":
        texts.append({"field": "description", "lang": "en", "body": d["description"][:8000]})
    asset = {"store_id": STORE, "store_app_id": app_id, "country": country,
             "source_id": "google_play_details", "collected_at": collected_at.isoformat(),
             "media": media, "texts": texts}
    return app, asset


# --- editorial collections ------------------------------------------------------------

def collection_kind(key: str | None, title: str | None) -> str:
    """Classify a Play collection by Google's own key (and title as a fallback). Documented in
    docs/GOOGLE_PLAY.md; anything unrecognised is plain 'editorial'."""
    k = f"{key or ''} {title or ''}".lower()
    if "pre_registration" in k or "pre-registration" in k:
        return "pre_registration"
    if "earlyaccess" in k or "early_access" in k or "open beta" in k:
        return "early_access"
    if "live_ops" in k or "events happening" in k:
        return "live_events"
    # Google reuses the 'made_in' key for other titles ('Games from around Europe'): the title decides
    if re.search(r"\bmade in\b|\bhomegrown\b", (title or "").lower()):
        return "made_in_country"
    if "new_" in k or "new &" in k or "new games" in k:
        return "new"
    return "editorial"


def _cluster_key(sec) -> str | None:
    tok = _path(sec, 3, 0)
    if not isinstance(tok, str):
        return None
    try:
        raw = base64.b64decode(tok + "=" * ((4 - len(tok) % 4) % 4))
    except ValueError:
        return None
    m = re.findall(rb"[A-Za-z][A-Za-z0-9_]{9,}", raw)
    return m[0].decode() if m else None


def _items(node) -> list[dict]:
    out, seen = [], set()

    def walk(o):
        if isinstance(o, list):
            head = o[0] if o else None
            if (isinstance(head, list) and len(head) == 2 and head[1] == 7 and isinstance(head[0], str)
                    and _PACKAGE_RE.match(head[0])):
                if head[0] not in seen:
                    seen.add(head[0])
                    out.append({"store_app_id": head[0], "name": _path(o, 3) if isinstance(_path(o, 3), str) else None,
                                "genre": _path(o, 5) if isinstance(_path(o, 5), str) else None,
                                "developer": _path(o, 14) if isinstance(_path(o, 14), str) else None,
                                "icon": _img(_path(o, 1))})
                return
            for x in o:
                walk(x)
    walk(node)
    return out


def parse_featured(html: str) -> list[dict]:
    """Editorial collections on the games page: [{key, kind, title, subtitle, items: [...]}].
    Sections without games (the empty 'Top charts' frame) are skipped."""
    ds = _ds_blocks(html)
    secs = None
    for k in ("ds:3", "ds:4"):
        cand = _path(ds, k, 0, 1)
        if isinstance(cand, list) and any(isinstance(s, list) and len(s) > 20 for s in cand):
            secs = cand
            break
    out = []
    for sec in secs or []:
        if not isinstance(sec, list):
            continue
        title = subtitle = None
        body = None
        for idx in range(20, len(sec)):
            v = sec[idx]
            if not (isinstance(v, list) and len(v) > 1):
                continue
            if isinstance(v[1], list) and isinstance(_path(v, 1, 0), str):   # [items, [title, subtitle]]
                title, subtitle = _path(v, 1, 0), _path(v, 1, 1) if isinstance(_path(v, 1, 1), str) else None
            elif isinstance(v[1], str):                 # [items, title]
                title = v[1]
            else:
                continue
            body = v[0]
            break
        items = _items(body if body is not None else sec)
        if not items or not title:
            continue
        key = _cluster_key(sec)
        out.append({"key": key or title, "kind": collection_kind(key, title), "title": title,
                    "subtitle": subtitle, "items": items})
    return out


# --- verified matching ------------------------------------------------------------------

_LEGAL = {"ltd", "limited", "inc", "llc", "co", "corp", "corporation", "company", "gmbh", "sa", "sas", "srl",
          "oy", "ab", "as", "pte", "plc", "kk", "bv", "ag", "spa", "sl", "teknoloji", "teknolojileri",
          "bilisim", "yazilim", "ve", "pazarlama", "anonim", "sirketi", "ticaret", "the", "games", "game",
          "studio", "studios", "interactive", "entertainment", "mobile", "apps", "app", "hk", "ie",
          "international", "global", "technology", "technologies", "tech", "network", "digital", "group"}


def _fold(s: str) -> str:
    s = s.replace("ı", "i").replace("İ", "i")
    s = unicodedata.normalize("NFKD", s)
    return "".join(c for c in s if not unicodedata.combining(c)).lower()


def _tokens(s: str | None) -> list[str]:
    return re.findall(r"[a-z0-9]+", _fold(s or ""))


def _compact(s: str | None) -> str:
    return "".join(_tokens(s))


_SUFFIX = {"ltd", "limited", "inc", "llc", "co", "corp", "corporation", "company", "gmbh", "sa", "sas", "srl",
           "oy", "ab", "as", "pte", "plc", "kk", "bv", "ag", "spa", "sl", "s", "a", "the"}


def developer_agrees(a: str | None, b: str | None) -> bool:
    if not a or not b:
        return False
    ca, cb = _compact(a), _compact(b)
    if ca and ca == cb:
        return True
    # only legal suffixes removed: 'Game Duo Co.,Ltd.' == 'Gameduo'
    sa = "".join(t for t in _tokens(a) if t not in _SUFFIX)
    sb = "".join(t for t in _tokens(b) if t not in _SUFFIX)
    if len(sa) >= 4 and sa == sb:
        return True
    ta = [t for t in _tokens(a) if t not in _LEGAL]
    tb = [t for t in _tokens(b) if t not in _LEGAL]
    ja, jb = "".join(ta), "".join(tb)
    if len(ja) >= 4 and ja == jb:
        return True
    if len(ja) >= 5 and len(jb) >= 5 and (ja.startswith(jb) or jb.startswith(ja)):
        return True
    return bool({t for t in ta if len(t) >= 4} & {t for t in tb if len(t) >= 4})


def title_agrees(a: str | None, b: str | None) -> bool:
    ca, cb = _compact(a), _compact(b)
    if not ca or not cb:
        return False
    if ca == cb:
        return True
    short, long_ = sorted((ca, cb), key=len)
    return len(short) >= 5 and long_.startswith(short)


def _domain(url: str | None) -> str | None:
    if not url:
        return None
    host = (urlparse(url).hostname or "").lower()
    parts = host.split(".")
    return ".".join(parts[-2:]) if len(parts) >= 2 else None


def verify_match(ios: dict, play: dict) -> tuple[str, dict]:
    """ios: {bundle_id, name, developer, seller, seller_url}; play: parse_details() output.
    The Play package equals the iOS bundle id (checked by the caller). Returns (status, evidence)."""
    ev = {"identifier": "play package name equals iOS bundle id", "bundle_id": ios.get("bundle_id"),
          "ios": {"name": ios.get("name"), "developer": ios.get("developer"), "seller": ios.get("seller")},
          "play": {"name": play.get("name"), "developer": play.get("developer")},
          "confirmations": []}
    if developer_agrees(ios.get("developer"), play.get("developer")) or \
            developer_agrees(ios.get("seller"), play.get("developer")):
        ev["confirmations"].append("developer name")
    if title_agrees(ios.get("name"), play.get("name")):
        ev["confirmations"].append("game title")
    di, dp = _domain(ios.get("seller_url")), _domain(play.get("website"))
    if di and dp and di == dp:
        ev["confirmations"].append("developer website domain")
    return ("verified" if ev["confirmations"] else "candidate"), ev


# --- collection -------------------------------------------------------------------------

def _get_details(http: HttpClient, app_id: str, country: str, out: SourceOutput | None = None):
    """-> parsed details, None when the listing does not exist (404 / no data), raises FetchError otherwise.
    The lists under the game (parse_related) are added to `out`."""
    try:
        r = http.get(f"{BASE}/store/apps/details", params={"id": app_id, "hl": "en", "gl": country})
    except FetchError as e:
        if e.status in (404, 410):
            return None
        raise
    d = parse_details(r.text)
    if d and out is not None and d.get("genre") in GAME_GENRES:
        rel = parse_related(r.text)
        out.related_pages += bool(rel)
        out.related.extend({"seed": app_id, **x} for x in rel if x["store_app_id"] != app_id)
    return d


def collect(http: HttpClient, store=None, countries=PLAY_COUNTRIES, max_details: int = 120,
            max_probes: int = 130) -> SourceOutput:
    """featured pages (one per country) -> detail pages due a refresh -> iOS bundle-id probes."""
    out = SourceOutput()
    featured_ids: dict[str, str] = {}   # package -> first country it was seen in
    for country in countries:
        collected_at = now_utc()
        try:
            r = http.get(f"{BASE}/store/apps/category/GAME", params={"hl": "en", "gl": country})
            cols = parse_featured(r.text)
        except FetchError as e:
            out.notes.append(f"play featured {country}: {e}"[:300])
            out.featured.append({"store_id": STORE, "country": country, "collected_at": collected_at.isoformat(),
                                 "status": "failed", "error": str(e)[:300], "collections": []})
            continue
        if not cols:
            out.notes.append(f"play featured {country}: no collections found (page layout changed?)")
        out.featured.append({"store_id": STORE, "country": country, "collected_at": collected_at.isoformat(),
                             "status": "ok" if cols else "failed",
                             "error": None if cols else "no collections found", "collections": cols})
        for c in cols:
            for it in c["items"]:
                featured_ids.setdefault(it["store_app_id"], country)
                if it.get("icon"):
                    out.assets.append({"store_id": STORE, "store_app_id": it["store_app_id"], "country": country,
                                       "source_id": "google_play_featured", "collected_at": collected_at.isoformat(),
                                       "media": [{"kind": "icon", "url": it["icon"], "position": 0}], "texts": []})

    # detail pages: new featured apps first, then stored Play apps whose details are older than a week
    due: list[tuple[str, str]] = []
    if store is not None and hasattr(store, "play_details_due"):
        try:
            due = [(x["store_app_id"], x.get("country") or "us")
                   for x in store.play_details_due(list(featured_ids), max_details, 7)]
        except Exception as e:   # the cache is an optimisation: fall back to the featured apps
            out.notes.append(f"play details queue unavailable: {e}"[:300])
    if not due:
        due = list(featured_ids.items())
    fetched = probed = 0
    stopped = False
    for app_id, country in due[:max_details]:
        try:
            d = _get_details(http, app_id, featured_ids.get(app_id, country), out)
        except FetchError as e:
            out.notes.append(f"play details stopped at {app_id}: {e}"[:300])
            stopped = True
            break
        fetched += 1
        if not d:
            out.notes.append(f"play details {app_id}: listing not found")
            continue
        app, asset = details_to_app(app_id, d, featured_ids.get(app_id, country), now_utc())
        out.apps.append(app)
        out.assets.append(asset)

    # iOS bundle id -> Play package probes (verified matching)
    queue = []
    if store is not None and hasattr(store, "play_probe_queue") and max_probes > 0:
        try:
            queue = store.play_probe_queue(max_probes)
        except Exception as e:
            out.notes.append(f"play probe queue unavailable: {e}"[:300])
    for ios in queue[:max_probes]:
        bundle = ios.get("bundle_id")
        if not bundle or not _PACKAGE_RE.match(bundle):
            out.links.append({"apple_app_id": ios["apple_app_id"], "bundle_id": bundle, "outcome": "invalid_id"})
            continue
        country = ios.get("country") or "us"
        try:
            probed += 1
            d = _get_details(http, bundle, country, out)
        except FetchError as e:
            out.notes.append(f"play probes stopped at {bundle}: {e}"[:300])
            stopped = True
            break
        if not d:
            out.links.append({"apple_app_id": ios["apple_app_id"], "bundle_id": bundle, "outcome": "not_found",
                              "country": country})
            continue
        app, asset = details_to_app(bundle, d, country, now_utc())
        out.apps.append(app)
        out.assets.append(asset)
        status, evidence = verify_match(ios, d)
        out.links.append({"apple_app_id": ios["apple_app_id"], "bundle_id": bundle, "outcome": "found",
                          "country": country, "play_app_id": bundle, "status": status, "evidence": evidence})
    # games found on earlier days under "Similar games" / "More by": only with requests left over from the two
    # budgets above, never in addition to them (0030)
    extra = 0
    room = max_details + max_probes - fetched - probed
    if store is not None and hasattr(store, "related_due") and room > 0 and not stopped:
        try:
            waiting = store.related_due()[:room]
        except Exception as e:
            waiting = []
            out.notes.append(f"play discovery queue unavailable: {e}"[:300])
        for app_id in waiting:
            try:
                extra += 1
                d = _get_details(http, app_id, "us", out)
            except FetchError as e:
                out.notes.append(f"play discovery stopped at {app_id}: {e}"[:300])
                break
            if d and d.get("genre") in GAME_GENRES:
                app, asset = details_to_app(app_id, d, "us", now_utc())
                out.apps.append(app)
                out.assets.append(asset)
    out.notes.append(f"google play: {len(out.featured)} featured pages, {fetched} detail pages, {extra} discovered games, "
                     f"{len(out.links)} iOS probes")
    return out
