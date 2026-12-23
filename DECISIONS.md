# Project decisions

Decisions taken after the Phase 1 review (`DATA_SOURCE_REPORT.md`). Later phases follow these.

| # | Date | Decision | Consequence |
|---|---|---|---|
| D1 | 2026-12-20 | **Apple:** use Apple's documented legacy iTunes RSS feeds and the iTunes Lookup API, despite `itunes.apple.com/robots.txt` disallowing them for crawlers. Keep volume low: under 50 requests per daily run, and ≤20 Lookup calls per minute. | App Store Top Free, Top Paid and Top Grossing (100 each) for US, CN, GB, DE, FR, ES and IT, with all tracked fields. |
| D1a | 2026-12-23 | **Apple, one-week pilot:** also read the same RSS feed per game genre: US, Top Free, at most 5 lists a day, until 2026-12-30, inside the unchanged D1 cap (49 requests per run). Same robots.txt conflict as D1, accepted by the owner. Stops by itself on the last day, or when Apple refuses (403 / 429) on two days. Going on or adding countries needs a new decision. | Games outside the overall charts, as observed supply only. A position within a genre is never an overall rank and never enters demand, trends or chart exits. |
| D2 | 2026-12-20 | **China Android:** collect TapTap (top 10 per chart), Xiaomi (game top list, ~105) and 9Game (daily, weekly and monthly, 20 each) as **separate, store-specific markets**. | Never merged or presented as a nationwide China Android ranking. Every record carries its `market_scope`. |
| D3 | 2026-12-20 | **AppBrain (Google Play): pending.** The terms of use at `appbrain.com/info/terms` have not been checked yet (the page sits behind a bot challenge, so it needs a normal browser). | The AppBrain collector may be kept in code but **must stay disabled** until the terms are confirmed. Until then, no Google Play chart data is collected; Play detail pages are used for enrichment only. |

## Standing rules (from the Phase 1 brief)

- Zero budget: no paid APIs, subscriptions or services that require payment.
- Respect robots.txt (D1 is the documented exception). Never bypass rate limits, bot challenges or firewalls.
- Never fabricate missing data. Keep actual, estimated and unavailable data distinct.
