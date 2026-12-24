"""Player-review analysis infrastructure (Phase 3C.3). No review source is enabled.

Collecting reviews needs a source decision first: Apple's customer-review RSS feed is public and
technically reachable, but it falls outside decision D1 (which caps Apple requests for charts and
lookups at under 50 a day) and its terms for analytical use have not been verified. Google Play
reviews have no official public API for third-party apps. The database refuses reviews from any source
that is not approved in review_sources (docs/REVIEW_SOURCES.md), and the dashboard marks "unmet player
needs" as unavailable.

Analysis (aspect-based, explainable, no paid service):
  1. split each review into sentences;
  2. an aspect is mentioned when a sentence contains one of its phrases (whole words; CJK by
     substring) — aspects and phrases live in the review_aspects table;
  3. a mention is negative when the review's own star rating is 1-2, or the sentence contains a
     negative cue without a negation-free positive cue; requests (kind = request) count as unmet
     needs whatever the rating.
Results per game / trait: reviews analysed, mentions, negative mentions, up to three short
example sentences (truncated to 160 characters, no reviewer names).
"""
from __future__ import annotations

import os
import re
from collections import defaultdict

from .intel.text import keyword_hits

NEGATIVE = ("hate", "terrible", "awful", "worst", "annoying", "ruined", "ruins", "unplayable", "frustrating", "waste", "scam",
            "too many", "boring", "kötü", "berbat", "垃圾", "差")
POSITIVE = ("love", "great", "awesome", "amazing", "fun", "excellent", "best", "harika", "güzel", "好玩")
SENT = re.compile(r"(?<=[.!?。！？])\s+|\n+")


def parse_apple_reviews(data: dict, store_app_id: str, country: str) -> list[dict]:
    """Apple customer-review RSS (JSON) -> review rows. The first entry of older feeds is the app itself."""
    out = []
    entries = (data.get("feed") or {}).get("entry") or []
    if isinstance(entries, dict):
        entries = [entries]
    for e in entries:
        rid = (e.get("id") or {}).get("label")
        rating = (e.get("im:rating") or {}).get("label")
        if not rid or rating is None:
            continue
        out.append({"store_id": "apple_app_store", "store_app_id": str(store_app_id), "country": country,
                    "source_id": "apple_reviews_rss", "external_id": str(rid), "rating": int(rating),
                    "title": (e.get("title") or {}).get("label"), "body": (e.get("content") or {}).get("label"),
                    "app_version": (e.get("im:version") or {}).get("label"), "reviewed_at": (e.get("updated") or {}).get("label")})
    return out


def _negative(sentence: str, rating: int | None) -> bool:
    if rating is not None and rating <= 2:
        return True
    s = sentence.lower()
    neg = any(w in s for w in NEGATIVE)
    pos = any(w in s for w in POSITIVE)
    return neg and not pos


def labels(review: dict, aspects: list[dict]) -> list[dict]:
    """Rows for review_labels: one per gameplay aspect the review mentions (first sentence that does)."""
    text, out, seen = "\n".join(x for x in (review.get("title"), review.get("body")) if x), [], set()
    for sent in [s.strip() for s in SENT.split(text) if s.strip()]:
        for a in aspects:
            if a["aspect_key"] in seen or not keyword_hits(sent, a["keywords"]):
                continue
            seen.add(a["aspect_key"])
            pos = any(w in sent.lower() for w in POSITIVE)
            out.append({"aspect_key": a["aspect_key"], "sentiment": -1 if _negative(sent, review.get("rating")) else 1 if pos else 0,
                        "requested_feature": sent[:160] if a["kind"] == "request" else None,
                        "complaint_category": a["aspect_key"] if a["kind"] == "complaint" else None, "method": "keywords1"})
    return out


def analyze(reviews: list[dict], aspects: list[dict]) -> dict[str, dict]:
    """aspect_key -> {reviews, mentions, negative, examples}."""
    out = {a["aspect_key"]: {"reviews": len(reviews), "mentions": 0, "negative": 0, "examples": []} for a in aspects}
    for r in reviews:
        text = "\n".join(x for x in (r.get("title"), r.get("body")) if x)
        if not text:
            continue
        seen = set()
        for sent in [s for s in SENT.split(text) if s.strip()]:
            for a in aspects:
                if a["aspect_key"] in seen or not keyword_hits(sent, a["keywords"]):
                    continue
                seen.add(a["aspect_key"])
                o = out[a["aspect_key"]]
                o["mentions"] += 1
                if a["kind"] == "request" or _negative(sent, r.get("rating")):
                    o["negative"] += 1
                if len(o["examples"]) < 3:
                    o["examples"].append(sent.strip()[:160])
    return out


def by_trait(reviews_by_app: dict[int, list[dict]], traits_by_app: dict[int, set[str]], aspects: list[dict]) -> dict:
    """Aspect statistics per trait: reviews of all games that have the trait."""
    pooled: dict[str, list[dict]] = defaultdict(list)
    for app, rs in reviews_by_app.items():
        for t in traits_by_app.get(app, ()):
            pooled[t] += rs
    return {t: analyze(rs, aspects) for t, rs in pooled.items()}


def collect_enabled() -> bool:
    return os.environ.get("ENABLE_APPLE_REVIEWS") == "1"
