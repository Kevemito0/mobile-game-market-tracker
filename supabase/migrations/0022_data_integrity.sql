-- 0022: Market intelligence validation and data integrity (Phase 3C.3.1)
--
-- 1. Store-specific segments used pooled evidence: a store scope was computed with "all ranking
--    markets", so App Store positions, country reach, ratings, release dates and genres of a
--    verified twin entered Google Play segments. The job now receives every input per store and per
--    storefront, and gap_integrity() fails the job if evidence of another store ever appears again.
--    Results of method gap1 are marked invalid and no longer shown.
-- 2. One letter grade hid what was weak. Evidence quality is stored as four separate levels
--    (classification, sample, history, coverage); confidence is the weakest of them.
-- 3. Overlapping findings are grouped (group_key); the taxonomy is unchanged.
-- 4. Manual verification queue: influence x uncertainty.
-- 5. Mechanic charts use one ranking source (App Store) instead of mixing it with TapTap top 10s.
-- 6. pipeline_health(): freshness of every daily step.
begin;

insert into intel_config (key, value, description) values
    ('gap_q_sample_medium', 20, 'Games needed for a medium sample level'),
    ('gap_q_sample_high', 50, 'Games needed for a high sample level'),
    ('gap_q_history_medium', 14, 'Collected ranking days of the store needed for a medium history level'),
    ('gap_q_history_high', 28, 'Collected ranking days of the store needed for a high history level'),
    ('gap_q_coverage_medium', 0.40, 'Share of the scope''s games with known traits needed for a medium coverage level'),
    ('gap_q_coverage_high', 0.70, 'Share of the scope''s games with known traits needed for a high coverage level'),
    ('gap_q_manual_games', 5, 'Manually verified games a segment needs before classification can be rated high'),
    ('gap_group_overlap', 0.60, 'Findings whose game sets overlap at least this much (Jaccard) are shown as one group'),
    ('gap_queue_size', 200, 'Games kept in the manual verification queue')
on conflict (key) do nothing;

insert into intel_derivation_rules (target, any_of) values
    ('loop_race_win_upgrade', '{car_racing,moto_racing}'),
    ('loop_merge_order_unlock', '{merge,merge_sub}'),
    ('loop_idle_earn_reinvest', '{idle,prestige}'),
    ('loop_gather_craft_survive', '{survival}'),
    ('loop_bet_spin_win', '{slots,social_casino}')
on conflict (target) do nothing;
insert into gap_feasibility (attr_key, networking, backend, art, animation, content, liveops, technical) values
    ('loop_race_win_upgrade', 1, 1, 2, 1, 2, 1, 2),
    ('loop_merge_order_unlock', 0, 1, 2, 1, 2, 2, 1),
    ('loop_idle_earn_reinvest', 0, 0, 1, 1, 1, 1, 1),
    ('loop_gather_craft_survive', 0, 0, 2, 2, 2, 1, 2),
    ('loop_bet_spin_win', 0, 2, 2, 1, 2, 3, 1)
on conflict (attr_key) do nothing;

-- ---------------------------------------------------------------------------
-- mechanic job: where each trait was stated, one ranking source
-- ---------------------------------------------------------------------------
alter table mech_items add column if not exists stores text[] not null default '{}';   -- stores whose listing states or implies the trait

create or replace function mech_refresh(payload jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    cfg jsonb;
    dims text[] := '{}';
    min_methods int; min_cal numeric; recent_days int; top_rank int; sus_days int; sus_share numeric;
    win int; growth_min int; hist int; out jsonb;
begin
    select jsonb_object_agg(key, value) into cfg from intel_config;
    if coalesce((cfg->>'mech_dim_mechanic')::numeric, 1) > 0 then dims := dims || 'mechanic'::text; end if;
    if coalesce((cfg->>'mech_dim_subgenre')::numeric, 1) > 0 then dims := dims || 'subgenre'::text; end if;
    if coalesce((cfg->>'mech_dim_setting')::numeric, 1) > 0 then dims := dims || 'setting'::text; end if;
    if coalesce((cfg->>'mech_dim_core_loop')::numeric, 1) > 0 then dims := dims || 'core_loop'::text; end if;
    min_methods := coalesce((cfg->>'mech_min_methods')::int, 2);
    min_cal := coalesce((cfg->>'mech_min_calibrated')::numeric, 0.7);
    recent_days := coalesce((cfg->>'mech_recent_days')::int, 365);
    top_rank := coalesce((cfg->>'mech_top_rank')::int, 10);
    sus_days := coalesce((cfg->>'mech_sustained_min_days')::int, 14);
    sus_share := coalesce((cfg->>'mech_sustained_share')::numeric, 0.8);
    win := coalesce((cfg->>'mech_growth_window_days')::int, 14);
    growth_min := coalesce((cfg->>'mech_growth_min_days')::int, 28);

    -- transactions
    delete from mech_items where true;
    insert into mech_items (concept_id, attr_key, evidence, stores)
    with per as (
        select g.app_id, g.attr_key, min(g.pri) as best_pri,
               count(distinct g.method) filter (where g.method in ('keyword', 'zero_shot', 'derived_rule')) as n_text,
               bool_or(g.method = 'derived_rule' and g.source = 'derived:confirmed') as derived_confirmed,
               max(g.calibrated_confidence) filter (where g.method in ('store_label_classifier', 'trained_classifier')) as best_cal
        from intel_game_attributes g
        where g.dimension = any (dims)
        group by 1, 2
    )
    select m.concept_id, p.attr_key, case when min(p.best_pri) <= 2 then 'confirmed' else 'supported' end,
           array_agg(distinct a.store_id)
    from per p join mech_concept_map m on m.app_id = p.app_id join apps a on a.app_id = p.app_id
    where p.best_pri <= 2 or p.n_text >= min_methods or coalesce(p.best_cal, 0) >= min_cal
       or (p.derived_confirmed and coalesce((cfg->>'mech_derived_confirmed_counts')::numeric, 1) > 0)
    group by 1, 2;

    -- games: every distinct game with any store data, whether or not it has traits
    delete from mech_concepts where true;
    insert into mech_concepts (concept_id, app_ids, stores, main_genre, developer, release_date, recent, best_rank,
                               markets, sustained, items_confirmed, items_supported)
    with apps_c as (
        select m.concept_id, a.app_id, a.store_id from mech_concept_map m join apps a on a.app_id = m.app_id
    ),
    ranked as (
        select s.app_id, s.store_id || ':' || s.country as market, s.best_rank, s.days_on_chart, s.chart_days_since_first, s.chart_days
        from analytics_game_stats s join charts c on c.chart_id = s.chart_id
        where c.is_ranking
    ),
    rel as (select app_id, min(release_date) as d from cache_store_release group by 1),
    dev as (select distinct on (app_id) app_id, developer from cache_app_profile where developer is not null order by app_id, last_updated desc nulls last),
    g as (select distinct on (app_id) app_id, attr_key from intel_main_genre order by app_id, attr_key)
    select ac.concept_id, array_agg(distinct ac.app_id), array_agg(distinct ac.store_id),
           coalesce(max(g.attr_key) filter (where ac.app_id = ac.concept_id), max(g.attr_key)),
           coalesce(max(dev.developer) filter (where ac.app_id = ac.concept_id), max(dev.developer)),
           min(rel.d),
           case when min(rel.d) is null then null else min(rel.d) >= current_date - recent_days end,
           -- one ranking source only: a TapTap top 10 or a Xiaomi list position is not an App Store position
           (select min(r.best_rank) from ranked r where r.app_id = any (array_agg(ac.app_id)) and r.market like 'apple_app_store:%'),
           coalesce((select array_agg(distinct r.market) from ranked r where r.app_id = any (array_agg(ac.app_id))), '{}'),
           (select bool_or(r.days_on_chart::numeric / greatest(r.chart_days_since_first, 1) >= sus_share)
            from ranked r where r.app_id = any (array_agg(ac.app_id)) and r.chart_days_since_first >= sus_days
              and r.market like 'apple_app_store:%'),
           0, 0
    from apps_c ac
    left join rel on rel.app_id = ac.app_id
    left join dev on dev.app_id = ac.app_id
    left join g on g.app_id = ac.app_id
    group by ac.concept_id;

    update mech_concepts c set items_confirmed = x.nc, items_supported = x.ns
    from (select concept_id, count(*) filter (where evidence = 'confirmed') nc, count(*) ns from mech_items group by 1) x
    where x.concept_id = c.concept_id;

    -- collected days with a complete ranking snapshot
    select count(distinct (s.collected_at at time zone 'UTC')::date) into hist
    from chart_snapshot_completeness s join charts c on c.chart_id = s.chart_id
    where c.is_ranking and s.is_complete and c.store_id = 'apple_app_store';

    -- breakdowns: population = games with at least one trait in that mode
    delete from mech_breakdown where true;
    insert into mech_breakdown (mode, facet, facet_value, attr_key, games, group_games, share)
    with modes(mode) as (values ('confirmed'), ('supported')),
    pop as (
        select m.mode, c.* from modes m join mech_concepts c
            on (case when m.mode = 'confirmed' then c.items_confirmed else c.items_supported end) > 0
    ),
    groups as (
        select mode, concept_id, 'all'::text as facet, 'all'::text as facet_value from pop
        union all select mode, concept_id, 'genre', main_genre from pop where main_genre is not null
        union all select mode, concept_id, 'store', unnest(stores) from pop
        union all select mode, concept_id, 'market', unnest(markets) from pop
        union all select mode, concept_id, 'release', case when recent then 'recent' else 'older' end from pop where recent is not null
        union all select mode, concept_id, 'rank', case when best_rank <= top_rank then 'top' else 'ranked_lower' end from pop where best_rank is not null
        union all select mode, concept_id, 'presence', case when sustained then 'sustained' else 'not_sustained' end from pop where sustained is not null
    ),
    sizes as (select mode, facet, facet_value, count(distinct concept_id) n from groups group by 1, 2, 3)
    select gr.mode, gr.facet, gr.facet_value, i.attr_key, count(distinct gr.concept_id), s.n,
           round(count(distinct gr.concept_id)::numeric / s.n, 4)
    from groups gr
    join mech_items i on i.concept_id = gr.concept_id and (gr.mode = 'supported' or i.evidence = 'confirmed')
    join sizes s on s.mode = gr.mode and s.facet = gr.facet and s.facet_value = gr.facet_value
    group by gr.mode, gr.facet, gr.facet_value, i.attr_key, s.n;

    -- growth: share of games on ranking charts in the latest window vs the window before it
    if hist >= growth_min then
        insert into mech_breakdown (mode, facet, facet_value, attr_key, games, group_games, share)
        with days as (
            select d, row_number() over (order by d desc) k from (
                select distinct (s.collected_at at time zone 'UTC')::date d
                from chart_snapshot_completeness s join charts c on c.chart_id = s.chart_id where c.is_ranking and s.is_complete) x
        ),
        seen as (
            select distinct m.concept_id, case when dd.k <= win then 'current' else 'previous' end w
            from chart_entries e
            join chart_snapshot_completeness s on s.snapshot_id = e.snapshot_id and s.is_complete
            join charts c on c.chart_id = s.chart_id and c.is_ranking
            join days dd on dd.d = (s.collected_at at time zone 'UTC')::date and dd.k <= 2 * win
            join mech_concept_map m on m.app_id = e.app_id
        ),
        modes(mode) as (values ('confirmed'), ('supported')),
        pop as (
            select md.mode, se.concept_id, se.w from modes md join seen se on true
            join mech_concepts c on c.concept_id = se.concept_id
            where (case when md.mode = 'confirmed' then c.items_confirmed else c.items_supported end) > 0
        ),
        sizes as (select mode, w, count(*) n from pop group by 1, 2)
        select p.mode, 'window', p.w, i.attr_key, count(*), s.n, round(count(*)::numeric / s.n, 4)
        from pop p
        join mech_items i on i.concept_id = p.concept_id and (p.mode = 'supported' or i.evidence = 'confirmed')
        join sizes s on s.mode = p.mode and s.w = p.w
        group by p.mode, p.w, i.attr_key, s.n;
    end if;

    update mech_breakdown b set base_share = a.share, lift = round(b.share / nullif(a.share, 0), 3)
    from mech_breakdown a
    where a.mode = b.mode and a.attr_key = b.attr_key and a.facet = 'all' and b.facet not in ('all', 'window');
    -- for release, rank and presence the reference is all games of that facet (only charted games
    -- have a rank, only games with a known release date have a release group)
    update mech_breakdown b set base_share = x.share, lift = round(b.share / nullif(x.share, 0), 3)
    from (
        select mode, facet, attr_key, sum(games)::numeric / max(t.n) as share
        from mech_breakdown bb
        join (select mode m2, facet f2, sum(distinct_n) n from (
                  select distinct mode, facet, facet_value, group_games distinct_n from mech_breakdown where facet in ('release', 'rank', 'presence')) q
              group by 1, 2) t on t.m2 = bb.mode and t.f2 = bb.facet
        where facet in ('release', 'rank', 'presence')
        group by 1, 2, 3
    ) x
    where x.mode = b.mode and x.facet = b.facet and x.attr_key = b.attr_key;

    out := jsonb_build_object(
        'games', (select count(*) from mech_concepts),
        'apps', (select count(*) from apps),
        'merged_cross_store', (select count(*) from apps) - (select count(*) from mech_concepts),
        'games_with_confirmed', (select count(*) from mech_concepts where items_confirmed > 0),
        'games_with_supported', (select count(*) from mech_concepts where items_supported > 0),
        'items_confirmed', (select count(*) from mech_items where evidence = 'confirmed'),
        'items_supported_only', (select count(*) from mech_items where evidence = 'supported'),
        'dimensions', to_jsonb(dims),
        'history_days', hist,
        'growth_min_days', growth_min,
        'growth_available', hist >= growth_min,
        'sustained_min_days', sus_days,
        'games_with_presence', (select count(*) from mech_concepts where sustained is not null),
        'games_ranked', (select count(*) from mech_concepts where best_rank is not null),
        'games_with_release', (select count(*) from mech_concepts where release_date is not null),
        'rank_store', 'apple_app_store',
        'top_rank', top_rank, 'recent_days', recent_days,
        'min_group', coalesce((cfg->>'mech_min_group')::int, 20));
    insert into mech_status (id, computed_at, stats) values (1, now(), out)
    on conflict (id) do update set computed_at = excluded.computed_at, stats = excluded.stats;
    -- the job also needs the settings and the single-valued traits (they cannot co-occur)
    return out || jsonb_build_object('config', cfg,
        'single_valued', (select coalesce(jsonb_object_agg(attr_key, dimension), '{}') from intel_taxonomy
                          where not multi and dimension = any (dims)),
        -- traits stated by the same store tag (e.g. subgenre Shooter and mechanic Shooting): they
        -- co-occur by construction, so the job leaves such pairs out of rules and the rare-pair test
        'same_tag', (select coalesce(jsonb_agg(jsonb_build_array(x.a, x.b)), '[]') from (
            select distinct t1.attr_key a, t2.attr_key b
            from intel_taxonomy t1 join intel_taxonomy t2 on t1.attr_key < t2.attr_key
            where t1.dimension = any (dims) and t2.dimension = any (dims)
              and exists (select 1 from unnest(t1.official_tags) u1 join unnest(t2.official_tags) u2 on lower(u1) = lower(u2))) x));
end $$;

-- ---------------------------------------------------------------------------
-- market gaps: results
-- ---------------------------------------------------------------------------
alter table gap_runs add column if not exists invalid_reason text;
update gap_runs set invalid_reason = 'Store segments mixed evidence of other stores (fixed in 0022)' where method_version = 'gap1';

alter table gap_segments
    add column if not exists demand_status text,              -- ok | no_ranking_source | too_few_games | too_few_signals
    add column if not exists evidence_stores text[] not null default '{}',   -- stores whose rankings / ratings were used
    add column if not exists rank_games int,                  -- games listed in a store with a ranking source (the base of ranked)
    add column if not exists quality jsonb not null default '{}',
    add column if not exists confidence text check (confidence in ('high', 'medium', 'low', 'none')),
    add column if not exists twin_trait_share numeric,        -- games whose traits come only from the listing in another store
    add column if not exists cross_store jsonb;               -- the same games in other stores: comparison only, never in an index
alter table gap_findings
    add column if not exists quality jsonb not null default '{}',
    add column if not exists confidence text check (confidence in ('high', 'medium', 'low', 'none')),
    add column if not exists group_key text,
    add column if not exists group_size int not null default 1,
    add column if not exists is_primary boolean not null default true,
    add column if not exists related jsonb not null default '[]';

create or replace view gap_runs_valid with (security_invoker = true) as
select * from gap_runs where stats <> '{}' and invalid_reason is null;
drop view if exists gap_segments_latest;
create view gap_segments_latest with (security_invoker = true) as
select s.* from gap_segments s where s.run_id = (select max(run_id) from gap_runs_valid);
drop view if exists gap_findings_latest;
create view gap_findings_latest with (security_invoker = true) as
select f.* from gap_findings f where f.run_id = (select max(run_id) from gap_runs_valid);

create table if not exists intel_verification_queue (
    app_id       bigint primary key references apps (app_id) on delete cascade,
    concept_id   bigint not null,
    position     int not null,
    priority     numeric not null,       -- influence x uncertainty, 0-1; an ordering, not a probability
    influence    numeric not null,
    uncertainty  numeric not null,
    findings     int not null,           -- finding groups the game is part of
    chart_slots  int not null,
    unconfirmed  text[] not null,        -- traits in use that no store states and nobody checked
    candidates   text[] not null,        -- traits only one method suggested
    reasons      text[] not null,
    computed_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- market gaps: inputs per store and storefront
-- ---------------------------------------------------------------------------
drop function if exists gap_concepts(jsonb);
create function gap_concepts(payload jsonb)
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
    rat as (select pa.concept_id, pr.store_id, pr.country, avg(pr.p) p from pa join pr on pr.app_id = pa.app_id group by 1, 2, 3),
    rat_store as (select concept_id, store_id, avg(p) p, count(*) n from rat group by 1, 2),
    rel as (select app_id, min(release_date) d from cache_store_release group by 1),
    dev as (select distinct on (app_id) app_id, developer from cache_app_profile where developer is not null order by app_id, last_updated desc nulls last),
    gen as (select distinct on (app_id) app_id, attr_key from intel_main_genre order by app_id, attr_key),
    st as (
        select pa.concept_id, pa.store_id, min(rel.d) d, min(dev.developer) developer, min(gen.attr_key) genre, array_agg(pa.app_id order by pa.app_id) apps
        from pa left join rel on rel.app_id = pa.app_id left join dev on dev.app_id = pa.app_id left join gen on gen.app_id = pa.app_id
        group by 1, 2
    ),
    cand as (   -- gameplay traits with a suggestion that did not reach the evidence rule
        select pa.concept_id, array_agg(distinct c.attr_key order by c.attr_key) k, mode() within group (order by c.app_id) review_app
        from pa join intel_classifications c on c.app_id = pa.app_id
        join intel_taxonomy t on t.attr_key = c.attr_key and t.active and t.dimension in ('mechanic', 'subgenre', 'setting', 'core_loop')
        group by 1
    )
    select c.concept_id, c.main_genre, c.stores, c.developer, c.release_date, c.app_ids,
           coalesce((select array_agg(i.attr_key order by i.attr_key) from mech_items i where i.concept_id = c.concept_id and i.evidence = 'confirmed'), '{}'),
           coalesce((select array_agg(i.attr_key order by i.attr_key) from mech_items i where i.concept_id = c.concept_id), '{}'),
           coalesce((select jsonb_object_agg(i.attr_key, i.stores) from mech_items i where i.concept_id = c.concept_id), '{}'),
           (select jsonb_object_agg(st.store_id, jsonb_build_object('release', st.d, 'developer', st.developer, 'genre', st.genre, 'apps', st.apps,
                                    'rating', round(rs.p::numeric, 4), 'rating_n', coalesce(rs.n, 0)))
            from st left join rat_store rs on rs.concept_id = st.concept_id and rs.store_id = st.store_id where st.concept_id = c.concept_id),
           coalesce((select jsonb_object_agg(r.store_id || ':' || r.country, round(r.p::numeric, 4)) from rat r where r.concept_id = c.concept_id), '{}'),
           coalesce((select array(select unnest(cand.k) except select i.attr_key from mech_items i where i.concept_id = c.concept_id) from cand
                     where cand.concept_id = c.concept_id), '{}'),
           coalesce((select cand.review_app from cand where cand.concept_id = c.concept_id), c.concept_id)
    from page c order by c.concept_id;
$$;

create or replace function gap_context(payload jsonb) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
    select jsonb_build_object(
        'config', (select jsonb_object_agg(key, value) from intel_config),
        'feasibility', (select coalesce(jsonb_object_agg(attr_key, jsonb_build_object('networking', networking, 'backend', backend, 'art', art,
                            'animation', animation, 'content', content, 'liveops', liveops, 'technical', technical)), '{}') from gap_feasibility),
        'profile', (select profile from gap_profile where id = 1),
        'taxonomy', (select jsonb_agg(jsonb_build_object('attr_key', attr_key, 'dimension', dimension, 'label', label, 'parent_key', parent_key,
                            'keywords', keywords, 'official_tags', official_tags)) from intel_taxonomy where active),
        'history', jsonb_build_object(
            'chart_days', (select count(distinct (s.collected_at at time zone 'UTC')::date) from chart_snapshot_completeness s
                           join charts c on c.chart_id = s.chart_id where c.is_ranking and s.is_complete),
            'rating_days', (select count(distinct (collected_at at time zone 'UTC')::date) from app_metrics where rating_count is not null),
            'review_count', (select count(*) from app_reviews),
            -- per store: days with a complete ranking snapshot. A store that is not listed has no ranking source.
            'ranking_days', (select coalesce(jsonb_object_agg(store_id, d), '{}') from (
                select c.store_id, count(distinct (s.collected_at at time zone 'UTC')::date) d
                from chart_snapshot_completeness s join charts c on c.chart_id = s.chart_id
                where c.is_ranking and s.is_complete group by 1) x),
            -- ratings are refreshed about weekly per game, so growth needs two readings of the same game a week apart
            'rating_repeat_games', (select coalesce(jsonb_object_agg(store_id, n), '{}') from (
                select a.store_id, count(*) n from (
                    select app_id, country from app_metrics where rating_count is not null
                    group by 1, 2 having max(collected_at) - min(collected_at) >= interval '7 days') m
                join apps a on a.app_id = m.app_id group by 1) x)),
        'verified_games', (select coalesce(jsonb_agg(distinct m.concept_id), '[]') from intel_verified_games v
                           join mech_concept_map m on m.app_id = v.app_id),
        'external', (select coalesce(jsonb_agg(jsonb_build_object('metric_type', metric_type, 'data_class', data_class, 'genre', normalized_genre,
                            'value', value, 'unit', unit, 'period_start', period_start, 'period_end', period_end, 'name', metric_name)), '[]')
                     from external_metrics where normalized_genre is not null),
        'embedding_model', (select model from intel_embeddings group by model order by count(*) desc limit 1),
        'rare_pairs', (select coalesce(jsonb_agg(to_jsonb(p) - 'run_id'), '[]') from mech_pairs_latest p where p.verdict = 'rarer'),
        'total_concepts', (select count(*) from mech_concepts),
        'external_total', (select count(*) from external_metrics),
        'external_linked', (select count(*) from external_metrics where app_id is not null));
$$;

create or replace function gap_store_results(payload jsonb) returns bigint
language plpgsql security definer set search_path = public, pg_temp as $$
declare rid bigint;
begin
    if payload ? 'run_id' then
        rid := (payload->>'run_id')::bigint;
    else
        insert into gap_runs (method_version, params) values (payload->>'method_version', coalesce(payload->'params', '{}'))
        returning run_id into rid;
    end if;
    insert into gap_segments
    select (jsonb_populate_record(null::gap_segments, r || jsonb_build_object('run_id', rid))).*
    from jsonb_array_elements(coalesce(payload->'segments', '[]')) r
    on conflict do nothing;
    insert into gap_findings (run_id, mode, scope, gap_type, items, genre, title, explanation, evidence, risks, stability, n, effect,
                              ci_low, ci_high, q_value, evidence_grade, comparable, diagnostics, feas_scope, feas_total, sort_key,
                              quality, confidence, group_key, group_size, is_primary, related)
    select rid, f.mode, f.scope, f.gap_type, f.items, f.genre, f.title, f.explanation, coalesce(f.evidence, '{}'), coalesce(f.risks, '[]'),
           f.stability, f.n, f.effect, f.ci_low, f.ci_high, f.q_value, f.evidence_grade, coalesce(f.comparable, '{}'), f.diagnostics,
           f.feas_scope, f.feas_total, f.sort_key,
           coalesce(f.quality, '{}'), f.confidence, f.group_key, coalesce(f.group_size, 1), coalesce(f.is_primary, true), coalesce(f.related, '[]')
    from jsonb_populate_recordset(null::gap_findings, coalesce(payload->'findings', '[]')) f;
    if payload ? 'stats' then
        update gap_runs set stats = payload->'stats' where run_id = rid;
        delete from gap_runs where run_id not in (select run_id from gap_runs order by run_id desc limit 3);
    end if;
    return rid;
end $$;

create or replace function gap_store_queue(payload jsonb) returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare n int;
begin
    delete from intel_verification_queue where true;
    insert into intel_verification_queue (app_id, concept_id, position, priority, influence, uncertainty, findings, chart_slots, unconfirmed, candidates, reasons)
    select r.app_id, r.concept_id, r.position, r.priority, r.influence, r.uncertainty, r.findings, r.chart_slots, r.unconfirmed, r.candidates, r.reasons
    from jsonb_populate_recordset(null::intel_verification_queue, coalesce(payload->'rows', '[]')) r
    on conflict (app_id) do nothing;
    get diagnostics n = row_count;
    return n;
end $$;

-- ---------------------------------------------------------------------------
-- integrity: every check returns the number of violating rows (0 = fine). Independent of the
-- Python job: it recomputes store facts from the raw tables.
-- ---------------------------------------------------------------------------
create or replace function gap_integrity(payload jsonb) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
    with r as (select coalesce((payload->>'run_id')::bigint, (select max(run_id) from gap_runs_valid)) id),
    s as materialized (
        select g.*, case when scope like 'store:%' then substr(scope, 7) when scope like 'market:%' then split_part(scope, ':', 2) end as sid,
               case when scope like 'market:%' then split_part(scope, ':', 3) end as ctry
        from gap_segments g where g.run_id = (select id from r)
    ),
    ranking as materialized (select distinct c.store_id from chart_snapshot_completeness x join charts c on c.chart_id = x.chart_id where c.is_ranking and x.is_complete),
    pos as materialized (   -- distinct games holding a position now, per store and country
        select distinct c.store_id, c.country, m.concept_id from latest_complete_chart_entries l
        join charts c on c.chart_id = l.chart_id and c.is_ranking join mech_concept_map m on m.app_id = l.app_id
    ),
    cs as materialized (select distinct m.concept_id, a.store_id from mech_concept_map m join apps a on a.app_id = m.app_id),
    f as (select * from gap_findings where run_id = (select id from r))
    select jsonb_build_object(
        'segments', (select count(*) from s),
        'rank_evidence_without_ranking_source', (select count(*) from s where sid is not null and sid not in (select store_id from ranking)
            and (ranked > 0 or slots > 0 or top10 > 0 or rep_ratio is not null or demand_components ?| array['rep_ratio', 'top10'])),
        'demand_index_without_ranking_source', (select count(*) from s where sid is not null and sid not in (select store_id from ranking) and demand_index is not null),
        'more_ranked_than_store_has', (select count(*) from s where sid is not null and ranked > (
            select count(distinct p.concept_id) from pos p where p.store_id = s.sid and (s.ctry is null or p.country = s.ctry))),
        'country_reach_outside_app_store', (select count(*) from s where countries_mean is not null and sid is distinct from 'apple_app_store' and scope <> 'all'),
        'evidence_from_another_store', (select count(*) from s where sid is not null and not (evidence_stores <@ array[sid])),
        'comparable_game_not_in_store', (select count(*) from s, unnest(s.comparable) x where s.sid is not null
            and not exists (select 1 from cs where cs.concept_id = x and cs.store_id = s.sid)),
        'demand_index_below_minimum', (select count(*) from s where demand_index is not null and (n_games < 5 or demand_indicators < 2)),
        'confidence_above_weakest_part', (select count(*) from s where exists (select 1 from jsonb_each(s.quality) q
            where array_position(array['none', 'low', 'medium', 'high'], s.confidence) > array_position(array['none', 'low', 'medium', 'high'], q.value->>'level'))),
        'demand_finding_without_demand', (select count(*) from f where gap_type = 'high_demand_low_supply' and not exists (
            select 1 from s where s.mode = f.mode and s.scope = f.scope and s.items = f.items and s.demand_index is not null)),
        'finding_group_without_one_primary', (select count(*) from (select mode, group_key from f group by 1, 2 having count(*) filter (where is_primary) <> 1) x));
$$;

-- ---------------------------------------------------------------------------
-- freshness of the daily pipeline
-- ---------------------------------------------------------------------------
create or replace function pipeline_health(payload jsonb default '{}') returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
    with lim as (select make_interval(hours => coalesce((payload->>'max_age_hours')::int, 36)) m),
    rk as (
        select c.source_id, max(s.collected_at) filter (where s.is_complete) last_ok, count(distinct c.chart_id) charts,
               count(distinct c.chart_id) filter (where s.is_complete and s.collected_at > now() - (select m from lim)) fresh
        from charts c left join chart_snapshot_completeness s on s.chart_id = c.chart_id
        where c.is_ranking and c.active group by 1
    ),
    steps as (
        select 'rankings: ' || source_id as step, last_ok as last_at, fresh || ' of ' || charts || ' charts complete' as detail, fresh = charts as ok from rk
        union all select 'ratings', max(collected_at), count(distinct app_id) filter (where collected_at > now() - (select m from lim)) || ' games refreshed',
                         max(collected_at) > now() - (select m from lim) from app_metrics where rating_count is not null
        union all select 'descriptions', max(collected_at), count(*) filter (where collected_at > now() - (select m from lim)) || ' added or changed; '
                         || (select count(*) from apps a where not exists (select 1 from app_texts t where t.app_id = a.app_id and t.field = 'description')) || ' listings still without one',
                         max(collected_at) > now() - 2 * (select m from lim) from app_texts where field = 'description'
        union all select 'embeddings', max(created_at), (select count(*) from app_description_any d where length(d.body) >= 40
                         and not exists (select 1 from intel_embeddings e where e.app_id = d.app_id)) || ' descriptions waiting',
                         not exists (select 1 from app_description_any d where length(d.body) >= 40 and d.collected_at < now() - (select m from lim)
                                     and not exists (select 1 from intel_embeddings e where e.app_id = d.app_id)) from intel_embeddings
        union all select 'game intelligence', max(finished_at), max(status), coalesce(max(finished_at) > now() - (select m from lim), false) from intel_runs where status = 'success'
        union all select 'mechanics', max(created_at), null, coalesce(max(created_at) > now() - (select m from lim), false) from mech_runs
        union all select 'market gaps', max(created_at), null, coalesce(max(created_at) > now() - (select m from lim), false) from gap_runs_valid
    )
    select jsonb_build_object('checked_at', now(), 'ok', (select bool_and(coalesce(ok, false)) from steps),
        'steps', (select jsonb_agg(jsonb_build_object('step', step, 'last_at', last_at, 'detail', detail, 'ok', coalesce(ok, false)) order by step) from steps));
$$;

-- games of a store that have no description yet (used for Xiaomi detail pages, which robots.txt allows)
create or replace function store_description_queue(payload jsonb) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
    select coalesce(jsonb_agg(q.store_app_id order by q.app_id), '[]') from (
        select a.app_id, a.store_app_id from apps a
        where a.store_id = payload->>'store_id'
          and not exists (select 1 from app_texts t where t.app_id = a.app_id and t.field = 'description')
          and not exists (select 1 from description_attempts d where d.app_id = a.app_id and d.attempted_at > now() - interval '30 days')
        order by a.app_id limit least(coalesce((payload->>'limit')::int, 40), 200)) q;
$$;

-- ---------------------------------------------------------------------------
-- access
-- ---------------------------------------------------------------------------
alter table intel_verification_queue enable row level security;
drop policy if exists dashboard_read on intel_verification_queue;
create policy dashboard_read on intel_verification_queue for select to authenticated using ((select is_dashboard_user()));
revoke all on intel_verification_queue, gap_runs_valid, gap_segments_latest, gap_findings_latest from public, anon, authenticated;
grant select on intel_verification_queue, gap_runs_valid, gap_segments_latest, gap_findings_latest to authenticated;
revoke all on function mech_refresh(jsonb), gap_concepts(jsonb), gap_context(jsonb), gap_store_results(jsonb), gap_store_queue(jsonb), gap_integrity(jsonb),
    pipeline_health(jsonb), store_description_queue(jsonb) from public, anon, authenticated;
do $$
begin
    if exists (select 1 from pg_roles where rolname = 'service_role') then
        grant execute on function mech_refresh(jsonb), gap_concepts(jsonb), gap_context(jsonb), gap_store_results(jsonb), gap_store_queue(jsonb),
            gap_integrity(jsonb), pipeline_health(jsonb), store_description_queue(jsonb) to service_role;
        grant select on gap_runs_valid, gap_segments_latest, gap_findings_latest to service_role;
    end if;
end $$;

commit;
