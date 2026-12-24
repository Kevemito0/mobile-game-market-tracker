"""Statistics for trend detection (Phase 3C.6). Pure functions; docs/TRENDS.md explains each one.

Time is always given as day numbers, so a day that was not collected is a gap in `t`, never a zero.
"""
from __future__ import annotations

import math
from functools import lru_cache

import numpy as np

Z90 = 1.6448536269514722


# --- smoothing --------------------------------------------------------------------------------------

def ewma(t: np.ndarray, y: np.ndarray, span: float) -> np.ndarray:
    """Average with weights (1-a)^(age in days), a = 2/(span+1). Weights are normalised, so there is no
    starting value to choose, and a gap simply makes older days count less."""
    d = 1 - 2 / (span + 1)
    out = np.empty(len(y))
    num = den = 0.0
    for i in range(len(y)):
        k = d ** (t[i] - t[i - 1]) if i else 0.0
        num, den = num * k + y[i], den * k + 1
        out[i] = num / den
    return out


def crossover(diff: np.ndarray, confirm: int = 3) -> tuple[str | None, int | None]:
    """Last change of sign of (fast - slow) that then held for `confirm` days: (kind, index of the change)."""
    s = np.sign(diff)
    found = (None, None)
    held = 0.0
    for i in range(len(s) - confirm + 1):
        if s[i] != 0 and np.all(s[i:i + confirm] == s[i]) and s[i] != held:
            if held != 0:
                found = ("positive" if s[i] > 0 else "negative", i)
            held = s[i]
    return found


# --- noise ------------------------------------------------------------------------------------------

def mad(x: np.ndarray) -> float:
    return 1.4826 * float(np.median(np.abs(x - np.median(x)))) if len(x) else 0.0


def lag1(t: np.ndarray, r: np.ndarray) -> float:
    """Day-to-day correlation of the residuals, corrected for the downward bias of short series."""
    n = len(r)
    r = r - r.mean()
    v = float(r @ r)
    if n < 5 or v <= 1e-18:
        return 0.0
    ok = np.diff(t) == 1
    if ok.sum() < 4:
        return 0.0
    a = float((r[1:] * r[:-1])[ok].sum() / v) * n / ok.sum()
    return float(np.clip(a + (1 + 3 * a) / n, 0.0, 0.95))


def inflation(rho: float, n: int) -> float:
    """How much more variable a mean of n correlated days is than one of n independent days."""
    k = np.arange(1, n)
    return float(1 + 2 * np.sum((1 - k / n) * rho ** k)) if n > 1 else 1.0


# --- slope ------------------------------------------------------------------------------------------

def sen(t: np.ndarray, y: np.ndarray, rho: float | None = None) -> dict:
    """Theil-Sen slope with a Mann-Kendall based 90% interval widened for serial correlation.
    lo / hi are None when the series is too short for its correlation to bound the slope."""
    n = len(y)
    i, j = np.triu_indices(n, 1)
    s = np.sort((y[j] - y[i]) / (t[j] - t[i]))
    slope = float(np.median(s))
    fit = y - slope * t
    if rho is None:
        rho = lag1(t, fit - np.median(fit))
    _, ties = np.unique(y, return_counts=True)
    var = (n * (n - 1) * (2 * n + 5) - float(np.sum(ties * (ties - 1) * (2 * ties + 5)))) / 18
    var *= inflation(rho, n)
    S = float(np.sign(y[j] - y[i]).sum())
    z = 0.0 if var <= 0 or S == 0 else (S - math.copysign(1, S)) / math.sqrt(var)
    c = Z90 * math.sqrt(max(var, 0))
    N = len(s)
    a, b = int(math.floor((N - c) / 2)), int(math.ceil((N + c) / 2))
    x = t - t.mean()
    return {"slope": slope, "lo": float(s[a]) if a >= 0 and b < N else None, "hi": float(s[b]) if a >= 0 and b < N else None,
            "p": 2 * (1 - norm_cdf(abs(z))), "rho": rho, "n": n, "ols": float(x @ y / (x @ x))}


def norm_cdf(z: float) -> float:
    return 0.5 * (1 + math.erf(z / math.sqrt(2)))


def outlier_shift(t: np.ndarray, y: np.ndarray) -> float:
    """Largest change of the slope when one day is left out."""
    if len(y) < 5:
        return 0.0
    def med(tt, yy):
        i, j = np.triu_indices(len(yy), 1)
        return float(np.median((yy[j] - yy[i]) / (tt[j] - tt[i])))
    base = med(t, y)
    return max(abs(med(np.delete(t, k), np.delete(y, k)) - base) for k in range(len(y)))


def _trend_stat(t: np.ndarray, y: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Straight line with AR(1) noise (Prais-Winsten), rows are series: (t statistic, day-to-day correlation, noise).
    Correlation is corrected upwards for the bias of short series and may reach 1, a series that only wanders."""
    y = np.atleast_2d(y)
    n = y.shape[1]
    x = t - t.mean()
    m = y.mean(axis=1, keepdims=True)
    r = y - m - (y @ x / (x @ x))[:, None] * x
    lim = np.maximum(3.5 * 1.4826 * np.median(np.abs(r - np.median(r, axis=1, keepdims=True)), axis=1, keepdims=True), 1e-12)
    y = y - r + np.clip(r, -lim, lim)                                  # single wild days are pulled in
    r = np.clip(r, -lim, lim)
    a = np.sum(r[:, 1:] * r[:, :-1], axis=1) / np.maximum(np.sum(r * r, axis=1), 1e-18)
    a = np.clip(a + (2 + 4 * a) / n, 0, 1)[:, None]
    q = a ** np.diff(t)
    w = 1 / np.sqrt(np.where(a >= 1, np.diff(t), (1 - q * q) / np.maximum(1 - a * a, 1e-12)))
    first = np.sqrt(np.maximum(1 - a * a, 0))
    Y = np.hstack([y[:, :1] * first, (y[:, 1:] - q * y[:, :-1]) * w])
    X = np.hstack([x[0] * first, (x[1:] - q * x[:-1]) * w])
    O = np.hstack([first, (1 - q) * w])
    oo, xo, xx, oy, xy = (np.sum(p, axis=1) for p in (O * O, X * O, X * X, O * Y, X * Y))
    wander = oo < 1e-9
    det = np.where(wander, xx, oo * xx - xo * xo)
    slope = np.where(wander, xy / np.maximum(xx, 1e-12), (oo * xy - xo * oy) / np.maximum(det, 1e-12))
    level = np.where(wander, 0, (oy - slope * xo) / np.maximum(oo, 1e-12))
    e = Y - slope[:, None] * X - level[:, None] * O
    sd = np.sqrt(np.sum(e * e, axis=1) / np.maximum(n - 2, 1))
    var = np.where(wander, 1 / np.maximum(xx, 1e-12), oo / np.maximum(det, 1e-12))
    return slope / np.maximum(sd * np.sqrt(var), 1e-12), a[:, 0], sd


RHOS = (0.0, 0.5, 0.95, 1.0, 1.0, 1.0, 1.0, 1.0)            # mostly wandering series: the hardest case decides


def _nothing_happens(n: int, sims: int, seed: list[int]) -> np.ndarray:
    """Series without any trend or change: different day-to-day carry-over, heavy-tailed noise."""
    g = np.random.default_rng(seed)
    e = g.standard_t(5, size=(sims * len(RHOS), n + 60))
    rho = np.repeat(RHOS, sims)
    y = np.empty_like(e)
    y[:, 0] = e[:, 0]
    for i in range(1, e.shape[1]):
        y[:, i] = rho * y[:, i - 1] + e[:, i]
    return y[:, 60:]


def _tail(null: tuple[np.ndarray, np.ndarray], a: float, stat: float, near: int = 8000) -> float:
    """Share of undisturbed series with a similar estimated carry-over that show at least this much."""
    rho, st = null                                                      # sorted by estimated carry-over
    lo, hi = np.searchsorted(rho, a, side="left"), np.searchsorted(rho, a, side="right")
    if hi - lo < near:
        mid = (lo + hi) // 2
        lo, hi = max(0, min(lo, mid - near // 2)), min(len(rho), max(hi, mid + near // 2))
    return float((1 + (st[lo:hi] >= stat).sum()) / (hi - lo + 1))


@lru_cache(maxsize=128)
def trend_null(n: int, sims: int = 6000) -> tuple[np.ndarray, np.ndarray]:
    z, a, _ = _trend_stat(np.arange(n, dtype=float), _nothing_happens(n, sims, [20261224, n]))
    o = np.argsort(a, kind="stable")
    return a[o], np.abs(z[o])


def direction(t: np.ndarray, y: np.ndarray) -> dict:
    """Theil-Sen slope for the size, a simulated reference for whether there is a direction at all. Chart shares
    carry over from day to day; the plain Mann-Kendall test calls every fifth wandering series a trend."""
    s = sen(t, y)
    if float(np.ptp(y)) < 1e-12:
        return {**s, "z": 0.0, "noise": 0.0, "p_mk": 1.0, "p": 1.0}
    z, a, sd = _trend_stat(t, y)
    return {**s, "z": float(z[0]), "rho": float(a[0]), "noise": float(sd[0]), "p_mk": s["p"], "p": _tail(trend_null(len(y)), float(a[0]), abs(float(z[0])))}


# --- early change: CUSUM ----------------------------------------------------------------------------

def _prewhiten(y: np.ndarray, m: int) -> tuple[np.ndarray, float]:
    """One-step surprises, centred and scaled with the m reference days only (rows are series)."""
    y = np.atleast_2d(y)
    c = np.median(y[:, :m], axis=1, keepdims=True)
    r = y - c
    v = np.sum((r[:, :m] - r[:, :m].mean(axis=1, keepdims=True)) ** 2, axis=1)
    q = r[:, :m] - r[:, :m].mean(axis=1, keepdims=True)
    a = np.where(v > 1e-18, np.sum(q[:, 1:] * q[:, :-1], axis=1) / np.maximum(v, 1e-18), 0)
    a = np.clip(a + (1 + 3 * a) / m, 0, 0.95)[:, None]
    e = r[:, 1:] - a * r[:, :-1]
    ref = e[:, :m - 1]
    mu = np.median(ref, axis=1, keepdims=True)
    sd = np.maximum(1.4826 * np.median(np.abs(ref - mu), axis=1, keepdims=True), np.sqrt(np.mean((ref - mu) ** 2, axis=1, keepdims=True)))
    return (e[:, m - 1:] - mu) / np.maximum(sd, 1e-9), a[:, 0]


def _paths(z: np.ndarray, k: float) -> tuple[np.ndarray, np.ndarray]:
    up, dn = np.zeros(z.shape), np.zeros(z.shape)
    a = b = np.zeros(len(z))
    for i in range(z.shape[1]):
        x = np.clip(z[:, i], -4, 4)                 # one wild day cannot raise an alarm by itself
        a, b = np.maximum(0, a + x - k), np.maximum(0, b - x - k)
        up[:, i], dn[:, i] = a, b
    return up, dn


@lru_cache(maxsize=256)
def cusum_null(m: int, n: int, k: float = 0.5, sims: int = 6000) -> tuple[np.ndarray, np.ndarray]:
    """Highest one-sided CUSUM within n days when nothing changes, with the same m reference days and the same
    estimation steps; next to each value the carry-over that was estimated for that series."""
    z, a = _prewhiten(_nothing_happens(m + n, sims, [20261225, m, n]), m)
    up, _ = _paths(z, k)
    o = np.argsort(a, kind="stable")
    return a[o], up.max(axis=1)[o]


def cusum(y: np.ndarray, m: int, k: float = 0.5) -> dict:
    """Two one-sided CUSUMs over the days after the first m reference days. The p-value compares the highest
    point with cusum_null and covers both directions. start = estimated index of the first changed day."""
    z, a = _prewhiten(y, m)
    n = z.shape[1]
    up, dn = _paths(z, k)
    side = 1 if up.max() >= dn.max() else -1
    path = (up if side > 0 else dn)[0]
    top = int(path.argmax())
    null = cusum_null(m, n, k)
    p = min(1.0, 2 * _tail(null, float(a[0]), float(path[top])))
    zero = np.flatnonzero(path[:top + 1] == 0)
    near = max(1, int(np.searchsorted(null[0], a[0])) - 4000)
    crit = float(np.quantile(null[1][near:near + 8000], 0.975))
    over = np.flatnonzero(path >= crit)
    return {"side": side, "peak": float(path[top]), "p": float(p), "start": m + (int(zero[-1]) + 1 if len(zero) else 0),
            "detected": m + int(over[0]) if len(over) else None, "limit": crit, "active": bool(path[-1] >= crit), "path": (up[0] - dn[0]).tolist()}


# --- retrospective change points: PELT --------------------------------------------------------------

def pelt(y: np.ndarray, penalty: float, min_size: int = 7) -> list[int]:
    """Exact best split into pieces with their own mean (Killick et al. 2012). Returns start indices of pieces 2, 3, ..."""
    n = len(y)
    if n < 2 * min_size:
        return []
    c1, c2 = np.concatenate([[0], np.cumsum(y)]), np.concatenate([[0], np.cumsum(y * y)])
    def cost(a, b):
        return c2[b] - c2[a] - (c1[b] - c1[a]) ** 2 / (b - a)
    F, prev = np.full(n + 1, np.inf), np.zeros(n + 1, dtype=int)
    F[0] = -penalty
    cand = [0]
    for b in range(min_size, n + 1):
        c = np.array([a for a in cand if b - a >= min_size])
        v = F[c] + cost(c, b) + penalty
        i = int(np.argmin(v))
        F[b], prev[b] = v[i], c[i]
        drop = {int(a) for a, x in zip(c, v) if x - penalty > F[b] + 1e-12}
        cand = [a for a in cand if a not in drop]
        if b - min_size + 1 >= min_size:
            cand.append(b - min_size + 1)
    out, b = [], n
    while b > 0:
        b = int(prev[b])
        if b > 0:
            out.append(b)
    return out[::-1]


def change_points(t: np.ndarray, y: np.ndarray, factor: float = 3.0, min_size: int = 7) -> list[int]:
    """PELT with a penalty of factor x log(n) x noise variance, widened for day-to-day correlation.
    Correlation and noise are read from the day-to-day differences, so a real level shift does not hide itself."""
    n = len(y)
    if n < 2 * min_size:
        return []
    y = np.array(y, dtype=float)
    for a, b in spikes(t, y):                           # a jump that came back within days is reported as a spike
        y[a:b + 1] = np.median(np.concatenate([y[max(0, a - 3):a], y[b + 1:b + 4]]))
    d = np.diff(y)
    q = np.quantile(d, [0.05, 0.95])                    # the jump days themselves should not count as noise
    c = np.clip(d, *q)
    c = c - c.mean()
    v = float(c @ c) / len(c)
    if v <= 1e-18:
        v = max(float(np.var(d)) / n, 1e-12)
        r = 0.0
    else:
        r = float(c[1:] @ c[:-1]) / len(c) / v           # differences of an AR(1): correlation = -(1 - rho) / 2
    rho = float(np.clip(1 + 2 * r + 2 / math.sqrt(n), 0, 0.95))
    long_run = v / max(2 * (1 - rho), 0.1) * inflation(rho, n)
    return pelt(y, factor * math.log(n) * long_run, min_size)


def spikes(t: np.ndarray, y: np.ndarray, z: float = 4.0, most: int = 3) -> list[tuple[int, int]]:
    """Short excursions (at most `most` days) that came back: (first, last index)."""
    base = np.array([np.median(np.concatenate([y[max(0, i - 7):max(0, i - 3)], y[i + 4:i + 8]])) if i >= 4 and i + 4 < len(y) else np.nan for i in range(len(y))])
    noise = max(mad(np.diff(y)), 1e-3)
    hit = np.nan_to_num(np.abs(y - base)) > z * noise
    out, i = [], 0
    while i < len(y):
        if hit[i]:
            j = i
            while j + 1 < len(y) and hit[j + 1]:
                j += 1
            if j - i < most:
                out.append((i, j))
            i = j
        i += 1
    return out


# --- several tests at once --------------------------------------------------------------------------

def bh(p: list[float]) -> list[float]:
    """Benjamini-Hochberg q-values."""
    n = len(p)
    if not n:
        return []
    o = np.argsort(p)
    q = np.minimum.accumulate((np.asarray(p, float)[o] * n / np.arange(1, n + 1))[::-1])[::-1]
    out = np.empty(n)
    out[o] = np.minimum(q, 1)
    return out.tolist()


# --- movement between markets -----------------------------------------------------------------------

def adoption(t: np.ndarray, y: np.ndarray, level: float, before: int = 7, hold: int = 3) -> dict:
    """First day the smoothed share passed `level` and stayed. Without `before` days below it first, the start
    lies before our data and no date is given."""
    if len(y) < before + hold:
        return {"state": "too_short"}
    e = ewma(t, y, 3)
    above = e >= level
    first = next((i for i in range(len(e) - hold + 1) if above[i:i + hold].all()), None)
    if first is None:
        return {"state": "not_reached"}
    if first < before:
        return {"state": "before_our_data"}
    return {"state": "reached", "day": float(t[first])}


def lead_lag(a: np.ndarray, b: np.ndarray, most: int = 14, block: int = 7, sims: int = 999, seed: int = 1) -> dict:
    """Highest correlation of the daily changes of a and b over all shifts up to `most` days. The p-value compares
    it with the highest value over all shifts after b's changes were cut into blocks and reordered, so trying
    many shifts is paid for. lag > 0: a moves first."""
    def ready(x):
        x = np.diff(x)
        x = x - ewma(np.arange(len(x)), x, 14)             # what is left after the slow part
        r = np.argsort(np.argsort(x)).astype(float)       # ranks: single wild days do not decide
        return (r - r.mean()) / (r.std() or 1)
    x, y = ready(a), ready(b)
    n = len(x)
    lags = np.arange(-min(most, n // 4), min(most, n // 4) + 1)
    X = np.stack([np.concatenate([np.zeros(max(g, 0)), x[max(-g, 0):n - max(g, 0)], np.zeros(max(-g, 0))]) for g in lags]) / n
    c = X @ y
    k = int(np.abs(c).argmax())
    g = np.random.default_rng(seed)
    nb = math.ceil(n / block)
    pad = np.concatenate([y, y[:nb * block - n]]).reshape(nb, block)
    null = np.abs(np.stack([pad[g.permutation(nb)].ravel()[:n] for _ in range(sims)]) @ X.T).max(axis=1)
    return {"lag": int(lags[k]), "r": float(c[k]), "p": float((1 + (null >= abs(c[k])).sum()) / (sims + 1)), "n": n}


def kaplan_meier(time: np.ndarray, event: np.ndarray) -> list[tuple[float, float, int]]:
    """(time, share not yet reached, number still watched). event = False: we stopped watching before it happened."""
    s, out = 1.0, []
    for x in np.unique(time[event.astype(bool)]):
        at = int((time >= x).sum())
        s *= 1 - int(((time == x) & event).sum()) / at
        out.append((float(x), s, at))
    return out


# --- forecasts --------------------------------------------------------------------------------------

def _holt(y: np.ndarray, h: int, phi: float) -> float:
    best, val = np.inf, float(y[-1])
    damp = h if phi == 1 else phi * (1 - phi ** h) / (1 - phi)
    for a in (0.2, 0.4, 0.6, 0.8):
        for b in (0.05, 0.1, 0.2, 0.4):
            lv, tr, err = y[0], 0.0, 0.0
            for x in y[1:]:
                f = lv + phi * tr
                err += abs(x - f)
                new = f + a * (x - f)
                tr = b * (new - lv) + (1 - b) * phi * tr
                lv = new
            if err < best:
                best, val = err, float(lv + damp * tr)
    return val


def _ses(y: np.ndarray, h: int) -> float:
    best, val = np.inf, float(y[-1])
    for a in (0.1, 0.2, 0.3, 0.5, 0.7, 0.9):
        lv, err = y[0], 0.0
        for x in y[1:]:
            err += abs(x - lv)
            lv += a * (x - lv)
        if err < best:
            best, val = err, float(lv)
    return val


MODELS = {
    "last_value": lambda y, h: float(y[-1]),
    "same_weekday": lambda y, h: float(y[-7 + (h - 1) % 7]) if len(y) >= 14 else float(y[-1]),
    "drift": lambda y, h: float(y[-1] + h * (y[-1] - y[0]) / (len(y) - 1)),
    "smoothing": _ses,
    "holt": lambda y, h: _holt(y, h, 1.0),
    "damped_holt": lambda y, h: _holt(y, h, 0.9),
    "robust_line": lambda y, h: float(np.median(y[-28:] - (s := sen(np.arange(len(y[-28:]), dtype=float), y[-28:], 0.0)["slope"]) * np.arange(len(y[-28:]))) + s * (len(y[-28:]) - 1 + h)),
}


def rolling(y: np.ndarray, h: int, first: int = 28, step: int = 3) -> tuple[np.ndarray, np.ndarray, dict[str, np.ndarray]]:
    """Forecasts made at each start day using only the days up to it: (start index, what happened, forecast per model)."""
    at = np.arange(first, len(y) - h + 1, step)
    return at, np.array([y[a + h - 1] for a in at]), {m: np.array([f(y[:a], h) for a in at]) for m, f in MODELS.items()}


def evaluate(series: list[np.ndarray], h: int, level: float = 0.8, first: int = 28, min_origins: int = 6, need_skill: float = 0.05) -> dict:
    """Model choice on the earlier start days, judgement on the later ones. Errors are divided by each series'
    own average daily step before the start day (MASE), so large and small groups count the same."""
    rows = {m: [] for m in MODELS}
    for y in series:
        at, real, fc = rolling(y, h, first)
        if len(at) < min_origins:
            continue
        scale = np.array([max(float(np.mean(np.abs(np.diff(y[:a])))), 1e-6) for a in at])
        now = np.array([y[a - 1] for a in at])
        for m in MODELS:
            rows[m].append((at, (real - fc[m]), scale, np.sign(real - now), np.sign(fc[m] - now)))
    if not rows["last_value"]:
        return {"horizon": h, "state": "not_enough_history", "series": 0}
    cut = np.median(np.concatenate([r[0] for r in rows["last_value"]]))
    def score(m, late):
        """late rows start after the horizon of the early ones has ended, so no outcome is shared"""
        pick = [(r[0] > cut + h) if late else (r[0] <= cut) for r in rows[m]]
        e = [(r[1] / r[2])[k] for r, k in zip(rows[m], pick)]
        raw = np.concatenate([r[1][k] for r, k in zip(rows[m], pick)])
        d = np.concatenate([(r[3] == r[4])[k & (r[3] != 0)] for r, k in zip(rows[m], pick)])
        z = np.concatenate(e)
        per = np.array([np.mean(np.abs(x)) if len(x) else np.nan for x in e])
        return {"n": len(z), "mase": float(np.mean(np.abs(z))) if len(z) else None, "mae": float(np.mean(np.abs(raw))) if len(z) else None,
                "rmse": float(np.sqrt(np.mean(raw ** 2))) if len(z) else None, "right_direction": float(d.mean()) if len(d) else None, "z": z, "per": per}
    early, late = {m: score(m, False) for m in MODELS}, {m: score(m, True) for m in MODELS}
    if not late["last_value"]["n"]:
        return {"horizon": h, "state": "not_enough_history", "series": len(rows["last_value"])}
    best = min((m for m in MODELS if m != "last_value"), key=lambda m: early[m]["mase"])
    q = float(np.quantile(np.abs(early[best]["z"]), level))
    cover = float(np.mean(np.abs(late[best]["z"]) <= q))
    a, b = late[best], late["last_value"]
    ok = np.isfinite(a["per"]) & np.isfinite(b["per"])
    wins = float(np.mean(a["per"][ok] < b["per"][ok])) if ok.any() else 0.0
    skill = 1 - a["mase"] / b["mase"] if b["mase"] else 0.0
    good = skill >= need_skill and wins >= 0.55 and abs(cover - level) <= 0.1
    return {"horizon": h, "state": "beats_baseline" if good else "no_better_than_baseline", "model": best if good else "last_value", "candidate": best, "skill": skill,
            "wins": wins, "coverage": cover, "width": q if good else float(np.quantile(np.abs(early["last_value"]["z"]), level)), "series": len(rows["last_value"]),
            "models": {m: {k: v for k, v in late[m].items() if k not in ("z", "per")} for m in MODELS}}
