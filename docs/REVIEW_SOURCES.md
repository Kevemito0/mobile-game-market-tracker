# Player reviews: which sources could we use? (researched 2026-12-24)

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
