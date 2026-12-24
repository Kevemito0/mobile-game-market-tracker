import { describe, expect, it } from "vitest";
import { byDay, daysUntil, evidenceText, parseGames, pilotAdvice, projectBytes, reviewPayload, share, type PilotRow, type ReviewCard } from "./health";

const pilot = (p: Partial<PilotRow>): PilotRow => ({ genre: "Puzzle", readings: 2, entries: 200, games: 110, new: 30, failures: 0, described: 0, classified: 0, ranked_too: 0, ...p });
const s = (attr_key: string) => ({ attr_key, label: attr_key, dimension: "mechanic", official: false, methods: null, confidence: null, evidence: null });
const card: ReviewCard = { app_id: 7, purpose: "random", reason: null, position: 1, store_id: "google_play", name: "G", icon: null, genre: null, lang: null, description: null, suggestions: [s("merge"), s("idle")] };

describe("data health", () => {
  it("projects at today's speed and says how long a mark is away", () => {
    const st = { bytes: 100, per_day: 2, limit_bytes: 200 };
    expect(projectBytes(st, 30)).toBe(160);
    expect(daysUntil(st, 75)).toBe(25);
    expect(daysUntil(st, 40)).toBe(0);
    expect(daysUntil({ ...st, per_day: 0 }, 75)).toBeNull();
  });
  it("has no share for an empty group", () => {
    expect(share(["x", 0, 0], 2)).toBeNull();
    expect(share(["x", 4, 1], 2)).toBe(25);
  });
  it("groups new games by day without inventing empty days", () => {
    expect(byDay([["2026-12-24", "ranking", 2], ["2026-12-22", "odd", 1], ["2026-12-22", "other", 3]], ["ranking"])).toEqual([{ day: "2026-12-22", rest: 4 }, { day: "2026-12-24", ranking: 2 }]);
  });
  it("gives no advice on a genre list after one reading", () => {
    expect(pilotAdvice(pilot({ readings: 1, new: 90 }))).toBe("waiting");
    expect([30, 10, 2].map((n) => pilotAdvice(pilot({ new: n })))).toEqual(["continue", "reduce", "stop"]);
  });
});

describe("quick review", () => {
  it("shows the words, never a similarity number", () => {
    expect(evidenceText("Store text mentions “pet”: “Cats to pet.”")).toBe("In the text: “Cats to pet.”");
    expect(evidenceText("“Cat Ark” — closest to: build (similarity 0.37, +0.13 above this attribute's median)")).not.toMatch(/0\.37/);
  });
  it("sends only given answers and is complete only when all are answered", () => {
    expect(reviewPayload(card, { merge: "approve" }, ["fishing", "merge"], true)).toEqual({ app_id: 7, action: "done", complete: false, decisions: [{ attr_key: "merge", decision: "approve" }, { attr_key: "fishing", decision: "add" }] });
    expect(reviewPayload(card, { merge: "approve", idle: "unknown" }, [], true).complete).toBe(false);
    expect(reviewPayload(card, { merge: "approve", idle: "reject" }, ["fishing"], false, { merge: "main", idle: "main", fishing: "supporting" }).decisions).toEqual([{ attr_key: "merge", decision: "approve", role: "main" }, { attr_key: "idle", decision: "reject" }, { attr_key: "fishing", decision: "add", role: "supporting" }]);
    expect(reviewPayload(card, { merge: "approve", idle: "reject" }, [], true).complete).toBe(true);
    expect(reviewPayload(card, { merge: "approve", idle: "reject" }, [], false).complete).toBe(false);
  });
});

describe("game files", () => {
  it("keeps the original columns and adds the matching ones", () => {
    expect(parseGames('\uFEFFApp Name,Installs,App_ID\n"Gem, Quest","1,2 Mio.",com.a.b\n', false)).toEqual([{ "App Name": "Gem, Quest", title: "Gem, Quest", Installs: "1,2 Mio.", App_ID: "com.a.b", package_name: "com.a.b" }]);
    expect(parseGames('[{"name":"A","apple_id":123456}]', true)).toEqual([{ name: "A", title: "A", apple_id: "123456" }]);
  });
  it("refuses files it cannot use", () => {
    expect(() => parseGames("a,b\n1,2", false)).toThrow(/title/);
    expect(() => parseGames("title,b\n1", false)).toThrow(/Row 2/);
    expect(() => parseGames("{}", true)).toThrow(/list of games/);
  });
});
