-- Fixes after the first production run of Phase 3C.8 (docs/DATASET.md, docs/STORAGE.md).
begin;

-- 1. The review queue compared every game with every description and ran into the time limit. Same rule, joined by listing.
do $$
declare src text := pg_get_functiondef('review_queue_build(jsonb)'::regprocedure);
        a int := position('    select distinct on (c.concept_id) c.concept_id, d.app_id from mech_concepts c' in src); b int := position('    select count(*) into pool from rq;' in src);
begin
    if a = 0 or b < a then raise exception 'review_queue_build has another form than expected'; end if;
    execute left(src, a - 1) || $q$    with l as materialized (select c.concept_id, x.app_id from mech_concepts c cross join lateral unnest(c.app_ids) x(app_id)),
    seen as materialized (select app_id from intel_verified_games union select app_id from review_queue union select app_id from intel_reviews),
    used as materialized (select distinct l.concept_id from l join seen using (app_id)),
    t as materialized (select app_id, bool_or(lang = 'en') en from app_texts where field = 'description' and length(body) >= 80 group by 1)
    select distinct on (l.concept_id) l.concept_id, l.app_id from l join t using (app_id)
    where not exists (select 1 from used u where u.concept_id = l.concept_id) order by l.concept_id, t.en desc, l.app_id;
$q$ || substr(src, b);
end $$;

-- 2. New games per day: divided by the days that were really observed, not always by 14
do $$
declare src text := pg_get_functiondef('storage_status(jsonb)'::regprocedure); was text := 'select count(*)::numeric / 14 a_day from apps';
begin
    if position(was in src) = 0 then raise exception 'storage_status has another form than expected'; end if;
    execute replace(src, was, 'select count(*)::numeric / least(14, greatest(1, (select extract(epoch from now() - min(first_seen_at)) / 86400 - 1 from apps))) a_day from apps');
end $$;

-- 3. Give back the empty room left when every game was read again with the new trait list. Only space of rows that no
--    longer exist is returned; every present row is kept.
cluster intel_classifications using intel_classifications_app_id_attr_key_method_key;
cluster gap_segments using gap_segments_pkey;
cluster intel_embeddings using intel_embeddings_pkey;
commit;
analyze intel_classifications;
analyze gap_segments;
analyze intel_embeddings;
