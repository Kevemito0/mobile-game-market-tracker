/** Prototype plans for Unity and Godot, and the reading of test results. Days are estimates from effort rules, never promises. */
import { cap, CORE, SUPPORT } from "./design";
import { shareRange } from "../lib/atlas";
import type { Concept } from "./types";

export type Engine = "Unity" | "Godot";
export type Scope = 1 | 3 | 7 | 14;
export const SCOPES: Record<Scope, { label: string; aim: string }> = {
  1: { label: "One-day interaction test", aim: "Does the main interaction feel good, with grey boxes and no goal?" }, 3: { label: "Three-day prototype", aim: "Is one round fun enough to play again?" },
  7: { label: "Seven-day first version", aim: "Do the two mechanics together keep people playing?" }, 14: { label: "Fourteen-day vertical slice", aim: "Is one finished piece convincing enough to continue?" },
};
export interface Task { text: string; days: number }
export interface Plan { engine: Engine; scope: Scope; hypothesis: string; must: Task[]; should: Task[]; could: Task[]; excluded: string[]; scenes: string[]; scripts: { name: string; does: string }[]; assets: string[]; input: string; ui: string[]; level: string; deps: string[]; risks: string[]; milestones: { day: number; text: string }[]; objectives: string[]; days: [number, number]; warning: string | null }

const pascal = (s: string) => s.replace(/[^A-Za-z0-9 ]/g, " ").split(/[\s_]+/).filter(Boolean).slice(0, 3).map((w) => cap(w.toLowerCase())).join("");
const snake = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, " ").trim().split(/\s+/).slice(0, 3).join("_");
export function plan(c: Concept, engine: Engine, scope: Scope, L: (k: string) => string, slow = 1): Plan {
  const d = c.design, M = CORE[d.main] ?? CORE.merge, S = d.second ? CORE[d.second] : null, file = (s: string) => (engine === "Unity" ? `${pascal(s)}.cs` : `${snake(s)}.gd`), act = d.loops.moment.find((n) => n.key === "action")!.text, dec = d.loops.moment.find((n) => n.key === "decision")!.text;
  const core = Math.max(0.5, M.days * 0.6), rest = M.days - core, must: Task[] = [], should: Task[] = [], could: Task[] = [], excluded = ["Shop, ads and purchases", "Accounts, servers and saving online", "Story, cut scenes and voice", "More than one language"];
  must.push({ text: `${L(d.main)} with grey boxes: ${act.toLowerCase()}`, days: scope === 1 ? Math.min(0.75, core) : core }, { text: "A response to every touch: movement, sound, small shake", days: 0.25 });
  if (scope === 1) { should.push({ text: "Three variants of the same movement to compare", days: 0.25 }); excluded.push("Goal, score and menus", ...(S ? [L(d.second!)] : []), ...d.supports.map(L)); }
  else {
    must.push({ text: `Goal and end of a round. ${d.fail}`, days: Math.max(0.5, rest * 0.5) }, { text: "Restart in one tap", days: 0.1 });
    const link = { text: S ? `${L(d.second!)}, smallest version: only what this needs: ${d.interaction}` : `The decision that carries the game: ${dec.toLowerCase()}`, days: S ? S.days * (scope === 3 ? 0.35 : 0.7) : 0.5 };
    must.push(link); should.push({ text: "First minute without any text: one rule at a time", days: 0.5 }, { text: "Numbers in one table, so that balance can change without code", days: 0.25 });
    const sup = d.supports.map((k) => ({ text: SUPPORT[k]?.text ?? L(k), days: SUPPORT[k]?.days ?? 0.5 }));
    if (scope === 3) { could.push(...sup.slice(0, 1)); excluded.push(...d.supports.slice(1).map(L)); } else { (scope === 7 ? should : must).push(...sup); }
    if (scope >= 7) { should.push({ text: "Write down what happens in a round: start, end, reason, second round", days: 0.5 }); could.push({ text: "Sound and simple music with a licence", days: 0.5 }); }
    if (scope === 14) { must.push({ text: `One area in the final look: ${d.art.split(".")[0].toLowerCase()}`, days: 2 }, { text: "Test build on two real phones, one of them old", days: 0.5 }); should.push({ text: "Fifteen minutes of play from the parts that exist", days: 1.5 }); could.push({ text: "Store pictures and a 20-second clip", days: 0.5 }); }
    if (scope < 14) excluded.push("Final art");
  }
  if (!c.design.supports.includes("leaderboards")) excluded.push("Rankings between players");
  if (!M.needs && !S?.needs) excluded.push("Multiplayer"); else excluded.push("Playing over the internet in the first test: use one device or two in the same room");
  for (const l of [must, should, could]) for (const t of l) t.days = Math.round(t.days * slow * 4) / 4 || 0.25;
  const sum = (l: Task[]) => l.reduce((a, t) => a + t.days, 0), days: [number, number] = [Math.round(sum(must) * 10) / 10, Math.round((sum(must) + sum(should)) * 1.4 * 10) / 10];
  const half = Math.max(1, Math.round(scope / 2)), sys = [...M.systems, ...(scope >= 3 ? S?.systems.slice(0, scope === 3 ? 1 : 3) ?? [] : [])];
  return { engine, scope, hypothesis: scope === 1 ? `People enjoy this for two minutes without any goal: ${act.toLowerCase()}.` : d.weakest, must, should, could, excluded: [...new Set(excluded)],
    scenes: engine === "Unity" ? ["Boot.unity (settings only)", "Game.unity (one scene for the whole test)", ...(scope >= 7 ? ["Result panel inside Game.unity"] : [])] : ["main.tscn", "game.tscn (one scene for the whole test)", ...(scope >= 7 ? ["result_panel.tscn"] : [])],
    scripts: [{ name: file("Game Loop"), does: "Start, end and restart of a round" }, { name: file("Touch Input"), does: `Turns touches into: ${M.input.join(", ")}` }, ...sys.map((s) => ({ name: file(s), does: cap(s) })), ...(scope >= 3 ? [{ name: engine === "Unity" ? "Balance.asset (ScriptableObject)" : "balance.tres (Resource)", does: "All numbers in one place" }] : []), ...(scope >= 7 ? [{ name: file("Session Log"), does: "Local notes on each round. Nothing is sent." }] : [])],
    assets: ["Boxes and circles in three colours", "Four free sounds: touch, good, bad, end", ...(scope === 14 ? ["One licensed art set in a single style. Keep the licence file."] : [])], input: `${d.input}. ${engine === "Unity" ? "Input System package, one action map" : "InputEventScreenTouch and InputEventScreenDrag"}. Touch areas of at least 9 mm.`,
    ui: scope === 1 ? ["Restart button"] : ["Goal at the top", "Restart button", "End of round: what happened and one next choice"], level: scope === 1 ? "One empty screen." : `${scope === 3 ? "Three" : scope === 7 ? "Five" : "Ten"} short situations: first the main rule, then the second, then both under pressure.`,
    deps: [engine === "Unity" ? "Unity LTS with Android build support" : "Godot 4 with the Android export template", "An Android phone with USB debugging", ...(M.systems.some((s) => /physics/i.test(s)) ? ["The physics that comes with the engine"] : [])], risks: [...c.report.effort.reasons, ...(c.report.pairs[0]?.doubts.slice(0, 2) ?? []), "Falling in love with polish before the first test"],
    milestones: scope === 1 ? [{ day: 1, text: "Two people have touched it" }] : [{ day: 1, text: "The main interaction works on a phone. If it does not feel good, stop here and change it." }, { day: half + (scope === 3 ? 0 : 1), text: "A full round with a goal and an end" }, { day: scope, text: `${scope === 14 ? 8 : 5} people have played it while you watched in silence` }],
    objectives: ["Do they find the main interaction without help?", ...(scope > 1 ? ["Do they start a second round without being asked?", "Can they say what they were trying to do?", S ? `Do they notice this: ${d.interaction}` : "What do they do when they get bored?"] : ["Do they keep playing with it after you stop talking?"])], days,
    warning: days[0] > scope ? `The must-haves alone need about ${days[0]} days by our effort rules, more than the ${scope} you chose. Take a smaller scope or cut something.` : null };
}

// ---- tests with people -------------------------------------------------------------------------------------------------
export interface Results { testers?: number; tutorial?: number; first_interaction?: number; session?: number; replayed?: number; levels_done?: number; failed?: number; returned?: number; enjoyment?: number[]; confusing?: string; frustrating?: string; quotes?: string }
export interface TestPlan { hypothesis?: string; method?: string; metric?: keyof typeof METRICS; target?: number; sample?: number }
export const METRICS = {
  tutorial: { label: "Understood the start without help", unit: "people", share: true, better: 1 }, first_interaction: { label: "Seconds to the first interaction", unit: "seconds", share: false, better: -1 }, session: { label: "Minutes played in one go", unit: "minutes", share: false, better: 1 },
  replayed: { label: "Started a second round by themselves", unit: "people", share: true, better: 1 }, levels_done: { label: "Finished the last level", unit: "people", share: true, better: 1 }, failed: { label: "Gave up after a failure", unit: "people", share: true, better: -1 }, returned: { label: "Came back on another day", unit: "people", share: true, better: 1 },
} as const;
export const DECISIONS = { continue: "Continue", iterate: "Iterate", simplify: "Simplify", pivot: "Pivot", archive: "Archive" } as const;
/** Reads only what was typed in. An empty field is unknown, never zero. */
export function readResult(p: TestPlan, r: Results): { state: "none" | "above" | "below" | "open"; text: string } {
  if (!p.metric || p.target === undefined) return { state: "none", text: "Set a measure and a target first, ideally before the test." };
  const m = METRICS[p.metric], v = r[p.metric];
  if (v === undefined || v === null || Number.isNaN(v)) return { state: "none", text: "No result entered yet." };
  if (!m.share) { const ok = m.better > 0 ? v >= p.target : v <= p.target; return { state: ok ? "above" : "below", text: `${v} ${m.unit}; the target was ${m.better > 0 ? "at least" : "at most"} ${p.target}. One average from ${r.testers ? `${r.testers} people` : "an unknown number of people"} is a hint, not proof.` }; }
  if (!r.testers) return { state: "none", text: "Enter how many people tested." };
  if (v > r.testers) return { state: "none", text: "More people than testers. Check the numbers." };
  const [lo, hi] = shareRange(v, r.testers), t = p.target / 100, pct = (x: number) => `${Math.round(x * 100)}%`, clear = m.better > 0 ? (lo >= t ? "above" : hi < t ? "below" : "open") : hi <= t ? "above" : lo > t ? "below" : "open";
  return { state: clear, text: `${v} of ${r.testers} people. In a larger group this could be anywhere from ${pct(lo)} to ${pct(hi)}; the target is ${pct(t)}. ${clear === "open" ? "That is not enough to decide. Watch what people do, or test with more." : clear === "above" ? "The target looks reached." : "The target looks missed."}` };
}
const NUM = ["testers", "tutorial", "first_interaction", "session", "replayed", "levels_done", "failed", "returned"] as const;
/** One row per tester (CSV or JSON): only columns we know, only real numbers. Returns what was understood and what was not. */
export function importTesters(text: string): { results: Results; rows: number; ignored: string[] } {
  let rows: Record<string, string>[] = [];
  const t = text.trim();
  if (t.startsWith("[")) { let j: unknown; try { j = JSON.parse(t); } catch { throw new Error("This is not valid JSON."); } rows = (j as Record<string, unknown>[]).filter((x) => x && typeof x === "object").map((x) => Object.fromEntries(Object.entries(x).map(([k, v]) => [k.trim().toLowerCase(), String(v ?? "")]))); }
  else { const lines = t.split(/\r?\n/).filter((l) => l.trim()), sep = (lines[0] ?? "").includes(";") ? ";" : ",", head = (lines[0] ?? "").split(sep).map((h) => h.trim().toLowerCase()); rows = lines.slice(1).map((l) => { const v = l.split(sep); return Object.fromEntries(head.map((h, i) => [h, (v[i] ?? "").trim()])); }); }
  if (!rows.length) throw new Error("No rows found. The first line must name the columns.");
  if (rows.length > 500) throw new Error("At most 500 testers in one file.");
  const have = new Set(rows.flatMap((r) => Object.keys(r))), out: Results = { testers: rows.length }, val = (k: string) => rows.map((r) => r[k]).filter((x): x is string => !!x), yes = (x: string) => /^(1|yes|true|y|evet|e|doğru)$/i.test(x);
  for (const k of NUM.slice(1)) { if (!have.has(k) || !val(k).length) continue; const m = METRICS[k as keyof typeof METRICS]; if (m.share) (out as Record<string, unknown>)[k] = val(k).filter(yes).length; else { const n = val(k).map((x) => Number(x.replace(",", "."))).filter((x) => Number.isFinite(x) && x >= 0); if (n.length) (out as Record<string, unknown>)[k] = Math.round((n.reduce((a, b) => a + b, 0) / n.length) * 10) / 10; } }
  const joy = val("enjoyment").map(Number).filter((x) => x >= 1 && x <= 5); if (joy.length) out.enjoyment = joy;
  for (const k of ["confusing", "frustrating", "quotes"] as const) { const v = val(k); if (v.length) out[k] = v.join("\n").slice(0, 3000); }
  return { results: out, rows: rows.length, ignored: [...have].filter((h) => ![...NUM, "enjoyment", "confusing", "frustrating", "quotes"].includes(h as never)) };
}
