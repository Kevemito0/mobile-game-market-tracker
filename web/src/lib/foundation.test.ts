import { describe, expect, it } from "vitest";
import main from "../main.tsx?raw";
import { hasIcon } from "../components/Icon";
import { ALL_PAGES, activeItem, NAV, TABS } from "./nav";
import { GLOSSARY } from "./glossary";
import { distance, docsFrom, norm, prepare, search } from "./search";
import briefing from "../../../tracker/briefing.py?raw";
import { bothTimes, CALC, chartSource, freshness, OBSERVATION, sourceStamp, whyDifferent } from "./sources";
import { homeOrder, WIDGETS } from "./workspace";


const docs = import.meta.glob("../../../docs/*.md");
const routes = [...main.matchAll(/path="([^"]+)"/g)].map((m) => m[1]);

describe("navigation", () => {
  it("has every page once, with a route and an icon", () => {
    expect(new Set(ALL_PAGES.map((p) => p.to)).size).toBe(ALL_PAGES.length);
    expect(new Set(ALL_PAGES.map((p) => p.label.toLowerCase())).size).toBe(ALL_PAGES.length);
    for (const p of ALL_PAGES) { expect(routes, p.to).toContain(p.to.split("?")[0]); expect(hasIcon(p.icon), p.icon).toBe(true); }
    expect(NAV.map((g) => g.label)).toEqual(["Home", "Discover", "Market", "Intelligence", "Game Idea Lab", "Research", "System"]);
    expect(TABS.length).toBeLessThanOrEqual(5);
  });
  it("keeps every address that worked before", () => {
    for (const r of ["/", "/rankings", "/game/:appId", "/trends", "/trend-radar", "/explorer", "/watchlist", "/status", "/health", "/developers", "/review", "/guide", "/reports", "/reports/import", "/opportunities", "/more", "/market",
      "/turkiye", "/play", "/new", "/calendar", "/games", "/genres", "/genres/:genre", "/reports/matches", "/intelligence", "/mechanics", "/market-gaps", "/radar", "/analytics", "/analytics/:tab"]) expect(routes).toContain(r);
  });
  it("leaves no page without a way to it", () => {
    const direct = new Set(ALL_PAGES.map((p) => p.to.split("?")[0]));
    const inside = new Set(["/more", "*", "/game/:appId", "/genres/:genre", "/analytics/:tab", "/reports/matches"]);
    for (const m of main.matchAll(/path="([^"]+)" element=\{<Navigate/g)) inside.add(m[1]);
    expect(routes.filter((r) => !direct.has(r) && !inside.has(r))).toEqual([]);
  });
  it("marks exactly one item for an address", () => {
    expect(activeItem("/radar", "")).toBe("/radar");
    expect(activeItem("/radar", "?tab=research")).toBe("/radar?tab=research");
    expect(activeItem("/reports/import", "")).toBe("/reports/import");
    expect(activeItem("/genres/Puzzle", "")).toBe("/genres");
    expect(activeItem("/game/5", "")).toBe("/games");
    expect(activeItem("/", "")).toBe("/");
    expect(activeItem("/nope", "")).toBeNull();
  });
});

describe("search", () => {
  const ix = prepare(docsFrom({ games: [[20268, "HIRT HAYATI: Sıfırdan Zengin", null, "Emre Pece", "Simulation", ["apple_app_store"]], [2, "Dragon Ball Legends", "ドラゴンボール レジェンズ", "Bandai", "Action", ["apple_app_store"]], [3, "Clash Royale", "部落冲突:皇室战争", "Supercell", "Strategy", ["google_play"]], [4, "Royal Match", null, "Dream Games", "Puzzle", []]],
    companies: [[9, "Supercell", 5]], traits: [["merge", "Merging", "mechanic", 60, "merge | fusion"], ["genre_puzzle", "Puzzle", "genre", 0, null]] }));
  const first = (q: string) => Object.values(search(ix, q)).flat().sort((a, b) => b.score - a.score)[0]?.doc.title;
  it("finds parts of names without accents, in other languages and with typos", () => {
    expect(first("sifirdan zengin")).toContain("HIRT");
    expect(first("SIFIRDAN")).toContain("HIRT");
    expect(first("hayatı")).toContain("HIRT");
    expect(first("ドラゴン")).toBe("Dragon Ball Legends");
    expect(first("皇室")).toBe("Clash Royale");
    expect(first("clsah royal")).toBe("Clash Royale");
    expect(first("supercel")).toBe("Supercell");
    expect(first("fusion")).toBe("Merging");
    expect(first("glossary")).toBe("Guide");
  });
  it("does not invent a match", () => { expect(Object.values(search(ix, "zzqqxx")).flat()).toEqual([]); expect(Object.values(search(ix, "  ")).flat()).toEqual([]); });
  it("measures typos", () => { expect(distance("clash", "clsah", 2)).toBe(1); expect(distance("a", "abcdef", 2)).toBe(3); expect(norm("İSTANBUL Ölüm: 2")).toBe("istanbul olum 2"); });
  it("is fast enough to run on every key press", () => {
    const big = prepare(docsFrom({ games: Array.from({ length: 4000 }, (_, i) => [i, `Game number ${i} of the lost kingdom`, "Другое имя | 別の名前", "Dev", "Puzzle", []]), companies: [], traits: [] }));
    const t = performance.now(); search(big, "kingdon lots"); expect(performance.now() - t).toBeLessThan(400);
  });
});

describe("sources", () => {
  const tr = { store_id: "apple_app_store", country: "tr", chart_type: "top_free", expected_depth: 100, is_ranking: true, source_id: "apple_itunes_rss_legacy" };
  // app_id 20268, Apple ID 6847774985: position 2 on this list, read 2026-12-24 10:16:22 UTC
  it("names the exact list behind the 20268 position", () => {
    const s = chartSource(tr);
    expect(s.original).toBe("https://itunes.apple.com/tr/rss/topfreeapplications/limit=100/genre=6014/json");
    expect(s.check?.url).toBe("https://apps.apple.com/tr/iphone/charts/6014?chart=top-free");
    expect(s.type).toBe("Top Free Games"); expect(s.device).toMatch(/^iPhone/); expect(s.kind).toBe("ranking");
    const t = bothTimes("2026-12-24T10:16:22+00:00", "en-GB", "Europe/Istanbul");
    expect(t.utc).toBe("24 Dec 2026, 10:16:22 UTC"); expect(t.local).toBe("24 Dec 2026, 13:16:22");
  });
  it("explains why a phone can differ, without claiming which reason it was", () => {
    expect(whyDifferent(tr).map((w) => w.title)).toEqual(["Country", "Games or Apps", "iPhone or iPad", "Time"]);
    expect(whyDifferent({ ...tr, store_id: "taptap_cn", chart_type: "hot" }).some((w) => /Apple/.test(w.text))).toBe(false);
  });
  it("offers no comparison page where the store has none", () => { expect(chartSource({ ...tr, chart_type: "top_grossing" }).check).toBeNull(); expect(chartSource({ ...tr, chart_type: "new_releases", is_ranking: false }).kind).toBe("release list"); });
  it("never converts Apple's own time stamp", () => { expect(sourceStamp("2026-12-24T02:16:25-07:00", "apple_app_store")!.text).toBe("2026-12-24 02:16:25-07:00"); });
  it("never calls a stored position live", () => {
    for (const o of Object.values(OBSERVATION)) expect(o.label.toLowerCase()).not.toMatch(/live|current|now/);
    expect(freshness("2026-12-24T10:00:00Z", Date.parse("2026-12-24T16:00:00Z")).label).toBe("Last read 6 hours ago");
    expect(freshness("2026-12-20T10:00:00Z", Date.parse("2026-12-24T16:00:00Z")).tone).toBe("warn");
    expect(freshness(null).tone).toBe("none");
  });
});

describe("links from sources and briefing", () => {
  it("lead to pages and documents that exist", () => {
    for (const [k, c] of Object.entries(CALC)) { expect(routes, k).toContain(c.to.split("?")[0]); expect(Object.keys(docs).map((d) => d.split("/").pop()), k).toContain(c.doc.split("#")[0]); }
    for (const m of briefing.matchAll(/"to": f?"(\/[a-z-]*)/g)) expect(routes, m[1]).toContain(m[1]);
  });
});

describe("home and glossary", () => {
  it("keeps the saved order, adds new parts and drops unknown ones", () => {
    expect(homeOrder({}).map((o) => o.key)).toEqual(WIDGETS.map((w) => w.key));
    const o = homeOrder({ home: ["health", "movers", "gone", "movers"], hidden: ["movers"] });
    expect(o.length).toBe(WIDGETS.length); expect(o.find((x) => x.key === "movers")!.on).toBe(false);
    expect(o.findIndex((x) => x.key === "health")).toBeLessThan(o.findIndex((x) => x.key === "movers"));
  });
  it("explains all required terms", () => { expect(GLOSSARY.map((g) => g.key).sort()).toEqual(["acceleration", "bayesian", "bias", "concentration", "confidence", "coverage", "ewma", "hhi", "interval", "lift", "momentum", "support"]); });
});

const pageFiles = import.meta.glob("../pages/**/*.tsx", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
describe("page titles", () => {
  it("are the same words as in the menu", () => {
    const titles = new Set(Object.values(pageFiles).flatMap((s) => [...s.matchAll(/<Page title="([^"]+)"/g)].map((m) => m[1])));
    const missing = ALL_PAGES.filter((p) => !p.to.includes("?") && p.label !== "Türkiye" && p.label !== "Google Play" && p.label !== "Genre Evidence").map((p) => p.label).filter((l) => !titles.has(l));
    expect(missing).toEqual([]);
  });
});
