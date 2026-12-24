import { Batch } from "./batch";
import { onClear } from "./query";
// Every read the dashboard makes, against docs/DATA_CONTRACT.md.
import { db } from "./supabase";

export interface Chart {
  chart_id: string; store_id: string; country: string; chart_type: string; chart_label: string | null;
  market_scope: string; source_id: string; expected_depth: number | null; max_rank: number | null;
  is_ranking: boolean; active: boolean;
}
export interface Freshness {
  chart_id: string; store_id: string; country: string; chart_type: string; active: boolean;
  last_attempt_at: string | null; last_attempt_status: string | null; last_attempt_rows: number | null;
  last_complete_at: string | null; last_complete_rows: number | null; is_stale: boolean;
}
export interface Run {
  run_id: number; started_at: string; finished_at: string | null; trigger: string; status: string;
  stats: Record<string, unknown>; code_version: string | null;
}
export interface LatestEntry {
  chart_id: string; store_id: string; country: string; chart_type: string; collected_at: string;
  rank: number; store_app_id: string; name: string | null; app_id: number;
}
export interface GameStat {
  chart_id: string; app_id: number; store_id: string; country: string; chart_type: string; depth: number | null;
  first_observed: string; last_observed: string; chart_last_date: string; chart_days: number; days_on_chart: number;
  best_rank: number; best_rank_date: string; avg_rank: number; volatility: number | null;
  current_rank: number | null; on_chart_now: boolean; consecutive_days: number | null;
  ref_1d: string | null; rank_1d_ago: number | null; change_1d: number | null; ref_7d: string | null; change_7d: number | null;
  ref_30d: string | null; change_30d: number | null; observed_since_tracking_start: boolean;
}
export interface Trend {
  trend_type: string; entity_type: string; chart_id: string | null; store_id: string; country: string | null;
  chart_type: string; app_id: number | null; genre: string | null; score: number; period_start: string;
  period_end: string; observed_days: number; calendar_days: number; coverage: number; explanation: string;
  evidence: Record<string, unknown>; computed_at: string;
}
export interface Coverage {
  chart_id: string; store_id: string; country: string; chart_type: string; is_ranking: boolean; active: boolean;
  observed_days: number; first_observed: string | null; last_observed: string | null; calendar_days: number;
  short_window_ready: boolean; long_window_ready: boolean;
}
export interface Profile {
  app_id: number; store_id: string; store_app_id: string; country: string; name: string | null;
  developer: string | null; release_date: string | null; rating: number | null; rating_scale_max: number | null;
  rating_count: number | null; price: number | null; currency: string | null; store_url: string | null;
  primary_source: string; last_updated: string;
}
export interface AppGenre {
  app_id: number; store_id: string; country: string; original_genre: string | null; original_basis: string | null;
  normalized_genre: string | null; mapping_basis: string | null;
}
export interface GenreMix {
  chart_id: string; store_id: string; country: string; chart_type: string; obs_date: string; genre: string;
  games: number; share: number; share_change_7d: number | null; share_change_30d: number | null;
}
export interface AppMeta {
  icon: string | null; developer: string | null;
  /** English name when the original is Chinese: official store listing or (labelled) machine translation */
  en: EnName | null;
}
export interface EnName { app_id: number; original_name: string; original_is_chinese: boolean; en_name: string | null;
  en_name_basis: "original" | "official_store_listing" | "machine" | "manual" | "none"; machine_engine: string | null;
  official_en_storefront: string | null;
  /** 0011: one stable name per game and what it is based on */
  canonical_name?: string | null; canonical_basis?: string | null; canonical_country?: string | null }
export interface Media { kind: string; url: string; position: number; source_id: string; country: string | null; last_seen_at: string }
export interface Description { body_en: string | null; basis: string | null; machine_engine: string | null;
  body_original: string | null; original_source: string | null; machine_truncated: boolean | null }
export interface Release {
  release_id: number; title: string; original_title: string | null; publisher: string | null; developer: string | null;
  genre_label: string | null; subgenre_label: string | null; summary_en: string | null; summary_origin: string | null;
  status: string; official_release_date: string | null; announced_release_date: string | null; regional_release_date: string | null;
  release_region: string | null; observed_available_by: string | null; platforms: string[] | null;
  app_id: number | null; match_status: string; first_observed_in_db: string | null; calendar_date: string | null;
  calendar_date_basis: string | null;
  sources: { report_id: number; url: string; source_name: string; original_provider: string | null; published_via: string | null; publication_date: string | null }[] | null;
}
export interface FeaturedRow {
  store_id: string; country: string; collected_at: string; collection_id: number; collection_key: string;
  kind: "pre_registration" | "early_access" | "live_events" | "made_in_country" | "new" | "editorial";
  title: string; subtitle: string | null; collection_position: number; position: number; app_id: number;
  name: string | null; store_app_id: string;
}
export interface PlayApp {
  app_id: number; store_app_id: string; name: string | null; developer: string | null; genre: string | null;
  genre_id: string | null; tags: string[] | null; release_date: string | null; updated_raw: string | null;
  rating: number | null; rating_count: number | null; review_count: number | null; price: number | null;
  currency: string | null; installs: string | null; installs_min: number | null; content_rating: string | null;
  details_country: string; collected_at: string; store_url: string | null;
}
export interface CrossStoreGame {
  apple_app_id: number; play_app_id: number; status: "verified" | "verified_manual"; method: string;
  evidence: { confirmations?: string[]; bundle_id?: string; note?: string }; checked_at: string;
  apple_store_app_id: string; play_store_app_id: string; apple_name: string | null; apple_genre: string | null;
  play_name: string | null; play_genre: string | null; play_tags: string[] | null; installs: string | null;
  installs_min: number | null; play_rating: number | null; play_rating_count: number | null; play_release_date: string | null;
}
export interface PlayCoverage {
  chart_id: string; country: string; chart_type: string; collected_at: string; games: number; looked_up: number;
  on_play_verified: number; candidates: number;
}
export interface Status {
  database_bytes: number; tables: Record<string, number>; checked_at: string; analytics_installed: boolean;
}

export interface ExternalSource {
  source_key: string; name: string; homepage_url: string; kind: string; access_method: string;
  import_status: "allowed" | "restricted" | "not_enabled" | "pending_review" | "blocked";
  cost_note: string; terms_note: string; terms_url: string | null;
  terms_verification: "read_directly" | "secondary_sources" | "not_verified"; evaluated_on: string;
}
export interface ExternalMetric {
  metric_id: number; report_id: number; source_key: string; source_name: string; source_kind: string; import_status: string;
  report_title: string; source_url: string; publication_date: string | null; retrieved_on: string;
  original_provider?: string | null; published_via?: string | null; subject?: string | null; subject_kind?: string | null;
  source_rank?: number | null; match_status?: string;
  metric_type: string; metric_name: string; unit: string; value: number | null; value_qualifier: string;
  value_low: number | null; value_high: number | null; data_class: "actual" | "estimated" | "derived";
  period_start: string; period_end: string; market_scope: string; country: string | null; platform: string | null;
  genre_label: string | null; normalized_genre: string | null; game_name: string | null; app_id: number | null;
  keyword: string | null; source_locator: string | null; methodology: string; limitations: string; imported_at: string;
}
export interface MetricInput {
  metric_type: string; metric_name: string; unit: string; value: number | null; value_qualifier: string;
  value_low?: number | null; value_high?: number | null; data_class: string; period_start: string; period_end: string;
  market_scope?: string; country?: string | null; platform?: string | null; genre_label?: string | null;
  normalized_genre?: string | null; game_name?: string | null; keyword?: string | null; source_locator?: string | null;
}
export interface ReportInput {
  source_key: string; title: string; url: string; publication_date: string; retrieved_on: string;
  market_scope: string; methodology: string; limitations: string; metrics: MetricInput[];
}
export type Component = { status: "available" | "insufficient"; reason?: string; explanation?: string; data_class?: string } & Record<string, unknown>;
export interface OpportunityRow {
  genre: string; coverage: Component; momentum: Component; external_growth: Component; external_interest: Component;
  mechanics: Component; ready_components: number; missing: string[];
}
export interface Mechanic { mechanic_id: number; app_id: number; mechanic: string; is_core: boolean; evidence_url: string; evidence_note: string; verified_on: string }
export interface MechanicVocab { mechanic: string; label: string; description: string }

/** True when the error means "migration not applied yet" (table or function missing). */
export function missing(e: { code?: string; message: string } | null): boolean {
  return !!e && (e.code === "42P01" || e.code === "PGRST205" || e.code === "PGRST202" || /does not exist|Could not find/.test(e.message));
}

export function must<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return (res.data ?? []) as T;
}
/** For a question with at most one row as its answer: no row is null, never an empty list. */
export function one<T>(res: { data: T | null; error: { message: string } | null }): T | null {
  if (res.error) throw new Error(res.error.message);
  return res.data ?? null;
}


// --- Phase 3B (migration 0011) -------------------------------------------------------
export interface CatalogGame {
  app_id: number; store_id: string; store_app_id: string; first_seen_at: string;
  canonical_name: string | null; en_name: string | null; en_name_basis: string | null; original_is_chinese: boolean | null;
  normalized_genre: string | null; original_genre: string | null; release_date: string | null; tags: string[] | null;
  best_rank: number | null; on_chart_now: boolean | null; has_description: boolean; icon: string | null;
  play_twin: number | null; ios_twin: number | null;
  developer?: string | null;
}
export const CALENDAR_MAX_ROWS = 4000;
export interface CalendarRow {
  kind: "store_listing" | "external_report" | "pre_registration"; app_id: number | null; store_id: string | null;
  title: string; calendar_date: string | null; date_basis: string | null; status: string; normalized_genre: string | null;
  first_observed: string | null; release_id: number | null; region: string | null; best_rank: number | null;
}
export interface Verification {
  app_id: number; store_id: string; store_date: string; other_store_date: string | null; other_store: string | null;
  first_in_new_list: string | null; external_dates: string[] | null; external_bases: string[] | null;
  first_observed: string; verification: string;
}
export interface GenreReleaseStat {
  genre: string; store_id: string; released_30d: number; released_prev_30d: number; released_90d: number;
  charted_90d: number; median_best_rank_90d: number | null; scheduled: number;
}
export interface Subgenre { normalized_genre: string; tag: string; source: string; games: number }
export interface Similar { app_id: number; shared_tags: string[]; shared_count: number; score: number; same_genre: boolean }
export interface LoopTemplate { tag_key: string; label: string; steps: string[]; note: string | null }
export interface AppTag { tag: string; tag_key: string; source: string }
export interface AnyDescription { lang: string; body: string; country: string | null; source_id: string }
export interface MatchSuggestion {
  suggestion_id: number; kind: "metric" | "release"; target_name: string; app_id: number; method: string;
  evidence: { store_title?: string; developers?: string | null; publisher?: string | null };
  store_id: string; store_app_id: string; figures: number;
  // 0012: shown on the review card
  confidence?: "high" | "medium" | "low"; icon?: string | null; developer?: string | null; canonical_name?: string | null; source_genres?: string | null;
}

async function loadMeta(ids: number[]): Promise<Map<number, AppMeta>> {
  const out = new Map<number, AppMeta>();
  if (!ids.length) return out;
  const [rows, names, media] = await Promise.all([
    db().from("app_snapshots").select("app_id, developer, icon:raw->>icon_url")
      .in("app_id", ids).order("collected_at", { ascending: false }).limit(3000),
    db().from("app_names_en").select("*").in("app_id", ids),
    db().from("app_media").select("app_id, kind, url").in("app_id", ids).in("kind", ["icon", "icon_large"]).limit(1000),
  ]);
  for (const r of must(rows) as { app_id: number; developer: string | null; icon: string | null }[]) {
    const m = out.get(r.app_id) ?? { icon: null, developer: null, en: null };
    m.icon ??= r.icon; m.developer ??= r.developer;
    out.set(r.app_id, m);
  }
  // 0008 not applied yet: icons from snapshots only, no English names
  if (!missing(media.error)) for (const r of must(media) as { app_id: number; url: string }[]) {
    const m = out.get(r.app_id) ?? { icon: null, developer: null, en: null };
    m.icon ??= r.url;
    out.set(r.app_id, m);
  }
  if (!missing(names.error)) for (const n of must(names) as EnName[]) {
    const m = out.get(n.app_id) ?? { icon: null, developer: null, en: null };
    m.en = n;
    out.set(n.app_id, m);
  }
  return out;
}
/** Shared by all pages, emptied when the account changes. */
export const metaBatch = new Batch<AppMeta>(loadMeta);
onClear.add(() => metaBatch.clear());

export const api = {
  async isAuthorized(): Promise<boolean> {
    const r = await db().rpc("is_dashboard_user");
    if (r.error) throw new Error(r.error.message);
    return r.data === true;
  },
  async status(): Promise<Status> {
    const r = await db().rpc("dashboard_status");
    if (r.error) throw new Error(r.error.message);
    return r.data as Status;
  },
  async charts(): Promise<Chart[]> {
    return must(await db().from("charts").select("*").order("store_id").order("country").order("chart_type"));
  },
  async sources(): Promise<{ source_id: string; name: string; method: string; enabled: boolean; notes: string | null }[]> {
    return must(await db().from("sources").select("*").order("source_id"));
  },
  async freshness(): Promise<Freshness[]> {
    return must(await db().from("chart_freshness").select("*"));
  },
  async runs(limit = 15): Promise<Run[]> {
    return must(await db().from("collection_runs").select("*").order("started_at", { ascending: false }).limit(limit));
  },
  async trackedGames(): Promise<number> {
    const r = await db().from("apps").select("app_id", { count: "exact", head: true });
    if (r.error) throw new Error(r.error.message);
    return r.count ?? 0;
  },
  async latestEntries(chartId: string): Promise<LatestEntry[]> {
    return must(await db().from("latest_complete_chart_entries").select("*").eq("chart_id", chartId).order("rank"));
  },
  async latestEntriesFor(chartIds: string[]): Promise<LatestEntry[]> {
    return must(await db().from("latest_complete_chart_entries").select("*").in("chart_id", chartIds).order("rank").limit(2000));
  },
  /** Search by store name, English name or original Chinese name. */
  async searchLatest(q: string): Promise<LatestEntry[]> {
    const [byName, ids] = await Promise.all([
      db().from("latest_complete_chart_entries").select("*").ilike("name", `%${q}%`).order("rank").limit(60),
      api.searchNames(q),
    ]);
    const rows = must(byName) as LatestEntry[];
    const extra = ids.filter((id) => !rows.some((r) => r.app_id === id));
    if (extra.length) rows.push(...must(await db().from("latest_complete_chart_entries").select("*").in("app_id", extra).order("rank").limit(60)) as LatestEntry[]);
    return rows;
  },
  async observedDates(chartId: string): Promise<string[]> {
    const rows = must(await db().from("analytics_chart_days").select("obs_date").eq("chart_id", chartId)
      .order("obs_date", { ascending: false }).limit(400)) as { obs_date: string }[];
    return rows.map((r) => r.obs_date);
  },
  async entriesOn(chartId: string, day: string): Promise<{ rank: number; app_id: number; name: string | null }[]> {
    return must(await db().from("analytics_game_days").select("rank, app_id, name").eq("chart_id", chartId)
      .eq("obs_date", day).order("rank"));
  },
  async statsForChart(chartId: string): Promise<GameStat[]> {
    return must(await db().from("analytics_game_stats").select("*").eq("chart_id", chartId));
  },
  async statsForApp(appId: number): Promise<GameStat[]> {
    return must(await db().from("analytics_game_stats").select("*").eq("app_id", appId));
  },
  async statsForApps(appIds: number[]): Promise<GameStat[]> {
    if (!appIds.length) return [];
    return must(await db().from("analytics_game_stats").select("*").in("app_id", appIds));
  },
  async history(appId: number): Promise<{ chart_id: string; obs_date: string; rank: number }[]> {
    return must(await db().from("analytics_game_days").select("chart_id, obs_date, rank").eq("app_id", appId)
      .order("obs_date").limit(5000));
  },
  async app(appId: number): Promise<{ app_id: number; store_id: string; store_app_id: string; first_seen_at: string } | null> {
    const r = await db().from("apps").select("*").eq("app_id", appId).maybeSingle();
    if (r.error) throw new Error(r.error.message);
    return r.data;
  },
  async profiles(appId: number): Promise<Profile[]> {
    return must(await db().from("analytics_app_profile").select("*").eq("app_id", appId));
  },
  async profilesFor(appIds: number[]): Promise<Profile[]> {
    if (!appIds.length) return [];
    return must(await db().from("analytics_app_profile").select("*").in("app_id", appIds));
  },
  /** Fallback when analytics (0004) are not installed: latest raw snapshot per source. */
  async snapshots(appId: number): Promise<Record<string, unknown>[]> {
    return must(await db().from("app_snapshots").select("source_id, country, collected_at, name, developer, genre, tags, release_date, rating, rating_scale_max, rating_count, store_url")
      .eq("app_id", appId).order("collected_at", { ascending: false }).limit(20));
  },
  async genres(appId: number): Promise<AppGenre[]> {
    return must(await db().from("analytics_app_genre").select("*").eq("app_id", appId));
  },
  async ratingChanges(appId: number): Promise<{ source_id: string; country: string; rating_count_change_7d: number | null; rating_change_7d: number | null; ref_7d: string | null }[]> {
    return must(await db().from("analytics_rating_changes").select("*").eq("app_id", appId));
  },
  async trends(): Promise<Trend[]> {
    return must(await db().from("analytics_trends").select("*").order("score", { ascending: false }).limit(1000));
  },
  async coverage(): Promise<Coverage[]> {
    return must(await db().from("analytics_history_coverage").select("*"));
  },
  async newEntries(limit = 100): Promise<{ chart_id: string; store_id: string; country: string; chart_type: string; first_observed: string; app_id: number; rank: number; name: string | null; release_date: string | null; release_status: string }[]> {
    return must(await db().from("analytics_new_entries").select("*").order("first_observed", { ascending: false })
      .order("rank").limit(limit));
  },
  async events(limit = 200): Promise<{ chart_id: string; obs_date: string; app_id: number; event: string; rank: number | null; prev_rank: number | null }[]> {
    return must(await db().from("analytics_chart_events").select("*").order("obs_date", { ascending: false }).limit(limit));
  },
  async genreMix(chartIds: string[]): Promise<GenreMix[]> {
    return must(await db().from("analytics_genre_current").select("*").in("chart_id", chartIds));
  },
  async config(): Promise<{ key: string; value: number; description: string }[]> {
    return must(await db().from("analytics_config").select("*").order("key"));
  },
  async watchlist(): Promise<{ app_id: number; note: string | null; added_at: string }[]> {
    return must(await db().from("watchlist").select("app_id, note, added_at").order("added_at", { ascending: false }));
  },
  async watch(appId: number): Promise<void> {
    const r = await db().from("watchlist").insert({ app_id: appId });
    if (r.error && r.error.code !== "23505") throw new Error(r.error.message);
  },
  async unwatch(appId: number): Promise<void> {
    const r = await db().from("watchlist").delete().eq("app_id", appId);
    if (r.error) throw new Error(r.error.message);
  },
  /** Icon, developer and English name per app. Icons come from store metadata only. */
  meta: (appIds: number[]): Promise<Map<number, AppMeta>> => metaBatch.get(appIds.slice(0, 600)),
  async media(appId: number): Promise<Media[]> {
    const r = await db().from("app_media").select("kind, url, position, source_id, country, last_seen_at").eq("app_id", appId)
      .order("position").limit(60);
    if (missing(r.error)) return [];
    return must(r);
  },
  async description(appId: number): Promise<Description | null> {
    const r = await db().from("app_descriptions_en").select("*").eq("app_id", appId).maybeSingle();
    if (missing(r.error)) return null;
    if (r.error) throw new Error(r.error.message);
    return r.data as Description | null;
  },
  /** Store labels (tags, categories) in English: machine translations, labelled as such. */
  async labelTranslations(labels: string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    if (!labels.length) return out;
    const r = await db().from("label_translations").select("label, en").in("label", labels.slice(0, 200));
    if (missing(r.error)) return out;
    for (const x of must(r) as { label: string; en: string }[]) out.set(x.label, x.en);
    return out;
  },
  /** Apps whose English or original name contains `q` (English and Chinese search). */
  async searchNames(q: string): Promise<number[]> {
    const pat = `%${q.replace(/[%_,()]/g, " ").trim()}%`;
    const [r, l] = await Promise.all([
      db().from("app_names_en").select("app_id").or(`en_name.ilike.${pat},original_name.ilike.${pat}`).limit(80),
      db().from("app_localized_names").select("app_id").ilike("name", pat).limit(80)]);
    if (missing(r.error)) return [];
    const ids = (must(r) as { app_id: number }[]).map((x) => x.app_id);
    if (!missing(l.error)) ids.push(...(must(l) as { app_id: number }[]).map((x) => x.app_id));
    return [...new Set(ids)];
  },
  async releases(): Promise<Release[]> {
    const r = await db().from("game_releases_full").select("*").order("calendar_date", { ascending: false, nullsFirst: false }).limit(500);
    if (missing(r.error)) return [];
    return must(r);
  },
  async linkExternalGame(p: { kind: "metric" | "release"; id: number; store_id: string; store_app_id: string }): Promise<{ linked: number }> {
    return must(await db().rpc("link_external_game", { payload: p }));
  },
  // --- Google Play (migration 0010) ---------------------------------------------------
  /** Google's editorial game lists for one country (latest successful page). Display order, not ranks. */
  async playFeatured(country: string): Promise<FeaturedRow[]> {
    const r = await db().from("featured_latest").select("*").eq("store_id", "google_play").eq("country", country)
      .order("collection_position").order("position").limit(400);
    if (missing(r.error)) return [];
    return must(r);
  },
  /** Every Google Play collection entry of every country (latest), paged past the 1000-row limit. */
  async playFeaturedAll(): Promise<Pick<FeaturedRow, "country" | "kind" | "collection_id" | "title" | "app_id" | "position">[]> {
    const out: Pick<FeaturedRow, "country" | "kind" | "collection_id" | "title" | "app_id" | "position">[] = [];
    for (let i = 0; i < 20000; i += 1000) {
      const r = await db().from("featured_latest").select("country, kind, collection_id, title, app_id, position").eq("store_id", "google_play")
        .order("country").order("collection_id").order("position").range(i, i + 999);
      if (missing(r.error)) return [];
      const rows = must(r) as typeof out;
      out.push(...rows);
      if (rows.length < 1000) break;
    }
    return out;
  },
  async playApps(appIds: number[]): Promise<Map<number, PlayApp>> {
    const out = new Map<number, PlayApp>();
    const ids = [...new Set(appIds)].slice(0, 400);
    if (!ids.length) return out;
    const r = await db().from("play_latest").select("*").in("app_id", ids);
    if (missing(r.error)) return out;
    for (const x of must(r) as PlayApp[]) out.set(x.app_id, x);
    return out;
  },
  /** Verified iOS <-> Android pairs that involve this app (either side). */
  async crossStoreFor(appId: number): Promise<CrossStoreGame[]> {
    const r = await db().from("cross_store_games").select("*").or(`apple_app_id.eq.${appId},play_app_id.eq.${appId}`);
    if (missing(r.error)) return [];
    return must(r);
  },
  async crossStoreForApple(appleIds: number[]): Promise<Map<number, CrossStoreGame>> {
    const out = new Map<number, CrossStoreGame>();
    const ids = [...new Set(appleIds)].slice(0, 300);
    if (!ids.length) return out;
    const r = await db().from("cross_store_games").select("*").in("apple_app_id", ids);
    if (missing(r.error)) return out;
    for (const x of must(r) as CrossStoreGame[]) out.set(x.apple_app_id, x);
    return out;
  },
  async crossStoreAll(): Promise<CrossStoreGame[]> {
    const r = await db().from("cross_store_games").select("*").limit(3000);
    if (missing(r.error)) return [];
    return must(r);
  },
  async playCoverage(): Promise<PlayCoverage[]> {
    const r = await db().from("ios_chart_play_coverage").select("*");
    if (missing(r.error)) return [];
    return must(r);
  },
  /** Where this Play app appears in Google's editorial lists today. */
  async featuredFor(appId: number): Promise<FeaturedRow[]> {
    const r = await db().from("featured_latest").select("*").eq("app_id", appId).limit(50);
    if (missing(r.error)) return [];
    return must(r);
  },
  async setCrossStoreLink(p: { apple_store_app_id: string; play_store_app_id: string; status: "verified_manual" | "rejected_manual"; note?: string }) {
    return must(await db().rpc("set_cross_store_link", { payload: p }));
  },
  /** Biggest moves since the previous observed day, on ranking lists. */
  /** Biggest day-over-day moves, restricted to the given (ranking) charts. */
  async movers(direction: "up" | "down", chartIds: string[], limit = 12): Promise<GameStat[]> {
    return must(await db().from("analytics_game_stats").select("*").eq("on_chart_now", true).in("chart_id", chartIds)
      .filter("change_1d", direction === "up" ? "gt" : "lt", 0).order("change_1d", { ascending: direction === "down" }).limit(limit));
  },
  /** Number one of every chart's latest complete list. */
  async leaders(): Promise<LatestEntry[]> {
    return must(await db().from("latest_complete_chart_entries").select("*").eq("rank", 1));
  },
  async names(appIds: number[]): Promise<Map<number, string>> {
    const out = new Map<number, string>();
    if (!appIds.length) return out;
    const rows = must(await db().from("chart_entries").select("app_id, name").in("app_id", appIds.slice(0, 300))
      .not("name", "is", null).order("snapshot_id", { ascending: false }).limit(2000)) as { app_id: number; name: string }[];
    for (const r of rows) if (!out.has(r.app_id)) out.set(r.app_id, r.name);
    return out;
  },
  // --- external market intelligence (migration 0007) ---------------------------------
  /** null when 0007 is not applied yet; otherwise whether this account may import. */
  async externalAccess(): Promise<{ installed: boolean; canImport: boolean }> {
    const r = await db().rpc("can_import_external");
    if (missing(r.error)) return { installed: false, canImport: false };
    if (r.error) throw new Error(r.error.message);
    return { installed: true, canImport: r.data === true };
  },
  async externalSources(): Promise<ExternalSource[]> {
    return must(await db().from("external_sources").select("*").order("name"));
  },
  async externalMetrics(): Promise<ExternalMetric[]> {
    return must(await db().from("external_metrics_full").select("*")
      .order("publication_date", { ascending: false, nullsFirst: false }).order("metric_id").limit(5000));
  },
  async importReport(r: ReportInput): Promise<{ report_id: number; metrics: number }> {
    return must(await db().rpc("import_external_report", { payload: r }));
  },
  async deleteReport(id: number): Promise<boolean> {
    return must(await db().rpc("delete_external_report", { p_report_id: id }));
  },
  async normalizedGenres(): Promise<string[]> {
    const rows = must(await db().from("genre_map").select("normalized_genre")) as { normalized_genre: string }[];
    return [...new Set(rows.map((r) => r.normalized_genre))].sort();
  },
  async opportunities(): Promise<OpportunityRow[]> {
    return must(await db().rpc("opportunity_genre_inputs"));
  },
  async mechanics(appId: number): Promise<Mechanic[]> {
    return must(await db().from("game_mechanics").select("*").eq("app_id", appId).order("mechanic"));
  },
  async mechanicVocab(): Promise<MechanicVocab[]> {
    return must(await db().from("mechanic_vocab").select("*").order("label"));
  },
  async recordMechanic(m: { app_id: number; mechanic: string; is_core: boolean; evidence_url: string; evidence_note: string; verified_on: string }): Promise<number> {
    return must(await db().rpc("record_game_mechanic", { payload: m }));
  },
  async deleteMechanic(id: number): Promise<boolean> {
    return must(await db().rpc("delete_game_mechanic", { p_mechanic_id: id }));
  },
  // --- Phase 3B (migration 0011) ---------------------------------------------------
  /** Every game we track, one row each; read in pages (the API returns at most 1000 rows at a time). */
  async catalog(): Promise<CatalogGame[] | null> {
    const out: CatalogGame[] = [];
    for (let from = 0; from < 20000; from += 1000) {
      const r = await db().from("game_catalog").select("*").order("app_id").range(from, from + 999);
      if (missing(r.error)) return null;
      const rows = must(r) as CatalogGame[];
      out.push(...rows);
      if (rows.length < 1000) break;
    }
    return out;
  },
  async catalogFor(appIds: number[]): Promise<CatalogGame[]> {
    if (!appIds.length) return [];
    const r = await db().from("game_catalog").select("*").in("app_id", appIds.slice(0, 200));
    if (missing(r.error)) return [];
    return must(r);
  },
  /** Dated releases between two days. Ordered on a unique key so pages never overlap or skip rows;
   *  at most CALENDAR_MAX_ROWS rows (`truncated` says when there were more). */
  async calendar(from: string, to: string): Promise<{ rows: CalendarRow[]; truncated: boolean } | null> {
    const out: CalendarRow[] = [];
    for (let i = 0; i < CALENDAR_MAX_ROWS; i += 1000) {
      const r = await db().from("release_calendar").select("*").gte("calendar_date", from).lte("calendar_date", to)
        .order("calendar_date", { ascending: false }).order("kind").order("app_id", { nullsFirst: false }).order("release_id", { nullsFirst: false })
        .order("title").range(i, i + 999);
      if (missing(r.error)) return null;
      const rows = must(r) as CalendarRow[];
      out.push(...rows);
      if (rows.length < 1000) return { rows: out, truncated: false };
    }
    return { rows: out, truncated: true };
  },
  /** Releases without a date: announced games and Google Play pre-registrations. */
  async undated(): Promise<CalendarRow[]> {
    const r = await db().from("release_calendar").select("*").is("calendar_date", null).order("kind").order("title").limit(300);
    if (missing(r.error)) return [];
    return must(r);
  },
  async verification(appId: number): Promise<Verification | null> {
    const r = await db().from("release_verification").select("*").eq("app_id", appId).maybeSingle();
    if (missing(r.error)) return null;
    if (r.error) throw new Error(r.error.message);
    return r.data as Verification | null;
  },
  async genreReleaseStats(): Promise<GenreReleaseStat[] | null> {
    const r = await db().from("genre_release_stats").select("*");
    if (missing(r.error)) return null;
    return must(r);
  },
  async subgenres(genre?: string): Promise<Subgenre[]> {
    let q = db().from("genre_subgenres").select("*").order("games", { ascending: false }).limit(1000);
    if (genre) q = q.eq("normalized_genre", genre);
    const r = await q;
    if (missing(r.error)) return [];
    return must(r);
  },
  async similar(appId: number, limit = 12): Promise<Similar[]> {
    const r = await db().rpc("similar_games", { payload: { app_id: appId, limit } });
    if (missing(r.error)) return [];
    return must(r);
  },
  async loopTemplates(): Promise<LoopTemplate[]> {
    const r = await db().from("loop_templates").select("*");
    if (missing(r.error)) return [];
    return must(r);
  },
  async tags(appIds: number[]): Promise<AppTag[]> {
    if (!appIds.length) return [];
    const r = await db().from("app_tags").select("tag, tag_key, source").in("app_id", appIds);
    if (missing(r.error)) return [];
    return must(r);
  },
  async localizedNames(appId: number): Promise<{ country: string; name: string; store_id: string }[]> {
    const r = await db().from("app_localized_names").select("country, name, store_id").eq("app_id", appId);
    if (missing(r.error)) return [];
    return must(r);
  },
  async descriptionAny(appId: number): Promise<AnyDescription | null> {
    const r = await db().from("app_description_any").select("lang, body, country, source_id").eq("app_id", appId).maybeSingle();
    if (missing(r.error)) return null;
    if (r.error) throw new Error(r.error.message);
    return r.data as AnyDescription | null;
  },
  async descriptionCoverage(): Promise<{ store_id: string; apps: number; english: number; any_language: number }[]> {
    const r = await db().from("description_coverage").select("*");
    if (missing(r.error)) return [];
    return must(r);
  },
  async matchSuggestions(): Promise<MatchSuggestion[]> {
    const r = await db().from("external_match_open").select("*").order("target_name").limit(500);
    if (missing(r.error)) return [];
    return must(r);
  },
  async decideMatch(suggestion_id: number, decision: "confirm" | "reject"): Promise<{ linked: number }> {
    return must(await db().rpc("decide_external_match", { payload: { suggestion_id, decision } }));
  },
  async refreshMatches(): Promise<{ new_suggestions: number }> {
    return must(await db().rpc("refresh_external_matches_now", { payload: {} }));
  },
};
