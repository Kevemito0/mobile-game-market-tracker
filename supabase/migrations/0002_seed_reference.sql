-- Reference data: stores, sources and the charts the collectors track.
-- Follows DECISIONS.md: Apple approved (D1), China Android store-specific (D2),
-- AppBrain present but disabled until its terms are confirmed (D3).

begin;

insert into stores (store_id, name, platform, rating_min, rating_max, notes) values
  ('apple_app_store', 'Apple App Store',            'ios',     1, 5,    'National storefronts'),
  ('google_play',     'Google Play',                'android', 1, 5,    'Not available in mainland China'),
  ('taptap_cn',       'TapTap China',               'android', 1, 10,   'Single platform, not nationwide China Android'),
  ('xiaomi_cn',       'Xiaomi App Store (China)',   'android', null, null, 'Single platform, not nationwide China Android; list shows no ratings'),
  ('9game_cn',        '9Game / 九游 (China)',        'android', 0, 10,   'Single platform, not nationwide China Android');

insert into sources (source_id, name, method, enabled, notes) values
  ('apple_itunes_rss_legacy', 'Apple iTunes RSS (legacy JSON)',  'official_feed',    true,  'robots.txt conflict accepted at low volume (D1)'),
  ('apple_lookup',            'iTunes Lookup API',               'official_api',     true,  '<=20 calls per minute (D1)'),
  ('appbrain_web',            'AppBrain Google Play rankings',   'third_party_html', false, 'Disabled until terms of use are confirmed (D3); >=10 s between requests'),
  ('google_play_details',     'Google Play app detail pages',    'public_html',      true,  'Enrichment only; charts are not collected (robots.txt)'),
  ('taptap_html',             'TapTap /top and /app pages',      'public_html',      true,  'Top 10 per chart; /webapiv2/ is robots-disallowed'),
  ('xiaomi_html',             'Xiaomi game top list pages',      'public_html',      true,  'Crawl-delay 5 s'),
  ('9game_html',              '9Game ranking pages',             'public_html',      true,  'No query strings (robots.txt)');

-- Apple: 7 storefronts x Top Free / Top Paid / Top Grossing (games, depth 100),
-- plus the new-releases list (a release list filtered to games, not a ranking).
insert into charts (chart_id, store_id, country, chart_type, chart_label, market_scope, source_id,
                    expected_depth, rank_basis, is_ranking)
select 'apple_app_store:' || c || ':' || t.chart_type, 'apple_app_store', c, t.chart_type, t.label,
       'national App Store storefront (iPhone)', 'apple_itunes_rss_legacy', t.depth, 'source', t.is_ranking
from unnest(array['us', 'cn', 'gb', 'de', 'fr', 'es', 'it']) as c
cross join (values
  ('top_free',     'Top Free Games',     100, true),
  ('top_paid',     'Top Paid Games',     100, true),
  ('top_grossing', 'Top Grossing Games', 100, true),
  ('new_releases', 'New Games (release list)', null, false)
) as t (chart_type, label, depth, is_ranking);

-- Google Play via AppBrain: 6 storefronts x 5 charts, inactive until D3 is resolved.
insert into charts (chart_id, store_id, country, chart_type, chart_label, market_scope, source_id,
                    expected_depth, rank_basis, is_ranking, active)
select 'google_play:' || c || ':' || t.chart_type, 'google_play', c, t.chart_type, t.label,
       'Google Play storefront as mirrored by AppBrain (third party)', 'appbrain_web', 100, 'source', true, false
from unnest(array['us', 'gb', 'de', 'fr', 'es', 'it']) as c
cross join (values
  ('top_free',     'Top Free Games'),
  ('top_paid',     'Top Paid Games'),
  ('top_grossing', 'Top Grossing Games'),
  ('new_free',     'Top New Free Games'),
  ('new_paid',     'Top New Paid Games')
) as t (chart_type, label);

-- TapTap China: top 10 per chart.
insert into charts (chart_id, store_id, country, chart_type, chart_label, market_scope, source_id,
                    expected_depth, rank_basis, is_ranking)
select 'taptap_cn:cn:' || t.chart_type, 'taptap_cn', 'cn', t.chart_type, t.label,
       'TapTap China platform only (NOT nationwide China Android)', 'taptap_html', 10, 'source', true
from (values
  ('hot',                  '热门榜 Hot'),
  ('new',                  '新品榜 New releases'),
  ('reserve',              '预约榜 Pre-registration'),
  ('pop',                  '热玩榜 Most played'),
  ('sell',                 '热卖榜 Best-selling (paid)'),
  ('in_app_event_reserve', '新版本榜 New version'),
  ('exclusive',            '独家榜 Exclusive'),
  ('action',               '动作榜 Action genre')
) as t (chart_type, label);

-- Xiaomi: one game top list (methodology undisclosed; rank = display order).
insert into charts (chart_id, store_id, country, chart_type, chart_label, market_scope, source_id,
                    expected_depth, rank_basis, is_ranking) values
  ('xiaomi_cn:cn:game_top_list', 'xiaomi_cn', 'cn', 'game_top_list', '游戏排行',
   'Xiaomi App Store China only (NOT nationwide China Android)', 'xiaomi_html', 105, 'display_order', true);

-- 9Game: daily / weekly / monthly, 20 each (rank = display order).
insert into charts (chart_id, store_id, country, chart_type, chart_label, market_scope, source_id,
                    expected_depth, rank_basis, is_ranking)
select '9game_cn:cn:' || t.chart_type, '9game_cn', 'cn', t.chart_type, t.label,
       '9Game (九游) China only (NOT nationwide China Android)', '9game_html', 20, 'display_order', true
from (values
  ('daily',   '日排行 Daily'),
  ('weekly',  '周排行 Weekly'),
  ('monthly', '月排行 Monthly')
) as t (chart_type, label);

commit;
