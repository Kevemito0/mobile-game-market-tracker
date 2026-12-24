# Database space: audit, budget and archive (Phase 3C.8)

Plan: Supabase Free, [500 MB database](https://supabase.com/docs/guides/platform/database-size), 1 GB files, 5 GB traffic a month ([prices](https://supabase.com/pricing)).
Over the limit Supabase may restrict the project; from about 95 % of the disk it becomes read-only. Live numbers: page **Data health**.

## Audit, 24 Dec 2026 (after three collection days)

Whole database: **172.8 MB before, 148.8 MB right after migration 0032, 164.2 MB after the next daily run** (no collected row removed). The
last number is the honest one: gaps and trends keep three runs, and trends had stored only one before. The columns show before and after that run, in kB with indexes:

| Area | Before | After | Grows with |
|---|---|---|---|
| Opportunity scores (2 runs kept) and their details | 19,504 | 20,016 | ideas |
| AI suggestions with evidence | 23,744 | 14,640 + 2,400 passages | games x traits |
| Market gaps (3 runs kept) | 24,808 | 21,824 | groups x markets |
| Text vectors | 12,376 | 2,528 | games |
| Bayesian records | 9,176 | 9,304 | ideas |
| Images (addresses only) | 11,304 | 7,280 | games |
| App records, stored on change | 7,008 | 7,048 | games x countries |
| Descriptions | 5,536 | 6,016 | games |
| Trend results | 3,232 | 9,616 (three runs stored instead of one) | groups x scopes |
| Chart entries | 3,568 | 3,568 | **every day**, about 3,300 rows |
| Ratings | 1,456 | 1,496 | **every day** |
| Translations of names | 1,176 | 1,176 | new Chinese games |
| Daily idea history, training rows, trait versions | 1,144 | 2,424 | **every day** |
| Logs and temporary data | under 200 | under 200 | runs |

Fastest growing for good: daily idea history, training rows, chart entries and ratings (about 1.3 MB a day together with their indexes and daily results), then everything
that comes with a new game. Scores, gaps and trends keep only their last runs, so they grow with the number of games, not with time.

About a fifth is **collected** and cannot be made again. The rest is **worked out** by our own analyses. Snapshots and lists are small. The results of the analyses, and the evidence behind each AI suggestion, are what fills the database.

## Savings made (nothing collected was removed)

| Change | Effect | Loses anything? |
|---|---|---|
| Text vectors in half precision, approximate index removed | 12,376 -> 2,744 kB | almost nothing: 3,598 of 3,600 nearest games the same, distances differ by at most 0.0001. Search is exact now |
| Media index holds a hash of the address | 6,632 -> 2,568 kB | no |
| "Still there" of images written weekly, not daily | stops thousands of rewritten rows a day | the date is exact to a week |
| Evidence passages stored once per game; empty room returned (0032) | 23,744 -> 17,040 kB | no: the sentence is put together when read |

Not done, because it would lose history or needs a decision: deleting old lists, thinning out days, moving rows out of the database.

## Budget

`dataset_config`: limit 500 MB, warnings at **60, 75, 85 and 95 %**. At 75 % extra discovery stops, at 85 % imports stop. The daily lists always go on.
`storage_daily` measures the size every day. After 7 days the forecast uses the measured growth; until then these estimates:

- 1.3 MB for each collection day (lists, ratings, daily results, training rows),
- 18 kB for each new game with a description (text, vector, traits, media, results).

### How long does it last? (estimates)

Start: 164 MB. Per day 1.3 MB plus 18 kB for every new game. Assumed new games a day: 150 in the first month, 60 in months two and three, 40 later (measured on the first two days: 230 and
448, the second with 188 from the genre test). The random draw of similar games adds 25 a day.

| Case | 30 days | 90 days | 180 days | 365 days |
|---|---|---|---|---|
| As it runs now | 280 MB | 430 MB | **610 MB** | **980 MB** |
| ... plus 5 genre lists every day (+0.8 MB a day) | 310 MB | 500 MB | **750 MB** | **1.3 GB** |
| ... plus one country (+0.5 MB a day) | 300 MB | 470 MB | **700 MB** | **1.2 GB** |
| ... descriptions for the 452 games without one | +6 MB once | | | |
| ... 100,000 player reviews with labels | +60 MB once | | | |
| ... training rows with known results | +10 MB | +40 MB | +85 MB | +180 MB |

**Bold: over the free plan.** As it runs now: 60 % around 30 Jan 2027, 75 % (extra discovery stops)
around 3 Mar 2027, full around 30 Apr 2027. A decision (archive or a paid plan) is needed by the end of February. These are estimates with two days of growth behind
them; Data health shows the measured speed after 7 days; until then it carries
the speed of the first days forward (339 new games a day), so its date is much earlier than this table. **No larger collection should be switched on before that decision.**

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
