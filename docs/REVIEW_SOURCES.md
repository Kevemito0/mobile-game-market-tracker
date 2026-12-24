# Player reviews: which sources could we use? (researched 2026-12-24, extended the same day)

**Result: none is activated.** No free source was found that clearly permits automated collection of reviews of other companies'
games. The database refuses reviews from any source that is not `approved` in `review_sources`.

Pages marked (s) could not be opened from our environment; the statement comes from search results of that official site.
(t) = third-party statement, not confirmed by the provider.

| Source | Other companies' games | Coverage, limits | Cost | Terms and fit |
|---|---|---|---|---|
| [App Store Connect API](https://developer.apple.com/documentation/appstoreconnectapi/customer-reviews) (s) | no | own apps, all countries | with a developer account | Good for our own games later |
| Apple customer review feed | yes | newest ~500 per app and country (t); undocumented | free | [Apple's media terms](https://www.apple.com/legal/internet-services/itunes/gb/terms.html) (s) forbid automated copying and analysis of content. **Keep off** |
| [Google Play Reply to Reviews API](https://developers.google.com/android-publisher/reply-to-reviews) (s) | no | own apps, last week, 200 reads an hour | free | Good for our own games later |
| Google Play pages | yes | no official feed | free | No permission found for automated collection. **Keep off** |
| [YouTube Data API](https://developers.google.com/youtube/terms/developer-policies) (s) | comments on videos, not reviews | 10,000 units a day | free, needs a key | Text may be kept 30 days; rules on derived metrics. Possible, needs approval |
| Reddit API | posts, not reviews | 100 requests a minute (t) | free if non-commercial (t) | Commercial use and training need an agreement (t) |
| Steam reviews | PC games only | - | free | Terms not verified. Different market |
| [MobileRec](https://arxiv.org/abs/2303.06588) | yes, Google Play | 19.3M reviews, 10,000+ apps, historic | free | No licence stated. **Not usable** until clarified |
| sealuzh/app_reviews | 395 open-source apps, not games | 280,000 reviews | free | Data licence unclear, wrong domain |
| [Appfigures](https://docs.appfigures.com/api/reference/v2/reviews), AppTweak, AppFollow | yes | many countries and languages | paid (AppTweak from about $69, AppFollow about $49 a month (t)) | Licensed. Internal use only. Needs a budget decision |

## Public research sets (second search, Phase 3C.8)

Seen in search results of the hosting sites only. "Fits" means: other companies' mobile games, recent, usable licence.

| Set | Content | Licence as stated | Fits? |
|---|---|---|---|
| [Zenodo 10029966](https://zenodo.org/records/10029966) | reviews of 6 games, October 2023 | CC BY 4.0 | licence yes; six games and three years old |
| [Zenodo 8378356](https://zenodo.org/records/8378356) | app reviews for research | CC BY 4.0 | mostly not games |
| [1M Google Play reviews 2025, 500 titles](https://huggingface.co/datasets/dmytrobuhai/play_market_2025_1m_reviews_500_titles) | recent and large | MIT, but the text says not for commercial use; origin is scraping | **no**: the statements contradict each other |
| [GLARE](https://huggingface.co/datasets/Fatima-Gh/GLARE) | 76M Arabic reviews | CC BY 4.0 | one language that we do not collect |
| [Zenodo 10204232](https://zenodo.org/records/10204232) | - | non-commercial | no |
| [Zenodo 17982361](https://zenodo.org/records/17982361) | Roblox | not seen | no |

**No pilot was started.** The only set with a clean licence covers six games; labels from it would describe those games in 2023, not
today's market. A licence on a data set also does not prove that its author was allowed to give the texts away. If you still want a
small trial, Zenodo 10029966 is the one to use: 1,000 texts without names, deleted after the labels are made. That needs your approval.

## Recommendation

1. Free now: your own notes after reading reviews (`manual_notes`), without copying text. Best use of time for the
   ideas in Radar > Research.
2. When we have a game in a store: the two official APIs for our own reviews.
3. If competitor reviews become important: ask a licensed provider for a trial and its storage terms before paying.

Apple's wording also matters for the App Store feeds we already use. Decision D1 accepted those with a small request
budget; this document does not change it.

## What is prepared

- `ingest_reviews`: store, app, country, language, rating, date, text, app version. No reviewer name, id or link.
  `retention_days` of the source deletes text on time.
- `review_labels`: one row per review and gameplay aspect (controls, ads, difficulty, offline ...): sentiment, requested
  feature, complaint category, method. `tracker/reviews.py` `labels()` is a simple keyword version, tested on
  synthetic text only. Its quality on real reviews is unknown.
