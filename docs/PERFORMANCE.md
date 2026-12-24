# Dashboard database performance (migration 0013)

## Incident, 23 Dec 2026

The Release Calendar and Analytics pages failed with PostgreSQL statement timeouts (SQLSTATE
57014; the `authenticated` role has `statement_timeout = 8s`): `analytics_release_counts` ×12,
`release_calendar` ×6, `analytics_new_entries` ×1, all within about five minutes.
`pg_stat_statements` on the live database (role `authenticated`) showed the dated calendar query
at 7274 ms mean / 7934 ms max, another calendar query at 6066 ms max, and the undated one at 128–140 ms.

## Root cause

Measured with `EXPLAIN (ANALYZE, BUFFERS)` as a signed-in dashboard user (role `authenticated`,
row-level security on) on a local copy, and with `tools/bench_dashboard.py`.

* `app_names_en`, `app_genre_main`, `app_store_release`, `analytics_app_genre` and
  `analytics_app_profile` are `DISTINCT ON` / `GROUP BY` views over `analytics_app_latest`, which
  sorts **every row of `app_snapshots`** on every query.
* The planner cannot estimate how many rows these views return (it assumes 1 or 200), so it
  chooses nested loops that **re-run a whole view once per outer row**. For a 30-day calendar,
  `app_names_en` was computed 261 times (1339 rows sorted each time); `app_genre_main` was
  nested the same way inside `analytics_release_counts`.
* Cost grows with calendar rows × games × snapshots. The second collection day (22 → 23 Dec)
  pushed the live queries past the 8 s limit. RLS was not the cause: the policies use
  `(select is_dashboard_user())`, evaluated once per query; the plan was equally slow as owner.
* Frontend: `isTransient()` matched "statement **timeout**", so every database timeout was
  retried twice automatically — three expensive queries per page view — and retried again when
  the tab became visible.

## Fix

**Precomputed per-game tables.** The five views are computed once after each data change and
stored in tables with real statistics and indexes:

| View (unchanged name and columns) | Table | Index |
|---|---|---|
| `analytics_app_profile` | `cache_app_profile` | (app_id, country) |
| `analytics_app_genre` | `cache_app_genre` | (app_id, country) |
| `app_names_en` (canonical and English names) | `cache_app_names` | unique (app_id) |
| `app_genre_main` (normalised main genre) | `cache_genre_main` | unique (app_id) |
| `app_store_release` (store release dates) | `cache_store_release` | unique (app_id), (release_date) |

The views now read these tables, so everything built on them — `release_calendar`,
`game_catalog`, `genre_release_stats`, `release_verification`, the analytics functions and game
pages — gets faster without changing its definition or result. The original definitions are kept
as `*_live` views and are what the refresh reads. Best observed ranks and daily genre counts were
already precomputed (`analytics_game_stats`, `analytics_genre_current`); with the genre table in
place the genre history needs no further cache.

Also: `analytics_release_counts` finds "charted" games with one grouped lookup instead of a
correlated query per game; new indexes `apps_first_seen_day` and `game_releases_app`.

**Refresh.** `refresh_dashboard_cache()` rebuilds all five tables in one transaction (readers see
the previous rows until it commits) and records the time in `dashboard_cache_status`. It runs:

1. at the start of `refresh_analytics()`, i.e. at the end of every collection run;
2. after the translation job stores names (`tracker/translate.py`);
3. in the migration.

Live: 398 ms per refresh. Between a collection's first write and its end, the dashboard shows the
previous run's names, genres and dates — never a mix, never missing rows.

**Access.** Same rules as every dashboard table: row-level security, signed-in dashboard users
read, anon and other accounts get nothing, only the database owner writes (the refresh is
`security definer`, executable by the service role only). Checked by `tests/test_dashboard_cache_db.py`,
`tests/test_access_db.py` and the post-deploy `tools/verify_access.py`.

**Frontend.** A database statement timeout is never retried automatically, is not re-sent for 30 s
(navigating back and forth does not repeat it) unless the user presses **Try again**, and does not
reload by itself when the tab becomes visible. Network failures and client timeouts keep their two
bounded retries.

`statement_timeout` was **not** raised.

## Results

Local copy scaled to production size and beyond (11,925 snapshots), signed-in dashboard user,
worst of three runs; results compared by fingerprint:

| Query | Before | After | Result |
|---|---|---|---|
| Calendar, 7 days | 1775 ms | 26 ms | identical |
| Calendar, 30 days | 2921 ms | 17 ms | identical |
| Calendar, 90 days | 5131 ms | 21 ms | identical |
| Calendar, default (−30…+60) | 3133 ms | 16 ms | identical |
| Calendar, custom 400 days | 8313 ms | 25 ms | identical |
| Calendar, undated | 79 ms | 8 ms | identical |
| Release counts, 7 / 30 / 90 days | 15703 / 13055 / 15345 ms | 56 / 52 / 54 ms | identical |
| Release counts, genre + store | 1284 ms | 15 ms | identical |
| Genre history, 30 days | 1238 ms | 64 ms | identical |
| Coverage | 708 ms | 41 ms | identical |
| Genre release stats | 259 ms | 41 ms | identical |
| Game catalog, 1000 rows | 873 ms | 313 ms | one row differs (below) |

The one difference is intended: `app_genre_main` picked the US or UK listing's genre label at
random when both existed (e.g. "Roleplaying" vs "Role-Playing" for one game). It now prefers US,
then UK, then Google Play, then the lowest label, so the result is the same on every run.

Production after the migration (`EXPLAIN ANALYZE` on the live database):

| Query | Before (pg_stat_statements) | After |
|---|---|---|
| Calendar 7 / 30 / 90 days | 7274 ms mean, 7934 ms max | 8 / 9 / 13 ms |
| Calendar default / custom 400 days | up to 6066 ms | 9 / 15 ms |
| Calendar undated | 128–140 ms | 3 ms |
| Release counts default / 7 / 30 / 90 days | timed out (> 8 s) | 89 / 32 / 34 / 37 ms |
| Genre history 30 days | — | 69 ms |
| Entries after release | — | 299 ms |
| Repeated: 50 calendar queries (5 ranges × 10) | — | median 11 ms, max 134 ms |
| Repeated: 10 release-count queries | — | median 36 ms, max 59 ms |

Storage: the five tables take 2.8 MB (database 43 MB). Each refresh rewrites them; autovacuum
reclaims the old rows.

## Maintenance rule

A migration that changes one of the five views must redefine its `*_live` view (the table's
columns must still match, or the table is recreated) and end with `select refresh_dashboard_cache();`.
A new job that writes names, genres or release dates must call `refresh_dashboard_cache()` afterwards.

`tools/bench_dashboard.py <dsn> <dashboard-user-uuid> --json out.json` re-measures every dashboard
query as a signed-in user and fingerprints the results for before/after comparisons.

## Headroom and what grows

* The collector's `refresh_analytics()` took up to 1.8 s on the live database before 0013; the cache
  refresh adds about 0.4 s, well inside the 8 s limit.
* The refresh still reads `analytics_app_latest`, which sorts all of `app_snapshots` (about 8.7 k
  rows after two days, growing by roughly 1–9 k rows per day). This now happens once per collection
  run instead of on every page view. If the refresh ever approaches the limit, the next step is a
  "latest snapshot per app, source and storefront" table maintained during ingest, so the refresh
  no longer reads history.

## 0014: chart new entries (follow-up, 23 Dec)

Home and Trends showed "canceling statement due to statement timeout" at 12:41 UTC, before 0013
reached production (12:48). Both pages read `analytics_new_entries`, which recomputed every chart's
full entry history per request and, before 0013, re-ran `analytics_app_profile` inside it. The
day-two collection created the first real new entries. While the 7–15 s calendar and analytics
queries (each retried twice by the old frontend) were running, the small database was saturated
and these queries also ran past 8 s.

0014 stores `analytics_new_entries` in `cache_new_entries` (same pattern, refreshed with the others;
original kept as `analytics_new_entries_live`). Results identical; on a scaled copy with 780 new
entries, as a dashboard user: 338 ms → 1.8 ms. Live, the query had grown to 338 ms after two days
and would have kept growing with every collected day.

Home and Trends now load their secondary parts (climbers, fallers, new entries, coverage, names,
icons) independently: if one fails, the page shows the rest and names the missing part with a
Try again link, instead of failing as a whole.

## 0027 and 0028: daily rebuilds (24 Dec)

`intel_derive_rules` hit the 8 s limit once (run 51569017356). It was not slow itself (12 ms): the step before it, `intel_refresh_official`, had just
used about 7 s of CPU comparing every store tag with every rule (about 10 million comparisons), and the free plan slows down after such bursts.
The retry added earlier worked, but the cause is removed in 0027:

| Function | Live before (mean / max) | Local before → after |
|---|---|---|
| `intel_refresh_official` | 6,492 / 7,742 ms | 2,980 → 54 ms |
| `mech_refresh` | 4,261 / 5,662 ms | 1,948 → 526 ms |
| `gap_apply_feasibility` | 4,107 / 5,657 ms | 138 → 23 ms |
| `intel_derive_rules` | timed out once | 17 → 12 ms |

First live run after 0027 (24 Dec 13:14 UTC, one call each, whole request including network): `intel_refresh_official` 1.8 s, `mech_refresh` 3.5 s,
`gap_apply_feasibility` 1.8 s, `intel_derive_rules` 1.5 s. No timeout.

Tags are looked up instead of compared one by one, chart facts are counted once per game, and unchanged rows are no longer deleted and written again
(before: about 90,000 deletes a day in the classification tables). Results were compared row by row on a copy of the production data: identical, except
that 95 evidence texts now use the English genre name. No limit was raised.

The trend job reads `trend_chart_days` (about 0.5 kB a row plus index) instead of `chart_entries`, computes in GitHub Actions, and stores finished rows.
With 75 invented days at production size it takes about 30-45 s there, and the page reads about 240 kB before compression.

### Growth

Measured on 24 Dec: 160 MB. Per day: charts 0.5 MB, game snapshots 0.8, daily opportunity records 0.35, trends 0.2, other 0.2, plus about 26 kB for every
game seen for the first time (230-260 a day so far, without the genre lists). Projection with 60 and with 200 new games a day:

| | 30 days | 90 days | 180 days | 365 days |
|---|---|---|---|---|
| Database | 280-390 MB | 500-830 MB | 0.8-1.5 GB | 1.5-2.8 GB |

The free limit of 500 MB is reached between early February and late March 2027. Nothing is deleted automatically. Before then, decide on compacting old
`chart_entries` (already kept in short form in `trend_chart_days`), `app_snapshots` and old text classifications.
