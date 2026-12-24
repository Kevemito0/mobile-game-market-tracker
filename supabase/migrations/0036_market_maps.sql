-- Phase 3C.9B: one compact matrix of games, traits, markets and list places. The Game Universe, the Mechanic Network,
-- the heatmaps and the regional pages all count from it, so the same question gets the same number everywhere.
-- Nothing here changes a score, a classification or a stored list. See docs/VISUALS.md.

begin;

-- How each map of the games was made. The places themselves are in view_data ('atlas'); they carry no market meaning.
create table projection_runs (
    run_id     bigint generated always as identity primary key,
    created_at timestamptz not null default now(),
    version    integer not null check (version > 0),
    kind       text not null check (kind in ('full', 'update')),
    method     text not null,
    model      text not null,
    games      integer not null,
    new_games  integer not null,
    quality    jsonb not null default '{}'
);
comment on table projection_runs is 'Every new layout of the Game Universe. A new version means the whole map was laid out again: places of different versions cannot be compared.';

create function atlas_context(payload jsonb default '{}') returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
    with ch as (select distinct on (d.chart_id) d.* from trend_chart_days d join charts c using (chart_id) where c.is_ranking and c.active order by d.chart_id, d.day desc),
    lists as (
        select ch.chart_id, jsonb_build_object('day', ch.day, 'at', ch.collected_at,
            'g', (select coalesce(jsonb_agg(m.concept_id order by u.o), '[]') from unnest(ch.app_ids) with ordinality u(app_id, o) left join mech_concept_map m on m.app_id = u.app_id),
            'r', to_jsonb(ch.ranks)) j
        from ch)
    select jsonb_build_object(
        'model', (select model from intel_embeddings group by 1 order by count(*) desc limit 1),
        'traits', (select coalesce(jsonb_agg(attr_key order by attr_key), '[]') from intel_taxonomy where active),
        'games', (select coalesce(jsonb_agg(jsonb_build_array(m.concept_id, m.app_ids, m.main_genre, m.stores, m.markets, m.best_rank, m.release_date, i.c, i.s) order by m.concept_id), '[]')
                  from mech_concepts m left join (select concept_id, array_agg(attr_key order by attr_key) filter (where evidence = 'confirmed') c,
                                                         array_agg(attr_key order by attr_key) filter (where evidence <> 'confirmed') s from mech_items group by 1) i using (concept_id)),
        'lists', (select coalesce(jsonb_object_agg(chart_id, j), '{}') from lists),
        'rules', (select coalesce(jsonb_agg(jsonb_build_array(target, any_of) order by target), '[]') from intel_derivation_rules where active),
        'same_tag', (select coalesce(jsonb_agg(jsonb_build_array(x.a, x.b) order by x.a, x.b), '[]') from (
            select distinct t1.attr_key a, t2.attr_key b from intel_taxonomy t1 join intel_taxonomy t2 on t1.attr_key < t2.attr_key
            where t1.active and t2.active and exists (select 1 from unnest(t1.official_tags) u1 join unnest(t2.official_tags) u2 on lower(u1) = lower(u2))) x),
        'clusters', (select coalesce(jsonb_agg(jsonb_build_array(c.cluster_id, c.suggested_name, (select jsonb_agg(distinct m.concept_id) from intel_cluster_members b join mech_concept_map m using (app_id)
                         where b.run_id = c.run_id and b.cluster_id = c.cluster_id)) order by c.cluster_id), '[]') from intel_clusters_latest c),
        'previous', (select jsonb_build_object('map', data->'map', 'at', data->'at') from view_data where view_key = 'atlas'))
$$;

-- Stores one ready-made result; a new map layout is noted in the same step.
create function view_store(payload jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare p jsonb := payload->'projection';
begin
    if jsonb_typeof(payload->'data') is distinct from 'object' then raise exception 'view_store needs data'; end if;
    insert into view_data (view_key, computed_at, version, data) values (payload->>'view_key', now(), payload->>'version', payload->'data')
    on conflict (view_key) do update set computed_at = excluded.computed_at, version = excluded.version, data = excluded.data;
    if jsonb_typeof(p) = 'object' then
        insert into projection_runs (version, kind, method, model, games, new_games, quality)
        values ((p->>'version')::int, p->>'kind', p->>'method', p->>'model', (p->>'games')::int, (p->>'new_games')::int, coalesce(p->'quality', '{}'));
    end if;
    return jsonb_build_object('bytes', (select pg_column_size(data) from view_data where view_key = payload->>'view_key'));
end $$;

alter table projection_runs enable row level security;
create policy dashboard_read on projection_runs for select to authenticated using ((select is_dashboard_user()));
revoke all on projection_runs from public, anon, authenticated;
grant select on projection_runs to authenticated;
revoke all on function atlas_context(jsonb), view_store(jsonb) from public, anon, authenticated;
do $$ begin
    if exists (select 1 from pg_roles where rolname = 'service_role') then
        grant all on projection_runs to service_role;
        grant execute on function atlas_context(jsonb), view_store(jsonb) to service_role;
    end if;
end $$;

commit;
