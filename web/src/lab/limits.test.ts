import { describe, expect, it } from "vitest";
import { decode, type AtlasRaw } from "../lib/atlas";
import { critique } from "./critique";
import { CORE, NEVER_CORE } from "./design";
import { effortOf, makeCtx, midDays, type OppRow } from "./engine";
import { ACTIONS, change, compose, constraintsOf, FREE, generate, request, SMALL, specOf, tighten, verify, type Action } from "./generate";
import { rank, variety, EXPLORE, type Taste } from "../taste/rank";
import { pool } from "../taste/store";
import { DEFAULT_PROFILE, type Concept, type Constraints, type Profile } from "./types";

// an invented market, only for these tests
const KEYS = [...Object.keys(CORE), ...NEVER_CORE, ...new Set(Object.values(CORE).map((m) => m.loop))];
const games = Object.keys(CORE).flatMap((k, n) => Array.from({ length: 6 }, (_, i): AtlasRaw["games"][number] => [n * 10 + i + 1, n % 4, [KEYS.indexOf(k)], [], [0], [], i + 1, null]));
const ctx = makeCtx(decode({ traits: KEYS, genres: ["genre_puzzle", "genre_action", "genre_strategy", "genre_simulation"], stores: ["apple_app_store"], markets: [], games, lists: {}, rules: [], same_tag: [], map: null, groups: [] }, { games: games.map((g) => [g[0], `Game ${g[0]}`, null, "Dev", null, []]) }, "2026-12-24T18:00:00Z"), (k) => k.replace(/^genre_|^loop_/, "").replaceAll("_", " "), [] as OppRow[]);
const ACTS = Object.keys(ACTIONS) as Action[], DAYS = [1, 3, 7, 14];
const slowBeginner: Profile = { ...DEFAULT_PROFILE, experience: "beginner" };
const q = (c: Partial<Constraints>, profile: Profile = DEFAULT_PROFILE, seed = 5) => request({ profile, seed, constraints: { ...FREE, ...c } });
const idea = (genre: string, main: string, second: string | null, supports: string[] = [], theme = "museum") => compose(ctx, { genre, main, second, supports, theme }, q({}));
/** small, middling and far too big for any of the limits */
const BASES: Concept[] = [idea("genre_arcade", "stacking", null), idea("genre_puzzle", "merge", "tower_defense", ["roguelike"]), idea("genre_puzzle", "block_placement", "idle", ["collection", "unlockables"]), idea("genre_action", "pvp_realtime", "deck_building", ["leaderboards", "skill_tree"]), idea("genre_racing", "driving", "simulation_tycoon", ["quests_missions"])];
const mid = (x: Concept, p: Profile) => { const s = specOf(x.design); return midDays(effortOf(s.main, s.second, s.supports, p), p); };

describe("limits stay in force whatever is done to an idea", () => {
  for (const max of DAYS) for (const profile of [DEFAULT_PROFILE, slowBeginner]) it(`${max} days, ${profile.experience}: every change of every idea`, () => {
    for (const b of BASES) for (const a of ACTS) for (const locked of [[], ["main"], ["second", "supports"], ["title", "main", "second", "genre", "theme", "supports"]] as Concept["locked"][]) {
      const base = { ...b, locked }, before = JSON.stringify(base), r = change(ctx, base, a, q({ maxDays: max }, profile));
      for (const x of r.concepts) { expect(mid(x, profile), `${a} ${b.design.main}`).toBeLessThanOrEqual(max); expect(verify(specOf(x.design), q({ maxDays: max }, profile))).toEqual([]); expect(x.origin.limits?.maxDays).toBe(max); expect(x.design.main).not.toBe(x.design.second); }
      expect(JSON.stringify(base)).toBe(before);                             // the original is never touched
      if (!r.concepts.length) expect(r.blocked.length, `${a} ${b.design.main} gives a reason`).toBeGreaterThan(0);
    }
  }, 20_000);
  it("never raises art, server, multiplayer, 2D or one-finger limits either", () => {
    const small: Partial<Constraints> = { maxDays: 7, maxArt: 1, noBackend: true, noMultiplayer: true, offline: true, oneFinger: true, twoD: true };
    for (const b of BASES) for (const a of ACTS) for (const x of change(ctx, b, a, q(small)).concepts) expect(verify(specOf(x.design), q(small)), `${a} ${b.design.main}`).toEqual([]);
  });
  it("says which limit stops a change and how far it would have to give way", () => {
    const b = BASES[1], r = change(ctx, b, "theme", q({ maxDays: 3 })); expect(r.concepts).toEqual([]);
    const d = r.blocked.find((x) => x.limit === "days")!; expect(d.text).toMatch(/3/); expect(d.need!.maxDays).toBeGreaterThan(3);
    // only when the user agrees, and only as far as agreed
    const ok = change(ctx, b, "theme", { ...q({ maxDays: 3 }), constraints: { ...FREE, maxDays: 3, ...d.need } }); expect(ok.concepts).toHaveLength(1); expect(mid(ok.concepts[0], DEFAULT_PROFILE)).toBeLessThanOrEqual(d.need!.maxDays!);
  });
  it("offers a change that does fit", () => { const r = change(ctx, BASES[1], "theme", q({ maxDays: 5 })); expect(r.instead).toBeTruthy(); expect(change(ctx, BASES[1], r.instead!, q({ maxDays: 5 })).concepts.length).toBeGreaterThan(0); });
  it("nothing fits into one day, and it says so instead of stretching the day", () => { const r = generate(ctx, q({ maxDays: 1 })); expect(r.concepts).toEqual([]); expect(r.blocked[0].limit).toBe("days"); });
  it("a lock cannot smuggle in what a limit forbids", () => {
    const b = { ...BASES[3], locked: ["main"] as Concept["locked"] }, r = change(ctx, b, "alternatives", q({ noBackend: true })); expect(r.concepts).toEqual([]); expect(r.blocked.map((x) => x.limit)).toContain("server");
    const less = change(ctx, { ...BASES[1], locked: ["main"] }, "less", q({})); expect(less.concepts).toEqual([]); expect(less.blocked[0].limit).toBe("lock");
  });
  it("the three other directions of a check keep the limits too", () => { for (const max of DAYS) for (const b of BASES) for (const x of critique(ctx, b, { profile: DEFAULT_PROFILE, country: "", constraints: { ...FREE, maxDays: max }, seed: 3 }).alternatives) expect(mid(x, DEFAULT_PROFILE)).toBeLessThanOrEqual(max); });
  it("a preset can only make limits stricter", () => { const t = tighten({ ...FREE, maxDays: 3, maxArt: 1 }, SMALL); expect(t.maxDays).toBe(3); expect(t.maxArt).toBe(1); expect(t.offline).toBe(true); expect(tighten({ ...FREE, offline: true }, { offline: false }).offline).toBe(true); });
  it("everything generated from a profile keeps the days of the profile", () => { for (const d of DAYS) { const p = { ...DEFAULT_PROFILE, prototypeDays: d }; for (const mode of ["fusion", "constraints", "surprise", "transfer"] as const) for (const x of generate(ctx, request({ profile: p, mode, seed: d })).concepts) { expect(mid(x, p)).toBeLessThanOrEqual(d); expect(x.origin.limits).toEqual(constraintsOf(p)); } } });
});

describe("personal suggestions", () => {
  const none: Taste = { on: true, model: null, af: new Map(), near: null, blocked: [], known: new Set(), stated: () => null, learned: false };
  for (const max of DAYS) it(`${max} days: no suggestion runs over the limit, whatever the taste`, () => {
    const p = { ...DEFAULT_PROFILE, prototypeDays: max }, af = new Map([["mech:pvp_realtime", { value: 1, n: 50, ids: [1] }], ["mech:base_building", { value: 1, n: 50, ids: [1] }]]);
    for (const explore of Object.keys(EXPLORE) as (keyof typeof EXPLORE)[]) for (const x of rank(pool(ctx, p, 3), p, { ...none, af, learned: true }, 8, explore)) expect(mid(x.c, p)).toBeLessThanOrEqual(max);
  });
  it("a strong taste does not fill the list with one thing, and 'experimental' is at least as varied as 'familiar'", () => {
    const p = { ...DEFAULT_PROFILE, prototypeDays: 14 }, cs = pool(ctx, p, 9), main = cs[0].design.main, t = { ...none, af: new Map([[`mech:${main}`, { value: 1, n: 50, ids: [1] }]]), learned: true }, by = (m: keyof typeof EXPLORE) => rank(cs, p, t, 6, m).map((x) => x.c);
    const near = variety(by("familiar")), far = variety(by("experimental")); expect(near.mechanics).toBeGreaterThan(3); expect(far.unlike).toBeGreaterThanOrEqual(near.unlike - 0.02);
    const xs = by("balanced").map((c) => `${c.design.main}|${c.design.second}`); expect(new Set(xs).size).toBe(xs.length);
  });
});
