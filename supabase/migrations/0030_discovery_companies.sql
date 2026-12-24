-- How each game was found, and who makes it (Phase 3C.8, docs/DATASET.md).
begin;

-- ---------------------------------------------------------------------------
-- 1. Discovery cohorts: which list or path showed us a game, since when, and what that path cannot see
-- ---------------------------------------------------------------------------
create table discovery_cohorts (
    cohort      text primary key,
    sort        smallint not null,
    label       text not null,
    how         text not null,           -- what decides whether a game can be seen here
    known_bias  text not null,           -- what stays unseen
    in_analysis boolean not null         -- counts towards supply and opportunity analysis
);
insert into discovery_cohorts values
    ('ranking', 1, 'Store rankings', 'Every game on the ranking lists we read once a day (App Store top 100 per list, TapTap, Xiaomi, 9Game).',
     'Only games that are already visible. Games that never reach a list are missing, so failure cannot be studied here.', true),
    ('new_release', 2, 'New release lists', 'Games on Apple''s list of new apps.', 'Apple chooses the list; most new games are never on it.', true),
    ('genre_list', 3, 'Genre lists', 'Top free games of one genre in the US App Store (pilot until 30 December 2026).', 'Still a ranking: the best 100 of a genre, US only, free only.', true),
    ('editorial', 4, 'Google Play selections', 'Games in the collections Google shows on its games page, 11 countries.', 'Hand-picked by Google. A place in a collection says nothing about popularity.', true),
    ('cross_store', 5, 'Same game on the other store', 'Google Play page opened because an App Store game has the same identifier.', 'Only Android versions of games that were already visible on the App Store.', true),
    ('similar', 6, 'Similar games on Google Play', 'Shown under "Similar games" on a Google Play page we read anyway. A random part of the unknown ones is taken each day.',
     'Google decides what is similar, starting from games we know. Less visible games do appear, but not in proportion to the market.', false),
    ('developer_catalogue', 7, 'Other games of a known developer', 'Shown under "More by ..." on a Google Play page we read anyway. A random part of the unknown ones is taken each day.',
     'Only developers with at least one known game. Useful for less successful games of the same makers.', false),
    ('external', 8, 'External dataset', 'Named by an imported file and confirmed by a store identifier.', 'Depends on how the file was put together.', false),
    ('manual', 9, 'Added by hand', 'Added by a person.', 'Personal choice, never a sample.', false),
    ('other', 10, 'Not recorded', 'Collected before paths were recorded.', 'Unknown.', true);

create table app_cohorts (
    app_id   bigint not null references apps (app_id) on delete cascade,
    cohort   text not null references discovery_cohorts (cohort),
    first_at timestamptz not null,       -- first time this path showed the game
    detail   text,                       -- list, country or the game whose page showed it
    primary key (app_id, cohort)
);

-- What an extra discovery path offered and how much of it was taken: accepted / unknown is the chance an unknown
-- game had on that day once it was shown.
create table discovery_log (
    day      date not null,
    cohort   text not null references discovery_cohorts (cohort),
    pages    int not null,
    shown    int not null,
    unknown  int not null,
    accepted int not null,
    note     text,
    primary key (day, cohort)
);

create view app_first_cohort with (security_invoker = true) as
select distinct on (c.app_id) c.app_id, c.cohort, c.first_at, c.detail
from app_cohorts c join discovery_cohorts d using (cohort) order by c.app_id, c.first_at, d.sort;

-- Games known only from a path that is not part of the analysed population.
create view discovery_only_apps with (security_invoker = true) as
select c.app_id from app_cohorts c join discovery_cohorts d using (cohort) group by c.app_id having not bool_or(d.in_analysis);

create function cohort_refresh(payload jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare n int; total int := 0; s timestamptz;
    since timestamptz[] := array(select coalesce(max(a.first_at), '-infinity') - interval '3 days' from discovery_cohorts d left join app_cohorts a using (cohort) where d.sort <= 5 group by d.sort order by d.sort);
begin
    insert into app_cohorts (app_id, cohort, first_at, detail)
    select distinct on (e.app_id, x.k) e.app_id, x.k, s.collected_at, s.chart_id
    from chart_snapshots s join charts c on c.chart_id = s.chart_id join chart_entries e on e.snapshot_id = s.snapshot_id
    cross join lateral (select case when c.is_ranking then 'ranking' else 'new_release' end k) x
    where s.collected_at >= least(since[1], since[2]) order by e.app_id, x.k, s.collected_at
    on conflict do nothing;
    get diagnostics n = row_count; total := total + n;
    insert into app_cohorts (app_id, cohort, first_at, detail)
    select distinct on (e.app_id) e.app_id, 'genre_list', s.collected_at, s.list_id from genre_list_snapshots s join genre_list_entries e using (snapshot_id)
    where s.collected_at >= since[3] order by e.app_id, s.collected_at
    on conflict do nothing;
    get diagnostics n = row_count; total := total + n;
    insert into app_cohorts (app_id, cohort, first_at, detail)
    select distinct on (e.app_id) e.app_id, 'editorial', p.collected_at, p.country from featured_pages p join featured_collections c using (page_id) join featured_entries e using (collection_id)
    where p.collected_at >= since[4] order by e.app_id, p.collected_at
    on conflict do nothing;
    get diagnostics n = row_count; total := total + n;
    insert into app_cohorts (app_id, cohort, first_at, detail)
    select distinct on (l.play_app_id) l.play_app_id, 'cross_store', l.first_checked_at, l.apple_app_id::text from cross_store_links l order by l.play_app_id, l.first_checked_at
    on conflict do nothing;
    get diagnostics n = row_count; total := total + n;
    insert into app_cohorts (app_id, cohort, first_at)
    select a.app_id, 'other', a.first_seen_at from apps a where not exists (select 1 from app_cohorts c where c.app_id = a.app_id)
    on conflict do nothing;
    get diagnostics n = row_count; total := total + n;
    return jsonb_build_object('added', total, 'games', (select count(distinct app_id) from app_cohorts));
end $$;

insert into dataset_config values
    ('discovery_games_per_day', 25, 'Most new games a day from similar games and developer pages together'),
    ('discovery_max_waiting', 60, 'No new ones while this many discovered games still wait for their store page'),
    ('discovery_refresh_days', 30, 'How often the store page of a game outside the analysis is read again');

-- Games shown on Google Play pages that were read anyway. Takes a random part of the unknown ones, inside the daily
-- limit and the storage budget; everything else is only counted.
create function ingest_related(payload jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    today date := (now() at time zone 'UTC')::date;
    cfg jsonb := (select jsonb_object_agg(key, value) from dataset_config);
    room int; waiting int; note text; ids text[]; k int := 0;
begin
    drop table if exists rel_in;
    create temp table rel_in on commit drop as
    select distinct on (r->>'store_app_id') r->>'store_app_id' id, case when r->>'relation' = 'same_developer' then 'developer_catalogue' else 'similar' end cohort, r->>'seed' seed,
           exists (select 1 from apps a where a.store_id = 'google_play' and a.store_app_id = r->>'store_app_id') as known
    from jsonb_array_elements(coalesce(payload->'rows', '[]')) r
    where r->>'store_app_id' ~ '^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)+$' and length(r->>'store_app_id') <= 200
    order by r->>'store_app_id', (r->>'relation' = 'same_developer') desc, r->>'seed';
    select count(*) into waiting from discovery_only_apps o join apps a using (app_id)
    where a.store_id = 'google_play' and not exists (select 1 from app_snapshots s where s.app_id = a.app_id);
    room := (cfg->>'discovery_games_per_day')::int - coalesce((select sum(accepted) from discovery_log where day = today), 0);
    if not (storage_status('{}')->>'discovery_allowed')::boolean then
        room := 0; note := 'stopped: storage budget';
    elsif waiting >= (cfg->>'discovery_max_waiting')::int then
        room := 0; note := 'paused: earlier games still wait for their page';
    end if;
    ids := array(select id from rel_in where not known order by md5(id || today::text) limit greatest(room, 0));
    perform _ensure_apps('google_play', ids, now());
    insert into app_cohorts (app_id, cohort, first_at, detail)
    select a.app_id, r.cohort, now(), r.seed from rel_in r join apps a on a.store_id = 'google_play' and a.store_app_id = r.id
    where r.id = any (ids)
    on conflict do nothing;
    get diagnostics k = row_count;
    insert into discovery_log as l (day, cohort, pages, shown, unknown, accepted, note)
    select today, c.cohort, coalesce((payload->>'pages')::int, 0), count(r.id), count(r.id) filter (where not r.known), count(r.id) filter (where r.id = any (ids)), note
    from (values ('similar'), ('developer_catalogue')) c(cohort) left join rel_in r on r.cohort = c.cohort group by c.cohort
    on conflict (day, cohort) do update set pages = l.pages + excluded.pages, shown = l.shown + excluded.shown, unknown = l.unknown + excluded.unknown, accepted = l.accepted + excluded.accepted, note = excluded.note;
    return jsonb_build_object('shown', (select count(*) from rel_in), 'unknown', (select count(*) from rel_in where not known), 'accepted', k, 'note', note);
end $$;

-- Store pages to read for games found this way: never before the others, only with requests that are left over.
create function related_due(payload jsonb) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
    select coalesce(jsonb_agg(x.store_app_id order by x.last nulls first, x.app_id), '[]') from (
        select a.app_id, a.store_app_id, (select max(s.collected_at) from app_snapshots s where s.app_id = a.app_id and s.source_id = 'google_play_details') last,
               (select max(m.collected_at) from app_metrics m where m.app_id = a.app_id and m.source_id = 'google_play_details') seen
        from discovery_only_apps o join apps a using (app_id) where a.store_id = 'google_play') x
    where greatest(x.last, x.seen) is null or greatest(x.last, x.seen) < now() - make_interval(days => (select value::int from dataset_config where key = 'discovery_refresh_days'))
    limit 1000
$$;

-- Games outside the analysed population must not move supply counts or rating percentiles.
do $$
declare src text; was text;
begin
    src := pg_get_functiondef('mech_refresh(jsonb)'::regprocedure);
    was := 'select m.concept_id, a.app_id, a.store_id from mech_concept_map m join apps a on a.app_id = m.app_id';
    if position(was in src) = 0 or position('(select count(*) from apps)' in src) = 0 then raise exception 'mech_refresh has another form than expected'; end if;
    src := replace(src, was, was || ' where a.app_id not in (select app_id from discovery_only_apps)');
    src := replace(src, '(select count(*) from apps)', '(select count(*) from apps where app_id not in (select app_id from discovery_only_apps))');
    was := 'from per p join mech_concept_map m on m.app_id = p.app_id join apps a on a.app_id = p.app_id
    where p.best_pri <= 2 or p.n_text >= min_methods or coalesce(p.best_cal, 0) >= min_cal
       or (p.derived_confirmed and coalesce((cfg->>''mech_derived_confirmed_counts'')::numeric, 1) > 0)';
    if position(was in src) = 0 then raise exception 'mech_refresh has another form than expected (items)'; end if;
    src := replace(src, was, 'from per p join mech_concept_map m on m.app_id = p.app_id join apps a on a.app_id = p.app_id
    where p.app_id not in (select app_id from discovery_only_apps) and (p.best_pri <= 2 or p.n_text >= min_methods or coalesce(p.best_cal, 0) >= min_cal
       or (p.derived_confirmed and coalesce((cfg->>''mech_derived_confirmed_counts'')::numeric, 1) > 0))');
    execute src;
    src := pg_get_functiondef('gap_concepts(jsonb)'::regprocedure);
    was := 'where m.rating_count is not null order by m.app_id, m.country, m.collected_at desc';
    if position(was in src) = 0 then raise exception 'gap_concepts has another form than expected'; end if;
    execute replace(src, was, 'where m.rating_count is not null and m.app_id not in (select app_id from discovery_only_apps) order by m.app_id, m.country, m.collected_at desc');
end $$;

-- ---------------------------------------------------------------------------
-- 2. Developers and publishers. An account is what one store calls a developer. Accounts become one company only
--    through a verified shared game or a person's decision, never through a similar name.
-- ---------------------------------------------------------------------------
create table app_developer_ids (          -- the store's own number of the developer account
    app_id       bigint primary key references apps (app_id) on delete cascade,
    developer_id text not null,
    seen_at      timestamptz not null default now()
);
create table company_accounts (
    account_id  int generated always as identity primary key,
    store_id    text not null references stores (store_id),
    account_key text not null,            -- 'id:<store number>', or 'name:<exact name>' while the store gives no number
    name        text not null,
    domains     text[] not null default '{}',
    first_seen  date not null default current_date,
    games       int not null default 0,
    unique (store_id, account_key)
);
create table app_accounts (
    app_id     bigint primary key references apps (app_id) on delete cascade,
    account_id int not null references company_accounts (account_id)
);
create index app_accounts_account on app_accounts (account_id);

create table company_relations (
    relation_id int generated always as identity primary key,
    a           int not null references company_accounts (account_id),
    b           int not null references company_accounts (account_id),
    kind        text not null default 'same_company' check (kind in ('same_company', 'publisher_of', 'parent_of', 'related')),   -- a publishes for b, a owns b
    status      text not null check (status in ('verified', 'suggested', 'confirmed', 'rejected')),
    method      text not null check (method in ('shared_game', 'website', 'manual')),
    evidence    jsonb not null default '{}',
    created_at  timestamptz not null default now(),
    decided_at  timestamptz,
    decided_by  uuid,
    check (a <> b),
    unique (a, b, kind)
);

create table company_stats (              -- rebuilt daily; one row per company (accounts joined by verified or confirmed relations)
    company_id       int primary key,     -- smallest account number
    name             text not null,
    accounts         jsonb not null,      -- [{account_id, store, name, id_known}]
    parent_id        int,
    app_ids          bigint[] not null,
    games            int not null,        -- distinct known games
    stores           text[] not null,
    countries        text[] not null,     -- App Store countries with a ranking place so far
    genres           jsonb not null,      -- [[genre, games]]
    traits           jsonb not null,      -- [[trait, games]]
    first_release    date,
    last_release     date,
    releases_12m     int not null,
    releases_per_year numeric,            -- known games released in the last 3 years, per year
    charted          int not null,        -- games with an App Store ranking place so far
    best_rank        int,
    top25            int not null,
    on_charts_now    int not null,
    new_charted      int not null,        -- of the games released in the last 12 months
    diversity        numeric,             -- 1 - sum of squared genre shares; null under 3 games
    small_strong     boolean not null,    -- few known games, strong places
    updated_at       timestamptz not null default now()
);
create index company_stats_order on company_stats (best_rank nulls last, games desc);

insert into dataset_config values
    ('company_small_games', 3, 'A company counts as "few known games" up to this many'),
    ('company_strong_rank', 10, '"Strong place": best App Store position at or above this'),
    ('company_strong_countries', 3, '... in at least this many countries');

create function store_developer_ids(payload jsonb) returns int
language sql security definer set search_path = public, pg_temp as $$
    with x as (
        insert into app_developer_ids as d (app_id, developer_id)
        select distinct on (a.app_id) a.app_id, r->>'developer_id' from jsonb_array_elements(coalesce(payload->'rows', '[]')) r
        join apps a on a.store_id = r->>'store_id' and a.store_app_id = r->>'store_app_id' where coalesce(r->>'developer_id', '') <> ''
        on conflict (app_id) do update set developer_id = excluded.developer_id, seen_at = now() where d.developer_id is distinct from excluded.developer_id
        returning 1)
    select count(*)::int from x
$$;

create function company_refresh(payload jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare cfg jsonb := (select jsonb_object_agg(key, value) from dataset_config); built int; moved int;
begin
    drop table if exists dv; drop table if exists comp;
    insert into app_developer_ids as d (app_id, developer_id)
    select distinct on (s.app_id) s.app_id, s.raw->>'developer_id' from app_snapshots s where s.source_id = 'google_play_details' and s.raw ? 'developer_id' order by s.app_id, s.collected_at desc
    on conflict (app_id) do update set developer_id = excluded.developer_id, seen_at = now() where d.developer_id is distinct from excluded.developer_id;

    create temp table dv on commit drop as
    with nm as (select distinct on (app_id) app_id, trim(developer) dev from cache_app_profile where coalesce(trim(developer), '') <> ''
                order by app_id, (country in ('us', 'gb')) desc, last_updated desc nulls last),
    web as (select distinct on (app_id) app_id, lower(regexp_replace(substring(coalesce(raw->>'sellerUrl', raw->>'website') from '^https?://([^/:?#]+)'), '^www\.', '')) host
            from app_snapshots where raw ? 'sellerUrl' or raw ? 'website' order by app_id, collected_at desc),
    j as (select a.app_id, a.store_id, nm.dev, i.developer_id did, web.host from apps a join nm using (app_id) left join app_developer_ids i using (app_id) left join web using (app_id)),
    one as (select store_id, dev, min(did) did from j where did is not null group by 1, 2 having count(distinct did) = 1)
    select j.app_id, j.store_id, j.dev, j.host, case when coalesce(j.did, one.did) is not null then 'id:' || coalesce(j.did, one.did) else 'name:' || j.dev end k
    from j left join one on one.store_id = j.store_id and one.dev = j.dev;
    analyze dv;

    -- an account known by name so far keeps its number when the store's id becomes known
    update company_accounts c set account_key = x.k
    from (select store_id, dev, min(k) k from dv where k like 'id:%' group by 1, 2 having count(distinct k) = 1) x
    where c.store_id = x.store_id and c.account_key = 'name:' || x.dev
      and not exists (select 1 from company_accounts o where o.store_id = c.store_id and o.account_key = x.k);
    get diagnostics moved = row_count;
    insert into company_accounts as c (store_id, account_key, name, domains, games)
    select store_id, k, mode() within group (order by dev), coalesce(array_agg(distinct host order by host) filter (where host is not null), '{}'), count(*) from dv group by 1, 2
    on conflict (store_id, account_key) do update set name = excluded.name, domains = excluded.domains, games = excluded.games
    where (c.name, c.domains, c.games) is distinct from (excluded.name, excluded.domains, excluded.games);
    insert into app_accounts as x (app_id, account_id)
    select d.app_id, c.account_id from dv d join company_accounts c on c.store_id = d.store_id and c.account_key = d.k
    on conflict (app_id) do update set account_id = excluded.account_id where x.account_id <> excluded.account_id;
    update company_accounts c set games = 0 where games > 0 and not exists (select 1 from app_accounts x where x.account_id = c.account_id);

    -- relations found from data; a person's decision is never changed
    delete from company_relations where decided_at is null and method <> 'manual';
    insert into company_relations (a, b, status, method, evidence)
    select least(p.account_id, q.account_id), greatest(p.account_id, q.account_id),
           case when bool_or(l.evidence->'confirmations' ? 'developer name') then 'verified' else 'suggested' end, 'shared_game',
           jsonb_build_object('games', count(*), 'same_developer_name', count(*) filter (where l.evidence->'confirmations' ? 'developer name'), 'example', min(l.apple_app_id))
    from cross_store_links l join app_accounts p on p.app_id = l.apple_app_id join app_accounts q on q.app_id = l.play_app_id
    where l.status in ('verified', 'verified_manual') and p.account_id <> q.account_id group by 1, 2
    on conflict do nothing;
    insert into company_relations (a, b, status, method, evidence)
    select x.account_id, y.account_id, 'suggested', 'website', jsonb_build_object('website', min(d.host))
    from (select unnest(domains) host, array_agg(account_id) ids from company_accounts where games > 0 group by 1 having count(*) between 2 and 4) d
    join company_accounts x on x.account_id = any (d.ids) join company_accounts y on y.account_id = any (d.ids) and x.account_id < y.account_id
    where d.host !~ '(facebook|twitter|instagram|youtube|google|github|notion|wixsite|wordpress|blogspot|weebly|linktr|discord|apple|vk|tistory|naver)\.' and d.host <> 'x.com'
    group by 1, 2
    on conflict do nothing;

    create temp table comp on commit drop as select account_id, account_id root from company_accounts where games > 0;
    create unique index on comp (account_id);
    loop
        update comp c set root = m.r from (
            select e.x, min(o.root) r from (select a x, b y from company_relations where kind = 'same_company' and status in ('verified', 'confirmed')
                                            union all select b, a from company_relations where kind = 'same_company' and status in ('verified', 'confirmed')) e
            join comp o on o.account_id = e.y group by 1) m
        where m.x = c.account_id and m.r < c.root;
        exit when not found;
    end loop;

    delete from company_stats where true;
    insert into company_stats
    with ap as materialized (select c.root, x.app_id, m.concept_id, a.store_id from comp c join app_accounts x using (account_id) join apps a using (app_id) join mech_concept_map m using (app_id)),
    rel as materialized (select ap.root, ap.concept_id, min(r.release_date) d from ap left join cache_store_release r on r.app_id = ap.app_id group by 1, 2),
    rk as materialized (select ap.root, ap.concept_id, min(s.best_rank) best, bool_or(s.on_chart_now) now, array_agg(distinct s.country::text) c
           from ap join analytics_game_stats s on s.app_id = ap.app_id join charts h on h.chart_id = s.chart_id where h.is_ranking and s.store_id = 'apple_app_store' group by 1, 2),
    gen as (select root, attr_key, count(distinct concept_id) n from ap join intel_main_genre g using (app_id) group by 1, 2),
    gj as (select root, jsonb_agg(jsonb_build_array(attr_key, n) order by n desc, attr_key) j, sum(n) t, 1 - sum(n * n) / power(sum(n), 2) div from gen group by 1),
    tr as (select ap.root, i.attr_key, count(distinct i.concept_id) n from ap join mech_items i on i.concept_id = ap.concept_id group by 1, 2),
    tj as (select root, jsonb_agg(jsonb_build_array(attr_key, n) order by n desc, attr_key) j from (select *, row_number() over (partition by root order by n desc, attr_key) p from tr) z where p <= 8 group by 1),
    base as (select root, array_agg(distinct app_id) apps, array_agg(distinct store_id) stores, count(distinct concept_id) games from ap group by 1),
    rl as (select root, min(d) f, max(d) filter (where d <= current_date) l, count(*) filter (where d between current_date - 365 and current_date) y1, count(*) filter (where d between current_date - 1095 and current_date) y3 from rel group by 1),
    ch as (select rk.root, count(*) n, min(best) best, count(*) filter (where best <= 25) t25, count(*) filter (where now) now,
                  count(*) filter (where rel.d >= current_date - 365) fresh from rk join rel using (root, concept_id) group by 1),
    ct as (select root, array_agg(distinct x order by x) c from rk, unnest(rk.c) x group by 1),
    ac as (select c.root, jsonb_agg(jsonb_build_object('account_id', a.account_id, 'store', a.store_id, 'name', a.name, 'games', a.games, 'id_known', a.account_key like 'id:%') order by a.games desc, a.account_id) j,
                  (array_agg(a.name order by a.games desc, (a.store_id = 'apple_app_store') desc, a.account_id))[1] nm from comp c join company_accounts a using (account_id) group by 1)
    select b.root, ac.nm, ac.j, (select min(c.root) from company_relations r join comp c on c.account_id = r.a join comp k on k.account_id = r.b
                                 where r.kind = 'parent_of' and r.status = 'confirmed' and k.root = b.root),
           b.apps, b.games, b.stores, coalesce(ct.c, '{}'), coalesce(gj.j, '[]'), coalesce(tj.j, '[]'), rl.f, rl.l, rl.y1, round(rl.y3 / 3.0, 2),
           coalesce(ch.n, 0), ch.best, coalesce(ch.t25, 0), coalesce(ch.now, 0), coalesce(ch.fresh, 0), case when gj.t >= 3 then round(gj.div::numeric, 3) end,
           b.games <= (cfg->>'company_small_games')::int and coalesce(ch.best <= (cfg->>'company_strong_rank')::int, false) and coalesce(cardinality(ct.c), 0) >= (cfg->>'company_strong_countries')::int, now()
    from base b join ac using (root) join rl using (root) left join gj using (root) left join tj using (root) left join ch using (root) left join ct using (root);
    get diagnostics built = row_count;
    analyze company_stats;
    return jsonb_build_object('companies', built, 'accounts', (select count(*) from company_accounts where games > 0), 'renamed_to_id', moved,
        'with_store_id', (select count(*) from company_accounts where games > 0 and account_key like 'id:%'),
        'joined', (select count(*) from company_stats where jsonb_array_length(accounts) > 1), 'suggested', (select count(*) from company_relations where status = 'suggested'));
end $$;

create function company_decide(payload jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare n int; v text := payload->>'decision';
begin
    if not can_review_intel() then raise exception 'not allowed to review companies' using errcode = '42501'; end if;
    if payload ? 'relation_id' then
        if v not in ('confirmed', 'rejected') then raise exception 'decision must be confirmed or rejected' using errcode = '22023'; end if;
        update company_relations set status = v, decided_at = now(), decided_by = auth.uid() where relation_id = (payload->>'relation_id')::int;
        get diagnostics n = row_count;
    else                                   -- a relation a person knows about; the note says from where
        if length(coalesce(trim(payload->>'note'), '')) < 5 then raise exception 'say where this is known from' using errcode = '22023'; end if;
        insert into company_relations (a, b, kind, status, method, evidence, decided_at, decided_by)
        values (case when payload->>'kind' = 'same_company' then least((payload->>'a')::int, (payload->>'b')::int) else (payload->>'a')::int end,
                case when payload->>'kind' = 'same_company' then greatest((payload->>'a')::int, (payload->>'b')::int) else (payload->>'b')::int end,
                payload->>'kind', 'confirmed', 'manual', jsonb_build_object('note', left(payload->>'note', 500)), now(), auth.uid())
        on conflict (a, b, kind) do update set status = 'confirmed', evidence = company_relations.evidence || excluded.evidence, decided_at = now(), decided_by = auth.uid();
        n := 1;
    end if;
    return jsonb_build_object('saved', n);
end $$;

-- the open questions, with the names and games to look at
create view company_relations_open with (security_invoker = true) as
select r.relation_id, r.kind, r.method, r.evidence, r.a, x.name a_name, x.store_id a_store, x.games a_games, r.b, y.name b_name, y.store_id b_store, y.games b_games
from company_relations r join company_accounts x on x.account_id = r.a join company_accounts y on y.account_id = r.b where r.status = 'suggested';

-- ---------------------------------------------------------------------------
-- 3. Access
-- ---------------------------------------------------------------------------
do $$
declare t text; svc boolean := exists (select 1 from pg_roles where rolname = 'service_role');
begin
    foreach t in array array['discovery_cohorts', 'app_cohorts', 'discovery_log', 'app_developer_ids', 'company_accounts', 'app_accounts', 'company_relations', 'company_stats'] loop
        execute format('alter table %I enable row level security', t);
        execute format('create policy dashboard_read on %I for select to authenticated using ((select is_dashboard_user()))', t);
    end loop;
    foreach t in array array['discovery_cohorts', 'app_cohorts', 'discovery_log', 'app_developer_ids', 'company_accounts', 'app_accounts', 'company_relations', 'company_stats',
                             'app_first_cohort', 'discovery_only_apps', 'company_relations_open'] loop
        execute format('revoke all on %I from public, anon, authenticated', t);
        execute format('grant select on %I to authenticated', t);
        if svc then execute format('grant select on %I to service_role', t); end if;
    end loop;
    revoke all on function cohort_refresh(jsonb), ingest_related(jsonb), related_due(jsonb), store_developer_ids(jsonb), company_refresh(jsonb), company_decide(jsonb) from public, anon, authenticated;
    grant execute on function company_decide(jsonb) to authenticated;
    if svc then grant execute on function cohort_refresh(jsonb), ingest_related(jsonb), related_due(jsonb), store_developer_ids(jsonb), company_refresh(jsonb) to service_role; end if;
end $$;

commit;
