/** The user's own rows (migration 0035). Private to the account and never part of any analysis. */
import { db } from "./supabase";
import { must, one } from "./data";

export interface Prefs { home?: string[]; hidden?: string[] }
export const WIDGETS: { key: string; label: string; text: string }[] = [
  { key: "briefing", label: "Today in short", text: "The briefing's three main sentences." },
  { key: "numbers", label: "Numbers", text: "Games tracked, newly found and recently released." },
  { key: "movers", label: "Biggest moves", text: "Games that rose or fell the most between the last two readings." },
  { key: "watchlist", label: "Your watchlist", text: "What happened to the games you saved." },
  { key: "ideas", label: "Ideas to investigate", text: "Top of the Opportunity Radar, with how much evidence there is." },
  { key: "mixes", label: "Unusual combinations", text: "Traits rarely seen together, or together more often than chance." },
  { key: "leaders", label: "Number one in each country", text: "The top free game of every list at our last reading." },
  { key: "regions", label: "Only in Türkiye", text: "Top games in Türkiye that no other ranking we read has." },
  { key: "trends", label: "Emerging genres", text: "What Trend Radar can say, and what it is still waiting for." },
  { key: "next", label: "Research next", text: "Where more evidence would help the most." },
  { key: "health", label: "Collection health", text: "Whether the lists were read, and how much history we have." },
];
/** The saved order, with widgets added later at their usual place. */
export function homeOrder(p: Prefs): { key: string; on: boolean }[] {
  const known = WIDGETS.map((w) => w.key);
  const saved = (p.home ?? []).filter((k, i, a) => known.includes(k) && a.indexOf(k) === i);
  const rest = known.filter((k) => !saved.includes(k));
  const order = [...saved];
  for (const k of rest) { const before = known.slice(0, known.indexOf(k)).reverse().find((x) => order.includes(x)); order.splice(before ? order.indexOf(before) + 1 : 0, 0, k); }
  return order.map((key) => ({ key, on: !(p.hidden ?? []).includes(key) }));
}
export const prefsApi = {
  async get(): Promise<Prefs> { return ((one(await db().from("user_prefs").select("prefs").maybeSingle()) as { prefs: Prefs } | null)?.prefs) ?? {}; },
  async set(prefs: Prefs): Promise<void> { must(await db().from("user_prefs").upsert({ prefs, updated_at: new Date().toISOString() })); },
};

export type SentenceKind = "fact" | "estimate" | "hypothesis" | "gap";
export interface Sentence { kind: SentenceKind; text: string; links: { to: string; label: string }[]; apps: number[] }
export interface MoveRow { app: number; chart_id: string; from: number; to: number; w: number; lists: number }
export interface Briefing {
  day: string; previous_day: string | null; computed_at: string; method: string;
  data: { headline: string[]; sections: { key: string; title: string; items: Sentence[] }[]; compared: number; lists: number; hours: number | null; left_out: { chart_id: string; why: string }[];
    movers: { up: MoveRow[]; down: MoveRow[] }; entered: number; left: number; names: Record<string, string>;
    stats: { games: number; listings: number; chart_days: number; verified: number; classified_pct: number; descriptions: number; new_listings: number; new_by: Record<string, number>; released_7d: number; lists_active: number; lists_fresh: number; last_list: string | null } };
}
export const KIND: Record<SentenceKind, { label: string; tone: "ver" | "info" | "opp" | "none"; help: string }> = {
  fact: { label: "Observed", tone: "ver", help: "Counted from complete lists we read." },
  estimate: { label: "Estimate", tone: "info", help: "Worked out by one of our analyses; it carries uncertainty." },
  hypothesis: { label: "To investigate", tone: "opp", help: "A lead worth looking at. Nothing shows yet that it is true." },
  gap: { label: "Not known", tone: "none", help: "Missing evidence, or something that could mislead you." },
};
export const briefingApi = {
  async days(): Promise<string[]> { return (must(await db().from("market_briefings").select("day").order("day", { ascending: false }).limit(400)) as { day: string }[]).map((d) => d.day); },
  async get(day?: string | null): Promise<Briefing | null> {
    const q = db().from("market_briefings").select("day,previous_day,computed_at,method,data");
    return one(await (day ? q.eq("day", day) : q.order("day", { ascending: false }).limit(1)).maybeSingle()) as Briefing | null;
  },
};

// --- saved research (tables of migration 0035) -------------------------------------------------------------------
export type ItemKind = "game" | "trait" | "developer" | "opportunity" | "trend" | "comparison" | "hypothesis";
export const KINDS: Record<ItemKind, { label: string; one: string; icon: string }> = {
  game: { label: "Games", one: "Game", icon: "games" }, trait: { label: "Genres and mechanics", one: "Genre or mechanic", icon: "mechanics" }, developer: { label: "Developers", one: "Developer", icon: "developers" },
  opportunity: { label: "Opportunities", one: "Opportunity", icon: "radar" }, trend: { label: "Trends", one: "Trend", icon: "trendradar" }, comparison: { label: "Comparisons", one: "Comparison", icon: "compare" }, hypothesis: { label: "My questions", one: "Question", icon: "next" },
};
export const PRIORITY = ["None", "Low", "Medium", "High"];
export interface Item {
  item_id: number; kind: ItemKind; ref: string; title: string; folder_id: number | null; note: string | null; tags: string[]; favorite: boolean; follow: boolean; archived: boolean;
  priority: number; rating: number | null; payload: Record<string, unknown>; created_at: string; updated_at: string;
}
export type ItemPatch = Partial<Pick<Item, "title" | "folder_id" | "note" | "tags" | "favorite" | "follow" | "archived" | "priority" | "rating" | "payload">>;
export interface Folder { folder_id: number; name: string }
/** Where a saved thing opens. */
export function itemLink(i: Pick<Item, "kind" | "ref">): string | null {
  switch (i.kind) {
    case "game": return `/game/${i.ref}`;
    case "developer": return `/developers?id=${i.ref}`;
    case "opportunity": return `/radar?opp=${encodeURIComponent(i.ref)}`;
    case "comparison": return `/compare?g=${i.ref}`;
    case "trend": return i.ref.startsWith("/") ? i.ref : "/trend-radar";
    case "trait": return i.ref.startsWith("genre_") && !i.ref.includes("|") ? "/genres" : i.ref.includes("|") ? `/network?min=3&link=${encodeURIComponent(i.ref)}` : `/network?min=3&kinds=mechanic,core_loop,subgenre,setting&node=${encodeURIComponent(i.ref)}`;
    default: return null;
  }
}
/** "small, cozy ,Small" → ["small", "cozy"]; at most 12, as the database allows. */
export const parseTags = (s: string) => [...new Set(s.split(",").map((t) => t.trim().toLowerCase().replace(/\s+/g, " ").slice(0, 30)).filter(Boolean))].slice(0, 12);

export const researchApi = {
  items: async () => must(await db().from("research_items").select("item_id,kind,ref,title,folder_id,note,tags,favorite,follow,archived,priority,rating,payload,created_at,updated_at").order("updated_at", { ascending: false }).limit(1000)) as Item[],
  folders: async () => must(await db().from("research_folders").select("folder_id,name").order("name")) as Folder[],
  save: async (kind: ItemKind, ref: string, title: string, more: ItemPatch = {}) => must(await db().from("research_items").insert({ kind, ref: ref.slice(0, 300), title: title.slice(0, 200), ...more }).select("item_id").single()) as { item_id: number },
  update: async (id: number, p: ItemPatch) => { must(await db().from("research_items").update(p).eq("item_id", id)); },
  remove: async (id: number) => { must(await db().from("research_items").delete().eq("item_id", id)); },
  addFolder: async (name: string) => must(await db().from("research_folders").insert({ name: name.trim().slice(0, 80) }).select("folder_id,name").single()) as Folder,
  removeFolder: async (id: number) => { must(await db().from("research_folders").delete().eq("folder_id", id)); },
};
