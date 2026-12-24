# Database space: audit, budget and archive (Phase 3C.8)

Plan: Supabase Free, [500 MB database](https://supabase.com/docs/guides/platform/database-size), 1 GB files, 5 GB traffic a month ([prices](https://supabase.com/pricing)).
Over the limit Supabase may restrict the project; from about 95 % of the disk it becomes read-only. Live numbers: page **Data health**.

## Audit, 24 Dec 2026 (after three collection days)

<!-- audit table: added after the first run with the new version -->

About two thirds is **worked out** by our own analyses and can be computed again; one third is **collected** and cannot. Snapshots and lists
are small. The results of the analyses, and the evidence behind each AI suggestion, are what fills the database.

## Savings made (nothing collected was removed)

| Change | Effect | Loses anything? |
|---|---|---|
| Text vectors in half precision, approximate index removed | 12,376 -> 2,744 kB | almost nothing: 3,598 of 3,600 nearest games the same, distances differ by at most 0.0001. Search is exact now |
| Media index holds a hash of the address | 6,632 -> 2,568 kB | no |
| "Still there" of images written weekly, not daily | stops thousands of rewritten rows a day | the date is exact to a week |
| Evidence passages stored once per game | in new analyses; see the table | no: the sentence is put together when read |

Not done, because it would lose history or needs a decision: deleting old lists, thinning out days, moving rows out of the database.

## Budget

`dataset_config`: limit 500 MB, warnings at **60, 75, 85 and 95 %**. At 75 % extra discovery stops, at 85 % imports stop. The daily lists always go on.
`storage_daily` measures the size every day. After 7 days the forecast uses the measured growth; until then these estimates:

- 1.3 MB for each collection day (lists, ratings, daily results, training rows),
- 18 kB for each new game with a description (text, vector, traits, media, results).

### How long does it last? (estimates)

<!-- scenarios: added after the first run with the new version -->

## Archive

`tools/archive.py` copies lists, app records, ratings and Google Play lists before a chosen day to Parquet files. It reads each file back with DuckDB
and compares every row with the database (row count and SHA-256). On our real first days: 11.4 MB in the database became **0.45 MB** (96 %
less), all verified. DuckDB can query such files directly, also together.

- The tool has no delete function and refuses folders inside this public repository.
- Archiving alone frees no space. Space comes only from deleting verified old rows, which is **not done and needs your approval**.
- Where files could go: a private Supabase bucket (1 GB free, enough for years at this size) or your own computer. Not GitHub.
- Sensible moment: when the database reaches 60 %. Lists older than 180 days would go first. Trend methods need up to 180 days in the database.

## Costs, if the free plan is no longer enough

Supabase Pro costs $25 a month with 8 GB included, then $0.125 per GB. At the fastest scenario above that is enough for several years. Nothing was bought.
