/** What an idea is made of, as far as taste is concerned. Only things a person can see on the card, never market numbers. */
import { CORE, INPUT_LABEL, EXPERIENCES, THEMES, type Experience, type Input } from "../lab/design";
import { midDays } from "../lab/engine";
import type { Concept, Profile } from "../lab/types";
import { T } from "../lib/lang";

export const FEATURE_VERSION = "taste-1";
/** An idea as it is written into the log: small, and enough to work out its features again. */
export interface Seen { g: string; m: string; s: string | null; t: string; set: string | null; title: string; n: { size: number | null; art: number | null; multi: number; fresh: number | null; load: number | null } }
export const seenOf = (c: Concept, p: Profile): Seen => {
  const d = c.design, M = CORE[d.main], S = d.second ? CORE[d.second] : null, e = c.report.effort;
  return { g: d.genre, m: d.main, s: d.second, t: d.theme, set: d.setting, title: d.title.slice(0, 80), n: {
    size: e ? Math.min(1, Math.log(Math.max(1, midDays(e, p))) / Math.log(30)) : null, art: e ? (e.art - 1) / 2 : null, multi: M?.needs || S?.needs ? 1 : 0,
    fresh: c.report.originality ? Math.max(0, 1 - c.report.originality.nearest) : null, load: M ? Math.min(1, (M.load + (S?.load ?? 0)) / 6) : null } };
};
export const keyOf = (x: Seen) => `${x.g}|${x.m}|${x.s ?? ""}|${x.t}`;
export type Vec = Record<string, number | null>;
export const NUMBERS = ["size", "art", "multi", "fresh", "load"] as const;
/** group:key → amount. A missing number stays null and later counts as "no difference", never as zero. */
export function vec(x: Seen): Vec {
  const v: Vec = {}, M = CORE[x.m], S = x.s ? CORE[x.s] : null, add = (k: string, n: number) => { v[k] = Math.max(v[k] ?? 0, n); };
  add(`mech:${x.m}`, 1); if (x.s) add(`mech:${x.s}`, 0.7);
  add(`genre:${x.g}`, 1); if (THEMES.some((t) => t.key === x.t)) add(`theme:${x.t}`, 1); if (x.set) add(`setting:${x.set}`, 1);
  if (M) { add(`loop:${M.loop}`, 1); M.exp.forEach((e, i) => add(`exp:${e}`, i ? 0.5 : 1)); M.input.forEach((i) => add(`input:${i}`, 0.7)); }
  S?.exp.slice(0, 1).forEach((e) => add(`exp:${e}`, 0.4));
  for (const k of NUMBERS) v[`num:${k}`] = x.n[k];
  return v;
}
export function minus(a: Vec, b: Vec): Record<string, number> {
  const out: Record<string, number> = {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) { const num = k.startsWith("num:"), x = a[k], y = b[k]; if (num && (x === null || x === undefined || y === null || y === undefined)) continue; const d = (x ?? 0) - (y ?? 0); if (Math.abs(d) > 1e-9) out[k] = d; }
  return out;
}
export const groupOf = (k: string) => k.split(":")[0];
/** Name of a feature for people. */
export function featureName(k: string, L: (k: string) => string): string {
  const [g, x] = [groupOf(k), k.slice(k.indexOf(":") + 1)];
  if (g === "theme") return T`theme: ${THEMES.find((t) => t.key === x)?.label ?? x}`;
  if (g === "loop") return T`core loop “${L(x)}”`;
  if (g === "exp") return EXPERIENCES[x as Experience] ?? x;
  if (g === "input") return T`played by: ${INPUT_LABEL[x as Input] ?? x}`;
  if (g === "num") return { size: T`bigger projects`, art: T`more own art`, multi: T`other players needed`, fresh: T`unlike known games`, load: T`more to think about` }[x] ?? x;
  return L(x);
}
