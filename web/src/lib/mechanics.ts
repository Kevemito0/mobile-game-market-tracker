/** Phase 3C.2 mechanic intelligence (migration 0019): precomputed shares, rules, rare pairs and the combination explorer. */
import { db } from "./supabase";
import { missing, must, one } from "./data";

export type Mode = "confirmed" | "supported";
export type Facet = "all" | "genre" | "market" | "store" | "release" | "rank" | "presence" | "window";

export interface MechStatus {
  games: number; apps: number; merged_cross_store: number; games_with_confirmed: number; games_with_supported: number;
  items_confirmed: number; items_supported_only: number; dimensions: string[]; history_days: number; growth_min_days: number;
  growth_available: boolean; sustained_min_days: number; games_with_presence: number; games_ranked: number;
  games_with_release: number; top_rank: number; recent_days: number; min_group: number;
}
export interface Share { mode: Mode; facet: Facet; facet_value: string; attr_key: string; games: number; group_games: number; share: number; base_share: number | null; lift: number | null }
export interface Rule {
  antecedent: string[]; consequent: string[]; games: number; antecedent_games: number; support: number;
  confidence: number; lift: number; leverage: number; conviction: number | null;
}
export interface Pair {
  a: string; b: string; games_a: number; games_b: number; observed: number; expected: number; ratio: number | null;
  ratio_low: number | null; ratio_high: number | null; p_value: number | null; q_value: number | null;
  verdict: "rarer" | "more_common" | "as_expected" | "too_little_evidence";
}
export interface ComboGame {
  app_id: number; name: string | null; stores: string[]; genre: string | null; best_rank: number | null; release_date: string | null;
  developer: string | null; markets: number; all_confirmed: boolean;
}
export interface Combo {
  mode: Mode; selected: string[]; population: number; all_count: number;
  some: { matched: number; games: number }[];
  per_item: { attr_key: string; games: number }[];
  games: ComboGame[];
  associated: { attr_key: string; games: number; share: number; base_share: number; lift: number | null }[];
  pairs: Pair[]; uncommon: Pair[];
  similar: { items: string[]; games: number; shared: number }[];
  performance: { ranked: number; top: number; top50: number; median_best_rank: number | null; sustained: number; presence_known: number; top_rank: number };
  releases: { year: number; games: number }[];
  competition: { games: number; with_developer: number; developers: number; top_developer_share: number | null; hhi: number | null;
    recent: number; recent_days: number; release_known: number };
}
export interface MechRun { run_id: number; created_at: string; method_version: string; params: Record<string, number>; stats: Record<string, unknown> }

export const mechApi = {
  async status(): Promise<{ computed_at: string; stats: MechStatus } | null> {
    const r = await db().from("mech_status").select("computed_at,stats").maybeSingle();
    if (missing(r.error)) return null;
    return one(r) as { computed_at: string; stats: MechStatus } | null;
  },
  async run(): Promise<MechRun | null> {
    const r = await db().from("mech_runs").select("*").order("run_id", { ascending: false }).limit(1).maybeSingle();
    if (missing(r.error)) return null;
    return one(r) as MechRun | null;
  },
  async shares(mode: Mode, facet: Facet, value?: string): Promise<Share[]> {
    let q = db().from("mech_breakdown").select("*").eq("mode", mode).eq("facet", facet);
    if (value) q = q.eq("facet_value", value);
    const r = await q.order("games", { ascending: false }).limit(1000);
    if (missing(r.error)) return [];
    return must(r) as Share[];
  },
  /** Group names and sizes of a facet (one row per group). */
  async groups(mode: Mode, facet: Facet): Promise<{ value: string; games: number }[]> {
    const rows = await mechApi.shares(mode, facet);
    const m = new Map<string, number>();
    for (const s of rows) m.set(s.facet_value, s.group_games);
    return [...m].map(([value, games]) => ({ value, games })).sort((a, b) => b.games - a.games);
  },
  async rules(mode: Mode, trait?: string, limit = 150): Promise<Rule[]> {
    let q = db().from("mech_rules_latest").select("antecedent,consequent,games,antecedent_games,support,confidence,lift,leverage,conviction").eq("mode", mode);
    if (trait) q = q.or(`antecedent.cs.{${trait}},consequent.cs.{${trait}}`);
    const r = await q.order("leverage", { ascending: false }).limit(limit);
    if (missing(r.error)) return [];
    return must(r) as Rule[];
  },
  async pairs(mode: Mode, verdict: Pair["verdict"], limit = 60): Promise<Pair[]> {
    const r = await db().from("mech_pairs_latest").select("*").eq("mode", mode).eq("verdict", verdict)
      .order("q_value", { ascending: true }).limit(limit);
    if (missing(r.error)) return [];
    return must(r) as Pair[];
  },
  async pairCounts(mode: Mode): Promise<Record<string, number>> {
    const out: Record<string, number> = {};
    for (const v of ["rarer", "more_common", "as_expected", "too_little_evidence"] as const) {
      const r = await db().from("mech_pairs_latest").select("a", { count: "exact", head: true }).eq("mode", mode).eq("verdict", v);
      if (missing(r.error)) return {};
      out[v] = r.count ?? 0;
    }
    return out;
  },
  async combo(items: string[], mode: Mode): Promise<Combo> {
    return must(await db().rpc("mech_combo", { payload: { items, mode } })) as Combo;
  },
};

/** "apple_app_store:us" -> ["apple_app_store", "us"] */
export function splitMarket(m: string): [string, string] {
  const i = m.indexOf(":");
  return i < 0 ? [m, ""] : [m.slice(0, i), m.slice(i + 1)];
}

export const pct = (v: number | null | undefined, digits = 0) => (v == null ? "—" : `${(v * 100).toFixed(digits)}%`);
export const times = (v: number | null | undefined) => (v == null ? "—" : `${v >= 10 ? v.toFixed(0) : v.toFixed(1)}×`);
