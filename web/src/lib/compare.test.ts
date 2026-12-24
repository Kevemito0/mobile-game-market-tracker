import { describe, expect, it } from "vitest";
import { byAge, parseIds, traitRows } from "./compare";
import type { G } from "./atlas";
import { itemLink, parseTags } from "./workspace";

const g = (sure: string[], ai: string[] = [], known = true) => ({ sure: new Set(sure), all: new Set([...sure, ...ai]), known }) as unknown as G;

describe("game comparison", () => {
  it("takes at most five different games from an address", () => {
    expect(parseIds("3,1,3,x,-2,1.5,,9,10,11,12")).toEqual([3, 1, 9, 10, 11]);
    expect(parseIds(null)).toEqual([]);
  });
  it("never says that a game lacks a trait nobody looked at", () => {
    const r = traitRows([g(["merge"]), g([], ["merge"]), g([], [], false), g(["farm"]), undefined], () => true);
    expect(r[0]).toEqual({ trait: "merge", who: ["sure", "ai", "unknown", "no-sign", "unknown"], n: 2 });
  });
  it("compares positions at the same age only where both were seen", () => {
    const r = byAge([{ release: "2026-12-01", points: [{ x: "2026-12-22", y: 5 }, { x: "2026-12-23", y: 4 }] }, { release: "2026-12-02", points: [{ x: "2026-12-23", y: 9 }] }, { release: null, points: [{ x: "2026-12-23", y: 1 }] }]);
    expect(r.ages).toEqual([21]); expect(r.series[2]).toBeNull();
  });
});
describe("saved research", () => {
  it("opens every kind of saved thing at an address that exists", () => {
    expect(itemLink({ kind: "game", ref: "7" })).toBe("/game/7");
    expect(itemLink({ kind: "opportunity", ref: "all|pair|a|b" })).toBe("/radar?opp=all%7Cpair%7Ca%7Cb");
    expect(itemLink({ kind: "comparison", ref: "1,2" })).toBe("/compare?g=1,2");
    expect(itemLink({ kind: "hypothesis", ref: "x" })).toBeNull();
  });
  it("cleans tags the way the database accepts them", () => expect(parseTags(" Small, cozy ,small,, " + "x".repeat(50))).toEqual(["small", "cozy", "x".repeat(30)]));
});
