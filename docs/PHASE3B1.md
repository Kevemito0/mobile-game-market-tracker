# Phase 3B.1: analytics, data visualisation and stability

## Release calendar loading bug

Root causes (reproduced with a browser that blocks or delays single requests):

| Cause | Effect | Fix |
|---|---|---|
| Dated and undated releases loaded together with `Promise.all` | One slow or failing query (postgrest retries 503s for about 7 s) kept the whole page on "Loading…" | Two independent queries, each with its own skeleton, error and **Try again** |
| No request timeout | A connection left hanging (typical after a phone wakes up) loaded forever | Every Supabase request times out after 15 s (`timeoutFetch`); the query layer retries twice, then shows a plain error |
| Invalid custom dates went to the database | `2026-13-45` produced a database error | Dates validated in `lib/dates.ts`: invalid → last 30 days with a note; reversed → swapped; more than 400 days → shortened, with a note |
| Paging ordered on a non-unique key | Pages could repeat or skip rows | Ordered on a unique key; at most 4000 rows with a "pick a shorter range" notice |
| A failed load stayed failed | Recovery needed a full page refresh | Automatic retry when the tab becomes visible again or the network returns (also in `useAsync`, so every page benefits) |

`lib/query.ts` adds a cache (TTL per query) and request deduplication: the calendar, the Analytics
"Upcoming releases" card and repeated visits share one request. Database time was not a cause
(20–85 ms per query live).

## Analytics (`/analytics/:tab`)

Each tab is a separate code chunk; charts below the fold load when scrolled to. The charting
library is loaded only by Analytics and the game performance section.

| Tab | Charts |
|---|---|
| Overview | KPIs (tracked, newly discovered, released, coverage), genre mix donut, ranking movement, whole-market estimates, data completeness per store |
| Genres | Share of chart places (bar), this vs previous period (grouped bars), daily share (lines), genre mix by country (100% stacked), genre × country heatmap, genres → subgenres treemap, release frequency by genre |
| Releases | Releases per day/week/month by date source (stacked, never merged), newly discovered games (separate), calendar heatmap, releases by genre and store, upcoming releases, chart entries within 30 days of release |
| Countries | World map of covered countries, per-country genres, top games with "also in N countries", local differences, coverage; Türkiye vs US / DE / CN / JP / KR |
| External estimates | One chart per measure + unit + period + source, with attribution and methodology |

Game pages: ranking history (#1 at the top, chart toggles), positions summary (best, worst,
latest, volatility, days in Top 10/50/100), rating and rating-count history. With one
observation they show a summary instead of a line.

### Formulas

* **Chart place**: one game at one position of one ranking chart on one collected day.
* **Genre share** = a genre's chart places ÷ all chart places held by games with a known genre (or ÷ all places for the daily line).
* **Change vs previous period** = share now − share in the same-length window before, in percentage points; shown only when the previous window has collected days.
* **Volatility** = standard deviation of day-to-day position change (needs three days).
* **Local difference** = share in the country − pooled share in all other covered countries (App Store charts, genres with ≥ 5 places).
* **Overlap** (Türkiye vs X) = games on both countries' charts ÷ games on either, using only chart types both have.
* **Entered soon after release** = first chart appearance after tracking began (not the first tracked day) at most 30 days after the store release date.
* **Newly discovered** = first time a game appeared in our data; never counted as a release.

Every chart carries a computed key takeaway labelled *Observed*, *External estimate*,
*Inferred pattern* or *Not enough data*; nothing is hard-coded. Each also has "About this chart"
(what, how, why, how to read, limitations, sources), a table view, CSV export and full screen.

Shared filters (period 7/30/90/custom, country, store, genre, subgenre, chart type, publisher)
live in the address and in session storage, so they survive opening a game and coming back.
Each chart states which filters it follows.

Colours: the validated eight-slot categorical palette with separate light and dark steps; the
eight most common genres have fixed colours, all others are "Other genres". Magnitude uses one
blue ramp; growth/decline uses blue ↔ red around a neutral zero.

## Google Play in Rankings and Countries

* Rankings has a store selector (App Store, Google Play, TapTap, Xiaomi, 9Game). Google Play shows
  Google's collections per country with install range, rating, rating count, genre and release
  date, sortable (store order, installs, rating, ratings, newest, name) with an explanation of
  each sort. Every collection is labelled "Editorial list · not a ranking".
* `lib/rankingSources.ts` declares each store's list source as `ranking` or `editorial`. A future
  permitted Google Play ranking provider is added there and its charts flow through the normal
  chart tables.
* Countries has a "Google Play collections" mode: featured games per country, genres, games
  featured in several countries vs only one, country-vs-country comparison, Android/iOS overlap
  (verified links only) and metadata coverage. Install ranges are always described as worldwide.

## External matching

Each suggestion shows the external name, suggested game with icon, publisher, store and store
id, why it was suggested and a confidence level derived from the method (title + publisher =
high, exact unique title = medium, title + subtitle = low). Nothing is approved automatically.

## Migration 0012

`analytics_genre_history`, `analytics_genre_by_country`, `analytics_release_counts`,
`analytics_entries_after_release`, `analytics_rank_movement`, `analytics_country_games`,
`analytics_coverage`, view `app_rating_history`; `game_catalog.developer`; icon, developer and
confidence on `external_match_open`. All run with the caller's rights (dashboard users only) and
are tested for anon and unauthorised accounts.

## Limitations

* Ranking history in the live database starts on 22 Dec 2026, so every change-over-time chart
  shows "not enough data" until a second collection day exists. This is intended.
* Google Play has no collectable popularity charts; only editorial collections are shown.
* India and Brazil have Google Play collections only; Japan and Korea have App Store Top Free and Top Grossing only.
* China Android stores are separate markets and are not mixed into country comparisons.
* External estimates are third-party figures, kept apart from our data, one source and period per chart.
