# Market gap detection (Phase 3C.3)

Dashboard: **Market opportunities** (`#/market-gaps`). Job: `python -m tracker gaps`, run by the
*Game intelligence* workflow right after `python -m tracker mechanics`. The dashboard only reads
precomputed tables (`gap_segments_latest`, `gap_findings_latest`); nothing heavy runs at page load.

This phase finds **leads for research**. It does not score opportunities (Phase 3C.4), predict
success, or estimate downloads or revenue.

## 1. Data quality first

### Derived core loops
Core loops (`loop_*`) have no keywords and no store tags, so only zero-shot could suggest them,
and the mechanic analysis needs two independent methods: core loops never reached it. Migration
0021 adds the method `derived_rule`: `intel_derivation_rules` lists, per loop, traits that imply it
(e.g. Match-3, Merge, Word → *solve → progress → decorate*). `intel_derive_rules()` runs before each
mechanic job and rebuilds the derived rows:

* implied by a store / checked trait → `source = derived:confirmed`; counts as **supported** on its
  own when `mech_derived_confirmed_counts = 1`;
* implied only by AI-supported traits → `derived:supported`; still needs zero-shot to agree.

Derived loops are always *machine inferred*, never "store data"; manual rejections still win.
Rules are editable rows (`active = false` disables one).

### What is never done
* A missing trait is never read as "does not have it". Every share uses games with known traits as
  the denominator and the coverage is shown.
* Official, manually checked and AI-supported evidence stay separate: the *Evidence* switch selects
  `confirmed` (store + checked) or `supported` (plus AI traits meeting the evidence rule), and each
  segment reports `confirmed_share`.

## 2. Segments and observed supply

A segment is a set of distinct games (App Store / Google Play verified twins merged) in a scope.

| seg_type | games in it | scopes |
|---|---|---|
| trait | have one trait | all, each ranking market with ≥ 30 games, each store |
| genre | have the main store genre | same |
| pair | have both traits (pairs sharing a store tag excluded) | all |
| genre_trait | have the genre and the trait | all |

Observed supply (tracked games only — **not** total store supply):

* `n_games`, `share = n / population`;
* developers, `HHI = Σ_d (g_d / G)²` over games with a known developer, top developer share;
* releases in the last 30 / 90 / 365 days (store release date; `rel_known` = games with a date);
* similar-game density: description embeddings averaged per game, then the mean cosine similarity of
  each game to its k = `gap_density_k` nearest games in the segment.

## 3. Demand indicators

All from store positions; none is a download or revenue figure. Google Play lists are editorial and
never used as rankings (`charts.is_ranking`).

| indicator | definition |
|---|---|
| `rep_ratio` | (ranking slots held per segment game) / (slots per game in the scope), latest complete snapshots |
| `top10` | share of the segment's charted games whose best position ≤ 10; Wilson 95 % interval |
| `rating_pct` | mean percentile of a game's cumulative rating count among games of the same store and storefront |
| `countries` | mean share of tracked App Store countries where the game is charted (scopes all / store) |
| `related_demand` | mean demand index of the segment's single traits (pairs, genre + trait) — shown, not in the index |

Not available, with the reason stored in `gap_runs.stats.components`: ranking persistence and
ranking improvement (chart history < 14 / 7 days), rating and review growth (< 7 days of rating
counts; no reviews), growing demand (< 28 days). External metrics: none is linked to a game, so they
are context only and never matched automatically.

**Demand index** (exploratory coordinate, not a score): for segments of the same type and scope with
≥ `gap_min_games` games, each indicator is converted to its mid-rank percentile among those segments;
the index is their mean and needs ≥ `gap_min_indicators` indicators. 90 % interval: `gap_bootstrap`
resamples of the segment's games, percentiles against the fixed reference.
**Competition index**: mean percentile of `n_games`, `rel_365` and density.

## 4. Findings

| gap_type | rule |
|---|---|
| `high_demand_low_supply` | demand ≥ `gap_high_demand` (0.70), interval lower bound ≥ 0.5, competition ≤ `gap_low_competition` (0.30) |
| `missing_in_related_genre` | trait with demand ≥ `gap_popular_trait`; the genre's k = `gap_related_genres` most similar genres (cosine of trait-share vectors, genres ≥ `mech_min_group` games); expected = n_genre × rate in related genres ≥ 5, observed < half; Poisson lower tail, Benjamini-Hochberg q < `gap_fdr` |
| `rarely_combined` | pairs the mechanic job marks *rarer* (Poisson vs genre × store expectation, BH), plus a diagnosis |
| `regional_gap` / `regional_strength` | trait share among one market's charted games vs games charted only elsewhere; exact binomial, BH; Katz 95 % interval on the ratio |
| `recent_concentration` | trait share among releases of the last `mech_recent_days` vs older tracked games; exact binomial, BH. A snapshot, not a trend |

Growing demand and underserved player preferences are reported as unavailable.

**Rarity diagnosis** (`diagnostics`) — rare is never taken to mean opportunity:
1. *classification_gap*: ≥ max(3, expected / 2) descriptions mention keywords of both traits but fewer
   games are classified with both;
2. *store_coverage*: < 25 % of one trait's games are in stores where the other trait is known;
3. *taxonomy*: a trait has no keywords and no store tags;
4. otherwise *observed_scarcity* — genuinely scarce among tracked games, which still says nothing
   about demand.

## 5. Reliability

* Minimum sizes: `gap_min_games` (5) for any estimate, `gap_min_games_reliable` (20) before a segment
  stops being flagged small; growth and persistence are never computed from short history.
* Evidence grade: **A** ≥ 20 games, ≥ 3 indicators, ≥ 50 % store-confirmed, not single-game driven;
  **B** ≥ 10 games, ≥ 2 indicators, not single-game driven; **C** otherwise; *insufficient* without an index.
* Leave-one-out: a segment is *single-game driven* when removing its strongest game lowers the index
  by more than `gap_single_game_drop`. Chart-slot outliers: robust z (MAD) > 3.5.
* Sensitivity (`stability`): share of variants that keep a high-demand finding — thresholds
  (0.6/0.4, configured, 0.8/0.2) × both evidence modes, and dropping each indicator.
* Each finding carries automatic counterarguments: small sample, AI-heavy evidence, wide interval,
  one dominant developer, low trait coverage in the scope, editorial-only store, no history,
  survivorship (only visible games are observed).

## 6. Indie feasibility (heuristic, editable)

`gap_feasibility` holds, per trait, factors 0–3 for networking, backend, art, animation, content
volume, live operations and technical difficulty (default heuristic values). A segment takes the
maximum of its traits per factor; traits listed in `gap_profile.experience` lower technical
difficulty by one. Total ≤ 5 → **S** (1 person), ≤ 9 → **M** (1–3), ≤ 14 → **L** (3–8), else **XL**.
Prototype: hard alone if networking or technical = 3; placeholder art if art or animation = 3.
Reviewers can edit factors and the profile with `gap_edit()`; segments are re-rated immediately.

## 7. Player reviews (infrastructure only)

Tables `app_reviews`, `review_aspects` (multilingual phrase lexicon: ads, pay to win, progression,
repetitive, content, multiplayer, offline, feature requests, bugs) and `review_aspect_stats`;
`ingest_reviews()`; analysis in `tracker/reviews.py` (sentence split, phrase match, negative when the
review is 1–2 stars or a negative cue without a positive one; requests always count as needs).

**No source is enabled.** Apple's customer-review RSS is reachable but outside decision D1's request
budget and its terms are unverified; Google Play has no official review API for third-party apps.
`ENABLE_APPLE_REVIEWS=1` is required, and should be set only after a decision is recorded in
DECISIONS.md.

## 8. Configuration

All thresholds are rows in `intel_config` (`gap_*`, `mech_*`); the job stores the values it used
in `gap_runs.params`. Three runs are kept.
