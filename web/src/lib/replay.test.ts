import { describe, expect, it } from "vitest";
import { calendar, days, knower, mix, step, type ChartRaw } from "./replay";

const raw: ChartRaw = {
  days: [["2026-12-22", "2026-12-22T10:00:00Z", [1, 2, 3], [1, 2, null], null], ["2026-12-23", "2026-12-23T10:00:00Z", [2, 1, 4], [2, 1, 4], [1, 2, 4]], ["2026-12-26", "2026-12-26T10:00:00Z", [4, 2, 1], [4, 2, 1], null]],
  traits_since: "2026-12-23", keys: { "1": "genre_puzzle", "2": "merge", "3": "genre_action" },
  versions: [[1, "2026-12-23", "2026-12-25", 1, [2], []], [1, "2026-12-25", null, 3, [], []], [2, "2026-12-23", null, 1, [], [2]]],
};
const d = days(raw);

describe("market replay", () => {
  it("shows the days we did not read and never invents them", () => {
    expect(calendar(d.map((x) => x.day)).map((x) => x.read)).toEqual([true, true, false, false, true]);
    expect(d).toHaveLength(3);
  });
  it("compares with the last recorded day and says how long ago it was", () => {
    expect(step(d, 0)).toMatchObject({ prev: null, entered: [], left: [] });          // the first day has no entrants: we do not know
    const s = step(d, 1);
    expect(s.gap).toBe(1);
    expect(s.entered.map((x) => x.app)).toEqual([4]); expect(s.left.map((x) => x.app)).toEqual([3]);
    expect(s.rows.map((r) => [r.spot.app, r.from, r.spot.rank])).toEqual([[2, 2, 1], [1, 1, 2], [4, null, 4]]);   // the store's own rank wins
    expect(step(d, 2).gap).toBe(3);
  });
  it("uses only what was known on the day", () => {
    const k = knower(raw, null);
    expect(k(1, "2026-12-22", "then")).toBeNull();
    expect(k(1, "2026-12-23", "then")).toEqual({ genre: "genre_puzzle", traits: ["merge"] });
    expect(k(1, "2026-12-26", "then")?.genre).toBe("genre_action");                    // a later correction does not change the past
    expect(k(null, "2026-12-26", "then")).toBeNull();
  });
  it("counts unknown places apart", () => {
    const k = knower(raw, null);
    const m = mix(d[1].spots, (c) => k(c, d[1].day, "then"), "genre");
    expect([m.known, m.unknown, m.counts.get("genre_puzzle")]).toEqual([2, 1, 2]);
    expect(mix(d[0].spots, (c) => k(c, d[0].day, "then"), "genre")).toMatchObject({ known: 0, unknown: 3 });
  });
});
