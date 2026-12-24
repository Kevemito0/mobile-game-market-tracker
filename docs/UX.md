# Pages, design and reading aids (Phase 3C.9)

## Audit before the change (24 Dec 2026, 28 routes, 390×844)

| Finding | Where | Answer |
|---|---|---|
| 26 pages in one flat menu, 22 in the phone's "More" list; names that say the same (Trends / Trend Radar, Market opportunities / Opportunities / Opportunity Radar, Data status / Data health) | everywhere | six groups, one list for sidebar, phone menu and search (`web/src/lib/nav.ts`); page title = menu name, tested |
| No way to search across games, companies and mechanics | everywhere | search with Ctrl/Cmd+K |
| No hint which country, list and moment a position belongs to | every ranking | source inspector |
| Words such as "today" and "right now" for stored positions | 14 pages | "at our last reading" |
| Very long pages: release calendar 20,961 px, radar 20,642, Türkiye 9,266 | phone | fewer cards at once, "Show all" per day |
| Many requests: radar 32, market gaps 26, game page 25 | phone | icons and names of games are asked for together (`lib/batch.ts`) |
| Text contrast below 4.5:1 on 16 pages, links only recognisable by colour | tinted labels | new colour tokens, checked in both themes; underlined links |
| Sideways scrolling | Türkiye | fixed; tested on every page |
| Emoji as icons (look different on every device) | menu, empty states | one line-icon set (`components/Icon.tsx`) |
| Dead ends: offline, expired session and slow sign-in left the old screen or a blank one | phone | see Reliability |

## Addresses

All addresses that worked before still work. `web/src/lib/foundation.test.ts` fails when a menu item has no page, a page has no menu
item, or an old address disappears.

## Design system

- **Type:** Inter (variable, OFL, served from our own site). Numbers use tabular figures.
- **Colours** are tokens in `web/src/index.css`, each with its own light and dark value and at least 4.5:1 on every background it is used on:
  `up`, `down`, `muted` (no change), `opp` (opportunity), `risk`, `nodata` (not enough data), `ver` (checked by a person), `ai` (AI suggestion).
- **Never colour alone:** arrows for movement, words on every label, hatching for missing data, dashed borders for AI suggestions.
- **Icons:** one set, 24 px grid, `currentColor`.
- **Panels:** the browser's own `dialog`, so Escape, focus and screen readers work: from the bottom on a phone, from the right on a computer.

## Source inspector

The small **i** next to a position opens where it comes from: provider, address read, store, country, device, category, chart, length, time read
(your time and UTC), the store's own time stamp, state of the last try, and every stored position on that list. The rules live in
`web/src/lib/sources.ts`.

- A stored position is never called live. It is *Last position we saw*, *Best position we saw* or *Position on a past day*.
- Apple's `updated` stamp in the feed is shown as it is. It carries a wrong time zone (it is about one hour off) and marks when the feed file was
  made, not when the chart changed, so nothing is calculated from it.
- Google Play collections are labelled as picked by the store.
- Scores, estimates, traits and trends have the same button; it says what they are made from and what they are not.

**Check of app 20268** (HIRT HAYATI: Sıfırdan Zengin, Apple ID 6847774985): our record says position 2 on *Türkiye, iPhone, Games, Top Free Games*
at 2026-12-24 10:16:22 UTC. Apple's public page for the same list (`apps.apple.com/tr/iphone/charts/6014`) showed it at position 2 at 16:20 UTC.
Positions can differ on a phone because of the account's country, iPad instead of iPhone, the *Apps* tab instead of *Games*, or the hour.

## Daily briefing

`tracker/briefing.py` writes sentences by fixed rules, without a language model, in the daily job (`python -m tracker views`). Each sentence has a kind
(*observed*, *estimate*, *to investigate*, *not known*) and at least one link.

- Only lists that are complete on both compared days are compared. A list that could not be read is named, not counted.
- A move counts as `log2(old position / new position)`: 10 → 5 weighs as much as 100 → 50.
- "Only in Türkiye" means: on Türkiye's Top Free Games and on none of the other App Store rankings read that day.
- Better labels (a new taxonomy day) are named as a cause of score changes, so they are not mistaken for the market.
- A stored day is never written again.

## Home page

The parts of the home page can be reordered or hidden. The choice is stored in `user_prefs`, readable only by its owner.

## Search

One index (`view_data`, key `search`) is loaded when the search opens, not per key press. It is matched in the browser: accents and Turkish letters are
folded, all known names of a game count (Chinese, Japanese and Korean too), and one or two typing mistakes are allowed depending on length.

Saved research of the user is searched too; it stays in the browser and is never part of the shared index.

## One change, every part

Several parts of a page can show the same data. New data reaches all of them, whoever asked for it (`lib/query.ts`), and a read that follows a
change never settles for an answer asked for before it (`refreshQuery`). A question for one row answers `null` when there is none (`one()` in
`lib/data.ts`); a test keeps such queries away from `must()`, which turns "nothing" into an empty list.

## Reliability

| Situation | What happens |
|---|---|
| Page left while loading | its reads are cancelled; writes never are |
| Back | same scroll position; the filter stays in the address |
| Slow answer | a notice after a few seconds, with *Try again* |
| Sign-in check hangs | stops after 10 seconds and offers a retry |
| Session ended | sign-in page with the reason, then back to the same page |
| Offline | a bar says so; new pages open when the connection returns |
| New version deployed while a page is open | the missing file is asked for again, then the page reloads once |
| Error in one page | only that page shows it; the menu stays |
| Slow phone network (400 ms, 50 kB/s) | the page and its title come first, the figures follow |
| Empty database, or a part not calculated yet | every page says what is missing and when it comes; no zeros |

Libraries are in a file of their own (`vendor`), so a new version of the dashboard loads about 40 kB of page code again instead of 190 kB (compressed).
Parts of a game page below the screen load when they come near.

More: [VISUALS.md](VISUALS.md) (map, network, heatmaps, regions), [WORKSPACE.md](WORKSPACE.md) (replay, comparison, developers, saved research).
