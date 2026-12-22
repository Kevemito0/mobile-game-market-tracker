-- refresh_analytics(): Supabase runs API requests with pg_safeupdate, which rejects
-- DELETE without a WHERE clause ("DELETE requires a WHERE clause"). Found on the first
-- live run after 0004; the collected data was stored and the run recorded a note.
-- Same function, with explicit "where true". Privileges are kept by create or replace.

begin;

create or replace function refresh_analytics(payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql as $$
declare
    v_as_of date := coalesce((payload->>'as_of')::date, (select max(obs_date) from analytics_chart_days));
    v_counts jsonb;
begin
    delete from analytics_trends where true;
    delete from analytics_game_stats where true;
    delete from analytics_genre_current where true;
    insert into analytics_game_stats select * from analytics_game_chart_stats;
    insert into analytics_genre_current select * from analytics_genre_latest;
    if v_as_of is null then
        return jsonb_build_object('as_of', null, 'trends', '{}'::jsonb);
    end if;
    insert into analytics_trends select * from analytics_compute_trends(v_as_of);
    select coalesce(jsonb_object_agg(trend_type, n), '{}'::jsonb) into v_counts
    from (select trend_type, count(*) as n from analytics_trends group by 1) x;
    return jsonb_build_object('as_of', v_as_of, 'trends', v_counts,
        'charts_ready_short', (select count(*) from analytics_history_coverage where active and is_ranking and short_window_ready),
        'game_stats_rows', (select count(*) from analytics_game_stats),
        'charts_ready_long', (select count(*) from analytics_history_coverage where active and is_ranking and long_window_ready));
end $$;

commit;
