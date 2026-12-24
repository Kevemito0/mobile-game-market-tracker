/** The simple way to a taste: which building blocks occur in what the user liked and disliked. Works from the first answer.
 *  Four separate pictures, because they are four different questions: enjoys playing, would build, sees a market, finds feasible. */
import type { G } from "../lib/atlas";
import { CORE } from "../lab/design";
import { groupOf, vec, type Seen, type Vec } from "./features";
import type { Ev } from "./events";

export type View = "play" | "build" | "market" | "feasible";
export const SHRINK = 3;
export interface Signal { view: View; w: number; x: Vec; id: number }
/** What a click means. Looking at a page, saving a rival, "research only" and "archive" mean nothing about taste. */
export const MEANING: Record<string, Record<string, Partial<Record<View, number>>>> = {
  game: { enjoy: { play: 1 }, would_build: { build: 1 }, interesting_mechanic: { build: 0.5 }, not_my_style: { play: -1, build: -0.7 }, research_only: {} },
  opportunity: { interested: { build: 0.5 }, worth_researching: { market: 0.5 }, prototype_candidate: { build: 1 }, not_interested: { build: -0.7 }, too_expensive: { feasible: -1 }, too_complicated: { feasible: -1 }, weak_evidence: { market: -1 }, already_explored: {} },
  idea: { love: { build: 1 }, interesting: { build: 0.5 }, more_like: { build: 0.7 }, less_like: { build: -0.7 }, too_generic: { build: -0.3 }, too_complex: { feasible: -1 }, prototype_candidate: { build: 1, feasible: 0.5 }, archive: {} },
  concept: { favorite: { build: 0.7 }, favorite_off: {}, status_prototype_candidate: { build: 1 }, status_archived: {} },
  traits: { more: { build: 0.7 }, less: { build: -0.7 } },
};
/** Traits of a real game, in the same words as the features of an idea. */
export function gameVec(g: Pick<G, "all">): Vec {
  const v: Vec = {}; for (const k of g.all) { if (CORE[k]) { v[`mech:${k}`] = 1; CORE[k].exp.slice(0, 1).forEach((e) => { v[`exp:${e}`] = Math.max(v[`exp:${e}`] ?? 0, 0.5); }); } else if (k.startsWith("genre_")) v[`genre:${k}`] = 1; else if (k.startsWith("loop_")) v[`loop:${k}`] = 1; else v[`setting:${k}`] = 1; }
  return v;
}
export const traitVec = (ks: string[]): Vec => gameVec({ all: new Set(ks) });
/** `stated`: games named in the profile. They carry id 0, so that a page can tell what was said from what was learned. */
export function signals(evs: Ev[], game: (id: number) => Pick<G, "all"> | undefined, stated?: { likedGames: number[]; dislikedGames: number[] }): Signal[] {
  const out: Signal[] = [], put = (id: number, x: Vec | null, m: Partial<Record<View, number>> | undefined) => { if (x && m) for (const [view, w] of Object.entries(m)) out.push({ view: view as View, w: w!, x, id }); };
  for (const [ids, w] of [[stated?.likedGames, 1], [stated?.dislikedGames, -1]] as const) for (const i of ids ?? []) { const g = game(i); if (g) put(0, gameVec(g), { play: w }); }
  // the last word counts: a game first liked and later "not my style" is not both
  const last = new Map<string, Ev>(); for (const e of evs) if (e.kind !== "pair") last.set(`${e.kind}:${e.ref}`, e);
  for (const e of last.values()) {
    const m = MEANING[e.kind]?.[e.action]; if (!m) continue;
    if (e.kind === "game") { const g = game(Number(e.ref)); put(e.event_id, e.shown.traits?.length ? traitVec(e.shown.traits) : g ? gameVec(g) : null, m); }
    else put(e.event_id, e.shown.idea ? vec(e.shown.idea) : e.shown.traits?.length ? traitVec(e.shown.traits) : null, m);
  }
  for (const e of evs) if (e.kind === "pair" && e.shown.a && e.shown.b) {
    const view = e.shown.q ?? "build", a = vec(e.shown.a), b = vec(e.shown.b);
    if (e.action === "prefer_a" || e.action === "prefer_b") { const [w, l] = e.action === "prefer_a" ? [a, b] : [b, a]; put(e.event_id, w, { [view]: 0.5 }); put(e.event_id, l, { [view]: -0.3 }); }
    else if (e.action === "both") { put(e.event_id, a, { [view]: 0.3 }); put(e.event_id, b, { [view]: 0.3 }); }
    else if (e.action === "neither") { put(e.event_id, a, { [view]: -0.3 }); put(e.event_id, b, { [view]: -0.3 }); }
  }
  return out;
}
export interface Affinity { value: number; n: number; ids: number[] }
/** -1 … 1, pulled to 0 while little is known. Numbers such as project size are left to the pairs model. */
/** Enjoying a game is a hint, not proof, that one wants to build something like it. */
export const PLAY_IN_BUILD = 0.3;
export function affinities(ss: Signal[], view: View, blocked: string[] = [], hint = 0): Map<string, Affinity> {
  const m = new Map<string, { s: number; n: number; ids: number[] }>();
  for (const s of ss) { const f = s.view === view ? 1 : view === "build" && s.view === "play" ? hint : 0; if (f) for (const [k, a] of Object.entries(s.x)) { if (!a || groupOf(k) === "num" || blocked.includes(k)) continue; const o = m.get(k) ?? { s: 0, n: 0, ids: [] }; o.s += f * s.w * a; o.n += Math.abs(f * s.w * a); if (s.id) o.ids.push(s.id); m.set(k, o); } }
  return new Map([...m].map(([k, o]) => [k, { value: o.s / (o.n + SHRINK), n: o.n, ids: [...new Set(o.ids)] }]));
}
const SHARE: Record<string, number> = { mech: 0.4, genre: 0.15, loop: 0.1, exp: 0.2, theme: 0.05, setting: 0.05, input: 0.05 };
/** -1 … 1, or null when nothing is known about any part of the idea. `near`: likeness of the liked games' descriptions to a trait (original vectors). */
export function contentScore(x: Seen, af: Map<string, Affinity>, near?: Record<string, number> | null): { score: number; why: { key: string; value: number }[] } | null {
  const v = vec(x), g = new Map<string, { s: number; n: number }>(), why: { key: string; value: number }[] = [];
  for (const [k, a] of Object.entries(v)) {
    if (!a) continue; const grp = groupOf(k), raw = k.slice(k.indexOf(":") + 1), hit = af.get(k), sim = near?.[raw]; if (!SHARE[grp] || (!hit && sim === undefined)) continue;
    // the wording of descriptions is only a hint: it counts like one more small answer
    const value = (hit ? hit.value * (hit.n + SHRINK) : 0) / ((hit?.n ?? 0) + SHRINK + (sim === undefined ? 0 : 0.5)) + (sim === undefined ? 0 : (0.5 * Math.max(-1, Math.min(1, sim * 2))) / ((hit?.n ?? 0) + SHRINK + 0.5));
    const o = g.get(grp) ?? { s: 0, n: 0 }; o.s += value * a; o.n += a; g.set(grp, o); if (hit) why.push({ key: k, value: value * a * SHARE[grp] });
  }
  if (!g.size) return null; let s = 0; for (const [k, o] of g) s += SHARE[k] * (o.s / o.n);
  return { score: Math.max(-1, Math.min(1, s)), why: why.sort((a, b) => Math.abs(b.value) - Math.abs(a.value)).slice(0, 4) };
}
