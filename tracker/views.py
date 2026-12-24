"""Ready-made results for the pages, once a day after everything else (docs/UX.md). Reads our own database only."""
from __future__ import annotations

import time

from . import briefing
from .intel import atlas

STEPS = (("search", lambda s: s.rpc("search_refresh", {})), ("briefing", briefing.run), ("atlas", atlas.run), ("lab", lambda s: s.rpc("lab_refresh", {})))


def run(store) -> dict:
    """Every step on its own: one that fails is reported, the others still run."""
    out: dict = {"errors": {}, "seconds": {}}
    for name, call in STEPS:
        t = time.time()
        try:
            out[name] = call(store)
        except Exception as e:
            out["errors"][name] = f"{type(e).__name__}: {e}"[:400]
        out["seconds"][name] = round(time.time() - t, 1)
    return out
