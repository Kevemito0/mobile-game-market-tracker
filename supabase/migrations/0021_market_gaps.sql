-- 0021: Market gap detection (Phase 3C.3)
--
-- 1. Core loops never reached the mechanic analysis: they have no keywords and no store tags, so
--    only zero-shot could suggest them and the "two independent methods" rule always failed.
--    New method derived_rule: a core loop is implied by traits that already have enough evidence,
--    by explicit editable rules (intel_derivation_rules). Derived from a store / checked trait it
--    counts as supported (setting mech_derived_confirmed_counts); derived from AI traits it needs
--    zero-shot to agree. It stays labelled machine-inferred.
-- 2. Market gap results (gap_*), computed by tracker/intel/gaps.py after the mechanic job and only
--    read by the dashboard. Feasibility factors and the developer profile are editable heuristics.
-- 3. Review analysis infrastructure (app_reviews, review_aspects, review_aspect_stats). No review
--    source is enabled: collection waits for a terms decision (docs/MARKET_GAPS.md).
begin;

alter table intel_classifications drop constraint if exists intel_classifications_method_check;
alter table intel_classifications add constraint intel_classifications_method_check
    check (method in ('keyword', 'zero_shot', 'trained_classifier', 'store_label_classifier', 'derived_rule'));

insert into intel_config (key, value, description) values
    ('mech_derived_confirmed_counts', 1, 'A core loop implied by a store or checked trait counts as supported (1) or needs zero-shot to agree (0)'),
    ('gap_min_games', 5, 'Fewest games a segment needs before demand or competition is estimated'),
    ('gap_min_games_reliable', 20, 'Segments below this size are marked small-sample'),
    ('gap_high_demand', 0.70, 'Demand index (percentile 0-1) at or above which demand counts as high'),
    ('gap_low_competition', 0.30, 'Competition index (percentile 0-1) at or below which competition counts as low'),
    ('gap_min_indicators', 2, 'Demand indicators a segment needs before a demand index is formed'),
    ('gap_bootstrap', 200, 'Bootstrap resamples for demand-index intervals'),
    ('gap_fdr', 0.10, 'False discovery rate (Benjamini-Hochberg) for regional, related-genre and recent-release tests'),
    ('gap_density_k', 5, 'Nearest neighbours used for similar-game density'),
    ('gap_single_game_drop', 0.15, 'A segment is flagged single-game driven when leaving out its strongest game lowers the demand index by more than this'),
    ('gap_related_genres', 3, 'Number of most similar genres used as the baseline for "missing from a related genre"'),
    ('gap_popular_trait', 0.60, 'Demand index a trait needs to count as popular in related-genre and rare-combination findings'),
    ('gap_rating_min_days', 7, 'Collected days of rating counts needed before rating growth is calculated'),
    ('gap_rank_change_min_days', 7, 'Collected chart days needed before ranking improvement is calculated')
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- 1. Derived core loops
-- ---------------------------------------------------------------------------
create table if not exists intel_derivation_rules (
    target  text primary key,          -- intel_taxonomy key (the taxonomy is synced by the job, so no foreign key)
    any_of  text[] not null,           -- the target is implied when the game has any of these traits
    note    text,
    active  boolean not null default true
);
insert into intel_derivation_rules (target, any_of) values
    ('loop_collect_upgrade_battle', '{gacha,hero_collector_rpg,idle_rpg,auto_battler,auto_battler_sub,card_battler,deck_building,turn_based_rpg,action_rpg}'),
    ('loop_build_produce_expand', '{base_building,city_builder,four_x,tycoon,simulation_tycoon,farming,farming_mech,resource_management,sandbox_building}'),
    ('loop_solve_progress_decorate', '{match3,match3_sub,tile_matching,tile_match,sorting,sort_puzzle,block_placement,block_puzzle,hidden_objects,hidden_object,logic_puzzles,logic_puzzle,word,word_search}'),
    ('loop_run_die_upgrade', '{roguelike,roguelike_sub,survivor_like,runner}'),
    ('loop_explore_quest_loot', '{open_world,open_world_sub,mmorpg,action_adventure,action_rpg}'),
    ('loop_match_compete_rank', '{pvp_realtime,moba,moba_sub,battle_royale,battle_royale_sub,io_game}'),
    ('loop_serve_earn_upgrade', '{cooking,cooking_mech}')
on conflict (target) do nothing;

create or replace function intel_derive_rules(payload jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    min_methods int := coalesce((select value from intel_config where key = 'mech_min_methods'), 2)::int;
    min_cal numeric := coalesce((select value from intel_config where key = 'mech_min_calibrated'), 0.7);
    n int;
begin
    delete from intel_classifications where method = 'derived_rule';
    insert into intel_classifications (app_id, attr_key, method, model_version, evidence_text, source, score, calibrated_confidence)
    with src as (select distinct unnest(any_of) k from intel_derivation_rules where active),
    ev as (
        select g.app_id, g.attr_key, min(g.pri) bp,
               count(distinct g.method) filter (where g.method in ('keyword', 'zero_shot')) nt,
               max(g.calibrated_confidence) filter (where g.method in ('store_label_classifier', 'trained_classifier')) bc
        from intel_game_attributes g where g.attr_key in (select k from src)
        group by 1, 2
    ),
    ok as (select app_id, attr_key, bp <= 2 as confirmed from ev where bp <= 2 or nt >= min_methods or coalesce(bc, 0) >= min_cal)
    select ok.app_id, r.target, 'derived_rule', 'rules:v1',
           'Implied by ' || string_agg(distinct t.label || case when ok.confirmed then ' (store or checked)' else ' (AI, supported)' end, ', '),
           case when bool_or(ok.confirmed) then 'derived:confirmed' else 'derived:supported' end,
           count(*), null
    from ok
    join intel_derivation_rules r on r.active and ok.attr_key = any (r.any_of)
    join intel_taxonomy tt on tt.attr_key = r.target and tt.active
    join intel_taxonomy t on t.attr_key = ok.attr_key
    group by ok.app_id, r.target;
    get diagnostics n = row_count;
    return jsonb_build_object('derived', n);
end $$;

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
               count(distinct g.method) filter (where g.method in ('keyword', 'zero_shot', 'derived_rule')) as n_text,
               bool_or(g.method = 'derived_rule' and g.source = 'derived:confirmed') as derived_confirmed,
               max(g.calibrated_confidence) filter (where g.method in ('store_label_classifier', 'trained_classifier')) as best_cal
        from intel_game_attributes g
        where g.dimension = any (dims)
        group by 1, 2
    )
    select m.concept_id, p.attr_key, case when min(p.best_pri) <= 2 then 'confirmed' else 'supported' end
    from per p join mech_concept_map m on m.app_id = p.app_id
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


-- ---------------------------------------------------------------------------
-- 3. Review analysis infrastructure (no source enabled)
-- ---------------------------------------------------------------------------
create table if not exists app_reviews (
    review_id    bigint generated always as identity primary key,
    app_id       bigint not null references apps (app_id) on delete cascade,
    country      text,
    source_id    text not null,
    external_id  text not null,
    rating       smallint check (rating between 1 and 5),
    title        text,
    body         text,
    lang         text,
    app_version  text,
    reviewed_at  timestamptz,
    collected_at timestamptz not null default now(),
    unique (source_id, external_id)
);
create table if not exists review_aspects (
    aspect_key text primary key,
    label      text not null,
    description text,
    keywords   text[] not null,          -- phrases in several languages; matched whole-word per sentence
    kind       text not null check (kind in ('complaint', 'request'))
);
insert into review_aspects (aspect_key, label, kind, keywords, description) values
    ('ads', 'Too many ads', 'complaint', '{too many ads,ads every,ad after,forced ads,unskippable,watch an ad,ads ruin,reklam,广告太多}', 'Complaints about advertising frequency'),
    ('pay_to_win', 'Pay to win', 'complaint', '{pay to win,p2w,pay2win,whales,paywall,have to pay,need to spend,parayla,氪金}', 'Spending decides success'),
    ('progression', 'Progression frustration', 'complaint', '{grind,grindy,too slow,stuck on,impossible level,energy runs out,wait hours,progress lost,lost my progress}', 'Progress feels blocked, slow or lost'),
    ('repetitive', 'Repetitive gameplay', 'complaint', '{repetitive,boring,same thing,gets old,nothing new,monotonous,tekrar}', 'The loop feels repetitive'),
    ('content', 'Lack of content', 'complaint', '{more levels,run out of levels,no new content,finished all,need more content,ran out}', 'Players run out of content'),
    ('multiplayer', 'Wants multiplayer', 'request', '{multiplayer,play with friends,online mode,co-op,coop,pvp mode}', 'Requests to play with others'),
    ('offline', 'Wants offline play', 'request', '{offline,without internet,no wifi,no internet}', 'Requests to play without a connection'),
    ('feature_request', 'Requested features', 'request', '{please add,wish there was,would be nice,should add,add a,i wish,need a feature}', 'Explicit requests for new features'),
    ('bugs', 'Bugs and crashes', 'complaint', '{crash,crashes,bug,glitch,freezes,won''t load,doesn''t load}', 'Technical problems')
on conflict (aspect_key) do nothing;

create table if not exists review_aspect_stats (
    computed_at timestamptz not null default now(),
    scope_kind  text not null,             -- game | trait
    scope_key   text not null,
    aspect_key  text not null references review_aspects (aspect_key),
    reviews     int not null,              -- reviews analysed in the scope
    mentions    int not null,
    negative    int not null,
    examples    jsonb not null default '[]',
    primary key (scope_kind, scope_key, aspect_key)
);

create or replace function ingest_reviews(payload jsonb) returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare n int;
begin
    insert into app_reviews (app_id, country, source_id, external_id, rating, title, body, lang, app_version, reviewed_at)
    select a.app_id, r->>'country', r->>'source_id', r->>'external_id', (r->>'rating')::smallint, r->>'title', r->>'body', r->>'lang',
           r->>'app_version', (r->>'reviewed_at')::timestamptz
    from jsonb_array_elements(coalesce(payload->'reviews', '[]')) r
    join apps a on a.store_id = r->>'store_id' and a.store_app_id = r->>'store_app_id'
    on conflict (source_id, external_id) do nothing;
    get diagnostics n = row_count;
    return n;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Market gaps
-- ---------------------------------------------------------------------------
create table if not exists gap_feasibility (
    attr_key   text primary key,       -- intel_taxonomy key (synced by the job, so no foreign key)
    networking smallint check (networking between 0 and 3),   -- real-time multiplayer, matchmaking
    backend    smallint check (backend between 0 and 3),      -- accounts, server economy, social
    art        smallint check (art between 0 and 3),
    animation  smallint check (animation between 0 and 3),
    content    smallint check (content between 0 and 3),      -- levels, items, story volume
    liveops    smallint check (liveops between 0 and 3),      -- events, seasons, balancing after launch
    technical  smallint check (technical between 0 and 3),    -- systems / physics / AI difficulty
    source     text not null default 'default heuristic',
    updated_by uuid,
    updated_at timestamptz not null default now()
);
insert into gap_feasibility (attr_key, networking, backend, art, animation, content, liveops, technical)
select v.k, v.n, v.b, v.a, v.an, v.c, v.l, v.t from (values
    ('pvp_realtime', 3, 3, 1, 1, 1, 2, 3),
    ('battle_royale', 3, 3, 2, 2, 2, 2, 3),
    ('battle_royale_sub', 3, 3, 2, 2, 2, 2, 3),
    ('moba', 3, 3, 2, 3, 2, 3, 3),
    ('moba_sub', 3, 3, 2, 3, 2, 3, 3),
    ('async_pvp', 1, 2, 1, 1, 1, 1, 2),
    ('coop', 3, 2, 1, 1, 1, 1, 3),
    ('guilds', 1, 3, 0, 0, 0, 2, 2),
    ('guild_wars', 2, 3, 1, 1, 1, 3, 2),
    ('chat', 1, 2, 0, 0, 0, 1, 1),
    ('friends', 1, 2, 0, 0, 0, 1, 1),
    ('leaderboards', 0, 1, 0, 0, 0, 1, 1),
    ('live_events', 0, 2, 1, 0, 2, 3, 1),
    ('seasons', 0, 2, 1, 0, 2, 3, 1),
    ('battle_pass', 0, 2, 1, 0, 2, 3, 1),
    ('gacha', 0, 2, 3, 2, 3, 3, 2),
    ('collection', 0, 1, 2, 1, 2, 1, 1),
    ('hero_collector_rpg', 0, 2, 3, 3, 3, 3, 2),
    ('idle', 0, 0, 1, 1, 1, 1, 1),
    ('idle_rpg', 0, 1, 2, 2, 2, 2, 1),
    ('prestige', 0, 0, 0, 0, 1, 0, 1),
    ('match3', 0, 0, 1, 1, 3, 2, 1),
    ('match3_sub', 0, 0, 1, 1, 3, 2, 1),
    ('merge', 0, 0, 2, 1, 2, 2, 1),
    ('merge_sub', 0, 0, 2, 1, 2, 2, 1),
    ('sorting', 0, 0, 1, 0, 1, 0, 1),
    ('sort_puzzle', 0, 0, 1, 0, 1, 0, 1),
    ('tile_matching', 0, 0, 1, 0, 2, 1, 1),
    ('tile_match', 0, 0, 1, 0, 2, 1, 1),
    ('block_placement', 0, 0, 1, 0, 0, 0, 1),
    ('block_puzzle', 0, 0, 1, 0, 0, 0, 1),
    ('physics_puzzles', 0, 0, 1, 1, 2, 0, 2),
    ('physics_puzzle', 0, 0, 1, 1, 2, 0, 2),
    ('logic_puzzles', 0, 0, 0, 0, 2, 0, 1),
    ('logic_puzzle', 0, 0, 0, 0, 2, 0, 1),
    ('word', 0, 0, 0, 0, 2, 0, 1),
    ('word_search', 0, 0, 0, 0, 2, 0, 1),
    ('hidden_objects', 0, 0, 3, 0, 3, 1, 1),
    ('hidden_object', 0, 0, 3, 0, 3, 1, 1),
    ('escape_room', 0, 0, 2, 1, 2, 0, 1),
    ('tower_defense', 0, 0, 2, 2, 2, 1, 2),
    ('tower_defense_sub', 0, 0, 2, 2, 2, 1, 2),
    ('roguelike', 0, 0, 1, 2, 2, 1, 2),
    ('roguelike_sub', 0, 0, 1, 2, 2, 1, 2),
    ('survivor_like', 0, 0, 1, 2, 1, 1, 2),
    ('realtime_combat', 0, 0, 2, 3, 2, 1, 2),
    ('melee_combos', 0, 0, 2, 3, 2, 0, 3),
    ('shooting', 0, 0, 2, 2, 2, 1, 2),
    ('shooter', 0, 0, 2, 2, 2, 1, 2),
    ('turn_based_combat', 0, 0, 2, 2, 2, 1, 2),
    ('auto_battler', 0, 0, 2, 2, 2, 1, 2),
    ('auto_battler_sub', 0, 0, 2, 2, 2, 1, 2),
    ('boss_battles', 0, 0, 2, 3, 2, 0, 2),
    ('base_building', 0, 1, 2, 1, 2, 1, 2),
    ('city_builder', 0, 1, 2, 1, 2, 1, 2),
    ('four_x', 1, 3, 2, 1, 3, 3, 3),
    ('real_time_strategy', 1, 2, 2, 2, 2, 1, 3),
    ('crafting', 0, 0, 1, 0, 2, 0, 2),
    ('resource_management', 0, 0, 1, 0, 1, 0, 2),
    ('simulation_tycoon', 0, 0, 1, 1, 2, 1, 1),
    ('tycoon', 0, 0, 1, 1, 2, 1, 1),
    ('farming', 0, 0, 2, 1, 2, 1, 1),
    ('farming_mech', 0, 0, 2, 1, 2, 1, 1),
    ('cooking', 0, 0, 2, 1, 2, 1, 1),
    ('cooking_mech', 0, 0, 2, 1, 2, 1, 1),
    ('life_sim', 0, 0, 2, 2, 3, 1, 2),
    ('open_world', 0, 0, 3, 3, 3, 1, 3),
    ('open_world_sub', 0, 0, 3, 3, 3, 1, 3),
    ('sandbox_building', 0, 0, 2, 1, 1, 0, 3),
    ('sandbox', 0, 0, 2, 1, 1, 0, 3),
    ('survival_needs', 0, 0, 1, 1, 1, 0, 2),
    ('survival', 0, 0, 2, 2, 2, 1, 2),
    ('narrative_choice', 0, 0, 2, 1, 3, 1, 1),
    ('interactive_story', 0, 0, 2, 1, 3, 2, 1),
    ('home_decoration', 0, 0, 3, 0, 3, 2, 1),
    ('design_renovation', 0, 0, 3, 0, 3, 2, 1),
    ('dress_up_mech', 0, 0, 3, 0, 3, 2, 1),
    ('dress_up', 0, 0, 3, 0, 3, 2, 1),
    ('customization', 0, 0, 2, 0, 2, 1, 1),
    ('pets_companions', 0, 0, 2, 2, 2, 1, 1),
    ('pet_care', 0, 0, 2, 2, 2, 1, 1),
    ('hypercasual_tap', 0, 0, 1, 1, 0, 0, 1),
    ('hypercasual', 0, 0, 1, 1, 0, 0, 1),
    ('runner', 0, 0, 1, 2, 1, 0, 1),
    ('platformer', 0, 0, 2, 3, 3, 0, 2),
    ('io_game', 2, 1, 1, 1, 0, 0, 2),
    ('driving', 0, 0, 2, 1, 2, 0, 2),
    ('car_racing', 1, 1, 3, 1, 2, 1, 2),
    ('moto_racing', 0, 0, 2, 1, 2, 0, 2),
    ('vehicle_sim', 0, 0, 3, 1, 2, 0, 3),
    ('rhythm', 0, 0, 1, 2, 3, 1, 2),
    ('rhythm_game', 0, 0, 1, 2, 3, 1, 2),
    ('fighting', 1, 1, 2, 3, 2, 1, 3),
    ('action_rpg', 0, 1, 3, 3, 3, 2, 3),
    ('mmorpg', 3, 3, 3, 3, 3, 3, 3),
    ('turn_based_rpg', 0, 1, 2, 2, 3, 2, 2),
    ('card_battler', 0, 1, 2, 1, 2, 2, 2),
    ('deck_building', 0, 0, 1, 1, 2, 1, 2),
    ('solitaire', 0, 0, 0, 0, 0, 0, 1),
    ('classic_board', 1, 1, 0, 0, 0, 0, 1),
    ('chess', 1, 1, 0, 0, 0, 0, 2),
    ('dice_board', 1, 1, 1, 0, 1, 1, 1),
    ('slots', 0, 2, 2, 1, 1, 2, 1),
    ('social_casino', 0, 2, 2, 1, 1, 3, 1),
    ('poker', 2, 2, 1, 0, 0, 1, 2),
    ('quiz', 0, 0, 0, 0, 2, 1, 1),
    ('educational', 0, 0, 1, 0, 2, 0, 1),
    ('location_ar', 1, 2, 1, 1, 1, 2, 3),
    ('level_stages', 0, 0, 0, 0, 2, 0, 0),
    ('leveling', 0, 0, 0, 0, 1, 0, 0),
    ('skill_tree', 0, 0, 0, 0, 1, 0, 1),
    ('gear_upgrade', 0, 0, 1, 0, 1, 0, 0),
    ('unlockables', 0, 0, 1, 0, 1, 0, 0),
    ('quests_missions', 0, 0, 0, 0, 2, 0, 0),
    ('achievements', 0, 0, 0, 0, 0, 0, 0),
    ('daily_rewards', 0, 1, 0, 0, 0, 1, 0),
    ('energy_system', 0, 0, 0, 0, 0, 0, 0),
    ('shop_iap', 0, 1, 0, 0, 0, 1, 1),
    ('rewarded_ads', 0, 0, 0, 0, 0, 0, 1),
    ('vip_subscription', 0, 1, 0, 0, 0, 1, 1),
    ('trading_market', 1, 3, 0, 0, 0, 2, 2),
    ('collection_album', 0, 1, 1, 0, 2, 2, 1),
    ('soccer', 1, 1, 3, 3, 2, 1, 3),
    ('basketball', 1, 1, 3, 3, 2, 1, 3),
    ('cricket', 1, 1, 3, 3, 2, 1, 3),
    ('sports_manager', 0, 1, 1, 0, 2, 2, 2),
    ('party_minigames', 2, 2, 2, 2, 3, 1, 2),
    ('jigsaw', 0, 0, 1, 0, 1, 0, 0),
    ('puzzle_adventure', 0, 0, 2, 2, 3, 0, 2),
    ('action_adventure', 0, 0, 3, 3, 3, 1, 3),
    ('hack_and_slash', 0, 0, 2, 3, 2, 0, 3),
    ('fantasy', 0, 0, 1, 0, 0, 0, 0),
    ('sci_fi', 0, 0, 1, 0, 0, 0, 0),
    ('military', 0, 0, 1, 0, 0, 0, 0),
    ('zombie_apocalypse', 0, 0, 1, 0, 0, 0, 0),
    ('historical', 0, 0, 1, 0, 1, 0, 0),
    ('wuxia_xianxia', 0, 0, 2, 1, 0, 0, 0),
    ('modern_city', 0, 0, 0, 0, 0, 0, 0),
    ('animals', 0, 0, 1, 1, 0, 0, 0),
    ('loop_collect_upgrade_battle', 0, 1, 2, 2, 2, 2, 2),
    ('loop_build_produce_expand', 0, 0, 1, 1, 2, 1, 2),
    ('loop_solve_progress_decorate', 0, 0, 2, 0, 3, 2, 1),
    ('loop_run_die_upgrade', 0, 0, 1, 2, 1, 0, 2),
    ('loop_explore_quest_loot', 0, 1, 2, 2, 3, 1, 2),
    ('loop_match_compete_rank', 3, 3, 1, 1, 1, 2, 3),
    ('loop_serve_earn_upgrade', 0, 0, 1, 1, 2, 1, 1)
) v(k, n, b, a, an, c, l, t)
on conflict (attr_key) do nothing;

create table if not exists gap_profile (
    id int primary key default 1 check (id = 1),
    profile jsonb not null,
    updated_by uuid,
    updated_at timestamptz not null default now()
);
insert into gap_profile (id, profile) values (1, jsonb_build_object(
    'team', 'solo or small team', 'team_size', 2, 'engines', jsonb_build_array('Unity', 'Godot'),
    'budget', 'limited', 'platform', 'mobile first', 'max_scope', 'M',
    'experience', jsonb_build_array('simulation_tycoon', 'vehicle_sim', 'life_sim', 'survival', 'survival_needs', 'survivor_like',
                                    'pvp_realtime', 'coop', 'async_pvp', 'leveling', 'skill_tree', 'gear_upgrade', 'prestige', 'idle'),
    'note', 'Experience lowers the technical factor of those traits by one step.'))
on conflict (id) do nothing;

create table if not exists gap_runs (
    run_id     bigint generated always as identity primary key,
    created_at timestamptz not null default now(),
    method_version text not null,
    params     jsonb not null default '{}',
    stats      jsonb not null default '{}'
);

-- one row per (mode, scope, segment). scope: all | market:<store>:<country> | store:<store>
-- seg_type: trait (one trait), pair (two traits), genre_trait (main store genre + trait), genre
create table if not exists gap_segments (
    run_id    bigint not null references gap_runs (run_id) on delete cascade,
    mode      text not null check (mode in ('confirmed', 'supported')),
    scope     text not null,
    seg_type  text not null check (seg_type in ('trait', 'pair', 'genre_trait', 'genre')),
    items     text[] not null,
    n_games   int not null,
    population int not null,
    share     numeric,
    confirmed_share numeric,            -- share of the segment's games whose traits are all store / checked
    developers int, developer_known int, hhi numeric, top_developer_share numeric,
    rel_30 int, rel_90 int, rel_365 int, rel_known int,
    density numeric, density_n int,     -- mean cosine similarity to the k nearest games of the segment
    ranked int, slots int, slot_share numeric, rep_ratio numeric,
    top10 int, top10_low numeric, top10_high numeric,
    rating_pct numeric, rating_n int,
    countries_mean numeric,
    related_demand numeric,
    demand_index numeric, demand_low numeric, demand_high numeric, demand_indicators int,
    demand_components jsonb not null default '{}',
    competition_index numeric, competition_components jsonb not null default '{}',
    quadrant text,
    evidence_grade text check (evidence_grade in ('A', 'B', 'C', 'insufficient')),
    single_game_driven boolean, loo_drop numeric,
    comparable bigint[] not null default '{}',
    feas_factors jsonb, feas_total int, feas_scope text, feas_team text, feas_prototype text, feas_known boolean,
    primary key (run_id, mode, scope, items, seg_type)
);
create index if not exists gap_segments_read on gap_segments (run_id, mode, scope, seg_type, demand_index desc);

create table if not exists gap_findings (
    finding_id bigint generated always as identity primary key,
    run_id     bigint not null references gap_runs (run_id) on delete cascade,
    mode       text not null,
    scope      text not null,
    gap_type   text not null,
    items      text[] not null,
    genre      text,
    title      text not null,
    explanation text not null,
    evidence   jsonb not null default '{}',
    risks      jsonb not null default '[]',
    stability  numeric,                 -- share of sensitivity variants that keep the finding
    n          int,
    effect     numeric,
    ci_low     numeric, ci_high numeric,
    q_value    numeric,
    evidence_grade text,
    comparable bigint[] not null default '{}',
    diagnostics jsonb,
    feas_scope text, feas_total int,
    sort_key   numeric
);
create index if not exists gap_findings_read on gap_findings (run_id, mode, gap_type, sort_key desc);

create or replace view gap_segments_latest with (security_invoker = true) as
select s.* from gap_segments s where s.run_id = (select max(run_id) from gap_runs where stats <> '{}');
create or replace view gap_findings_latest with (security_invoker = true) as
select f.* from gap_findings f where f.run_id = (select max(run_id) from gap_runs where stats <> '{}');

-- inputs for the job: one row per distinct game
create or replace function gap_concepts(payload jsonb)
returns table (concept_id bigint, main_genre text, stores text[], markets text[], developer text, release_date date,
               best_rank int, app_ids bigint[], items_confirmed text[], items_supported text[], rating_pct numeric, rating_n int)
language sql stable security definer set search_path = public, pg_temp as $$
    with latest as (
        select distinct on (m.app_id, m.country) m.app_id, m.country, m.rating_count, a.store_id
        from app_metrics m join apps a on a.app_id = m.app_id
        where m.rating_count is not null
        order by m.app_id, m.country, m.collected_at desc
    ),
    pr as (   -- percentile of the rating count among games of the same store and storefront
        select app_id, percent_rank() over (partition by store_id, country order by rating_count) p from latest
    ),
    page as (select * from mech_concepts c where c.concept_id > coalesce((payload->>'after')::bigint, 0)
             order by c.concept_id limit least(coalesce((payload->>'limit')::int, 1000), 1000))
    select c.concept_id, c.main_genre, c.stores, c.markets, c.developer, c.release_date, c.best_rank, c.app_ids,
           coalesce((select array_agg(i.attr_key order by i.attr_key) from mech_items i where i.concept_id = c.concept_id and i.evidence = 'confirmed'), '{}'),
           coalesce((select array_agg(i.attr_key order by i.attr_key) from mech_items i where i.concept_id = c.concept_id), '{}'),
           (select round(avg(p)::numeric, 4) from pr where pr.app_id = any (c.app_ids)),
           (select count(*)::int from pr where pr.app_id = any (c.app_ids))
    from page c order by c.concept_id;
$$;

-- ranking-chart positions in the latest complete snapshots (Google Play lists are not rankings)
create or replace function gap_slots(payload jsonb)
returns table (concept_id bigint, slots jsonb)
language sql stable security definer set search_path = public, pg_temp as $$
    select m.concept_id, jsonb_agg(jsonb_build_object('m', l.store_id || ':' || l.country, 't', l.chart_type, 'r', l.rank,
                                                      'd', coalesce(c.expected_depth, c.max_rank, 100)) order by l.chart_id, l.rank)
    from latest_complete_chart_entries l
    join charts c on c.chart_id = l.chart_id and c.is_ranking
    join mech_concept_map m on m.app_id = l.app_id
    where m.concept_id > coalesce((payload->>'after')::bigint, 0)
    group by m.concept_id order by m.concept_id
    limit least(coalesce((payload->>'limit')::int, 1000), 1000);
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
            'review_count', (select count(*) from app_reviews)),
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
                              ci_low, ci_high, q_value, evidence_grade, comparable, diagnostics, feas_scope, feas_total, sort_key)
    select rid, f.mode, f.scope, f.gap_type, f.items, f.genre, f.title, f.explanation, coalesce(f.evidence, '{}'), coalesce(f.risks, '[]'),
           f.stability, f.n, f.effect, f.ci_low, f.ci_high, f.q_value, f.evidence_grade, coalesce(f.comparable, '{}'), f.diagnostics,
           f.feas_scope, f.feas_total, f.sort_key
    from jsonb_populate_recordset(null::gap_findings, coalesce(payload->'findings', '[]')) f;
    if payload ? 'stats' then
        update gap_runs set stats = payload->'stats' where run_id = rid;
        delete from gap_runs where run_id not in (select run_id from gap_runs order by run_id desc limit 3);
    end if;
    return rid;
end $$;

-- feasibility of a segment from its traits: per factor the hardest trait, experience lowers technical
create or replace function gap_feasibility_of(items text[], prof jsonb) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
    with f as (
        select g.attr_key, g.networking, g.backend, g.art, g.animation, g.content, g.liveops,
               greatest(0, g.technical - case when prof->'experience' ? g.attr_key then 1 else 0 end) technical
        from gap_feasibility g where g.attr_key = any (items)
    ),
    m as (select max(networking) n, max(backend) b, max(art) a, max(animation) an, max(content) c, max(liveops) l, max(technical) t,
                 count(*) known from f)
    select case when m.known = 0 then jsonb_build_object('known', false) else jsonb_build_object(
        'known', m.known = cardinality(items),
        'factors', jsonb_build_object('networking', m.n, 'backend', m.b, 'art', m.a, 'animation', m.an, 'content', m.c, 'liveops', m.l, 'technical', m.t),
        'total', m.n + m.b + m.a + m.an + m.c + m.l + m.t,
        'scope', case when m.n + m.b + m.a + m.an + m.c + m.l + m.t <= 5 then 'S' when m.n + m.b + m.a + m.an + m.c + m.l + m.t <= 9 then 'M'
                      when m.n + m.b + m.a + m.an + m.c + m.l + m.t <= 14 then 'L' else 'XL' end,
        'team', case when m.n + m.b + m.a + m.an + m.c + m.l + m.t <= 5 then '1 person'
                     when m.n + m.b + m.a + m.an + m.c + m.l + m.t <= 9 then '1-3 people'
                     when m.n + m.b + m.a + m.an + m.c + m.l + m.t <= 14 then '3-8 people' else '10+ people' end,
        'prototype', case when m.n >= 3 or m.t >= 3 then 'hard to prototype alone (networking or technical risk)'
                          when m.an >= 3 or m.a >= 3 then 'prototype possible with placeholder art'
                          else 'prototype possible in a few weeks' end) end
    from m;
$$;

create or replace function gap_apply_feasibility(payload jsonb) returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare prof jsonb := (select profile from gap_profile where id = 1); n int;
begin
    update gap_segments s set feas_factors = x.f->'factors', feas_total = (x.f->>'total')::int, feas_scope = x.f->>'scope',
                              feas_team = x.f->>'team', feas_prototype = x.f->>'prototype', feas_known = (x.f->>'known')::boolean
    from (select run_id, mode, scope, items, seg_type,
                 gap_feasibility_of(case when seg_type in ('genre_trait', 'genre') then items[2:] else items end, prof) f
          from gap_segments where run_id = coalesce((payload->>'run_id')::bigint, (select max(run_id) from gap_runs))) x
    where s.run_id = x.run_id and s.mode = x.mode and s.scope = x.scope and s.items = x.items and s.seg_type = x.seg_type;
    get diagnostics n = row_count;
    update gap_findings f set feas_scope = x.f->>'scope', feas_total = (x.f->>'total')::int
    from (select finding_id, gap_feasibility_of(case when genre is not null then items[2:] else items end, prof) f
          from gap_findings where run_id = coalesce((payload->>'run_id')::bigint, (select max(run_id) from gap_runs))) x
    where f.finding_id = x.finding_id;
    return n;
end $$;

-- dashboard edits (reviewers only): developer profile and feasibility factors
create or replace function gap_edit(payload jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r jsonb;
begin
    if not can_review_intel() then
        raise exception 'not allowed' using errcode = '42501';
    end if;
    if payload ? 'profile' then
        if jsonb_typeof(payload->'profile') <> 'object' then raise exception 'profile must be an object' using errcode = '22023'; end if;
        update gap_profile set profile = profile || (payload->'profile'), updated_by = auth.uid(), updated_at = now() where id = 1;
    end if;
    for r in select * from jsonb_array_elements(coalesce(payload->'factors', '[]')) loop
        insert into gap_feasibility (attr_key, networking, backend, art, animation, content, liveops, technical, source, updated_by, updated_at)
        values (r->>'attr_key', (r->>'networking')::smallint, (r->>'backend')::smallint, (r->>'art')::smallint, (r->>'animation')::smallint,
                (r->>'content')::smallint, (r->>'liveops')::smallint, (r->>'technical')::smallint, 'edited', auth.uid(), now())
        on conflict (attr_key) do update set networking = excluded.networking, backend = excluded.backend, art = excluded.art,
            animation = excluded.animation, content = excluded.content, liveops = excluded.liveops, technical = excluded.technical,
            source = 'edited', updated_by = excluded.updated_by, updated_at = now();
    end loop;
    return jsonb_build_object('updated', gap_apply_feasibility('{}'));
end $$;

-- ---------------------------------------------------------------------------
-- Access
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
    foreach t in array array['intel_derivation_rules', 'gap_feasibility', 'gap_profile', 'gap_runs', 'gap_segments', 'gap_findings',
                             'app_reviews', 'review_aspects', 'review_aspect_stats'] loop
        execute format('alter table %I enable row level security', t);
        execute format('drop policy if exists dashboard_read on %I', t);
        execute format('create policy dashboard_read on %I for select to authenticated using ((select is_dashboard_user()))', t);
        execute format('revoke all on %I from public, anon, authenticated', t);
        execute format('grant select on %I to authenticated', t);
    end loop;
end $$;
revoke all on gap_segments_latest, gap_findings_latest from public, anon;
grant select on gap_segments_latest, gap_findings_latest to authenticated;

revoke all on function intel_derive_rules(jsonb), mech_refresh(jsonb), gap_concepts(jsonb), gap_slots(jsonb), gap_context(jsonb),
    gap_store_results(jsonb), gap_feasibility_of(text[], jsonb), gap_apply_feasibility(jsonb), gap_edit(jsonb), ingest_reviews(jsonb)
    from public, anon, authenticated;
grant execute on function gap_edit(jsonb) to authenticated;
do $$
begin
    if exists (select 1 from pg_roles where rolname = 'service_role') then
        grant execute on function intel_derive_rules(jsonb), mech_refresh(jsonb), gap_concepts(jsonb), gap_slots(jsonb), gap_context(jsonb),
            gap_store_results(jsonb), gap_apply_feasibility(jsonb), ingest_reviews(jsonb) to service_role;
    end if;
end $$;

commit;
