-- Phase 3A: Türkiye/Japan/Korea App Store coverage, official store media and texts,
-- Chinese -> English translation cache, and a reusable external-dataset import.
--
-- Data classes stay separate:
--   * observed     : chart snapshots, app snapshots, app media and texts (store metadata)
--   * translated   : text_translations (machine) vs. official English store listings
--   * external     : external_reports / external_metrics (estimates, benchmarks)
--   * editorial    : game_releases (release discovery from announcements and editorial calendars)
-- Nothing in this migration infers a release date, a genre or a game identity.

begin;

-- ---------------------------------------------------------------------------
-- 1. More App Store storefronts
-- ---------------------------------------------------------------------------
-- Türkiye: the full Apple set. Japan and South Korea: Top Free and Top Grossing only,
-- for comparisons, to stay inside the Apple request cap (decision D1, 49 requests/run).
-- Google Play Türkiye is not collected: Google Play chart pages disallow automated access.

insert into charts (chart_id, store_id, country, chart_type, chart_label, market_scope, source_id,
                    expected_depth, rank_basis, is_ranking, min_complete_rows, max_rank)
select 'apple_app_store:' || n.country || ':' || t.chart_type, 'apple_app_store', n.country, t.chart_type, t.chart_label,
       t.market_scope, t.source_id, t.expected_depth, t.rank_basis, t.is_ranking, t.min_complete_rows, t.max_rank
from (values ('tr', array['top_free', 'top_paid', 'top_grossing', 'new_releases']),
             ('jp', array['top_free', 'top_grossing']),
             ('kr', array['top_free', 'top_grossing'])) as n (country, types)
join charts t on t.chart_id = 'apple_app_store:us:' || t.chart_type and t.chart_type = any (n.types)
on conflict (chart_id) do nothing;

-- ---------------------------------------------------------------------------
-- 2. Official store media and texts (observed store metadata)
-- ---------------------------------------------------------------------------

create table app_media (
    media_id      bigint generated always as identity primary key,
    app_id        bigint not null references apps (app_id) on delete cascade,
    kind          text not null check (kind in ('icon', 'icon_large', 'screenshot', 'ipad_screenshot', 'artwork', 'trailer')),
    url           text not null check (url ~ '^https://'),
    position      int not null default 0,
    country       text,
    source_id     text not null references sources (source_id),
    first_seen_at timestamptz not null default now(),
    last_seen_at  timestamptz not null default now(),
    unique (app_id, kind, url)
);
create index on app_media (app_id, kind, position);

create table app_texts (
    text_id       bigint generated always as identity primary key,
    app_id        bigint not null references apps (app_id) on delete cascade,
    field         text not null check (field in ('description')),
    lang          text not null check (lang ~ '^[a-z]{2}$'),
    body          text not null,
    country       text,
    source_id     text not null references sources (source_id),
    content_hash  text not null,
    collected_at  timestamptz not null,
    unique (app_id, field, lang, content_hash)
);

-- rows: [{store_id, store_app_id, country, source_id, collected_at,
--         media: [{kind, url, position}], texts: [{field, lang, body}]}]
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
            insert into app_texts (app_id, field, lang, body, country, source_id, content_hash, collected_at)
            values (v_app, t->>'field', t->>'lang', t->>'body', r->>'country', r->>'source_id', md5(t->>'body'),
                    (r->>'collected_at')::timestamptz)
            on conflict (app_id, field, lang, content_hash) do nothing;
            v_texts := v_texts + 1;
        end loop;
    end loop;
    return jsonb_build_object('media', v_media, 'texts', v_texts);
end $$;

-- Metadata cache for Apple Lookup: which of these ids were looked up recently in this storefront.
-- Lookups that return an unchanged snapshot write no new row; their app_metrics row still records the
-- check. Count those too, so an unchanged app is not looked up again every day.
create or replace function apple_lookups_fresh(payload jsonb) returns jsonb
language sql stable as $$
    select coalesce(jsonb_agg(distinct a.store_app_id), '[]'::jsonb)
    from apps a
    where a.store_id = 'apple_app_store'
      and a.store_app_id in (select jsonb_array_elements_text(payload->'ids'))
      and (exists (select 1 from app_snapshots s where s.app_id = a.app_id and s.source_id = 'apple_lookup'
                     and s.country = payload->>'country'
                     and s.collected_at > now() - make_interval(hours => coalesce((payload->>'hours')::int, 60)))
        or exists (select 1 from app_metrics m where m.app_id = a.app_id and m.source_id = 'apple_lookup'
                     and m.country = payload->>'country'
                     and m.collected_at > now() - make_interval(hours => coalesce((payload->>'hours')::int, 60))))
$$;

-- ---------------------------------------------------------------------------
-- 3. Chinese -> English
-- ---------------------------------------------------------------------------
-- Official English name: the app's own listing in an English-language App Store storefront
-- (us, gb), when that name contains no Chinese characters. Machine translations are cached
-- per source text and always labelled as machine translations. Original names are kept.

create table text_translations (
    translation_id bigint generated always as identity primary key,
    src_lang     text not null default 'zh',
    tgt_lang     text not null default 'en',
    src_text     text not null,
    src_hash     text generated always as (md5(src_text)) stored,
    tgt_text     text not null check (length(trim(tgt_text)) > 0),
    method       text not null check (method in ('machine', 'manual')),
    engine       text not null,                 -- e.g. 'argos-translate zh-en 1.9 (ctranslate2)'
    created_at   timestamptz not null default now(),
    unique (src_lang, tgt_lang, src_hash)
);

create or replace function has_cjk(t text) returns boolean
language sql immutable as $$ select t ~ '[\u3400-\u9fff\uf900-\ufaff]' $$;
-- Chinese text: CJK ideographs and no Japanese kana or Korean hangul. Used together with the
-- listing's market (China), so Japanese or Korean names are never sent to a Chinese translator.
create or replace function is_chinese(t text) returns boolean
language sql immutable as $$ select has_cjk(t) and t !~ '[\u3040-\u30ff\u31f0-\u31ff\uac00-\ud7af\u1100-\u11ff]' $$;

create view app_names_en with (security_invoker = true) as
with latest as (
    select distinct on (l.app_id) l.app_id, l.name, l.country
    from analytics_app_latest l
    where l.name is not null
    order by l.app_id, (l.country = 'cn') desc, l.collected_at desc     -- a China listing first
),
official as (
    select distinct on (l.app_id) l.app_id, l.name, l.country, l.collected_at
    from analytics_app_latest l
    where l.store_id = 'apple_app_store' and l.country in ('us', 'gb') and l.name is not null and not has_cjk(l.name)
    order by l.app_id, (l.country = 'us') desc, l.collected_at desc
)
select a.app_id, a.store_id, lt.name as original_name, (lt.country = 'cn' and is_chinese(lt.name)) as original_is_chinese,
       o.name as official_en_name, o.country as official_en_storefront,
       tr.tgt_text as machine_en_name, tr.method as machine_method, tr.engine as machine_engine,
       case when not (lt.country = 'cn' and is_chinese(lt.name)) then lt.name else coalesce(o.name, tr.tgt_text) end as en_name,
       case when not (lt.country = 'cn' and is_chinese(lt.name)) then 'original'
            when o.name is not null then 'official_store_listing'
            when tr.tgt_text is not null then tr.method
            else 'none' end as en_name_basis
from apps a
join latest lt on lt.app_id = a.app_id
left join official o on o.app_id = a.app_id
left join text_translations tr on tr.src_lang = 'zh' and tr.tgt_lang = 'en' and tr.src_hash = md5(lt.name);

-- English description: an official English listing when one exists, else a cached machine
-- translation of the Chinese description (first 400 characters).
create view app_descriptions_en with (security_invoker = true) as
with d as (
    select distinct on (t.app_id, t.lang) t.app_id, t.lang, t.body, t.source_id, t.country, t.collected_at
    from app_texts t where t.field = 'description'
    order by t.app_id, t.lang, t.collected_at desc
)
select coalesce(en.app_id, zh.app_id) as app_id,
       coalesce(en.body, tr.tgt_text) as body_en,
       case when en.body is not null then 'official_store_listing' when tr.tgt_text is not null then tr.method end as basis,
       tr.engine as machine_engine, zh.body as body_original, zh.source_id as original_source,
       (en.body is null and tr.tgt_text is not null and length(zh.body) > 400) as machine_truncated
from (select * from d where lang = 'en') en
full join (select * from d where lang = 'zh') zh on zh.app_id = en.app_id
left join text_translations tr on tr.src_lang = 'zh' and tr.tgt_lang = 'en' and tr.src_hash = md5(left(zh.body, 400));

-- What still needs a machine translation: Chinese names without an official English listing,
-- Chinese store tags and categories, and Chinese descriptions (first 400 characters).
create or replace function translation_queue(payload jsonb) returns jsonb
language sql stable as $$
    with wanted as (
        select n.original_name as src, 'name' as kind, 1 as prio
        from app_names_en n where n.original_is_chinese and n.official_en_name is null
        union
        select x.label, 'label', 2 from (
            select unnest(l.tags) as label from analytics_app_latest l where l.country = 'cn'
            union select l.genre from analytics_app_latest l where l.country = 'cn') x
        where x.label is not null and is_chinese(x.label)
        union
        select left(t.body, 400), 'description', 3 from app_texts t where t.field = 'description' and t.lang = 'zh'
    )
    select coalesce(jsonb_agg(jsonb_build_object('kind', w.kind, 'text', w.src) order by w.prio, w.src), '[]'::jsonb)
    from (select distinct on (w.src) w.* from wanted w
          where not exists (select 1 from text_translations tr where tr.src_lang = 'zh' and tr.tgt_lang = 'en'
                            and tr.src_hash = md5(w.src))
          order by w.src, w.prio
          limit coalesce((payload->>'limit')::int, 500)) w
$$;

create or replace function store_translations(payload jsonb) returns jsonb
language plpgsql as $$
declare r jsonb; n int := 0;
begin
    for r in select * from jsonb_array_elements(coalesce(payload->'rows', '[]'::jsonb)) loop
        continue when coalesce(trim(r->>'tgt_text'), '') = '' or coalesce(r->>'src_text', '') = '';
        insert into text_translations (src_lang, tgt_lang, src_text, tgt_text, method, engine)
        values ('zh', 'en', r->>'src_text', r->>'tgt_text', 'machine', payload->>'engine')
        on conflict (src_lang, tgt_lang, src_hash) do nothing;
        n := n + 1;
    end loop;
    return jsonb_build_object('stored', n);
end $$;

-- Labels (tags, categories) with their English form.
create view label_translations with (security_invoker = true) as
select tr.src_text as label, tr.tgt_text as en, tr.method, tr.engine
from text_translations tr where tr.src_lang = 'zh' and tr.tgt_lang = 'en' and length(tr.src_text) <= 40;

-- ---------------------------------------------------------------------------
-- 4. External datasets (reusable import; first use: the 2026-12-22 handoff file)
-- ---------------------------------------------------------------------------

alter table external_reports alter column publication_date drop not null;   -- not every source states it: never invented
do $$ declare c text; begin
    for c in select conname from pg_constraint where conrelid = 'external_reports'::regclass and contype = 'c'
             and pg_get_constraintdef(oid) = 'CHECK ((retrieved_on >= publication_date))' loop
        execute format('alter table external_reports drop constraint %I', c);
    end loop;
end $$;
alter table external_reports add constraint external_reports_dates check (publication_date is null or retrieved_on >= publication_date);
alter table external_reports add column retrieved_at timestamptz;
update external_reports set retrieved_at = retrieved_on::timestamptz where retrieved_at is null;
alter table external_reports alter column retrieved_at set not null, alter column retrieved_at set default now();
alter table external_reports add column original_provider text;   -- who produced the figures (e.g. AppMagic)
alter table external_reports add column published_via text;       -- where they were read (e.g. Mobilegamer.biz)
alter table external_reports add column dataset_ref text;          -- id inside an imported dataset file
-- The manual form still requires a publication date; only a dataset record whose source states
-- none may leave it empty (it is then shown as "not stated", never guessed).
alter table external_reports add constraint external_reports_publication_date_required
    check (publication_date is not null or dataset_ref is not null);
alter table external_reports drop constraint if exists external_reports_source_key_url_publication_date_key;
-- one report per source, URL and publication date; an unstated date counts as one value
create unique index external_reports_identity on external_reports (source_key, url, coalesce(publication_date, '0001-01-01'::date));

alter table external_metrics drop constraint if exists external_metrics_metric_type_check;
alter table external_metrics add constraint external_metrics_metric_type_check check (metric_type in (
    'downloads', 'revenue', 'market_size', 'genre_growth', 'market_growth', 'market_share',
    'industry_benchmark', 'search_interest', 'video_interest', 'other'));
do $$ declare c text; begin   -- the money rule, recreated below for the new metric types
    for c in select conname from pg_constraint where conrelid = 'external_metrics'::regclass and contype = 'c'
             and pg_get_constraintdef(oid) like '%revenue%market_size%' loop
        execute format('alter table external_metrics drop constraint %I', c);
    end loop;
end $$;
alter table external_metrics add column subject text;            -- as the source names it: 'Global', 'Puzzle', 'Gossip Harbor'
alter table external_metrics add column subject_kind text check (subject_kind in ('market', 'country', 'platform_market', 'genre', 'subgenre', 'game'));
alter table external_metrics add column source_rank int check (source_rank > 0);   -- position in the source's own list
alter table external_metrics add column match_status text not null default 'not_applicable'
    check (match_status in ('not_applicable', 'unmatched', 'matched_verified'));
alter table external_metrics add column natural_key text;
update external_metrics set natural_key = md5(concat_ws('|', report_id, metric_name, unit, period_start, period_end,
    coalesce(country, ''), coalesce(keyword, ''), coalesce(game_name, ''), coalesce(subject, ''), coalesce(platform, '')));
alter table external_metrics alter column natural_key set not null;
create unique index external_metrics_natural_key on external_metrics (natural_key);

create or replace function external_metrics_key() returns trigger language plpgsql as $$
begin
    new.natural_key := md5(concat_ws('|', new.report_id, new.metric_name, new.unit, new.period_start, new.period_end,
        coalesce(new.country, ''), coalesce(new.keyword, ''), coalesce(new.game_name, ''), coalesce(new.subject, ''),
        coalesce(new.platform, '')));
    return new;
end $$;
create trigger external_metrics_key before insert or update on external_metrics
    for each row execute function external_metrics_key();

-- Which source a URL belongs to (reusable for any import file).
create table external_source_hosts (
    host       text primary key,
    source_key text not null references external_sources (source_key)
);

insert into external_sources (source_key, name, homepage_url, kind, access_method, import_status, cost_note, terms_note, terms_url, terms_verification, evaluated_on) values
('hoyoverse_news', 'HoYoverse official news', 'https://www.hoyoverse.com', 'industry_news', 'manual_public_report', 'allowed',
 'Free.', 'The publisher''s own announcements. Facts (e.g. a scheduled launch date) are noted with a link; the date is the publisher''s.',
 null, 'not_verified', '2026-12-22'),
('garena_news', 'Garena official news', 'https://www.garena.sg', 'industry_news', 'manual_public_report', 'allowed',
 'Free.', 'The publisher''s own announcements. Regional dates stay regional; never shown as a global release.',
 null, 'not_verified', '2026-12-22'),
('pocketgamer_com', 'Pocket Gamer (consumer site)', 'https://www.pocketgamer.com', 'industry_news', 'manual_public_report', 'restricted',
 'Free to read.', 'Editorial discovery (Steel Media). A listing''s publication date is not a release date. Facts with a link only; no copying, no automated collection.',
 null, 'not_verified', '2026-12-22'),
('mobilegaminghub', 'MobileGamingHub', 'https://mobilegaminghub.com', 'industry_news', 'manual_public_report', 'restricted',
 'Free to read.', 'Editorial release calendar; announced dates must be checked against the store. Facts with a link only.',
 null, 'not_verified', '2026-12-22')
on conflict (source_key) do nothing;

insert into external_source_hosts (host, source_key) values
  ('mobilegamer.biz', 'mobilegamer_biz'), ('www.mobilegamer.biz', 'mobilegamer_biz'),
  ('sensortower.com', 'sensor_tower_reports'), ('www.sensortower.com', 'sensor_tower_reports'),
  ('develop.sensortower.com', 'sensor_tower_reports'),
  ('pocketgamer.biz', 'pocketgamer_biz'), ('www.pocketgamer.biz', 'pocketgamer_biz'),
  ('pocketgamer.com', 'pocketgamer_com'), ('www.pocketgamer.com', 'pocketgamer_com'),
  ('gameanalytics.com', 'gameanalytics_benchmarks'), ('www.gameanalytics.com', 'gameanalytics_benchmarks'),
  ('mobilegaminghub.com', 'mobilegaminghub'), ('www.mobilegaminghub.com', 'mobilegaminghub'),
  ('appmagic.rocks', 'appmagic'), ('trends.google.com', 'google_trends_csv'),
  ('www.adjust.com', 'adjust_reports'), ('adjust.com', 'adjust_reports'),
  ('www.gamerefinery.com', 'gamerefinery'), ('gamerefinery.com', 'gamerefinery'),
  ('planet.hoyoverse.com', 'hoyoverse_news'), ('www.hoyoverse.com', 'hoyoverse_news'),
  ('www.garena.sg', 'garena_news'), ('garena.sg', 'garena_news');

-- What each metric name in an import file means. New names: add a row, no code change.
create table external_metric_defs (
    metric_key   text primary key,
    metric_type  text not null,
    data_class   text not null check (data_class in ('actual', 'estimated', 'derived')),
    unit         text,                         -- expected unit; null = take the file's
    label        text not null,
    note         text
);
insert into external_metric_defs values
  ('estimated_downloads',           'downloads',   'estimated', 'count', 'Estimated downloads', null),
  ('estimated_net_iap',             'revenue',     'estimated', null,    'Estimated net in-app purchase revenue', 'Excludes ads, web shops and store commission (per source)'),
  ('estimated_consumer_spending',   'revenue',     'estimated', null,    'Estimated consumer spending', 'Gross player spending, not net revenue'),
  ('estimated_iap_revenue',         'revenue',     'estimated', null,    'Estimated in-app purchase revenue', null),
  ('downloads_change_mom',          'market_growth','derived',  'percent','Downloads, change vs. previous month', 'Computed by the source from its estimates'),
  ('downloads_change_yoy',          'market_growth','derived',  'percent','Downloads, change vs. same period last year', 'Computed by the source from its estimates'),
  ('consumer_spending_change_mom',  'market_growth','derived',  'percent','Consumer spending, change vs. previous month', 'Computed by the source from its estimates'),
  ('iap_revenue_change_yoy',        'market_growth','derived',  'percent','IAP revenue, change vs. same period last year', 'Computed by the source from its estimates'),
  ('consumer_spending_share',       'market_share','derived',   'percent','Share of consumer spending', 'Share of the source''s estimated total'),
  ('merge2_revenue_share',          'market_share','derived',   'percent','Share of merge-2 IAP revenue', 'Share of the source''s estimated total'),
  ('D7 retention',                  'industry_benchmark','actual','percent','Day-7 retention', 'Measured across the provider''s SDK sample, not the whole market');

-- How a subject named in a file maps to our scope. Explicit, reviewable; never guessed.
create table external_subjects (
    subject          text primary key,
    subject_kind     text not null check (subject_kind in ('market', 'country', 'platform_market', 'genre', 'subgenre', 'game')),
    country          text check (country ~ '^([a-z]{2}|ww)$'),
    platform         text,
    normalized_genre text,
    note             text
);
insert into external_subjects values
  ('Global',           'market',          'ww', null, null, null),
  ('All mobile games', 'market',          null, null, null, 'Whole market as covered by the source; geography as the source states it'),
  ('US',               'country',         'us', null, null, null),
  ('Japan',            'country',         'jp', null, null, null),
  ('China iOS',        'platform_market', 'cn', 'ios', null, 'China App Store only; Android in China not included'),
  ('Puzzle',           'genre',           null, null, 'Puzzle', 'Source taxonomy; may differ from App Store categories'),
  ('Merge-2',          'subgenre',        null, null, null, 'Subgenre of the source''s taxonomy'),
  ('Sort',             'subgenre',        null, null, null, 'Subgenre of the source''s taxonomy'),
  ('Gossip Harbor',    'game',            null, null, null, 'A game, named by the source');

-- Editorial and official release discovery. Never a substitute for store data:
-- each date is kept in its own column and first_observed comes from our own database.
create table game_releases (
    release_id              bigint generated always as identity primary key,
    title                   text not null,
    original_title          text,
    publisher               text,
    developer               text,
    genre_label             text,
    subgenre_label          text,
    summary_en              text,
    summary_origin          text check (summary_origin in ('source_text', 'import_file', 'store_listing')),
    status                  text not null check (status in ('announced_date', 'upcoming_confirmed', 'preregistration',
                                'soft_launch', 'early_access', 'reported_available', 'publisher_confirmed_available',
                                'released_global', 'released_regional', 'unknown')),
    official_release_date   date,           -- publisher/store stated global release
    announced_release_date  date,           -- a date announced in advance (may slip)
    regional_release_date   date,           -- release in one region only
    release_region          text,           -- 'Global', 'Southeast Asia', 'Unverified', ...
    observed_available_by   date,           -- a source reported it available by this date (not a release date)
    platforms               text[],
    store_ids               jsonb not null default '{}'::jsonb,   -- verified identifiers: {"apple_app_store": "123", ...}
    app_id                  bigint references apps (app_id),
    match_status            text not null default 'unmatched' check (match_status in ('unmatched', 'matched_verified')),
    title_key               text generated always as (lower(regexp_replace(title, '\s+', ' ', 'g'))) stored,
    imported_at             timestamptz not null default now(),
    updated_at              timestamptz not null default now(),
    check (match_status = 'unmatched' or app_id is not null),
    unique (title_key, release_region)
);
create table game_release_sources (
    release_id bigint not null references game_releases (release_id) on delete cascade,
    report_id  bigint not null references external_reports (report_id) on delete cascade,
    primary key (release_id, report_id)
);

-- First time each matched game appeared in our own data, kept apart from any release date.
create view game_releases_full with (security_invoker = true) as
select g.*, a.first_seen_at as first_observed_in_db,
       (select jsonb_agg(jsonb_build_object('report_id', r.report_id, 'url', r.url, 'source_name', s.name,
               'original_provider', r.original_provider, 'published_via', r.published_via,
               'publication_date', r.publication_date) order by r.publication_date nulls last)
        from game_release_sources gs join external_reports r on r.report_id = gs.report_id
        join external_sources s on s.source_key = r.source_key where gs.release_id = g.release_id) as sources,
       coalesce(g.official_release_date, g.regional_release_date, g.announced_release_date, g.observed_available_by) as calendar_date,
       case when g.official_release_date is not null then 'official_release'
            when g.regional_release_date is not null then 'regional_release'
            when g.announced_release_date is not null then 'announced'
            when g.observed_available_by is not null then 'reported_available_by' end as calendar_date_basis
from game_releases g left join apps a on a.app_id = g.app_id;

drop view if exists external_metrics_full;
create view external_metrics_full with (security_invoker = true) as
select m.metric_id, m.report_id, s.source_key, s.name as source_name, s.kind as source_kind, s.import_status,
       r.title as report_title, r.url as source_url, r.publication_date, r.retrieved_on, r.retrieved_at,
       r.original_provider, r.published_via,
       m.metric_type, m.metric_name, m.unit, m.value, m.value_qualifier, m.value_low, m.value_high, m.data_class,
       m.period_start, m.period_end, m.market_scope, m.country, m.platform, m.genre_label, m.normalized_genre,
       m.game_name, m.app_id, m.keyword, m.source_locator, m.subject, m.subject_kind, m.source_rank, m.match_status,
       coalesce(m.methodology, r.methodology) as methodology,
       coalesce(m.limitations, r.limitations) as limitations,
       r.imported_at
from external_metrics m
join external_reports r on r.report_id = m.report_id
join external_sources s on s.source_key = r.source_key;

-- Import a dataset file (schema_version 1). Idempotent: reports are keyed by URL, metrics by
-- their natural key, releases by title and region. Every record is accepted or rejected with a
-- reason; one bad record never blocks the others. Returns the counts and the rejects.
create or replace function import_external_dataset(payload jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_retrieved  date := coalesce((payload->>'retrieved_on')::date, current_date);
    s jsonb; m jsonb; g jsonb; rr record; v_sid text;
    v_src_key text; v_host text; v_report bigint; v_def external_metric_defs%rowtype; v_subj external_subjects%rowtype;
    v_reports jsonb := '{}'::jsonb;           -- file source id -> report_id
    v_scopes  jsonb := '{}'::jsonb;           -- file source id -> scope text
    v_rejects jsonb := '[]'::jsonb;
    v_counts  jsonb := jsonb_build_object('sources', 0, 'game_metrics', 0, 'market_metrics', 0, 'benchmarks', 0, 'releases', 0);
    v_new     jsonb := jsonb_build_object('sources', 0, 'metrics', 0, 'releases', 0);
    v_i int; v_val numeric; v_q text; v_lo numeric; v_hi numeric; v_unit text; v_id bigint; v_ins boolean;
    v_rel_status text; v_off date; v_reg date; v_region text;
begin
    if not can_import_external() then
        raise exception 'not authorized to import external data' using errcode = '42501';
    end if;
    if coalesce((payload->>'schema_version')::int, 0) <> 1 then
        raise exception 'unsupported dataset schema_version %', payload->>'schema_version' using errcode = '22023';
    end if;

    -- sources -> reports
    v_i := 0;
    for s in select * from jsonb_array_elements(coalesce(payload->'sources', '[]'::jsonb)) loop
        v_i := v_i + 1;
        begin
            v_host := lower(substring(s->>'url' from '^https?://([^/:?#]+)'));
            select h.source_key into v_src_key from external_source_hosts h where h.host = v_host;
            if v_src_key is null then
                raise exception 'no evaluated source for host "%" (add it to external_source_hosts after reading its terms)', v_host;
            end if;
            if (select import_status from external_sources where source_key = v_src_key) not in ('allowed', 'restricted') then
                raise exception 'imports from % are not permitted', v_src_key;
            end if;
            if coalesce(trim(s->>'scope'), '') = '' then raise exception 'source has no scope'; end if;
            insert into external_reports (source_key, title, url, publication_date, retrieved_on, retrieved_at, methodology,
                                          limitations, imported_by, original_provider, published_via, dataset_ref)
            values (v_src_key,
                    coalesce(nullif(s->>'title', ''), s->>'provider'),
                    s->>'url', (s->>'published_on')::date, v_retrieved, v_retrieved::timestamptz,
                    'As stated by the source: ' || (s->>'scope') ||
                        case when s->>'provider' ilike '% via %' then '. Figures are the original provider''s, as quoted by the publication.' else '.' end,
                    'Methodology details are not included in the import file; read the source for its method. ' ||
                        case when s->>'published_on' is null then 'Publication date not stated in the import file. ' else '' end ||
                        'External figures are not comparable with our observed chart positions.',
                    auth.uid(), split_part(s->>'provider', ' via ', 1), nullif(split_part(s->>'provider', ' via ', 2), ''), s->>'id')
            on conflict (source_key, url, coalesce(publication_date, '0001-01-01'::date)) do update set title = excluded.title, publication_date = excluded.publication_date,
                retrieved_on = excluded.retrieved_on, retrieved_at = excluded.retrieved_at, methodology = excluded.methodology,
                limitations = excluded.limitations, original_provider = excluded.original_provider,
                published_via = excluded.published_via, dataset_ref = excluded.dataset_ref
            returning report_id, (xmax = 0) into v_report, v_ins;
            v_reports := v_reports || jsonb_build_object(s->>'id', v_report);
            v_scopes := v_scopes || jsonb_build_object(s->>'id', s->>'scope');
            v_counts := jsonb_set(v_counts, '{sources}', to_jsonb((v_counts->>'sources')::int + 1));
            if v_ins then v_new := jsonb_set(v_new, '{sources}', to_jsonb((v_new->>'sources')::int + 1)); end if;
        exception when others then
            v_rejects := v_rejects || jsonb_build_object('section', 'sources', 'index', v_i, 'id', s->>'id', 'reason', sqlerrm);
        end;
        v_src_key := null;
    end loop;

    -- game_metrics, market_metrics, benchmarks -> external_metrics
    for rr in
        select 'game_metrics' as sec, e.value as rec, e.ordinality as idx from jsonb_array_elements(coalesce(payload->'game_metrics', '[]'::jsonb)) with ordinality e
        union all select 'market_metrics', e.value, e.ordinality from jsonb_array_elements(coalesce(payload->'market_metrics', '[]'::jsonb)) with ordinality e
        union all select 'benchmarks', e.value, e.ordinality from jsonb_array_elements(coalesce(payload->'benchmarks', '[]'::jsonb)) with ordinality e
    loop
        begin
            m := rr.rec;
            v_report := (v_reports->>(m->>'source_id'))::bigint;
            if v_report is null then raise exception 'unknown or rejected source_id "%"', m->>'source_id'; end if;
            select * into v_def from external_metric_defs where metric_key = m->>'metric';
            if not found then raise exception 'metric "%" is not defined in external_metric_defs', m->>'metric'; end if;
            v_unit := case when m->>'unit' = 'downloads' then 'count' else coalesce(m->>'unit', v_def.unit) end;
            if v_def.unit is not null and v_unit <> v_def.unit then
                raise exception 'unit "%" does not match the definition of % (%)', m->>'unit', m->>'metric', v_def.unit;
            end if;
            v_val := null; v_q := 'exact'; v_lo := null; v_hi := null;
            if rr.sec = 'benchmarks' then
                if jsonb_typeof(m->'approximate_range') = 'array' then
                    v_q := 'range'; v_lo := (m->'approximate_range'->>0)::numeric; v_hi := (m->'approximate_range'->>1)::numeric;
                elsif m->>'approximate_description' ~* '^just under [0-9.]+%$' then
                    v_q := 'less_than'; v_val := substring(m->>'approximate_description' from '([0-9.]+)')::numeric;
                elsif m ? 'value' then v_val := (m->>'value')::numeric; v_q := 'approx';
                else raise exception 'no numeric value (description: %)', coalesce(m->>'approximate_description', 'none');
                end if;
                if (m->>'period') !~ '^[0-9]{4}$' then raise exception 'benchmark period must be a year'; end if;
            else
                if m->>'value' is null then raise exception 'missing value'; end if;
                v_val := (m->>'value')::numeric;
            end if;
            v_subj := null;
            if m ? 'subject' then
                select * into v_subj from external_subjects where subject = m->>'subject';
                if not found then raise exception 'subject "%" is not mapped in external_subjects', m->>'subject'; end if;
            end if;
            insert into external_metrics (report_id, metric_type, metric_name, unit, value, value_qualifier, value_low, value_high,
                data_class, period_start, period_end, market_scope, country, platform, normalized_genre, genre_label,
                game_name, subject, subject_kind, source_rank, match_status, source_locator)
            values (v_report, v_def.metric_type,
                    v_def.label || case when m ? 'percentile' then format(', %sth percentile', m->>'percentile') else '' end,
                    v_unit, v_val, v_q, v_lo, v_hi, v_def.data_class,
                    case when rr.sec = 'benchmarks' then make_date((m->>'period')::int, 1, 1) else (m->>'period_start')::date end,
                    case when rr.sec = 'benchmarks' then make_date((m->>'period')::int, 12, 31) else (m->>'period_end')::date end,
                    coalesce(v_scopes->>(m->>'source_id'), '') || coalesce(' Subject: ' || (m->>'subject') || '.', ''),
                    case when rr.sec = 'game_metrics' and v_scopes->>(m->>'source_id') ilike '%worldwide%' then 'ww'
                         when v_subj.subject is not null then v_subj.country end,
                    v_subj.platform, v_subj.normalized_genre,
                    case when v_subj.subject_kind in ('genre', 'subgenre') then v_subj.subject end,
                    case when rr.sec = 'game_metrics' then m->>'title' when v_subj.subject_kind = 'game' then v_subj.subject end,
                    m->>'subject',
                    case when rr.sec = 'game_metrics' then 'game' else v_subj.subject_kind end,
                    (m->>'rank')::int,
                    case when rr.sec = 'game_metrics' or v_subj.subject_kind = 'game' then 'unmatched' else 'not_applicable' end,
                    case when rr.sec = 'benchmarks' then 'Benchmark, ' || (m->>'period') ||
                         coalesce('; source wording: "' || (m->>'approximate_description') || '"', '') end)
            on conflict (natural_key) do update set value = excluded.value, value_qualifier = excluded.value_qualifier,
                value_low = excluded.value_low, value_high = excluded.value_high, data_class = excluded.data_class,
                market_scope = excluded.market_scope, source_rank = excluded.source_rank
            returning (xmax = 0) into v_ins;
            v_counts := jsonb_set(v_counts, array[rr.sec], to_jsonb((v_counts->>(rr.sec))::int + 1));
            if v_ins then v_new := jsonb_set(v_new, '{metrics}', to_jsonb((v_new->>'metrics')::int + 1)); end if;
        exception when others then
            v_rejects := v_rejects || jsonb_build_object('section', rr.sec, 'index', rr.idx,
                'id', coalesce(m->>'title', m->>'subject', m->>'metric'), 'reason', sqlerrm);
        end;
    end loop;

    -- release_discovery -> game_releases (never matched by title: unmatched until a verified store id is given)
    v_i := 0;
    for g in select * from jsonb_array_elements(coalesce(payload->'release_discovery', '[]'::jsonb)) loop
        v_i := v_i + 1;
        begin
            if coalesce(trim(g->>'title'), '') = '' then raise exception 'missing title'; end if;
            v_region := coalesce(g->>'region', 'Unverified');
            v_rel_status := g->>'status';
            v_off := null; v_reg := null;
            if g ? 'release_date' and g->>'release_date' is not null then
                if v_region = 'Global' then v_off := (g->>'release_date')::date; else v_reg := (g->>'release_date')::date; end if;
            end if;
            insert into game_releases (title, original_title, publisher, developer, genre_label, subgenre_label, summary_en,
                summary_origin, status, official_release_date, announced_release_date, regional_release_date, release_region,
                observed_available_by, platforms, store_ids)
            values (g->>'title', g->>'original_title', g->>'publisher', g->>'developer', g->>'genre', g->>'subgenre',
                g->>'summary_en', case when g ? 'summary_en' then 'import_file' end,
                v_rel_status, v_off, (g->>'announced_release_date')::date, v_reg, v_region,
                (g->>'observed_available_by')::date,
                case when jsonb_typeof(g->'platforms') = 'array' then array(select jsonb_array_elements_text(g->'platforms')) end,
                coalesce(g->'store_ids', '{}'::jsonb))
            on conflict (title_key, release_region) do update set publisher = excluded.publisher, developer = excluded.developer,
                genre_label = excluded.genre_label, subgenre_label = excluded.subgenre_label, summary_en = excluded.summary_en,
                summary_origin = excluded.summary_origin, status = excluded.status,
                official_release_date = excluded.official_release_date, announced_release_date = excluded.announced_release_date,
                regional_release_date = excluded.regional_release_date, observed_available_by = excluded.observed_available_by,
                platforms = excluded.platforms, store_ids = excluded.store_ids, updated_at = now()
            returning release_id, (xmax = 0) into v_id, v_ins;
            -- a verified store identifier, if the file gives one, is the only way to match
            update game_releases gr set app_id = x.app_id, match_status = 'matched_verified'
            from (select a.app_id from game_releases g2, jsonb_each_text(g2.store_ids) sid
                  join apps a on a.store_id = sid.key and a.store_app_id = sid.value
                  where g2.release_id = v_id limit 1) x
            where gr.release_id = v_id;
            for v_sid in select * from jsonb_array_elements_text(coalesce(g->'source_ids', '[]'::jsonb)) loop
                if v_reports ? v_sid then
                    insert into game_release_sources values (v_id, (v_reports->>v_sid)::bigint) on conflict do nothing;
                end if;
            end loop;
            if not exists (select 1 from game_release_sources where release_id = v_id) then
                raise exception 'none of its source_ids was imported';
            end if;
            v_counts := jsonb_set(v_counts, '{releases}', to_jsonb((v_counts->>'releases')::int + 1));
            if v_ins then v_new := jsonb_set(v_new, '{releases}', to_jsonb((v_new->>'releases')::int + 1)); end if;
        exception when others then
            v_rejects := v_rejects || jsonb_build_object('section', 'release_discovery', 'index', v_i, 'id', g->>'title', 'reason', sqlerrm);
        end;
    end loop;

    return jsonb_build_object('accepted', v_counts, 'newly_created', v_new, 'rejected', v_rejects,
                              'rejected_count', jsonb_array_length(v_rejects));
end $$;

-- Link an imported game record to one of our apps by a verified store identifier. A person
-- confirms the identifier (e.g. from the store page); names are never matched automatically.
create or replace function link_external_game(payload jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_app bigint; v_n int;
begin
    if not can_import_external() then
        raise exception 'not authorized' using errcode = '42501';
    end if;
    select app_id into v_app from apps where store_id = payload->>'store_id' and store_app_id = payload->>'store_app_id';
    if v_app is null then
        raise exception 'no app % / % in our data', payload->>'store_id', payload->>'store_app_id' using errcode = '22023';
    end if;
    if payload->>'kind' = 'release' then
        update game_releases set app_id = v_app, match_status = 'matched_verified', updated_at = now(),
               store_ids = store_ids || jsonb_build_object(payload->>'store_id', payload->>'store_app_id')
        where release_id = (payload->>'id')::bigint;
    elsif payload->>'kind' = 'metric' then
        -- every figure for the same game name in the same report is the same game
        update external_metrics m set app_id = v_app, match_status = 'matched_verified'
        from external_metrics x
        where x.metric_id = (payload->>'id')::bigint and m.game_name = x.game_name and m.match_status <> 'not_applicable';
    else
        raise exception 'kind must be release or metric' using errcode = '22023';
    end if;
    get diagnostics v_n = row_count;
    return jsonb_build_object('linked', v_n, 'app_id', v_app);
end $$;

-- the money rule again, now also for the new types
alter table external_metrics add constraint external_metrics_money_unit
    check (metric_type not in ('revenue', 'market_size') or unit ~ '^[A-Z]{3}$' or unit in ('percent', 'percentage_points'));

-- ---------------------------------------------------------------------------
-- 5. Access
-- ---------------------------------------------------------------------------

do $$
declare t text;
begin
    foreach t in array array['app_media', 'app_texts', 'text_translations', 'external_source_hosts', 'external_metric_defs',
                             'external_subjects', 'game_releases', 'game_release_sources'] loop
        execute format('alter table %I enable row level security', t);
        execute format('create policy dashboard_read on %I for select to authenticated using ((select is_dashboard_user()))', t);
        execute format('revoke all on %I from anon, authenticated', t);
        execute format('grant select on %I to authenticated', t);
    end loop;
    foreach t in array array['app_names_en', 'app_descriptions_en', 'label_translations', 'game_releases_full', 'external_metrics_full'] loop
        execute format('revoke all on %I from anon, authenticated', t);
        execute format('grant select on %I to authenticated', t);
    end loop;
    if exists (select 1 from pg_roles where rolname = 'service_role') then
        grant execute on function ingest_app_assets(jsonb), apple_lookups_fresh(jsonb), translation_queue(jsonb),
            store_translations(jsonb) to service_role;
        grant select, insert, update on app_media, app_texts, text_translations to service_role;
    end if;
end $$;

revoke all on function ingest_app_assets(jsonb), apple_lookups_fresh(jsonb), translation_queue(jsonb),
    store_translations(jsonb), has_cjk(text), is_chinese(text), import_external_dataset(jsonb), link_external_game(jsonb), external_metrics_key()
    from public, anon, authenticated;
grant execute on function import_external_dataset(jsonb), link_external_game(jsonb), has_cjk(text), is_chinese(text) to authenticated;

commit;
