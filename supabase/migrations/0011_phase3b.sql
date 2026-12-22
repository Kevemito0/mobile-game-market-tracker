-- 0011 (Phase 3B): canonical game names, description coverage, external identity suggestions,
-- store tags, similar games, release calendar and date verification, genre intelligence.
--
-- Rules carried over: store data stays as the store gave it; every derived value says what it is
-- based on; nothing is matched by title alone without a person confirming it.
begin;

-- ---------------------------------------------------------------------------
-- 1. Canonical names (one stable name per game) and localized titles per storefront
-- ---------------------------------------------------------------------------
-- Before: the "original" name was the latest listing from any storefront, so a game could show
-- its Korean title on the detail page. Now the canonical name is chosen by a fixed order:
--   1 US App Store listing, 2 UK App Store listing, 3 Google Play listing (fetched in English),
--   4 another Latin-script listing (fixed storefront order), 5 a China listing in Chinese
--   (shown with an official English name or a labelled machine translation), 6 anything else.
-- Every storefront's own title is kept in app_localized_names.
create or replace function name_script_rank(t text) returns int
language sql immutable as $$
    select case when t ~ '[\u0370-\u1fff\u3000-\u9fff\uac00-\ud7af\uf900-\ufaff]' then 1 else 0 end
$$;

create or replace view app_names_en with (security_invoker = true) as
with ranked as (
    select distinct on (l.app_id) l.app_id, l.name, l.country, l.store_id,
           case when l.store_id = 'apple_app_store' and l.country = 'us' and name_script_rank(l.name) = 0 then 1
                when l.store_id = 'apple_app_store' and l.country = 'gb' and name_script_rank(l.name) = 0 then 2
                when l.store_id = 'google_play' and name_script_rank(l.name) = 0 then 3
                when name_script_rank(l.name) = 0 then 4
                when l.country = 'cn' and is_chinese(l.name) then 5
                else 6 end as pri
    from analytics_app_latest l
    where l.name is not null
    order by l.app_id,
             case when l.store_id = 'apple_app_store' and l.country = 'us' and name_script_rank(l.name) = 0 then 1
                  when l.store_id = 'apple_app_store' and l.country = 'gb' and name_script_rank(l.name) = 0 then 2
                  when l.store_id = 'google_play' and name_script_rank(l.name) = 0 then 3
                  when name_script_rank(l.name) = 0 then 4
                  when l.country = 'cn' and is_chinese(l.name) then 5
                  else 6 end,
             array_position(array['us','gb','tr','de','fr','es','it','in','br','jp','kr','cn'], l.country::text) nulls last,
             (l.source_id in ('apple_lookup', 'google_play_details', 'taptap_html')) desc,
             l.collected_at desc
),
official as (
    select distinct on (l.app_id) l.app_id, l.name, l.country, l.collected_at
    from analytics_app_latest l
    where l.store_id = 'apple_app_store' and l.country in ('us', 'gb') and l.name is not null and not has_cjk(l.name)
    order by l.app_id, (l.country = 'us') desc, l.collected_at desc
)
select a.app_id, a.store_id, lt.name as original_name, (lt.pri = 5) as original_is_chinese,
       o.name as official_en_name, o.country as official_en_storefront,
       tr.tgt_text as machine_en_name, tr.method as machine_method, tr.engine as machine_engine,
       case when lt.pri <> 5 then lt.name else coalesce(o.name, tr.tgt_text) end as en_name,
       case when lt.pri <> 5 then 'original'
            when o.name is not null then 'official_store_listing'
            when tr.tgt_text is not null then tr.method
            else 'none' end as en_name_basis,
       lt.name as canonical_name,
       case lt.pri when 1 then 'us_app_store' when 2 then 'uk_app_store' when 3 then 'google_play_english'
                   when 4 then 'latin_script_listing' when 5 then 'china_listing' else 'other_listing' end as canonical_basis,
       lt.country as canonical_country
from apps a
join ranked lt on lt.app_id = a.app_id
left join official o on o.app_id = a.app_id
left join text_translations tr on tr.src_lang = 'zh' and tr.tgt_lang = 'en' and tr.src_hash = md5(lt.name);

create view app_localized_names with (security_invoker = true) as
select distinct on (l.app_id, l.country, l.name) l.app_id, l.store_id, l.country, l.name, l.collected_at
from analytics_app_latest l
where l.name is not null
order by l.app_id, l.country, l.name, l.collected_at desc;

-- ---------------------------------------------------------------------------
-- 2. Descriptions: keep the store text in any language (lang 'und' = not identified)
-- ---------------------------------------------------------------------------
do $$ declare c text; begin
    for c in select conname from pg_constraint where conrelid = 'app_texts'::regclass and contype = 'c'
              and pg_get_constraintdef(oid) like '%lang%' loop
        execute format('alter table app_texts drop constraint %I', c);
    end loop;
end $$;
alter table app_texts add constraint app_texts_lang check (lang ~ '^[a-z]{2}$' or lang = 'und');

-- one fallback text per app is enough: a description in another language (ko, ja, 'und') is only
-- added when the app has no description at all
create or replace function ingest_app_assets(payload jsonb) returns jsonb
language plpgsql as $$
declare
    r jsonb; m jsonb; t jsonb; v_app bigint; v_media int := 0; v_texts int := 0;
begin
    for r in select * from jsonb_array_elements(coalesce(payload->'rows', '[]'::jsonb)) loop
        select app_id into v_app from apps where store_id = r->>'store_id' and store_app_id = r->>'store_app_id';
        continue when v_app is null;
        for m in select * from jsonb_array_elements(coalesce(r->'media', '[]'::jsonb)) loop
            continue when coalesce(m->>'url', '') !~ '^https://';
            insert into app_media (app_id, kind, url, position, country, source_id, first_seen_at, last_seen_at)
            values (v_app, m->>'kind', m->>'url', coalesce((m->>'position')::int, 0), r->>'country', r->>'source_id',
                    (r->>'collected_at')::timestamptz, (r->>'collected_at')::timestamptz)
            on conflict (app_id, kind, url) do update set last_seen_at = excluded.last_seen_at, position = excluded.position;
            v_media := v_media + 1;
        end loop;
        for t in select * from jsonb_array_elements(coalesce(r->'texts', '[]'::jsonb)) loop
            continue when coalesce(trim(t->>'body'), '') = '';
            continue when t->>'lang' not in ('en', 'zh') and exists (select 1 from app_texts x where x.app_id = v_app and x.field = t->>'field');
            insert into app_texts (app_id, field, lang, body, country, source_id, content_hash, collected_at)
            values (v_app, t->>'field', t->>'lang', t->>'body', r->>'country', r->>'source_id', md5(t->>'body'),
                    (r->>'collected_at')::timestamptz)
            on conflict (app_id, field, lang, content_hash) do nothing;
            v_texts := v_texts + 1;
        end loop;
    end loop;
    return jsonb_build_object('media', v_media, 'texts', v_texts);
end $$;

-- best available description per app: English, then Chinese (with its translation view), then any
create view app_description_any with (security_invoker = true) as
select distinct on (t.app_id) t.app_id, t.lang, t.body, t.country, t.source_id, t.collected_at
from app_texts t where t.field = 'description'
order by t.app_id, case t.lang when 'en' then 0 when 'zh' then 1 else 2 end, (t.country in ('us', 'gb')) desc, t.collected_at desc;

create table description_attempts (
    app_id       bigint not null references apps (app_id),
    country      text not null,
    attempted_at timestamptz not null default now(),
    primary key (app_id, country)
);

-- App Store games without any description, best chart position first. Looked up in the US
-- storefront first (English text); a game the US store did not describe within 30 days is then
-- looked up where it charts. One attempt per storefront per week at most.
create or replace function apple_description_queue(payload jsonb) returns jsonb
language sql stable as $$
    with charted as (
        select e.app_id, min(e.rank) as best_rank,
               (array_agg(c.country order by (c.country in ('us', 'gb')) desc, e.rank))[1] as chart_country
        from chart_entries e
        join chart_snapshots cs on cs.snapshot_id = e.snapshot_id
        join charts c on c.chart_id = cs.chart_id
        where c.store_id = 'apple_app_store' and cs.collected_at > now() - interval '30 days'
        group by e.app_id
    ),
    best as (
        select c.app_id, c.best_rank,
               case when not exists (select 1 from description_attempts d where d.app_id = c.app_id and d.country = 'us'
                                       and d.attempted_at > now() - interval '30 days')
                    then 'us' else c.chart_country end as country
        from charted c
    )
    select coalesce(jsonb_agg(jsonb_build_object('store_app_id', q.store_app_id, 'country', q.country)
             order by q.best_rank), '[]'::jsonb)
    from (select a.store_app_id, b.country, b.best_rank from best b join apps a on a.app_id = b.app_id
          where not exists (select 1 from app_texts t where t.app_id = b.app_id and t.field = 'description')
            and not exists (select 1 from description_attempts d where d.app_id = b.app_id and d.country = b.country
                              and d.attempted_at > now() - interval '7 days')
          order by b.best_rank, b.app_id
          limit greatest(1, least(coalesce((payload->>'limit')::int, 400), 2000))) q
$$;

create or replace function record_description_attempts(payload jsonb) returns jsonb
language sql as $$
    insert into description_attempts (app_id, country, attempted_at)
    select a.app_id, payload->>'country', now() from apps a
    where a.store_id = payload->>'store_id' and a.store_app_id in (select jsonb_array_elements_text(payload->'ids'))
    on conflict (app_id, country) do update set attempted_at = excluded.attempted_at
    returning jsonb_build_object('recorded', 1)
$$;

-- coverage report for Data status
create view description_coverage with (security_invoker = true) as
select a.store_id, count(*) as apps,
       count(*) filter (where exists (select 1 from app_texts t where t.app_id = a.app_id and t.lang = 'en')) as english,
       count(*) filter (where exists (select 1 from app_texts t where t.app_id = a.app_id)) as any_language
from apps a group by a.store_id;

-- ---------------------------------------------------------------------------
-- 3. Genres: Google Play categories, one main genre per app, store tags as subgenres
-- ---------------------------------------------------------------------------
insert into genre_map (store_id, country, source_value, normalized_genre, basis) values
  ('google_play', null, 'GAME_ACTION', 'Action', 'store_genre_id'),
  ('google_play', null, 'GAME_ADVENTURE', 'Adventure', 'store_genre_id'),
  ('google_play', null, 'GAME_ARCADE', 'Arcade', 'store_genre_id'),
  ('google_play', null, 'GAME_BOARD', 'Board', 'store_genre_id'),
  ('google_play', null, 'GAME_CARD', 'Card', 'store_genre_id'),
  ('google_play', null, 'GAME_CASINO', 'Casino', 'store_genre_id'),
  ('google_play', null, 'GAME_CASUAL', 'Casual', 'store_genre_id'),
  ('google_play', null, 'GAME_EDUCATIONAL', 'Educational', 'store_genre_id'),
  ('google_play', null, 'GAME_MUSIC', 'Music', 'store_genre_id'),
  ('google_play', null, 'GAME_PUZZLE', 'Puzzle', 'store_genre_id'),
  ('google_play', null, 'GAME_RACING', 'Racing', 'store_genre_id'),
  ('google_play', null, 'GAME_ROLE_PLAYING', 'Role Playing', 'store_genre_id'),
  ('google_play', null, 'GAME_SIMULATION', 'Simulation', 'store_genre_id'),
  ('google_play', null, 'GAME_SPORTS', 'Sports', 'store_genre_id'),
  ('google_play', null, 'GAME_STRATEGY', 'Strategy', 'store_genre_id'),
  ('google_play', null, 'GAME_TRIVIA', 'Trivia', 'store_genre_id'),
  ('google_play', null, 'GAME_WORD', 'Word', 'store_genre_id')
on conflict do nothing;

-- one genre per app: the store's own main category mapped to the shared list (US/UK listing first)
create view app_genre_main with (security_invoker = true) as
select distinct on (x.app_id) x.app_id, x.store_id, x.original_genre, x.normalized_genre, x.basis
from (
    select g.app_id, g.store_id, g.original_genre, g.normalized_genre, g.mapping_basis as basis,
           (g.country in ('us', 'gb')) as pri
    from analytics_app_genre g where g.normalized_genre is not null
    union all
    select p.app_id, 'google_play', p.genre, m.normalized_genre, 'store_genre_id', true
    from play_latest p join genre_map m on m.store_id = 'google_play' and m.country is null and m.source_value = p.genre_id
) x
order by x.app_id, x.pri desc;

-- store tags in English where the store gives them in English. Google Play: descriptor chips;
-- App Store: genre names on the US/UK listing; TapTap: tags with their cached (labelled) translation.
create view app_tags with (security_invoker = true) as
select distinct x.app_id, x.tag, lower(x.tag) as tag_key, x.source
from (
    select p.app_id, unnest(p.tags) as tag, 'google_play_tag' as source from play_latest p
    union all
    select l.app_id, unnest(l.tags), 'app_store_genre' from analytics_app_latest l
    where l.store_id = 'apple_app_store' and l.source_id = 'apple_lookup' and l.country in ('us', 'gb')
    union all
    select l.app_id, coalesce(lt.en, t.tag), case when lt.en is null then 'taptap_tag' else 'taptap_tag_machine_en' end
    from analytics_app_latest l cross join unnest(l.tags) t(tag)
    left join label_translations lt on lt.label = t.tag
    where l.store_id = 'taptap_cn'
) x
where x.tag is not null and lower(x.tag) not in ('games', 'game', 'entertainment', '游戏');

-- subgenres: the store tags of the games in each main genre (tags equal to the genre itself left out)
create view genre_subgenres with (security_invoker = true) as
select g.normalized_genre, t.tag, t.source, count(distinct t.app_id) as games
from app_genre_main g join app_tags t on t.app_id = g.app_id
where lower(t.tag) <> lower(g.normalized_genre) and lower(t.tag) <> lower(coalesce(g.original_genre, ''))
group by g.normalized_genre, t.tag, t.source;

-- ---------------------------------------------------------------------------
-- 4. Similar games: shared store tags (and main genre), with the reasons
-- ---------------------------------------------------------------------------
create or replace function similar_games(payload jsonb) returns table (
    app_id bigint, shared_tags text[], shared_count int, score numeric, same_genre boolean)
language sql stable as $$
    with me as (
        select (payload->>'app_id')::bigint as app_id
        union select l.play_app_id from cross_store_links l where l.apple_app_id = (payload->>'app_id')::bigint and l.status in ('verified', 'verified_manual')
        union select l.apple_app_id from cross_store_links l where l.play_app_id = (payload->>'app_id')::bigint and l.status in ('verified', 'verified_manual')
    ),
    mytags as (select distinct t.tag_key, t.tag from app_tags t where t.app_id in (select app_id from me)),
    mygenre as (select g.normalized_genre from app_genre_main g where g.app_id in (select app_id from me) limit 1),
    cand as (
        select t.app_id, array_agg(distinct m.tag) as shared, count(distinct t.tag_key)::int as n
        from app_tags t join mytags m on m.tag_key = t.tag_key
        where t.app_id not in (select app_id from me)
        group by t.app_id
    ),
    scored as (
        select c.app_id, c.shared, c.n,
               round(c.n::numeric / nullif((select count(*) from mytags) + (select count(distinct tag_key) from app_tags x where x.app_id = c.app_id) - c.n, 0), 3) as score,
               coalesce((select g.normalized_genre from app_genre_main g where g.app_id = c.app_id) = (select normalized_genre from mygenre), false) as same_genre,
               -- one row per game: a verified Android version folds into its iOS version
               coalesce((select l.apple_app_id from cross_store_links l where l.play_app_id = c.app_id and l.status in ('verified', 'verified_manual') limit 1), c.app_id) as game_key
        from cand c where c.n >= 2
    )
    select s.app_id, s.shared, s.n, s.score, s.same_genre
    from (select distinct on (game_key) * from scored order by game_key, score desc) s
    order by s.score desc, s.n desc, s.app_id
    limit greatest(1, least(coalesce((payload->>'limit')::int, 12), 50))
$$;

-- ---------------------------------------------------------------------------
-- 5. Core gameplay loop templates (configurable; shown as templates, never as facts about a game)
-- ---------------------------------------------------------------------------
create table loop_templates (
    tag_key   text primary key,               -- matches app_tags.tag_key or a mechanic key
    label     text not null,
    steps     text[] not null check (array_length(steps, 1) between 2 and 6),
    note      text
);
insert into loop_templates (tag_key, label, steps) values
  ('merge', 'Merge', array['Combine two identical items into a better one', 'Use the items to finish orders or tasks', 'Earn rewards and space to unlock new areas']),
  ('match3', 'Match-3', array['Clear a level by matching three or more tiles', 'Earn coins and stars', 'Spend them on boosters or decorating', 'Unlock the next levels']),
  ('match 3', 'Match-3', array['Clear a level by matching three or more tiles', 'Earn coins and stars', 'Spend them on boosters or decorating', 'Unlock the next levels']),
  ('idle', 'Idle', array['Set up producers that earn while you are away', 'Collect the earnings', 'Upgrade producers to earn faster', 'Reset (prestige) for a permanent bonus']),
  ('build & battle', 'Build & battle', array['Collect resources from your base', 'Upgrade buildings and train units', 'Attack other bases for loot', 'Defend your base and climb leagues']),
  ('tower defense', 'Tower defense', array['Place and upgrade towers along a path', 'Stop waves of enemies', 'Earn rewards to unlock stronger towers']),
  ('battle royale', 'Battle royale', array['Drop into a shrinking map with many players', 'Find gear and fight', 'Be the last one standing', 'Unlock cosmetics and passes']),
  ('tactical shooter', 'Tactical shooter', array['Join a short team match', 'Use loadouts and tactics to win rounds', 'Earn ranks and unlock gear']),
  ('roguelike', 'Roguelike', array['Start a short run from scratch', 'Pick random upgrades as you go', 'Lose the run and keep a little permanent progress', 'Try a stronger run']),
  ('gacha', 'Gacha', array['Earn or buy premium currency', 'Draw random characters or items', 'Level up and combine your best ones', 'Take on harder content']),
  ('hidden object', 'Hidden object', array['Search a busy scene for listed items', 'Earn stars and story progress', 'Unlock new scenes']),
  ('word', 'Word', array['Form words from given letters', 'Clear the level', 'Earn hints and unlock new packs']),
  ('solitaire', 'Solitaire', array['Clear the card layout', 'Earn coins and streak bonuses', 'Unlock new decks and levels']),
  ('sort', 'Sort puzzle', array['Move pieces so each tube or shelf holds one kind', 'Clear the level in few moves', 'Unlock harder layouts']),
  ('tycoon', 'Tycoon', array['Run a business that earns money', 'Reinvest in upgrades and staff', 'Expand to new locations']),
  ('life', 'Life simulation', array['Create and customise characters', 'Do daily activities and decorate', 'Unlock new places, items and stories']),
  ('racing', 'Racing', array['Race on a track against others', 'Earn money and parts', 'Upgrade or buy faster vehicles'])
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- 6. Release calendar and release date verification
-- ---------------------------------------------------------------------------
-- store release dates: the listing's own date (Apple: first release worldwide; Google Play: "Released on")
create view app_store_release as
select distinct on (l.app_id) l.app_id, l.store_id, l.release_date, l.country, l.source_id
from analytics_app_latest l
where l.release_date is not null
order by l.app_id, (l.source_id in ('apple_lookup', 'google_play_details', 'taptap_html')) desc, l.release_date;
alter view app_store_release set (security_invoker = true);

create view release_calendar with (security_invoker = true) as
select 'store_listing' as kind, sr.app_id, sr.store_id, coalesce(n.en_name, n.original_name) as title,
       sr.release_date as calendar_date, 'store_listing' as date_basis,
       case when sr.release_date > current_date then 'scheduled' else 'released' end as status,
       g.normalized_genre, a.first_seen_at::date as first_observed, null::bigint as release_id, null::text as region,
       (select min(s.best_rank) from analytics_game_stats s join charts c on c.chart_id = s.chart_id
         where s.app_id = sr.app_id and c.is_ranking) as best_rank
from app_store_release sr
join apps a on a.app_id = sr.app_id
left join app_names_en n on n.app_id = sr.app_id
left join app_genre_main g on g.app_id = sr.app_id
union all
select 'external_report', r.app_id, null, r.title, r.calendar_date, r.calendar_date_basis, r.status,
       g.normalized_genre, r.first_observed_in_db::date, r.release_id, r.release_region, null
from game_releases_full r left join app_genre_main g on g.app_id = r.app_id
union all
select distinct on (f.app_id) 'pre_registration', f.app_id, 'google_play', coalesce(p.name, f.name), null::date, 'no_date',
       'pre_registration', g.normalized_genre, a.first_seen_at::date, null, f.country, null
from featured_latest f join apps a on a.app_id = f.app_id
left join play_latest p on p.app_id = f.app_id
left join app_genre_main g on g.app_id = f.app_id
where f.kind = 'pre_registration';

-- How well a game's release date is supported. Platform launches can differ, so a different date on
-- the other store is shown as context, not as a conflict.
create view release_verification with (security_invoker = true) as
with pair as (
    select l.apple_app_id as a, l.play_app_id as b from cross_store_links l where l.status in ('verified', 'verified_manual')
    union all
    select l.play_app_id, l.apple_app_id from cross_store_links l where l.status in ('verified', 'verified_manual')
),
newlist as (   -- first day the game appeared in the store's own New Releases list
    select e.app_id, min(cs.collected_at)::date as first_in_new_list
    from chart_entries e join chart_snapshots cs on cs.snapshot_id = e.snapshot_id
    join charts c on c.chart_id = cs.chart_id where c.chart_type = 'new_releases'
    group by e.app_id
),
ext as (
    select r.app_id, array_agg(r.calendar_date order by r.calendar_date) as dates,
           array_agg(r.calendar_date_basis order by r.calendar_date) as bases
    from game_releases_full r where r.app_id is not null and r.calendar_date is not null group by r.app_id
)
select sr.app_id, sr.store_id, sr.release_date as store_date, o.release_date as other_store_date, o.store_id as other_store,
       nl.first_in_new_list, ext.dates as external_dates, ext.bases as external_bases, a.first_seen_at::date as first_observed,
       case
         when sr.release_date > current_date then 'scheduled'
         when ext.dates is not null and exists (select 1 from unnest(ext.dates) d where abs(d - sr.release_date) > 14) then 'differs_from_external'
         when ext.dates is not null then 'store_and_external_agree'
         when nl.first_in_new_list between sr.release_date and sr.release_date + 30 then 'store_and_new_list'
         else 'store_listing_only'
       end as verification
from app_store_release sr
join apps a on a.app_id = sr.app_id
left join pair p on p.a = sr.app_id
left join app_store_release o on o.app_id = p.b
left join newlist nl on nl.app_id = sr.app_id
left join ext on ext.app_id = sr.app_id;

-- new releases by genre: games we track (seen in a list we collect) with a store release date.
-- "Charted" = reached a ranking chart (not only a release list or an editorial list).
create view genre_release_stats with (security_invoker = true) as
select coalesce(c.normalized_genre, 'Unknown') as genre, c.store_id,
       count(*) filter (where c.calendar_date > current_date - 30 and c.calendar_date <= current_date) as released_30d,
       count(*) filter (where c.calendar_date > current_date - 60 and c.calendar_date <= current_date - 30) as released_prev_30d,
       count(*) filter (where c.calendar_date > current_date - 90 and c.calendar_date <= current_date) as released_90d,
       count(*) filter (where c.calendar_date > current_date - 90 and c.calendar_date <= current_date and c.best_rank is not null) as charted_90d,
       percentile_disc(0.5) within group (order by c.best_rank)
           filter (where c.calendar_date > current_date - 90 and c.calendar_date <= current_date and c.best_rank is not null) as median_best_rank_90d,
       count(*) filter (where c.status = 'scheduled') as scheduled
from release_calendar c
where c.kind = 'store_listing'
group by 1, 2;

-- ---------------------------------------------------------------------------
-- 7. External game names -> our games: suggestions, confirmed by a person
-- ---------------------------------------------------------------------------
create or replace function name_key(t text) returns text
language sql immutable as $$ select lower(regexp_replace(coalesce(t, ''), '[^[:alnum:]]+', '', 'g')) $$;

create table external_match_suggestions (
    suggestion_id bigint generated always as identity primary key,
    kind          text not null check (kind in ('metric', 'release')),
    target_name   text not null,                 -- the game name as the source wrote it
    app_id        bigint not null references apps (app_id),
    method        text not null check (method in ('exact_title', 'title_with_subtitle', 'title_and_publisher')),
    evidence      jsonb not null,
    status        text not null default 'open' check (status in ('open', 'confirmed', 'rejected')),
    created_at    timestamptz not null default now(),
    decided_at    timestamptz,
    unique (kind, target_name, app_id)
);

-- Candidates: our games whose official store title (any storefront) equals the source's name,
-- ignoring case and punctuation, or starts with it followed by ':' or ' - ' (a subtitle).
-- A name that fits several different games gives no suggestion. Nothing is linked here: the
-- sources give no store id, so every suggestion waits for a person to confirm it with the store id,
-- store title and developer shown ('title_and_publisher' = the release's publisher also appears in
-- the store's developer name, a stronger suggestion, still not a link).
create or replace function refresh_external_matches(payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql as $$
declare r record; v_new int := 0;
begin
    for r in
        with targets as (
            select distinct 'metric' as kind, m.game_name as name, null::text as publisher
            from external_metrics m where m.match_status = 'unmatched' and m.game_name is not null
            union
            select distinct 'release', g.title, g.publisher from game_releases g where g.match_status = 'unmatched'
        ),
        names as (select distinct n.app_id, n.name from app_localized_names n),
        hits as (
            select t.kind, t.name as target, t.publisher, n.app_id,
                   case when name_key(n.name) = name_key(t.name) then 'exact_title' else 'title_with_subtitle' end as method,
                   n.name as store_title
            from targets t join names n
              on name_key(n.name) = name_key(t.name)
              or lower(n.name) like lower(t.name) || ':%' or lower(n.name) like lower(t.name) || ' - %'
                 or lower(n.name) like lower(t.name) || ' – %'
            where length(name_key(t.name)) >= 4
        ),
        games as (    -- fold verified Android versions into their iOS game
            select h.*, coalesce((select l.apple_app_id from cross_store_links l where l.play_app_id = h.app_id
                                   and l.status in ('verified', 'verified_manual') limit 1), h.app_id) as game_key
            from hits h
        ),
        uniq as (
            select kind, target from games group by kind, target having count(distinct game_key) = 1
        )
        select g.*, (select string_agg(distinct s.developer, ' / ') from app_snapshots s where s.app_id = g.app_id and s.developer is not null) as developers
        from games g join uniq u using (kind, target)
    loop
        insert into external_match_suggestions (kind, target_name, app_id, method, evidence)
        values (r.kind, r.target, r.app_id,
                case when r.publisher is not null and r.developers is not null
                          and position(name_key(regexp_replace(r.publisher, '\(.*\)', '')) in name_key(r.developers)) > 0
                     then 'title_and_publisher' else r.method end,
                jsonb_build_object('store_title', r.store_title, 'developers', r.developers, 'publisher', r.publisher))
        on conflict (kind, target_name, app_id) do nothing;
        if found then v_new := v_new + 1; end if;
    end loop;
    return jsonb_build_object('new_suggestions', v_new);
end $$;

-- a person confirms (with the store id shown) or rejects a suggestion
create or replace function decide_external_match(payload jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare s external_match_suggestions; v_n int := 0;
begin
    if not can_import_external() then
        raise exception 'not authorized' using errcode = '42501';
    end if;
    select * into s from external_match_suggestions where suggestion_id = (payload->>'suggestion_id')::bigint and status = 'open';
    if s.suggestion_id is null then
        raise exception 'no open suggestion %', payload->>'suggestion_id' using errcode = '22023';
    end if;
    if payload->>'decision' = 'confirm' then
        if s.kind = 'metric' then
            update external_metrics set app_id = s.app_id, match_status = 'matched_verified'
            where game_name = s.target_name and match_status = 'unmatched';
        else
            update game_releases set app_id = s.app_id, match_status = 'matched_verified', updated_at = now()
            where title = s.target_name and match_status = 'unmatched';
        end if;
        get diagnostics v_n = row_count;
        update external_match_suggestions set status = 'confirmed', decided_at = now() where suggestion_id = s.suggestion_id;
        -- other open suggestions for the same name are now moot
        update external_match_suggestions set status = 'rejected', decided_at = now()
        where kind = s.kind and target_name = s.target_name and status = 'open';
    elsif payload->>'decision' = 'reject' then
        update external_match_suggestions set status = 'rejected', decided_at = now() where suggestion_id = s.suggestion_id;
    else
        raise exception 'decision must be confirm or reject' using errcode = '22023';
    end if;
    return jsonb_build_object('linked', v_n);
end $$;

create or replace function refresh_external_matches_now(payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
    if not can_import_external() then
        raise exception 'not authorized' using errcode = '42501';
    end if;
    return refresh_external_matches(payload);
end $$;

create view external_match_open with (security_invoker = true) as
select s.suggestion_id, s.kind, s.target_name, s.app_id, s.method, s.evidence, s.created_at,
       a.store_id, a.store_app_id,
       (select count(*) from external_metrics m where m.game_name = s.target_name and s.kind = 'metric' and m.match_status = 'unmatched') as figures
from external_match_suggestions s join apps a on a.app_id = s.app_id
where s.status = 'open';

-- ---------------------------------------------------------------------------
-- 8. Game catalog: one row per game we track, for discovery pages
-- ---------------------------------------------------------------------------
create view game_catalog with (security_invoker = true) as
select a.app_id, a.store_id, a.store_app_id, a.first_seen_at,
       n.canonical_name, n.en_name, n.en_name_basis, n.original_is_chinese,
       g.normalized_genre, g.original_genre,
       sr.release_date,
       (select array_agg(distinct t.tag) from app_tags t where t.app_id = a.app_id) as tags,
       (select min(s.best_rank) from analytics_game_stats s join charts c on c.chart_id = s.chart_id
         where s.app_id = a.app_id and c.is_ranking) as best_rank,
       (select bool_or(s.on_chart_now) from analytics_game_stats s join charts c on c.chart_id = s.chart_id
         where s.app_id = a.app_id and c.is_ranking) as on_chart_now,
       exists (select 1 from app_texts t where t.app_id = a.app_id) as has_description,
       coalesce((select m.url from app_media m where m.app_id = a.app_id and m.kind in ('icon_large', 'icon')
                 order by (m.kind = 'icon_large') desc limit 1),
                (select s.raw->>'icon_url' from app_snapshots s where s.app_id = a.app_id and s.raw ? 'icon_url'
                 order by s.collected_at desc limit 1)) as icon,
       (select l.play_app_id from cross_store_links l where l.apple_app_id = a.app_id and l.status in ('verified', 'verified_manual') limit 1) as play_twin,
       (select l.apple_app_id from cross_store_links l where l.play_app_id = a.app_id and l.status in ('verified', 'verified_manual') limit 1) as ios_twin
from apps a
left join app_names_en n on n.app_id = a.app_id
left join app_genre_main g on g.app_id = a.app_id
left join app_store_release sr on sr.app_id = a.app_id;

-- ---------------------------------------------------------------------------
-- 9. Access
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
    foreach t in array array['description_attempts', 'loop_templates', 'external_match_suggestions'] loop
        execute format('alter table %I enable row level security', t);
        execute format('create policy dashboard_read on %I for select to authenticated using ((select is_dashboard_user()))', t);
        execute format('revoke all on %I from anon, authenticated', t);
        execute format('grant select on %I to authenticated', t);
    end loop;
    foreach t in array array['app_names_en', 'app_localized_names', 'app_description_any', 'description_coverage', 'app_genre_main',
                             'app_tags', 'genre_subgenres', 'app_store_release', 'release_calendar', 'release_verification',
                             'genre_release_stats', 'external_match_open', 'game_catalog'] loop
        execute format('revoke all on %I from anon, authenticated', t);
        execute format('grant select on %I to authenticated', t);
    end loop;
    if exists (select 1 from pg_roles where rolname = 'service_role') then
        grant execute on function apple_description_queue(jsonb), record_description_attempts(jsonb),
            refresh_external_matches(jsonb) to service_role;
        grant select, insert, update on description_attempts, external_match_suggestions to service_role;
    end if;
end $$;

revoke all on function apple_description_queue(jsonb), record_description_attempts(jsonb), refresh_external_matches(jsonb),
    decide_external_match(jsonb), refresh_external_matches_now(jsonb), similar_games(jsonb), name_key(text), name_script_rank(text)
    from public, anon, authenticated;
grant execute on function decide_external_match(jsonb), refresh_external_matches_now(jsonb), similar_games(jsonb),
    name_script_rank(text) to authenticated;

-- first suggestions for the figures already imported
select refresh_external_matches();

commit;
