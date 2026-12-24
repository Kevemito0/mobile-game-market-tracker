-- Phase 3C.11: what one developer likes, kept apart from what the market shows (docs/PERSONAL.md).
-- 1. One private log of answers and clicks: preference_events (0035) grows, no second log
-- 2. Versions of the learned taste model, with a gate in front of "active"
-- 3. Prototypes: "cancel" as a decision, decisions in the log
-- 4. Manual labels say what they are for and which list of traits they belong to
-- No analysis reads any of the personal tables.
begin;

-- ---------------------------------------------------------------------------
-- 1. The log
-- ---------------------------------------------------------------------------
alter table preference_events
    alter column user_id set default auth.uid(),
    add column profile_id bigint references lab_profiles (profile_id) on delete cascade,   -- a second developer profile learns on its own
    add column concept_version integer,
    add column session_id text check (char_length(session_id) <= 40),
    add column source text check (char_length(source) <= 40),                              -- the page or the trigger
    add column reasons text[] not null default '{}' check (cardinality(reasons) <= 8 and char_length(array_to_string(reasons, ',')) <= 300),
    add column shown jsonb not null default '{}' check (jsonb_typeof(shown) = 'object' and pg_column_size(shown) < 8000),  -- what was on the screen: traits, position, alternatives, chance of being picked
    add column taxonomy_version text,
    add column model_version text check (char_length(model_version) <= 60),
    add column retracted_at timestamptz,                                                   -- taken back by the user: kept for the history, never learned from
    add constraint preference_events_size check (char_length(kind) between 1 and 30 and char_length(ref) between 1 and 300 and char_length(action) between 1 and 40);
create index on preference_events (profile_id);

-- The database, not the browser, says when it happened, for whom, and what the evidence was at that moment.
create function preference_event_stamp() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
    new.created_at := now(); new.retracted_at := null;
    if new.profile_id is null then new.profile_id := (select profile_id from lab_profiles where user_id = new.user_id and active);
    elsif not exists (select 1 from lab_profiles where profile_id = new.profile_id and user_id = new.user_id) then raise exception 'unknown profile' using errcode = '42501'; end if;
    if new.kind = 'concept' and new.concept_version is null and new.ref ~ '^\d{1,15}$' then
        new.concept_version := (select version from lab_concepts where concept_id = new.ref::bigint and user_id = new.user_id); end if;
    new.taxonomy_version := (select version from taxonomy_versions order by first_used desc limit 1);
    new.shown := new.shown || jsonb_strip_nulls(jsonb_build_object('evidence_run', (select max(run_id) from score_runs_valid)));
    return new;
end $$;
create trigger preference_events_stamp before insert on preference_events for each row execute function preference_event_stamp();

-- A profile: the first one takes over what was logged before there was any; a change of stated wishes is part of the history.
create function lab_profile_log() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare diff jsonb;
begin
    if tg_op = 'INSERT' then
        if (select count(*) from lab_profiles where user_id = new.user_id) = 1 then update preference_events set profile_id = new.profile_id where user_id = new.user_id and profile_id is null; end if;
        return null;
    end if;
    select jsonb_object_agg(k, jsonb_build_array(old.data -> k, new.data -> k)) into diff from (select jsonb_object_keys(old.data || new.data) k) x where old.data -> k is distinct from new.data -> k;
    if diff is not null then
        if pg_column_size(diff) > 6000 then select jsonb_object_agg(k, null) into diff from jsonb_object_keys(diff) k; end if;
        insert into preference_events (user_id, profile_id, kind, ref, action, source, shown) values (new.user_id, new.profile_id, 'profile', new.profile_id::text, 'stated', 'profile', jsonb_build_object('changed', diff));
    end if;
    return null;
end $$;
create trigger lab_profiles_log after insert or update on lab_profiles for each row execute function lab_profile_log();

-- Buttons that have their own table keep it; the log gets a copy, and taking the original away takes the copy back.
create function preference_copy() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare j jsonb := to_jsonb(coalesce(new, old)); k text := case tg_table_name when 'opportunity_feedback' then 'opportunity' else 'traits' end; id text := coalesce(j ->> 'event_id', j ->> 'feedback_id');
begin
    if tg_op = 'DELETE' then
        update preference_events set retracted_at = now() where user_id = (j ->> 'user_id')::uuid and kind = k and shown ->> 'copy_of' = id and retracted_at is null;
    else
        insert into preference_events (user_id, kind, ref, action, source, shown) values ((j ->> 'user_id')::uuid, k, coalesce(j ->> 'opp_key', array_to_string(array(select jsonb_array_elements_text(j -> 'traits')), '|')),
            coalesce(j ->> 'kind', j ->> 'action'), tg_table_name, jsonb_build_object('copy_of', id, 'traits', coalesce(j -> 'context' -> 'items', j -> 'traits')));
    end if;
    return null;
end $$;
create trigger opportunity_feedback_log after insert or delete on opportunity_feedback for each row execute function preference_copy();
create trigger lab_feedback_log after insert or delete on lab_feedback for each row execute function preference_copy();
alter table opportunity_feedback drop constraint opportunity_feedback_kind_check;
alter table opportunity_feedback add constraint opportunity_feedback_kind_check
    check (kind in ('interested', 'not_interested', 'worth_researching', 'prototype_candidate', 'too_expensive', 'too_complicated', 'already_explored', 'weak_evidence'));

-- ---------------------------------------------------------------------------
-- 2. Learned taste: every version stays, and only a tested one can be used
-- ---------------------------------------------------------------------------
create table taste_models (
    model_id    bigint generated always as identity primary key,
    user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
    profile_id  bigint not null references lab_profiles (profile_id) on delete cascade,
    kind        text not null check (kind in ('build', 'play')),            -- "would build" and "would play" are two questions
    version     integer not null check (version > 0),
    feature_version text not null check (char_length(feature_version) <= 40),
    trained_at  timestamptz not null default now(),
    cutoff      bigint not null,                                            -- last event it has seen
    n           integer not null check (n >= 0),
    config      jsonb not null check (pg_column_size(config) < 4000),
    weights     jsonb not null check (pg_column_size(weights) < 30000),
    metrics     jsonb not null default '{}' check (pg_column_size(metrics) < 8000),
    status      text not null default 'candidate' check (status in ('candidate', 'active', 'retired', 'rejected')),
    previous_id bigint references taste_models (model_id) on delete set null,
    note        text check (char_length(note) <= 300),
    unique (profile_id, kind, version),
    -- better than chance and than the simpler ways, measured on answers it had not seen
    constraint only_a_tested_model_is_used check (status <> 'active' or metrics ->> 'passed' = 'true')
);
create unique index taste_models_one_active on taste_models (profile_id, kind) where status = 'active';
create index on taste_models (user_id);
create index on taste_models (previous_id);
create function taste_model_guard() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
    if not exists (select 1 from lab_profiles where profile_id = new.profile_id and user_id = new.user_id) then raise exception 'unknown profile' using errcode = '42501'; end if;
    if tg_op = 'UPDATE' and (new.weights, new.metrics, new.cutoff, new.n, new.config, new.version, new.kind, new.profile_id, new.user_id) is distinct from (old.weights, old.metrics, old.cutoff, old.n, old.config, old.version, old.kind, old.profile_id, old.user_id)
        then raise exception 'A trained model is not rewritten; train a new version'; end if;
    return new;
end $$;
create trigger taste_models_guard before insert or update on taste_models for each row execute function taste_model_guard();

-- {"model_id": 3}: use this version, or go back to it. {"kind": "build"}: use none. The one before stays.
create function taste_activate(payload jsonb) returns jsonb
language plpgsql security invoker set search_path = public, pg_temp as $$
declare m taste_models; was bigint; p bigint := (select profile_id from lab_profiles where active and user_id = auth.uid()); k text := payload ->> 'kind';
begin
    if not is_dashboard_user() then raise exception 'not allowed' using errcode = '42501'; end if;
    if payload ? 'model_id' then
        select * into m from taste_models where model_id = (payload ->> 'model_id')::bigint and user_id = auth.uid();
        if m.model_id is null then raise exception 'unknown model' using errcode = '22023'; end if;
        if m.metrics ->> 'passed' is distinct from 'true' then raise exception 'This version did not pass its test' using errcode = '22023'; end if;
        p := m.profile_id; k := m.kind;
    end if;
    update taste_models set status = 'retired' where profile_id = p and kind = k and status = 'active' and model_id is distinct from m.model_id returning model_id into was;
    if m.model_id is not null then update taste_models set status = 'active', previous_id = coalesce(was, previous_id) where model_id = m.model_id; end if;
    return jsonb_build_object('active', m.model_id, 'before', was);
end $$;

-- {"confirm": "RESET"}: forget what was learned for the active profile; answers stay in the history but no longer count. "erase": true deletes the answers too.
-- Ideas, versions and tests with people are never touched.
create function taste_reset(payload jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare u uuid := auth.uid(); p bigint; a int; b int := 0;
begin
    if not is_dashboard_user() then raise exception 'not allowed' using errcode = '42501'; end if;
    if payload ->> 'confirm' is distinct from 'RESET' then raise exception 'Not confirmed' using errcode = '22023'; end if;
    select profile_id into p from lab_profiles where user_id = u and active;
    delete from taste_models where user_id = u and profile_id is not distinct from p;
    get diagnostics a = row_count;
    if coalesce((payload ->> 'erase')::boolean, false) then
        delete from preference_events where user_id = u and profile_id is not distinct from p;
        get diagnostics b = row_count;
    end if;
    insert into preference_events (user_id, profile_id, kind, ref, action, source) values (u, p, 'taste', coalesce(p::text, '-'), 'reset', 'reset');
    return jsonb_build_object('models', a, 'answers', b);
end $$;

-- How near a few games are to each trait, by their descriptions (original 384 numbers, never the flat map).
-- {"games": [[1, 2, 3], [4]]}: at most 4 groups of at most 40 games. One entry per group: null when we have no description, else {"used": 3, "traits": {"merge": 0.21, ...}}.
create function taste_similar(payload jsonb) returns jsonb
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare out jsonb;
begin
    if not is_dashboard_user() then raise exception 'not allowed' using errcode = '42501'; end if;
    if jsonb_typeof(payload -> 'games') is distinct from 'array' or jsonb_array_length(payload -> 'games') > 4 or exists (select 1 from jsonb_array_elements(payload -> 'games') g where jsonb_typeof(g) <> 'array' or jsonb_array_length(g) > 40)
        then raise exception 'games: at most 4 lists of at most 40 numbers' using errcode = '22023'; end if;
    with s as (select ord, array(select x::bigint from jsonb_array_elements_text(g) x) ids from jsonb_array_elements(payload -> 'games') with ordinality y(g, ord)),
    c as (select s.ord, count(*) n, avg(l2_normalize(e.embedding - m.vec)) as vec from s join intel_embeddings e on e.app_id = any (s.ids) join lab_vectors m on m.attr_key = '_mean' and m.model = e.model group by s.ord)
    select jsonb_agg((select jsonb_build_object('used', c.n, 'traits', (select jsonb_object_agg(v.attr_key, round((1 - (v.vec <=> c.vec))::numeric, 3)) from lab_vectors v where v.attr_key <> '_mean')) from c where c.ord = s.ord and vector_norm(c.vec::vector) > 0) order by s.ord) into out from s;
    return coalesce(out, '[]');
end $$;

-- ---------------------------------------------------------------------------
-- 3. Prototypes
-- ---------------------------------------------------------------------------
alter table lab_experiments drop constraint lab_experiments_decision_check;
alter table lab_experiments add constraint lab_experiments_decision_check check (decision in ('continue', 'iterate', 'simplify', 'pivot', 'archive', 'cancel'));
create or replace function lab_experiment_change() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
    if new.user_id <> old.user_id or new.concept_id <> old.concept_id then raise exception 'A test stays with its idea'; end if;
    new.updated_at := now(); new.created_at := old.created_at;
    if new.decision is distinct from old.decision and new.decision is not null then
        insert into preference_events (user_id, kind, ref, action, source, concept_version, shown) values (old.user_id, 'prototype', old.experiment_id::text, 'decided_' || new.decision, 'lab_experiments', old.concept_version, jsonb_build_object('concept', old.concept_id));
    end if;
    return new;
end $$;

-- ---------------------------------------------------------------------------
-- 4. Manual labels (facts about games, not taste): what each answer may be used for
-- ---------------------------------------------------------------------------
alter table intel_reviews
    add column role text check (role in ('main', 'supporting')),                                      -- is it what the game is about, or something around it
    add column purpose text check (purpose in ('validation', 'training', 'active_learning')),          -- measured with, learned from, or asked because it helps most
    add column taxonomy_version text;
create function intel_review_stamp() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
    new.purpose := coalesce((select case q.purpose when 'random' then 'validation' else 'active_learning' end from review_queue q where q.app_id = new.app_id), 'training');
    new.taxonomy_version := (select version from taxonomy_versions order by first_used desc limit 1);
    return new;
end $$;
create trigger intel_reviews_stamp before insert on intel_reviews for each row execute function intel_review_stamp();
do $$
declare src text; was text;
begin
    src := pg_get_functiondef('intel_review(jsonb)'::regprocedure);
    was := 'insert into intel_reviews (app_id, attr_key, decision, classification_id, method, score, note, reviewed_by)';
    if position(was in src) = 0 or position('auth.uid()' in src) = 0 then raise exception 'intel_review has another form than expected'; end if;
    src := replace(src, was, 'insert into intel_reviews (role, app_id, attr_key, decision, classification_id, method, score, note, reviewed_by)');
    was := 'select v_app, d->>''attr_key'', d->>''decision''';
    if position(was in src) = 0 then raise exception 'intel_review has another form than expected'; end if;
    execute replace(src, was, 'select nullif(d->>''role'', ''''), v_app, d->>''attr_key'', d->>''decision''');
    src := pg_get_functiondef('quick_review_cards(jsonb)'::regprocedure);
    was := 'v.dimension in (''mechanic'', ''core_loop'')';
    if position(was in src) = 0 then raise exception 'quick_review_cards has another form than expected'; end if;
    -- "complete" keeps meaning mechanics and core loop; the rest is optional
    execute replace(src, was, 'v.dimension in (''mechanic'', ''core_loop'', ''genre'', ''subgenre'', ''setting'', ''monetization'', ''players'')');
end $$;

-- ---------------------------------------------------------------------------
-- 5. Access
-- ---------------------------------------------------------------------------
do $$
declare svc boolean := exists (select 1 from pg_roles where rolname = 'service_role');
begin
    alter table taste_models enable row level security;
    create policy own_rows on taste_models for all to authenticated using (user_id = (select auth.uid()) and (select is_dashboard_user())) with check (user_id = (select auth.uid()) and (select is_dashboard_user()));
    revoke all on taste_models from public, anon, authenticated;
    if svc then revoke all on taste_models from service_role; end if;
    grant select, insert, update, delete on taste_models to authenticated;
    grant select, insert, delete on preference_events to authenticated;
    grant update (retracted_at, reasons) on preference_events to authenticated;      -- take back or correct, never rewrite what was shown
    grant delete on opportunity_feedback to authenticated;                            -- undo
    revoke all on function preference_event_stamp(), lab_profile_log(), preference_copy(), taste_model_guard(), taste_activate(jsonb), taste_reset(jsonb), taste_similar(jsonb), intel_review_stamp() from public, anon, authenticated;
    grant execute on function taste_activate(jsonb), taste_reset(jsonb), taste_similar(jsonb) to authenticated;
end $$;

commit;
