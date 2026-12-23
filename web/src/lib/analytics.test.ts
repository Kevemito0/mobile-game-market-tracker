import { describe, expect, it } from "vitest";
import { bucket, changeText, externalGroups, genreTakeaway, genreTotals, rankPerf, releaseBuckets, resolveFilters, type ExtRow, type GenreDay } from "./analytics";

const g = (date: string, genre: string, games: number, entries = 200, charts = 2): GenreDay => ({ date, genre, games, entries, charts });

describe("analytics calculations", () => {
  it("resolves the previous window of the same length", () => {
    const f = resolveFilters({ period: "7" }, "2026-12-22");
    expect([f.from, f.to, f.prevFrom, f.prevTo, f.days]).toEqual(["2026-12-16", "2026-12-22", "2026-12-09", "2026-12-15", 7]);
  });
  it("computes genre share from chart places, and a comparison only with an observed earlier window", () => {
    const cur = [g("2026-12-22", "Puzzle", 56), g("2026-12-22", "Action", 40), g("2026-12-22", "Card", 104), g("2026-12-22", "Unknown", 50)];
    expect(genreTotals(cur)[0]).toEqual({ genre: "Card", games: 104, share: 0.52 });
    expect(genreTotals(cur).find((x) => x.genre === "Puzzle")).toEqual({ genre: "Puzzle", games: 56, share: 0.28 });
    expect(genreTakeaway(cur, [])).toMatchObject({ genre: "Card", share: 0.52, change: null, prevDays: 0 });
    const prev = [g("2026-12-15", "Card", 96), g("2026-12-15", "Puzzle", 104)];
    expect(genreTakeaway(cur, prev)!.change).toBeCloseTo(4);
  });
  it("ignores unknown genres in the takeaway", () => {
    expect(genreTakeaway([g("2026-12-22", "Unknown", 150), g("2026-12-22", "Card", 10)], [])!.genre).toBe("Card");
  });
  it("buckets weeks from Monday and keeps empty buckets", () => {
    expect(bucket("2026-12-23", "week")).toBe("2026-12-21");
    expect(bucket("2026-12-23", "month")).toBe("2026-12");
    const rows = releaseBuckets([{ day: "2026-12-02", store_id: "x", kind: "store_released", genre: "Puzzle", n: 3, charted: 0 }],
      ["store_released"], "2026-12-01", "2026-12-03", "day");
    expect(rows).toEqual([{ name: "2026-12-01", store_released: 0 }, { name: "2026-12-02", store_released: 3 }, { name: "2026-12-03", store_released: 0 }]);
  });
  it("rank performance: best is the lowest number; volatility needs two moves", () => {
    const p = rankPerf([{ chart_id: "c", obs_date: "2026-12-01", rank: 12 }, { chart_id: "c", obs_date: "2026-12-02", rank: 4 }, { chart_id: "c", obs_date: "2026-12-03", rank: 60 }]);
    expect(p).toMatchObject({ best: 4, worst: 60, top10: 1, top50: 2, top100: 3, latest: 60, days: 3 });
    expect(p!.volatility).toBeCloseTo(32);
    expect(rankPerf([{ chart_id: "c", obs_date: "2026-12-01", rank: 3 }])!.volatility).toBeNull();
  });
  it("never divides by zero in change text", () => {
    expect(changeText(3, 0, "releases")).toMatch(/none in the previous/);
    expect(changeText(6, 4, "releases")).toMatch(/50% more/);
  });
  it("keeps different definitions and periods in separate groups", () => {
    const base = { metric_id: 1, metric_type: "revenue", unit: "USD", value: 1, data_class: "estimated", country: null, platform: null, genre_label: null,
      game_name: null, source_name: "S", report_title: "", source_url: "", publication_date: null, methodology: "", limitations: "", market_scope: "" };
    const rows = [
      { ...base, metric_name: "Net IAP", period_start: "2026-11-01", period_end: "2026-11-30" },
      { ...base, metric_name: "Net IAP", period_start: "2026-11-01", period_end: "2026-11-30" },
      { ...base, metric_name: "Net IAP", period_start: "2026-01-01", period_end: "2026-11-30" },
      { ...base, metric_name: "Consumer spending", period_start: "2026-11-01", period_end: "2026-11-30" },
    ] as ExtRow[];
    expect(externalGroups(rows).map((x) => x.rows.length)).toEqual([2, 1, 1]);
  });
});
