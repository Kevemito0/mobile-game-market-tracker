# Maps, network, heatmaps and regions (Phase 3C.9B)

Four pages read one stored matrix (`view_data`, key `atlas`: games × traits × markets × newest list places, about 100 kB). It is written once a
day by `python -m tracker views`; everything else is counted in the browser, so no page keeps a copy of its own.
Code: `tracker/intel/atlas.py`, `web/src/lib/atlas.ts`, migration `0036_market_maps.sql`.

A game counts once, even with several store pages. Traits *stated by the store or checked by a person* and *well-supported AI suggestions* are stored
apart; every page can leave the suggestions out. A game without known traits is **unknown**, never "does not have it".

## Game Universe (`#/universe`)

Each dot is a game with a description. Compared on 2,151 real games (24 Dec 2026):

| Method | Trustworthiness | True neighbours among the 10 nearest | Note |
|---|---|---|---|
| PCA | 0.71 | 4.5 % | fast, but shows almost no neighbourhoods |
| t-SNE | 0.90 | 39 % | cannot be continued from yesterday's map as well |
| **UMAP** (15 neighbours, 0.1, cosine, seed 42) | 0.88 | 29–30 % | chosen: repeatable, starts from the last map |

- The same descriptions give the same map; unchanged data is not drawn again.
- A new map starts from the last one and is turned back onto it (Procrustes). Median shift in a trial: 2.6 % of the width.
- Another method, setting or language model raises the **map version**. Places of different versions are not comparable. `projection_runs` keeps the history.
- The list "most alike" next to a game uses the original 384 numbers, never the distance on the screen.
- Empty space is not unmet demand. Axes, and gaps between far groups, mean nothing.
- A group is named after the trait that sets it apart (at least 4 games and 40 % of those with known traits).

## Mechanic Network (`#/network`)

- **Lift** = games with both ÷ games expected if the two were independent. **Careful lift** uses the low end of the 90 % range of the count and is the default.
- **Rule strength** = share of the games with the rarer trait that also have the other.
- Default: mechanics and core loops, at least 8 games. A dashed line has fewer than 10.
- Hidden at first, because our definitions create them: a core loop and the trait it is worked out from, a trait and its parent, two traits read from the same store tag.
- "Rarer than expected" comes from the stored test within the same genre and store (`mech_pairs`), only for pairs with enough expected games.
- The table view has every pair.

## Heatmap (`#/heatmap`)

| Cell | Meaning |
|---|---|
| number on blue | measured |
| framed **0** | none seen, although chance alone would give at least 3 |
| dot | too few games to say (fewer than 5 for shares and scores, or fewer than 3 expected) |
| hatched | not measured |

Demand and competition come from the market gap analysis, opportunity points, evidence and adjusted shares from the Opportunity Radar; nothing is
scored again. Momentum stays empty until 14 complete days exist. No empty cell is ever painted green.

## World Map (`#/regions`)

- A share counts places on the newest complete Top Free and Top Grossing lists. Places whose game has no known value are left out and shown next to the number.
- `#/regions?compare=tr` compares Türkiye with the United States, five European or three Asian App Stores. Countries of a group count equally.
- A difference is *clear* when its 90 % range (Newcombe) excludes zero and at least 5 places stand behind it. Lists share games, so this is a guide, not proof.
- India and Brazil are hatched: we read only Google's own collections there. TapTap, Xiaomi and 9Game are listed apart and never added to China's App Store.
