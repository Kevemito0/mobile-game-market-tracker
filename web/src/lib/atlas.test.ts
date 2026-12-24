import { describe, expect, it } from "vitest";
import { cell, communities, compare, countRange, decode, diffRange, edges, hhi, index, known, NO_SCORES, places, REGIONS, shareRange, type AtlasRaw, type Measure } from "./atlas";

const T = ["merge", "idle", "puzzle_sub", "loop_merge", "genre_puzzle", "horror", "cooking"];
const mk = (id: number, genre: number, sure: number[], supp: number[] = [], x: Partial<{ mk: number[]; best: number; rel: string }> = {}): AtlasRaw["games"][number] => [id, genre, sure, supp, [0], x.mk ?? [], x.best ?? null, x.rel ?? null];
const raw = (games: AtlasRaw["games"], lists: AtlasRaw["lists"] = {}): AtlasRaw => ({ traits: T, genres: ["genre_puzzle", "genre_action"], stores: ["apple_app_store"], markets: ["apple_app_store:tr"], games, lists,
  rules: [["loop_merge", ["merge"]]], same_tag: [["merge", "puzzle_sub"]], map: { version: 1, method: "umap", model: "m", quality: {}, ids: [1], xy: [[3, 4]] }, groups: [] });
const at = (games: AtlasRaw["games"], lists?: AtlasRaw["lists"]) => decode(raw(games, lists), { games: games.map((g) => [g[0], `G${g[0]}`, null, g[0] % 2 ? "A" : "B", null, []]) }, "2026-12-24T18:00:00Z", [["puzzle_sub", "genre_puzzle"]]);

describe("the shared matrix", () => {
  it("counts a pair once per game and leaves games without known traits out", () => {
    const a = at([mk(1, 0, [0, 1]), mk(2, 0, [0], [1]), mk(3, 0, [0]), mk(4, 0, [5]), mk(5, 0, [])]);
    expect(known(a.games).length).toBe(4);
    const all = edges(a, a.games, "all", (t) => t === "merge" || t === "idle", 1)[0];
    expect(all).toMatchObject({ a: "idle", b: "merge", n: 2, na: 2, nb: 3, expected: 1.5, rule: 1, from: "idle" });
    expect(edges(a, a.games, "sure", (t) => t === "merge" || t === "idle", 1)[0].n).toBe(1);
    expect(a.byId.get(1)!.xy).toEqual([3, 4]); expect(a.byId.get(2)!.xy).toBeNull();
  });
  it("marks pairs that exist by definition", () => {
    const a = at([mk(1, 0, [0, 2, 3])]);
    const made = Object.fromEntries(edges(a, a.games, "all", () => true, 1).map((e) => [`${e.a}+${e.b}`, !!e.made]));
    expect(made["loop_merge+merge"]).toBe(true); expect(made["merge+puzzle_sub"]).toBe(true); expect(made["genre_puzzle+puzzle_sub"]).toBe(true); expect(made["genre_puzzle+merge"]).toBe(false);
  });
  it("does not trust a high lift from a tiny sample", () => {
    const a = at([mk(1, 0, [5, 6]), mk(2, 0, [5, 6]), ...Array.from({ length: 98 }, (_, i) => mk(i + 3, 0, [0]))]);
    const e = edges(a, a.games, "all", (t) => t === "horror" || t === "cooking", 1)[0];
    expect(e.lift).toBe(50); expect(e.low).toBeLessThan(12);
  });
});

describe("heatmap cells", () => {
  const go = (n: number, nRow: number, nCol: number, total: number, m: Measure = "games") => cell({ row: "a", col: "b", games: at(Array.from({ length: n }, (_, i) => mk(i + 1, 0, [0], [], { rel: i ? "2026-12-01" : "2020-01-01" }))).games, nRow, nCol, total }, m, NO_SCORES, "2026-12-24");
  it("tell an observed zero from too little data and from missing data", () => {
    expect(go(0, 50, 60, 500)).toMatchObject({ state: "zero", value: 0 });
    expect(go(0, 10, 10, 500).state).toBe("few");
    expect(go(3, 4, 60, 500).state).toBe("few");
    expect(go(8, 50, 60, 500, "demand")).toMatchObject({ state: "missing", value: null });
    expect(go(3, 50, 60, 500, "recent").state).toBe("few");
    expect(go(8, 50, 60, 500, "momentum").state).toBe("missing");
    expect(go(8, 50, 60, 500, "recent").value).toBeCloseTo(7 / 8);
    expect(go(12, 50, 60, 500, "lift").value).toBe(2);
  });
  it("measure how few developers hold a cell", () => { const h = hhi(at([mk(1, 0, [0]), mk(3, 0, [0]), mk(5, 0, [0]), mk(2, 0, [0])]).games)!; expect(h).toMatchObject({ top: "A", share: 0.75, devs: 2 }); expect(h.hhi).toBeCloseTo(0.625); });
});

describe("regions", () => {
  const games = Array.from({ length: 40 }, (_, i) => mk(i + 1, i < 20 ? 0 : 1, i === 0 ? [] : [i < 20 ? 0 : 5]));
  const list = (ids: (number | null)[]) => ({ day: "2026-12-24", at: "", g: ids, r: null });
  const range = (a: number, n: number) => Array.from({ length: n }, (_, i) => a + i);
  const a = at(games, { "apple_app_store:tr:top_free": list(range(1, 20)), "apple_app_store:us:top_free": list(range(21, 20)), "apple_app_store:tr:top_paid": list(range(21, 20)), "taptap_cn:cn:hot": list(range(1, 10)) });
  it("count places, and places with unknown traits apart", () => {
    expect(places(a, ["apple_app_store:tr:top_free"], "merge", "all")).toMatchObject({ k: 19, n: 19, unknown: 1, lists: 1 });
    expect(places(a, ["apple_app_store:tr:top_free"], "genre_puzzle", "all")).toMatchObject({ k: 20, n: 20, unknown: 0 });
  });
  it("compare only lists that both sides have, and give a range", () => {
    const d = compare(a, "tr", REGIONS.us.countries, ["genre_puzzle"], "all")[0];
    expect(d).toMatchObject({ share: 1, share2: 0, clear: true }); expect(d.low).toBeGreaterThan(0.7);
    expect(compare(a, "tr", REGIONS.asia.countries, ["genre_puzzle"], "all")).toEqual([]);
  });
  it("never puts a Chinese Android store into a region", () => { expect(Object.values(REGIONS).flatMap((r) => r.countries).every((c) => /^[a-z]{2}$/.test(c))).toBe(true); });
});

describe("ranges", () => {
  it("match known values", () => {
    const [l, u] = countRange(10); expect(l).toBeCloseTo(5.43, 1); expect(u).toBeCloseTo(16.96, 1);     // exact Poisson, 90%
    expect(countRange(0)[0]).toBe(0);
    const [a, b] = shareRange(5, 10); expect(a).toBeCloseTo(0.273, 2); expect(b).toBeCloseTo(0.727, 2);
    const [c, d] = diffRange(50, 100, 50, 100); expect(c).toBeCloseTo(-d); expect(d).toBeGreaterThan(0.1);
  });
  it("group traits that hold together", () => {
    const c = communities(["a", "b", "c", "x", "y"], [{ a: "a", b: "b", w: 3 }, { a: "b", b: "c", w: 3 }, { a: "x", b: "y", w: 3 }, { a: "c", b: "x", w: 1 }]);
    expect(c.get("a")).toBe(c.get("c")); expect(c.get("x")).toBe(c.get("y")); expect(c.get("a")).not.toBe(c.get("x"));
    expect(index([], "all").size).toBe(0);
  });
});
