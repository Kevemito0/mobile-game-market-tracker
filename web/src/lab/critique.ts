/** Honest feedback on a concept: hypotheses about fun, weak points, smaller versions, transfers, and design problems in the loop. */
import { CORE, EXPERIENCES, fill, NEVER_CORE, SUPPORT, THEMES, type Experience } from "./design";
import { effortOf, flows, flowText, themeOf, type Ctx } from "./engine";
import { generate, request, specKey, specOf } from "./generate";
import type { Concept, Constraints, Design, Loops, Profile, Request, Targets } from "./types";

export type Belief = "strong" | "open" | "weak";
export const BELIEF: Record<Belief, string> = { strong: "Good reason to expect it", open: "Must be tested", weak: "Weak point" };
/** Fourteen questions about fun. These are design hypotheses, never measured enjoyment. */
export function fun(d: Design): { key: string; belief: Belief; text: string }[] {
  const M = CORE[d.main], S = d.second ? CORE[d.second] : null, f = d.second ? flows(d.main, d.second) : [], both = f.some((x) => x.from === d.main) && f.some((x) => x.from === d.second), run = d.supports.includes("roguelike"), load = (M?.load ?? 2) + (S?.load ?? 0);
  const feel = M?.exp[0] as Experience;
  return [
    { key: "Freedom to act", belief: S && f.length ? "strong" : "open", text: d.decision },
    { key: "Choices that matter", belief: both ? "strong" : f.length ? "open" : "weak", text: both ? "The better choice depends on the other mechanic, so it changes from round to round." : f.length ? "One mechanic feeds the other, but not back. The same choice may always be right." : "Nothing makes one choice depend on another yet." },
    { key: "Instant feedback", belief: "strong", text: d.loops.moment.find((n) => n.key === "feedback")?.text ?? "" }, { key: "Mastery", belief: M?.exp.includes("mastery") || S?.exp.includes("mastery") ? "strong" : "open", text: d.skill },
    { key: "Getting better", belief: d.supports.some((k) => SUPPORT[k]?.kind === "progression") ? "open" : "weak", text: d.progression }, { key: "Easy to find out", belief: load <= 3 ? "strong" : "open", text: load <= 3 ? "One new idea at a time; it can be learned by trying." : "Two thinking tasks at once. Introduce the second one later." },
    { key: "Depth", belief: load >= 4 || both ? "strong" : "weak", text: both ? "Two systems that feed each other leave room for plans." : load >= 4 ? "There is a lot to think about." : "It may be understood completely after ten minutes." }, { key: "Surprises from the rules", belief: both || d.main === "physics_puzzles" || d.main === "skill_combinations" ? "open" : "weak", text: both ? "The circle between the mechanics can lead to situations nobody planned. It can also run out of control." : "Few systems touch each other, so surprises must come from new content." },
    { key: "Replay", belief: run ? "strong" : "open", text: d.replay }, { key: "Clear goal", belief: "strong", text: d.win }, { key: "Learning curve", belief: load >= 5 ? "weak" : "open", text: d.difficulty }, { key: "Challenge and reward", belief: "open", text: `${d.loops.moment.find((n) => n.key === "challenge")?.text}. In return: ${(d.loops.moment.find((n) => n.key === "reward")?.text ?? "").toLowerCase()}.` },
    { key: "Good to touch", belief: M && M.input.some((i) => i === "drag" || i === "swipe" || i === "draw") ? "strong" : "open", text: `${d.input}. ${M?.see ? "Spend the first day only on how this feels." : ""}` }, { key: "Emotion", belief: "open", text: feel ? `Aims at ${EXPERIENCES[feel].toLowerCase()}: ${d.fantasy.charAt(0).toLowerCase()}${d.fantasy.slice(1)}.` : d.fantasy },
  ];
}

export interface Transfer { mechanic: string; from: string; why: string; to: string; adapt: string; benefit: string; difficulty: string; risks: string[]; strength: string; reskin: boolean; others: string[] }
/** What moving the main mechanic into this genre asks for, and other ways to do it. */
export function transfer(ctx: Ctx, c: Concept): Transfer | null {
  const d = c.design, M = CORE[d.main]; if (!M || M.genres.includes(d.genre)) return null;
  const th = themeOf(d.theme), L = ctx.label, have = [...(ctx.of.get(d.main) ?? [])].sort((a, b) => (a.best ?? 9999) - (b.best ?? 9999)), home = have.filter((g) => g.genre && g.genre !== d.genre)[0], native = Object.keys(CORE).filter((k) => k !== d.main && CORE[k].genres.includes(d.genre));
  const f = d.second ? flows(d.main, d.second) : [], near = c.report.originality.close[0], reskin = !f.length || c.report.originality.nearest >= 0.9;
  const others = native.filter((k) => k !== d.second).flatMap((k) => flows(d.main, k).filter((x) => x.from === d.main).slice(0, 1).map((x) => `With ${L(k)}: ${flowText(x, th).toLowerCase()}.`)).slice(0, 3);
  return { mechanic: L(d.main), from: `${M.genres.map(L).join(" and ")} games${home ? `, for example ${home.name}` : ""}`, why: `${fill(M.see, th)}; ${fill(M.again, th)}`, to: L(d.genre), adapt: f[0] ? `${flowText(f[0], th)}. The mechanic must do a job of the ${L(d.genre)} game, not sit beside it.` : "No connection found yet: it would only be a minigame.",
    benefit: `Players of ${L(d.genre)} games get another way to reach a goal they know.`, difficulty: ["", "Low", "Medium", "High"][c.report.effort.risk], risks: [`${L(d.genre)} players may not want ${L(d.main).toLowerCase()} at all.`, fill(M.annoy, th).replace(/^./, (x) => x.toUpperCase()) + "."],
    strength: `${have.length} games we know have this mechanic, ${have.filter((g) => g.genre === d.genre).length} of them in ${L(d.genre)}. Nothing measured says that the transfer works.`, reskin: reskin && !!near, others };
}

export interface LoopIssue { tone: "warn" | "info"; text: string }
const REWARD = /\b(reward|coins?|gift|bonus|loot box|chest|daily|ödül|hediye|sandık|günlük)\b/gi;
/** Simple checks on the loop the user edits. Hints, not a judgement. */
export function loopIssues(l: Loops, t: Targets, supports: string[] = []): LoopIssue[] {
  const by = Object.fromEntries(l.moment.map((n) => [n.key, n.text.trim()])), out: LoopIssue[] = [], warn = (text: string) => out.push({ tone: "warn", text }), short = (s?: string) => !s || s.length < 8;
  if (short(by.action)) warn("The player action is missing. Without it there is no game yet."); if (short(by.feedback)) warn("What does the player see and hear right after the action?"); if (short(by.decision)) warn("There is no decision. The player only follows instructions.");
  if (short(by.challenge)) warn("Nothing stands in the player's way, so nothing can be mastered."); if (short(by.repeat)) warn("The reason to do it again is missing.");
  if (!l.session.some((s) => /goal|aim|objective|finish|reach|hedef|amaç|bitir|ulaş/i.test(s))) warn("The goal of a session is not clear. Say what the player wants to reach.");
  const talk = [by.reward, by.progress, by.repeat, ...l.long].join(" "), n = (talk.match(REWARD) ?? []).length; if (n >= 3 || (REWARD.test(by.repeat ?? "") && short(by.decision))) warn("The loop leans on rewards. Would anybody play it without them?"); REWARD.lastIndex = 0;
  if (l.moment.length && by.reward && by.reward === by.feedback) out.push({ tone: "info", text: "Feedback and reward are the same. A reward the player can use later gives the loop a direction." });
  if (t.interaction > 10) warn(`The first interaction comes after ${t.interaction} seconds. Aim for less than 10.`); if (t.choice > 60) warn("The first real choice comes after more than a minute."); if (t.reward < t.interaction) warn("The first reward comes before the first interaction."); if (t.upgrade < t.reward) out.push({ tone: "info", text: "An upgrade before the first reward may feel unearned." }); if (t.failure < 15) out.push({ tone: "info", text: "A failure within 15 seconds can scare off beginners." });
  if (supports.includes("daily_rewards")) out.push({ tone: "info", text: "A daily gift brings people back, but it does not make the game better. Leave it out of the prototype." });
  return out;
}

export interface Critique { strongest: string; weakest: string; market: string; gameplay: string; production: string; improve: string[]; mvp: { keep: string[]; drop: string[]; test: string }; alternatives: Concept[]; contradictions: string[] }
export function contradictions(d: Pick<Design, "main" | "second" | "supports">, c: Partial<Constraints>, more: string[] = []): string[] {
  const ks = [d.main, d.second, ...d.supports, ...more].filter((k): k is string => !!k), out: string[] = [], n = (k: string) => k.replaceAll("_", " ");
  for (const k of ks) { const need = CORE[k]?.needs ?? SUPPORT[k]?.needs; if (need && c.offline) out.push(`It should work offline, but ${n(k)} needs ${need === "backend" ? "a server" : "other players. That works offline only when they share one phone"}.`); else if (need === "multiplayer" && c.noMultiplayer) out.push(`It should be for one player, but ${n(k)} needs several.`); }
  if (c.oneFinger) for (const k of ks) if (CORE[k]?.input.includes("tilt")) out.push(`One finger was asked for, but ${n(k)} also uses tilting.`);
  if (ks.filter((k) => CORE[k]).length > 2) out.push(`There are ${ks.filter((k) => CORE[k]).length} main mechanics. A small team should prove one or two first.`);
  if (NEVER_CORE.has(d.main)) out.push(`${n(d.main)} supports a game. It is not something to play by itself.`);
  return [...new Set(out)];
}
export function critique(ctx: Ctx, c: Concept, q: { profile: Profile; country: string; constraints: Constraints; seed: number }, more: string[] = []): Critique {
  const d = c.design, r = c.report, L = ctx.label, o = r.objectives, top = r.originality.close[0], pair = r.pairs[0], M = CORE[d.main], f = d.second ? flows(d.main, d.second) : [], th = themeOf(d.theme), two = f.some((x) => x.from === d.main) && f.some((x) => x.from === d.second);
  const strengths: [number, string][] = [[two ? 0.9 : f.length ? 0.5 : 0, f.length ? `The mechanics have a reason to be together: ${flowText(f[0], th).toLowerCase()}.` : ""], [(o.different ?? 0) * 0.9, `No game we know shares more than ${Math.round(r.originality.nearest * 100)}% of its traits.`], [(o.effort ?? 0), `It is small: about ${r.effort.days[0]} to ${r.effort.days[1]} working days to a first playable version.`], [o.market === null ? 0 : o.market * 0.9, `Comparable games do well on the lists we read (demand index ${Math.round((o.market ?? 0) * 100)} of 100). That is about them, not about your idea.`]];
  const weak: [number, string][] = [[!d.second ? 0.55 : !f.length ? 0.95 : pair?.level === "clash" ? 1 : 0.2, !d.second ? "One mechanic alone. What is new about it?" : pair?.level === "clash" ? pair.doubts[0] : `${L(d.main)} and ${L(d.second)} do not need each other yet.`], [r.originality.nearest >= 0.7 ? 0.8 : 0.2, top ? `${top.name} already has most of it.` : ""], [r.effort.scope === 14 ? 0.7 : 0.2, "It is a lot of work before the first test."], [o.market === null ? 0.5 : 0.3, "There is no sign in our data that players want this."], [M?.content === 3 ? 0.6 : 0.1, "It lives from content that must be made by hand."]];
  const improve = [d.second && !f.length ? `Connect the two: let ${L(d.main).toLowerCase()} produce something that ${L(d.second).toLowerCase()} uses up.` : `Show the connection between the mechanics within the first ${d.targets.reward} seconds.`,
    ...(r.originality.nearest >= 0.6 && top ? [`Play ${top.name} for an hour and write down what yours does that it does not.`] : []), `Answer the likely complaint first: ${(M ? fill(M.annoy, th) : d.frustration).toLowerCase()}.`, `Give players something against boredom: ${(M ? fill(M.bore, th) : d.boredom).toLowerCase()}.`, ...(r.effort.scope === 14 ? ["Cut everything that the main mechanic does not need."] : [])];
  const one = effortOf(d.main, null, [], q.profile), base = request({ profile: q.profile, country: q.country, seed: q.seed, constraints: { ...q.constraints, maxDays: Math.max(q.constraints.maxDays, 14) } });
  const alt = (x: Partial<Request>, fix: Parameters<typeof generate>[2]) => generate(ctx, { ...base, ...x }, { ...fix, n: 3 }).concepts.filter((x) => specKey(specOf(x.design)) !== specKey(specOf(d)));
  const alternatives: Concept[] = [], push = (cs: Concept[]) => { const x = cs.find((y) => !alternatives.some((a) => a.design.main === y.design.main && a.design.second === y.design.second)); if (x) alternatives.push(x); };
  if (M) { push(alt({ mode: "constraints" }, { fix: { main: d.main, theme: d.theme } })); push(alt({ mode: "transfer", seed: q.seed + 1 }, { fix: { main: d.main } })); push(alt({ mode: "reverse", feeling: M.exp[0], seed: q.seed + 2 }, { fix: { theme: d.theme } })); if (alternatives.length < 3) push(alt({ mode: "fusion", seed: q.seed + 3 }, { fix: { main: d.main } })); }
  return { strongest: strengths.sort((a, b) => b[0] - a[0])[0][1] || "The theme is clear.", weakest: weak.sort((a, b) => b[0] - a[0])[0][1],
    market: o.market === null ? "Too few comparable games are ranked. Nobody can tell from our data whether players want it." : o.competition !== null && o.competition < 0.4 ? "Comparable games face strong competition from games with large teams." : "Demand for comparable games does not have to carry over to a new game that nobody knows.",
    gameplay: `The idea stands or falls with this guess: ${d.weakest.charAt(0).toLowerCase()}${d.weakest.slice(1)}`, production: r.effort.reasons[0] ? `${r.effort.reasons[0]}.` : r.effort.content === 3 ? "Content: every hour of play has to be made by hand." : "Mostly polish: the main interaction must feel good, and that takes longer than coding it.", improve,
    mvp: { keep: [`${L(d.main)}: ${d.loops.moment[0].text.toLowerCase()}`, "One goal, one screen, instant restart", ...(f.length ? [`A stand-in for ${L(d.second!).toLowerCase()} with a single effect`] : [])], drop: [...d.supports.map(L), "Menus, shop, sound settings and story", ...(d.second && !f.length ? [L(d.second)] : [])], test: `About ${one.days[0]} to ${one.days[1]} days. Ask one thing: do people start a second round without being told?` },
    alternatives, contradictions: contradictions(d, q.constraints, more) };
}
export const themeKeys = THEMES.map((t) => t.key);
