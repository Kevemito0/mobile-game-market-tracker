/** Reads and writes of the personal part. All of it lives in the user's own rows (migration 0039); the learning itself runs in this browser. */
import { useMemo } from "react";
import type { G } from "../lib/atlas";
import { must } from "../lib/data";
import { useAuth } from "../lib/hooks";
import { T } from "../lib/lang";
import { cachedData, refreshQuery, useQuery } from "../lib/query";
import { db } from "../lib/supabase";
import { candidates, generate, personal, request, specOf, tighten } from "../lab/generate";
import type { Ctx } from "../lab/engine";
import { labApi, useProfiles } from "../lab/store";
import { DEFAULT_PROFILE, type Concept, type Constraints, type Mode, type Profile } from "../lab/types";
import { fit, pack, type Fit } from "./bt";
import { affinities, PLAY_IN_BUILD, signals } from "./content";
import { evaluate, statedBy, type Report } from "./evaluate";
import { pairsOf, rowsOf, usable, type Ev, type Question, type Shown } from "./events";
import { FEATURE_VERSION, minus, seenOf, vec } from "./features";
import type { Taste } from "./rank";
import { NEED, state } from "./stages";

export interface ModelRow { model_id: number; kind: Question; version: number; feature_version: string; trained_at: string; cutoff: number; n: number; config: Record<string, unknown>; weights: Fit; metrics: Partial<Report>; status: "candidate" | "active" | "retired" | "rejected"; previous_id: number | null; note: string | null }
const EV = "event_id,profile_id,kind,ref,action,value,concept_version,session_id,source,reasons,shown,taxonomy_version,model_version,retracted_at,created_at", MAX = 6000;
export const session = Math.random().toString(36).slice(2, 10);
export const tasteApi = {
  events: async () => { const out: Ev[] = []; for (let from = 0; from < MAX; from += 1000) { const r = must(await db().from("preference_events").select(EV).order("event_id", { ascending: false }).range(from, from + 999)) as unknown as Ev[]; out.push(...r); if (r.length < 1000) break; } return out; },
  models: async () => must(await db().from("taste_models").select("model_id,profile_id,kind,version,feature_version,trained_at,cutoff,n,config,weights,metrics,status,previous_id,note").order("model_id", { ascending: false }).limit(60)) as unknown as (ModelRow & { profile_id: number })[],
  add: async (e: { profile_id: number; kind: string; ref: string; action: string; source: string; reasons?: string[]; shown?: Shown; model_version?: string; concept_version?: number }) => must(await db().from("preference_events").insert({ ...e, session_id: session }).select(EV).single()) as unknown as Ev,
  retract: async (id: number) => { must(await db().from("preference_events").update({ retracted_at: new Date().toISOString() }).eq("event_id", id)); },
  restore: async (id: number) => { must(await db().from("preference_events").update({ retracted_at: null }).eq("event_id", id)); },
  reasons: async (id: number, reasons: string[]) => { must(await db().from("preference_events").update({ reasons }).eq("event_id", id)); },
  erase: async (id: number) => { must(await db().from("preference_events").delete().eq("event_id", id)); },
  saveModel: async (m: Record<string, unknown>) => must(await db().from("taste_models").insert(m).select("model_id").single()) as { model_id: number },
  activate: async (payload: { model_id: number } | { kind: Question }) => { must(await db().rpc("taste_activate", { payload })); },
  reset: async (erase: boolean) => must(await db().rpc("taste_reset", { payload: { confirm: "RESET", erase } })) as { models: number; answers: number },
  near: async (games: number[][]) => must(await db().rpc("taste_similar", { payload: { games } })) as ({ used: number; traits: Record<string, number> } | null)[],
};
export const useEvents = () => { const k = `taste-events:${useAuth().session?.user.id ?? ""}`, q = useQuery(k, tasteApi.events, { ttlMs: 5 * 60_000 }); return { ...q, refresh: () => refreshQuery(k, tasteApi.events) }; };
export const useModels = () => { const k = `taste-models:${useAuth().session?.user.id ?? ""}`, q = useQuery(k, tasteApi.models, { ttlMs: 5 * 60_000 }); return { ...q, refresh: () => refreshQuery(k, tasteApi.models) }; };

/** Writes one answer. The first one creates a profile from the standard values, because every answer belongs to a profile. */
export function useLog() {
  const p = useProfiles(), ev = useEvents(), models = useModels(), active = models.data?.find((m) => m.kind === "build" && m.status === "active" && m.profile_id === p.row?.profile_id);
  return { on: p.profile.learn.on, ready: !!p.data,
    log: async (e: { kind: string; ref: string; action: string; source: string; reasons?: string[]; shown?: Shown; concept_version?: number }) => {
      let id = p.row?.profile_id;
      if (!id) { const all = await labApi.profiles(), used = all.find((x) => x.active) ?? all[0]; id = used?.profile_id ?? (await labApi.saveProfile(null, T`My profile`, { ...DEFAULT_PROFILE, name: T`My profile` })).profile_id; if (!used?.active) await labApi.activate(id); await p.refresh(); }
      const r = await tasteApi.add({ ...e, profile_id: id, model_version: active ? `build-${active.version}` : FEATURE_VERSION }); await ev.refresh(); return r;
    },
    undo: async (id: number) => { await tasteApi.retract(id); await ev.refresh(); } };
}
/** What the user last said about one thing, or null. */
export const lastOf = (evs: Ev[] | null | undefined, kind: string, ref: string, only?: readonly string[]) => evs?.find((e) => e.kind === kind && e.ref === ref && !e.retracted_at && (!only || only.includes(e.action))) ?? null;

export const NEW_ANSWERS = 20;
/** Everything about the taste of the profile in use. */
export function useTaste(ctx: Ctx) {
  const p = useProfiles(), ev = useEvents(), mq = useModels(), id = p.row?.profile_id ?? null, profile = p.profile, on = profile.learn.on;
  const evs = useMemo(() => usable(ev.data ?? [], id), [ev.data, id]), own = useMemo(() => (mq.data ?? []).filter((m) => m.profile_id === id), [mq.data, id]);
  const active = (k: Question) => own.find((m) => m.kind === k && m.status === "active" && m.feature_version === FEATURE_VERSION) ?? null, game = (g: number): G | undefined => ctx.atlas.byId.get(g), use = active("build");
  const liked = useMemo(() => [...new Set([...profile.likedGames, ...evs.filter((e) => e.kind === "game" && e.action === "enjoy").map((e) => Number(e.ref))])].slice(0, 40), [profile, evs]);
  const near = useQuery(`taste-near:${liked.join()}`, () => tasteApi.near([liked]), { ttlMs: 60 * 60_000, enabled: on && liked.length > 0 });
  const taste = useMemo<Taste>(() => {
    const ss = signals(evs, game, profile), known = new Set<string>(); for (const s of ss) if (s.view === "build" || s.view === "play") for (const k of Object.keys(s.x)) known.add(k);
    return { on, model: on && use ? use.weights : null, af: on ? affinities(ss, "build", profile.learn.blocked, PLAY_IN_BUILD) : new Map(), near: near.data?.[0]?.traits ?? null, blocked: profile.learn.blocked, known, stated: statedBy(profile, personal), learned: ss.some((s) => s.id > 0) };
  }, [evs, profile, on, use, near.data, ctx]);
  const st = useMemo(() => state(evs), [evs]), last = own.find((m) => m.kind === "build") ?? null, fresh = pairsOf(evs).filter((x) => x.q === "build" && x.id > (last?.cutoff ?? 0)).length;
  // an answer taken back after training still sits in the weights
  const stale = !!use && (ev.data ?? []).some((e) => e.profile_id === id && e.retracted_at && e.event_id <= use.cutoff && e.retracted_at > use.trained_at);
  const train = async (q: Question = "build"): Promise<{ report: Report; version: number } | null> => {
    const ps = pairsOf(evs).filter((x) => x.q === q), rows = rowsOf(ps); if (!id || new Set(ps.map((x) => x.key)).size < NEED.model || !rows.length) return null;
    const now = active(q), report = evaluate(evs, q, game, taste.stated, now && !stale ? { fit: now.weights, cutoff: now.cutoff } : null), version = Math.max(0, ...own.filter((m) => m.kind === q).map((m) => m.version)) + 1;
    const s = state(evs, q), passed = report.passed && s.stage >= 3;
    const { model_id } = await tasteApi.saveModel({ profile_id: id, kind: q, version, feature_version: FEATURE_VERSION, cutoff: Math.max(...ps.map((x) => x.id)), n: rows.length, config: { prior: 0.6, side: 0.3, split: 0.7, stage: s.stage, evidence: ctx.day }, weights: pack(fit(rows)), metrics: { ...report, passed }, status: passed ? "candidate" : "rejected", previous_id: now?.model_id ?? null });
    if (passed) await tasteApi.activate({ model_id }); await mq.refresh(); return { report: { ...report, passed }, version };
  };
  return { profile, profileId: id, row: p.row, profiles: p, evs, all: ev.data ?? [], ev, models: own, mq, active: use, taste, state: st, fresh, stale, due: on && (st.unique >= NEED.model && fresh >= NEW_ANSWERS || stale), train, ready: !!ev.data && !!mq.data && !!p.data, error: ev.error ?? mq.error ?? p.error, reload: () => { ev.reload(); mq.reload(); p.reload(); } };
}
export type TasteState = ReturnType<typeof useTaste>;

/** A varied stock of ideas inside the limits of the profile. Made fresh, kept only in memory, never stored. */
const MODES_USED: Mode[] = ["gap", "fusion", "transfer", "constraints", "surprise"];
const made = new Map<string, Concept[]>();
export interface PoolOpt { each?: number; limits?: Partial<Constraints>; modes?: Mode[]; avoid?: string[] }
/** One step per kind of search, each remembered, so that a page can spread the work and stay usable on a slow phone. */
export function poolSteps(ctx: Ctx, profile: Profile, seed: number, o: PoolOpt = {}): (() => Concept[])[] {
  const base = request({ profile, country: profile.countries[0] ?? "", risk: profile.risk, avoid: [...new Set([...profile.avoidedMechanics, ...(o.avoid ?? [])])] }), who = JSON.stringify([ctx.day, o.limits, o.avoid, { ...profile, name: "", note: "", learn: null, taught: null, notSure: null }, ctx.label("merge")]);
  return (o.modes ?? MODES_USED).map((mode, i) => () => {
    const key = `${who}|${seed * 10 + i}|${mode}|${o.each ?? 8}`, hit = made.get(key); if (hit) return hit;
    const xs = generate(ctx, { ...base, mode, seed: seed * 10 + i, constraints: tighten(base.constraints, o.limits ?? {}), ...(mode === "surprise" ? { risk: "experimental" as const } : {}) }, { n: o.each ?? 8 }).concepts;
    if (made.size > 60) made.delete(made.keys().next().value!); made.set(key, xs); return xs;
  });
}
export function pool(ctx: Ctx, profile: Profile, seed: number, o: PoolOpt = {}): Concept[] {
  const out = new Map<string, Concept>(); for (const step of poolSteps(ctx, profile, seed, o)) for (const c of step()) { const k = `${c.design.main}|${c.design.second}|${c.design.genre}`; if (!out.has(k)) out.set(k, c); } return [...out.values()];
}
export const today = () => Math.floor(Date.now() / 86_400_000);
export { cachedData, candidates, minus, seenOf, specOf, vec };
