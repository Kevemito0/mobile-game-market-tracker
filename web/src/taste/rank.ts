/** Puts ideas into a personal order. Market numbers are neither read nor changed here: a good match says nothing about success. */
import { alike, mmr, specOf } from "../lab/generate";
import type { Concept, Profile } from "../lab/types";
import { gap, type Fit } from "./bt";
import { contentScore, type Affinity } from "./content";
import type { Stated } from "./evaluate";
import { groupOf, seenOf, vec, type Seen } from "./features";

export type Way = "stated" | "content" | "model";
export interface Match { score: number | null; way: Way | null; sd: number | null; why: { key: string; value: number }[]; fresh: number; stated: number | null }
/** Share of the idea's building blocks that the user has not judged yet. */
export const freshness = (x: Seen, known: Set<string>) => { const ks = Object.entries(vec(x)).filter(([k, v]) => v && ["mech", "genre", "loop", "exp"].includes(groupOf(k))).map(([k]) => k); return ks.length ? ks.filter((k) => !known.has(k)).length / ks.length : 0; };
export interface Taste { on: boolean; model: Fit | null; af: Map<string, Affinity>; near: Record<string, number> | null; blocked: string[]; known: Set<string>; stated: Stated; learned: boolean }
/** 0–1. The best way that is allowed: a tested model, else liked building blocks, else only what was stated. Never a chance of success. */
export function match(x: Seen, t: Taste): Match {
  const stated = t.stated(x), fresh = freshness(x, t.known), v = vec(x); for (const k of t.blocked) delete v[k];
  if (t.on && t.model) {
    const num = Object.fromEntries(Object.entries(v).map(([k, a]) => [k, groupOf(k) === "num" ? (a === null ? 0 : a - 0.5) : a ?? 0])), g = gap(t.model, num), at = new Map(t.model.keys.map((k, i) => [k, i]));
    const why = Object.entries(num).flatMap(([k, a]) => { const i = at.get(k); return i === undefined || !a ? [] : [{ key: k, value: t.model!.w[i] * a }]; }).filter((w) => Math.abs(w.value) > 0.05).sort((a, b) => Math.abs(b.value) - Math.abs(a.value)).slice(0, 4);
    return { score: 1 / (1 + Math.exp(-g.mean)), way: "model", sd: g.sd, why, fresh, stated };
  }
  const c = t.on ? contentScore(x, new Map([...t.af].filter(([k]) => !t.blocked.includes(k))), t.near) : null;
  if (c && t.af.size) return { score: stated === null ? (c.score + 1) / 2 : 0.5 * stated + 0.25 * (c.score + 1), way: t.learned ? "content" : "stated", sd: null, why: c.why, fresh, stated };
  return { score: stated, way: stated === null ? null : "stated", sd: null, why: [], fresh, stated };
}
/** How far the list may leave known ground. `lambda` weighs the match against being unlike the others, `novel` rewards what was never judged. */
export const EXPLORE = { familiar: { lambda: 0.85, novel: 0 }, balanced: { lambda: 0.65, novel: 0.15 }, experimental: { lambda: 0.45, novel: 0.4 } } as const;
export interface Ranked { c: Concept; seen: Seen; m: Match }
export function rank(cs: Concept[], p: Profile, t: Taste, n: number, mode: Profile["learn"]["explore"] = p.learn.explore, bonus?: (x: Ranked) => number): Ranked[] {
  const e = EXPLORE[mode], xs = cs.map((c): Ranked => { const seen = seenOf(c, p); return { c, seen, m: match(seen, t) }; });
  return mmr(xs, (x) => (x.m.score ?? 0.5) * (1 - e.novel) + e.novel * x.m.fresh + (bonus?.(x) ?? 0), (a, b) => alike({ ...specOf(a.c.design), theme: a.c.design.theme }, { ...specOf(b.c.design), theme: b.c.design.theme }), n, e.lambda, (x, got) => !got.some((y) => y.seen.m === x.seen.m && y.seen.s === x.seen.s));
}
/** Mean unlikeness of a list, 0–1; how many different mechanics it shows. */
export function variety(xs: Concept[]): { unlike: number; mechanics: number } {
  let s = 0, n = 0; xs.forEach((a, i) => xs.slice(i + 1).forEach((b) => { s += 1 - alike({ ...specOf(a.design), theme: a.design.theme }, { ...specOf(b.design), theme: b.design.theme }); n++; }));
  return { unlike: n ? s / n : 0, mechanics: new Set(xs.flatMap((x) => [x.design.main, x.design.second])).size };
}
/** Thompson sampling: play with a taste drawn from what is still possible. Only offered with a tested model from level 3 on; see docs/PERSONAL.md for the comparison. */
export function thompson(f: Fit, r: () => number): Fit { const z = () => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r()); return { ...f, w: f.w.map((w, i) => w + f.se[i] * z()) }; }
