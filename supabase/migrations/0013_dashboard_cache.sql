-- 0013: precomputed per-game tables for the dashboard
--
-- Problem (production, 23 Dec 2026): release_calendar and analytics_release_counts hit the 8 s
-- statement timeout of the `authenticated` role (SQLSTATE 57014). Cause, from EXPLAIN ANALYZE as
-- a signed-in dashboard user:
--   * app_names_en, app_genre_main, app_store_release, analytics_app_genre and
--     analytics_app_profile are DISTINCT ON / GROUP BY views over analytics_app_latest, which
--     itself sorts every row of app_snapshots on every query.
--   * The planner cannot estimate rows coming out of these views (it assumes 1 or 200), so it
--     picks nested loops that re-run a whole view once per outer row: release_calendar re-ran
--     app_names_en 261 times for a 30-day window. Cost grows with (calendar rows x games x
--     snapshots): about 0.7 s locally with 4 k snapshots, 3-15 s with 12 k.
--
-- Fix: the five views are computed once after each data change and stored in tables with real
-- statistics and indexes. The views keep their names, columns and meaning and now read those
-- tables, so everything built on them (release_calendar, game_catalog, the analytics functions,
-- the game pages) gets faster without changing its result. The original definitions stay as
-- *_live views and are what the refresh reads.
--
-- Refreshed by refresh_dashboard_cache(): called at the start of refresh_analytics() (the end of
-- every collection run), by the translation job after it stores names, and by this migration.
-- Tables follow the same access rules as every other dashboard table (row-level security: signed-in
-- dashboard users read, nobody but the database owner writes).

begin;

-- ---------------------------------------------------------------------------
-- 1. Keep the original definitions as *_live views
-- ---------------------------------------------------------------------------
do $$
declare v text;
begin
    foreach v in array array['analytics_app_genre', 'analytics_app_profile', 'app_names_en', 'app_genre_main', 'app_store_release'] loop
        continue when to_regclass(v || '_live') is not null;   -- already moved (re-run)
        execute format('create or replace view %I with (security_invoker = true) as %s', v || '_live',
                       pg_get_viewdef(v::regclass, true));
        execute format('revoke all on %I from public, anon, authenticated', v || '_live');
    end loop;
end $$;

-- One genre per app. Before: when the US and UK listings both had a genre, which one was used was
-- left to chance (e.g. "Roleplaying" or "Role-Playing" for the same game). Now: US, then UK, then
-- Google Play, then the lowest label, so the result is the same on every run.
create or replace view app_genre_main_live with (security_invoker = true) as
select distinct on (x.app_id) x.app_id, x.store_id, x.original_genre, x.normalized_genre, x.basis
from (
    select g.app_id, g.store_id, g.original_genre, g.normalized_genre, g.mapping_basis as basis,
           (g.country in ('us', 'gb')) as pri, (g.country = 'us') as us
    from analytics_app_genre g where g.normalized_genre is not null
    union all
    select p.app_id, 'google_play', p.genre, m.normalized_genre, 'store_genre_id', true, false
    from play_latest p join genre_map m on m.store_id = 'google_play' and m.country is null and m.source_value = p.genre_id
) x
order by x.app_id, x.pri desc, x.us desc, x.original_genre, x.normalized_genre;

-- ---------------------------------------------------------------------------
-- 2. Cache tables with the same columns
-- ---------------------------------------------------------------------------
create table if not exists cache_app_genre   as select * from analytics_app_genre_live   with no data;
create table if not exists cache_app_profile as select * from analytics_app_profile_live with no data;
create table if not exists cache_app_names   as select * from app_names_en_live          with no data;
create table if not exists cache_genre_main  as select * from app_genre_main_live        with no data;
create table if not exists cache_store_release as select * from app_store_release_live   with no data;

create index if not exists cache_app_genre_app     on cache_app_genre (app_id, country);
create index if not exists cache_app_profile_app   on cache_app_profile (app_id, country);
create unique index if not exists cache_app_names_pk    on cache_app_names (app_id);
create unique index if not exists cache_genre_main_pk   on cache_genre_main (app_id);
create unique index if not exists cache_store_release_pk on cache_store_release (app_id);
create index if not exists cache_store_release_date on cache_store_release (release_date);

create table if not exists dashboard_cache_status (
    id            int primary key default 1 check (id = 1),
    refreshed_at  timestamptz,
    duration_ms   int,
    row_counts    jsonb
);
insert into dashboard_cache_status (id) values (1) on conflict do nothing;

-- ---------------------------------------------------------------------------
-- 3. The public views now read the tables (same names, same columns)
-- ---------------------------------------------------------------------------
create or replace view analytics_app_genre with (security_invoker = true) as select * from cache_app_genre;
create or replace view analytics_app_profile with (security_invoker = true) as select * from cache_app_profile;
create or replace view app_names_en with (security_invoker = true) as select * from cache_app_names;
create or replace view app_genre_main with (security_invoker = true) as select * from cache_genre_main;
create or replace view app_store_release with (security_invoker = true) as select * from cache_store_release;

-- ---------------------------------------------------------------------------
-- 4. Refresh: one transaction, so readers see the old rows until the new ones are complete
-- ---------------------------------------------------------------------------
create or replace function refresh_dashboard_cache(payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    t0 timestamptz := clock_timestamp();
    v jsonb;
begin
    -- order matters: analytics_app_genre reads analytics_app_profile, app_genre_main reads
    -- analytics_app_genre
    delete from cache_app_profile where true;
    insert into cache_app_profile select * from analytics_app_profile_live;
    delete from cache_app_genre where true;
    insert into cache_app_genre select * from analytics_app_genre_live;
    delete from cache_app_names where true;
    insert into cache_app_names select * from app_names_en_live;
    delete from cache_genre_main where true;
    insert into cache_genre_main select * from app_genre_main_live;
    delete from cache_store_release where true;
    insert into cache_store_release select * from app_store_release_live;
    analyze cache_app_genre, cache_app_profile, cache_app_names, cache_genre_main, cache_store_release;
    v := jsonb_build_object(
        'app_genre', (select count(*) from cache_app_genre), 'app_profile', (select count(*) from cache_app_profile),
        'app_names', (select count(*) from cache_app_names), 'genre_main', (select count(*) from cache_genre_main),
        'store_release', (select count(*) from cache_store_release));
    update dashboard_cache_status set refreshed_at = now(),
           duration_ms = (extract(epoch from clock_timestamp() - t0) * 1000)::int, row_counts = v where id = 1;
    return v || jsonb_build_object('duration_ms', (extract(epoch from clock_timestamp() - t0) * 1000)::int);
end $$;

-- refresh_analytics: the per-game tables first (the genre statistics below read them)
create or replace function refresh_analytics(payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql as $$
declare
    v_as_of date := coalesce((payload->>'as_of')::date, (select max(obs_date) from analytics_chart_days));
    v_counts jsonb;
    v_cache jsonb;
begin
    v_cache := refresh_dashboard_cache();
    delete from analytics_trends where true;
    delete from analytics_game_stats where true;
    delete from analytics_genre_current where true;
    insert into analytics_game_stats select * from analytics_game_chart_stats;
    insert into analytics_genre_current select * from analytics_genre_latest;
    if v_as_of is null then
        return jsonb_build_object('as_of', null, 'trends', '{}'::jsonb, 'cache', v_cache);
    end if;
    insert into analytics_trends select * from analytics_compute_trends(v_as_of);
    select coalesce(jsonb_object_agg(trend_type, n), '{}'::jsonb) into v_counts
    from (select trend_type, count(*) as n from analytics_trends group by 1) x;
    return jsonb_build_object('as_of', v_as_of, 'trends', v_counts, 'cache', v_cache,
        'charts_ready_short', (select count(*) from analytics_history_coverage where active and is_ranking and short_window_ready),
        'game_stats_rows', (select count(*) from analytics_game_stats),
        'charts_ready_long', (select count(*) from analytics_history_coverage where active and is_ranking and long_window_ready));
end $$;

-- ---------------------------------------------------------------------------
-- 5. Release activity: newly discovered games read the precomputed genre; "charted" is one
--    grouped lookup instead of a correlated query per game
-- ---------------------------------------------------------------------------
create or replace function analytics_release_counts(payload jsonb default '{}'::jsonb) returns jsonb
language sql stable as $$
    with f as (select af_day(payload, 'from', current_date - 89) as d0, af_day(payload, 'to', current_date + 90) as d1),
    ranked as (
        select distinct s.app_id from analytics_game_stats s join charts c on c.chart_id = s.chart_id where c.is_ranking
    ),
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
               coalesce(g.normalized_genre, 'Unknown') as genre, (r.app_id is not null) as charted
        from apps a cross join f
        left join cache_genre_main g on g.app_id = a.app_id
        left join ranked r on r.app_id = a.app_id
        where (a.first_seen_at at time zone 'UTC')::date between f.d0 and f.d1
          and af_in(payload, 'stores', a.store_id)
          and (payload->>'genre' is null or g.normalized_genre = payload->>'genre')
    )
    select coalesce(jsonb_agg(jsonb_build_object('day', day, 'store_id', store_id, 'kind', kind, 'genre', genre,
                                                 'n', n, 'charted', charted_n) order by day), '[]'::jsonb)
    from (select day, store_id, kind, genre, count(*) as n, count(*) filter (where charted) as charted_n
          from (select * from rel union all select * from seen) u group by 1, 2, 3, 4) x
$$;

-- supporting indexes found in the plans
create index if not exists apps_first_seen_day on apps (((first_seen_at at time zone 'UTC')::date));
create index if not exists game_releases_app on game_releases (app_id);

-- ---------------------------------------------------------------------------
-- 6. Access: same rules as every dashboard table
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
    foreach t in array array['cache_app_genre', 'cache_app_profile', 'cache_app_names', 'cache_genre_main',
                             'cache_store_release', 'dashboard_cache_status'] loop
        execute format('alter table %I enable row level security', t);
        execute format('drop policy if exists dashboard_read on %I', t);
        execute format('create policy dashboard_read on %I for select to authenticated using ((select is_dashboard_user()))', t);
        execute format('revoke all on %I from public, anon, authenticated', t);
        execute format('grant select on %I to authenticated', t);
    end loop;
end $$;

revoke all on function refresh_dashboard_cache(jsonb) from public, anon, authenticated;
revoke all on function refresh_analytics(jsonb) from public, anon, authenticated;
revoke all on function analytics_release_counts(jsonb) from public, anon;
grant execute on function analytics_release_counts(jsonb) to authenticated;
do $$
begin
    if exists (select 1 from pg_roles where rolname = 'service_role') then
        grant execute on function refresh_dashboard_cache(jsonb), refresh_analytics(jsonb) to service_role;
        grant select on cache_app_genre, cache_app_profile, cache_app_names, cache_genre_main, cache_store_release,
              dashboard_cache_status to service_role;
    end if;
end $$;

select refresh_dashboard_cache();
analyze apps, game_releases;

commit;
