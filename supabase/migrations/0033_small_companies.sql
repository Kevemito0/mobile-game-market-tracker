-- "Small with strong games" named Dream Games and Mojang, because we know few of their games. Added: none of the known games
-- has more ratings in one country than a limit. An unknown number of ratings does not count as small.
begin;
insert into dataset_config values ('company_small_ratings', 100000, 'A company is not shown as small if one of its games has more ratings than this in one country');
do $$
declare src text := pg_get_functiondef('company_refresh(jsonb)'::regprocedure); was text := 'b.games <= (cfg->>''company_small_games'')::int and ';
begin
    if position(was in src) = 0 then raise exception 'company_refresh has another form than expected'; end if;
    execute replace(src, was, was || 'coalesce((select max(p.rating_count) from cache_app_profile p where p.app_id = any (b.apps)) <= (cfg->>''company_small_ratings'')::int, false) and ');
end $$;
commit;
