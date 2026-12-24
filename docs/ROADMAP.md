# Roadmap

Done: Phase 1–2 (collectors, hardening), Phase 3 (analytics), 3A, 3B, 3B.1 (dashboard, Google Play,
analytics), performance fixes 0013–0014 (docs/PERFORMANCE.md), **Phase 3C.1 game intelligence**
(docs/INTELLIGENCE.md).

Rules that hold for every phase below: no paid service without approval; no fabricated data,
predictions or confidence; raw similarity is never shown as a probability; manual decisions are
never overwritten; correlation is not causation; heavy computation runs in GitHub Actions, not in
database requests; RLS and private sign-in stay as they are.

## Phase 3C.2 Mechanic intelligence — built (migration 0019, docs/MECHANICS.md)
- Done: one transaction per distinct game (verified App Store / Google Play twins merged), two
  evidence modes, FP-Growth + rules (support, confidence, lift, leverage, conviction), shares by
  genre / chart market / store / recent releases / top-ranked, rare-pair test against a
  genre × store baseline with Benjamini-Hochberg, Combination Explorer.
- Waiting for data: fastest-growing traits (needs 28 collected days) and sustained chart presence
  (needs 14 days per game). Both switch on automatically.

## Phase 3C.3 Market gap analysis — built
- See [MARKET_GAPS.md](MARKET_GAPS.md): observed supply, independent demand indicators, gap findings with
  tests, sensitivity and risks, feasibility heuristics, derived core loops, review infrastructure (disabled).
- 3C.3.1 validation (migration 0022): store-specific evidence only, four separate quality levels, grouped
  findings, verification queue, multilingual keywords, Xiaomi descriptions, integrity and freshness checks.

## Phase 3C.4 - Opportunity scoring (done, waiting for review)

Seven weighted components with explicit missing data, statuses, daily frozen snapshots and the Opportunity Radar page: `docs/OPPORTUNITY_SCORING.md`.
Not started, needs approval: prediction models, preference learning, idea generation, review collection.

## Phase 3C.5 Bayesian estimates (built, waiting for review)

docs/BAYESIAN.md, docs/TRAINING_DATA.md, docs/REVIEW_SOURCES.md, migration 0026. Estimates stand beside the 3C.4 score. No
prediction model, no review collection.

## Phase 3C.6 Trend intelligence (built, waiting for review)

docs/TRENDS.md, migrations 0027 and 0028, page Trend Radar. Directions from 14 complete chart days, stages from 28, forecast tests from 60.

## Phase 3C.7 Prediction infrastructure (postponed until results are known)
- Feature store from collected data, time-based train/test splits, baseline models, back-testing
  and calibration reports. No prediction is shown until its back-test is documented.

## Phase 3C.8 Data set, storage and training integrity (built, waiting for review)

docs/DATASET.md, docs/STORAGE.md, docs/SOURCE_MATRIX.md, migrations 0029 to 0031. Pages Data health, Developers, Quick review, Import center.
Phase 3C.7 (prediction) waits for enough observed results on purpose. Open decisions: developer catalogues, Wikidata, a comparison
sample of Google Play, one more country after the genre test.

## Phase 3C.9 Visual analytics
- Embedding map (2-D projection) of games and groups, mechanic network, gap heatmap; mobile-first.

## Phase 3C.10 Game Idea Lab (built, see [IDEA_LAB.md](IDEA_LAB.md))
- Compose genre + mechanics + setting and see comparable tracked games, their chart presence and
  the gaps around them. Personal likes are stored separately and never used as market evidence.

## Phase 3C.11 Personal suggestions (built, see [PERSONAL.md](PERSONAL.md))
Waits for real answers: the learned model (about 75 to 150 comparisons), own pace (5 finished prototypes), game classifiers (manual labels).
