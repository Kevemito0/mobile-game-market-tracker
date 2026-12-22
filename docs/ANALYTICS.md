# Phase 3: market analytics engine

All analytics are SQL views and functions in `supabase/migrations/0004_analytics.sql`, computed from the stored daily chart snapshots. Nothing is estimated or filled in.

## Ground rules

1. **Observed day.** A chart counts as observed on a UTC date only when it has a complete snapshot that day: status `ok` and at least the source-specific number of rows (`charts.min_complete_rows`).
   - If several complete snapshots exist that day, the latest one is used.
   - A day without a complete snapshot is unobserved. This covers failed collections, partial snapshots and days without a run.
2. **Unobserved days are not data.**
   - A game missing on an unobserved day has not left the chart, and its rank is not zero.
   - All day counts are counts of observed days.
   - A streak runs across unobserved days. Those days neither break it nor add to it.
3. **Comparisons use observed days.**
   - "1 day ago" means the chart's previous observed day. Its date is returned (`ref_1d`) and so is the gap (`days_since_prev_observation`).
   - "7 days ago" means the latest observed day between 7 and 9 days before (tolerance: `reference_tolerance_days` = 2). "30 days ago" works the same way with 30 to 32 days.
   - With no such day, the change is NULL, never 0.
4. **Positions gained.** A rank change is the earlier rank minus the current rank. Positive means the game moved up.
5. **Newly observed is not newly released.**
   - `new_entry` means the first time the tracker saw the game on that chart.
   - `analytics_new_entries.release_status` uses the store release date:
     - `recent_release`: released at most `recent_release_days` (30) before first observation.
     - `older_game_newly_observed`: released earlier than that.
     - `unknown_release_date`: the source gives no release date. TapTap, Xiaomi and 9Game give none.
   - The chart's first observed day is the baseline and produces no events.
6. **Rank range.** A rank above a fixed-depth ranking's maximum (Apple 100, TapTap 10, 9Game 20, AppBrain 100) is rejected twice: by the collector and again by the database.
   - The Xiaomi list length varies, so it has no cap.
   - Release lists have no cap either. Apple new releases keeps raw feed positions, and the live feed returned position 110 with `limit=100`.
7. **Separate markets.**
   - Every result belongs to one chart: one store, one storefront and one chart type.
   - TapTap, Xiaomi and 9Game are separate China markets and are never combined.
   - Ratings are compared only within the same source and storefront. Scales differ: Apple uses 5, TapTap and 9Game use 10.
   - Top Grossing rank is a position on Apple's list, not revenue.

## Views

| View | Grain | What it gives |
|---|---|---|
| `analytics_chart_days` | chart × observed day | the snapshot used that day, `day_index` (1, 2, … over observed days), `prev_obs_date` |
| `analytics_game_days` | chart × observed day × game | rank history from complete snapshots only |
| `analytics_game_chart_stats` | chart × game | first/last observed, days on chart, current rank, best rank (and date), average rank, volatility (sample standard deviation of rank), consecutive observed days, 1/7/30-day change with the reference dates used, `observed_since_tracking_start` |
| `analytics_chart_events` | chart × observed day × game | `new_entry`, `returning`, `left` between two consecutive observed days |
| `analytics_new_entries` | chart × game | new entries with `release_status` |
| `analytics_rating_changes` | game × source × storefront | rating and rating-count change over 7/30 days |
| `analytics_history_coverage` | chart | observed days, span, and whether the 7-day and 30-day trend windows are covered |
| `analytics_app_profile` | game × storefront | name, developer, release date, rating with its scale, store link, last update. Takes the richest source first. |
| `analytics_app_genre` | game × storefront | original store genre as given, normalized genre, and the basis of the match |
| `analytics_genre_daily` | chart × observed day × genre | games and share of chart rows |
| `analytics_genre_latest` | chart × genre | latest mix with 7/30-day share change |
| `analytics_trends` (table) | result | trend results. `refresh_analytics()` recomputes them after every collection run. |

## Genres

- **Original genre** is kept exactly as the store gives it:
  - Apple: the first game sub-genre, in the storefront's language.
  - TapTap: `applicationSubCategory`.
  - Xiaomi: the list category.
  - 9Game: the first tag.
- **Normalized genre** comes from the explicit `genre_map` table:
  - Apple: by language-independent genre id (from Lookup `genreIds`, stored since this phase). The ids were paired with their localized names from live Lookup responses for all 7 storefronts.
  - Older Apple rows without ids: by localized label, only where the label is unambiguous. "Music" and "Sport(s)" are also non-game Apple categories, so they are not matched by label.
  - China stores: only clear categories are mapped (`basis = store_label`). Broader matches are marked `store_label_broad`, with a note. Style or business-model labels stay unmapped, for example 买断制 (buy-to-play), 二次元 (anime style) and 开放世界 (open world).
- **Games without genre data** are counted as `No genre data`. Values with no mapping are counted as `Unmapped`. Neither is ever guessed.

## Trend detection

`analytics_compute_trends(as_of)` returns every result for a day. `refresh_analytics()` stores them for the latest observed day.

Each result has:
- the explanation, as a plain sentence;
- the observation period (`period_start`, `period_end`);
- coverage: `observed_days`, `calendar_days`, and their ratio `coverage`;
- `evidence` (JSON with the numbers used);
- `score`, which orders results within a trend type.

**No result is produced when the history is insufficient.** A chart qualifies for a window of W days only when:
- it has been tracked since the window's first day, and
- at least `min_coverage` (70%) of the W days are observed.

`analytics_history_coverage` shows how far each chart is from qualifying.

Thresholds live in the `analytics_config` table. Change a value there and the next refresh uses it. In the table below, D is the chart depth: the maximum rank, or the expected depth for Xiaomi.

| Trend | Window | Rule | Score |
|---|---|---|---|
| Rising | 7 days | present on the first and last observed day of the window; gained ≥ max(2, 15% of D) positions; on the chart ≥ 70% of observed days | positions gained ÷ D |
| Declining | 7 days | lost ≥ max(2, 15% of D) positions, or left the chart, with presence ≥ 70%. "Left" uses D+1 as its end position. | positions lost ÷ D |
| Emerging | 7 days | first observed on the chart inside the window; the chart was observed on ≥ 7 days before that, so the game is genuinely new to the chart and did not simply predate tracking; on the chart ≥ 3 days and ≥ 60% of observed days since; on it now | (D + 1 − best rank) ÷ D × presence since entry |
| Consistently popular | 30 days | on the chart ≥ 90% of observed days; average rank ≤ 25% of D | presence × (1 − average rank ÷ D) |
| Short-lived | 30 days | first observed inside the window, after ≥ 7 tracked days; on the chart ≤ 7 observed days in total; absent on the last ≥ 3 observed days | (D + 1 − best rank) ÷ D |
| Multi-country rising | 7 days | the same store app is rising or emerging in ≥ 2 countries for the same store and chart type. Only Apple has one app id across countries. | number of countries |
| Emerging genre | 7 days | genre share of chart rows up ≥ 5 percentage points and ≥ 2 games | share gained |
| Persistent genre | 30 days | genre ≥ 10% of chart rows on ≥ 90% of observed days | average share |

Trends are computed only on ranking charts. Apple new releases is a release list, not a ranking.

## Performance

`tools/perf_analytics.py` fills a scratch local database with a synthetic year: 40 active charts × 365 days, 1.1 million chart rows, 172 MB. It then times each query. Results on PostgreSQL 16 in the build container:

| Query | Time |
|---|---|
| ranking history of one game, latest complete chart, freshness | ≤ 0.02 s |
| `analytics_game_chart_stats`, one chart / all charts (live view) | 1.7 s / 4.3 s |
| `analytics_chart_events`, one chart | 1.9 s |
| `analytics_genre_latest`, all charts | 0.09 s |
| `refresh_analytics()` (stats, genre mix and all trends) | 15.6 s, once per collection run |
| stored `analytics_game_stats` / `analytics_genre_current` | < 0.01 s |

- The dashboard reads the stored tables. The live views stay available for checks and ad-hoc queries.
- The heavy views use window functions and single-pass aggregates. An earlier version used per-row subqueries and did not finish in 13 minutes on the same data.
- Storage: views take no space. The stored tables hold only current values: one row per game and chart ever seen, about 5 MB after a year, plus a few hundred trend rows. Growth comes from the collected history, as estimated in HARDENING.md.
- If `refresh_analytics()` fails (for example, 0004 is not applied yet), the run records a note. The collected data is already stored, so the run status does not change.

## Tests

`tests/test_analytics_db.py` checks every rule above against hand-built fixtures:
- missing days, partial snapshots, two snapshots on one day, re-entry;
- the first-day baseline, and new-entry versus release;
- 7-day reference tolerance, insufficient history, low coverage;
- each trend type, multi-country results, rating changes;
- genre mapping by id and by localized label, the no-guess cases, emerging genres;
- database-side rank-range rejection.
