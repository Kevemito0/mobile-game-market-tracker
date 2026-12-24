"""Training data for a later phase (docs/TRAINING_DATA.md). Nothing is trained here.

The database writes the observations and labels (training_step, migration 0026). These helpers fix the two
rules any later model must follow: time-ordered splits with a gap as long as the horizon, and no fact
that only exists after a launch in a model about unreleased games."""
from __future__ import annotations

import datetime as dt


def split(days: list[dt.date], horizon: int, parts: tuple[float, float] = (0.6, 0.2)) -> dict[str, list[dt.date]]:
    """Oldest days train, newest test. A day whose outcome is only known when the next part has begun is
    left out ("purged"): its label would describe the same weeks as that part's features."""
    days = sorted(set(days))
    n = len(days)
    i, j = round(n * parts[0]), round(n * (parts[0] + parts[1]))
    out: dict[str, list[dt.date]] = {"train": [], "validation": [], "test": days[j:], "purged": []}
    gap = dt.timedelta(days=horizon)
    for k, d in enumerate(days[:j]):
        name, nxt = ("train", i) if k < i else ("validation", j)
        out[name if nxt < n and d + gap < days[nxt] else "purged"].append(d)
    return out


def features(fields: list[dict], released: bool) -> list[str]:
    """Columns of training_games a model may read. fields: rows of training_fields."""
    ok = {"pre_release", "post_release"} if released else {"pre_release"}
    return [f["field"] for f in fields if f["phase"] in ok]
