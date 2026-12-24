# Opportunity scoring (Phase 3C.4)

`python -m tracker scores` runs once a day after the gap job and writes precomputed results. The page
**Opportunity Radar** only reads them. Code: `tracker/intel/score.py` (algorithm `score2`; `score1` until 24 Dec 2026), database: migration 0025.

A score describes evidence. **It is not a probability of success**, and chart positions are not downloads or revenue.

## What is scored

An opportunity is one of these inside one scope (all games, one store, one storefront): a trait (mechanic, subgenre, core loop),
a theme, a store genre, a genre + trait, or a pair of traits. Pairs and genre + trait exist only for "all games", because
country samples are too small. Traits come from the store, a person, or well-supported AI ("supported" mode of the gap engine).
Combinations found by the gap job (`missing_in_related_genre`, `rarely_combined`) are added even with 0-4 observed games.
Purely supporting features (daily rewards, leaderboards, ads, ... `support_traits`) are not an opportunity by themselves.

Opportunities whose games overlap by 60 % or more (Jaccard), or whose traits belong to the same trait family, are one group. The
largest is shown and ranked, the others are listed under it.

## Weights and the missing-data rule

| demand | competition | momentum | needs | comparable | novelty | feasibility |
|---|---|---|---|---|---|---|
| 25 | 20 | 15 | 15 | 10 | 10 | 5 |

Initial heuristics, not trained. Each component is 0-100 or **null with a reason**. Null weight is never moved to other components.

```
contribution = sum over available components of score x weight / 100
coverage     = sum of the weights of available components
full score   is between contribution and contribution + (100 - coverage)     missing-data bounds, not a confidence interval
provisional  = 100 x contribution / coverage                                  available evidence only, always labelled
```

Ranking: by contribution, only among the same scope and the same coverage band (80-100, 60-80, 50-60). Inside a band a further
measured component can only add points, so an idea with one more component has a small advantage; the page shows both numbers.

`pct(x)` below is the mid-rank percentile of x among groups of the same type and scope with at least 5 games: robust to outliers and
without a distribution assumption. `shrink(s, n) = 50 + (s - 50) x n / (n + 10)` pulls scores from few games to neutral.

## Components

**Market demand.** Needs 5 games and a store with a real ranking. Signals are grouped, averaged inside the group, then across groups,
so signals that say the same thing count once:

- presence: mean chart positions per game relative to the average game; share of App Store countries reached. (Spearman correlation of
  the two on production data: 0.96. It is measured again in every run: `score_runs.stats.signal_correlation`.)
- strength: share of charted games with a top-10 position
- audience: mean rating-count percentile
- growth: mean daily log growth of the rating count, same game and storefront, readings at least 7 days apart (when available)

`demand = shrink(100 x mean of group percentiles, games with evidence)`. At least two groups including presence or strength are needed.
Range: 5th-95th percentile over 200 resamples of the games (seed 7). Persistence is not a separate signal; it enters through momentum.
Google Play and any store without a ranking: null. App Store data is never used there. "All games" uses App Store evidence only.

**Low competition.** Needs 5 games. `raw = 100 x (1 - mean of groups)`; groups of percentiles:

- crowding: number of games, number of developers
- new releases: share of games with a known date released in the last 365 days
- similarity: mean description similarity to the 5 nearest games of the group
- dominance (barrier to entry): HHI corrected for group size `(HHI - 1/n) / (1 - 1/n)`, share of games by publishers with 5 or more
  tracked games, share of the group's chart positions held by its top 3 developers

At least 3 groups including crowding. Then shrink by games. A result above 50 is also multiplied towards 50 by the share of the market
whose traits are known: unknown games can only add competitors. Fewer than 5 observed games, including zero, is missing data.

**Trend momentum.** Since `score2` it comes from the trend test, see TRENDS.md section 7. The `score1` method below is still computed for comparison (`previous_method`). Needs 14 collected chart days on at least 70 % of the calendar days. The panel is fixed: only charts that were complete on every used
day, and only days on which at least 80 % of the charts were complete. y = log of the group's share of the chart positions of all games
with known traits (+0.5 / +1), smoothed with an EWMA (span 7).

```
noise  = max(0.02, 1.4826 x MAD of daily changes)
t_h    = (EWMA today - EWMA h days ago) / (noise x sqrt(h))      h = 7, 14, 30; missing horizons are left out
score  = shrink(50 + 50 x tanh(mean(t_h) / 2), charted games)
```

Velocity is the 7-day slope of the EWMA, acceleration its change against the 7 days before. Both, and new entrants that were also
released in the last 60 days, are shown but not scored. A share cannot grow because more is collected, and genre lists are not charts.
Today's classification is applied to all days: that avoids fake growth from new classifications, but it is not point-in-time.

**Unmet player needs.** From `review_aspect_stats` only: percentile of the summed share of reviews with a complaint or request (without
technical bugs), with at least 200 reviews and 5 reviewed games. **No reviews are collected, so this is unavailable everywhere.**

**Comparable games.** Games that are *not* in the opportunity, so nothing is counted twice with demand.

```
similarity = 0.35 text cosine + 0.30 mechanics Jaccard + 0.15 same genre + 0.10 core loop Jaccard + 0.10 theme Jaccard
```

over the dimensions the opportunity has (weights renormalised over them), at least 0.35. Up to 12 games, at most 2 per publisher, at least 5.
Performance of a game = mean percentile of its chart positions and rating count in the scope's own store, ranked among publishers of
similar size (1, 2-4, 5+ tracked games). Score = median of the games, shrunk with n / (n + 5). The median limits one hit's effect.

**Novelty.** Only for combinations and, for countries, single traits.

```
expected      = games if the ingredients met by chance inside each store genre (at least 3, otherwise null)
rarity        = 1 - min(1, (observed + 1) / (expected + 1))
distance      = pct of the mean text distance to the nearest game outside the group (3+ games)
compatibility = pair:          percentile of the PPMI context similarity of the two traits, the pair itself left out; 0 when nothing is shared
                genre + trait: share of the trait in the 3 most similar genres / its share overall, at most 1
novelty       = 100 x mean(rarity, distance) x compatibility       0 when compatibility < 0.3
country trait = 100 x rarity against the other countries of the same store
```

Rare is therefore not enough. Combinations the gap job explains by classification gaps, store coverage or taxonomy get null. With fewer than 5 observed
games the idea is listed (Experimental) only if novelty is above 0 and its traits have a mean demand of 50 or more in other games.

**Indie feasibility.** For each of 7 effort factors (0-3) the heaviest value among the traits; experience lowers technical difficulty by 1, reuse of
assets lowers art and animation by 1. `100 x (1 - sum(w x f) / (3 x sum(w)))`, networking, backend and live operations weigh 1.5.
Prototype difficulty and maintenance are read off the same factors and shown, not scored again. Unknown factors: null, never "easy". No time estimates. A genre or theme alone: null.

## Confidence and status

Confidence is the weakest of four levels (classification, sample, history, coverage; see MARKET_GAPS.md). Each status needs all criteria of the ones before it:

| Status | Criteria |
|---|---|
| Insufficient data | anything else |
| Early signal | 5+ games, demand measured, coverage >= 50 |
| Provisional opportunity | coverage >= 60, provisional >= 55, demand >= 50, low competition >= 40, 20+ games with evidence, not carried by one game, half of the traits confirmed, traits known for 40 % of the market |
| Research candidate | coverage >= 75, provisional >= 60, 14+ chart days, momentum measured, lower demand bound >= 50, every genre list read once |
| Prototype candidate | coverage >= 85, provisional >= 70, feasibility >= 60, 5+ games checked by hand, confidence medium or high |

The database refuses a Prototype candidate at low confidence.

## App Store genre list pilot (D1a)

`genre_list_rotation` shows first and last reading, number of readings and new games per genre. A rotation is complete when all 16 lists were read.
Until then games known *only* from genre lists are left out of every score, and affected ideas are marked. Afterwards they count as competitors, never as
"listed but not charted". Their genre positions are never read by the scoring. `genre_list_extra` says how many such games are waiting. Limitation: the older Market opportunities
and Mechanics jobs include these games as supply at once.

## Versions, history, leakage

- `score_configs`: weights and every parameter; append-only. Reviewers add versions on the page (`score_config_add`). A run stores config version, algorithm version and
  `input_version` (hash of everything read). Same inputs and versions give the same scores.
- `opportunity_days` (since 3C.5, read through `opportunity_snapshots`): every idea of every day with its exclusion reasons, about 0.3 MB a day. `opportunity_history` holds the first run (670 of 1,088 ideas) and is frozen. See BAYESIAN.md.
  Ideas without enough data are not kept, except experimental ones, which matters for backtesting (selection).
- A snapshot can only be written on its own day; past days cannot be changed or deleted (trigger). The job refuses any day but today, because games, traits
  and ratings exist only in their current state. Backtests must use these snapshots, not recomputed scores.
- `score_integrity` checks every run before publication (sums, bounds, missing lists, no demand without a ranking, no momentum or needs without
  data, ...). A failed run is not shown and the workflow fails.
- Watchlist, notes and feedback events are private per user (RLS). Feedback is stored with what was shown at the time; nothing reads it yet.

## "Evidence risk" on the page

Mean of: 100 - coverage; share of unconfirmed traits; 100 x 10 / (games + 10); 2 x width of the demand range (max 100). It says how little is known, not
how likely a game is to fail.
