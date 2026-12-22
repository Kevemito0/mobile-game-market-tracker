# Phase 3B: discovery, releases and genres

Everything here is built from data we already collect. Each value says what it is based on; nothing is
estimated or written by us about a game.

## Canonical names and localized titles
- One stable name per game (`app_names_en.canonical_name`), chosen in a fixed order: US App Store
  listing → UK App Store listing → Google Play listing (fetched in English) → another Latin-script
  listing (storefront order us, gb, tr, de, fr, es, it, in, br, jp, kr, cn) → the China listing in
  Chinese (shown in English from an official listing, else a labelled machine translation) → anything else.
- Every storefront's own title stays in `app_localized_names` and is shown on the game page and under
  the name in lists ("Tidy Room!" with "방 정리!" from the Korean store).

## Descriptions
- Apple Lookup: up to 5 of the 49 daily requests (decision D1) look up games with no description,
  100 per request: US storefront first, then where the game charts; each storefront retried at most weekly.
- A description in another language (Korean, Japanese, or not identified = `und`) is kept only when the
  game has no description at all, and is shown as "not translated". Languages are identified from the
  script, never from the storefront.

## External game names → our games
- Imported sources give names, not store ids. `refresh_external_matches` suggests a game only when exactly
  one game we track (iOS and its verified Android twin count as one) has that title, ignoring case and
  punctuation, or that title followed by `:` / ` - ` and a subtitle.
- Nothing is linked automatically. A person allowed to import confirms or rejects each suggestion on
  **Market reports → Match imported games**, with the store id, title and developer shown.

## Release calendar and date verification
- Store listing dates (Apple first release; Google Play "Released on"), imported release reports (with their
  own basis: official, regional, announced, reported available) and Google Play pre-registration lists (no date).
- Verification: `store_and_external_agree` (report within 14 days) · `store_and_new_list` (in the store's
  New Releases list within 30 days) · `store_listing_only` · `differs_from_external` · `scheduled`.
  The other platform's date is shown as context: platform launches can differ.
- "First seen in our data" is always shown separately and never used as a release date.

## New games
- Recently released: store release date within 7/30/90 days.
- Newly spotted: first seen by us in the period but released earlier (or no date). Not a new release.

## Genres and subgenres
- Main genre: the store's main category mapped to the shared list (`genre_map`, Google Play `GAME_*` ids added).
- Subgenres: the stores' own tags (Google Play tags, App Store categories on US/UK listings, TapTap tags
  with labelled machine translations). Tags equal to the genre are left out.
- Release pace per genre: last 30 days vs the 30 days before (store dates). "More releases" if ≥ 1.5×,
  "Fewer releases" if ≤ 1/1.5, both periods need ≥ 5 releases or no label is given
  (`MIN_RELEASES`, `PACE_RATIO` in `web/src/pages/Genres.tsx`). It counts releases, not downloads.
- "Charted" = reached a ranking chart (Top Free/Grossing/Paid, TapTap/Xiaomi/9Game lists); editorial and
  new-release lists do not count.

## Summaries, core loops and similar games
- Summary: the first sentences of the official (or labelled machine-translated) description, word for word.
- Core loop: a template from `loop_templates`, shown only when a verified mechanic or a store tag matches,
  labelled "a general pattern for this kind of game; not checked for this game".
- Similar games: Jaccard similarity of store tags (shared ÷ all), at least two shared tags, the shared tags
  shown as the reason. Popularity is not part of it.

## Limits
- Discovery covers games that appeared in a list we track, not whole stores.
- Google Play: genres and tags only for games whose details page was fetched (about 120 a day).
- Description coverage grows by up to ~500 App Store games a day; Xiaomi and 9Game give no descriptions.
- External figures stay unmatched until a person confirms a suggestion.
