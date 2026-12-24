/** Games picked for a comparison: at most five, kept on this device until cleared. */
import { useSyncExternalStore } from "react";
import type { Atlas, G } from "./atlas";

export const MAX = 5;
const KEY = "compare";
/** "3,1,3,x" → [3, 1]: whole positive numbers, each once, at most five. */
export const parseIds = (s: string | null | undefined) => [...new Set((s ?? "").split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, MAX);
const read = () => { try { return localStorage.getItem(KEY) ?? ""; } catch { return ""; } };
let now = typeof localStorage === "undefined" ? "" : parseIds(read()).join();
const subs = new Set<() => void>();
export function setPicked(ids: number[]) { now = parseIds(ids.join()).join(); try { localStorage.setItem(KEY, now); } catch { /* private mode: kept until reload */ } subs.forEach((f) => f()); }
export function usePicked(): number[] { return parseIds(useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => now)); }

/** Traits by who has them. A game whose traits are unknown is never said to lack one. */
export interface TraitRow { trait: string; who: ("sure" | "ai" | "unknown" | "no-sign")[]; n: number }
export function traitRows(games: (G | undefined)[], use: (t: string) => boolean): TraitRow[] {
  const all = new Set(games.flatMap((g) => (g ? [...g.all] : [])).filter(use));
  return [...all].map((trait) => ({ trait, who: games.map((g): TraitRow["who"][number] => (!g || !g.known ? "unknown" : g.sure.has(trait) ? "sure" : g.all.has(trait) ? "ai" : "no-sign")), n: games.filter((g) => g?.all.has(trait)).length })).sort((a, b) => b.n - a.n || a.trait.localeCompare(b.trait));
}

/** Newest place of each game in each country on one kind of App Store list. null = list not read; 0 = read, but the game is not on it. */
export function byCountry(a: Atlas, games: (G | undefined)[], countries: string[], type: string): (number | null)[][] {
  return games.map((g) => countries.map((c) => { const l = a.lists.get(`apple_app_store:${c}:${type}`); return !l ? null : g ? l.places.find((p) => p.game === g)?.rank ?? 0 : 0; }));
}

export interface AgePoint { age: number; rank: number }
/** Positions by days since release, and the ages at which at least two games were seen. */
export function byAge(rows: { release: string | null; points: { x: string; y: number }[] }[]): { ages: number[]; series: (AgePoint[] | null)[] } {
  const series = rows.map((r) => (r.release ? r.points.map((p) => ({ age: Math.round((Date.parse(p.x) - Date.parse(r.release!)) / 86_400_000), rank: p.y })).filter((p) => p.age >= 0) : null));
  const n = new Map<number, number>(); for (const s of series) for (const a of new Set((s ?? []).map((p) => p.age))) n.set(a, (n.get(a) ?? 0) + 1);
  return { ages: [...n].filter(([, c]) => c > 1).map(([a]) => a).sort((x, y) => x - y), series };
}
