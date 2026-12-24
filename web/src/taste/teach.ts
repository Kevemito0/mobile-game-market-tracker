/** Choices of "Teach the Lab". Every one of them is something the user says; nothing is worked out from it here. */
import { lazy } from "../lib/lang";
import type { Atlas, G } from "../lib/atlas";
export const STYLES = lazy({ minimal: "Minimal shapes", pixel: "Pixel art", flat: "Flat and colourful", hand: "Hand-drawn", lowpoly: "Low-poly 3D", cute: "Cute characters", dark: "Dark mood", realistic: "Realistic" } as const);
export const CAMERAS = lazy({ top: "From above", side: "From the side", fixed: "One fixed screen", iso: "Slanted from above", third: "Behind the character", first: "Through the eyes" } as const);
export const SKILLS = lazy({ code: "Programming", systems: "Game systems", levels: "Level design", balance: "Balancing", art: "Art", animation: "Animation", sound: "Sound", story: "Writing", network: "Multiplayer code", market: "Marketing" } as const);
/** A few known games of different kinds to choose from, best placed first. Only games we really track. */
export function suggestions(a: Atlas, n = 12): G[] {
  const per = new Map<string, number>(), out: G[] = [];
  for (const g of [...a.games].filter((x) => x.best !== null && x.genre && x.known && /^[\x20-\x7eÀ-ɏ’–™®]+$/.test(x.name)).sort((x, y) => x.best! - y.best! || y.markets.length - x.markets.length)) { const k = per.get(g.genre!) ?? 0; if (k >= 2) continue; per.set(g.genre!, k + 1); out.push(g); if (out.length >= n) break; }
  return out;
}
