-- 0023: gap_concepts() computed the per-store facts once per game (13.8 s for 1,000 games in
-- production, over the 8 s limit). Same result, each part computed once and joined.
begin;

create or replace function gap_concepts(payload jsonb)
returns table (concept_id bigint, main_genre text, stores text[], developer text, release_date date, app_ids bigint[],
               items_confirmed text[], items_supported text[], trait_stores jsonb, per_store jsonb, ratings jsonb,
               candidates text[], review_app_id bigint)
language sql stable security definer set search_path = public, pg_temp as $$
    with page as materialized (
        select * from mech_concepts c where c.concept_id > coalesce((payload->>'after')::bigint, 0)
        order by c.concept_id limit least(coalesce((payload->>'limit')::int, 1000), 1000)
    ),
    pa as materialized (select p.concept_id, a.app_id, a.store_id from page p join apps a on a.app_id = any (p.app_ids)),
    latest as (
        select distinct on (m.app_id, m.country) m.app_id, m.country, m.rating_count, a.store_id
        from app_metrics m join apps a on a.app_id = m.app_id
        where m.rating_count is not null order by m.app_id, m.country, m.collected_at desc
    ),
    pr as materialized (   -- percentile of the rating count among games of the same store and storefront
        select app_id, store_id, country, percent_rank() over (partition by store_id, country order by rating_count) p from latest
    ),
    rat as materialized (select pa.concept_id, pr.store_id, pr.country, avg(pr.p) p from pa join pr on pr.app_id = pa.app_id group by 1, 2, 3),
    rat_store as materialized (select concept_id, store_id, avg(p) p, count(*) n from rat group by 1, 2),
    rel as materialized (select app_id, min(release_date) d from cache_store_release group by 1),
    dev as materialized (select distinct on (app_id) app_id, developer from cache_app_profile where developer is not null order by app_id, last_updated desc nulls last),
    gen as materialized (select distinct on (app_id) app_id, attr_key from intel_main_genre order by app_id, attr_key),
    st as materialized (
        select pa.concept_id, pa.store_id, min(rel.d) d, min(dev.developer) developer, min(gen.attr_key) genre, array_agg(pa.app_id order by pa.app_id) apps
        from pa left join rel on rel.app_id = pa.app_id left join dev on dev.app_id = pa.app_id left join gen on gen.app_id = pa.app_id
        group by 1, 2
    ),
    per as materialized (
        select st.concept_id, jsonb_object_agg(st.store_id, jsonb_build_object('release', st.d, 'developer', st.developer, 'genre', st.genre, 'apps', st.apps,
                                               'rating', round(rs.p::numeric, 4), 'rating_n', coalesce(rs.n, 0))) j
        from st left join rat_store rs on rs.concept_id = st.concept_id and rs.store_id = st.store_id group by 1
    ),
    mkt as materialized (select concept_id, jsonb_object_agg(store_id || ':' || country, round(p::numeric, 4)) j from rat group by 1),
    it as materialized (
        select i.concept_id, array_agg(i.attr_key order by i.attr_key) filter (where i.evidence = 'confirmed') c,
               array_agg(i.attr_key order by i.attr_key) s, jsonb_object_agg(i.attr_key, i.stores) j
        from mech_items i join page p on p.concept_id = i.concept_id group by 1
    ),
    cand as materialized (   -- gameplay traits with a suggestion that did not reach the evidence rule
        select pa.concept_id, array_agg(distinct c.attr_key order by c.attr_key) k, mode() within group (order by c.app_id) review_app
        from pa join intel_classifications c on c.app_id = pa.app_id
        join intel_taxonomy t on t.attr_key = c.attr_key and t.active and t.dimension in ('mechanic', 'subgenre', 'setting', 'core_loop')
        group by 1
    )
    select c.concept_id, c.main_genre, c.stores, c.developer, c.release_date, c.app_ids,
           coalesce(it.c, '{}'), coalesce(it.s, '{}'), coalesce(it.j, '{}'), per.j, coalesce(mkt.j, '{}'),
           array(select unnest(cand.k) except select unnest(it.s) order by 1), coalesce(cand.review_app, c.concept_id)
    from page c
    left join it on it.concept_id = c.concept_id
    left join per on per.concept_id = c.concept_id
    left join mkt on mkt.concept_id = c.concept_id
    left join cand on cand.concept_id = c.concept_id
    order by c.concept_id;
$$;

commit;
