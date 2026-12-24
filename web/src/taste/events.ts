/** The log of answers, turned into what the learning may use. What the user took back, and everything before a reset, does not exist here. */
import { keyOf, minus, vec, type Seen } from "./features";
import type { Row } from "./bt";

export type Question = "build" | "play";
export const PAIR_ACTIONS = ["prefer_a", "prefer_b", "both", "neither", "skip", "unsure"] as const;
export type PairAction = (typeof PAIR_ACTIONS)[number];
export interface Shown { a?: Seen; b?: Seen; q?: Question; purpose?: "random" | "active"; chance?: number; pool?: number; idea?: Seen; traits?: string[]; position?: number; others?: string[]; section?: string; evidence_run?: number; changed?: Record<string, unknown>; [k: string]: unknown }
export interface Ev { event_id: number; profile_id: number | null; kind: string; ref: string; action: string; value: number | null; concept_version: number | null; session_id: string | null; source: string | null; reasons: string[]; shown: Shown; taxonomy_version: string | null; model_version: string | null; retracted_at: string | null; created_at: string }

/** Oldest first, only this profile, only since the last reset. */
export function usable(evs: Ev[], profile: number | null): Ev[] {
  const own = evs.filter((e) => e.profile_id === profile).sort((a, b) => a.event_id - b.event_id), i = own.map((e) => e.kind === "taste" && e.action === "reset").lastIndexOf(true);
  return own.slice(i + 1).filter((e) => !e.retracted_at);
}
export interface PairEv { id: number; a: Seen; b: Seen; action: PairAction; q: Question; random: boolean; key: string; reasons: string[]; at: string }
/** a = shown on the left (or on top), b = on the right */
export const pairKey = (a: Seen, b: Seen) => [keyOf(a), keyOf(b)].sort().join(" / ");
export const pairsOf = (evs: Ev[]): PairEv[] => evs.flatMap((e) => (e.kind === "pair" && e.shown.a && e.shown.b && (PAIR_ACTIONS as readonly string[]).includes(e.action) ? [{ id: e.event_id, a: e.shown.a, b: e.shown.b, action: e.action as PairAction, q: e.shown.q ?? "build", random: e.shown.purpose === "random", key: pairKey(e.shown.a, e.shown.b), reasons: e.reasons, at: e.created_at }] : []));
export const decisive = (p: PairEv) => p.action === "prefer_a" || p.action === "prefer_b";
/** One pair answered k times counts as one answer in total, so asking again adds no false certainty and contradictions cancel out.
 *  "Both", "neither", "skip" and "not sure" are no wins: they stay in the log and out of these rows. */
export function rowsOf(ps: PairEv[]): Row[] {
  const d = ps.filter(decisive), k = new Map<string, number>(); for (const p of d) k.set(p.key, (k.get(p.key) ?? 0) + 1);
  return d.map((p) => ({ x: minus(vec(p.a), vec(p.b)), y: p.action === "prefer_a" ? 1 : 0, w: 1 / k.get(p.key)! }));
}
/** Same pair, different winner: how often the user agrees with an earlier answer. */
export function consistency(ps: PairEv[]): { again: number; same: number } {
  const last = new Map<string, string>(); let again = 0, same = 0;
  for (const p of ps.filter(decisive)) { const win = keyOf(p.action === "prefer_a" ? p.a : p.b), was = last.get(p.key); if (was) { again++; if (was === win) same++; } last.set(p.key, win); }
  return { again, same };
}
export const leftShare = (ps: PairEv[]) => { const d = ps.filter(decisive); return d.length ? d.filter((p) => p.action === "prefer_a").length / d.length : null; };
