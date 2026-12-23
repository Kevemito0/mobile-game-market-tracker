-- 0024: one-week pilot of App Store Top Free lists by game genre (US), decision D1 as extended
-- on 2026-12-23. Purpose: observe games that are not in the overall charts.
--
-- Kept in tables of their own on purpose. A position here is a position within one genre, lists
-- are read every few days, and a missing game says nothing. No ranking, trend, demand or
-- "left the chart" calculation reads these tables; the games count as observed supply only.
begin;

create table genre_lists (
    list_id    text primary key,
    store_id   text not null references stores (store_id),
    country    text not null,
    chart_type text not null,
    genre_id   text not null,
    genre_name text not null,
    sort_order int  not null,
    active     boolean not null default true
);
insert into genre_lists (list_id, store_id, country, chart_type, genre_id, genre_name, sort_order)
select 'apple_app_store:us:top_free:' || g.id, 'apple_app_store', 'us', 'top_free', g.id, g.name, g.o
from (values ('7012', 'Puzzle', 1), ('7003', 'Casual', 2), ('7015', 'Simulation', 3), ('7017', 'Strategy', 4),
             ('7014', 'Role Playing', 5), ('7001', 'Action', 6), ('7002', 'Adventure', 7), ('7019', 'Word', 8),
             ('7004', 'Board', 9), ('7005', 'Card', 10), ('7016', 'Sports', 11), ('7013', 'Racing', 12),
             ('7009', 'Family', 13), ('7018', 'Trivia', 14), ('7011', 'Music', 15), ('7006', 'Casino', 16)) as g(id, name, o);

create table genre_list_snapshots (
    snapshot_id  bigint generated always as identity primary key,
    run_id       bigint not null references collection_runs (run_id) on delete cascade,
    list_id      text not null references genre_lists (list_id),
    collected_at timestamptz not null,
    status       text not null check (status in ('ok', 'partial', 'failed')),
    http_status  int,
    entry_count  int not null default 0,
    new_games    int not null default 0,      -- games no source had shown us before this list
    error        text
);
create index genre_list_snapshots_list on genre_list_snapshots (list_id, collected_at desc);

create table genre_list_entries (
    snapshot_id bigint not null references genre_list_snapshots (snapshot_id) on delete cascade,
    position    int not null check (position > 0),   -- within the genre list, never an overall rank
    app_id      bigint not null references apps (app_id),
    primary key (snapshot_id, position),
    unique (snapshot_id, app_id)
);
create index genre_list_entries_app on genre_list_entries (app_id);

create function ingest_genre_list(payload jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_store text; v_snap bigint; v_new int;
    v_entries jsonb := coalesce(payload->'entries', '[]'::jsonb);
    v_at timestamptz := (payload->>'collected_at')::timestamptz;
begin
    select store_id into v_store from genre_lists where list_id = payload->>'list_id';
    if v_store is null then
        raise exception 'unknown genre list %', payload->>'list_id';
    end if;
    if payload->>'status' <> 'failed' and jsonb_array_length(v_entries) = 0 then
        raise exception 'genre list % has status % but no entries', payload->>'list_id', payload->>'status';
    end if;
    select count(*) into v_new from jsonb_array_elements(v_entries) e
    where not exists (select 1 from apps a where a.store_id = v_store and a.store_app_id = e->>'store_app_id');
    perform _ensure_apps(v_store, array(select e->>'store_app_id' from jsonb_array_elements(v_entries) e), v_at);
    insert into genre_list_snapshots (run_id, list_id, collected_at, status, http_status, entry_count, new_games, error)
    values ((payload->>'run_id')::bigint, payload->>'list_id', v_at, payload->>'status', (payload->>'http_status')::int,
            jsonb_array_length(v_entries), v_new, payload->>'error')
    returning snapshot_id into v_snap;
    insert into genre_list_entries (snapshot_id, position, app_id)
    select v_snap, (e->>'rank')::int, a.app_id
    from jsonb_array_elements(v_entries) e join apps a on a.store_id = v_store and a.store_app_id = e->>'store_app_id';
    return jsonb_build_object('entries', jsonb_array_length(v_entries), 'new_games', v_new);
end $$;

-- Lists to read now, longest unread first. payload: {limit}. The limit is per UTC day, over all
-- runs. Returns nothing once the store has refused (403 / 429) on two different days.
create function genre_list_queue(payload jsonb) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
    with refused as (
        select count(distinct (collected_at at time zone 'UTC')::date) n from genre_list_snapshots where http_status in (403, 429)
    ),
    today as (
        select count(*) n from genre_list_snapshots
        where (collected_at at time zone 'UTC')::date = (now() at time zone 'UTC')::date
    )
    select coalesce(jsonb_agg(to_jsonb(q) - 'last_at' - 'sort_order' order by q.last_at nulls first, q.sort_order), '[]') from (
        select l.list_id, l.country, l.chart_type, l.genre_id, l.genre_name, l.sort_order,
               (select max(s.collected_at) from genre_list_snapshots s where s.list_id = l.list_id) last_at
        from genre_lists l
        where l.active and (select n from refused) < 2
        order by last_at nulls first, l.sort_order
        limit greatest(0, least(coalesce((payload->>'limit')::int, 0), 5) - (select n from today))) q;
$$;

alter table genre_lists enable row level security;
alter table genre_list_snapshots enable row level security;
alter table genre_list_entries enable row level security;
create policy dashboard_read on genre_lists for select to authenticated using ((select is_dashboard_user()));
create policy dashboard_read on genre_list_snapshots for select to authenticated using ((select is_dashboard_user()));
create policy dashboard_read on genre_list_entries for select to authenticated using ((select is_dashboard_user()));
revoke all on genre_lists, genre_list_snapshots, genre_list_entries from public, anon, authenticated;
grant select on genre_lists, genre_list_snapshots, genre_list_entries to authenticated;
revoke all on function ingest_genre_list(jsonb), genre_list_queue(jsonb) from public, anon, authenticated;
do $$
begin
    if exists (select 1 from pg_roles where rolname = 'service_role') then
        grant execute on function ingest_genre_list(jsonb), genre_list_queue(jsonb) to service_role;
        grant select on genre_lists, genre_list_snapshots, genre_list_entries to service_role;
    end if;
end $$;

commit;
