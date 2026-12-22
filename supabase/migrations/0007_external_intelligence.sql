-- Phase 3 extension: external market intelligence.
--
--   * External figures (download/revenue estimates, genre growth, benchmarks, search
--     interest) live in their own tables and are never mixed into the collected
--     ranking tables (chart_snapshots, chart_entries, app_snapshots, analytics_*).
--   * Every metric carries full provenance: source name and URL, publication date,
--     observation period, market scope, metric type and unit, actual / estimated /
--     derived classification, methodology and limitations. The database refuses a
--     metric without them.
--   * Nothing is collected automatically here. Figures are entered by hand from
--     legally accessible public material (or a manual Google Trends CSV export) by a
--     dashboard user explicitly allowed to import (dashboard_users.can_import_external).
--     Imports go only through the security-definer functions below; the API roles
--     have no write privilege on these tables. The repository is public, so imported
--     figures must not be committed to it.
--   * Game Opportunity Explorer (groundwork): per-genre evidence from ranking momentum,
--     chart coverage, external genre growth, external interest and manually verified
--     mechanics, each with an explicit sufficiency status. No combined score is
--     computed: see docs/EXTERNAL_DATA.md for the preconditions.

begin;

-- ---------------------------------------------------------------------------
-- Who may import
-- ---------------------------------------------------------------------------

alter table dashboard_users add column if not exists can_import_external boolean not null default false;

create or replace function can_import_external() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
    select coalesce((select d.can_import_external from dashboard_users d where d.user_id = auth.uid()), false)
$$;

-- ---------------------------------------------------------------------------
-- Sources and their evaluation (seeded below; edit by SQL after a terms review)
-- ---------------------------------------------------------------------------

create table external_sources (
    source_key          text primary key check (source_key ~ '^[a-z0-9_]+$'),
    name                text not null,
    homepage_url        text not null check (homepage_url ~ '^https://'),
    kind                text not null check (kind in ('market_estimates', 'trend_signal', 'benchmark', 'industry_news', 'app_metadata_api')),
    access_method       text not null check (access_method in ('manual_public_report', 'manual_csv_export', 'official_api', 'none')),
    -- allowed: figures may be imported (with attribution)
    -- restricted: figures may be noted for this private dashboard only; never republished
    -- not_enabled: an API that was evaluated but is not switched on
    -- pending_review / blocked: no import
    import_status       text not null check (import_status in ('allowed', 'restricted', 'not_enabled', 'pending_review', 'blocked')),
    cost_note           text not null,
    terms_note          text not null,
    terms_url           text,
    terms_verification  text not null check (terms_verification in ('read_directly', 'secondary_sources', 'not_verified')),
    evaluated_on        date not null
);

create table external_reports (
    report_id         bigint generated always as identity primary key,
    source_key        text not null references external_sources (source_key),
    title             text not null check (length(trim(title)) > 0),
    url               text not null check (url ~ '^https?://[^ ]+$'),
    publication_date  date not null,            -- for continuously updated data (Google Trends): the export date
    retrieved_on      date not null,
    methodology       text not null check (length(trim(methodology)) >= 10),
    limitations       text not null check (length(trim(limitations)) >= 10),
    imported_by       uuid,
    imported_at       timestamptz not null default now(),
    check (retrieved_on >= publication_date),
    unique (source_key, url, publication_date)
);

create table external_metrics (
    metric_id         bigint generated always as identity primary key,
    report_id         bigint not null references external_reports (report_id) on delete cascade,
    metric_type       text not null check (metric_type in ('downloads', 'revenue', 'market_size', 'genre_growth',
                                                           'industry_benchmark', 'search_interest', 'video_interest', 'other')),
    metric_name       text not null check (length(trim(metric_name)) > 0),
    unit              text not null check (unit in ('count', 'percent', 'percentage_points', 'index_0_100', 'ratio',
                                                     'seconds', 'minutes', 'days') or unit ~ '^[A-Z]{3}$'),
    value             numeric,
    value_qualifier   text not null default 'exact'
                      check (value_qualifier in ('exact', 'approx', 'rounded', 'less_than', 'greater_than', 'range')),
    value_low         numeric,
    value_high        numeric,
    data_class        text not null check (data_class in ('actual', 'estimated', 'derived')),
    period_start      date not null,
    period_end        date not null,
    market_scope      text not null check (length(trim(market_scope)) > 0),
    country           text check (country ~ '^([a-z]{2}|ww)$'),
    platform          text check (platform in ('ios', 'android', 'ios_android', 'pc', 'all')),
    genre_label       text,                      -- as the source names it
    normalized_genre  text,                      -- our genre, only when the match is clear
    game_name         text,
    app_id            bigint references apps (app_id),
    keyword           text,
    source_locator    text,                      -- page / chart / table in the report
    methodology       text,                      -- overrides the report's, when given
    limitations       text,
    check (period_end >= period_start),
    check (case when value_qualifier = 'range' then value_low is not null and value_high is not null and value_low <= value_high
                else value is not null end),
    -- money is always in a currency; Google Trends is always an index
    check (metric_type not in ('revenue', 'market_size') or unit ~ '^[A-Z]{3}$' or unit in ('percent', 'percentage_points')),
    check (metric_type <> 'search_interest' or unit = 'index_0_100')
);
create index on external_metrics (report_id);
create index on external_metrics (metric_type, normalized_genre);

-- Every metric with its full provenance in one row.
create view external_metrics_full with (security_invoker = true) as
select m.metric_id, m.report_id, s.source_key, s.name as source_name, s.kind as source_kind, s.import_status,
       r.title as report_title, r.url as source_url, r.publication_date, r.retrieved_on,
       m.metric_type, m.metric_name, m.unit, m.value, m.value_qualifier, m.value_low, m.value_high, m.data_class,
       m.period_start, m.period_end, m.market_scope, m.country, m.platform, m.genre_label, m.normalized_genre,
       m.game_name, m.app_id, m.keyword, m.source_locator,
       coalesce(m.methodology, r.methodology) as methodology,
       coalesce(m.limitations, r.limitations) as limitations,
       r.imported_at
from external_metrics m
join external_reports r on r.report_id = m.report_id
join external_sources s on s.source_key = r.source_key;

-- ---------------------------------------------------------------------------
-- Manually verified gameplay mechanics
-- ---------------------------------------------------------------------------

create table mechanic_vocab (
    mechanic    text primary key check (mechanic ~ '^[a-z0-9_]+$'),
    label       text not null,
    description text not null
);
insert into mechanic_vocab (mechanic, label, description) values
  ('match3',          'Match-3',           'Swap or tap tiles to match three or more of the same kind.'),
  ('merge',           'Merge',             'Combine identical items into a higher-level item.'),
  ('idle',            'Idle / incremental','Progress continues while the player is away; numbers grow over time.'),
  ('gacha',           'Gacha',             'Randomised draws for characters or items, usually paid with premium currency.'),
  ('roguelike',       'Roguelike runs',    'Short runs with random upgrades; progress resets each run.'),
  ('auto_battler',    'Auto-battler',      'Players arrange units that then fight automatically.'),
  ('tower_defense',   'Tower defense',     'Place defences along a path to stop waves of enemies.'),
  ('base_building',   '4X / base building','Build and upgrade a base, gather resources, expand.'),
  ('battle_royale',   'Battle royale',     'Many players fight until one player or team remains.'),
  ('moba',            'MOBA',              'Two teams fight over lanes and bases with distinct heroes.'),
  ('hypercasual_tap', 'One-tap action',    'Very short sessions controlled with a single tap or swipe.'),
  ('word',            'Word',              'Form or find words from letters.'),
  ('sorting',         'Sorting',           'Sort coloured items, liquids or objects into matching groups.'),
  ('simulation_tycoon','Tycoon / management','Run a business or place and optimise it.'),
  ('narrative_choice','Story choices',     'Story-driven play where choices change what happens.'),
  ('open_world',      'Open world',        'Large explorable world with free movement.'),
  ('pvp_realtime',    'Real-time PvP',     'Players compete against each other live.'),
  ('coop',            'Co-op',             'Players team up against the game.'),
  ('collection',      'Collection',        'Collecting characters, cards or items is a main goal.'),
  ('live_events',     'Live events',       'Time-limited events run regularly inside the game.');

create table game_mechanics (
    mechanic_id    bigint generated always as identity primary key,
    app_id         bigint not null references apps (app_id),
    mechanic       text not null references mechanic_vocab (mechanic),
    is_core        boolean not null default true,       -- core loop vs. secondary feature
    evidence_url   text not null check (evidence_url ~ '^https?://[^ ]+$'),
    evidence_note  text not null check (length(trim(evidence_note)) >= 5),
    verified_on    date not null,
    verified_by    uuid,
    created_at     timestamptz not null default now(),
    unique (app_id, mechanic)
);

-- ---------------------------------------------------------------------------
-- Import functions (the only write path; checks run here, server side)
-- ---------------------------------------------------------------------------

create or replace function import_external_report(payload jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_src    external_sources%rowtype;
    v_report bigint;
    v_m      jsonb;
    v_n      int := 0;
    v_genre  text;
begin
    if not can_import_external() then
        raise exception 'not authorized to import external data' using errcode = '42501';
    end if;
    select * into v_src from external_sources where source_key = payload->>'source_key';
    if not found then
        raise exception 'unknown source %', payload->>'source_key' using errcode = '22023';
    end if;
    if v_src.import_status not in ('allowed', 'restricted') then
        raise exception 'imports from % are not permitted (status: %)', v_src.name, v_src.import_status using errcode = '22023';
    end if;
    if jsonb_typeof(payload->'metrics') is distinct from 'array' or jsonb_array_length(payload->'metrics') = 0 then
        raise exception 'a report needs at least one metric' using errcode = '22023';
    end if;
    if (payload->>'publication_date')::date > current_date then
        raise exception 'publication date is in the future' using errcode = '22023';
    end if;

    insert into external_reports (source_key, title, url, publication_date, retrieved_on, methodology, limitations, imported_by)
    values (v_src.source_key, payload->>'title', payload->>'url', (payload->>'publication_date')::date,
            coalesce((payload->>'retrieved_on')::date, current_date), payload->>'methodology', payload->>'limitations', auth.uid())
    returning report_id into v_report;

    for v_m in select * from jsonb_array_elements(payload->'metrics') loop
        v_genre := nullif(trim(v_m->>'normalized_genre'), '');
        if v_genre is not null and not exists (select 1 from genre_map g where g.normalized_genre = v_genre) then
            raise exception 'unknown normalized genre "%"', v_genre using errcode = '22023';
        end if;
        if (v_m->>'period_end')::date > current_date then
            raise exception 'observation period ends in the future' using errcode = '22023';
        end if;
        insert into external_metrics (report_id, metric_type, metric_name, unit, value, value_qualifier, value_low, value_high,
                                      data_class, period_start, period_end, market_scope, country, platform, genre_label,
                                      normalized_genre, game_name, app_id, keyword, source_locator, methodology, limitations)
        values (v_report, v_m->>'metric_type', v_m->>'metric_name', v_m->>'unit', (v_m->>'value')::numeric,
                coalesce(v_m->>'value_qualifier', 'exact'), (v_m->>'value_low')::numeric, (v_m->>'value_high')::numeric,
                v_m->>'data_class', (v_m->>'period_start')::date, (v_m->>'period_end')::date,
                coalesce(nullif(trim(v_m->>'market_scope'), ''), nullif(trim(payload->>'market_scope'), '')),
                lower(nullif(v_m->>'country', '')), nullif(v_m->>'platform', ''), nullif(v_m->>'genre_label', ''), v_genre,
                nullif(v_m->>'game_name', ''), (v_m->>'app_id')::bigint, nullif(v_m->>'keyword', ''),
                nullif(v_m->>'source_locator', ''), nullif(trim(v_m->>'methodology'), ''), nullif(trim(v_m->>'limitations'), ''));
        v_n := v_n + 1;
    end loop;
    return jsonb_build_object('report_id', v_report, 'metrics', v_n);
end $$;

create or replace function delete_external_report(p_report_id bigint) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
begin
    if not can_import_external() then
        raise exception 'not authorized to import external data' using errcode = '42501';
    end if;
    delete from external_reports where report_id = p_report_id;
    return found;
end $$;

create or replace function record_game_mechanic(payload jsonb) returns bigint
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id bigint;
begin
    if not can_import_external() then
        raise exception 'not authorized to record mechanics' using errcode = '42501';
    end if;
    if (payload->>'verified_on')::date > current_date then
        raise exception 'verification date is in the future' using errcode = '22023';
    end if;
    insert into game_mechanics (app_id, mechanic, is_core, evidence_url, evidence_note, verified_on, verified_by)
    values ((payload->>'app_id')::bigint, payload->>'mechanic', coalesce((payload->>'is_core')::boolean, true),
            payload->>'evidence_url', payload->>'evidence_note', (payload->>'verified_on')::date, auth.uid())
    returning mechanic_id into v_id;
    return v_id;
end $$;

create or replace function delete_game_mechanic(p_mechanic_id bigint) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
begin
    if not can_import_external() then
        raise exception 'not authorized to record mechanics' using errcode = '42501';
    end if;
    delete from game_mechanics where mechanic_id = p_mechanic_id;
    return found;
end $$;

-- ---------------------------------------------------------------------------
-- Opportunity Explorer inputs (no combined score: see docs/EXTERNAL_DATA.md)
-- ---------------------------------------------------------------------------

insert into analytics_config (key, value, description) values
  ('opportunity_min_momentum_charts', 3,   'Opportunity: genre momentum needs a 7-day share comparison on at least this many ranking charts'),
  ('opportunity_external_max_age_days', 548, 'Opportunity: external figures older than this (by publication date) are not used')
on conflict (key) do nothing;

create or replace function opportunity_genre_inputs()
returns table (genre text, coverage jsonb, momentum jsonb, external_growth jsonb, external_interest jsonb,
               mechanics jsonb, ready_components int, missing text[])
language sql stable security invoker set search_path = public, pg_temp as $$
with charts_now as (
    select g.* from analytics_genre_current g
    join charts c on c.chart_id = g.chart_id
    where c.active and c.max_rank is not null                  -- ranking charts only
),
total as (select count(distinct chart_id) as n from charts_now),
genres as (
    select distinct g.genre from charts_now g where g.genre not in ('No genre data', 'Unmapped')
),
cov as (
    select g.genre, count(distinct g.chart_id) as charts_present, sum(g.games) as games,
           array_agg(distinct g.country order by g.country) as countries,
           array_agg(distinct g.store_id order by g.store_id) as stores
    from charts_now g group by g.genre
),
mom as (
    select g.genre, count(*) filter (where g.share_change_7d is not null) as charts_compared,
           round(avg(g.share_change_7d), 4) as avg_share_change_7d,
           count(*) filter (where g.share_change_7d > 0) as charts_up,
           count(*) filter (where g.share_change_7d < 0) as charts_down
    from charts_now g group by g.genre
),
ext as (
    select f.*, row_number() over (partition by f.normalized_genre, f.metric_type in ('search_interest', 'video_interest')
                                   order by f.publication_date desc, f.metric_id desc) as rn,
           count(*) over (partition by f.normalized_genre, f.metric_type in ('search_interest', 'video_interest')) as n
    from external_metrics_full f
    where f.normalized_genre is not null
      and f.metric_type in ('genre_growth', 'search_interest', 'video_interest')
      and f.publication_date >= current_date - analytics_cfg('opportunity_external_max_age_days')::int
),
mech as (
    select ag.normalized_genre as genre, gm.mechanic, count(distinct gm.app_id) as games
    from game_mechanics gm
    join (select distinct app_id, normalized_genre from analytics_app_genre where normalized_genre is not null) ag
      on ag.app_id = gm.app_id
    group by 1, 2
),
mech_g as (
    select genre, jsonb_agg(jsonb_build_object('mechanic', mechanic, 'games', games) order by games desc, mechanic) as list,
           sum(games) as verified
    from mech group by genre
),
assembled as (
    select gs.genre,
        jsonb_build_object('status', 'available', 'data_class', 'derived',
            'charts_present', c.charts_present, 'charts_total', t.n,
            'share_of_charts', round(c.charts_present::numeric / nullif(t.n, 0), 4),
            'games_on_charts', c.games, 'countries', to_jsonb(c.countries), 'stores', to_jsonb(c.stores),
            'explanation', format('On %s of %s ranking charts today (%s games in total).', c.charts_present, t.n, c.games)) as coverage,
        case when m.charts_compared >= analytics_cfg('opportunity_min_momentum_charts') then
            jsonb_build_object('status', 'available', 'data_class', 'derived',
                'avg_share_change_7d', m.avg_share_change_7d, 'charts_compared', m.charts_compared,
                'charts_up', m.charts_up, 'charts_down', m.charts_down,
                'explanation', format('Share of chart places changed by %s percentage points on average over 7 days (%s charts compared: %s up, %s down).',
                                      round(m.avg_share_change_7d * 100, 1), m.charts_compared, m.charts_up, m.charts_down))
        else jsonb_build_object('status', 'insufficient', 'charts_compared', coalesce(m.charts_compared, 0),
                'reason', format('Needs a 7-day comparison on at least %s ranking charts; available on %s.',
                                 analytics_cfg('opportunity_min_momentum_charts')::int, coalesce(m.charts_compared, 0))) end as momentum,
        case when eg.metric_id is not null then
            jsonb_build_object('status', 'available', 'data_class', eg.data_class, 'value', eg.value, 'value_qualifier', eg.value_qualifier,
                'value_low', eg.value_low, 'value_high', eg.value_high, 'unit', eg.unit,
                'metric_name', eg.metric_name, 'source_name', eg.source_name, 'source_url', eg.source_url,
                'publication_date', eg.publication_date, 'period_start', eg.period_start, 'period_end', eg.period_end,
                'market_scope', eg.market_scope, 'other_figures', eg.n - 1)
        else jsonb_build_object('status', 'insufficient', 'reason', 'No imported genre-growth figure for this genre.') end as external_growth,
        case when ei.metric_id is not null then
            jsonb_build_object('status', 'available', 'data_class', ei.data_class, 'value', ei.value, 'value_qualifier', ei.value_qualifier,
                'unit', ei.unit, 'metric_name', ei.metric_name, 'keyword', ei.keyword, 'source_name', ei.source_name,
                'source_url', ei.source_url, 'publication_date', ei.publication_date, 'period_start', ei.period_start,
                'period_end', ei.period_end, 'market_scope', ei.market_scope, 'other_figures', ei.n - 1)
        else jsonb_build_object('status', 'insufficient', 'reason', 'No imported search or video interest figure for this genre.') end as external_interest,
        case when mg.verified > 0 then
            jsonb_build_object('status', 'available', 'data_class', 'actual', 'verified_games', mg.verified, 'mechanics', mg.list)
        else jsonb_build_object('status', 'insufficient', 'reason', 'No manually verified mechanics for games in this genre.') end as mechanics
    from genres gs
    cross join total t
    join cov c on c.genre = gs.genre
    left join mom m on m.genre = gs.genre
    left join ext eg on eg.normalized_genre = gs.genre and eg.metric_type = 'genre_growth' and eg.rn = 1
    left join ext ei on ei.normalized_genre = gs.genre and ei.metric_type in ('search_interest', 'video_interest') and ei.rn = 1
    left join mech_g mg on mg.genre = gs.genre
)
select a.genre, a.coverage, a.momentum, a.external_growth, a.external_interest, a.mechanics,
       (select count(*) from (values (a.coverage), (a.momentum), (a.external_growth), (a.external_interest), (a.mechanics)) v(x)
         where v.x->>'status' = 'available')::int,
       array_remove(array[
           case when a.momentum->>'status' <> 'available' then 'ranking momentum' end,
           case when a.external_growth->>'status' <> 'available' then 'external genre growth' end,
           case when a.external_interest->>'status' <> 'available' then 'external interest' end,
           case when a.mechanics->>'status' <> 'available' then 'verified mechanics' end], null)
from assembled a
order by (a.coverage->>'charts_present')::int desc, a.genre
$$;

-- ---------------------------------------------------------------------------
-- Source evaluation (December 2026). terms_verification says how it was checked:
-- the evaluation environment could not open most provider websites directly, so
-- several entries rest on search results quoting the providers' own pages and must
-- be confirmed by reading the linked terms before the status is relaxed.
-- ---------------------------------------------------------------------------

insert into external_sources (source_key, name, homepage_url, kind, access_method, import_status, cost_note, terms_note, terms_url, terms_verification, evaluated_on) values
('google_trends_csv', 'Google Trends (manual CSV export)', 'https://trends.google.com', 'trend_signal', 'manual_csv_export', 'allowed',
 'Free.',
 'Google''s help centre says Trends data may be used subject to the Google Terms of Service, with attribution ("Data source: Google Trends"). Export by hand with the Download button; no automated access. Values are relative (0-100 within one query), not search volumes; Google Trends and Google Ads must not be cited together.',
 'https://support.google.com/trends/answer/4365538', 'secondary_sources', '2026-12-22'),
('google_trends_api', 'Google Trends API (alpha)', 'https://developers.google.com/search/apis/trends', 'trend_signal', 'official_api', 'not_enabled',
 'No published price or quota; access by application only.',
 'Announced July 2025 as an alpha for a limited number of approved developers; reports say many applications get no answer. Can be applied for; nothing to switch on until access is granted. Unofficial libraries (pytrends, archived April 2025) scrape the website and are not used.',
 'https://developers.google.com/search/apis/trends', 'secondary_sources', '2026-12-22'),
('youtube_data_api', 'YouTube Data API v3', 'https://developers.google.com/youtube/v3', 'trend_signal', 'official_api', 'not_enabled',
 'Free; default quota 10,000 units/day. videos.list costs 1 unit; search.list costs 100 units (documentation versions differ: confirm in the Cloud console).',
 'YouTube API Services Developer Policies limit storing API data: non-authorized data must be refreshed or deleted within 30 days; the 36-month exception for statistics applies only to audited clients approved for derived metrics. A per-game popularity signal would need search.list (about 90 games/day within quota) and a stored-data refresh job. Not enabled pending a direct read of the policies.',
 'https://developers.google.com/youtube/terms/developer-policies', 'secondary_sources', '2026-12-22'),
('appbrain_api', 'AppBrain API', 'https://www.appbrain.com/info/help/api/', 'app_metadata_api', 'official_api', 'not_enabled',
 'Free tier: 500 credits/month (single app = 1 credit; browse/search = 4 credits per first 10 results). Paid plans start at 50,000 credits for USD 499/month and require contacting AppBrain: no paid usage is enabled.',
 'Website HTML collection stays disabled: AppBrain''s terms restrict automated website scraping. The API needs a developer account (non-developers must request access by email). Usable for about 500 Google Play app lookups a month; not enabled until an account exists and the API terms are read.',
 'https://www.appbrain.com/info/terms', 'secondary_sources', '2026-12-22'),
('appmagic', 'AppMagic', 'https://appmagic.rocks', 'market_estimates', 'manual_public_report', 'restricted',
 'Free tier (since 19 Jan 2026): rounded worldwide monthly revenue and download estimates per app, rank history.',
 'Terms prohibit bots and scraping. Rounded free-tier figures may be noted by hand for this private dashboard; do not republish. Estimates are modelled from chart positions (AppMagic quotes ~10% average monthly discrepancy).',
 'https://appmagic.rocks/legal/TermsOfService.pdf', 'secondary_sources', '2026-12-22'),
('sensor_tower_reports', 'Sensor Tower (public reports and blog)', 'https://sensortower.com/blog', 'market_estimates', 'manual_public_report', 'restricted',
 'Public reports and blog posts are free to read; the platform is paid only.',
 'Report content is Sensor Tower''s copyright; republication of report data requires permission (info@sensortower.com). Figures may be noted by hand for this private dashboard with a link; never republished or scraped.',
 'https://sensortower.com/terms-of-use', 'secondary_sources', '2026-12-22'),
('gamerefinery', 'GameRefinery (Liftoff)', 'https://www.gamerefinery.com', 'market_estimates', 'manual_public_report', 'restricted',
 'Free account offers iOS revenue and download estimates; feature and motivation data are paid.',
 'Terms require prior written consent to reproduce or publicly share service content; internal use is allowed. Figures may be noted for this private dashboard only.',
 'https://www.gamerefinery.com/terms-of-service', 'secondary_sources', '2026-12-22'),
('diandian', 'DianDian Data (点点数据)', 'https://www.diandian.com', 'market_estimates', 'none', 'pending_review',
 'Unknown: no official free tier or API could be confirmed.',
 'Terms could not be retrieved. No import until its user agreement has been read.',
 null, 'not_verified', '2026-12-22'),
('tiktok_creative_center', 'TikTok Creative Center', 'https://ads.tiktok.com/business/creativecenter/', 'trend_signal', 'none', 'blocked',
 'Free to browse.',
 'No documented public API for Creative Center trends; the Research API is limited to approved non-commercial academic research; TikTok terms forbid scraping without written approval. Not used.',
 null, 'secondary_sources', '2026-12-22'),
('gameanalytics_benchmarks', 'GameAnalytics Benchmarks', 'https://gameanalytics.com', 'benchmark', 'manual_public_report', 'restricted',
 'Annual mobile benchmark report is free (PDF).',
 'Benchmarks (D1/D7/D30 retention, session metrics by genre and region) come from games that use the GameAnalytics SDK, not the whole market. Reuse terms not read directly: note figures for this private dashboard with a citation of the exact edition.',
 null, 'secondary_sources', '2026-12-22'),
('adjust_reports', 'Adjust (Mobile App Trends, Gaming App Insights)', 'https://www.adjust.com/resources/', 'benchmark', 'manual_public_report', 'restricted',
 'Reports are free (some behind a form).',
 'Figures come from apps measured by Adjust and may not reflect the entire market (stated in its methodology). Reuse terms not read directly: private-dashboard notes with citation only.',
 null, 'secondary_sources', '2026-12-22'),
('pocketgamer_biz', 'PocketGamer.biz', 'https://www.pocketgamer.biz', 'industry_news', 'manual_public_report', 'restricted',
 'Free to read.',
 'News site (Steel Media). Only individual facts with a link may be noted; articles are not copied. Figures quoted there usually come from another provider: record that provider''s methodology. No automated collection.',
 'https://www.pocketgamer.biz/terms-and-conditions/', 'secondary_sources', '2026-12-22'),
('mobilegamer_biz', 'Mobilegamer.biz', 'https://mobilegamer.biz', 'industry_news', 'manual_public_report', 'restricted',
 'Free to read.',
 'Terms could not be retrieved. Only individual facts with a link may be noted; articles are not copied; no automated collection.',
 null, 'not_verified', '2026-12-22');

-- ---------------------------------------------------------------------------
-- Access
-- ---------------------------------------------------------------------------

do $$
declare t text;
begin
    foreach t in array array['external_sources', 'external_reports', 'external_metrics', 'mechanic_vocab', 'game_mechanics'] loop
        execute format('alter table %I enable row level security', t);
        execute format('create policy dashboard_read on %I for select to authenticated using ((select is_dashboard_user()))', t);
        execute format('revoke all on %I from anon, authenticated', t);
        execute format('grant select on %I to authenticated', t);
    end loop;
end $$;
revoke all on external_metrics_full from anon, authenticated;
grant select on external_metrics_full to authenticated;

revoke all on function can_import_external(), import_external_report(jsonb), delete_external_report(bigint),
    record_game_mechanic(jsonb), delete_game_mechanic(bigint), opportunity_genre_inputs() from public, anon;
grant execute on function can_import_external(), import_external_report(jsonb), delete_external_report(bigint),
    record_game_mechanic(jsonb), delete_game_mechanic(bigint), opportunity_genre_inputs() to authenticated;

commit;
