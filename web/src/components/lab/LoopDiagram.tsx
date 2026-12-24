import { lazy, T } from "../../lib/lang";
import { useState } from "react";
import type { LoopNode, Loops } from "../../lab/types";

export const NODE: Record<LoopNode["key"], { label: string; ask: string }> = lazy({
  action: { label: T`Action`, ask: T`What does the player do?` }, feedback: { label: T`Feedback`, ask: T`What do they see and hear at once?` }, challenge: { label: T`Challenge`, ask: T`What stands in the way?` }, decision: { label: T`Decision`, ask: T`What do they have to choose?` },
  reward: { label: T`Reward`, ask: T`What do they get out of it?` }, progress: { label: T`Progress`, ask: T`What is different now?` }, repeat: { label: T`Again`, ask: T`Why do it again?` },
});
/** The loop of a few seconds as a ring; picking a part shows (or edits) its text. On a phone the same parts form a list. */
export function LoopDiagram({ loops, onChange }: { loops: Loops; onChange?: (l: Loops) => void }) {
  const [at, setAt] = useState<LoopNode["key"]>("action"), n = loops.moment.length, cur = loops.moment.find((m) => m.key === at) ?? loops.moment[0], R = 118, C = 160;
  const set = (key: LoopNode["key"], text: string) => onChange?.({ ...loops, moment: loops.moment.map((m) => (m.key === key ? { ...m, text } : m)) });
  const xy = (i: number, r = R) => { const a = (i / n) * 2 * Math.PI - Math.PI / 2; return [C + r * Math.cos(a), C + r * Math.sin(a)]; };
  return (
    <div className="grid gap-4 md:grid-cols-[320px_1fr]">
      <div className="mx-auto w-full max-w-[320px]">
        <svg viewBox="0 0 320 320" role="group" aria-label={T`Core loop, seven parts in a ring`} className="w-full">
          <defs><marker id="loop-arrow" viewBox="0 0 8 8" refX="6" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L8 4L0 8z" fill="var(--muted)" /></marker></defs>
          {loops.moment.map((m, i) => { const a0 = ((i + 0.36) / n) * 2 * Math.PI - Math.PI / 2, a1 = ((i + 0.63) / n) * 2 * Math.PI - Math.PI / 2; return <path key={m.key} d={`M${C + R * Math.cos(a0)} ${C + R * Math.sin(a0)}A${R} ${R} 0 0 1 ${C + R * Math.cos(a1)} ${C + R * Math.sin(a1)}`} fill="none" stroke="var(--muted)" strokeWidth="2" markerEnd="url(#loop-arrow)" />; })}
          {loops.moment.map((m, i) => { const [x, y] = xy(i), on = m.key === at, empty = m.text.trim().length < 8; return (
            <g key={m.key} role="button" tabIndex={0} aria-pressed={on} aria-label={`${NODE[m.key].label}: ${m.text || T`empty`}`} onClick={() => setAt(m.key)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setAt(m.key); } }} className="cursor-pointer outline-none [&:focus-visible>circle]:stroke-[4]">
              <circle cx={x} cy={y} r="34" fill={on ? "var(--accent)" : "var(--panel)"} stroke={empty ? "var(--warn)" : on ? "var(--accent)" : "var(--line)"} strokeWidth="2" strokeDasharray={empty ? "4 3" : undefined} />
              <text x={x} y={y + 4} textAnchor="middle" fontSize="12" fontWeight="600" fill={on ? "var(--on-accent, #fff)" : "var(--fg)"}>{NODE[m.key].label}</text></g>); })}
          <text x={C} y={C - 4} textAnchor="middle" fontSize="13" fontWeight="600" fill="var(--fg)">{T`Every few`}</text><text x={C} y={C + 14} textAnchor="middle" fontSize="13" fontWeight="600" fill="var(--fg)">{T`seconds`}</text>
        </svg>
      </div>
      <div className="min-w-0 space-y-4">
        <div aria-live="polite">{onChange ? <label className="block text-sm font-semibold">{NODE[cur.key].label}: <span className="font-normal text-muted">{NODE[cur.key].ask}</span><textarea className="field mt-1 min-h-24 w-full font-normal" maxLength={400} value={cur.text} onChange={(e) => set(cur.key, e.target.value)} /></label>
          : <><p className="text-sm text-muted">{NODE[cur.key].label}: {NODE[cur.key].ask}</p><p className="text-[15px] font-medium">{cur.text || T`Empty`}</p></>}</div>
        {(["session", "long"] as const).map((k) => <div key={k}><p className="mb-1 text-sm font-semibold">{k === "session" ? T`In one session` : T`Over days and weeks`}</p>{onChange ? <textarea className="field min-h-20 w-full text-sm" aria-label={k === "session" ? T`Session loop, one step per line` : T`Long-term loop, one step per line`} value={loops[k].join("\n")} onChange={(e) => onChange({ ...loops, [k]: e.target.value.split("\n").slice(0, 8).map((x) => x.slice(0, 300)) })} /> : <ol className="list-decimal space-y-0.5 pl-5 text-sm">{loops[k].map((x, i) => <li key={i}>{x}</li>)}</ol>}</div>)}
      </div>
    </div>
  );
}
