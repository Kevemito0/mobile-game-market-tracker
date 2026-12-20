-- Mobile Game Market Tracker: initial schema (Phase 2)
--
-- Design rules (see DECISIONS.md and DATA_SOURCE_REPORT.md):
--   * Values a source does not provide stay NULL. Nothing is inferred.
--   * Estimated values (e.g. install buckets) are kept apart from actual
--     values and labelled; see app_snapshots.estimates.
--   * Every chart belongs to exactly one store and one market. Store-specific
--     China Android charts (TapTap, Xiaomi, 9Game) carry their own
--     market_scope and are never merged.
--   * Ratings are stored with their scale; scales differ between stores.
--   * History is append-only: each collection creates a new chart_snapshot.
--
-- Row Level Security is enabled on every table with no policies, so only the
-- service-role key (used by the collectors) can read or write. Read policies
-- for a future dashboard are added in a later migration.

begin;

-- ---------------------------------------------------------------------------
-- Reference data
-- ---------------------------------------------------------------------------

create table stores (
    store_id        text primary key,               -- e.g. 'apple_app_store'
    name            text not null,
    platform        text not null check (platform in ('ios', 'android')),
    rating_min      numeric(4, 2),                  -- store rating scale
    rating_max      numeric(4, 2),
    notes           text
);

create table sources (
    source_id       text primary key,               -- e.g. 'apple_itunes_rss_legacy'
    name            text not null,
    method          text not null check (method in ('official_feed', 'official_api', 'public_html', 'third_party_html')),
    enabled         boolean not null default true,  -- AppBrain stays false until its terms are confirmed (D3)
    notes           text
);

create table charts (
    chart_id        text primary key,               -- '<store>:<country>:<chart_type>'
    store_id        text not null references stores (store_id),
    country         char(2) not null check (country ~ '^[a-z]{2}$'),
    chart_type      text not null,                  -- top_free, top_paid, top_grossing, new_free, hot, ...
    chart_label     text,                           -- the store's own name, e.g. '热门榜'
    market_scope    text not null,                  -- e.g. 'national App Store storefront' / 'TapTap China only'
    source_id       text not null references sources (source_id),
    expected_depth  integer check (expected_depth > 0),
    rank_basis      text not null default 'source' check (rank_basis in ('source', 'display_order')),
    is_ranking      boolean not null default true,  -- false for release lists such as Apple new_* feeds
    active          boolean not null default true,
    unique (store_id, country, chart_type)
);

-- ---------------------------------------------------------------------------
-- Apps: one row per app per store (store IDs are not shared between stores)
-- ---------------------------------------------------------------------------

create table apps (
    app_id          bigint generated always as identity primary key,
    store_id        text not null references stores (store_id),
    store_app_id    text not null,                  -- Apple track id, Android package, TapTap id, 9Game slug
    first_seen_at   timestamptz not null default now(),
    last_seen_at    timestamptz not null default now(),
    unique (store_id, store_app_id)
);

-- ---------------------------------------------------------------------------
-- Collection runs and chart history
-- ---------------------------------------------------------------------------

create table collection_runs (
    run_id          bigint generated always as identity primary key,
    started_at      timestamptz not null default now(),
    finished_at     timestamptz,
    trigger         text not null default 'manual' check (trigger in ('schedule', 'manual', 'test')),
    code_version    text,                           -- git commit of the collector
    status          text not null default 'running' check (status in ('running', 'success', 'partial', 'failed')),
    stats           jsonb not null default '{}'::jsonb
);

create table chart_snapshots (
    snapshot_id     bigint generated always as identity primary key,
    run_id          bigint not null references collection_runs (run_id) on delete cascade,
    chart_id        text not null references charts (chart_id),
    collected_at    timestamptz not null,
    status          text not null check (status in ('ok', 'partial', 'failed')),
    http_status     integer,
    entry_count     integer not null default 0,
    source_updated  text,                           -- the feed's own 'updated' value, as given
    error           text
);

create index chart_snapshots_chart_time on chart_snapshots (chart_id, collected_at desc);

create table chart_entries (
    snapshot_id     bigint not null references chart_snapshots (snapshot_id) on delete cascade,
    rank            integer not null check (rank > 0),
    app_id          bigint not null references apps (app_id),
    name            text,                           -- name as shown in the chart at collection time
    primary key (snapshot_id, rank)
);

create index chart_entries_app on chart_entries (app_id);

-- ---------------------------------------------------------------------------
-- App metadata history (enrichment: Lookup API, detail pages, chart rows)
-- ---------------------------------------------------------------------------

create table app_snapshots (
    app_snapshot_id bigint generated always as identity primary key,
    app_id          bigint not null references apps (app_id),
    run_id          bigint references collection_runs (run_id) on delete cascade,
    source_id       text not null references sources (source_id),
    country         char(2) not null,
    collected_at    timestamptz not null,
    name            text,
    developer       text,
    genre           text,                           -- as given (localised, e.g. 'Spiele', '游戏')
    genre_id        text,                           -- store genre id when given (Apple 6014, Play GAME_PUZZLE)
    tags            text[],                         -- TapTap / 9Game tags
    release_date    date,                           -- only when the source gives a real release date
    release_date_raw text,                          -- the value exactly as given
    rating          numeric(5, 3),
    rating_scale_max numeric(4, 2),                 -- 5 or 10
    rating_count    bigint,                         -- number of ratings
    review_count    bigint,                         -- number of written reviews (Play only)
    price           numeric(12, 2),
    currency        char(3),
    store_url       text,
    estimates       jsonb not null default '{}'::jsonb,  -- ESTIMATED values only, e.g. {"installs": "100,000,000+"}
    raw             jsonb                           -- source-specific extras, for audit
);

create index app_snapshots_app_time on app_snapshots (app_id, collected_at desc);

-- ---------------------------------------------------------------------------
-- Convenience view: the latest successful snapshot of each chart
-- ---------------------------------------------------------------------------

create view latest_chart_entries
with (security_invoker = true) as
select c.chart_id, c.store_id, c.country, c.chart_type, c.market_scope,
       s.collected_at, e.rank, a.store_app_id, e.name
from charts c
join lateral (
    select cs.snapshot_id, cs.collected_at
    from chart_snapshots cs
    where cs.chart_id = c.chart_id and cs.status in ('ok', 'partial')
    order by cs.collected_at desc
    limit 1
) s on true
join chart_entries e on e.snapshot_id = s.snapshot_id
join apps a on a.app_id = e.app_id;

-- ---------------------------------------------------------------------------
-- Row Level Security: on everywhere, no policies yet (service role only)
-- ---------------------------------------------------------------------------

alter table stores          enable row level security;
alter table sources         enable row level security;
alter table charts          enable row level security;
alter table apps            enable row level security;
alter table collection_runs enable row level security;
alter table chart_snapshots enable row level security;
alter table chart_entries   enable row level security;
alter table app_snapshots   enable row level security;

commit;
