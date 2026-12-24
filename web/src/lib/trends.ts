/** Phase 3C.6 trend results (migration 0028): computed once a day by the job, read-only here. */
import { db } from "./supabase";
import { missing, must, one } from "./data";
import { countryName, storeName } from "./format";

export type Stage = "insufficient_data" | "inconclusive" | "experimental" | "emerging" | "accelerating" | "growing" | "established" | "saturating" | "declining" | "resurging";
/** Same order as STAGES in tracker/intel/trends.py: trend_days stores the position. */
export const STAGES: { key: Stage; label: string; tone: "neutral" | "ok" | "warn" | "bad" | "info"; help: string }[] = [
  { key: "insufficient_data", label: "Not enough data", tone: "neutral", help: "Too few complete days, games or developers to say anything." },
  { key: "inconclusive", label: "No clear direction", tone: "neutral", help: "Enough data, but nothing stands out from normal day-to-day movement." },
  { key: "experimental", label: "Experimental", tone: "info", help: "Small and flat, with many recent releases." },
  { key: "emerging", label: "Emerging", tone: "ok", help: "Still small, growing, and several developers are moving." },
  { key: "accelerating", label: "Accelerating", tone: "ok", help: "Growing, and the last week was faster than the one before." },
  { key: "growing", label: "Growing", tone: "ok", help: "Growing at a steady pace." },
  { key: "established", label: "Established", tone: "info", help: "Large and steady." },
  { key: "saturating", label: "Saturating", tone: "warn", help: "No growth, and at least four signs that the market is filling up." },
  { key: "declining", label: "Declining", tone: "bad", help: "Losing chart positions." },
  { key: "resurging", label: "Resurging", tone: "ok", help: "Growing again after a clear fall." },
];
export const stageOf = (k: Stage) => STAGES.find((s) => s.key === k) ?? STAGES[0];

export type SegType = "genre" | "subgenre" | "mechanic" | "setting" | "core_loop" | "hybrid" | "developer";
export const TYPE_LABEL: Record<SegType, string> = { genre: "Genre", subgenre: "Subgenre", mechanic: "Mechanic", setting: "Theme", core_loop: "Core loop", hybrid: "Combination", developer: "Publisher" };
export type Quality = "none" | "low" | "medium" | "high";
export const QUALITY: Record<Quality, { label: string; tone: "neutral" | "warn" | "info" | "ok" }> = {
  none: { label: "Evidence: too early", tone: "neutral" }, low: { label: "Evidence: weak", tone: "warn" }, medium: { label: "Evidence: medium", tone: "info" }, high: { label: "Evidence: strong", tone: "ok" } };

export interface MarketShare { share: number; games: number; trend: string; growth: number | null; days: number }
export interface Arrival { state: "reached" | "not_reached" | "before_our_data" | "too_short"; day?: string }
export interface Saturation { signs: Record<string, boolean | null>; measured: number; level: "low" | "medium" | "high" | null; demand_growth: number | null; supply_growth: number | null; concentration_change?: number | null }
export interface Seg {
  seg_key: string; scope: string; seg_type: SegType; items: string[]; name: string; games: number; developers: number; countries: number; days: number; share: number; strength: number;
  stage: Stage; stage_since: string | null; trend: "unknown" | "unclear" | "up" | "down"; growth: number | null; growth_lo: number | null; growth_hi: number | null; change_pp: number | null;
  velocity: number | null; acceleration: number | null; driver: string | null; quality: Quality; warnings: string[]; top_games: number[];
  why: string[]; measured_stage: Stage; candidate: [Stage, number] | null; first_day: string; last_day: string; coverage: number; known_share: number; hhi: number; top_game_share: number; entrants: number; returns: number; exits: number; new_releases: number;
  tops: Record<string, number>; windows: Record<string, { weekly: number; points: number; days: number }> | null; direction: Record<string, number> | null;
  contributors: Record<string, number | string | null> | null; saturation: Saturation | null; markets: Record<string, MarketShare> | null; markets_up: number | null; arrival: { level: number; markets: Record<string, Arrival> } | null;
  lead_lag: { first: string; then: string; days: number; r: number; q: number }[] | null; changes: { changed_on: string; found_on: string; change: number; our_collection: boolean }[] | null;
  cusum: { side: string; changed_on: string; noticed_on: string | null; alarm?: boolean } | null; forecast: Record<string, { value: number; low: number; high: number; model: string }> | null; spikes: [string, string][] | null; staying: { newcomers: number; after_7_days: number } | null;
}
export interface Series { share: number[]; strength: number[]; games: number[]; top25: number[]; in: number[]; back: number[]; out: number[]; new: number[]; hhi: number[] }
export interface ScopeInfo { store: string; store_name: string; days: string[]; complete_days: number; first_day: string; last_day: string; missing: string[]; coverage: number; charts: number; left_out: string[]; games: number; genre_list_only: number }
export interface Method { key: string; label: string; need: number; have: number | null; state: "ready" | "waiting" | "tested_not_reliable"; earliest: string | null; missing: string[]; scopes: Record<string, { have: number; state: string; earliest: string | null }> }
export interface ForecastEval { horizon: number; state: string; days?: number; days_needed?: number; model?: string; skill?: number | null; coverage?: number | null; models?: Record<string, { mae?: number; rmse?: number; mase?: number; right_direction?: number | null }> }
export interface TrendRun { run_id: number; day: string; published_at: string; algorithm: string; config_version: number; scopes: Record<string, ScopeInfo>; maturity: { methods: Method[] }; forecasts: ForecastEval[]; stats: Record<string, unknown> }
export interface TrendGame { scope: string; app_id: number; status: "watching" | "candidate" | "breakout"; kind: string; position: number;
  detail: { days: number; days_seen: number; present_since: string; from_start: boolean; best_now: number; best_first: number; countries_now: number; countries_first: number; place_in_genre: number | null; place_among_new: number | null;
    other_games_of_developer: number; age_days: number | null; release: string | null; updated: string | null; staying: number; rise: number | null; rating_growth: number | null; genre: string | null; traits: string[]; holiday_period: boolean; history: (number | null)[]; brief: boolean } }
export interface TrendEvent { day: string; kind: string; scope: string; detail: string; blocks: boolean }
export interface Alert { alert_id: number; day: string; kind: string; subject: string; scope: string; title: string; method: string; evidence: Record<string, unknown>; confidence: "low" | "medium" | "high"; app_ids: number[]; opp_keys: string[] }
export interface DayRow { day: string; stage: number }
export interface ForecastError { horizon: number; model: string; n: number; mae: number; rmse: number; baseline_mae: number; inside: number }

const DETAIL = ["why", "measured_stage", "candidate", "first_day", "last_day", "coverage", "known_share", "hhi", "top_game_share", "entrants", "returns", "exits", "new_releases", "tops", "windows", "direction", "contributors", "saturation", "markets",
  "markets_up", "arrival", "lead_lag", "changes", "cusum", "forecast", "spikes", "staying"];
const COLS = "seg_key,scope,seg_type,items,name,games,developers,countries,days,share,strength,stage,stage_since,trend,growth,growth_lo,growth_hi,change_pp,velocity,acceleration,driver,quality,warnings,top_games," + DETAIL.map((k) => `${k}:detail->${k}`).join(",");

export const trendApi = {
  async run(): Promise<TrendRun | null> {
    const r = await db().from("trend_runs_valid").select("run_id,day,published_at,algorithm,config_version,scopes,maturity,forecasts,stats").limit(1).maybeSingle();
    if (missing(r.error)) return null;
    return one(r) as unknown as TrendRun | null;
  },
  async scope(run: number, scope: string): Promise<Seg[]> {
    return must(await db().from("trend_segments").select(COLS).eq("run_id", run).eq("scope", scope).order("share", { ascending: false }).order("seg_key").limit(1000)) as unknown as Seg[];
  },
  async series(run: number, key: string): Promise<Series | null> {
    return (one(await db().from("trend_segments").select("series").eq("run_id", run).eq("seg_key", key).maybeSingle()) as { series: Series } | null)?.series ?? null;
  },
  async games(run: number, scope: string): Promise<TrendGame[]> {
    return must(await db().from("trend_games").select("scope,app_id,status,kind,position,detail").eq("run_id", run).eq("scope", scope).order("position").limit(100)) as unknown as TrendGame[];
  },
  /** What the job said on each day, written once and never changed. */
  async stages(key: string): Promise<DayRow[]> {
    const id = one(await db().from("trend_ids").select("seg_id").eq("seg_key", key).maybeSingle()) as { seg_id: number } | null;
    if (!id) return [];
    return must(await db().from("trend_days").select("day,stage").eq("seg_id", id.seg_id).order("day").limit(1000)) as DayRow[];
  },
  async events(): Promise<TrendEvent[]> {
    return must(await db().from("trend_events").select("day,kind,scope,detail,blocks").order("day", { ascending: false }).order("event_id", { ascending: false }).limit(200)) as TrendEvent[];
  },
  async errors(): Promise<ForecastError[]> {
    return must(await db().from("trend_forecast_errors").select("*").order("horizon")) as ForecastError[];
  },
  async alerts(): Promise<{ alerts: Alert[]; state: Map<number, boolean> }> {
    const [a, s] = await Promise.all([
      db().from("trend_alerts").select("alert_id,day,kind,subject,scope,title,method,evidence,confidence,app_ids,opp_keys").order("alert_id", { ascending: false }).limit(200),
      db().from("trend_alert_state").select("alert_id,dismissed").order("alert_id", { ascending: false }).limit(1000)]);
    return { alerts: must(a) as Alert[], state: new Map((must(s) as { alert_id: number; dismissed: boolean }[]).map((x) => [x.alert_id, x.dismissed])) };
  },
  async mark(ids: number[], dismissed: boolean): Promise<void> {
    if (!ids.length) return;
    const r = await db().from("trend_alert_state").upsert(ids.map((alert_id) => ({ alert_id, dismissed })), { onConflict: "user_id,alert_id" });
    if (r.error) throw new Error(r.error.message);
  },
};

// --- pure helpers -------------------------------------------------------------------------------

export function scopeName(s: string): string {
  if (s === "all") return "App Store, all countries";
  const [k, a, c] = s.split(":");
  return k === "market" ? `App Store ${countryName(c)}` : storeName(a);
}
/** With a sign, but never "−0". */
const withSign = (v: number, digits: number) => { const t = Math.abs(v).toFixed(digits); return `${Number(t) === 0 ? "" : v > 0 ? "+" : "−"}${t}`; };
export const signed = (v: number | null | undefined, digits = 0) => (v === null || v === undefined ? "—" : `${withSign(v * 100, digits)}%`);
export const points = (v: number | null | undefined) => (v === null || v === undefined ? "—" : `${withSign(v, 1)} pts`);
export const share = (v: number) => `${(v * 100).toFixed(v < 0.1 ? 1 : 0)}%`;

/** Same average as tracker/intel/trendmath.py: alpha = 2 / (span + 1), starts at the first value, and a gap of k days ages the past k times. */
export function ewma(days: string[], y: number[], span: number): number[] {
  const keep = 1 - 2 / (span + 1), t = days.map((d) => Date.parse(d) / 864e5);
  let num = 0, den = 0;
  return y.map((v, i) => { const f = i ? keep ** (t[i] - t[i - 1]) : 1; num = num * f + v; den = den * f + 1; return num / den; });
}

export interface Point extends Record<string, unknown> { date: string; raw: number | null; smooth: number | null }
/** One point per calendar day. A day we could not read is empty: never zero, never bridged. */
export function calendar(days: string[], y: number[], window: number, span = 7): Point[] {
  if (!days.length) return [];
  const n = Math.min(days.length, y.length), d = days.slice(-n), v = y.slice(-n), s = ewma(d, v, span), at = new Map(d.map((x, i) => [x, i]));
  const last = Date.parse(d[n - 1]), first = Math.max(Date.parse(d[0]), last - (window - 1) * 864e5), out: Point[] = [];
  for (let t = first; t <= last; t += 864e5) {
    const date = new Date(t).toISOString().slice(0, 10), i = at.get(date);
    out.push({ date, raw: i === undefined ? null : v[i] * 100, smooth: i === undefined ? null : s[i] * 100 });
  }
  return out;
}

/** This period against the one before it. Null when either side misses more than 30 % of its days. */
export function comparePeriods(days: string[], y: number[], window: number): { now: number; before: number; change: number; days: [number, number] } | null {
  if (!days.length) return null;
  const n = Math.min(days.length, y.length), d = days.slice(-n).map((x) => Date.parse(x) / 864e5), v = y.slice(-n), last = d[n - 1];
  const a = v.filter((_, i) => d[i] > last - window), b = v.filter((_, i) => d[i] <= last - window && d[i] > last - 2 * window);
  if (a.length < 0.7 * window || b.length < 0.7 * window) return null;
  const mean = (x: number[]) => x.reduce((p, q) => p + q, 0) / x.length, now = mean(a), before = mean(b);
  return { now, before, change: before > 0 ? now / before - 1 : 0, days: [a.length, b.length] };
}

export const WINDOWS = [7, 14, 30, 60, 90] as const;
/** Weekly change over a window, if the job could compute it. */
export const weekly = (s: Seg, window: number): number | null => (window === 28 ? s.growth : s.windows?.[String(window)]?.weekly ?? null);

export const method = (r: TrendRun, key: string) => r.maturity.methods.find((m) => m.key === key);
/** Is a method ready for this market? A market added later has its own, shorter history. */
export function gate(r: TrendRun, key: string, scope: string): { ready: boolean; have: number; need: number; earliest: string | null; label: string } {
  const m = method(r, key), s = m?.scopes[scope];
  return { ready: s?.state === "ready", have: s?.have ?? 0, need: m?.need ?? 0, earliest: s?.earliest ?? null, label: m?.label ?? key };
}

export type SectionKey = "emerging" | "accelerating" | "breakout" | "hybrid" | "regional" | "saturation" | "declining" | "resurging";
export const SECTIONS: { key: SectionKey; label: string; gate: string; what: string; rule: string }[] = [
  { key: "emerging", label: "Emerging mechanics", gate: "lifecycle", what: "Small mechanics, themes and core loops that are clearly growing.", rule: "Small, growing beyond normal movement, and at least three developers moving." },
  { key: "accelerating", label: "Accelerating genres", gate: "lifecycle", what: "Genres that gain chart positions, the fastest first.", rule: "Growing beyond normal movement. “Accelerating” also needs a faster last week." },
  { key: "breakout", label: "Breakout games", gate: "movement", what: "New or returning games that are unusually strong for their genre and age.", rule: "In the top 5% of their genre or age group and still there after 14 days." },
  { key: "hybrid", label: "Combinations", gate: "direction", what: "Genre and mechanic mixes that are clearly growing.", rule: "The mix grows beyond normal movement." },
  { key: "regional", label: "Moving between countries", gate: "direction", what: "Ideas that arrived in some countries and not yet in others.", rule: "Reached half of its usual level in one country, not in another." },
  { key: "saturation", label: "Filling up", gate: "saturation", what: "Markets with several signs of too much supply.", rule: "At least two of six signs. A large number of games alone is not a sign." },
  { key: "declining", label: "Declining", gate: "direction", what: "Groups that clearly lose chart positions.", rule: "Falling beyond normal movement." },
  { key: "resurging", label: "Coming back", gate: "resurgence", what: "Groups that grow again after a clear fall.", rule: "A fall of at least 30% over two weeks or more, then clear growth." },
];
const TRAITS = new Set<SegType>(["mechanic", "subgenre", "setting", "core_loop"]);
export function inSection(s: Seg, k: SectionKey): boolean {
  switch (k) {
    case "emerging": return TRAITS.has(s.seg_type) && s.stage === "emerging";
    case "accelerating": return (s.seg_type === "genre" || s.seg_type === "subgenre") && (s.stage === "accelerating" || s.stage === "growing" || s.stage === "emerging");
    case "hybrid": return s.seg_type === "hybrid" && s.trend === "up";
    case "regional": { const a = Object.values(s.arrival?.markets ?? {}); return a.some((x) => x.state === "reached") && a.some((x) => x.state === "not_reached") || !!s.lead_lag?.length; }
    case "saturation": return s.stage === "saturating" || s.saturation?.level === "high" || s.saturation?.level === "medium";
    case "declining": return s.seg_type !== "developer" && s.trend === "down";
    case "resurging": return s.stage === "resurging";
    default: return false;
  }
}

export interface TrendFilters { genre: string; mechanic: string; developer: string; stage: string; quality: string; age: string }
const RANK: Quality[] = ["none", "low", "medium", "high"];
export function segMatches(s: Seg, f: TrendFilters): boolean {
  return (!f.genre || s.items.includes(f.genre)) && (!f.mechanic || s.items.includes(f.mechanic)) && (!f.developer || s.items.includes("dev:" + f.developer)) &&
    (!f.stage || s.stage === f.stage) && (!f.quality || RANK.indexOf(s.quality) >= RANK.indexOf(f.quality as Quality));
}
export function gameMatches(g: TrendGame, f: TrendFilters): boolean {
  return (!f.genre || g.detail.genre === f.genre) && (!f.mechanic || g.detail.traits.includes(f.mechanic)) && (!f.age || (g.detail.age_days !== null && g.detail.age_days <= Number(f.age)));
}

const WARN: Record<string, string> = {
  collection_change: "Our own collection or classification changed in this period, so no direction is given.", short_history: "Less than two weeks of history. Day-to-day noise is larger than most real changes.",
  few_games: "Fewer than 10 games. One release can change the picture.", single_game: "One game makes most of the change. This is that game's success, not a market trend.",
  single_publisher: "One publisher makes most of the change.", one_game_dominates: "One game holds at least half of the positions.", many_unclassified: "We know the traits of fewer than 60% of the chart positions here.", saturation: "Several signs of a filling market.",
};
export function cautions(s: Seg): string[] {
  const out = s.warnings.map((w) => WARN[w]).filter(Boolean);
  if (s.quality !== "none" && s.saturation && !s.saturation.level) out.push("The signs of a filling market could not all be measured.");
  if (s.spikes?.length) out.push("There was a short spike in this period. It is not counted as growth.");
  if (s.changes?.some((c) => c.our_collection)) out.push("One of the changes falls on a day when we changed our collection.");
  out.push("Charts show positions, not downloads or revenue, and paid advertising is not visible to us.");
  return out;
}
export const WARNING_LABEL: Record<string, string> = { insufficient_history: "Not enough trend history", accelerating: "Momentum accelerating", declining: "Momentum declining", saturation: "Potential saturation", single_game: "Driven by a single game",
  single_publisher: "Driven by one publisher", collection_change: "Our collection changed", regional: "Possible regional opportunity" };

export const KIND: Record<string, string> = { new_release: "New release", returning: "Came back to the charts", after_update: "After a recent update", brief_spike: "Only a few days on the charts", unexplained: "Reason unknown" };
export const SIGNS: Record<string, string> = { more_competitors: "More competing games", more_new_releases: "More new releases", newcomers_weaker: "Newcomers get weaker", newcomers_leave_sooner: "Newcomers leave sooner", supply_faster_than_demand: "Games grow faster than positions", releases_more_alike: "Releases more alike" };
export const ALERTS: Record<string, string> = { emerging: "New trend", accelerating: "Speeding up", breakout: "Strong game", saturation: "Market filling up", reversal: "Change of direction", regional: "Arrived in a country", evidence: "Better evidence", metric_available: "New analysis available" };
/** An alert about an idea the user saved on the Opportunity Radar. */
export const watched = (a: Alert, saved: Set<string>) => a.opp_keys.some((k) => saved.has(k));
