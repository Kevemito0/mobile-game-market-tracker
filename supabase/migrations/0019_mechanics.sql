-- 0019: Mechanic intelligence (Phase 3C.2)
--
-- Each distinct game is one transaction: an App Store app and its verified Google Play twin
-- (cross_store_links verified / verified_manual) count once. A transaction holds the game's
-- traits (mechanics, subgenres, setting, core loop; configurable) that are
--   * confirmed: from the store or checked by a person, or
--   * supported: an AI suggestion found by enough independent methods (keyword AND zero-shot
--     by default) or a calibrated classifier probability above a threshold.
-- Every result is stored twice: mode 'confirmed' (confirmed traits only) and mode 'supported'
-- (confirmed + supported). Unknown traits are absent, never "no".
--
-- mech_refresh (service role, after each intelligence run) rebuilds the transactions and the
-- breakdown table in SQL. FP-Growth, association rules and the rare-combination test run in
-- Python (tracker/intel/mechanics.py) and are stored with mech_store_results. The dashboard
-- reads the small result tables and calls mech_combo for the Combination Explorer.
begin;

insert into intel_config (key, value, description) values
    ('mech_dim_mechanic', 1, 'Mechanic analysis: include mechanics (1 = yes, 0 = no)'),
    ('mech_dim_subgenre', 1, 'Mechanic analysis: include subgenres such as survivors-like or tycoon'),
    ('mech_dim_setting', 1, 'Mechanic analysis: include settings such as horror or fantasy'),
    ('mech_dim_core_loop', 1, 'Mechanic analysis: include the core loop'),
    ('mech_min_methods', 2, 'An AI suggestion counts as "supported" when this many independent text methods (keyword, zero-shot) agree'),
    ('mech_min_calibrated', 0.7, 'An AI suggestion also counts as "supported" when a trained or store-label classifier gives at least this calibrated probability'),
    ('mech_min_count', 5, 'Fewest games a combination needs before FP-Growth reports it or a rule is formed'),
    ('mech_min_confidence', 0.3, 'Lowest confidence of a stored association rule'),
    ('mech_max_len', 3, 'Largest combination size FP-Growth looks for'),
    ('mech_max_rules', 3000, 'Most association rules kept per mode (strongest leverage first)'),
    ('mech_rare_min_expected', 5, 'A pair is tested for being rarer than expected only if at least this many games are expected to have it'),
    ('mech_rare_fdr', 0.10, 'False discovery rate (Benjamini-Hochberg) for "rarer / more common than expected"'),
    ('mech_min_group', 20, 'Fewest games a group (genre, market, store) needs before shares are shown for it'),
    ('mech_recent_days', 365, 'A game counts as recently released if its store release date is within this many days'),
    ('mech_top_rank', 10, 'Highly ranked = best observed rank at or above this on a ranking chart (top free, top grossing, top paid, China store charts)'),
    ('mech_sustained_min_days', 14, 'A chart needs this many collected days before chart presence can be judged sustained'),
    ('mech_sustained_share', 0.8, 'Sustained = on the chart on at least this share of the days collected since the game first appeared'),
    ('mech_growth_window_days', 14, 'Growth compares the latest window of this many collected days with the window before it'),
    ('mech_growth_min_days', 28, 'Collected chart days needed before growth is calculated at all')
on conflict (key) do nothing;

-- one id per distinct game: the App Store app for verified App Store / Google Play pairs
create or replace view mech_concept_map with (security_invoker = true) as
select a.app_id,
       coalesce((select min(l.apple_app_id) from cross_store_links l
                 where l.play_app_id = a.app_id and l.status in ('verified', 'verified_manual')), a.app_id) as concept_id
from apps a;

create table if not exists mech_items (
    concept_id bigint not null,
    attr_key   text not null references intel_taxonomy (attr_key) on delete cascade,
    evidence   text not null check (evidence in ('confirmed', 'supported')),
    primary key (concept_id, attr_key)
);
create index if not exists mech_items_attr on mech_items (attr_key, concept_id);

create table if not exists mech_concepts (
    concept_id   bigint primary key,
    app_ids      bigint[] not null,
    stores       text[] not null,
    main_genre   text,               -- intel_taxonomy genre key (normalized store genre)
    developer    text,
    release_date date,               -- earliest store release date of any linked app
    recent       boolean,            -- null: release date unknown
    best_rank    int,                -- best rank on a ranking chart; null: never on one
    markets      text[] not null default '{}',   -- store:country of ranking charts the game appeared on
    sustained    boolean,            -- null: no chart with enough history
    items_confirmed int not null default 0,
    items_supported int not null default 0
);

-- shares of each trait per group; base_share is the share in the facet's whole population
create table if not exists mech_breakdown (
    mode        text not null check (mode in ('confirmed', 'supported')),
    facet       text not null,       -- all, genre, market, store, release, rank, presence, window
    facet_value text not null,
    attr_key    text not null,
    games       int not null,
    group_games int not null,
    share       numeric not null,
    base_share  numeric,
    lift        numeric,
    primary key (mode, facet, facet_value, attr_key)
);

create table if not exists mech_status (
    id          int primary key default 1 check (id = 1),
    computed_at timestamptz not null default now(),
    stats       jsonb not null default '{}'
);

create table if not exists mech_runs (
    run_id      bigint generated always as identity primary key,
    created_at  timestamptz not null default now(),
    method_version text not null,
    params      jsonb not null default '{}',
    stats       jsonb not null default '{}'
);

create table if not exists mech_itemsets (
    run_id   bigint not null references mech_runs (run_id) on delete cascade,
    mode     text not null,
    items    text[] not null,
    size     int not null,
    games    int not null,
    support  numeric not null,
    primary key (run_id, mode, items)
);
create index if not exists mech_itemsets_items on mech_itemsets using gin (items);

create table if not exists mech_rules (
    run_id      bigint not null references mech_runs (run_id) on delete cascade,
    mode        text not null,
    antecedent  text[] not null,
    consequent  text[] not null,
    games       int not null,       -- games with antecedent and consequent
    antecedent_games int not null,
    support     numeric not null,
    confidence  numeric not null,
    lift        numeric not null,
    leverage    numeric not null,
    conviction  numeric,             -- null when confidence = 1 (infinite)
    primary key (run_id, mode, antecedent, consequent)
);

-- observed vs expected co-occurrence of two traits, expected under independence within each
-- (main genre x store) group; Poisson test, Benjamini-Hochberg q-values
create table if not exists mech_pairs (
    run_id    bigint not null references mech_runs (run_id) on delete cascade,
    mode      text not null,
    a         text not null,
    b         text not null,
    games_a   int not null,
    games_b   int not null,
    observed  int not null,
    expected  numeric not null,
    ratio     numeric,
    ratio_low numeric,
    ratio_high numeric,
    p_value   numeric,
    q_value   numeric,
    verdict   text not null check (verdict in ('rarer', 'more_common', 'as_expected', 'too_little_evidence')),
    primary key (run_id, mode, a, b)
);

create or replace view mech_rules_latest with (security_invoker = true) as
select r.* from mech_rules r where r.run_id = (select max(run_id) from mech_runs);
create or replace view mech_pairs_latest with (security_invoker = true) as
select p.* from mech_pairs p where p.run_id = (select max(run_id) from mech_runs);
create or replace view mech_itemsets_latest with (security_invoker = true) as
select s.* from mech_itemsets s where s.run_id = (select max(run_id) from mech_runs);

-- ---------------------------------------------------------------------------
-- Rebuild transactions and breakdowns (service role)
-- ---------------------------------------------------------------------------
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
                          where not multi and dimension = any (dims)));
end $$;

-- transactions for the Python job, paged by concept id
create or replace function mech_transactions(payload jsonb)
returns table (concept_id bigint, main_genre text, store text, items text[])
language sql stable security definer set search_path = public, pg_temp as $$
    select c.concept_id, coalesce(c.main_genre, 'unknown'), c.stores[1],
           array_agg(i.attr_key order by i.attr_key)
    from mech_concepts c
    join mech_items i on i.concept_id = c.concept_id
        and (payload->>'mode' = 'supported' or i.evidence = 'confirmed')
    where c.concept_id > coalesce((payload->>'after')::bigint, 0)
    group by c.concept_id, c.main_genre, c.stores
    order by c.concept_id
    limit least(coalesce((payload->>'limit')::int, 1000), 1000);
$$;

create or replace function mech_store_results(payload jsonb) returns bigint
language plpgsql security definer set search_path = public, pg_temp as $$
declare rid bigint;
begin
    if payload ? 'run_id' then
        rid := (payload->>'run_id')::bigint;
    else
        insert into mech_runs (method_version, params) values (payload->>'method_version', coalesce(payload->'params', '{}'))
        returning run_id into rid;
    end if;
    insert into mech_itemsets (run_id, mode, items, size, games, support)
    select rid, r->>'mode', array(select jsonb_array_elements_text(r->'items')), (r->>'size')::int, (r->>'games')::int, (r->>'support')::numeric
    from jsonb_array_elements(coalesce(payload->'itemsets', '[]')) r
    on conflict do nothing;
    insert into mech_rules (run_id, mode, antecedent, consequent, games, antecedent_games, support, confidence, lift, leverage, conviction)
    select rid, r->>'mode', array(select jsonb_array_elements_text(r->'antecedent')), array(select jsonb_array_elements_text(r->'consequent')),
           (r->>'games')::int, (r->>'antecedent_games')::int, (r->>'support')::numeric, (r->>'confidence')::numeric,
           (r->>'lift')::numeric, (r->>'leverage')::numeric, (r->>'conviction')::numeric
    from jsonb_array_elements(coalesce(payload->'rules', '[]')) r
    on conflict do nothing;
    insert into mech_pairs (run_id, mode, a, b, games_a, games_b, observed, expected, ratio, ratio_low, ratio_high, p_value, q_value, verdict)
    select rid, r->>'mode', r->>'a', r->>'b', (r->>'games_a')::int, (r->>'games_b')::int, (r->>'observed')::int,
           (r->>'expected')::numeric, (r->>'ratio')::numeric, (r->>'ratio_low')::numeric, (r->>'ratio_high')::numeric,
           (r->>'p_value')::numeric, (r->>'q_value')::numeric, r->>'verdict'
    from jsonb_array_elements(coalesce(payload->'pairs', '[]')) r
    on conflict do nothing;
    if payload ? 'stats' then
        update mech_runs set stats = payload->'stats' where run_id = rid;
        delete from mech_runs where run_id not in (select run_id from mech_runs order by run_id desc limit 3);
    end if;
    return rid;
end $$;

-- ---------------------------------------------------------------------------
-- Combination Explorer (dashboard users)
-- ---------------------------------------------------------------------------
create or replace function mech_combo(payload jsonb) returns jsonb
language plpgsql stable security invoker set search_path = public, pg_temp as $$
declare
    sel text[] := array(select distinct jsonb_array_elements_text(coalesce(payload->'items', '[]')));
    md text := case when payload->>'mode' = 'confirmed' then 'confirmed' else 'supported' end;
    k int;
    top_rank int := coalesce((select value from intel_config where key = 'mech_top_rank'), 10)::int;
    recent_days int := coalesce((select value from intel_config where key = 'mech_recent_days'), 365)::int;
    pop int;
    res jsonb;
begin
    if not (select is_dashboard_user()) then
        raise exception 'not a dashboard user' using errcode = '42501';
    end if;
    k := coalesce(array_length(sel, 1), 0);
    if k = 0 or k > 6 then
        raise exception 'choose 1 to 6 traits' using errcode = '22023';
    end if;
    select count(distinct i.concept_id) into pop from mech_items i where md = 'supported' or i.evidence = 'confirmed';

    with it as (select * from mech_items i where (md = 'supported' or i.evidence = 'confirmed')),
    matched as (
        select it.concept_id, count(*) as n, array_agg(it.attr_key order by it.attr_key) as hit,
               bool_and(it.evidence = 'confirmed') as all_confirmed
        from it where it.attr_key = any (sel) group by 1
    ),
    allg as (select m.concept_id, m.all_confirmed from matched m where m.n = k),
    info as (
        select c.*, a.all_confirmed, coalesce(n.canonical_name, n.en_name, n.original_name) as name
        from allg a join mech_concepts c on c.concept_id = a.concept_id
        left join cache_app_names n on n.app_id = c.concept_id
    ),
    co as (
        select it.attr_key, count(*) as games
        from it join allg a on a.concept_id = it.concept_id
        where not (it.attr_key = any (sel)) group by 1
    ),
    overall as (select it.attr_key, count(*)::numeric / nullif(pop, 0) as share from it group by 1),
    devs as (select developer, count(*) n from info where developer is not null group by 1)
    select jsonb_build_object(
        'mode', md,
        'selected', to_jsonb(sel),
        'population', pop,
        'all_count', (select count(*) from allg),
        'some', (select coalesce(jsonb_agg(jsonb_build_object('matched', n, 'games', g) order by n desc), '[]')
                 from (select n, count(*) g from matched group by 1) x),
        'per_item', (select coalesce(jsonb_agg(jsonb_build_object('attr_key', s, 'games',
                        (select count(*) from it where it.attr_key = s)) order by s), '[]') from unnest(sel) s),
        'games', (select coalesce(jsonb_agg(jsonb_build_object(
                     'app_id', concept_id, 'name', name, 'stores', stores, 'genre', main_genre, 'best_rank', best_rank,
                     'release_date', release_date, 'developer', developer, 'markets', cardinality(markets),
                     'all_confirmed', all_confirmed) order by best_rank nulls last, concept_id), '[]')
                  from (select * from info order by best_rank nulls last, concept_id limit 60) g),
        'associated', (select coalesce(jsonb_agg(jsonb_build_object(
                          'attr_key', co.attr_key, 'games', co.games,
                          'share', round(co.games::numeric / nullif((select count(*) from allg), 0), 3),
                          'base_share', round(o.share, 3),
                          'lift', round(co.games::numeric / nullif((select count(*) from allg), 0) / nullif(o.share, 0), 2))
                          order by co.games desc), '[]')
                       from (select * from co order by games desc limit 15) co join overall o on o.attr_key = co.attr_key),
        'pairs', (select coalesce(jsonb_agg(to_jsonb(p) - 'run_id' order by p.q_value nulls last), '[]')
                  from mech_pairs_latest p where p.mode = md and p.a = any (sel) and p.b = any (sel)),
        'uncommon', (select coalesce(jsonb_agg(to_jsonb(p) - 'run_id' order by p.q_value), '[]')
                     from (select * from mech_pairs_latest p
                           where p.mode = md and p.verdict = 'rarer' and (p.a = any (sel) or p.b = any (sel))
                           order by p.q_value limit 12) p),
        'similar', (select coalesce(jsonb_agg(jsonb_build_object('items', s.items, 'games', s.games, 'shared', s.shared)
                        order by s.shared desc, s.games desc), '[]')
                    from (select x.items, x.games, cardinality(array(select unnest(x.items) intersect select unnest(sel))) shared
                          from mech_itemsets_latest x
                          where x.mode = md and x.size >= 2 and x.items && sel and not (x.items @> sel and sel @> x.items)
                          order by 3 desc, x.games desc limit 12) s),
        'performance', (select jsonb_build_object(
                           'ranked', count(*) filter (where best_rank is not null),
                           'top', count(*) filter (where best_rank <= top_rank),
                           'top50', count(*) filter (where best_rank <= 50),
                           'median_best_rank', percentile_cont(0.5) within group (order by best_rank) filter (where best_rank is not null),
                           'sustained', count(*) filter (where sustained),
                           'presence_known', count(*) filter (where sustained is not null),
                           'top_rank', top_rank) from info),
        'releases', (select coalesce(jsonb_agg(jsonb_build_object('year', y, 'games', n) order by y), '[]')
                     from (select extract(year from release_date)::int y, count(*) n from info where release_date is not null group by 1) r),
        'competition', (select jsonb_build_object(
                           'games', (select count(*) from info),
                           'with_developer', (select coalesce(sum(n), 0) from devs),
                           'developers', (select count(*) from devs),
                           'top_developer_share', (select round(max(n)::numeric / nullif(sum(n), 0), 3) from devs),
                           'hhi', (select round(sum((n::numeric / s.t) ^ 2), 3) from devs, (select sum(n) t from devs) s),
                           'recent', (select count(*) from info where recent),
                           'recent_days', recent_days,
                           'release_known', (select count(*) from info where release_date is not null)))
    ) into res;
    return res;
end $$;

-- ---------------------------------------------------------------------------
-- Access
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
    foreach t in array array['mech_items', 'mech_concepts', 'mech_breakdown', 'mech_status', 'mech_runs',
                             'mech_itemsets', 'mech_rules', 'mech_pairs'] loop
        execute format('alter table %I enable row level security', t);
        execute format('drop policy if exists dashboard_read on %I', t);
        execute format('create policy dashboard_read on %I for select to authenticated using ((select is_dashboard_user()))', t);
        execute format('revoke all on %I from public, anon, authenticated', t);
        execute format('grant select on %I to authenticated', t);
    end loop;
end $$;

revoke all on mech_concept_map, mech_rules_latest, mech_pairs_latest, mech_itemsets_latest from public, anon;
grant select on mech_concept_map, mech_rules_latest, mech_pairs_latest, mech_itemsets_latest to authenticated;

revoke all on function mech_refresh(jsonb), mech_transactions(jsonb), mech_store_results(jsonb), mech_combo(jsonb)
    from public, anon, authenticated;
grant execute on function mech_combo(jsonb) to authenticated;
do $$
begin
    if exists (select 1 from pg_roles where rolname = 'service_role') then
        grant execute on function mech_refresh(jsonb), mech_transactions(jsonb), mech_store_results(jsonb) to service_role;
    end if;
end $$;

commit;
