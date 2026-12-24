# Personal suggestions (Phase 3C.11)

Learns what **one developer** would like to build. It says nothing about what sells, and no market number reads it.
Pages: Teach the Lab, Which would you rather build?, For You, My Design Profile. Code: `web/src/taste/`, migration `0039_personal_taste.sql`.

## What is kept apart

| Kept apart | Why |
|---|---|
| your match / market evidence | The Opportunity Radar, trends and Bayesian estimates never read a personal table. For You shows both, each with its own sentence, never one sum. |
| what you said / what was worked out | What you said lives in the profile (`lab_profiles`), what was worked out is computed from your answers and can be switched off one by one. |
| build / play / doable / interesting for the market | Four views. Enjoying a game counts only 0.3 for building. |
| label of a game / your taste | Quick Review writes `intel_reviews`; it is never read as a preference, and a preference is never a label. |

## Answers (`preference_events`)

One table for everything: pairs, ideas, games, radar items, profile changes, resets. Each row has the profile, time, thing, action, optional reasons,
session, concept version, taxonomy and model version, and in `shown` what was on screen: both ideas, side, how the pair was chosen, the chance of
choosing it, how many pairs were possible. Page views and scrolling are not recorded.
Rows cannot be changed, only taken back (kept, no influence) or deleted by their owner. A reset writes a line; answers before it no longer count.

What an answer means (`content.ts`): *skip* and *not sure* mean nothing. *Both* and *neither* say something about the building blocks but are never a win.
Saving a rival, *research only*, *already explored* and archiving are not a dislike.

## Counting what you liked

For a building block *k* (mechanic, genre, loop, feeling, theme, setting, input), with `v` the sum of signed answers and `n` their weight:
`lean(k) = v / (n + 3)`. The 3 keeps one click small. An idea's score is the mean over its building blocks.
Similar games (existing text vectors, asked inside the database, nothing copied) may only hint.

## The model: regularized Bradley-Terry on building blocks

`P(A over B) = sigmoid(w · (x_A − x_B) + side)`

- `x`: building blocks of an idea and five numbers from 0 to 1 (size, own art, multiplayer, freshness, how much to think). An unknown number is left out, not zero.
- Bell-shaped prior around 0. Width: feelings 1.0; numbers 0.8; genre 0.6; loop, mechanic, input 0.4; theme, setting 0.25. Chosen by simulation (below).
- `side` (prior 0.3) takes out a habit for the left or upper card. Sides are shuffled.
- The same pair answered *k* times counts 1/k each: repeats do not add certainty, contradictions cancel out.
- Solved with Newton steps in the browser (500 answers: a fraction of a second). Uncertainty from the curvature; a chance is pulled towards 50% by it.

## Levels

| Level | Different comparisons | What is used |
|---|---|---|
| 0 | none | profile and variety only; the page says that it does not know you |
| 1 | 1–19 | leanings as first hints |
| 2 | 20–49 | a small model is trained as a trial |
| 3 | 50–99, and at least 8 building blocks with 3 comparisons | the model can be tested |
| 4 | 100+ and the same coverage | enough for finer methods, if they win their test |

A level never switches a model on. Only the test does.

## Test before use

The first 70% of the answers in time order train, the later 30% test. Pairs already learned from are dropped. If at least 15 pairs drawn at random are among them, only those are used.
A version is used only if **all** hold:

1. at least 15 answers it had never seen,
2. better than a coin by more than chance explains (z > 1.64 on log loss),
3. not worse than your profile alone, nor than counting what you liked,
4. not worse than the version in use, on at least 15 answers that one had not seen either.

Stored per version (`taste_models`): number of answers, cutoff, feature version, settings, weights, log loss, Brier, hit rate, calibration error for each way, status, version before.
The database refuses to activate a version that did not pass; any earlier passed version can be brought back, or none used. A new trial starts after 20 new answers.
Change of taste: from 60 answers on, the model is compared on the newest 20 and the 20 before; a drop over 25 points is shown.

## Which pair is asked

30% at random (kept for testing), 70% where the model is least sure, fewer of ideas already shown often. The chance of the choice is stored.

## Varied lists

`match · (1 − novel) + novel · share of blocks never judged`, then maximal marginal relevance: familiar 0.85 / 0, balanced 0.65 / 0.15, experimental 0.45 / 0.40 (lambda / novel).
Limits of the profile come first: each idea is made inside them and none is added afterwards.

## Simulation, 24 Dec 2026

Invented people on 252 generated ideas. **Not real answers**; none was stored in production.

**Prior**: hit rate after 50 / 100 / 200 answers, mean over four kinds of taste, six people each: one width of 0.6 for all: 66.0 / 69.6 / 73.1; by group (used): 67.3 / 70.5 / 73.7. The best possible is about 78, as people answer with some chance.

**Next pair**: 96 people, 50 answers: least-sure choice 66.5%, random 66.0%. No clear gain. It stays because it does no harm and avoids repeats; no advantage is claimed.

**Exploration**: 48 people, eight lists of four ideas:

| Way | Fit, all lists | Fit, last two | Unlikeness in a list | Different mechanics (of 48) |
|---|---|---|---|---|
| best only | 41 | 53 | 44 | 11 |
| **best with variety (used)** | 39 | 55 | 89 | 18 |
| one of four at random | 30 | 45 | 92 | 21 |
| Thompson sampling | 11 | 20 | 67 | 22 |
| UCB | 41 | 55 | 49 | 14 |
| blind | −1 | 1 | 93 | 27 |

(Fit: 0 = average idea, 100 = the four best.) Thompson sampling and UCB bring nothing here, so they stay off.

**Activation**: 40 people each, share whose model passed (last comparison: coin = answers without any pattern):

| Answers | clear taste | weak taste | coin |
|---|---|---|---|
| 50 | 38% | 8% | 3% |
| 75 | 68% | 23% | 0% |
| 100 | 88% | 25% | 0% |
| 200 | 93% | 15% | 0% |

So a real person should expect 75 to 150 answers, and may never get a model. Suggestions still work without it.

## Prototypes

A test keeps the plan (general rule and your own number), the days it took, difficulty, what was finished and left out, and four **separate** results: joy of building, players, doable, market interest. There is no single "success".
Own pace: from five finished prototypes with days, the median of log(actual / rule), pulled towards 0 by a prior of 0.35, with a range. Kinds of project need five of their own. Until then only the general rule is shown, marked as such.

## Labels of games

Quick Review can also confirm genre, setting, money and players, and say whether a mechanic is the main or a supporting one. Changes keep who, when and the earlier decision.
Randomly drawn games are for measuring only and are excluded from training. A classifier that is not better than always saying yes (F1) is measured but suggests nothing. Suggestions stay suggestions until a person confirms them.

## Privacy

- Row level security: only the owner sees or writes rows; the service jobs do not read them. `tools/verify_access.py` checks after every release.
- Learning can be switched off, single preferences too; single answers taken back or deleted; everything reset after typing a word; preferences and test history saved as JSON files made in the browser.
- Nothing is sent to an outside service. Ideas on For You are made in the browser and disappear.

## Space

About 1 KB per answer with indexes, about 2 KB of weights per model version. 1,000 answers and 50 versions: about 1.5 MB.

## Language

The Lab and these pages speak English and Turkish (switch on each page). Texts are written by hand in `web/src/lab/tr*.ts`; a test fails when one is missing. Game titles stay as they are. Text you type is never translated.

## Not active, waits for real answers

The learned model, own pace, notice of a changed taste, Thompson sampling and UCB, the game classifiers. No model for commercial success exists (Phase 3C.7 is still postponed).
