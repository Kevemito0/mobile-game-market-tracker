-- Phase 4A: read-only access for the private dashboard.
--
--   * Only users listed in dashboard_users can read market data, and only read.
--     Writing stays with the collector (service role, migrations 0003/0004).
--   * Anonymous visitors (the anon role, i.e. the public publishable key without a
--     signed-in user) get no table, view or function at all.
--   * Anyone who manages to create an account without being added to
--     dashboard_users sees zero rows. Sign-ups are also switched off in the
--     Supabase Auth settings (see README); this is the second lock.
--   * watchlist: each authorized user reads and writes only their own rows.
--
-- Works whether or not 0004 (analytics) is applied: analytics objects are
-- granted only if they exist. Re-running it is safe.

begin;

-- ---------------------------------------------------------------------------
-- Who may use the dashboard
-- ---------------------------------------------------------------------------

create table if not exists dashboard_users (
    user_id  uuid primary key references auth.users (id) on delete cascade,
    added_at timestamptz not null default now()
);
alter table dashboard_users enable row level security;   -- no policies: not readable through the API

create or replace function is_dashboard_user() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
    select exists (select 1 from public.dashboard_users where user_id = auth.uid())
$$;

-- ---------------------------------------------------------------------------
-- Private watchlist
-- ---------------------------------------------------------------------------

create table if not exists watchlist (
    user_id  uuid not null default auth.uid() references auth.users (id) on delete cascade,
    app_id   bigint not null references apps (app_id) on delete cascade,
    note     text check (char_length(note) <= 500),
    added_at timestamptz not null default now(),
    primary key (user_id, app_id)
);
alter table watchlist enable row level security;

drop policy if exists watchlist_own on watchlist;
create policy watchlist_own on watchlist for all to authenticated
    using (user_id = (select auth.uid()) and (select is_dashboard_user()))
    with check (user_id = (select auth.uid()) and (select is_dashboard_user()));

-- ---------------------------------------------------------------------------
-- Data status for the dashboard (database size needs catalog access)
-- ---------------------------------------------------------------------------

create or replace function dashboard_status() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
    if not is_dashboard_user() then
        raise exception 'not authorized' using errcode = '42501';
    end if;
    return storage_report('{}'::jsonb)
        || jsonb_build_object('checked_at', now(),
                              'analytics_installed', to_regclass('public.analytics_trends') is not null);
end $$;

-- ---------------------------------------------------------------------------
-- Latest-list views gain app_id (appended, so existing readers are unaffected)
-- ---------------------------------------------------------------------------

create or replace view latest_chart_entries with (security_invoker = true) as
select c.chart_id, c.store_id, c.country, c.chart_type, c.market_scope,
       s.snapshot_id, s.collected_at, s.status as snapshot_status, s.is_complete,
       e.rank, a.store_app_id, e.name, e.app_id
from charts c
join lateral (
    select v.snapshot_id, v.collected_at, v.status, v.is_complete
    from chart_snapshot_completeness v
    where v.chart_id = c.chart_id and v.status in ('ok', 'partial')
    order by v.collected_at desc limit 1
) s on true
join chart_entries e on e.snapshot_id = s.snapshot_id
join apps a on a.app_id = e.app_id;

create or replace view latest_complete_chart_entries with (security_invoker = true) as
select c.chart_id, c.store_id, c.country, c.chart_type, c.market_scope,
       s.snapshot_id, s.collected_at, e.rank, a.store_app_id, e.name, e.app_id
from charts c
join lateral (
    select v.snapshot_id, v.collected_at
    from chart_snapshot_completeness v
    where v.chart_id = c.chart_id and v.is_complete
    order by v.collected_at desc limit 1
) s on true
join chart_entries e on e.snapshot_id = s.snapshot_id
join apps a on a.app_id = e.app_id;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

-- Nothing for anonymous visitors, now or for objects created later by this role.
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
revoke all on all functions in schema public from anon;
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke all on sequences from anon;
alter default privileges in schema public revoke all on functions from anon;

-- Signed-in users: start from nothing, then grant exactly what the dashboard reads.
revoke all on all tables in schema public from authenticated;
revoke all on all functions in schema public from authenticated;
alter default privileges in schema public revoke all on tables from authenticated;
alter default privileges in schema public revoke all on functions from authenticated;

-- New functions are executable by PUBLIC (and so by anon) unless revoked.
revoke all on function is_dashboard_user(), dashboard_status() from public;
alter default privileges in schema public revoke execute on functions from public;
grant execute on function is_dashboard_user(), dashboard_status() to authenticated;
grant select, insert, update, delete on watchlist to authenticated;

do $$
declare
    t text;
    -- base tables: read-only, rows only for dashboard users
    tables text[] := array['stores', 'sources', 'charts', 'collection_runs', 'chart_snapshots', 'chart_entries',
        'apps', 'app_snapshots', 'app_metrics',
        'analytics_trends', 'analytics_config', 'genre_map', 'analytics_game_stats', 'analytics_genre_current'];
    -- security-invoker views: they read through the base-table policies above
    views text[] := array['chart_snapshot_completeness', 'chart_freshness', 'latest_chart_entries',
        'latest_complete_chart_entries',
        'analytics_chart_days', 'analytics_chart_info', 'analytics_game_days', 'analytics_app_latest',
        'analytics_app_profile', 'analytics_app_genre', 'analytics_game_chart_stats', 'analytics_chart_events',
        'analytics_new_entries', 'analytics_rating_changes', 'analytics_history_coverage',
        'analytics_genre_daily', 'analytics_genre_latest'];
begin
    foreach t in array tables loop
        continue when to_regclass('public.' || t) is null;
        execute format('alter table %I enable row level security', t);
        execute format('drop policy if exists dashboard_read on %I', t);
        execute format('create policy dashboard_read on %I for select to authenticated using ((select is_dashboard_user()))', t);
        execute format('grant select on %I to authenticated', t);
    end loop;
    foreach t in array views loop
        continue when to_regclass('public.' || t) is null;
        execute format('grant select on %I to authenticated', t);
    end loop;
    -- views of 0004 read their thresholds through this function
    if to_regprocedure('public.analytics_cfg(text)') is not null then
        grant execute on function analytics_cfg(text) to authenticated;
    end if;
end $$;

commit;
