import { lazy, sayLab, T } from "../../lib/lang";
import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import type { Ctx } from "../../lab/engine";
import type { Concept, Profile } from "../../lab/types";
import type { Shown } from "../../taste/events";
import { keyOf, seenOf } from "../../taste/features";
import { STAGES, type State } from "../../taste/stages";
import { lastOf, useEvents, useLog } from "../../taste/store";
import type { Match } from "../../taste/rank";
import { featureName } from "../../taste/features";
import { Badge, Card, Progress } from "../ui";

export const NoClaim = () => <p className="text-xs text-muted">{T`“Your match” compares an idea with your answers. It says nothing about success in the market.`}</p>;

/** Buttons for one thing. The last one pressed counts; pressing it again takes it back. Learning off = no buttons. */
export function Say({ kind, id, options, source, shown, label, version, after, few = 99 }: { kind: string; id: string; options: readonly { key: string; label: string }[]; source: string; shown?: () => Shown; label: string; version?: number; after?: (key: string) => void; few?: number }) {
  const ev = useEvents(), log = useLog(), [busy, setBusy] = useState(false), [msg, setMsg] = useState<string | null>(null), [all, setAll] = useState(false), keys = options.map((o) => o.key), now = lastOf(ev.data, kind, id, keys);
  if (!log.on) return null;
  const vis = all ? options : options.filter((o, i) => i < few || o.key === now?.action);
  const press = async (key: string) => {
    setBusy(true); setMsg(null);
    try { if (now?.action === key) { await log.undo(now.event_id); setMsg(sayLab("Taken back.")); } else { await log.log({ kind, ref: id, action: key, source, shown: shown?.(), concept_version: version }); setMsg(sayLab("Noted. Press again to take it back.")); after?.(key); } }
    catch { setMsg(sayLab("Not saved. Try again.")); } finally { setBusy(false); }
  };
  return <div><div role="group" aria-label={label} className="flex flex-wrap gap-1.5">{vis.map((o) => { const on = now?.action === o.key; return <button key={o.key} type="button" aria-pressed={on} disabled={busy || !ev.data || !log.ready} onClick={() => void press(o.key)} className={`min-h-9 rounded-full border px-3 py-1.5 text-sm ${on ? "border-accent bg-accent/12 font-semibold text-accent" : "border-line bg-panel hover:border-accent/60"}`}>{o.label}</button>; })}
    {vis.length < options.length && <button type="button" className="min-h-9 px-2 text-sm font-semibold text-accent" onClick={() => setAll(true)}>{sayLab("More answers")}</button>}</div>
    <p role="status" className="min-h-5 text-xs text-muted">{msg}</p></div>;
}
const IDEA = lazy({ love: "Love it", interesting: "Interesting", less_like: "Less like this", more_like: "More like this", too_generic: "Too generic", too_complex: "Too complex", prototype_candidate: "Prototype candidate", archive: "Archive" } as const);
export function IdeaSay({ c, p, source, more, version, after }: { c: Concept; p: Profile; source: string; more?: Partial<Shown>; version?: number; after?: (k: string) => void }) {
  return <Say few={3} kind="idea" id={keyOf(seenOf(c, p))} options={Object.entries(IDEA).map(([key, label]) => ({ key, label }))} source={source} version={version} after={after} label={T`What do you think of ${c.design.title}?`} shown={() => ({ idea: seenOf(c, p), mode: c.origin.mode, day: c.report.dataDay, evidence: c.report.answered, ...more })} />;
}
const GAME = [["enjoy", "I enjoy this game"], ["would_build", "I would build something similar"], ["interesting_mechanic", "Interesting mechanic"], ["not_my_style", "Not my style"], ["research_only", "Research only"]] as const;
export function GameSay({ id, traits, source = "game" }: { id: number; traits?: string[]; source?: string }) {
  return <Say kind="game" id={String(id)} source={source} label={sayLab("Your view of this game")} options={GAME.map(([key, label]) => ({ key, label: sayLab(label) }))} shown={traits?.length ? () => ({ traits }) : undefined} />;
}
/** Texts of GAME for the Turkish list. */
export const GAME_WORDS = lazy(["I enjoy this game", "I would build something similar", "Interesting mechanic", "Not my style", "Research only"]);

export function LevelCard({ s, on, model, children }: { s: State; on: boolean; model: boolean; children?: ReactNode }) {
  return <Card title={T`What the Lab knows about you`} action={<Badge tone={!on ? "none" : s.stage === 0 ? "neutral" : model ? "ok" : "info"}>{on ? T`Level ${s.stage} of 4` : T`Learning is off`}</Badge>}>
    <p className="text-[15px]"><b>{STAGES[s.stage].label}.</b> {STAGES[s.stage].text}</p>
    <div className="mt-3"><Progress label={T`Different comparisons answered`} value={Math.min(100, s.unique)} max={100} /></div>
    <p className="mt-2 text-sm text-muted">{T`${s.signals} other answers. ${s.covered} building blocks with three or more comparisons.`}{" "}{s.next !== null && T`${s.next} more different comparisons to the next step.`}</p>{children}</Card>;
}
/** In words, never as a percentage: a number would look like a measured chance. */
export function matchWord(m: Match): { text: string; tone: "ok" | "info" | "neutral" | "none" } {
  if (m.score === null) return { text: T`Your match: not known yet`, tone: "none" };
  return m.score >= 0.65 ? { text: T`Your match: strong`, tone: "ok" } : m.score >= 0.45 ? { text: T`Your match: some`, tone: "info" } : { text: T`Your match: little`, tone: "neutral" };
}
export function whyText(m: Match, ctx: Ctx): string {
  const N = (k: string) => featureName(k, ctx.label), up = m.why.filter((w) => w.value > 0).slice(0, 3).map((w) => N(w.key)), down = m.why.filter((w) => w.value < 0).slice(0, 2).map((w) => N(w.key));
  if (m.way === null) return T`No answers and no stated wishes yet, so it was chosen to be unlike the others.`;
  if (!up.length && !down.length) return m.way === "stated" ? T`Compared only with what you told us in your profile.` : T`Your answers say little about its parts.`;
  const by = m.way === "model" ? T`From your comparisons` : m.way === "content" ? T`From what you liked and disliked` : T`From what you told us`;
  return `${by}: ${[up.length && T`you lean towards ${up.join(", ")}`, down.length && T`you lean away from ${down.join(", ")}`].filter(Boolean).join("; ")}.`;
}
export const LearningOff = () => <p className="text-sm text-muted">{T`Learning is switched off. You can switch it on again in`}{" "}<Link className="link" to="/lab/me?tab=privacy">{T`My Design Profile`}</Link>.</p>;
