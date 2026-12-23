-- 0020: mech_refresh also returns the trait pairs stated by the same store tag (for example the
-- subgenre Shooter and the mechanic Shooting / aiming). They co-occur by construction, so the job
-- leaves them out of association rules and the rare-pair test (docs/MECHANICS.md).
begin;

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
    insert into mech_items (concept_id, attr_key, evidence)
    with per as (
        select g.app_id, g.attr_key, min(g.pri) as best_pri,
               count(distinct g.method) filter (where g.method in ('keyword', 'zero_shot')) as n_text,
               max(g.calibrated_confidence) filter (where g.method in ('store_label_classifier', 'trained_classifier')) as best_cal
        from intel_game_attributes g
        where g.dimension = any (dims)
        group by 1, 2
    )
    select m.concept_id, p.attr_key, case when min(p.best_pri) <= 2 then 'confirmed' else 'supported' end
    from per p join mech_concept_map m on m.app_id = p.app_id
    where p.best_pri <= 2 or p.n_text >= min_methods or coalesce(p.best_cal, 0) >= min_cal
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
           (select min(r.best_rank) from ranked r where r.app_id = any (array_agg(ac.app_id))),
           coalesce((select array_agg(distinct r.market) from ranked r where r.app_id = any (array_agg(ac.app_id))), '{}'),
           (select bool_or(r.days_on_chart::numeric / greatest(r.chart_days_since_first, 1) >= sus_share)
            from ranked r where r.app_id = any (array_agg(ac.app_id)) and r.chart_days_since_first >= sus_days),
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
    from chart_snapshot_completeness s join charts c on c.chart_id = s.chart_id where c.is_ranking and s.is_complete;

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

revoke all on function mech_refresh(jsonb) from public, anon, authenticated;
do $$
begin
    if exists (select 1 from pg_roles where rolname = 'service_role') then
        grant execute on function mech_refresh(jsonb) to service_role;
    end if;
end $$;

commit;
