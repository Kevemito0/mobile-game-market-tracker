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
export interface AppMeta { icon: string | null; developer: string | null }
export interface Status {
  database_bytes: number; tables: Record<string, number>; checked_at: string; analytics_installed: boolean;
}

function must<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return (res.data ?? []) as T;
}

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
  async searchLatest(q: string): Promise<LatestEntry[]> {
    return must(await db().from("latest_complete_chart_entries").select("*").ilike("name", `%${q}%`).order("rank").limit(60));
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
  /** Icon and developer per app, from the newest snapshot that has them. */
  async meta(appIds: number[]): Promise<Map<number, AppMeta>> {
    const out = new Map<number, AppMeta>();
    const ids = [...new Set(appIds)].slice(0, 300);
    if (!ids.length) return out;
    const rows = must(await db().from("app_snapshots").select("app_id, developer, icon:raw->>icon_url")
      .in("app_id", ids).order("collected_at", { ascending: false }).limit(3000)) as { app_id: number; developer: string | null; icon: string | null }[];
    for (const r of rows) {
      const m = out.get(r.app_id) ?? { icon: null, developer: null };
      m.icon ??= r.icon; m.developer ??= r.developer;
      out.set(r.app_id, m);
    }
    return out;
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
};
