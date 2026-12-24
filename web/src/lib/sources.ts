// Where every number comes from, in plain words. The source inspector (components/SourceInspector.tsx) shows it.
// Rule: a stored position is always "last observed at …". It is never called live: we read each list once or twice a day.
import type { Chart } from "./data";
import { CHINA_STORES, countryName, storeName } from "./format";

export type SourceTarget =
  | { kind: "rank"; chartId: string; appId?: number; name?: string; rank?: number | null; day?: string; mode?: "latest" | "best" | "past" }
  | { kind: "calc"; topic: CalcTopic; title: string; at?: string | null; version?: string | null; facts?: [string, string][]; to?: string }
  | { kind: "editorial"; title: string; country: string; url: string; collectedAt: string; position?: number | null };

const PAGE = "https://apps.apple.com";
const FEED: Record<string, string> = { top_free: "topfreeapplications", top_paid: "toppaidapplications", top_grossing: "topgrossingapplications", new_releases: "newapplications" };
// Each TapTap ranking page shows four of its charts side by side.
const TAPTAP: Record<string, string> = { hot: "download", new: "download", pop: "download", reserve: "download", sell: "sell", action: "sell", exclusive: "sell", in_app_event_reserve: "sell" };
const NINE: Record<string, string> = { daily: "/rank/", weekly: "/rank/week/", monthly: "/rank/month/" };

export interface ChartSource {
  provider: string; method: string; country: string; device: string; category: string; type: string; depth: string; kind: "ranking" | "release list";
  /** the address our collector reads */
  original: string | null;
  /** a page of the store itself where a person can compare today's order */
  check: { url: string; note: string } | null;
}

/** Everything fixed about a list: provider, address, device, category and how long it is. */
export function chartSource(c: Pick<Chart, "store_id" | "country" | "chart_type" | "expected_depth" | "is_ranking" | "source_id">): ChartSource {
  const base = { country: countryName(c.country), depth: c.expected_depth ? `Top ${c.expected_depth}` : "As many as the store shows", kind: c.is_ranking ? "ranking" as const : "release list" as const };
  if (c.store_id === "apple_app_store") {
    const web = c.chart_type === "top_free" ? "top-free" : c.chart_type === "top_paid" ? "top-paid" : null;
    return { ...base, provider: "Apple", method: "Apple's own chart feed (iTunes RSS, JSON)", device: "iPhone (Apple has separate iPad charts, which we do not read)", category: "Games (Apple category 6014), all game genres together",
      type: { top_free: "Top Free Games", top_paid: "Top Paid Games", top_grossing: "Top Grossing Games", new_releases: "New Games (a release list, not a ranking)" }[c.chart_type] ?? c.chart_type,
      original: FEED[c.chart_type] ? `https://itunes.apple.com/${c.country}/rss/${FEED[c.chart_type]}/limit=${c.expected_depth ?? 100}/genre=6014/json` : null,
      check: web ? { url: `${PAGE}/${c.country}/iphone/charts/6014?chart=${web}`, note: "Apple's public web page with the same iPhone game chart. It shows the order at the moment you open it." }
        : null };
  }
  if (c.store_id === "taptap_cn") {
    const url = `https://www.taptap.cn/top/${TAPTAP[c.chart_type] ?? "download"}`;
    return { ...base, provider: "TapTap", method: "TapTap's public ranking page", device: "Not stated by TapTap", category: "Games on TapTap", type: c.chart_type.replace(/_/g, " "), original: url, check: { url, note: "TapTap's own ranking page (in Chinese)." } };
  }
  if (c.store_id === "xiaomi_cn") {
    const url = "https://app.xiaomi.com/catTopList/15";
    return { ...base, provider: "Xiaomi", method: "Xiaomi's public ranking page", device: "Xiaomi Android phones", category: "Games", type: "Game ranking", original: url, check: { url, note: "Xiaomi's own ranking page (in Chinese)." } };
  }
  if (c.store_id === "9game_cn") {
    const url = NINE_URL(c.chart_type);
    return { ...base, provider: "9Game", method: "9Game's public ranking page", device: "Android", category: "Games", type: `${c.chart_type} ranking`, original: url, check: { url, note: "9Game's own ranking page (in Chinese)." } };
  }
  return { ...base, provider: storeName(c.store_id), method: c.source_id, device: "Unknown", category: "Games", type: c.chart_type, original: null, check: null };
}

function NINE_URL(type: string): string { return `https://a.9game.cn${NINE[type] ?? "/rank/"}`; }

/** Why the store on your phone can show another position than ours. Only reasons that apply to this list. */
export function whyDifferent(c: Pick<Chart, "store_id" | "country" | "chart_type">): { title: string; text: string }[] {
  if (CHINA_STORES.has(c.store_id)) return [
    { title: "Time", text: "The store can change the order at any moment. We read it once or twice a day." },
    { title: "Another list", text: `${storeName(c.store_id)} has several lists. This is only one of them, and only this store.` },
  ];
  const place = countryName(c.country);
  const list = c.chart_type === "top_free" ? "Top Free Games" : c.chart_type === "top_paid" ? "Top Paid Games" : c.chart_type === "top_grossing" ? "Top Grossing Games" : "New Games";
  return [
    { title: "Country", text: `The App Store shows the charts of your Apple account's country. This is the ${place} list. A phone set to another country shows another order.` },
    { title: "Games or Apps", text: `This is ${list}. The “Apps” tab leaves games out and has its own order. A list of one game genre (such as Simulation) is different again.` },
    { title: "iPhone or iPad", text: "Apple ranks the two separately. We read the iPhone list." },
    { title: "Time", text: "Apple can change the order several times a day. Our position belongs to the moment we read the list, shown above." },
    ...(c.chart_type === "top_grossing" ? [{ title: "Not shown by Apple", text: "The App Store app does not show a Top Grossing chart. Only the feed has it, so it cannot be compared by eye." }] : []),
  ];
}

export const HOURS_FRESH = 36;
/** How old the newest complete reading is, in words. A list is never "live". */
export function freshness(lastComplete: string | null, now = Date.now()): { label: string; tone: "ok" | "warn" | "none"; hours: number | null } {
  if (!lastComplete) return { label: "Never read completely", tone: "none", hours: null };
  const h = (now - Date.parse(lastComplete)) / 3_600_000;
  return h <= HOURS_FRESH ? { label: `Last read ${h < 1 ? "less than an hour" : `${Math.round(h)} hour${Math.round(h) === 1 ? "" : "s"}`} ago`, tone: "ok", hours: h }
    : { label: `Last read ${Math.round(h / 24)} day${Math.round(h / 24) === 1 ? "" : "s"} ago: out of date`, tone: "warn", hours: h };
}

export type ObservationKind = "latest" | "past" | "best";
export const OBSERVATION: Record<ObservationKind, { label: string; text: string }> = {
  latest: { label: "Last observed position", text: "From our newest complete reading of this list. The store may have changed since." },
  past: { label: "Earlier position", text: "From an earlier day. It is history, not where the game is now." },
  best: { label: "Best position so far", text: "The highest place since we started reading this list. It is not where the game is now." },
};

/** "24 Dec 2026, 10:16:22 UTC" and the same moment on this device. */
export function bothTimes(iso: string, locale = "en-GB", timeZone?: string): { utc: string; local: string; zone: string } {
  const d = new Date(iso);
  const f = (tz?: string) => new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23", timeZone: tz }).format(d);
  return { utc: `${f("UTC")} UTC`, local: f(timeZone), zone: timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone };
}

/** The feed carries a time of its own, but it is the moment Apple wrote the file for us, with a wrong summer-time label.
 *  Shown as Apple writes it and never converted, so nobody reads it as "the chart changed at". */
export function sourceStamp(sourceUpdated: string | null, store: string): { text: string; note: string } | null {
  if (!sourceUpdated) return null;
  return { text: sourceUpdated.replace("T", " "), note: store === "apple_app_store"
    ? "The time Apple wrote into the feed. It is within seconds of our reading, so it says when the file was made, not when the order last changed. Apple does not publish that. Its time-zone label is one hour off in winter."
    : "The time the store wrote on its page." };
}

export type CalcTopic = "opportunity" | "estimate" | "trait" | "trend" | "gap" | "briefing" | "similarity" | "map" | "network" | "heatmap" | "regions" | "count";
/** Calculated values: what goes in, how, and what the number is not. */
export const CALC: Record<CalcTopic, { what: string; from: string; not: string; to: string; doc: string }> = {
  opportunity: { what: "A 0–100 guide for choosing what to research, made from demand signs, competition and other parts that have data.", from: "Our stored rankings, store pages and game traits. Every part that has no data is listed as missing, never filled in.", not: "Not a chance of success, not downloads and not revenue.", to: "/radar?tab=data", doc: "OPPORTUNITY_SCORING.md" },
  estimate: { what: "A share of games corrected for small samples, with the range where the true share probably lies (90%).", from: "The group's own games, averaged with similar games. The fewer games it has, the more the similar ones count.", not: "Not a prediction for a new game. Missing games are not part of the range.", to: "/radar?tab=data", doc: "BAYESIAN.md" },
  trait: { what: "A genre, mechanic, theme or core loop of a game.", from: "The store's own category or tags, a person's check, or an AI suggestion read from the store description. Each value says which.", not: "A trait that is not listed is unknown. It does not mean the game lacks it.", to: "/review", doc: "INTELLIGENCE.md" },
  trend: { what: "How a group's share of chart places changes over days.", from: "Complete daily rankings only. Days we could not read are left out, not counted as zero.", not: "Not a forecast, and not the size of the market in money or downloads.", to: "/trend-radar", doc: "TRENDS.md" },
  gap: { what: "A combination that is rarer, better placed or less crowded than expected.", from: "Counts of games by trait, compared with what chance would give.", not: "Rare does not mean promising: it can also mean that nobody wants it, or that we lack data.", to: "/market-gaps", doc: "MARKET_GAPS.md" },
  briefing: { what: "Sentences written by fixed rules from the day's lists.", from: "Lists that were complete on both compared days, and the newest analyses.", not: "No AI writes them, and they never say why something happened.", to: "/briefing", doc: "UX.md" },
  similarity: { what: "How alike two store descriptions are (0 = unrelated, 1 = the same text).", from: "The full language-model fingerprint of each description (384 numbers), not the position on the map.", not: "Not a probability, and not proof that the games play alike.", to: "/intelligence", doc: "INTELLIGENCE.md" },
  map: { what: "A flat map of games with alike store descriptions near each other.", from: "The language-model fingerprints of the descriptions, squeezed from 384 numbers to two.", not: "Distances between far-apart groups and the empty space mean nothing. An empty spot is not an open market.", to: "/universe", doc: "VISUALS.md" },
  network: { what: "Which traits appear together in the same games.", from: "Every game with known traits, counted once even when it is in several stores.", not: "Appearing together is not proof that the mix works.", to: "/network", doc: "VISUALS.md" },
  heatmap: { what: "One number for every pair of a row and a column.", from: "The newest market analysis. Cells without enough games say so.", not: "An empty cell is not an opportunity.", to: "/heatmap", doc: "VISUALS.md" },
  regions: { what: "The share of chart places each kind of game holds in a country.", from: "The same kinds of App Store lists in every country.", not: "The countries we read are not the whole world.", to: "/regions", doc: "VISUALS.md" },
  count: { what: "A plain count of rows in our own database.", from: "Our daily collection.", not: "Not the size of the whole market: only stores and lists we read.", to: "/health", doc: "DATASET.md" },
};
export const DOCS = "https://github.com/Kevemito0/mobile-game-market-tracker/blob/main/docs/";
