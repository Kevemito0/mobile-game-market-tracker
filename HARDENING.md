# Phase 2 hardening pass

Date: 2026-12-20. Scope: fixes for an independent code review of the Phase 2 pipeline, before Phase 3.
No trend logic and no dashboard were added.

## Findings and fixes

| # | Finding | Fix | Regression tests |
|---|---|---|---|
| 1 | Chart snapshot and its entries were written in separate REST calls; a failure in between left a snapshot without (all) rows. | All writes go through database functions (`supabase/migrations/0003_hardening.sql`). `ingest_chart_snapshot` stores the snapshot and every entry in one call, so one transaction. Any error (duplicate rank, duplicate app, missing app, `ok` status without rows) rolls back everything. | `test_storage_db.py`: `test_chart_snapshot_is_atomic_on_duplicate_rank`, `..._on_duplicate_app`, `test_ok_status_without_entries_refused` |
| 2 | One generic rule: a chart counted as complete at 50% of its expected rows. | Per-source minimums in `tracker/config.py` (`MIN_COMPLETE_ROWS`), mirrored in `charts.min_complete_rows`: Apple top charts 95/100, Apple new releases 1, TapTap 10/10, Xiaomi 100/~105, 9Game 20/20, AppBrain 95/100. Fewer rows means `partial`. | `test_validate.py`: `test_apple_98_of_100_is_complete`, `test_apple_60_of_100_is_partial`, `test_taptap_9_of_10_is_partial`; `test_catalog.py`: `test_thresholds_are_source_specific`, `test_catalog_matches_database` |
| 3 | Duplicate app IDs were silently skipped or kept; several parsers renumbered ranks after dropping or filtering rows. | Every parser now keeps the source's own position. Apple new releases keep Apple's feed position, so the gaps where non-game apps were are kept. Xiaomi and 9Game items without a link keep their place, and TapTap cards without a rank number are no longer given one. The validator drops a later duplicate app, keeps the first rank, never renumbers, and marks the chart `partial`. The database enforces it with `unique (snapshot_id, app_id)`. | `test_validate.py`: `test_gaps_are_kept_not_renumbered`, `test_duplicate_app_id_rejected_first_rank_kept`, `test_bad_rows_dropped`; `test_parsers.py`: `test_apple_new_releases_filtered_to_games`, `test_apple_entry_without_id_keeps_other_ranks`, `test_xiaomi_item_without_link_keeps_positions`, `test_xiaomi_duplicate_across_pages_rejected`, `test_9game_item_without_slug_keeps_positions`, `test_taptap_card_without_rank_is_not_given_one`; `test_storage_db.py`: `test_chart_snapshot_stored_with_source_ranks` |
| 4 | A failed app-metadata write only added a note; the run could still report `success`. | Any storage error makes the run `partial` (`failed` if no chart was stored) and is counted in `stats.storage_errors`. A chart whose write failed is recorded as a `failed` snapshot with the error. A failure to open or close the run record exits the CLI with code 1, which fails the GitHub Actions job. | `test_validate.py`: `test_run_status_rules`; `test_storage_db.py`: `test_chart_write_failure_makes_run_partial_and_is_recorded`, `test_app_write_failure_makes_run_partial`, `test_finish_failure_exits_nonzero` |
| 5 | robots.txt that could not be fetched (network error, 5xx) was treated as "everything allowed". | Fail closed. A network error or any unexpected status means nothing on that host is fetched for the rest of the run; 5xx and network errors are retried twice first. A 429 or 567 marks the host as blocked. 401 and 403 mean everything is disallowed. Only 404 and 410 mean there are no rules. | `test_http.py`: `test_robots_unverifiable_means_no_fetch` (5 cases), `test_robots_429_blocks_host`, `test_robots_transient_error_then_ok`, `test_robots_404_means_no_rules` |
| 6 | The Apple 49-request limit (decision D1) was counted in the collector and ignored retries. | The cap is enforced in the HTTP client for every attempt, retries and robots.txt included (`config.HOST_REQUEST_LIMITS`). The Apple collector reads the remaining budget from the client. | `test_http.py`: `test_host_cap_counts_retries_and_robots`, `test_apple_cap_is_configured`; `test_parsers.py`: `test_apple_request_cap`, `test_apple_request_cap_counts_retries` (every Lookup failing with 503 still stops at exactly 49) |
| 7 | No view showed completeness or freshness. The only "latest" view mixed partial and complete snapshots without saying which. | New views: `chart_snapshot_completeness` (rows vs threshold, ratio, `is_complete`), `chart_freshness` (last attempt, last complete snapshot, age, `is_stale` after 36 h), `latest_complete_chart_entries` (the latest complete snapshot, still available when newer runs are partial or failed). `latest_chart_entries` now shows `snapshot_status` and `is_complete`. | `test_storage_db.py`: `test_views_keep_latest_complete_snapshot`, `test_freshness_flags_stale_and_never_collected` |
| 8 | No growth estimate or storage plan. | Measured, and growth reduced: app metadata is stored only when it changes (`content_hash`), and daily ratings and counts go to the narrow `app_metrics` table. Database size is reported in every run, with warnings at 60, 75, 85 and 95 % of the plan (first version: one at 350 MB; see docs/STORAGE.md). See below. | `test_storage_db.py`: `test_app_metadata_stored_only_when_changed`, `test_same_app_in_several_countries_and_sources`, `test_storage_report_and_warning` |
| 9 | Regression tests | Listed per finding above. | |
| 10 | A database test dropped the `public` schema of whatever `TEST_DATABASE_URL` pointed at. | Database tests need both `TEST_DATABASE_URL` and `TRACKER_DESTRUCTIVE_DB_TESTS=1`, and accept only local servers (localhost, 127.0.0.1, ::1, Unix socket). Supabase, pooler and other remote URLs are refused with a test failure, not skipped silently. The tests never touch the database in the URL: each session creates `tracker_test_<8 hex>`, works only there and drops it, and only names matching that pattern can be dropped. | `test_dbguard.py` (13 cases) |

The measurement tool found one more bug, now fixed. Storing app records for one app seen in several countries or from several sources in one call failed (`ON CONFLICT ... cannot affect row a second time`). It is covered by `test_same_app_in_several_countries_and_sources`.

## Test results

Full suite, run against a scratch local PostgreSQL 16 with all three migrations:

```
75 passed in 0.92s
```

| File | Tests |
|---|---|
| `test_parsers.py` | 17 |
| `test_http.py` | 15 |
| `test_dbguard.py` | 13 |
| `test_storage_db.py` | 12 (database) |
| `test_validate.py` | 11 |
| `test_catalog.py` | 3 (1 database) |
| `test_supabase_store.py` | 3 |
| `test_pipeline.py` | 1 |

Without a database: `62 passed, 13 skipped`. Afterwards, no `tracker_test_*` database was left on the server. CI (`.github/workflows/tests.yml`) runs the database tests against a throwaway PostgreSQL service container.

## Live dry run

`python -m tracker collect --dry-run`, 2026-12-20 22:18–22:25 UTC, all active sources, no database:

| | |
|---|---|
| Run status | `success` |
| Charts | 40 / 40 `ok` (Apple 28, TapTap 8, Xiaomi 1, 9Game 3) |
| Chart rows | 2,504 |
| App records | 4,170 |
| Requests | itunes.apple.com **49** (cap), www.taptap.cn 58, app.xiaomi.com 5, a.9game.cn 4 |
| Blocked hosts, warnings | none |
| Duration | 403 s |

Apple new releases (US) now keep Apple's feed positions (1, 6, 7, 9, 10, …). The positions in between are non-game apps that are not stored.

## Database growth and storage strategy

Measured with `tools/measure_storage.py` on a scratch database. Two real runs were loaded as day 1 and day 2, then the second was repeated to day 8, with vacuum between days:

| Table | Day 1 | Each later day |
|---|---|---|
| chart_entries | 464 KB | 358 KB |
| chart_snapshots | 56 KB | 8 KB |
| app_metrics | 376 KB | 331 KB |
| app_snapshots | 2,304 KB | changes only (13 KB/day here) |
| apps | 416 KB | ~0 (new apps only) |
| **Total** | **3.7 MB** | **≈ 0.71 MB + metadata changes** |

- **Ranking history** (`chart_entries` + `chart_snapshots`) costs about 0.37 MB a day, or 135 MB a year.
- **App metadata** costs about 565 bytes for each record that changed. Between the two real runs (23 minutes apart), 174 of 4,170 records changed (4%). Real day-to-day change is higher: app updates and new chart entries. We assume 10–20%, which is 0.24–0.47 MB a day. This will be re-measured after two weeks of real runs.
- **Estimate:** 0.95–1.2 MB a day, so **350–430 MB a year**. The upper bound without deduplication would be 3.1 MB a day (1.1 GB a year); that is what the change-only design avoids.
- **The Supabase Free plan allows 500 MB per database.** At the estimated rate, the 350 MB warning fires after roughly 9–12 months.

Zero-budget strategy, with no ranking history lost:

1. **Now (built):**
   - Change-only app metadata.
   - Narrow daily metrics.
   - No daily updates of wide rows. An earlier version updated a `last_confirmed_at` column daily. The measurement showed it grew the table by 1.9 MB a day through dead row versions, so it was removed.
   - Every run stores `stats.storage` (database and table sizes) and adds a note at 350 MB.
2. **At the warning (designed, not built yet; needed in about 9 months):** a monthly archive job in GitHub Actions (free). It would:
   - Export each closed month of `chart_snapshots`, `chart_entries`, `app_metrics` and `app_snapshots` to gzip CSV.
   - Attach the files to a GitHub Release of this repository (free; files up to 2 GB).
   - Verify the row counts and SHA-256 of each file.
   - Only then delete those months from the database, oldest first, keeping at least the last 12 months online.
   
   Ranking history is never deleted without a verified archive copy. Estimated archive size: about 1–2 MB a month compressed.
3. **Not planned:** a paid plan, or a second project to split data.

## Supabase end-to-end verification

Done on 2026-12-22.

1. **Schema:** migrations 0001–0003 were applied in the Supabase SQL Editor.
2. **Credentials:** the project's new secret key was stored as the GitHub Actions secret `SUPABASE_SERVICE_ROLE_KEY`, alongside `SUPABASE_URL`.
3. **Run:** the "Daily collection" workflow was started by hand (run 51126450179, commit `b7321e0`).
4. **Checks:** the results were read with read-only SQL through the Supabase Management API.

| Check | Result |
|---|---|
| Schema | 5 stores, 7 sources, 70 charts (40 active, 63 with a source-specific threshold above 1), 9 tables, all with RLS, 5 write functions, 5 views |
| Privileges | write functions and views: `postgres` and `service_role` only (no `anon`, no `authenticated`) |
| `collection_runs` | run 1: `success`, 8 min 05 s, `storage_errors` 0, no notes, no blocked hosts |
| Requests | itunes.apple.com 49, www.taptap.cn 57, app.xiaomi.com 6, a.9game.cn 4 |
| `chart_snapshots` | 40 snapshots, all `ok`, 2,534 rows in total |
| `chart_snapshot_completeness` | 40 of 40 complete |
| `chart_freshness` | 40 active charts, 40 fresh, 0 stale |
| `latest_complete_chart_entries` | 2,534 rows |
| Duplicate apps within a snapshot | 0 |
| App data | 1,136 apps; 4,247 app snapshots (first day: all new); 2,109 metric rows |
| Spot check | Apple US Top Grossing: 1 Roblox, 2 MONOPOLY GO!, 3 Royal Match. TapTap Hot: 1 鸣潮, 2 异人之下, 3 白银之城. 9Game daily: 1 我叫MT：崛起 |
| Database size | 15 MB, including Supabase's own system schemas |

The scheduled runs of 2026-12-21 and 2026-12-22 ran in dry-run mode, because the GitHub secrets were not set yet. Both succeeded from GitHub's runners: all 40 charts were collected and no host blocked them. From the next scheduled run on, data is written to Supabase. The workflow is scheduled for 03:17 UTC. On both days GitHub started it about 7 hours late (10:05 and 10:27 UTC); GitHub only promises a best-effort start time for scheduled workflows. A daily snapshot is still taken each day, but the time of day varies.

## Not done yet

- The archive job (step 2 of the storage strategy) is designed but not built. It will be needed in about 9 months.
- Measure the real day-to-day change rate of app metadata after two weeks of stored runs. Compare it with the 10–20% assumed above.
