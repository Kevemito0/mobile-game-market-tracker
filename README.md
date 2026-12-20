# Mobile Game Market Tracker

A zero-budget mobile game market intelligence project: game rankings, trends and long-term popularity across US, CN, GB, DE, FR, ES and IT, from official APIs, public feeds and permitted public pages.

**Status: Phase 2 (collection pipeline) in progress.** Daily collectors, the Supabase schema and the GitHub Actions schedule are in place. Trend algorithms and a dashboard come later.
See **[DATA_SOURCE_REPORT.md](DATA_SOURCE_REPORT.md)** for the Phase 1 findings and **[DECISIONS.md](DECISIONS.md)** for the decisions taken after that review.

## Layout

| Path | What |
|---|---|
| `tracker/` | Production collector package (`python -m tracker collect`) |
| `tracker/sources/` | One module per source: `apple`, `taptap`, `xiaomi`, `ninegame`, `appbrain` (disabled, D3), `google_play` (detail pages only) |
| `supabase/migrations/` | `0001_init.sql` (tables, RLS), `0002_seed_reference.sql` (stores, sources, 70 chart definitions) |
| `.github/workflows/` | `collect.yml` (daily 03:17 UTC + manual), `tests.yml` |
| `tests/` | pytest suite with saved real pages in `tests/fixtures/` |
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

Each run records, per chart, a status: `ok`, `partial` (fewer rows than the source normally shows, or an error mid-way) or `failed` (no rows).
Rows are stored exactly as the source ranks them; gaps are not renumbered. App fields a source does not give stay `null`. Third-party figures such as AppBrain install counts go to `estimates`, never to the main columns.

## Tests

```
pip install -r requirements-dev.txt
python -m pytest -q
```

Set `TEST_DATABASE_URL` to a throwaway Postgres to also check the chart catalog against the seed migration (the test drops and recreates the `public` schema there).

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
