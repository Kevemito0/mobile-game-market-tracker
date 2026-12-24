-- 0025: Phase 3C.4 opportunity scoring. The job (python -m tracker scores) computes, the dashboard
-- only reads. Formulas: docs/OPPORTUNITY_SCORING.md.
begin;

-- ---------------------------------------------------------------------------
-- 1. Versioned configuration: a change is a new row, never an update
-- ---------------------------------------------------------------------------
create function score_weights_ok(w jsonb) returns boolean
language sql immutable set search_path = public, pg_temp as $$
    select jsonb_typeof(w) = 'object'
       and (select array_agg(k order by k) from jsonb_object_keys(w) k)
           = array['comparable', 'competition', 'demand', 'feasibility', 'momentum', 'needs', 'novelty']
       and not exists (select 1 from jsonb_each(w) e where jsonb_typeof(e.value) <> 'number')
       and not exists (select 1 from jsonb_each_text(w) e where e.value !~ '^[0-9]+(\.[0-9]+)?$')
       and (select sum(case when e.value ~ '^[0-9]+(\.[0-9]+)?$' then e.value::numeric else 0 end) from jsonb_each_text(w) e) = 100;
$$;
create table score_configs (
    version    int generated always as identity primary key,
    created_at timestamptz not null default now(),
    created_by uuid,
    note       text not null,
    weights    jsonb not null check (score_weights_ok(weights)),
    params     jsonb not null check (jsonb_typeof(params) = 'object')
);
insert into score_configs (note, weights, params) values (
    'Initial heuristic weights (Phase 3C.4 brief), not trained',
    '{"demand": 25, "competition": 20, "momentum": 15, "needs": 15, "comparable": 10, "novelty": 10, "feasibility": 5}',
    '{"shrink_games": 10, "bootstrap": 200, "group_overlap": 0.6,
      "competition_min_groups": 3, "large_publisher_games": 5,
      "momentum_min_days": 14, "momentum_span": 7, "momentum_horizons": [7, 14, 30], "momentum_min_games": 5, "momentum_min_coverage": 0.7,
      "needs_min_reviews": 200, "needs_min_games": 5,
      "comparable_max": 12, "comparable_min": 5, "comparable_per_developer": 2, "comparable_min_similarity": 0.35,
      "similarity": {"text": 0.35, "mechanics": 0.30, "genre": 0.15, "loop": 0.10, "theme": 0.10},
      "novelty_min_expected": 3, "novelty_min_compatibility": 0.3,
      "rank_bands": [80, 60, 50],
      "status": {
        "early":       {"coverage": 50, "games": 5},
        "provisional": {"coverage": 60, "score": 55, "demand": 50, "competition": 40},
        "research":    {"coverage": 75, "score": 60, "demand_low": 50},
        "prototype":   {"coverage": 85, "score": 70, "feasibility": 60, "verified_games": 5}},
      "support_traits": ["battle_pass", "daily_rewards", "energy_system", "gacha", "rewarded_ads", "shop_iap", "trading_market", "vip_subscription",
        "achievements", "collection_album", "customization", "live_events", "quests_missions", "seasons", "gear_upgrade", "level_stages",
        "leveling", "prestige", "skill_tree", "unlockables", "collection", "chat", "friends", "guilds", "guild_wars", "leaderboards"]}');

-- the developer profile gains what the scoring reads (editable through gap_edit)
update gap_profile set profile = '{"asset_reuse": true, "feasibility_weights": {"technical": 1, "art": 1, "animation": 1, "networking": 1.5, "backend": 1.5, "content": 1, "liveops": 1.5}}'::jsonb || profile
where id = 1;

-- ---------------------------------------------------------------------------
-- 2. Results
-- ---------------------------------------------------------------------------
create table score_runs (
    run_id            bigint generated always as identity primary key,
    calc_date         date not null default (now() at time zone 'UTC')::date,   -- set by the database, never by the caller
    created_at        timestamptz not null default now(),
    published_at      timestamptz,                                             -- null: not shown (incomplete or failed its checks)
    algorithm_version text not null,
    config_version    int not null references score_configs (version),
    input_version     text not null,          -- hash of what was read: same inputs + versions = same scores
    sources           jsonb not null default '{}',
    stats             jsonb not null default '{}'
);

-- detail of the last runs
create table opportunities (
    run_id        bigint not null references score_runs (run_id) on delete cascade,
    opp_key       text not null,              -- scope|type|items: stable over days
    scope         text not null,
    name          text not null,
    opp_type      text not null check (opp_type in ('trait', 'theme', 'genre', 'genre_trait', 'pair')),
    items         text[] not null,
    genres        text[] not null default '{}',
    traits        text[] not null default '{}',     -- its own traits and those most of its games share
    core_loop     text,
    n_games       int not null,
    demand        numeric, competition numeric, momentum numeric, needs numeric, comparable numeric, novelty numeric, feasibility numeric,
    contribution  numeric not null,           -- sum(score x original weight)
    coverage      numeric not null,           -- sum(weights of available components)
    full_low      numeric not null,           -- missing-data bounds, not a confidence interval
    full_high     numeric not null,
    provisional   numeric,                    -- contribution / coverage: available evidence only
    demand_low    numeric, demand_high numeric,
    missing       text[] not null,
    band          text,                       -- only opportunities of one band are ranked together
    position      int,
    status        text not null check (status in ('insufficient_data', 'early_signal', 'provisional_opportunity', 'research_candidate', 'prototype_candidate')),
    confidence    text not null check (confidence in ('high', 'medium', 'low', 'none')),
    quality       jsonb not null default '{}',
    sections      text[] not null default '{}',
    feas_scope    text, feas_team text,
    genre_list_extra int not null default 0,  -- further games known only from the genre lists, not scored
    provisional_comparison boolean not null default false,
    group_key     text, group_size int not null default 1, is_primary boolean not null default true,
    comparables   bigint[] not null default '{}',
    detail        jsonb not null default '{}',
    primary key (run_id, opp_key),
    check (status <> 'prototype_candidate' or confidence in ('high', 'medium')),
    check (scope <> 'store:google_play' and scope not like 'market:google_play:%' or (demand is null and momentum is null))
);
create index opportunities_scope on opportunities (run_id, scope, is_primary);
create index opportunities_items on opportunities using gin (items);

-- One row per opportunity, day, algorithm and configuration; kept when either version changes.
-- Opportunities without a usable score are not kept, except the experimental ideas. Compact on
-- purpose (the free database is small): what can be derived is in the view opportunity_snapshots.
create table opportunity_history (
    calc_date date not null, algorithm_version text not null, config_version int not null references score_configs (version),
    opp_key text not null, run_id bigint not null references score_runs (run_id),
    demand real, competition real, momentum real, needs real, comparable real, novelty real, feasibility real,
    contribution real not null, coverage real not null, status text not null, confidence text not null, n_games int not null,
    primary key (opp_key, calc_date, algorithm_version, config_version)
);
create index opportunity_history_day on opportunity_history using brin (calc_date);

create function score_history_guard() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
    if tg_op = 'INSERT' and new.calc_date <> (now() at time zone 'UTC')::date then
        raise exception 'a snapshot can only be written on its own day' using errcode = '23514';
    end if;
    if tg_op <> 'INSERT' and old.calc_date <> (now() at time zone 'UTC')::date then
        raise exception 'snapshots of past days cannot be changed' using errcode = '23514';
    end if;
    return case when tg_op = 'DELETE' then old else new end;
end $$;
create trigger score_history_guard before insert or update or delete on opportunity_history
for each row execute function score_history_guard();

create view score_runs_valid with (security_invoker = true) as select * from score_runs where published_at is not null;
create view opportunity_snapshots with (security_invoker = true) as
select h.*, case when h.coverage > 0 then round((100 * h.contribution / h.coverage)::numeric, 1) end as provisional,
       array_remove(array[case when demand is null then 'demand' end, case when competition is null then 'competition' end, case when momentum is null then 'momentum' end,
           case when needs is null then 'needs' end, case when comparable is null then 'comparable' end, case when novelty is null then 'novelty' end,
           case when feasibility is null then 'feasibility' end], null) as missing,
       r.input_version, r.sources
from opportunity_history h join score_runs r on r.run_id = h.run_id;
create view opportunities_latest with (security_invoker = true) as
select o.* from opportunities o where o.run_id = (select max(run_id) from score_runs where published_at is not null);

-- ---------------------------------------------------------------------------
-- 3. Genre list pilot: rotation and the games known only from it
-- ---------------------------------------------------------------------------
create view genre_list_rotation with (security_invoker = true) as
select l.list_id, l.country, l.genre_id, l.genre_name, l.sort_order,
       min(s.collected_at) filter (where s.status = 'ok') as first_collected,
       max(s.collected_at) filter (where s.status = 'ok') as last_collected,
       count(distinct (s.collected_at at time zone 'UTC')::date) filter (where s.status = 'ok')::int as readings,
       coalesce(sum(s.new_games), 0)::int as new_games,
       count(*) filter (where s.status = 'failed')::int as failures
from genre_lists l left join genre_list_snapshots s on s.list_id = l.list_id
where l.active group by l.list_id, l.country, l.genre_id, l.genre_name, l.sort_order;

create function score_cohort(payload jsonb) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
    with seen as (       -- a game a genre list showed first and no chart or editorial list has shown since
        select a.app_id from apps a
        where exists (select 1 from genre_list_entries e join genre_list_snapshots s on s.snapshot_id = e.snapshot_id
                      where e.app_id = a.app_id and s.collected_at <= a.first_seen_at)
          and not exists (select 1 from chart_entries c where c.app_id = a.app_id)
          and not exists (select 1 from featured_entries f where f.app_id = a.app_id)
    )
    select jsonb_build_object(
        'genre_only', (select coalesce(jsonb_agg(c.concept_id order by c.concept_id), '[]') from mech_concepts c
                       where c.app_ids <@ (select coalesce(array_agg(app_id), '{}') from seen)),
        'genres', (select count(*) from genre_list_rotation),
        'genres_read', (select count(*) from genre_list_rotation where readings > 0),
        'rotations', (select coalesce(min(readings), 0) from genre_list_rotation),
        'first_collected', (select min(first_collected) from genre_list_rotation),
        'last_collected', (select max(last_collected) from genre_list_rotation));
$$;

-- ---------------------------------------------------------------------------
-- 4. Inputs of the job. as_of: nothing collected later is read
-- ---------------------------------------------------------------------------
create function score_context(payload jsonb) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
    select jsonb_build_object(
        'today', (now() at time zone 'UTC')::date,
        'config', (select to_jsonb(c) from score_configs c order by version desc limit 1),
        'ideas', (select coalesce(jsonb_agg(jsonb_build_object('type', gap_type, 'items', items, 'observed', evidence->'observed',
                             'expected', evidence->'expected', 'verdict', diagnostics->>'verdict') order by gap_type, items), '[]')
                  from gap_findings_latest where mode = 'supported' and scope = 'all'
                   and gap_type in ('missing_in_related_genre', 'rarely_combined')),
        'rank_days', (select coalesce(jsonb_object_agg(store_id, d), '{}') from (
            select c.store_id, max((s.collected_at at time zone 'UTC')::date) d from chart_snapshot_completeness s
            join charts c on c.chart_id = s.chart_id where c.is_ranking and s.is_complete group by 1) x),
        'rating_days', (select coalesce(jsonb_object_agg(store_id, d), '{}') from (
            select a.store_id, max((m.collected_at at time zone 'UTC')::date) d from app_metrics m join apps a on a.app_id = m.app_id
            where m.rating_count is not null group by 1) x),
        'needs', (select coalesce(jsonb_agg(jsonb_build_object('trait', scope_key, 'aspect', aspect_key, 'reviews', reviews, 'mentions', mentions)
                             order by scope_key, aspect_key), '[]') from review_aspect_stats where scope_kind = 'trait'),
        'reviewed_games', (select coalesce(jsonb_agg(distinct m.concept_id), '[]') from app_reviews r join mech_concept_map m on m.app_id = r.app_id),
        'gap_run', (select max(run_id) from gap_runs_valid),
        'inputs', jsonb_build_object('chart_snapshot', (select max(snapshot_id) from chart_snapshots),
            'metrics', (select max(collected_at) from app_metrics), 'games', (select count(*) from mech_concepts)));
$$;

-- App Store chart slots per game and day, over a fixed panel: only days on which nearly every
-- ranking chart was complete, and only charts complete on all of those days. General charts only.
create function score_series(payload jsonb) returns table (concept_id bigint, days jsonb)
language sql stable security definer set search_path = public, pg_temp as $$
    with p as (select coalesce((payload->>'as_of')::date, (now() at time zone 'UTC')::date) d, coalesce((payload->>'window')::int, 45) w),
    ok as materialized (
        select distinct on (s.chart_id, (s.collected_at at time zone 'UTC')::date) s.chart_id, (s.collected_at at time zone 'UTC')::date d, s.snapshot_id
        from chart_snapshot_completeness s join charts c on c.chart_id = s.chart_id, p
        where c.store_id = 'apple_app_store' and c.is_ranking and s.is_complete
          and (s.collected_at at time zone 'UTC')::date <= p.d and (s.collected_at at time zone 'UTC')::date > p.d - p.w
        order by s.chart_id, (s.collected_at at time zone 'UTC')::date, s.collected_at desc
    ),
    good as materialized (select d from ok group by d having count(*) >= 0.8 * (select max(n) from (select count(*) n from ok group by d) x)),
    panel as materialized (select chart_id from ok where d in (select d from good) group by 1 having count(*) = (select count(*) from good)),
    n as materialized (
        select m.concept_id, ok.d, count(*) k from ok join panel using (chart_id) join good using (d)
        join chart_entries e on e.snapshot_id = ok.snapshot_id join mech_concept_map m on m.app_id = e.app_id
        group by 1, 2
    )
    select n.concept_id, jsonb_object_agg(n.d, n.k) from n
    where n.concept_id > coalesce((payload->>'after')::bigint, 0) group by 1 order by 1
    limit least(coalesce((payload->>'limit')::int, 1000), 1000);
$$;

-- daily log growth of the rating count: same game, same storefront, two readings at least 7 days apart
create function score_rating_growth(payload jsonb) returns table (concept_id bigint, growth jsonb)
language sql stable security definer set search_path = public, pg_temp as $$
    with p as (select coalesce((payload->>'as_of')::date, (now() at time zone 'UTC')::date) d),
    span as materialized (       -- cheap first pass: only games read again a week or more later go on
        select m.app_id, m.country, min(m.collected_at) a, max(m.collected_at) z
        from app_metrics m where m.rating_count > 0
          and m.collected_at >= ((select d from p) - 45)::timestamp at time zone 'UTC' and m.collected_at < ((select d from p) + 1)::timestamp at time zone 'UTC'
        group by 1, 2 having max(m.collected_at) - min(m.collected_at) >= interval '7 days'
    ),
    g as (
        select x.app_id, ln(y.rating_count::numeric / x.rating_count) / (extract(epoch from s.z - s.a) / 86400) v
        from span s join app_metrics x on x.app_id = s.app_id and x.country = s.country and x.collected_at = s.a and x.rating_count > 0
        join app_metrics y on y.app_id = s.app_id and y.country = s.country and y.collected_at = s.z and y.rating_count > 0
    ),
    s as (select m.concept_id, a.store_id, percentile_cont(0.5) within group (order by g.v::double precision) v
          from g join apps a on a.app_id = g.app_id join mech_concept_map m on m.app_id = g.app_id group by 1, 2)
    select s.concept_id, jsonb_object_agg(s.store_id, round(s.v::numeric, 7)) from s
    where s.concept_id > coalesce((payload->>'after')::bigint, 0) group by 1 order by 1
    limit least(coalesce((payload->>'limit')::int, 1000), 1000);
$$;

-- ---------------------------------------------------------------------------
-- 5. Checks on a run before it becomes visible: number of violating rows (0 = fine)
-- ---------------------------------------------------------------------------
create function score_integrity(payload jsonb) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
    with r as (select * from score_runs where run_id = (payload->>'run_id')::bigint),
    o as materialized (select * from opportunities where run_id = (select run_id from r)),
    c as materialized (
        select o.opp_key, k.key, k.v, (w.value)::numeric w
        from o cross join lateral (values ('demand', demand), ('competition', competition), ('momentum', momentum), ('needs', needs),
                                          ('comparable', comparable), ('novelty', novelty), ('feasibility', feasibility)) k(key, v)
        join (select e.key, e.value from r join score_configs s on s.version = r.config_version, jsonb_each_text(s.weights) e) w on w.key = k.key
    ),
    t as (select opp_key, coalesce(sum(v * w / 100), 0) contribution, coalesce(sum(w) filter (where v is not null), 0) coverage,
                 array_agg(key order by key) filter (where v is null) missing from c group by 1),
    ranking as (select distinct ch.store_id from chart_snapshot_completeness x join charts ch on ch.chart_id = x.chart_id where ch.is_ranking and x.is_complete),
    days as (select count(distinct (s.collected_at at time zone 'UTC')::date) n from chart_snapshot_completeness s
             join charts ch on ch.chart_id = s.chart_id where ch.is_ranking and s.is_complete and ch.store_id = 'apple_app_store'),
    genre_only as (select unnest(app_ids) id from mech_concepts where concept_id in (select (jsonb_array_elements_text(score_cohort('{}')->'genre_only'))::bigint))
    select jsonb_build_object(
        'opportunities', (select count(*) from o),
        'component_out_of_range', (select count(*) from c where v < 0 or v > 100),
        'contribution_not_the_weighted_sum', (select count(*) from o join t using (opp_key) where abs(o.contribution - t.contribution) > 0.06),
        'coverage_not_the_available_weight', (select count(*) from o join t using (opp_key) where o.coverage <> t.coverage),
        'missing_list_wrong', (select count(*) from o join t using (opp_key)
                               where (select coalesce(array_agg(x order by x), '{}') from unnest(o.missing) x) <> coalesce(t.missing, '{}')),
        'range_wrong', (select count(*) from o where abs(full_low - contribution) > 0.01 or abs(full_high - contribution - (100 - coverage)) > 0.01),
        'demand_without_ranking_source', (select count(*) from o where scope <> 'all' and (demand is not null or momentum is not null)
                                          and split_part(scope, ':', 2) not in (select store_id from ranking)),
        'score_from_too_few_games', (select count(*) from o where n_games < 5 and (demand is not null or competition is not null)),
        'momentum_without_history', (select count(*) from o where momentum is not null and (select n from days) < 14),
        'needs_without_reviews', (select count(*) from o where needs is not null) * (case when exists (select 1 from app_reviews) then 0 else 1 end),
        'top_status_with_low_confidence', (select count(*) from o where status = 'prototype_candidate' and confidence not in ('high', 'medium')),
        'ranked_without_evidence', (select count(*) from o where position is not null and (status = 'insufficient_data' or not is_primary)),
        'group_without_one_primary', (select count(*) from (select scope, group_key from o group by 1, 2 having count(*) filter (where is_primary) <> 1) x),
        'genre_list_game_used_before_rotation', case when (score_cohort('{}')->>'rotations')::int > 0 then 0
            else (select count(*) from o where o.comparables && (select coalesce(array_agg(id), '{}') from genre_only)) end);
$$;

create function score_store(payload jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare rid bigint := (payload->>'run_id')::bigint; bad jsonb;
begin
    if rid is null then
        insert into score_runs (algorithm_version, config_version, input_version, sources)
        values (payload->>'algorithm_version', (payload->>'config_version')::int, payload->>'input_version', coalesce(payload->'sources', '{}'))
        returning run_id into rid;
    end if;
    if payload ? 'rows' then
        insert into opportunities
        select (jsonb_populate_record(null::opportunities, r || jsonb_build_object('run_id', rid))).* from jsonb_array_elements(payload->'rows') r;
    end if;
    if payload ? 'stats' then       -- publish: checks, daily snapshot and clean-up in one transaction
        bad := score_integrity(jsonb_build_object('run_id', rid));
        if exists (select 1 from jsonb_each_text(bad) e where e.key <> 'opportunities' and e.value::bigint > 0) then
            return jsonb_build_object('run_id', rid, 'published', false, 'integrity', bad);
        end if;
        update score_runs set stats = (payload->'stats') || jsonb_build_object('integrity', bad), published_at = now() where run_id = rid;
        delete from opportunity_history h using score_runs r where r.run_id = rid and h.calc_date = r.calc_date
            and h.algorithm_version = r.algorithm_version and h.config_version = r.config_version;
        insert into opportunity_history
        select r.calc_date, r.algorithm_version, r.config_version, o.opp_key, r.run_id, o.demand, o.competition, o.momentum, o.needs,
               o.comparable, o.novelty, o.feasibility, o.contribution, o.coverage, o.status, o.confidence, o.n_games
        from opportunities o join score_runs r on r.run_id = o.run_id
        where o.run_id = rid and (o.status <> 'insufficient_data' or 'experimental' = any(o.sections));
        delete from opportunities where run_id not in (select run_id from score_runs where published_at is not null order by run_id desc limit 2);
    end if;
    return jsonb_build_object('run_id', rid, 'published', payload ? 'stats', 'integrity', bad);
end $$;

-- a new configuration version (reviewers only); used from the next run on
create function score_config_add(payload jsonb) returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare cur score_configs; v int;
begin
    if not can_review_intel() then raise exception 'not allowed' using errcode = '42501'; end if;
    select * into cur from score_configs order by version desc limit 1;
    if not coalesce(score_weights_ok(coalesce(payload->'weights', cur.weights)), false) then
        raise exception 'the seven weights must be numbers of 0 or more that add up to 100' using errcode = '22023';
    end if;
    insert into score_configs (created_by, note, weights, params)
    values (auth.uid(), left(coalesce(nullif(trim(payload->>'note'), ''), 'Changed on the dashboard'), 200), coalesce(payload->'weights', cur.weights),
            cur.params || coalesce(payload->'params', '{}'))
    returning version into v;
    return v;
end $$;

-- freshness: one more step (body otherwise as in 0022)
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
        union all select 'opportunity scores', max(published_at), null, coalesce(max(published_at) > now() - (select m from lim), false) from score_runs
    )
    select jsonb_build_object('checked_at', now(), 'ok', (select bool_and(coalesce(ok, false)) from steps),
        'steps', (select jsonb_agg(jsonb_build_object('step', step, 'last_at', last_at, 'detail', detail, 'ok', coalesce(ok, false)) order by step) from steps));
$$;

-- ---------------------------------------------------------------------------
-- 6. Personal data: each authorised user sees and writes only their own rows
-- ---------------------------------------------------------------------------
create table opportunity_watch (
    user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
    opp_key text not null check (length(opp_key) between 3 and 300),
    saved_at timestamptz not null default now(),
    primary key (user_id, opp_key)
);
create table opportunity_notes (
    user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
    opp_key text not null check (length(opp_key) between 3 and 300),
    note text not null check (length(note) between 1 and 4000),
    updated_at timestamptz not null default now(),
    primary key (user_id, opp_key)
);
-- append-only events for later preference learning; no model uses them yet and no score reads them
create table opportunity_feedback (
    event_id bigint generated always as identity primary key,
    user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
    opp_key text not null check (length(opp_key) between 3 and 300),
    kind text not null check (kind in ('interested', 'not_interested', 'worth_researching', 'prototype_candidate', 'too_expensive', 'too_complicated', 'already_explored')),
    created_at timestamptz not null default now(),
    context jsonb not null default '{}'      -- what the user was looking at, filled in by the database
);
create index opportunity_feedback_user on opportunity_feedback (user_id, opp_key, created_at desc);
create function opportunity_feedback_context() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
    new.created_at := now();
    new.context := coalesce((select jsonb_build_object('run_id', o.run_id, 'algorithm', r.algorithm_version, 'config', r.config_version, 'items', o.items,
        'provisional', o.provisional, 'coverage', o.coverage, 'status', o.status) from opportunities_latest o join score_runs r on r.run_id = o.run_id
        where o.opp_key = new.opp_key), '{}');
    return new;
end $$;
create trigger opportunity_feedback_context before insert on opportunity_feedback for each row execute function opportunity_feedback_context();

do $$
declare t text;
begin
    foreach t in array array['score_configs', 'score_runs', 'opportunities', 'opportunity_history'] loop
        execute format('alter table %I enable row level security', t);
        execute format('create policy dashboard_read on %I for select to authenticated using ((select is_dashboard_user()))', t);
        execute format('revoke all on %I from public, anon, authenticated', t);
        execute format('grant select on %I to authenticated', t);
    end loop;
    foreach t in array array['opportunity_watch', 'opportunity_notes', 'opportunity_feedback'] loop
        execute format('alter table %I enable row level security', t);
        execute format('create policy own_rows on %I for all to authenticated using (user_id = (select auth.uid()) and (select is_dashboard_user()))
                        with check (user_id = (select auth.uid()) and (select is_dashboard_user()))', t);
        execute format('revoke all on %I from public, anon, authenticated', t);
    end loop;
end $$;
grant select, insert, delete on opportunity_watch to authenticated;
grant select, insert, update, delete on opportunity_notes to authenticated;
grant select, insert on opportunity_feedback to authenticated;
revoke all on score_runs_valid, opportunities_latest, opportunity_snapshots, genre_list_rotation from public, anon, authenticated;
grant select on score_runs_valid, opportunities_latest, opportunity_snapshots, genre_list_rotation to authenticated;
revoke all on function score_weights_ok(jsonb), score_history_guard(), score_cohort(jsonb), score_context(jsonb), score_series(jsonb), score_rating_growth(jsonb),
    score_integrity(jsonb), score_store(jsonb), score_config_add(jsonb), opportunity_feedback_context() from public, anon, authenticated;
grant execute on function score_config_add(jsonb) to authenticated;
do $$
begin
    if exists (select 1 from pg_roles where rolname = 'service_role') then
        grant execute on function score_weights_ok(jsonb), score_cohort(jsonb), score_context(jsonb), score_series(jsonb), score_rating_growth(jsonb), score_integrity(jsonb),
            score_store(jsonb) to service_role;
        grant select on score_configs, score_runs, opportunities, opportunity_history, score_runs_valid, opportunities_latest, opportunity_snapshots, genre_list_rotation to service_role;
    end if;
end $$;

commit;
