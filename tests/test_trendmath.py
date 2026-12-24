"""Trend statistics against reference methods, known answers and simulated series (Phase 3C.6)."""
import itertools

import numpy as np
import pytest

from tracker.intel import trendmath as tm


def ar(g, n, rho, scale=1.0):
    e = g.normal(size=n + 50) * scale
    y = np.zeros(n + 50)
    for i in range(1, n + 50):
        y[i] = rho * y[i - 1] + e[i]
    return y[50:]


def test_ewma_matches_pandas_and_ages_over_gaps():
    pd = pytest.importorskip("pandas")
    y = np.random.default_rng(1).normal(size=40)
    t = np.arange(40.0)
    assert np.allclose(tm.ewma(t, y, 7), pd.Series(y).ewm(span=7, adjust=True).mean())
    keep = np.delete(np.arange(40), [5, 6, 20])
    s = pd.Series(y)
    s[[5, 6, 20]] = np.nan
    assert np.allclose(tm.ewma(t[keep], y[keep], 7), s.ewm(span=7, adjust=True, ignore_na=False).mean()[keep])


def test_crossover_needs_days_in_a_row():
    assert tm.crossover(np.array([-1, -1, -1, 1, -1, -1, -1.0])) == (None, None)            # one day does not count
    assert tm.crossover(np.array([-1, -1, -1, 1, 1, 1, 1.0])) == ("positive", 3)
    assert tm.crossover(np.array([1, 1, 1, -1, -1, -1.0])) == ("negative", 3)


def test_theil_sen_matches_scipy_and_ignores_an_outlier():
    from scipy import stats
    g = np.random.default_rng(2)
    t = np.arange(30.0)
    y = 0.4 * t + g.normal(size=30)
    r, ref = tm.sen(t, y, 0.0), stats.theilslopes(y, t, 0.90)
    assert r["slope"] == pytest.approx(ref.slope) and r["ols"] == pytest.approx(stats.linregress(t, y).slope)
    assert r["lo"] == pytest.approx(ref.low_slope, abs=0.02) and r["hi"] == pytest.approx(ref.high_slope, abs=0.02)
    assert r["p"] == pytest.approx(stats.kendalltau(t, y).pvalue, abs=0.01)
    y[29] = 200
    x = tm.sen(t, y, 0.0)
    assert abs(x["slope"] - 0.4) < 0.1 < abs(x["ols"] - 0.4) and tm.outlier_shift(t, y) < 0.05
    wide = tm.sen(t, y, 0.8)
    assert wide["lo"] is None or wide["hi"] - wide["lo"] > x["hi"] - x["lo"]               # correlated days say less


@pytest.mark.parametrize("n", [14, 28, 60])
def test_direction_rarely_sees_trends_that_are_not_there(n):
    g, t = np.random.default_rng(3), np.arange(float(n))
    for rho in (0.0, 0.8, 1.0):
        false = np.mean([tm.direction(t, ar(g, n, rho))["p"] <= 0.05 for _ in range(300)])
        assert false <= 0.12, (n, rho, false)                    # 0.05 on average, a little more for a purely wandering series
    if n == 28:                                                  # the plain test alone would be fooled
        assert np.mean([tm.sen(t, ar(g, n, 1.0))["p"] <= 0.05 for _ in range(300)]) > 0.15


def test_direction_finds_real_trends_and_handles_flat_series():
    g, t = np.random.default_rng(4), np.arange(28.0)
    assert np.mean([tm.direction(t, ar(g, 28, 0) + 0.3 * t)["p"] <= 0.05 for _ in range(100)]) > 0.8
    assert np.mean([tm.direction(t, ar(g, 28, 0) - 0.3 * t)["slope"] < 0 for _ in range(50)]) == 1
    assert tm.direction(t, np.ones(28))["p"] == 1.0
    gap = np.delete(t, [4, 11, 12])
    assert tm.direction(gap, 0.5 * gap + g.normal(size=25) * 0.5)["slope"] == pytest.approx(0.5, abs=0.05)


def test_cusum_false_alarms_and_delay():
    g = np.random.default_rng(5)
    for rho in (0.0, 0.8, 1.0):
        assert np.mean([tm.cusum(ar(g, 42, rho), 28)["p"] <= 0.05 for _ in range(300)]) <= 0.1
    hits = [tm.cusum(ar(g, 42, 0) + 3 * (np.arange(42) >= 32), 28) for _ in range(100)]
    assert np.mean([h["p"] <= 0.05 and h["side"] == 1 for h in hits]) > 0.85
    found = [h for h in hits if h["detected"] is not None]
    assert 32 <= np.median([h["detected"] for h in found]) <= 36          # noticed within days
    assert abs(np.median([h["start"] for h in hits]) - 32) <= 1           # and dated back to the change
    assert tm.cusum(ar(g, 42, 0) - 3 * (np.arange(42) >= 32), 28)["side"] == -1
    one = ar(g, 42, 0) * 0.5
    one[35] = 50
    assert not tm.cusum(one, 28)["active"]                                # one wild day is not a change


def test_pelt_is_the_exact_best_split():
    g = np.random.default_rng(6)
    def cost(y):
        return float(((y - y.mean()) ** 2).sum())
    for k in range(20):
        y = np.concatenate([g.normal(0, 1, 9), g.normal(g.uniform(-3, 3), 1, 10)])
        best = min((sum(cost(y[a:b]) for a, b in zip((0, *c), (*c, 19))) + 4 * len(c), list(c)) for m in range(5) for c in itertools.combinations(range(4, 16), m)
                   if all(b - a >= 4 for a, b in zip((0, *c), (*c, 19))))
        assert tm.pelt(y, 4.0, 4) == best[1]


def test_change_points_and_spikes():
    g, t = np.random.default_rng(7), np.arange(60)
    for rho in (0.0, 0.8, 0.95):
        assert np.mean([bool(tm.change_points(t, ar(g, 60, rho))) for _ in range(150)]) <= 0.08
    hit = [tm.change_points(t, ar(g, 60, 0) + 4 * (t >= 33)) for _ in range(60)]
    assert np.mean([any(abs(c - 33) <= 2 for c in h) for h in hit]) > 0.85
    y = ar(g, 60, 0) * 0.3
    y[30:32] += 5
    assert tm.change_points(t, y) == [] and tm.spikes(t, y) == [(30, 31)]


def test_bh_matches_scipy():
    from scipy.stats import false_discovery_control
    p = np.random.default_rng(8).uniform(size=40) ** 2
    assert np.allclose(tm.bh(p.tolist()), false_discovery_control(p))


def test_lead_lag_finds_the_shift_and_not_chance():
    g = np.random.default_rng(9)
    hits = []
    for i in range(20):
        x = ar(g, 95, 0.9)
        hits.append(tm.lead_lag(x[5:], x[:-5] + g.normal(size=90) * 0.3, sims=199, seed=i))
    assert np.mean([h["lag"] == 5 and h["p"] <= 0.05 for h in hits]) >= 0.9
    # two independent series that both grow: a shared upward trend is not a relationship
    t = np.arange(90) * 0.05
    assert np.mean([tm.lead_lag(ar(g, 90, 0.9) + t, ar(g, 90, 0.9) + t, sims=199, seed=i)["p"] <= 0.05 for i in range(120)]) <= 0.12


def test_adoption_dates_are_only_given_when_the_start_was_seen():
    t = np.arange(40.0)
    up = np.where(t < 20, 0.001, 0.02)
    a = tm.adoption(t, up, 0.01)
    assert a["state"] == "reached" and 20 <= a["day"] <= 22
    assert tm.adoption(t, np.full(40, 0.02), 0.01)["state"] == "before_our_data"
    assert tm.adoption(t, np.full(40, 0.001), 0.01)["state"] == "not_reached"
    assert tm.adoption(t[:5], up[:5], 0.01)["state"] == "too_short"


def test_kaplan_meier_known_answer():
    # textbook data: 6, 6, 6, 7, 10 observed; 6+, 9+, 10+, 11+ still running
    time = np.array([6, 6, 6, 6, 7, 9, 10, 10, 11.0])
    ev = np.array([1, 1, 1, 0, 1, 0, 1, 0, 0], bool)
    got = tm.kaplan_meier(time, ev)
    assert [(a, round(b, 4), c) for a, b, c in got] == [(6, 0.6667, 9), (7, 0.5333, 5), (10, 0.3556, 3)]


def test_forecasts_use_no_later_day_and_have_to_beat_the_simple_one():
    g = np.random.default_rng(10)
    y = np.cumsum(g.normal(size=70))
    at, real, a = tm.rolling(y, 7)
    z = y.copy()
    z[at[2]:] += 100                                                       # change everything after the third start day
    _, _, b = tm.rolling(z, 7)
    assert all(np.allclose(a[m][:3], b[m][:3]) for m in tm.MODELS) and real[0] == y[at[0] + 6]
    wander = tm.evaluate([np.cumsum(g.normal(size=80)) for _ in range(15)], 7)
    assert wander["state"] == "no_better_than_baseline" and wander["model"] == "last_value"
    line = tm.evaluate([np.arange(80) * 0.5 + g.normal(size=80) for _ in range(15)], 7)
    assert line["state"] == "beats_baseline" and line["skill"] > 0.3 and line["models"]["last_value"]["mase"] > line["models"][line["model"]]["mase"]
    assert tm.evaluate([y[:30]], 7)["state"] == "not_enough_history"
