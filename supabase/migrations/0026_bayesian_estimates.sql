-- 0026: Phase 3C.5. Bayesian estimates beside the scores, complete daily snapshots of every opportunity,
-- point-in-time training data (no model is trained), and the gate for review sources (none is open).
-- docs/BAYESIAN.md, docs/TRAINING_DATA.md, docs/REVIEW_SOURCES.md.
begin;

-- ---------------------------------------------------------------------------
-- 1. Estimates
-- ---------------------------------------------------------------------------
create table bayes_configs (          -- append-only versions, like score_configs
    version    int generated always as identity primary key,
    created_at timestamptz not null default now(),
    note       text not null,
    params     jsonb not null check (jsonb_typeof(params) = 'object')
);
insert into bayes_configs (note, params) values ('Initial settings (Phase 3C.5)',
    '{"top_n": 25, "min_countries": 3, "material": 0.05, "growth_weekly": 0.02, "kept_days": 7,
      "fallback_strength": 20, "strength_sd": 1.0, "min_segments": 8, "parent_shrink": 10,
      "base_low": 0.05, "base_high": 0.95, "min_population": 30, "predict_games": 10, "explore_width": 0.2,
      "research_weights": {"promise": 0.35, "undecided": 0.30, "data_gap": 0.15, "comparable": 0.10, "cheap": 0.10}}');

alter table score_runs
    add column bayes_version text,
    add column bayes_config int references bayes_configs (version),
    add column bayes_checks jsonb,             -- per scope and outcome: population, baseline, publisher correlation, prior strength, predictive checks
    add column classification_version text,    -- which trait labels were used
    add column data_until timestamptz;         -- observation cutoff: newest chart or rating reading

create or replace view score_runs_valid with (security_invoker = true) as select * from score_runs where published_at is not null;   -- with the new columns

create table opportunity_bayes (               -- detail of the last runs, like opportunities
    run_id           bigint not null,
    opp_key          text not null,
    estimates        jsonb not null default '{}',   -- outcome -> prior, posterior, 90 % and 95 % intervals
    unavailable      jsonb not null default '{}',   -- outcome -> reason
    games            bigint[] not null default '{}',-- the games behind the main estimate: comparisons need the overlap
    careful_position int, careful_key numeric,
    explore_position int, explore_key numeric,
    moves            jsonb not null default '[]',
    research         jsonb,
    primary key (run_id, opp_key),
    foreign key (run_id, opp_key) references opportunities (run_id, opp_key) on delete cascade
);

create view opportunity_bayes_latest with (security_invoker = true) as
select o.scope, o.is_primary, b.* from opportunity_bayes b join opportunities o using (run_id, opp_key)
where b.run_id = (select max(run_id) from score_runs where published_at is not null);

-- ---------------------------------------------------------------------------
-- 2. Snapshots of EVERY opportunity. opportunity_history (24 Dec 2026, without the 418 opportunities
--    that had too little data) stays as it was written and is not continued.
-- ---------------------------------------------------------------------------
create table opportunity_ids (                 -- a 4-byte id instead of a 60-byte key in every row and index
    opp_id  int generated always as identity primary key,
    opp_key text not null unique
);
-- Packed: scores x 100, shares x 10000 as 2-byte integers (their full stored precision), about 200 bytes a
-- row instead of 400. Read it through opportunity_snapshots.
create table opportunity_days (
    opp_id int not null references opportunity_ids (opp_id),
    run_id int not null references score_runs (run_id),
    demand smallint, competition smallint, momentum smallint, needs smallint, comparable smallint, novelty smallint, feasibility smallint,
    contribution smallint not null, coverage smallint not null, demand_low smallint, demand_high smallint,
    -- the evidence as it was
    n_games smallint not null, evidence_games smallint, developers smallint, releases_365 smallint, history_days smallint,
    confirmed_share smallint, market_known smallint, rep_ratio smallint, top10 smallint, rating_pct smallint, countries smallint,
    position smallint, careful_position smallint, explore_position smallint,
    status smallint not null, confidence smallint not null, is_primary boolean not null,
    excluded smallint not null default 0,      -- why it was not ranked, bit mask (see opportunity_snapshots)
    estimates smallint[],                      -- 6 outcomes x 9 values, see bayes_unpack
    primary key (opp_id, run_id)
);
create index opportunity_days_run on opportunity_days using brin (run_id);

create function snapshot_guard() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
    if tg_op <> 'INSERT' then raise exception 'snapshots cannot be changed' using errcode = '23514'; end if;
    if (select calc_date from score_runs where run_id = new.run_id) <> (now() at time zone 'UTC')::date then
        raise exception 'a snapshot can only be written on its own day' using errcode = '23514';
    end if;
    return new;
end $$;
create trigger snapshot_guard before insert or update or delete on opportunity_days for each row execute function snapshot_guard();

-- outcome i (0 top, 1 reach, 2 audience, 3 kept, 4 growing, 5 adoption) as
-- [games, effective n, raw, prior mean, baseline, baseline effective n, prior strength, low 90, high 90].
-- Posterior (binary): Beta(prior x strength + raw x n, (1 - prior) x strength + (1 - raw) x n)
create function bayes_unpack(e smallint[], i int) returns real[]
language sql immutable set search_path = public, pg_temp as $$
    select case when e[9 * i + 1] is not null then array[e[9 * i + 1], e[9 * i + 2] / 10.0, e[9 * i + 3] / 10000.0, e[9 * i + 4] / 10000.0, e[9 * i + 5] / 10000.0,
        e[9 * i + 6] / 10.0, e[9 * i + 7] / 100.0, e[9 * i + 8] / 10000.0, e[9 * i + 9] / 10000.0]::real[] end;
$$;
drop view opportunity_snapshots;
create view opportunity_snapshots with (security_invoker = true) as
with last as (        -- several runs on one day: the last published one speaks for the day
    select max(run_id) run_id from score_runs where published_at is not null group by calc_date, algorithm_version, config_version
)
select r.calc_date, r.algorithm_version, r.config_version, i.opp_key, d.run_id::bigint as run_id, (d.demand / 100.0)::real as demand, (d.competition / 100.0)::real as competition, (d.momentum / 100.0)::real as momentum, (d.needs / 100.0)::real as needs, (d.comparable / 100.0)::real as comparable, (d.novelty / 100.0)::real as novelty, (d.feasibility / 100.0)::real as feasibility,
       (d.contribution / 100.0)::real as contribution, (d.coverage / 100.0)::real as coverage,
       (array['insufficient_data', 'early_signal', 'provisional_opportunity', 'research_candidate', 'prototype_candidate'])[d.status + 1] as status,
       (array['none', 'low', 'medium', 'high'])[d.confidence + 1] as confidence, d.n_games::int as n_games,
       case when d.coverage > 0 then round(100.0 * d.contribution / d.coverage, 1) end as provisional,
       array_remove(array[case when d.demand is null then 'demand' end, case when d.competition is null then 'competition' end, case when d.momentum is null then 'momentum' end,
           case when d.needs is null then 'needs' end, case when d.comparable is null then 'comparable' end, case when d.novelty is null then 'novelty' end,
           case when d.feasibility is null then 'feasibility' end], null) as missing,
       r.input_version, r.sources, d.excluded = 0 as eligible,
       array_remove(array[case when d.excluded & 1 > 0 then 'few_games' end, case when d.excluded & 2 > 0 then 'no_demand_measured' end,
           case when d.excluded & 4 > 0 then 'low_evidence_coverage' end, case when d.excluded & 8 > 0 then 'duplicate_of_larger_idea' end,
           case when d.excluded & 16 > 0 then 'store_without_ranking' end], null) as exclusion_reasons,
       r.bayes_version, r.bayes_config, r.classification_version, r.data_until, d.position::int as position, d.careful_position::int as careful_position, d.explore_position::int as explore_position, d.is_primary,
       d.evidence_games::int as evidence_games, (d.confirmed_share / 10000.0)::real as confirmed_share, (d.market_known / 10000.0)::real as market_known,
       bayes_unpack(d.estimates, 0) as b_top, bayes_unpack(d.estimates, 1) as b_reach, bayes_unpack(d.estimates, 2) as b_audience, bayes_unpack(d.estimates, 3) as b_kept, bayes_unpack(d.estimates, 4) as b_growing, bayes_unpack(d.estimates, 5) as b_adoption
from opportunity_days d join last using (run_id) join score_runs r on r.run_id = d.run_id join opportunity_ids i on i.opp_id = d.opp_id
union all
select h.calc_date, h.algorithm_version, h.config_version, h.opp_key, h.run_id, h.demand, h.competition, h.momentum, h.needs, h.comparable, h.novelty, h.feasibility,
       h.contribution, h.coverage, h.status, h.confidence, h.n_games, case when h.coverage > 0 then round((100 * h.contribution / h.coverage)::numeric, 1) end,
       array_remove(array[case when h.demand is null then 'demand' end, case when h.competition is null then 'competition' end, case when h.momentum is null then 'momentum' end,
           case when h.needs is null then 'needs' end, case when h.comparable is null then 'comparable' end, case when h.novelty is null then 'novelty' end,
           case when h.feasibility is null then 'feasibility' end], null),
       r.input_version, r.sources, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null
from opportunity_history h join last using (run_id) join score_runs r on r.run_id = h.run_id;

-- ---------------------------------------------------------------------------
-- 3. Job functions
-- ---------------------------------------------------------------------------
create function bayes_context(payload jsonb) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
    select jsonb_build_object(
        'config', (select to_jsonb(c) from bayes_configs c order by version desc limit 1),
        'classification_version', (select concat_ws(' ', 'intel', r.run_id, r.model_version) from intel_runs r where r.status = 'success' order by r.run_id desc limit 1)
            || coalesce((select ' / mech ' || run_id || ' ' || method_version from mech_runs order by run_id desc limit 1), ''),
        'data_until', greatest((select max(s.collected_at) from chart_snapshot_completeness s join charts c on c.chart_id = s.chart_id where c.is_ranking and s.is_complete),
                               (select max(collected_at) from app_metrics)));
$$;

-- number of violating rows of a run (0 = fine)
create function bayes_integrity(payload jsonb) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
    with rid as (select (payload->>'run_id')::bigint id),
    o as materialized (select * from opportunities where run_id = (select id from rid)),
    b as materialized (select * from opportunity_bayes where run_id = (select id from rid)),
    e as materialized (
        select b.opp_key, x.key outcome, (x.value->>'raw')::numeric raw, (x.value->>'n')::numeric n, (x.value->>'games')::int games, (x.value->>'parent')::numeric parent,
               (x.value->>'strength')::numeric k, (x.value->>'mean')::numeric mean, (x.value->>'lo90')::numeric lo90, (x.value->>'hi90')::numeric hi90,
               (x.value->>'lo95')::numeric lo95, (x.value->>'hi95')::numeric hi95, (x.value->>'own')::numeric own
        from b, jsonb_each(b.estimates) x),
    ranking as (select distinct ch.store_id from chart_snapshot_completeness x join charts ch on ch.chart_id = x.chart_id where ch.is_ranking and x.is_complete),
    days as (select count(distinct (s.collected_at at time zone 'UTC')::date) n from chart_snapshot_completeness s
             join charts ch on ch.chart_id = s.chart_id where ch.is_ranking and s.is_complete and ch.store_id = 'apple_app_store'),
    genre_only as (select unnest(app_ids) id from mech_concepts where concept_id in (select (jsonb_array_elements_text(score_cohort('{}')->'genre_only'))::bigint))
    select jsonb_build_object(
        'opportunity_without_estimate_row', (select count(*) from o where not exists (select 1 from b where b.opp_key = o.opp_key)),
        'posterior_not_from_prior_and_data', (select count(*) from e where abs(mean - (k * parent + n * raw) / (k + n)) > 0.002),
        'interval_out_of_order', (select count(*) from e where not (lo95 <= lo90 and lo90 <= hi90 and hi90 <= hi95 and lo95 >= 0 and hi95 <= 1 and mean between lo95 and hi95)),
        'effective_n_above_games', (select count(*) from e where n > games + 0.01),
        'own_share_wrong', (select count(*) from e where abs(own - n / (n + k)) > 0.002),
        'chart_estimate_without_ranking_source', (select count(*) from e join o using (opp_key) where e.outcome in ('top', 'reach', 'kept') and o.scope <> 'all'
                                                  and split_part(o.scope, ':', 2) not in (select store_id from ranking)),
        'kept_without_history', (select count(*) from e where outcome = 'kept' and (select n from days) < 8),
        'careful_rank_without_status', (select count(*) from b join o using (opp_key) where b.careful_position is not null and (o.status = 'insufficient_data' or not o.is_primary)),
        'genre_list_game_used_before_rotation', case when (score_cohort('{}')->>'rotations')::int > 0 then 0
            else (select count(*) from b where b.games && (select coalesce(array_agg(id), '{}') from genre_only)) end);
$$;

create function bayes_pack(e jsonb) returns smallint[]
language sql immutable set search_path = public, pg_temp as $$
    select case when e is null or e = '{}' then null else (
        select array_agg(round((e->o.name->>f.name)::numeric * f.scale)::smallint order by o.i, f.i)
        from unnest(array['top', 'reach', 'audience', 'kept', 'growing', 'adoption']) with ordinality o(name, i)
        cross join unnest(array['games', 'n', 'raw', 'parent', 'base', 'base_n', 'strength', 'lo90', 'hi90'], array[1, 10, 10000, 10000, 10000, 10, 100, 10000, 10000])
            with ordinality f(name, scale, i)) end;
$$;

create or replace function score_store(payload jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare rid bigint := (payload->>'run_id')::bigint; bad jsonb; r score_runs; early numeric; miss bigint;
begin
    if rid is null then
        insert into score_runs (algorithm_version, config_version, input_version, sources, bayes_version, bayes_config, bayes_checks, classification_version, data_until)
        values (payload->>'algorithm_version', (payload->>'config_version')::int, payload->>'input_version', coalesce(payload->'sources', '{}'),
                payload->>'bayes_version', (payload->>'bayes_config')::int, payload->'bayes_checks', payload->>'classification_version', (payload->>'data_until')::timestamptz)
        returning run_id into rid;
    end if;
    if payload ? 'rows' then
        insert into opportunities
        select (jsonb_populate_record(null::opportunities, x || jsonb_build_object('run_id', rid))).* from jsonb_array_elements(payload->'rows') x;
    end if;
    if payload ? 'bayes' then
        insert into opportunity_bayes
        select (jsonb_populate_record(null::opportunity_bayes, x || jsonb_build_object('run_id', rid))).* from jsonb_array_elements(payload->'bayes') x;
    end if;
    if payload ? 'stats' then       -- publish: checks, daily snapshot and clean-up in one transaction
        select * into r from score_runs where run_id = rid;
        bad := score_integrity(jsonb_build_object('run_id', rid));
        if r.bayes_version is not null then bad := bad || bayes_integrity(jsonb_build_object('run_id', rid)); end if;
        if exists (select 1 from jsonb_each_text(bad) e where e.key <> 'opportunities' and e.value::bigint > 0) then
            return jsonb_build_object('run_id', rid, 'published', false, 'integrity', bad);
        end if;
        select coalesce((params#>>'{status,early,coverage}')::numeric, 50) into early from score_configs where version = r.config_version;
        insert into opportunity_ids (opp_key) select o.opp_key from opportunities o where o.run_id = rid
            and not exists (select 1 from opportunity_ids i where i.opp_key = o.opp_key) order by 1;
        insert into opportunity_days
        select i.opp_id, rid, round(o.demand * 100), round(o.competition * 100), round(o.momentum * 100), round(o.needs * 100), round(o.comparable * 100), round(o.novelty * 100), round(o.feasibility * 100),
               round(o.contribution * 100), round(o.coverage * 100), round(o.demand_low * 100), round(o.demand_high * 100),
               o.n_games, (o.quality#>>'{sample,games}')::int, (o.detail#>>'{supply,developers}')::int, (o.detail#>>'{supply,rel_365}')::int, (o.quality#>>'{history,days}')::int,
               round((o.quality#>>'{classification,confirmed_share}')::numeric * 10000), round((o.quality#>>'{coverage,share}')::numeric * 10000),
               round((o.detail#>>'{components,demand,signals,rep_ratio,value}')::numeric * 100), round((o.detail#>>'{components,demand,signals,top10,value}')::numeric * 10000),
               round((o.detail#>>'{components,demand,signals,rating_pct,value}')::numeric * 10000), round((o.detail#>>'{components,demand,signals,countries,value}')::numeric * 10000),
               o.position, b.careful_position, b.explore_position,
               array_position(array['insufficient_data', 'early_signal', 'provisional_opportunity', 'research_candidate', 'prototype_candidate'], o.status) - 1,
               array_position(array['none', 'low', 'medium', 'high'], o.confidence) - 1, o.is_primary,
               (o.n_games < 5)::int + 2 * (o.demand is null)::int + 4 * (o.coverage < early)::int + 8 * (not o.is_primary)::int
                 + 16 * (o.scope <> 'all' and split_part(o.scope, ':', 2) not in (select distinct ch.store_id from chart_snapshot_completeness x join charts ch on ch.chart_id = x.chart_id
                                                                                  where ch.is_ranking and x.is_complete))::int,
               bayes_pack(b.estimates)
        from opportunities o join opportunity_ids i on i.opp_key = o.opp_key left join opportunity_bayes b on b.run_id = o.run_id and b.opp_key = o.opp_key
        where o.run_id = rid;
        select count(*) - (select count(*) from opportunity_days where run_id = rid) into miss from opportunities where run_id = rid;
        if miss <> 0 then raise exception 'snapshot incomplete: % opportunities missing', miss using errcode = '23514'; end if;
        update score_runs set stats = (payload->'stats') || jsonb_build_object('integrity', bad || jsonb_build_object('opportunity_without_snapshot', miss)), published_at = now()
        where run_id = rid;
        delete from opportunities where run_id not in (select run_id from score_runs where published_at is not null order by run_id desc limit 2);
    end if;
    return jsonb_build_object('run_id', rid, 'published', payload ? 'stats', 'integrity', bad);
end $$;

-- ---------------------------------------------------------------------------
-- 4. Training data. Features as they were on a day; labels only once their day has come.
-- ---------------------------------------------------------------------------
create table training_fields (                 -- which facts exist before a launch and which only after it
    field text primary key, phase text not null check (phase in ('key', 'pre_release', 'post_release', 'availability')), description text not null
);
insert into training_fields values
    ('obs_date', 'key', 'Day the features describe; nothing collected later is in them'), ('app_id', 'key', 'Store listing'),
    ('genre', 'pre_release', 'Main store genre'), ('traits', 'pre_release', 'Traits known on that day (stated by a store or supported by AI)'),
    ('developer_games', 'pre_release', 'Tracked games of the same developer in the same store'), ('price', 'pre_release', 'Store price'),
    ('age_days', 'post_release', 'Days since the store release date'),
    ('charts_on', 'post_release', 'Ranking charts of the store with this game'), ('best_rank', 'post_release', 'Best position on them'),
    ('countries', 'post_release', 'Storefronts with a position'), ('rating_count', 'post_release', 'Ratings in rating_country'),
    ('rating_country', 'post_release', 'Storefront with the most ratings on that day'),
    ('chart_day', 'availability', 'Day of the charts used (never after obs_date)'), ('charts_complete', 'availability', 'Complete ranking charts of the store on chart_day'),
    ('genre_only', 'availability', 'Known only from the App Store genre lists'), ('missing', 'availability', 'Facts that were unknown: genre, traits, developer, release, rating');
create table training_labels (
    label text primary key, description text not null, eligible text not null, never text not null,
    min_games int not null default 500, min_each int not null default 100, min_weeks int not null default 12
);
insert into training_labels (label, description, eligible, never) values
    ('entered_top25', 'Reached position 25 or better on any chart within the horizon', 'Not in a top 25 on the first day', 'No unless 70% of the days were collected'),
    ('kept_presence', 'Is still on a tracked chart on the outcome day', 'On a chart on the first day', 'No means only: left the charts we track. It does not mean the game failed'),
    ('improved_rank', 'Best position is at least 5 places better', 'On a chart on both days, first position worse than 5', 'Unknown when the game left the charts'),
    ('declined', 'Best position is at least 10 places worse', 'On a chart on both days', 'Unknown when the game left the charts'),
    ('ratings_grew', 'Rating count grew by 2% a week or more in the same storefront', 'Rated on both days', 'Unknown when the rating was not read again'),
    ('more_countries', 'On the charts of more countries, counting only charts read on both days', 'App Store game on a chart on both days', 'Unknown when the game left the charts');

create table training_games (
    obs_date date not null, app_id bigint not null references apps (app_id) on delete cascade,
    genre text, traits text[], developer_games int, price numeric(12, 2), age_days int,
    charts_on int not null, best_rank int, countries int, rating_country char(2), rating_count bigint,
    chart_day date not null, charts_complete int not null, genre_only boolean not null, missing text[] not null,
    primary key (obs_date, app_id), check (chart_day <= obs_date)
);
create table training_horizons (               -- one row per weekly observation day and horizon
    obs_date date not null, horizon int not null check (horizon in (7, 14, 30, 60, 90)),
    matures_on date generated always as (obs_date + horizon) stored,
    state text not null default 'waiting' check (state in ('waiting', 'labelled', 'unavailable')),
    labelled_at timestamptz, labelled_games int,
    primary key (obs_date, horizon)
);
create table training_outcomes (               -- true / false / null = not known, never a guess
    obs_date date not null, horizon int not null, app_id bigint not null,
    outcome_date date, days_collected int,
    entered_top25 boolean, kept_presence boolean, improved_rank boolean, declined boolean, ratings_grew boolean, more_countries boolean,
    censored text[] not null default '{}',     -- left_charts, no_complete_charts, rating_not_read, too_few_days
    primary key (obs_date, horizon, app_id),
    foreign key (obs_date, horizon) references training_horizons (obs_date, horizon), foreign key (obs_date, app_id) references training_games (obs_date, app_id) on delete cascade,
    check (outcome_date >= obs_date + horizon)
);

-- called once a day after the scores: a weekly observation, and labels of horizons whose day has passed
create function training_step(payload jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare today date := (now() at time zone 'UTC')::date; h training_horizons; seen int := 0; done int := 0; closed int := 0; n int;
begin
    if not exists (select 1 from training_horizons where obs_date > today - 7)
       and exists (select 1 from chart_snapshot_completeness s join charts c on c.chart_id = s.chart_id where c.is_ranking and s.is_complete and s.collected_at >= (today - 1)::timestamp at time zone 'UTC') then
        with snap as materialized (            -- newest complete reading of each ranking chart, today or yesterday
            select distinct on (s.chart_id) s.chart_id, c.store_id, c.country, s.snapshot_id, (s.collected_at at time zone 'UTC')::date d
            from chart_snapshot_completeness s join charts c on c.chart_id = s.chart_id
            where c.is_ranking and s.is_complete and s.collected_at >= (today - 1)::timestamp at time zone 'UTC' order by s.chart_id, s.collected_at desc),
        st as materialized (select store_id, max(d) d, count(*) n from snap group by 1),
        pos as materialized (select e.app_id, count(*) n, min(e.rank) best, count(distinct s.country) c from snap s join chart_entries e on e.snapshot_id = s.snapshot_id group by 1),
        rate as materialized (                 -- latest count per storefront read this week, then the largest storefront
            select distinct on (app_id) app_id, country, rating_count from (
                select distinct on (app_id, country) app_id, country, rating_count from app_metrics
                where rating_count is not null and collected_at >= (today - 3)::timestamp at time zone 'UTC' order by app_id, country, collected_at desc) x
            order by app_id, rating_count desc, country),
        prof as materialized (select distinct on (app_id) app_id, developer, price from cache_app_profile order by app_id, (developer is null), last_updated desc nulls last),
        rel as materialized (select app_id, min(release_date) d from cache_store_release group by 1),
        gen as materialized (select distinct on (app_id) app_id, attr_key from intel_main_genre order by app_id, attr_key),
        tr as materialized (select m.app_id, array_agg(i.attr_key order by i.attr_key) t from mech_items i join mech_concept_map m on m.concept_id = i.concept_id group by 1),
        dev as materialized (select a.store_id, p.developer, count(*)::int n from prof p join apps a on a.app_id = p.app_id where p.developer is not null group by 1, 2),
        lone as materialized (select unnest(app_ids) app_id from mech_concepts where concept_id in (select (jsonb_array_elements_text(score_cohort('{}')->'genre_only'))::bigint)),
        ins as (
            insert into training_games
            select today, a.app_id, gen.attr_key, tr.t, dev.n, prof.price, case when rel.d is not null then today - rel.d end,
                   coalesce(pos.n, 0), pos.best, pos.c, rate.country, rate.rating_count, st.d, st.n, lone.app_id is not null,
                   array_remove(array[case when gen.attr_key is null then 'genre' end, case when tr.t is null then 'traits' end, case when prof.developer is null then 'developer' end,
                                      case when rel.d is null then 'release' end, case when rate.app_id is null then 'rating' end], null)
            from apps a join st on st.store_id = a.store_id left join gen on gen.app_id = a.app_id left join tr on tr.app_id = a.app_id left join prof on prof.app_id = a.app_id
            left join dev on dev.store_id = a.store_id and dev.developer = prof.developer left join rel on rel.app_id = a.app_id left join pos on pos.app_id = a.app_id
            left join rate on rate.app_id = a.app_id left join lone on lone.app_id = a.app_id
            returning 1)
        select count(*) into seen from ins;
        insert into training_horizons (obs_date, horizon) select today, x from unnest(array[7, 14, 30, 60, 90]) x;
    end if;

    for h in select * from training_horizons where state = 'waiting' and matures_on <= today order by matures_on, horizon limit 5 loop
        with c0 as materialized (              -- the charts read on the first day
            select distinct on (s.chart_id) s.chart_id, c.store_id, c.country, s.snapshot_id from chart_snapshot_completeness s join charts c on c.chart_id = s.chart_id
            where c.is_ranking and s.is_complete and s.collected_at >= (h.obs_date - 1)::timestamp at time zone 'UTC' and s.collected_at < (h.obs_date + 1)::timestamp at time zone 'UTC'
            order by s.chart_id, s.collected_at desc),
        later as materialized (
            select distinct on (s.chart_id, (s.collected_at at time zone 'UTC')::date) s.chart_id, c0.store_id, c0.country, s.snapshot_id, (s.collected_at at time zone 'UTC')::date d
            from chart_snapshot_completeness s join c0 on c0.chart_id = s.chart_id
            where s.is_complete and s.collected_at >= (h.obs_date + 1)::timestamp at time zone 'UTC' and s.collected_at < (h.matures_on + 3)::timestamp at time zone 'UTC'
            order by s.chart_id, (s.collected_at at time zone 'UTC')::date, s.collected_at desc),
        good as materialized (select store_id, d from later group by 1, 2 having count(*) >= 0.8 * (select count(*) from c0 where c0.store_id = later.store_id)),
        fin as materialized (select store_id, min(d) d from good where d >= h.matures_on group by 1),
        cover as materialized (select store_id, count(*)::int n from good where d <= h.matures_on group by 1),
        pairs as materialized (select l.chart_id, l.country, l.snapshot_id z, c0.snapshot_id a from later l join fin on fin.store_id = l.store_id and fin.d = l.d join c0 on c0.chart_id = l.chart_id),
        p0 as materialized (select e.app_id, min(e.rank) best, count(distinct b.country) c from pairs b join chart_entries e on e.snapshot_id = b.a group by 1),
        p1 as materialized (select e.app_id, min(e.rank) best, count(distinct b.country) c from pairs b join chart_entries e on e.snapshot_id = b.z group by 1),
        hit as materialized (select distinct e.app_id from later l join chart_entries e on e.snapshot_id = l.snapshot_id where l.d <= h.matures_on and e.rank <= 25),
        r1 as materialized (select distinct on (m.app_id) m.app_id, m.rating_count from app_metrics m join training_games g on g.obs_date = h.obs_date and g.app_id = m.app_id and g.rating_country = m.country
            where m.rating_count is not null and m.collected_at >= h.matures_on::timestamp at time zone 'UTC' and m.collected_at < (h.matures_on + 3)::timestamp at time zone 'UTC'
            order by m.app_id, m.collected_at)
        insert into training_outcomes
        select h.obs_date, h.horizon, g.app_id, fin.d, coalesce(cover.n, 0),
               case when coalesce(g.best_rank, 999) <= 25 then null when hit.app_id is not null then true when coalesce(cover.n, 0) >= 0.7 * h.horizon then false end,
               case when fin.d is not null and p0.app_id is not null then p1.app_id is not null end,
               case when p0.best > 5 and p1.best is not null then p1.best <= p0.best - 5 end,
               case when p0.best is not null and p1.best is not null then p1.best >= p0.best + 10 end,
               case when g.rating_count > 0 and r1.rating_count is not null then r1.rating_count >= g.rating_count * power(1.02, h.horizon / 7.0) end,
               case when a.store_id = 'apple_app_store' and p0.c is not null and p1.c is not null then p1.c > p0.c end,
               array_remove(array[case when p0.app_id is not null and p1.app_id is null then 'left_charts' end, case when fin.d is null then 'no_complete_charts' end,
                   case when g.rating_count > 0 and r1.app_id is null then 'rating_not_read' end, case when coalesce(cover.n, 0) < 0.7 * h.horizon then 'too_few_days' end], null)
        from training_games g join apps a on a.app_id = g.app_id left join fin on fin.store_id = a.store_id left join cover on cover.store_id = a.store_id
        left join p0 on p0.app_id = g.app_id left join p1 on p1.app_id = g.app_id left join hit on hit.app_id = g.app_id left join r1 on r1.app_id = g.app_id
        where g.obs_date = h.obs_date and (fin.d is not null or h.matures_on + 2 < today);
        get diagnostics n = row_count;
        if n > 0 then
            if exists (select 1 from training_outcomes t where t.obs_date = h.obs_date and t.horizon = h.horizon and t.outcome_date is not null) then
                update training_horizons set state = 'labelled', labelled_at = now(), labelled_games = n where obs_date = h.obs_date and horizon = h.horizon;
                done := done + 1;
            else
                update training_horizons set state = 'unavailable', labelled_at = now(), labelled_games = 0 where obs_date = h.obs_date and horizon = h.horizon;
                closed := closed + 1;
            end if;
        end if;
    end loop;
    return jsonb_build_object('observed_games', seen, 'labelled_horizons', done, 'unavailable_horizons', closed, 'waiting', (select count(*) from training_horizons where state = 'waiting'));
end $$;

-- is there enough to train on? (nothing is trained in this phase)
create view training_readiness with (security_invoker = true) as
with l as (
    select o.horizon, x.label, o.obs_date, o.app_id, x.v from training_outcomes o cross join lateral (values ('entered_top25', entered_top25), ('kept_presence', kept_presence),
        ('improved_rank', improved_rank), ('declined', declined), ('ratings_grew', ratings_grew), ('more_countries', more_countries)) x(label, v) where x.v is not null),
s as (select horizon, label, count(distinct obs_date)::int weeks, count(distinct app_id)::int games, count(distinct app_id) filter (where v)::int yes, count(distinct app_id) filter (where not v)::int no
      from l group by 1, 2)
select h.horizon, t.label, t.description, coalesce(s.weeks, 0) as weeks, coalesce(s.games, 0) as games, coalesce(s.yes, 0) as yes, coalesce(s.no, 0) as no,
       n.w as need_weeks, t.min_games as need_games, t.min_each as need_each,
       (select min(matures_on) from training_horizons x where x.horizon = h.horizon and x.state = 'waiting') as next_label_day,
       coalesce(s.weeks >= n.w and s.games >= t.min_games and least(s.yes, s.no) >= t.min_each, false) as ready
from (select unnest(array[7, 14, 30, 60, 90]) horizon) h cross join training_labels t
-- validation and test hold a fifth of the weeks each, and each needs weeks left after the gap of one horizon
cross join lateral (select greatest(t.min_weeks, 5 * ceil(h.horizon / 7.0)::int + 15) w) n left join s on s.horizon = h.horizon and s.label = t.label;

-- outcomes of opportunities, from their own frozen snapshots (same formula, weights and trait labels only)
create view opportunity_outcomes with (security_invoker = true) as
select a.opp_key, a.calc_date as obs_date, x.horizon, z.calc_date as outcome_date,
       case when a.demand is not null and z.demand is not null and a.demand >= 50 then z.demand >= 50 end as demand_sustained,
       case when a.classification_version = z.classification_version and a.b_adoption is not null and z.b_adoption is not null then z.b_adoption[8] > a.b_adoption[3] end as adoption_grew,
       a.classification_version is distinct from z.classification_version as traits_relabelled
from opportunity_snapshots a cross join (select unnest(array[7, 14, 30, 60, 90]) horizon) x
join lateral (select * from opportunity_snapshots s where s.opp_key = a.opp_key and s.algorithm_version = a.algorithm_version and s.config_version = a.config_version
              and s.calc_date between a.calc_date + x.horizon and a.calc_date + x.horizon + 2 order by s.calc_date limit 1) z on true;

-- ---------------------------------------------------------------------------
-- 5. Reviews: nothing can be stored from a source that is not approved here
-- ---------------------------------------------------------------------------
create table review_sources (
    source_id text primary key, name text not null, store_id text,
    third_party boolean not null,              -- does it cover games we do not own?
    status text not null default 'not_approved' check (status in ('not_approved', 'approved', 'rejected')),
    retention_days int check (retention_days > 0),   -- text is deleted after this many days; null = no limit set by the source
    terms_url text, note text not null, decided_on date
);
insert into review_sources (source_id, name, store_id, third_party, status, terms_url, note) values
    ('apple_reviews_rss', 'App Store customer review feed', 'apple_app_store', true, 'not_approved', 'https://www.apple.com/legal/internet-services/itunes/', 'Reachable, undocumented today. Apple''s media terms forbid automated copying and analysis. Needs written permission or an owner decision.'),
    ('app_store_connect', 'App Store Connect API', 'apple_app_store', false, 'not_approved', 'https://developer.apple.com/documentation/appstoreconnectapi/customer-reviews', 'Official, own games only.'),
    ('google_play_reviews', 'Google Play Reply to Reviews API', 'google_play', false, 'not_approved', 'https://developers.google.com/android-publisher/reply-to-reviews', 'Official, own games only, last week only.'),
    ('manual_notes', 'Notes written by you while reading reviews', null, true, 'not_approved', null, 'Your own summaries, no copied review text. Free. Enable when wanted.');
create function review_source_guard() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
    if not exists (select 1 from review_sources s where s.source_id = new.source_id and s.status = 'approved') then
        raise exception 'review source % is not approved', new.source_id using errcode = '42501';
    end if;
    return new;
end $$;
create trigger review_source_guard before insert on app_reviews for each row execute function review_source_guard();
comment on table app_reviews is 'Text, stars, language, storefront and date only. Reviewer names, ids and profile links are never stored.';
create table review_labels (                   -- result of a later aspect-based analysis, one row per review and gameplay aspect
    review_id bigint not null references app_reviews (review_id) on delete cascade,
    aspect_key text not null references review_aspects (aspect_key),
    sentiment smallint not null check (sentiment in (-1, 0, 1)),
    requested_feature text, complaint_category text, method text not null, created_at timestamptz not null default now(),
    primary key (review_id, aspect_key, method)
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
    insert into review_labels (review_id, aspect_key, sentiment, requested_feature, complaint_category, method)
    select v.review_id, l->>'aspect_key', (l->>'sentiment')::smallint, l->>'requested_feature', l->>'complaint_category', l->>'method'
    from jsonb_array_elements(coalesce(payload->'reviews', '[]')) r cross join lateral jsonb_array_elements(coalesce(r->'labels', '[]')) l
    join app_reviews v on v.source_id = r->>'source_id' and v.external_id = r->>'external_id' on conflict do nothing;
    delete from app_reviews v using review_sources s where s.source_id = v.source_id and v.collected_at < now() - make_interval(days => s.retention_days);
    return n;
end $$;

-- ---------------------------------------------------------------------------
-- 6. Access: signed-in dashboard users read, only the job writes
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
    foreach t in array array['bayes_configs', 'opportunity_bayes', 'opportunity_ids', 'opportunity_days', 'training_fields', 'training_labels', 'training_games', 'training_horizons',
                             'training_outcomes', 'review_sources', 'review_labels'] loop
        execute format('alter table %I enable row level security', t);
        execute format('create policy dashboard_read on %I for select to authenticated using ((select is_dashboard_user()))', t);
        execute format('revoke all on %I from public, anon, authenticated', t);
        execute format('grant select on %I to authenticated', t);
        if exists (select 1 from pg_roles where rolname = 'service_role') then execute format('grant select on %I to service_role', t); end if;
    end loop;
end $$;
revoke all on opportunity_bayes_latest, opportunity_snapshots, training_readiness, opportunity_outcomes from public, anon, authenticated;
grant select on opportunity_bayes_latest, opportunity_snapshots, training_readiness, opportunity_outcomes to authenticated;
-- pure helper of the view opportunity_snapshots, which runs with the caller's rights
revoke all on function snapshot_guard(), bayes_context(jsonb), bayes_integrity(jsonb), bayes_pack(jsonb), bayes_unpack(smallint[], int), training_step(jsonb), review_source_guard(), score_store(jsonb), ingest_reviews(jsonb)
    from public, anon, authenticated;
grant execute on function bayes_unpack(smallint[], int) to authenticated;
do $$
begin
    if exists (select 1 from pg_roles where rolname = 'service_role') then
        grant execute on function bayes_context(jsonb), bayes_integrity(jsonb), training_step(jsonb), score_store(jsonb), ingest_reviews(jsonb), bayes_unpack(smallint[], int) to service_role;
        grant select on opportunity_bayes_latest, opportunity_snapshots, training_readiness, opportunity_outcomes to service_role;
    end if;
end $$;

commit;
