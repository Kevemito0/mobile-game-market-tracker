-- 0012 (Phase 3B.1): server-side aggregates for the Analytics dashboard.
-- Each function returns small, already-grouped rows so the dashboard never downloads raw history.
-- Shared filter payload (all keys optional):
--   from, to       'YYYY-MM-DD' observation or release dates (inclusive)
--   stores         ["apple_app_store", "google_play", ...]
--   countries      ["tr", "us", ...]
--   chart_types    ["top_free", "top_grossing", ...]
--   genre          normalized genre
--   developer      text contained in the developer / publisher name
-- Functions run with the caller's rights (dashboard users only: RLS applies to every table read).
begin;

create or replace function af_in(p jsonb, k text, v text) returns boolean
language sql immutable as $$
    select p->k is null or jsonb_typeof(p->k) <> 'array' or jsonb_array_length(p->k) = 0 or (p->k) ? v
$$;

create or replace function af_day(p jsonb, k text, d date) returns date
language sql immutable as $$
    select coalesce(case when p->>k ~ '^\d{4}-\d{2}-\d{2}$' then (p->>k)::date end, d)
$$;

-- Genre representation per observed day: summed over the ranking charts that match the filters.
-- `charts` says how many charts were observed that day, so a day with fewer charts is visible.
create or replace function analytics_genre_history(payload jsonb default '{}'::jsonb) returns jsonb
language sql stable as $$
    with d as (
        select g.obs_date, g.genre, g.games, g.chart_id
        from analytics_genre_daily g
        join analytics_chart_info ci on ci.chart_id = g.chart_id
        where ci.is_ranking
          and af_in(payload, 'stores', g.store_id) and af_in(payload, 'countries', g.country::text)
          and af_in(payload, 'chart_types', g.chart_type)
          and g.obs_date between af_day(payload, 'from', current_date - 89) and af_day(payload, 'to', current_date)
    ),
    days as (select obs_date, count(distinct chart_id) as charts, sum(games) as entries from d group by obs_date)
    select coalesce(jsonb_agg(jsonb_build_object('date', x.obs_date, 'genre', x.genre, 'games', x.games,
                                                 'entries', dd.entries, 'charts', dd.charts) order by x.obs_date, x.genre), '[]'::jsonb)
    from (select obs_date, genre, sum(games) as games from d group by 1, 2) x
    join days dd using (obs_date)
$$;

-- Latest observed day of every matching ranking chart, grouped by country, store and genre.
create or replace function analytics_genre_by_country(payload jsonb default '{}'::jsonb) returns jsonb
language sql stable as $$
    select coalesce(jsonb_agg(jsonb_build_object('country', x.country, 'store_id', x.store_id, 'genre', x.genre,
                                                 'games', x.games, 'charts', x.charts, 'change_7d', x.change_7d)
                              order by x.country, x.store_id, x.games desc), '[]'::jsonb)
    from (
        select g.country::text as country, g.store_id, g.genre, sum(g.games) as games, count(distinct g.chart_id) as charts,
               round(avg(g.share_change_7d), 4) as change_7d
        from analytics_genre_current g
        join analytics_chart_info ci on ci.chart_id = g.chart_id
        where ci.is_ranking and af_in(payload, 'stores', g.store_id) and af_in(payload, 'countries', g.country::text)
          and af_in(payload, 'chart_types', g.chart_type)
        group by 1, 2, 3
    ) x
$$;

-- Release activity per day, kept apart by kind and date basis. 'first_seen' = games we saw for the
-- first time that day (newly discovered, not released).
create or replace function analytics_release_counts(payload jsonb default '{}'::jsonb) returns jsonb
language sql stable as $$
    with f as (select af_day(payload, 'from', current_date - 89) as d0, af_day(payload, 'to', current_date + 90) as d1),
    rel as (
        select c.calendar_date as day, coalesce(c.store_id, 'external') as store_id,
               case when c.kind = 'store_listing' then (case when c.status = 'scheduled' then 'store_scheduled' else 'store_released' end)
                    else 'report_' || coalesce(c.date_basis, 'undated') end as kind,
               coalesce(c.normalized_genre, 'Unknown') as genre, (c.best_rank is not null) as charted
        from release_calendar c, f
        where c.calendar_date between f.d0 and f.d1
          and (c.store_id is null or af_in(payload, 'stores', c.store_id))
          and (payload->>'genre' is null or c.normalized_genre = payload->>'genre')
    ),
    seen as (
        select (a.first_seen_at at time zone 'UTC')::date as day, a.store_id, 'first_seen' as kind,
               coalesce(g.normalized_genre, 'Unknown') as genre,
               exists (select 1 from analytics_game_stats s join charts c on c.chart_id = s.chart_id
                       where s.app_id = a.app_id and c.is_ranking) as charted
        from apps a cross join f
        left join app_genre_main g on g.app_id = a.app_id
        where (a.first_seen_at at time zone 'UTC')::date between f.d0 and f.d1
          and af_in(payload, 'stores', a.store_id)
          and (payload->>'genre' is null or g.normalized_genre = payload->>'genre')
    )
    select coalesce(jsonb_agg(jsonb_build_object('day', day, 'store_id', store_id, 'kind', kind, 'genre', genre,
                                                 'n', n, 'charted', charted_n) order by day), '[]'::jsonb)
    from (select day, store_id, kind, genre, count(*) as n, count(*) filter (where charted) as charted_n
          from (select * from rel union all select * from seen) u group by 1, 2, 3, 4) x
$$;

-- Games that entered a ranking chart, with how many days after their store release date.
create or replace function analytics_entries_after_release(payload jsonb default '{}'::jsonb) returns jsonb
language sql stable as $$
    select coalesce(jsonb_agg(jsonb_build_object('app_id', x.app_id, 'chart_id', x.chart_id, 'country', x.country,
              'store_id', x.store_id, 'chart_type', x.chart_type, 'first_observed', x.first_observed, 'rank', x.rank,
              'release_date', x.release_date, 'days_after_release', x.first_observed - x.release_date, 'name', x.name)
              order by x.first_observed desc, x.rank), '[]'::jsonb)
    from (
        select distinct on (e.app_id, e.chart_id) e.*
        from analytics_new_entries e
        join analytics_chart_info ci on ci.chart_id = e.chart_id
        where ci.is_ranking and e.release_date is not null and e.first_observed >= e.release_date
          and e.first_observed - e.release_date <= coalesce((payload->>'max_days')::int, 30)
          and af_in(payload, 'stores', e.store_id) and af_in(payload, 'countries', e.country::text)
        order by e.app_id, e.chart_id, e.first_observed
    ) x
$$;

-- Ranking movement summary per chart on its latest day: entries, climbers, fallers, steady.
create or replace function analytics_rank_movement(payload jsonb default '{}'::jsonb) returns jsonb
language sql stable as $$
    select coalesce(jsonb_agg(jsonb_build_object('chart_id', x.chart_id, 'country', x.country, 'store_id', x.store_id,
              'chart_type', x.chart_type, 'last_date', x.last_date, 'with_reference', x.with_ref, 'on_chart', x.on_chart,
              'new_entries', x.new_entries, 'up', x.up, 'down', x.down, 'same', x.same) order by x.chart_id), '[]'::jsonb)
    from (
        select s.chart_id, s.country::text as country, s.store_id, s.chart_type, max(s.chart_last_date) as last_date,
               count(*) filter (where s.on_chart_now) as on_chart,
               count(*) filter (where s.on_chart_now and s.ref_1d is not null) as with_ref,
               count(*) filter (where s.on_chart_now and s.first_observed = s.chart_last_date and s.chart_days > 1) as new_entries,
               count(*) filter (where s.on_chart_now and s.change_1d > 0) as up,
               count(*) filter (where s.on_chart_now and s.change_1d < 0) as down,
               count(*) filter (where s.on_chart_now and s.change_1d = 0) as same
        from analytics_game_stats s join analytics_chart_info ci on ci.chart_id = s.chart_id
        where ci.is_ranking and af_in(payload, 'stores', s.store_id) and af_in(payload, 'countries', s.country::text)
          and af_in(payload, 'chart_types', s.chart_type)
        group by 1, 2, 3, 4
    ) x
$$;

-- One country: every game on one of its ranking charts today, with genre and in how many other
-- countries the same game is on a chart today (same app id; Apple ids are global).
create or replace function analytics_country_games(payload jsonb) returns jsonb
language sql stable as $$
    with now_on as (
        select s.app_id, s.chart_id, s.country::text as country, s.store_id, s.chart_type, s.current_rank, s.best_rank
        from analytics_game_stats s join analytics_chart_info ci on ci.chart_id = s.chart_id
        where ci.is_ranking and s.on_chart_now
    ),
    mine as (select * from now_on where country = payload->>'country' and af_in(payload, 'stores', store_id))
    select coalesce(jsonb_agg(jsonb_build_object('app_id', m.app_id, 'chart_id', m.chart_id, 'store_id', m.store_id,
              'chart_type', m.chart_type, 'rank', m.current_rank, 'genre', coalesce(g.normalized_genre, 'Unknown'),
              'other_countries', (select count(distinct o.country) from now_on o where o.app_id = m.app_id and o.country <> m.country))
              order by m.chart_id, m.current_rank), '[]'::jsonb)
    from mine m left join app_genre_main g on g.app_id = m.app_id
$$;

-- Rating and rating-count history: one row per app, source, storefront and day.
create or replace view app_rating_history with (security_invoker = true) as
select distinct on (m.app_id, m.source_id, m.country, (m.collected_at at time zone 'UTC')::date)
       m.app_id, m.source_id, m.country, (m.collected_at at time zone 'UTC')::date as obs_date,
       m.rating, m.rating_scale_max, m.rating_count, m.review_count
from app_metrics m
order by m.app_id, m.source_id, m.country, (m.collected_at at time zone 'UTC')::date, m.collected_at desc;

-- Coverage and completeness in one call.
create or replace function analytics_coverage(payload jsonb default '{}'::jsonb) returns jsonb
language sql stable as $$
    select jsonb_build_object(
      'history_days', (select count(distinct obs_date) from analytics_chart_days),
      'first_day', (select min(obs_date) from analytics_chart_days),
      'last_day', (select max(obs_date) from analytics_chart_days),
      'charts_active', (select count(*) from charts where active),
      'charts_fresh', (select count(*) from chart_freshness where active and not is_stale),
      'stores', (select jsonb_agg(distinct store_id) from charts where active),
      'countries', (select jsonb_agg(distinct country) from charts where active and country <> 'cn')
                   || coalesce((select jsonb_agg(distinct country) from featured_pages where status = 'ok'), '[]'::jsonb),
      'apps', (select jsonb_object_agg(store_id, n) from (select store_id, count(*) n from apps group by 1) x),
      'with_genre', (select jsonb_object_agg(store_id, n) from (select store_id, count(*) n from game_catalog where normalized_genre is not null group by 1) x),
      'with_release_date', (select jsonb_object_agg(store_id, n) from (select store_id, count(*) n from game_catalog where release_date is not null group by 1) x),
      'with_description', (select jsonb_object_agg(store_id, any_language) from description_coverage),
      'with_icon', (select jsonb_object_agg(store_id, n) from (select store_id, count(*) n from game_catalog where icon is not null group by 1) x),
      'external_metrics', (select count(*) from external_metrics),
      'external_matched', (select count(*) from external_metrics where match_status = 'matched_verified'),
      'external_unmatched', (select count(*) from external_metrics where match_status = 'unmatched'))
$$;

-- game_catalog gains the developer (US/UK listing first) for the publisher filter
create or replace view game_catalog with (security_invoker = true) as
select a.app_id, a.store_id, a.store_app_id, a.first_seen_at,
       n.canonical_name, n.en_name, n.en_name_basis, n.original_is_chinese,
       g.normalized_genre, g.original_genre,
       sr.release_date,
       (select array_agg(distinct t.tag) from app_tags t where t.app_id = a.app_id) as tags,
       (select min(s.best_rank) from analytics_game_stats s join charts c on c.chart_id = s.chart_id
         where s.app_id = a.app_id and c.is_ranking) as best_rank,
       (select bool_or(s.on_chart_now) from analytics_game_stats s join charts c on c.chart_id = s.chart_id
         where s.app_id = a.app_id and c.is_ranking) as on_chart_now,
       exists (select 1 from app_texts t where t.app_id = a.app_id) as has_description,
       coalesce((select m.url from app_media m where m.app_id = a.app_id and m.kind in ('icon_large', 'icon')
                 order by (m.kind = 'icon_large') desc limit 1),
                (select s.raw->>'icon_url' from app_snapshots s where s.app_id = a.app_id and s.raw ? 'icon_url'
                 order by s.collected_at desc limit 1)) as icon,
       (select l.play_app_id from cross_store_links l where l.apple_app_id = a.app_id and l.status in ('verified', 'verified_manual') limit 1) as play_twin,
       (select l.apple_app_id from cross_store_links l where l.play_app_id = a.app_id and l.status in ('verified', 'verified_manual') limit 1) as ios_twin,
       (select s.developer from app_snapshots s where s.app_id = a.app_id and s.developer is not null
         order by (s.country in ('us', 'gb')) desc, s.collected_at desc limit 1) as developer
from apps a
left join app_names_en n on n.app_id = a.app_id
left join app_genre_main g on g.app_id = a.app_id
left join app_store_release sr on sr.app_id = a.app_id;

-- the matching page shows icon and developer; confidence is derived from the method, documented in
-- docs/PHASE3B.md: title_and_publisher = high, exact_title = medium, title_with_subtitle = low
create or replace view external_match_open with (security_invoker = true) as
select s.suggestion_id, s.kind, s.target_name, s.app_id, s.method, s.evidence, s.created_at,
       a.store_id, a.store_app_id,
       (select count(*) from external_metrics m where m.game_name = s.target_name and s.kind = 'metric' and m.match_status = 'unmatched') as figures,
       case s.method when 'title_and_publisher' then 'high' when 'exact_title' then 'medium' else 'low' end as confidence,
       c.icon, c.developer, c.canonical_name,
       (select string_agg(distinct coalesce(m.genre_label, ''), ', ') from external_metrics m where m.game_name = s.target_name) as source_genres
from external_match_suggestions s join apps a on a.app_id = s.app_id
left join game_catalog c on c.app_id = s.app_id
where s.status = 'open';

-- access: dashboard users read, nobody else; helpers stay internal
revoke all on function af_in(jsonb, text, text), af_day(jsonb, text, date), analytics_genre_history(jsonb),
    analytics_genre_by_country(jsonb), analytics_release_counts(jsonb), analytics_entries_after_release(jsonb),
    analytics_rank_movement(jsonb), analytics_country_games(jsonb), analytics_coverage(jsonb) from public, anon, authenticated;
grant execute on function af_in(jsonb, text, text), af_day(jsonb, text, date), analytics_genre_history(jsonb),
    analytics_genre_by_country(jsonb), analytics_release_counts(jsonb), analytics_entries_after_release(jsonb),
    analytics_rank_movement(jsonb), analytics_country_games(jsonb), analytics_coverage(jsonb) to authenticated;
revoke all on app_rating_history, game_catalog, external_match_open from anon, authenticated;
grant select on app_rating_history, game_catalog, external_match_open to authenticated;

-- the read-only diagnostics role may use the pure name helpers, so the views can be timed and checked
do $$ begin
    if exists (select 1 from pg_roles where rolname = 'supabase_read_only_user') then
        grant execute on function name_script_rank(text), name_key(text), af_in(jsonb, text, text), af_day(jsonb, text, date)
            to supabase_read_only_user;
    end if;
end $$;

commit;
