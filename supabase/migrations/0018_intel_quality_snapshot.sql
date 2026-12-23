-- 0018: store-data accuracy is computed once per intelligence run, not per page view.
-- intel_official_quality took ~0.9 s on production; the dashboard now reads its snapshot in
-- intel_eval (eval_set official_genre / official_tags), written at the end of each run.
begin;

create or replace function intel_snapshot_quality(payload jsonb) returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare n int;
begin
    insert into intel_eval (run_id, eval_set, attr_key, method, support, predicted, tp, fp, fn, precision, recall, f1, note)
    select (payload->>'run_id')::bigint, q.eval_set, q.attr_key, q.method, q.support, q.predicted, q.tp, q.fp, q.fn,
           q.precision, q.recall, q.f1,
           case when q.eval_set = 'official_tags' then 'Stores list only some tags: precision is a lower bound'
                else 'Main store genre of each analysed game' end
    from intel_official_quality q
    on conflict do nothing;
    get diagnostics n = row_count;
    return n;
end $$;

-- latest run of each evaluation set (a run without classifier training keeps the earlier scores)
create or replace view intel_eval_latest with (security_invoker = true) as
select e.*, t.label, t.dimension from intel_eval e
left join intel_taxonomy t on t.attr_key = e.attr_key
where (e.eval_set, e.run_id) in (select eval_set, max(run_id) from intel_eval group by eval_set);

create or replace function intel_finish_run(payload jsonb) returns void
language sql security definer set search_path = public, pg_temp as $$
    update intel_runs set finished_at = now(), status = payload->>'status', stats = coalesce(payload->'stats', '{}')
    where run_id = (payload->>'run_id')::bigint;
    delete from intel_cluster_runs where run_id not in (select run_id from intel_cluster_runs order by run_id desc limit 3);
    delete from intel_eval e where e.run_id not in (
        select r.run_id from (select eval_set, run_id, dense_rank() over (partition by eval_set order by run_id desc) k
                              from (select distinct eval_set, run_id from intel_eval) d) r
        where r.eval_set = e.eval_set and r.k <= 5);
$$;

revoke all on function intel_snapshot_quality(jsonb) from public, anon, authenticated;
revoke all on intel_official_quality from authenticated;
do $$
begin
    if exists (select 1 from pg_roles where rolname = 'service_role') then
        grant execute on function intel_snapshot_quality(jsonb) to service_role;
    end if;
end $$;

commit;
