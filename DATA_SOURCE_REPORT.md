# DATA_SOURCE_REPORT — Mobile Game Market Tracker, Phase 1

**Test date:** 2026-12-20, 20:10–20:30 UTC (single test session, one container)
**Scope:** data-source validation only. No database changes, schema, dashboard, scheduling or trend logic.
**Raw evidence:** `results/test_results_*.json`, `results/robots_txt.json`, `results/samples/*.json`, `results/run_log.txt`

## How to read this report

| Label | Meaning |
|---|---|
| **ACTUAL** | Value returned by the source and stored unchanged |
| **ESTIMATED** | Value the source itself publishes as an estimate or bucket (e.g. "4.2 M installs"); kept and labelled as such |
| **UNAVAILABLE** | The source does not provide it; the field stays `null` (never filled or inferred) |
| **DERIVED** | Computed by us from actual data, e.g. rank = position in a list the store displays in order |

**Compliance rule used throughout.** robots.txt was checked before any page was fetched:

- **Undocumented internal endpoints that robots.txt disallows were not used.**
- **Pages behind bot challenges or firewalls were not retried or bypassed.**
- **Apple's documented feeds and API are the single exception.** robots.txt disallows them for crawlers, but Apple publishes them for programmatic use. They are used at very low volume and the conflict is flagged in §6, for you to decide.

---

## 1. Summary

| Market / store | Best compliant source | Charts obtained (game-only) | Depth | Verdict |
|---|---|---|---|---|
| App Store: US, GB, DE, FR, ES, IT, **CN** | Apple iTunes RSS (legacy JSON) + iTunes Lookup API | Top Free, Top Paid, Top Grossing (+ iPad variants) | **100** | ✅ Primary. All 12 fields ACTUAL after Lookup enrichment |
| Google Play: US, GB, DE, FR, ES, IT | AppBrain public ranking pages | Top Free, Top Paid, Top Grossing, Top New Free, Top New Paid | **≤100** (source gaps, see §5) | ⚠️ Usable with slow pacing. Third-party mirror, ToS unverified |
| Google Play direct | — | none | 0 | ❌ Charts load only through a robots.txt-disallowed internal RPC. Detail pages ✅ for enrichment |
| Google Play: CN | — | none | — | ❌ Google Play does not operate in mainland China |
| TapTap China | taptap.cn `/top/*` HTML + `/app/<id>` JSON-LD | Hot, New, Pre-registration, Most-played, Best-selling (paid), New-version, Exclusive, Action | **10** each | ⚠️ Top 10 only (deeper lists need disallowed `/webapiv2/`) |
| Xiaomi App Store (CN) | app.xiaomi.com `/catTopList/15` | One game top list | **105** | ✅ Store-specific. Methodology undisclosed |
| 9Game / 九游 (CN) | a.9game.cn `/rank/`, `/rank/week/`, `/rank/month/` | Daily, Weekly, Monthly game rankings | **20** each | ✅ Store-specific |
| Huawei AppGallery, Tencent MyApp, Bilibili Game | — | none | — | ❌ See §4 |

**Chinese Android data is store-specific.** No free source gives a nationwide China Android ranking. TapTap, Xiaomi and 9Game charts each describe one platform. Every record carries `market_scope` saying so, and the three must never be merged into a "China Android" chart.

---

## 2. Verified data sources (actual test results)

### 2.1 Apple iTunes RSS — legacy JSON feeds (official Apple feed)

- **Endpoint:** `https://itunes.apple.com/{cc}/rss/{feed}/limit=100/genre=6014/json` (6014 = Games)
- **Cost and auth:** free, no key.
- **Tests:** 7 countries × 6 feeds = 42 requests, plus 2 probes. **All succeeded (HTTP 200).** Median latency 551 ms, maximum 1,480 ms.

| Feed | US | CN | GB | DE | FR | ES | IT | Games-only? |
|---|---|---|---|---|---|---|---|---|
| `topfreeapplications` | 100 | 100 | 100 | 100 | 100 | 100 | 100 | ✅ yes |
| `toppaidapplications` | 99 | 100 | 97 | 97 | 98 | 97 | 98 | ✅ yes |
| `topgrossingapplications` | 100 | 100 | 100 | 100 | 100 | 100 | 100 | ✅ yes (100/100 genre "Games") |
| `newapplications` / `newfreeapplications` / `newpaidapplications` | 101–110 | | | | | | | ❌ **genre filter ignored**: US `newapplications` had only 33/109 games. Not a ranking; a list of recently released apps |

- **Depth probe:** `limit=200` returned **100**, so 100 is the maximum depth.
- **iPad probe:** `topfreeipadapplications` returned 100.
- **Top Paid returns 97–99 rather than 100.** That is what Apple served; nothing was dropped by the parser.
- **Freshness:** each feed's `updated` field was within about 1 minute of the request time, which shows the feed was generated on request. How often Apple recomputes the underlying ranking is not published. Measuring it needs repeated polling (Phase 2).
- **Fields (ACTUAL):** app ID, bundle ID, name, developer, genre (localised: "Games", "Spiele", "游戏"), original release date, price, store URL. Rank = feed order (DERIVED, but the feed is the ranked chart itself).
- **Fields UNAVAILABLE in the feed:** rating and rating count. These come from the Lookup API (2.3).

### 2.2 Apple Marketing Tools RSS v2 (official successor feed)

- **Endpoint:** `https://rss.applemarketingtools.com/api/v2/{cc}/apps/{top-free|top-paid}/100/apps.json`. It now 301-redirects to `rss.marketingtools.apple.com`.
- **Tests:** 14 requests, all 200. Top Free 100 in all 7 countries; Top Paid 96–100.
- **Limitation:** **all apps, not games.** There is no genre parameter and no Top Grossing chart. The official builder UI only offers 10, 25 or 50 results, although the API returned 100.
- **Use:** fallback for Apple only. It cannot replace the legacy feed for game charts.

### 2.3 iTunes Lookup API (official Apple API)

- **Endpoint:** `https://itunes.apple.com/lookup?id=<up to 100 ids>&country={cc}`
- **Tests:** 7 requests (100 IDs each), **700/700 IDs matched**, about 2 s per call.
- **Fields added (ACTUAL):** `averageUserRating`, `userRatingCount`, `primaryGenreName`, `genres`, `releaseDate`, `currentVersionReleaseDate`, `sellerName`, content rating.
- **Note:** Apple exposes the **rating count**, not the number of written reviews. Our `review_count` stores rating count; the field name must say so in Phase 2.
- **Rate limit:** no throttling was observed at our volume. Apple's developer documentation is commonly cited as about 20 calls per minute, but the doc host (performance-partners.apple.com) was not reachable from this environment, so that figure is **unverified here**. Plan for ≤20 calls per minute.

### 2.4 AppBrain — Google Play ranking pages (third party)

- **Endpoint:** `https://www.appbrain.com/stats/google-play-rankings/{chart}/game/{cc}`. robots.txt **allows** `/stats/`.
- **Tests:** 31 page requests (6 countries × 5 charts, plus CN).

| Chart | US | GB | DE | FR | ES | IT | CN |
|---|---|---|---|---|---|---|---|
| top_free | 100 | 100 | 100 | 100 | 100 | 100 | ❌ |
| top_paid | 99 | 99 | 99 | 56 | 38 | 37 | ❌ |
| top_grossing | 98 | 99 | 99 | 99 | 99 | 98 | ❌ |
| top_new_free | 100 | 100 | 100 | 100 | 100 | 100 | ❌ |
| top_new_paid | 24 | 12 | 16 | 13 | 9 | 9 | ❌ |

- **Rate limit (observed):** **HTTP 429 after about 21 requests at 1.5-second spacing.** It recovered within minutes. 11 further requests at **10-second spacing** all succeeded. Use ≥10 seconds between requests; one full refresh of 30 pages takes about 5 minutes.
- **Gaps:** single ranks are missing in some charts (e.g. US Top Grossing #22 and #67). AppBrain's own page skips those rank numbers, so the gap comes from the source. Paid and new-paid charts are genuinely short in smaller markets.
- **⚠️ Silent fallback:** for unsupported countries (CN) AppBrain returns **HTTP 200 with the US chart** ("…in the United States"). The collector now checks the page title against the requested country and discards mismatches. Without this guard, US data would be stored as China.
- **Fields:** package ID, name, developer, rating, rank change (ACTUAL from AppBrain); total installs and recent installs (**ESTIMATED**, rounded buckets such as "4.2 M"). Genre, release date and rating count are UNAVAILABLE on the chart page; they come from Play detail pages (2.5).
- **Terms:** `appbrain.com/info/terms`, `/info/api` and `/info/pricing` sit behind a Cloudflare JavaScript challenge, which was not bypassed. **The ToS and API pricing are unverified.** AppBrain's documented API is generally known to be a paid product. Someone should read the ToS in a normal browser before adopting AppBrain (see §6).
- **Freshness:** AppBrain does not state when it last updated a chart. UNKNOWN.

### 2.5 Google Play app detail pages (enrichment only)

- **Endpoint:** `https://play.google.com/store/apps/details?id=<pkg>&hl=en&gl={cc}`. robots.txt **allows** this.
- **Tests:** 6 requests, all 200, all parsed. Example: Royal Match (US), genre Puzzle, released "Feb 25, 2021", score 4.635, 11,130,116 ratings.
- **Fields (ACTUAL):** genre, genre ID, release date, rating, rating count, written-review count, developer. Installs ("100,000,000+") are **ESTIMATED**: a lower-bound bucket.
- **Cost:** one request per app. Enrich only new or changed apps.

### 2.6 TapTap China (taptap.cn)

- **Robots:** `/top/*` and `/app/*` are allowed. **`/webapiv2/` (the JSON ranking API) is disallowed, so it was not used.**
- **Tests:** 4 ranking pages and 6 detail pages, all 200.
- **Charts found:**

| Chart key | Name | Entries |
|---|---|---|
| `hot` | 热门榜 Hot | 10 |
| `new` | 新品榜 New releases | 10 |
| `reserve` | 预约榜 Pre-registration | 10 |
| `pop` | 热玩榜 Most played | 10 |
| `sell` | 热卖榜 Best-selling (paid) | 10 |
| `in_app_event_reserve` | 新版本榜 New version | 10 |
| `exclusive` | 独家榜 Exclusive | 10 |
| `action` | 动作榜 Action genre | 10 |

- **Depth:** **10 per chart.** The server-rendered HTML shows only the top 10; deeper ranks load from the disallowed API.
- **Fields:**
  - Ranking card (ACTUAL): app ID, name, rank, rating (**1–10 scale**), platform tag, relative-date hint (e.g. "7天前 首发", first released 7 days ago).
  - Detail page JSON-LD (ACTUAL): publisher or developer, genre tags, rating, rating count, download count (TapTap's own counter), price.
  - **Release date: UNAVAILABLE as a reliable value.** JSON-LD `datePublished` always equals `dateModified` and does not match the card hints, so it is left `null`.
- **There is no Top Grossing or Top Free chart in the App Store sense.**

### 2.7 Xiaomi App Store (app.xiaomi.com)

- **Robots:** allowed, `Crawl-delay: 5`, which the collector honours.
- **Test:** `/catTopList/15?page=1..4`. Pages 1–3 held **105 games**; page 4 was empty.
- **Fields:** package ID, name, sub-genre (ACTUAL); rank = display order (DERIVED). Developer, rating, review count and release date are UNAVAILABLE on the list page (detail pages not tested).
- **One chart only.** There is no free, paid or grossing split, and the ranking method is not published.

### 2.8 9Game / 九游 (a.9game.cn)

- **Robots:** query strings are disallowed; `/rank/`, `/rank/week/` and `/rank/month/` are plain paths and allowed.
- **Test:** daily, weekly and monthly charts each returned **20** games.
- **Fields:** slug ID, name, rating (0–10), tags (ACTUAL); rank = display order (DERIVED). Developer, release date and review count are UNAVAILABLE.

---

## 3. Coverage matrix

✅ = actual data collected in this test · ⚠️ = partial (depth or quality caveat) · ❌ = unavailable · — = chart does not exist on that store

### Apple App Store (source: Apple legacy RSS + Lookup)

| Country | Top Free | Top Grossing | Top Paid | New Releases | Trending |
|---|---|---|---|---|---|
| US, GB, DE, FR, ES, IT, CN | ✅ 100 | ✅ 100 | ✅ 97–100 | ⚠️ release list, not ranked; filter Games client-side (≈30% of rows) | ❌ no public feed |

### Google Play (source: AppBrain; enrichment: Play detail pages)

| Country | Top Free | Top Grossing | Top Paid | New Releases | Trending |
|---|---|---|---|---|---|
| US | ✅ 100 | ⚠️ 98 | ⚠️ 99 | ✅ New Free 100 / ⚠️ New Paid 24 | ❌ |
| GB | ✅ 100 | ⚠️ 99 | ⚠️ 99 | ✅ 100 / ⚠️ 12 | ❌ |
| DE | ✅ 100 | ⚠️ 99 | ⚠️ 99 | ✅ 100 / ⚠️ 16 | ❌ |
| FR | ✅ 100 | ⚠️ 99 | ⚠️ 56 | ✅ 100 / ⚠️ 13 | ❌ |
| ES | ✅ 100 | ⚠️ 99 | ⚠️ 38 | ✅ 100 / ⚠️ 9 | ❌ |
| IT | ✅ 100 | ⚠️ 98 | ⚠️ 37 | ✅ 100 / ⚠️ 9 | ❌ |
| CN | ❌ Google Play not available | ❌ | ❌ | ❌ | ❌ |

### China Android: separate, store-specific markets

| Store | "Top Free"-like | Grossing / sales | Paid | New | Trending / hot | Depth |
|---|---|---|---|---|---|---|
| TapTap | — | — | ⚠️ 热卖 Best-selling | ⚠️ 新品 | ⚠️ 热门 Hot, 热玩 Most played, 预约 Pre-registration | 10 |
| Xiaomi | ⚠️ game top list (basis undisclosed) | — | — | — | — | 105 |
| 9Game | — | — | — | — | ⚠️ daily / weekly / monthly | 20 |
| Huawei, Tencent MyApp, OPPO, vivo, Bilibili | ❌ | ❌ | ❌ | ❌ | ❌ | — |

### Field availability by source

A = ACTUAL, E = ESTIMATED, D = DERIVED, ✗ = UNAVAILABLE

| Field | Apple RSS + Lookup | AppBrain | + Play details | TapTap list + detail | Xiaomi list | 9Game list |
|---|---|---|---|---|---|---|
| Store app ID | A | A | A | A | A | A (slug) |
| Game name | A | A | A | A | A | A |
| Developer | A | A | A | A (detail) | ✗ | ✗ |
| Rank | A (feed order) | A | — | A | D | D |
| Country | A (request param) | A (title-verified) | A | fixed `cn` | fixed `cn` | fixed `cn` |
| Chart type | A | A | — | A | A | A |
| Genre | A | ✗ | A | A (tags) | A | A (tags) |
| Release date | A | ✗ | A | ✗ (unreliable) | ✗ | ✗ |
| Rating | A (Lookup, 1–5) | A (1–5) | A | A (1–10) | ✗ | A (0–10) |
| Review count | A (rating count) | ✗ | A (ratings and reviews) | A (rating count) | ✗ | ✗ |
| Store URL | A | D (built from package) | A | A | A | A |
| Collection timestamp | A (ours) | A (ours) | A (ours) | A (ours) | A (ours) | A (ours) |
| Installs / downloads | ✗ | E (buckets) | E (lower bound) | A (TapTap counter) | ✗ | ✗ |
| Revenue / download estimates | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ |

**Rating scales differ** (1–5, 1–10, 0–10). Store each rating with its scale and never average across stores.

---

## 4. Failed or rejected endpoints and reasons

| Endpoint | Result | Reason |
|---|---|---|
| Google Play `/_/PlayStoreUi/data/batchexecute` (rpc `vyAe2`, used by the open-source *google-play-scraper*) | **Not called** | robots.txt `Disallow: /_`; undocumented internal RPC; Google ToS restricts automated access |
| Google Play `/store/games?chart=…` HTML | Fetched 7×, 200, **no chart data** | HTML contains only the tab definitions (`apps_topselling_free`, `apps_topgrossing`, `apps_topselling_paid`). The ranked entries load client-side. The `chart=` parameter only changes a recommendation shelf (verified: the "paid" variant had 0 paid apps) |
| TapTap `/webapiv2/app-top/v2/hits` | **Not called** | robots.txt `Disallow: /webapiv2/` |
| AppBrain `/stats/…/game/cn` | 200 but **wrong data** | Silent fallback to the US chart; discarded by the country guard |
| AppBrain ES/IT (first pass) | HTTP 429 | Rate limit at 1.5-second spacing; succeeded at 10 seconds |
| AppBrain `/info/terms`, `/info/api`, `/info/pricing` | HTTP 403, Cloudflare JS challenge | Not bypassed; ToS and pricing unverified |
| Huawei AppGallery | Excluded | robots.txt: `Allow: /$`, `Allow: /Featured`, `Disallow: /*`. The site is JavaScript-rendered |
| Tencent MyApp (sj.qq.com) | HTTP 567 | Tencent EdgeOne security block ("Restricted Access"). Not bypassed |
| Bilibili Game (www.biligame.com) | 200, 5 KB JavaScript shell | No server-rendered ranking data; not pursued further |
| OPPO, vivo app stores | Not tested | No public web ranking pages known |
| Apple v2 feed with games filter | Not possible | v2 has no genre parameter and no Top Grossing chart |
| Apple "Trending" / Play "Trending" | Unavailable | No public feed or page exists for either |
| Apple `performance-partners.apple.com` docs; Google `policies.google.com` | Not reached | Host not allowlisted in this environment; documentation unverified |

---

## 5. Known limitations

1. **No historical data from any free source.** Every source returns only the current snapshot. History starts on the first day of collection. (Internet Archive snapshots of Apple RSS URLs might exist but were not tested; `archive.org` is not allowlisted.)
2. **Google Play depends on a third party (AppBrain)** whose ToS is unverified and which rate-limits at about 20 rapid requests. If AppBrain blocks us or changes its layout, there is **no compliant direct fallback** for Play charts.
3. **The Apple legacy RSS is old and could be retired** without notice (Apple already moved its RSS generator to v2). The v2 fallback is all-apps and has no Top Grossing chart.
4. **robots.txt conflict for Apple:** `itunes.apple.com/robots.txt` disallows `/*/rss/*` and `/*/lookup?` for generic crawlers, while Apple publishes both for programmatic use. This is a policy decision for you (§6).
5. **China Android is fragmented.** TapTap shows the top 10 only; Xiaomi and 9Game show one ranking each with undisclosed methods. There is no grossing data for any China Android store.
6. **No revenue or download estimates are available anywhere for free.** Sensor Tower and data.ai are paid. Only charts, ratings and install buckets are possible.
7. **Short or gappy charts are real:** Apple Top Paid 97–99, AppBrain paid charts 9–99, single-rank gaps. Store them as returned; do not renumber.
8. **Localised genre labels** ("Games", "Spiele", "游戏") need normalisation by genre ID (Apple `im:id` 6014, Play `genreId`).
9. **Freshness cadence was not measured.** That needs repeated polling across a day (Phase 2).
10. **All tests ran from one cloud IP on one day.** Reliability over time is not yet proven.

---

## 6. Recommendations

### Primary and fallback providers

| Market | Primary | Fallback | Enrichment |
|---|---|---|---|
| App Store, 7 countries | Apple legacy iTunes RSS (games-filtered; Free, Paid, Grossing; 100) | Apple Marketing Tools RSS v2 (all apps, Free and Paid; filter by Lookup genre) | iTunes Lookup API (rating, rating count, genres, dates) |
| Google Play, 6 countries | AppBrain ranking pages (≥10 s spacing, country guard) | None compliant today. Option: request a data license or API access from AppBrain | Play detail pages (only for new or changed apps) |
| China Android | TapTap top-10 charts (labelled "TapTap only") | Xiaomi game list and 9Game daily, weekly and monthly (each labelled per store) | TapTap JSON-LD detail pages |
| New Releases | Apple `new*` feeds filtered to Games; AppBrain `top_new_free` and `top_new_paid`; TapTap 新品 | — | — |
| Trending | **No source.** Compute later from our own rank history (Phase 3+) | — | — |

### Decisions needed before Phase 2

1. **Apple robots.txt conflict:** accept low-volume use of Apple's documented RSS and Lookup endpoints? The recommendation is **yes**: about 50 requests per daily run, within Apple's documented usage.
2. **AppBrain:** someone should read `appbrain.com/info/terms` in a normal browser to confirm that automated, low-rate collection of ranking pages is acceptable. If it isn't, Google Play charts are **unavailable** under the zero-budget and compliance constraints.
3. **China Android:** accept the store-specific scope (TapTap 10, Xiaomi 105, 9Game 20) and labelling.

### Recommended collector technology stack

- **Language:** Python 3.12+ with `requests`, `beautifulsoup4` and `lxml`, as used in the PoCs. Add `pydantic` in Phase 2 for record validation.
- **Politeness built in:** per-host delays (Apple 1.5 s with ≤20 Lookup calls per minute; AppBrain ≥10 s; Xiaomi 5 s per robots.txt), an identifying User-Agent, a robots.txt check, and stop-on-429/403/challenge with no retry storms.
- **Safety guards:** country/title verification (AppBrain fallback), `market_scope` on every China record, null for missing fields, and storing each rating's scale.
- **Daily run size (estimate):** Apple about 21 feeds plus 7–21 Lookups; AppBrain 30 pages (about 5 minutes); TapTap 4 pages plus details for new apps; Xiaomi 3; 9Game 3. That is under 100 requests per day in total, which fits free schedulers.
- **Later phases (not built now):** Supabase Postgres (free tier) for storage, and GitHub Actions cron (free for public repos; limited free minutes for private ones) for scheduling.

---

## 7. Sample retrieved data (actual, 2026-12-20 UTC)

**Apple, US, Top Grossing Games** (legacy RSS):

| Rank | App ID | Name | Developer | Genre | Release |
|---|---|---|---|---|---|
| 1 | 1621328561 | MONOPOLY GO! | Scopely, Inc. | Games | 2023-04-11 |
| 2 | 431946152 | Roblox | Roblox Corporation | Games | 2011-05-26 |
| 3 | 1482155847 | Royal Match | Dream Games | Games | 2021-02-25 |

**Apple, CN, Top Grossing Games:**

| Rank | App ID | Name | Developer |
|---|---|---|---|
| 1 | 989673964 | 王者荣耀 | Shenzhen Tencent Tianyou Technology Ltd |
| 2 | 1467190251 | 原神 | miHoYo Games |
| 3 | 1642894547 | 三角洲行动 | Shenzhen Tencent Tianyou Technology Ltd |

**Apple, DE, Top Free Games** (RSS + Lookup; all fields filled):

| Rank | Name | Developer | Genre | Release | Rating | Ratings |
|---|---|---|---|---|---|---|
| 1 | Light Wars AR: Laser Tag Party | Sunbird Creative Labs LLC | Spiele | 2024-07-14 | 4.678 | 681 |
| 2 | Tidy Room! | Circle Games | Spiele | 2026-11-18 | 4.409 | 4,183 |
| 3 | Schach - Spielen und Lernen | Chess.com | Spiele | 2009-10-28 | 4.732 | 120,822 |

**Google Play via AppBrain, US, Top Grossing Games:**

| Rank | Package | Name | Developer | Rating |
|---|---|---|---|---|
| 1 | com.scopely.monopolygo | MONOPOLY GO! | Scopely | 4.6 |
| 2 | com.roblox.client | Roblox | Roblox Corporation | 4.2 |
| 3 | com.dreamgames.royalmatch | Royal Match | Dream Games, Ltd. | 4.6 |

**Play detail-page enrichment (US):** com.dreamgames.royalmatch: genre Puzzle, released Feb 25, 2021, score 4.635, 11,130,116 ratings.

**TapTap 热门榜 (Hot), TapTap only:**

| Rank | ID | Name | Developer | Tags | Rating /10 | Ratings |
|---|---|---|---|---|---|---|
| 1 | 754910 | 白银之城 | 乐元素 | 二次元, 侦探, ARPG, 开放世界, 动作 | 6.2 | 26,211 |
| 2 | 730674 | 异人之下 | 腾讯 | 高画质, 格斗, 动作 | 6.5 | 9,003 |
| 3 | 43639 | 我的世界：移动版 | 网易游戏 | 沙盒, 开放世界, 像素 | 6.7 | 131,329 |

**Xiaomi game top list, Xiaomi only:** 1 com.tencent.tmgp.sgame 王者荣耀 (网游RPG) · 2 com.kiloo.subwaysurf 地铁跑酷 (跑酷闯关) · 3 com.tencent.tmgp.pubgmhd 和平精英 (动作枪战)

**9Game daily, 9Game only:** 1 我叫MT：崛起 (8.6) · 2 光·遇 (8.1) · 3 荒野乱斗 (8.7)

The full first 10 rows of every tested chart are in `results/samples/`.

---

## 8. Test inventory

| Group | Requests | Success |
|---|---|---|
| Apple legacy RSS | 44 | 44 |
| Apple v2 RSS | 14 | 14 |
| Apple Lookup | 7 | 7 (700/700 IDs) |
| AppBrain | 31 + 1 re-check | 30 valid charts; 1 × 429 (retried slower); CN rejected |
| Play `/store/games` probes | 7 (+4 manual) | 200, but no chart data |
| Play detail pages | 6 | 6 |
| TapTap | 4 ranking + 6 detail | 10 |
| Xiaomi | 4 | 3 pages with data |
| 9Game | 3 | 3 |
| robots.txt | 11 hosts | 10 (sj.qq.com blocked) |

**Network note:** this cloud environment needed its allowlist extended for these hosts: itunes.apple.com, rss.applemarketingtools.com, rss.marketingtools.apple.com, apps.apple.com, play.google.com, www.appbrain.com, www.taptap.cn, app.mi.com, app.xiaomi.com, www.9game.cn, a.9game.cn, appgallery.huawei.com, sj.qq.com, www.biligame.com.

*Phase 1 ends here. Nothing was written to Supabase.*
