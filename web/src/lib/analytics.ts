// Analytics data (migration 0012 aggregates) and the pure calculations behind every chart and takeaway.
// Nothing here invents a number: a value without data is null, and a comparison without an earlier
// observation says so instead of guessing.
import { supabase } from "./supabase";
import { addDays, resolveRange, todayUtc } from "./dates";

const db = () => {
  if (!supabase) throw new Error("Supabase is not configured.");
  return supabase;
};

// --- filters -------------------------------------------------------------------------------
export interface Filters {
  period: string;            // "7" | "30" | "90" | "custom"
  from: string; to: string;  // resolved window (inclusive)
  prevFrom: string; prevTo: string; // the same length immediately before
  days: number;
  note: string | null;
  country: string;           // "" = all
  store: string;             // "" = all
  genre: string;             // "" = all
  subgenre: string;          // "" = all
  chart: string;             // chart type, "" = all ranking charts
  publisher: string;         // text contained in the developer name, "" = all
}

export const FILTER_KEYS = ["period", "from", "to", "country", "store", "genre", "subgenre", "chart", "pub"] as const;

export function resolveFilters(p: Record<string, string | null>, today = todayUtc()): Filters {
  const period = ["7", "30", "90", "custom"].includes(p.period ?? "") ? p.period! : "30";
  const r = resolveRange(period, p.from, p.to, today);
  const days = Math.round((Date.parse(r.to) - Date.parse(r.from)) / 86_400_000) + 1;
  return {
    period, from: r.from, to: r.to, note: r.note, days,
    prevTo: addDays(r.from, -1), prevFrom: addDays(r.from, -days),
    country: p.country ?? "", store: p.store ?? "", genre: p.genre ?? "", subgenre: p.subgenre ?? "",
    chart: p.chart ?? "", publisher: (p.pub ?? "").trim(),
  };
}

/** RPC payload for the shared filters. */
export function payload(f: Filters, window: "current" | "previous" = "current", extra: Record<string, unknown> = {}) {
  return {
    from: window === "current" ? f.from : f.prevFrom,
    to: window === "current" ? f.to : f.prevTo,
    ...(f.store ? { stores: [f.store] } : {}),
    ...(f.country ? { countries: [f.country] } : {}),
    ...(f.chart ? { chart_types: [f.chart] } : {}),
    ...(f.genre ? { genre: f.genre } : {}),
    ...extra,
  };
}

// --- rows ------------------------------------------------------------------------------------
export interface GenreDay { date: string; genre: string; games: number; entries: number; charts: number }
export interface GenreCountry { country: string; store_id: string; genre: string; games: number; charts: number; change_7d: number | null }
export interface ReleaseCount { day: string; store_id: string; kind: string; genre: string; n: number; charted: number }
export interface EntryAfterRelease { app_id: number; chart_id: string; country: string; store_id: string; chart_type: string;
  first_observed: string; rank: number; release_date: string; days_after_release: number; name: string | null }
export interface Movement { chart_id: string; country: string; store_id: string; chart_type: string; last_date: string;
  with_reference: number; on_chart: number; new_entries: number; up: number; down: number; same: number }
export interface CountryGame { app_id: number; chart_id: string; store_id: string; chart_type: string; rank: number; genre: string; other_countries: number }
export interface CoverageInfo {
  history_days: number; first_day: string | null; last_day: string | null; charts_active: number; charts_fresh: number;
  stores: string[] | null; countries: string[] | null; apps: Record<string, number> | null; with_genre: Record<string, number> | null;
  with_release_date: Record<string, number> | null; with_description: Record<string, number> | null; with_icon: Record<string, number> | null;
  external_metrics: number; external_matched: number; external_unmatched: number;
}
export interface RatingPoint { app_id: number; source_id: string; country: string; obs_date: string; rating: number | null;
  rating_scale_max: number | null; rating_count: number | null; review_count: number | null }

async function rpc<T>(fn: string, p: unknown): Promise<T> {
  const r = await db().rpc(fn, { payload: p });
  if (r.error) throw new Error(r.error.message);
  return (r.data ?? []) as T;
}

export const analyticsApi = {
  genreHistory: (p: unknown) => rpc<GenreDay[]>("analytics_genre_history", p),
  genreByCountry: (p: unknown) => rpc<GenreCountry[]>("analytics_genre_by_country", p),
  releaseCounts: (p: unknown) => rpc<ReleaseCount[]>("analytics_release_counts", p),
  entriesAfterRelease: (p: unknown) => rpc<EntryAfterRelease[]>("analytics_entries_after_release", p),
  rankMovement: (p: unknown) => rpc<Movement[]>("analytics_rank_movement", p),
  countryGames: (p: unknown) => rpc<CountryGame[]>("analytics_country_games", p),
  coverage: () => rpc<CoverageInfo>("analytics_coverage", {}),
  async ratingHistory(appId: number): Promise<RatingPoint[]> {
    const r = await db().from("app_rating_history").select("*").eq("app_id", appId).order("obs_date").limit(2000);
    if (r.error) throw new Error(r.error.message);
    return (r.data ?? []) as RatingPoint[];
  },
};

// --- calculations ----------------------------------------------------------------------------
export const share = (part: number, whole: number) => (whole > 0 ? part / whole : null);
export const pp = (a: number | null, b: number | null) => (a === null || b === null ? null : (a - b) * 100);
export const fmtPct = (v: number | null, d = 0) => (v === null ? "—" : `${(v * 100).toFixed(d)}%`);
export const fmtPp = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : "±"}${Math.abs(v).toFixed(1)} percentage points`;

export const NO_GENRE = ["Unknown", "No genre data"];

/** Total chart places per genre over a window, and the share of the places held by games with a
 *  known genre (games without genre data are counted apart, never spread over the genres). */
export function genreTotals(rows: GenreDay[]): { genre: string; games: number; share: number | null }[] {
  const all = rows.filter((r) => !NO_GENRE.includes(r.genre)).reduce((a, r) => a + r.games, 0);
  const g = new Map<string, number>();
  for (const r of rows) g.set(r.genre, (g.get(r.genre) ?? 0) + r.games);
  return [...g.entries()].map(([genre, games]) => ({ genre, games, share: share(games, all) })).sort((a, b) => b.games - a.games);
}

export const days = (rows: { date: string }[]) => [...new Set(rows.map((r) => r.date))].sort();

/** The genre takeaway: biggest genre's share now, and its change against the previous window only
 *  when that window was observed. Returns null text pieces instead of inventing a comparison. */
export function genreTakeaway(cur: GenreDay[], prev: GenreDay[], ignore = NO_GENRE): {
  genre: string; share: number; change: number | null; curDays: number; prevDays: number;
} | null {
  const c = genreTotals(cur).filter((g) => !ignore.includes(g.genre));
  if (!c.length || c[0].share === null) return null;
  const top = c[0];
  const p = genreTotals(prev).find((g) => g.genre === top.genre);
  const prevDays = days(prev).length;
  return { genre: top.genre, share: top.share!, change: prevDays ? pp(top.share, p?.share ?? 0) : null, curDays: days(cur).length, prevDays };
}

/** Rows of `date → {genre: share}` for a line chart; the share of each day's chart places. */
export function genreSeries(rows: GenreDay[], genres: string[]): Record<string, unknown>[] {
  return days(rows).map((d) => {
    const out: Record<string, unknown> = { date: d };
    const dayRows = rows.filter((r) => r.date === d);
    const entries = dayRows.filter((r) => !NO_GENRE.includes(r.genre)).reduce((a, r) => a + r.games, 0);
    for (const g of genres) {
      const v = dayRows.filter((r) => r.genre === g).reduce((a, r) => a + r.games, 0);
      out[g] = entries ? Math.round((v / entries) * 1000) / 10 : null;
    }
    return out;
  });
}

export type Grain = "day" | "week" | "month";
/** Bucket start for a day: ISO week starts on Monday. */
export function bucket(day: string, grain: Grain): string {
  if (grain === "day") return day;
  if (grain === "month") return day.slice(0, 7);
  const t = new Date(`${day}T00:00:00Z`);
  const dow = (t.getUTCDay() + 6) % 7;
  return addDays(day, -dow);
}

/** Counts per bucket and kind, with every bucket of the window present (zero only where we looked). */
export function releaseBuckets(rows: ReleaseCount[], kinds: string[], from: string, to: string, grain: Grain): Record<string, unknown>[] {
  const keys: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) { const b = bucket(d, grain); if (!keys.includes(b)) keys.push(b); }
  const map = new Map(keys.map((k) => [k, Object.fromEntries([["name", k], ...kinds.map((x) => [x, 0])])] as const));
  for (const r of rows) {
    if (!kinds.includes(r.kind) || r.day < from || r.day > to) continue;
    const m = map.get(bucket(r.day, grain));
    if (m) m[r.kind] = (m[r.kind] as number) + r.n;
  }
  return [...map.values()];
}

export function sumBy<T>(rows: T[], key: (r: T) => string, val: (r: T) => number): { name: string; value: number }[] {
  const m = new Map<string, number>();
  for (const r of rows) m.set(key(r), (m.get(key(r)) ?? 0) + val(r));
  return [...m.entries()].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value);
}

/** Change between two counts, as text that never divides by zero. */
export function changeText(cur: number, prev: number, unit: string): string {
  if (prev === 0 && cur === 0) return `No ${unit} in either period.`;
  if (prev === 0) return `${cur} ${unit} this period; none in the previous period of the same length.`;
  const d = ((cur - prev) / prev) * 100;
  return `${cur} ${unit} this period, ${Math.abs(d).toFixed(0)}% ${d >= 0 ? "more" : "fewer"} than the previous period (${prev}).`;
}

// --- game ranking performance ----------------------------------------------------------------
export interface RankPoint { chart_id: string; obs_date: string; rank: number }
export interface Perf { days: number; best: number; worst: number; bestDate: string; worstDate: string; volatility: number | null;
  top10: number; top50: number; top100: number; first: string; last: string; latest: number }

/** Best and worst positions, rank volatility (standard deviation of day-to-day change) and days in
 *  the Top 10 / 50 / 100, from the observed days of one chart. */
export function rankPerf(points: RankPoint[]): Perf | null {
  const p = [...points].sort((a, b) => a.obs_date.localeCompare(b.obs_date));
  if (!p.length) return null;
  let best = p[0], worst = p[0];
  for (const x of p) { if (x.rank < best.rank) best = x; if (x.rank > worst.rank) worst = x; }
  const moves = p.slice(1).map((x, i) => x.rank - p[i].rank);
  const mean = moves.reduce((a, b) => a + b, 0) / (moves.length || 1);
  const volatility = moves.length >= 2 ? Math.sqrt(moves.reduce((a, b) => a + (b - mean) ** 2, 0) / moves.length) : null;
  return {
    days: p.length, best: best.rank, worst: worst.rank, bestDate: best.obs_date, worstDate: worst.obs_date, volatility,
    top10: p.filter((x) => x.rank <= 10).length, top50: p.filter((x) => x.rank <= 50).length, top100: p.filter((x) => x.rank <= 100).length,
    first: p[0].obs_date, last: p[p.length - 1].obs_date, latest: p[p.length - 1].rank,
  };
}

// --- external estimates -----------------------------------------------------------------------
export interface ExtRow { metric_id: number; metric_type: string; metric_name: string; unit: string; value: number | null;
  data_class: string; period_start: string; period_end: string; country: string | null; platform: string | null;
  genre_label: string | null; game_name: string | null; source_name: string; report_title: string; source_url: string;
  publication_date: string | null; methodology: string; limitations: string; original_provider?: string | null; market_scope: string }

/** Groups figures that can share one chart: same measure, unit, period and source. Never mixes definitions. */
export function externalGroups(rows: ExtRow[]): { key: string; rows: ExtRow[] }[] {
  const m = new Map<string, ExtRow[]>();
  for (const r of rows) {
    const key = [r.metric_type, r.metric_name, r.unit, r.period_start, r.period_end, r.original_provider ?? r.source_name].join("|");
    m.set(key, [...(m.get(key) ?? []), r]);
  }
  return [...m.entries()].map(([key, rows]) => ({ key, rows }));
}

export function extLabel(r: ExtRow): string {
  if (r.game_name) return r.game_name;
  if (r.genre_label) return r.genre_label;
  if (r.country) return r.country === "ww" ? "Worldwide" : `${r.country.toUpperCase()}${r.platform ? ` (${r.platform === "ios" ? "iOS only" : r.platform})` : ""}`;
  return "Whole market";
}

export function money(v: number): string {
  const a = Math.abs(v);
  if (a >= 1e9) return `$${(v / 1e9).toFixed(a >= 1e10 ? 0 : 1)}B`;
  if (a >= 1e6) return `$${(v / 1e6).toFixed(a >= 1e7 ? 0 : 1)}M`;
  if (a >= 1e3) return `$${(v / 1e3).toFixed(0)}K`;
  return `$${v}`;
}

export function countFmt(v: number): string {
  const a = Math.abs(v);
  if (a >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
  if (a >= 1e3) return `${(v / 1e3).toFixed(0)}K`;
  return String(v);
}

export function unitFmt(unit: string): (v: number) => string {
  if (unit === "USD") return money;
  if (unit === "percent") return (v) => `${v}%`;
  return countFmt;
}
