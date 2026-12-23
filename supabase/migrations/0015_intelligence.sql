-- 0015: Phase 3C.1, game intelligence (taxonomy, embeddings, classifications, review, clusters)
--
-- Everything expensive (embeddings, classification, clustering, evaluation) runs in the
-- "Game intelligence" GitHub Actions job on CPU with open-source models; the database only stores
-- results and answers small lookups (nearest neighbours through an HNSW index).
--
-- Provenance of every attribute value is explicit (docs/INTELLIGENCE.md):
--   official           store-assigned: genre, store tags, price
--   manually_verified  a reviewer approved or added it (intel_reviews) or 0007 game_mechanics
--   machine_inferred   keyword rule, zero-shot embedding similarity or a trained classifier
--   unknown            no row: nothing is guessed
-- Machine rows never overwrite manual decisions: they live in separate tables and the combined
-- view lets a manual decision win.

begin;

create schema if not exists extensions;
create extension if not exists vector with schema extensions;
do $$
begin
    if exists (select 1 from pg_roles where rolname = 'authenticated') then
        grant usage on schema extensions to authenticated;
    end if;
end $$;

-- who may review machine suggestions (the owner can grant it to more dashboard users)
alter table dashboard_users add column if not exists can_review_intel boolean not null default false;
update dashboard_users set can_review_intel = true where can_import_external and not can_review_intel;

create or replace function can_review_intel() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
    select coalesce((select d.can_review_intel from dashboard_users d where d.user_id = auth.uid()), false)
$$;

-- ---------------------------------------------------------------------------
-- Taxonomy: source of truth is tracker/intel/taxonomy.json, synced by the job (intel_sync_taxonomy).
-- Keys are never deleted (reviews refer to them); a removed key becomes inactive.
-- ---------------------------------------------------------------------------
create table if not exists intel_taxonomy (
    attr_key      text primary key,
    dimension     text not null,              -- genre, subgenre, mechanic, art_style, camera, ...
    category      text,                       -- mechanic group: Combat, Progression, Economy, ...
    parent_key    text references intel_taxonomy (attr_key),
    label         text not null,
    description   text,
    prompts       text[] not null default '{}',   -- descriptions compared with game text (zero-shot)
    keywords      text[] not null default '{}',   -- literal phrases (several languages)
    official_tags text[] not null default '{}',   -- store tags that state this attribute
    multi         boolean not null default true,  -- several values of the dimension may apply
    active        boolean not null default true,
    updated_at    timestamptz not null default now()
);
create index if not exists intel_taxonomy_dim on intel_taxonomy (dimension) where active;

create table if not exists intel_config (
    key         text primary key,
    value       numeric not null,
    description text not null
);
insert into intel_config (key, value, description) values
    ('zero_shot_min_similarity', 0.30, 'Lowest raw cosine similarity between a description passage and an attribute description for a zero-shot suggestion'),
    ('zero_shot_min_margin', 0.08, 'How far above the attribute''s median similarity over all games a suggestion must be'),
    ('zero_shot_max_per_dimension', 4, 'Most zero-shot suggestions per game and dimension'),
    ('min_training_positives', 8, 'Verified positive examples an attribute needs before a classifier is trained for it'),
    ('min_training_negatives', 8, 'Verified negative examples an attribute needs before a classifier is trained for it'),
    ('classifier_min_confidence', 0.5, 'Lowest calibrated probability shown as a trained-classifier suggestion'),
    ('min_eval_support', 5, 'Reference examples an attribute needs before precision, recall and F1 are shown'),
    ('cluster_min_size', 8, 'HDBSCAN min_cluster_size'),
    ('cluster_min_samples', 4, 'HDBSCAN min_samples'),
    ('validation_share_pct', 25, 'Share of fully reviewed games kept as the validation set (chosen by game id, never trained on)')
on conflict (key) do nothing;

create table if not exists intel_runs (
    run_id       bigint generated always as identity primary key,
    kind         text not null default 'pipeline',
    started_at   timestamptz not null default now(),
    finished_at  timestamptz,
    status       text not null default 'running' check (status in ('running', 'success', 'failed')),
    model        text,
    model_version text,
    code_version text,
    stats        jsonb not null default '{}'
);

-- one embedding per game and model; text_hash decides whether the game must be processed again
create table if not exists intel_embeddings (
    app_id      bigint not null references apps (app_id) on delete cascade,
    model       text not null,
    text_hash   text not null,
    text_kind   text not null,                -- description (name + store description)
    lang        text,
    chunks      int not null,
    embedding   extensions.vector(384) not null,
    classified_version text,                  -- model_version of the last classification of this text
    run_id      bigint references intel_runs (run_id),
    created_at  timestamptz not null default now(),
    primary key (app_id, model)
);
create index if not exists intel_embeddings_hnsw on intel_embeddings
    using hnsw (embedding extensions.vector_cosine_ops);

-- machine suggestions; replaced per game and method by each run that processes the game
create table if not exists intel_classifications (
    classification_id bigint generated always as identity primary key,
    app_id        bigint not null references apps (app_id) on delete cascade,
    attr_key      text not null references intel_taxonomy (attr_key),
    method        text not null check (method in ('keyword', 'zero_shot', 'trained_classifier')),
    model_version text not null,
    evidence_text text,
    source        text not null,                -- e.g. app_texts:description:en
    score         numeric,                      -- raw score of the method (not a probability)
    calibrated_confidence numeric check (calibrated_confidence between 0 and 1),
    run_id        bigint references intel_runs (run_id),
    created_at    timestamptz not null default now(),
    unique (app_id, attr_key, method)
);
create index if not exists intel_classifications_attr on intel_classifications (attr_key);

-- store-assigned attributes, rebuilt from collected data by intel_refresh_official()
create table if not exists intel_official (
    app_id      bigint not null references apps (app_id) on delete cascade,
    attr_key    text not null references intel_taxonomy (attr_key),
    source      text not null,                  -- store_genre, store_tag, price
    evidence    text not null,
    primary key (app_id, attr_key, source)
);
create index if not exists intel_official_attr on intel_official (attr_key);

-- manual decisions: the latest decision per game and attribute counts
create table if not exists intel_reviews (
    review_id   bigint generated always as identity primary key,
    app_id      bigint not null references apps (app_id) on delete cascade,
    attr_key    text not null references intel_taxonomy (attr_key),
    decision    text not null check (decision in ('approve', 'reject', 'add', 'clear')),
    classification_id bigint,                   -- the suggestion reviewed, kept for the record
    method      text,
    score       numeric,
    note        text,
    reviewed_by uuid not null,
    reviewed_at timestamptz not null default now()
);
create index if not exists intel_reviews_app on intel_reviews (app_id, attr_key, review_id desc);

-- games whose every mechanic was checked: attributes not approved there count as absent, so these
-- games give negatives for training and recall for evaluation
create table if not exists intel_verified_games (
    app_id      bigint primary key references apps (app_id) on delete cascade,
    dimensions  text[] not null,
    is_validation boolean not null,
    verified_by uuid not null,
    verified_at timestamptz not null default now()
);

create table if not exists intel_attr_stats (
    attr_key      text not null,
    model_version text not null,
    median        numeric not null,
    p90           numeric not null,
    n             int not null,
    primary key (attr_key, model_version)
);

create table if not exists intel_cluster_runs (
    run_id      bigint primary key references intel_runs (run_id) on delete cascade,
    model       text not null,
    params      jsonb not null,
    n_games     int not null,
    n_clustered int not null,
    n_noise     int not null,
    created_at  timestamptz not null default now()
);
create table if not exists intel_clusters (
    run_id         bigint not null references intel_cluster_runs (run_id) on delete cascade,
    cluster_id     int not null,
    size           int not null,
    suggested_name text not null,
    keywords       text[] not null,
    genre_distribution jsonb not null,
    common_mechanics   jsonb not null,
    representative_app_ids bigint[] not null,
    similar_clusters   jsonb not null,
    store_distribution jsonb not null,
    primary key (run_id, cluster_id)
);
create table if not exists intel_cluster_members (
    run_id     bigint not null references intel_cluster_runs (run_id) on delete cascade,
    cluster_id int not null,
    app_id     bigint not null references apps (app_id) on delete cascade,
    membership numeric not null,
    primary key (run_id, app_id)
);

create table if not exists intel_eval (
    run_id     bigint not null references intel_runs (run_id) on delete cascade,
    eval_set   text not null,     -- official_genre, official_tags, manual_validation, manual_cv
    attr_key   text not null,
    method     text not null,
    support    int not null,      -- reference positives
    predicted  int not null,
    tp int not null, fp int not null, fn int not null,
    precision  numeric, recall numeric, f1 numeric,
    note       text,
    primary key (run_id, eval_set, attr_key, method)
);

-- ---------------------------------------------------------------------------
-- Views read by the dashboard
-- ---------------------------------------------------------------------------
-- each game's main store genre as a taxonomy key (App Store / China stores: cache_genre_main;
-- Google Play: its category, from intel_official)
create or replace view intel_main_genre with (security_invoker = true) as
select g.app_id, t.attr_key from cache_genre_main g
join intel_taxonomy t on t.dimension = 'genre' and lower(t.label) = lower(g.normalized_genre)
union
select o.app_id, o.attr_key from intel_official o
join apps a on a.app_id = o.app_id and a.store_id = 'google_play'
join intel_taxonomy t on t.attr_key = o.attr_key and t.dimension = 'genre'
where o.source = 'store_genre';

create or replace view intel_manual_latest with (security_invoker = true) as
select distinct on (r.app_id, r.attr_key) r.app_id, r.attr_key, r.decision, r.reviewed_by, r.reviewed_at, r.note
from intel_reviews r
order by r.app_id, r.attr_key, r.review_id desc;

-- one row per game and attribute value, strongest provenance first; manual rejections hide the value
create or replace view intel_game_attributes with (security_invoker = true) as
with manual as (
    select app_id, attr_key, 'manually_verified'::text as provenance, 'manual_review'::text as method,
           null::text as model_version, note as evidence_text, 'intel_reviews'::text as source,
           null::numeric as score, null::numeric as calibrated_confidence, reviewed_at as created_at
    from intel_manual_latest where decision in ('approve', 'add')
    union all
    select gm.app_id, gm.mechanic, 'manually_verified', 'game_mechanics', null, gm.evidence_note,
           coalesce(gm.evidence_url, 'game_mechanics'), null, null, gm.created_at
    from game_mechanics gm join intel_taxonomy t on t.attr_key = gm.mechanic
),
rejected as (select app_id, attr_key from intel_manual_latest where decision = 'reject'),
official as (
    select o.app_id, o.attr_key, 'official'::text, o.source, null::text, o.evidence, o.source,
           null::numeric, null::numeric, null::timestamptz
    from intel_official o
),
machine as (
    select c.app_id, c.attr_key, 'machine_inferred'::text, c.method, c.model_version, c.evidence_text,
           c.source, c.score, c.calibrated_confidence, c.created_at
    from intel_classifications c
),
allrows as (
    select *, 1 as pri from manual
    union all select *, 2 from official
    union all select *, 3 from machine
)
select a.app_id, t.dimension, t.category, a.attr_key, t.label, t.parent_key,
       a.provenance, a.method, a.model_version, a.evidence_text, a.source, a.score, a.calibrated_confidence,
       a.created_at, a.pri,
       case when a.pri = 1 then 'verified' when a.pri = 2 then 'official'
            when exists (select 1 from intel_manual_latest m where m.app_id = a.app_id and m.attr_key = a.attr_key
                         and m.decision in ('approve', 'add')) then 'verified'
            else 'unreviewed' end as verification_status
from allrows a
join intel_taxonomy t on t.attr_key = a.attr_key
where not exists (select 1 from rejected r where r.app_id = a.app_id and r.attr_key = a.attr_key and a.pri <> 2);

-- the review queue: games with unreviewed machine suggestions, popular (charted) games first
create or replace view intel_review_queue with (security_invoker = true) as
select c.app_id, a.store_id, count(*) as suggestions,
       count(*) filter (where c.method = 'keyword') as keyword_suggestions,
       max(c.created_at) as suggested_at,
       min(r.best_rank) as best_rank,
       exists (select 1 from intel_verified_games v where v.app_id = c.app_id) as fully_reviewed
from intel_classifications c
join apps a on a.app_id = c.app_id
left join (select e.app_id, min(e.rank) as best_rank from latest_complete_chart_entries e group by e.app_id) r
  on r.app_id = c.app_id
where not exists (select 1 from intel_manual_latest m where m.app_id = c.app_id and m.attr_key = c.attr_key)
group by c.app_id, a.store_id;

create or replace view intel_coverage with (security_invoker = true) as
select (select count(*) from apps) as games,
       (select count(*) from intel_embeddings) as embedded,
       (select count(distinct app_id) from intel_classifications) as with_machine,
       (select count(distinct app_id) from intel_official) as with_official,
       (select count(distinct app_id) from intel_manual_latest where decision in ('approve', 'add')) as with_manual,
       (select count(*) from intel_verified_games) as fully_reviewed,
       (select count(*) from intel_verified_games where is_validation) as validation_games,
       (select count(*) from intel_reviews) as decisions,
       (select max(finished_at) from intel_runs where status = 'success') as last_run
where (select is_dashboard_user());

-- ---------------------------------------------------------------------------
-- Functions for the dashboard
-- ---------------------------------------------------------------------------
create or replace function intel_similar_games(payload jsonb) returns table (
    app_id bigint, similarity numeric, store_id text, name text, main_genre text, text_kind text)
language sql stable security invoker set search_path = public, extensions, pg_temp as $$
    with q as (
        select e.embedding, e.model from intel_embeddings e
        where e.app_id = (payload->>'app_id')::bigint
        order by e.created_at desc limit 1
    )
    select x.app_id, round((1 - (x.embedding <=> q.embedding))::numeric, 4), a.store_id,
           coalesce(n.canonical_name, n.en_name, n.original_name, a.app_id::text), g.normalized_genre, x.text_kind
    from q
    join lateral (
        select e.app_id, e.embedding, e.text_kind from intel_embeddings e
        where e.model = q.model and e.app_id <> (payload->>'app_id')::bigint
        order by e.embedding <=> q.embedding
        limit least(coalesce((payload->>'limit')::int, 12), 50) + 10
    ) x on true
    join apps a on a.app_id = x.app_id
    left join cache_app_names n on n.app_id = x.app_id
    left join cache_genre_main g on g.app_id = x.app_id
    where payload->>'store_id' is null or a.store_id = payload->>'store_id'
    order by x.embedding <=> q.embedding
    limit least(coalesce((payload->>'limit')::int, 12), 50)
$$;

-- one or more decisions about one game; optionally marks the game as fully reviewed
create or replace function intel_review(payload jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_app bigint := (payload->>'app_id')::bigint;
    d jsonb;
    n int := 0;
    v_val boolean;
    v_pct numeric;
begin
    if not can_review_intel() then
        raise exception 'not allowed to review classifications' using errcode = '42501';
    end if;
    if not exists (select 1 from apps where app_id = v_app) then
        raise exception 'unknown game %', v_app using errcode = '22023';
    end if;
    for d in select * from jsonb_array_elements(coalesce(payload->'decisions', '[]'::jsonb)) loop
        if not exists (select 1 from intel_taxonomy where attr_key = d->>'attr_key') then
            raise exception 'unknown attribute %', d->>'attr_key' using errcode = '22023';
        end if;
        insert into intel_reviews (app_id, attr_key, decision, classification_id, method, score, note, reviewed_by)
        select v_app, d->>'attr_key', d->>'decision', c.classification_id, c.method, c.score,
               nullif(left(d->>'note', 500), ''), auth.uid()
        from (select 1) one
        left join lateral (select classification_id, method, score from intel_classifications
                           where app_id = v_app and attr_key = d->>'attr_key'
                           order by calibrated_confidence desc nulls last, score desc nulls last limit 1) c on true;
        n := n + 1;
    end loop;
    if coalesce((payload->>'fully_reviewed')::boolean, false) then
        select value into v_pct from intel_config where key = 'validation_share_pct';
        v_val := (abs(hashtext('intel-validation:' || v_app::text)) % 100) < coalesce(v_pct, 25);
        insert into intel_verified_games (app_id, dimensions, is_validation, verified_by)
        values (v_app, coalesce((select array_agg(x) from jsonb_array_elements_text(payload->'dimensions') x), '{mechanic}'),
                v_val, auth.uid())
        on conflict (app_id) do update set dimensions = excluded.dimensions, verified_by = excluded.verified_by,
                                           verified_at = now();
    end if;
    return jsonb_build_object('decisions', n,
        'fully_reviewed', exists (select 1 from intel_verified_games where app_id = v_app),
        'validation', (select is_validation from intel_verified_games where app_id = v_app));
end $$;

-- precision / recall / F1 of each machine method on the manually verified validation games,
-- computed live from the decisions (no stored numbers to go stale)
create or replace view intel_manual_quality with (security_invoker = true) as
with v as (select app_id, dimensions from intel_verified_games where is_validation),
truth as (
    select m.app_id, m.attr_key from intel_manual_latest m join v using (app_id)
    where m.decision in ('approve', 'add')
    union
    select gm.app_id, gm.mechanic from game_mechanics gm join v using (app_id)
),
pred as (
    select distinct c.app_id, c.attr_key, c.method from intel_classifications c join v using (app_id)
),
attrs as (
    select t.attr_key, t.dimension, t.label, mt.method
    from intel_taxonomy t cross join (values ('keyword'), ('zero_shot'), ('trained_classifier')) mt(method)
    where t.active
),
counts as (
    select a.attr_key, a.dimension, a.label, a.method,
           (select count(*) from truth tr join v on v.app_id = tr.app_id and a.dimension = any (v.dimensions)
            where tr.attr_key = a.attr_key) as support,
           (select count(*) from pred p join v on v.app_id = p.app_id and a.dimension = any (v.dimensions)
            where p.attr_key = a.attr_key and p.method = a.method) as predicted,
           (select count(*) from pred p join truth tr using (app_id, attr_key)
            join v on v.app_id = p.app_id and a.dimension = any (v.dimensions)
            where p.attr_key = a.attr_key and p.method = a.method) as tp,
           (select count(*) from v where a.dimension = any (v.dimensions)) as games
    from attrs a
)
select attr_key, dimension, label, method, games, support, predicted, tp,
       predicted - tp as fp, support - tp as fn,
       case when predicted > 0 then round(tp::numeric / predicted, 3) end as precision,
       case when support > 0 then round(tp::numeric / support, 3) end as recall,
       case when predicted + support > 0 then round(2 * tp::numeric / (predicted + support), 3) end as f1,
       support >= coalesce((select value from intel_config where key = 'min_eval_support'), 5) as enough_support
from counts
where support > 0 or predicted > 0;

-- ---------------------------------------------------------------------------
-- Functions for the intelligence job (service role only)
-- ---------------------------------------------------------------------------
create or replace function intel_sync_taxonomy(payload jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    r jsonb;
    n int := 0;
begin
    -- parents first: two passes so a child can name a parent that appears later in the file
    for r in select * from jsonb_array_elements(payload->'attributes') loop
        insert into intel_taxonomy (attr_key, dimension, category, label, description, prompts, keywords,
                                    official_tags, multi, active, updated_at)
        values (r->>'key', r->>'dimension', r->>'category', r->>'label', r->>'description',
                coalesce((select array_agg(x) from jsonb_array_elements_text(r->'prompts') x), '{}'),
                coalesce((select array_agg(x) from jsonb_array_elements_text(r->'keywords') x), '{}'),
                coalesce((select array_agg(x) from jsonb_array_elements_text(r->'official_tags') x), '{}'),
                coalesce((r->>'multi')::boolean, true), true, now())
        on conflict (attr_key) do update set dimension = excluded.dimension, category = excluded.category,
            label = excluded.label, description = excluded.description, prompts = excluded.prompts,
            keywords = excluded.keywords, official_tags = excluded.official_tags, multi = excluded.multi,
            active = true, updated_at = now();
        n := n + 1;
    end loop;
    update intel_taxonomy t set parent_key = r.parent
    from (select x->>'key' as k, x->>'parent' as parent from jsonb_array_elements(payload->'attributes') x) r
    where t.attr_key = r.k and t.parent_key is distinct from r.parent;
    update intel_taxonomy set active = false, updated_at = now()
    where active and attr_key not in (select x->>'key' from jsonb_array_elements(payload->'attributes') x);
    return jsonb_build_object('attributes', n, 'inactive', (select count(*) from intel_taxonomy where not active));
end $$;

-- store genre (normalized), store tags (case-insensitive exact match with official_tags), price
create or replace function intel_refresh_official(payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
    delete from intel_official where true;
    insert into intel_official (app_id, attr_key, source, evidence)
    select distinct g.app_id, t.attr_key, 'store_genre', 'Store genre: ' || g.original_genre
    from cache_app_genre g
    join intel_taxonomy t on t.active and t.dimension = 'genre' and lower(t.label) = lower(g.normalized_genre)
    on conflict do nothing;
    -- Google Play category (GAME_PUZZLE ...), mapped with the same genre_map as everywhere else
    insert into intel_official (app_id, attr_key, source, evidence)
    select distinct l.app_id, t.attr_key, 'store_genre', 'Store category: ' || coalesce(l.genre, l.genre_id)
    from (select distinct on (s.app_id) s.app_id, s.genre, s.genre_id from app_snapshots s
          join apps a on a.app_id = s.app_id and a.store_id = 'google_play'
          where s.genre_id is not null order by s.app_id, s.collected_at desc) l
    join genre_map m on m.store_id = 'google_play' and m.source_value = l.genre_id
    join intel_taxonomy t on t.active and t.dimension = 'genre' and lower(t.label) = lower(m.normalized_genre)
    on conflict do nothing;
    insert into intel_official (app_id, attr_key, source, evidence)
    select s.app_id, t.attr_key, 'store_tag', 'Store tag: ' || min(tag)
    from app_snapshots s
    cross join lateral unnest(s.tags) tag
    join intel_taxonomy t on t.active and lower(tag) = any (select lower(x) from unnest(t.official_tags) x)
    group by s.app_id, t.attr_key
    on conflict do nothing;
    insert into intel_official (app_id, attr_key, source, evidence)
    select l.app_id, case when l.price > 0 then 'premium' else 'free_to_play' end, 'price',
           case when l.price > 0 then 'Store price: ' || l.price || ' ' || coalesce(l.currency, '') else 'Store price: free' end
    from (select distinct on (app_id) app_id, price, currency from app_snapshots where price is not null
          order by app_id, collected_at desc) l
    where exists (select 1 from intel_taxonomy t where t.active and t.attr_key in ('premium', 'free_to_play'))
    on conflict do nothing;
    analyze intel_official;
    return jsonb_build_object('rows', (select count(*) from intel_official),
                              'games', (select count(distinct app_id) from intel_official));
end $$;

create or replace function intel_start_run(payload jsonb) returns bigint
language sql security definer set search_path = public, pg_temp as $$
    insert into intel_runs (kind, model, model_version, code_version)
    values (coalesce(payload->>'kind', 'pipeline'), payload->>'model', payload->>'model_version', payload->>'code_version')
    returning run_id
$$;

create or replace function intel_finish_run(payload jsonb) returns void
language sql security definer set search_path = public, pg_temp as $$
    update intel_runs set finished_at = now(), status = payload->>'status', stats = coalesce(payload->'stats', '{}')
    where run_id = (payload->>'run_id')::bigint;
    delete from intel_cluster_runs where run_id not in (select run_id from intel_cluster_runs order by run_id desc limit 3);
    delete from intel_eval where run_id not in (select distinct run_id from intel_eval order by run_id desc limit 5);
$$;

-- games whose text changed since they were embedded with this model, or that were classified with
-- another model version; the text is the store name and the preferred stored description
create or replace function intel_work(payload jsonb) returns table (
    app_id bigint, store_id text, name text, lang text, body text, text_hash text, source text,
    needs_embedding boolean)
language sql stable security definer set search_path = public, pg_temp as $$
    with src as (
        select d.app_id, a.store_id, coalesce(n.original_name, d.app_id::text) as name, d.lang, d.body,
               md5(coalesce(n.original_name, '') || E'\n' || d.body) as text_hash,
               'app_texts:description:' || d.lang || coalesce(':' || d.country, '') as source
        from app_description_any d
        join apps a on a.app_id = d.app_id
        left join cache_app_names n on n.app_id = d.app_id
        where length(d.body) >= 40
    )
    select s.app_id, s.store_id, s.name, s.lang, s.body, s.text_hash, s.source,
           e.text_hash is distinct from s.text_hash as needs_embedding
    from src s
    left join intel_embeddings e on e.app_id = s.app_id and e.model = payload->>'model'
    where coalesce((payload->>'full')::boolean, false)
       or e.text_hash is distinct from s.text_hash
       or e.classified_version is distinct from payload->>'model_version'
    order by s.app_id
    limit coalesce((payload->>'limit')::int, 100000)
$$;

create or replace function intel_store_embeddings(payload jsonb) returns int
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare n int;
begin
    insert into intel_embeddings (app_id, model, text_hash, text_kind, lang, chunks, embedding, run_id)
    select (r->>'app_id')::bigint, payload->>'model', r->>'text_hash', coalesce(r->>'text_kind', 'description'),
           r->>'lang', (r->>'chunks')::int, (r->>'embedding')::extensions.vector, (payload->>'run_id')::bigint
    from jsonb_array_elements(payload->'rows') r
    on conflict (app_id, model) do update set text_hash = excluded.text_hash, text_kind = excluded.text_kind,
        lang = excluded.lang, chunks = excluded.chunks, embedding = excluded.embedding, run_id = excluded.run_id,
        created_at = now();
    get diagnostics n = row_count;
    return n;
end $$;

-- replaces the machine suggestions of the given games (all methods in payload->'methods')
create or replace function intel_store_classifications(payload jsonb) returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare n int;
begin
    delete from intel_classifications
    where app_id in (select x::bigint from jsonb_array_elements_text(payload->'app_ids') x)
      and method in (select x from jsonb_array_elements_text(payload->'methods') x);
    insert into intel_classifications (app_id, attr_key, method, model_version, evidence_text, source, score,
                                       calibrated_confidence, run_id)
    select (r->>'app_id')::bigint, r->>'attr_key', r->>'method', r->>'model_version', left(r->>'evidence_text', 400),
           r->>'source', (r->>'score')::numeric, (r->>'calibrated_confidence')::numeric, (payload->>'run_id')::bigint
    from jsonb_array_elements(payload->'rows') r
    where exists (select 1 from intel_taxonomy t where t.attr_key = r->>'attr_key' and t.active)
    on conflict (app_id, attr_key, method) do nothing;
    get diagnostics n = row_count;
    if payload ? 'model_version' then
        update intel_embeddings set classified_version = payload->>'model_version'
        where model = payload->>'model' and app_id in (select x::bigint from jsonb_array_elements_text(payload->'app_ids') x);
    end if;
    return n;
end $$;

create or replace function intel_embeddings_page(payload jsonb) returns table (app_id bigint, store_id text, embedding text)
language sql stable security definer set search_path = public, extensions, pg_temp as $$
    select e.app_id, a.store_id, e.embedding::text from intel_embeddings e join apps a using (app_id)
    where e.model = payload->>'model' and e.app_id > coalesce((payload->>'after')::bigint, 0)
    order by e.app_id limit coalesce((payload->>'limit')::int, 500)
$$;

-- reference labels for training and evaluation
create or replace function intel_labels(payload jsonb default '{}'::jsonb) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
    select jsonb_build_object(
        'manual', coalesce((select jsonb_agg(jsonb_build_object('app_id', app_id, 'attr_key', attr_key, 'decision', decision))
                            from intel_manual_latest where decision <> 'clear'), '[]'),
        'game_mechanics', coalesce((select jsonb_agg(jsonb_build_object('app_id', app_id, 'attr_key', mechanic))
                                    from game_mechanics), '[]'),
        'verified', coalesce((select jsonb_agg(jsonb_build_object('app_id', app_id, 'dimensions', dimensions,
                                                                  'is_validation', is_validation))
                              from intel_verified_games), '[]'),
        'official', coalesce((select jsonb_agg(jsonb_build_object('app_id', app_id, 'attr_key', attr_key, 'source', source))
                              from intel_official), '[]'),
        'main_genre', coalesce((select jsonb_agg(jsonb_build_object('app_id', g.app_id, 'attr_key', g.attr_key))
                                from intel_main_genre g), '[]'),
        'machine', coalesce((select jsonb_agg(jsonb_build_object('app_id', c.app_id, 'attr_key', c.attr_key))
                             from (select distinct c.app_id, c.attr_key from intel_classifications c
                                   join intel_taxonomy t on t.attr_key = c.attr_key and t.dimension = 'mechanic') c), '[]'),
        'config', (select jsonb_object_agg(key, value) from intel_config),
        'taxonomy', (select jsonb_agg(jsonb_build_object('key', attr_key, 'dimension', dimension, 'category', category,
                                                          'parent', parent_key, 'label', label, 'prompts', prompts,
                                                          'keywords', keywords, 'multi', multi))
                     from intel_taxonomy where active),
        'stats', coalesce((select jsonb_object_agg(attr_key, jsonb_build_object('median', median, 'p90', p90, 'n', n))
                           from intel_attr_stats where model_version = payload->>'model_version'), '{}'));
$$;

create or replace function intel_store_attr_stats(payload jsonb) returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare n int;
begin
    delete from intel_attr_stats where model_version = payload->>'model_version';
    insert into intel_attr_stats (attr_key, model_version, median, p90, n)
    select r->>'attr_key', payload->>'model_version', (r->>'median')::numeric, (r->>'p90')::numeric, (r->>'n')::int
    from jsonb_array_elements(payload->'rows') r;
    get diagnostics n = row_count;
    return n;
end $$;

create or replace function intel_store_clusters(payload jsonb) returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_run bigint := (payload->>'run_id')::bigint;
begin
    insert into intel_cluster_runs (run_id, model, params, n_games, n_clustered, n_noise)
    values (v_run, payload->>'model', payload->'params', (payload->>'n_games')::int,
            (payload->>'n_clustered')::int, (payload->>'n_noise')::int);
    insert into intel_clusters (run_id, cluster_id, size, suggested_name, keywords, genre_distribution,
                                common_mechanics, representative_app_ids, similar_clusters, store_distribution)
    select v_run, (c->>'cluster_id')::int, (c->>'size')::int, c->>'suggested_name',
           coalesce((select array_agg(x) from jsonb_array_elements_text(c->'keywords') x), '{}'),
           c->'genre_distribution', c->'common_mechanics',
           coalesce((select array_agg(x::bigint) from jsonb_array_elements_text(c->'representative_app_ids') x), '{}'),
           c->'similar_clusters', c->'store_distribution'
    from jsonb_array_elements(payload->'clusters') c;
    insert into intel_cluster_members (run_id, cluster_id, app_id, membership)
    select v_run, (m->>'cluster_id')::int, (m->>'app_id')::bigint, (m->>'membership')::numeric
    from jsonb_array_elements(payload->'members') m;
    return (select count(*) from intel_clusters where run_id = v_run);
end $$;

create or replace function intel_store_eval(payload jsonb) returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare n int;
begin
    insert into intel_eval (run_id, eval_set, attr_key, method, support, predicted, tp, fp, fn, precision, recall, f1, note)
    select (payload->>'run_id')::bigint, r->>'eval_set', r->>'attr_key', r->>'method', (r->>'support')::int,
           (r->>'predicted')::int, (r->>'tp')::int, (r->>'fp')::int, (r->>'fn')::int,
           (r->>'precision')::numeric, (r->>'recall')::numeric, (r->>'f1')::numeric, r->>'note'
    from jsonb_array_elements(payload->'rows') r
    on conflict do nothing;
    get diagnostics n = row_count;
    return n;
end $$;

-- machine suggestions checked against store data: the store's main genre (every game has at most
-- one, so precision and recall are exact) and store tags (stores list only some tags, so a
-- suggestion missing from the tags is not necessarily wrong: precision here is a lower bound)
create or replace view intel_official_quality with (security_invoker = true) as
with emb as (select e.app_id, a.store_id from intel_embeddings e join apps a using (app_id)),
genre_truth as (select g.app_id, g.attr_key from intel_main_genre g join emb using (app_id)),
genre_pred as (
    select c.app_id, c.attr_key, c.method from intel_classifications c
    join intel_taxonomy t on t.attr_key = c.attr_key and t.dimension = 'genre'
    where c.app_id in (select app_id from genre_truth)
),
tag_truth as (
    select distinct o.app_id, o.attr_key, e.store_id from intel_official o join emb e using (app_id)
    where o.source = 'store_tag'
),
tag_pred as (
    select c.app_id, c.attr_key, c.method from intel_classifications c join emb e using (app_id)
    where exists (select 1 from tag_truth s where s.attr_key = c.attr_key and s.store_id = e.store_id)
),
m(method) as (values ('keyword'), ('zero_shot'), ('trained_classifier')),
counts as (
    select 'official_genre'::text as eval_set, a.attr_key, m.method,
           (select count(*) from genre_truth x where x.attr_key = a.attr_key) as support,
           (select count(*) from genre_pred p where p.attr_key = a.attr_key and p.method = m.method) as predicted,
           (select count(*) from genre_pred p join genre_truth x using (app_id, attr_key)
            where p.attr_key = a.attr_key and p.method = m.method) as tp
    from (select distinct attr_key from genre_truth) a cross join m
    union all
    select 'official_tags', a.attr_key, m.method,
           (select count(*) from tag_truth x where x.attr_key = a.attr_key),
           (select count(*) from tag_pred p where p.attr_key = a.attr_key and p.method = m.method),
           (select count(*) from tag_pred p join (select distinct app_id, attr_key from tag_truth) x using (app_id, attr_key)
            where p.attr_key = a.attr_key and p.method = m.method)
    from (select distinct attr_key from tag_truth) a cross join m
)
select c.eval_set, c.attr_key, t.label, t.dimension, c.method, c.support, c.predicted, c.tp,
       c.predicted - c.tp as fp, c.support - c.tp as fn,
       case when c.predicted > 0 then round(c.tp::numeric / c.predicted, 3) end as precision,
       case when c.support > 0 then round(c.tp::numeric / c.support, 3) end as recall,
       case when c.predicted + c.support > 0 then round(2 * c.tp::numeric / (c.predicted + c.support), 3) end as f1,
       c.support >= coalesce((select value from intel_config where key = 'min_eval_support'), 5) as enough_support
from counts c join intel_taxonomy t on t.attr_key = c.attr_key
where c.predicted > 0;

-- latest cluster run, for the dashboard
create or replace view intel_clusters_latest with (security_invoker = true) as
select c.* from intel_clusters c where c.run_id = (select max(run_id) from intel_cluster_runs);
create or replace view intel_eval_latest with (security_invoker = true) as
select e.*, t.label, t.dimension from intel_eval e
left join intel_taxonomy t on t.attr_key = e.attr_key
where e.run_id = (select max(run_id) from intel_eval);

-- ---------------------------------------------------------------------------
-- Access: dashboard users read; writes only through the functions above
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
    foreach t in array array['intel_taxonomy', 'intel_config', 'intel_runs', 'intel_embeddings', 'intel_classifications',
                             'intel_official', 'intel_reviews', 'intel_verified_games', 'intel_attr_stats',
                             'intel_cluster_runs', 'intel_clusters', 'intel_cluster_members', 'intel_eval'] loop
        execute format('alter table %I enable row level security', t);
        execute format('drop policy if exists dashboard_read on %I', t);
        execute format('create policy dashboard_read on %I for select to authenticated using ((select is_dashboard_user()))', t);
        execute format('revoke all on %I from public, anon, authenticated', t);
        execute format('grant select on %I to authenticated', t);
    end loop;
end $$;

revoke all on intel_main_genre, intel_manual_latest, intel_game_attributes, intel_review_queue, intel_coverage, intel_manual_quality,
              intel_official_quality, intel_clusters_latest, intel_eval_latest from public, anon;
grant select on intel_main_genre, intel_manual_latest, intel_game_attributes, intel_review_queue, intel_coverage, intel_manual_quality,
              intel_official_quality, intel_clusters_latest, intel_eval_latest to authenticated;

revoke all on function can_review_intel(), intel_similar_games(jsonb), intel_review(jsonb), intel_sync_taxonomy(jsonb),
    intel_refresh_official(jsonb), intel_start_run(jsonb), intel_finish_run(jsonb), intel_work(jsonb),
    intel_store_embeddings(jsonb), intel_store_classifications(jsonb), intel_embeddings_page(jsonb), intel_labels(jsonb),
    intel_store_attr_stats(jsonb), intel_store_clusters(jsonb), intel_store_eval(jsonb) from public, anon, authenticated;
grant execute on function can_review_intel(), intel_similar_games(jsonb), intel_review(jsonb) to authenticated;
do $$
begin
    if exists (select 1 from pg_roles where rolname = 'service_role') then
        grant usage on schema extensions to service_role;
        grant execute on function intel_sync_taxonomy(jsonb), intel_refresh_official(jsonb), intel_start_run(jsonb),
            intel_finish_run(jsonb), intel_work(jsonb), intel_store_embeddings(jsonb), intel_store_classifications(jsonb),
            intel_embeddings_page(jsonb), intel_labels(jsonb), intel_store_attr_stats(jsonb), intel_store_clusters(jsonb),
            intel_store_eval(jsonb), can_review_intel() to service_role;
    end if;
end $$;

commit;
