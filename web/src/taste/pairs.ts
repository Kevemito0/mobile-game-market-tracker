/** Which two ideas to ask about next. Some pairs are drawn blindly and kept for testing; the others are those whose answer the model is least sure about.
 * With invented people this was not clearly better than drawing at random (docs/PERSONAL.md), so it stays this simple. */
import { gap, type Fit } from "./bt";
import { pairKey, type PairEv } from "./events";
import { groupOf, minus, vec, type Seen } from "./features";

export const RANDOM_SHARE = 0.3;
export interface Ask { left: number; right: number; purpose: "random" | "active"; chance: number; pool: number }
/** Differences a person can judge: 2 to 9 building blocks. Twins teach nothing, and in a pair without anything in common nobody knows what decided. */
export const different = (a: Seen, b: Seen) => Object.keys(minus(vec(a), vec(b))).filter((k) => ["mech", "genre", "theme", "loop"].includes(groupOf(k))).length;
export function nextPair(ideas: Seen[], asked: PairEv[], f: Fit | null, r: () => number, only?: "random"): Ask | null {
  const vs = ideas.map(vec), done = new Map<string, number>(), shown = new Map<string, number>();
  for (const p of asked) { done.set(p.key, (done.get(p.key) ?? 0) + 1); for (const x of [p.a, p.b]) shown.set(`${x.m}|${x.s}`, (shown.get(`${x.m}|${x.s}`) ?? 0) + 1); }
  const all: { i: number; j: number; v: number }[] = [];
  for (let i = 0; i < ideas.length; i++) for (let j = i + 1; j < ideas.length; j++) {
    if (done.has(pairKey(ideas[i], ideas[j])) || ideas[i].m === ideas[j].m && ideas[i].s === ideas[j].s) continue;
    const x = minus(vs[i], vs[j]), n = different(ideas[i], ideas[j]); if (n < 2) continue;
    // unsure about the outcome - ideas shown too often - too many differences at once
    const g = f ? gap(f, x) : { mean: 0, sd: 1 }, unsure = g.sd / (1 + Math.abs(g.mean)), often = Math.max(shown.get(`${ideas[i].m}|${ideas[i].s}`) ?? 0, shown.get(`${ideas[j].m}|${ideas[j].s}`) ?? 0);
    all.push({ i, j, v: unsure - 0.25 * often - 0.05 * Math.max(0, n - 6) });
  }
  if (!all.length) return null;
  const purpose = only ?? (r() < RANDOM_SHARE ? "random" : "active"); let at = 0, p = 1 / all.length;
  if (purpose === "random") at = Math.min(all.length - 1, Math.floor(r() * all.length));
  else { const top = Math.max(...all.map((x) => x.v)), e = all.map((x) => Math.exp((x.v - top) / 0.15)), sum = e.reduce((a, b) => a + b, 0); let u = r() * sum; at = e.findIndex((x) => (u -= x) <= 0); if (at < 0) at = e.length - 1; p = e[at] / sum; }
  const { i, j } = all[at], flip = r() < 0.5;
  return { left: flip ? j : i, right: flip ? i : j, purpose, chance: +p.toPrecision(3), pool: all.length };
}
