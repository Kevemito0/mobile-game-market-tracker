import { expect, test } from "vitest";
import { STAGES, calendar, cautions, comparePeriods, ewma, gate, inSection, points, segMatches, signed, watched, weekly, type Alert, type Seg, type TrendRun } from "./trends";

const day = (i: number) => new Date(Date.UTC(2027, 0, 1 + i)).toISOString().slice(0, 10);
const S = (o: Partial<Seg> = {}) => ({ seg_key: "all|x", scope: "all", seg_type: "mechanic", items: ["x"], name: "X", games: 20, developers: 12, stage: "inconclusive", trend: "unclear", growth: null, quality: "low", warnings: [], windows: null, ...o }) as Seg;

test("the average ages over a gap", () => {
  expect(ewma([day(0), day(1), day(2)], [1, 1, 1], 7)).toEqual([1, 1, 1]);
  const near = ewma([day(0), day(1)], [0, 1], 3)[1], far = ewma([day(0), day(5)], [0, 1], 3)[1];
  expect(near).toBeCloseTo(2 / 3); expect(far).toBeGreaterThan(near);          // after a gap the old value counts less
});
test("missing days stay empty, never zero", () => {
  const p = calendar([day(0), day(1), day(4)], [0.1, 0.2, 0.3], 30);
  expect(p.map((x) => x.raw === null)).toEqual([false, false, true, true, false]);
  expect(p[2].smooth).toBeNull(); expect(p[4].raw).toBeCloseTo(30);
  expect(calendar([day(0), day(1), day(4)], [0.1, 0.2, 0.3], 2).map((x) => x.date)).toEqual([day(3), day(4)]);
  expect(calendar([], [], 7)).toEqual([]);
});
test("periods are compared only when both are nearly complete", () => {
  const d = Array.from({ length: 14 }, (_, i) => day(i)), y = d.map((_, i) => (i < 7 ? 0.1 : 0.2));
  expect(comparePeriods(d, y, 7)!.change).toBeCloseTo(1);
  expect(comparePeriods(d.slice(4), y.slice(4), 7)).toBeNull();
  expect(comparePeriods(d.slice(0, 3), y, 7)).toBeNull();
});
test("each market has its own readiness", () => {
  const run = { maturity: { methods: [{ key: "direction", label: "D", need: 14, have: 20, state: "ready", earliest: null, missing: [], scopes: { all: { have: 20, state: "ready", earliest: null }, "store:x": { have: 3, state: "waiting", earliest: "2027-01-20" } } }] } } as unknown as TrendRun;
  expect(gate(run, "direction", "all").ready).toBe(true);
  expect(gate(run, "direction", "store:x")).toMatchObject({ ready: false, have: 3, need: 14, earliest: "2027-01-20" });
  expect(gate(run, "direction", "store:unknown").ready).toBe(false);
});
test("sections follow the published stage and direction only", () => {
  for (const k of ["emerging", "accelerating", "hybrid", "regional", "saturation", "declining", "resurging"] as const) expect(inSection(S({ stage: "insufficient_data", trend: "unknown", growth: 3 }), k)).toBe(false);
  expect(inSection(S({ stage: "emerging" }), "emerging")).toBe(true);
  expect(inSection(S({ stage: "emerging", seg_type: "genre" }), "emerging")).toBe(false);
  expect(inSection(S({ arrival: { level: 0.1, markets: { "market:a:us": { state: "reached", day: day(3) }, "market:a:tr": { state: "not_reached" } } } }), "regional")).toBe(true);
  expect(inSection(S({ arrival: { level: 0.1, markets: { "market:a:us": { state: "before_our_data" }, "market:a:tr": { state: "not_reached" } } } }), "regional")).toBe(false);
  expect(inSection(S({ trend: "down", seg_type: "developer" }), "declining")).toBe(false);
});
test("filters, windows and warnings", () => {
  const f = { genre: "", mechanic: "", developer: "", stage: "", quality: "", age: "" };
  expect(segMatches(S(), { ...f, quality: "medium" })).toBe(false);
  expect(segMatches(S({ items: ["genre_a", "x"] }), { ...f, genre: "genre_a", mechanic: "x" })).toBe(true);
  expect(weekly(S({ growth: 0.1, windows: { 14: { weekly: 0.2, points: 1, days: 14 } } }), 14)).toBe(0.2);
  expect(weekly(S({ growth: 0.1 }), 60)).toBeNull();                          // an uncomputed window is empty, not the tested value
  expect(cautions(S({ warnings: ["single_game"] }))[0]).toMatch(/One game/);
  expect(cautions(S()).join()).toMatch(/not downloads or revenue/);
  expect(signed(-0.1)).toBe("−10%"); expect(signed(null)).toBe("—"); expect(points(-0.04)).toBe("0.0 pts");
  expect(STAGES).toHaveLength(10);
});
test("an alert is matched with saved ideas", () => {
  const a = { opp_keys: ["all|trait|x", "all|theme|x"] } as Alert;
  expect(watched(a, new Set(["all|theme|x"]))).toBe(true); expect(watched(a, new Set())).toBe(false);
});
