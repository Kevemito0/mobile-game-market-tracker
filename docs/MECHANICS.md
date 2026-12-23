# Mechanic intelligence (Phase 3C.2)

Dashboard: **Mechanics** (`#/mechanics`). Migration 0019, job `tracker/intel/mechanics.py`
(`python -m tracker mechanics`, step "Mechanic intelligence" in `.github/workflows/intelligence.yml`,
after the daily game analysis). Settings: `intel_config` rows starting with `mech_`.

## Transactions

- **One per distinct game.** An App Store app and its verified Google Play twin
  (`cross_store_links` verified / verified_manual) are one game; a game charting in ten countries
  is still one game. Countries and stores only define groups, never extra transactions.
- **Traits:** mechanics, subgenres, settings and core loop (each switchable with `mech_dim_*`).
- **Evidence rule.** A trait is
  - *confirmed*: from the store (genre, tag, price) or checked by a person;
  - *supported*: an AI suggestion found by at least `mech_min_methods` (2) independent text
    methods (keyword and zero-shot), or a store-label / trained classifier probability of at least
    `mech_min_calibrated` (0.7). On production data the keyword + zero-shot agreement has a
    precision lower bound of 0.44 against store tags, against 0.31 / 0.25 for either alone.
  - Everything else is not used. A person's rejection removes a machine trait. A missing trait is
    unknown, never "no".
- **Two modes** are stored and shown separately: *Store and checked only* and *Store, checked and
  well-supported AI*. Production at launch: 467 games with confirmed traits, 879 with supported.

## Measures

| Measure | Definition |
|---|---|
| support | games with A and B / games |
| confidence | games with A and B / games with A |
| lift | confidence / share of B (1 = unrelated) |
| leverage | support − share(A) · share(B); rules are ranked by it |
| conviction | (1 − share(B)) / (1 − confidence); empty when confidence = 1 |

FP-Growth (mlxtend 0.23, BSD) with a minimum of `mech_min_count` (5) games and up to
`mech_max_len` (3) traits; rules with confidence ≥ `mech_min_confidence` (0.3), at most
`mech_max_rules` (3000) per mode.

**Breakdowns** (`mech_breakdown`): share of each trait in a group and its lift against the right
reference population: all games (genre, market, store), games with a known release date (recent
vs older, `mech_recent_days` = 365), games seen on ranking charts (top `mech_top_rank` = 10 vs
lower), games followed long enough (sustained presence). Groups with fewer than `mech_min_group`
(20) games are hidden. "Market" means one store's ranking charts in one country. China stores are
separate markets, and Google Play has no ranking charts here.

**Growth** compares trait shares among games on ranking charts in the latest
`mech_growth_window_days` (14) collected days with the 14 before. It is not calculated until
`mech_growth_min_days` (28) days exist. **Sustained presence** means being on a chart on ≥ 80 % of
the days since the game was first seen, over at least 14 days.

## Rare combinations

FP-Growth cannot see rare pairs, so pairs get a separate test. For traits a and b the expected
number of games with both is Σ over (main genre × store) groups of n · p(a) · p(b), which means
independence within each group. A rare horror trait in puzzle games is therefore not mistaken
for a rare pairing.

- Pairs of traits stated by the same store tag (subgenre Shooter / mechanic Shooting, Match 3
  subgenre / mechanic) are left out of rules, frequent combinations and this test (migration 0020):
  they co-occur by construction and would crowd out real findings.
- Exact Poisson test on the observed count, two-sided.
- Benjamini-Hochberg false discovery rate `mech_rare_fdr` (0.10) across all tested pairs.
- Observed/expected ratio with an exact 95 % interval.
- Pairs with fewer than `mech_rare_min_expected` (5) expected games are "too little evidence".
  Pairs of values of a single-valued dimension are skipped.
- Expected counts come from the same data and the interval treats them as fixed, so this is a
  descriptive test.
- **Rare is not an opportunity**: a pair can be rare because nobody wants it, because it is hard
  to build, or because our data misses it.

## Combination Explorer

`mech_combo` (dashboard users, caller's rights) takes 1–6 traits and returns:

- games with all of them, and counts with some of them;
- associated traits with lift;
- the rare-pair verdicts and uncommon pairs;
- similar frequent combinations;
- observed ranks: on a ranking chart, top 10, top 50 and median best rank (store positions, not
  downloads or revenue);
- release years;
- competition indicators among tracked games: developers, largest developer share, HHI, and
  releases in the last 365 days.

## Cost

The job runs in a few seconds after the intelligence run, on the same free runner. Results are a
few thousand small rows, and Explorer calls take 3–13 ms on a production-sized copy.

## Limits

- Traits are known for about a third of games (descriptions and store tags).
- Rules describe the charted, tracked games (survivorship bias, Phase 3C.8).
- Core loops have no store tags: they are derived from other traits by rule (0021) or need keyword and
  zero-shot to agree (3C.3.1).
- Chart performance uses App Store positions only; other stores' rankings are not mixed in (0022).
