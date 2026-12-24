# Trend intelligence (Phase 3C.6)

Which kinds of games gain or lose room on the ranking charts, how sure that is, and what is still unknown.
Code: `tracker/intel/trendmath.py` (statistics), `tracker/intel/trends.py` (engine). Database: migration 0028. Page: Trend Radar.
Runs once a day in "Game intelligence", after the market gaps and before the opportunity scores. The page only reads stored rows.
All settings are in `trend_configs` (versioned, append a row to change them); every run names its version.

## 1. Data

`trend_chart_days` keeps one row per ranking chart and day: the last complete reading, as an ordered list of games. A failed or partial
reading leaves no row. Google Play has only editorial lists, so it has **no** trend. Scopes are never mixed: `all` (App Store, all
countries), each App Store country, and TapTap, Xiaomi and 9Game each on their own.

* **Fixed charts.** A scope uses the charts present on at least 80 % of its days. A new chart is left out until then, so it cannot look like growth.
* **A day counts only when every chart of the scope was complete.** Otherwise it is a gap: no zero, no exit, no alert.
* **Today's classification is used for every past day.** Classifying more games moves all days alike. If the share of positions we can
  classify still moves by more than 5 points (first against last third of the period), directions and stages are hidden (`collection_change`).
* **Genre-list games** (decision D1a) are not chart positions and never enter a series; cards state how many exist.
* `trend_events` lists our own changes (new chart, new classifier, missing day, genre lists). They are never market changes.
* "Entered", "came back" and "left" count chart presence. "New release" uses the store's release date. A game that left the charts is
  censored, not failed. A game seen on the first day has no entry date.

Share = positions of the group / positions of all games with a known genre (or trait, or publisher). Tested series:
`y = log((positions + 0.5) / (known positions + 1))`. Strength weights a position by `1 / log2(rank + 1)`.

`trend_days` stores what was published for each group and day. A trigger refuses changes, deletes and rows for other days, so later
back-tests see only what was known at the time.

## 2. Methods

| Method | Definition | Days |
|---|---|---|
| Average (EWMA) | spans 3, 7, 14, 30; `alpha = 2 / (span + 1)` = 0.5, 0.25, 0.133, 0.065; starts at the first value; a gap of k days ages the past k times | 1 (display) |
| Crossover | 7-day average against the slow one (30 days, or 14 while there are fewer than 30); must hold 3 days | 14 |
| Direction | Theil-Sen slope, interval widened for carry-over between days, tested as in section 3; shown next to least squares and the largest effect of one day | 14 |
| CUSUM | both sides; reference = the days before the last 14; limit from simulated series with the same carry-over | 28 |
| Change points | PELT, squared error, penalty `3 * log(n) * variance * carry-over`; spikes are removed first and listed on their own | 28 |
| Speed / acceleration | weekly slope of the 7-day average over the last 7 days, minus that of the 7 before | 28 |
| Saturation | six signs, see section 5 | 42 |
| Comeback | a tested fall of at least 30 % over 14 days or more, then a tested rise | 60 |
| Which market first | cross-correlation of the daily changes after removing the 14-day average, largest of all tested shifts, against the same series cut into 7-day blocks and reordered | 60 |
| Forecast test | section 6 | 60 |
| Time to arrival | Kaplan-Meier, needs 10 observed arrivals | 90 |
| Seasonality | not computed; needs at least 180 days | 180 |

Change points: `changed_on` is the estimated day, `found_on` the day a run first reported it. BOCPD was not used (its result depends on an
assumed change rate we cannot check yet); binary segmentation is an approximation of what PELT solves exactly.

The day limits are minimums. A group also needs 5 games, 3 publishers, 2 positions a day, and 70 % of the days. The brief proposed ranges;
two differ: lead-lag waits for 60 days, and 14 days find only very strong trends (section 3).

## 3. Is it a trend or noise?

Chart shares wander: yesterday carries over into today. An ordinary trend test then sees trends that are not there. We therefore compare the
statistic with simulated series that have no trend, conditional on the estimated carry-over (mix of 0, 0.5, 0.95 and pure wandering, t5 noise).
False-discovery rate 10 % per scope, separately for genres, traits, combinations and publishers. "Up" or "down" also needs 10 % total change.

Share of trendless series reported at a nominal 5 % (simulation; not market data):

| Carry-over | 14 days | 28 days | 60 days | plain Mann-Kendall |
|---|---|---|---|---|
| up to 0.8 | 0-0.2 % | up to 0.8 % | 0-4.3 % | grows with carry-over |
| 0.95 | 3.7 % | 3.0 % | 0.7 % | 16-25 % |
| pure wandering | 8.0 % | 7.8 % | 5.7 % | higher |

Chance to find a real trend of 0.3 noise units a day: 1-20 % after 14 days, 23-94 % after 28, 62-100 % after 60 (less with more carry-over).
**After two weeks "no clear direction" mostly means "cannot tell yet".**
CUSUM: 0-5.3 % false alarms; a jump of 3 noise units is found in 95 % (no carry-over), 23 % (0.5), 5-12 % (more).
Change points: 0-4 % false up to 0.95, 5-15 % for wandering; a jump of 4 units is found in 97.5 % / 43 %.
Lead-lag: 6.5 % false; a true 5-day lag was found every time with 90 days.

## 4. Who carries it

The change is recomputed without the strongest game and without the strongest publisher. If less than 70 % of it is left, the label is
`single_game` or `single_publisher`, and no growth stage is given. "Broad" needs three publishers moving.

## 5. Life-cycle

Measured each day; shown only after **three collection days in a row** (`trend_state`). First rule that applies:

1. Not enough days, coverage, games or publishers, or our collection changed: *Not enough data*.
2. Up: single game or publisher → *No clear direction*; after a tested fall → *Resurging*; faster last week → *Accelerating*; small (lowest 35 %
   of its kind) with three publishers moving → *Emerging*; otherwise *Growing*.
3. Down: *Declining*.
4. Not moving, four or more saturation signs: *Saturating*.
5. Steady and large (top 35 %): *Established*; steady, small and at least 30 % of its games under a year old: *Experimental*.
6. Everything else: *No clear direction*. That is a valid answer.

Saturation signs: more competing games, more new releases, newcomers weaker, newcomers leave sooner, games grow faster than strength,
releases more alike. An unmeasured sign stays unmeasured; a level needs four measured signs. Many games alone are no sign, and no
"remaining lifetime" is given.

Arrival in a country: the first of three days at half of the middle country's highest share. A country above it on our first day is
"already there" and gets no date. Order in time is not a cause.

Breakout games: a release of the last 60 days, or a rise far above the others; in the top 5 % of its genre or age group (10+ games);
present on 70 % of the days since it entered. Candidate after 7 days, breakout after 14. Kinds: new release, came back, after an update, a few days
only, unknown. Advertising is not visible, so growth is never called organic.

## 6. Forecasts

Seven models: last value, same weekday, drift, exponential smoothing, Holt, damped Holt, robust line. For 7, 14 and 30 days, from rolling start days, each using
only earlier days. The model is chosen on the earlier start days and judged on later ones whose outcomes do not overlap. Errors: MAE, RMSE, MASE,
right direction, share inside the 80 % range. No MAPE. A forecast is shown only if it beats "nothing changes" by 5 %, in 55 % of the groups, with
70-90 % inside its range. Every forecast is stored before its day and cannot be changed; `trend_forecast_errors` compares it with what happened.
Since Phase 3C.8 the tests use only the daily shares that were recorded on the day itself (`trend_days`), not shares worked out again with today's
traits, so that later knowledge cannot improve the test. Until enough recorded days exist the state is "not enough history".
**No predictive accuracy is claimed: no stored forecast has an outcome yet.**

## 7. Opportunity score (`score2`)

Trend momentum (still 15 points) now comes from the same test: `50 + 50 tanh(z / 2)`, `z` = the weaker of all games and all but the strongest,
reduced for total changes under 10 %. It uses the change only, never the size, which is already in demand and comparable performance.
The other six components and all weights are unchanged. Until 14 days it is unavailable, its points stay missing, and `score1` and `score2`
give the same numbers. The old value is stored as `previous_method`. Trend notes on an idea change no score.

## 8. Alerts

Internal only. Kinds: new trend, speeding up, strong game (top five per store), filling up, change of direction, arrived in a country, better
evidence, new analysis. Stage alerts follow the three-day rule. Not on a day with missing charts. Same subject at most every 14 days, at most 20 a day,
best supported first. Read and dismissed marks are personal rows.

## 9. Limits

* Charts show positions, not downloads, revenue or advertising. "Supply" means games seen on charts.
* Collection started on 22 December 2026, in the holiday season. The first stages will describe a return from the holidays.
* Traits are suggestions from store texts for most games. A wrong trait stays wrong on every day.
* Countries share many games, so ten countries are not ten independent observations.
* Publisher names are used as the store gives them.

## 10. Tests

`tests/test_trendmath.py` (against pandas, SciPy and an exhaustive search), `tests/test_trends.py` (invented markets: quiet, growth, decline, spike,
comeback, single game or publisher, missing days, new chart, more classifications, genre lists, separate stores, lag, saturation, day-by-day replay),
`tests/test_trends_db.py` (guards, publication checks, alerts, access). Invented data exists only in the tests.
