"""The daily dataset step: who makes which game, what was known when, the review queue, checks and the Data Health page.

Runs after the analyses (docs/DATASET.md). It reads our own database only: no store is contacted."""
from __future__ import annotations

import time

from .models import description_lang

STEPS = ("cohort_refresh", "company_refresh", "review_queue_build", "storage_snapshot", "quality_refresh", "health_refresh")


def relabel(store) -> int:
    """Descriptions whose language label does not fit their words. The text itself is never changed."""
    after, fixed = 0, 0
    while True:
        page = store.rpc("text_labels_page", {"after": after}) or []
        rows = [{"text_id": t["text_id"], "lang": lang} for t in page if (lang := description_lang(t["body"])) and lang != t["lang"] and lang != "und"]
        if rows:
            fixed += int(store.rpc("relabel_texts", {"rows": rows}) or 0)
        if len(page) < 500:
            return fixed
        after = page[-1]["text_id"]


def run(store) -> dict:
    """Every step on its own: one that fails is reported, the others still run."""
    out: dict = {"errors": {}}
    for name, call in [("languages_relabelled", lambda: relabel(store))] + [(s, lambda s=s: store.rpc(s, {})) for s in STEPS]:
        t = time.time()
        try:
            out[name] = call()
        except Exception as e:
            out["errors"][name] = f"{type(e).__name__}: {e}"[:400]
        out.setdefault("seconds", {})[name] = round(time.time() - t, 1)
    return out
