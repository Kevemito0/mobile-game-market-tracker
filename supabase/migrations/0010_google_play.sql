-- 0010: Google Play detail pages, Google's editorial game lists, and verified iOS <-> Android links.
--
-- Google Play charts (Top Free / Grossing / Paid) are NOT collectable: the store fills them through
-- /_/ which robots.txt disallows, and Google offers no public charts API. Nothing here stores or
-- estimates a Play rank. The editorial lists keep the order the store shows them in; that order is
-- a display position, never a ranking.
begin;

insert into sources (source_id, name, method, enabled, notes) values
  ('google_play_featured', 'Google Play editorial game lists', 'public_html', true,
   'Collections on /store/apps/category/GAME (pre-registration, open beta, live events, made in ...). Display order, not a ranking')
on conflict (source_id) do nothing;
update sources set notes = 'Detail pages: metadata, media, install range. Charts are not collectable (robots.txt disallows /_/)'
 where source_id = 'google_play_details';

-- ---------------------------------------------------------------------------
-- 1. Editorial collections
-- ---------------------------------------------------------------------------
create table featured_pages (
    page_id        bigserial primary key,
    run_id         bigint references collection_runs (run_id),
    store_id       text not null references stores (store_id),
    country        text not null,
    collected_at   timestamptz not null,
    status         text not null check (status in ('ok', 'failed')),
    error          text,
    unique (run_id, store_id, country)
);

create table featured_collections (
    collection_id  bigserial primary key,
    page_id        bigint not null references featured_pages (page_id) on delete cascade,
    collection_key text not null,           -- Google's own key, e.g. promotion_..._pre_registration_games
    kind           text not null check (kind in ('pre_registration', 'early_access', 'live_events',
                                                  'made_in_country', 'new', 'editorial')),
    title          text not null,           -- as shown, e.g. 'Made in Turkey'
    subtitle       text,
    position       int not null,            -- order of the collection on the page
    unique (page_id, collection_key)
);

create table featured_entries (
    collection_id  bigint not null references featured_collections (collection_id) on delete cascade,
    position       int not null check (position > 0),   -- display order inside the collection, not a rank
    app_id         bigint not null references apps (app_id),
    name           text,
    primary key (collection_id, position)
);
create index featured_entries_app on featured_entries (app_id);
create index featured_pages_country on featured_pages (store_id, country, collected_at desc);

-- payload: {run_id, store_id, country, collected_at, status, error,
--           collections: [{key, kind, title, subtitle, items: [{store_app_id, name}]}]}
create or replace function ingest_featured(payload jsonb) returns jsonb
language plpgsql as $$
declare
    v_page bigint; v_col bigint; c jsonb; it jsonb; v_app bigint; v_seen timestamptz;
    v_cols int := 0; v_entries int := 0; v_pos int; v_cpos int := 0;
begin
    v_seen := (payload->>'collected_at')::timestamptz;
    insert into featured_pages (run_id, store_id, country, collected_at, status, error)
    values ((payload->>'run_id')::bigint, payload->>'store_id', lower(payload->>'country'), v_seen,
            coalesce(payload->>'status', 'ok'), payload->>'error')
    on conflict (run_id, store_id, country) do update set collected_at = excluded.collected_at,
        status = excluded.status, error = excluded.error
    returning page_id into v_page;
    delete from featured_collections where page_id = v_page;
    for c in select * from jsonb_array_elements(coalesce(payload->'collections', '[]'::jsonb)) loop
        continue when coalesce(c->>'title', '') = '' or jsonb_array_length(coalesce(c->'items', '[]'::jsonb)) = 0;
        v_cpos := v_cpos + 1;
        insert into featured_collections (page_id, collection_key, kind, title, subtitle, position)
        values (v_page, coalesce(c->>'key', c->>'title'), coalesce(c->>'kind', 'editorial'), c->>'title', c->>'subtitle', v_cpos)
        on conflict (page_id, collection_key) do nothing
        returning collection_id into v_col;
        continue when v_col is null;
        v_cols := v_cols + 1;
        v_pos := 0;
        for it in select * from jsonb_array_elements(c->'items') loop
            continue when coalesce(it->>'store_app_id', '') = '';
            insert into apps (store_id, store_app_id, first_seen_at, last_seen_at)
            values (payload->>'store_id', it->>'store_app_id', v_seen, v_seen)
            on conflict (store_id, store_app_id) do update set last_seen_at = greatest(apps.last_seen_at, excluded.last_seen_at)
            returning app_id into v_app;
            v_pos := v_pos + 1;
            insert into featured_entries (collection_id, position, app_id, name)
            values (v_col, v_pos, v_app, it->>'name') on conflict do nothing;
            v_entries := v_entries + 1;
        end loop;
    end loop;
    return jsonb_build_object('page_id', v_page, 'collections', v_cols, 'entries', v_entries);
end $$;

-- latest successful page per store/country, with its collections and games
create view featured_latest with (security_invoker = true) as
with latest as (
    select distinct on (store_id, country) page_id, store_id, country, collected_at
    from featured_pages where status = 'ok'
    order by store_id, country, collected_at desc
)
select l.store_id, l.country, l.collected_at, c.collection_id, c.collection_key, c.kind, c.title, c.subtitle,
       c.position as collection_position, e.position, e.app_id, e.name, a.store_app_id
from latest l
join featured_collections c on c.page_id = l.page_id
join featured_entries e on e.collection_id = c.collection_id
join apps a on a.app_id = e.app_id;

-- ---------------------------------------------------------------------------
-- 2. iOS <-> Android links
-- ---------------------------------------------------------------------------
create table store_probes (
    apple_app_id   bigint primary key references apps (app_id),
    bundle_id      text,
    outcome        text not null check (outcome in ('found', 'not_found', 'invalid_id')),
    country        text,
    checked_at     timestamptz not null default now()
);

create table cross_store_links (
    link_id        bigserial primary key,
    apple_app_id   bigint not null references apps (app_id),
    play_app_id    bigint not null references apps (app_id),
    -- verified: identical identifier + an independent confirmation (collector);
    -- candidate: identical identifier only, never used in comparisons;
    -- verified_manual / rejected_manual: decided by a dashboard importer
    status         text not null check (status in ('verified', 'candidate', 'verified_manual', 'rejected_manual')),
    method         text not null,
    evidence       jsonb not null default '{}',
    first_checked_at timestamptz not null default now(),
    checked_at     timestamptz not null default now(),
    decided_by     uuid,
    unique (apple_app_id, play_app_id)
);
create index cross_store_links_play on cross_store_links (play_app_id);

-- payload: {rows: [{apple_app_id, bundle_id, outcome, country, play_app_id?, status?, evidence?}]}
create or replace function store_play_probes(payload jsonb) returns jsonb
language plpgsql as $$
declare r jsonb; v_play bigint; v_n int := 0; v_ver int := 0; v_cand int := 0;
begin
    for r in select * from jsonb_array_elements(coalesce(payload->'rows', '[]'::jsonb)) loop
        continue when not exists (select 1 from apps where app_id = (r->>'apple_app_id')::bigint and store_id = 'apple_app_store');
        insert into store_probes (apple_app_id, bundle_id, outcome, country, checked_at)
        values ((r->>'apple_app_id')::bigint, r->>'bundle_id', r->>'outcome', r->>'country', now())
        on conflict (apple_app_id) do update set bundle_id = excluded.bundle_id, outcome = excluded.outcome,
            country = excluded.country, checked_at = excluded.checked_at;
        v_n := v_n + 1;
        continue when r->>'outcome' <> 'found';
        -- the identifier must really be the same on both sides
        continue when r->>'play_app_id' is distinct from r->>'bundle_id';
        select app_id into v_play from apps where store_id = 'google_play' and store_app_id = r->>'play_app_id';
        continue when v_play is null;
        insert into cross_store_links (apple_app_id, play_app_id, status, method, evidence)
        values ((r->>'apple_app_id')::bigint, v_play,
                case when r->>'status' = 'verified' then 'verified' else 'candidate' end,
                'bundle_id_equals_package', coalesce(r->'evidence', '{}'::jsonb))
        on conflict (apple_app_id, play_app_id) do update
            set status = case when cross_store_links.status in ('verified_manual', 'rejected_manual')
                              then cross_store_links.status else excluded.status end,
                evidence = excluded.evidence, checked_at = now();
        if r->>'status' = 'verified' then v_ver := v_ver + 1; else v_cand := v_cand + 1; end if;
    end loop;
    return jsonb_build_object('probes', v_n, 'verified', v_ver, 'candidates', v_cand);
end $$;

-- iOS games not probed yet (or not found more than 30 days ago), best chart position first.
-- Country: the storefront where the game charts best, among those Play also serves.
create or replace function play_probe_queue(payload jsonb) returns jsonb
language sql stable as $$
    with best as (
        select e.app_id, min(e.rank) as best_rank,
               (array_agg(c.country order by e.rank))[1] as country
        from chart_entries e
        join chart_snapshots cs on cs.snapshot_id = e.snapshot_id
        join charts c on c.chart_id = cs.chart_id
        where c.store_id = 'apple_app_store' and c.country <> 'cn'   -- Google Play is not available in mainland China
          and cs.collected_at > now() - interval '30 days'
        group by e.app_id
    ), cand as (
        select b.app_id, b.best_rank, b.country,
               (select s.raw->>'bundleId' from app_snapshots s where s.app_id = b.app_id and s.raw ? 'bundleId'
                 order by s.collected_at desc limit 1) as bundle_id,
               (select s.raw->>'bundle_id' from app_snapshots s where s.app_id = b.app_id and s.raw ? 'bundle_id'
                 order by s.collected_at desc limit 1) as bundle_id_rss,
               (select s.raw->>'sellerName' from app_snapshots s where s.app_id = b.app_id and s.raw ? 'sellerName'
                 order by s.collected_at desc limit 1) as seller,
               (select s.raw->>'sellerUrl' from app_snapshots s where s.app_id = b.app_id and s.raw ? 'sellerUrl'
                 order by s.collected_at desc limit 1) as seller_url,
               (select s.name from app_snapshots s where s.app_id = b.app_id and s.name is not null
                 order by (s.country = 'us') desc, s.collected_at desc limit 1) as name,
               (select s.developer from app_snapshots s where s.app_id = b.app_id and s.developer is not null
                 order by s.collected_at desc limit 1) as developer
        from best b
        left join store_probes p on p.apple_app_id = b.app_id
        where p.apple_app_id is null or (p.outcome = 'not_found' and p.checked_at < now() - interval '30 days')
    )
    select coalesce(jsonb_agg(jsonb_build_object(
               'apple_app_id', app_id, 'bundle_id', coalesce(bundle_id, bundle_id_rss), 'country', country,
               'name', name, 'developer', developer, 'seller', seller, 'seller_url', seller_url)
             order by best_rank, app_id), '[]'::jsonb)
    from (select * from cand where coalesce(bundle_id, bundle_id_rss) is not null
          order by best_rank, app_id limit greatest(1, least(coalesce((payload->>'limit')::int, 100), 500))) q
$$;

-- Play apps whose detail page is missing or older than `days`. Featured ones first, then linked ones.
create or replace function play_details_due(payload jsonb) returns jsonb
language sql stable as $$
    with ids as (
        select a.app_id, a.store_app_id,
               (a.store_app_id in (select jsonb_array_elements_text(coalesce(payload->'featured', '[]'::jsonb)))) as featured,
               (select max(s.collected_at) from app_snapshots s where s.app_id = a.app_id and s.source_id = 'google_play_details') as last_details,
               (select max(m.collected_at) from app_metrics m where m.app_id = a.app_id and m.source_id = 'google_play_details') as last_metrics,
               (select s.country from app_snapshots s where s.app_id = a.app_id and s.source_id = 'google_play_details'
                 order by s.collected_at desc limit 1) as country
        from apps a
        where a.store_id = 'google_play'
          and (a.store_app_id in (select jsonb_array_elements_text(coalesce(payload->'featured', '[]'::jsonb)))
               or exists (select 1 from cross_store_links l where l.play_app_id = a.app_id and l.status in ('verified', 'verified_manual'))
               or exists (select 1 from featured_entries e where e.app_id = a.app_id))
    )
    select coalesce(jsonb_agg(jsonb_build_object('store_app_id', store_app_id, 'country', country)
             order by featured desc, greatest(last_details, last_metrics) nulls first), '[]'::jsonb)
    from (select * from ids
          where greatest(last_details, last_metrics) is null
             or greatest(last_details, last_metrics) < now() - make_interval(days => coalesce((payload->>'days')::int, 7))
          order by featured desc, greatest(last_details, last_metrics) nulls first
          limit greatest(1, least(coalesce((payload->>'limit')::int, 100), 500))) q
$$;

-- A dashboard importer confirms or rejects a link (e.g. a 'candidate', or a pair the collector
-- cannot see because the ids differ). Both apps must exist; the decision is recorded.
-- payload: {apple_store_app_id, play_store_app_id, status: 'verified_manual' | 'rejected_manual', note}
create or replace function set_cross_store_link(payload jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_apple bigint; v_play bigint; v_status text := payload->>'status';
begin
    if not exists (select 1 from dashboard_users where user_id = auth.uid() and can_import_external) then
        raise exception 'not allowed: only dashboard users with import rights can confirm links' using errcode = '42501';
    end if;
    if v_status not in ('verified_manual', 'rejected_manual') then
        raise exception 'status must be verified_manual or rejected_manual';
    end if;
    select app_id into v_apple from apps where store_id = 'apple_app_store' and store_app_id = payload->>'apple_store_app_id';
    select app_id into v_play from apps where store_id = 'google_play' and store_app_id = payload->>'play_store_app_id';
    if v_apple is null or v_play is null then
        raise exception 'both games must already be in the database (App Store id %, Google Play package %)',
            payload->>'apple_store_app_id', payload->>'play_store_app_id';
    end if;
    insert into cross_store_links (apple_app_id, play_app_id, status, method, evidence, decided_by)
    values (v_apple, v_play, v_status, 'manual', jsonb_build_object('note', left(payload->>'note', 500)), auth.uid())
    on conflict (apple_app_id, play_app_id) do update
        set status = excluded.status, decided_by = excluded.decided_by, checked_at = now(),
            evidence = cross_store_links.evidence || jsonb_build_object('manual_note', left(payload->>'note', 500));
    return jsonb_build_object('apple_app_id', v_apple, 'play_app_id', v_play, 'status', v_status);
end $$;

-- ---------------------------------------------------------------------------
-- 3. Read views
-- ---------------------------------------------------------------------------

-- latest Google Play detail snapshot per app (one row per app)
create view play_latest with (security_invoker = true) as
select distinct on (s.app_id) s.app_id, a.store_app_id, s.name, s.developer, s.genre, s.genre_id, s.tags,
       s.release_date, s.raw->>'updated' as updated_raw, s.rating, s.rating_count, s.review_count,
       s.price, s.currency, s.estimates->>'installs' as installs,
       nullif(s.estimates->>'installs_min', '')::bigint as installs_min,
       s.raw->>'content_rating' as content_rating, s.country as details_country, s.collected_at, s.store_url
from app_snapshots s join apps a on a.app_id = s.app_id
where a.store_id = 'google_play' and s.source_id = 'google_play_details'
order by s.app_id, s.collected_at desc;

-- links usable in comparisons (verified by the collector or by a person) with both sides' basics
create view cross_store_games with (security_invoker = true) as
select l.apple_app_id, l.play_app_id, l.status, l.method, l.evidence, l.checked_at,
       ap.store_app_id as apple_store_app_id, pa.store_app_id as play_store_app_id,
       (select s.name from app_snapshots s where s.app_id = l.apple_app_id and s.name is not null
         order by (s.country = 'us') desc, s.collected_at desc limit 1) as apple_name,
       (select s.genre from app_snapshots s where s.app_id = l.apple_app_id and s.genre is not null
         order by (s.country = 'us') desc, s.collected_at desc limit 1) as apple_genre,
       p.name as play_name, p.genre as play_genre, p.tags as play_tags, p.installs, p.installs_min,
       p.rating as play_rating, p.rating_count as play_rating_count, p.release_date as play_release_date
from cross_store_links l
join apps ap on ap.app_id = l.apple_app_id
join apps pa on pa.app_id = l.play_app_id
left join play_latest p on p.app_id = l.play_app_id
where l.status in ('verified', 'verified_manual');

-- coverage: for each App Store country/chart, how many of today's games we looked up on Google Play
-- and how many have a verified Android version. Not a Play ranking.
create view ios_chart_play_coverage with (security_invoker = true) as
with latest as (
    select distinct on (cs.chart_id) cs.snapshot_id, cs.chart_id, c.country, c.chart_type, cs.collected_at
    from chart_snapshots cs join charts c on c.chart_id = cs.chart_id
    where c.store_id = 'apple_app_store' and cs.status in ('ok', 'partial')
    order by cs.chart_id, cs.collected_at desc
)
select l.chart_id, l.country, l.chart_type, l.collected_at,
       count(*) as games,
       count(p.apple_app_id) as looked_up,
       count(*) filter (where exists (select 1 from cross_store_links x where x.apple_app_id = e.app_id
                                       and x.status in ('verified', 'verified_manual'))) as on_play_verified,
       count(*) filter (where exists (select 1 from cross_store_links x where x.apple_app_id = e.app_id
                                       and x.status = 'candidate')) as candidates
from latest l
join chart_entries e on e.snapshot_id = l.snapshot_id
left join store_probes p on p.apple_app_id = e.app_id
group by l.chart_id, l.country, l.chart_type, l.collected_at;

-- ---------------------------------------------------------------------------
-- 4. Access
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
    foreach t in array array['featured_pages', 'featured_collections', 'featured_entries', 'store_probes', 'cross_store_links'] loop
        execute format('alter table %I enable row level security', t);
        execute format('create policy dashboard_read on %I for select to authenticated using ((select is_dashboard_user()))', t);
        execute format('revoke all on %I from anon, authenticated', t);
        execute format('grant select on %I to authenticated', t);
    end loop;
    foreach t in array array['featured_latest', 'play_latest', 'cross_store_games', 'ios_chart_play_coverage'] loop
        execute format('revoke all on %I from anon, authenticated', t);
        execute format('grant select on %I to authenticated', t);
    end loop;
    if exists (select 1 from pg_roles where rolname = 'service_role') then
        grant execute on function ingest_featured(jsonb), store_play_probes(jsonb), play_probe_queue(jsonb),
            play_details_due(jsonb) to service_role;
        grant select, insert, update, delete on featured_pages, featured_collections, featured_entries,
            store_probes, cross_store_links to service_role;
        grant usage on sequence featured_pages_page_id_seq, featured_collections_collection_id_seq,
            cross_store_links_link_id_seq to service_role;
    end if;
end $$;

revoke all on function ingest_featured(jsonb), store_play_probes(jsonb), play_probe_queue(jsonb),
    play_details_due(jsonb), set_cross_store_link(jsonb) from public, anon, authenticated;
grant execute on function set_cross_store_link(jsonb) to authenticated;

commit;
