import { describe, expect, it } from "vitest";
import { TERMS, chance, curves, fits, positionOf, region, sample, snapshotEstimate, sortBy, superiority, verdict, type Bayes, type Est } from "./bayes";
import type { Opp } from "./radar";

const est = (x: Partial<Est> = {}): Est => ({ games: 20, n: 20, raw: 0.8, parent: 0.5, parent_from: "x", base: 0.5, strength: 20, strength_from: "estimated", mean: 0.65, sd: 0.08, lo90: 0.52, hi90: 0.78, lo95: 0.5, hi95: 0.8, own: 0.5, shift: -0.15, p_above: 0.9, ...x });
const b = (k: string, top: Partial<Est> | null, x: Partial<Bayes> = {}): Bayes => ({ opp_key: k, scope: "all", is_primary: true, top: top && est(top), careful_position: null, explore_position: null, games: [], ...x });
const opp = (k: string, x: Partial<Opp> = {}) => ({ opp_key: k, position: 1, n_games: 10, ...x }) as Opp;
const range = (n: number, from = 0) => Array.from({ length: n }, (_, i) => i + from);

describe("comparison", () => {
  const A = { n: 20, own: 0.5, mean: 0.7, sd: 0.08 }, B = { n: 12, own: 0.35, mean: 0.6, sd: 0.1 };
  it("gives the numbers of the Python model, with shared games", () => {
    const want = [0.7825601707521082, 0.7989872229913856, 0.827482087865594];
    [0, 5, 12].forEach((shared, i) => {
      const r = superiority(b("a", A, { games: range(20) }), b("b", B, { games: range(12, 20 - shared) }))!;
      expect(r.shared).toBe(shared);
      expect(r.p).toBeCloseTo(want[i], 3);
    });
  });
  it("never compares different markets or missing estimates", () => {
    expect(superiority(b("a", A), b("b", B, { scope: "market:apple_app_store:tr" }))).toBeNull();
    expect(superiority(b("a", A), b("b", null))).toBeNull();
    expect(superiority(b("a", A), b("b", B, { games: undefined }))).toBeNull();
  });
  it("names no winner without evidence", () => {
    const same = b("a", A, { games: range(20) });
    expect(superiority(same, same)!.p).toBeCloseTo(0.5, 6);
    expect([0.5, 0.74, 0.8, 0.2, 0.93, 0.05].map(verdict)).toEqual(["open", "open", "leaning", "leaning", "clear", "clear"]);
    expect([chance(0.999), chance(0.001), chance(0.5)]).toEqual(["over 99%", "under 1%", "50%"]);
  });
});

describe("orders and filters", () => {
  const rows = [opp("x", { position: 1 }), opp("y", { position: 2 }), opp("z", { position: null })];
  const by = new Map([["x", b("x", {}, { careful_position: 2 })], ["y", b("y", {}, { careful_position: 1, explore_position: 1 })]]);
  it("changes the order but never invents a place", () => {
    expect(sortBy(rows, by, "original").map((o) => o.opp_key)).toEqual(["x", "y", "z"]);
    expect(sortBy(rows, by, "careful").map((o) => o.opp_key)).toEqual(["y", "x", "z"]);
    expect(positionOf(rows[2], by.get("z"), "careful")).toBeNull();
    expect(positionOf(rows[0], by.get("x"), "explore")).toBeNull();
  });
  it("an unknown range passes no range filter", () => {
    expect(fits(rows[2], undefined, { size: "", width: "" })).toBe(true);
    expect(fits(rows[2], undefined, { size: "", width: "40" })).toBe(false);
    expect(fits(rows[0], by.get("x"), { size: "10", width: "30" })).toBe(true);
    expect(fits(rows[0], by.get("x"), { size: "20", width: "" })).toBe(false);
  });
  it("puts ideas in four regions", () => {
    expect([est(), est({ own: 0.3 }), est({ mean: 0.52 }), est({ mean: 0.4, own: 0.1 }), est({ base: null })].map(region)).toEqual(["act", "check", "known", "unknown", null]);
  });
});

it("draws the posterior where the estimate is", () => {
  const c = curves(est({ mean: 0.65 })), mean = (k: "before" | "after") => c.reduce((s, p) => s + p.x * p[k], 0) / c.reduce((s, p) => s + p[k], 0);
  expect(mean("before")).toBeCloseTo(50, 0);
  expect(mean("after")).toBeCloseTo(65, 0);
  expect(Math.max(...c.flatMap((p) => [p.before, p.after]))).toBeCloseTo(100);
  expect(curves(est({ raw: 1, parent: 0.02, strength: 4, n: 1 })).every((p) => Number.isFinite(p.before) && Number.isFinite(p.after))).toBe(true);
});

it("reads old snapshots without estimates as unknown", () => {
  expect(snapshotEstimate(null)).toBeNull();
  expect(snapshotEstimate([13, null, null, null, null, null, null, null, null])).toBeNull();
  expect(snapshotEstimate([20, 20, 0.8, 0.5, 0.5, 100, 20, 0.52, 0.78])!.mean).toBeCloseTo(0.65);
});

it("says when labelled games do not stand for all games", () => {
  expect(sample({ games: 414, groups: 1, baseline: 0.52, charted_all: 1000, charted_all_share: 0.27 })!.skewed).toBe(true);
  expect(sample({ games: 773, groups: 1, baseline: 0.29, charted_all: 1116, charted_all_share: 0.27 })!.skewed).toBe(false);
  expect(sample({ games: 1, groups: 1, baseline: 0.5 })).toBeNull();
});

it("explains every term in four parts", () => {
  for (const t of Object.values(TERMS)) for (const k of ["what", "why", "how", "read"] as const) expect(t[k].length).toBeGreaterThan(20);
});
