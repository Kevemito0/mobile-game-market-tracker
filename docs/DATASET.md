# The data set: how games get in, what was known when, and how good it is (Phase 3C.8)

Page **Data health** shows all of this with live numbers. Storage: [STORAGE.md](STORAGE.md). Sources and countries: [SOURCE_MATRIX.md](SOURCE_MATRIX.md).
The step runs once a day after the analyses (`python -m tracker dataset`) and contacts no store. No prediction model is trained.

## 1. How a game was found

Every game has all its discovery paths with their first day (`app_cohorts`); the first one never changes.

| Path | What it leaves out | In market numbers |
|---|---|---|
| `ranking` | every game that never reached a list | yes |
| `new_release` | Apple chooses the list | yes |
| `genre_list` (test until 30 Dec) | still the best 100 of a genre, US, free games | yes, as supply only |
| `editorial` | hand-picked by Google | yes, never as a rank |
| `cross_store` | only Android versions of visible iOS games | yes |
| `similar`, `developer_catalogue` | only games Google shows beside games we know | **no**, until a list shows them |
| `external`, `manual`, `other` | depends on the file or person | external and manual: no |

- About nine of ten games were found because they were already visible. **Our data cannot say why games fail.** An unseen game is never
  called unsuccessful and never gets zero downloads.
- `discovery_log` keeps, per day and path, how many games were shown, unknown and accepted. That is the chance of being drawn.
- **Groups for later comparisons:** games released in the same period in the same store; the randomly drawn `similar` games (known
  chance); and, only if approved, an outside random sample of Google Play (SOURCE_MATRIX.md).

## 2. What was known when

| Question | Where | Rule |
|---|---|---|
| What do we know **today**? (looking back) | `mech_items`, page views | may change with every correction |
| What did we know **on that day**? | `traits_known_on(day)`, `training_games`, `opportunity_days`, `trend_days` | written once, never changed |

- `trait_versions` holds each game's traits with `known_from` and `known_to`. Closed versions cannot be edited or deleted (trigger).
  It begins on 24 Dec 2026. Earlier days are **not** rebuilt: for them the answer is "nothing recorded".
- Events (release, rank), first sighting, collection time, the classification's time and version, and the time a person confirmed it are separate columns.
- Forecast tests use only the daily shares that were recorded on the day itself, not shares computed again with today's traits.
- `leakage_checks()` counts nine kinds of mistakes every day; the result must be zero everywhere. Tests plant such mistakes and check that they are found.

## 3. Companies

`company_accounts` are store accounts, by the store's own number where the store gives one, else by the exact name. Accounts become one
company only through a verified shared game with the same developer name, or a person's decision. Similar names, or the same name
in two stores, are not enough. Shared games under different names and shared websites are listed as questions (Developers > Same company?).
Publisher and parent links exist (`publisher_of`, `parent_of`) and are filled only by a person with a stated source.
Employees, budget, ownership and "independent" are never derived. "Small with strong games": at most 3 games **in our data**, none with
more than 100,000 ratings in one country, a top-10 place on an App Store list and lists in 3 countries (`dataset_config`). A large company of which we know few games can
still appear, for example when its game is new.

## 4. Traits

`tracker/intel/taxonomy_docs.py` gives every trait an area, a role (mechanic, core loop, theme, support feature, business model), examples that fit and do not fit, other
words and the evidence it needs. Nine mechanics were added: stacking, drawing, spatial packing, extraction, survival waves, skill
combinations, incremental upgrades, fishing, social deduction. No key was removed or renamed. `taxonomy_versions` logs each change.
A trait counts as known only when the store states it, a person confirmed it, or two independent signs agree. A translation is never a second sign:
the original text is stored as it is, translations have their own table with engine and version, and equal texts are read once.

## 5. Languages

Texts of 24 Dec 2026. First columns before the change, last column after it (games are regrouped by the corrected language). "Known trait": at least one mechanic with two signs.

| Language | Games | Mechanic phrases per game, before -> after | Known mechanic before | Known mechanic after |
|---|---|---|---|---|
| English | 1,576 | 3.3 -> 3.4 | 54 % | 56 % |
| Chinese (simplified) | 397 | 3.5 -> 3.6 | 39 % | 42 % |
| Japanese | 95 | now 2.2 | 26 % | 35 % |
| Korean | 71 | now 2.7 | 27 % | 30 % |
| Spanish | 59 | now 1.5 | 20 % | 36 % (64 games) |
| Italian | 50 | now 1.0 | 30 % | 29 % (31) |
| French | 32 | now 1.6 | 34 % | 34 % (35) |
| German | 28 | now 1.4 | 32 % | 33 % (36) |
| Turkish | 26 | **0.7 -> 1.1** | **12 %** | 15 % (26) |
| Portuguese | 3 | now 1.3 | too few | too few |
| Chinese (traditional) | 0 | - | no texts | no texts |

- 48 texts labelled English were Italian or Spanish, and most of 231 "unknown" ones were Turkish, German, French or Spanish. The labels are
  corrected daily; the texts are not changed.
- Phrases were added for Turkish, Portuguese and traditional Chinese, and for the new traits in every language.
- Turkish improved least (12 -> 15 %, 4 of 26 games): the texts are few and short. Mechanic phrases are now found 1.1 times a game instead of 0.7,
  but a second independent sign is often missing. More Turkish texts are needed, not looser rules.
- These numbers show how much is **found**, not how much is **right**. That needs checked games (next section). Only English has store tags to compare
  with: of the tags on 412 games, 58 % were found by at least one sign.



## 6. Checking by people

Page **Quick review**, made for the phone: 5 random and up to 10 chosen games a day.

- **Random games measure.** They are drawn with a known chance, shown without the AI's certainty, and never used to teach it.
- **Chosen games teach.** They are the ones where an answer changes most. They never count in the accuracy figures.
- "Not sure" is kept but teaches nothing. Precision, recall and F1 appear after 30 random games (`review_min_sample`). Nothing is approved automatically.

## 7. Imports

Import center: a list of games (CSV, JSON) or a file with figures. The preview writes nothing and shows rows, duplicates, missing ids, matches,
licence, size and errors. Only an equal store id matches by itself; an equal title waits for a person. Original values are kept. Every file can be undone, which removes only
what that file created. Imports never change store data or scores. Unknown and non-commercial licences are refused.

**The 38 figures we hold:** 22 about single games (all wait for a person to confirm the game), 14 about markets, countries or genres, 2 benchmarks.
All can serve as background with their source and period. None may enter a score: they come from different providers, periods and definitions.

## 8. Daily checks

Fourteen checks (`quality_checks`): double ids, one game linked to two, impossible dates, lists changed by our own collection, missing descriptions,
fewer known traits, retired traits, missing origin, later knowledge, storage, failed jobs, too many requests, Google Play used as ranking, genre test
outside its limits. A problem is listed once, stays open while it exists, and keeps its dates after it is solved. No e-mail is sent.

**Order of the gaps** on Data health: weight x share missing. Weights: descriptions and never-ranked games 100, checked games 90, history 80,
genre 70, release date 60, reviews and Play rankings 50, rating 40, English text 30, screenshots 10. The weights are our judgement, set in `health_refresh`.
