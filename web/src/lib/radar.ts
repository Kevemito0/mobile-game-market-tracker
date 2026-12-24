/** Phase 3C.4 opportunity scores (migration 0025): precomputed by the daily job, read-only here. */
import { db } from "./supabase";
import { missing, must, one } from "./data";
import { atLeast, type Level, type Quality, type Scope } from "./gaps";

export type CompKey = "demand" | "competition" | "momentum" | "needs" | "comparable" | "novelty" | "feasibility";
export const COMPONENTS: { key: CompKey; label: string; short: string; help: string }[] = [
  { key: "demand", label: "Market demand", short: "Demand", help: "Chart positions, top-10 share and rating counts of its own games, compared with similar groups. Not downloads or revenue." },
  { key: "competition", label: "Low competition", short: "Low competition", help: "Higher = fewer, less alike and less dominated competitors. Pulled towards 50 when few games are seen or much of the market is unknown." },
  { key: "momentum", label: "Trend momentum", short: "Momentum", help: "Whether its share of chart positions is clearly rising or falling, also without its strongest game. 50 = no clear change. Needs 14 collected days." },
  { key: "needs", label: "Unmet player needs", short: "Player needs", help: "What players ask for or complain about in reviews. We collect no reviews yet." },
  { key: "comparable", label: "Comparable games", short: "Similar games", help: "How well the most similar games outside this group do. Its own games are never counted here." },
  { key: "novelty", label: "Novelty", short: "Novelty", help: "How unusual the mix is, reduced when the ingredients do not seem to fit together. Only for combinations and country differences." },
  { key: "feasibility", label: "Indie feasibility", short: "Feasibility", help: "How little it asks of a small team, from editable effort rules. A guide, not a time estimate." },
];
export type Status = "insufficient_data" | "early_signal" | "provisional_opportunity" | "research_candidate" | "prototype_candidate";
export const STATUS: Record<Status, { label: string; tone: "neutral" | "info" | "ok" | "warn"; help: string }> = {
  insufficient_data: { label: "Not enough data", tone: "neutral", help: "Too few games, no measurable demand, or less than half of the evidence." },
  early_signal: { label: "Early signal", tone: "warn", help: "Something can be measured, but the evidence is thin. Worth watching, not acting on." },
  provisional_opportunity: { label: "Provisional opportunity", tone: "info", help: "Good scores on enough games with reasonably certain traits." },
  research_candidate: { label: "Research candidate", tone: "info", help: "Also holds up over at least 14 days of history." },
  prototype_candidate: { label: "Prototype candidate", tone: "ok", help: "Strong, nearly complete evidence, checked by hand, and feasible. Never given at low confidence." },
};
export const STATUS_ORDER = Object.keys(STATUS) as Status[];

export type Scores = Record<CompKey, number | null>;
export interface Opp extends Scores {
  run_id: number; opp_key: string; scope: string; name: string; opp_type: "trait" | "theme" | "genre" | "genre_trait" | "pair"; items: string[]; genres: string[];
  traits: string[]; core_loop: string | null; n_games: number; contribution: number; coverage: number; full_low: number; full_high: number;
  provisional: number | null; demand_low: number | null; demand_high: number | null; missing: CompKey[]; band: string | null; position: number | null;
  status: Status; confidence: Level; quality: Quality; sections: string[]; feas_scope: Scope | null; feas_team: string | null; genre_list_extra: number;
  provisional_comparison: boolean; group_size: number; is_primary: boolean; comparables: number[];
}
export interface CompDetail { reason?: string; [k: string]: unknown }
export interface Similar { game: number; similarity: number; text: number; shared: string[]; same_genre: boolean; performance: number; best_position: number | null; large_publisher: boolean }
export interface Detail {
  components: Record<CompKey, CompDetail>; checks: { status: Status; text: string; ok: boolean }[]; why: string[]; fail: string[]; examples: number[];
  trend?: { warnings: string[]; days: number | null; days_needed: number; stage: string | null } | null;
  related?: { key: string; name: string; games: number }[]; supply: Record<string, number | null>;
  cross_store: Record<string, { games: number; ranked: number; top10: number }> | null; data_until: { charts: string | null; ratings: string | null };
}
export interface ScoreConfig { version: number; created_at: string; note: string; weights: Record<CompKey, number>; params: Record<string, unknown> }
/** How the 3C.5 estimates behave in one market and outcome. */
export interface ModelCheck { games: number; baseline?: number; publisher_correlation?: number; groups: number; charted_all?: number; charted_all_share?: number | null; strength?: [number, number, number]; prior_predictive_90?: number; posterior_predictive_90?: number }
export interface ScoreRun {
  run_id: number; calc_date: string; published_at: string; algorithm_version: string; config_version: number; input_version: string;
  sources: { genre_lists?: { genres: number; genres_read: number; rotations: number }; genre_only_games?: number; games?: number; games_scored?: number;
    ranking_history_days?: Record<string, number> };
  bayes_version?: string | null; bayes_config?: number | null; bayes_checks?: Record<string, Record<string, ModelCheck>> | null; data_until?: string | null;
  stats: { status?: Record<string, number>; available?: Record<CompKey, number>; primary?: number };
}
export interface Snapshot extends Scores {
  calc_date: string; algorithm_version: string; config_version: number; contribution: number; coverage: number; provisional: number | null; status: Status;
  n_games: number; sources: ScoreRun["sources"] & { cohort?: string };
  eligible?: boolean | null; exclusion_reasons?: string[] | null; bayes_version?: string | null; b_top?: (number | null)[] | null;
}
export interface Rotation { list_id: string; genre_name: string; first_collected: string | null; last_collected: string | null; readings: number; new_games: number; failures: number }
export type FeedbackKind = "interested" | "not_interested" | "worth_researching" | "prototype_candidate" | "too_expensive" | "too_complicated" | "already_explored" | "weak_evidence";
export const FEEDBACK: { key: FeedbackKind; label: string }[] = [
  { key: "interested", label: "Interested" }, { key: "not_interested", label: "Not interested" }, { key: "worth_researching", label: "Worth investigating" },
  { key: "prototype_candidate", label: "Prototype candidate" }, { key: "too_expensive", label: "Too expensive" }, { key: "too_complicated", label: "Too complicated" },
  { key: "weak_evidence", label: "Weak evidence" }, { key: "already_explored", label: "Already explored" },
];
export interface Mine { saved: Set<string>; notes: Map<string, string>; feedback: Map<string, { kind: FeedbackKind; id: number }> }
export interface Profile { asset_reuse?: boolean; experience?: string[]; team?: string; team_size?: number; engines?: string[] }

const COLS = "run_id,opp_key,scope,name,opp_type,items,genres,traits,core_loop,n_games,demand,competition,momentum,needs,comparable,novelty,feasibility," +
  "contribution,coverage,full_low,full_high,provisional,demand_low,demand_high,missing,band,position,status,confidence,quality,sections,feas_scope,feas_team," +
  "genre_list_extra,provisional_comparison,group_size,is_primary,comparables";

export const radarApi = {
  async run(): Promise<ScoreRun | null> {
    const r = await db().from("score_runs_valid").select("*").order("run_id", { ascending: false }).limit(1).maybeSingle();
    if (missing(r.error)) return null;
    return one(r) as ScoreRun | null;
  },
  async config(version: number): Promise<ScoreConfig | null> {
    return one(await db().from("score_configs").select("*").eq("version", version).maybeSingle()) as ScoreConfig | null;
  },
  async latestConfig(): Promise<ScoreConfig | null> {
    return one(await db().from("score_configs").select("*").order("version", { ascending: false }).limit(1).maybeSingle()) as ScoreConfig | null;
  },
  /** One idea per row: near-identical ones are folded into the largest (see Detail.related). */
  async scope(scope: string): Promise<Opp[]> {
    const r = await db().from("opportunities_latest").select(COLS).eq("scope", scope).eq("is_primary", true)
      .order("contribution", { ascending: false }).order("opp_key").limit(1000);
    if (missing(r.error)) return [];
    return must(r) as unknown as Opp[];
  },
  /** Country differences of every storefront. */
  async regional(): Promise<Opp[]> {
    return must(await db().from("opportunities_latest").select(COLS).contains("sections", ["regional"]).eq("is_primary", true)
      .order("contribution", { ascending: false }).order("opp_key").limit(1000)) as unknown as Opp[];
  },
  async genreTraits(): Promise<Opp[]> {
    return must(await db().from("opportunities_latest").select(COLS).eq("scope", "all").eq("opp_type", "genre_trait").limit(1000)) as unknown as Opp[];
  },
  async byKeys(keys: string[]): Promise<Opp[]> {
    if (!keys.length) return [];
    return must(await db().from("opportunities_latest").select(COLS).in("opp_key", keys.slice(0, 100))) as unknown as Opp[];
  },
  /** The same idea in every country. */
  async countries(items: string[]): Promise<Opp[]> {
    return must(await db().from("opportunities_latest").select(COLS).contains("items", items).containedBy("items", items).like("scope", "market:%").limit(100)) as unknown as Opp[];
  },
  async details(runId: number, keys: string[]): Promise<Map<string, Detail>> {
    if (!keys.length) return new Map();
    const r = must(await db().from("opportunities").select("opp_key,detail").eq("run_id", runId).in("opp_key", keys)) as { opp_key: string; detail: Detail }[];
    return new Map(r.map((x) => [x.opp_key, x.detail]));
  },
  async history(key: string): Promise<Snapshot[]> {
    return must(await db().from("opportunity_snapshots").select("*").eq("opp_key", key).order("calc_date").order("run_id").limit(400)) as Snapshot[];
  },
  async rotation(): Promise<Rotation[]> {
    return must(await db().from("genre_list_rotation").select("*").order("sort_order")) as Rotation[];
  },
  async mine(): Promise<Mine> {
    const [w, n, f] = await Promise.all([
      db().from("opportunity_watch").select("opp_key").limit(1000), db().from("opportunity_notes").select("opp_key,note").limit(1000),
      db().from("opportunity_feedback").select("event_id,opp_key,kind").order("event_id", { ascending: false }).limit(1000)]);
    const feedback: Mine["feedback"] = new Map();
    for (const x of must(f) as { event_id: number; opp_key: string; kind: FeedbackKind }[]) if (!feedback.has(x.opp_key)) feedback.set(x.opp_key, { kind: x.kind, id: x.event_id });
    return { saved: new Set((must(w) as { opp_key: string }[]).map((x) => x.opp_key)), notes: new Map((must(n) as { opp_key: string; note: string }[]).map((x) => [x.opp_key, x.note])), feedback };
  },
  async save(key: string, on: boolean): Promise<void> {
    const r = on ? await db().from("opportunity_watch").insert({ opp_key: key }) : await db().from("opportunity_watch").delete().eq("opp_key", key);
    if (r.error && r.error.code !== "23505") throw new Error(r.error.message);
  },
  async note(key: string, note: string): Promise<void> {
    const t = db().from("opportunity_notes");
    const r = note.trim() ? await t.upsert({ opp_key: key, note: note.trim(), updated_at: new Date().toISOString() }, { onConflict: "user_id,opp_key" }) : await t.delete().eq("opp_key", key);
    if (r.error) throw new Error(r.error.message);
  },
  async react(key: string, kind: FeedbackKind): Promise<void> {
    const r = await db().from("opportunity_feedback").insert({ opp_key: key, kind });
    if (r.error) throw new Error(r.error.message);
  },
  /** Takes the last word back. The database marks its copy in the private log as taken back too. */
  async unreact(id: number): Promise<void> {
    const r = await db().from("opportunity_feedback").delete().eq("event_id", id);
    if (r.error) throw new Error(r.error.message);
  },
  async addConfig(weights: Record<CompKey, number>, note: string): Promise<number> {
    return must(await db().rpc("score_config_add", { payload: { weights, note } })) as number;
  },
  async profile(): Promise<Profile> {
    return ((one(await db().from("gap_profile").select("profile").eq("id", 1).maybeSingle()) as { profile: Profile } | null)?.profile) ?? {};
  },
  async saveProfile(profile: Profile): Promise<void> {
    const r = await db().rpc("gap_edit", { payload: { profile } });
    if (r.error) throw new Error(r.error.message);
  },
};

// --- pure helpers -------------------------------------------------------------------------------

export interface Filters {
  genre: string; subgenre: string; mechanic: string; theme: string; loop: string; difficulty: string; team: string; coverage: string; confidence: string;
  competition: string; status: string;
}
export const DIFFICULTY = [{ value: "easy", label: "Easier" }, { value: "medium", label: "Medium" }, { value: "hard", label: "Hard" }] as const;
/** Null when feasibility was not measured: unknown is not "easy". */
export function difficulty(o: Pick<Opp, "feasibility">): "easy" | "medium" | "hard" | null {
  return o.feasibility === null ? null : o.feasibility >= 75 ? "easy" : o.feasibility >= 50 ? "medium" : "hard";
}
export function competitionLevel(o: Pick<Opp, "competition">): "low" | "medium" | "high" | null {
  return o.competition === null ? null : o.competition >= 55 ? "low" : o.competition >= 45 ? "medium" : "high";
}
const SIZE = ["S", "M", "L", "XL"];
export function matches(o: Opp, f: Filters): boolean {
  const has = (t: string) => !t || o.items.includes(t) || o.traits.includes(t);
  return (!f.genre || o.genres.includes(f.genre)) && has(f.subgenre) && has(f.mechanic) && has(f.theme) && (!f.loop || o.core_loop === f.loop || has(f.loop)) &&
    (!f.difficulty || difficulty(o) === f.difficulty) && (!f.team || (o.feas_scope !== null && SIZE.indexOf(o.feas_scope) <= SIZE.indexOf(f.team))) &&
    (!f.coverage || o.coverage >= Number(f.coverage)) && (!f.confidence || atLeast(o.confidence, f.confidence as Level)) &&
    (!f.competition || competitionLevel(o) === f.competition) && (!f.status || o.status === f.status);
}

/** Bands from most to least evidence; positions are only comparable inside one band. */
export function byBand(rows: Opp[]): { band: string; rows: Opp[] }[] {
  const m = new Map<string, Opp[]>();
  for (const o of rows) m.set(o.band ?? "none", [...(m.get(o.band ?? "none") ?? []), o]);
  const lo = (b: string) => (b === "none" ? -1 : Number(b.split("-")[0]));
  return [...m].sort((a, b) => lo(b[0]) - lo(a[0])).map(([band, r]) => ({ band, rows: r.sort((a, b) => b.contribution - a.contribution || a.opp_key.localeCompare(b.opp_key)) }));
}

/** How little we know (0-100): mean of missing evidence, unconfirmed traits, small sample and width of the demand range.
 *  Null without a demand estimate. Not a probability of failure. */
export function evidenceRisk(o: Opp): number | null {
  if (o.demand_low === null || o.demand_high === null) return null;
  const parts = [100 - o.coverage, 100 * (1 - (o.quality.classification?.confirmed_share ?? 0)), (100 * 10) / ((o.quality.sample?.games ?? 0) + 10), Math.min(100, 2 * (o.demand_high - o.demand_low))];
  return Math.round(parts.reduce((a, b) => a + b, 0) / parts.length);
}

/** Radar axes: measured components only. An unmeasured one has no point, not a zero. */
export const measured = (o: Scores) => COMPONENTS.filter((c) => o[c.key] !== null).map((c) => ({ name: c.short, value: o[c.key] as number }));

/** Snapshots of the newest algorithm and configuration; older versions are counted, never joined into one line. */
export function comparableHistory(s: Snapshot[]): { rows: Snapshot[]; other: number; cohortChanged: boolean } {
  const last = s[s.length - 1];
  if (!last) return { rows: [], other: 0, cohortChanged: false };
  // score2 differs from score1 only in how momentum is measured: without a momentum value both give the same number
  const key = (x: Snapshot) => (x.momentum === null && (x.algorithm_version === "score1" || x.algorithm_version === "score2") ? "score1-2" : x.algorithm_version);
  const rows = s.filter((x) => key(x) === key(last) && x.config_version === last.config_version);
  return { rows, other: s.length - rows.length, cohortChanged: new Set(rows.map((x) => x.sources?.cohort ?? "")).size > 1 };
}
export const weightsOk = (w: Record<CompKey, number>) =>
  COMPONENTS.every((c) => Number.isFinite(w[c.key]) && w[c.key] >= 0) && Math.abs(COMPONENTS.reduce((s, c) => s + w[c.key], 0) - 100) < 1e-9;
