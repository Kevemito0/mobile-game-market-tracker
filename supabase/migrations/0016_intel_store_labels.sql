-- 0016: game intelligence, after the first production run
--
-- 1. intel_work is read in pages: PostgREST returns at most 1000 rows per request, so the first
--    run saw 1000 of the games with a description.
-- 2. New method store_label_classifier: logistic regression on embeddings, trained on what the
--    stores themselves say (main store genre; Google Play / TapTap tags), calibrated (sigmoid) and
--    evaluated out-of-fold. Its accuracy is stored in intel_eval (store_genre_cv, store_tags_cv),
--    never measured on the labels it was trained on.
-- 3. Zero-shot margin raised from 0.08 to 0.16 (chosen on one half of the games against store tags,
--    confirmed on the other half: precision 0.248 / 0.249), at most 3 per dimension.

begin;

alter table intel_classifications drop constraint if exists intel_classifications_method_check;
alter table intel_classifications add constraint intel_classifications_method_check
    check (method in ('keyword', 'zero_shot', 'trained_classifier', 'store_label_classifier'));

insert into intel_config (key, value, description) values
    ('store_label_min_examples', 20, 'Games with a store genre or tag an attribute needs before a store-label classifier is trained for it'),
    ('store_label_min_confidence', 0.5, 'Lowest calibrated probability shown as a store-label classifier suggestion')
on conflict (key) do nothing;
update intel_config set value = 0.16 where key = 'zero_shot_min_margin' and value = 0.08;
update intel_config set value = 3 where key = 'zero_shot_max_per_dimension' and value = 4;

drop function if exists intel_work(jsonb);
create function intel_work(payload jsonb) returns table (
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
        where length(d.body) >= 40 and d.app_id > coalesce((payload->>'after')::bigint, 0)
    )
    select s.app_id, s.store_id, s.name, s.lang, s.body, s.text_hash, s.source,
           e.text_hash is distinct from s.text_hash as needs_embedding
    from src s
    left join intel_embeddings e on e.app_id = s.app_id and e.model = payload->>'model'
    where coalesce((payload->>'full')::boolean, false)
       or e.text_hash is distinct from s.text_hash
       or e.classified_version is distinct from payload->>'model_version'
    order by s.app_id
    limit least(coalesce((payload->>'limit')::int, 500), 1000)
$$;
revoke all on function intel_work(jsonb) from public, anon, authenticated;
do $$
begin
    if exists (select 1 from pg_roles where rolname = 'service_role') then
        grant execute on function intel_work(jsonb) to service_role;
    end if;
end $$;

commit;
