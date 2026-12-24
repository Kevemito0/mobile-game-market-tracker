-- Phase 3C.9C: one recorded day as it was (Market Replay) and the full comparison of a few descriptions (Game Comparison).
-- Read-only; nothing is computed ahead or stored twice. See docs/WORKSPACE.md.

begin;

-- One list on every day we read it (at most the last 400), with every version of what we knew about its games.
create function replay_chart(payload jsonb) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
    if not is_dashboard_user() then raise exception 'not allowed' using errcode = '42501'; end if;
    return (
        with t as (select x.* from (select d.day, d.collected_at, d.app_ids, d.ranks from trend_chart_days d join charts c using (chart_id)
                   where d.chart_id = payload->>'chart_id' and c.is_ranking order by d.day desc limit 400) x),
        l as (select t.*, (select array_agg(m.concept_id order by u.o) from unnest(t.app_ids) with ordinality u(app_id, o) left join mech_concept_map m on m.app_id = u.app_id) g from t),
        g as (select distinct x.c from l cross join unnest(l.g) x(c) where x.c is not null)
        select jsonb_build_object(
            'days', (select coalesce(jsonb_agg(jsonb_build_array(l.day, l.collected_at, to_jsonb(l.app_ids), to_jsonb(l.g), to_jsonb(l.ranks)) order by l.day), '[]') from l),
            'traits_since', (select min(known_from) from trait_versions),
            'keys', (select coalesce(jsonb_object_agg(a.id, a.attr_key), '{}') from attr_ids a),
            'versions', (select coalesce(jsonb_agg(jsonb_build_array(v.concept_id, v.known_from, v.known_to, v.genre, to_jsonb(v.confirmed), to_jsonb(v.supported)) order by v.concept_id, v.known_from), '[]')
                         from trait_versions v join g on g.c = v.concept_id)));
end $$;

-- One day: its complete lists, what we knew about those games ON that day, and the ideas scored on that day.
-- Days without any reading are not in "days"; nothing is filled in.
create function replay_day(payload jsonb default '{}') returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare d date := coalesce((payload->>'day')::date, (select max(day) from trend_chart_days));
begin
    if not is_dashboard_user() then raise exception 'not allowed' using errcode = '42501'; end if;
    return (
        with l as (select t.chart_id, t.collected_at, t.app_ids, t.ranks from trend_chart_days t join charts c using (chart_id) where t.day = d and c.is_ranking),
        g as (select distinct m.concept_id from l cross join unnest(l.app_ids) a(app_id) join mech_concept_map m using (app_id)),
        k as (select v.concept_id, v.genre, v.confirmed, v.supported from trait_versions v join g using (concept_id) where v.known_from <= d and (v.known_to is null or v.known_to > d)),
        o as (select h.opp_key, h.contribution, h.coverage, h.status, h.confidence, h.n_games, h.algorithm_version, h.config_version from opportunity_history h
              where h.calc_date = d and h.contribution is not null and h.opp_key like 'all|%' order by h.contribution desc, h.opp_key limit 10)
        select jsonb_build_object(
            'day', d,
            'days', (select coalesce(jsonb_agg(jsonb_build_array(x.day, x.n) order by x.day), '[]') from (select day, count(*) n from trend_chart_days group by day) x),
            'traits_since', (select min(known_from) from trait_versions),
            'scores_since', (select min(calc_date) from opportunity_history),
            'lists', (select coalesce(jsonb_object_agg(l.chart_id, jsonb_build_object('at', l.collected_at,
                'a', to_jsonb(l.app_ids), 'g', (select jsonb_agg(m.concept_id order by u.o) from unnest(l.app_ids) with ordinality u(app_id, o) left join mech_concept_map m on m.app_id = u.app_id),
                'r', to_jsonb(l.ranks))), '{}') from l),
            'keys', (select coalesce(jsonb_object_agg(a.id, a.attr_key), '{}') from attr_ids a),
            'known', (select coalesce(jsonb_agg(jsonb_build_array(k.concept_id, k.genre, to_jsonb(k.confirmed), to_jsonb(k.supported)) order by k.concept_id), '[]') from k),
            'ideas', (select coalesce(jsonb_agg(jsonb_build_object('key', o.opp_key, 'name', (select p.name from opportunities p where p.opp_key = o.opp_key order by p.run_id desc limit 1),
                'points', o.contribution, 'coverage', o.coverage, 'status', o.status, 'games', o.n_games, 'version', o.algorithm_version, 'config', o.config_version) order by o.contribution desc, o.opp_key), '[]') from o)));
end $$;

-- How alike the store descriptions of up to 12 games are: every pair, from the stored fingerprints (same language model only).
create function similarity_matrix(payload jsonb) returns table (a bigint, b bigint, similarity numeric)
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare ids bigint[] := (select array_agg(distinct x::bigint) from jsonb_array_elements_text(coalesce(payload->'apps', '[]')) x);
begin
    if not is_dashboard_user() then raise exception 'not allowed' using errcode = '42501'; end if;
    if coalesce(cardinality(ids), 0) not between 1 and 12 then raise exception 'between 1 and 12 games'; end if;
    return query
        -- a game may have its description on another of its store pages
        with p as (select i.id, coalesce(m.concept_id, i.id) concept from unnest(ids) i(id) left join mech_concept_map m on m.app_id = i.id),
        e as (select distinct on (p.id) p.id, x.model, x.embedding from p
              join lateral (select p.id app_id union select m.app_id from mech_concept_map m where m.concept_id = p.concept) s on true
              join intel_embeddings x on x.app_id = s.app_id order by p.id, (s.app_id = p.id) desc, x.created_at desc, s.app_id)
        select e.id, f.id, round((1 - (e.embedding <=> f.embedding))::numeric, 4) from e join e f on e.id < f.id and e.model = f.model order by 1, 2;
end $$;

revoke all on function replay_chart(jsonb), replay_day(jsonb), similarity_matrix(jsonb) from public, anon, authenticated;
grant execute on function replay_chart(jsonb), replay_day(jsonb), similarity_matrix(jsonb) to authenticated;

commit;
