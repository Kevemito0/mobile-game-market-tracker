/** Phase 3C.3 market gaps (migration 0021): precomputed segments and findings, read-only. */
import { db } from "./supabase";
import { missing, must, one } from "./data";
import type { Mode } from "./mechanics";

export type SegType = "trait" | "pair" | "genre_trait" | "genre";
export type Level = "high" | "medium" | "low" | "none";
export type QualityPart = "classification" | "sample" | "history" | "coverage";
/** Four separate levels (never averaged); Finding / Segment.confidence is the weakest of them. */
export interface Quality {
  classification?: { level: Level; confirmed_share: number; verified_games: number };
  sample?: { level: Level; games: number; single_game_driven: boolean };
  history?: { level: Level; days: number };
  coverage?: { level: Level; share: number };
}
export type Scope = "S" | "M" | "L" | "XL";

export interface Component { value: number | null; percentile: number }
export interface Segment {
  mode: Mode; scope: string; seg_type: SegType; items: string[]; n_games: number; population: number; share: number;
  confirmed_share: number; developers: number; developer_known: number; hhi: number | null; top_developer_share: number | null;
  rel_30: number; rel_90: number; rel_365: number; rel_known: number; density: number | null; ranked: number | null; slots: number | null; rank_games: number | null;
  rep_ratio: number | null; top10: number | null; top10_low: number | null; top10_high: number | null; rating_pct: number | null; rating_n: number;
  countries_mean: number | null; related_demand: number | null; demand_index: number | null; demand_low: number | null;
  demand_high: number | null; demand_indicators: number | null; demand_components: Record<string, Component | number>;
  competition_index: number | null; competition_components: Record<string, Component>; quadrant: string;
  demand_status: "ok" | "no_ranking_source" | "too_few_games" | "too_few_signals" | null; evidence_stores: string[];
  quality: Quality; confidence: Level | null; twin_trait_share: number | null;
  cross_store: Record<string, { games: number; ranked: number; top10: number }> | null;
  single_game_driven: boolean | null; loo_drop: number | null; comparable: number[];
  feas_factors: Record<string, number> | null; feas_total: number | null; feas_scope: Scope | null; feas_team: string | null;
  feas_prototype: string | null; feas_known: boolean | null;
}
export interface Finding {
  finding_id: number; mode: Mode; scope: string; gap_type: string; items: string[]; genre: string | null; title: string;
  explanation: string; evidence: Record<string, unknown>; risks: string[]; stability: number | null; n: number | null;
  effect: number | null; ci_low: number | null; ci_high: number | null; q_value: number | null; quality: Quality; confidence: Level | null;
  group_key: string | null; group_size: number; is_primary: boolean; related: { items: string[]; scope: string; n: number | null; effect: number | null }[];
  comparable: number[]; diagnostics: Diagnostics | null; feas_scope: Scope | null; feas_total: number | null; sort_key: number | null;
}
export interface Diagnostics {
  verdict: "classification_gap" | "store_coverage" | "taxonomy" | "observed_scarcity"; why: string; text_mentions_both: number;
  classified_both: number; classified_one: number; by_store: Record<string, { all: Record<string, number>; confirmed: Record<string, number> }>;
  taxonomy: Record<string, { keywords: number; store_tags: number }>; examples: number[];
}
export interface GapRun {
  run_id: number; created_at: string; method_version: string; params: Record<string, number>;
  stats: {
    games: number; with_embeddings: number; with_text: number; segments: number; findings: number; duration_s: number;
    finding_groups?: number;
    history: { chart_days: number; rating_days: number; review_count: number; ranking_days?: Record<string, number>; rating_repeat_games?: Record<string, number> };
    components: Record<string, { available: boolean; reason?: string; note?: string }>;
    modes: Record<Mode, { games: number; scopes: number; segments: number; with_demand_index: number; coverage_all: number; findings: Record<string, number>; finding_groups?: Record<string, number> }>;
  };
}

const SEG_COLS = "mode,scope,seg_type,items,n_games,population,share,confirmed_share,developers,developer_known,hhi,top_developer_share," +
  "rel_30,rel_90,rel_365,rel_known,density,ranked,slots,rank_games,rep_ratio,top10,top10_low,top10_high,rating_pct,rating_n,countries_mean," +
  "related_demand,demand_index,demand_low,demand_high,demand_indicators,demand_components,competition_index,competition_components," +
  "quadrant,demand_status,evidence_stores,quality,confidence,twin_trait_share,cross_store,single_game_driven,loo_drop,comparable,feas_factors,feas_total,feas_scope,feas_team,feas_prototype,feas_known";

export const gapApi = {
  async run(): Promise<GapRun | null> {
    const r = await db().from("gap_runs_valid").select("*").order("run_id", { ascending: false }).limit(1).maybeSingle();
    if (missing(r.error)) return null;
    return one(r) as GapRun | null;
  },
  async scopes(mode: Mode): Promise<string[]> {
    const r = await db().from("gap_segments_latest").select("scope").eq("mode", mode).eq("seg_type", "genre").limit(1000);
    if (missing(r.error)) return [];
    return [...new Set((must(r) as { scope: string }[]).map((x) => x.scope))];
  },
  async segments(mode: Mode, scope: string, types: SegType[]): Promise<Segment[]> {
    const out: Segment[] = [];
    for (let from = 0; from < 6000; from += 1000) {
      const r = await db().from("gap_segments_latest").select(SEG_COLS).eq("mode", mode).eq("scope", scope).in("seg_type", types)
        .order("n_games", { ascending: false }).range(from, from + 999);
      if (missing(r.error)) return out;
      const page = must(r) as unknown as Segment[];
      out.push(...page);
      if (page.length < 1000) break;
    }
    return out;
  },
  async findings(mode: Mode): Promise<Finding[]> {
    const r = await db().from("gap_findings_latest").select("*").eq("mode", mode).order("sort_key", { ascending: false }).limit(1000);
    if (missing(r.error)) return [];
    return must(r) as Finding[];
  },
};

export const GAP_TYPES: Record<string, { label: string; help: string }> = {
  high_demand_low_supply: { label: "Strong positions, few games", help: "Few tracked games, yet they hold strong chart and rating positions." },
  missing_in_related_genre: { label: "Missing from a related genre", help: "A well-placed trait that similar genres use but this genre rarely does." },
  rarely_combined: { label: "Rarely combined", help: "Two traits that appear together less often than expected — with a diagnosis of why." },
  regional_gap: { label: "Rare in this market", help: "A trait under-represented among one market's charted games compared with other markets." },
  regional_strength: { label: "Strong in this market", help: "A trait over-represented among one market's charted games." },
  recent_concentration: { label: "More common in new releases", help: "A trait more common among games released in the last year than among older tracked games." },
};

export const DEMAND_LABEL: Record<string, string> = {
  rep_ratio: "Chart slots per game (vs average)", top10: "Share of charted games in a top 10", rating_pct: "Rating-count percentile",
  countries: "App Store countries reached",
};
export const COMP_LABEL: Record<string, string> = { n_games: "Number of games", rel_365: "Releases in the last year", density: "How similar the games are" };
export const FEAS_LABEL: Record<string, string> = {
  networking: "Networking", backend: "Backend", art: "Art", animation: "Animation", content: "Content volume", liveops: "Live operations", technical: "Technical difficulty",
};
export const SCOPE_ORDER: Scope[] = ["S", "M", "L", "XL"];
export const LEVEL_ORDER: Level[] = ["high", "medium", "low", "none"];
export const atLeast = (l: Level | null | undefined, min: Level) => LEVEL_ORDER.indexOf(l ?? "none") <= LEVEL_ORDER.indexOf(min);
export const QUALITY_PARTS: { key: QualityPart; label: string; help: string }[] = [
  { key: "classification", label: "Traits certain", help: "High: mostly store-stated traits and at least 5 games checked by a person. Medium: at least half store-stated or checked. Low: mostly AI." },
  { key: "sample", label: "Sample size", help: "High: 50 games or more. Medium: 20 or more. Low: fewer, or one game carries the result." },
  { key: "history", label: "History", help: "Days of collected rankings in the store used. High: 28 or more. Medium: 14 or more. None: the store has no ranking we can use." },
  { key: "coverage", label: "Coverage", help: "Share of this market's tracked games whose traits are known. High: 70% or more. Medium: 40% or more." },
];
/** The number behind a level, in words. */
export function qualityFact(q: Quality, k: QualityPart): string {
  if (k === "classification") return q.classification ? `${Math.round(q.classification.confirmed_share * 100)}% store-stated, ${q.classification.verified_games} checked by hand` : "";
  if (k === "sample") return q.sample ? `${q.sample.games} games${q.sample.single_game_driven ? ", one dominates" : ""}` : "";
  if (k === "history") return q.history ? (q.history.days ? `${q.history.days} days` : "no ranking source") : "";
  return q.coverage ? `${Math.round(q.coverage.share * 100)}% of games` : "";
}
export const f2 = (v: number | null | undefined) => (v === null || v === undefined ? "–" : v.toFixed(2));
