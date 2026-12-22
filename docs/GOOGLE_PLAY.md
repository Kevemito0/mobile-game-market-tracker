# Google Play

Google Play data is collected next to the App Store data, but **Google Play rankings are not
available** and are never estimated. This page explains what is collected, from where, and how
iOS and Android listings are matched.

## Sources checked

| Option | Result |
|---|---|
| Play Top Free / Top Grossing / Top Paid on play.google.com | **Not collectable.** The page shows an empty "Top charts" frame and fills it through `/_/` (batchexecute). robots.txt disallows `/_/`, `/store/xhr` and `/store/search`. Google's Terms of Service allow automated access only where robots.txt permits it. |
| Official Google API | None for charts. The Google Play Developer API covers only a developer's own apps. |
| AppBrain API (500 free credits a month) | Documented calls cover app lookups and browse/search lists, which are AppBrain's own sorting, not Play's charts. Needs a developer account and a read of the API terms. Not enabled (see EXTERNAL_DATA.md). |
| Apify and similar "Google Play scraper" services | They scrape the endpoints robots.txt disallows. Not used. |
| AppMagic, Sensor Tower, data.ai | Paid, or free tiers whose terms forbid automated use. Not used. |

## What is collected (allowed paths, about 260 requests a day, 2 s apart)

1. **Editorial game lists**, one page per country: `/store/apps/category/GAME?gl=<country>`.
   Countries: TR, US, GB, DE, FR, ES, IT, JP, KR, IN, BR. Each page has Google's own collections,
   classified from Google's key and title:

   | kind | examples |
   |---|---|
   | `pre_registration` | "Pre-registration games" (not released yet) |
   | `early_access` | "Be the first to play" (open beta) |
   | `live_events` | "Events happening now" |
   | `made_in_country` | "Made in Turkey", "Made in Germany", "Homegrown games". Google's editorial label, shown with its title. We never infer a studio's nationality ourselves. |
   | `new` | "New ..." collections |
   | `editorial` | everything else ("Popular games", "Indie Corner", ...) |

   The order inside a collection is the order shown in the store, **not a ranking**.
2. **Detail pages** `/store/apps/details?id=<package>` for featured games and for Android versions
   of iOS games (refreshed weekly, at most 120 a run): name, developer, Play category and store tags
   ("Build & battle", "Multiplayer", ...), release date, last update, rating and rating/review counts,
   the published install range (a lower bound such as "10,000,000+", stored under `estimates`),
   price, icon, screenshots, trailer link and the English description. A rating of 0 means "no
   ratings yet" and is stored as missing. Pre-registration games have no release date or installs.
3. **iOS to Android lookups** (at most 130 a run, best-charting iOS games first): the iOS bundle id
   is looked up as a Play package name, in the storefront where the iOS game charts.

## Verified matching

A Play listing is linked to an iOS game as `verified` only when:

- the Play package name **equals** the iOS bundle id (an identifier, never a title search), and
- at least one independent field agrees: the developer name (legal suffixes such as Ltd, A.Ş.,
  GmbH ignored), the game title, or the developer website domain.

An identical id without a confirmation is stored as `candidate` and is never used in comparisons.
A dashboard user with import rights can confirm or reject a pair (`set_cross_store_link`), for
example when the two stores use different ids. Not-found lookups are retried after 30 days.

## Limits

- No Play rank, download count or revenue. Install ranges are Google's published lower bounds.
- Android vs iOS comparisons compare what exists on both stores (coverage, Play installs and
  ratings of games that chart on iOS, genre labels), never ranks.
- The editorial lists are what an anonymous visitor sees; Google may change them at any time.
- Google Play is not available in mainland China; China Android stays TapTap, Xiaomi and 9Game,
  each its own market.
