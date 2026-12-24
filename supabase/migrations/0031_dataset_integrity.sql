-- What was known when, checks, the daily review queue, imports and the Data Health report (Phase 3C.8, docs/DATASET.md).
begin;

-- ---------------------------------------------------------------------------
-- 1. Taxonomy: definitions with examples, and a log of its versions
-- ---------------------------------------------------------------------------
alter table intel_taxonomy add column role text, add column examples_yes text[] not null default '{}', add column examples_no text[] not null default '{}',
    add column synonyms text[] not null default '{}', add column evidence_rule text;
create table taxonomy_versions (
    version    text primary key,
    first_used timestamptz not null default now(),
    attributes int not null,
    added      text[] not null,
    removed    text[] not null,
    changed    text[] not null,
    keys       text[] not null
);
insert into taxonomy_versions (version, first_used, attributes, added, removed, changed, keys)
select coalesce((select substring(model_version from 'tax:([0-9a-f]+)') from intel_runs where status = 'success' order by run_id desc limit 1), 'before 0031'),
       coalesce((select min(started_at) from intel_runs where status = 'success' and model_version = (select model_version from intel_runs where status = 'success' order by run_id desc limit 1)), now()),
       count(*), '{}', '{}', '{}', coalesce(array_agg(attr_key order by attr_key), '{}') from intel_taxonomy where active;

do $$
declare src text := pg_get_functiondef('intel_sync_taxonomy(jsonb)'::regprocedure); was text;
begin
    was := '-- parents first';
    if position(was in src) = 0 then raise exception 'intel_sync_taxonomy has another form than expected'; end if;
    src := replace(src, was, $q$if payload ? 'version' then      -- compared with the version before it, before anything is overwritten
        insert into taxonomy_versions (version, attributes, added, removed, changed, keys)
        select payload->>'version', cardinality(k.now), array(select unnest(k.now) except select unnest(k.was) order by 1), array(select unnest(k.was) except select unnest(k.now) order by 1),
               array(select t.attr_key from intel_taxonomy t join jsonb_array_elements(payload->'attributes') x on x->>'key' = t.attr_key
                     where t.active and (t.label, t.dimension, t.prompts, t.keywords, t.official_tags) is distinct from (x->>'label', x->>'dimension',
                           coalesce((select array_agg(q) from jsonb_array_elements_text(x->'prompts') q), '{}'), coalesce((select array_agg(q) from jsonb_array_elements_text(x->'keywords') q), '{}'),
                           coalesce((select array_agg(q) from jsonb_array_elements_text(x->'official_tags') q), '{}')) order by 1), k.now
        from (select array(select x->>'key' from jsonb_array_elements(payload->'attributes') x order by 1) now, coalesce((select keys from taxonomy_versions order by first_used desc limit 1), '{}') was) k
        on conflict (version) do nothing;
    end if;
    -- parents first$q$);
    was := 'update intel_taxonomy set active = false';
    if position(was in src) = 0 then raise exception 'intel_sync_taxonomy has another form than expected (inactive)'; end if;
    execute replace(src, was, $q$update intel_taxonomy t set role = d.j->>'role', evidence_rule = d.j->>'evidence_rule',
        examples_yes = coalesce((select array_agg(q) from jsonb_array_elements_text(d.j->'examples_yes') q), '{}'), examples_no = coalesce((select array_agg(q) from jsonb_array_elements_text(d.j->'examples_no') q), '{}'),
        synonyms = coalesce((select array_agg(q) from jsonb_array_elements_text(d.j->'synonyms') q), '{}')
    from jsonb_array_elements(payload->'attributes') d(j) where t.attr_key = d.j->>'key';
    update intel_taxonomy set active = false$q$);
end $$;

-- ---------------------------------------------------------------------------
-- 2. What we knew about each game, and when. Rows are written once a day and never rewritten afterwards.
-- ---------------------------------------------------------------------------
create table attr_ids (id smallint generated always as identity primary key, attr_key text not null unique);
create table trait_versions (
    concept_id bigint not null,
    known_from date not null,            -- the day we worked it out, not the day it became true
    known_to   date,                     -- first day it no longer held; null = current
    genre      smallint,
    confirmed  smallint[] not null,      -- store or person
    supported  smallint[] not null,      -- confirmed plus what the evidence rule accepts from the AI
    taxonomy   text,
    primary key (concept_id, known_from),
    check (known_to is null or known_to > known_from)
);
create index trait_versions_current on trait_versions (concept_id) where known_to is null;

create function trait_versions_guard() returns trigger language plpgsql as $$
begin
    if tg_op = 'DELETE' then raise exception 'trait history is not deleted'; end if;
    if old.known_to is not null then raise exception 'a closed trait version is not changed'; end if;
    if old.known_from < (now() at time zone 'UTC')::date and (new.genre, new.confirmed, new.supported, new.known_from) is distinct from (old.genre, old.confirmed, old.supported, old.known_from) then
        raise exception 'a trait version of an earlier day is not changed';
    end if;
    return new;
end $$;
create trigger trait_versions_guard before update or delete on trait_versions for each row execute function trait_versions_guard();

create function trait_snapshot(payload jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare today date := (now() at time zone 'UTC')::date; tax text := (select version from taxonomy_versions order by first_used desc limit 1); a int; b int; c int;
begin
    insert into attr_ids (attr_key) select k from (select distinct attr_key k from mech_items union select main_genre from mech_concepts where main_genre is not null) x order by k on conflict do nothing;
    drop table if exists tv;
    create temp table tv on commit drop as
    select m.concept_id, g.id genre, coalesce(array_agg(i.id order by i.id) filter (where t.evidence = 'confirmed'), '{}') confirmed, coalesce(array_agg(i.id order by i.id) filter (where i.id is not null), '{}') supported
    from mech_concepts m left join mech_items t using (concept_id) left join attr_ids i on i.attr_key = t.attr_key left join attr_ids g on g.attr_key = m.main_genre group by 1, 2;
    create unique index on tv (concept_id);
    analyze tv;
    update trait_versions v set genre = n.genre, confirmed = n.confirmed, supported = n.supported, taxonomy = tax from tv n          -- a second run on the same day
    where v.concept_id = n.concept_id and v.known_to is null and v.known_from = today and (v.genre, v.confirmed, v.supported) is distinct from (n.genre, n.confirmed, n.supported);
    get diagnostics a = row_count;
    update trait_versions v set known_to = today
    where v.known_to is null and v.known_from < today and not exists (select 1 from tv n where n.concept_id = v.concept_id and (n.genre, n.confirmed, n.supported) is not distinct from (v.genre, v.confirmed, v.supported));
    get diagnostics b = row_count;
    insert into trait_versions (concept_id, known_from, genre, confirmed, supported, taxonomy)
    select n.concept_id, today, n.genre, n.confirmed, n.supported, tax from tv n where not exists (select 1 from trait_versions v where v.concept_id = n.concept_id and v.known_to is null);
    get diagnostics c = row_count;
    return jsonb_build_object('new_versions', c, 'closed', b, 'same_day_updates', a, 'games', (select count(*) from tv));
end $$;

-- Point in time: what we knew at the end of a day. Days before the first version have no answer, and none is made up.
create function traits_known_on(payload jsonb) returns table (concept_id bigint, genre text, confirmed text[], supported text[])
language sql stable security definer set search_path = public, pg_temp as $$
    select v.concept_id, g.attr_key, array(select a.attr_key from attr_ids a where a.id = any (v.confirmed) order by 1), array(select a.attr_key from attr_ids a where a.id = any (v.supported) order by 1)
    from trait_versions v left join attr_ids g on g.id = v.genre
    where v.known_from <= (payload->>'day')::date and (v.known_to is null or v.known_to > (payload->>'day')::date) and v.concept_id > coalesce((payload->>'after')::bigint, 0)
    order by v.concept_id limit least(coalesce((payload->>'limit')::int, 1000), 1000)
$$;

-- Does anything stored for a past day use knowledge from later? Every number must be 0.
create function leakage_checks(payload jsonb) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
    with st as (select min(known_from) d from trait_versions),
    first_known as (select v.concept_id, a.attr_key, min(v.known_from) d from trait_versions v join attr_ids a on a.id = any (v.supported) group by 1, 2)
    select jsonb_build_object(
        'outcome_before_its_day', (select count(*) from training_outcomes where outcome_date < obs_date + horizon),
        'label_before_its_day', (select count(*) from training_horizons where state = 'labelled' and (labelled_at at time zone 'UTC')::date < matures_on),
        'game_not_known_yet', (select count(*) from training_games g join apps a using (app_id) where (a.first_seen_at at time zone 'UTC')::date > g.obs_date),
        'trait_known_only_later', (select count(*) from training_games g cross join st join mech_concept_map m using (app_id) cross join lateral unnest(g.traits) t join first_known f on f.concept_id = m.concept_id and f.attr_key = t
                                   where g.obs_date >= st.d and f.d > g.obs_date),
        'score_uses_later_data', (select count(*) from score_runs where (data_until at time zone 'UTC')::date > calc_date),
        'trend_uses_later_data', (select count(*) from trend_runs where day > (created_at at time zone 'UTC')::date),
        'forecast_for_a_past_day', (select count(*) from trend_forecasts where target_day <= made_on),
        'trait_versions_overlap', (select count(*) from (select known_to, lead(known_from) over (partition by concept_id order by known_from) n from trait_versions) x where n is not null and (known_to is null or known_to > n)),
        'trait_version_in_future', (select count(*) from trait_versions where known_from > (now() at time zone 'UTC')::date));
$$;

-- The forecast test uses the shares that were written down on each day, not today's view of the past.
do $$
declare src text := pg_get_functiondef('trend_context(jsonb)'::regprocedure); was text := '''improved'', (select coalesce(jsonb_agg';
begin
    if position(was in src) = 0 then raise exception 'trend_context has another form than expected'; end if;
    execute replace(src, was, '''recorded'', (select coalesce(jsonb_object_agg(i.seg_key, h), ''{}'') from (select seg_id, jsonb_agg(jsonb_build_array(day, share) order by day) h from trend_days
            where day > (now() at time zone ''UTC'')::date - 180 group by 1 having count(*) >= 28) x join trend_ids i using (seg_id) where i.seg_key like ''all|%''),
        ' || was);
end $$;

-- ---------------------------------------------------------------------------
-- 3. Daily review queue. The random part measures accuracy and is never learned from; the other part is chosen
--    because an answer helps most, is learned from, and says nothing about accuracy.
-- ---------------------------------------------------------------------------
insert into dataset_config values
    ('review_random_per_day', 5, 'Randomly drawn games a day (accuracy check)'),
    ('review_active_per_day', 10, 'Games a day where an answer helps most (learning)'),
    ('review_min_sample', 30, 'Randomly drawn games that must be answered before accuracy figures are shown');
alter table intel_reviews drop constraint intel_reviews_decision_check;
alter table intel_reviews add constraint intel_reviews_decision_check check (decision in ('approve', 'reject', 'add', 'clear', 'unknown'));

create table review_queue (
    app_id    bigint primary key references apps (app_id) on delete cascade,
    day       date not null,
    purpose   text not null check (purpose in ('random', 'active')),
    position  int not null,
    reason    text not null,
    chance    numeric,                   -- random part: chance of being drawn on that day
    status    text not null default 'open' check (status in ('open', 'done', 'skipped', 'unknown')),
    acted_at  timestamptz,
    acted_by  uuid
);

create function review_queue_build(payload jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare today date := (now() at time zone 'UTC')::date; cfg jsonb := (select jsonb_object_agg(key, value) from dataset_config); pool int; want int; a int; b int;
begin
    delete from review_queue where purpose = 'active' and (status = 'open' and day < today or status = 'skipped' and day < today - 30);
    drop table if exists rq;
    create temp table rq on commit drop as       -- one listing per game: the one with an English description if there is one
    select distinct on (c.concept_id) c.concept_id, d.app_id from mech_concepts c join app_description_any d on d.app_id = any (c.app_ids)
    where length(d.body) >= 80 and not exists (select 1 from intel_verified_games v where v.app_id = any (c.app_ids)) and not exists (select 1 from review_queue q where q.app_id = any (c.app_ids))
      and not exists (select 1 from intel_reviews r where r.app_id = any (c.app_ids))
    order by c.concept_id, (d.lang = 'en') desc, d.app_id;
    select count(*) into pool from rq;
    want := (cfg->>'review_random_per_day')::int - (select count(*) from review_queue where purpose = 'random' and status = 'open');      -- unanswered ones stay: dropping them would bend the sample
    insert into review_queue (app_id, day, purpose, position, reason, chance)
    select app_id, today, 'random', row_number() over (order by md5(app_id || 'v' || today)), 'Drawn at random to check how often the AI is right.', round(want::numeric / nullif(pool, 0), 6)
    from rq order by md5(app_id || 'v' || today) limit greatest(want, 0);
    get diagnostics a = row_count;
    want := (cfg->>'review_active_per_day')::int - (select count(*) from review_queue where purpose = 'active' and day = today);
    insert into review_queue (app_id, day, purpose, position, reason)
    select rq.app_id, today, 'active', 100 + v.position, coalesce(array_to_string(v.reasons, ' '), 'An answer here helps most.')
    from intel_verification_queue v join rq on rq.concept_id = v.concept_id where not exists (select 1 from review_queue q where q.app_id = rq.app_id)
    order by v.position limit greatest(want, 0)
    on conflict do nothing;
    get diagnostics b = row_count;
    return jsonb_build_object('random_added', a, 'active_added', b, 'pool', pool, 'open', (select count(*) from review_queue where status = 'open'));
end $$;

do $$
declare src text; was text;
begin
    src := pg_get_functiondef('intel_labels(jsonb)'::regprocedure);
    was := 'where decision <> ''clear''';
    if position(was in src) = 0 then raise exception 'intel_labels has another form than expected'; end if;
    -- "not sure" is not a no, and the randomly drawn games are kept out of training
    execute replace(src, was, 'where decision not in (''clear'', ''unknown'') and app_id not in (select q.app_id from review_queue q where q.purpose = ''random'')');
    src := pg_get_functiondef('intel_review(jsonb)'::regprocedure);
    was := 'v_val := (abs(hashtext(''intel-validation:'' || v_app::text)) % 100) < coalesce(v_pct, 25);';
    if position(was in src) = 0 then raise exception 'intel_review has another form than expected'; end if;
    -- accuracy is measured on the random draw only: a game somebody chose to open is not a fair sample
    execute replace(src, was, 'v_val := exists (select 1 from review_queue q where q.app_id = v_app and q.purpose = ''random'');');
end $$;

create function quick_review_cards(payload jsonb) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
    select case when not is_dashboard_user() then null else jsonb_build_object(
        'can_review', can_review_intel(),
        'done_today', (select count(*) from review_queue where status <> 'open' and (acted_at at time zone 'UTC')::date = (now() at time zone 'UTC')::date),
        'random_done', (select count(*) from review_queue where purpose = 'random' and status = 'done'), 'random_needed', (select value from dataset_config where key = 'review_min_sample'),
        'active_done', (select count(*) from review_queue where purpose = 'active' and status = 'done'),
        'cards', (select coalesce(jsonb_agg(to_jsonb(x) order by x.position), '[]') from (
            select q.app_id, q.purpose, q.reason, q.position, a.store_id, a.store_app_id, coalesce(n.canonical_name, n.en_name, n.original_name, a.store_app_id) as name,
                   coalesce((select m.url from app_media m where m.app_id = q.app_id and m.kind in ('icon_large', 'icon') order by (m.kind = 'icon_large') desc limit 1),
                            (select s.raw->>'icon_url' from app_snapshots s where s.app_id = q.app_id and s.raw ? 'icon_url' order by s.collected_at desc limit 1)) as icon,
                   (select t.original_genre from cache_genre_main t where t.app_id = q.app_id) as genre, d.lang, left(d.body, 1500) as description,
                   -- for the random part the suggestions come without the AI's certainty, so that they do not steer the answer
                   (select coalesce(jsonb_agg(jsonb_build_object('attr_key', g.attr_key, 'label', g.label, 'dimension', g.dimension, 'official', g.official, 'methods', case when q.purpose = 'active' then g.methods end,
                            'confidence', case when q.purpose = 'active' then g.confidence end, 'evidence', case when q.purpose = 'active' or g.evidence not like '%closest to:%' then g.evidence end) order by g.dimension desc, g.official desc, cardinality(g.methods) desc, g.attr_key), '[]')
                    from (select v.attr_key, v.label, v.dimension, bool_or(v.pri = 2) official, array_agg(distinct v.method) methods, max(v.calibrated_confidence) confidence,
                                 (array_agg(v.evidence_text order by v.pri, (v.method = 'keyword') desc))[1] evidence
                          from intel_game_attributes v where v.app_id = q.app_id and v.dimension in ('mechanic', 'core_loop') group by 1, 2, 3) g) as suggestions
            from review_queue q join apps a on a.app_id = q.app_id left join cache_app_names n on n.app_id = q.app_id left join app_description_any d on d.app_id = q.app_id
            where q.status = 'open' order by q.position, q.app_id limit least(coalesce((payload->>'limit')::int, 20), 40)) x)) end
$$;

create function quick_review_submit(payload jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_app bigint := (payload->>'app_id')::bigint; act text := payload->>'action'; n int;
begin
    if not can_review_intel() then raise exception 'not allowed to review classifications' using errcode = '42501'; end if;
    if act not in ('done', 'skipped', 'unknown') then raise exception 'action must be done, skipped or unknown' using errcode = '22023'; end if;
    if not exists (select 1 from review_queue where app_id = v_app) then raise exception 'game % is not in the review queue', v_app using errcode = '22023'; end if;
    if act = 'done' then
        if jsonb_array_length(coalesce(payload->'decisions', '[]')) = 0 and not coalesce((payload->>'complete')::boolean, false) then raise exception 'no answer given' using errcode = '22023'; end if;
        perform intel_review(jsonb_build_object('app_id', v_app, 'decisions', coalesce(payload->'decisions', '[]'), 'fully_reviewed', coalesce((payload->>'complete')::boolean, false), 'dimensions', '["mechanic", "core_loop"]'::jsonb));
    end if;
    update review_queue set status = act, acted_at = now(), acted_by = auth.uid() where app_id = v_app;
    get diagnostics n = row_count;
    return jsonb_build_object('saved', n, 'open', (select count(*) from review_queue where status = 'open'));
end $$;

-- ---------------------------------------------------------------------------
-- 4. Imports: look first, keep the original values, undo a whole file
-- ---------------------------------------------------------------------------
create table import_batches (
    batch_id    int generated always as identity primary key,
    kind        text not null check (kind in ('figures', 'games')),
    file_name   text not null,
    source      text not null,
    source_url  text,
    licence     text not null check (licence in ('own_research', 'public_domain', 'cc0', 'cc_by', 'cc_by_sa', 'permission', 'licensed_private')),
    licence_note text,
    status      text not null default 'imported' check (status in ('imported', 'undone')),
    counts      jsonb not null default '{}',
    created     jsonb not null default '{}',    -- numbers of the records this file created; only these are removed on undo
    imported_at timestamptz not null default now(),
    imported_by uuid,
    undone_at   timestamptz
);
create table import_rows (               -- a games file: every row as it was, next to our own data and never inside it
    row_id       bigint generated always as identity primary key,
    batch_id     int not null references import_batches (batch_id),
    row_no       int not null,
    title        text,
    developer    text,
    apple_id     text,
    package_name text,
    original     jsonb not null,         -- original values and units, untouched
    app_id       bigint references apps (app_id),
    match_basis  text check (match_basis in ('store_id', 'title_and_developer', 'title')),
    match_status text not null check (match_status in ('matched', 'suggested', 'confirmed', 'rejected', 'none')),
    decided_at   timestamptz,
    unique (batch_id, row_no),
    check (match_status in ('none') or app_id is not null)
);
create index import_rows_app on import_rows (app_id) where app_id is not null;
insert into dataset_config values ('import_max_rows', 2000, 'Most rows of one games file');

create function import_match(payload jsonb) returns table (row_no int, title text, developer text, apple_id text, package_name text, original jsonb, app_id bigint, match_basis text, match_status text, problem text)
language sql stable security definer set search_path = public, pg_temp as $$
    with r as (
        select o.ordinality::int row_no, o.value j, nullif(trim(o.value->>'title'), '') title, nullif(trim(o.value->>'developer'), '') developer,
               substring(o.value->>'apple_id' from '^(?:id)?([0-9]{6,12})$') apple_id, substring(o.value->>'package_name' from '^([A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z0-9_]+)+)$') package_name
        from jsonb_array_elements(coalesce(payload->'rows', '[]')) with ordinality o),
    x as (select r.*, coalesce((select a.app_id from apps a where a.store_id = 'apple_app_store' and a.store_app_id = r.apple_id), (select a.app_id from apps a where a.store_id = 'google_play' and a.store_app_id = r.package_name)) by_id from r),
    n as materialized (select name_key(c.name) k, c.app_id, min(name_key(c.developer)) d from cache_app_profile c where c.name is not null group by 1, 2),
    t as (select distinct on (x.row_no) x.row_no, n.app_id, (n.d is not null and n.d = name_key(x.developer)) dev from x join n on n.k = name_key(x.title)
          where x.by_id is null and x.title is not null and length(name_key(x.title)) >= 3 order by x.row_no, (n.d is not null and n.d = name_key(x.developer)) desc, n.app_id)
    select x.row_no, x.title, x.developer, x.apple_id, x.package_name, x.j, coalesce(x.by_id, t.app_id), case when x.by_id is not null then 'store_id' when t.dev then 'title_and_developer' when t.app_id is not null then 'title' end,
           case when x.by_id is not null then 'matched' when t.app_id is not null then 'suggested' else 'none' end,
           case when x.title is null and x.apple_id is null and x.package_name is null then 'no title and no store id'
                when length(x.j::text) > 4000 then 'row is too long'
                when x.j->>'apple_id' <> '' and x.apple_id is null then 'App Store id is not a number'
                when x.j->>'package_name' <> '' and x.package_name is null then 'package name is not valid' 
                when row_number() over (partition by coalesce(x.apple_id, x.package_name, lower(x.title) || '|' || coalesce(lower(x.developer), '')) order by x.row_no) > 1 then 'same game twice in the file' end
    from x left join t using (row_no)
$$;

create function import_licence_problem(licence text) returns text language sql immutable as $$
    select case when licence in ('own_research', 'public_domain', 'cc0', 'cc_by', 'cc_by_sa', 'permission', 'licensed_private') then null
                when licence = 'cc_by_nc' then 'Non-commercial licence: needs a decision of the project first.' else 'The licence is not known. Find it out before importing.' end
$$;

-- Nothing is stored: figures are run through the real import and taken back, games are only compared.
create function import_preview(payload jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r jsonb; size bigint; st jsonb := storage_status('{}'); lim int := (select value from dataset_config where key = 'import_max_rows');
begin
    if not can_import_external() then raise exception 'not authorized to import external data' using errcode = '42501'; end if;
    if payload->>'kind' = 'figures' then
        begin
            r := import_external_dataset(payload->'data');
            raise exception 'preview only' using errcode = 'PV001';
        exception when sqlstate 'PV001' then null; end;
        size := length((payload->'data')::text);
    else
        if jsonb_array_length(coalesce(payload->'rows', '[]')) > lim then raise exception 'at most % rows per file', lim using errcode = '22023'; end if;
        select jsonb_build_object('rows', count(*), 'usable', count(*) filter (where problem is null), 'problems', count(*) filter (where problem is not null), 'duplicates', count(*) filter (where problem = 'same game twice in the file'),
                   'without_store_id', count(*) filter (where apple_id is null and package_name is null), 'matched', count(*) filter (where problem is null and match_status = 'matched'),
                   'suggested', count(*) filter (where problem is null and match_status = 'suggested'), 'unknown_game', count(*) filter (where problem is null and match_status = 'none'),
                   'already_imported', count(*) filter (where exists (select 1 from import_rows i join import_batches b using (batch_id) where b.status = 'imported' and i.original = m.original)),
                   'examples', coalesce((jsonb_agg(jsonb_build_object('row', row_no, 'title', title, 'problem', problem, 'match', match_status, 'basis', match_basis, 'app_id', app_id) order by (problem is null), row_no) filter (where row_no <= 200)), '[]')),
               coalesce(sum(length(original::text) + 150), 0)
        into r, size from import_match(payload) m;
    end if;
    return r || jsonb_build_object('kind', payload->>'kind', 'bytes', size, 'storage', st, 'licence_problem', import_licence_problem(payload->>'licence'), 'fits', (st->>'bytes')::numeric + size < (st->>'limit_bytes')::numeric * 0.85);
end $$;

create function import_run(payload jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare p text := import_licence_problem(payload->>'licence'); r jsonb; b int; m0 bigint; r0 bigint; g0 bigint; n int; lim int := (select value from dataset_config where key = 'import_max_rows');
begin
    if not can_import_external() then raise exception 'not authorized to import external data' using errcode = '42501'; end if;
    if p is not null then raise exception '%', p using errcode = '22023'; end if;
    if length(coalesce(trim(payload->>'source'), '')) < 2 then raise exception 'say where the file comes from' using errcode = '22023'; end if;
    if (storage_status('{}')->>'pct')::numeric >= 85 then raise exception 'the database is over 85 %% of its plan: no imports' using errcode = '22023'; end if;
    insert into import_batches (kind, file_name, source, source_url, licence, licence_note, imported_by)
    values (payload->>'kind', coalesce(payload->>'file_name', 'file'), left(payload->>'source', 300), nullif(payload->>'source_url', ''), payload->>'licence', nullif(left(payload->>'licence_note', 500), ''), auth.uid()) returning batch_id into b;
    if payload->>'kind' = 'figures' then
        lock table external_reports, external_metrics, game_releases in share row exclusive mode;        -- so that "created by this file" is exact
        select coalesce(max(metric_id), 0) into m0 from external_metrics; select coalesce(max(report_id), 0) into r0 from external_reports; select coalesce(max(release_id), 0) into g0 from game_releases;
        r := import_external_dataset(payload->'data');
        update import_batches set counts = r - 'rejected', created = jsonb_build_object('metrics', (select coalesce(jsonb_agg(metric_id), '[]') from external_metrics where metric_id > m0),
            'reports', (select coalesce(jsonb_agg(report_id), '[]') from external_reports where report_id > r0), 'releases', (select coalesce(jsonb_agg(release_id), '[]') from game_releases where release_id > g0)) where batch_id = b;
    else
        if jsonb_array_length(coalesce(payload->'rows', '[]')) > lim then raise exception 'at most % rows per file', lim using errcode = '22023'; end if;
        insert into import_rows (batch_id, row_no, title, developer, apple_id, package_name, original, app_id, match_basis, match_status)
        select b, x.row_no, x.title, x.developer, x.apple_id, x.package_name, x.original, x.app_id, x.match_basis, x.match_status from import_match(payload) x where x.problem is null;
        get diagnostics n = row_count;
        if n = 0 then raise exception 'no usable rows' using errcode = '22023'; end if;
        r := jsonb_build_object('rows', n, 'left_out', jsonb_array_length(payload->'rows') - n);
        update import_batches set counts = r where batch_id = b;
    end if;
    return r || jsonb_build_object('batch_id', b);
end $$;

create function import_undo(payload jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare b import_batches; n int := 0; k int;
begin
    if not can_import_external() then raise exception 'not authorized to import external data' using errcode = '42501'; end if;
    select * into b from import_batches where batch_id = (payload->>'batch_id')::int and status = 'imported' for update;
    if b.batch_id is null then raise exception 'no such import to undo' using errcode = '22023'; end if;
    delete from external_metrics where metric_id in (select x::bigint from jsonb_array_elements_text(coalesce(b.created->'metrics', '[]')) x);
    get diagnostics k = row_count; n := n + k;
    delete from game_releases where release_id in (select x::bigint from jsonb_array_elements_text(coalesce(b.created->'releases', '[]')) x);
    get diagnostics k = row_count; n := n + k;
    delete from external_reports r where report_id in (select x::bigint from jsonb_array_elements_text(coalesce(b.created->'reports', '[]')) x)
        and not exists (select 1 from external_metrics m where m.report_id = r.report_id) and not exists (select 1 from game_release_sources s where s.report_id = r.report_id);
    get diagnostics k = row_count; n := n + k;
    delete from import_rows where batch_id = b.batch_id;
    get diagnostics k = row_count; n := n + k;
    update import_batches set status = 'undone', undone_at = now() where batch_id = b.batch_id;
    return jsonb_build_object('removed', n);
end $$;

create function import_decide(payload jsonb) returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare n int;
begin
    if not can_import_external() then raise exception 'not authorized to import external data' using errcode = '42501'; end if;
    if payload->>'decision' not in ('confirmed', 'rejected') then raise exception 'decision must be confirmed or rejected' using errcode = '22023'; end if;
    update import_rows set match_status = payload->>'decision', decided_at = now() where row_id = (payload->>'row_id')::bigint and match_status in ('suggested', 'confirmed', 'rejected');
    get diagnostics n = row_count;
    return n;
end $$;

-- What each outside figure may be used for. None of them enters a score: they are one source's estimates for one period.
create view external_metric_audit with (security_invoker = true) as
select m.metric_id, m.metric_name, m.subject_kind, coalesce(m.game_name, m.subject) subject, m.period_start, m.period_end, m.data_class,
       case when m.metric_type = 'industry_benchmark' then 'benchmark' when m.subject_kind = 'game' and m.match_status = 'matched_verified' then 'game_context'
            when m.subject_kind = 'game' then 'waiting_for_match' else 'market_context' end as use,
       false as in_scores,
       case when m.metric_type = 'industry_benchmark' then 'Measured in the provider''s own customer sample. A yardstick for a retention goal, not a market figure.'
            when m.subject_kind = 'game' and m.match_status = 'matched_verified' then 'Shown on the game''s page. One source''s estimate for one period.'
            when m.subject_kind = 'game' then 'Named by title only. Needs your confirmation before it is shown with a game.'
            else 'Background for a market or genre. Its genre borders and countries differ from ours, so it is not compared with our charts.' end as reason
from external_metrics m;

-- Language labels of stored descriptions (the texts themselves never change). Latin-script texts were labelled by
-- their letters only, so some Italian descriptions counted as English.
create function text_labels_page(payload jsonb) returns table (text_id bigint, lang text, body text)
language sql stable security definer set search_path = public, pg_temp as $$
    select t.text_id, t.lang, left(t.body, 1500) from app_texts t where t.field = 'description' and t.lang in ('en', 'und') and t.text_id > coalesce((payload->>'after')::bigint, 0) order by t.text_id limit 500
$$;
create function relabel_texts(payload jsonb) returns int
language sql security definer set search_path = public, pg_temp as $$
    with x as (update app_texts t set lang = r->>'lang' from jsonb_array_elements(payload->'rows') r
               where t.text_id = (r->>'text_id')::bigint and t.lang in ('en', 'und') and t.lang is distinct from r->>'lang'
                 and not exists (select 1 from app_texts o where o.app_id = t.app_id and o.field = t.field and o.lang = r->>'lang' and o.content_hash = t.content_hash) returning 1)
    select count(*)::int from x
$$;

-- ---------------------------------------------------------------------------
-- 5. Daily checks. One open row per problem: it is reported once, stays while it lasts and is closed when it is gone.
-- ---------------------------------------------------------------------------
create table quality_checks (check_key text primary key, label text not null, help text not null, level text not null check (level in ('problem', 'warning', 'note')));
insert into quality_checks values
    ('duplicate_ids', 'Same store id twice', 'Two records for one store page would count a game twice.', 'problem'),
    ('conflicting_links', 'One game linked to two', 'An iOS game linked to several Android games, or the other way round.', 'problem'),
    ('release_dates', 'Impossible release dates', 'Before the store existed, or more than two years ahead.', 'warning'),
    ('collection_change', 'Lists changed by our collection', 'A list that is new, missing or much shorter than the day before can look like a market change.', 'warning'),
    ('missing_descriptions', 'Many games without a description', 'Without a description the AI cannot read what a game is about.', 'note'),
    ('classification_drop', 'Fewer games classified', 'The share of games with known traits fell by more than 3 points in a day.', 'warning'),
    ('taxonomy', 'Trait list does not fit the data', 'Suggestions or answers that point to a retired trait.', 'warning'),
    ('provenance', 'Origin not recorded', 'Data without a source, or a game without a discovery path.', 'problem'),
    ('leakage', 'Later knowledge in earlier records', 'A record of a past day uses something we only learned afterwards.', 'problem'),
    ('storage', 'Database space', 'The database passed one of its warning marks, or grew by more than 6 MB in a day.', 'warning'),
    ('failed_jobs', 'Failed or late jobs', 'A daily step failed, hangs or is overdue.', 'problem'),
    ('request_budget', 'More requests than planned', 'A run used more requests to a store than its limit.', 'problem'),
    ('play_rankings', 'Google Play used as a ranking', 'Google Play lists are hand-picked and must never appear as rankings.', 'problem'),
    ('genre_pilot', 'Genre pilot outside its limits', 'Genre lists among the rankings, more than 5 a day, or after 30 December 2026.', 'problem');
create table quality_findings (
    finding_id int generated always as identity primary key,
    check_key  text not null references quality_checks (check_key),
    subject    text not null,
    detail     text not null,
    opened_at  timestamptz not null default now(),
    last_seen  timestamptz not null default now(),
    closed_at  timestamptz
);
create unique index quality_findings_open on quality_findings (check_key, subject) where closed_at is null;

create table health_daily (day date primary key, stats jsonb not null);      -- a few numbers a day, for the timelines
create table health_report (id int primary key default 1 check (id = 1), computed_at timestamptz not null, report jsonb not null);

create function quality_refresh(payload jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare opened int; closed int; today date := (now() at time zone 'UTC')::date; st jsonb := storage_status('{}');
begin
    drop table if exists qf;
    create temp table qf (check_key text, subject text, detail text) on commit drop;
    insert into qf select 'duplicate_ids', store_id || ':' || lower(store_app_id), count(*) || ' records' from apps group by store_id, lower(store_app_id) having count(*) > 1 limit 20;
    insert into qf select 'conflicting_links', 'ios:' || apple_app_id, count(*) || ' Android games' from cross_store_links where status in ('verified', 'verified_manual') group by apple_app_id having count(*) > 1 limit 20;
    insert into qf select 'conflicting_links', 'android:' || play_app_id, count(*) || ' iOS games' from cross_store_links where status in ('verified', 'verified_manual') group by play_app_id having count(*) > 1 limit 20;
    insert into qf select 'release_dates', 'game ' || app_id, 'release date ' || min(release_date) from cache_store_release where release_date < '2008-07-01' or release_date > today + 730 group by app_id order by app_id limit 20;
    insert into qf with d as (select chart_id, day, cardinality(app_ids) n, lag(day) over w pd, lag(cardinality(app_ids)) over w pn, min(day) over (partition by chart_id) f, max(day) over (partition by chart_id) l from trend_chart_days where day > today - 30 window w as (partition by chart_id order by day)),
        e as (select max(day) l, min(day) f from trend_chart_days where day > today - 30)
        select 'collection_change', d.chart_id, case when d.f = d.day and d.f > e.f then 'new since ' || d.f when d.n < 0.8 * d.pn then d.n || ' games after ' || d.pn else 'not read completely since ' || d.l end
        from d, e where d.day = d.l and ((d.f = d.day and d.f > e.f) or d.n < 0.8 * d.pn or d.l < e.l - 1) and exists (select 1 from charts c where c.chart_id = d.chart_id and c.active) limit 40;
    insert into qf select 'missing_descriptions', a.store_id, count(*) filter (where t.app_id is null) || ' of ' || count(*) || ' games' from apps a left join (select distinct app_id from app_texts where field = 'description') t using (app_id)
        group by a.store_id having count(*) filter (where t.app_id is null) > 0.2 * count(*);
    insert into qf select 'classification_drop', 'all games', round(x.was, 1) || ' % before, ' || round(x.now_, 1) || ' % now' from (
        select (select (stats->>'classified_pct')::numeric from health_daily where day < today order by day desc limit 1) was, (select 100.0 * count(*) filter (where items_supported > 0) / nullif(count(*), 0) from mech_concepts) now_) x where x.now_ < x.was - 3;
    insert into qf select 'taxonomy', t.attr_key, count(*) || ' suggestions for a retired trait' from intel_classifications c join intel_taxonomy t using (attr_key) where not t.active group by t.attr_key limit 20;
    insert into qf select 'taxonomy', t.attr_key || ' (answers)', count(*) || ' answers for a retired trait; they are kept' from intel_manual_latest c join intel_taxonomy t using (attr_key) where not t.active group by t.attr_key limit 20;
    insert into qf select 'provenance', 'games without a discovery path', count(*) || ' games' from apps a where not exists (select 1 from app_cohorts c where c.app_id = a.app_id and c.cohort <> 'other') having count(*) > 0;
    insert into qf select 'provenance', 'outside figures without a source', count(*) || ' figures' from external_metrics m where not exists (select 1 from external_reports r where r.report_id = m.report_id and r.url <> '') having count(*) > 0;
    insert into qf select 'leakage', key, value || ' records' from jsonb_each_text(leakage_checks('{}')) where value <> '0';
    insert into qf select 'storage', 'space used: ' || (st->>'level'), (st->>'pct') || ' % of the plan' where st->>'level' <> 'ok';
    insert into qf select 'storage', 'growth', round((n.bytes - p.bytes) / 1048576.0, 1) || ' MB in a day' from storage_daily n join storage_daily p on p.day = n.day - 1 where n.day = today and n.bytes - p.bytes > 6 * 1048576;
    insert into qf select 'failed_jobs', 'collection ' || run_id, status || ', started ' || to_char(started_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI') || ' UTC' from collection_runs
        where started_at > now() - interval '2 days' and (status in ('failed', 'partial') or status = 'running' and started_at < now() - interval '3 hours');
    insert into qf select 'failed_jobs', 'analysis ' || run_id, coalesce(stats->>'error', status) from intel_runs where started_at > now() - interval '2 days' and (status = 'failed' or status = 'running' and started_at < now() - interval '3 hours');
    insert into qf select 'failed_jobs', 'late: ' || (s->>'step'), coalesce('last ' || left(s->>'last_at', 16) || ' UTC', 'never') from jsonb_array_elements(pipeline_health('{}')->'steps') s where not (s->>'ok')::boolean;
    insert into qf select 'request_budget', h.key || ' in run ' || r.run_id, h.value || ' requests, limit ' || l.lim from collection_runs r cross join lateral jsonb_each_text(coalesce(r.stats->'requests_per_host', '{}')) h
        join (values ('itunes.apple.com', 49), ('play.google.com', 265)) l(host, lim) on l.host = h.key where r.started_at > now() - interval '3 days' and h.value::int > l.lim;
    insert into qf select 'play_rankings', chart_id, 'marked as an active ranking' from charts where store_id = 'google_play' and is_ranking and active;
    insert into qf select 'play_rankings', 'stored positions', count(*) || ' rows' from analytics_game_stats where store_id = 'google_play' having count(*) > 0;
    insert into qf select 'genre_pilot', l.list_id, 'also a daily chart' from genre_lists l join charts c on c.chart_id = l.list_id;
    insert into qf select 'genre_pilot', 'day ' || (collected_at at time zone 'UTC')::date, count(*) || ' lists read' from genre_list_snapshots where collected_at > now() - interval '7 days' group by (collected_at at time zone 'UTC')::date having count(*) > 5 or (collected_at at time zone 'UTC')::date > '2026-12-30';

    update quality_findings f set last_seen = now(), detail = q.detail from qf q where f.closed_at is null and f.check_key = q.check_key and f.subject = q.subject;
    insert into quality_findings (check_key, subject, detail) select distinct on (check_key, subject) check_key, subject, detail from qf q
        where not exists (select 1 from quality_findings f where f.closed_at is null and f.check_key = q.check_key and f.subject = q.subject);
    get diagnostics opened = row_count;
    update quality_findings f set closed_at = now() where closed_at is null and not exists (select 1 from qf q where f.check_key = q.check_key and f.subject = q.subject);
    get diagnostics closed = row_count;
    return jsonb_build_object('opened', opened, 'closed', closed, 'open', (select count(*) from quality_findings where closed_at is null),
        'by_check', (select coalesce(jsonb_object_agg(check_key, n), '{}') from (select check_key, count(*) n from quality_findings where closed_at is null group by 1) x));
end $$;

-- ---------------------------------------------------------------------------
-- 6. Data Health: one report a day, read by the page as it is
-- ---------------------------------------------------------------------------
create function health_refresh(payload jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare today date := (now() at time zone 'UTC')::date; rep jsonb; cov jsonb; n_all int; days int; s jsonb;
begin
    drop table if exists hf; drop table if exists hx;
    create temp table hf on commit drop as
    with t as (select app_id, bool_or(lang = 'en') en, bool_or(lang <> 'en') other, (array_agg(lang order by (lang = 'en') desc, lang))[1] lang from app_texts where field = 'description' group by 1),
    m as (select app_id, bool_or(kind in ('icon', 'icon_large')) icon, bool_or(kind = 'screenshot') shots from app_media group by 1),
    p as (select app_id, bool_or(developer is not null) dev, bool_or(rating is not null) rating from cache_app_profile group by 1),
    ic as (select distinct app_id from app_snapshots where raw ? 'icon_url'),
    r as (select app_id, min(release_date) d from cache_store_release group by 1),
    g as (select s.app_id, max(s.days_on_chart)::int days, bool_or(s.on_chart_now) now from analytics_game_stats s join charts c on c.chart_id = s.chart_id where c.is_ranking group by 1),
    k as (select distinct app_id from intel_classifications),
    e as (select distinct app_id from intel_embeddings)
    select a.app_id, a.store_id, mp.concept_id, fc.cohort, coalesce(gm.normalized_genre, 'Not known') genre, r.d, coalesce(t.lang, 'none') lang,
           case when g.now then 'on a ranking now' when g.app_id is not null then 'ranked before' else 'never seen ranked' end ranked,
           t.app_id is not null descr, coalesce(t.en, false) en, coalesce(t.other, false) local, coalesce(m.icon, false) or ic.app_id is not null icon, coalesce(m.shots, false) shots, coalesce(p.rating, false) rating,
           r.d is not null release, coalesce(p.dev, false) dev, k.app_id is not null classified, e.app_id is not null embedded, v.app_id is not null verified, coalesce(g.days, 0) depth, (a.first_seen_at at time zone 'UTC')::date seen
    from apps a join mech_concept_map mp using (app_id) left join app_first_cohort fc using (app_id) left join cache_genre_main gm using (app_id) left join t using (app_id) left join m using (app_id) left join p using (app_id)
    left join ic using (app_id) left join r using (app_id) left join g using (app_id) left join k using (app_id) left join e using (app_id) left join intel_verified_games v using (app_id);
    analyze hf;
    select count(*) into n_all from hf;

    create temp table hx on commit drop as
    select 'store' f, store_id v, app_id from hf
    union all select 'country', p.store_id || ':' || p.country, p.app_id from (
        select distinct store_id, country, app_id from cache_app_profile where store_id <> 'google_play'
        union select fp.store_id, fp.country, fe.app_id from featured_pages fp join featured_collections using (page_id) join featured_entries fe using (collection_id) where fe.app_id is not null) p           -- a Play page is opened in one country only; the lists show where a game appears
    union all select 'genre', genre, app_id from hf
    union all select t.dimension, t.label, h.app_id from hf h join mech_items i on i.concept_id = h.concept_id join intel_taxonomy t on t.attr_key = i.attr_key where t.dimension in ('subgenre', 'mechanic', 'setting', 'core_loop')
    union all select 'release_year', case when d is null then 'Not known' when d < '2016-01-01' then 'before 2016' else extract(year from d)::text end, app_id from hf
    union all select 'age', case when d is null then 'Not known' when d > today then 'not released yet' when d > today - 31 then 'under 1 month' when d > today - 181 then '1 to 6 months' when d > today - 366 then '6 to 12 months' when d > today - 1096 then '1 to 3 years' else 'over 3 years' end, app_id from hf
    union all select 'language', lang, app_id from hf
    union all select 'ranking', ranked, app_id from hf
    union all select 'cohort', coalesce(cohort, 'other'), app_id from hf
    union all select 'developer', c.name, x.app_id from (select company_id, name, app_ids from company_stats order by games desc, company_id limit 15) c cross join lateral unnest(c.app_ids) x(app_id);
    -- [value, listings, description, English, other language, icon, screenshots, rating, release date, developer, classified, checked by a person, average ranking days]
    select jsonb_object_agg(f, j) into cov from (
        select f, jsonb_agg(row order by n desc, v) j from (
            select x.f, x.v, count(*) n, jsonb_build_array(x.v, count(*), count(*) filter (where descr), count(*) filter (where en), count(*) filter (where local), count(*) filter (where icon), count(*) filter (where shots), count(*) filter (where rating),
                   count(*) filter (where release), count(*) filter (where dev), count(*) filter (where classified), count(*) filter (where verified), round(avg(depth), 1)) row
            from hx x join hf h using (app_id) group by 1, 2) y group by f) z;

    select count(distinct day) into days from trend_chart_days t join charts c using (chart_id) where c.store_id = 'apple_app_store';
    select jsonb_build_object('listings', n_all, 'games', count(distinct concept_id), 'analysed', (select count(*) from mech_concepts), 'descriptions', count(*) filter (where descr), 'english', count(*) filter (where en),
               'classified', count(*) filter (where classified), 'classified_pct', round(100.0 * (select count(*) filter (where items_supported > 0) from mech_concepts) / nullif((select count(*) from mech_concepts), 0), 2),
               'confirmed_pct', round(100.0 * (select count(*) filter (where items_confirmed > 0) from mech_concepts) / nullif((select count(*) from mech_concepts), 0), 2), 'verified', count(*) filter (where verified), 'chart_days', days) into s from hf;
    insert into health_daily values (today, s) on conflict (day) do update set stats = excluded.stats;

    rep := jsonb_build_object('totals', s, 'coverage', cov,
        'cohorts', (select jsonb_agg(jsonb_build_object('cohort', d.cohort, 'label', d.label, 'how', d.how, 'bias', d.known_bias, 'in_analysis', d.in_analysis, 'first', (select count(*) from hf where hf.cohort = d.cohort), 'any', (select count(*) from app_cohorts c where c.cohort = d.cohort),
                              'only_here', (select count(*) from (select app_id from app_cohorts group by 1 having count(*) = 1 and min(cohort) = d.cohort) z)) order by d.sort) from discovery_cohorts d),
        'cohort_by_store', (select jsonb_agg(jsonb_build_array(store_id, coalesce(cohort, 'other'), n)) from (select store_id, cohort, count(*) n from hf group by 1, 2) z),
        'new_games', (select coalesce(jsonb_agg(jsonb_build_array(seen, cohort, n) order by seen), '[]') from (select seen, coalesce(cohort, 'other') cohort, count(*) n from hf where seen > today - 60 group by 1, 2) z),
        'discovery', (select coalesce(jsonb_agg(to_jsonb(l) order by day desc, cohort), '[]') from (select * from discovery_log order by day desc limit 28) l),
        'charts', (select jsonb_agg(jsonb_build_array(store_id, country, n, complete, d)) from (select c.store_id, c.country, count(*) n, count(*) filter (where x.d >= today - 1) complete, max(x.k) d from charts c left join (select chart_id, max(day) d, count(*) k from trend_chart_days group by 1) x using (chart_id) where c.is_ranking and c.active group by 1, 2) z),
        'history', jsonb_build_object('chart_days', days, 'gates', (select params->'gates' from trend_configs order by version desc limit 1), 'first_day', (select min(day) from trend_chart_days), 'trait_days', (select count(distinct day) from health_daily), 'trait_versions_since', (select min(known_from) from trait_versions)),
        'manual', jsonb_build_object('reviewed_games', (select count(distinct app_id) from intel_reviews), 'random_done', (select count(*) from review_queue where purpose = 'random' and status = 'done'), 'random_needed', (select value from dataset_config where key = 'review_min_sample'),
                    'active_done', (select count(*) from review_queue where purpose = 'active' and status = 'done'), 'open', (select count(*) from review_queue where status = 'open')),
        'training', jsonb_build_object('observed_games', (select count(distinct app_id) from training_games), 'observations', (select count(distinct obs_date) from training_games), 'labelled', (select count(*) from training_horizons where state = 'labelled'),
                    'next_label', (select min(matures_on) from training_horizons where state = 'waiting'), 'outcomes', (select count(*) from training_outcomes)),
        'requests', (select coalesce(jsonb_agg(jsonb_build_object('run_id', run_id, 'at', started_at, 'status', status, 'hosts', stats->'requests_per_host') order by run_id desc), '[]') from (select * from collection_runs order by run_id desc limit 14) r),
        'request_limits', '{"itunes.apple.com": 49, "play.google.com": 265}'::jsonb,
        'pilot', (select jsonb_agg(jsonb_build_object('genre', x.genre_name, 'readings', x.readings, 'entries', x.entries, 'games', x.games, 'new', x.new_games, 'failures', x.failures, 'described', x.descr, 'classified', x.cls, 'ranked_too', x.ranked) order by x.new_games desc nulls last, x.genre_name) from (
                    select r.genre_name, r.readings, r.new_games, r.failures, z.* from genre_list_rotation r left join lateral (
                        select count(*) entries, count(distinct e.app_id) games, count(distinct e.app_id) filter (where h.descr) descr, count(distinct e.app_id) filter (where h.classified) cls, count(distinct e.app_id) filter (where h.ranked <> 'never seen ranked') ranked
                        from genre_list_snapshots s join genre_list_entries e using (snapshot_id) join hf h on h.app_id = e.app_id where s.list_id = r.list_id) z on true) x),
        'health', pipeline_health('{}'), 'storage', storage_status('{}'), 'leakage', leakage_checks('{}'),
        'duplicates', jsonb_build_object('same_game_two_stores', (select count(*) from mech_concept_map where app_id <> concept_id), 'waiting_links', (select count(*) from cross_store_links where status = 'candidate')),
        'gaps', (select jsonb_agg(jsonb_build_object('key', k, 'missing', miss, 'of', total, 'pct', round(100.0 * miss / nullif(total, 0), 1), 'score', round(w * miss / nullif(total, 0), 1)) order by w * miss / nullif(total, 0) desc nulls last) from (values
            -- weight: how much a missing item holds back the analyses (docs/DATASET.md)
            ('never_ranked', 100::numeric, (select 0.9 * n_all - least(0.9 * n_all, count(*)) from hf where ranked = 'never seen ranked'), 0.9 * n_all),
            ('manual_checks', 90, (select greatest(0, (select value from dataset_config where key = 'review_min_sample') - count(*)) from review_queue where purpose = 'random' and status = 'done'), (select value from dataset_config where key = 'review_min_sample')),
            ('history', 80, greatest(0, 60 - days)::numeric, 60::numeric),
            ('descriptions', 100, (select count(*) filter (where not descr) from hf)::numeric, n_all::numeric),
            ('english', 30, (select count(*) filter (where not en) from hf)::numeric, n_all::numeric),
            ('release_dates', 60, (select count(*) filter (where not release) from hf)::numeric, n_all::numeric),
            ('genres', 70, (select count(*) filter (where genre = 'Not known') from hf)::numeric, n_all::numeric),
            ('screenshots', 10, (select count(*) filter (where not shots) from hf)::numeric, n_all::numeric),
            ('ratings', 40, (select count(*) filter (where not rating) from hf)::numeric, n_all::numeric),
            ('reviews', 50, (select case when exists (select 1 from app_reviews) then 0 else 1 end)::numeric, 1::numeric),
            ('play_rankings', 50, 1::numeric, 1::numeric)) g(k, w, miss, total) where miss > 0));
    insert into health_report (id, computed_at, report) values (1, now(), rep) on conflict (id) do update set computed_at = excluded.computed_at, report = excluded.report;
    return s;
end $$;

-- ---------------------------------------------------------------------------
-- 7. Access
-- ---------------------------------------------------------------------------
do $$
declare t text; svc boolean := exists (select 1 from pg_roles where rolname = 'service_role');
begin
    foreach t in array array['taxonomy_versions', 'attr_ids', 'trait_versions', 'review_queue', 'import_batches', 'import_rows', 'quality_checks', 'quality_findings', 'health_daily', 'health_report'] loop
        execute format('alter table %I enable row level security', t);
        execute format('create policy dashboard_read on %I for select to authenticated using ((select is_dashboard_user()))', t);
    end loop;
    foreach t in array array['taxonomy_versions', 'attr_ids', 'trait_versions', 'review_queue', 'import_batches', 'import_rows', 'quality_checks', 'quality_findings', 'health_daily', 'health_report', 'external_metric_audit'] loop
        execute format('revoke all on %I from public, anon, authenticated', t);
        execute format('grant select on %I to authenticated', t);
        if svc then execute format('grant select on %I to service_role', t); end if;
    end loop;
    revoke all on function trait_snapshot(jsonb), traits_known_on(jsonb), leakage_checks(jsonb), text_labels_page(jsonb), relabel_texts(jsonb), review_queue_build(jsonb), quick_review_cards(jsonb), quick_review_submit(jsonb), import_match(jsonb), import_licence_problem(text), import_preview(jsonb),
        import_run(jsonb), import_undo(jsonb), import_decide(jsonb), quality_refresh(jsonb), health_refresh(jsonb), trait_versions_guard() from public, anon, authenticated;
    grant execute on function quick_review_cards(jsonb), quick_review_submit(jsonb), import_preview(jsonb), import_run(jsonb), import_undo(jsonb), import_decide(jsonb) to authenticated;
    if svc then grant execute on function trait_snapshot(jsonb), traits_known_on(jsonb), leakage_checks(jsonb), text_labels_page(jsonb), relabel_texts(jsonb), review_queue_build(jsonb), quality_refresh(jsonb), health_refresh(jsonb) to service_role; end if;
end $$;

commit;
