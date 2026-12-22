-- Phase 3: market analytics engine (see docs/ANALYTICS.md).
--
-- Core rule: a chart is "observed" on a UTC date only when it has a COMPLETE
-- snapshot that day (chart_snapshot_completeness.is_complete). When several
-- exist, the latest of the day is used. A day without one is "unobserved":
-- it is never read as "the game left the chart" and never counts as zero.
-- Day counts below are counts of OBSERVED days; gaps neither break nor extend
-- a streak.
--
-- Also in this migration:
--   * charts.max_rank: ranks above a fixed-depth chart's depth are rejected.
--   * genre_map: original store genres stay as given; a separate, explicit
--     mapping gives a normalized genre. Unmapped values stay unmapped.
--   * analytics_config: every threshold used by trend detection.
--   * analytics_trends: trend results, recomputed by refresh_analytics()
--     after each collection run.
--
-- Additive only: no existing table or row is changed except charts.max_rank.

begin;

-- ---------------------------------------------------------------------------
-- Rank range (mirrors tracker/config.py MAX_RANK)
-- ---------------------------------------------------------------------------

alter table charts add column max_rank integer check (max_rank > 0);

-- Only fixed-depth rankings. Release lists (Apple new releases) keep feed positions,
-- which can exceed the requested limit (seen: 110 with limit=100).
update charts set max_rank = case when not is_ranking then null else case source_id
    when 'apple_itunes_rss_legacy' then 100
    when 'taptap_html' then 10
    when '9game_html' then 20
    when 'appbrain_web' then 100
    else null                       -- xiaomi_html: list length varies
end end;

create or replace function ingest_chart_snapshot(payload jsonb) returns bigint
language plpgsql as $$
declare
    v_store   text;
    v_max     integer;
    v_snap    bigint;
    v_entries jsonb := coalesce(payload->'entries', '[]'::jsonb);
    v_at      timestamptz := (payload->>'collected_at')::timestamptz;
begin
    select store_id, max_rank into v_store, v_max from charts where chart_id = payload->>'chart_id';
    if v_store is null then
        raise exception 'unknown chart %', payload->>'chart_id';
    end if;
    if payload->>'status' <> 'failed' and jsonb_array_length(v_entries) = 0 then
        raise exception 'chart % has status % but no entries', payload->>'chart_id', payload->>'status';
    end if;
    if v_max is not null and exists (select 1 from jsonb_array_elements(v_entries) e
                                     where (e->>'rank')::int > v_max) then
        raise exception 'chart %: rank above the valid range 1-%', payload->>'chart_id', v_max;
    end if;

    perform _ensure_apps(v_store, array(select e->>'store_app_id' from jsonb_array_elements(v_entries) e), v_at);

    insert into chart_snapshots (run_id, chart_id, collected_at, status, http_status, entry_count,
                                 source_updated, error)
    values ((payload->>'run_id')::bigint, payload->>'chart_id', v_at, payload->>'status',
            (payload->>'http_status')::int, jsonb_array_length(v_entries),
            payload->>'source_updated', payload->>'error')
    returning snapshot_id into v_snap;

    insert into chart_entries (snapshot_id, rank, app_id, name)
    select v_snap, (e->>'rank')::int, a.app_id, e->>'name'
    from jsonb_array_elements(v_entries) e
    join apps a on a.store_id = v_store and a.store_app_id = e->>'store_app_id';

    if (select count(*) from chart_entries where snapshot_id = v_snap) <> jsonb_array_length(v_entries) then
        raise exception 'chart %: not every entry could be stored', payload->>'chart_id';
    end if;
    return v_snap;
end $$;

-- ---------------------------------------------------------------------------
-- Configuration: every threshold, documented in docs/ANALYTICS.md
-- ---------------------------------------------------------------------------

create table analytics_config (
    key         text primary key,
    value       numeric not null,
    description text not null
);

insert into analytics_config (key, value, description) values
  ('short_window_days',            7,    'Window for daily-scale trends (rising, declining, emerging), calendar days'),
  ('long_window_days',             30,   'Window for persistence trends (consistently popular, short-lived, persistent genres), calendar days'),
  ('min_coverage',                 0.7,  'Share of calendar days in a window that must be observed for any trend in that window'),
  ('reference_tolerance_days',     2,    'A 7/30-day comparison may use an observed day up to this many days earlier than exactly 7/30 days before'),
  ('rising_min_gain_fraction',     0.15, 'Rising: rank gain must be at least this share of the chart depth'),
  ('min_rank_move_abs',            2,    'Rising/declining: rank move must also be at least this many positions'),
  ('rising_min_presence',          0.7,  'Rising/declining: game must be on the chart on at least this share of observed days in the window'),
  ('declining_min_loss_fraction',  0.15, 'Declining: rank loss must be at least this share of the chart depth'),
  ('emerging_min_days',            3,    'Emerging: observed on the chart on at least this many days since its first observation'),
  ('emerging_min_presence',        0.6,  'Emerging: on the chart on at least this share of observed days since first observation'),
  ('emerging_min_prior_days',      7,    'Emerging/short-lived: the chart must have been observed on at least this many days before the game first appeared (otherwise it may simply predate tracking)'),
  ('consistent_min_presence',      0.9,  'Consistently popular: on the chart on at least this share of observed days in the long window'),
  ('consistent_max_avg_rank_fraction', 0.25, 'Consistently popular: average rank within the top this share of the chart depth'),
  ('short_lived_max_days',         7,    'Short-lived: on the chart on at most this many observed days in total'),
  ('short_lived_min_absent_days',  3,    'Short-lived: absent on at least this many consecutive observed days since it was last seen'),
  ('multi_country_min_countries',  2,    'Multi-country: rising or emerging in at least this many countries of the same store and chart type'),
  ('recent_release_days',          30,   'A newly observed game counts as a recent release when the store release date is at most this many days before its first observation'),
  ('genre_min_share_gain',         0.05, 'Emerging genre: share of chart rows must grow by at least this much (0.05 = 5 percentage points) over the short window'),
  ('genre_min_count_gain',         2,    'Emerging genre: and by at least this many games'),
  ('genre_persistent_min_share',   0.1,  'Persistent genre: at least this share of chart rows'),
  ('genre_persistent_min_presence',0.9,  'Persistent genre: on at least this share of observed days in the long window');

create function analytics_cfg(p_key text) returns numeric
language sql stable as $$ select value from analytics_config where key = p_key $$;

-- ---------------------------------------------------------------------------
-- Genre mapping (original store values -> normalized genre)
-- ---------------------------------------------------------------------------
-- Apple: by genre id (language independent, from Lookup genreIds; ids and the
-- localised names were paired from live Lookup responses for all 7 storefronts).
-- Older Apple rows without genre ids are matched by localised label per country,
-- only where the label is unambiguous among game genres.
-- China stores: the store's own category strings, mapped only where the meaning
-- is clear. Everything else stays unmapped (normalized_genre is NULL).

create table genre_map (
    store_id         text not null references stores (store_id),
    country          char(2),                       -- null = any storefront
    source_value     text not null,                 -- 'id:7001' (Apple id) or the label as given
    normalized_genre text not null,
    basis            text not null check (basis in ('store_genre_id', 'store_label', 'store_label_broad')),
    note             text,
    unique nulls not distinct (store_id, country, source_value)
);

insert into genre_map (store_id, country, source_value, normalized_genre, basis) values
  ('apple_app_store', null, 'id:7001', 'Action',       'store_genre_id'),
  ('apple_app_store', null, 'id:7002', 'Adventure',    'store_genre_id'),
  ('apple_app_store', null, 'id:7003', 'Casual',       'store_genre_id'),
  ('apple_app_store', null, 'id:7004', 'Board',        'store_genre_id'),
  ('apple_app_store', null, 'id:7005', 'Card',         'store_genre_id'),
  ('apple_app_store', null, 'id:7006', 'Casino',       'store_genre_id'),
  ('apple_app_store', null, 'id:7009', 'Family',       'store_genre_id'),
  ('apple_app_store', null, 'id:7011', 'Music',        'store_genre_id'),
  ('apple_app_store', null, 'id:7012', 'Puzzle',       'store_genre_id'),
  ('apple_app_store', null, 'id:7013', 'Racing',       'store_genre_id'),
  ('apple_app_store', null, 'id:7014', 'Role Playing', 'store_genre_id'),
  ('apple_app_store', null, 'id:7015', 'Simulation',   'store_genre_id'),
  ('apple_app_store', null, 'id:7016', 'Sports',       'store_genre_id'),
  ('apple_app_store', null, 'id:7017', 'Strategy',     'store_genre_id'),
  ('apple_app_store', null, 'id:7018', 'Trivia',       'store_genre_id'),
  ('apple_app_store', null, 'id:7019', 'Word',         'store_genre_id');

-- Apple localised labels (from the same live Lookup pairs). 'Music' and 'Sport(s)'
-- labels are left out: they are also used by Apple's non-game Music and Sports
-- app categories, so a label alone is ambiguous.
insert into genre_map (store_id, country, source_value, normalized_genre, basis)
select 'apple_app_store', c, l, g, 'store_label' from (values
  ('us', 'Action', 'Action'), ('us', 'Adventure', 'Adventure'), ('us', 'Casual', 'Casual'),
  ('us', 'Board', 'Board'), ('us', 'Card', 'Card'), ('us', 'Casino', 'Casino'), ('us', 'Family', 'Family'),
  ('us', 'Puzzle', 'Puzzle'), ('us', 'Racing', 'Racing'), ('us', 'Roleplaying', 'Role Playing'),
  ('us', 'Simulation', 'Simulation'), ('us', 'Strategy', 'Strategy'), ('us', 'Word', 'Word'),
  ('us', 'Trivia', 'Trivia'),
  ('gb', 'Action', 'Action'), ('gb', 'Adventure', 'Adventure'), ('gb', 'Casual', 'Casual'),
  ('gb', 'Board', 'Board'), ('gb', 'Card', 'Card'), ('gb', 'Casino', 'Casino'), ('gb', 'Family', 'Family'),
  ('gb', 'Puzzle', 'Puzzle'), ('gb', 'Racing', 'Racing'), ('gb', 'Role Playing', 'Role Playing'),
  ('gb', 'Roleplaying', 'Role Playing'), ('gb', 'Simulation', 'Simulation'), ('gb', 'Strategy', 'Strategy'),
  ('gb', 'Word', 'Word'), ('gb', 'Trivia', 'Trivia'),
  ('de', 'Action', 'Action'), ('de', 'Abenteuer', 'Adventure'), ('de', 'Gelegenheits' || chr(173) || 'spiele', 'Casual'),
  ('de', 'Gelegenheitsspiele', 'Casual'), ('de', 'Brettspiele', 'Board'), ('de', 'Karten', 'Card'),
  ('de', 'Casino', 'Casino'), ('de', 'Familie', 'Family'), ('de', 'Puzzle', 'Puzzle'),
  ('de', 'Rennsport', 'Racing'), ('de', 'Rollenspiel', 'Role Playing'), ('de', 'Simulation', 'Simulation'),
  ('de', 'Strategie', 'Strategy'), ('de', 'Quiz- und Denkspiele', 'Trivia'), ('de', 'Wortspiele', 'Word'),
  ('cn', '动作', 'Action'), ('cn', '冒险', 'Adventure'), ('cn', '休闲', 'Casual'), ('cn', '桌面', 'Board'),
  ('cn', '卡牌', 'Card'), ('cn', '娱乐场', 'Casino'), ('cn', '家庭聚会', 'Family'), ('cn', '益智解谜', 'Puzzle'),
  ('cn', '竞速', 'Racing'), ('cn', '角色扮演', 'Role Playing'), ('cn', '模拟', 'Simulation'),
  ('cn', '策略', 'Strategy'), ('cn', '字谜', 'Word')
) as t (c, l, g);

-- TapTap (applicationSubCategory) and Xiaomi (list category): clear meanings only.
-- Values such as 买断制 (buy-to-play), 二次元 (anime style), 开放世界 (open world)
-- describe business model or style, not genre, and stay unmapped.
insert into genre_map (store_id, country, source_value, normalized_genre, basis, note) values
  ('taptap_cn', 'cn', '角色扮演', 'Role Playing', 'store_label', null),
  ('taptap_cn', 'cn', 'MMORPG',   'Role Playing', 'store_label', null),
  ('taptap_cn', 'cn', 'ARPG',     'Role Playing', 'store_label', null),
  ('taptap_cn', 'cn', '动作',     'Action',       'store_label', null),
  ('taptap_cn', 'cn', '射击',     'Action',       'store_label_broad', 'shooter; no shooter genre in the normalized list'),
  ('taptap_cn', 'cn', '冒险',     'Adventure',    'store_label', null),
  ('taptap_cn', 'cn', '模拟',     'Simulation',   'store_label', null),
  ('taptap_cn', 'cn', '模拟经营', 'Simulation',   'store_label', null),
  ('taptap_cn', 'cn', '策略',     'Strategy',     'store_label', null),
  ('taptap_cn', 'cn', 'SLG',      'Strategy',     'store_label', null),
  ('taptap_cn', 'cn', '塔防',     'Strategy',     'store_label_broad', 'tower defense'),
  ('taptap_cn', 'cn', '卡牌',     'Card',         'store_label', null),
  ('taptap_cn', 'cn', '休闲',     'Casual',       'store_label', null),
  ('taptap_cn', 'cn', '音游',     'Music',        'store_label', null),
  ('taptap_cn', 'cn', '音乐',     'Music',        'store_label', null),
  ('xiaomi_cn', 'cn', '休闲创意', 'Casual',       'store_label', null),
  ('xiaomi_cn', 'cn', '棋牌桌游', 'Board',        'store_label_broad', 'chess, card and board games'),
  ('xiaomi_cn', 'cn', '网游RPG',  'Role Playing', 'store_label', null),
  ('xiaomi_cn', 'cn', '动作枪战', 'Action',       'store_label', null),
  ('xiaomi_cn', 'cn', '格斗快打', 'Action',       'store_label', null),
  ('xiaomi_cn', 'cn', '模拟经营', 'Simulation',   'store_label', null),
  ('xiaomi_cn', 'cn', '战争策略', 'Strategy',     'store_label', null),
  ('xiaomi_cn', 'cn', '塔防迷宫', 'Strategy',     'store_label_broad', 'tower defense and maze'),
  ('xiaomi_cn', 'cn', '跑酷闯关', 'Action',       'store_label_broad', 'runner and level-based');

-- ---------------------------------------------------------------------------
-- Building blocks
-- ---------------------------------------------------------------------------

-- One row per chart and observed UTC day: the latest complete snapshot of that day.
create view analytics_chart_days with (security_invoker = true) as
select d.*,
       row_number() over w as day_index,
       lag(d.obs_date) over w as prev_obs_date
from (
    select distinct on (v.chart_id, (v.collected_at at time zone 'UTC')::date)
           v.chart_id, (v.collected_at at time zone 'UTC')::date as obs_date, v.snapshot_id, v.collected_at,
           v.entry_count
    from chart_snapshot_completeness v
    where v.is_complete
    order by v.chart_id, (v.collected_at at time zone 'UTC')::date, v.collected_at desc
) d
window w as (partition by d.chart_id order by d.obs_date);

-- Chart depth used for relative thresholds: the fixed maximum rank, else the expected depth.
create view analytics_chart_info with (security_invoker = true) as
select c.chart_id, c.store_id, c.country, c.chart_type, c.chart_label, c.market_scope, c.source_id,
       c.is_ranking, c.active, c.rank_basis, coalesce(c.max_rank, c.expected_depth) as depth,
       s.platform, st.method as source_method
from charts c
join stores s on s.store_id = c.store_id
join sources st on st.source_id = c.source_id;

-- One row per game per observed chart day.
create view analytics_game_days with (security_invoker = true) as
select d.chart_id, d.obs_date, d.day_index, d.collected_at, e.app_id, e.rank, e.name
from analytics_chart_days d
join chart_entries e on e.snapshot_id = d.snapshot_id;

-- Latest metadata per app, storefront and source.
create view analytics_app_latest with (security_invoker = true) as
select distinct on (s.app_id, s.source_id, s.country)
       s.app_id, a.store_id, a.store_app_id, s.source_id, s.country, s.collected_at, s.name, s.developer,
       s.genre, s.genre_id, s.tags, s.release_date, s.rating, s.rating_scale_max, s.rating_count,
       s.review_count, s.price, s.currency, s.store_url, s.estimates, s.raw
from app_snapshots s
join apps a on a.app_id = s.app_id
order by s.app_id, s.source_id, s.country, s.collected_at desc;

-- One profile per app and storefront: values from the richest source first
-- (Apple Lookup over the RSS feed; TapTap detail page over the list card).
-- A field stays NULL when no source gave it.
create view analytics_app_profile with (security_invoker = true) as
select app_id, store_id, store_app_id, country,
       (array_agg(name order by pri) filter (where name is not null))[1] as name,
       (array_agg(developer order by pri) filter (where developer is not null))[1] as developer,
       (array_agg(release_date order by pri) filter (where release_date is not null))[1] as release_date,
       (array_agg(rating order by pri) filter (where rating is not null))[1] as rating,
       (array_agg(rating_scale_max order by pri) filter (where rating is not null))[1] as rating_scale_max,
       (array_agg(rating_count order by pri) filter (where rating_count is not null))[1] as rating_count,
       (array_agg(price order by pri) filter (where price is not null))[1] as price,
       (array_agg(currency order by pri) filter (where currency is not null))[1] as currency,
       (array_agg(store_url order by pri) filter (where store_url is not null))[1] as store_url,
       (array_agg(source_id order by pri))[1] as primary_source,
       max(collected_at) as last_updated
from (
    select l.*, case l.source_id when 'apple_lookup' then 1 when 'apple_itunes_rss_legacy' then 2
                                 when 'google_play_details' then 1 else 3 end
                + case when l.developer is null then 1 else 0 end as pri
    from analytics_app_latest l
) x
group by app_id, store_id, store_app_id, country;

-- Original and normalized genre per app and storefront.
create view analytics_app_genre with (security_invoker = true) as
with apple_ids as (            -- first game sub-genre id (70xx) with its localised label
    select distinct on (l.app_id, l.country) l.app_id, l.country, gid, t.label
    from analytics_app_latest l
    cross join lateral jsonb_array_elements_text(l.raw->'genre_ids') with ordinality as g(gid, n)
    left join lateral (select l.tags[g.n::int] as label) t on true
    where l.source_id = 'apple_lookup' and gid like '70%'
    order by l.app_id, l.country, g.n
),
apple_labels as (              -- older rows without ids: first tag with an unambiguous label
    select distinct on (l.app_id, l.country) l.app_id, l.country, tg.label, m.normalized_genre
    from analytics_app_latest l
    cross join lateral unnest(l.tags) with ordinality as tg(label, n)
    join genre_map m on m.store_id = 'apple_app_store' and m.country = l.country and m.source_value = tg.label
    where l.source_id = 'apple_lookup' and not (l.raw ? 'genre_ids')
    order by l.app_id, l.country, tg.n
),
cn as (                        -- China stores: the store's own category, else the first tag
    select distinct on (l.app_id) l.app_id, l.country, coalesce(l.genre, l.tags[1]) as label,
           case when l.genre is not null then 'store_category' else 'first_store_tag' end as label_kind
    from analytics_app_latest l
    where l.store_id in ('taptap_cn', 'xiaomi_cn', '9game_cn') and coalesce(l.genre, l.tags[1]) is not null
    order by l.app_id, (l.genre is null), l.collected_at desc
)
select p.app_id, p.store_id, p.country,
       coalesce(ai.label, al.label, cn.label) as original_genre,
       case when ai.app_id is not null then 'apple_genre_id'
            when al.app_id is not null then 'apple_label'
            when cn.app_id is not null then cn.label_kind end as original_basis,
       coalesce(mi.normalized_genre, al.normalized_genre, mc.normalized_genre) as normalized_genre,
       coalesce(mi.basis, case when al.app_id is not null then 'store_label' end, mc.basis) as mapping_basis
from analytics_app_profile p
left join apple_ids ai on ai.app_id = p.app_id and ai.country = p.country
left join genre_map mi on mi.store_id = 'apple_app_store' and mi.country is null and mi.source_value = 'id:' || ai.gid
left join apple_labels al on al.app_id = p.app_id and al.country = p.country and ai.app_id is null
left join cn on cn.app_id = p.app_id and p.store_id in ('taptap_cn', 'xiaomi_cn', '9game_cn')
left join genre_map mc on mc.store_id = p.store_id and mc.country = p.country and mc.source_value = cn.label;

-- ---------------------------------------------------------------------------
-- Game analytics
-- ---------------------------------------------------------------------------

-- Per game and chart, as of the chart's latest observed day.
-- Rank changes are "positions gained": positive = moved up (smaller rank number).
-- Written with window functions (no per-row subqueries): see tools/perf_analytics.py.
create view analytics_game_chart_stats with (security_invoker = true) as
with chart_last as (
    select chart_id, max(obs_date) as last_date, max(day_index) as last_index, count(*) as chart_days,
           min(obs_date) as chart_first_date
    from analytics_chart_days group by chart_id
),
ref as (                        -- reference days for 1/7/30-day comparisons (observed days only)
    select cl.chart_id,
           max(d.obs_date) filter (where d.obs_date < cl.last_date) as ref_1d,
           max(d.obs_date) filter (where d.obs_date <= cl.last_date - 7
               and d.obs_date >= cl.last_date - 7 - analytics_cfg('reference_tolerance_days')::int) as ref_7d,
           max(d.obs_date) filter (where d.obs_date <= cl.last_date - 30
               and d.obs_date >= cl.last_date - 30 - analytics_cfg('reference_tolerance_days')::int) as ref_30d
    from chart_last cl join analytics_chart_days d on d.chart_id = cl.chart_id
    group by cl.chart_id
),
g as (                          -- island = run of consecutive observed chart days
    select gd.chart_id, gd.app_id, gd.obs_date, gd.day_index, gd.rank,
           gd.day_index - row_number() over (partition by gd.chart_id, gd.app_id order by gd.day_index) as island
    from analytics_game_days gd
),
agg as (
    select g.chart_id, g.app_id,
           min(g.obs_date) as first_observed, max(g.obs_date) as last_observed, min(g.day_index) as first_index,
           count(*) as days_on_chart, min(g.rank) as best_rank,
           round(avg(g.rank), 2) as avg_rank, round(stddev_samp(g.rank), 2) as rank_stddev
    from g group by g.chart_id, g.app_id
),
best as (
    select distinct on (g.chart_id, g.app_id) g.chart_id, g.app_id, g.obs_date as best_rank_date
    from g order by g.chart_id, g.app_id, g.rank, g.obs_date
),
streak as (
    select g.chart_id, g.app_id, count(*) as days, max(g.day_index) as end_index
    from g group by g.chart_id, g.app_id, g.island
),
pick as (                       -- ranks on the latest and reference days, one pass
    select g.chart_id, g.app_id,
           max(g.rank) filter (where g.obs_date = cl.last_date) as cur_rank,
           max(g.rank) filter (where g.obs_date = r.ref_1d) as r1,
           max(g.rank) filter (where g.obs_date = r.ref_7d) as r7,
           max(g.rank) filter (where g.obs_date = r.ref_30d) as r30
    from g join chart_last cl on cl.chart_id = g.chart_id join ref r on r.chart_id = g.chart_id
    where g.obs_date in (cl.last_date, r.ref_1d, r.ref_7d, r.ref_30d)
    group by g.chart_id, g.app_id
)
select a.chart_id, a.app_id, ci.store_id, ci.country, ci.chart_type, ci.depth,
       a.first_observed, a.last_observed, cl.last_date as chart_last_date, cl.chart_days,
       a.days_on_chart,
       cl.last_index - a.first_index + 1 as chart_days_since_first,
       a.best_rank, b.best_rank_date,
       a.avg_rank, a.rank_stddev as volatility,
       p.cur_rank as current_rank,
       (p.cur_rank is not null) as on_chart_now,
       st.days as consecutive_days,
       r.ref_1d, p.r1 as rank_1d_ago, p.r1 - p.cur_rank as change_1d,
       r.ref_7d, p.r7 as rank_7d_ago, p.r7 - p.cur_rank as change_7d,
       r.ref_30d, p.r30 as rank_30d_ago, p.r30 - p.cur_rank as change_30d,
       (a.first_observed = cl.chart_first_date) as observed_since_tracking_start
from agg a
join chart_last cl on cl.chart_id = a.chart_id
join analytics_chart_info ci on ci.chart_id = a.chart_id
join ref r on r.chart_id = a.chart_id
join best b on b.chart_id = a.chart_id and b.app_id = a.app_id
left join pick p on p.chart_id = a.chart_id and p.app_id = a.app_id
left join streak st on st.chart_id = a.chart_id and st.app_id = a.app_id and st.end_index = cl.last_index;

-- Chart membership events between two consecutive OBSERVED days of a chart.
--   new_entry: first time this game is observed on this chart (NOT necessarily a new release)
--   returning: on the chart again after being absent on at least one observed day
--   left:      on the previous observed day, absent on this one
-- The chart's first observed day is the baseline and produces no events.
create view analytics_chart_events with (security_invoker = true) as
with pairs as (
    select d.chart_id, d.obs_date, d.prev_obs_date, d.snapshot_id,
           p.snapshot_id as prev_snapshot_id
    from analytics_chart_days d
    join analytics_chart_days p on p.chart_id = d.chart_id and p.obs_date = d.prev_obs_date
),
cur as (select pr.*, e.app_id, e.rank from pairs pr join chart_entries e on e.snapshot_id = pr.snapshot_id),
prev as (select pr.*, e.app_id, e.rank from pairs pr join chart_entries e on e.snapshot_id = pr.prev_snapshot_id),
first_seen as (select chart_id, app_id, min(obs_date) as first_date from analytics_game_days group by 1, 2)
select c.chart_id, c.obs_date, c.prev_obs_date, (c.obs_date - c.prev_obs_date) as days_since_prev_observation,
       c.app_id,
       case when fs.first_date = c.obs_date then 'new_entry' else 'returning' end as event,
       c.rank, null::int as prev_rank
from cur c
join first_seen fs on fs.chart_id = c.chart_id and fs.app_id = c.app_id
where not exists (select 1 from prev p where p.chart_id = c.chart_id and p.obs_date = c.obs_date
                    and p.app_id = c.app_id)
union all
select p.chart_id, p.obs_date, p.prev_obs_date, (p.obs_date - p.prev_obs_date), p.app_id, 'left', null, p.rank
from prev p
where not exists (select 1 from cur c where c.chart_id = p.chart_id and c.obs_date = p.obs_date
                    and c.app_id = p.app_id);

-- New entries with the "newly observed" vs "recently released" distinction.
create view analytics_new_entries with (security_invoker = true) as
select e.chart_id, ci.store_id, ci.country, ci.chart_type, e.obs_date as first_observed, e.app_id, e.rank,
       pr.name, pr.developer, pr.release_date,
       case when pr.release_date is null then 'unknown_release_date'
            when e.obs_date - pr.release_date <= analytics_cfg('recent_release_days') then 'recent_release'
            else 'older_game_newly_observed' end as release_status
from analytics_chart_events e
join analytics_chart_info ci on ci.chart_id = e.chart_id
left join analytics_app_profile pr on pr.app_id = e.app_id and pr.country = ci.country
where e.event = 'new_entry';

-- Rating and rating-count changes, per app, source and storefront (never across sources:
-- scales and counting rules differ). Positive = more ratings / higher rating.
create view analytics_rating_changes with (security_invoker = true) as
with m as (
    select am.*, (am.collected_at at time zone 'UTC')::date as obs_date from app_metrics am
),
latest as (
    select distinct on (app_id, source_id, country) * from m order by app_id, source_id, country, collected_at desc
)
select l.app_id, l.source_id, l.country, l.obs_date as latest_date, l.rating, l.rating_scale_max, l.rating_count,
       r7.obs_date as ref_7d, l.rating - r7.rating as rating_change_7d, l.rating_count - r7.rating_count as rating_count_change_7d,
       r30.obs_date as ref_30d, l.rating - r30.rating as rating_change_30d, l.rating_count - r30.rating_count as rating_count_change_30d
from latest l
left join lateral (select * from m where m.app_id = l.app_id and m.source_id = l.source_id and m.country = l.country
                     and m.obs_date <= l.obs_date - 7
                     and m.obs_date >= l.obs_date - 7 - analytics_cfg('reference_tolerance_days')::int
                   order by m.collected_at desc limit 1) r7 on true
left join lateral (select * from m where m.app_id = l.app_id and m.source_id = l.source_id and m.country = l.country
                     and m.obs_date <= l.obs_date - 30
                     and m.obs_date >= l.obs_date - 30 - analytics_cfg('reference_tolerance_days')::int
                   order by m.collected_at desc limit 1) r30 on true;

-- History available per chart, to tell "no trend" from "not enough data yet".
create view analytics_history_coverage with (security_invoker = true) as
select ci.chart_id, ci.store_id, ci.country, ci.chart_type, ci.is_ranking, ci.active,
       count(d.obs_date) as observed_days, min(d.obs_date) as first_observed, max(d.obs_date) as last_observed,
       case when max(d.obs_date) is null then 0 else max(d.obs_date) - min(d.obs_date) + 1 end as calendar_days,
       count(d.obs_date) >= ceil(analytics_cfg('short_window_days') * analytics_cfg('min_coverage'))
         and (max(d.obs_date) - min(d.obs_date) + 1) >= analytics_cfg('short_window_days') as short_window_ready,
       count(d.obs_date) >= ceil(analytics_cfg('long_window_days') * analytics_cfg('min_coverage'))
         and (max(d.obs_date) - min(d.obs_date) + 1) >= analytics_cfg('long_window_days') as long_window_ready
from analytics_chart_info ci
left join analytics_chart_days d on d.chart_id = ci.chart_id
group by ci.chart_id, ci.store_id, ci.country, ci.chart_type, ci.is_ranking, ci.active;

-- ---------------------------------------------------------------------------
-- Genre analytics
-- ---------------------------------------------------------------------------

-- Genre mix of every observed chart day. Games without genre metadata are
-- counted as 'No genre data', mapped-less store values as 'Unmapped': never guessed.
-- Uses each game's latest known genre (genres rarely change).
create view analytics_genre_daily with (security_invoker = true) as
with rows as (
    select g.chart_id, g.obs_date, g.app_id, ci.country,
           case when ag.original_genre is null then 'No genre data'
                when ag.normalized_genre is null then 'Unmapped'
                else ag.normalized_genre end as genre
    from analytics_game_days g
    join analytics_chart_info ci on ci.chart_id = g.chart_id
    left join analytics_app_genre ag on ag.app_id = g.app_id and ag.country = ci.country
)
select r.chart_id, ci.store_id, ci.country, ci.chart_type, r.obs_date, r.genre,
       count(*) as games, round(count(*)::numeric / sum(count(*)) over (partition by r.chart_id, r.obs_date), 4) as share
from rows r join analytics_chart_info ci on ci.chart_id = r.chart_id
group by r.chart_id, ci.store_id, ci.country, ci.chart_type, r.obs_date, r.genre;

-- Latest genre mix per chart with 7/30-day change (same reference-day rules as games).
-- Computed only for the three days it needs.
create view analytics_genre_latest with (security_invoker = true) as
with ref as (
    select d.chart_id, max(d.obs_date) as last_date
    from analytics_chart_days d group by d.chart_id
),
ref2 as (
    select r.chart_id, r.last_date,
           max(d.obs_date) filter (where d.obs_date <= r.last_date - 7
               and d.obs_date >= r.last_date - 7 - analytics_cfg('reference_tolerance_days')::int) as ref_7d,
           max(d.obs_date) filter (where d.obs_date <= r.last_date - 30
               and d.obs_date >= r.last_date - 30 - analytics_cfg('reference_tolerance_days')::int) as ref_30d
    from ref r join analytics_chart_days d on d.chart_id = r.chart_id group by r.chart_id, r.last_date
),
wanted as (
    select r.chart_id, d.obs_date, d.snapshot_id
    from ref2 r join analytics_chart_days d on d.chart_id = r.chart_id
     and d.obs_date in (r.last_date, r.ref_7d, r.ref_30d)
),
rows as (
    select w.chart_id, w.obs_date,
           case when ag.original_genre is null then 'No genre data'
                when ag.normalized_genre is null then 'Unmapped'
                else ag.normalized_genre end as genre
    from wanted w
    join chart_entries e on e.snapshot_id = w.snapshot_id
    join charts c on c.chart_id = w.chart_id
    left join analytics_app_genre ag on ag.app_id = e.app_id and ag.country = c.country
),
mix as (
    select r.chart_id, r.obs_date, r.genre, count(*) as games,
           round(count(*)::numeric / sum(count(*)) over (partition by r.chart_id, r.obs_date), 4) as share
    from rows r group by r.chart_id, r.obs_date, r.genre
)
select g.chart_id, ci.store_id, ci.country, ci.chart_type, g.obs_date, g.genre, g.games, g.share,
       r.ref_7d, g7.share as share_7d_ago, g.share - coalesce(g7.share, case when r.ref_7d is not null then 0 end) as share_change_7d,
       r.ref_30d, g30.share as share_30d_ago, g.share - coalesce(g30.share, case when r.ref_30d is not null then 0 end) as share_change_30d
from mix g
join ref2 r on r.chart_id = g.chart_id and r.last_date = g.obs_date
join analytics_chart_info ci on ci.chart_id = g.chart_id
left join mix g7 on g7.chart_id = g.chart_id and g7.obs_date = r.ref_7d and g7.genre = g.genre
left join mix g30 on g30.chart_id = g.chart_id and g30.obs_date = r.ref_30d and g30.genre = g.genre;

-- ---------------------------------------------------------------------------
-- Trend detection
-- ---------------------------------------------------------------------------

create table analytics_trends (
    trend_type      text not null check (trend_type in ('rising', 'declining', 'emerging', 'consistently_popular',
                                                        'short_lived', 'multi_country_rising',
                                                        'emerging_genre', 'persistent_genre')),
    entity_type     text not null check (entity_type in ('game', 'genre')),
    chart_id        text references charts (chart_id),     -- null for multi-country results
    store_id        text not null,
    country         text,                                  -- null for multi-country results
    chart_type      text not null,
    app_id          bigint references apps (app_id),
    genre           text,
    score           numeric not null,                      -- ordering within a trend type; formula in docs/ANALYTICS.md
    period_start    date not null,
    period_end      date not null,
    observed_days   integer not null,                      -- observed chart days in the period
    calendar_days   integer not null,
    coverage        numeric not null,                      -- observed_days / calendar_days
    explanation     text not null,
    evidence        jsonb not null,
    computed_at     timestamptz not null default now()
);

create index analytics_trends_type on analytics_trends (trend_type, score desc);
alter table analytics_trends enable row level security;
alter table analytics_config enable row level security;
alter table genre_map enable row level security;

-- Per game and chart: what happened in the window that ends at p_as_of.
-- Day counts use day_index (observed chart days), so no per-row subqueries.
create function analytics_game_window(p_as_of date, p_days int)
returns table (chart_id text, app_id bigint, store_id text, country text, chart_type text, depth int,
               win_start date, win_end date, chart_obs_days bigint, first_day date, last_day date,
               app_days bigint, start_rank int, end_rank int, best_rank int, avg_rank numeric,
               app_first_ever date, app_last_seen date, chart_days_before_entry bigint,
               app_days_since_entry bigint, chart_days_since_entry bigint, absent_streak bigint,
               chart_first_ever date)
language sql stable as $$
    with cd as (
        select d.chart_id, d.obs_date, d.day_index from analytics_chart_days d where d.obs_date <= p_as_of
    ),
    cw as (                     -- the chart inside the window, and its whole history up to p_as_of
        select cd.chart_id,
               count(*) filter (where cd.obs_date > p_as_of - p_days) as n,
               min(cd.obs_date) filter (where cd.obs_date > p_as_of - p_days) as first_day,
               max(cd.obs_date) as last_day, max(cd.day_index) as last_index, min(cd.obs_date) as chart_first
        from cd group by cd.chart_id
    ),
    gd as (
        select g.chart_id, g.app_id, g.obs_date, g.day_index, g.rank
        from analytics_game_days g where g.obs_date <= p_as_of
    ),
    ga as (
        select gd.chart_id, gd.app_id,
               count(*) filter (where gd.obs_date > p_as_of - p_days) as n_win,
               min(gd.rank) filter (where gd.obs_date > p_as_of - p_days) as best,
               round(avg(gd.rank) filter (where gd.obs_date > p_as_of - p_days), 2) as avg_rank,
               min(gd.obs_date) as first_ever, max(gd.obs_date) as last_seen,
               min(gd.day_index) as first_index, max(gd.day_index) as last_seen_index,
               count(*) as n_ever
        from gd group by gd.chart_id, gd.app_id
    )
    select ga.chart_id, ga.app_id, ci.store_id, ci.country::text, ci.chart_type, ci.depth,
           p_as_of - p_days + 1, p_as_of, cw.n, cw.first_day, cw.last_day,
           ga.n_win, s.rank, e.rank, ga.best, ga.avg_rank,
           ga.first_ever, ga.last_seen,
           ga.first_index - 1,
           ga.n_ever,
           cw.last_index - ga.first_index + 1,
           cw.last_index - ga.last_seen_index,
           cw.chart_first
    from ga
    join cw on cw.chart_id = ga.chart_id
    join analytics_chart_info ci on ci.chart_id = ga.chart_id
    left join gd s on s.chart_id = ga.chart_id and s.app_id = ga.app_id and s.obs_date = cw.first_day
    left join gd e on e.chart_id = ga.chart_id and e.app_id = ga.app_id and e.obs_date = cw.last_day
    where ci.is_ranking and ga.n_win > 0
$$;

-- Rising, declining and emerging games in the short window ending at p_as_of.
-- Nothing is produced for a chart whose window is not covered well enough.
create function analytics_trends_games_short(p_as_of date)
returns setof analytics_trends
language plpgsql stable as $$
declare
    v_w int := analytics_cfg('short_window_days');
    v_l int := analytics_cfg('long_window_days');
    v_cov numeric := analytics_cfg('min_coverage');
    v_tol int := analytics_cfg('reference_tolerance_days');
    v_mv int := analytics_cfg('min_rank_move_abs');
begin
    -- rising / declining (short window)
    return query
    with g as (
        select * from analytics_game_window(p_as_of, v_w) x
        where x.chart_obs_days >= ceil(v_w * v_cov) and x.chart_first_ever <= x.win_start
    )
    select 'rising', 'game', g.chart_id, g.store_id, g.country, g.chart_type, g.app_id, null::text,
           round((g.start_rank - g.end_rank)::numeric / g.depth, 4), g.first_day, g.last_day,
           g.chart_obs_days::int, v_w, round(g.chart_obs_days::numeric / v_w, 3),
           format('Up %s positions (from #%s on %s to #%s on %s) and on the chart on %s of %s observed days.',
                  g.start_rank - g.end_rank, g.start_rank, g.first_day, g.end_rank, g.last_day, g.app_days, g.chart_obs_days),
           jsonb_build_object('start_rank', g.start_rank, 'end_rank', g.end_rank, 'positions_gained', g.start_rank - g.end_rank,
                              'depth', g.depth, 'days_on_chart', g.app_days, 'presence', round(g.app_days::numeric / g.chart_obs_days, 3),
                              'threshold_positions', greatest(v_mv, ceil(analytics_cfg('rising_min_gain_fraction') * g.depth))),
           now()
    from g
    where g.start_rank is not null and g.end_rank is not null
      and g.start_rank - g.end_rank >= greatest(v_mv, ceil(analytics_cfg('rising_min_gain_fraction') * g.depth))
      and g.app_days::numeric / g.chart_obs_days >= analytics_cfg('rising_min_presence');

    return query
    with g as (
        select * from analytics_game_window(p_as_of, v_w) x
        where x.chart_obs_days >= ceil(v_w * v_cov) and x.chart_first_ever <= x.win_start
    )
    select 'declining', 'game', g.chart_id, g.store_id, g.country, g.chart_type, g.app_id, null::text,
           round(coalesce(g.end_rank, g.depth + 1) - g.start_rank, 4) / g.depth, g.first_day, g.last_day,
           g.chart_obs_days::int, v_w, round(g.chart_obs_days::numeric / v_w, 3),
           case when g.end_rank is null
                then format('Left the chart: #%s on %s, absent on %s (the last observed day); on the chart on %s of %s observed days.',
                            g.start_rank, g.first_day, g.last_day, g.app_days, g.chart_obs_days)
                else format('Down %s positions (from #%s on %s to #%s on %s) and on the chart on %s of %s observed days.',
                            g.end_rank - g.start_rank, g.start_rank, g.first_day, g.end_rank, g.last_day, g.app_days, g.chart_obs_days) end,
           jsonb_build_object('start_rank', g.start_rank, 'end_rank', g.end_rank, 'left_chart', g.end_rank is null,
                              'depth', g.depth, 'days_on_chart', g.app_days, 'presence', round(g.app_days::numeric / g.chart_obs_days, 3),
                              'threshold_positions', greatest(v_mv, ceil(analytics_cfg('declining_min_loss_fraction') * g.depth))),
           now()
    from g
    where g.start_rank is not null
      and g.app_days::numeric / g.chart_obs_days >= analytics_cfg('rising_min_presence')
      and coalesce(g.end_rank, g.depth + 1) - g.start_rank >= greatest(v_mv, ceil(analytics_cfg('declining_min_loss_fraction') * g.depth));

    -- emerging (short window): first observed on the chart inside the window, after
    -- the chart had been tracked long enough, and staying on it
    return query
    with g as (
        select * from analytics_game_window(p_as_of, v_w) x
        where x.chart_obs_days >= ceil(v_w * v_cov) and x.chart_first_ever <= x.win_start
    )
    select 'emerging', 'game', g.chart_id, g.store_id, g.country, g.chart_type, g.app_id, null::text,
           round((g.depth + 1 - g.best_rank)::numeric / g.depth * g.app_days_since_entry / g.chart_days_since_entry, 4),
           g.app_first_ever, g.last_day, g.chart_days_since_entry::int, (g.last_day - g.app_first_ever + 1),
           round(g.chart_days_since_entry::numeric / (g.last_day - g.app_first_ever + 1), 3),
           format('First observed on this chart on %s (the chart had been tracked on %s days before), then on the chart on %s of %s observed days; best rank #%s, now #%s.',
                  g.app_first_ever, g.chart_days_before_entry, g.app_days_since_entry, g.chart_days_since_entry, g.best_rank, g.end_rank),
           jsonb_build_object('first_observed', g.app_first_ever, 'chart_days_before_entry', g.chart_days_before_entry,
                              'days_on_chart_since_entry', g.app_days_since_entry, 'chart_days_since_entry', g.chart_days_since_entry,
                              'best_rank', g.best_rank, 'current_rank', g.end_rank, 'depth', g.depth),
           now()
    from g
    where g.app_first_ever >= g.win_start
      and g.chart_days_before_entry >= analytics_cfg('emerging_min_prior_days')
      and g.app_days_since_entry >= analytics_cfg('emerging_min_days')
      and g.app_days_since_entry::numeric / g.chart_days_since_entry >= analytics_cfg('emerging_min_presence')
      and g.end_rank is not null;

end $$;

-- Consistently popular and short-lived games in the long window.
create function analytics_trends_games_long(p_as_of date)
returns setof analytics_trends
language plpgsql stable as $$
declare
    v_w int := analytics_cfg('short_window_days');
    v_l int := analytics_cfg('long_window_days');
    v_cov numeric := analytics_cfg('min_coverage');
    v_tol int := analytics_cfg('reference_tolerance_days');
    v_mv int := analytics_cfg('min_rank_move_abs');
begin
    -- consistently popular (long window)
    return query
    with g as (
        select * from analytics_game_window(p_as_of, v_l) x
        where x.chart_obs_days >= ceil(v_l * v_cov) and x.chart_first_ever <= x.win_start
    )
    select 'consistently_popular', 'game', g.chart_id, g.store_id, g.country, g.chart_type, g.app_id, null::text,
           round(g.app_days::numeric / g.chart_obs_days * (1 - g.avg_rank / g.depth), 4), g.first_day, g.last_day,
           g.chart_obs_days::int, v_l, round(g.chart_obs_days::numeric / v_l, 3),
           format('On the chart on %s of %s observed days between %s and %s, average rank #%s (best #%s).',
                  g.app_days, g.chart_obs_days, g.first_day, g.last_day, g.avg_rank, g.best_rank),
           jsonb_build_object('days_on_chart', g.app_days, 'presence', round(g.app_days::numeric / g.chart_obs_days, 3),
                              'avg_rank', g.avg_rank, 'best_rank', g.best_rank, 'depth', g.depth,
                              'max_avg_rank', analytics_cfg('consistent_max_avg_rank_fraction') * g.depth),
           now()
    from g
    where g.app_days::numeric / g.chart_obs_days >= analytics_cfg('consistent_min_presence')
      and g.avg_rank <= analytics_cfg('consistent_max_avg_rank_fraction') * g.depth;

    -- short-lived (long window): appeared after tracking began, stayed briefly, gone since
    return query
    with g as (
        select * from analytics_game_window(p_as_of, v_l) x
        where x.chart_obs_days >= ceil(v_l * v_cov) and x.chart_first_ever <= x.win_start
    )
    select 'short_lived', 'game', g.chart_id, g.store_id, g.country, g.chart_type, g.app_id, null::text,
           round((g.depth + 1 - g.best_rank)::numeric / g.depth, 4), g.app_first_ever, g.last_day,
           g.chart_days_since_entry::int, (g.last_day - g.app_first_ever + 1),
           round(g.chart_days_since_entry::numeric / (g.last_day - g.app_first_ever + 1), 3),
           format('First observed on %s, on the chart on only %s observed days (best #%s), last seen %s and absent on the %s observed days since.',
                  g.app_first_ever, g.app_days_since_entry, g.best_rank, g.app_last_seen, g.absent_streak),
           jsonb_build_object('first_observed', g.app_first_ever, 'last_seen', g.app_last_seen,
                              'days_on_chart', g.app_days_since_entry, 'absent_observed_days', g.absent_streak,
                              'best_rank', g.best_rank, 'depth', g.depth),
           now()
    from g
    where g.app_first_ever >= g.win_start
      and g.chart_days_before_entry >= analytics_cfg('emerging_min_prior_days')
      and g.app_days_since_entry <= analytics_cfg('short_lived_max_days')
      and g.absent_streak >= analytics_cfg('short_lived_min_absent_days');

end $$;

-- The same store app rising or emerging in several countries (same store and chart type).
create function analytics_trends_multi_country(p_as_of date)
returns setof analytics_trends
language plpgsql stable as $$
declare
    v_w int := analytics_cfg('short_window_days');
    v_l int := analytics_cfg('long_window_days');
    v_cov numeric := analytics_cfg('min_coverage');
    v_tol int := analytics_cfg('reference_tolerance_days');
    v_mv int := analytics_cfg('min_rank_move_abs');
begin
    -- multi-country: the same store app rising or emerging in several countries
    return query
    with t as (
        select x.*, a.store_app_id from analytics_trends_games_short(p_as_of) x join apps a on a.app_id = x.app_id
    ),
    grp as (
        select t.store_id, t.chart_type, t.app_id,
               count(distinct t.country) as n_countries,
               jsonb_agg(jsonb_build_object('country', t.country, 'trend', t.trend_type, 'explanation', t.explanation)
                         order by t.country) as per_country,
               min(t.period_start) as ps, max(t.period_end) as pe, min(t.coverage) as min_cov,
               sum(t.observed_days) as obs, max(t.calendar_days) as cal
        from t where t.trend_type in ('rising', 'emerging') group by t.store_id, t.chart_type, t.app_id
    )
    select 'multi_country_rising', 'game', null::text, grp.store_id, null::text, grp.chart_type, grp.app_id, null::text,
           grp.n_countries::numeric, grp.ps, grp.pe, grp.obs::int, grp.cal::int, grp.min_cov,
           format('Rising or emerging in %s countries of the same store and chart type: %s.', grp.n_countries,
                  (select string_agg(e->>'country', ', ') from jsonb_array_elements(grp.per_country) e)),
           jsonb_build_object('countries', grp.per_country), now()
    from grp
    where grp.n_countries >= analytics_cfg('multi_country_min_countries');

end $$;

-- Emerging and persistent genres.
create function analytics_trends_genres(p_as_of date)
returns setof analytics_trends
language plpgsql stable as $$
declare
    v_w int := analytics_cfg('short_window_days');
    v_l int := analytics_cfg('long_window_days');
    v_cov numeric := analytics_cfg('min_coverage');
    v_tol int := analytics_cfg('reference_tolerance_days');
    v_mv int := analytics_cfg('min_rank_move_abs');
begin
    -- emerging genres (short window): share of chart rows grew
    return query
    with last as (
        select d.chart_id, max(d.obs_date) as last_date from analytics_chart_days d
        where d.obs_date <= p_as_of and d.obs_date > p_as_of - v_w group by d.chart_id
    ),
    ref as (
        select l.chart_id, l.last_date,
               (select max(d.obs_date) from analytics_chart_days d where d.chart_id = l.chart_id
                  and d.obs_date <= l.last_date - (v_w - 1) and d.obs_date >= l.last_date - (v_w - 1) - v_tol) as ref_date,
               (select count(*) from analytics_chart_days d where d.chart_id = l.chart_id
                  and d.obs_date > p_as_of - v_w and d.obs_date <= p_as_of) as n
        from last l
    )
    select 'emerging_genre', 'genre', g.chart_id, g.store_id, g.country::text, g.chart_type, null::bigint, g.genre,
           round(g.share - coalesce(o.share, 0), 4), r.ref_date, r.last_date, r.n::int, (r.last_date - r.ref_date + 1),
           round(r.n::numeric / (r.last_date - r.ref_date + 1), 3),
           format('%s: %s games (%s%% of the chart) on %s, up from %s (%s%%) on %s.', g.genre, g.games,
                  round(g.share * 100, 1), r.last_date, coalesce(o.games, 0), round(coalesce(o.share, 0) * 100, 1), r.ref_date),
           jsonb_build_object('games_now', g.games, 'share_now', g.share, 'games_before', coalesce(o.games, 0),
                              'share_before', coalesce(o.share, 0)),
           now()
    from ref r
    join analytics_genre_daily g on g.chart_id = r.chart_id and g.obs_date = r.last_date
    left join analytics_genre_daily o on o.chart_id = r.chart_id and o.obs_date = r.ref_date and o.genre = g.genre
    where r.ref_date is not null and r.n >= ceil(v_w * v_cov)
      and (select min(x.obs_date) from analytics_chart_days x where x.chart_id = r.chart_id) <= p_as_of - v_w + 1
      and g.genre not in ('No genre data', 'Unmapped')
      and g.share - coalesce(o.share, 0) >= analytics_cfg('genre_min_share_gain')
      and g.games - coalesce(o.games, 0) >= analytics_cfg('genre_min_count_gain');

    -- persistent genres (long window)
    return query
    with days as (
        select d.chart_id, count(*) as n, min(d.obs_date) as f, max(d.obs_date) as l
        from analytics_chart_days d where d.obs_date > p_as_of - v_l and d.obs_date <= p_as_of group by d.chart_id
    ),
    gd as (
        select g.chart_id, g.store_id, g.country, g.chart_type, g.genre,
               count(*) filter (where g.share >= analytics_cfg('genre_persistent_min_share')) as strong_days,
               round(avg(g.share), 4) as avg_share
        from analytics_genre_daily g where g.obs_date > p_as_of - v_l and g.obs_date <= p_as_of
        group by g.chart_id, g.store_id, g.country, g.chart_type, g.genre
    )
    select 'persistent_genre', 'genre', gd.chart_id, gd.store_id, gd.country::text, gd.chart_type, null::bigint, gd.genre,
           gd.avg_share, d.f, d.l, d.n::int, v_l, round(d.n::numeric / v_l, 3),
           format('%s held at least %s%% of the chart on %s of %s observed days (average %s%%).', gd.genre,
                  round(analytics_cfg('genre_persistent_min_share') * 100), gd.strong_days, d.n, round(gd.avg_share * 100, 1)),
           jsonb_build_object('strong_days', gd.strong_days, 'observed_days', d.n, 'avg_share', gd.avg_share),
           now()
    from gd join days d on d.chart_id = gd.chart_id
    where d.n >= ceil(v_l * v_cov)
      and (select min(x.obs_date) from analytics_chart_days x where x.chart_id = gd.chart_id) <= p_as_of - v_l + 1
      and gd.genre not in ('No genre data', 'Unmapped')
      and gd.strong_days::numeric / d.n >= analytics_cfg('genre_persistent_min_presence');
end $$;

-- Every trend result for p_as_of.
create function analytics_compute_trends(p_as_of date)
returns setof analytics_trends
language sql stable as $$
    select * from analytics_trends_games_short(p_as_of)
    union all select * from analytics_trends_games_long(p_as_of)
    union all select * from analytics_trends_multi_country(p_as_of)
    union all select * from analytics_trends_genres(p_as_of)
$$;

-- Stored copies of the two heaviest views, rewritten by refresh_analytics(), so
-- the dashboard reads small indexed tables instead of recomputing a year of history.
create table analytics_game_stats as select * from analytics_game_chart_stats with no data;
alter table analytics_game_stats add primary key (chart_id, app_id);
create index analytics_game_stats_app on analytics_game_stats (app_id);
create table analytics_genre_current as select * from analytics_genre_latest with no data;
alter table analytics_game_stats enable row level security;
alter table analytics_genre_current enable row level security;

-- Recompute analytics_trends as of the latest observed day. Called by the
-- collector after every run; safe to call by hand. Returns counts per type.
create function refresh_analytics(payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql as $$
declare
    v_as_of date := coalesce((payload->>'as_of')::date, (select max(obs_date) from analytics_chart_days));
    v_counts jsonb;
begin
    delete from analytics_trends;
    delete from analytics_game_stats;
    delete from analytics_genre_current;
    insert into analytics_game_stats select * from analytics_game_chart_stats;
    insert into analytics_genre_current select * from analytics_genre_latest;
    if v_as_of is null then
        return jsonb_build_object('as_of', null, 'trends', '{}'::jsonb);
    end if;
    insert into analytics_trends select * from analytics_compute_trends(v_as_of);
    select coalesce(jsonb_object_agg(trend_type, n), '{}'::jsonb) into v_counts
    from (select trend_type, count(*) as n from analytics_trends group by 1) x;
    return jsonb_build_object('as_of', v_as_of, 'trends', v_counts,
        'charts_ready_short', (select count(*) from analytics_history_coverage where active and is_ranking and short_window_ready),
        'game_stats_rows', (select count(*) from analytics_game_stats),
        'charts_ready_long', (select count(*) from analytics_history_coverage where active and is_ranking and long_window_ready));
end $$;

-- ---------------------------------------------------------------------------
-- Privileges: service role only (dashboard read access: migration 0005)
-- ---------------------------------------------------------------------------

revoke all on function analytics_cfg(text), analytics_game_window(date, int), analytics_trends_games_short(date),
    analytics_trends_games_long(date), analytics_trends_multi_country(date), analytics_trends_genres(date),
    analytics_compute_trends(date), refresh_analytics(jsonb) from public;

do $$
declare
    v text;
    views text[] := array['analytics_chart_days', 'analytics_chart_info', 'analytics_game_days', 'analytics_app_latest',
        'analytics_app_profile', 'analytics_app_genre', 'analytics_game_chart_stats', 'analytics_chart_events',
        'analytics_new_entries', 'analytics_rating_changes', 'analytics_history_coverage', 'analytics_genre_daily',
        'analytics_genre_latest'];
begin
    if exists (select 1 from pg_roles where rolname = 'anon') then
        foreach v in array views loop
            execute format('revoke all on %I from anon, authenticated', v);
        end loop;
        revoke all on analytics_trends, analytics_config, genre_map, analytics_game_stats, analytics_genre_current
            from anon, authenticated;
        revoke all on function analytics_cfg(text), analytics_game_window(date, int), analytics_trends_games_short(date),
            analytics_trends_games_long(date), analytics_trends_multi_country(date), analytics_trends_genres(date),
            analytics_compute_trends(date), refresh_analytics(jsonb) from anon, authenticated;
    end if;
    if exists (select 1 from pg_roles where rolname = 'service_role') then
        foreach v in array views loop
            execute format('grant select on %I to service_role', v);
        end loop;
        grant select, insert, update, delete on analytics_trends, analytics_config, genre_map, analytics_game_stats,
            analytics_genre_current to service_role;
        grant execute on function analytics_cfg(text), analytics_game_window(date, int), analytics_trends_games_short(date),
            analytics_trends_games_long(date), analytics_trends_multi_country(date), analytics_trends_genres(date),
            analytics_compute_trends(date), refresh_analytics(jsonb) to service_role;
    end if;
end $$;

commit;
