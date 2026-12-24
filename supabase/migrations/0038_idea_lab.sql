-- Phase 3C.10: Game Idea Lab (docs/IDEA_LAB.md).
-- 1. What a trait "sounds like" in store descriptions, so that an idea without a description can be compared with real games
-- 2. The user's private profiles, ideas, versions, experiments and feedback. No analysis reads them: an idea is not market evidence.
begin;

-- ---------------------------------------------------------------------------
-- 1. One direction per trait, from the original 384 numbers (never from the flat map)
-- ---------------------------------------------------------------------------
create table lab_vectors (
    attr_key    text primary key,           -- '_mean' = the average description
    games       integer not null check (games > 0),
    vec         extensions.halfvec(384) not null,
    model       text not null,
    computed_at timestamptz not null default now()
);

-- Run by the daily job after the atlas. Game descriptions share a lot of wording, so the average is taken off first.
create function lab_refresh(payload jsonb default '{}') returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare n integer; m text;
begin
    select model into m from intel_embeddings group by model order by count(*) desc limit 1;
    if m is null or not exists (select 1 from view_data where view_key = 'atlas') then return jsonb_build_object('traits', 0); end if;
    delete from lab_vectors where true;   -- Supabase refuses a delete without a condition
    insert into lab_vectors (attr_key, games, vec, model) select '_mean', count(*), avg(embedding), m from intel_embeddings where model = m;
    insert into lab_vectors (attr_key, games, vec, model)
    with a as materialized (select data from view_data where view_key = 'atlas'),
    g as materialized (select x from a, jsonb_array_elements(a.data -> 'games') x),
    tk as materialized (select ord - 1 as i, k from a, jsonb_array_elements_text(a.data -> 'traits') with ordinality x(k, ord)),
    gk as materialized (select ord - 1 as i, k from a, jsonb_array_elements_text(a.data -> 'genres') with ordinality x(k, ord)),
    t as (
        select (g.x ->> 0)::bigint as id, tk.k from g, jsonb_array_elements_text((g.x -> 2) || (g.x -> 3)) el(v) join tk on tk.i = el.v::int
        union
        select (g.x ->> 0)::bigint, gk.k from g join gk on gk.i = (g.x ->> 1)::int),
    e as materialized (select e.app_id, l2_normalize(e.embedding - v.vec) as z from intel_embeddings e, lab_vectors v where v.attr_key = '_mean' and e.model = m and vector_norm((e.embedding - v.vec)::vector) > 0)
    select t.k, count(*), l2_normalize(avg(e.z)), m from t join e on e.app_id = t.id where t.k is not null group by t.k having count(*) >= 5;
    get diagnostics n = row_count;
    return jsonb_build_object('traits', n, 'model', m);
end $$;

-- Games whose own description is nearest to a set of traits. {"sets": [["merge","genre_puzzle"], ...], "limit": 20}; at most 12 sets.
-- Returns one entry per set: null when we know none of its traits, else {"used": [...], "games": [[app id, similarity], ...]}.
create function lab_similar(payload jsonb) returns jsonb
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare lim integer := least(greatest(coalesce((payload ->> 'limit')::int, 20), 1), 40); out jsonb;
begin
    if not is_dashboard_user() then raise exception 'not allowed' using errcode = '42501'; end if;
    if jsonb_typeof(payload -> 'sets') is distinct from 'array' or jsonb_array_length(payload -> 'sets') > 12 then raise exception 'sets: a list of at most 12 trait lists' using errcode = '22023'; end if;
    with sets as (select ord, array(select jsonb_array_elements_text(s) limit 12) ks from jsonb_array_elements(payload -> 'sets') with ordinality x(s, ord)),
    q as (select s.ord, array_agg(v.attr_key order by v.attr_key) used, l2_normalize(sum(v.vec)) as vec from sets s join lab_vectors v on v.attr_key = any (s.ks) and v.attr_key <> '_mean' group by s.ord),
    e as materialized (select e.app_id, e.embedding - m.vec as z from intel_embeddings e join lab_vectors m on m.attr_key = '_mean' and m.model = e.model),
    r as (select q.ord, q.used, n.app_id, n.sim from q cross join lateral (select e.app_id, round((1 - (e.z <=> q.vec))::numeric, 3) sim from e order by e.z <=> q.vec limit lim) n)
    select jsonb_agg((select jsonb_build_object('used', to_jsonb(r.used), 'games', jsonb_agg(jsonb_build_array(r.app_id, r.sim) order by r.sim desc, r.app_id)) from r where r.ord = s.ord group by r.used) order by s.ord) into out from sets s;
    return coalesce(out, '[]');
end $$;

-- ---------------------------------------------------------------------------
-- 2. The user's own things
-- ---------------------------------------------------------------------------
create table lab_profiles (
    profile_id bigint generated always as identity primary key,
    user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
    name       text not null check (char_length(btrim(name)) between 1 and 80),
    data       jsonb not null check (jsonb_typeof(data) = 'object' and pg_column_size(data) < 20000),
    active     boolean not null default false,
    updated_at timestamptz not null default now(),
    unique (user_id, name)
);
create unique index on lab_profiles (user_id) where active;

create table lab_concepts (
    concept_id bigint generated always as identity primary key,
    user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
    title      text not null check (char_length(btrim(title)) between 1 and 120),
    status     text not null default 'interested' check (status in ('generated', 'interested', 'researching', 'prototype_candidate', 'prototyping', 'testing', 'in_development', 'archived')),
    favorite   boolean not null default false,
    note       text check (char_length(note) <= 8000),
    tags       text[] not null default '{}' check (cardinality(tags) <= 12 and char_length(array_to_string(tags, ',')) <= 400),
    links      jsonb not null default '[]' check (jsonb_typeof(links) = 'array' and pg_column_size(links) < 20000),   -- evidence, games and notes the user attached
    design     jsonb not null check (jsonb_typeof(design) = 'object' and pg_column_size(design) < 60000),
    report     jsonb not null default '{}' check (pg_column_size(report) < 60000),                                    -- evidence as it was on that day
    origin     jsonb not null default '{}' check (pg_column_size(origin) < 8000),                                     -- mode, seed, rules, day of the data
    locked     text[] not null default '{}' check (cardinality(locked) <= 60),
    version    integer not null default 1,
    change     text check (char_length(change) <= 200),                                                              -- why this version differs from the last
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (user_id, concept_id)
);
create index on lab_concepts (user_id, updated_at desc);

-- Every earlier design. Written by the trigger only; nobody can rewrite history.
create table lab_versions (
    concept_id bigint not null,
    user_id    uuid not null,
    version    integer not null,
    title      text not null,
    design     jsonb not null,
    change     text,
    created_at timestamptz not null default now(),
    primary key (concept_id, version),
    foreign key (user_id, concept_id) references lab_concepts (user_id, concept_id) on delete cascade
);
create index on lab_versions (user_id, concept_id);

-- A test with people. Failed tests stay: there is no right to delete one, and an idea with tests can only be archived.
create table lab_experiments (
    experiment_id bigint generated always as identity primary key,
    user_id       uuid not null default auth.uid() references auth.users (id) on delete cascade,
    concept_id    bigint not null,
    concept_version integer not null default 1,
    name          text not null check (char_length(btrim(name)) between 1 and 120),
    plan          jsonb not null default '{}' check (jsonb_typeof(plan) = 'object' and pg_column_size(plan) < 20000),       -- hypothesis, method, metric, target, sample
    results       jsonb not null default '{}' check (jsonb_typeof(results) = 'object' and pg_column_size(results) < 40000), -- only what the user typed or imported
    interpretation text check (char_length(interpretation) <= 4000),
    decision      text check (decision in ('continue', 'iterate', 'simplify', 'pivot', 'archive')),
    created_at    timestamptz not null default now(),
    updated_at    timestamptz not null default now(),
    foreign key (user_id, concept_id) references lab_concepts (user_id, concept_id)
);
create index on lab_experiments (user_id, concept_id);

create function lab_concept_change() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
    if new.user_id <> old.user_id then raise exception 'An idea keeps its owner'; end if;
    new.updated_at := now(); new.created_at := old.created_at; new.version := old.version;
    if new.design is distinct from old.design then
        insert into lab_versions (concept_id, user_id, version, title, design, change, created_at) values (old.concept_id, old.user_id, old.version, old.title, old.design, old.change, old.updated_at);
        new.version := old.version + 1;
    else new.change := old.change;
    end if;
    if new.status <> old.status then insert into preference_events (user_id, kind, ref, action) values (old.user_id, 'concept', old.concept_id::text, 'status_' || new.status); end if;
    if new.favorite <> old.favorite then insert into preference_events (user_id, kind, ref, action) values (old.user_id, 'concept', old.concept_id::text, case when new.favorite then 'favorite' else 'favorite_off' end); end if;
    return new;
end $$;
create trigger lab_concepts_change before update on lab_concepts for each row execute function lab_concept_change();

create function lab_experiment_change() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
    if new.user_id <> old.user_id or new.concept_id <> old.concept_id then raise exception 'A test stays with its idea'; end if;
    new.updated_at := now(); new.created_at := old.created_at;
    return new;
end $$;
create trigger lab_experiments_change before update on lab_experiments for each row execute function lab_experiment_change();

-- "More like this" and "less like this": taste, kept apart from the market data. Nothing learns from it yet.
create table lab_feedback (
    feedback_id bigint generated always as identity primary key,
    user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
    action     text not null check (action in ('more', 'less')),
    traits     text[] not null check (cardinality(traits) between 1 and 12),
    created_at timestamptz not null default now()
);
create index on lab_feedback (user_id, created_at);

-- ---------------------------------------------------------------------------
-- 3. Access
-- ---------------------------------------------------------------------------
do $$
declare t text; svc boolean := exists (select 1 from pg_roles where rolname = 'service_role');
begin
    alter table lab_vectors enable row level security;
    revoke all on lab_vectors from public, anon, authenticated;
    if svc then revoke all on lab_vectors from service_role; end if;
    foreach t in array array['lab_profiles', 'lab_concepts', 'lab_versions', 'lab_experiments', 'lab_feedback'] loop
        execute format('alter table %I enable row level security', t);
        execute format('create policy own_rows on %I for all to authenticated using (user_id = (select auth.uid()) and (select is_dashboard_user())) with check (user_id = (select auth.uid()) and (select is_dashboard_user()))', t);
        execute format('revoke all on %I from public, anon, authenticated', t);
        if svc then execute format('revoke all on %I from service_role', t); end if;
    end loop;
    grant select, insert, update, delete on lab_profiles, lab_concepts to authenticated;
    grant select, insert, update on lab_experiments to authenticated;
    grant select, insert, delete on lab_feedback to authenticated;
    grant select on lab_versions to authenticated;
    revoke all on function lab_refresh(jsonb), lab_similar(jsonb), lab_concept_change(), lab_experiment_change() from public, anon, authenticated;
    grant execute on function lab_similar(jsonb) to authenticated;
    if svc then grant execute on function lab_refresh(jsonb) to service_role; end if;
end $$;

commit;
