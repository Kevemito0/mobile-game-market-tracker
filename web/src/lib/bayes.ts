/** Phase 3C.5 estimates beside the scores (migration 0026): precomputed by the daily job, read-only here. */
import { db } from "./supabase";
import { missing, must, one } from "./data";
import type { ModelCheck, Opp } from "./radar";

export type Outcome = "top" | "reach" | "audience" | "kept" | "growing" | "adoption";
export const OUTCOMES: { key: Outcome; label: string; unit: string; help: string }[] = [
  { key: "top", label: "Reaches a top 25", unit: "of its charted games", help: "Share of its charted games with a position of 25 or better on at least one chart." },
  { key: "reach", label: "Charts in 3 or more countries", unit: "of its charted games", help: "Share of its charted App Store games that are on the charts of at least three countries." },
  { key: "audience", label: "Rating count", unit: "average rank among all games", help: "Where its games stand by number of ratings in the same country. 50% is the middle." },
  { key: "kept", label: "Still on the charts a week later", unit: "of its charted games", help: "Share of games charted a week ago that are still charted." },
  { key: "growing", label: "Gaining ratings", unit: "of its rated games", help: "Share of games whose rating count grows by 2% a week or more." },
  { key: "adoption", label: "How common it is", unit: "of the games in this market", help: "Share of the tracked games in this market that have it. In one country, compared with the store's other countries." },
];
export interface Est {
  games: number; n: number; raw: number; parent: number; parent_from: string; base: number | null; base_n?: number; strength: number; strength_from: string; mean: number; sd: number;
  lo90: number; hi90: number; lo95: number; hi95: number; own: number; shift: number; p_above: number | null; p_parent?: number; p_material?: number;
  predicted?: [number, number] | null; sens?: [number, number]; stable?: boolean;
}
export interface Research { priority: number; evpi: number; parts: Record<string, number>; actions: { key: string; title: string; why: string }[] }
export interface Bayes { opp_key: string; scope: string; is_primary: boolean; top: Est | null; careful_position: number | null; explore_position: number | null; games?: number[] }
export interface ResearchRow { opp_key: string; scope: string; top: Est | null; research: Research }
export interface BayesDetail { estimates: Partial<Record<Outcome, Est>>; unavailable: Record<string, string>; moves: string[] }
export interface Readiness { horizon: number; label: string; description: string; weeks: number; games: number; yes: number; no: number; need_weeks: number; need_games: number; need_each: number; next_label_day: string | null; ready: boolean }

const COLS = "opp_key,scope,is_primary,top:estimates->top,careful_position,explore_position";
export const bayesApi = {
  async scope(scope: string): Promise<Bayes[]> {
    const r = await db().from("opportunity_bayes_latest").select(COLS).eq("scope", scope).eq("is_primary", true).order("opp_key").limit(1000);
    if (missing(r.error)) return [];
    return must(r) as unknown as Bayes[];
  },
  async byKeys(keys: string[]): Promise<Bayes[]> {
    if (!keys.length) return [];
    const r = await db().from("opportunity_bayes_latest").select(COLS + ",games").in("opp_key", keys.slice(0, 100));
    if (missing(r.error)) return [];
    return must(r) as unknown as Bayes[];
  },
  /** Kept apart from scope(): the texts are only needed on the Research tab. */
  async research(scope: string): Promise<ResearchRow[]> {
    const r = await db().from("opportunity_bayes_latest").select("opp_key,scope,top:estimates->top,research").eq("scope", scope).eq("is_primary", true).not("research", "is", null)
      .order("research->priority", { ascending: false }).order("opp_key").limit(60);
    if (missing(r.error)) return [];
    return must(r) as unknown as ResearchRow[];
  },
  async reviews(): Promise<{ stored: number; sources: number; approved: number }> {
    const [a, b] = await Promise.all([db().from("app_reviews").select("review_id", { count: "exact", head: true }), db().from("review_sources").select("status")]);
    if (a.error) throw new Error(a.error.message);
    const s = missing(b.error) ? [] : (must(b) as { status: string }[]);
    return { stored: a.count ?? 0, sources: s.length, approved: s.filter((x) => x.status === "approved").length };
  },
  async detail(key: string): Promise<BayesDetail | null> {
    const r = await db().from("opportunity_bayes_latest").select("estimates,unavailable,moves").eq("opp_key", key).maybeSingle();
    if (missing(r.error)) return null;
    return one(r) as BayesDetail | null;
  },
  async readiness(): Promise<Readiness[]> {
    const r = await db().from("training_readiness").select("*").order("horizon").order("label");
    if (missing(r.error)) return [];
    return must(r) as Readiness[];
  },
};

// --- pure helpers -------------------------------------------------------------------------------

export type Order = "original" | "careful" | "explore";
export const ORDERS: { value: Order; label: string; hint: string }[] = [
  { value: "original", label: "Points found", hint: "The original order: points from all measured parts of the score." },
  { value: "careful", label: "Careful", hint: "Asks: is it still good at the low end of its range, even without help from similar games? Ideas with few games fall back." },
  { value: "explore", label: "Worth exploring", hint: "Orders by the high end of the range, only for ideas we are unsure about. These are questions to research, not findings." },
];
export function positionOf(o: Opp, b: Bayes | undefined, order: Order): number | null {
  return order === "original" ? o.position : order === "careful" ? b?.careful_position ?? null : b?.explore_position ?? null;
}
/** Bands stay apart in every order; ideas without a place in the chosen order are left out by the caller. */
export function sortBy(rows: Opp[], by: Map<string, Bayes>, order: Order): Opp[] {
  if (order === "original") return rows;
  const p = (o: Opp) => positionOf(o, by.get(o.opp_key), order) ?? Infinity;
  return [...rows].sort((a, b) => (p(a) === p(b) ? a.opp_key.localeCompare(b.opp_key) : p(a) - p(b)));
}
export interface BayesFilters { size: string; width: string }
/** An idea without an estimate has an unknown range, so it never passes a range filter. */
export const fits = (o: Opp, b: Bayes | undefined, f: BayesFilters) =>
  (!f.size || o.n_games >= Number(f.size)) && (!f.width || (!!b?.top && 100 * (b.top.hi90 - b.top.lo90) <= Number(f.width)));

/** Difference from the average game of the market, in percentage points. */
export const lift = (e: Est) => (e.base === null ? null : 100 * (e.mean - e.base));
export const MATERIAL = 5, RELIABLE = 50;
export type Region = "act" | "check" | "known" | "unknown";
export const REGIONS: Record<Region, { label: string; text: string }> = {
  act: { label: "High potential, well supported", text: "Its own games carry the estimate. Look here first." },
  check: { label: "High potential, thin support", text: "Mostly borrowed from similar games. Research before believing it." },
  known: { label: "No clear advantage, well supported", text: "Enough games to say it does not stand out." },
  unknown: { label: "No clear advantage, thin support", text: "Nothing stands out, and we know little." },
};
export function region(e: Est): Region | null {
  const l = lift(e);
  return l === null ? null : l >= MATERIAL ? (100 * e.own >= RELIABLE ? "act" : "check") : 100 * e.own >= RELIABLE ? "known" : "unknown";
}

/** Games with known traits against all charted games. `skewed`: they do 5 points better or worse, so averages may be off. */
export function sample(c: ModelCheck | undefined): { known: number; all: number; here: number; everyone: number; skewed: boolean } | null {
  if (!c?.charted_all || c.baseline === undefined || c.charted_all_share == null) return null;
  return { known: c.games, all: c.charted_all, here: c.baseline, everyone: c.charted_all_share, skewed: Math.abs(c.baseline - c.charted_all_share) >= 0.05 };
}
/** Error function (Abramowitz-Stegun 7.1.26), enough for a two-digit probability. */
function phi(z: number): number {
  const x = Math.abs(z) / Math.SQRT2, t = 1 / (1 + 0.3275911 * x);
  const e = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return z >= 0 ? (1 + e) / 2 : (1 - e) / 2;
}
/** P(A reaches a top 25 more often than B), as tracker/intel/bayes.py superiority(). Null across markets: the baselines differ. */
export function superiority(a: Bayes, b: Bayes): { p: number; shared: number } | null {
  if (!a.top || !b.top || !a.games || !b.games || a.scope !== b.scope) return null;
  const mine = new Set(a.games), shared = b.games.filter((g) => mine.has(g)).length;
  const r = (Math.sqrt(a.top.own * b.top.own) * Math.min(shared, a.top.n, b.top.n)) / Math.sqrt(a.top.n * b.top.n);
  const v = a.top.sd ** 2 + b.top.sd ** 2 - 2 * r * a.top.sd * b.top.sd;
  return { p: v < 1e-12 ? 0.5 : phi((a.top.mean - b.top.mean) / Math.sqrt(v)), shared };
}
export function verdict(p: number): "clear" | "leaning" | "open" {
  const s = Math.max(p, 1 - p);
  return s >= 0.9 ? "clear" : s >= 0.75 ? "leaning" : "open";
}
/** A percentage that never claims certainty. */
export const chance = (p: number) => (p > 0.99 ? "over 99%" : p < 0.01 ? "under 1%" : `${Math.round(100 * p)}%`);

/** Snapshot arrays: [games, effective n, raw, prior mean, baseline, baseline n, strength, low 90, high 90]. */
export function snapshotEstimate(b: (number | null)[] | null | undefined): { mean: number; lo: number; hi: number } | null {
  if (!b || b[1] == null || b[2] == null || b[3] == null || b[6] == null || b[7] == null || b[8] == null) return null;
  return { mean: (b[3] * b[6] + b[2] * b[1]) / (b[6] + b[1]), lo: b[7], hi: b[8] };
}

/** Prior and posterior densities on a grid, both scaled to the higher peak = 100. Binary outcomes only. */
export function curves(e: Est, points = 101): { x: number; before: number; after: number }[] {
  const log = (a: number, b: number) => Array.from({ length: points }, (_, i) => { const p = (i + 0.5) / points; return (a - 1) * Math.log(p) + (b - 1) * Math.log(1 - p); });
  const dens = (a: number, b: number) => { const l = log(a, b), m = Math.max(...l), d = l.map((v) => Math.exp(v - m)), s = d.reduce((x, y) => x + y, 0); return d.map((v) => v / s); };
  const m = e.parent, K = e.strength, before = dens(m * K, (1 - m) * K), after = dens(m * K + e.raw * e.n, (1 - m) * K + (1 - e.raw) * e.n);
  const top = Math.max(...before, ...after);
  return before.map((v, i) => ({ x: (100 * (i + 0.5)) / points, before: (100 * v) / top, after: (100 * after[i]) / top }));
}

export interface Term { name: string; what: string; why: string; how: string; read: string }
export const TERMS = {
  raw: { name: "Before adjustment", what: "The plain share among the idea's own games.", why: "With few games it jumps around. Three of four games is 75%, but one more game could change it a lot.", how: "Games that did it, divided by games we could check.", read: "Trust it only when there are many games." },
  adjusted: { name: "Adjusted estimate", what: "The same share, corrected for a small number of games.", why: "Without it, ideas with three or four lucky games would top every list.", how: "The idea's own games are averaged with similar games outside it. The fewer games of its own, the more the similar games count.", read: "Our best single guess today. It moves as more games are seen." },
  range: { name: "Likely range", what: "Where the true share probably lies: 90% likely inside.", why: "Two ideas with the same estimate can be known very differently well.", how: "The middle 90% of all values that fit both the idea's games and the similar games.", read: "Narrow = we know it well. Wide = open question. It covers chance among the games we see, not missing data such as reviews or games whose traits we do not know." },
  borrowed: { name: "Own evidence", what: "How much of the estimate comes from the idea's own games. The rest is borrowed from similar games.", why: "An idea can look good only because games like it do well.", how: "Independent games, divided by independent games plus the weight given to similar games.", read: "Above 50% the idea speaks for itself. Below 50% treat it as a guess." },
  effective: { name: "Independent games", what: "The number of games after counting several games of one publisher as less than one each.", why: "Ten games of one big publisher do well for the same reason. They are not ten separate proofs.", how: "The number of games, reduced by how alike games of one publisher are in this market.", read: "Compare it with the number of games: a big gap means few publishers." },
  baseline: { name: "Average game", what: "The same share for all charted games in this market with known traits.", why: "A 60% share means little if every second game reaches it anyway.", how: "Counted from the same charts and days.", read: "Only the distance to this line is interesting." },
  above: { name: "Chance of being above average", what: "How likely it is that this group's share is really higher than the average game's.", why: "A higher number can be luck.", how: "From both ranges together. “Clearly above” asks for at least 5 points more.", read: "Around 50% = no idea. Above 90% = hard to explain by luck. It is about games already on the charts, not the chance that a new game succeeds." },
  prior: { name: "Before and after", what: "What we expected from similar games, and what we believe after looking at the idea's own games.", why: "Shows whether the idea's own games changed anything.", how: "The first curve comes from games outside the idea only, so no game counts twice.", read: "Curves far apart = its own games tell a different story. Curves almost equal = we learned little." },
  stable: { name: "Does it depend on our assumptions?", what: "The estimate again with similar games counting half, double, or replaced by the market average.", why: "The weight of similar games is itself an estimate.", how: "Three recalculations. We show the lowest and highest result.", read: "If both ends are on the same side of the average game, the conclusion holds." },
  versus: { name: "One idea against another", what: "How likely it is that the first group reaches a top 25 more often than the second.", why: "Different estimates can still be a tie.", how: "From both ranges, with shared games counted once.", read: "90% or more: likely better. 75–90%: leaning. Less: too close to call." },
  priority: { name: "Research priority", what: "A 0–100 guide to where an hour of research may teach the most.", why: "Looking again at things we already know wastes time.", how: "A rule of thumb: 35% chance of being above average, 30% how much is still undecided, 15% missing data, 10% similar games to study, 10% cheap to try. It is not a formal calculation of what the information is worth.", read: "Use it to choose what to check next, not what to build." },
  training: { name: "Data for predictions", what: "What a later prediction model would need before it can be trained and tested fairly.", why: "Trained too early, it would only memorise a few weeks.", how: "Each week we store what is known about every game, and look up later what happened.", read: "“Ready” needs enough weeks, games, and cases of both outcomes." },
} satisfies Record<string, Term>;
export type TermKey = keyof typeof TERMS;
