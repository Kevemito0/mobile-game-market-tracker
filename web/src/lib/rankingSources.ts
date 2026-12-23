// Where each store's lists come from. Rankings show only "ranking" sources as popularity charts;
// "editorial" sources are store-curated lists in display order and are always labelled as such.
// A future permitted Google Play ranking provider is added here (kind "ranking") and its charts then
// appear through the same chart tables as every other store; nothing else in the UI needs to change.
export type ListKind = "ranking" | "editorial";
export interface ListSource { store: string; kind: ListKind; provider: string; note: string }

export const LIST_SOURCES: ListSource[] = [
  { store: "apple_app_store", kind: "ranking", provider: "Apple RSS feeds", note: "Apple's public chart feeds." },
  { store: "google_play", kind: "editorial", provider: "Google Play store pages", note: "Editorial collections only. Google Play charts are not collected: robots rules block the chart data and there is no free official charts API." },
  { store: "taptap_cn", kind: "ranking", provider: "TapTap ranking pages", note: "TapTap's own charts; one Chinese Android store, not all of China." },
  { store: "xiaomi_cn", kind: "ranking", provider: "Xiaomi Game Center pages", note: "Xiaomi's own charts; one Chinese Android store." },
  { store: "9game_cn", kind: "ranking", provider: "9Game ranking pages", note: "9Game's own charts; one Chinese Android store." },
];

export const hasRankings = (store: string) => LIST_SOURCES.some((s) => s.store === store && s.kind === "ranking");
