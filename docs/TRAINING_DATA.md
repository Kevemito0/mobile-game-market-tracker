# Data for a later prediction model (Phase 3C.5)

No model is trained. `training_step` (after the scores, once a day) stores observations and, later, what happened.

- **Observation** (`training_games`): once a week, every tracked game with what is known that day. `missing` lists unknown
  facts; a game on no chart has an unknown position, not a bad one. Rows are never changed.
- **Outcome** (`training_outcomes`): written when the day of the horizon (7, 14, 30, 60, 90) has come, from the first
  day with complete charts within 2 days. Each label is yes, no or unknown. `censored` gives the reason for unknown.
- **Labels**: entered top 25, still charted, rank improved, rank declined, ratings grew, more countries
  (`training_labels`: definition, who is eligible, what "no" may not be read as). "Not charted any more" means it left
  the charts we track. It is never a failure.
- **Ideas**: `opportunity_outcomes` compares frozen snapshots of one algorithm, configuration and trait version.

## Rules against leakage

1. Features come from the observation day or before (`chart_day <= obs_date`, checked by the database).
2. `training_fields.phase` separates facts known before a launch from facts after it. A model about unreleased games may
   only read `pre_release` (`tracker.training.features`).
3. Splits follow time: oldest 60% train, 20% validation, newest 20% test, with a gap of one horizon
   (`tracker.training.split`). No random splits.
4. The same game appears in many weeks: count games, not rows.

## Minimum before training

Per label and horizon: 500 games, 100 yes, 100 no, and enough weeks for three separated periods: 20, 25, 40, 60, 80 weekly
observations for 7, 14, 30, 60, 90 days. `training_readiness` and Radar > Data show the state. These are planning
values, not guarantees. Meeting them allows a test, it does not promise a useful model.

Storage: about 0.3 MB per weekly observation plus up to 0.7 MB of outcomes a week, roughly 50 MB a year.
