-- Phase 2 hardening (see HARDENING.md).
--
--   * All writes go through four functions. A function call is one transaction,
--     so a chart snapshot and its entries are stored together or not at all.
--   * Source-specific completeness thresholds (charts.min_complete_rows).
--   * An app can appear only once per chart snapshot; ranks are stored as given.
--   * App metadata is stored only when it changes (content_hash); daily
--     ratings and counts go to the narrow app_metrics table.
--   * Views for completeness, freshness and the latest complete snapshot.
--
-- Applies on top of 0001 and 0002, with or without data in them.

begin;

-- ---------------------------------------------------------------------------
-- Completeness thresholds (mirrors tracker/config.py MIN_COMPLETE_ROWS)
-- ---------------------------------------------------------------------------

alter table charts add column min_complete_rows integer not null default 1 check (min_complete_rows > 0);

update charts set min_complete_rows = case
    when source_id = 'apple_itunes_rss_legacy' and chart_type = 'new_releases' then 1
    when source_id = 'apple_itunes_rss_legacy' then 95
    when source_id = 'taptap_html' then 10
    when source_id = 'xiaomi_html' then 100
    when source_id = '9game_html' then 20
    when source_id = 'appbrain_web' then 95
    else 1
end;

-- ---------------------------------------------------------------------------
-- One rank per app per snapshot
-- ---------------------------------------------------------------------------

alter table chart_entries add constraint chart_entries_app_once unique (snapshot_id, app_id);

-- ---------------------------------------------------------------------------
-- App metadata: change-only history; daily metrics in a narrow table
-- ---------------------------------------------------------------------------

-- A row is valid from its collected_at until the next row for the same
-- (app, source, country). Unchanged metadata writes nothing (no update either:
-- daily updates of wide rows would grow the table through dead row versions).
-- When an app was seen is recorded by chart_entries, app_metrics and apps.last_seen_at.
alter table app_snapshots add column content_hash text;   -- md5 of the descriptive fields (app_content_hash)

drop index app_snapshots_app_time;
create index app_snapshots_latest on app_snapshots (app_id, source_id, country, collected_at desc);

create table app_metrics (
    app_id          bigint not null references apps (app_id),
    source_id       text not null references sources (source_id),
    country         char(2) not null,
    collected_at    timestamptz not null,
    run_id          bigint references collection_runs (run_id) on delete cascade,
    rating          numeric(5, 3),
    rating_scale_max numeric(4, 2),
    rating_count    bigint,
    review_count    bigint,
    download_count  bigint,                     -- as the store reports it (TapTap); never estimated
    primary key (app_id, source_id, country, collected_at)
);

alter table app_metrics enable row level security;

-- Fields that describe an app. Ratings and counts change daily and are kept in
-- app_metrics instead, so they are not part of the hash.
create function app_content_hash(r jsonb) returns text
language sql immutable as $$
    select md5(jsonb_build_object(
        'name', r->'name', 'developer', r->'developer', 'genre', r->'genre', 'genre_id', r->'genre_id',
        'tags', r->'tags', 'release_date', r->'release_date', 'release_date_raw', r->'release_date_raw',
        'price', r->'price', 'currency', r->'currency', 'store_url', r->'store_url',
        'estimates', coalesce(r->'estimates', '{}'::jsonb),
        'raw', coalesce(r->'raw', '{}'::jsonb) - 'download_count'
    )::text)
$$;

-- ---------------------------------------------------------------------------
-- Write functions (called by the collector through PostgREST /rpc/<name>)
-- ---------------------------------------------------------------------------

create function start_collection_run(payload jsonb) returns bigint
language plpgsql as $$
declare v_run bigint;
begin
    insert into collection_runs (trigger, code_version)
    values (coalesce(payload->>'trigger', 'manual'), payload->>'code_version')
    returning run_id into v_run;
    return v_run;
end $$;

create function finish_collection_run(payload jsonb) returns void
language plpgsql as $$
begin
    update collection_runs
       set finished_at = now(), status = payload->>'status', stats = coalesce(payload->'stats', '{}'::jsonb)
     where run_id = (payload->>'run_id')::bigint;
    if not found then
        raise exception 'collection run % not found', payload->>'run_id';
    end if;
end $$;

-- Upserts the apps a set of (store_id, store_app_id) pairs refers to.
create function _ensure_apps(p_store text, p_ids text[], p_seen timestamptz) returns void
language sql as $$
    insert into apps (store_id, store_app_id, first_seen_at, last_seen_at)
    select p_store, id, p_seen, p_seen from (select distinct id from unnest(p_ids) as id) ids
    on conflict (store_id, store_app_id) do update set last_seen_at = greatest(apps.last_seen_at, excluded.last_seen_at)
$$;

-- One chart snapshot with all its entries, atomically.
-- payload: {run_id, chart_id, collected_at, status, http_status, source_updated, error,
--           entries: [{rank, store_app_id, name}, ...]}
create function ingest_chart_snapshot(payload jsonb) returns bigint
language plpgsql as $$
declare
    v_store   text;
    v_snap    bigint;
    v_entries jsonb := coalesce(payload->'entries', '[]'::jsonb);
    v_at      timestamptz := (payload->>'collected_at')::timestamptz;
begin
    select store_id into v_store from charts where chart_id = payload->>'chart_id';
    if v_store is null then
        raise exception 'unknown chart %', payload->>'chart_id';
    end if;
    if payload->>'status' <> 'failed' and jsonb_array_length(v_entries) = 0 then
        raise exception 'chart % has status % but no entries', payload->>'chart_id', payload->>'status';
    end if;

    perform _ensure_apps(v_store, array(select e->>'store_app_id' from jsonb_array_elements(v_entries) e), v_at);

    insert into chart_snapshots (run_id, chart_id, collected_at, status, http_status, entry_count,
                                 source_updated, error)
    values ((payload->>'run_id')::bigint, payload->>'chart_id', v_at, payload->>'status',
            (payload->>'http_status')::int, jsonb_array_length(v_entries),
            payload->>'source_updated', payload->>'error')
    returning snapshot_id into v_snap;

    -- duplicate ranks or apps violate the table constraints and roll back the whole call
    insert into chart_entries (snapshot_id, rank, app_id, name)
    select v_snap, (e->>'rank')::int, a.app_id, e->>'name'
    from jsonb_array_elements(v_entries) e
    join apps a on a.store_id = v_store and a.store_app_id = e->>'store_app_id';

    if (select count(*) from chart_entries where snapshot_id = v_snap) <> jsonb_array_length(v_entries) then
        raise exception 'chart %: not every entry could be stored', payload->>'chart_id';
    end if;
    return v_snap;
end $$;

-- App metadata and metrics for one run, atomically per call.
-- payload: {run_id, rows: [{store_id, store_app_id, country, source_id, collected_at, name, ...}]}
-- Returns {"inserted": n, "unchanged": n, "metrics": n}.
create function ingest_app_snapshots(payload jsonb) returns jsonb
language plpgsql as $$
declare
    r          jsonb;
    v_run      bigint := (payload->>'run_id')::bigint;
    v_app      bigint;
    v_hash     text;
    v_latest   bigint;
    v_latest_h text;
    v_ins      int := 0;
    v_same     int := 0;
    v_met      int := 0;
    v_store    text;
begin
    for v_store in select distinct x->>'store_id' from jsonb_array_elements(coalesce(payload->'rows', '[]')) x loop
        perform _ensure_apps(v_store,
            array(select x->>'store_app_id' from jsonb_array_elements(payload->'rows') x where x->>'store_id' = v_store),
            now());
    end loop;

    for r in select * from jsonb_array_elements(coalesce(payload->'rows', '[]'::jsonb)) loop
        select app_id into v_app from apps where store_id = r->>'store_id' and store_app_id = r->>'store_app_id';
        v_hash := app_content_hash(r);

        select app_snapshot_id, content_hash into v_latest, v_latest_h
        from app_snapshots
        where app_id = v_app and source_id = r->>'source_id' and country = r->>'country'
        order by collected_at desc limit 1;

        if v_latest is not null and v_latest_h = v_hash then
            v_same := v_same + 1;                 -- unchanged: nothing written
        else
            insert into app_snapshots (app_id, run_id, source_id, country, collected_at, name, developer, genre,
                genre_id, tags, release_date, release_date_raw, rating, rating_scale_max, rating_count,
                review_count, price, currency, store_url, estimates, raw, content_hash)
            values (v_app, v_run, r->>'source_id', r->>'country', (r->>'collected_at')::timestamptz,
                r->>'name', r->>'developer', r->>'genre', r->>'genre_id',
                case when jsonb_typeof(r->'tags') = 'array'
                     then array(select jsonb_array_elements_text(r->'tags')) end,
                (r->>'release_date')::date, r->>'release_date_raw',
                (r->>'rating')::numeric, (r->>'rating_scale_max')::numeric,
                (r->>'rating_count')::bigint, (r->>'review_count')::bigint,
                (r->>'price')::numeric, r->>'currency', r->>'store_url',
                coalesce(r->'estimates', '{}'::jsonb), r->'raw', v_hash);
            v_ins := v_ins + 1;
        end if;

        if coalesce(r->>'rating', r->>'rating_count', r->>'review_count', r->'raw'->>'download_count') is not null then
            insert into app_metrics (app_id, source_id, country, collected_at, run_id, rating, rating_scale_max,
                                     rating_count, review_count, download_count)
            values (v_app, r->>'source_id', r->>'country', (r->>'collected_at')::timestamptz, v_run,
                    (r->>'rating')::numeric, (r->>'rating_scale_max')::numeric, (r->>'rating_count')::bigint,
                    (r->>'review_count')::bigint,
                    case when r->'raw'->>'download_count' ~ '^[0-9]+$' then (r->'raw'->>'download_count')::bigint end)
            on conflict do nothing;
            v_met := v_met + 1;
        end if;
    end loop;
    return jsonb_build_object('inserted', v_ins, 'unchanged', v_same, 'metrics', v_met);
end $$;

-- ---------------------------------------------------------------------------
-- Read views
-- ---------------------------------------------------------------------------

-- Every snapshot with its completeness against the source-specific threshold.
create view chart_snapshot_completeness with (security_invoker = true) as
select s.snapshot_id, s.run_id, s.chart_id, c.store_id, c.country, c.chart_type, s.collected_at, s.status,
       s.entry_count, c.expected_depth, c.min_complete_rows,
       case when c.expected_depth is not null then round(s.entry_count::numeric / c.expected_depth, 3) end
           as completeness_ratio,
       (s.status = 'ok' and s.entry_count >= c.min_complete_rows) as is_complete,
       s.error
from chart_snapshots s
join charts c on c.chart_id = s.chart_id;

-- One row per chart: last attempt, last complete snapshot and how old it is.
-- A daily chart is stale when its last complete snapshot is older than 36 hours.
create view chart_freshness with (security_invoker = true) as
select c.chart_id, c.store_id, c.country, c.chart_type, c.active,
       la.collected_at as last_attempt_at, la.status as last_attempt_status, la.entry_count as last_attempt_rows,
       lc.collected_at as last_complete_at, lc.entry_count as last_complete_rows,
       now() - lc.collected_at as complete_age,
       (lc.collected_at is null or lc.collected_at < now() - interval '36 hours') as is_stale
from charts c
left join lateral (
    select collected_at, status, entry_count from chart_snapshots s
    where s.chart_id = c.chart_id order by collected_at desc limit 1
) la on true
left join lateral (
    select collected_at, entry_count from chart_snapshot_completeness v
    where v.chart_id = c.chart_id and v.is_complete order by collected_at desc limit 1
) lc on true;

-- Latest usable snapshot (complete or partial), with its status shown.
drop view latest_chart_entries;
create view latest_chart_entries with (security_invoker = true) as
select c.chart_id, c.store_id, c.country, c.chart_type, c.market_scope,
       s.snapshot_id, s.collected_at, s.status as snapshot_status, s.is_complete,
       e.rank, a.store_app_id, e.name
from charts c
join lateral (
    select v.snapshot_id, v.collected_at, v.status, v.is_complete
    from chart_snapshot_completeness v
    where v.chart_id = c.chart_id and v.status in ('ok', 'partial')
    order by v.collected_at desc limit 1
) s on true
join chart_entries e on e.snapshot_id = s.snapshot_id
join apps a on a.app_id = e.app_id;

-- Latest complete snapshot only; stays available when newer snapshots are partial or failed.
create view latest_complete_chart_entries with (security_invoker = true) as
select c.chart_id, c.store_id, c.country, c.chart_type, c.market_scope,
       s.snapshot_id, s.collected_at, e.rank, a.store_app_id, e.name
from charts c
join lateral (
    select v.snapshot_id, v.collected_at
    from chart_snapshot_completeness v
    where v.chart_id = c.chart_id and v.is_complete
    order by v.collected_at desc limit 1
) s on true
join chart_entries e on e.snapshot_id = s.snapshot_id
join apps a on a.app_id = e.app_id;

-- Table sizes, to watch the free-plan database limit (HARDENING.md, storage strategy).
create view storage_usage with (security_invoker = true) as
select c.relname as table_name, pg_total_relation_size(c.oid) as total_bytes,
       pg_size_pretty(pg_total_relation_size(c.oid)) as total_size, c.reltuples::bigint as approx_rows
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'r'
order by total_bytes desc;

-- Database size for the collector's run report (free plan limit: 500 MB).
create function storage_report(payload jsonb default '{}'::jsonb) returns jsonb
language sql stable as $$
    select jsonb_build_object(
        'database_bytes', pg_database_size(current_database()),
        'tables', (select jsonb_object_agg(table_name, total_bytes) from storage_usage))
$$;

-- ---------------------------------------------------------------------------
-- Privileges: functions and views for the service role only
-- ---------------------------------------------------------------------------

revoke all on function start_collection_run(jsonb), finish_collection_run(jsonb), ingest_chart_snapshot(jsonb),
                       ingest_app_snapshots(jsonb), _ensure_apps(text, text[], timestamptz),
                       app_content_hash(jsonb), storage_report(jsonb) from public;

do $$
begin
    if exists (select 1 from pg_roles where rolname = 'anon') then
        revoke all on function start_collection_run(jsonb), finish_collection_run(jsonb),
            ingest_chart_snapshot(jsonb), ingest_app_snapshots(jsonb), _ensure_apps(text, text[], timestamptz),
            app_content_hash(jsonb), storage_report(jsonb) from anon, authenticated;
        revoke all on chart_snapshot_completeness, chart_freshness, latest_chart_entries,
            latest_complete_chart_entries, storage_usage from anon, authenticated;
    end if;
    if exists (select 1 from pg_roles where rolname = 'service_role') then
        grant execute on function start_collection_run(jsonb), finish_collection_run(jsonb),
            ingest_chart_snapshot(jsonb), ingest_app_snapshots(jsonb), _ensure_apps(text, text[], timestamptz),
            app_content_hash(jsonb), storage_report(jsonb) to service_role;
        grant select on chart_snapshot_completeness, chart_freshness, latest_chart_entries,
            latest_complete_chart_entries, storage_usage to service_role;
        grant select, insert, update, delete on app_metrics to service_role;
    end if;
end $$;

commit;
