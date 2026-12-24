/** Phase 3C.1 game intelligence (migration 0015): reads and the review action. */
import { db } from "./supabase";
import { missing, must, one } from "./data";
import { fetchQuery, share } from "./query";

export type Provenance = "official" | "manually_verified" | "machine_inferred";
export interface GameAttribute {
  app_id: number; dimension: string; category: string | null; attr_key: string; label: string; parent_key: string | null;
  provenance: Provenance; method: string; model_version: string | null; evidence_text: string | null; source: string;
  score: number | null; calibrated_confidence: number | null; created_at: string | null; pri: number;
  verification_status: "verified" | "official" | "unreviewed";
}
export interface TaxAttr { attr_key: string; dimension: string; category: string | null; label: string; parent_key: string | null; description: string | null }
export interface Similar { app_id: number; similarity: number; store_id: string; name: string; main_genre: string | null; text_kind: string }
export interface Coverage {
  games: number; embedded: number; with_machine: number; with_official: number; with_manual: number;
  fully_reviewed: number; validation_games: number; decisions: number; last_run: string | null;
}
export interface QueueRow { app_id: number; store_id: string; suggestions: number; keyword_suggestions: number; suggested_at: string; best_rank: number | null; fully_reviewed: boolean }
/** Manual verification queue (0022): influence x uncertainty, computed by the market gap job. */
export interface VerifyRow { app_id: number; position: number; priority: number; findings: number; unconfirmed: string[]; candidates: string[]; reasons: string[] }
export interface Cluster {
  run_id: number; cluster_id: number; size: number; suggested_name: string; keywords: string[];
  genre_distribution: { genre: string; games: number; share: number }[];
  common_mechanics: { attr_key: string; label: string; games: number; share: number }[];
  representative_app_ids: number[]; similar_clusters: { cluster_id: number; similarity: number }[];
  store_distribution: { store_id: string; games: number }[];
}
export interface ClusterRun { run_id: number; model: string; params: Record<string, unknown>; n_games: number; n_clustered: number; n_noise: number; created_at: string }
export interface Quality {
  eval_set?: string; attr_key: string; label: string; dimension: string; method: string; support: number; predicted: number;
  tp: number; fp: number; fn: number; precision: number | null; recall: number | null; f1: number | null; enough_support?: boolean; note?: string | null;
}
export interface IntelRun { run_id: number; started_at: string; finished_at: string | null; status: string; model: string | null; model_version: string | null; stats: Record<string, unknown> }
export type Decision = "approve" | "reject" | "add" | "clear";

export const DIMENSIONS: { key: string; label: string; help: string }[] = [
  { key: "genre", label: "Genre", help: "The store's genre is official. Other genres are suggestions." },
  { key: "subgenre", label: "Subgenre", help: "A narrower kind of game inside a genre." },
  { key: "mechanic", label: "Mechanics", help: "What you actually do in the game." },
  { key: "core_loop", label: "Core loop", help: "The cycle a player repeats." },
  { key: "art_style", label: "Art style", help: "How the game looks." },
  { key: "graphics", label: "2D / 3D", help: "" },
  { key: "camera", label: "Camera", help: "" },
  { key: "controls", label: "Controls", help: "" },
  { key: "session", label: "Session length", help: "" },
  { key: "monetization", label: "Monetization", help: "How the game makes money. Price comes from the store." },
  { key: "players", label: "Players", help: "" },
  { key: "connectivity", label: "Online / offline", help: "" },
  { key: "complexity", label: "Complexity", help: "" },
  { key: "motivation", label: "Player motivations", help: "Why people enjoy it, as the description presents it." },
  { key: "setting", label: "Setting / theme", help: "" },
];

export const METHOD_LABEL: Record<string, string> = {
  manual_review: "Checked by a person",
  game_mechanics: "Checked by a person (with proof)",
  store_genre: "Store genre",
  store_tag: "Store tag",
  price: "Store price",
  keyword: "Mentioned in the store text",
  zero_shot: "Description reads like it (AI)",
  trained_classifier: "Learned from checked games (AI)",
  store_label_classifier: "Reads like games the stores label this way (AI)",
  derived_rule: "Implied by its other traits (rule)",
};

/** Plain-language strength for a raw similarity score; never shown as a percentage or probability. */
export function strength(a: Pick<GameAttribute, "method" | "score" | "calibrated_confidence">): string | null {
  if (a.calibrated_confidence != null) return `${Math.round(a.calibrated_confidence * 100)}% likely (calibrated)`;
  if (a.method === "keyword" && a.score != null) return a.score > 1 ? `${a.score} phrases found` : "1 phrase found";
  if (a.method === "zero_shot" && a.score != null) return `similarity ${a.score.toFixed(2)} (not a probability)`;
  return null;
}

export const intelApi = {
  async coverage(): Promise<Coverage | null> {
    const r = await db().from("intel_coverage").select("*").maybeSingle();
    if (missing(r.error)) return null;
    return one(r) as Coverage;
  },
  attributes: (appId: number) => share(`attributes:${appId}`, async (): Promise<GameAttribute[]> => {
    const r = await db().from("intel_game_attributes").select("*").eq("app_id", appId).order("pri").order("dimension").order("label");
    if (missing(r.error)) return [];
    return must(r) as GameAttribute[];
  }),
  async attributesFor(appIds: number[]): Promise<GameAttribute[]> {
    if (!appIds.length) return [];
    const r = await db().from("intel_game_attributes").select("app_id,dimension,attr_key,label,provenance,method,score,calibrated_confidence,pri,verification_status")
      .in("app_id", appIds.slice(0, 100));
    if (missing(r.error)) return [];
    return must(r) as GameAttribute[];
  },
  async similar(appId: number, limit = 12, storeId?: string): Promise<Similar[]> {
    const r = await db().rpc("intel_similar_games", { payload: { app_id: appId, limit, ...(storeId ? { store_id: storeId } : {}) } });
    if (missing(r.error)) return [];
    return must(r) as Similar[];
  },
  async hasEmbedding(appId: number): Promise<boolean> {
    const r = await db().from("intel_embeddings").select("app_id").eq("app_id", appId).limit(1);
    if (missing(r.error)) return false;
    return (must(r) as unknown[]).length > 0;
  },
  taxonomy: () => fetchQuery("taxonomy-rows", async (): Promise<TaxAttr[]> => {
    const r = await db().from("intel_taxonomy").select("attr_key,dimension,category,label,parent_key,description").eq("active", true).order("label");
    if (missing(r.error)) return [];
    return must(r) as TaxAttr[];
  }, { ttlMs: 60 * 60_000 }),
  async canReview(): Promise<boolean> {
    const r = await db().rpc("can_review_intel");
    if (r.error) return false;
    return r.data === true;
  },
  async queue(limit = 25): Promise<QueueRow[]> {
    const r = await db().from("intel_review_queue").select("*").eq("fully_reviewed", false)
      .order("best_rank", { ascending: true, nullsFirst: false }).order("suggestions", { ascending: false }).limit(limit);
    if (missing(r.error)) return [];
    return must(r) as QueueRow[];
  },
  /** Games whose check helps most first; games checked since the last run are left out. */
  async verifyQueue(limit = 30): Promise<VerifyRow[]> {
    const r = await db().from("intel_verification_queue").select("app_id,position,priority,findings,unconfirmed,candidates,reasons").order("position").limit(limit * 2);
    if (missing(r.error)) return [];
    const rows = must(r) as VerifyRow[];
    if (!rows.length) return [];
    const v = await db().from("intel_verified_games").select("app_id").in("app_id", rows.map((x) => x.app_id));
    const done = new Set(((v.data ?? []) as { app_id: number }[]).map((x) => x.app_id));
    return rows.filter((x) => !done.has(x.app_id)).slice(0, limit);
  },
  async review(appId: number, decisions: { attr_key: string; decision: Decision; note?: string }[], fullyReviewed = false, dimensions?: string[]):
    Promise<{ decisions: number; fully_reviewed: boolean; validation: boolean | null }> {
    return must(await db().rpc("intel_review", { payload: { app_id: appId, decisions, fully_reviewed: fullyReviewed, ...(dimensions ? { dimensions } : {}) } }));
  },
  async clusters(): Promise<{ run: ClusterRun | null; clusters: Cluster[] }> {
    const [run, cl] = await Promise.all([
      db().from("intel_cluster_runs").select("*").order("run_id", { ascending: false }).limit(1).maybeSingle(),
      db().from("intel_clusters_latest").select("*").order("size", { ascending: false }),
    ]);
    if (missing(run.error) || missing(cl.error)) return { run: null, clusters: [] };
    return { run: must(run) as ClusterRun | null, clusters: must(cl) as Cluster[] };
  },
  async clusterMembers(runId: number, clusterId: number): Promise<{ app_id: number; membership: number }[]> {
    return must(await db().from("intel_cluster_members").select("app_id,membership").eq("run_id", runId).eq("cluster_id", clusterId)
      .order("membership", { ascending: false }).limit(60));
  },
  async officialQuality(): Promise<Quality[]> {
    const r = await db().from("intel_eval_latest").select("*").in("eval_set", ["official_genre", "official_tags"]);
    if (missing(r.error)) return [];
    return must(r) as Quality[];
  },
  async manualQuality(): Promise<Quality[]> {
    const r = await db().from("intel_manual_quality").select("*");
    if (missing(r.error)) return [];
    return must(r) as Quality[];
  },
  async classifierEval(): Promise<Quality[]> {
    const r = await db().from("intel_eval_latest").select("*");
    if (missing(r.error)) return [];
    return must(r) as Quality[];
  },
  async runs(): Promise<IntelRun[]> {
    const r = await db().from("intel_runs").select("*").order("run_id", { ascending: false }).limit(5);
    if (missing(r.error)) return [];
    return must(r) as IntelRun[];
  },
};
