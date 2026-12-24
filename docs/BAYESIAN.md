# Estimates adjusted for small samples (Phase 3C.5)

Code: `tracker/intel/bayes.py` (model `bayes2`), migration 0026, `web/src/components/RadarStats.tsx`. The score of
Phase 3C.4 (`score1`, weights, statuses) is unchanged and stays the baseline. Settings: table `bayes_configs`.

**What this is not.** Every estimate describes games already on the charts we collect. None is the probability that a
new game succeeds. The 0-100 score is not a proportion, so no Beta-Binomial is applied to it.

## Unit, outcomes, data

One observation = one distinct game per market, on the latest complete charts. Countries, charts and days of the same
game are one observation. Games without the fact are left out, never counted as "no".

| Outcome | Question | Likelihood | Available when |
|---|---|---|---|
| `top` (main) | charted game reaches position 25 or better | Binomial | ranking charts; not where 95% or more do |
| `reach` | charted App Store game is in 3+ countries | Binomial | markets with several countries |
| `audience` | rank of the rating count in its storefront | Normal | ratings are read |
| `kept` | still charted after 7 days | Binomial | complete charts 7 days apart |
| `growing` | rating count +2% a week or more | Binomial | two readings a week apart |
| `adoption` | game of the market has the trait | Binomial | always |
| `satisfaction` | review scores | - | no review source is approved |

## Model

For a group with raw share x and effective sample size n:

    prior       p ~ Beta(m K, (1 - m) K)
    data        x n successes in n
    posterior   p ~ Beta(m K + x n, (1 - m) K + (1 - x) n)      mean = (m K + x n) / (K + n)
    audience    mean as above, variance s2 / (K + n)            (Normal, common variance)

- **n, effective sample size.** Games of one publisher are correlated. n = sum(size)^2-style design effect with the
  intraclass correlation of the market (one-way ANOVA), so n is never above the number of games.
- **m, parent mean.** Always from games *outside* the group: market average -> average of the same genre mix ->
  (combinations) games with only one of the ingredients. One country also uses the same trait in other countries of the
  *same store*, as a shift on the logit scale, without the games that are in this country too.
- **K, prior strength.** Empirical Bayes: beta-binomial marginal likelihood on a grid of 4-200 over the other groups of
  the same kind, each without the games of the group in question. The likelihood is scaled so that every game counts
  once. Weak log-normal prior around 20. Fewer than 8 usable groups: fallback 20 (`strength_from = fallback`).
- **Own evidence** = n / (n + K). Below 50% the estimate leans mostly on similar games and is marked.
- **Adoption** without other countries: Jeffreys prior Beta(0.5, 0.5).
- **Baseline** = all charted games of the market with known traits, itself uncertain (its own effective n).
- **P(above average)**, **P(beats similar games)**, **P(clearly above)** (practical threshold: 5 points) integrate over both
  uncertainties. The dashboard never shows more than "over 99%".
- **Sensitivity**: K/2, 2K, market average instead of parent. `stable` = all three stay on the same side of the baseline.
- **A against B**: normal approximation with correlation sqrt(own_a own_b) * shared / sqrt(n_a n_b), one market only.
  90% likely better, 75-90% leaning, else too close to call.

Everything is closed form or a small grid; no MCMC. Same input, same output.

## Boundaries

- Stores never mix. "All games" uses App Store charts for chart outcomes; a Google Play or Chinese rank never enters.
- Google Play has no ranking, so it has no `top`, `reach` or `kept`, no careful place and no research priority.
- Games known only from the App Store genre lists stay out until every list was read (as in 3C.4).
- Range from missing score parts (3C.4) and likely range (here) are different things and are shown apart.

## No overall probability

An overall "chance of an opportunity" would need a joint model of demand, competition, novelty and feasibility. Their
dependence cannot be estimated from a few days of data, and three of them are rules, not measurements. It is therefore
not calculated, and the dashboard says so.

## Three orders

| Order | Key | Who is in it |
|---|---|---|
| Points found | 3C.4 points | unchanged |
| Careful | low end of the 90% range minus baseline, the worse of two starting points: similar games, or the plain market average (`lo_plain`) | the same ideas, inside the same evidence band |
| Worth exploring | high end minus baseline | mean at least average, and range 20+ points wide or own evidence below 50%; also ideas without enough data |

Every move has a written reason (`moves`). "Worth exploring" is labelled as an open question.

## Research priority (heuristic)

35% P(above average) + 30% undecided (expected loss of deciding now, divided by 5 points) + 15% missing score parts +
10% similar games to study + 10% cheap to try. No costs or benefits of a decision are known, so this is **not** a formal
value of information.

## Checks

Published with each run in `score_runs.bayes_checks`: prior and posterior predictive coverage of a 90% range per market
and outcome. `bayes_integrity` recomputes every posterior mean from its stored prior and data and stops the run on a
mismatch, an effective n above the number of games, a chart estimate without a ranking source, or a missing row. Tests:
`tests/test_bayes.py`, `tests/test_bayes_db.py`, `web/src/lib/bayes.test.ts`.

## Lesson of the first day (2026-12-24)

- **Selection.** At 10:18 UTC 414 charted App Store games had known traits and 52% of them reached a top 25. At 10:43, after a
  collection that added many descriptions, it was 773 games and 29%. All charted games: 27%. Games with a description
  had been mostly the well placed ones. The ranges did not contain this shift, because they only cover chance among
  labelled games. Each run now publishes both shares (`charted_all`, `charted_all_share`) and the dashboard warns from 5 points.
  Estimates of the two runs must not be compared.
- **Borrowed leaders.** In `bayes1` an idea with 5 games could lead the careful order on the strength of similar games.
  `bayes2` also requires a good low end without them. Estimates and ranges are the same in both versions.

## Limits

- Two chart days at the time of writing. Nothing here shows that an order predicts better; that needs future outcomes.
- Charts show winners. Games that never charted are missing, so shares are "among charted games".
- Most traits are suggested by AI and not confirmed. Label errors are not part of the ranges.
- Posterior checks reuse the data; the prior check is the more honest one. Ideas overlap, so their results do too.
- Hundreds of ideas are looked at together. Pooling softens this but the top of a list is still partly luck.

## History

`opportunity_days` keeps **every** idea of each day: score parts, points, evidence, reasons for exclusion, prior and
posterior parameters, versions, data cutoff (via `score_runs`). Rows are immutable. Read through `opportunity_snapshots`.
Packed as 2-byte integers: about 260 bytes a row with index, 0.3 MB a day.

**Known bias:** the first run of 2026-12-24 (3C.4 format) kept 670 of 1,088 ideas, those with enough data. The other 418 are not
reconstructed. Their `eligible` flag is empty in the old rows. Analyses of that run see only the better-covered ideas.
