-- Storage (Phase 3C.8, docs/STORAGE.md): lossless savings, the storage budget and its daily history.
-- Nothing collected is removed: the changes replace indexes, a number format and repeated text.
begin;

-- ---------------------------------------------------------------------------
-- 1. Settings of the dataset work (storage budget, discovery limits, review queue)
-- ---------------------------------------------------------------------------
create table dataset_config (
    key   text primary key,
    value numeric not null,
    note  text not null
);
insert into dataset_config values
    ('storage_limit_mb', 500, 'Database size included in the plan (Supabase Free)'),
    ('storage_warn_1_pct', 60, 'First warning'),
    ('storage_warn_2_pct', 75, 'Second warning'),
    ('storage_warn_3_pct', 85, 'Third warning'),
    ('storage_warn_4_pct', 95, 'Last warning'),
    ('discovery_stop_pct', 75, 'Above this share of the plan no new games are taken from extra discovery; daily charts go on'),
    ('storage_trend_min_days', 7, 'Days of measured sizes before growth is taken from measurements instead of the estimate'),
    ('storage_kb_per_game', 18, 'Estimate: all rows a new game with a description brings, in kB (docs/STORAGE.md)'),
    ('storage_kb_per_day', 1300, 'Estimate: rows every collection day brings at the present sources, in kB (docs/STORAGE.md)');

-- ---------------------------------------------------------------------------
-- 2. Embeddings: half precision, no approximate index
-- On 300 production games 3,598 of 3,600 nearest neighbours stay the same and no distance moves by more than
-- 0.0001. With a few thousand rows an exact search is fast, and it cannot miss a neighbour.
-- ---------------------------------------------------------------------------
drop index if exists intel_embeddings_hnsw;
alter table intel_embeddings alter column embedding type extensions.halfvec(384) using embedding::extensions.halfvec(384);

do $$
declare src text := pg_get_functiondef('intel_store_embeddings(jsonb)'::regprocedure);
begin
    if position('::extensions.vector' in src) = 0 then raise exception 'intel_store_embeddings has another form than expected'; end if;
    execute replace(src, '::extensions.vector', '::extensions.halfvec(384)');
end $$;

-- ---------------------------------------------------------------------------
-- 3. Media: the unique index holds a hash instead of the whole address
-- ---------------------------------------------------------------------------
create unique index app_media_key on app_media (app_id, kind, (md5(url)::uuid));
alter table app_media drop constraint app_media_app_id_kind_url_key;

do $$
declare src text := pg_get_functiondef('ingest_app_assets(jsonb)'::regprocedure);
        was text := 'on conflict (app_id, kind, url) do update set last_seen_at = excluded.last_seen_at, position = excluded.position;';
begin
    if position(was in src) = 0 then raise exception 'ingest_app_assets has another form than expected'; end if;
    -- "still there" is refreshed weekly: writing it on every sighting rewrote thousands of rows a day
    execute replace(src, was, 'on conflict (app_id, kind, (md5(url)::uuid)) do update set last_seen_at = excluded.last_seen_at, position = excluded.position
                where app_media.position is distinct from excluded.position or app_media.last_seen_at < excluded.last_seen_at - interval ''6 days'';');
end $$;

-- ---------------------------------------------------------------------------
-- 4. Evidence of the similarity method: each passage is stored once per game, the sentence is put together on reading
-- ---------------------------------------------------------------------------
create table intel_passages (
    app_id bigint not null references apps (app_id) on delete cascade,
    n      smallint not null,
    body   text not null,
    primary key (app_id, n)
);
alter table intel_classifications add column passage smallint, add column prompt smallint;

create or replace function intel_store_classifications(payload jsonb) returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare n int; ids bigint[] := array(select x::bigint from jsonb_array_elements_text(payload->'app_ids') x);
begin
    delete from intel_classifications
    where app_id = any (ids) and method in (select x from jsonb_array_elements_text(payload->'methods') x);
    if payload->'methods' ? 'zero_shot' then
        delete from intel_passages where app_id = any (ids);
        insert into intel_passages (app_id, n, body)
        select (r->>'app_id')::bigint, (r->>'n')::smallint, left(r->>'body', 400) from jsonb_array_elements(coalesce(payload->'passages', '[]')) r
        on conflict do nothing;
    end if;
    insert into intel_classifications (app_id, attr_key, method, model_version, evidence_text, source, score,
                                       calibrated_confidence, run_id, passage, prompt)
    select (r->>'app_id')::bigint, r->>'attr_key', r->>'method', r->>'model_version', left(r->>'evidence_text', 400),
           r->>'source', (r->>'score')::numeric, (r->>'calibrated_confidence')::numeric, (payload->>'run_id')::bigint,
           (r->>'passage')::smallint, (r->>'prompt')::smallint
    from jsonb_array_elements(payload->'rows') r
    where exists (select 1 from intel_taxonomy t where t.attr_key = r->>'attr_key' and t.active)
    on conflict (app_id, attr_key, method) do nothing;
    get diagnostics n = row_count;
    if payload ? 'model_version' then
        update intel_embeddings set classified_version = payload->>'model_version'
        where model = payload->>'model' and app_id = any (ids);
    end if;
    return n;
end $$;

do $$
declare src text := pg_get_viewdef('intel_game_attributes'::regclass, true);
begin
    if (length(src) - length(replace(src, 'c.evidence_text', ''))) / length('c.evidence_text') <> 1 then
        raise exception 'intel_game_attributes has another form than expected';
    end if;
    execute 'create or replace view intel_game_attributes with (security_invoker = true) as ' || replace(src, 'c.evidence_text', $q$coalesce(c.evidence_text,
              (select '“' || p.body || '” — closest to: ' || (tx.prompts)[c.prompt + 1] || ' (similarity ' || to_char(c.score, 'FM0.00')
                      || coalesce(', ' || to_char(c.score - st.median, 'SG0.00') || ' above this attribute''s median', '') || ')'
               from intel_passages p join intel_taxonomy tx on tx.attr_key = c.attr_key
               left join intel_attr_stats st on st.attr_key = c.attr_key and st.model_version = c.model_version
               where p.app_id = c.app_id and p.n = c.passage)) as evidence_text$q$);
end $$;

-- ---------------------------------------------------------------------------
-- 5. Budget and history
-- ---------------------------------------------------------------------------
create table storage_daily (            -- one small row a day, never rewritten after its day
    day    date primary key,
    bytes  bigint not null,
    games  int not null,                -- store listings known
    texts  int not null,                -- of them with a description
    tables jsonb not null               -- kB per table, tables of 256 kB and more
);

create function storage_snapshot(payload jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
    insert into storage_daily (day, bytes, games, texts, tables)
    select (now() at time zone 'UTC')::date, pg_database_size(current_database()), (select count(*) from apps),
           (select count(distinct app_id) from app_texts where field = 'description'),
           coalesce(jsonb_object_agg(c.relname, pg_total_relation_size(c.oid) / 1024) filter (where pg_total_relation_size(c.oid) >= 262144), '{}')
    from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
    on conflict (day) do update set bytes = excluded.bytes, games = excluded.games, texts = excluded.texts, tables = excluded.tables;
    return storage_status('{}');
end $$;

-- Where the database stands against its budget. Growth comes from measured days once there are enough of them;
-- before that it is the documented estimate, and 'basis' says so.
create function storage_status(payload jsonb) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
    with c as (select jsonb_object_agg(key, value) j from dataset_config),
    v as (select (j->>'storage_limit_mb')::numeric * 1048576 lim, (j->>'storage_warn_1_pct')::numeric w1, (j->>'storage_warn_2_pct')::numeric w2,
                 (j->>'storage_warn_3_pct')::numeric w3, (j->>'storage_warn_4_pct')::numeric w4, (j->>'discovery_stop_pct')::numeric stop,
                 (j->>'storage_kb_per_game')::numeric * 1024 per_game, (j->>'storage_kb_per_day')::numeric * 1024 per_day,
                 (j->>'storage_trend_min_days')::int need from c),
    s as (select pg_database_size(current_database())::numeric b),
    h as (select count(*) n, regr_slope(bytes, extract(epoch from day) / 86400) slope from storage_daily where day > (now() at time zone 'UTC')::date - 30),
    g as (select count(*)::numeric / 14 a_day from apps where first_seen_at > now() - interval '14 days'
          and first_seen_at > (select min(first_seen_at) + interval '1 day' from apps))
    select jsonb_build_object('bytes', s.b, 'limit_bytes', v.lim, 'pct', round(100 * s.b / v.lim, 1),
        'level', case when 100 * s.b / v.lim >= v.w4 then 'critical' when 100 * s.b / v.lim >= v.w3 then 'high'
                      when 100 * s.b / v.lim >= v.w2 then 'warning' when 100 * s.b / v.lim >= v.w1 then 'notice' else 'ok' end,
        'levels', jsonb_build_array(v.w1, v.w2, v.w3, v.w4),
        'discovery_allowed', 100 * s.b / v.lim < v.stop, 'discovery_stop_pct', v.stop,
        'measured_days', h.n, 'days_needed', v.need, 'basis', case when h.n >= v.need then 'measured' else 'estimate' end,
        'per_day', round(case when h.n >= v.need then h.slope else v.per_day + g.a_day * v.per_game end::numeric),
        'per_game', v.per_game, 'fixed_per_day', v.per_day, 'new_games_per_day', round(g.a_day, 1))
    from v, s, h, g
$$;

do $$
declare t text; svc boolean := exists (select 1 from pg_roles where rolname = 'service_role');
begin
    foreach t in array array['dataset_config', 'intel_passages', 'storage_daily'] loop
        execute format('alter table %I enable row level security', t);
        execute format('create policy dashboard_read on %I for select to authenticated using ((select is_dashboard_user()))', t);
        execute format('revoke all on %I from public, anon, authenticated', t);
        execute format('grant select on %I to authenticated', t);
        if svc then execute format('grant select on %I to service_role', t); end if;
    end loop;
    revoke all on function storage_snapshot(jsonb), storage_status(jsonb) from public, anon, authenticated;
    if svc then grant execute on function storage_snapshot(jsonb), storage_status(jsonb) to service_role; end if;
end $$;

commit;
