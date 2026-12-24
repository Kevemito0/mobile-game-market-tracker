import { describe, expect, it } from "vitest";
import { CORE, THEMES } from "../lab/design";
import { chance, fit, gap, pack, type Fit } from "./bt";
import { affinities, contentScore, signals } from "./content";
import { calibrate, apply } from "./effort";
import { drift, evaluate, score } from "./evaluate";
import { consistency, leftShare, pairKey, pairsOf, rowsOf, usable, type Ev, type PairAction } from "./events";
import { featureName, minus, vec, type Seen } from "./features";
import { nextPair } from "./pairs";
import { match, thompson, type Taste } from "./rank";
import { state } from "./stages";

// Invented people and answers. They exist only in this file and never reach a database.
const rng = (s: number) => () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const KS = Object.keys(CORE), idea = (m: string, s: string | null, x: Partial<Seen> = {}): Seen => ({ g: CORE[m].genres[0], m, s, t: THEMES[0].key, set: null, title: `${m} ${s}`, n: { size: 0.5, art: 0, multi: 0, fresh: 0.5, load: 0.5 }, ...x });
const ideas = (n: number, r: () => number) => Array.from({ length: n }, () => { const m = KS[Math.floor(r() * KS.length)]; let s = m; while (s === m) s = KS[Math.floor(r() * KS.length)]; return idea(m, s, { g: CORE[m].genres[Math.floor(r() * CORE[m].genres.length)], t: THEMES[Math.floor(r() * THEMES.length)].key, n: { size: r(), art: r() > 0.5 ? 1 : 0, multi: 0, fresh: r(), load: r() } }); });
let id = 0;
const ev = (x: Partial<Ev>): Ev => ({ event_id: ++id, profile_id: 1, kind: "pair", ref: "x", action: "prefer_a", value: null, concept_version: null, session_id: "s", source: "test", reasons: [], shown: {}, taxonomy_version: null, model_version: null, retracted_at: null, created_at: "2026-12-24T00:00:00Z", ...x });
const pair = (a: Seen, b: Seen, action: PairAction, x: Partial<Ev["shown"]> = {}) => ev({ action, shown: { a, b, q: "build", purpose: "random", ...x } });
const none = () => undefined, nothing = () => null, z = (v: number) => 1 / (1 + Math.exp(-v));
/** A person who loves two loops and one feeling; `noise` answers by coin. */
const person = (r: () => number) => { const w = new Map<string, number>(); for (const k of [...new Set(KS.map((m) => `loop:${CORE[m].loop}`)), ...new Set(KS.map((m) => `exp:${CORE[m].exp[0]}`))]) w.set(k, (r() - 0.5) * 5); return (x: Seen) => Object.entries(vec(x)).reduce((a, [k, v]) => a + (w.get(k) ?? 0) * (v ?? 0), 0); };
const answers = (n: number, u: (x: Seen) => number, r: () => number, side = 0) => Array.from({ length: n }, () => { const [a, b] = ideas(2, r); return pair(a, b, r() < z(u(a) - u(b) + side) ? "prefer_a" : "prefer_b"); });
const taste = (x: Partial<Taste> = {}): Taste => ({ on: true, model: null, af: new Map(), near: null, blocked: [], known: new Set(), stated: nothing, learned: false, ...x });

describe("no answers, no claims", () => {
  it("learns nothing from nothing", () => {
    expect(state([])).toMatchObject({ stage: 0, answers: 0, unique: 0 }); expect(rowsOf([])).toEqual([]); expect(signals([], none)).toEqual([]); expect(affinities([], "build").size).toBe(0);
    const f = fit([]); expect(f.keys).toEqual([]); expect(f.side).toBe(0); expect(evaluate([], "build", none, nothing, null)).toMatchObject({ passed: false, why: "few", ways: {} }); expect(calibrate([])).toBeNull(); expect(drift([], "build")).toBeNull();
    expect(match(idea(KS[0], KS[1]), taste())).toMatchObject({ score: null, way: null, why: [] });
  });
  it("skips and 'not sure' are neither likes nor dislikes", () => {
    const [a, b] = ideas(2, rng(1)), es = [pair(a, b, "skip"), pair(a, b, "unsure")]; expect(rowsOf(pairsOf(es))).toEqual([]); expect(signals(es, none)).toEqual([]);
  });
  it("saving a rival, 'research only' and archiving say nothing about taste", () => {
    const g = () => ({ all: new Set([KS[0]]) }); expect(signals([ev({ kind: "game", ref: "5", action: "research_only" }), ev({ kind: "watchlist", ref: "5", action: "add" }), ev({ kind: "research", ref: "game:5", action: "saved" }), ev({ kind: "concept", ref: "1", action: "status_archived", shown: { idea: idea(KS[0], null) } })], g)).toEqual([]);
  });
});

describe("answers", () => {
  it("both and neither are kept, count for the building blocks, and are never a win", () => {
    const [a, b] = ideas(2, rng(2)), both = [pair(a, b, "both")], no = [pair(a, b, "neither")];
    expect(pairsOf(both)).toHaveLength(1); expect(rowsOf(pairsOf([...both, ...no]))).toEqual([]);
    for (const x of affinities(signals(both, none), "build").values()) expect(x.value).toBeGreaterThan(0); for (const x of affinities(signals(no, none), "build").values()) expect(x.value).toBeLessThan(0);
  });
  it("a pair answered again adds no certainty, and contradictions cancel out", () => {
    const [a, b] = ideas(2, rng(3)), once = fit(rowsOf(pairsOf([pair(a, b, "prefer_a")]))), often = fit(rowsOf(pairsOf(Array.from({ length: 6 }, () => pair(a, b, "prefer_a")))));
    expect(often.eff).toBeCloseTo(once.eff, 9); often.w.forEach((w, i) => expect(w).toBeCloseTo(once.w[i], 5));
    const torn = pairsOf([pair(a, b, "prefer_a"), pair(b, a, "prefer_a")]), f = fit(rowsOf(torn)); f.w.forEach((w) => expect(Math.abs(w)).toBeLessThan(1e-6)); expect(consistency(torn)).toEqual({ again: 1, same: 0 }); expect(pairKey(a, b)).toBe(pairKey(b, a));
  });
  it("what was taken back or reset does not exist, and profiles do not mix", () => {
    const [a, b] = ideas(2, rng(4)), old = pair(a, b, "prefer_a"), back = { ...pair(a, b, "prefer_a"), retracted_at: "x" }, reset = ev({ kind: "taste", action: "reset" }), now = pair(a, b, "prefer_b"), other = { ...pair(a, b, "prefer_a"), profile_id: 2 };
    expect(usable([old, back, reset, now, other], 1).map((e) => e.event_id)).toEqual([now.event_id]); expect(usable([old, reset], 1)).toEqual([]); expect(usable([other, reset], 2)).toHaveLength(1);
  });
  it("only the last word about a game counts", () => {
    const g = () => ({ all: new Set([KS[0]]) }), s = signals([ev({ kind: "game", ref: "5", action: "enjoy" }), ev({ kind: "game", ref: "5", action: "not_my_style" })], g); expect(s.every((x) => x.w < 0)).toBe(true);
  });
  it("playing and building stay apart", () => {
    const g = () => ({ all: new Set([KS[0]]) }), s = signals([ev({ kind: "game", ref: "5", action: "enjoy" })], g); expect(affinities(s, "build").size).toBe(0); expect(affinities(s, "play").size).toBeGreaterThan(0); expect(affinities(s, "market").size).toBe(0);
    const [a, b] = ideas(2, rng(5)); expect(affinities(signals([pair(a, b, "prefer_a", { q: "play" })], none), "build").size).toBe(0);
  });
  it("one click moves a preference only a little", () => { const x = [...affinities(signals([ev({ kind: "idea", ref: "k", action: "love", shown: { idea: idea(KS[0], null) } })], none), "build").values()]; for (const v of x) expect(v.value).toBeLessThanOrEqual(0.25); });
});

describe("the pairs model", () => {
  it("finds a known taste again, and separates it from the habit of the thumb", () => {
    const r = rng(11), u = person(r), f = fit(rowsOf(pairsOf(answers(400, u, r, 0.8)))), t = Array.from({ length: 400 }, () => ideas(2, r)).filter(([a, b]) => Math.abs(u(a) - u(b)) > 1);
    const ok = t.filter(([a, b]) => gap(f, minus(vec(a), vec(b))).mean > 0 === u(a) > u(b)).length / t.length; expect(ok).toBeGreaterThan(0.8); expect(f.side).toBeGreaterThan(0.3); expect(leftShare(pairsOf([pair(...(ideas(2, r) as [Seen, Seen]), "prefer_a")]))).toBe(1);
    const [a, b] = ideas(2, r), x = gap(f, minus(vec(a), vec(b))).mean, y = gap(f, minus(vec(b), vec(a))).mean; expect(x).toBeCloseTo(-y, 9);
  });
  it("stays careful with few answers", () => {
    const r = rng(12), u = person(r), few = fit(rowsOf(pairsOf(answers(8, u, r)))); for (const w of few.w) expect(Math.abs(w)).toBeLessThan(1);
    const [a, b] = ideas(2, r), g = gap(few, minus(vec(a), vec(b))); expect(g.sd).toBeGreaterThan(0.5); expect(Math.abs(chance(g) - 0.5)).toBeLessThan(0.4);
  });
  it("a missing number is unknown, not zero", () => { const a = idea(KS[0], null, { n: { size: null, art: 0, multi: 0, fresh: null, load: 0.2 } }), b = idea(KS[0], null, { n: { size: 0.9, art: 0, multi: 0, fresh: 0.9, load: 0.2 } }); expect(minus(vec(a), vec(b))).toEqual({}); });
  it("handles features that always come together", () => { const a = idea(KS[0], null), b = idea(KS.find((k) => CORE[k].loop !== CORE[KS[0]].loop && CORE[k].genres[0] !== CORE[KS[0]].genres[0])!, null), f = fit(rowsOf(pairsOf([pair(a, b, "prefer_a")]))); expect(f.w.every(Number.isFinite)).toBe(true); expect(f.w[f.keys.indexOf(`mech:${a.m}`)]).toBeCloseTo(f.w[f.keys.indexOf(`loop:${CORE[a.m].loop}`)], 6); });
  it("is stored small and still answers", () => { const r = rng(13), f = pack(fit(rowsOf(pairsOf(answers(150, person(r), r))))) as Fit; expect(JSON.stringify(f).length).toBeLessThan(12_000); const [a, b] = ideas(2, r); expect(chance(gap(f, minus(vec(a), vec(b))))).toBeGreaterThan(0); });
  it("trains in a moment", () => { const r = rng(14), rows = rowsOf(pairsOf(answers(500, person(r), r))), t = performance.now(); fit(rows); expect(performance.now() - t).toBeLessThan(1500); });
});

describe("tests before use", () => {
  it("lets a real pattern pass and a coin fail", () => {
    let real = 0, coin = 0; for (let s = 0; s < 10; s++) { const r = rng(100 + s), u = person(r); if (evaluate(answers(160, u, r), "build", none, nothing, null).passed) real++; if (evaluate(answers(160, () => 0, r), "build", none, nothing, null).passed) coin++; }
    expect(real).toBeGreaterThanOrEqual(7); expect(coin).toBeLessThanOrEqual(1);
  });
  it("never tests on a pair it has learned from", () => {
    const r = rng(21), ps = Array.from({ length: 20 }, () => ideas(2, r)), es = [0, 1, 2, 3].flatMap(() => ps.map(([a, b]) => pair(a, b, "prefer_a"))), e = evaluate(es, "build", none, nothing, null); expect(e.test).toBe(0); expect(e.dropped).toBeGreaterThan(0); expect(e.passed).toBe(false);
  });
  it("learns only from what came before the test", () => {
    const r = rng(22), u = person(r), es = answers(100, u, r), e1 = evaluate(es, "build", none, nothing, null), flip = es.map((e, i) => (i >= 70 ? { ...e, action: e.action === "prefer_a" ? "prefer_b" : "prefer_a" } : e)), e2 = evaluate(flip, "build", none, nothing, null); expect(e1.ways.model!.accuracy + e2.ways.model!.accuracy).toBeCloseTo(1, 6);
  });
  it("keeps the version in use when the new one is worse or cannot be compared", () => {
    const r = rng(23), u = person(r), es = answers(200, u, r), good = { fit: fit(rowsOf(pairsOf(answers(1500, u, r)))), cutoff: es[0].event_id - 1 }; const e = evaluate(es, "build", none, nothing, good); expect(e.versus!.before).toBeLessThan(e.versus!.now); expect(e.passed).toBe(false);
    expect(evaluate(es, "build", none, nothing, { ...good, cutoff: es.at(-3)!.event_id }).passed).toBe(false);
  });
  it("prefers what was stated when that predicts better", () => { const r = rng(24), like = new Set(KS.slice(0, 20)), u = (x: Seen) => (like.has(x.m) ? 4 : -4), es = answers(60, u, r), e = evaluate(es, "build", none, (x) => (like.has(x.m) ? 1 : 0), null); expect(e.ways.stated!.logloss).toBeLessThan(e.ways.model!.logloss); expect(e.passed).toBe(false); });
  it("scores follow their formulas", () => { const s = score([0.8, 0.4], [1, 0])!; expect(s.logloss).toBeCloseTo(-(Math.log(0.8) + Math.log(0.6)) / 2, 9); expect(s.brier).toBeCloseTo((0.04 + 0.16) / 2, 9); expect(s.accuracy).toBe(1); expect(score([], [])).toBeNull(); });
  it("notices a changed taste, not a steady one", () => { let steady = 0, turned = 0; for (let s = 0; s < 8; s++) { const r = rng(300 + s), u = person(r); if (drift(answers(240, u, r), "build")!.changed) steady++; if (drift([...answers(220, u, r), ...answers(20, (x) => -u(x), r)], "build")!.changed) turned++; } expect(steady).toBeLessThanOrEqual(2); expect(turned).toBeGreaterThanOrEqual(6); });
});

describe("levels", () => {
  it("rise with different answers about different things, not with repeats", () => {
    const r = rng(31), u = person(r), [a, b] = ideas(2, r); expect(state(Array.from({ length: 60 }, () => pair(a, b, "prefer_a"))).stage).toBe(1); expect(state(answers(10, u, r)).stage).toBe(1); expect(state(answers(30, u, r)).stage).toBe(2); expect(state(answers(60, u, r)).stage).toBe(3); expect(state(answers(130, u, r)).stage).toBe(4);
  });
  it("a click without a meaning is no answer", () => { expect(state([ev({ kind: "game", ref: "1", action: "research_only" }), ev({ kind: "profile", action: "stated" })]).stage).toBe(0); });
});

describe("which pair next", () => {
  const xs = ideas(40, rng(41));
  it("asks no pair twice, shows no twins, and writes down how likely the choice was", () => {
    const r = rng(42), asked = [] as ReturnType<typeof pairsOf>; for (let i = 0; i < 60; i++) { const n = nextPair(xs, asked, null, r)!, p = pairsOf([pair(xs[n.left], xs[n.right], "prefer_a", { purpose: n.purpose })])[0]; expect(asked.some((x) => x.key === p.key)).toBe(false); expect(p.a.m === p.b.m && p.a.s === p.b.s).toBe(false); expect(n.chance).toBeGreaterThan(0); expect(n.chance).toBeLessThanOrEqual(1); if (n.purpose === "random") expect(n.chance).toBeCloseTo(1 / n.pool, 2); asked.push(p); }
    const rnd = asked.filter((x) => x.random).length; expect(rnd).toBeGreaterThan(8); expect(rnd).toBeLessThan(32);
  });
  it("puts ideas on both sides equally often", () => { const r = rng(43), few = xs.slice(0, 8); let left = 0; for (let i = 0; i < 400; i++) { const n = nextPair(few, [], null, r)!; if (n.left < n.right) left++; } expect(left / 400).toBeGreaterThan(0.42); expect(left / 400).toBeLessThan(0.58); });
  it("ends when nothing new is left", () => { const a = idea(KS[0], KS[1]); expect(nextPair([a, a], [], null, rng(1))).toBeNull(); expect(nextPair([], [], null, rng(1))).toBeNull(); });
});

describe("matching", () => {
  it("off means only what was stated", () => { const x = idea(KS[0], KS[1]), af = new Map([[`mech:${KS[0]}`, { value: 0.5, n: 4, ids: [1] }]]); expect(match(x, taste({ af, learned: true })).way).toBe("content"); expect(match(x, taste({ on: false, af, learned: true, stated: () => 0.3 }))).toMatchObject({ way: "stated", score: 0.3, why: [] }); });
  it("a switched-off preference has no influence", () => { const x = idea(KS[0], null), k = `mech:${KS[0]}`, f = fit([{ x: { [k]: 1 }, y: 1, w: 5 }]); expect(match(x, taste({ model: f })).score!).toBeGreaterThan(0.5); expect(match(x, taste({ model: f, blocked: [k] })).score).toBe(0.5); expect(match(x, taste({ model: f })).why[0].key).toBe(k); });
  it("works without descriptions, and lets them only hint", () => { const x = idea(KS[0], null), af = new Map([[`mech:${KS[0]}`, { value: 0.6, n: 6, ids: [1] }]]), plain = contentScore(x, af)!.score, with_ = contentScore(x, af, { [KS[0]]: -0.4 })!.score; expect(plain).toBeGreaterThan(0); expect(with_).toBeGreaterThan(0); expect(contentScore(x, new Map(), null)).toBeNull(); });
  it("names every feature in words", () => { for (const m of KS) for (const k of Object.keys(vec(idea(m, KS.find((x) => x !== m)!)))) expect(featureName(k, (x) => x)).not.toMatch(/undefined|:[a-z]+:/); });
  it("Thompson draws differ and stay near the model", () => { const f = fit([{ x: { a: 1 }, y: 1, w: 3 }]), r = rng(51), xs = Array.from({ length: 400 }, () => thompson(f, r).w[0]), m = xs.reduce((a, b) => a + b, 0) / 400; expect(new Set(xs).size).toBeGreaterThan(300); expect(Math.abs(m - f.w[0])).toBeLessThan(0.12); });
});

describe("time", () => {
  const d = (est: number, actual: number, g: string[] = []) => ({ est, actual, groups: g });
  it("says nothing before five finished prototypes", () => { expect(calibrate([d(3, 6), d(3, 6), d(3, 6), d(3, 6)])).toBeNull(); expect(calibrate([d(3, 6), d(3, 6), d(3, 6), d(3, 6), d(0, 6)])).toBeNull(); });
  it("moves towards one's own pace, carefully, with a wide range", () => { const c = calibrate(Array.from({ length: 5 }, () => d(3, 6)))!; expect(c.factor).toBeGreaterThan(1.4); expect(c.factor).toBeLessThan(2); expect(c.high / c.low).toBeGreaterThan(1.5); const [lo, mid, hi] = apply(c, 7); expect(lo).toBeLessThan(mid); expect(mid).toBeLessThan(hi); });
  it("one disaster does not change everything", () => { const base = [d(3, 3), d(2, 2), d(5, 6), d(4, 4), d(3, 3), d(6, 6)]; expect(calibrate([...base, d(3, 60)])!.factor).toBeLessThan(1.25); });
  it("speaks about a kind only with five of that kind", () => { const xs = [...Array.from({ length: 5 }, () => d(2, 5, ["multiplayer"])), ...Array.from({ length: 4 }, () => d(2, 2, ["puzzle"]))]; expect(calibrate(xs)!.groups.map((g) => g.key)).toEqual(["multiplayer"]); });
});
