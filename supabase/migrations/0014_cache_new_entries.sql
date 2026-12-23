-- 0014: precomputed chart new entries
--
-- analytics_new_entries (Home "New on the charts", Trends "New on lists", Analytics "entered soon
-- after release") recomputed every chart's full day-to-day entry history on each request:
-- 338 ms on the live database after two collection days, and growing with every day collected.
-- Same approach as 0013: the original definition stays as analytics_new_entries_live, its result is
-- stored in cache_new_entries by refresh_dashboard_cache() (end of each collection run), and the
-- view reads the table. Names, columns and meaning unchanged.

begin;

do $$
begin
    if to_regclass('analytics_new_entries_live') is null then
        execute 'create view analytics_new_entries_live with (security_invoker = true) as '
                || pg_get_viewdef('analytics_new_entries'::regclass, true);
        execute 'revoke all on analytics_new_entries_live from public, anon, authenticated';
    end if;
end $$;

create table if not exists cache_new_entries as select * from analytics_new_entries_live with no data;
create index if not exists cache_new_entries_recent on cache_new_entries (first_observed desc, rank);
create index if not exists cache_new_entries_app on cache_new_entries (app_id, chart_id);

create or replace view analytics_new_entries with (security_invoker = true) as select * from cache_new_entries;

create or replace function refresh_dashboard_cache(payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    t0 timestamptz := clock_timestamp();
    v jsonb;
begin
    -- order matters: analytics_app_genre reads analytics_app_profile, app_genre_main reads
    -- analytics_app_genre, analytics_new_entries reads analytics_app_profile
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
    delete from cache_new_entries where true;
    insert into cache_new_entries select * from analytics_new_entries_live;
    analyze cache_app_genre, cache_app_profile, cache_app_names, cache_genre_main, cache_store_release, cache_new_entries;
    v := jsonb_build_object(
        'app_genre', (select count(*) from cache_app_genre), 'app_profile', (select count(*) from cache_app_profile),
        'app_names', (select count(*) from cache_app_names), 'genre_main', (select count(*) from cache_genre_main),
        'store_release', (select count(*) from cache_store_release), 'new_entries', (select count(*) from cache_new_entries));
    update dashboard_cache_status set refreshed_at = now(),
           duration_ms = (extract(epoch from clock_timestamp() - t0) * 1000)::int, row_counts = v where id = 1;
    return v || jsonb_build_object('duration_ms', (extract(epoch from clock_timestamp() - t0) * 1000)::int);
end $$;

alter table cache_new_entries enable row level security;
drop policy if exists dashboard_read on cache_new_entries;
create policy dashboard_read on cache_new_entries for select to authenticated using ((select is_dashboard_user()));
revoke all on cache_new_entries from public, anon, authenticated;
grant select on cache_new_entries to authenticated;
revoke all on function refresh_dashboard_cache(jsonb) from public, anon, authenticated;
do $$
begin
    if exists (select 1 from pg_roles where rolname = 'service_role') then
        grant execute on function refresh_dashboard_cache(jsonb) to service_role;
        grant select on cache_new_entries to service_role;
    end if;
end $$;

select refresh_dashboard_cache();

commit;
