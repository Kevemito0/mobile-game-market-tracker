/** Counts for the Game Universe, the Mechanic Network, the heatmaps and the regional pages. All of them read one compact
 *  matrix that the daily job prepares ('atlas'), so the same question has the same answer on every page. */
import { must } from "./data";
import { useQuery, type Query } from "./query";
import { db } from "./supabase";

export interface ListRaw { day: string; at: string; g: (number | null)[]; r: number[] | null }
export interface MapInfo { version: number; method: string; model: string; quality: { k?: number; trust?: number; recall?: number; moved_median?: number }; ids: number[]; xy: [number, number][] }
export interface AtlasRaw {
  traits: string[]; genres: string[]; stores: string[]; markets: string[];
  games: [number, number, number[], number[], number[], number[], number | null, string | null][];
  lists: Record<string, ListRaw>; rules: [string, string[]][]; same_tag: [string, string][]; pages?: [number, number][]; map: MapInfo | null;
  groups: [number, string | null, string | null, number, number, number][];
}
type Names = { games: [number, string, string | null, string | null, string | null, string[]][] };

export interface G {
  id: number; name: string; others: string; dev: string | null; genre: string | null;
  /** genre included; `sure` = stated by the store or checked by a person, `all` also has well-supported AI suggestions */
  sure: Set<string>; all: Set<string>; known: boolean;
  stores: string[]; markets: string[]; best: number | null; released: string | null; xy: [number, number] | null;
}
export interface Place { game: G; rank: number }
export interface Atlas {
  games: G[];
  /** by the id of any of its store pages */
  byId: Map<number, G>; lists: Map<string, { day: string; at: string; places: Place[]; size: number }>;
  map: MapInfo | null; groups: AtlasRaw["groups"]; made: Map<string, string>; at: string;
}

const pair = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

export function decode(raw: AtlasRaw, names: Names, at: string, parents: [string, string][] = []): Atlas {
  const nm = new Map(names.games.map((g) => [g[0], g]));
  const places = new Map(raw.map ? raw.map.ids.map((id, i) => [id, raw.map!.xy[i]]) : []);
  const games = raw.games.map(([id, genre, sure, supp, st, mk, best, rel]): G => {
    const n = nm.get(id), g = genre >= 0 ? raw.genres[genre] : null, s = new Set(sure.map((i) => raw.traits[i])), all = new Set([...s, ...supp.map((i) => raw.traits[i])]);
    const known = all.size > 0;
    if (g) { s.add(g); all.add(g); }
    return { id, name: n?.[1] ?? `Game ${id}`, others: n?.[2] ?? "", dev: n?.[3] ?? null, genre: g, sure: s, all, known, stores: st.map((i) => raw.stores[i]), markets: mk.map((i) => raw.markets[i]), best, released: rel, xy: places.get(id) ?? null };
  });
  const byId = new Map(games.map((g) => [g.id, g]));
  for (const [app, game] of raw.pages ?? []) { const g = byId.get(game); if (g) byId.set(app, g); }
  const lists = new Map(Object.entries(raw.lists).map(([k, l]) => [k, { day: l.day, at: l.at, size: l.g.length,
    places: l.g.map((id, i) => ({ game: id === null ? undefined : byId.get(id), rank: l.r?.[i] ?? i + 1 })).filter((p): p is Place => !!p.game) }]));
  // pairs that belong together by definition, not because games combine them
  const made = new Map<string, string>();
  for (const [loop, any] of raw.rules) for (const t of any) made.set(pair(loop, t), "This core loop is worked out from that trait");
  for (const [a, b] of raw.same_tag) made.set(pair(a, b), "Both come from the same store tag");
  for (const [a, b] of parents) made.set(pair(a, b), "One is a part of the other in our list of traits");
  return { games, byId, lists, map: raw.map, groups: raw.groups, made, at };
}
export const madeBy = (a: Atlas, x: string, y: string) => a.made.get(pair(x, y)) ?? null;

export function useAtlas(): Query<Atlas | null> {
  return useQuery("atlas", async () => {
    const [v, p] = await Promise.all([
      db().from("view_data").select("view_key,computed_at,data").in("view_key", ["atlas", "search"]),
      db().from("intel_taxonomy").select("attr_key,parent_key").eq("active", true).not("parent_key", "is", null)]);
    const rows = must(v) as { view_key: string; computed_at: string; data: unknown }[];
    const a = rows.find((r) => r.view_key === "atlas"), s = rows.find((r) => r.view_key === "search");
    return a ? decode(a.data as AtlasRaw, (s?.data as Names) ?? { games: [] }, a.computed_at, (must(p) as { attr_key: string; parent_key: string }[]).map((r) => [r.attr_key, r.parent_key])) : null;
  }, { ttlMs: 30 * 60_000 });
}

// ---- counting -------------------------------------------------------------------------------------------------
export type Trust = "all" | "sure";
export const traitsOf = (g: G, t: Trust) => (t === "sure" ? g.sure : g.all);

/** Games that can say something about a pair: their traits are known. A game without known traits is missing data, not a "no". */
export const known = (games: G[]) => games.filter((g) => g.known);

export function index(games: G[], trust: Trust): Map<string, G[]> {
  const m = new Map<string, G[]>();
  for (const g of games) for (const t of traitsOf(g, trust)) { const l = m.get(t); if (l) l.push(g); else m.set(t, [g]); }
  return m;
}

/** Lower and upper end of a count (Byar's approximation of the exact Poisson range, 90%). */
export function countRange(n: number): [number, number] {
  const z = 1.645, lo = n ? n * (1 - 1 / (9 * n) - z / (3 * Math.sqrt(n))) ** 3 : 0, u = n + 1;
  return [Math.max(0, lo), u * (1 - 1 / (9 * u) + z / (3 * Math.sqrt(u))) ** 3];
}
/** 90% range of a share (Wilson). */
export function shareRange(k: number, n: number): [number, number] {
  if (!n) return [0, 1];
  const z = 1.645, p = k / n, d = 1 + (z * z) / n, m = p + (z * z) / (2 * n), h = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [Math.max(0, (m - h) / d), Math.min(1, (m + h) / d)];
}
/** 90% range of the difference of two shares (Newcombe). */
export function diffRange(k1: number, n1: number, k2: number, n2: number): [number, number] {
  const p1 = k1 / n1, p2 = k2 / n2, [l1, u1] = shareRange(k1, n1), [l2, u2] = shareRange(k2, n2);
  return [p1 - p2 - Math.hypot(p1 - l1, u2 - p2), p1 - p2 + Math.hypot(u1 - p1, p2 - l2)];
}

export interface Edge { a: string; b: string; n: number; na: number; nb: number; expected: number; lift: number; low: number; rule: number; from: string; support: number; made: string | null }
export function edge(atlas: Atlas, ix: Map<string, G[]>, total: number, a: string, b: string): Edge {
  const ga = ix.get(a) ?? [], gb = new Set(ix.get(b) ?? []), n = ga.reduce((s, g) => s + (gb.has(g) ? 1 : 0), 0), na = ga.length, nb = gb.size;
  const expected = total ? (na * nb) / total : 0, ab = na ? n / na : 0, ba = nb ? n / nb : 0;
  return { a, b, n, na, nb, expected, lift: expected ? n / expected : 0, low: expected ? countRange(n)[0] / expected : 0, rule: Math.max(ab, ba), from: ab >= ba ? a : b, support: total ? n / total : 0, made: madeBy(atlas, a, b) };
}

/** Every pair of the chosen kinds that at least `min` games share. */
export function edges(atlas: Atlas, games: G[], trust: Trust, use: (t: string) => boolean, min: number): Edge[] {
  const pop = known(games), ix = index(pop, trust), n = new Map<string, number>();
  for (const g of pop) { const t = [...traitsOf(g, trust)].filter(use).sort(); for (let i = 0; i < t.length; i++) for (let j = i + 1; j < t.length; j++) { const k = `${t[i]}|${t[j]}`; n.set(k, (n.get(k) ?? 0) + 1); } }
  return [...n].filter(([, c]) => c >= min).map(([k]) => { const [a, b] = k.split("|"); return edge(atlas, ix, pop.length, a, b); });
}

/** Groups of traits that hold together: every trait repeatedly joins the group it is tied to most strongly. */
export function communities(nodes: string[], es: { a: string; b: string; w: number }[]): Map<string, string> {
  const of = new Map(nodes.map((n) => [n, n])), near = new Map<string, [string, number][]>();
  for (const e of es) { near.set(e.a, [...(near.get(e.a) ?? []), [e.b, e.w]]); near.set(e.b, [...(near.get(e.b) ?? []), [e.a, e.w]]); }
  for (let round = 0; round < 20; round++) {
    let moved = false;
    for (const n of nodes) {
      const w = new Map<string, number>();
      for (const [m, x] of near.get(n) ?? []) w.set(of.get(m)!, (w.get(of.get(m)!) ?? 0) + x);
      const best = [...w].sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1))[0];
      if (best && best[0] !== of.get(n) && best[1] > (w.get(of.get(n)!) ?? 0)) { of.set(n, best[0]); moved = true; }
    }
    if (!moved) break;
  }
  return of;
}

// ---- heatmap --------------------------------------------------------------------------------------------------
/** value = a number we can show; zero = no game, although chance alone would give at least three; few = too few games to say;
 *  missing = this measure does not exist for the pair (yet). */
export type CellState = "value" | "zero" | "few" | "missing";
export interface Cell { row: string; col: string; games: G[]; expected: number; nRow: number; nCol: number; state: CellState; value: number | null; why: string | null }
export type Measure = "games" | "lift" | "demand" | "competition" | "opportunity" | "coverage" | "estimate" | "concentration" | "recent" | "momentum";
export const MIN_EXPECTED = 3, MIN_GAMES = 5;

export function hhi(games: G[]): { hhi: number; top: string; share: number; devs: number; known: number } | null {
  const m = new Map<string, number>();
  for (const g of games) if (g.dev) m.set(g.dev, (m.get(g.dev) ?? 0) + 1);
  const n = [...m.values()].reduce((a, b) => a + b, 0);
  if (!n) return null;
  const top = [...m].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0];
  return { hhi: [...m.values()].reduce((a, b) => a + (b / n) ** 2, 0), top: top[0], share: top[1] / n, devs: m.size, known: n };
}

export interface Scores { segment(row: string, col: string): { demand: number | null; competition: number | null } | null; idea(row: string, col: string): { contribution: number | null; coverage: number; estimate: number | null } | null }
export const NO_SCORES: Scores = { segment: () => null, idea: () => null };

export function cell(c: { row: string; col: string; games: G[]; nRow: number; nCol: number; total: number }, m: Measure, s: Scores, today: string): Cell {
  const { row, col, games, nRow, nCol, total } = c, n = games.length, expected = total ? (nRow * nCol) / total : 0;
  const out = (state: CellState, value: number | null, why: string | null): Cell => ({ row, col, games, nRow, nCol, expected, state, value, why });
  if (nRow < MIN_GAMES || nCol < MIN_GAMES) return out("few", null, "One of the two has fewer than 5 games in our data.");
  if (!n) return expected >= MIN_EXPECTED ? out("zero", 0, `We saw no such game, although chance alone would give about ${Math.round(expected)}.`)
    : out("few", null, "No such game, but chance alone would give fewer than 3. That says nothing.");
  if (m === "games") return out("value", n, null);
  if (m === "lift") return expected >= 1 ? out("value", n / expected, null) : out("few", null, "Fewer than one game expected by chance; the ratio would jump around.");
  if (n < MIN_GAMES) return out("few", null, `Only ${n} game${n === 1 ? "" : "s"}. This measure needs at least 5.`);
  const has = (v: number | null | undefined, why: string) => (v === null || v === undefined ? out("missing", null, why) : out("value", v, null));
  switch (m) {
    case "demand": return has(s.segment(row, col)?.demand, "The market analysis has no demand number for this pair: too few of its games are on a ranking.");
    case "competition": return has(s.segment(row, col)?.competition, "The market analysis has no competition number for this pair.");
    case "opportunity": return has(s.idea(row, col)?.contribution, "This pair is not among the scored ideas.");
    case "coverage": return has(s.idea(row, col)?.coverage, "This pair is not among the scored ideas.");
    case "estimate": return has(s.idea(row, col)?.estimate, "There is no adjusted estimate for this pair.");
    case "concentration": { const h = hhi(games); return h && h.known >= MIN_GAMES ? out("value", h.hhi, null) : out("few", null, "The developer is known for fewer than 5 of these games."); }
    case "recent": { const d = games.filter((g) => g.released); if (d.length < MIN_GAMES) return out("few", null, "The release date is known for fewer than 5 of these games.");
      const from = new Date(Date.parse(today) - 90 * 864e5).toISOString().slice(0, 10); return out("value", d.filter((g) => g.released! >= from && g.released! <= today).length / d.length, null); }
    case "momentum": return out("missing", null, "Momentum needs at least 14 complete days of rankings.");
  }
}

// ---- regions --------------------------------------------------------------------------------------------------
/** Chart types that every App Store country we read has. Only these can be compared between countries. */
export const COMPARABLE = ["top_free", "top_grossing"] as const;
export const REGIONS = {
  us: { label: "United States", countries: ["us"], note: "One country." },
  eu: { label: "Europe (5 countries)", countries: ["gb", "de", "fr", "es", "it"], note: "UK, Germany, France, Spain and Italy: the European countries we read, not all of Europe." },
  asia: { label: "Asia (3 App Stores)", countries: ["jp", "kr", "cn"], note: "Japan, South Korea and the App Store in China. Chinese Android stores work differently and are never mixed in." },
} as const;
export type Region = keyof typeof REGIONS;
export const appleList = (country: string, type: string) => `apple_app_store:${country}:${type}`;

/** Places that games with a trait hold on the given lists. Places whose game has no known value are counted apart. */
export function places(atlas: Atlas, chartIds: string[], trait: string, trust: Trust): { k: number; n: number; unknown: number; lists: number; games: Set<G> } {
  let k = 0, n = 0, unknown = 0, lists = 0; const games = new Set<G>();
  const genre = trait.startsWith("genre_");
  for (const id of chartIds) {
    const l = atlas.lists.get(id); if (!l) continue;
    lists++;
    for (const p of l.places) {
      if (genre ? !p.game.genre : !p.game.known) { unknown++; continue; }
      n++; if (traitsOf(p.game, trust).has(trait)) { k++; games.add(p.game); }
    }
  }
  return { k, n, unknown, lists, games };
}

export interface Diff { trait: string; k: number; n: number; share: number; k2: number; n2: number; share2: number; diff: number; low: number; high: number; clear: boolean }
/** One country against a group of others, on the same kinds of lists. The countries of a group count equally. */
export function compare(atlas: Atlas, home: string, others: readonly string[], traits: string[], trust: Trust, types: readonly string[] = COMPARABLE): Diff[] {
  return traits.map((trait) => {
    const a = places(atlas, types.map((t) => appleList(home, t)), trait, trust);
    const each = others.map((c) => places(atlas, types.map((t) => appleList(c, t)), trait, trust)).filter((p) => p.n);
    if (!a.n || !each.length) return null;
    const share = a.k / a.n, share2 = each.reduce((s, p) => s + p.k / p.n, 0) / each.length;
    // the same games fill several countries and lists, so the group counts as one list set, not as many independent ones
    const n2 = Math.round(each.reduce((s, p) => s + p.n, 0) / each.length), [low, high] = diffRange(a.k, a.n, share2 * n2, n2);
    return { trait, k: a.k, n: a.n, share, k2: each.reduce((s, p) => s + p.k, 0), n2, share2, diff: share - share2, low, high, clear: (low > 0 || high < 0) && Math.max(a.k, share2 * n2) >= 5 };
  }).filter((d): d is Diff => d !== null);
}
