import { describe, expect, it } from "vitest";
import { reasons, type Company } from "./health";
const c = (o: Partial<Company>) => ({ games: 5, charted: 0, top25: 0, new_charted: 0, countries: [], ...o }) as Company;
describe("reasons to look at a developer", () => {
  it("are counts of our own data", () => {
    expect(reasons(c({ games: 1, charted: 1, top25: 1, new_charted: 1, countries: ["us", "gb", "de", "fr", "es", "it"] }))).toEqual(["Its only game we know reached a top 25", "1 new game on a ranking", "seen in 6 countries"]);
    expect(reasons(c({}))).toEqual([]);
  });
  it("never speak of size, staff or independence", () => {
    for (const games of [1, 2, 3, 9]) expect(reasons(c({ games, charted: games, top25: games, new_charted: 2, countries: Array(9).fill("us") })).join(" ")).not.toMatch(/indie|small|studio|independent/i);
  });
});
