import { api, type AppTag, type CatalogGame, type LoopTemplate } from "./data";

/** The first sentences of a store description, word for word (no rewriting), up to `max` characters.
 *  Returns null when the text is too short to be a summary. */
export function extractSummary(text: string | null | undefined, max = 260): string | null {
  if (!text) return null;
  // first paragraph that reads like prose (skips lines of emoji, ALL-CAPS headings and bullet lists)
  const paras = text.split(/\n+/).map((p) => p.trim()).filter(Boolean);
  const prose = paras.find((p) => p.length >= 40 && /[a-z]/.test(p) && !/^[•\-*–★✓✔►▶]/.test(p) && p !== p.toUpperCase()) ?? paras[0];
  if (!prose || prose.length < 25) return null;
  const sentences = prose.match(/[^.!?。！？]+[.!?。！？]+["”')]*\s*|[^.!?。！？]+$/g) ?? [prose];
  let out = "";
  for (const s of sentences) {
    if (out && (out + s).length > max) break;
    out += s;
  }
  out = out.trim();
  if (out.length > max) out = `${out.slice(0, max).replace(/\s+\S*$/, "")}…`;
  return out || null;
}

export interface LoopMatch { template: LoopTemplate; basis: "verified_mechanic" | "store_tag"; evidence: string }

/** Loop templates that fit a game's verified mechanics (first) or store tags. A template is a general
 *  pattern for that kind of game, never a description of this game. */
export function matchLoops(tags: AppTag[], mechanics: string[], templates: LoopTemplate[], limit = 2): LoopMatch[] {
  const byKey = new Map(templates.map((t) => [t.tag_key, t]));
  const out: LoopMatch[] = [];
  const seen = new Set<string>();
  const add = (t: LoopTemplate | undefined, basis: LoopMatch["basis"], evidence: string) => {
    if (!t || seen.has(t.label)) return;
    seen.add(t.label);
    out.push({ template: t, basis, evidence });
  };
  for (const m of mechanics) add(byKey.get(m), "verified_mechanic", m);
  for (const tg of tags) {
    const key = tg.tag_key.toLowerCase();
    add(byKey.get(key) ?? byKey.get(key.replace(/[-_]/g, " ")), "store_tag", tg.tag);
  }
  return out.slice(0, limit);
}

/** Language names for descriptions kept in another language. */
export const LANG_NAMES: Record<string, string> = { en: "English", zh: "Chinese", ja: "Japanese", ko: "Korean", und: "another language" };

// --- shared catalog for the discovery pages (read once per few minutes) ------------------

let catalogCache: { at: number; p: Promise<CatalogGame[] | null> } | null = null;
export function loadCatalog(): Promise<CatalogGame[] | null> {
  if (!catalogCache || Date.now() - catalogCache.at > 5 * 60_000) {
    const p = api.catalog();
    catalogCache = { at: Date.now(), p };
    p.catch(() => { catalogCache = null; });
  }
  return catalogCache.p;
}

/** Days between an ISO date and today (UTC); positive = in the past. */
export function daysAgo(d: string, today = new Date()): number {
  const t = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  return Math.round((t - Date.parse(`${d.slice(0, 10)}T00:00:00Z`)) / 86_400_000);
}

export function isoDay(offsetDays = 0, today = new Date()): string {
  const t = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()) + offsetDays * 86_400_000);
  return t.toISOString().slice(0, 10);
}

/** One row per game: a verified Android version folds into its iOS version. */
export function foldTwins(rows: CatalogGame[]): CatalogGame[] {
  const ids = new Set(rows.map((r) => r.app_id));
  return rows.filter((r) => !(r.ios_twin && ids.has(r.ios_twin)));
}

export const STORE_GROUPS: { value: string; label: string; stores: string[] }[] = [
  { value: "all", label: "All stores", stores: [] },
  { value: "ios", label: "App Store", stores: ["apple_app_store"] },
  { value: "play", label: "Google Play", stores: ["google_play"] },
  { value: "china", label: "China Android", stores: ["taptap_cn", "xiaomi_cn", "9game_cn"] },
];
export const inGroup = (store: string, group: string) =>
  group === "all" || (STORE_GROUPS.find((g) => g.value === group)?.stores.includes(store) ?? false);
