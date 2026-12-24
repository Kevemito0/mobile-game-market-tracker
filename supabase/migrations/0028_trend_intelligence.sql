-- Trend intelligence (Phase 3C.6, docs/TRENDS.md). All statistics run in the daily job; pages read finished rows.

-- ---------------------------------------------------------------------------
-- 1. Settings, and the compact daily chart archive the job reads
-- ---------------------------------------------------------------------------
create table trend_configs (             -- append-only versions, like score_configs
    version int generated always as identity primary key,
    created_at timestamptz not null default now(),
    note text not null,
    params jsonb not null
);
insert into trend_configs (note, params) values ('Initial settings (Phase 3C.6)', '{
  "window_days": 180, "panel_share": 0.8, "min_coverage": 0.7, "min_games": 5, "min_developers": 3, "min_positions": 2, "coverage_jump": 0.05,
  "spans": [3, 7, 14, 30], "trend_window": 28, "windows": [7, 14, 30, 60, 90], "fdr": 0.1, "min_change": 0.1, "crossover_days": 3,
  "gates": {"descriptive": 1, "movement": 7, "direction": 14, "cusum": 28, "persistence": 14, "acceleration": 28, "lifecycle": 28, "change_points": 28,
            "saturation": 42, "resurgence": 60, "lead_lag": 60, "forecast": 60, "adoption_curve": 90, "seasonality": 180},
  "stage_confirm_days": 3, "stage_small": 0.35, "stage_large": 0.65, "single_share": 0.5, "broad_keep": 0.7, "broad_developers": 3,
  "breakout_new_days": 60, "breakout_min_days": 7, "breakout_confirm_days": 14, "breakout_percentile": 0.95, "breakout_persistence": 0.7, "breakout_peers": 10,
  "forecast_horizons": [7, 14, 30], "alert_cooldown_days": 14, "alert_daily_cap": 20, "keep_runs": 2}');

-- One row per chart and day: the games in chart order. About 0.3 kB a row against 15 kB in chart_entries, so the
-- job can read months of history without touching the collected tables.
create table trend_chart_days (
    day          date not null,
    chart_id     text not null references charts (chart_id),
    snapshot_id  bigint not null,
    collected_at timestamptz not null,
    app_ids      int[] not null,
    ranks        smallint[],             -- only when the positions are not simply 1, 2, 3, ...
    primary key (day, chart_id)
);

create function trend_ingest(payload jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare since date := coalesce((select max(day) - 2 from trend_chart_days), '2000-01-01'); n int;
begin
    with ok as materialized (              -- the last complete reading of a ranking chart on each day; failed readings leave no row
        select distinct on (s.chart_id, (s.collected_at at time zone 'UTC')::date) s.chart_id, (s.collected_at at time zone 'UTC')::date d, s.snapshot_id, s.collected_at
        from chart_snapshot_completeness s join charts c on c.chart_id = s.chart_id
        where c.is_ranking and s.is_complete and s.collected_at >= since::timestamp at time zone 'UTC'
        order by s.chart_id, (s.collected_at at time zone 'UTC')::date, s.collected_at desc
    ),
    fresh as (select ok.* from ok where not exists (select 1 from trend_chart_days t where t.day = ok.d and t.chart_id = ok.chart_id and t.snapshot_id = ok.snapshot_id)),
    rows as (
        select f.d, f.chart_id, f.snapshot_id, f.collected_at, array_agg(e.app_id::int order by e.rank) a, array_agg(e.rank::smallint order by e.rank) r
        from fresh f join chart_entries e on e.snapshot_id = f.snapshot_id group by 1, 2, 3, 4
    )
    insert into trend_chart_days as t (day, chart_id, snapshot_id, collected_at, app_ids, ranks)
    select d, chart_id, snapshot_id, collected_at, a, case when r[cardinality(r)] <> cardinality(r) then r end from rows
    on conflict (day, chart_id) do update set snapshot_id = excluded.snapshot_id, collected_at = excluded.collected_at, app_ids = excluded.app_ids, ranks = excluded.ranks;
    get diagnostics n = row_count;
    return jsonb_build_object('chart_days_added', n, 'days', (select count(distinct day) from trend_chart_days));
end $$;

create function trend_panel(payload jsonb) returns table (day date, chart_id text, store_id text, country text, chart_type text, app_ids int[], ranks smallint[])
language sql stable security definer set search_path = public, pg_temp as $$
    select t.day, t.chart_id, c.store_id, c.country, c.chart_type, t.app_ids, t.ranks
    from trend_chart_days t join charts c on c.chart_id = t.chart_id
    where t.day > coalesce((payload->>'since')::date, '2000-01-01')
      and (t.day, t.chart_id) > (coalesce((payload->>'after_day')::date, '2000-01-01'), coalesce(payload->>'after_chart', ''))
    order by t.day, t.chart_id limit least(coalesce((payload->>'limit')::int, 400), 400);
$$;

-- ---------------------------------------------------------------------------
-- 2. Results
-- ---------------------------------------------------------------------------
create table trend_runs (
    run_id         bigint generated always as identity primary key,
    created_at     timestamptz not null default now(),
    published_at   timestamptz,
    algorithm      text not null,
    config_version int not null references trend_configs (version),
    day            date not null,            -- last collected day used
    scopes         jsonb not null,           -- per scope: days, complete days, charts, coverage, flags
    maturity       jsonb not null,           -- per method: state, what it needs, what it has, earliest date
    forecasts      jsonb not null default '[]',
    stats          jsonb,
    integrity      jsonb
);
create table trend_segments (
    run_id bigint not null references trend_runs (run_id) on delete cascade,
    seg_key text not null, scope text not null, seg_type text not null check (seg_type in ('genre', 'subgenre', 'mechanic', 'setting', 'core_loop', 'hybrid', 'developer')),
    items text[] not null, name text not null,
    games int not null, developers int not null, countries int not null, days int not null,
    share real not null check (share between 0 and 1), strength real not null check (strength between 0 and 1),
    stage text not null default 'insufficient_data' check (stage in ('insufficient_data', 'inconclusive', 'experimental', 'emerging', 'accelerating', 'growing', 'established', 'saturating', 'declining', 'resurging')),
    stage_since date, trend text not null default 'unknown' check (trend in ('unknown', 'unclear', 'up', 'down')),
    growth real, growth_lo real, growth_hi real,     -- change per week of the share, 0.1 = +10 %
    change_pp real, velocity real, acceleration real, driver text, quality text not null default 'none' check (quality in ('none', 'low', 'medium', 'high')),
    warnings text[] not null default '{}', top_games bigint[] not null default '{}',
    detail jsonb not null default '{}', series jsonb not null default '{}',
    primary key (run_id, seg_key)
);
create index trend_segments_scope on trend_segments (run_id, scope, seg_type);
create table trend_games (
    run_id bigint not null references trend_runs (run_id) on delete cascade,
    scope text not null, app_id bigint not null references apps (app_id) on delete cascade,
    status text not null check (status in ('watching', 'candidate', 'breakout')), kind text not null, position int not null,
    detail jsonb not null, primary key (run_id, scope, app_id)
);

-- What the job believed on each day, never changed later: the only honest basis for later comparisons.
create table trend_ids (seg_id int generated always as identity primary key, seg_key text not null unique);
create table trend_days (
    day date not null, seg_id int not null references trend_ids (seg_id),
    share real not null, strength real not null,
    games smallint not null, developers smallint not null, top10 smallint not null, top25 smallint not null, top50 smallint not null, top100 smallint not null,
    entrants smallint, returns smallint, exits smallint, new_releases smallint not null, stage smallint not null, similarity real,
    primary key (day, seg_id)
);
create table trend_state (                  -- confirmation of a stage over several days
    seg_key text primary key, stage text not null, stage_since date not null, candidate text, candidate_days int not null default 0, last_day date not null
);
create table trend_events (                 -- changes in how we collect, never market changes
    event_id bigint generated always as identity primary key, day date not null, kind text not null, scope text not null, detail text not null, blocks boolean not null,
    unique (day, kind, scope)
);
create table trend_forecasts (
    made_on date not null, horizon smallint not null, seg_id int not null references trend_ids (seg_id), target_day date not null,
    model text not null, value real not null, low real not null, high real not null, last_value real not null, actual real, scored_at timestamptz,
    primary key (made_on, horizon, seg_id), check (target_day = made_on + horizon), check (low <= value and value <= high)
);
create index trend_forecasts_due on trend_forecasts (target_day) where actual is null;

create function trend_days_guard() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
    if tg_op <> 'INSERT' then raise exception 'daily trend records cannot be changed' using errcode = '23514'; end if;
    if new.day > (now() at time zone 'UTC')::date or new.day < (now() at time zone 'UTC')::date - 1 then
        raise exception 'a daily trend record can only be written on its own day' using errcode = '23514';
    end if;
    return new;
end $$;
create trigger trend_days_guard before insert or update or delete on trend_days for each row execute function trend_days_guard();
create function trend_forecast_guard() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
    if tg_op = 'DELETE' then raise exception 'forecasts cannot be deleted' using errcode = '23514'; end if;
    if tg_op = 'INSERT' and (new.actual is not null or new.target_day <= (now() at time zone 'UTC')::date) then
        raise exception 'a forecast is stored before its day' using errcode = '23514';
    end if;
    if tg_op = 'UPDATE' and ((new.made_on, new.horizon, new.seg_id, new.target_day, new.model, new.value, new.low, new.high, new.last_value)
            is distinct from (old.made_on, old.horizon, old.seg_id, old.target_day, old.model, old.value, old.low, old.high, old.last_value) or old.actual is not null) then
        raise exception 'a stored forecast cannot be changed' using errcode = '23514';
    end if;
    return new;
end $$;
create trigger trend_forecast_guard before insert or update or delete on trend_forecasts for each row execute function trend_forecast_guard();

create table trend_alerts (
    alert_id bigint generated always as identity primary key, created_at timestamptz not null default now(), day date not null,
    kind text not null check (kind in ('emerging', 'accelerating', 'breakout', 'saturation', 'reversal', 'regional', 'evidence', 'metric_available')),
    subject text not null, scope text not null, title text not null, method text not null, evidence jsonb not null,
    confidence text not null check (confidence in ('low', 'medium', 'high')), app_ids bigint[] not null default '{}', opp_keys text[] not null default '{}'
);
create index trend_alerts_subject on trend_alerts (kind, subject, day desc);
create table trend_alert_state (            -- each user's own read and dismissed marks
    user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
    alert_id bigint not null references trend_alerts (alert_id) on delete cascade,
    read_at timestamptz not null default now(), dismissed boolean not null default false,
    primary key (user_id, alert_id)
);

create view trend_runs_valid with (security_invoker = true) as select * from trend_runs where published_at is not null order by run_id desc limit 1;
create view trend_segments_latest with (security_invoker = true) as select * from trend_segments where run_id = (select run_id from trend_runs_valid);
create view trend_games_latest with (security_invoker = true) as select * from trend_games where run_id = (select run_id from trend_runs_valid);

-- ---------------------------------------------------------------------------
-- 3. Job functions
-- ---------------------------------------------------------------------------
create function trend_context(payload jsonb) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
    select jsonb_build_object(
        'today', (now() at time zone 'UTC')::date,
        'config', (select to_jsonb(c) from trend_configs c order by version desc limit 1),
        'state', (select coalesce(jsonb_object_agg(seg_key, to_jsonb(s) - 'seg_key'), '{}') from trend_state s),
        'maturity', (select maturity from trend_runs_valid),
        'last_day', (select day from trend_runs_valid),
        -- how we collect: starts of charts, changes of the classifier and the trait list, genre lists
        'charts', (select coalesce(jsonb_object_agg(chart_id, d), '{}') from (select chart_id, min(day) d from trend_chart_days group by 1) x),
        'classifiers', (select coalesce(jsonb_agg(jsonb_build_object('day', d, 'version', v) order by d), '[]') from (
            select model_version v, min((started_at at time zone 'UTC')::date) d from intel_runs where status = 'success' group by 1) x),
        'genre_lists', (select coalesce(jsonb_agg(jsonb_build_object('day', d, 'n', n) order by d), '[]') from (
            select (collected_at at time zone 'UTC')::date d, count(*) n from genre_list_snapshots group by 1) x),
        'updated', (select coalesce(jsonb_object_agg(app_id, d), '{}') from (select app_id, max(last_updated)::date d from cache_app_profile where last_updated > now() - interval '60 days' group by 1) x),
        'similarity', (select coalesce(jsonb_object_agg(i.seg_key, h), '{}') from (select seg_id, jsonb_agg(jsonb_build_array(day, similarity) order by day) h from trend_days where similarity is not null group by 1) x join trend_ids i using (seg_id)),
        'changes', (select coalesce(jsonb_object_agg(seg_key, detail->'changes'), '{}') from trend_segments_latest where jsonb_array_length(coalesce(detail->'changes', '[]')) > 0),
        'improved', (select coalesce(jsonb_agg(jsonb_build_object('opp_key', x.opp_key, 'name', o.name, 'from', x.a, 'to', x.c)), '[]') from (
            -- status higher on both of the last two days than on the day before them, same scoring version
            select d.opp_id, i.opp_key, max(d.status) filter (where k = 3) a, min(d.status) filter (where k < 3) c
            from (select run_id, algorithm_version, dense_rank() over (order by calc_date desc) k, row_number() over (partition by calc_date order by run_id desc) j from score_runs where published_at is not null) r
            join opportunity_days d on d.run_id = r.run_id join opportunity_ids i on i.opp_id = d.opp_id
            where r.k <= 3 and r.j = 1 and d.is_primary group by 1, 2 having count(*) = 3 and count(distinct r.algorithm_version) = 1) x
            join opportunities_latest o on o.opp_key = x.opp_key where o.scope = 'all' and x.c > x.a));
$$;

-- what the opportunity scores take from the last trend run: the settings of the momentum test and the notes per idea
create function trend_links(payload jsonb) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
    select jsonb_build_object(
        'config', (select to_jsonb(c) from trend_configs c order by version desc limit 1),
        'run', (select jsonb_build_object('run_id', run_id, 'day', day, 'days', scopes#>'{all,complete_days}') from trend_runs_valid),
        'segments', (select coalesce(jsonb_object_agg(seg_key, jsonb_build_object('stage', stage, 'trend', trend, 'quality', quality, 'warnings', to_jsonb(warnings),
                        'markets', case when days >= 14 then detail->'markets' end)), '{}') from trend_segments_latest where scope = 'all' and seg_type <> 'developer'));
$$;

create function trend_integrity(payload jsonb) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
    with r as (select * from trend_runs where run_id = (payload->>'run_id')::bigint),
    s as (select t.* from trend_segments t join r using (run_id)),
    g as (select c.params->'gates' j from r join trend_configs c on c.version = r.config_version)
    select jsonb_build_object(
        'segments', (select count(*) from s),
        'store_without_ranking', (select count(*) from s where scope like '%google_play%') + (select count(*) from trend_games join r using (run_id) where scope like '%google_play%'),
        'direction_without_history', (select count(*) from s, g where trend <> 'unknown' and days < (j->>'direction')::int),
        'stage_without_history', (select count(*) from s, g where stage not in ('insufficient_data', 'inconclusive') and days < (j->>'lifecycle')::int),
        'stage_despite_collection_change', (select count(*) from s where 'collection_change' = any (warnings) and stage not in ('insufficient_data', 'inconclusive')),
        'growth_without_direction_test', (select count(*) from s where growth is not null and trend = 'unknown'),
        'more_developers_than_games', (select count(*) from s where developers > games),
        'claimed_breakout_without_history', (select count(*) from trend_games t join r using (run_id), g where t.status <> 'watching' and coalesce((t.detail->>'days')::int, 0) < 7),
        'forecast_before_gate', (select count(*) from trend_forecasts f, r, g where f.made_on = r.day and (select max((x.value->>'complete_days')::int) from jsonb_each(r.scopes) x) < (j->>'forecast')::int),
        'day_after_run', (select count(*) from r where day > (created_at at time zone 'UTC')::date));
$$;

create function trend_store(payload jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare rid bigint := (payload->>'run_id')::bigint; r trend_runs; chk jsonb; n int := 0; a int := 0; f int := 0; cfg jsonb; today date := (now() at time zone 'UTC')::date;
begin
    if rid is null then
        insert into trend_runs (algorithm, config_version, day, scopes, maturity, forecasts)
        values (payload->>'algorithm', (payload->>'config_version')::int, (payload->>'day')::date, payload->'scopes', payload->'maturity', coalesce(payload->'forecasts', '[]')) returning run_id into rid;
        return jsonb_build_object('run_id', rid);
    end if;
    select * into r from trend_runs where run_id = rid and published_at is null;
    if not found then raise exception 'run % is unknown or already published', rid; end if;
    if payload ? 'rows' then
        insert into trend_segments select rid, x.seg_key, x.scope, x.seg_type, x.items, x.name, x.games, x.developers, x.countries, x.days, x.share, x.strength, x.stage, x.stage_since, x.trend,
               x.growth, x.growth_lo, x.growth_hi, x.change_pp, x.velocity, x.acceleration, x.driver, x.quality, x.warnings, x.top_games, x.detail, x.series
        from jsonb_populate_recordset(null::trend_segments, payload->'rows') x;
    end if;
    if payload ? 'games' then
        insert into trend_games select rid, x.scope, x.app_id, x.status, x.kind, x.position, x.detail from jsonb_populate_recordset(null::trend_games, payload->'games') x;
    end if;
    if not payload ? 'finish' then return jsonb_build_object('run_id', rid); end if;

    -- everything below becomes visible together
    chk := trend_integrity(jsonb_build_object('run_id', rid));
    update trend_runs set integrity = chk, stats = payload->'stats' where run_id = rid;
    if exists (select 1 from jsonb_each_text(chk) where key <> 'segments' and value::int > 0) then return jsonb_build_object('run_id', rid, 'published', false, 'integrity', chk); end if;
    select params into cfg from trend_configs where version = r.config_version;
    insert into trend_events (day, kind, scope, detail, blocks)
        select x.day, x.kind, x.scope, x.detail, x.blocks from jsonb_populate_recordset(null::trend_events, coalesce(payload->'events', '[]')) x on conflict (day, kind, scope) do nothing;
    if r.day >= today - 1 then                   -- a run on old charts is not a new day
        insert into trend_ids (seg_key) select x->>'seg_key' from jsonb_array_elements(coalesce(payload->'days', '[]')) x on conflict do nothing;
        insert into trend_days select r.day, i.seg_id, d.share, d.strength, d.games, d.developers, d.top10, d.top25, d.top50, d.top100, d.entrants, d.returns, d.exits, d.new_releases, d.stage, d.similarity
        from jsonb_array_elements(coalesce(payload->'days', '[]')) x cross join lateral jsonb_populate_record(null::trend_days, x) d join trend_ids i on i.seg_key = x->>'seg_key'
        on conflict (day, seg_id) do nothing;
        get diagnostics n = row_count;
        insert into trend_forecasts (made_on, horizon, seg_id, target_day, model, value, low, high, last_value)
        select r.day, x.horizon, i.seg_id, r.day + x.horizon, x.model, x.value, x.low, x.high, x.last_value
        from jsonb_array_elements(coalesce(payload->'new_forecasts', '[]')) j cross join lateral jsonb_populate_record(null::trend_forecasts, j) x join trend_ids i on i.seg_key = j->>'seg_key'
        on conflict do nothing;
        get diagnostics f = row_count;
        update trend_forecasts t set actual = d.share, scored_at = now() from trend_days d where t.actual is null and t.target_day = r.day and d.day = r.day and d.seg_id = t.seg_id;
        insert into trend_state as s select x.* from jsonb_populate_recordset(null::trend_state, coalesce(payload->'state', '[]')) x
        on conflict (seg_key) do update set stage = excluded.stage, stage_since = excluded.stage_since, candidate = excluded.candidate, candidate_days = excluded.candidate_days, last_day = excluded.last_day
        where s.last_day < excluded.last_day;
        insert into trend_alerts (day, kind, subject, scope, title, method, evidence, confidence, app_ids, opp_keys)
        select r.day, x.kind, x.subject, x.scope, x.title, x.method, x.evidence, x.confidence, coalesce(x.app_ids, '{}'), coalesce(x.opp_keys, '{}')
        from jsonb_populate_recordset(null::trend_alerts, coalesce(payload->'alerts', '[]')) x
        where not exists (select 1 from trend_alerts o where o.kind = x.kind and o.subject = x.subject and o.day > r.day - (cfg->>'alert_cooldown_days')::int)
        order by array_position(array['high', 'medium', 'low'], x.confidence), x.kind, x.subject
        limit greatest(0, (cfg->>'alert_daily_cap')::int - (select count(*) from trend_alerts o where o.day = r.day));
        get diagnostics a = row_count;
    end if;
    update trend_runs set published_at = now() where run_id = rid;
    delete from trend_runs where run_id < rid and run_id not in (select run_id from trend_runs where published_at is not null order by run_id desc limit (cfg->>'keep_runs')::int);
    return jsonb_build_object('run_id', rid, 'published', true, 'integrity', chk, 'day_records', n, 'alerts', a, 'forecasts', f);
end $$;

-- forecasts whose day has come, against the "nothing changes" forecast made on the same day
create view trend_forecast_errors with (security_invoker = true) as
select horizon, model, count(*)::int n, avg(abs(actual - value))::real mae, sqrt(avg((actual - value) ^ 2))::real rmse, avg(abs(actual - last_value))::real baseline_mae,
       avg((actual between low and high)::int)::real inside, min(target_day) first_day, max(target_day) last_day
from trend_forecasts where actual is not null group by 1, 2;

-- ---------------------------------------------------------------------------
-- 4. The new step in the freshness report; scores must name the trend evidence they used
-- ---------------------------------------------------------------------------
do $$
declare src text := pg_get_functiondef('pipeline_health(jsonb)'::regprocedure); line text := 'union all select ''opportunity scores'', max(published_at)';
begin
    if position(line in src) = 0 then raise exception 'pipeline_health has another form than expected'; end if;
    execute replace(src, line, 'union all select ''trends'', max(published_at), ''chart data until '' || max(day), coalesce(max(published_at) > now() - (select m from lim), false) from trend_runs
        ' || line);
end $$;

-- ---------------------------------------------------------------------------
-- 5. Access
-- ---------------------------------------------------------------------------
do $$
declare t text; svc boolean := exists (select 1 from pg_roles where rolname = 'service_role');
begin
    foreach t in array array['trend_configs', 'trend_chart_days', 'trend_runs', 'trend_segments', 'trend_games', 'trend_ids', 'trend_days', 'trend_state', 'trend_events', 'trend_forecasts', 'trend_alerts'] loop
        execute format('alter table %I enable row level security', t);
        execute format('create policy dashboard_read on %I for select to authenticated using ((select is_dashboard_user()))', t);
        execute format('revoke all on %I from public, anon, authenticated', t);
        execute format('grant select on %I to authenticated', t);
        if svc then execute format('grant select on %I to service_role', t); end if;
    end loop;
    foreach t in array array['trend_runs_valid', 'trend_segments_latest', 'trend_games_latest', 'trend_forecast_errors'] loop
        execute format('revoke all on %I from public, anon, authenticated', t);
        execute format('grant select on %I to authenticated', t);
        if svc then execute format('grant select on %I to service_role', t); end if;
    end loop;
    alter table trend_alert_state enable row level security;
    create policy own_rows on trend_alert_state for all to authenticated using (user_id = (select auth.uid()) and (select is_dashboard_user()))
        with check (user_id = (select auth.uid()) and (select is_dashboard_user()));
    revoke all on trend_alert_state from public, anon, authenticated;
    grant select, insert, update, delete on trend_alert_state to authenticated;
    revoke all on function trend_ingest(jsonb), trend_panel(jsonb), trend_context(jsonb), trend_links(jsonb), trend_integrity(jsonb), trend_store(jsonb), trend_days_guard(), trend_forecast_guard() from public, anon, authenticated;
    if svc then grant execute on function trend_ingest(jsonb), trend_panel(jsonb), trend_context(jsonb), trend_links(jsonb), trend_integrity(jsonb), trend_store(jsonb) to service_role; end if;
end $$;
