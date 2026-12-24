# Data contract: what the dashboard reads

This is the interface between the backend (collector and analytics, Workstream A) and the dashboard (Workstream B). The dashboard reads only what is listed here and writes only its own watchlist.

- Read access for signed-in, authorized users is granted in migration `0005_dashboard_access.sql`.
- Anonymous visitors get nothing.
- Every relation below is read with the user's own session through PostgREST (`supabase-js`), and row-level security applies.

## Always available (migrations 0001–0003)

| Relation | Use | Key columns |
|---|---|---|
| `charts` | selectors, chart labels | chart_id, store_id, country, chart_type, chart_label, market_scope, is_ranking, active, expected_depth, max_rank |
| `stores`, `sources` | store names, rating scales, source method and terms notes | store_id, name, platform, rating_min, rating_max; source_id, name, method, enabled, notes |
| `latest_complete_chart_entries` | Rankings page: the latest complete list of each chart | chart_id, snapshot_id, collected_at, rank, store_app_id, name, app_id (app_id added by 0005) |
| `latest_chart_entries` | latest list even if incomplete, with `snapshot_status` and `is_complete` | as above |
| `chart_freshness` | Data Status and Overview: last attempt, last complete, stale flag | chart_id, last_attempt_at, last_attempt_status, last_attempt_rows, last_complete_at, is_stale |
| `chart_snapshot_completeness` | Data Status: history of ok / partial / failed | snapshot_id, chart_id, collected_at, status, entry_count, min_complete_rows, is_complete |
| `collection_runs` | last run and its status | run_id, started_at, finished_at, trigger, status, stats |
| `apps` | store ids | app_id, store_id, store_app_id, first_seen_at |
| `app_snapshots` | game details (change-only history) | app_id, source_id, country, name, developer, genre, tags, release_date, rating, rating_scale_max, store_url, collected_at |
| `app_metrics` | daily rating and count | app_id, source_id, country, collected_at, rating, rating_scale_max, rating_count |

## Analytics (migration 0004)

The dashboard checks whether a relation exists before using it. Pages that depend on analytics show "not available yet" until 0004 is applied.

| Relation | Use |
|---|---|
| `analytics_game_stats` | stored per game and chart, refreshed after every run: current rank, 1/7/30-day change (NULL when there is no reference day), best rank and date, average, volatility, days on chart, consecutive days |
| `analytics_game_days` | ranking history graph (complete snapshots only, one per day) |
| `analytics_app_profile` | game details: name, developer, release date, rating with scale, store link, primary source, last update |
| `analytics_app_genre` | original store genre plus normalized genre |
| `analytics_chart_events` | newly observed, returning, left |
| `analytics_new_entries` | new entries with release_status (recent_release / older_game_newly_observed / unknown_release_date) |
| `analytics_trends` | stored trend results with explanation, period, coverage, evidence |
| `analytics_history_coverage` | why trends are empty: observed days per chart and readiness for the 7- and 30-day windows |
| `analytics_genre_current` | stored latest genre mix per chart, with 7/30-day share change |
| `analytics_rating_changes` | rating and count changes within one source |
| `analytics_config` | threshold values, shown next to trend explanations |

## Dashboard-only (migration 0005)

| Relation | Use |
|---|---|
| `watchlist` | the user's saved games: their own rows only, read and write |
| `dashboard_status()` | Data Status: database size and the storage report, for authorized users only |

## Presentation rules the dashboard must keep

- Show the chart's store, country and chart type with every ranking. China stores are separate markets.
- Never call TapTap "Android China" or treat it as national.
- Show ratings with their scale: 4.6 / 5 or 8.9 / 10. Never average across stores.
- Never show a Top Grossing rank as revenue.
- Show NULL as "—", or as "no data" with the reason. Never show it as 0.
- Label estimated values (`estimates`) as estimates. Today only AppBrain produces them, and AppBrain is disabled.
- Empty trend lists explain why, using `analytics_history_coverage`.

## Freshness and cadence (0022)

`python -m tracker health` (`pipeline_health()`) lists the last success of every daily step; the *Game
intelligence* workflow prints it after each run. That workflow runs after the translation (also when the
translation failed) and has a 17:41 UTC safety run that stops when the day's analysis already exists.

* Rankings: daily. Google Play has none.
* App Store ratings: the D1 request cap covers a few storefronts a day. The first storefront rotates
  daily, so each one is refreshed about weekly. A day without a new rating is not a rating of zero.
* Xiaomi descriptions: up to `XIAOMI_MAX_DETAILS` (40) detail pages per run, once per game.
* App Store descriptions: every chart feed carries the store description (`summary`), so games on a
  chart get it without a Lookup request.

## App Store genre lists (0024, pilot until 2026-12-30)

`genre_lists`, `genre_list_snapshots`, `genre_list_entries`: US Top Free by game genre, at most 5 a day,
longest unread first (all 16 in about four days). Decision D1a.

* `position` is a position within one genre list. It is not a chart rank, and no ranking, trend, demand
  or chart-exit calculation reads these tables.
* The games are ordinary `apps` rows, so they count as observed supply. They are still popular games,
  only within their genre: this does not show the whole store, and US genres read first are represented
  more until all 16 were read.
* `new_games` counts games no source had shown before that list was stored. The pilot is judged on it:
  fewer than 10 per list on average means no expansion.
* After two days with a refusal (403 / 429) `genre_list_queue()` returns nothing.

## Opportunity scores (0025)
- `opportunities_latest` (last published run), `opportunity_snapshots` (daily, frozen), `score_runs_valid`, `score_configs`, `genre_list_rotation`.
  Read-only; written by `python -m tracker scores`. A null component is *not measured* and must never be shown as 0. `position` is only
  comparable inside one `scope` and `band`. `provisional` must be labelled provisional. Formulas: OPPORTUNITY_SCORING.md.
- `opportunity_watch`, `opportunity_notes`, `opportunity_feedback`: personal rows, own rows only; feedback is append-only.

## Estimates, history and training data (0026)

- `opportunity_bayes`: posterior of a share among charted games, never a chance of success. Prior, data and posterior are stored together.
- `opportunity_snapshots`: `eligible` empty = unknown (first run), not "no". `b_*` arrays: games, effective n, raw, prior mean, baseline, baseline n, prior strength, low 90, high 90.
- `training_outcomes`: empty = unknown, with the reason in `censored`. "Left the charts" is not a failure.
- `review_sources`: reviews are refused unless their source is `approved`.

## Trends (0028)

- `trend_segments_latest`, `trend_games_latest`, `trend_runs_valid`: last published run. `trend = 'unknown'` = not tested, `'unclear'` = tested, nothing stands out. Never show either as 0 or "stable".
- `growth` is a change per week of the share (0.1 = +10 %), `change_pp` is in percentage points. Values of different scopes must not be compared across stores.
- `trend_days`, `trend_forecasts`: written once, never changed. `trend_events`: changes of our collection, never market changes.
- `trend_alert_state`: personal rows. Everything else is read-only; written by `python -m tracker trends`.
