/** Game Idea Lab engine: evidence, compatibility, graph clues, originality, generation. Runs in the browser, uses no language model,
 *  sends no idea anywhere and gives the same result for the same seed, data and rules (docs/IDEA_LAB.md). */
import { getLang, lazy, low, lower, say, T } from "../lib/lang";
import { COMPARABLE, appleList, countRange, madeBy, places, type Atlas, type G } from "../lib/atlas";
import { cap, CORE, EXPERIENCES, fill, INPUT_LABEL, NEVER_CORE, oneFinger, traitName, RES_LABEL, SUPPORT, THEMES, type Experience, type Mechanic, type Res, type Theme } from "./design";
import type { Close, Constraints, Design, Effort, Fact, Mode, Originality, Pair, Profile } from "./types";

export interface OppRow { opp_key: string; name: string; opp_type: string; items: string[]; n_games: number; demand: number | null; demand_low: number | null; demand_high: number | null; competition: number | null; coverage: number; confidence: string; status: string }
export interface Ctx { atlas: Atlas; pop: G[]; label: (k: string) => string; opps: Map<string, OppRow>; of: Map<string, Set<G>>; idf: (k: string) => number; graph: Graph; names: Set<string>; day: string; pairs: Map<string, Pair> }

/** The same thing under two names in our list of traits. */
export const ALIAS: Record<string, string[]> = {
  merge: ["merge_sub"], match3: ["match3_sub"], tile_matching: ["tile_match"], sorting: ["sort_puzzle"], block_placement: ["block_puzzle"], physics_puzzles: ["physics_puzzle"], logic_puzzles: ["logic_puzzle"], word: ["word_search"],
  hidden_objects: ["hidden_object"], rhythm: ["rhythm_game"], hypercasual_tap: ["hypercasual"], shooting: ["shooter"], auto_battler: ["auto_battler_sub"], tower_defense: ["tower_defense_sub"], survival_waves: ["survivor_like"],
  turn_based_combat: ["turn_based_rpg"], deck_building: ["card_battler"], simulation_tycoon: ["tycoon"], cooking_mech: ["cooking"], farming_mech: ["farming"], base_building: ["city_builder"], idle: ["idle_rpg"], driving: ["car_racing", "moto_racing", "vehicle_sim"],
  narrative_choice: ["interactive_story"], pets_companions: ["pet_care"], dress_up_mech: ["dress_up"], home_decoration: ["design_renovation"], survival_needs: ["survival"], sandbox_building: ["sandbox"], melee_combos: ["fighting", "hack_and_slash"],
  realtime_combat: ["action_rpg"], coop: ["coop_players"], pvp_realtime: ["pvp"], roguelike: ["roguelike_sub"],
};
export const names = (k: string) => [k, ...(ALIAS[k] ?? [])];
const key2 = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/** Small seeded random numbers (mulberry32). */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };
const plural = (n: number, w: string) => (getLang() === "tr" ? `${n} ${say(w)}` : `${n} ${w}${n === 1 ? "" : "s"}`);

// ---- context ---------------------------------------------------------------------------------------------------
export function makeCtx(atlas: Atlas, label: (k: string) => string, opps: OppRow[]): Ctx {
  const pop = atlas.games.filter((g) => g.known), of = new Map<string, Set<G>>();
  for (const g of pop) for (const t of g.all) (of.get(t) ?? of.set(t, new Set()).get(t)!).add(g);
  for (const k of [...Object.keys(CORE), ...Object.keys(SUPPORT)]) of.set(k, new Set(names(k).flatMap((n) => [...(of.get(n) ?? [])])));
  const total = pop.length, day = atlas.at.slice(0, 10);
  const ctx: Ctx = { atlas, pop, label, opps: new Map(opps.map((o) => [[...o.items].sort().join("|"), o])), of, idf: (k) => Math.log((total + 1) / ((of.get(k)?.size ?? 0) + 1)) + 0.2, graph: null as unknown as Graph, names: new Set(atlas.games.map((g) => g.name.toLowerCase())), day, pairs: new Map() };
  ctx.graph = makeGraph(links(ctx));
  return ctx;
}

/** How often games have both, against what chance alone would give. `made`: our own definitions tie them together. */
export function together(ctx: Ctx, a: string, b: string): { games: G[]; expected: number; low: number; lift: number | null; made: string | null } {
  const A = ctx.of.get(a) ?? new Set<G>(), B = ctx.of.get(b) ?? new Set<G>(), [s, l] = A.size < B.size ? [A, B] : [B, A];
  const games = [...s].filter((g) => l.has(g)), expected = ctx.pop.length ? (A.size * B.size) / ctx.pop.length : 0;
  let made: string | null = null;
  for (const x of names(a)) for (const y of names(b)) made ??= madeBy(ctx.atlas, x, y);
  return { games, expected, low: expected ? countRange(games.length)[0] / expected : 0, lift: expected >= 1 ? games.length / expected : null, made };
}

// ---- graph clues (exploratory) -----------------------------------------------------------------------------------
export interface Graph { near: Map<string, Set<string>>; links: [string, string][]; scores: number[] }
/** Links between mechanics that share clearly more games than chance would give. Links that our definitions create are left out. */
export function links(ctx: Ctx): [string, string][] {
  const keys = [...Object.keys(CORE), ...NEVER_CORE].filter((k) => (ctx.of.get(k)?.size ?? 0) >= 8).sort(), out: [string, string][] = [];
  for (let i = 0; i < keys.length; i++) for (let j = i + 1; j < keys.length; j++) { const t = together(ctx, keys[i], keys[j]); if (!t.made && t.games.length >= 5 && t.low > 1) out.push([keys[i], keys[j]]); }
  return out;
}
const adjacency = (ls: [string, string][]) => { const m = new Map<string, Set<string>>(); for (const [a, b] of ls) { (m.get(a) ?? m.set(a, new Set()).get(a)!).add(b); (m.get(b) ?? m.set(b, new Set()).get(b)!).add(a); } return m; };
export function linkScores(near: Map<string, Set<string>>, a: string, b: string) {
  const A = new Set(near.get(a)), B = new Set(near.get(b)); A.delete(b); B.delete(a);
  const c = [...A].filter((x) => B.has(x)), deg = (x: string) => near.get(x)?.size ?? 0;
  const allocation = c.reduce((s, x) => s + 1 / deg(x), 0);
  return { common: c.length, jaccard: c.length ? c.length / (A.size + B.size - c.length) : 0, adar: c.reduce((s, x) => s + 1 / Math.log(Math.max(2, deg(x))), 0), allocation,
    /** a mechanic that goes with everything shares neighbours with everybody; this takes that advantage away */
    fair: c.length ? allocation / Math.sqrt(A.size * B.size) : 0, popular: A.size * B.size };
}
export function makeGraph(ls: [string, string][]): Graph {
  const near = adjacency(ls), k = [...near.keys()].sort(), scores: number[] = [];
  for (let i = 0; i < k.length; i++) for (let j = i + 1; j < k.length; j++) if (!near.get(k[i])!.has(k[j])) scores.push(linkScores(near, k[i], k[j]).fair);
  return { near, links: ls, scores: scores.sort((a, b) => a - b) };
}
const percentile = (sorted: number[], v: number) => { let lo = 0, hi = sorted.length; while (lo < hi) { const m = (lo + hi) >> 1; if (sorted[m] <= v) lo = m + 1; else hi = m; } return sorted.length ? lo / sorted.length : 0; };

export interface LinkCheck { links: number; folds: number; auc: Record<"fair" | "allocation" | "adar" | "jaccard" | "common" | "popular", number> }
/** Hides a tenth of the known links at a time and asks whether each method ranks them above pairs without a link.
 *  0.5 is a coin toss. `popular` is the baseline that only knows how common a mechanic is. */
export function checkLinks(ls: [string, string][], seed = 1, folds = 10): LinkCheck {
  const r = rng(seed), mixed = ls.map((l) => [r(), l] as const).sort((a, b) => a[0] - b[0]).map((x) => x[1]), keys = ["fair", "allocation", "adar", "jaccard", "common", "popular"] as const;
  const nodes = [...new Set(ls.flat())].sort(), has = new Set(ls.map(([a, b]) => key2(a, b))), none: [string, string][] = [];
  for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) if (!has.has(key2(nodes[i], nodes[j]))) none.push([nodes[i], nodes[j]]);
  const auc = Object.fromEntries(keys.map((k) => [k, 0])) as LinkCheck["auc"]; let used = 0;
  for (let f = 0; f < folds; f++) {
    const hidden = mixed.filter((_, i) => i % folds === f), near = adjacency(mixed.filter((_, i) => i % folds !== f));
    if (!hidden.length || !none.length) continue;
    used++;
    const p = hidden.map(([a, b]) => linkScores(near, a, b)), n = none.map(([a, b]) => linkScores(near, a, b));
    for (const k of keys) { let w = 0; for (const x of p) for (const y of n) w += x[k] > y[k] ? 1 : x[k] === y[k] ? 0.5 : 0; auc[k] += w / (p.length * n.length); }
  }
  for (const k of keys) auc[k] = used ? auc[k] / used : NaN;
  return { links: ls.length, folds: used, auc };
}

// ---- compatibility -----------------------------------------------------------------------------------------------
const CLASH: Record<string, string> = lazy({
  [key2("idle", "rhythm")]: "Idle games play without you; a rhythm game needs you on every beat.", [key2("idle", "boss_battles")]: "One asks you to be away, the other for full attention.",
  [key2("idle", "melee_combos")]: "One asks you to be away, the other for full attention.", [key2("location_ar", "rhythm")]: "Walking outside while tapping to a beat is unsafe.", [key2("location_ar", "driving")]: "Looking at the phone while moving in traffic is unsafe.",
  [key2("location_ar", "survival_waves")]: "Fast action while walking outside is unsafe.", [key2("social_deduction", "idle")]: "A talk between people cannot run without them.", [key2("pvp_realtime", "sandbox_building")]: "Free building has no end; a match needs one.",
  [key2("pvp_realtime", "narrative_choice")]: "Reading takes its time; a live opponent waits.",
});
/** Where one mechanic makes what the other takes. */
export function flows(a: string, b: string): { r: Res; from: string; to: string }[] {
  const A = CORE[a], B = CORE[b]; if (!A || !B) return [];
  const f = (x: Mechanic, y: Mechanic, from: string, to: string) => (Object.keys(x.makes) as Res[]).filter((r) => y.takes[r]).map((r) => ({ r, from, to }));
  return [...f(A, B, a, b), ...f(B, A, b, a)];
}
export const flowText = (f: { r: Res; from: string; to: string }, th: Theme) => { const make = cap(fill(CORE[f.from].makes[f.r]!, th)), one = fill(CORE[f.to].takes[f.r]!, th); return T`${make} gives you ${one}`; };

export function pairOf(ctx: Ctx, a: string, b: string): Pair {
  const k = key2(a, b), hit = ctx.pairs.get(k); if (hit) return hit;
  const A = CORE[a], B = CORE[b], t = together(ctx, a, b), why: string[] = [], doubts: string[] = [], L = ctx.label;
  const fl = A && B ? flows(a, b) : [], both = fl.some((f) => f.from === a) && fl.some((f) => f.from === b);
  if (A && B) {
    if (both) why.push(T`Each makes something the other needs (${[...new Set(fl.map((f) => RES_LABEL[f.r]))].join(", ")}), so the two form a circle.`);
    else if (fl.length) why.push(T`${L(fl[0].from)} makes ${RES_LABEL[fl[0].r]} that ${L(fl[0].to)} needs.`);
    else doubts.push(T`Neither makes anything the other needs. They would run side by side.`);
    const inputs = new Set([...A.input, ...B.input]);
    if (A.input.some((i) => B.input.includes(i))) why.push(T`Both are played the same way (${A.input.filter((i) => B.input.includes(i)).map((i) => INPUT_LABEL[i]).join(", ")}).`);
    else if (inputs.has("stick")) doubts.push(T`Switching between ${INPUT_LABEL[A.input[0]]} and ${INPUT_LABEL[B.input[0]]} must be tested on a phone.`);
    if (Math.abs(A.pace - B.pace) === 2) doubts.push(T`One is fast and one is calm: they need separate phases, for example a calm minute between rounds.`);
    if (A.load + B.load >= 6) doubts.push(T`Both ask for a lot of thinking. Beginners may be lost.`);
    if (A.session !== B.session && [A.session, B.session].includes("long")) doubts.push(T`They want very different lengths of play.`);
    if (A.camera === B.camera) why.push(T`Both work with the same view (${A.camera}).`);
    if (A.loop === B.loop) why.push(T`Both belong to the same core loop (${L(A.loop)}).`);
  } else doubts.push(T`We have no design rules for one of them.`);
  const n = t.games.length, na = ctx.of.get(a)?.size ?? 0, nb = ctx.of.get(b)?.size ?? 0;
  const near = ctx.graph?.near, g = near?.has(a) && near.has(b) ? linkScores(near, a, b) : null, pct = g && !near.get(a)!.has(b) ? percentile(ctx.graph.scores, g.fair) : null;
  if (t.made) doubts.push(T`We cannot count how often games combine them: ${low(t.made)}.`);
  else if (n >= 5 && t.low > 1) why.push(T`${plural(n, "game")} in our data have both, clearly more than chance would give (about ${Math.max(1, Math.round(t.expected))}).`);
  else if (n) why.push(T`${plural(n, "game")} in our data ${n === 1 ? "has" : "have"} both. Too few, or no more than chance, to call it a proven pair.`);
  else if (Math.min(na, nb) < 8) doubts.push(T`No game in our data has both, but one of them is too rare in our data for that to mean anything.`);
  else doubts.push(t.expected >= 3 ? T`No game in our data has both, although chance would give about ${Math.round(t.expected)}. There may be a reason.` : T`No game in our data has both. Chance alone would give fewer than 3, so that says nothing.`);
  if (pct !== null && pct >= 0.75 && g!.common >= 2) why.push(T`They share ${g!.common} partner mechanics. This is a weak clue, not proof.`);
  const clash = CLASH[k]; if (clash) doubts.unshift(clash);
  const level: Pair["level"] = clash ? "clash" : !t.made && n >= 5 && t.low > 1 ? "observed" : fl.length ? "designed" : pct !== null && pct >= 0.75 && g!.common >= 2 ? "inferred" : "unknown";
  const out: Pair = { a, b, level, why, doubts, n: t.made ? 0 : n, expected: t.expected, low: t.low, lift: t.made ? null : t.lift, graph: g ? { common: g.common, jaccard: g.jaccard, adar: g.adar, allocation: g.allocation, percentile: pct } : null };
  ctx.pairs.set(k, out);
  return out;
}
/** 0–1, documented in docs/IDEA_LAB.md: up to 0.6 from design rules, up to 0.4 from what games already do. */
export function fit(p: Pair, a: string, b: string): number {
  if (p.level === "clash") return 0;
  const A = CORE[a], B = CORE[b]; if (!A || !B) return 0.2;
  const fl = flows(a, b), both = fl.some((f) => f.from === a) && fl.some((f) => f.from === b);
  let d = both ? 0.42 : fl.length ? 0.28 : 0.05;
  d += A.input.some((i) => B.input.includes(i)) ? 0.08 : 0; d += A.camera === B.camera ? 0.05 : 0; d += A.loop === B.loop ? 0.05 : 0;
  d -= Math.abs(A.pace - B.pace) === 2 ? 0.1 : 0; d -= A.load + B.load >= 6 ? 0.08 : 0; d -= !A.input.some((i) => B.input.includes(i)) && [...A.input, ...B.input].includes("stick") ? 0.06 : 0;
  const o = p.level === "observed" ? 0.4 : p.n ? 0.15 : p.graph?.percentile != null && p.graph.percentile >= 0.75 && p.graph.common >= 2 ? 0.1 : 0.05;
  return Math.max(0, Math.min(1, d + o));
}

// ---- constraints and effort ----------------------------------------------------------------------------------------
export function breaks(keys: (string | null)[], c: Constraints): string[] {
  const out: string[] = [];
  for (const k of keys) {
    if (!k) continue;
    const m = CORE[k], need = m?.needs ?? SUPPORT[k]?.needs, name = traitName(k);
    if (need === "multiplayer" && (c.noMultiplayer || c.offline)) out.push(T`${name} needs other players`);
    if (need === "backend" && (c.noBackend || c.offline)) out.push(T`${name} needs a server`);
    if (m && c.oneFinger && !oneFinger(m)) out.push(T`${name} cannot be played with one finger`);
    if (m && c.twoD && [T`third person`, T`first person`].includes(m.camera)) out.push(T`${name} needs 3D`);
    if (m && m.art > c.maxArt) out.push(T`${name} needs more art than you allow`);
  }
  return out;
}
const HARD: Record<string, string> = lazy({ boss_battles: "patterns and animations", realtime_combat: "balance and enemy behaviour", melee_combos: "animation timing", driving: "a car that feels good", physics_puzzles: "physics that behaves the same on every phone", pvp_realtime: "network code and cheating", coop: "two players in sync", extraction: "guards and balance of loss", location_ar: "maps, permissions and safety", rhythm: "sound delay", survival_needs: "balance of many needs", auto_battler: "behaviour that players understand", skill_combinations: "the number of combinations to test", word: "a word list for each language" });
/** Working days in the middle case. This is the number a limit is checked against; the range around it is shown as well. */
export const midDays = (e: Effort, p: Pick<Profile, "experience">) => e.parts.reduce((s, x) => s + x.days, 0) * SLOW[p.experience];
export const SLOW = { beginner: 1.8, some: 1.3, experienced: 1 };
export function effortOf(main: string, second: string | null, supports: string[], p: Pick<Profile, "experience" | "art" | "team">): Effort {
  const M = CORE[main], S = second ? CORE[second] : null, slow = SLOW[p.experience];
  const parts = [{ label: T`Start, restart, saving, first build`, days: 1 }, { label: T`${cap(traitName(main))} (main mechanic)`, days: M?.days ?? 3 }];
  if (S) parts.push({ label: T`${cap(traitName(second!))} (small version)`, days: Math.round(S.days * 7) / 10 });
  for (const s of supports) if (SUPPORT[s]) parts.push({ label: cap(traitName(s)), days: SUPPORT[s].days });
  const art = Math.max(M?.art ?? 2, S?.art ?? 1) as 1 | 2 | 3, content = Math.max(M?.content ?? 2, S?.content ?? 1) as 1 | 2 | 3;
  if (art > p.art) parts.push({ label: T`Finding and fitting licensed art`, days: (art - p.art) * 0.5 });
  const mid = parts.reduce((s, x) => s + x.days, 0) * slow, risks = [main, second].filter((k): k is string => !!k && !!HARD[k]);
  const online = [main, second, ...supports].some((k) => k && (CORE[k]?.needs || SUPPORT[k]?.needs));
  const scope = mid <= 1.5 ? 1 : mid <= 3.5 ? 3 : mid <= 8 ? 7 : 14;
  return { days: [Math.max(1, Math.round(mid * 0.8)), Math.round(mid * 1.6)], parts, art, content, risk: Math.min(3, 1 + risks.length + (online ? 1 : 0)) as 1 | 2 | 3, reasons: [...risks.map((k) => `${cap(traitName(k))}: ${HARD[k]}`), ...(online ? [T`Needs a server or a connection between players`] : [])], scope, team: mid > 14 ? T`More than one person, or a smaller idea` : T`One person` };
}

// ---- evidence ------------------------------------------------------------------------------------------------------
export const COUNTRY: Record<string, string> = lazy({ us: "the United States", gb: "the United Kingdom", de: "Germany", fr: "France", es: "Spain", it: "Italy", tr: "Türkiye", jp: "Japan", kr: "South Korea", cn: "China (App Store)" });
export interface Spec { genre: string; main: string; second: string | null; supports: string[]; setting: string | null }
export const traitsOfSpec = (s: Spec) => [s.genre, s.main, ...(s.second ? [s.second] : []), ...(s.setting ? [s.setting] : []), ...(CORE[s.main] ? [CORE[s.main].loop] : []), ...s.supports.filter((x) => x === "roguelike" || x === "collection")];

const oppFor = (ctx: Ctx, xs: string[]): OppRow | null => {
  const alts = xs.map(names); let best: OppRow | null = null;
  const go = (i: number, got: string[]) => { if (i === alts.length) { const o = ctx.opps.get([...got].sort().join("|")); if (o && (!best || (o.demand !== null && best.demand === null) || (((o.demand !== null) === (best.demand !== null)) && o.n_games > best.n_games))) best = o; return; } for (const a of alts[i]) go(i + 1, [...got, a]); };
  go(0, []); return best;
};
/** The scored groups that are nearest to the idea, the most exact first. Their numbers belong to them, never to the idea. */
export function segments(ctx: Ctx, s: Spec): { o: OppRow; about: string }[] {
  const want: [string[], string][] = [];
  if (s.second) want.push([[s.main, s.second], T`both mechanics`]);
  want.push([[s.genre, s.main], T`this genre and the main mechanic`]);
  if (s.second) want.push([[s.genre, s.second], T`this genre and the second mechanic`]);
  want.push([[s.main], T`the main mechanic`]);
  if (s.second) want.push([[s.second], T`the second mechanic`]);
  want.push([[s.genre], T`this genre`]);
  if (s.setting) want.push([[s.setting], T`this theme`]);
  const seen = new Set<string>();
  return want.flatMap(([x, about]) => { const o = oppFor(ctx, x); if (!o || seen.has(o.opp_key)) return []; seen.add(o.opp_key); return [{ o, about }]; });
}

export function evidence(ctx: Ctx, s: Spec, country: string | null): { facts: Fact[]; answered: [number, number]; demand: number | null; room: number | null } {
  const facts: Fact[] = [], L = ctx.label, add = (f: Omit<Fact, "id">) => facts.push({ id: T`E${facts.length + 1}`, ...f }), day = ctx.day; let yes = 0, asked = 0;
  const ask = (ok: boolean) => { asked++; if (ok) yes++; };
  const segs = segments(ctx, s), exact = segs.filter((x) => x.o.items.length === 2 || x.o.items.some((i) => names(s.main).includes(i)));
  // 1. how many games do this already
  const M = [...(ctx.of.get(s.main) ?? [])], inGenre = M.filter((g) => g.genre === s.genre), charted = M.filter((g) => g.best !== null);
  add({ kind: "ai", topic: T`Games like this`, n: M.length, games: rank(M).slice(0, 8), source: T`Our games with known traits, ${day}`, link: `/network?min=3&node=${s.main}`,
    text: M.length ? T`${M.length} of ${ctx.pop.length} games with known traits have ${L(s.main)}; ${inGenre.length} of them are ${L(s.genre)} games. ${charted.length} of the ${M.length} were on at least one ranking we read.` : T`No game with known traits has ${L(s.main)}. That is a gap in our data as much as in the market.` });
  // 2. demand and room of the nearest groups
  const withD = exact.filter((x) => x.o.demand !== null);
  ask(withD.length > 0);
  for (const { o, about } of withD.slice(0, 3)) {
    add({ kind: "estimate", topic: T`Demand`, n: o.n_games, source: T`Opportunity Radar`, link: `/radar?opp=${encodeURIComponent(o.opp_key)}`, for: o.demand! >= 60 ? "for" : o.demand! < 40 ? "against" : undefined,
      text: T`Games with ${about} (“${o.name}”, ${plural(o.n_games, "game")}) reach ${Math.round(o.demand!)} of 100 on our demand index, likely ${Math.round(o.demand_low ?? o.demand!)} to ${Math.round(o.demand_high ?? o.demand!)}. 50 is typical. This is about those games, not about your idea.` });
  }
  if (!withD.length) add({ kind: "missing", topic: T`Demand`, source: T`Opportunity Radar`, text: T`Too few comparable games are on a ranking to say anything about demand. Little competition is not proof that players want this.` });
  const withC = exact.filter((x) => x.o.competition !== null);
  ask(withC.length > 0);
  if (withC[0]) { const { o, about } = withC[0]; add({ kind: "estimate", topic: T`Competition`, n: o.n_games, source: T`Opportunity Radar`, link: `/radar?opp=${encodeURIComponent(o.opp_key)}`, for: o.competition! >= 60 ? "for" : o.competition! < 40 ? "against" : undefined,
    text: T`Among games with ${about}, there is ${o.competition! >= 60 ? T`little` : o.competition! < 40 ? T`strong` : T`average`} competition in our data (${Math.round(o.competition!)} of 100, higher means more room). We see only part of the market.` }); }
  else add({ kind: "missing", topic: T`Competition`, source: T`Opportunity Radar`, text: T`There is no competition figure for comparable games.` });
  // 3. the pair
  if (s.second) {
    const p = pairOf(ctx, s.main, s.second), t = together(ctx, s.main, s.second);
    ask(p.level === "observed" || t.expected >= 3);
    add({ kind: p.n ? "ai" : "missing", topic: T`Combination`, n: p.n, games: rank(t.games).slice(0, 8), source: T`Our games with known traits, ${day}`, link: `/network?min=3&link=${encodeURIComponent(key2(s.main, s.second))}`, for: p.level === "observed" ? "for" : undefined,
      text: t.made ? T`We cannot tell how often games join ${L(s.main)} and ${L(s.second)}, because our definitions tie the two together.` : p.n ? T`${plural(p.n, "game")} with known traits ${p.n === 1 ? "has" : "have"} both ${L(s.main)} and ${L(s.second)}; chance alone would give about ${t.expected.toFixed(1)}.` : T`We know no game with both ${L(s.main)} and ${L(s.second)}. ${t.expected >= 3 ? T`Chance alone would give about ${Math.round(t.expected)}, so there may be a reason.` : T`Both are too rare in our data to call this a gap.`}` });
  }
  // 4. rankings of the target country
  if (country) {
    const ids = COMPARABLE.map((x) => appleList(country, x)), res = names(s.main).map((k) => places(ctx.atlas, ids, k, "all")).sort((a, b) => b.k - a.k)[0];
    ask(res.n >= 50);
    if (res.lists) add({ kind: "observed", topic: T`Target country`, n: res.k, games: [...res.games].slice(0, 8).map((g) => g.id), source: T`App Store Top Free and Top Grossing, ${day}`, link: `/rankings`, for: res.k >= 5 ? "for" : undefined,
      text: T`In ${COUNTRY[country]}, games with ${L(s.main)} hold ${res.k} of the ${res.n} places whose game has known traits (${res.unknown} more places are unknown). A place is a position, not downloads or money.` });
    else add({ kind: "missing", topic: T`Target country`, source: T`Rankings`, text: T`We have no complete App Store ranking for ${COUNTRY[country] ?? country}.` });
  }
  // 5. new games
  const dated = M.filter((g) => g.released && g.released <= day), from = new Date(Date.parse(day) - 365 * 864e5).toISOString().slice(0, 10), young = dated.filter((g) => g.released! >= from);
  ask(dated.length >= 10);
  if (dated.length >= 10) add({ kind: "observed", topic: T`New games`, n: young.length, games: rank(young).slice(0, 8), source: T`Release dates stated by the stores`, link: "/new", text: T`${young.length} of the ${dated.length} games with ${L(s.main)} and a known release date came out in the last 12 months. We mostly see games that reached a list, so failed ones are missing.` });
  else add({ kind: "missing", topic: T`New games`, source: T`Release dates`, text: T`Too few comparable games have a known release date.` });
  // 6. what nobody can tell yet
  ask(false); add({ kind: "missing", topic: T`Trend`, source: T`Trend Radar`, link: "/trend-radar", text: T`Growth cannot be judged yet: it needs at least 14 complete days of rankings.` });
  ask(false); add({ kind: "missing", topic: T`Players' wishes`, source: T`Reviews`, text: T`We collect no player reviews, so nobody told us that something is missing in existing games.` });
  ask(false); add({ kind: "missing", topic: T`Money and retention`, source: T`None`, text: T`Downloads, revenue, retention and advertising costs of comparable games are not known to us.` });
  const mean = (xs: { o: OppRow }[], k: "demand" | "competition") => { const v = xs.filter((x) => x.o[k] !== null).slice(0, 3); return v.length ? v.reduce((a, x) => a + x.o[k]! * Math.log(1 + x.o.n_games), 0) / v.reduce((a, x) => a + Math.log(1 + x.o.n_games), 0) / 100 : null; };
  return { facts, answered: [yes, asked], demand: mean(exact, "demand"), room: mean(exact, "competition") };
}
const rank = (gs: G[]) => [...gs].sort((a, b) => (a.best ?? 9999) - (b.best ?? 9999) || a.id - b.id).map((g) => g.id);

// ---- originality -----------------------------------------------------------------------------------------------------
/** How near the nearest other game is to the traits of a real game, in the middle case (measured on 667 games, docs/IDEA_LAB.md). */
export const TEXT_CLOSE = 0.72;
export function originality(ctx: Ctx, s: Spec, text?: Map<number, number>): Originality {
  const L = ctx.label, ts = [...new Set(traitsOfSpec(s))].filter((t) => !t.startsWith("loop_")), w = new Map(ts.map((t) => [t, ctx.idf(t)])), all = [...w.values()].reduce((a, b) => a + b, 0);
  const cand = new Set<G>(); for (const t of ts) if (!t.startsWith("genre_")) for (const g of ctx.of.get(t) ?? []) cand.add(g);
  for (const id of text?.keys() ?? []) { const g = ctx.atlas.byId.get(id); if (g) cand.add(g); }
  const has = (g: G, t: string) => (t.startsWith("genre_") ? g.genre === t : names(t).some((n) => g.all.has(n)));
  const close: Close[] = [...cand].map((g) => { const shared = ts.filter((t) => has(g, t)); return { id: g.id, name: g.name, shared, overlap: shared.reduce((a, t) => a + w.get(t)!, 0) / all, text: text?.get(g.id) ?? null, sameGenre: g.genre === s.genre, sameLoop: !!CORE[s.main] && g.all.has(CORE[s.main].loop), best: g.best }; })
    .sort((a, b) => b.overlap + (b.text ?? 0) * 0.3 - (a.overlap + (a.text ?? 0) * 0.3) || (a.best ?? 9999) - (b.best ?? 9999) || a.id - b.id);
  // the same game in two stores would otherwise fill two places
  const said = new Set<string>(), top = close.filter((c) => !said.has(c.name.toLowerCase()) && said.add(c.name.toLowerCase())).slice(0, 12), nearest = Math.max(0, ...close.map((c) => c.overlap)), core = [s.genre, s.main, s.second].filter(Boolean) as string[];
  const twins = close.filter((c) => s.second && core.every((k) => c.shared.includes(k)) && (!s.setting || c.shared.includes(s.setting)));
  const common = ts.filter((t) => (ctx.of.get(t)?.size ?? (t.startsWith("genre_") ? 99 : 0)) >= 0.05 * ctx.pop.length).map(L), uncommon: string[] = [], differ: string[] = [];
  const combos: [string, string][] = [[s.genre, s.main], ...(s.second ? [[s.main, s.second], [s.genre, s.second]] as [string, string][] : []), ...(s.setting ? [[s.main, s.setting]] as [string, string][] : [])];
  for (const [a, b] of combos) { const n = ctx.pop.filter((g) => has(g, a) && has(g, b)).length; if (n < 5) uncommon.push(T`${L(a)} with ${L(b)}: ${n ? plural(n, "game") : T`no game`} in our data`); }
  if (top[0]) { const miss = ts.filter((t) => !top[0].shared.includes(t)).map(L); if (miss.length) differ.push(T`${top[0].name}, the nearest game we know, shares ${top[0].shared.map(L).join(", ")}. As far as we know it lacks ${miss.join(", ")}.`); else differ.push(T`${top[0].name} has every trait of this idea that we can compare.`); }
  const unknown = [T`${ctx.atlas.games.length - ctx.pop.length} of our ${ctx.atlas.games.length} games have no known traits and could not be compared.`, T`We track a small part of all games. A game like this may exist that we have never seen.`,
    text ? T`Descriptions were compared with the original 384 numbers of each description, not with the map.` : T`Descriptions were not compared for this idea, only traits.`];
  return { close: top, common, uncommon, differ, unknown, nearest, duplicate: twins.length > 0, games: ctx.pop.length };
}

// ---- writing the design ------------------------------------------------------------------------------------------------
export const themeOf = (k: string): Theme => THEMES.find((x) => x.key === k) ?? { key: k, label: k, setting: null, part: say("piece"), unit: say("helper"), foe: say("rival"), place: say("place"), coin: say("coins"), goal: T`reach the goal`, look: T`one clear style with few colours`, mood: [], words: [cap(k.split(" ")[0] || T`New`)] };
const FANTASY: Record<Experience, string> = lazy({ satisfaction: "putting a messy world in order", discovery: "being the first to find out", mastery: "doing something hard with ease", relaxation: "a calm place of your own", creativity: "making something nobody else made", tension: "getting away with it by a hair", collection: "owning the complete set", strategy: "being two steps ahead", competition: "beating somebody clever", social: "a good story to tell friends" });
const MONEY: Record<string, string> = lazy({ ads: "Voluntary video ads for a second chance, never in the middle of play", iap: "One purchase that removes ads and supports you", premium: "A small one-time price", subscription: "A subscription only if there is steady new content" });

export const limitText = (c: Constraints) => [c.offline && T`Works offline`, c.noBackend && T`No server`, c.noMultiplayer && T`Single player`, c.twoD && "2D", c.oneFinger && T`One finger`, T`First version in ${c.maxDays} days or less`].filter((x): x is string => !!x);
export function write(ctx: Ctx, s: Spec & { theme: string }, o: { profile: Profile; constraints: Constraints; feeling?: Experience | null; seed: number; mode: Mode }): Design {
  const th = themeOf(s.theme), M = CORE[s.main] ?? CORE.merge, S = s.second ? CORE[s.second] : null, L = ctx.label, f = (x: string) => fill(x, th);
  const fl = s.second ? flows(s.main, s.second) : [], r = rng(hash(`${o.seed}|${s.main}|${s.second}|${s.theme}|${s.genre}`)), pick = <T,>(xs: T[]) => xs[Math.floor(r() * xs.length)];
  const out = fl.filter((x) => x.from === s.main), back = fl.filter((x) => x.from === s.second), first = out.length ? pick(out) : fl.length ? pick(fl) : null, second = first ? (back.find((x) => x !== first && x.r !== first.r) ?? back.find((x) => x !== first) ?? null) : null;
  const t1 = first ? flowText(first, th) : null, t2 = second && second.from !== first!.from ? flowText(second, th) : null;
  const exp = o.feeling && [...M.exp, ...(S?.exp ?? [])].includes(o.feeling) ? o.feeling : M.exp[0], E = EXPERIENCES[exp];
  let title = ""; for (let i = 0; i < 12 && (!title || ctx.names.has(title.toLowerCase())); i++) title = `${pick(th.words)} ${i < 6 ? M.word : S?.word ?? M.word}`;
  const run = s.supports.includes("roguelike"), sup = s.supports.map((k) => SUPPORT[k]).filter(Boolean), sess = run ? T`Runs of 5 to 8 minutes, playable in one go` : { short: T`Rounds of 1 to 3 minutes`, medium: T`Rounds of 5 to 10 minutes`, long: T`Open play of 15 minutes or more` }[M.session];
  const calm = M.pace === 0, money = (o.profile.money.length ? o.profile.money : ["ads", "iap"]).map((k) => MONEY[k] ?? k), audience = o.profile.audience || `${exp === "relaxation" ? T`Adults who want to unwind for a few minutes` : M.load === 3 ? T`Players who enjoy thinking ahead` : M.pace === 2 ? T`Players who like quick reflex games` : T`Players of all ages who like easy-to-learn games`}`;
  const views = S && S.camera !== M.camera ? T`${cap(M.camera)}; the second mechanic must be shown in the same view` : cap(M.camera);
  const inputs = [...new Set([...M.input, ...(S?.input ?? [])])].map((i) => INPUT_LABEL[i]);
  const weakest = !s.second ? T`One mechanic alone stays interesting for longer than a few minutes.` : !fl.length ? T`${L(s.main)} and ${L(s.second)} have something to do with each other. Right now nothing connects them.` : S && Math.abs(S.pace - M.pace) === 2 ? T`Players enjoy the switch between a fast and a calm part instead of feeling interrupted.` : T`Players notice within the first minute that ${low(t1!)}.`;
  const interaction = t1 ? `${t1}${t2 ? T`, and ${low(t2)}` : ""}.` : cap(f(M.see)) + ".";
  return {
    title, theme: s.theme, setting: s.setting, genre: s.genre, genre2: S ? S.genres.find((g) => g !== s.genre) ?? M.genres.find((g) => g !== s.genre) ?? null : null, main: s.main, second: s.second, supports: s.supports,
    pitch: T`${th.label}: ${f(M.act)}. ${t1 ? `${t1}${t2 ? T`, and ${low(t2)}` : ""}.` : ""} Your aim: ${f(th.goal)}.`.replace(/\s+/g, " "), audience, fantasy: T`${cap(FANTASY[exp])}, in a ${low(th.label)}`, coreLoop: CORE[s.main] ? M.loop : "",
    input: `${o.constraints.oneFinger ? T`One finger: ` : ""}${inputs.join(", ")}`, camera: views, session: sess, win: run ? T`Reach the end of the run: ${f(th.goal)}.` : T`Finish the goal of the stage; in the long run, ${f(th.goal)}.`, fail: T`${calm ? T`No punishment in the first minute. After that, what makes you lose` : T`What makes you lose`}: ${f(M.hard)}. Restart in one tap.`,
    progression: sup.find((x) => x.kind === "progression")?.text ?? T`New rules appear one at a time; no bigger numbers without a new decision`, meta: sup.find((x) => x.kind === "meta")?.text ?? T`None in the prototype. Add it only when players replay without it`,
    economy: T`One currency (${th.coin}), earned by playing and spent on choices. No second currency.`, rewards: t1 ? T`The reward is something to play with: ${low(t1)}.` : T`Seeing the result: ${f(M.see)}.`, skill: `${cap(f(M.choose))}.`, difficulty: T`Start with one rule. Add ${S ? lower(L(s.second!)) : T`a second rule`} after about a minute, then make ${M.pace === 2 ? T`speed` : T`space and choices`} tighter.`,
    replay: `${cap(f(M.again))}.${run ? T` Each run offers different choices.` : ""}`, social: sup.find((x) => x.kind === "social")?.text ?? (M.needs || S?.needs ? T`Other players are part of the core. Test with two people in one room first` : T`None needed. A picture to share is enough`), money,
    art: `${cap(th.look)}. ${o.profile.licensedAssets ? T`Start with licensed or free assets; draw only what the main interaction needs.` : T`Draw simple shapes yourself; keep one style.`}`, tech: [...new Set([...M.systems, ...(S?.systems.slice(0, 2) ?? [])])].map(say), limits: limitText(o.constraints),
    usp: t1 && t2 ? T`The two mechanics feed each other: ${low(t1)}, and ${low(t2)}.` : t1 ? T`${t1}: one action serves two goals.` : T`The theme and the way it changes the rules.`, interaction, twist: s.genre && !M.genres.includes(s.genre) ? T`${L(s.main)} is new ground for a ${L(s.genre)} game: ${S ? T`it replaces the usual way to get what ${lower(L(s.second!))} needs` : T`the genre's goal stays, the way to reach it changes`}.` : "",
    loops: { moment: [{ key: "action", text: cap(f(M.act)) }, { key: "feedback", text: cap(f(M.see)) }, { key: "challenge", text: cap(f(M.hard)) }, { key: "decision", text: cap(f(M.choose)) }, { key: "reward", text: t1 ?? cap(f(M.see)) }, { key: "progress", text: t2 ?? (S ? cap(f(S.see)) : T`A new rule opens`) }, { key: "repeat", text: cap(f(M.again)) }],
      session: [T`Start: one clear goal (${f(th.goal)})`, S ? T`Middle: ${f(S.choose)}` : T`Middle: ${f(M.choose)}`, T`End: see what you reached, and one new thing to try`], long: [sup.find((x) => x.kind === "progression")?.text ?? T`Learn one new rule at a time`, sup.find((x) => x.kind === "meta")?.text ?? T`A reason to return that comes from play, not from a reminder`] },
    targets: { interaction: 5, choice: M.pace === 2 ? 20 : 30, reward: M.pace === 2 ? 15 : 25, failure: M.pace === 2 ? 45 : 120, upgrade: run ? 60 : 90, replay: run ? 420 : M.session === "short" ? 120 : 360 },
    keep: [cap(f(M.again)), S ? cap(f(S.again)) : T`The next rule is close`, ...(run ? [T`The next run will offer other choices`] : [])], quit: [cap(f(M.annoy)), cap(f(M.bore)), S && M.load + S.load >= 5 ? T`Two rules at once in the first minute` : T`Nothing surprising in the first minute`],
    decision: cap(f(M.choose)), enjoyment: `${E}: ${f(M.see)}`, frustration: cap(f(M.annoy)), boredom: cap(f(M.bore)), weakest,
    assumptions: [weakest, T`Players understand ${f(M.act)} without being told.`, ...(S && fl.length ? [T`${cap(lower(L(s.second!)))} makes the main mechanic better, not just longer.`] : []), T`Somebody who does not know you wants to play a second round.`],
  };
}
