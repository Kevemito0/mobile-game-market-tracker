/** From limits and wishes to a varied set of concepts: a beam search over genre × mechanic × second mechanic × theme × structure,
 *  then several separate measures, a Pareto check, and MMR so that ten ideas are not one idea ten times. */
import { COMPARABLE, compare, REGIONS } from "../lib/atlas";
import { CORE, RULES_VERSION, SUPPORT, THEMES, EXPERIENCES, type Experience } from "./design";
import { breaks, COUNTRY, effortOf, evidence, fit, flows, names, originality, pairOf, rng, segments, SLOW, write, type Ctx, type Spec } from "./engine";
import { DEFAULT_PROFILE, DEFAULT_WEIGHTS, ENGINE_VERSION, SCHEMA_VERSION, type Concept, type Constraints, type Design, type Field, type Mode, type Objective, type Profile, type Report, type Request, type Weights } from "./types";

export type Texts = Map<string, Map<number, number>>;
export const specKey = (s: Pick<Spec, "genre" | "main" | "second" | "setting">) => [s.genre, s.main, s.second ?? "", s.setting ?? ""].join("|");
const clamp = (x: number) => Math.max(0, Math.min(1, x));

export const FREE: Constraints = { offline: false, noMultiplayer: false, noBackend: false, oneFinger: false, twoD: false, maxDays: 14, maxArt: 3, platforms: ["Android", "iOS"] };
export const constraintsOf = (p: Profile): Constraints => ({ offline: false, noMultiplayer: p.multiplayer === "no", noBackend: p.backend === "none", oneFinger: false, twoD: false, maxDays: p.prototypeDays, maxArt: p.art === 1 && !p.licensedAssets ? 1 : p.art === 1 ? 2 : 3, platforms: p.platforms });
export const SMALL: Partial<Constraints> = { offline: true, noMultiplayer: true, noBackend: true, oneFinger: true, twoD: true, maxDays: 7, maxArt: 1 };
export const request = (r: Partial<Request> = {}): Request => { const profile = r.profile ?? DEFAULT_PROFILE; return { mode: "fusion", seed: 1, constraints: constraintsOf(profile), genres: [], mechanics: [], avoid: [], country: "", feeling: null, theme: null, risk: profile.risk, weights: DEFAULT_WEIGHTS, ...r, profile }; };

/** Limits that cannot all hold at once, in plain words. */
export function conflicts(q: Request): string[] {
  const out: string[] = [], c = q.constraints, both = q.genres.filter((g) => q.profile.avoidedGenres.includes(g));
  for (const k of q.mechanics) { if (!CORE[k]) out.push(`“${k.replaceAll("_", " ")}” supports a game but cannot be its centre. Pick a main mechanic.`); else { const b = breaks([k], c); if (b.length) out.push(`${b.join("; ")}. That breaks a limit you set.`); const e = effortOf(k, null, [], q.profile), mid = e.parts.reduce((s, p) => s + p.days, 0) * SLOW[q.profile.experience]; if (mid > c.maxDays) out.push(`${k.replaceAll("_", " ")} alone needs about ${Math.ceil(mid)} days. You allow ${c.maxDays}.`); } }
  if (q.mechanics.some((k) => q.avoid.includes(k))) out.push("A mechanic is both wanted and avoided.");
  if (both.length) out.push("A genre is chosen here but avoided in your profile. The choice here counts.");
  if (q.mode === "regional" && !q.country) out.push("A regional idea needs a target country.");
  if (q.mode === "reverse" && !q.feeling) out.push("Pick the feeling to start from.");
  if (c.offline && q.profile.multiplayer === "yes") out.push("Your profile prefers multiplayer, but this idea must work offline. Offline counts.");
  for (const g of q.genres) if (!Object.values(CORE).some((m) => m.genres.includes(g))) out.push(`We have no design rules for ${g.replace("genre_", "").replaceAll("_", " ")} games yet.`);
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
  if (p.session !== "any" && m) v.push(p.session === m.session ? 1 : 0);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}

export function makeReport(ctx: Ctx, s: Spec, p: Profile, country: string | null, text?: Map<number, number>): Report {
  const ev = evidence(ctx, s, country), orig = originality(ctx, s, text), effort = effortOf(s.main, s.second, s.supports, p), L = ctx.label;
  const pairs = s.second ? [pairOf(ctx, s.main, s.second)] : [], mid = effort.parts.reduce((a, x) => a + x.days, 0), top = orig.close[0];
  const objectives: Record<Objective, number | null> = { market: ev.demand, competition: ev.room, different: clamp(1 - orig.nearest), compat: s.second ? fit(pairs[0], s.main, s.second) : null, effort: clamp(1 - (mid - 1) / 13 - 0.1 * (effort.art - 1)), certainty: ev.answered[0] / ev.answered[1], personal: personal(p, s) };
  const against = [...ev.facts.filter((f) => f.for === "against").map((f) => f.text), ...pairs.flatMap((x) => x.doubts), ...effort.reasons.map((r) => `Technical risk. ${r}.`),
    ...(top && top.overlap >= 0.7 ? [`${top.name} already covers most of this idea: ${top.shared.map(L).join(", ")}.`] : []), ...(ev.demand === null ? ["Nothing in our data shows that players want this."] : []), ...(effort.content === 3 ? ["It needs a steady stream of hand-made content."] : [])];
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
export interface Result { concepts: Concept[]; notes: string[]; stats: { considered: number; rejected: Record<string, number>; shortlist: number; ms: number }; front: string[] }
interface Cand extends Spec { theme: string; prior: number; reason: string; v: number }

/** The mode decides where the search starts and what the starting point is worth (0–1). */
function starts(ctx: Ctx, q: Request, notes: string[]): (main: string, second: string | null, genre: string) => { prior: number; reason: string } | null {
  const L = ctx.label;
  if (q.mode === "gap") return (m, s, g) => {
    const o = segments(ctx, { genre: g, main: m, second: s, supports: [], setting: null }).map((x) => x.o).filter((x) => x.items.length === 2 && x.demand !== null && x.competition !== null).sort((a, b) => b.demand! + b.competition! - a.demand! - a.competition!)[0];
    return o ? { prior: Math.max(0, (o.demand! - 30) / 70) * 0.6 + (o.competition! / 100) * 0.4, reason: `“${o.name}”: demand index ${Math.round(o.demand!)} and room ${Math.round(o.competition!)} of 100 for ${o.n_games} games we know. The evidence is thin (${o.confidence} confidence).` } : null;
  };
  if (q.mode === "transfer") return (m, s, g) => {
    if (!s || CORE[m].genres.includes(g) || !CORE[s].genres.includes(g)) return null;
    const all = ctx.of.get(m) ?? new Set(), here = [...all].filter((x) => x.genre === g).length, home = ctx.opps.get(m) ?? names(m).map((n) => ctx.opps.get(n)).find((x) => x);
    if (all.size < 8 || here >= 5) return null;
    return { prior: 0.3 + 0.7 * ((home?.demand ?? 30) / 100), reason: `${L(m)} appears in ${all.size} games we know, but in ${here ? `only ${here}` : "no"} ${L(g)} game${here > 1 ? "s" : ""}. ${L(s)} belongs to ${L(g)} games and gives it a purpose there.` };
  };
  if (q.mode === "regional" && q.country) {
    const others = [...new Set([...REGIONS.us.countries, ...REGIONS.eu.countries, ...REGIONS.asia.countries])].filter((c) => c !== q.country), traits = Object.keys(CORE).flatMap(names);
    const diffs = compare(ctx.atlas, q.country, others, [...new Set(traits)], "all", COMPARABLE).filter((d) => d.diff < 0 && d.k2 >= 5), clear = diffs.filter((d) => d.clear);
    const of = new Map((clear.length ? clear : diffs).map((d) => [d.trait, d]));
    notes.push(clear.length ? `${clear.length} mechanics are clearly rarer on the lists of ${COUNTRY[q.country]} than in ${others.length} other App Stores.` : `No mechanic is clearly rarer in ${COUNTRY[q.country]} than elsewhere. The differences used here may be chance.`, "Rarer can also mean that players there do not want it. Culture, language and prices are not in our data.");
    return (m) => { const d = names(m).map((n) => of.get(n)).find((x) => x); return d ? { prior: Math.min(1, 0.4 + -d.diff * 6 + (d.clear ? 0.3 : 0)), reason: `${L(m)} holds ${(d.share * 100).toFixed(1)}% of the known places in ${COUNTRY[q.country]} and ${(d.share2 * 100).toFixed(1)}% on average elsewhere${d.clear ? "" : " (may be chance)"}.` } : null; };
  }
  if (q.mode === "reverse" && q.feeling) { const f = q.feeling as Experience; return (m, s) => { const i = CORE[m].exp.indexOf(f), j = s ? CORE[s].exp.indexOf(f) : -1; return i < 0 ? null : { prior: 0.5 + (i === 0 ? 0.35 : 0) + (j >= 0 ? 0.15 : 0), reason: `You asked for ${EXPERIENCES[f].toLowerCase()}. ${L(m)} is built around it${j >= 0 && s ? `, and ${L(s)} adds to it` : ""} (design rule, not measured).` }; }; }
  if (q.mode === "surprise") return (m, s) => { if (!s) return null; const p = pairOf(ctx, m, s); return p.level === "observed" ? null : { prior: p.n === 0 ? 1 : 0.6, reason: `${p.n ? `Only ${p.n} game${p.n === 1 ? "" : "s"} we know` : "No game we know"} joins ${L(m)} and ${L(s)}. The reason to try it is a design argument, not market evidence.` }; };
  if (q.mode === "constraints") return (m, s) => { const e = effortOf(m, s, [], q.profile), mid = e.parts.reduce((a, x) => a + x.days, 0); return { prior: clamp(1 - mid / 10), reason: `A first playable version takes about ${e.days[0]} to ${e.days[1]} working days by our effort rules, and stays inside your limits.` }; };
  return (m, s) => { if (!s) return null; const f = flows(m, s); return { prior: f.length ? 0.6 + 0.1 * Math.min(4, f.length) : 0, reason: pairOf(ctx, m, s).why[0] ?? "" }; };
}

export function generate(ctx: Ctx, q: Request, o: { n?: number; fix?: Fix; texts?: Texts; parent?: string } = {}): Result {
  const t0 = performance.now(), r = rng(q.seed), notes: string[] = [], rejected: Record<string, number> = {}, no = (k: string) => { rejected[k] = (rejected[k] ?? 0) + 1; }, c = q.constraints, fix = o.fix ?? {}, n = Math.min(10, o.n ?? 10);
  const start = starts(ctx, q, notes), keys = Object.keys(CORE), jitter = new Map(keys.map((k) => [k, r()])), wanted = q.mechanics.filter((k) => CORE[k]);
  const slow = SLOW[q.profile.experience], cands: Cand[] = []; let considered = 0;
  const mains = fix.main ? [fix.main] : keys.filter((k) => { if (q.avoid.includes(k)) { no("you avoid this mechanic"); return false; } if (breaks([k], c).length) { no("breaks a limit you set"); return false; } return true; });
  for (const m of mains) {
    const beam: Cand[] = [], seconds = fix.second !== undefined ? [fix.second] : keys.filter((k) => k !== m && !q.avoid.includes(k));
    for (const s of seconds) {
      considered++;
      if (wanted.length && !wanted.every((k) => k === m || k === s) && !(wanted.length > 2 && wanted.includes(m) && s && wanted.includes(s))) continue;
      if (s && fix.second === undefined) {
        if (breaks([s], c).length) { no("breaks a limit you set"); continue; }
        if (pairOf(ctx, m, s).level === "clash") { no("the mechanics work against each other"); continue; }
        if (!flows(m, s).length) { no("nothing connects the two mechanics"); continue; }
      }
      const e = effortOf(m, s, [], q.profile);
      if (e.parts.reduce((a, x) => a + x.days, 0) * slow > c.maxDays) { no(`needs more than ${c.maxDays} days`); continue; }
      const genres = (fix.genre ? [fix.genre] : [...new Set([...CORE[m].genres, ...(s ? CORE[s].genres : [])])]).filter((g) => fix.genre || (q.genres.length ? q.genres.includes(g) : !q.profile.avoidedGenres.includes(g)));
      const f = s ? fit(pairOf(ctx, m, s), m, s) : 0.3;
      if (q.risk === "conservative" && s && pairOf(ctx, m, s).n === 0 && q.mode !== "surprise" && q.mode !== "transfer") { no("never seen together (you chose conservative)"); continue; }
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
  const floor = q.profile.originality, fresh = short.filter((x) => { const R = reports.get(x)!; if (floor === 2 && (R.originality.duplicate || R.originality.nearest >= 0.85)) { no("too close to a game we know"); return false; } if (floor === 1 && R.originality.duplicate) { no("same mechanics, genre and theme as a game we know"); return false; } return true; });
  const lambda = { conservative: 0.8, balanced: 0.65, experimental: 0.5 }[q.risk], free = !fix.main && !wanted.length;
  const picked = mmr(fresh, (x) => x.v, alike, n, lambda, (x, got) => !got.some((y) => y.main === x.main && y.second === x.second || y.main === x.second && y.second === x.main) && (!free || got.filter((y) => y.main === x.main || y.second === x.main).length < 2 && got.filter((y) => y.second === x.second || y.main === x.second).length < 2) && (fix.theme || q.theme ? true : got.filter((y) => y.theme === x.theme).length < (n > THEMES.length ? 2 : 1)));
  if (picked.length < n) notes.push(picked.length ? `Only ${picked.length} idea${picked.length === 1 ? "" : "s"} hold up under your limits. We do not fill the list with weak ones.` : "No idea holds up under these limits. Loosen one of them.");
  const front = pareto(picked.map((x) => reports.get(x)!.objectives));
  const concepts = picked.map((x): Concept => { const design = write(ctx, x, { profile: q.profile, constraints: c, feeling: q.feeling, seed: q.seed, mode: q.mode }); return { schema: SCHEMA_VERSION, key: `${q.seed}-${specKey(x)}-${x.theme}`, design, report: reports.get(x)!, origin: { mode: q.mode, seed: q.seed, engine: ENGINE_VERSION, rules: RULES_VERSION, dataDay: ctx.day, reason: x.reason, parent: o.parent }, locked: [] }; });
  return { concepts, notes, stats: { considered, rejected, shortlist: short.length, ms: performance.now() - t0 }, front: concepts.filter((_, i) => front[i]).map((x) => x.key) };
}

/** Which idea leads on which single measure. Never one overall winner. */
export function leaders(cs: Concept[]): { label: string; key: string; note: string }[] {
  const top = (k: Objective, label: string, note: string) => { const v = cs.filter((c) => c.report.objectives[k] !== null).sort((a, b) => b.report.objectives[k]! - a.report.objectives[k]!)[0]; return v ? [{ label, key: v.key, note }] : []; };
  return [...top("market", "Best market evidence", "Highest demand index of comparable games"), ...top("effort", "Least work", "Fewest days, art and content"), ...top("different", "Most different", "Farthest from any game we know"), ...top("compat", "Best fitting mechanics", "By design rules and observed games"), ...top("personal", "Closest to your taste", "By your profile")];
}
/** Ideas worth a prototype first. Every gate must hold; when fewer than wanted pass, the list stays short. */
export function candidates(cs: Concept[]): { concept: Concept; checks: { ok: boolean; text: string }[]; pass: boolean }[] {
  return cs.map((concept) => {
    const r = concept.report, o = r.objectives, checks = [
      { ok: (o.compat ?? 0) >= 0.5, text: "The mechanics fit together by design rules or by observed games" }, { ok: r.effort.scope <= 7, text: "A first playable version fits into about a week" }, { ok: !r.originality.duplicate && (o.different ?? 0) >= 0.2, text: "No game we know has the same mechanics, genre and theme, or nearly so" },
      { ok: (o.market ?? 0) >= 0.5, text: "Comparable games reach at least a typical place on our demand index" }, { ok: r.answered[0] >= 3, text: "At least three questions about the market can be answered" }];
    return { concept, checks, pass: checks.every((c) => c.ok) };
  }).sort((a, b) => Number(b.pass) - Number(a.pass) || b.checks.filter((c) => c.ok).length - a.checks.filter((c) => c.ok).length || order(b.concept.report.objectives, DEFAULT_WEIGHTS) - order(a.concept.report.objectives, DEFAULT_WEIGHTS));
}

// ---- changing an idea ------------------------------------------------------------------------------------------------
export const specOf = (d: Design): Spec => ({ genre: d.genre, main: d.main, second: d.second, supports: d.supports, setting: d.setting });
export type Action = "alternatives" | "more" | "less" | "keep" | "theme" | "simplify" | "cheaper" | "depth" | "onefinger" | "rewrite";
export const ACTIONS: Record<Action, { label: string; text: string }> = {
  alternatives: { label: "Alternatives", text: "Same main mechanic, other partners" }, more: { label: "More like this", text: "Same feeling and genre" }, less: { label: "Less like this", text: "Leaves these mechanics out" }, keep: { label: "Keep this mechanic", text: "Main mechanic stays, all else changes" },
  theme: { label: "Change the theme", text: "Same rules, other world" }, simplify: { label: "Simplify", text: "Fewer systems" }, cheaper: { label: "Cheaper to make", text: "Less art and fewer days" }, depth: { label: "More strategy", text: "A partner that asks for decisions" }, onefinger: { label: "One finger", text: "Playable with one thumb" }, rewrite: { label: "Write again", text: "New wording; locked fields stay" },
};
/** Fields the user locked keep their old value. A lock on a mechanic, genre or theme also binds the search. */
export function lockInto(next: Design, old: Design, locked: Field[]): Design { const d = { ...next } as Record<string, unknown>; for (const k of locked) d[k] = old[k]; return d as unknown as Design; }

export function change(ctx: Ctx, base: Concept, act: Action, q: Request): Result {
  const d = base.design, L = base.locked, seed = (q.seed * 31 + Object.keys(ACTIONS).indexOf(act) * 7 + 1) >>> 0, lock: Fix = { ...(L.includes("main") ? { main: d.main } : {}), ...(L.includes("second") ? { second: d.second } : {}), ...(L.includes("genre") ? { genre: d.genre } : {}), ...(L.includes("theme") ? { theme: d.theme } : {}), ...(L.includes("supports") ? { supports: d.supports } : {}) };
  const same: Fix = { main: d.main, second: d.second, genre: d.genre, theme: d.theme, supports: d.supports }, run = (r: Partial<Request>, fix: Fix, n: number) => generate(ctx, { ...q, mode: "fusion", mechanics: [], genres: [], theme: null, seed, ...r }, { fix: { ...fix, ...lock }, n, parent: base.key });
  const spare = effortOf(d.main, null, [], q.profile).parts.reduce((s, p) => s + p.days, 0), rnd = rng(seed), feel = CORE[d.main]?.exp[0] ?? null, wide = { ...q.constraints, maxDays: Math.max(14, q.constraints.maxDays) };
  let res: Result;
  if (act === "alternatives") res = run({}, { main: d.main, theme: d.theme }, 4);
  else if (act === "more") res = run({ mode: feel ? "reverse" : "fusion", feeling: feel, genres: [d.genre] }, {}, 4);
  else if (act === "less") res = run({ avoid: [...q.avoid, d.main, ...(d.second ? [d.second] : [])] }, {}, 4);
  else if (act === "keep") res = run({ risk: "experimental" }, { main: d.main }, 4);
  else if (act === "theme") { const ts = THEMES.filter((t) => t.key !== d.theme); res = run({ constraints: wide }, { ...same, theme: ts[Math.floor(rnd() * ts.length)].key }, 1); }
  else if (act === "simplify") res = d.supports.length > 1 ? run({ constraints: wide }, { ...same, supports: d.supports.slice(0, 1) }, 1) : run({ mode: "constraints", constraints: { ...q.constraints, maxDays: Math.max(q.constraints.maxDays, spare + 1.5) } }, { main: d.main, genre: d.genre, theme: d.theme, supports: [] }, 1);
  else if (act === "cheaper") res = run({ mode: "constraints", constraints: { ...q.constraints, maxArt: Math.max(1, CORE[d.main]?.art ?? 1) as 1 | 2 | 3 }, weights: { ...DEFAULT_WEIGHTS, effort: 3 } }, { main: d.main, genre: undefined, theme: d.theme }, 1);
  else if (act === "depth") res = run({ mode: "reverse", feeling: "strategy", constraints: wide }, { theme: d.theme, main: CORE[d.main]?.exp.includes("strategy") ? d.main : undefined }, 1);
  else if (act === "onefinger") res = run({ constraints: { ...q.constraints, oneFinger: true } }, { main: d.main && !breaks([d.main], { ...FREE, oneFinger: true }).length ? d.main : undefined, theme: d.theme }, 1);
  else res = run({ constraints: wide }, same, 1);
  return { ...res, concepts: res.concepts.map((c) => { const design = lockInto(c.design, d, L); return { ...c, design, locked: L, report: L.length ? makeReport(ctx, specOf(design), q.profile, q.country || null) : c.report }; }) };
}

/** An idea put together by the user. Uses the same writing and checks as a generated one. */
export function compose(ctx: Ctx, s: Omit<Spec, "setting"> & { theme: string; setting?: string | null }, q: Request, reason = "Put together by you."): Concept {
  const spec = { ...s, setting: s.setting ?? THEMES.find((t) => t.key === s.theme)?.setting ?? null };
  const design = write(ctx, spec, { profile: q.profile, constraints: q.constraints, feeling: q.feeling, seed: q.seed, mode: "own" });
  return { schema: SCHEMA_VERSION, key: `${q.seed}-${specKey(spec)}-${spec.theme}`, design, report: makeReport(ctx, spec, q.profile, q.country || null), origin: { mode: "own", seed: q.seed, engine: ENGINE_VERSION, rules: RULES_VERSION, dataDay: ctx.day, reason }, locked: [] };
}
export const supportKeys = Object.keys(SUPPORT);
export type { Mode };
