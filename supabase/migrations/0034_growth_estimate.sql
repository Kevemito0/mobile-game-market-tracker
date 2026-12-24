-- New games per day: counted over whole calendar days after the first collection day. 0032 counted one day of two.
begin;
do $$
declare src text := pg_get_functiondef('storage_status(jsonb)'::regprocedure); a int := position('g as (select count(*)::numeric' in src); b int := position('select jsonb_build_object(''bytes''' in src);
begin
    if a = 0 or b < a then raise exception 'storage_status has another form than expected'; end if;
    execute left(src, a - 1) || $q$f as (select min((first_seen_at at time zone 'UTC')::date) d0, (now() at time zone 'UTC')::date today from apps),
    g as (select count(apps.app_id)::numeric / greatest(1, least(14, max(f.today - f.d0))) a_day from f left join apps on (first_seen_at at time zone 'UTC')::date > greatest(f.d0, f.today - 14))
    $q$ || substr(src, b);
end $$;
commit;
