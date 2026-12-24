# Game Idea Lab

Pages `/lab` (generate), `/lab/validate`, `/lab/builder`, `/lab/compare`, `/lab/ideas`, `/lab/planner`, `/lab/tests`.
Code: `web/src/lab/` (pure functions, no network), `web/src/pages/lab/`, `web/src/components/lab/`. Database: `0038_idea_lab.sql`.

**What it is not.** It does not predict downloads, revenue, enjoyment or success, and it has no total score. It uses no language model.
All sentences come from hand-written templates (`design.ts`), so they read alike after a while.

## Labels

Every fact carries one: *observed* (we read it), *estimate* (a statistic, for example the demand index), *ai* (rests on mechanics that AI
suggested), *design* (our choice), *assumption* (a guess to test), *missing* (we do not know). A fact has an id (E1, E2, ...), a source and
often a link. Prompts and exports refer to these ids, and `unknownRefs` rejects ids that do not exist.

## Parts

| Part | File | Where it runs |
|---|---|---|
| Design knowledge: 48 central mechanics, 15 supporting features, 16 themes | `design.ts` | browser |
| Evidence, compatibility, graph, originality, effort, texts | `engine.ts` | browser |
| Sampling, limits, diversity, changes, Pareto set | `generate.ts` | browser |
| Reading a free text (Turkish, English) | `extract.ts` | browser |
| Criticism, fun questions, moving a mechanic to another genre, loop check | `critique.ts` | browser |
| Prototype plan, reading of test results, import | `plan.ts` | browser |
| Exports and prompts | `export.ts`, `llm.ts` | browser |
| Comparison with real descriptions | `lab_similar` | database, about 40 ms |

A language model can be added through `Provider` in `llm.ts`. It is `null`. Connecting one needs the approval of the owner, a server-side
key, limits and a cache; its answer must be JSON that passes `readSuggestion`, and market text is fenced as data that gives no orders.

## Generating

1. All pairs (genre, main mechanic, second mechanic) that the mode allows. A supporting feature (daily reward, skins, ...) can never be a main or second mechanic.
2. Hard limits: offline, no multiplayer, no server, one finger, 2D, art, days. Anything that breaks one is dropped and counted.
3. Dropped as well: explicit clashes, pairs without any reason, and combinations a known game already has including genre and theme. A pair is **never** dropped because we have not seen it.
4. Order by your priorities, `sum(weight * measure) / sum(weight)`; a missing measure adds nothing and its weight is not given to others. This number only sorts and is not shown.
5. Diversity (maximal marginal relevance): `lambda * order - (1 - lambda) * likeness to the ideas already picked`, lambda 0.8 conservative, 0.65 balanced, 0.5 experimental.
   Likeness: 0.4 same main mechanic, 0.2 shared mechanics, 0.2 same genre, 0.1 same theme, 0.1 same core loop.
6. The seed is stored with the idea. Same seed, limits, data and version give the same ideas.

## Do two mechanics fit? (0 to 1)

Design rules, at most 0.6: each makes what the other needs 0.42, one direction 0.28, neither 0.05; same touch +0.08; same view +0.05; same core loop +0.05;
fast with calm -0.10; both heavy to think about -0.08; switching to a virtual stick -0.06. Observed, at most 0.4: clearly together in games 0.4, seen but not proven 0.15, graph clue 0.1, nothing 0.05. A clash is 0.

| Level | Meaning |
|---|---|
| observed | at least 5 games have both, and the lower end of the 95 % range of the count is above chance (`n_a * n_b / N`) |
| designed | one makes something the other needs |
| inferred | only the graph clue |
| unknown | no reason found, and no reason against it |
| clash | a written rule against it |

Zero shared games count as a sign only when chance alone would give at least 3.

## Graph clue

Nodes are mechanics with at least 8 games, links are pairs clearly above chance; pairs that our own definitions tie together are left out.
Common neighbours, Jaccard, Adamic-Adar and resource allocation are calculated. We use resource allocation divided by `sqrt(degree a * degree b)`, so that a
mechanic that goes with everything has no advantage. Check with hidden links (10 parts, 24 Dec 2026): 35 links, AUC 0.60 for all methods, 0.43 for popularity alone, 0.5 is a coin toss.
That is weak, so the clue gives at most 0.1 and never decides alone.

## How different is an idea?

- `overlap` = share of the idea's traits that a game has, weighted by rarity (idf). Core loops are left out, because they follow from the mechanic. Difference = 1 - largest overlap.
- Descriptions: each trait has a direction, the mean of the original 384-number vectors of its games minus the overall mean (`lab_vectors`, daily). An idea is the mean of its directions, compared by cosine. The 2-D map is never used.
  Test: a game's own traits find it at a median place of 24 to 29 of 2,151; 30 % are in the first ten. 0.72 is the median of the nearest *other* game and marks "very alike".
- *Twin* = same genre, both mechanics and theme.
- "Unusual" means fewer than 5 games in our data. It is never called unique: we follow a small part of all games, and many of ours have no known traits.

## Measures

market: demand index of the nearest comparable group; competition: its room; different; compat; effort: `1 - (days - 1) / 13 - 0.1 * (art - 1)`; certainty: answered market questions / asked; personal: agreement with the profile, unknown without preferences.
The figures of a group are those of the Opportunity Radar, unchanged, and always named as belonging to the comparable games.
*Not beaten* (Pareto): no other idea is at least as good on every market and design measure. Personal taste is left out of it.

**Worth a prototype first** needs all of: fit of at least 0.5; about a week or less; no twin and overlap of at most 80 %; demand index of at least 50; at least three market questions answered. When fewer than three pass, fewer are shown.

## Work estimate

Base 1 day + main mechanic + 0.7 x second mechanic + features + 0.5 day for each missing step of art, times 1 (experienced), 1.3 or 1.8 (beginner). Shown as 0.8 to 1.6 times that. These are our own rules, never measured against real projects.

**Limits stay in force.** Days, budget, team and technical limits are checked after every generation and every change, also for locked parts. When a change does not fit, nothing is altered: the page names the limit, offers a smaller version, and only a button of yours loosens the limit. Tested for 1, 3, 7 and 14 days (`limits.test.ts`). Your own pace: [PERSONAL.md](PERSONAL.md).

## Test results

Shares are read with a 95 % Wilson range. "Reached" or "missed" is said only when the whole range is on one side of the target. Averages of a few people are called a hint. Empty means not measured. Tests cannot be deleted; an idea with tests can only be archived.
Import: one row per tester; unknown columns are ignored and named. Never enter names or e-mail addresses of testers.

## Privacy and storage

- `lab_profiles`, `lab_concepts`, `lab_versions`, `lab_experiments`, `lab_feedback`: row level security, owner only. No analysis reads them.
- Unsaved ideas stay in the browser tab (session storage, tied to the account, deleted on sign-out). The text typed into the validator is not saved in the database.
- `lab_similar` receives trait names only, never a text. "More like this" stores the traits, not the idea.
- A saved idea takes about 6 kB, every earlier version about 2.5 kB. `lab_vectors` takes about 0.2 MB.

## Limits

- Most ideas have about three of seven market questions answered: no reviews, too few days for trends, no downloads or revenue.
- Google Play gives no ranking, so all demand figures come from the App Store and the Chinese stores.
- Turkish text is read with word lists; an unusual wording is missed, therefore the user confirms before the check.
- The Lab speaks English and Turkish, exports too. Text you typed is never translated.
