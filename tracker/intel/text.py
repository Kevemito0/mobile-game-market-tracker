"""Text helpers: description passages for the embedding model and literal keyword evidence."""
from __future__ import annotations

import re

_CJK = re.compile(r"[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]")
_SENT = re.compile(r"(?<=[.!?。！？])\s+|(?<=[。！？])|\n+|\s*[•●◆★☆▶►✓✔·]\s*")
MAX_CHUNKS = 16


def is_cjk(text: str) -> bool:
    return len(_CJK.findall(text)) > len(text) * 0.2


def sentences(text: str) -> list[str]:
    return [s.strip(" \t-–—*#|") for s in _SENT.split(text or "") if s and len(s.strip(" \t-–—*#|")) >= 3]


def chunks(body: str, max_chunks: int = MAX_CHUNKS) -> list[str]:
    """Consecutive sentences joined into passages that fit the model's 128-token window
    (about 400 Latin characters or 120 CJK characters). Only the first passages are kept: store
    descriptions put the game itself first and legal text, credits and links last."""
    limit = 120 if is_cjk(body or "") else 400
    out: list[str] = []
    cur = ""
    for s in sentences(body):
        if re.search(r"https?://|www\.|privacy policy|terms of (use|service)|@\w+\.\w+", s, re.I):
            continue
        while len(s) > limit:                       # one very long sentence: hard split
            if cur:
                out.append(cur)
                cur = ""
            out.append(s[:limit])
            s = s[limit:]
        if cur and len(cur) + 1 + len(s) > limit:
            out.append(cur)
            cur = s
        else:
            cur = f"{cur} {s}".strip()
        if len(out) >= max_chunks:
            break
    if cur and len(out) < max_chunks:
        out.append(cur)
    return out[:max_chunks]


def _pattern(kw: str) -> re.Pattern:
    """Latin-script phrases match whole words; a phrase with two or more capitals (MOBA, PvP, 3D)
    is case-sensitive, anything else ignores case. CJK phrases match as substrings."""
    case = sum(c.isupper() for c in kw) >= 2
    if _CJK.search(kw):
        return re.compile(re.escape(kw))
    return re.compile(r"(?<![\w-])" + re.escape(kw) + r"(?![\w-])", 0 if case else re.I)


_CACHE: dict[str, re.Pattern] = {}


def keyword_hits(text: str, keywords: list[str]) -> list[tuple[str, str]]:
    """(keyword, the sentence it was found in) for each keyword found in the text."""
    found = []
    sents = None
    for kw in keywords:
        pat = _CACHE.get(kw) or _CACHE.setdefault(kw, _pattern(kw))
        if not pat.search(text):
            continue
        if sents is None:
            sents = sentences(text)
        sent = next((s for s in sents if pat.search(s)), kw)
        found.append((kw, sent))
    return found


def trim(text: str, n: int = 240) -> str:
    text = re.sub(r"\s+", " ", text or "").strip()
    return text if len(text) <= n else text[: n - 1].rstrip() + "…"
