# Mobile Game Market Tracker

A zero-budget mobile game market intelligence project: game rankings, trends and long-term popularity across US, CN, GB, DE, FR, ES and IT, from official APIs, public feeds and permitted public pages.

**Status: Phase 1 (data-source validation) is complete.** These are proof-of-concept collectors only. There is no database, scheduling, dashboard or trend logic yet.
See **[DATA_SOURCE_REPORT.md](DATA_SOURCE_REPORT.md)** for the findings, coverage matrix and recommendations, and **[DECISIONS.md](DECISIONS.md)** for the decisions taken after that review.

## Setup

```
pip install -r requirements.txt
python run_validation.py                 # all groups
python run_validation.py apple taptap    # selected groups: robots apple appbrain gplay taptap cn_android
```

Running the validation makes live requests to the stores and overwrites `results/`.

## Collectors

| Module | Source | Method |
|---|---|---|
| `collectors/apple.py` | Apple iTunes RSS (legacy), Apple Marketing Tools RSS v2, iTunes Lookup API | official JSON feeds/API |
| `collectors/appbrain.py` | AppBrain Google Play ranking pages | HTML (robots.txt checked; country guard) |
| `collectors/google_play.py` | Google Play app detail pages + chart probe | HTML (charts are NOT collected: robots.txt) |
| `collectors/taptap.py` | TapTap China `/top/*` pages + `/app/<id>` JSON-LD | HTML (no `/webapiv2/`: robots.txt) |
| `collectors/cn_android.py` | Xiaomi App Store, 9Game | HTML |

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
