/** Phase 3C.8: data health, companies, quick review and the import centre (migrations 0029-0031). */
import { db } from "./supabase";
import { missing, must, one } from "./data";
import { splitCsvLine } from "./trendsCsv";

/** [value, listings, description, English, other language, icon, screenshots, rating, release date, developer, classified, checked, average ranking days] */
export type CovRow = [string, ...number[]];
export const COV_FIELDS: { i: number; label: string; help: string }[] = [
  { i: 2, label: "Description", help: "The store's own text about the game. The AI reads traits from it." },
  { i: 3, label: "English text", help: "A description written in English by the store or the developer." },
  { i: 4, label: "Local text", help: "A description in another language, such as Turkish or Japanese." },
  { i: 5, label: "Icon", help: "The game's store icon." },
  { i: 6, label: "Screenshots", help: "At least one store screenshot." },
  { i: 7, label: "Rating", help: "A rating value from the store." },
  { i: 8, label: "Release date", help: "A release date stated by the store." },
  { i: 9, label: "Developer", help: "The name of the developer or seller." },
  { i: 10, label: "AI traits", help: "The AI found at least one possible trait. This is a suggestion, not a fact." },
  { i: 11, label: "Checked", help: "A person has checked the game's traits." },
];
export type Facet = "store" | "country" | "genre" | "subgenre" | "mechanic" | "setting" | "core_loop" | "developer" | "release_year" | "age" | "language" | "ranking" | "cohort";
export interface Cohort { cohort: string; label: string; how: string; bias: string; in_analysis: boolean; first: number; any: number; only_here: number }
export interface Gap { key: string; missing: number; of: number; pct: number; score: number }
export interface StorageState { pct: number; basis: "measured" | "estimate"; bytes: number; level: "ok" | "notice" | "warning" | "high" | "critical"; levels: number[]; per_day: number; per_game: number; fixed_per_day: number; new_games_per_day: number; measured_days: number; days_needed: number; limit_bytes: number; discovery_allowed: boolean; discovery_stop_pct: number }
export interface PilotRow { genre: string; readings: number; entries: number; games: number; new: number; failures: number; described: number; classified: number; ranked_too: number }
export interface HealthReport {
  totals: Record<string, number>; coverage: Partial<Record<Facet, CovRow[]>>; cohorts: Cohort[]; cohort_by_store: [string, string, number][]; new_games: [string, string, number][];
  discovery: { day: string; cohort: string; shown: number; unknown: number; accepted: number }[]; charts: [string, string, number, number, number | null][];
  history: { chart_days: number; gates: Record<string, number>; first_day: string | null; trait_versions_since: string | null };
  manual: { reviewed_games: number; random_done: number; random_needed: number; active_done: number; open: number };
  training: { observed_games: number; observations: number; labelled: number; next_label: string | null; outcomes: number };
  requests: { run_id: number; at: string; status: string; hosts: Record<string, number> | null }[]; request_limits: Record<string, number>; pilot: PilotRow[] | null;
  health: { ok: boolean; steps: { ok: boolean; step: string; detail: string; last_at: string | null }[] }; storage: StorageState; leakage: Record<string, number>;
  duplicates: { same_game_two_stores: number; waiting_links: number }; gaps: Gap[] | null;
}
export interface HealthDay { day: string; stats: Record<string, number> }
export interface Finding { finding_id: number; check_key: string; subject: string; detail: string; opened_at: string; last_seen: string; closed_at: string | null }
export interface Check { check_key: string; label: string; help: string; level: "problem" | "warning" | "note" }

export const GAP_TEXT: Record<string, { title: string; text: string }> = {
  manual_checks: { title: "No games checked at random yet", text: "Until people check a random sample, nobody can say how often the AI is right. Ten minutes a day in Quick review closes this." },
  history: { title: "Too few days of history", text: "Trends, forecasts and training need weeks of daily lists. Only time closes this; past days cannot be bought or rebuilt." },
  never_ranked: { title: "Mostly games that are already visible", text: "Our games mainly come from store lists. Games that never reach a list are rare here, so we cannot learn from them yet." },
  descriptions: { title: "Games without a description", text: "Without the store text the AI cannot tell what a game is about." },
  english: { title: "Games without an English text", text: "The AI reads other languages too, but finds less in them." },
  release_dates: { title: "Games without a release date", text: "We do not guess dates, so these games are left out of anything about age." },
  genres: { title: "Games without a genre", text: "Shown as “Not known” instead of being guessed." },
  screenshots: { title: "Games without screenshots", text: "Only matters for how a game page looks." },
  ratings: { title: "Games without a rating", text: "A missing rating is not a low rating." },
  reviews: { title: "No player reviews", text: "No source with a suitable licence and recent data has been approved." },
  play_rankings: { title: "No Google Play rankings", text: "Google's public pages only show hand-picked lists. We have no allowed source for its rankings." },
};

export const HOST_NAME: Record<string, string> = { "itunes.apple.com": "App Store", "play.google.com": "Google Play" };

/** Size in `days` at today's speed. Not a promise: the speed changes with new games. */
export function projectBytes(s: Pick<StorageState, "bytes" | "per_day">, days: number): number { return s.bytes + s.per_day * days; }
export function daysUntil(s: Pick<StorageState, "bytes" | "per_day" | "limit_bytes">, pct: number): number | null {
  const left = s.limit_bytes * pct / 100 - s.bytes;
  if (left <= 0) return 0;
  return s.per_day > 0 ? Math.floor(left / s.per_day) : null;
}
/** Share of listings that have a field, or null when the group is empty. */
export const share = (r: CovRow, i: number): number | null => (r[1] ? Math.round((100 * (r[i] as number)) / (r[1] as number)) : null);

/** One row per day with a column per discovery path; days without new games stay out instead of being drawn as zero. */
export function byDay(rows: [string, string, number][], known: string[]): Record<string, unknown>[] {
  const out = new Map<string, Record<string, unknown>>();
  for (const [day, cohort, n] of rows) {
    const r = out.get(day) ?? { day };
    const k = known.includes(cohort) ? cohort : "rest";
    r[k] = ((r[k] as number) ?? 0) + n;
    out.set(day, r);
  }
  return [...out.values()].sort((a, b) => String(a.day).localeCompare(String(b.day)));
}

export type PilotAdvice = "waiting" | "continue" | "reduce" | "stop";
/** Advice needs at least two readings: one reading cannot show whether new games keep coming. */
export function pilotAdvice(p: PilotRow): PilotAdvice {
  if (p.readings < 2 || !p.entries) return "waiting";
  const perReading = p.new / p.readings;
  return perReading >= 10 ? "continue" : perReading >= 3 ? "reduce" : "stop";
}

export const healthApi = {
  async report(): Promise<{ computed_at: string; report: HealthReport } | null> {
    const r = await db().from("health_report").select("computed_at,report").limit(1).maybeSingle();
    if (missing(r.error)) return null;
    if (r.error) throw new Error(r.error.message);
    return r.data as { computed_at: string; report: HealthReport } | null;
  },
  async days(): Promise<HealthDay[]> {
    return ((must(await db().from("health_daily").select("day,stats").order("day", { ascending: false }).limit(180)) as HealthDay[])).reverse();
  },
  async storageDays(): Promise<{ day: string; bytes: number }[]> {
    return ((must(await db().from("storage_daily").select("day,bytes").order("day", { ascending: false }).limit(180)) as { day: string; bytes: number }[])).reverse();
  },
  async findings(): Promise<{ checks: Check[]; findings: Finding[] }> {
    const [c, f] = await Promise.all([db().from("quality_checks").select("check_key,label,help,level"), db().from("quality_findings").select("*").order("opened_at", { ascending: false }).limit(100)]);
    return { checks: must(c) as Check[], findings: must(f) as Finding[] };
  },
};

// --- companies ----------------------------------------------------------------------------------
export interface Company {
  company_id: number; name: string; games: number; stores: string[]; countries: string[]; first_release: string | null; last_release: string | null; releases_12m: number; releases_per_year: number | null;
  charted: number; best_rank: number | null; top25: number; on_charts_now: number; new_charted: number; diversity: number | null; small_strong: boolean;
}
export interface CompanyDetail extends Company { accounts: { account_id: number; store: string; name: string; games: number; id_known: boolean }[]; app_ids: number[]; genres: [string, number][]; traits: [string, number][]; parent_id: number | null }
export interface Relation { relation_id: number; kind: string; method: string; evidence: Record<string, unknown>; a: number; a_name: string; a_store: string; a_games: number; b: number; b_name: string; b_store: string; b_games: number }
/** Plain reasons to look at a developer. Each is a count in our own data; none says anything about its size, money or staff. */
export function reasons(c: Company): string[] {
  const out: string[] = [], n = (x: number, w: string) => `${x} ${w}${x === 1 ? "" : "s"}`;
  if (c.top25 > 0 && c.games <= 3) out.push(c.games === 1 ? "Its only game we know reached a top 25" : `${c.top25} of ${c.games} games reached a top 25`);
  if (c.new_charted > 0) out.push(`${n(c.new_charted, "new game")} on a ranking`);
  if (c.games >= 3 && c.charted / c.games >= 0.6) out.push(`${c.charted} of ${c.games} games ranked`);
  if (c.top25 > 0 && c.countries.length >= 6) out.push(`seen in ${c.countries.length} countries`);
  return out;
}
export type CompanySort = "games" | "best" | "recent" | "active";
const C_COLS = "company_id,name,games,stores,countries,first_release,last_release,releases_12m,releases_per_year,charted,best_rank,top25,on_charts_now,new_charted,diversity,small_strong";
export const companyApi = {
  async list(o: { text: string; sort: CompanySort; small: boolean; store: string }): Promise<Company[]> {
    let q = db().from("company_stats").select(C_COLS);
    // a pattern character typed by the user is searched for as text
    if (o.text) q = q.ilike("name", `%${o.text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
    if (o.small) q = q.eq("small_strong", true);
    if (o.store) q = q.contains("stores", [o.store]);
    const [col, asc] = ({ games: ["games", false], best: ["best_rank", true], recent: ["last_release", false], active: ["releases_12m", false] } as const)[o.sort];
    const r = await q.order(col, { ascending: asc, nullsFirst: false }).order("company_id").limit(60);
    if (missing(r.error)) return [];
    return must(r) as Company[];
  },
  /** Developers whose games reached a ranking: the pool for "Interesting". */
  async charted(): Promise<Company[]> {
    const r = await db().from("company_stats").select(C_COLS).gt("charted", 0).order("best_rank").order("company_id").limit(1000);
    return missing(r.error) ? [] : (must(r) as Company[]);
  },
  /** The company a store page belongs to. */
  async of(appId: number): Promise<{ company_id: number; name: string } | null> {
    const r = await db().from("company_stats").select("company_id,name").contains("app_ids", [appId]).limit(1).maybeSingle();
    return missing(r.error) ? null : (one(r) as { company_id: number; name: string } | null);
  },
  async get(id: number): Promise<CompanyDetail | null> {
    const r = await db().from("company_stats").select("*").eq("company_id", id).maybeSingle();
    if (r.error) throw new Error(r.error.message);
    return r.data as CompanyDetail | null;
  },
  async relations(): Promise<Relation[]> {
    const r = await db().from("company_relations_open").select("*").order("relation_id").limit(30);
    if (missing(r.error)) return [];
    return must(r) as Relation[];
  },
  async decide(relation_id: number, decision: "confirmed" | "rejected"): Promise<void> { must(await db().rpc("company_decide", { payload: { relation_id, decision } })); },
};

// --- quick review -------------------------------------------------------------------------------
export interface Suggestion { attr_key: string; label: string; dimension: string; official: boolean; methods: string[] | null; confidence: number | null; evidence: string | null }
export interface ReviewCard { app_id: number; purpose: "random" | "active"; reason: string | null; position: number; store_id: string; name: string; icon: string | null; genre: string | null; lang: string | null; description: string | null; suggestions: Suggestion[] }
export interface ReviewDeck { can_review: boolean; done_today: number; random_done: number; random_needed: number; active_done: number; cards: ReviewCard[] }
export type Answer = "approve" | "reject" | "unknown";
/** What is sent for one card. Nothing is assumed about a suggestion without an answer, and the game only counts as fully checked when every one has been answered. */
/** What decides whether a game counts as fully checked. Genre, theme, money and players are welcome but optional. */
export const MAIN_DIMS = ["mechanic", "core_loop"];
export type Role = "main" | "supporting";
export function reviewPayload(card: ReviewCard, answers: Record<string, Answer>, added: string[], nothingElse: boolean, roles: Record<string, Role> = {}) {
  const role = (k: string, yes: boolean) => (yes && roles[k] ? { role: roles[k] } : {});
  const decisions = [...card.suggestions.filter((s) => answers[s.attr_key]).map((s) => ({ attr_key: s.attr_key, decision: answers[s.attr_key] as string, ...role(s.attr_key, answers[s.attr_key] === "approve") })),
    ...added.filter((k) => !card.suggestions.some((s) => s.attr_key === k)).map((k) => ({ attr_key: k, decision: "add", ...role(k, true) }))];
  const complete = nothingElse && card.suggestions.every((s) => !MAIN_DIMS.includes(s.dimension) || answers[s.attr_key] === "approve" || answers[s.attr_key] === "reject");
  return { app_id: card.app_id, action: "done" as const, decisions, complete };
}
/** The words a suggestion rests on. A suggestion from the overall meaning has no exact words to show. */
export function evidenceText(e: string | null): string | null {
  if (!e) return null;
  if (/closest to:/.test(e)) return "Read from the overall meaning, no exact words.";
  const m = e.match(/^Store text mentions “(.+?)”: “([\s\S]*)”$/);
  return m ? `In the text: “${m[2]}”` : e;
}
export const reviewApi = {
  async deck(): Promise<ReviewDeck | null> {
    const r = await db().rpc("quick_review_cards", { payload: { limit: 20 } });
    if (missing(r.error)) return null;
    return must(r) as ReviewDeck;
  },
  async submit(payload: unknown): Promise<void> { must(await db().rpc("quick_review_submit", { payload })); },
};

// --- import centre ------------------------------------------------------------------------------
export const LICENCES: { value: string; label: string; ok: boolean }[] = [
  { value: "own_research", label: "My own research", ok: true }, { value: "public_domain", label: "Public domain", ok: true }, { value: "cc0", label: "CC0 (no conditions)", ok: true },
  { value: "cc_by", label: "CC BY (name the author)", ok: true }, { value: "cc_by_sa", label: "CC BY-SA (name the author, share alike)", ok: true },
  { value: "permission", label: "I have written permission", ok: true }, { value: "licensed_private", label: "Report I may use privately", ok: true },
  { value: "cc_by_nc", label: "CC BY-NC (non-commercial only)", ok: false }, { value: "unknown", label: "I don't know", ok: false },
];
export interface ImportPreview {
  kind: "figures" | "games"; bytes: number; fits: boolean; licence_problem: string | null; storage: StorageState;
  rows?: number; usable?: number; problems?: number; duplicates?: number; without_store_id?: number; matched?: number; suggested?: number; unknown_game?: number; already_imported?: number;
  examples?: { row: number; title: string | null; problem: string | null; match: string; basis: string | null; app_id: number | null }[];
  accepted?: Record<string, number>; newly_created?: Record<string, number>; rejected?: { section: string; index: number; id?: string; reason: string }[]; rejected_count?: number;
}
export interface Batch { batch_id: number; kind: string; file_name: string; source: string; source_url: string | null; licence: string; status: "imported" | "undone"; counts: Record<string, unknown>; imported_at: string; undone_at: string | null }
export interface OpenRow { row_id: number; title: string | null; developer: string | null; app_id: number; match_basis: string }
export interface AuditRow { metric_id: number; metric_name: string; subject_kind: string; subject: string | null; period_start: string | null; period_end: string | null; data_class: string; use: string; in_scores: boolean; reason: string }

const ALIAS: Record<string, string[]> = {
  title: ["title", "name", "app_name", "game", "game_name", "app name"], developer: ["developer", "publisher", "developer_name", "company"],
  apple_id: ["apple_id", "app_store_id", "trackid", "track_id", "itunes_id"], package_name: ["package_name", "package", "app_id", "appid", "play_id", "google_play_id"],
};
/** Reads a list of games. Every original column is kept as written; the four columns used for matching are added beside them. */
export function parseGames(text: string, isJson: boolean): Record<string, unknown>[] {
  let rows: Record<string, unknown>[];
  if (isJson) {
    let d: unknown;
    try { d = JSON.parse(text); } catch { throw new Error("This is not valid JSON."); }
    rows = (Array.isArray(d) ? d : (d as { rows?: unknown })?.rows) as Record<string, unknown>[];
    if (!Array.isArray(rows) || rows.some((r) => !r || typeof r !== "object" || Array.isArray(r))) throw new Error("Expected a list of games, one object per game.");
  } else {
    const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((l) => l.trim());
    if (lines.length < 2) throw new Error("The file has no rows.");
    const head = splitCsvLine(lines[0]).map((h) => h.trim());
    rows = lines.slice(1).map((l, i) => {
      const c = splitCsvLine(l);
      if (c.length !== head.length) throw new Error(`Row ${i + 2} has ${c.length} columns, the header has ${head.length}.`);
      return Object.fromEntries(head.map((h, j) => [h, c[j]]).filter(([h, v]) => h && v !== ""));
    });
  }
  if (!rows.length) throw new Error("The file has no rows.");
  const found = new Set<string>();
  const out = rows.map((r) => {
    const lower = new Map(Object.keys(r).map((k) => [k.trim().toLowerCase(), k]));
    const extra: Record<string, string> = {};
    for (const [to, names] of Object.entries(ALIAS)) {
      const k = names.find((n) => lower.has(n));
      const v = k ? r[lower.get(k)!] : undefined;
      if (v !== undefined && v !== null && String(v).trim()) { extra[to] = String(v).trim(); found.add(to); }
    }
    return { ...r, ...extra };
  });
  if (!found.has("title") && !found.has("apple_id") && !found.has("package_name")) throw new Error("No column with a game title or a store ID. Name one of them “title”, “apple_id” or “package_name”.");
  return out;
}
export const importApi = {
  async preview(p: unknown): Promise<ImportPreview> { return must(await db().rpc("import_preview", { payload: p })) as ImportPreview; },
  async run(p: unknown): Promise<{ batch_id: number }> { return must(await db().rpc("import_run", { payload: p })) as { batch_id: number }; },
  async undo(batch_id: number): Promise<{ removed: number }> { return must(await db().rpc("import_undo", { payload: { batch_id } })) as { removed: number }; },
  async decide(row_id: number, decision: "confirmed" | "rejected"): Promise<void> { must(await db().rpc("import_decide", { payload: { row_id, decision } })); },
  async batches(): Promise<Batch[]> { return must(await db().from("import_batches").select("batch_id,kind,file_name,source,source_url,licence,status,counts,imported_at,undone_at").order("batch_id", { ascending: false }).limit(30)) as Batch[]; },
  async openRows(): Promise<OpenRow[]> { return must(await db().from("import_rows").select("row_id,title,developer,app_id,match_basis").eq("match_status", "suggested").order("row_id").limit(30)) as OpenRow[]; },
  async audit(): Promise<AuditRow[]> { return must(await db().from("external_metric_audit").select("*").order("metric_id")) as AuditRow[]; },
};
