-- Faster daily rebuild steps (Phase 3C.6, docs/PERFORMANCE.md). Results are the same; only the work changes.
--
-- What happened on 24 Dec 2026: intel_derive_rules hit the 8 s limit. It normally takes under a second. The step
-- before it, intel_refresh_official, had just used 7.3 s of CPU comparing every store tag of every saved listing
-- with every tag of every trait (about ten million comparisons), and all tables were deleted and written again.
-- On the free plan that uses up the CPU allowance, and the next query runs many times slower.

-- store facts: tags are looked up in a list, and only changed rows are written
create or replace function intel_refresh_official(payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
    drop table if exists new_official;
    create temp table new_official on commit drop as
    with genre as (
        select distinct on (g.app_id, t.attr_key) g.app_id, t.attr_key, 'store_genre'::text source, 'Store genre: ' || g.original_genre evidence, 1 p
        from cache_app_genre g join intel_taxonomy t on t.active and t.dimension = 'genre' and lower(t.label) = lower(g.normalized_genre)
        order by g.app_id, t.attr_key, lower(g.original_genre) <> lower(t.label), g.original_genre      -- the English name when there is one
    ),
    play as (            -- Google Play category (GAME_PUZZLE ...), mapped with the same genre_map as everywhere else
        select distinct l.app_id, t.attr_key, 'store_genre', 'Store category: ' || coalesce(l.genre, l.genre_id), 2
        from (select distinct on (s.app_id) s.app_id, s.genre, s.genre_id from app_snapshots s
              join apps a on a.app_id = s.app_id and a.store_id = 'google_play'
              where s.genre_id is not null order by s.app_id, s.collected_at desc) l
        join genre_map m on m.store_id = 'google_play' and m.source_value = l.genre_id
        join intel_taxonomy t on t.active and t.dimension = 'genre' and lower(t.label) = lower(m.normalized_genre)
    ),
    names as materialized (select distinct lower(x) k, t.attr_key from intel_taxonomy t cross join lateral unnest(t.official_tags) x where t.active),
    tags as materialized (select distinct s.app_id, x tag from app_snapshots s cross join lateral unnest(s.tags) x),
    tagged as (select a.app_id, n.attr_key, 'store_tag', 'Store tag: ' || min(a.tag), 3 from tags a join names n on n.k = lower(a.tag) group by 1, 2),
    price as (
        select l.app_id, case when l.price > 0 then 'premium' else 'free_to_play' end, 'price',
               case when l.price > 0 then 'Store price: ' || l.price || ' ' || coalesce(l.currency, '') else 'Store price: free' end, 4
        from (select distinct on (app_id) app_id, price, currency from app_snapshots where price is not null order by app_id, collected_at desc) l
        where exists (select 1 from intel_taxonomy t where t.active and t.attr_key in ('premium', 'free_to_play'))
    )
    select distinct on (app_id, attr_key, source) app_id, attr_key, source, evidence
    from (select * from genre union all select * from play union all select * from tagged union all select * from price) x order by app_id, attr_key, source, p;
    analyze new_official;
    delete from intel_official o where not exists (select 1 from new_official n where (n.app_id, n.attr_key, n.source) = (o.app_id, o.attr_key, o.source));
    insert into intel_official as o (app_id, attr_key, source, evidence) select app_id, attr_key, source, evidence from new_official
    on conflict (app_id, attr_key, source) do update set evidence = excluded.evidence where o.evidence is distinct from excluded.evidence;
    drop table new_official;
    analyze intel_official;
    return jsonb_build_object('rows', (select count(*) from intel_official), 'games', (select count(distinct app_id) from intel_official));
end $$;

-- implied core loops: compare with what is stored instead of deleting and writing everything
create or replace function intel_derive_rules(payload jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    min_methods int := coalesce((select value from intel_config where key = 'mech_min_methods'), 2)::int;
    min_cal numeric := coalesce((select value from intel_config where key = 'mech_min_calibrated'), 0.7);
    want text[] := (select array_agg(distinct k) from intel_derivation_rules, unnest(any_of) k where active);
    changed int; n int;
begin
    drop table if exists new_rules;
    create temp table new_rules on commit drop as
    with ev as (
        select g.app_id, g.attr_key, min(g.pri) bp,
               count(distinct g.method) filter (where g.method in ('keyword', 'zero_shot')) nt,
               max(g.calibrated_confidence) filter (where g.method in ('store_label_classifier', 'trained_classifier')) bc
        from intel_game_attributes g where g.attr_key = any (want)
        group by 1, 2
    ),
    ok as (select app_id, attr_key, bp <= 2 as confirmed from ev where bp <= 2 or nt >= min_methods or coalesce(bc, 0) >= min_cal)
    select ok.app_id, r.target attr_key,
           'Implied by ' || string_agg(distinct t.label || case when ok.confirmed then ' (store or checked)' else ' (AI, supported)' end, ', ') evidence_text,
           case when bool_or(ok.confirmed) then 'derived:confirmed' else 'derived:supported' end source, count(*)::numeric score
    from ok
    join intel_derivation_rules r on r.active and ok.attr_key = any (r.any_of)
    join intel_taxonomy tt on tt.attr_key = r.target and tt.active
    join intel_taxonomy t on t.attr_key = ok.attr_key
    group by ok.app_id, r.target;
    get diagnostics n = row_count;
    delete from intel_classifications c where c.method = 'derived_rule'
        and not exists (select 1 from new_rules x where x.app_id = c.app_id and x.attr_key = c.attr_key);
    insert into intel_classifications as c (app_id, attr_key, method, model_version, evidence_text, source, score, calibrated_confidence)
    select app_id, attr_key, 'derived_rule', 'rules:v1', evidence_text, source, score, null from new_rules
    on conflict (app_id, attr_key, method) do update set evidence_text = excluded.evidence_text, source = excluded.source, score = excluded.score
    where (c.evidence_text, c.source, c.score) is distinct from (excluded.evidence_text, excluded.source, excluded.score);
    get diagnostics changed = row_count;
    drop table new_rules;
    return jsonb_build_object('derived', n, 'written', changed);
end $$;

-- feasibility: the same traits appear in many markets, so each combination is worked out once
create or replace function gap_apply_feasibility(payload jsonb) returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare prof jsonb := (select profile from gap_profile where id = 1); rid bigint := coalesce((payload->>'run_id')::bigint, (select max(run_id) from gap_runs)); n int;
begin
    with s0 as materialized (select ctid c, case when seg_type in ('genre_trait', 'genre') then items[2:] else items end i from gap_segments where run_id = rid),
    d as materialized (select i, gap_feasibility_of(i, prof) f from (select distinct i from s0) q)
    update gap_segments s set feas_factors = d.f->'factors', feas_total = (d.f->>'total')::int, feas_scope = d.f->>'scope',
                              feas_team = d.f->>'team', feas_prototype = d.f->>'prototype', feas_known = (d.f->>'known')::boolean
    from s0 join d on d.i = s0.i where s.ctid = s0.c;
    get diagnostics n = row_count;
    with s0 as materialized (select finding_id, case when genre is not null then items[2:] else items end i from gap_findings where run_id = rid),
    d as materialized (select i, gap_feasibility_of(i, prof) f from (select distinct i from s0) q)
    update gap_findings f set feas_scope = d.f->>'scope', feas_total = (d.f->>'total')::int from s0 join d on d.i = s0.i where f.finding_id = s0.finding_id;
    return n;
end $$;

-- games and traits: chart facts are collected once per game, unchanged traits are not written again
create or replace function mech_refresh(payload jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    cfg jsonb;
    dims text[] := '{}';
    min_methods int; min_cal numeric; recent_days int; top_rank int; sus_days int; sus_share numeric;
    win int; growth_min int; hist int; out jsonb;
begin
    drop table if exists new_items;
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
    create temp table new_items on commit drop as
    with per as (
        select g.app_id, g.attr_key, min(g.pri) as best_pri,
               count(distinct g.method) filter (where g.method in ('keyword', 'zero_shot', 'derived_rule')) as n_text,
               bool_or(g.method = 'derived_rule' and g.source = 'derived:confirmed') as derived_confirmed,
               max(g.calibrated_confidence) filter (where g.method in ('store_label_classifier', 'trained_classifier')) as best_cal
        from intel_game_attributes g
        where g.dimension = any (dims)
        group by 1, 2
    )
    select m.concept_id, p.attr_key, case when min(p.best_pri) <= 2 then 'confirmed' else 'supported' end as evidence,
           array_agg(distinct a.store_id) as stores
    from per p join mech_concept_map m on m.app_id = p.app_id join apps a on a.app_id = p.app_id
    where p.best_pri <= 2 or p.n_text >= min_methods or coalesce(p.best_cal, 0) >= min_cal
       or (p.derived_confirmed and coalesce((cfg->>'mech_derived_confirmed_counts')::numeric, 1) > 0)
    group by 1, 2;
    analyze new_items;
    delete from mech_items i where not exists (select 1 from new_items n where n.concept_id = i.concept_id and n.attr_key = i.attr_key);
    insert into mech_items as i (concept_id, attr_key, evidence, stores) select concept_id, attr_key, evidence, stores from new_items
    on conflict (concept_id, attr_key) do update set evidence = excluded.evidence, stores = excluded.stores
    where (i.evidence, i.stores) is distinct from (excluded.evidence, excluded.stores);
    drop table new_items;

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
    rk as materialized (
        select m.concept_id, min(r.best_rank) filter (where r.market like 'apple_app_store:%') best_rank, array_agg(distinct r.market) markets,
               bool_or(r.days_on_chart::numeric / greatest(r.chart_days_since_first, 1) >= sus_share)
                   filter (where r.chart_days_since_first >= sus_days and r.market like 'apple_app_store:%') sustained
        from ranked r join mech_concept_map m on m.app_id = r.app_id group by 1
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
           (select rk.best_rank from rk where rk.concept_id = ac.concept_id),
           coalesce((select rk.markets from rk where rk.concept_id = ac.concept_id), '{}'),
           (select rk.sustained from rk where rk.concept_id = ac.concept_id),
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
