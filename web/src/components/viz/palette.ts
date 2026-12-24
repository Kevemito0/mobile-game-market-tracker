/** Fixed colour per genre: the eight most common genres get the eight validated series slots, in a
 *  fixed order (never by rank, so filtering never repaints a genre). Every other genre is "Other". */
export const GENRE_SLOTS = ["Casual", "Puzzle", "Simulation", "Action", "Strategy", "Role Playing", "Adventure", "Board"] as const;
export const OTHER = "Other genres";

export function genreColor(genre: string): string {
  const i = (GENRE_SLOTS as readonly string[]).indexOf(genre);
  return i >= 0 ? `var(--s${i + 1})` : "var(--s-other)";
}

/** Series colour by slot index for non-genre categories (stores, kinds), fixed per category list. */
export const slot = (i: number) => (i < 8 ? `var(--s${i + 1})` : "var(--s-other)");

/** Folds genres outside the eight coloured slots into one "Other genres" bucket. */
export function foldGenres<T extends { genre: string; value: number }>(rows: T[]): { genre: string; value: number; members?: string[] }[] {
  const out = new Map<string, { genre: string; value: number; members?: string[] }>();
  for (const r of rows) {
    const key = (GENRE_SLOTS as readonly string[]).includes(r.genre) ? r.genre : OTHER;
    const cur = out.get(key) ?? { genre: key, value: 0, members: key === OTHER ? [] : undefined };
    cur.value += r.value;
    if (key === OTHER && !cur.members!.includes(r.genre)) cur.members!.push(r.genre);
    out.set(key, cur);
  }
  return [...out.values()].sort((a, b) => (a.genre === OTHER ? 1 : b.genre === OTHER ? -1 : b.value - a.value));
}

/** Sequential blue ramp step (1..7) for a value in [0, max]. 0 stays at the surface. */
export function seqColor(v: number, max: number): string {
  if (!v || max <= 0) return "var(--sunken)";
  const step = Math.min(7, Math.max(1, Math.ceil((v / max) * 7)));
  return `var(--q${step})`;
}

/** Text colour that stays readable on a sequential cell. */
export function seqText(v: number, max: number): string {
  if (!v || max <= 0) return "var(--fg)";
  return `var(--qt${Math.min(7, Math.max(1, Math.ceil((v / max) * 7)))})`;
}

export const AXIS = { stroke: "var(--muted)", fontSize: 12 };
export const GRID = { stroke: "var(--grid)", strokeDasharray: "0" };
