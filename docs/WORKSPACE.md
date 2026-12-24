# Replay, comparison, developers and saved research

Pages of phase 3C.9C. Database: `0037_replay_compare.sql` (read-only functions) and `0035_workspace_briefing.sql` (private tables).

## Market Replay (`/replay`)

- Shows the days we recorded, and only those. A calendar day without a complete reading is hatched and is skipped by Play. Positions are never interpolated; the short movement between two days is only an animation.
- Default: **As known on that day**. Genres and mechanics come from `trait_versions` (`known_from <= day < known_to`). Before the first version exists, the shares are "nothing known", not zero.
- **With today's knowledge** lays today's genres and mechanics over the old list. The page says that nobody knew this on that day.
- Entered and left compare a day with the previous *recorded* day, and name that day. A list has a limited length: leaving it does not mean that a game lost all its players.
- Opportunity points are those stored on that day (`opportunity_history`), with the version of the formula. They are not recalculated.

## Game Comparison (`/compare?g=1,2,3`)

- Up to five games. The choice stays in the browser; a saved group is a private `research_items` row of kind `comparison`.
- A trait is *stated or checked* (✓), *suggested by AI* (AI), *no sign of it* (·) or *nothing known* (?). The last two are different: only a game with at least one known trait can show "no sign".
- Similarity: `1 - cosine distance` of the stored description vectors, same language model only. Not a probability and not a percentage.
- "At the same age" needs two games seen on the same list at the same number of days after release. Until then the page says so.
- Country table: hatched = we did not read this list, "–" = not among the places we read.
- Ratings of different stores are never put on one scale. Google Play has no ranking we can read.

## Developers (`/developers?view=interesting`)

At least two of these signs, all counted in our own data (`reasons()` in `web/src/lib/health.ts`):

| Sign | Rule |
|---|---|
| Few games, strong places | a top 25 place and at most 3 known games |
| New success | a game of the last 12 months on a ranking |
| Most games ranked | at least 3 known games, 60 % or more of them ranked |
| Many countries | a top 25 place and seen in 6 or more countries |

These say nothing about staff, money or owners, so no developer is called small or independent. The number of games always means games known to us.

The remark under the portfolio similarity uses the mean of all pairs of up to eight games: 0.65 and more "one kind of game", 0.45 and more "related". These limits are a reading aid, not a tested boundary.

## Game page

"At a glance" shows a trait when the store states it, a person checked it, or an AI answer passed the accuracy bar. Weaker AI guesses are only counted there; Game DNA lists them with their text. The core loop is drawn only when it passed the same bar. Stores show one company name, which can be the maker or the publisher; we do not guess which.

## Saved Research (`/research`)

- Kinds: games, mechanics and combinations, genres, developers, opportunities, trends, comparisons, questions. Folders, tags, notes, priority, own rating, favourites, archive.
- Private: each row belongs to one user and row-level security keeps it there.
- Changes are recorded in `preference_events` for a later personal ranking. No model is trained on them, and no score, trend or market number reads these tables (`tests/test_views_db.py`).
- The watchlist and the stars and feedback of the Opportunity Radar work as before and are linked from the page.
