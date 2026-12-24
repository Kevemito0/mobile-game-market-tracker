-- 0035: Phase 3C.9A. Private workspace and preferences, the search index and the daily briefing (docs/UX.md)
-- Pages read ready-made results; nothing heavy runs when a page opens.
begin;

-- ---------------------------------------------------------------------------
-- 1. Ready-made results for pages: one row per view, replaced each day
-- ---------------------------------------------------------------------------
create table view_data (
    view_key    text primary key check (view_key ~ '^[a-z_]{2,40}$'),
    computed_at timestamptz not null default now(),
    version     text,
    data        jsonb not null
);
comment on table view_data is 'Results computed once a day for one page each (search index, map, network, heatmaps). Can always be computed again from the other tables.';

-- One briefing per day, kept. A later run on the same day replaces it; an older day is never written again.
create table market_briefings (
    day          date primary key,
    previous_day date,
    computed_at  timestamptz not null default now(),
    method       text not null,
    data         jsonb not null
);

create function briefing_store(payload jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare d date := (payload->>'day')::date; last date := (select max(day) from market_briefings);
begin
    if d < last then return jsonb_build_object('stored', false, 'reason', 'an older day is never written again'); end if;
    insert into market_briefings (day, previous_day, method, data) values (d, (payload->>'previous_day')::date, payload->>'method', payload->'data')
    on conflict (day) do update set previous_day = excluded.previous_day, computed_at = now(), method = excluded.method, data = excluded.data;
    return jsonb_build_object('stored', true, 'day', d);
end $$;

/** Everything the briefing is written from. Only complete lists; the two newest days of every ranking. */
create function briefing_context(payload jsonb) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
    with d as (select chart_id, day, collected_at, app_ids, ranks, row_number() over (partition by chart_id order by day desc) p from trend_chart_days),
    used as (select distinct x app_id from d, unnest(app_ids) x where p <= 2),
    opp as (select o.opp_key, o.name, o.position, o.status, o.confidence, o.coverage, o.n_games, o.provisional, o.demand_low, o.demand_high, o.opp_type from opportunities_latest o where o.scope = 'all' and o.is_primary and o.position is not null),
    prev as (select run_id from score_runs_valid where calc_date < (select max(calc_date) from score_runs_valid) order by run_id desc limit 1)
    select jsonb_build_object(
        'charts', (select jsonb_agg(jsonb_build_object('chart_id', c.chart_id, 'store', c.store_id, 'country', c.country, 'type', c.chart_type, 'days',
                       (select jsonb_agg(jsonb_build_object('day', d.day, 'collected_at', d.collected_at, 'apps', d.app_ids, 'ranks', d.ranks) order by d.day desc) from d where d.chart_id = c.chart_id and p <= 2)))
                   from charts c where c.active and c.is_ranking),
        'apps', (select jsonb_object_agg(u.app_id, jsonb_build_array(coalesce(n.en_name, n.canonical_name, n.original_name, 'App ' || u.app_id), g.normalized_genre, r.release_date))
                 from used u left join cache_app_names n using (app_id) left join cache_genre_main g using (app_id) left join cache_store_release r using (app_id)),
        'new_games', (select jsonb_agg(jsonb_build_object('app_id', a.app_id, 'first_seen', a.first_seen_at, 'cohort', c.cohort) order by a.app_id) from apps a left join app_first_cohort c using (app_id)
                      where a.first_seen_at >= (select max(started_at) from collection_runs where status in ('success', 'partial') and trigger <> 'manual') - interval '5 minutes'),
        'releases', (select count(*) from cache_store_release where release_date between (now() at time zone 'UTC')::date - 7 and (now() at time zone 'UTC')::date),
        'opportunities', (select jsonb_agg(to_jsonb(o) || jsonb_build_object('before', (select jsonb_build_object('coverage', p.coverage / 10.0, 'games', p.n_games, 'evidence_games', p.evidence_games)
                              from opportunity_ids i join opportunity_days p on p.opp_id = i.opp_id and p.run_id = (select run_id from prev) where i.opp_key = o.opp_key)) order by o.position) from opp o where o.position <= 200),
        'findings', (select jsonb_agg(jsonb_build_object('title', f.title, 'text', f.explanation, 'type', f.gap_type, 'items', f.items, 'genre', f.genre, 'n', f.n, 'confidence', f.confidence, 'scope', f.scope,
                              'verdict', f.diagnostics->>'verdict') order by f.sort_key desc nulls last) from (select * from gap_findings_latest where is_primary and mode = 'supported' order by sort_key desc nulls last limit 60) f),
        'quality', (select jsonb_agg(jsonb_build_object('label', c.label, 'subject', f.subject, 'detail', f.detail, 'level', c.level) order by f.opened_at desc) from quality_findings f join quality_checks c using (check_key) where f.closed_at is null),
        'maturity', (select maturity from trend_runs_valid limit 1), 'trend_day', (select day from trend_runs_valid limit 1),
        'trends', (select jsonb_agg(jsonb_build_object('name', s.name, 'type', s.seg_type, 'stage', s.stage, 'share', s.share, 'change', s.change_pp)) from trend_segments s
                   where s.run_id = (select run_id from trend_runs_valid limit 1) and s.scope = 'all' and s.stage not in ('insufficient_data', 'inconclusive')),
        'totals', (select report->'totals' from health_report), 'storage', (select report->'storage' from health_report),
        'lists', (select jsonb_build_object('active', count(*), 'fresh', count(*) filter (where not is_stale), 'last', max(last_complete_at)) from chart_freshness where active),
        'taxonomy_day', (select max(first_used) from taxonomy_versions));
$$;

-- The freshness page and its checks also watch the briefing.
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
        union all select 'trends', max(published_at), 'chart data until ' || max(day), coalesce(max(published_at) > now() - (select m from lim), false) from trend_runs
        union all select 'opportunity scores', max(published_at), null, coalesce(max(published_at) > now() - (select m from lim), false) from score_runs
        union all select 'daily briefing', max(computed_at), 'for ' || max(day), coalesce(max(computed_at) > now() - (select m from lim), false) from market_briefings
    )
    select jsonb_build_object('checked_at', now(), 'ok', (select bool_and(coalesce(ok, false)) from steps),
        'steps', (select jsonb_agg(jsonb_build_object('step', step, 'last_at', last_at, 'detail', detail, 'ok', coalesce(ok, false)) order by step) from steps));
$$;

-- ---------------------------------------------------------------------------
-- 2. Search index: read once per visit, searched in the browser
-- ---------------------------------------------------------------------------
create function search_refresh(payload jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare d jsonb;
begin
    -- game: [app_id, name, other names, developer, genre, stores]; one row per game, not per store listing
    select jsonb_build_object(
        'games', (select coalesce(jsonb_agg(jsonb_build_array(z.concept_id, z.name, nullif(z.others, ''), z.developer, z.genre, z.stores) order by z.concept_id), '[]') from (
            select m.concept_id, coalesce(n.en_name, n.canonical_name, n.original_name, 'App ' || m.concept_id) name, m.developer, t.label genre, m.stores,
                   (select string_agg(distinct x.v, ' | ') from (
                        select unnest(array[k.canonical_name, k.original_name, k.en_name]) v from cache_app_names k where k.app_id = any (m.app_ids)
                        union select l.name from app_localized_names l where l.app_id = any (m.app_ids)) x where x.v is not null and x.v <> coalesce(n.en_name, n.canonical_name, n.original_name)) others
            from mech_concepts m left join cache_app_names n on n.app_id = m.concept_id left join intel_taxonomy t on t.attr_key = m.main_genre) z),
        'companies', (select coalesce(jsonb_agg(jsonb_build_array(company_id, name, games) order by games desc, company_id), '[]') from company_stats),
        'traits', (select coalesce(jsonb_agg(jsonb_build_array(t.attr_key, t.label, t.dimension, coalesce(i.n, 0), nullif(array_to_string(t.synonyms, ' | '), '')) order by i.n desc nulls last, t.attr_key), '[]')
                   from intel_taxonomy t left join (select attr_key, count(*) n from mech_items group by 1) i using (attr_key) where t.active)) into d;
    insert into view_data (view_key, computed_at, version, data) values ('search', now(), '1', d)
    on conflict (view_key) do update set computed_at = excluded.computed_at, version = excluded.version, data = excluded.data;
    return jsonb_build_object('games', jsonb_array_length(d->'games'), 'companies', jsonb_array_length(d->'companies'), 'traits', jsonb_array_length(d->'traits'), 'bytes', pg_column_size(d));
end $$;

-- ---------------------------------------------------------------------------
-- 3. The user's own things. Never read by an analysis: a personal taste is not market evidence.
-- ---------------------------------------------------------------------------
create table user_prefs (
    user_id    uuid primary key default auth.uid() references auth.users (id) on delete cascade,
    prefs      jsonb not null default '{}' check (jsonb_typeof(prefs) = 'object' and pg_column_size(prefs) < 20000),
    updated_at timestamptz not null default now()
);

create table research_folders (
    folder_id  bigint generated always as identity primary key,
    user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
    name       text not null check (char_length(btrim(name)) between 1 and 80),
    created_at timestamptz not null default now(),
    unique (user_id, name),
    unique (user_id, folder_id)
);

create table research_items (
    item_id    bigint generated always as identity primary key,
    user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
    kind       text not null check (kind in ('game', 'trait', 'developer', 'opportunity', 'trend', 'comparison', 'hypothesis')),
    ref        text not null check (char_length(ref) between 1 and 300),
    title      text not null check (char_length(title) between 1 and 200),
    folder_id  bigint,
    note       text check (char_length(note) <= 4000),
    tags       text[] not null default '{}' check (cardinality(tags) <= 12 and char_length(array_to_string(tags, ',')) <= 400),
    favorite   boolean not null default false,
    follow     boolean not null default false,
    archived   boolean not null default false,
    priority   smallint not null default 0 check (priority between 0 and 3),
    rating     smallint check (rating between 1 and 5),
    payload    jsonb not null default '{}' check (pg_column_size(payload) < 20000),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (user_id, kind, ref),
    foreign key (user_id, folder_id) references research_folders (user_id, folder_id) on delete set null (folder_id)
);

-- What was saved, rated or dropped and when. For a later personal ranking; nothing uses it yet.
create table preference_events (
    event_id   bigint generated always as identity primary key,
    user_id    uuid not null references auth.users (id) on delete cascade,
    kind       text not null,
    ref        text not null,
    action     text not null,
    value      smallint,
    created_at timestamptz not null default now()
);
create index on preference_events (user_id, created_at);

create function research_item_log() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare r research_items := coalesce(new, old);
begin
    if tg_op = 'UPDATE' then
        new.updated_at := now();
        if new.user_id <> old.user_id or new.kind <> old.kind or new.ref <> old.ref then raise exception 'An item keeps its owner and subject'; end if;
        if new.rating is distinct from old.rating then insert into preference_events (user_id, kind, ref, action, value) values (r.user_id, r.kind, r.ref, 'rated', new.rating); end if;
        if new.priority <> old.priority then insert into preference_events (user_id, kind, ref, action, value) values (r.user_id, r.kind, r.ref, 'priority', new.priority); end if;
        if new.favorite <> old.favorite then insert into preference_events (user_id, kind, ref, action) values (r.user_id, r.kind, r.ref, case when new.favorite then 'favorite' else 'favorite_off' end); end if;
        if new.archived <> old.archived then insert into preference_events (user_id, kind, ref, action) values (r.user_id, r.kind, r.ref, case when new.archived then 'archived' else 'restored' end); end if;
        return new;
    end if;
    -- when the account itself is deleted there is nobody left to log for
    if exists (select 1 from auth.users u where u.id = r.user_id) then
        insert into preference_events (user_id, kind, ref, action) values (r.user_id, r.kind, r.ref, case tg_op when 'INSERT' then 'saved' else 'removed' end);
    end if;
    return r;
end $$;
create trigger research_items_log_change before update on research_items for each row execute function research_item_log();
create trigger research_items_log after insert or delete on research_items for each row execute function research_item_log();

-- ---------------------------------------------------------------------------
-- 4. Access: results for authorized users, own rows for their owner, writing results for the job only
-- ---------------------------------------------------------------------------
do $$
declare t text; svc boolean := exists (select 1 from pg_roles where rolname = 'service_role');
begin
    foreach t in array array['view_data', 'market_briefings'] loop
        execute format('alter table %I enable row level security', t);
        execute format('create policy dashboard_read on %I for select to authenticated using ((select is_dashboard_user()))', t);
        execute format('revoke all on %I from public, anon, authenticated', t);
        execute format('grant select on %I to authenticated', t);
        if svc then execute format('grant select on %I to service_role', t); end if;
    end loop;
    foreach t in array array['user_prefs', 'research_folders', 'research_items', 'preference_events'] loop
        execute format('alter table %I enable row level security', t);
        execute format('create policy own_rows on %I for all to authenticated using (user_id = (select auth.uid()) and (select is_dashboard_user())) with check (user_id = (select auth.uid()) and (select is_dashboard_user()))', t);
        execute format('revoke all on %I from public, anon, authenticated', t);
        if svc then execute format('revoke all on %I from service_role', t); end if;
    end loop;
    grant select, insert, update, delete on user_prefs, research_folders, research_items to authenticated;
    grant select on preference_events to authenticated;
    revoke all on function briefing_store(jsonb), briefing_context(jsonb), search_refresh(jsonb), research_item_log() from public, anon, authenticated;
    if svc then grant execute on function briefing_store(jsonb), briefing_context(jsonb), search_refresh(jsonb) to service_role; end if;
end $$;

commit;
