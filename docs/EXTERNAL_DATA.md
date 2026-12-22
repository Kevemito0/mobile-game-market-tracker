# External market intelligence

This module stores figures from **outside sources**: download and revenue estimates, genre growth, industry benchmarks and search interest. It also lays the groundwork for a future **Game Opportunity Explorer**.

- Migration: `supabase/migrations/0007_external_intelligence.sql`
- Tests: `tests/test_external_db.py`, `web/src/lib/trendsCsv.test.ts`

## Principles

1. **Kept separate.** External figures live in their own tables: `external_sources`, `external_reports` and `external_metrics`. They are never written into the collected ranking tables, and no analytics view reads them. The only place they meet our own data is the Opportunity Explorer, where they are shown side by side with a source and a class label. They are never blended into a number there.
2. **Full provenance, enforced by the database.** A metric is refused unless it carries all of the following:
   - source name, source URL and publication date;
   - observation period (from–to);
   - market scope, metric type and unit;
   - a class: `actual`, `estimated` or `derived`;
   - methodology and limitations, each at least one sentence.

   The `external_metrics_full` view returns all of these for every metric.
3. **Values exactly as given.**
   - Ranges stay ranges (`value_low`–`value_high`), and approximations are marked `approx` or `rounded`.
   - A Google Trends `<1` is stored as `less_than 1`, never as 0.
   - Empty CSV cells are skipped, never filled.
   - Money always has a currency code, and a Google Trends value is always `index_0_100`.
4. **No automated collection from restricted sites.**
   - Nothing in this module fetches from a provider.
   - Figures are entered by hand from material that is free to read, or uploaded from a Google Trends CSV the user downloaded with the site's own Download button.
   - No paid plan is used. AppBrain's HTML collector stays disabled.
5. **Import is a deliberate, narrow write path.** The repository is public, so imported figures must not be committed to it: that would republish them. Imports therefore happen in the private dashboard:
   - Only a dashboard user with `dashboard_users.can_import_external = true` can import.
   - Every write goes through the security-definer functions `import_external_report`, `delete_external_report`, `record_game_mechanic` and `delete_game_mechanic`, which validate the input server-side.
   - The API roles have no INSERT, UPDATE or DELETE on these tables. Anonymous visitors get nothing.
   - The collector's ranking tables stay writable by the collector only.
6. **Genres are never guessed.** An external genre is linked to one of our normalized genres only when the importer picks a clear match. Otherwise only the source's own label (`genre_label`) is kept.

## Source evaluation (22 December 2026)

**How this was checked.** The evaluation environment's network blocks the providers' websites: fetches failed with DNS errors, and AppBrain returned HTTP 403. Each entry below therefore rests on web search results that quote the providers' own pages, recorded as `terms_verification = secondary_sources`, or on nothing at all (`not_verified`).

**Before relaxing any status, read the linked terms in a browser.** To change a status:

```sql
update external_sources set import_status = 'allowed', terms_verification = 'read_directly', evaluated_on = current_date
where source_key = '...';
```

| Source | What is free | Official API | Terms (as found) | Status here |
|---|---|---|---|---|
| **Google Trends (CSV)** | All of the website | – | Google's help centre says Trends data may be used under the Google ToS **with attribution** ("Data source: Google Trends"); CSV export with the Download button is documented. | `allowed`: manual CSV import |
| **Google Trends API** | – | Alpha since July 2025, **by application only**; no published price or quota. Many applicants report no reply. pytrends (scraper) was archived in April 2025. | – | `not_enabled`: apply if wanted; nothing to switch on until access is granted |
| **YouTube Data API v3** | Free, default 10,000 units/day | Yes | **Stored-data limits:** non-authorized API data must be refreshed or deleted within 30 days. The 36-month exception for statistics applies only to audited clients approved for derived metrics. | `not_enabled`: see below |
| **AppBrain API** | **500 credits/month** (1 app lookup = 1 credit; browse/search = 4 credits for the first 10 results) | Yes, needs a developer account (or access requested by email) | The website must not be scraped, so the HTML collector stays off. Paid plans start at USD 499/month and require contacting AppBrain, so no paid usage can be switched on by accident. | `not_enabled`: see below |
| **AppMagic** | Free tier since 19 Jan 2026: rounded worldwide monthly revenue/download estimates, rank history | Paid plans only | Bots and scraping prohibited. Estimates are modelled from chart positions (AppMagic quotes ~10% average monthly discrepancy). | `restricted`: manual notes, private only |
| **Sensor Tower public reports** | Blog and public reports | Paid platform only | Report content is Sensor Tower's copyright; republishing report data needs permission (info@sensortower.com). | `restricted`: manual notes, private only |
| **GameRefinery (Liftoff)** | Free account: iOS revenue/download estimates | No | Prior written consent needed to reproduce or publicly share content; internal use allowed. | `restricted` |
| **DianDian Data** | Unknown | Unknown | Terms not found. | `pending_review`: no import |
| **TikTok Creative Center** | Browsable | **No documented API** for Creative Center trends. The Research API is limited to approved non-commercial academic research. | TikTok terms forbid scraping without written approval. | `blocked` |
| **GameAnalytics Benchmarks** | Annual benchmark PDF | No | Benchmarks come from games that use its SDK, not the whole market. Reuse terms not read. | `restricted`: cite the exact edition |
| **Adjust reports** | Mobile App Trends, Gaming App Insights (some behind a form) | No | Data from apps Adjust measures; "may not reflect the entire global app market". | `restricted` |
| **PocketGamer.biz** | News | No (RSS not confirmed) | Steel Media site terms. Note individual facts with a link; never copy articles. | `restricted` |
| **Mobilegamer.biz** | News | Unknown | Terms not found. | `restricted`: facts with a link only |

`restricted` means a figure may be noted by hand, with its link, for **this private dashboard only**. It is never republished, and never collected automatically. Figures quoted by news sites usually come from another provider: record that provider's methodology, not the article's.

### AppBrain API: evaluation

- **Possible use.** Google Play metadata for games we already track, such as category, install band and rating, which our own collection lacks because Google Play charts are not collected. At 1 credit per app, that is about 500 lookups a month.
- **What it needs.**
  - An AppBrain developer account, or access requested by email.
  - An API key stored as a GitHub secret.
  - A hard monthly budget in the collector, for example at most 450 calls, with the remaining credit read from the API response.
  - A read of the API terms on storing and displaying data.
- **Why it is not enabled.** None of these exist yet. The account and key are the user's to create, and the terms page could not be read from here. The HTML collector stays disabled regardless.

### Google Trends: API alpha versus manual CSV

- **API alpha.** It would allow scheduled collection with consistently scaled values, but access is by application, with no published quota and a slow or absent response. Nothing is built against it.
- **Manual CSV (implemented).**
  1. On trends.google.com, open *Interest over time* and press **Download**.
  2. In the dashboard, open **Market reports → Add figures → Google Trends CSV**.
  3. The parser reads the classic export (a `Category:` line, then `Week`/`Day`/`Month` columns with `term: (Region)` headers) and the newer `Time` export.
- **Rules for the imported values.**
  - Each value is stored as `search_interest`, unit `index_0_100`, class `derived`, with the term as `keyword`.
  - Values are relative to the peak inside that one export. Comparing numbers across different exports is not meaningful, and the stored limitations text says so.
  - A search term may be linked to one of our genres only when it clearly names that kind of game.

### YouTube Data API: evaluation as a popularity signal

- **Signal.** For a game, use the number of recent videos mentioning it and their view counts.
- **Cost.**
  - `search.list`, which finds videos by game name, costs 100 units.
  - `videos.list` returns statistics for up to 50 videos per call at 1 unit.
  - About 101 units per game means **about 90 games a day** within the free 10,000 units.
- **Problems.**
  1. **Ambiguous matches.** A name search returns videos that merely mention the game, plus unrelated videos with similar titles. Without manual checking this is noisy, and noise must not become a demand claim.
  2. **Storage limits.** The developer policies require refreshing or deleting stored API data within 30 days. That rules out building long histories from raw data unless the project is audited for the derived-metrics exception.
  3. **Volume.** View counts reflect marketing and creator deals, not necessarily player demand.
- **Decision.** Not enabled.
- **If wanted later.**
  - Track a short, hand-verified list of channel or playlist IDs per game, for example official channels, using the 1-unit `channels.list` and `playlistItems.list` methods instead of search.
  - Keep raw rows for at most 30 days.
  - Store only daily aggregates under a policy read directly from the developer policies page.
  - Import them as `video_interest` metrics with class `actual` for counts, and `derived` for anything computed.

## Using it

**One-time setup.**

1. Run `0007_external_intelligence.sql`, `0008_phase3a.sql` and `0009_translation_fix.sql`, in order, in the Supabase SQL editor.
2. Allow your account to import:

   ```sql
   update dashboard_users set can_import_external = true
   where user_id = (select id from auth.users where email = '<your email>');
   ```

**Adding figures.** Open **Market reports → Add figures**.
- Choose *Figures from a report or article* and fill in every field. The form explains each one, and the database refuses anything missing.
- Or upload a Google Trends CSV.

**Recording mechanics.** On a game page, use **Gameplay mechanics**. Each mechanic needs an evidence link (store page, video, the game) and a short note of what shows it.

## Dataset files (Phase 3A, migration 0008)

**Market reports → Add figures → Dataset file** imports a whole file in one go: JSON with
`schema_version: 1` (sections `sources`, `game_metrics`, `market_metrics`, `benchmarks`,
`release_discovery`), or CSV with one row per record (columns listed on the page).

- **Idempotent.** Reports are keyed by source, URL and publication date; figures by their natural key
  (report, metric, unit, period, country, game, subject, platform); release news by title and region.
  Importing the same file again creates nothing new. The result lists accepted, newly created and
  rejected records, each rejection with its reason.
- **Sources must be evaluated.** A source URL's host must be listed in `external_source_hosts`
  (mapped to a row of `external_sources` whose terms were reviewed). Unknown hosts are rejected.
- **Metric names and subjects are explicit.** `external_metric_defs` says what each metric name
  means (type, unit, actual/estimate/derived); `external_subjects` maps a subject such as "China iOS"
  to a country and platform. New names: add a row, no code change. Unknown ones are rejected.
- **Nothing is invented.** A missing publication date stays empty ("not stated"); "just under 4%" is
  stored as `< 4` with the source wording kept; a regional launch date is stored as regional, an
  announced date as announced, and "reported available by" separately from any release date. A
  geography the source does not state stays empty.
- **Matching.** Games are linked to our apps only by a verified store ID (`store_ids` in the file, or
  `link_external_game` after a person checked the store page). Never by name. Unmatched records are kept.
- Provider and publisher are both kept: "AppMagic via Mobilegamer.biz" becomes original provider
  AppMagic, published via Mobilegamer.biz.

The handoff file of 22 December 2026 (10 sources, 20 game figures, 16 market figures, 2 benchmarks,
8 release news) imports with 0 rejections. Upload it on the page above; it is not stored in this
public repository.

## Store media and translations (migration 0008)

- **Images**: app icons, App Store iPhone screenshots (Lookup API `screenshotUrls`, at most 8) and
  TapTap screenshots (the app page's JSON-LD). URLs only, from official store metadata; no images are
  copied. Each storefront's localised set is kept; the game page shows one set (US, UK, China, any).
- **Trailers**: neither Apple's Lookup API nor the TapTap page data we read includes video links,
  so no trailers are shown. Promo artwork is likewise not in these sources.
- **Descriptions**: English text from the US/UK App Store, Chinese text from the China App Store
  and TapTap. Other storefronts' texts are not stored.
- **English names**: an English App Store listing (US, UK) is the official English name. Otherwise
  a machine translation, labelled "MT" with the engine name. The original name is always shown too.
  Japanese and Korean names are never sent to the Chinese translator.
- **Machine translation**: free and offline — the Argos Translate zh→en model (OPUS-MT based) run with
  CTranslate2 in the `Translate Chinese names` workflow after each collection. Results are cached in
  `text_translations` and never retranslated. No paid or online translation service is used.
- **Apple request cap**: the cap of 49 Apple requests per run (decision D1) now covers 36 chart feeds
  and 13 Lookup calls. Apps looked up in the last 60 hours are skipped, so every storefront's apps are
  refreshed over two to three days instead of every day.

## Game Opportunity Explorer (groundwork)

`opportunity_genre_inputs()` returns, for every normalized genre on today's ranking charts, five inputs. Each input is either `available` with its evidence and class, or `insufficient` with the reason.

| Input | Source | Available when |
|---|---|---|
| Coverage | Our charts (derived) | The genre is on at least one active ranking chart today |
| Ranking momentum | Our charts: mean 7-day change in share of chart places (derived) | A 7-day comparison exists on at least `opportunity_min_momentum_charts` (3) ranking charts |
| External genre growth | Latest imported `genre_growth` metric for the genre | Published within `opportunity_external_max_age_days` (548) |
| External interest | Latest imported `search_interest` / `video_interest` metric for the genre | Same age limit |
| Verified mechanics | `game_mechanics` for games of the genre | At least one verified mechanic |

**No combined score is computed, and no demand, competition or revenue score exists.** That is deliberate: none of them can be honest yet.

**Preconditions before a score may be added:**

1. **Momentum.** The momentum input must be available for most genres. That needs at least 7 days of collection, and the 30-day window for stability.
2. **External growth.** The genre-growth figures used must be comparable: the same source, metric name, unit, period length and market scope for every genre scored. A score must never mix, say, an AppMagic revenue estimate for one genre with a Sensor Tower download figure for another.
3. **External interest.** Interest must come from a single Google Trends export containing all compared genre terms, because values are relative within one export only.
4. **Competition.** A competition measure needs a defined, documented basis, such as the number of distinct publishers among a genre's charting games. It is not inferred from coverage.
5. **Mechanics.** Mechanics can describe a genre but are not scored until enough games are verified to avoid a sample of one.

**Planned formula, for when the preconditions hold.**
- **Percentile per input.** Each available input becomes a percentile rank among the genres that have it.
- **Weighted sum.** The score is the weighted sum of those percentiles. The weights will be stored in `analytics_config`, like the trend thresholds.
- **Output.** The score is returned with its inputs, their classes and sources.
- **When it is withheld.** A genre missing any required input gets no score.

## Limitations

- The source evaluation relies on secondary sources for most providers (see above).
- Imported figures are only as good as the source and the person entering them. The database checks completeness and consistency, not truth.
- `delete_external_report` removes a report and all its figures. There is no edit; delete and re-import instead.
