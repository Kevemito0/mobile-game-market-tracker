# Game intelligence (Phase 3C.1)

What games are about (genre, subgenre, mechanics, presentation, monetization, players,
motivations, setting), read from store data and store descriptions, with the source of every
value. Migrations 0015–0018, code in `tracker/intel/`, job `.github/workflows/intelligence.yml`,
dashboard section **Intelligence** and the *Game DNA* / *Games with similar descriptions* cards on
game pages. Remaining phases: docs/ROADMAP.md.

## 1. Data audit (production, 23 Dec 2026)

| | |
|---|---|
| Games tracked | 2,345 (App Store 1,505 · Google Play 654 · Xiaomi 105 · TapTap 57 · 9Game 24) |
| With a store description ≥ 40 characters | 1,208 (52 %). Xiaomi and 9Game have none |
| Description languages (first count; corrected labels: [DATASET.md](DATASET.md), section 5) | en 937 · zh 157 · und 84 · ja 20 · ko 14 |
| With a store-assigned attribute | 2,185 (genre, store tag or price) |
| Store tags usable as labels | Google Play (Single player, Stylized, Offline, Multiplayer, Match 3, …), TapTap (角色扮演, 开放世界, 像素, 买断制, …) |
| Chart history | 2 collected days: too short for any trend or prediction work |
| Manually verified mechanics (0007 `game_mechanics`) | 0 |

## 2. Architecture

Everything expensive runs in GitHub Actions on CPU after the daily collection
(collection → translation → intelligence). The database stores results and answers small
lookups; no model runs in a database request or in the browser.

| Table | Content |
|---|---|
| `intel_taxonomy` | 211 attributes in 15 dimensions; synced from `tracker/intel/taxonomy.py` |
| `intel_config` | every threshold (documented in the table) |
| `intel_embeddings` | one 384-dim pgvector per game and model, `text_hash`, HNSW cosine index |
| `intel_official` | store genre / category, store tags, price (provenance *official*) |
| `intel_classifications` | machine suggestions: method, model version, evidence text, source, score, calibrated confidence (only where it exists), run, timestamp |
| `intel_reviews`, `intel_verified_games` | manual decisions (approve / reject / add / clear) and fully checked games |
| `intel_cluster_runs`, `intel_clusters`, `intel_cluster_members` | HDBSCAN groups (last 3 runs) |
| `intel_eval` | accuracy per run and evaluation set |
| `intel_runs`, `intel_attr_stats` | run log; per-attribute similarity medians |

Views: `intel_game_attributes` (one row per value, strongest provenance first; a manual rejection
hides machine rows but never the store's own data), `intel_review_queue`, `intel_coverage`,
`intel_manual_quality` (live P/R/F1 on the validation set), `intel_eval_latest`.

Provenance labels shown everywhere: **official** (from the store) · **manually verified** ·
**machine inferred** (AI suggestion) · **unknown** (no row, nothing shown, never guessed).

Access: RLS read for dashboard users; anon denied on all 37 objects (checked by
`tools/verify_access.py` on every deploy); writes only through functions — `intel_review` needs
`dashboard_users.can_review_intel` (granted to users who could already import data), job functions
are service-role only. Manual decisions are never modified by the job (separate table, tested).

## 3. Taxonomy

`tracker/intel/taxonomy.py`; add a line to extend it. Dimensions: genre (18, = normalized store
genres) → subgenre (60, each with a parent genre) · mechanics (71) in **Combat**, **Progression**,
**Economy**, **Puzzle**, **Social**, **Meta systems**, **Other** · art style · 2D/3D · camera ·
controls · core loop · session length · monetization · players · online/offline · complexity ·
player motivations · setting. Each attribute has English descriptions (zero-shot), literal
keywords in several languages, and the store tags that state it. The 0007 mechanic keys are
reused, so verified `game_mechanics` rows count as manual labels. Changing the taxonomy changes
its version, and every game is classified again.

Phase 3C.3.1 added phrases in Turkish, German, French, Spanish, Italian, Japanese and Korean and phrases
for core loops (`tracker/intel/keywords_i18n.py`), plus five core loops. The rule that a trait needs store
data, a check, or two agreeing methods is unchanged. `tools/eval_keywords.py` compares the lists with
the traits stores state (a lower bound of precision, since stores list few tags): with zero-shot
agreement the old lists matched 48.5 % and the extended lists 48.9 %; keyword alone 21.5 % and 21.4 %.
Everyday words that lowered it (war, wizard, magical, piano, police …) were removed. Core loops
have no store tags, so their phrases could not be measured this way.

## 4. Pipeline and methods

Text = store name + preferred description (English first), cut into passages of ≤ 400 Latin /
120 CJK characters (model window 128 tokens), links and legal text removed, at most 16 passages.
Model: **sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2** (Apache-2.0, 50+ languages,
384 dims). Game vector = normalized mean of name + passages.

| Method | Rule | Confidence |
|---|---|---|
| keyword | a listed phrase occurs (whole word; ≥ 2 capitals = case-sensitive; CJK substring) | none: score = phrases found |
| zero_shot | best passage-to-description cosine ≥ 0.30 **and** ≥ 0.16 above that attribute's median over all games; ≤ 3 per dimension, 1 for single-valued dimensions; a subgenre needs its parent genre | none: raw similarity, labelled "not a probability" |
| store_label_classifier | logistic regression on game vectors, trained on store genres / tags, sigmoid calibration (3-fold), shown at p ≥ 0.5, never where the store already says it | calibrated probability |
| trained_classifier | same, trained only on manually verified games (≥ 8 positive and ≥ 8 negative per attribute; validation games excluded) | calibrated probability |

Incremental: a game is embedded again only if its text hash changes and classified again only if
its text or the model version (model + taxonomy + method version) changes. Measured: a run with
nothing new took 17 s (groups and accuracy snapshot only).

Similar games: `intel_similar_games` — HNSW nearest neighbours by cosine, raw similarity shown
from −1 to 1, never as a percentage. The tag-based "Similar games" card (Phase 3B) stays.

Game groups: PCA (15 components, whitened) → HDBSCAN (min_cluster_size 6, min_samples 2,
max_cluster_size 80). Per group: size, representative games (closest to the centroid), frequent
words (TF-IDF lift, Latin words + CJK bigrams), store-genre and store distribution, common
mechanics (any provenance, ≥ 15 %), three closest groups. Names are marked "suggested".

## 5. Measured results (production, first runs)

Full run: 1,208 games, 7,960 passages, **345 s** (encoding 249 s) on a free GitHub runner.
Install of CPU torch + libraries ~50 s; model download cached (458 MB in the Actions cache).
Database: embeddings 9.4 MB, suggestions 21 MB (17,526 rows, includes evidence text), official
2 MB; whole database 79 MB of the free 500 MB.

Suggestions: keyword 6,971 (1,102 games) · zero-shot 9,038 (1,133 games) · store-label classifier
1,517 (729 games; 1,203 of them below 0.7 calibrated probability = low confidence).
Games with a description but no value at all: 2D/3D 1,061 · complexity 1,017 · session 1,010 ·
camera 1,004 · controls 914 · core loop 751 · connectivity 647 · setting 616 · subgenre 350 ·
players 336 · art style 296 · motivation 269 · mechanics 56 · genre 40 · monetization 17.
All other 1,137 games (no description) have only store-assigned values.

Accuracy (micro averages; "precision vs tags" is a lower bound):

| Check | Precision | Recall |
|---|---|---|
| Zero-shot genre vs main store genre (1,157 games) | 0.40 | 0.19 |
| Keyword vs store tags | 0.31 | 0.25 |
| Zero-shot vs store tags | 0.25 | 0.20 |
| Store-label classifier, genre, 5-fold out-of-fold | 0.78 | 0.11 |
| Store-label classifier, tags, 5-fold out-of-fold | 0.69 | 0.43 |

Best tag models (F1): Stylized 0.73, Single player 0.71, Vehicle simulation 0.70, PvP 0.66, Word
0.66, Real-time PvP 0.62, Multiplayer 0.57. Art styles such as pixel art and anime got no
confident prediction: descriptions rarely say how a game looks. Genre: Sports 0.71, Word 0.56,
Puzzle 0.49; most other genres stay below the 0.5 display threshold (precision over recall).

The zero-shot margin 0.16 was chosen on one half of the games (split by game id) and confirmed
on the other (precision 0.248 / 0.249 vs store tags). Zero-shot is a weak signal with this small
model; it is kept as a review aid and always labelled as unverified.

Manually verified validation set: **0 games yet**. Per-mechanic precision/recall/F1 appear in
Intelligence → Accuracy once games are fully checked (¼ of them, chosen by game id, are kept for
validation; scores need ≥ 5 examples).

Dashboard query times on production: game attributes 0.7 ms, similar games 5 ms, review queue
82 ms, groups 1 ms, accuracy 2 ms (snapshotted per run since 0018; the live view took 0.9 s).
Existing pages unchanged: calendar max 121 ms over 50 runs, release counts max 98 ms.

## 6. Limits

- Descriptions are marketing text: they rarely state art style, camera, controls or session length.
- Store tags are incomplete, so tag-based scores are lower bounds and tag-trained models learn
  from noisy negatives.
- HDBSCAN finds weak structure: 39 groups hold 417 games; 791 are "unlike any group".
- No Xiaomi / 9Game descriptions: those games only have store data.
- No trends or predictions: two days of history (Phase 3C.6–3C.7).
