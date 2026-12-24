# Sources and countries: what could widen our data (researched 2026-12-24)

**How far this was checked.** Our environment can open only a fixed list of sites. Statements marked (s) come from search results of
the official site, not from the opened page. Before any source marked "possible" is switched on, a person must read its current terms.
Nothing here is a permission.

## Sources

| Source | Allowed for us? | Coverage and history | Store ids | Cost, limits | Adds | Decision |
|---|---|---|---|---|---|---|
| Apple RSS and Lookup | in use, decision D1 | 10 countries, history from 22 Dec 2026 | Apple id, developer id | free, 49 requests a run (ours) | rankings, dates, text, media | keep as it is |
| Apple developer catalogue (Lookup by developer id) | needs a decision: same robots.txt conflict as D1 | all games of a developer, also unranked ones | yes | 1 request per developer; would take the place of rating lookups | **the best way to see unsuccessful games** | **ask for approval**, earliest after the genre test ends |
| Google Play pages | in use | 11 countries, hand-picked lists; details | package, developer id | free, 265 requests a run (ours) | text, tags, install ranges, similar games | **extended in this phase**, same limit |
| TapTap, Xiaomi, 9Game | in use, decision D2 | China only, one store each | own ids | free | each store's own list | keep separate |
| Other Chinese stores (Huawei, Tencent, Bilibili) | not verified | - | - | - | - | off |
| [Wikidata](https://www.wikidata.org/wiki/Wikidata:Data_access/en) (s) | CC0, commercial use allowed | well-known games; companies and owners; edited daily | [App Store id P3861, Google Play id P3418](https://www.wikidata.org/wiki/Wikidata:SPARQL_query_service/API) (s) | free; [60 s per query, a named client](https://www.mediawiki.org/wiki/Wikidata_Query_Service/User_Manual) (s) | parent companies with a source, links between stores | **recommended**. Needs: site allowed in the job, your approval |
| [IGDB](https://api-docs.igdb.com/) (s) | free for non-commercial use; [a partnership for commercial use](https://www.igdb.com/partners) (s) | many platforms, mobile is thin | some | free, 4 requests a second, Twitch account; naming the source | genres, themes, companies | possible for private use; needs an account and your approval |
| [RAWG](https://rawg.io/apidocs) (s) | [free tier is non-commercial](https://rawg.io/tos_api) (s), links back required | mostly PC and console | rare | 20,000 requests a month; business plan $149 a month (s) | little for mobile | no |
| ["Google Play Apps 2026" by Fliar BI](https://data.mendeley.com/datasets/jxcs9fhxgd/1) (s) | CC BY-NC 4.0: **non-commercial** | 100,013 apps sampled from 1.1 million; one moment | package names | free | **a comparison group that was not chosen by success** | needs your decision on "non-commercial" |
| [Google Play 2.3M apps, Kaggle](https://www.kaggle.com/datasets/gauthamp10/google-playstore-apps) (s) | licence not confirmed | June 2021 | package names | free, account | old reference | no, until the licence is clear |
| "2026 edition" store sets on Kaggle | - | **simulated numbers** | - | - | - | rejected |
| Academic review sets | see [REVIEW_SOURCES.md](REVIEW_SOURCES.md) | | | | | off |
| Reports (Sensor Tower, PocketGamer.biz, GameAnalytics) | reading and noting single figures by hand | one period each | no | free public parts | background | Import center, by hand |
| AppBrain | decision D3 | Google Play rankings | yes | - | rankings | **stays off** |

No new source was switched on. Newly in use is only more of a page we already read: the games Google Play shows beside a game
("similar" and "more by this developer").

### What the Google Play extension does

A game's page that we open anyway also names 10-20 other games. Unknown ones are noted, and at most 25 a day are drawn **at random**
and opened later with requests that are left over from the unchanged limit of 265. For each day we store how many were shown, how many
were unknown and how many were taken, so the chance of being drawn is known. The draw stops at 60 waiting games or 75 % database space.
These games stay out of all market numbers until a list shows them.

## Countries

Measured on our own data of 22-24 Dec 2026. "Only here": games on no other list of the same store.

| App Store | Games | Only here | Google Play lists | Games | Only here |
|---|---|---|---|---|---|
| China | 330 | 314 (95 %) | Brazil | 146 | 59 (40 %) |
| Türkiye | 339 | 148 (44 %) | India | 112 | 54 (48 %) |
| Japan (2 lists) | 209 | 114 (55 %) | United States | 128 | 52 (41 %) |
| Spain | 438 | 110 (25 %) | South Korea | 99 | 49 (49 %) |
| South Korea (2 lists) | 206 | 103 (50 %) | Japan | 100 | 40 (40 %) |
| United Kingdom | 408 | 89 (22 %) | Türkiye | 113 | 26 (23 %) |
| Italy | 436 | 83 (19 %) | France | 115 | 23 (20 %) |
| United States | 335 | 76 (23 %) | United Kingdom | 113 | 18 (16 %) |
| France | 452 | 69 (15 %) | Germany | 106 | 16 (15 %) |
| Germany | 411 | 37 (9 %) | Spain, Italy | 124, 114 | 7, 4 |

A country costs 4 App Store requests a day. 36 of 49 are used for lists, 5 by the genre test (until 30 December), the rest for ratings
and details. So **one** more country fits after the test, without raising the limit. Google Play needs about one request per country.

| Country | Tier | What we know | Recommendation |
|---|---|---|---|
| Türkiye | 1 | Most own games outside East Asia | **keep in full, first-class** |
| US, UK, Germany, Japan, South Korea, China | 1 | collected | keep. Germany adds least, but its size as a market is a reason of its own |
| France, Spain, Italy | 2/3 | collected | keep. If a place is ever needed, compare France and Italy first |
| **India** | 2 | 48 % own games on Google Play; English texts; Android-heavy market | **first choice** for the App Store after the genre test |
| **Brazil** | 2 | 40 % own games on Google Play; Portuguese is prepared | **second choice**, or instead of India |
| Canada, Australia | 2 | not measured. We expect much overlap with the US and UK | wait |
| Indonesia, Vietnam | 2/3 | not measured. Google Play lists would be cheap to test; languages not prepared | test Google Play only, after approval |
| Mexico | 3 | not measured. Spanish is prepared; overlap with Spain is unknown | wait |
| Saudi Arabia, Thailand, Philippines | 3 | not measured. Arabic and Thai are not prepared | wait |

Early signals: whether trends start in one country and reach another needs 60 days of lists (from 19 Feb 2027). No country is
recommended for that reason yet. Storage: about 0.3 MB a day for the lists and ratings plus 18 kB for each new game.
**No country was added.**
