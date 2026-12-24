/** Prototype plans for Unity and Godot, and the reading of test results. Days are estimates from effort rules, never promises. */
import { lazy, lower, say, T } from "../lib/lang";
import { INPUT_LABEL, cap, CORE, SUPPORT } from "./design";
import { shareRange } from "../lib/atlas";
import type { Concept } from "./types";

export type Engine = "Unity" | "Godot";
export type Scope = 1 | 3 | 7 | 14;
export const SCOPES: Record<Scope, { label: string; aim: string }> = lazy({
  1: { label: "One-day interaction test", aim: "Does the main interaction feel good, with grey boxes and no goal?" }, 3: { label: "Three-day prototype", aim: "Is one round fun enough to play again?" },
  7: { label: "Seven-day first version", aim: "Do the two mechanics together keep people playing?" }, 14: { label: "Fourteen-day vertical slice", aim: "Is one finished piece convincing enough to continue?" },
});
export interface Task { text: string; days: number }
export interface Plan { engine: Engine; scope: Scope; hypothesis: string; must: Task[]; should: Task[]; could: Task[]; excluded: string[]; scenes: string[]; scripts: { name: string; does: string }[]; assets: string[]; input: string; ui: string[]; level: string; deps: string[]; risks: string[]; milestones: { day: number; text: string }[]; objectives: string[]; days: [number, number]; warning: string | null }

const pascal = (s: string) => s.replace(/[^A-Za-z0-9 ]/g, " ").split(/[\s_]+/).filter(Boolean).slice(0, 3).map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join("");
const snake = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, " ").trim().split(/\s+/).slice(0, 3).join("_");
export function plan(c: Concept, engine: Engine, scope: Scope, L: (k: string) => string, slow = 1): Plan {
  const d = c.design, M = CORE[d.main] ?? CORE.merge, S = d.second ? CORE[d.second] : null, file = (s: string) => (engine === "Unity" ? `${pascal(s)}.cs` : `${snake(s)}.gd`), act = d.loops.moment.find((n) => n.key === "action")!.text, dec = d.loops.moment.find((n) => n.key === "decision")!.text;
  const core = Math.max(0.5, M.days * 0.6), rest = M.days - core, must: Task[] = [], should: Task[] = [], could: Task[] = [], excluded = [T`Shop, ads and purchases`, T`Accounts, servers and saving online`, T`Story, cut scenes and voice`, T`More than one language`];
  must.push({ text: T`${L(d.main)} with grey boxes: ${lower(act)}`, days: scope === 1 ? Math.min(0.75, core) : core }, { text: T`A response to every touch: movement, sound, small shake`, days: 0.25 });
  if (scope === 1) { should.push({ text: T`Three variants of the same movement to compare`, days: 0.25 }); excluded.push(T`Goal, score and menus`, ...(S ? [L(d.second!)] : []), ...d.supports.map(L)); }
  else {
    must.push({ text: T`Goal and end of a round. ${d.fail}`, days: Math.max(0.5, rest * 0.5) }, { text: T`Restart in one tap`, days: 0.1 });
    const link = { text: S ? T`${L(d.second!)}, smallest version: only what this needs: ${d.interaction}` : T`The decision that carries the game: ${lower(dec)}`, days: S ? S.days * (scope === 3 ? 0.35 : 0.7) : 0.5 };
    must.push(link); should.push({ text: T`First minute without any text: one rule at a time`, days: 0.5 }, { text: T`Numbers in one table, so that balance can change without code`, days: 0.25 });
    const sup = d.supports.map((k) => ({ text: SUPPORT[k]?.text ?? L(k), days: SUPPORT[k]?.days ?? 0.5 }));
    if (scope === 3) { could.push(...sup.slice(0, 1)); excluded.push(...d.supports.slice(1).map(L)); } else { (scope === 7 ? should : must).push(...sup); }
    if (scope >= 7) { should.push({ text: T`Write down what happens in a round: start, end, reason, second round`, days: 0.5 }); could.push({ text: T`Sound and simple music with a licence`, days: 0.5 }); }
    if (scope === 14) { must.push({ text: T`One area in the final look: ${lower(d.art.split(".")[0])}`, days: 2 }, { text: T`Test build on two real phones, one of them old`, days: 0.5 }); should.push({ text: T`Fifteen minutes of play from the parts that exist`, days: 1.5 }); could.push({ text: T`Store pictures and a 20-second clip`, days: 0.5 }); }
    if (scope < 14) excluded.push(T`Final art`);
  }
  if (!c.design.supports.includes("leaderboards")) excluded.push(T`Rankings between players`);
  if (!M.needs && !S?.needs) excluded.push(T`Multiplayer`); else excluded.push(T`Playing over the internet in the first test: use one device or two in the same room`);
  for (const l of [must, should, could]) for (const t of l) t.days = Math.round(t.days * slow * 4) / 4 || 0.25;
  const sum = (l: Task[]) => l.reduce((a, t) => a + t.days, 0), days: [number, number] = [Math.round(sum(must) * 10) / 10, Math.round((sum(must) + sum(should)) * 1.4 * 10) / 10];
  const half = Math.max(1, Math.round(scope / 2)), sys = [...M.systems, ...(scope >= 3 ? S?.systems.slice(0, scope === 3 ? 1 : 3) ?? [] : [])];
  return { engine, scope, hypothesis: scope === 1 ? T`People enjoy this for two minutes without any goal: ${lower(act)}.` : d.weakest, must, should, could, excluded: [...new Set(excluded)],
    scenes: engine === "Unity" ? [T`Boot.unity (settings only)`, T`Game.unity (one scene for the whole test)`, ...(scope >= 7 ? [T`Result panel inside Game.unity`] : [])] : ["main.tscn", T`game.tscn (one scene for the whole test)`, ...(scope >= 7 ? ["result_panel.tscn"] : [])],
    scripts: [{ name: file("Game Loop"), does: T`Start, end and restart of a round` }, { name: file("Touch Input"), does: T`Turns touches into: ${M.input.map((i) => INPUT_LABEL[i]).join(", ")}` }, ...sys.map((s) => ({ name: file(s), does: cap(say(s)) })), ...(scope >= 3 ? [{ name: engine === "Unity" ? "Balance.asset (ScriptableObject)" : "balance.tres (Resource)", does: T`All numbers in one place` }] : []), ...(scope >= 7 ? [{ name: file("Session Log"), does: T`Local notes on each round. Nothing is sent.` }] : [])],
    assets: [T`Boxes and circles in three colours`, T`Four free sounds: touch, good, bad, end`, ...(scope === 14 ? [T`One licensed art set in a single style. Keep the licence file.`] : [])], input: T`${d.input}. ${engine === "Unity" ? T`Input System package, one action map` : T`InputEventScreenTouch and InputEventScreenDrag`}. Touch areas of at least 9 mm.`,
    ui: scope === 1 ? [T`Restart button`] : [T`Goal at the top`, T`Restart button`, T`End of round: what happened and one next choice`], level: scope === 1 ? T`One empty screen.` : T`${scope === 3 ? T`Three` : scope === 7 ? T`Five` : T`Ten`} short situations: first the main rule, then the second, then both under pressure.`,
    deps: [engine === "Unity" ? T`Unity LTS with Android build support` : T`Godot 4 with the Android export template`, T`An Android phone with USB debugging`, ...(M.systems.some((s) => /physics/i.test(s)) ? [T`The physics that comes with the engine`] : [])], risks: [...c.report.effort.reasons, ...(c.report.pairs[0]?.doubts.slice(0, 2) ?? []), T`Falling in love with polish before the first test`],
    milestones: scope === 1 ? [{ day: 1, text: T`Two people have touched it` }] : [{ day: 1, text: T`The main interaction works on a phone. If it does not feel good, stop here and change it.` }, { day: half + (scope === 3 ? 0 : 1), text: T`A full round with a goal and an end` }, { day: scope, text: T`${scope === 14 ? 8 : 5} people have played it while you watched in silence` }],
    objectives: [T`Do they find the main interaction without help?`, ...(scope > 1 ? [T`Do they start a second round without being asked?`, T`Can they say what they were trying to do?`, S ? T`Do they notice this: ${d.interaction}` : T`What do they do when they get bored?`] : [T`Do they keep playing with it after you stop talking?`])], days,
    warning: days[0] > scope ? T`The must-haves alone need about ${days[0]} days by our effort rules, more than the ${scope} you chose. Take a smaller scope or cut something.` : null };
}

// ---- tests with people -------------------------------------------------------------------------------------------------
export interface Results { testers?: number; tutorial?: number; first_interaction?: number; session?: number; replayed?: number; levels_done?: number; failed?: number; returned?: number; enjoyment?: number[]; confusing?: string; frustrating?: string; quotes?: string; build?: Build }
/** Four outcomes that stay four: none of them says anything about the others, and there is no total. */
export interface Build { actual?: number; difficulty?: number; done?: string; removed?: string; issues?: string; developer?: number; players?: "yes" | "partly" | "no"; feasible?: "yes" | "partly" | "no"; market?: "yes" | "partly" | "no" }
/** `rule` = our general estimate at the moment of planning, `planned` = what the developer expected. Later rules never rewrite it. */
export interface TestPlan { hypothesis?: string; method?: string; metric?: keyof typeof METRICS; target?: number; sample?: number; effort?: { rule: number; planned?: number; groups: string[] } }
export const METRICS = lazy({
  tutorial: { label: "Understood the start without help", unit: "people", share: true, better: 1 }, first_interaction: { label: "Seconds to the first interaction", unit: "seconds", share: false, better: -1 }, session: { label: "Minutes played in one go", unit: "minutes", share: false, better: 1 },
  replayed: { label: "Started a second round by themselves", unit: "people", share: true, better: 1 }, levels_done: { label: "Finished the last level", unit: "people", share: true, better: 1 }, failed: { label: "Gave up after a failure", unit: "people", share: true, better: -1 }, returned: { label: "Came back on another day", unit: "people", share: true, better: 1 },
} as const);
export const DECISIONS = lazy({ continue: "Continue", iterate: "Iterate", simplify: "Simplify", pivot: "Pivot", archive: "Archive", cancel: "Cancel" } as const);
export const OUTCOMES = lazy({ players: "Testers enjoyed playing it", feasible: "It could be built as planned", market: "People outside showed interest" } as const);
export const ANSWER = lazy({ yes: "Yes", partly: "Partly", no: "No" } as const);
/** What a prototype was made of, for comparing like with like. */
export const effortGroups = (d: { main: string; second: string | null }, e: { art: number }, engine: string, needs: boolean, days: number) => [`engine:${engine}`, `mech:${d.main}`, needs ? "multi" : "single", e.art > 1 ? "art" : "plain", days <= 3 ? "short" : "long"];
/** Reads only what was typed in. An empty field is unknown, never zero. */
export function readResult(p: TestPlan, r: Results): { state: "none" | "above" | "below" | "open"; text: string } {
  if (!p.metric || p.target === undefined) return { state: "none", text: T`Set a measure and a target first, ideally before the test.` };
  const m = METRICS[p.metric], v = r[p.metric];
  if (v === undefined || v === null || Number.isNaN(v)) return { state: "none", text: T`No result entered yet.` };
  if (!m.share) { const ok = m.better > 0 ? v >= p.target : v <= p.target; return { state: ok ? "above" : "below", text: T`${v} ${m.unit}; the target was ${m.better > 0 ? T`at least` : T`at most`} ${p.target}. One average from ${r.testers ? T`${r.testers} people` : T`an unknown number of people`} is a hint, not proof.` }; }
  if (!r.testers) return { state: "none", text: T`Enter how many people tested.` };
  if (v > r.testers) return { state: "none", text: T`More people than testers. Check the numbers.` };
  const [lo, hi] = shareRange(v, r.testers), t = p.target / 100, pct = (x: number) => `${Math.round(x * 100)}%`, clear = m.better > 0 ? (lo >= t ? "above" : hi < t ? "below" : "open") : hi <= t ? "above" : lo > t ? "below" : "open";
  return { state: clear, text: T`${v} of ${r.testers} people. In a larger group this could be anywhere from ${pct(lo)} to ${pct(hi)}; the target is ${pct(t)}. ${clear === "open" ? T`That is not enough to decide. Watch what people do, or test with more.` : clear === "above" ? T`The target looks reached.` : T`The target looks missed.`}` };
}
const NUM = ["testers", "tutorial", "first_interaction", "session", "replayed", "levels_done", "failed", "returned"] as const;
/** One row per tester (CSV or JSON): only columns we know, only real numbers. Returns what was understood and what was not. */
export function importTesters(text: string): { results: Results; rows: number; ignored: string[] } {
  let rows: Record<string, string>[] = [];
  const t = text.trim();
  if (t.startsWith("[")) { let j: unknown; try { j = JSON.parse(t); } catch { throw new Error(T`This is not valid JSON.`); } rows = (j as Record<string, unknown>[]).filter((x) => x && typeof x === "object").map((x) => Object.fromEntries(Object.entries(x).map(([k, v]) => [k.trim().toLowerCase(), String(v ?? "")]))); }
  else { const lines = t.split(/\r?\n/).filter((l) => l.trim()), sep = (lines[0] ?? "").includes(";") ? ";" : ",", head = (lines[0] ?? "").split(sep).map((h) => h.trim().toLowerCase()); rows = lines.slice(1).map((l) => { const v = l.split(sep); return Object.fromEntries(head.map((h, i) => [h, (v[i] ?? "").trim()])); }); }
  if (!rows.length) throw new Error(T`No rows found. The first line must name the columns.`);
  if (rows.length > 500) throw new Error(T`At most 500 testers in one file.`);
  const have = new Set(rows.flatMap((r) => Object.keys(r))), out: Results = { testers: rows.length }, val = (k: string) => rows.map((r) => r[k]).filter((x): x is string => !!x), yes = (x: string) => /^(1|yes|true|y|evet|e|doğru)$/i.test(x);
  for (const k of NUM.slice(1)) { if (!have.has(k) || !val(k).length) continue; const m = METRICS[k as keyof typeof METRICS]; if (m.share) (out as Record<string, unknown>)[k] = val(k).filter(yes).length; else { const n = val(k).map((x) => Number(x.replace(",", "."))).filter((x) => Number.isFinite(x) && x >= 0); if (n.length) (out as Record<string, unknown>)[k] = Math.round((n.reduce((a, b) => a + b, 0) / n.length) * 10) / 10; } }
  const joy = val("enjoyment").map(Number).filter((x) => x >= 1 && x <= 5); if (joy.length) out.enjoyment = joy;
  for (const k of ["confusing", "frustrating", "quotes"] as const) { const v = val(k); if (v.length) out[k] = v.join("\n").slice(0, 3000); }
  return { results: out, rows: rows.length, ignored: [...have].filter((h) => ![...NUM, "enjoyment", "confusing", "frustrating", "quotes"].includes(h as never)) };
}
