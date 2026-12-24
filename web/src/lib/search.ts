/** Search over a ready-made index that is read once per visit; typing never asks the database. */
import { db } from "./supabase";
import { must } from "./data";
import { ALL_PAGES } from "./nav";

export type Kind = "game" | "developer" | "trait" | "page" | "saved";
export interface Doc { kind: Kind; id: string; to: string; title: string; sub: string; also: string[]; weight: number; appId?: number; icon?: string; dim?: string }
export interface Hit { doc: Doc; score: number; via: string | null }
export interface Prepared { doc: Doc; names: string[][]; flat: string[] }
type Raw = { games: [number, string, string | null, string | null, string | null, string[]][]; companies: [number, string, number][]; traits: [string, string, string, number, string | null][] };

export const DIM_LABEL: Record<string, string> = { genre: "Genre", subgenre: "Subgenre", mechanic: "Mechanic", setting: "Theme", core_loop: "Core loop", progression: "Progression", monetization: "Monetization" };
const MARKS = /[\u0300-\u036f]/g;
/** Lower case, no accents, Turkish ı/İ as i, punctuation as spaces. Chinese, Japanese and Korean stay as they are. */
export const norm = (s: string) => s.replace(/[ıİI]/g, "i").normalize("NFKD").replace(MARKS, "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export const traitLink = (key: string, dim: string, label: string) => (dim === "genre" ? `/genres/${encodeURIComponent(label)}` : `/mechanics?tab=combos&traits=${key}`);

export function docsFrom(raw: Raw): Doc[] {
  const stores: Record<string, string> = { apple_app_store: "App Store", google_play: "Google Play", taptap_cn: "TapTap", xiaomi_cn: "Xiaomi", "9game_cn": "9Game" };
  return [
    ...ALL_PAGES.map((p): Doc => ({ kind: "page", id: p.to, to: p.to, title: p.label, sub: p.text, also: p.words ? p.words.split(" ") : [], weight: 0.02, icon: p.icon })),
    ...raw.games.map(([id, name, others, dev, genre, st]): Doc => ({ kind: "game", id: String(id), to: `/game/${id}`, title: name, sub: [dev, genre, st.map((s) => stores[s] ?? s).join(", ")].filter(Boolean).join(" · "), also: others ? others.split(" | ") : [], weight: 0, appId: id })),
    ...raw.companies.map(([id, name, n]): Doc => ({ kind: "developer", id: String(id), to: `/developers?id=${id}`, title: name, sub: `${n} game${n === 1 ? "" : "s"} in our data`, also: [], weight: Math.min(0.03, n / 1000) })),
    ...raw.traits.map(([key, label, dim, n, syn]): Doc => ({ kind: "trait", id: key, to: traitLink(key, dim, label), title: label, sub: `${DIM_LABEL[dim] ?? dim.replace(/_/g, " ")}${dim === "genre" ? "" : ` · ${n} games known`}`, also: syn ? syn.split(" | ") : [], weight: 0.03, dim })),
  ];
}

export const prepare = (docs: Doc[]): Prepared[] => docs.map((doc) => { const flat = [doc.title, ...doc.also].map(norm); return { doc, flat, names: flat.map((f) => f.split(" ")) }; });

/** Edit distance with neighbour swaps, stopping once it is above `max`. */
export function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let p2: number[] = [], p = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const c = [i]; let low = i;
    for (let j = 1; j <= b.length; j++) {
      let v = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, p2[j - 2] + 1);
      c.push(v); if (v < low) low = v;
    }
    if (low > max) return max + 1;
    p2 = p; p = c;
  }
  return p[b.length];
}
const allowed = (n: number) => (n < 4 ? 0 : n < 8 ? 1 : 2);

function scoreName(flat: string, words: string[], q: string, qw: string[], fuzzy: boolean): number {
  if (flat === q) return 1;
  if (flat.startsWith(q)) return 0.92 - Math.min(0.1, (flat.length - q.length) / 400);
  if (flat.includes(` ${q}`)) return 0.84 - Math.min(0.1, flat.length / 600);
  if (q.length >= 2 && flat.includes(q)) return 0.7 - Math.min(0.1, flat.length / 600);
  // every typed word must fit some word of the name: as its beginning, or with a small typo
  let sum = 0;
  for (const w of qw) {
    let best = 0;
    for (const x of words) {
      if (x.startsWith(w)) { best = Math.max(best, w.length === x.length ? 1 : 0.9); continue; }
      const max = fuzzy ? allowed(w.length) : 0;
      if (!max) continue;
      const d = Math.min(distance(w, x, max), x.length > w.length ? distance(w, x.slice(0, w.length), max) + 0.3 : 99);
      if (d <= max) best = Math.max(best, 0.8 - 0.15 * d);
    }
    if (!best) return 0;
    sum += best;
  }
  return 0.66 * (sum / qw.length);
}

/** Best hits per kind. Typos are tried only when exact spelling finds little. */
export function search(index: Prepared[], query: string, per: Partial<Record<Kind, number>> = {}): Record<Kind, Hit[]> {
  const out: Record<Kind, Hit[]> = { game: [], developer: [], trait: [], page: [], saved: [] };
  const q = norm(query);
  if (!q) return out;
  const qw = q.split(" ");
  const pass = (fuzzy: boolean) => {
    const hits: Hit[] = [];
    for (const p of index) {
      let best = 0, at = 0;
      for (let i = 0; i < p.flat.length; i++) { const s = scoreName(p.flat[i], p.names[i], q, qw, fuzzy) - (i ? 0.04 : 0); if (s > best) { best = s; at = i; } }
      if (best > 0.2) hits.push({ doc: p.doc, score: best + p.doc.weight, via: at ? p.doc.also[at - 1] : null });
    }
    return hits;
  };
  let hits = pass(false);
  if (hits.length < 5) hits = pass(true);
  hits.sort((a, b) => b.score - a.score || a.doc.title.length - b.doc.title.length || a.doc.title.localeCompare(b.doc.title));
  for (const h of hits) if (out[h.doc.kind].length < (per[h.doc.kind] ?? 6)) out[h.doc.kind].push(h);
  return out;
}

export async function loadIndex(): Promise<Prepared[]> {
  const r = must(await db().from("view_data").select("data").eq("view_key", "search").maybeSingle()) as { data: Raw } | null;
  return prepare(docsFrom(r?.data ?? { games: [], companies: [], traits: [] }));
}
