import { describe, expect, it } from "vitest";
import { parseTrendsCsv, splitCsvLine } from "./trendsCsv";

const CLASSIC = `Category: Games

Week,merge game: (Worldwide),idle game: (Worldwide)
2025-12-21,45,<1
2025-12-28,100,3
2026-01-04,,7
`;

describe("Google Trends CSV", () => {
  it("reads the classic weekly export without inventing values", () => {
    const p = parseTrendsCsv(CLASSIC);
    expect(p.granularity).toBe("week");
    expect(p.category).toBe("Games");
    expect(p.series.map((s) => [s.keyword, s.region, s.country, s.points])).toEqual([
      ["merge game", "Worldwide", "ww", 2], ["idle game", "Worldwide", "ww", 3]]);
    expect(p.skipped).toBe(1);                       // the empty cell is skipped, not set to 0
    expect(p.metrics).toHaveLength(5);
    const lt = p.metrics.find((m) => m.keyword === "idle game" && m.period_start === "2025-12-21")!;
    expect(lt).toMatchObject({ value: 1, value_qualifier: "less_than", unit: "index_0_100", data_class: "derived" });
    expect(p.metrics[0]).toMatchObject({ period_start: "2025-12-21", period_end: "2025-12-27", metric_type: "search_interest" });
    expect(p.lastDate).toBe("2026-01-10");
  });

  it("reads monthly and quoted 'Time' exports and maps tracked countries", () => {
    const m = parseTrendsCsv(`Month,puzzle game: (Germany)\n2024-01,50\n2024-02,61\n`);
    expect(m.granularity).toBe("month");
    expect(m.metrics[1]).toMatchObject({ period_start: "2024-02-01", period_end: "2024-02-29", country: "de" });
    const t = parseTrendsCsv(`"Time","gacha"\n"2026-01-01","10"\n"2026-01-02","12"\n`);
    expect(t.granularity).toBe("day");
    expect(t.series[0]).toMatchObject({ keyword: "gacha", region: null, country: null });
    expect(t.metrics[0].market_scope).toContain("region not stated");
  });

  it("refuses files that are not a Trends time series or hold impossible values", () => {
    expect(() => parseTrendsCsv("a,b\n1,2")).toThrow(/Interest over time/);
    expect(() => parseTrendsCsv("Week,x: (Worldwide)\n2026-01-04,120")).toThrow(/above 100/);
    expect(() => parseTrendsCsv("Week,x: (Worldwide)\n2026-01-04,high")).toThrow(/Unexpected value/);
    expect(() => parseTrendsCsv("Week,x: (Worldwide)\n")).toThrow(/no data rows/);
  });

  it("splits quoted CSV cells", () => {
    expect(splitCsvLine('"a, b","c""d",e')).toEqual(["a, b", 'c"d', "e"]);
  });
});
