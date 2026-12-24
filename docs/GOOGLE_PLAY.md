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

## Ranking data providers re-checked (Phase 3B, December 2026)

Google publishes no chart API, and the Play website no longer shows charts: its chart data comes
from internal endpoints that robots.txt disallows (`/_/`, `/store/xhr`). Every provider below either
reads those same endpoints for us or sells estimates. None is enabled; Google Play popularity
rankings therefore stay **unavailable**, and the editorial lists we collect are never shown as rankings.

| Provider | What it offers | Free part | Decision |
|---|---|---|---|
| Google Play Console / Reporting API | Data for the developer's **own** apps only | free | not applicable (no market charts) |
| SerpApi `google_play` engine | Top charts via its own scraper | 250 searches/month after sign-up | not used: re-serves scraped Play data, which Google's terms and robots.txt do not permit us to collect; free plan would also cover a fraction of 11 countries × 3 charts daily |
| AppBrain API | App lookups and lists; no documented chart endpoint | 500 credits/month | not used for rankings; HTML site keeps automated scraping off-limits |
| Anysite / Apify actors (AppBrain or Play chart scrapers) | Scraped charts | trial credits | not used: unofficial scrapers of restricted pages |
| AppTweak, 42matters, AppMagic, Sensor Tower, data.ai | Licensed chart history and estimates | none usable without a paid plan | not used: paid (needs your approval) |

What would change this: a free official Google endpoint, or a licensed provider you approve.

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

4. **Similar games** (only with requests left over, same limit): pages we open anyway name other games. Up to 25 unknown ones a day are drawn at
   random and opened later. They stay out of market numbers until a list shows them. See [DATASET.md](DATASET.md) and [SOURCE_MATRIX.md](SOURCE_MATRIX.md).

## Verified matching

A Play listing is linked to an iOS game as `verified` only when:

- the Play package name **equals** the iOS bundle id (an identifier, never a title search), and
- at least one independent field agrees: the developer name (legal suffixes such as Ltd, A.Ş.,
  GmbH ignored), the game title, or the developer website domain.

An identical id without a confirmation is stored as `candidate` and is never used in comparisons.
A dashboard user with import rights can confirm or reject a pair (`set_cross_store_link`), for
example when the two stores use different ids. Not-found lookups are retried after 30 days.

## Limits

- **No Play ranking of any kind.** A daily check reports it as a problem if a Google Play list is ever marked as a ranking.
- No Play rank, download count or revenue. Install ranges are Google's published lower bounds.
- Android vs iOS comparisons compare what exists on both stores (coverage, Play installs and
  ratings of games that chart on iOS, genre labels), never ranks.
- The editorial lists are what an anonymous visitor sees; Google may change them at any time.
- Google Play is not available in mainland China; China Android stays TapTap, Xiaomi and 9Game,
  each its own market.
