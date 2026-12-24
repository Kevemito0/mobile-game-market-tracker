/** Reads and writes of the Idea Lab. Ideas live in the user's own rows (migration 0038) and in this browser tab; nothing else sees them. */
import { useMemo, useSyncExternalStore } from "react";
import { useAtlas, type Atlas } from "../lib/atlas";
import { must } from "../lib/data";
import { useAuth } from "../lib/hooks";
import { useLang, withLang, type Lang } from "../lib/lang";
import { onClear, refreshQuery, useQuery } from "../lib/query";
import { db } from "../lib/supabase";
import { useTaxonomy } from "../lib/taxonomy";
import { traitName } from "./design";
import "./tr";
import { makeCtx, traitsOfSpec, type Ctx, type OppRow } from "./engine";
import { langOf, relang } from "./relang";
import { makeReport, specKey, specOf, type Block } from "./generate";
import type { Results, TestPlan } from "./plan";
import { DEFAULT_PROFILE, ENGINE_VERSION, type Concept, type Design, type Profile, type Report, type Request, type Status } from "./types";

export interface Row { concept_id: number; title: string; status: Status; favorite: boolean; note: string | null; tags: string[]; links: Link[]; design: Design; report: Report; origin: Concept["origin"]; locked: Concept["locked"]; version: number; change: string | null; created_at: string; updated_at: string }
export interface Link { kind: "game" | "opportunity" | "research" | "web"; ref: string; title: string }
export interface Version { version: number; title: string; design: Design; change: string | null; created_at: string }
export interface Experiment { experiment_id: number; concept_id: number; concept_version: number; name: string; plan: TestPlan; results: Results; interpretation: string | null; decision: string | null; created_at: string; updated_at: string }
export interface ProfileRow { profile_id: number; name: string; data: Partial<Profile>; active: boolean }
const COLS = "concept_id,title,status,favorite,note,tags,links,design,report,origin,locked,version,change,created_at,updated_at";

export const labApi = {
  concepts: async () => must(await db().from("lab_concepts").select(COLS).order("updated_at", { ascending: false }).limit(500)) as Row[],
  create: async (c: Concept, status: Status = "interested", more: Partial<Pick<Row, "note" | "tags" | "links" | "favorite">> = {}) => must(await db().from("lab_concepts").insert({ title: c.design.title.trim().slice(0, 120) || "Untitled idea", design: c.design, report: c.report, origin: c.origin, locked: c.locked, status, ...more }).select(COLS).single()) as Row,
  update: async (id: number, p: Partial<Pick<Row, "title" | "status" | "favorite" | "note" | "tags" | "links" | "design" | "report" | "origin" | "locked" | "change">>) => must(await db().from("lab_concepts").update(p).eq("concept_id", id).select(COLS).single()) as Row,
  remove: async (id: number) => { must(await db().from("lab_concepts").delete().eq("concept_id", id)); },
  versions: async (id: number) => must(await db().from("lab_versions").select("version,title,design,change,created_at").eq("concept_id", id).order("version", { ascending: false }).limit(200)) as Version[],
  profiles: async () => must(await db().from("lab_profiles").select("profile_id,name,data,active").order("name")) as ProfileRow[],
  saveProfile: async (id: number | null, name: string, data: Profile) => (id ? must(await db().from("lab_profiles").update({ name, data, updated_at: new Date().toISOString() }).eq("profile_id", id).select("profile_id").single()) : must(await db().from("lab_profiles").insert({ name, data }).select("profile_id").single())) as { profile_id: number },
  removeProfile: async (id: number) => { must(await db().from("lab_profiles").delete().eq("profile_id", id)); },
  /** one active profile at a time, so the old one steps back first */
  activate: async (id: number | null) => { must(await db().from("lab_profiles").update({ active: false }).eq("active", true)); if (id) must(await db().from("lab_profiles").update({ active: true }).eq("profile_id", id)); },
  experiments: async () => must(await db().from("lab_experiments").select("experiment_id,concept_id,concept_version,name,plan,results,interpretation,decision,created_at,updated_at").order("created_at", { ascending: false }).limit(500)) as Experiment[],
  addExperiment: async (e: Pick<Experiment, "concept_id" | "concept_version" | "name" | "plan">) => must(await db().from("lab_experiments").insert(e).select("experiment_id").single()) as { experiment_id: number },
  updateExperiment: async (id: number, p: Partial<Pick<Experiment, "name" | "plan" | "results" | "interpretation" | "decision">>) => { must(await db().from("lab_experiments").update(p).eq("experiment_id", id)); },
  /** Only trait names travel, never the idea. */
  similar: async (sets: string[][]) => must(await db().rpc("lab_similar", { payload: { sets, limit: 25 } })) as ({ used: string[]; games: [number, number][] } | null)[],
  opps: async () => { const out: OppRow[] = []; for (let from = 0; from < 5000; from += 1000) { const r = must(await db().from("opportunities_latest").select("opp_key,name,opp_type,items,n_games,demand,demand_low,demand_high,competition,coverage,confidence,status").eq("scope", "all").order("opp_key").range(from, from + 999)) as unknown as OppRow[]; out.push(...r); if (r.length < 1000) break; } return out; },
};

/** Everything the engine needs, prepared once per visit. */
let base: { atlas: Atlas; label: (k: string) => string; opps: OppRow[]; ctx: Partial<Record<Lang, Ctx>> } | null = null;
/** The prepared data in one language. Labels and sentences about pairs live in it, so each language has its own. */
export function ctxFor(l: Lang): Ctx | null {
  if (!base) return null; const b = base;
  return (b.ctx[l] ??= withLang(l, () => makeCtx(b.atlas, (k) => traitName(k, b.label), l === "en" ? b.opps : b.opps.map((o) => ({ ...o, name: o.items.map((i) => traitName(i, b.label)).join(" + ") })))));
}
export function useLab(): { ctx: Ctx | null; error: string | null; loading: boolean; reload: () => void; empty: boolean } {
  const atlas = useAtlas(), tax = useTaxonomy(), opps = useQuery("lab-opps", labApi.opps, { ttlMs: 30 * 60_000 }), lang = useLang();
  const ctx = useMemo(() => { if (!atlas.data || !tax.ready || !opps.data) return null; if (base?.atlas !== atlas.data || base.opps !== opps.data) base = { atlas: atlas.data, label: tax.label, opps: opps.data, ctx: {} }; return ctxFor(lang); }, [atlas.data, tax, opps.data, lang]);
  return { ctx, error: ctx ? null : atlas.error ?? opps.error, loading: !ctx, reload: () => { atlas.reload(); opps.reload(); }, empty: atlas.data === null };
}
/** An idea in the asked language; sentences the user changed stay as they are. */
export function speak(c: Concept, p: Profile, to: Lang): Concept { const now = ctxFor(to), old = ctxFor(langOf(c)); return now && old ? relang(now, old, c, p, to) : c; }
export function useSpoken(c: Concept): Concept { const { profile } = useProfiles(), lang = useLang(); return useMemo(() => speak(c, profile, lang), [c, profile, lang]); }
const useUid = () => useAuth().session?.user.id ?? "";
export const useConcepts = () => { const k = `lab-concepts:${useUid()}`, q = useQuery(k, labApi.concepts, { ttlMs: 60_000 }); return { ...q, refresh: () => refreshQuery(k, labApi.concepts) }; };
export const useExperiments = () => { const k = `lab-tests:${useUid()}`, q = useQuery(k, labApi.experiments, { ttlMs: 60_000 }); return { ...q, refresh: () => refreshQuery(k, labApi.experiments) }; };
export function useProfiles() {
  const k = `lab-profiles:${useUid()}`, q = useQuery(k, labApi.profiles, { ttlMs: 5 * 60_000 }), row = q.data?.find((p) => p.active) ?? null;
  const profile = useMemo<Profile>(() => ({ ...DEFAULT_PROFILE, ...(row?.data ?? {}), ...(row ? { name: row.name } : {}) }), [row]);
  return { ...q, row, profile, refresh: () => refreshQuery(k, labApi.profiles) };
}

export const rowConcept = (r: Row): Concept => ({ schema: 1, key: `saved-${r.concept_id}`, design: { ...r.design, title: r.title }, report: r.report, origin: r.origin, locked: r.locked });

/** What is open in this tab: the last results and the idea on the workbench. Gone when the user signs out or closes the tab. */
export interface Bench { request: Request | null; results: Concept[]; front: string[]; notes: string[]; blocked: Block[]; stats: { considered: number; ms: number; rejected: Record<string, number> } | null; compare: Concept[]; draft: Concept | null; draftId: number | null; draftDirty: boolean; idea: string }
const EMPTY: Bench = { request: null, results: [], front: [], notes: [], blocked: [], stats: null, compare: [], draft: null, draftId: null, draftDirty: false, idea: "" };
let bench = EMPTY, owner = ""; const subs = new Set<() => void>(), KEY = "lab-bench";
/** Also written to this tab's own storage, so that a refresh does not lose unsaved ideas. Tied to the account and to the engine version. */
const keep = () => { try { sessionStorage.setItem(KEY, JSON.stringify({ owner, engine: ENGINE_VERSION, bench })); } catch { /* full or blocked: the ideas still live in memory */ } };
function attach(uid: string) {
  if (!uid || uid === owner) return;
  owner = uid; bench = EMPTY;
  try { const x = JSON.parse(sessionStorage.getItem(KEY) ?? "null"); if (x?.owner === uid && x.engine === ENGINE_VERSION) bench = { ...EMPTY, ...x.bench }; } catch { /* unreadable: start empty */ }
}
export const setBench = (p: Partial<Bench>) => { bench = { ...bench, ...p }; keep(); subs.forEach((f) => f()); };
export const getBench = () => bench;
export const useBench = () => { attach(useUid()); return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, getBench); };
onClear.add(() => { bench = EMPTY; owner = ""; try { sessionStorage.removeItem(KEY); } catch { /* nothing stored */ } subs.forEach((f) => f()); });

/** Compares ideas with real descriptions (original vectors) and puts the finding into their reports. A failure leaves the trait comparison in place. */
export async function withTexts(ctx: Ctx, cs: Concept[], p: Profile): Promise<Concept[]> {
  const out = [...cs];
  for (let i = 0; i < cs.length; i += 12) {
    const part = cs.slice(i, i + 12), r = await labApi.similar(part.map((c) => traitsOfSpec(specOf(c.design)))).catch(() => null);
    r?.forEach((x, j) => { if (x) { const c = part[j]; out[i + j] = { ...c, report: { ...makeReport(ctx, specOf(c.design), p, c.report.market, new Map(x.games.map(([id, s]) => [ctx.atlas.byId.get(id)?.id ?? id, s]))), computed: c.report.computed } }; } });
  }
  return out;
}
export const sameIdea = (a: Concept, b: Concept) => specKey(specOf(a.design)) === specKey(specOf(b.design)) && a.design.theme === b.design.theme;
export const download = (name: string, text: string, type: string) => { const u = URL.createObjectURL(new Blob([text], { type })), a = document.createElement("a"); a.href = u; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(u), 10_000); };
