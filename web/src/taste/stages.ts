/** How much the Lab may claim to know about the user. The numbers of answers are only planning values: what decides is whether a model passes its test. */
import { lazy } from "../lib/lang";
import { decisive, pairsOf, type Ev, type Question } from "./events";
import { MEANING } from "./content";
import { groupOf, minus, vec } from "./features";

export type Stage = 0 | 1 | 2 | 3 | 4;
export const NEED = { model: 20, test: 50, advanced: 100, features: 8, each: 3 };
export const STAGES: Record<Stage, { label: string; text: string }> = lazy({
  0: { label: "Nothing learned yet", text: "Suggestions follow your profile and are kept varied." },
  1: { label: "First hints", text: "Suggestions lean a little towards the building blocks you liked." },
  2: { label: "Small trial model", text: "A small model is trained from your comparisons. It is only used once it beats simpler ways." },
  3: { label: "Enough to test a model", text: "The model can be tested on answers it has never seen. Whether it passed is shown under Model." },
  4: { label: "Well known taste", text: "Enough answers for finer methods. They are still used only if they win their test." },
});
export interface State { stage: Stage; answers: number; pairs: number; decisive: number; unique: number; random: number; signals: number; covered: number; next: number | null }
export function state(evs: Ev[], q: Question = "build"): State {
  const ps = pairsOf(evs).filter((p) => p.q === q), d = ps.filter(decisive), unique = new Set(d.map((p) => p.key)).size, signals = evs.filter((e) => e.kind !== "pair" && Object.keys(MEANING[e.kind]?.[e.action] ?? {}).length > 0).length, seen = new Map<string, number>();
  for (const p of d) for (const k of Object.keys(minus(vec(p.a), vec(p.b)))) seen.set(k, (seen.get(k) ?? 0) + 1);
  const covered = [...seen].filter(([k, n]) => groupOf(k) !== "num" && n >= NEED.each).length, wide = covered >= NEED.features;
  // repeats do not count, and answers about the same few building blocks do not lift the level either
  const stage: Stage = unique >= NEED.advanced && wide ? 4 : unique >= NEED.test && wide ? 3 : unique >= NEED.model && wide ? 2 : unique + signals > 0 ? 1 : 0;
  return { stage, answers: ps.length + signals, pairs: ps.length, decisive: d.length, unique, random: d.filter((p) => p.random).length, signals, covered, next: unique < NEED.model ? NEED.model - unique : unique < NEED.test ? NEED.test - unique : unique < NEED.advanced ? NEED.advanced - unique : null };
}
