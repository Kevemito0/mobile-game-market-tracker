/** Phase 3C.3 market gaps (migration 0021): precomputed segments and findings, read-only. */
import { db } from "./supabase";
import { missing, must } from "./data";
import type { Mode } from "./mechanics";

export type SegType = "trait" | "pair" | "genre_trait" | "genre";
export type Grade = "A" | "B" | "C" | "insufficient";
export type Scope = "S" | "M" | "L" | "XL";

export interface Component { value: number | null; percentile: number }
export interface Segment {
  mode: Mode; scope: string; seg_type: SegType; items: string[]; n_games: number; population: number; share: number;
  confirmed_share: number; developers: number; developer_known: number; hhi: number | null; top_developer_share: number | null;
  rel_30: number; rel_90: number; rel_365: number; rel_known: number; density: number | null; ranked: number; slots: number;
  rep_ratio: number | null; top10: number; top10_low: number | null; top10_high: number | null; rating_pct: number | null; rating_n: number;
  countries_mean: number | null; related_demand: number | null; demand_index: number | null; demand_low: number | null;
  demand_high: number | null; demand_indicators: number | null; demand_components: Record<string, Component | number>;
  competition_index: number | null; competition_components: Record<string, Component>; quadrant: string; evidence_grade: Grade;
  single_game_driven: boolean | null; loo_drop: number | null; comparable: number[];
  feas_factors: Record<string, number> | null; feas_total: number | null; feas_scope: Scope | null; feas_team: string | null;
  feas_prototype: string | null; feas_known: boolean | null;
}
export interface Finding {
  finding_id: number; mode: Mode; scope: string; gap_type: string; items: string[]; genre: string | null; title: string;
  explanation: string; evidence: Record<string, unknown>; risks: string[]; stability: number | null; n: number | null;
  effect: number | null; ci_low: number | null; ci_high: number | null; q_value: number | null; evidence_grade: Grade | null;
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
    history: { chart_days: number; rating_days: number; review_count: number };
    components: Record<string, { available: boolean; reason?: string; note?: string }>;
    modes: Record<Mode, { games: number; scopes: number; segments: number; with_demand_index: number; coverage_all: number; findings: Record<string, number> }>;
  };
}

const SEG_COLS = "mode,scope,seg_type,items,n_games,population,share,confirmed_share,developers,developer_known,hhi,top_developer_share," +
  "rel_30,rel_90,rel_365,rel_known,density,ranked,slots,rep_ratio,top10,top10_low,top10_high,rating_pct,rating_n,countries_mean," +
  "related_demand,demand_index,demand_low,demand_high,demand_indicators,demand_components,competition_index,competition_components," +
  "quadrant,evidence_grade,single_game_driven,loo_drop,comparable,feas_factors,feas_total,feas_scope,feas_team,feas_prototype,feas_known";

export const gapApi = {
  async run(): Promise<GapRun | null> {
    const r = await db().from("gap_runs").select("*").neq("stats", "{}").order("run_id", { ascending: false }).limit(1).maybeSingle();
    if (missing(r.error)) return null;
    return must(r) as GapRun | null;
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
export const GRADE_ORDER: Grade[] = ["A", "B", "C", "insufficient"];
export const f2 = (v: number | null | undefined) => (v === null || v === undefined ? "–" : v.toFixed(2));
