/** From limits and wishes to a varied set of concepts: a beam search over genre × mechanic × second mechanic × theme × structure,
 *  then several separate measures, a Pareto check, and MMR so that ten ideas are not one idea ten times. */
import { getLang, lazy, lower, say, T } from "../lib/lang";
import { COMPARABLE, compare, REGIONS } from "../lib/atlas";
import { CORE, traitName, RULES_VERSION, SUPPORT, THEMES, EXPERIENCES, type Experience } from "./design";
import { breaks, COUNTRY, effortOf, evidence, fit, flows, midDays, names, originality, pairOf, rng, segments, SLOW, write, type Ctx, type Spec } from "./engine";
import { DEFAULT_PROFILE, DEFAULT_WEIGHTS, ENGINE_VERSION, SCHEMA_VERSION, type Concept, type Constraints, type Design, type Field, type Mode, type Objective, type Profile, type Report, type Request, type Weights } from "./types";

export type Texts = Map<string, Map<number, number>>;
export const specKey = (s: Pick<Spec, "genre" | "main" | "second" | "setting">) => [s.genre, s.main, s.second ?? "", s.setting ?? ""].join("|");
const clamp = (x: number) => Math.max(0, Math.min(1, x));

export const FREE: Constraints = { offline: false, noMultiplayer: false, noBackend: false, oneFinger: false, twoD: false, maxDays: 14, maxArt: 3, platforms: ["Android", "iOS"] };
export const constraintsOf = (p: Profile): Constraints => ({ offline: false, noMultiplayer: p.multiplayer === "no", noBackend: p.backend === "none", oneFinger: false, twoD: false, maxDays: p.prototypeDays, maxArt: p.art === 1 && !p.licensedAssets ? 1 : p.art === 1 ? 2 : 3, platforms: p.platforms });
export const SMALL: Partial<Constraints> = { offline: true, noMultiplayer: true, noBackend: true, oneFinger: true, twoD: true, maxDays: 7, maxArt: 1 };
export const request = (r: Partial<Request> = {}): Request => { const profile = r.profile ?? DEFAULT_PROFILE; return { mode: "fusion", seed: 1, constraints: constraintsOf(profile), genres: [], mechanics: [], avoid: [], country: "", feeling: null, theme: null, risk: profile.risk, weights: DEFAULT_WEIGHTS, ...r, profile }; };

/** Adds limits. The stricter of two always wins, so a preset can never loosen what the user set. */
export const tighten = (c: Constraints, x: Partial<Constraints>): Constraints => ({ ...c, offline: c.offline || !!x.offline, noMultiplayer: c.noMultiplayer || !!x.noMultiplayer, noBackend: c.noBackend || !!x.noBackend, oneFinger: c.oneFinger || !!x.oneFinger, twoD: c.twoD || !!x.twoD, maxDays: Math.min(c.maxDays, x.maxDays ?? Infinity), maxArt: Math.min(c.maxArt, x.maxArt ?? 3) as 1 | 2 | 3 });

export type Limit = "days" | "art" | "server" | "players" | "onefinger" | "twod" | "lock" | "several" | "none";
/** Why something was not made. `need` is what would have to give way; only the user can agree to it. */
export interface Block { limit: Limit; text: string; need?: Partial<Constraints> }
/** The last check of every idea, after all changes and locks. An empty list means: inside every limit. */
export function verify(s: Pick<Spec, "main" | "second" | "supports">, q: Pick<Request, "constraints" | "profile">): Block[] {
  const c = q.constraints, ks = [s.main, s.second, ...s.supports], out: Block[] = [], hit = (x: Partial<Constraints>) => breaks(ks, { ...FREE, maxArt: 3, ...x });
  const add = (limit: Limit, on: boolean, x: Partial<Constraints>, need: Partial<Constraints>) => { const b = on ? hit(x) : []; if (b.length) out.push({ limit, text: `${b.join("; ")}.`, need }); };
  add("server", c.noBackend || c.offline, { noBackend: true }, { noBackend: false, offline: false }); add("players", c.noMultiplayer || c.offline, { noMultiplayer: true }, { noMultiplayer: false, offline: false });
  add("onefinger", c.oneFinger, { oneFinger: true }, { oneFinger: false }); add("twod", c.twoD, { twoD: true }, { twoD: false }); add("art", c.maxArt < 3, { maxArt: c.maxArt }, { maxArt: Math.max(...ks.map((k) => (k && CORE[k]?.art) || 1)) as 1 | 2 | 3 });
  const mid = midDays(effortOf(s.main, s.second, s.supports, q.profile), q.profile);
  if (mid > c.maxDays) out.push({ limit: "days", text: T`It needs about ${days1(mid)} days by our effort rules. Your limit is ${c.maxDays}.`, need: { maxDays: Math.ceil(mid) } });
  return out;
}
const days1 = (n: number) => Math.ceil(n * 10) / 10;

/** Limits that cannot all hold at once, in plain words. */
export function conflicts(q: Request): string[] {
  const out: string[] = [], c = q.constraints, both = q.genres.filter((g) => q.profile.avoidedGenres.includes(g));
  for (const k of q.mechanics) { if (!CORE[k]) out.push(T`“${traitName(k)}” supports a game but cannot be its centre. Pick a main mechanic.`); else { const b = breaks([k], c); if (b.length) out.push(T`${b.join("; ")}. That breaks a limit you set.`); const e = effortOf(k, null, [], q.profile), mid = e.parts.reduce((s, p) => s + p.days, 0) * SLOW[q.profile.experience]; if (mid > c.maxDays) out.push(T`${traitName(k)} alone needs about ${Math.ceil(mid)} days. You allow ${c.maxDays}.`); } }
  if (q.mechanics.some((k) => q.avoid.includes(k))) out.push(T`A mechanic is both wanted and avoided.`);
  if (both.length) out.push(T`A genre is chosen here but avoided in your profile. The choice here counts.`);
  if (q.mode === "regional" && !q.country) out.push(T`A regional idea needs a target country.`);
  if (q.mode === "reverse" && !q.feeling) out.push(T`Pick the feeling to start from.`);
  if (c.offline && q.profile.multiplayer === "yes") out.push(T`Your profile prefers multiplayer, but this idea must work offline. Offline counts.`);
  for (const g of q.genres) if (!Object.values(CORE).some((m) => m.genres.includes(g))) out.push(T`We have no design rules for ${traitName(g).replace("genre ", "")} games yet.`);
  return out;
}

/** Which kind of theme suits what the player does. A design rule, so that nobody runs a calm tea house by shooting. */
const moodOf = (k: string) => { const m = CORE[k]; return ["loop_serve_earn_upgrade", "loop_build_produce_expand"].includes(m.loop) ? "work" : m.exp.includes("tension") || m.exp.includes("competition") ? "action" : m.exp.includes("relaxation") || m.exp.includes("creativity") ? "cozy" : "explore"; };
function supportsFor(main: string, second: string | null, q: Request): string[] {
  const M = CORE[main], budget = q.constraints.maxDays, slow = SLOW[q.profile.experience];
  const structure = M.pace > 0 || M.loop === "loop_run_die_upgrade" || second && CORE[second].loop === "loop_run_die_upgrade" ? "roguelike" : ["idle", "simulation_tycoon", "farming_mech", "base_building", "sandbox_building", "pets_companions", "resource_management"].includes(main) ? "quests_missions" : "level_stages";
  const prog = M.exp.includes("collection") ? "collection" : M.exp.includes("strategy") ? "skill_tree" : M.exp.includes("satisfaction") ? "incremental_upgrades" : "unlockables", out: string[] = [];
  for (const k of [structure, prog]) { const e = effortOf(main, second, [...out, k], q.profile); if (e.parts.reduce((s, p) => s + p.days, 0) * slow <= budget && !breaks([k], q.constraints).length) out.push(k); }
  return out;
}

export function personal(p: Profile, s: Spec): number | null {
  const ks = [s.main, ...(s.second ? [s.second] : [])], m = CORE[s.main], v: number[] = [];
  if (p.likedGenres.length) v.push(p.likedGenres.includes(s.genre) ? 1 : 0);
  if (p.avoidedGenres.length) v.push(p.avoidedGenres.includes(s.genre) ? 0 : 1);
  if (p.likedMechanics.length) v.push(ks.filter((k) => p.likedMechanics.includes(k)).length / ks.length);
  if (p.avoidedMechanics.length) v.push(ks.some((k) => p.avoidedMechanics.includes(k)) ? 0 : 1);
  if (p.experiences.length && m) v.push(p.experiences.includes(m.exp[0]) ? 1 : p.experiences.some((e) => m.exp.includes(e)) ? 0.6 : 0);
  if (p.complexity && m) v.push(1 - Math.min(2, Math.abs(m.load - p.complexity)) / 2);
  if (p.session !== "any" && m) v.push(p.session === m.session ? 1 : 0);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}

export function makeReport(ctx: Ctx, s: Spec, p: Profile, country: string | null, text?: Map<number, number>): Report {
  const ev = evidence(ctx, s, country), orig = originality(ctx, s, text), effort = effortOf(s.main, s.second, s.supports, p), L = ctx.label;
  const pairs = s.second ? [pairOf(ctx, s.main, s.second)] : [], mid = effort.parts.reduce((a, x) => a + x.days, 0), top = orig.close[0];
  const objectives: Record<Objective, number | null> = { market: ev.demand, competition: ev.room, different: clamp(1 - orig.nearest), compat: s.second ? fit(pairs[0], s.main, s.second) : null, effort: clamp(1 - (mid - 1) / 13 - 0.1 * (effort.art - 1)), certainty: ev.answered[0] / ev.answered[1], personal: personal(p, s) };
  const against = [...ev.facts.filter((f) => f.for === "against").map((f) => f.text), ...pairs.flatMap((x) => x.doubts), ...effort.reasons.map((r) => T`Technical risk. ${r}.`),
    ...(top && top.overlap >= 0.7 ? [T`${top.name} already covers most of this idea: ${top.shared.map(L).join(", ")}.`] : []), ...(ev.demand === null ? [T`Nothing in our data shows that players want this.`] : []), ...(effort.content === 3 ? [T`It needs a steady stream of hand-made content.`] : [])];
  return { facts: ev.facts, pairs, originality: orig, effort, objectives, answered: ev.answered, against, market: country, dataDay: ctx.day, computed: new Date().toISOString() };
}
export const order = (o: Report["objectives"], w: Weights) => { let s = 0, t = 0; for (const k of Object.keys(w) as Objective[]) { t += w[k]; if (o[k] !== null) s += w[k] * o[k]!; } return t ? s / t : 0; };
/** Measures that we have for the idea, as a share of your priorities. What is missing adds nothing and is never replaced. */
export const covered = (o: Report["objectives"], w: Weights) => { const ks = Object.keys(w) as Objective[], t = ks.reduce((s, k) => s + w[k], 0); return t ? ks.reduce((s, k) => s + (o[k] === null ? 0 : w[k]), 0) / t : 0; };

/** True for ideas that no other idea beats on every measure. An idea with a missing measure cannot beat one that has it. */
export function pareto(list: Report["objectives"][], keys: Objective[] = ["market", "competition", "different", "compat", "effort", "certainty"]): boolean[] {
  const beats = (a: Report["objectives"], b: Report["objectives"]) => { let better = false; for (const k of keys) { if (b[k] === null) { if (a[k] !== null) better = true; continue; } if (a[k] === null || a[k]! < b[k]! - 1e-9) return false; if (a[k]! > b[k]! + 1e-9) better = true; } return better; };
  return list.map((b, i) => !list.some((a, j) => j !== i && beats(a, b)));
}

export function alike(a: Spec & { theme: string }, b: Spec & { theme: string }): number {
  const A = new Set([a.main, a.second]), shared = [b.main, b.second].filter((k) => k && A.has(k)).length;
  return 0.4 * (a.main === b.main ? 1 : 0) + 0.2 * (shared / 2) + 0.2 * (a.genre === b.genre ? 1 : 0) + 0.1 * (a.theme === b.theme ? 1 : 0) + 0.1 * (CORE[a.main]?.loop === CORE[b.main]?.loop ? 1 : 0);
}
/** Maximal marginal relevance: the next idea is good and unlike the ones already picked. */
export function mmr<T>(items: T[], value: (x: T) => number, same: (a: T, b: T) => number, n: number, lambda: number, ok: (x: T, picked: T[]) => boolean = () => true): T[] {
  const left = [...items], out: T[] = [];
  while (out.length < n && left.length) {
    let bi = -1, bv = -Infinity;
    left.forEach((x, i) => { if (!ok(x, out)) return; const v = lambda * value(x) - (1 - lambda) * Math.max(0, ...out.map((y) => same(x, y))); if (v > bv) { bv = v; bi = i; } });
    if (bi < 0) break;
    out.push(...left.splice(bi, 1));
  }
  return out;
}

export interface Fix { main?: string; second?: string | null; genre?: string; theme?: string; supports?: string[] }
export interface Result { concepts: Concept[]; notes: string[]; stats: { considered: number; rejected: Record<string, number>; shortlist: number; ms: number }; front: string[]; blocked: Block[] }
/** Why the search started here, written again: for showing an idea in another language. */
export const reasonOf = (ctx: Ctx, c: Concept, p: Profile) => starts(ctx, request({ mode: c.origin.mode, seed: c.origin.seed, country: c.report.market ?? "", feeling: c.origin.feeling ?? null, profile: p }), [])(c.design.main, c.design.second, c.design.genre)?.reason ?? null;
interface Cand extends Spec { theme: string; prior: number; reason: string; v: number }

/** The mode decides where the search starts and what the starting point is worth (0–1). */
function starts(ctx: Ctx, q: Request, notes: string[]): (main: string, second: string | null, genre: string) => { prior: number; reason: string } | null {
  const L = ctx.label;
  if (q.mode === "gap") return (m, s, g) => {
    const o = segments(ctx, { genre: g, main: m, second: s, supports: [], setting: null }).map((x) => x.o).filter((x) => x.items.length === 2 && x.demand !== null && x.competition !== null).sort((a, b) => b.demand! + b.competition! - a.demand! - a.competition!)[0];
    return o ? { prior: Math.max(0, (o.demand! - 30) / 70) * 0.6 + (o.competition! / 100) * 0.4, reason: T`“${o.name}”: demand index ${Math.round(o.demand!)} and room ${Math.round(o.competition!)} of 100 for ${o.n_games} games we know. The evidence is thin (${say(o.confidence)} confidence).` } : null;
  };
  if (q.mode === "transfer") return (m, s, g) => {
    if (!s || CORE[m].genres.includes(g) || !CORE[s].genres.includes(g)) return null;
    const all = ctx.of.get(m) ?? new Set(), here = [...all].filter((x) => x.genre === g).length, home = ctx.opps.get(m) ?? names(m).map((n) => ctx.opps.get(n)).find((x) => x);
    if (all.size < 8 || here >= 5) return null;
    return { prior: 0.3 + 0.7 * ((home?.demand ?? 30) / 100), reason: T`${L(m)} appears in ${all.size} games we know, but in ${here ? T`only ${here}` : T`no`} ${L(g)} game${here > 1 ? "s" : ""}. ${L(s)} belongs to ${L(g)} games and gives it a purpose there.` };
  };
  if (q.mode === "regional" && q.country) {
    const others = [...new Set([...REGIONS.us.countries, ...REGIONS.eu.countries, ...REGIONS.asia.countries])].filter((c) => c !== q.country), traits = Object.keys(CORE).flatMap(names);
    const diffs = compare(ctx.atlas, q.country, others, [...new Set(traits)], "all", COMPARABLE).filter((d) => d.diff < 0 && d.k2 >= 5), clear = diffs.filter((d) => d.clear);
    const of = new Map((clear.length ? clear : diffs).map((d) => [d.trait, d]));
    notes.push(clear.length ? T`${clear.length} mechanics are clearly rarer on the lists of ${COUNTRY[q.country]} than in ${others.length} other App Stores.` : T`No mechanic is clearly rarer in ${COUNTRY[q.country]} than elsewhere. The differences used here may be chance.`, T`Rarer can also mean that players there do not want it. Culture, language and prices are not in our data.`);
    return (m) => { const d = names(m).map((n) => of.get(n)).find((x) => x); return d ? { prior: Math.min(1, 0.4 + -d.diff * 6 + (d.clear ? 0.3 : 0)), reason: T`${L(m)} holds ${(d.share * 100).toFixed(1)}% of the known places in ${COUNTRY[q.country]} and ${(d.share2 * 100).toFixed(1)}% on average elsewhere${d.clear ? "" : T` (may be chance)`}.` } : null; };
  }
  if (q.mode === "reverse" && q.feeling) { const f = q.feeling as Experience; return (m, s) => { const i = CORE[m].exp.indexOf(f), j = s ? CORE[s].exp.indexOf(f) : -1; return i < 0 ? null : { prior: 0.5 + (i === 0 ? 0.35 : 0) + (j >= 0 ? 0.15 : 0), reason: T`You asked for ${lower(EXPERIENCES[f])}. ${L(m)} is built around it${j >= 0 && s ? T`, and ${L(s)} adds to it` : ""} (design rule, not measured).` }; }; }
  if (q.mode === "surprise") return (m, s) => { if (!s) return null; const p = pairOf(ctx, m, s); return p.level === "observed" ? null : { prior: p.n === 0 ? 1 : 0.6, reason: `${p.n ? T`Only ${p.n} of the games we know join${p.n === 1 ? "s" : ""} ${L(m)} and ${L(s)}.` : T`No game we know joins ${L(m)} and ${L(s)}.`} ${T`The reason to try it is a design argument, not market evidence.`}` }; };
  if (q.mode === "constraints") return (m, s) => { const e = effortOf(m, s, [], q.profile), mid = e.parts.reduce((a, x) => a + x.days, 0); return { prior: clamp(1 - mid / 10), reason: T`A first playable version takes about ${e.days[0]} to ${e.days[1]} working days by our effort rules, and stays inside your limits.` }; };
  return (m, s) => { if (!s) return null; const f = flows(m, s); return { prior: f.length ? 0.6 + 0.1 * Math.min(4, f.length) : 0, reason: pairOf(ctx, m, s).why[0] ?? "" }; };
}

export function generate(ctx: Ctx, q: Request, o: { n?: number; fix?: Fix; texts?: Texts; parent?: string } = {}): Result {
  const t0 = performance.now(), r = rng(q.seed), notes: string[] = [], rejected: Record<string, number> = {}, no = (k: string) => { rejected[k] = (rejected[k] ?? 0) + 1; }, c = q.constraints, fix = o.fix ?? {}, n = Math.min(10, o.n ?? 10);
  const start = starts(ctx, q, notes), keys = Object.keys(CORE), jitter = new Map(keys.map((k) => [k, r()])), wanted = q.mechanics.filter((k) => CORE[k]);
  const cands: Cand[] = []; let considered = 0;
  const mains = fix.main ? [fix.main] : keys.filter((k) => { if (q.avoid.includes(k)) { no(T`you avoid this mechanic`); return false; } if (breaks([k], c).length) { no(T`breaks a limit you set`); return false; } return true; });
  for (const m of mains) {
    const beam: Cand[] = [], seconds = fix.second !== undefined ? [fix.second].filter((k) => k !== m) : keys.filter((k) => k !== m && !q.avoid.includes(k));
    for (const s of seconds) {
      considered++;
      if (wanted.length && !wanted.every((k) => k === m || k === s) && !(wanted.length > 2 && wanted.includes(m) && s && wanted.includes(s))) continue;
      if (s && !(fix.main && fix.second)) {
        if (breaks([s], c).length) { no(T`breaks a limit you set`); continue; }
        if (pairOf(ctx, m, s).level === "clash") { no(T`the mechanics work against each other`); continue; }
        if (!flows(m, s).length) { no(T`nothing connects the two mechanics`); continue; }
      }
      if (midDays(effortOf(m, s, fix.supports ?? [], q.profile), q.profile) > c.maxDays) { no(T`needs more than ${c.maxDays} days`); continue; }
      const genres = (fix.genre ? [fix.genre] : [...new Set([...CORE[m].genres, ...(s ? CORE[s].genres : [])])]).filter((g) => fix.genre || (q.genres.length ? q.genres.includes(g) : !q.profile.avoidedGenres.includes(g)));
      const f = s ? fit(pairOf(ctx, m, s), m, s) : 0.3;
      if (q.risk === "conservative" && s && pairOf(ctx, m, s).n === 0 && q.mode !== "surprise" && q.mode !== "transfer") { no(T`never seen together (you chose conservative)`); continue; }
      for (const g of genres) {
        const st = start(m, s, g); if (!st) continue;
        const bold = q.risk === "experimental" && s ? (pairOf(ctx, m, s).n === 0 ? 0.15 : 0) : 0;
        beam.push({ genre: g, main: m, second: s, supports: [], setting: null, theme: "", prior: st.prior, reason: st.reason, v: st.prior * 0.55 + f * 0.35 + bold + 0.1 * (r() * 0.5 + jitter.get(m)! * 0.5) });
      }
    }
    beam.sort((a, b) => b.v - a.v); cands.push(...beam.slice(0, 6));
  }
  cands.sort((a, b) => b.v - a.v);
  const short = cands.slice(0, 80), pool = THEMES.map((t) => ({ t, x: r() })).sort((a, b) => a.x - b.x).map((x) => x.t);
  const reports = new Map<Cand, Report>();
  for (const [i, x] of short.entries()) {
    const mood = moodOf(x.main), fits = pool.filter((t) => t.mood.includes(mood)), th = fix.theme ?? q.theme ?? fits[i % fits.length].key;
    x.theme = th; x.setting = THEMES.find((t) => t.key === th)?.setting ?? null; x.supports = fix.supports ?? supportsFor(x.main, x.second, q);
    const rep = makeReport(ctx, x, q.profile, q.country || null, o.texts?.get(specKey(x))); reports.set(x, rep);
    x.v = 0.5 * order(rep.objectives, q.weights) + 0.4 * x.prior + 0.1 * r();
  }
  const floor = q.profile.originality, fresh = short.filter((x) => { const R = reports.get(x)!; if (floor === 2 && (R.originality.duplicate || R.originality.nearest >= 0.85)) { no(T`too close to a game we know`); return false; } if (floor === 1 && R.originality.duplicate) { no(T`same mechanics, genre and theme as a game we know`); return false; } return true; });
  // nothing leaves this function without passing every limit once more, with everything that was added on the way
  const safe = fresh.filter((x) => { if (verify(x, q).length) { no(T`breaks a limit you set`); return false; } return true; });
  const lambda = { conservative: 0.8, balanced: 0.65, experimental: 0.5 }[q.risk], free = !fix.main && !wanted.length;
  const picked = mmr(safe, (x) => x.v, alike, n, lambda, (x, got) => !got.some((y) => y.main === x.main && y.second === x.second || y.main === x.second && y.second === x.main) && (!free || got.filter((y) => y.main === x.main || y.second === x.main).length < 2 && got.filter((y) => y.second === x.second || y.main === x.second).length < 2) && (fix.theme || q.theme ? true : got.filter((y) => y.theme === x.theme).length < (n > THEMES.length ? 2 : 1)));
  if (picked.length < n) notes.push(picked.length ? T`Only ${picked.length} idea${picked.length === 1 ? "" : "s"} hold up under your limits. We do not fill the list with weak ones.` : T`No idea holds up under these limits. Loosen one of them, if you want to.`);
  const blocked: Block[] = picked.length || fix.main ? [] : why(q, (constraints) => generate(ctx, { ...q, constraints }, { ...o, n: 1 }).concepts);
  const front = pareto(picked.map((x) => reports.get(x)!.objectives));
  const concepts = picked.map((x): Concept => { const design = write(ctx, x, { profile: q.profile, constraints: c, feeling: q.feeling, seed: q.seed, mode: q.mode }); return { schema: SCHEMA_VERSION, key: `${q.seed}-${specKey(x)}-${x.theme}`, design, report: reports.get(x)!, origin: { mode: q.mode, seed: q.seed, engine: ENGINE_VERSION, rules: RULES_VERSION, dataDay: ctx.day, reason: x.reason, parent: o.parent, limits: c, lang: getLang(), feeling: q.feeling }, locked: [] }; });
  return { concepts, notes, stats: { considered, rejected, shortlist: short.length, ms: performance.now() - t0 }, front: concepts.filter((_, i) => front[i]).map((x) => x.key), blocked };
}
const STEPS = [2, 3, 5, 7, 10, 14, 21, 30];
let probing = false;
/** Finds the single limit whose loosening would allow a result, and by how much. Nothing is loosened here: the user decides. */
function why(q: Request, make: (c: Constraints) => Concept[]): Block[] {
  if (probing) return [];
  probing = true;
  try {
    const c = q.constraints, out: Block[] = [], more = STEPS.filter((d) => d > c.maxDays), name = (d: number) => T`Your limit is ${c.maxDays} ${c.maxDays === 1 ? T`day` : T`days`}. The smallest result we can make needs up to ${d}.`;
    for (const d of more) if (make({ ...c, maxDays: d }).length) { out.push({ limit: "days", text: name(d), need: { maxDays: d } }); break; }
    const tries: [Limit, boolean, Partial<Constraints>, string][] = [["server", c.noBackend, { noBackend: false, offline: false }, T`It would need a server, and you ruled servers out.`], ["players", c.noMultiplayer, { noMultiplayer: false, offline: false }, T`It would need several players, and you ruled that out.`], ["onefinger", c.oneFinger, { oneFinger: false }, T`It cannot be played with one finger.`], ["twod", c.twoD, { twoD: false }, T`It would need 3D.`], ["art", c.maxArt < 3, { maxArt: Math.min(3, c.maxArt + 1) as 2 | 3 }, T`It would need more art than you allow.`]];
    for (const [limit, on, need, text] of tries) if (on && make({ ...c, ...need }).length) out.push({ limit, text, need });
    if (!out.length) out.push(make({ ...FREE, maxDays: 30 }).length ? { limit: "several", text: T`Several of your limits stand in the way at the same time. Loosening one is not enough.` } : { limit: "none", text: T`We know no way to do this, even without your limits.` });
    return out;
  } finally { probing = false; }
}

/** Which idea leads on which single measure. Never one overall winner. */
export function leaders(cs: Concept[]): { k: Objective; label: string; key: string; note: string }[] {
  const top = (k: Objective, label: string, note: string) => { const v = cs.filter((c) => c.report.objectives[k] !== null).sort((a, b) => b.report.objectives[k]! - a.report.objectives[k]!)[0]; return v ? [{ k, label, key: v.key, note }] : []; };
  return [...top("market", T`Best market evidence`, T`Highest demand index of comparable games`), ...top("effort", T`Least work`, T`Fewest days, art and content`), ...top("different", T`Most different`, T`Farthest from any game we know`), ...top("compat", T`Best fitting mechanics`, T`By design rules and observed games`), ...top("personal", T`Closest to your taste`, T`By your profile`)];
}
/** Ideas worth a prototype first. Every gate must hold; when fewer than wanted pass, the list stays short. */
export function candidates(cs: Concept[]): { concept: Concept; checks: { ok: boolean; text: string }[]; pass: boolean }[] {
  return cs.map((concept) => {
    const r = concept.report, o = r.objectives, checks = [
      { ok: (o.compat ?? 0) >= 0.5, text: T`The mechanics fit together by design rules or by observed games` }, { ok: r.effort.scope <= 7, text: T`A first playable version fits into about a week` }, { ok: !r.originality.duplicate && (o.different ?? 0) >= 0.2, text: T`No game we know has the same mechanics, genre and theme, or nearly so` },
      { ok: (o.market ?? 0) >= 0.5, text: T`Comparable games reach at least a typical place on our demand index` }, { ok: r.answered[0] >= 3, text: T`At least three questions about the market can be answered` }];
    return { concept, checks, pass: checks.every((c) => c.ok) };
  }).sort((a, b) => Number(b.pass) - Number(a.pass) || b.checks.filter((c) => c.ok).length - a.checks.filter((c) => c.ok).length || order(b.concept.report.objectives, DEFAULT_WEIGHTS) - order(a.concept.report.objectives, DEFAULT_WEIGHTS));
}

// ---- changing an idea ------------------------------------------------------------------------------------------------
export const specOf = (d: Design): Spec => ({ genre: d.genre, main: d.main, second: d.second, supports: d.supports, setting: d.setting });
export type Action = "alternatives" | "more" | "less" | "keep" | "theme" | "simplify" | "cheaper" | "depth" | "onefinger" | "rewrite";
export const ACTIONS: Record<Action, { label: string; text: string }> = lazy({
  alternatives: { label: "Alternatives", text: "Same main mechanic, other partners" }, more: { label: "More like this", text: "Same feeling and genre" }, less: { label: "Less like this", text: "Leaves these mechanics out" }, keep: { label: "Keep this mechanic", text: "Main mechanic stays, all else changes" },
  theme: { label: "Change the theme", text: "Same rules, other world" }, simplify: { label: "Simplify", text: "Fewer systems" }, cheaper: { label: "Cheaper to make", text: "Less art and fewer days" }, depth: { label: "More strategy", text: "A partner that asks for decisions" }, onefinger: { label: "One finger", text: "Playable with one thumb" }, rewrite: { label: "Write again", text: "New wording; locked fields stay" },
});
/** Fields the user locked keep their old value. A lock on a mechanic, genre or theme also binds the search. */
export function lockInto(next: Design, old: Design, locked: Field[]): Design { const d = { ...next } as Record<string, unknown>; for (const k of locked) d[k] = old[k]; return d as unknown as Design; }

export interface Changed extends Result { instead: Action | null }
const LABELLED: [Field, string][] = lazy([["main", "main mechanic"], ["second", "second mechanic"], ["supports", "things that surround it"], ["genre", "genre"], ["theme", "theme"]]);
/** One change of an idea, inside the limits of `q`. When a limit forbids it, nothing is made: the result says which limit, what it would take,
 *  and another change that does fit. The original is never touched. */
export function change(ctx: Ctx, base: Concept, act: Action, q: Request): Changed {
  const r = attempt(ctx, base, act, q); if (r.concepts.length || r.blocked.length) return { ...r, instead: null };
  const locks = LABELLED.filter(([k]) => base.locked.includes(k)).map(([, l]) => l), blocked = why(q, (constraints) => attempt(ctx, base, act, { ...q, constraints }).concepts);
  if (blocked[0]?.limit === "none") blocked.splice(0, 1, ...(locks.length ? [{ limit: "lock" as const, text: T`Nothing else is possible while these are locked: ${locks.join(", ")}.` }] : [{ limit: "none" as const, text: act === "cheaper" || act === "simplify" ? T`This is already the smallest version we can make.` : T`We found no other version of this idea.` }]));
  const instead = (["simplify", "cheaper", "alternatives", "more"] as Action[]).find((a) => a !== act && attempt(ctx, base, a, q).concepts.length) ?? null;
  return { ...r, blocked, instead };
}
function attempt(ctx: Ctx, base: Concept, act: Action, q: Request): Result {
  const d = base.design, L = base.locked, seed = (q.seed * 31 + Object.keys(ACTIONS).indexOf(act) * 7 + 1) >>> 0, lock: Fix = { ...(L.includes("main") ? { main: d.main } : {}), ...(L.includes("second") ? { second: d.second } : {}), ...(L.includes("genre") ? { genre: d.genre } : {}), ...(L.includes("theme") ? { theme: d.theme } : {}), ...(L.includes("supports") ? { supports: d.supports } : {}) };
  const same: Fix = { main: d.main, second: d.second, genre: d.genre, theme: d.theme, supports: d.supports }, c = q.constraints, M = CORE[d.main], key = (x: Design) => `${specKey(specOf(x))}|${x.supports.join()}|${x.theme}`;
  /** `r.constraints` may only be stricter than the limits of the user */
  const run = (r: Partial<Request>, fix: Fix, n: number) => generate(ctx, { ...q, mode: fix.second === null || fix.second === undefined ? "fusion" : "constraints", mechanics: [], genres: [], theme: null, seed, ...r, constraints: tighten(c, r.constraints ?? {}) }, { fix: { ...fix, ...lock }, n, parent: base.key });
  const none: Result = { concepts: [], notes: [], stats: { considered: 0, rejected: {}, shortlist: 0, ms: 0 }, front: [], blocked: [] }, rnd = rng(seed), feel = M?.exp[0] ?? null, cost = midDays(effortOf(d.main, d.second, d.supports, q.profile), q.profile);
  const finish = (res: Result, ok: (x: Concept) => boolean = () => true): Result => {
    const seen = new Set(act === "rewrite" ? [] : [key(d)]);
    const concepts = res.concepts.map((x): Concept => { const design = lockInto(x.design, d, L); return { ...x, design, locked: L, origin: { ...x.origin, limits: c }, report: L.length ? makeReport(ctx, specOf(design), q.profile, q.country || null) : x.report }; })
      .filter((x) => { const k = key(x.design); if (seen.has(k) || !ok(x) || verify(specOf(x.design), q).length || x.design.main === x.design.second) return false; seen.add(k); return true; });
    return { ...res, concepts, front: res.front.filter((k) => concepts.some((x) => x.key === k)), notes: concepts.length ? res.notes : [], blocked: [] };
  };
  const alone = { mode: "constraints" as const };
  if (act === "alternatives") return finish(run({}, { main: d.main, theme: d.theme }, 4));
  if (act === "more") return finish(run({ mode: feel ? "reverse" : "fusion", feeling: feel, genres: [d.genre] }, {}, 4));
  if (act === "less") {
    const out = [d.main, ...(d.second ? [d.second] : [])], held = LABELLED.filter(([k]) => (k === "main" || k === "second") && L.includes(k)).map(([, l]) => l);
    if (held.length) return { ...none, blocked: [{ limit: "lock", text: T`You locked the ${held.join(getLang() === "tr" ? ", " : " and the ")}, so it cannot be left out. Unlock it first.` }] };
    return finish(run({ avoid: [...q.avoid, ...out] }, {}, 4));
  }
  if (act === "keep") return finish(run({ risk: "experimental" }, { main: d.main }, 4));
  if (act === "theme") { if (L.includes("theme")) return { ...none, blocked: [{ limit: "lock", text: T`You locked the theme. Unlock it first.` }] }; const ts = THEMES.filter((t) => t.key !== d.theme); return finish(run(alone, { ...same, theme: ts[Math.floor(rnd() * ts.length)].key }, 1)); }
  if (act === "simplify") {
    // one step at a time: fewer things around it, then the main mechanic alone
    const steps: Fix[] = [...d.supports.map((_, i) => ({ ...same, supports: d.supports.slice(0, d.supports.length - 1 - i) })), ...(d.second ? [{ ...same, second: null, supports: [] }] : [])];
    for (const f of steps) { const r = finish(run(alone, f, 1), (x) => midDays(x.report.effort, q.profile) < cost); if (r.concepts.length) return r; }
    return none;
  }
  if (act === "cheaper") { const r = finish(run({ ...alone, constraints: { ...c, maxArt: Math.min(c.maxArt, M?.art ?? 1) as 1 | 2 | 3 }, weights: { ...DEFAULT_WEIGHTS, effort: 3 } }, { main: d.main, theme: d.theme }, 4), (x) => midDays(x.report.effort, q.profile) < cost); return { ...r, concepts: r.concepts.slice(0, 1) }; }
  if (act === "depth") return finish(run({ mode: "reverse", feeling: "strategy" }, { theme: d.theme, main: M?.exp.includes("strategy") ? d.main : undefined }, 1));
  if (act === "onefinger") return finish(run({ constraints: { ...c, oneFinger: true } }, { main: M && !breaks([d.main], { ...FREE, oneFinger: true }).length ? d.main : undefined, theme: d.theme }, 1));
  return finish(run(alone, same, 1));
}

/** An idea put together by the user. Uses the same writing and checks as a generated one. */
export function compose(ctx: Ctx, s: Omit<Spec, "setting"> & { theme: string; setting?: string | null }, q: Request, reason = T`Put together by you.`): Concept {
  const spec = { ...s, setting: s.setting ?? THEMES.find((t) => t.key === s.theme)?.setting ?? null };
  const design = write(ctx, spec, { profile: q.profile, constraints: q.constraints, feeling: q.feeling, seed: q.seed, mode: "own" });
  return { schema: SCHEMA_VERSION, key: `${q.seed}-${specKey(spec)}-${spec.theme}`, design, report: makeReport(ctx, spec, q.profile, q.country || null), origin: { mode: "own", seed: q.seed, engine: ENGINE_VERSION, rules: RULES_VERSION, dataDay: ctx.day, reason, limits: q.constraints, lang: getLang(), feeling: q.feeling }, locked: [] };
}
export const supportKeys = Object.keys(SUPPORT);
export type { Mode };
