# Mobile Game Market Tracker

A zero-budget mobile game market intelligence project: game rankings, trends and long-term popularity across US, CN, GB, DE, FR, ES, IT and Türkiye (plus Japan and South Korea Top Free and Top Grossing for comparison), from official APIs, public feeds and permitted public pages.

**Status: Phase 2 (collection pipeline) in progress.** Daily collectors, the Supabase schema and the GitHub Actions schedule are in place. Trend algorithms and a dashboard come later.
See **[DATA_SOURCE_REPORT.md](DATA_SOURCE_REPORT.md)** for the Phase 1 findings, **[DECISIONS.md](DECISIONS.md)** for the decisions taken after that review, and **[HARDENING.md](HARDENING.md)** for the Phase 2 hardening pass, test results and storage strategy.

## Layout

| Path | What |
|---|---|
| `tracker/` | Production collector package (`python -m tracker collect`) |
| `tracker/sources/` | One module per source: `apple`, `taptap`, `xiaomi`, `ninegame`, `appbrain` (disabled, D3), `google_play` (detail pages, editorial lists, iOS links; no charts, see docs/GOOGLE_PLAY.md) |
| `supabase/migrations/` | `0001_init.sql` (tables, RLS), `0002_seed_reference.sql` (stores, sources, 70 chart definitions), `0003_hardening.sql` (atomic write functions, completeness thresholds, views, change-only app metadata). Apply in order. |
| `.github/workflows/` | `collect.yml` (daily 03:17 UTC + manual), `tests.yml` |
| `tests/` | pytest suite with saved real pages in `tests/fixtures/` |
| `tools/measure_storage.py` | Measures database growth from a real dry-run file on a scratch local database |
| `poc/` | Phase 1 proof-of-concept collectors and `run_validation.py` |
| `results/` | Phase 1 test evidence |

## Running

```
pip install -r requirements.txt
python -m tracker collect --dry-run                      # all active sources, writes output/run_<time>.json
python -m tracker collect --dry-run --only apple,9game   # groups: apple, taptap, xiaomi, 9game, appbrain
python -m tracker collect                                # writes to Supabase
```

Writing to Supabase needs two environment variables (never commit them): `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`.
In GitHub, add them under Settings → Secrets and variables → Actions. Without them the scheduled workflow runs as a dry run and keeps the JSON as an artifact.

Each run records, per chart, a status: `ok`, `partial` (fewer rows than that source normally serves, a dropped row, or an error mid-way) or `failed` (no rows).
A chart snapshot and its rows are written in one database transaction. A failed write makes the run `partial` (or `failed`) and is listed in the run's notes.
Rows are stored exactly as the source ranks them; gaps are not renumbered, and an app appearing twice in one chart keeps only its first rank. App fields a source does not give stay `null`. Third-party figures such as AppBrain install counts go to `estimates`, never to the main columns.

## Analytics (Phase 3)

- Migration `supabase/migrations/0004_analytics.sql` adds:
  - game and chart statistics (rank changes, best and average rank, streaks, volatility);
  - chart events (new, returning, left);
  - rating changes;
  - genre mix with an explicit genre mapping;
  - explainable trend detection.
- After each run the collector calls `refresh_analytics()`.
- Rules, formulas and configurable thresholds are in [docs/ANALYTICS.md](docs/ANALYTICS.md). What the dashboard reads is in [docs/DATA_CONTRACT.md](docs/DATA_CONTRACT.md).
- To apply the migration, run the file once in the Supabase SQL Editor. It is additive and keeps all history.

## Dashboard (Phase 4A)

- A private web dashboard lives in `web/`, built with React, Vite, TypeScript and Tailwind.
- It is hosted on GitHub Pages and reads Supabase through row-level security. Only authorized accounts can sign in and read data, and anonymous visitors get nothing.
- Setup, deployment, local development, the security model and limitations are in [docs/DASHBOARD.md](docs/DASHBOARD.md).

## External market intelligence (Phase 3 extension)

- External figures are kept apart from the collected rankings, each with full provenance: download and revenue estimates, genre growth, benchmarks, and Google Trends CSV exports.
- Figures are imported by hand in the dashboard, by an account allowed to import.
- The Opportunity Explorer shows per-genre inputs and what is missing, with no invented score.
- The source evaluation (AppBrain API, Google Trends API and CSV, YouTube Data API, TikTok, AppMagic, Sensor Tower and others), setup and rules are in [docs/EXTERNAL_DATA.md](docs/EXTERNAL_DATA.md).
- To set it up, run `0007_external_intelligence.sql` once in the SQL Editor.

## Tests

```
pip install -r requirements-dev.txt
python -m pytest -q
```

Database tests run only with **both** `TEST_DATABASE_URL` (a *local* PostgreSQL: localhost, 127.0.0.1 or a socket) and `TRACKER_DESTRUCTIVE_DB_TESTS=1`.
They never touch the database in the URL: each test session creates its own `tracker_test_<random>` database, applies the migrations there and drops it afterwards. Supabase and other remote URLs are refused.

## Phase 1 proof of concept

```
python poc/run_validation.py                 # all groups
python poc/run_validation.py apple taptap    # groups: robots apple appbrain gplay taptap cn_android
```

This makes live requests and overwrites `results/`.

## Test evidence

`results/` holds the Phase 1 test run from 2026-12-20:
- `results/test_results_*.json`
- `results/robots_txt.json`
- `results/run_log.txt`
- `results/samples/*.json` (first 10 rows per chart)

## Rules

- A field a source does not return stays `null`. Nothing is inferred or filled in.
- robots.txt is respected. There is no bypassing of rate limits, bot challenges or firewalls.
- China Android charts are store-specific (TapTap, Xiaomi, 9Game) and are never merged into a "China Android" ranking.

## Game intelligence (Phase 3C.1)

Embeddings, attribute suggestions with provenance, manual review and game groups: see
[docs/INTELLIGENCE.md](docs/INTELLIGENCE.md). Next phases: [docs/ROADMAP.md](docs/ROADMAP.md).

Mechanic intelligence (FP-Growth rules, rare combinations, Combination Explorer): [docs/MECHANICS.md](docs/MECHANICS.md).
Market gap detection (Market Gaps page): [docs/MARKET_GAPS.md](docs/MARKET_GAPS.md).
Pages, design system, source inspector, briefing rules and mobile reliability: [docs/UX.md](docs/UX.md). Game map, mechanic network,
heatmaps and world map: [docs/VISUALS.md](docs/VISUALS.md). Replay, comparison, developers and saved research: [docs/WORKSPACE.md](docs/WORKSPACE.md).
Game Idea Lab (idea generator, validator, builder, prototype planner, tests; private): [docs/IDEA_LAB.md](docs/IDEA_LAB.md). Personal suggestions, learned only from your own answers: [docs/PERSONAL.md](docs/PERSONAL.md).
Trend intelligence (Trend Radar page): [docs/TRENDS.md](docs/TRENDS.md).
Data set, companies, point in time, quick review, imports and checks: [docs/DATASET.md](docs/DATASET.md). Storage budget and archive: [docs/STORAGE.md](docs/STORAGE.md). Sources and countries: [docs/SOURCE_MATRIX.md](docs/SOURCE_MATRIX.md).
