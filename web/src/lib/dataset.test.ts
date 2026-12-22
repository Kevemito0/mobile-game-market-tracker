import { describe, expect, it } from "vitest";
import { datasetCounts, parseDatasetCsv, parseDatasetJson } from "./dataset";

describe("dataset files", () => {
  it("passes JSON through and refuses other schemas", () => {
    const d = parseDatasetJson(JSON.stringify({ schema_version: 1, retrieved_on: "2026-12-22",
      sources: [{ id: "a", provider: "P", url: "https://x.test/r", scope: "s" }], game_metrics: [{ title: "G" }] }));
    expect(datasetCounts(d)).toEqual({ sources: 1, game_metrics: 1, market_metrics: 0, benchmarks: 0, releases: 0 });
    expect(() => parseDatasetJson("{\"schema_version\": 2, \"sources\": []}")).toThrow(/schema_version/);
    expect(() => parseDatasetJson("nope")).toThrow(/JSON/);
  });

  it("converts CSV rows without inventing values", () => {
    const csv = [
      "section,source_url,provider,published_on,scope,title,metric,value,unit,rank,period_start,period_end,platforms,status,region",
      "game,https://a.test/1,AppMagic via Site,2026-12-08,Worldwide downloads,Game A,estimated_downloads,\"33,300,000\",downloads,1,2026-11-01,2026-11-30,,,",
      "game,https://a.test/1,AppMagic via Site,2026-12-08,Worldwide downloads,Game B,estimated_downloads,100,downloads,2,2026-11-01,2026-11-30,,,",
      "release,https://b.test/2,Publisher,,Official news,Game C,,,,,,,iOS;Android,announced_date,Global",
    ].join("\n");
    const d = parseDatasetCsv(csv, "2026-12-22");
    expect(d.sources).toHaveLength(2);
    expect(d.sources[1]).not.toHaveProperty("published_on");          // not stated stays absent
    expect(d.game_metrics[0]).toMatchObject({ title: "Game A", value: 33300000, rank: 1, source_id: "s1" });
    expect(d.release_discovery[0]).toMatchObject({ title: "Game C", platforms: ["iOS", "Android"], source_ids: ["s2"] });
    expect(d.release_discovery[0]).not.toHaveProperty("release_date");
  });

  it("rejects unknown columns, sections and non-numbers", () => {
    expect(() => parseDatasetCsv("section,source_url,provider,scope,colour\ngame,u,p,s,red", "2026-12-22")).toThrow(/Unknown column/);
    expect(() => parseDatasetCsv("section,source_url,provider,scope\nweird,u,p,s", "2026-12-22")).toThrow(/section/);
    expect(() => parseDatasetCsv("section,source_url,provider,scope,value\ngame,u,p,s,lots", "2026-12-22")).toThrow(/not a number/);
  });
});
