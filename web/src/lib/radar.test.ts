import { expect, test } from "vitest";
import { byBand, comparableHistory, competitionLevel, difficulty, evidenceRisk, matches, measured, weightsOk, type Filters, type Opp, type Snapshot } from "./radar";

const F: Filters = { genre: "", subgenre: "", mechanic: "", theme: "", loop: "", difficulty: "", team: "", coverage: "", confidence: "", competition: "", status: "" };
const O = (p: Partial<Opp> = {}) => ({
  opp_key: "k", items: ["merge"], traits: ["merge", "fantasy"], genres: ["genre_puzzle"], core_loop: "loop_x", demand: 70, competition: 60, momentum: null, needs: null,
  comparable: 50, novelty: null, feasibility: 80, coverage: 60, contribution: 30, demand_low: 60, demand_high: 75, band: "60-80", status: "early_signal", confidence: "low",
  feas_scope: "M", quality: { classification: { level: "medium", confirmed_share: 0.6, verified_games: 0 }, sample: { level: "low", games: 10, single_game_driven: false } }, ...p,
}) as Opp;

test("unmeasured components are never drawn as zero", () => {
  expect(measured(O()).map((x) => x.name)).toEqual(["Demand", "Low competition", "Similar games", "Feasibility"]);
  expect(measured(O({ novelty: 0 })).find((x) => x.name === "Novelty")?.value).toBe(0);
});
test("unknown values never pass a filter", () => {
  expect(difficulty(O({ feasibility: null }))).toBeNull();
  expect(competitionLevel(O({ competition: null }))).toBeNull();
  expect(matches(O({ feasibility: null }), { ...F, difficulty: "easy" })).toBe(false);
  expect(matches(O({ feas_scope: null }), { ...F, team: "L" })).toBe(false);
  expect(matches(O(), { ...F, theme: "fantasy", genre: "genre_puzzle", loop: "loop_x", team: "M", coverage: "60" })).toBe(true);
  expect(matches(O(), { ...F, confidence: "medium" })).toBe(false);
});
test("different evidence coverage is not mixed in one ranking", () => {
  const g = byBand([O({ opp_key: "a", band: "50-60", contribution: 90 }), O({ opp_key: "b" }), O({ opp_key: "c", band: "80-100", contribution: 10 }), O({ opp_key: "d", contribution: 40 }), O({ opp_key: "e", band: null })]);
  expect(g.map((x) => [x.band, x.rows.map((r) => r.opp_key)])).toEqual([["80-100", ["c"]], ["60-80", ["d", "b"]], ["50-60", ["a"]], ["none", ["e"]]]);
});
test("evidence risk needs a demand range and grows with less evidence", () => {
  expect(evidenceRisk(O({ demand_low: null }))).toBeNull();
  expect(evidenceRisk(O())).toBe(40);
  expect(evidenceRisk(O({ coverage: 50 }))!).toBeGreaterThan(40);
});
test("history never joins different algorithms or weights", () => {
  const s = (d: string, a: string, c: number, cohort = "x") => ({ calc_date: d, algorithm_version: a, config_version: c, sources: { cohort } }) as Snapshot;
  const h = comparableHistory([s("1", "score1", 1), s("2", "score1", 2), s("3", "score1", 2, "y")]);
  expect([h.rows.length, h.other, h.cohortChanged]).toEqual([2, 1, true]);
  // score2 only changed how momentum is measured: joined while neither has a momentum value, split afterwards
  const v = (d: string, a: string, momentum: number | null) => ({ calc_date: d, algorithm_version: a, config_version: 1, momentum, sources: {} }) as Snapshot;
  expect(comparableHistory([v("1", "score1", null), v("2", "score2", null)]).rows.length).toBe(2);
  expect(comparableHistory([v("1", "score1", 60), v("2", "score2", 70)]).rows.length).toBe(1);
  expect(comparableHistory([]).rows).toEqual([]);
});
test("weights must add up to 100", () => {
  const w = { demand: 25, competition: 20, momentum: 15, needs: 15, comparable: 10, novelty: 10, feasibility: 5 };
  expect(weightsOk(w)).toBe(true);
  expect(weightsOk({ ...w, demand: 30 })).toBe(false);
  expect(weightsOk({ ...w, demand: 45, needs: -5 })).toBe(false);
});
