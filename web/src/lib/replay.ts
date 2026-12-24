/** Market Replay: recorded days exactly as they were read. No day is filled in and no position is estimated. */
import type { Atlas } from "./atlas";
import { must } from "./data";
import { db } from "./supabase";

type DayRow = [string, string, number[], (number | null)[], number[] | null];
type Version = [number, string, string | null, number | null, number[], number[]];
export interface ChartRaw { days: DayRow[]; traits_since: string | null; keys: Record<string, string>; versions: Version[] }
export interface DayRaw {
  day: string; days: [string, number][]; traits_since: string | null; scores_since: string | null; keys: Record<string, string>;
  lists: Record<string, { at: string; a: number[]; g: (number | null)[]; r: number[] | null }>;
  known: [number, number | null, number[], number[]][];
  ideas: { key: string; name: string | null; points: number; coverage: number; status: string; games: number; version: string; config: number }[];
}
export const replayApi = {
  chart: async (chart_id: string) => must(await db().rpc("replay_chart", { payload: { chart_id } })) as ChartRaw,
  day: async (day: string) => must(await db().rpc("replay_day", { payload: { day } })) as DayRaw,
};

/** "then": only what our database said on that day. "now": today's knowledge laid over an old list. */
export type Lens = "then" | "now";
export interface Spot { app: number; concept: number | null; rank: number }
export interface Day { day: string; at: string; spots: Spot[] }
export const days = (raw: ChartRaw): Day[] => raw.days.map(([day, at, a, g, r]) => ({ day, at, spots: a.map((app, i) => ({ app, concept: g[i] ?? null, rank: r?.[i] ?? i + 1 })) }));

const DAY = 86_400_000;
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);
/** Every calendar day from the first to the last recorded one; the ones we did not read are marked, never skipped silently. */
export function calendar(recorded: string[]): { day: string; read: boolean }[] {
  if (!recorded.length) return [];
  const have = new Set(recorded), first = Date.parse(recorded[0]), n = daysBetween(recorded[0], recorded[recorded.length - 1]);
  return Array.from({ length: n + 1 }, (_, i) => { const day = new Date(first + i * DAY).toISOString().slice(0, 10); return { day, read: have.has(day) }; });
}

export interface Change { spot: Spot; from: number | null }
export interface Step { prev: string | null; gap: number; rows: Change[]; entered: Spot[]; left: Spot[] }
/** A day against the recorded day before it. `gap` is the number of calendar days between the two (1 = the day before). */
export function step(all: Day[], i: number): Step {
  const d = all[i], p = all[i - 1];
  if (!p) return { prev: null, gap: 0, rows: d.spots.map((spot) => ({ spot, from: null })), entered: [], left: [] };
  const was = new Map(p.spots.map((s) => [s.app, s.rank])), is = new Set(d.spots.map((s) => s.app));
  return { prev: p.day, gap: daysBetween(p.day, d.day), rows: d.spots.map((spot) => ({ spot, from: was.get(spot.app) ?? null })),
    entered: d.spots.filter((s) => !was.has(s.app)), left: p.spots.filter((s) => !is.has(s.app)) };
}

export interface Known { genre: string | null; traits: string[] }
/** What was known about a game: on the day itself, or today. null = nothing was recorded. */
export function knower(raw: Pick<ChartRaw, "keys" | "versions">, atlas: Atlas | null): (concept: number | null, day: string, lens: Lens) => Known | null {
  const by = new Map<number, Version[]>();
  for (const v of raw.versions) by.set(v[0], [...(by.get(v[0]) ?? []), v]);
  return (c, day, lens) => {
    if (c === null) return null;
    if (lens === "now") { const g = atlas?.byId.get(c); return g ? { genre: g.genre, traits: [...g.all].filter((t) => t !== g.genre) } : null; }
    const v = by.get(c)?.find((x) => x[1] <= day && (x[2] === null || x[2] > day));
    return v ? { genre: v[3] === null ? null : raw.keys[v[3]] ?? null, traits: [...v[4], ...v[5]].map((i) => raw.keys[i]).filter(Boolean) } : null;
  };
}

export interface Mix { known: number; unknown: number; counts: Map<string, number> }
/** Places per genre, or per trait. Places we know nothing about are counted apart, never as "other". */
export function mix(spots: Spot[], look: (c: number | null) => Known | null, by: "genre" | "traits"): Mix {
  const counts = new Map<string, number>(); let known = 0, unknown = 0;
  for (const s of spots) {
    const k = look(s.concept), v = by === "genre" ? (k?.genre ? [k.genre] : []) : k?.traits ?? [];
    if (!v.length) { unknown++; continue; }
    known++; for (const x of v) counts.set(x, (counts.get(x) ?? 0) + 1);
  }
  return { known, unknown, counts };
}
