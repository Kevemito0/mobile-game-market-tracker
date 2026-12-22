import { describe, expect, it } from "vitest";
import { extractSummary, matchLoops } from "./profile";

describe("extractSummary", () => {
  it("keeps the first sentences word for word", () => {
    const t = "Tidy up messy rooms! Sort every item into its place and relax. Hundreds of levels.\n\n• Feature one\n• Feature two";
    expect(extractSummary(t, 80)).toBe("Tidy up messy rooms! Sort every item into its place and relax.");
  });
  it("skips headings and bullet lines", () => {
    const t = "★★★ NEW SEASON ★★★\n• Bullet\nBuild your village and raid other players to win loot.";
    expect(extractSummary(t)).toBe("Build your village and raid other players to win loot.");
  });
  it("returns null for missing or tiny text", () => {
    expect(extractSummary(null)).toBeNull();
    expect(extractSummary("Fun!")).toBeNull();
  });
  it("cuts long sentences at a word", () => {
    const s = extractSummary("word ".repeat(100), 50)!;
    expect(s.length).toBeLessThanOrEqual(51);
    expect(s.endsWith("…")).toBe(true);
  });
});

describe("matchLoops", () => {
  const templates = [
    { tag_key: "merge", label: "Merge", steps: ["a", "b"], note: null },
    { tag_key: "match3", label: "Match-3", steps: ["a", "b"], note: null },
    { tag_key: "match 3", label: "Match-3", steps: ["a", "b"], note: null },
  ];
  it("prefers verified mechanics and never repeats a template", () => {
    const tags = [{ tag: "Match 3", tag_key: "match 3", source: "google_play_tag" }, { tag: "Merge", tag_key: "merge", source: "google_play_tag" }];
    const got = matchLoops(tags, ["match3"], templates);
    expect(got.map((g) => [g.template.label, g.basis])).toEqual([["Match-3", "verified_mechanic"], ["Merge", "store_tag"]]);
  });
  it("gives nothing without a matching tag", () => {
    expect(matchLoops([{ tag: "Shooter", tag_key: "shooter", source: "x" }], [], templates)).toEqual([]);
  });
});
