/** Does the learned model predict answers it has not seen? Always in the order of time: learn from the past, test on what came later. */
import type { G } from "../lib/atlas";
import { specOf } from "../lab/generate";
import type { Profile } from "../lab/types";
import { chance, fit, gap, type Fit } from "./bt";
import { affinities, contentScore, signals } from "./content";
import { decisive, pairsOf, rowsOf, type Ev, type PairEv, type Question } from "./events";
import { minus, vec, type Seen } from "./features";

export interface Score { n: number; logloss: number; brier: number; accuracy: number; ece: number }
export function score(ps: number[], ys: number[]): Score | null {
  const n = ps.length; if (!n) return null; const c = (p: number) => Math.min(1 - 1e-6, Math.max(1e-6, p)), bins: { p: number; y: number; n: number }[] = Array.from({ length: 5 }, () => ({ p: 0, y: 0, n: 0 }));
  let ll = 0, br = 0, ok = 0; ps.forEach((p, i) => { const y = ys[i]; ll -= y ? Math.log(c(p)) : Math.log(1 - c(p)); br += (p - y) ** 2; ok += Math.abs(p - 0.5) < 1e-9 ? 0.5 : (p > 0.5) === (y === 1) ? 1 : 0; const b = bins[Math.min(4, Math.floor(p * 5))]; b.p += p; b.y += y; b.n++; });
  return { n, logloss: ll / n, brier: br / n, accuracy: ok / n, ece: bins.reduce((a, b) => a + (b.n ? Math.abs(b.p - b.y) / n : 0), 0) };
}
export const MIN_TEST = 15;
export type Way = "model" | "chance" | "stated" | "content" | "before";
export const SURE = 1.64;   // the lead over a coin must be larger than chance explains (one-sided, 5 in 100)
export interface Report { ways: Partial<Record<Way, Score>>; versus: { n: number; now: number; before: number } | null; test: number; train: number; random: number; dropped: number; better: number; passed: boolean; why: string }
const sig = (z: number) => 1 / (1 + Math.exp(-z));
/** How well the idea matches what the user stated, 0–1, or null when nothing was stated. */
export type Stated = (x: Seen) => number | null;
export const statedBy = (p: Profile, personal: (p: Profile, s: ReturnType<typeof specOf>) => number | null): Stated => (x) => personal(p, { genre: x.g, main: x.m, second: x.s, supports: [], setting: x.set } as ReturnType<typeof specOf>);

export function evaluate(evs: Ev[], q: Question, game: (id: number) => Pick<G, "all"> | undefined, stated: Stated, before: { fit: Fit; cutoff: number } | null, share = 0.7): Report {
  const all = pairsOf(evs).filter((p) => p.q === q), d = all.filter(decisive), cut = Math.floor(d.length * share), train = d.slice(0, cut), seen = new Set(train.map((p) => p.key));
  // an answer to a pair it has already learned from proves nothing
  const later = d.slice(cut), fresh = later.filter((p, i) => !seen.has(p.key) && later.findIndex((o) => o.key === p.key) === i), rnd = fresh.filter((p) => p.random), test = rnd.length >= MIN_TEST ? rnd : fresh;
  const none = (why: string): Report => ({ ways: {}, versus: null, test: test.length, train: train.length, random: rnd.length, dropped: later.length - fresh.length, better: 0, passed: false, why });
  if (test.length < MIN_TEST) return none("few");
  const f = fit(rowsOf(train)), first = test[0].id, af = affinities(signals(evs.filter((e) => e.event_id < (d[cut]?.id ?? first)), game), q);
  const y = test.map((p) => (p.action === "prefer_a" ? 1 : 0)), run = (g: (p: PairEv) => number) => test.map(g), loss = (ps: number[]) => ps.map((p, i) => -Math.log(Math.max(1e-6, y[i] ? p : 1 - p)));
  const P: Record<Way, number[] | null> = { model: run((p) => chance(gap(f, minus(vec(p.a), vec(p.b))))), chance: run(() => 0.5),
    stated: test.some((p) => stated(p.a) !== null) ? run((p) => sig(2 * ((stated(p.a) ?? 0) - (stated(p.b) ?? 0)))) : null,
    content: run((p) => sig(4 * ((contentScore(p.a, af)?.score ?? 0) - (contentScore(p.b, af)?.score ?? 0)))), before: null };
  const ways = Object.fromEntries((Object.keys(P) as Way[]).flatMap((k) => (P[k] ? [[k, score(P[k]!, y)!]] : []))) as Report["ways"], m = loss(P.model!), diff = m.map((x) => Math.log(2) - x), mean = diff.reduce((a, x) => a + x, 0) / diff.length, sd = Math.sqrt(diff.reduce((a, x) => a + (x - mean) ** 2, 0) / Math.max(1, diff.length - 1)), better = mean / (sd / Math.sqrt(diff.length) || 1);
  // the version in use may only be judged on answers it has not learned from either; without enough of them it stays
  const on = before ? test.flatMap((p, i) => (p.id > before.cutoff ? [i] : [])) : [], old = before && on.length >= MIN_TEST ? on.map((i) => chance(gap(before.fit, minus(vec(test[i].a), vec(test[i].b))))) : null;
  const versus = old ? { n: on.length, now: score(on.map((i) => P.model![i]), on.map((i) => y[i]))!.logloss, before: score(old, on.map((i) => y[i]))!.logloss } : null; if (old) ways.before = score(old, on.map((i) => y[i]))!;
  const rival = (["stated", "content"] as Way[]).find((k) => ways[k] && ways[k]!.logloss < ways.model!.logloss - 1e-9), why = better <= SURE ? "chance" : rival ?? (before && !versus ? "few_new" : versus && versus.before < versus.now ? "before" : "ok");
  return { ways, versus, test: test.length, train: train.length, random: rnd.length, dropped: later.length - fresh.length, better, passed: why === "ok", why };
}
/** Does the taste seem to change? Compares how well the older model explains the newest answers with how well it explained the ones before. */
export function drift(evs: Ev[], q: Question): { old: number; recent: number; changed: boolean } | null {
  const d = pairsOf(evs).filter((p) => p.q === q && decisive(p)); if (d.length < 60) return null;
  const f = fit(rowsOf(d.slice(0, -40))), acc = (ps: PairEv[]) => ps.filter((p) => { const c = chance(gap(f, minus(vec(p.a), vec(p.b)))); return (c > 0.5) === (p.action === "prefer_a"); }).length / ps.length, old = acc(d.slice(-40, -20)), recent = acc(d.slice(-20));
  return { old, recent, changed: old - recent > 0.25 };
}
