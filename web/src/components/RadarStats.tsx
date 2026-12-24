/** Estimates adjusted for small samples (Phase 3C.5): ranges, map, comparison, research list, data readiness. */
import { SourceButton } from "./SourceInspector";
import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis, ZAxis } from "recharts";
import { useAsync } from "../lib/hooks";
import { intelApi } from "../lib/intel";
import { date, num } from "../lib/format";
import { COMPONENTS, competitionLevel, difficulty, radarApi, type Opp, type ScoreRun, type Snapshot } from "../lib/radar";
import {
  MATERIAL, OUTCOMES, REGIONS, RELIABLE, TERMS, bayesApi, chance, curves, lift, region, sample, snapshotEstimate, superiority, verdict,
  type Bayes, type Est, type Outcome, type Region, type ResearchRow, type TermKey,
} from "../lib/bayes";
import { Card, Chips, Empty, Load, Note, Progress, Section } from "./ui";
import { tooltipStyle } from "./viz/charts";
import { AXIS, GRID } from "./viz/palette";

const pc = (v: number) => `${Math.round(100 * v)}%`;
const pts = (v: number) => `${v > 0 ? "+" : ""}${Math.round(v)}`;

/** A statistical word with a four-part explanation. Opens at the bottom of the screen, so it never runs off a phone. */
export function TermHelp({ k }: { k: TermKey }) {
  const [open, setOpen] = useState(false), t = TERMS[k], id = useId();
  useEffect(() => {
    if (!open) return;
    const f = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
  }, [open]);
  return (
    <>
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} aria-label={`What does “${t.name}” mean?`}
        className="inline-grid h-5 w-5 place-items-center rounded-full border border-line align-middle text-[11px] font-bold text-muted hover:text-accent">?</button>
      {open && (
        <div role="dialog" aria-labelledby={id} className="fixed inset-x-3 bottom-20 z-40 mx-auto max-w-md rounded-2xl border border-line bg-panel p-4 text-left text-sm font-normal text-fg shadow-xl md:bottom-6">
          <div className="flex items-start justify-between gap-3"><p id={id} className="font-semibold">{t.name}</p><button type="button" autoFocus className="font-semibold text-accent" onClick={() => setOpen(false)}>Close</button></div>
          <dl className="mt-2 space-y-1.5">
            {([["What it is", t.what], ["Why it matters", t.why], ["How we get it", t.how], ["How to read it", t.read]] as const).map(([a, b]) => <div key={a}><dt className="text-xs font-semibold text-muted">{a}</dt><dd>{b}</dd></div>)}
          </dl>
        </div>
      )}
    </>
  );
}

/** 0-100% track: thin = 95% range, thick = 90% range, dot = estimate, ring = before adjustment, line = average game. */
export function Range({ e, label }: { e: Pick<Est, "mean" | "lo90" | "hi90"> & Partial<Est>; label: string }) {
  const at = (v: number) => `${100 * v}%`;
  return (
    <div className="relative h-5" role="img" aria-label={`${label}: ${pc(e.mean)}, likely between ${pc(e.lo90)} and ${pc(e.hi90)}${e.base != null ? `, average game ${pc(e.base)}` : ""}`}>
      <div className="absolute inset-x-0 top-1/2 h-px bg-line" />
      {e.lo95 !== undefined && e.hi95 !== undefined && <div className="absolute top-1/2 h-0.5 -translate-y-1/2" style={{ left: at(e.lo95), width: at(e.hi95 - e.lo95), background: "var(--s1)", opacity: 0.6 }} />}
      <div className="absolute top-1/2 h-2 -translate-y-1/2 rounded-full" style={{ left: at(e.lo90), width: at(e.hi90 - e.lo90), background: "var(--s1)", opacity: 0.4 }} />
      {e.base != null && <div className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-fg/70" style={{ left: at(e.base) }} />}
      {e.raw !== undefined && <div className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-muted bg-panel" style={{ left: at(e.raw) }} />}
      <div className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-panel" style={{ left: at(e.mean), background: "var(--s1)" }} />
    </div>
  );
}
const Key = ({ raw = true, base = true }: { raw?: boolean; base?: boolean }) => (
  <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
    <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full" style={{ background: "var(--s1)" }} />Estimate</span>
    <span className="inline-flex items-center gap-1.5"><span className="h-2 w-5 rounded-full" style={{ background: "var(--s1)", opacity: 0.4 }} />Likely range</span>
    {raw && <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full border-2 border-muted" />Before adjustment</span>}
    {base && <span className="inline-flex items-center gap-1.5"><span className="h-3 w-0.5 bg-fg/70" />Average game</span>}
  </p>
);

/** One line on the card. */
export function EstimateLine({ e }: { e: Est }) {
  return (
    <div className="mt-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
        <p><b className="tabular-nums">{pc(e.mean)}</b> <span className="text-muted">of its charted games reach a top 25, adjusted for sample size</span> <TermHelp k="adjusted" /></p>
        <SourceButton compact target={{ kind: "calc", topic: "estimate", title: "Reaches a top 25", version: "bayes, 90% range", facts: [["Estimate", `${pc(e.mean)}, likely ${pc(e.lo90)} to ${pc(e.hi90)}`], ["From its own games", `${Math.round(e.own * 100)}%, the rest from similar games`]] }} />
      </div>
      <Range e={e} label="Reaches a top 25" />
      <p className="text-xs text-muted">Likely {pc(e.lo90)}–{pc(e.hi90)}{e.base !== null ? ` · average game ${pc(e.base)}` : ""}{e.own < 0.5 ? " · mostly based on similar games" : ""}</p>
    </div>
  );
}

const Row = ({ k, term, v }: { k: string; term: TermKey; v: ReactNode }) => <div className="flex items-start justify-between gap-3"><dt className="text-muted">{k} <TermHelp k={term} /></dt><dd className="shrink-0 text-right tabular-nums">{v}</dd></div>;

/** Full panel inside "Show all the evidence". */
export function BayesPanel({ o }: { o: Opp }) {
  const q = useAsync(() => bayesApi.detail(o.opp_key), [o.opp_key]);
  return (
    <div>
      <h5 className="font-semibold">Bayesian analysis: how sure can we be?</h5>
      <Load q={q} rows={3}>
        {(d) => {
          if (!d) return <p className="text-sm text-muted">Not calculated for this idea yet.</p>;
          const e = d.estimates.top;
          return (
            <div className="mt-1 space-y-4 text-sm">
              {e ? <>
                <p>{e.own < 0.5 ? "This estimate leans mostly on similar games, because the idea has few independent games of its own. Treat it as a guess." : "This estimate rests mostly on the idea's own games."}</p>
                <div><p className="mb-1 font-semibold">Reaches a top 25</p><Range e={e} label="Reaches a top 25" /><Key /></div>
                <dl className="space-y-1.5">
                  <Row k="Before adjustment" term="raw" v={`${pc(e.raw)} of ${num(e.games)} games`} />
                  <Row k="Adjusted estimate" term="adjusted" v={pc(e.mean)} />
                  <Row k="Likely range (90%)" term="range" v={<>{pc(e.lo90)}–{pc(e.hi90)}<span className="block text-xs text-muted">95%: {pc(e.lo95)}–{pc(e.hi95)}</span></>} />
                  {e.base !== null && <Row k="Average game" term="baseline" v={pc(e.base)} />}
                  {e.p_above !== null && <Row k="Chance of being above average" term="above" v={<>{chance(e.p_above)}{e.p_material !== undefined && <span className="block text-xs text-muted">clearly above: {chance(e.p_material)}</span>}</>} />}
                  {e.p_parent !== undefined && <Row k="Chance of beating similar games" term="above" v={chance(e.p_parent)} />}
                  <Row k="Independent games" term="effective" v={`${e.n.toFixed(1)} of ${num(e.games)}`} />
                  <Row k="Own evidence" term="borrowed" v={pc(e.own)} />
                  {e.sens && <Row k="With other assumptions" term="stable" v={<>{pc(e.sens[0])}–{pc(e.sens[1])}<span className="block text-xs text-muted">{e.stable ? "conclusion holds" : "conclusion could change"}</span></>} />}
                </dl>
                <Curves e={e} />
              </> : <p className="text-muted">No estimate for reaching a top 25. {d.unavailable.top}</p>}
              {d.moves.length > 0 && <div><p className="font-semibold">Why its place changes between the orders</p><ul className="mt-1 list-disc space-y-1 pl-5">{d.moves.map((m) => <li key={m}>{m}</li>)}</ul></div>}
              <Others d={d.estimates} none={d.unavailable} />
              <Note>These numbers describe games that are already on the charts we collect. They do not say how likely a new game is to succeed. We do not calculate one overall chance either: the parts of the score depend on each other in ways we cannot measure yet.</Note>
            </div>
          );
        }}
      </Load>
    </div>
  );
}

function Curves({ e }: { e: Est }) {
  const data = useMemo(() => curves(e), [e]);
  return (
    <div>
      <p className="font-semibold">Before and after looking at its games <TermHelp k="prior" /></p>
      <div className="h-44 w-full" role="img" aria-label={`Expected from similar games: ${pc(e.parent)}. After its own games: ${pc(e.mean)}.`}>
        <ResponsiveContainer>
          <LineChart data={data} margin={{ top: 8, right: 12, bottom: 4, left: 12 }}>
            <CartesianGrid horizontal={false} {...GRID} />
            <XAxis type="number" dataKey="x" domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} tick={AXIS} tickLine={false} axisLine={{ stroke: "var(--line)" }} tickFormatter={(v: number) => `${v}%`} />
            <YAxis hide domain={[0, 100]} />
            <Tooltip {...tooltipStyle} labelFormatter={(v) => `Share ${Math.round(Number(v))}%`} formatter={(v, n) => [Number(v) >= 60 ? "very plausible" : Number(v) >= 20 ? "plausible" : Number(v) >= 3 ? "unlikely" : "very unlikely", String(n)]} />
            <Line dataKey="before" name="Similar games only" stroke="var(--s2)" strokeWidth={2} strokeDasharray="5 4" dot={false} isAnimationActive={false} />
            <Line dataKey="after" name="With its own games" stroke="var(--s1)" strokeWidth={2} dot={false} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <p className="flex flex-wrap gap-x-4 text-xs text-muted">
        <span className="inline-flex items-center gap-1.5"><span className="w-5 border-t-2 border-dashed" style={{ borderColor: "var(--s2)" }} />Similar games only ({pc(e.parent)})</span>
        <span className="inline-flex items-center gap-1.5"><span className="w-5 border-t-2" style={{ borderColor: "var(--s1)" }} />With its own games ({pc(e.mean)})</span>
      </p>
      <details className="mt-1 text-xs text-muted"><summary className="cursor-pointer">Technical details</summary>
        <p className="mt-1">Beta-Binomial. Prior mean {e.parent.toFixed(3)} from {e.parent_from}, prior strength {e.strength.toFixed(1)} games ({e.strength_from}). Data: {(e.raw * e.n).toFixed(1)} of {e.n.toFixed(1)} effective games.
          Posterior mean {e.mean.toFixed(3)}, standard deviation {e.sd.toFixed(3)}, moved by {(100 * e.shift).toFixed(1)} points.{e.predicted ? ` If the same number of games were drawn again, ${e.predicted[0]} to ${e.predicted[1]} would be expected to reach a top 25 (90%).` : ""}</p></details>
    </div>
  );
}

function Others({ d, none }: { d: Partial<Record<Outcome, Est>>; none: Record<string, string> }) {
  const rest = OUTCOMES.filter((x) => x.key !== "top");
  return (
    <details>
      <summary className="cursor-pointer font-semibold text-accent">Other signals</summary>
      <ul className="mt-2 space-y-3">
        {rest.map((x) => { const e = d[x.key]; return (
          <li key={x.key}>
            <p><b className="font-semibold">{x.label}</b>{e && <span className="tabular-nums"> · {e.mean < 0.1 ? `${(100 * e.mean).toFixed(1)}%` : pc(e.mean)} <span className="text-muted">{x.unit}</span></span>}</p>
            {e ? <><Range e={e} label={x.label} /><p className="text-xs text-muted">{x.help}{e.own < 0.5 ? " Mostly based on similar games." : ""}</p></> : <p className="text-xs text-muted">Not available. {none[x.key]}</p>}
          </li>); })}
        {none.satisfaction && <li><p className="font-semibold">Player satisfaction</p><p className="text-xs text-muted">Not available. {none.satisfaction}</p></li>}
      </ul>
    </details>
  );
}

/** How the range changed from day to day: snapshots of one model version only. */
export function RangeHistory({ s }: { s: Snapshot[] }) {
  const v = s[s.length - 1]?.bayes_version;
  const rows = s.filter((x) => v && x.bayes_version === v).flatMap((x) => { const e = snapshotEstimate(x.b_top); return e ? [{ day: x.calc_date, e }] : []; });
  if (rows.length < 2) return null;
  const step = Math.ceil(rows.length / 8), some = rows.filter((_, i) => (rows.length - 1 - i) % step === 0);
  return (
    <div className="mt-4">
      <p className="text-sm font-semibold">How sure we were, day by day <TermHelp k="range" /></p>
      <ul className="mt-1">{some.map(({ day, e }) => <li key={day} className="flex items-center gap-3 text-xs"><span className="w-20 shrink-0 text-muted">{date(day)}</span><span className="min-w-0 flex-1"><Range e={{ mean: e.mean, lo90: e.lo, hi90: e.hi }} label={day} /></span><span className="w-16 shrink-0 text-right tabular-nums">{pc(e.lo)}–{pc(e.hi)}</span></li>)}</ul>
      <Key raw={false} base={false} />
    </div>
  );
}

// --- map ------------------------------------------------------------------------------------------------

const LEVELS = [{ k: "a", c: "var(--s1)" }, { k: "b", c: "var(--s2)" }, { k: "c", c: "var(--s3)" }] as const;
type Hue = "competition" | "feasibility";
const HUES: Record<Hue, { label: string; names: [string, string, string]; of: (o: Opp) => string | null }> = {
  competition: { label: "Competition", names: ["Low competition", "Medium competition", "High competition"], of: (o) => { const l = competitionLevel(o); return l && { low: "a", medium: "b", high: "c" }[l]; } },
  feasibility: { label: "Difficulty to build", names: ["Easier", "Medium", "Hard"], of: (o) => { const l = difficulty(o); return l && { easy: "a", medium: "b", hard: "c" }[l]; } },
};
interface Pt { x: number; y: number; z: number; k: string; name: string; o: Opp; e: Est; h: string | null; r: Region }

export function SampleNote({ run, scope }: { run: ScoreRun; scope: string }) {
  const s = sample(run.bayes_checks?.[scope]?.top);
  if (!s) return null;
  const text = `We know the traits of ${num(s.known)} of ${num(s.all)} charted games. ${pc(s.here)} of them reach a top 25, against ${pc(s.everyone)} of all charted games.`;
  return s.skewed ? <Note tone="warn">{text} The known games are not typical, so expect these estimates to shift as more games are described.</Note> : <p className="text-sm text-muted">{text}</p>;
}

export function ReliabilityMap({ rows, by, onPick, picked }: { rows: Opp[]; by: Map<string, Bayes>; onPick: (k: string) => void; picked: string | null }) {
  const [hue, setHue] = useState<Hue>("competition"), H = HUES[hue];
  const all: Pt[] = rows.flatMap((o) => { const e = by.get(o.opp_key)?.top, r = e && region(e); return e && r ? [{ x: lift(e)!, y: 100 * e.own, z: e.n, k: o.opp_key, name: o.name, o, e, h: H.of(o), r }] : []; });
  if (!all.length) return <Empty title="Nothing here can be placed on the map.">It needs ideas with games on a ranking we can use. Google Play publishes none, so nothing from Google Play appears here.</Empty>;
  const m = Math.max(10, Math.ceil(Math.max(...all.map((p) => Math.abs(p.x))) / 5) * 5);
  const step = m > 20 ? 20 : 10, ticks = [-2, -1, 0, 1, 2].map((i) => i * step).filter((v) => Math.abs(v) <= m);
  const groups = [...LEVELS.map((l, i) => ({ ...l, name: H.names[i], data: all.filter((p) => p.h === l.k) })), { k: "n", c: "var(--muted)", name: "Not measured", data: all.filter((p) => p.h === null) }].filter((g) => g.data.length);
  return (
    <div className="space-y-4">
      <Chips label="Colour" value={hue} onChange={setHue} options={(Object.keys(HUES) as Hue[]).map((h) => ({ value: h, label: `Colour: ${HUES[h].label.toLowerCase()}` }))} />
      <Card>
        <div className="h-[360px] w-full">
          <ResponsiveContainer>
            <ScatterChart margin={{ top: 10, right: 12, bottom: 28, left: 0 }}>
              <CartesianGrid {...GRID} />
              <XAxis type="number" dataKey="x" domain={[-m, m]} tick={AXIS} ticks={ticks} tickFormatter={pts} label={{ value: "Points above or below the average game", position: "insideBottom", offset: -16, fill: "var(--muted)", fontSize: 12 }} />
              <YAxis type="number" dataKey="y" domain={[0, 100]} tick={AXIS} tickCount={5} width={58} tickFormatter={(v: number) => `${v}%`} label={{ value: "Own evidence →", angle: -90, position: "insideLeft", offset: 14, fill: "var(--muted)", fontSize: 12 }} />
              <ZAxis type="number" dataKey="z" range={[50, 500]} />
              <ReferenceLine x={MATERIAL} stroke="var(--muted)" /><ReferenceLine y={RELIABLE} stroke="var(--muted)" />
              <Tooltip cursor={{ strokeDasharray: "3 3" }} content={({ payload }) => {
                const p = payload?.[0]?.payload as Pt | undefined;
                return p ? <div className="max-w-60 rounded-xl border border-line bg-panel px-3 py-2 text-[13px] shadow"><div className="font-semibold">{p.name}</div><div>{pc(p.e.mean)} reach a top 25 ({pts(p.x)} points) · likely {pc(p.e.lo90)}–{pc(p.e.hi90)}</div><div className="text-muted">{p.e.n.toFixed(0)} independent games · {Math.round(p.y)}% own evidence</div></div> : null;
              }} />
              {groups.map((g) => (
                <Scatter key={g.k} data={g.data} onClick={(e: { payload?: { k: string } }) => e?.payload && onPick(e.payload.k)} isAnimationActive={false}
                  shape={(p: { cx?: number; cy?: number; size?: number; payload?: Pt }) => { const on = p.payload?.k === picked, thin = (p.payload?.y ?? 0) < RELIABLE; return (
                    <circle cx={p.cx} cy={p.cy} r={Math.max(4, Math.sqrt((p.size ?? 50) / Math.PI)) + (on ? 3 : 0)} fill={g.c} fillOpacity={on ? 0.9 : thin ? 0.15 : 0.7} stroke={on ? "var(--fg)" : thin ? g.c : "var(--panel)"} strokeWidth={thin && !on ? 1.5 : 2} style={{ cursor: "pointer" }} />); }} />
              ))}
            </ScatterChart>
          </ResponsiveContainer>
        </div>
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
          {groups.map((g) => <span key={g.k} className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full" style={{ background: g.c }} />{g.name} ({g.data.length})</span>)}
          <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full border border-muted" />Pale = mostly based on similar games</span><span>Dot size = independent games <TermHelp k="effective" /></span>
          {rows.length > all.length && <span>{num(rows.length - all.length)} ideas have no estimate</span>}
        </div>
        <p className="mt-2 text-xs text-muted">Up = its own games carry the estimate <TermHelp k="borrowed" />. Right = its games reach a top 25 more often than the average game <TermHelp k="baseline" />. The lines mark {MATERIAL} points and {RELIABLE}%.</p>
      </Card>
      <div className="grid gap-3 sm:grid-cols-2">
        {(Object.keys(REGIONS) as Region[]).map((r) => { const list = all.filter((p) => p.r === r).sort((a, b) => b.e.lo90 - a.e.lo90 || a.k.localeCompare(b.k)); return (
          <Card key={r}>
            <h4 className="font-semibold">{REGIONS[r].label} <span className="font-normal text-muted">({num(list.length)})</span></h4>
            <p className="text-sm text-muted">{REGIONS[r].text}</p>
            <PointList list={list} onPick={onPick} />
          </Card>); })}
      </div>
    </div>
  );
}
function PointList({ list, onPick }: { list: Pt[]; onPick: (k: string) => void }) {
  const [n, setN] = useState(4);
  if (!list.length) return <p className="mt-2 text-sm text-muted">None.</p>;
  return <>
    <ul className="mt-2 divide-y divide-line text-sm">{list.slice(0, n).map((p) => <li key={p.k} className="flex items-center justify-between gap-3 py-1.5"><button className="min-w-0 text-left underline-offset-2 hover:underline" onClick={() => onPick(p.k)}>{p.name}</button><span className="shrink-0 tabular-nums text-muted">{pc(p.e.mean)} ({pc(p.e.lo90)}–{pc(p.e.hi90)})</span></li>)}</ul>
    {list.length > n && <button className="mt-1 text-sm font-semibold text-accent" onClick={() => setN(n + 20)}>Show more ({num(list.length - n)})</button>}
  </>;
}

// --- comparison -------------------------------------------------------------------------------------------

export const MAX_COMPARE = 5;
const LETTER = "ABCDE";
const Tag = ({ i }: { i: number }) => <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-sunken text-xs font-bold">{LETTER[i]}</span>;

export function Compare({ keys, run, scopeLabel, chip, onRemove, onPick }: { keys: string[]; run: ScoreRun; scopeLabel: (s: string) => string; chip: (ids: number[]) => ReactNode; onRemove: (k: string) => void; onPick: (k: string) => void }) {
  const q = useAsync(async () => {
    const [o, b] = await Promise.all([radarApi.byKeys(keys), bayesApi.byKeys(keys)]);
    const d = await radarApi.details(o[0]?.run_id ?? run.run_id, keys);
    const om = new Map(o.map((x) => [x.opp_key, x])), bm = new Map(b.map((x) => [x.opp_key, x]));
    return keys.flatMap((k) => (om.has(k) ? [{ o: om.get(k)!, b: bm.get(k), d: d.get(k) }] : []));
  }, [keys.join("~")]);
  if (!keys.length) return <Empty title="Nothing to compare yet.">Use “Compare” on up to {MAX_COMPARE} cards in the Ideas tab, then come back here.</Empty>;
  return (
    <Load q={q} rows={4}>
      {(rows) => !rows.length ? <Empty title="These ideas are not in the latest calculation." /> : (
        <div className="space-y-4">
          <Card>
            <ul className="space-y-2">{rows.map(({ o }, i) => <li key={o.opp_key} className="flex items-center gap-3 text-sm"><Tag i={i} /><button className="min-w-0 flex-1 text-left" onClick={() => onPick(o.opp_key)}><b className="font-semibold">{o.name}</b><span className="block text-xs text-muted">{scopeLabel(o.scope)} · {num(o.n_games)} games</span></button>
              <button className="text-sm font-semibold text-accent" aria-label={`Remove ${o.name}`} onClick={() => onRemove(o.opp_key)}>Remove</button></li>)}</ul>
            {rows.length < 2 && <p className="mt-3 text-sm text-muted">Add at least one more idea to compare.</p>}
          </Card>
          <Card>
            <h4 className="font-semibold">Reaches a top 25 <TermHelp k="adjusted" /></h4>
            <ul className="mt-2 space-y-2">{rows.map(({ o, b }, i) => <li key={o.opp_key} className="flex items-center gap-3 text-sm"><Tag i={i} />{b?.top ? <><span className="min-w-0 flex-1"><Range e={b.top} label={o.name} /></span><span className="w-24 shrink-0 text-right tabular-nums">{pc(b.top.mean)}<span className="block text-xs text-muted">{pc(b.top.lo90)}–{pc(b.top.hi90)}</span></span></> : <span className="text-muted">No estimate: no ranking we can use, or too few charted games.</span>}</li>)}</ul>
            <div className="mt-2"><Key /></div>
          </Card>
          {rows.length > 1 && <Pairs rows={rows} />}
          <div className="grid gap-4 lg:grid-cols-2">
            <Metric title="Independent games" term="effective" rows={rows.map((r) => r.b?.top?.n ?? null)} fmt={(v) => v.toFixed(1)} />
            <Metric title="Own evidence" term="borrowed" rows={rows.map((r) => (r.b?.top ? 100 * r.b.top.own : null))} max={100} fmt={(v) => `${Math.round(v)}%`} />
            {COMPONENTS.map((c) => <Metric key={c.key} title={c.label} rows={rows.map((r) => r.o[c.key])} max={100} fmt={(v) => String(Math.round(v))} />)}
            <Metric title="Evidence measured" rows={rows.map((r) => r.o.coverage)} max={100} fmt={(v) => `${Math.round(v)}%`} />
          </div>
          {rows.map(({ o, d }, i) => d && (
            <Card key={o.opp_key}>
              <h4 className="flex items-center gap-2 font-semibold"><Tag i={i} />{o.name}</h4>
              <Facts title="For" items={d.why} /><Facts title="Risks" items={d.fail} />
              {d.examples.length > 0 && <div className="mt-3"><p className="mb-1.5 text-sm text-muted">Games behind it</p>{chip(d.examples.slice(0, 4))}</div>}
            </Card>))}
        </div>
      )}
    </Load>
  );
}
const Facts = ({ title, items }: { title: string; items: string[] }) => items.length ? <div className="mt-2 text-sm"><p className="text-muted">{title}</p><ul className="list-disc space-y-0.5 pl-5">{items.slice(0, 4).map((t) => <li key={t}>{t}</li>)}</ul></div> : null;

function Metric({ title, term, rows, max, fmt }: { title: string; term?: TermKey; rows: (number | null)[]; max?: number; fmt: (v: number) => string }) {
  const top = max ?? Math.max(1, ...rows.map((v) => v ?? 0));
  return (
    <Card>
      <h4 className="text-sm font-semibold">{title} {term && <TermHelp k={term} />}</h4>
      {rows.every((v) => v === null) ? <p className="mt-1 text-sm text-muted">Not measured for any of them yet.</p> : (
        <ul className="mt-2 space-y-1.5">{rows.map((v, i) => <li key={i} className="flex items-center gap-3 text-sm"><Tag i={i} /><span className="h-2 min-w-0 flex-1">{v !== null && <span className="block h-full rounded-r bg-accent" style={{ width: `${(100 * v) / top}%` }} />}</span><span className={`w-16 shrink-0 text-right tabular-nums ${v === null ? "text-muted" : ""}`}>{v === null ? "no data" : fmt(v)}</span></li>)}</ul>)}
    </Card>
  );
}

function Pairs({ rows }: { rows: { o: Opp; b?: Bayes }[] }) {
  const out = rows.flatMap((a, i) => rows.slice(i + 1).map((b, j) => ({ i, k: i + 1 + j, a, b, s: a.b && b.b ? superiority(a.b, b.b) : null })));
  const settled = out.filter((x) => x.s && verdict(x.s.p) === "clear").length;
  return (
    <Card>
      <h4 className="font-semibold">Is one really better? <TermHelp k="versus" /></h4>
      <p className="mt-1 text-sm">{settled === 0 ? "No. The evidence does not separate any of them." : settled === out.length ? "Every pair is separated, for reaching a top 25 only." : `${settled} of ${out.length} pairs are separated. The others are too close to call.`}</p>
      <ul className="mt-2 divide-y divide-line text-sm">{out.map((x) => {
        const w = x.s && (x.s.p >= 0.5 ? [x.a, x.b, x.s.p] as const : [x.b, x.a, 1 - x.s.p] as const), v = x.s && verdict(x.s.p);
        return <li key={`${x.i}${x.k}`} className="flex items-start gap-2 py-2"><Tag i={x.i} /><Tag i={x.k} /><span className="min-w-0">
          {!x.s || !w ? (x.a.o.scope !== x.b.o.scope ? "Different markets, so the averages differ. No direct comparison." : "At least one has no estimate, so they cannot be compared.")
            : v === "open" ? <>Too close to call ({chance(w[2])} for {w[0].o.name}).</>
              : <>{w[0].o.name} {v === "clear" ? "very likely reaches" : "may reach"} a top 25 more often than {w[1].o.name} ({chance(w[2])}).</>}
          {x.s && x.s.shared > 0 && <span className="block text-xs text-muted">{x.s.shared === 1 ? "1 game belongs to both and is counted once." : `${num(x.s.shared)} games belong to both and are counted once.`}</span>}
          {(x.a.b?.top && x.a.b.top.own < 0.5) || (x.b.b?.top && x.b.b.top.own < 0.5) ? <span className="block text-xs text-muted">At least one side leans mostly on similar games.</span> : null}
        </span></li>; })}</ul>
      <p className="mt-2 text-xs text-muted">About chart positions of existing games only. Cost, taste and originality are not part of it.</p>
    </Card>
  );
}

// --- research -----------------------------------------------------------------------------------------------

const ACTIONS: { value: string; label: string }[] = [{ value: "", label: "All" }, { value: "verify", label: "Check games by hand" }, { value: "comparables", label: "Study similar games" }, { value: "regions", label: "More countries" }, { value: "prototype", label: "Small prototype" }, { value: "reviews", label: "Player reviews" }, { value: "history", label: "More history" }];
export function ResearchNext({ scope, rows, onPick }: { scope: string; rows: Opp[]; onPick: (k: string) => void }) {
  const q = useAsync(() => bayesApi.research(scope), [scope]);
  const [act, setAct] = useState(""), [n, setN] = useState(6), by = new Map(rows.map((o) => [o.opp_key, o]));
  return (
    <Section title="Research next" hint="Where a little work may teach us the most. A rule of thumb, not a forecast.">
      <Load q={q} rows={4}>
        {(d) => {
          const have = new Set(d.flatMap((r) => r.research.actions.map((a) => a.key)));
          const list = d.filter((r) => by.has(r.opp_key) && (!act || r.research.actions.some((a) => a.key === act)));
          return <div className="space-y-3">
            <Chips label="Kind of research" value={act} onChange={(v) => { setAct(v); setN(6); }} options={ACTIONS.filter((a) => !a.value || have.has(a.value))} />
            {!list.length && <Empty title="No research idea here.">Without games on a ranking we can use, there is nothing to sharpen.</Empty>}
            <div className="grid gap-3 lg:grid-cols-2">{list.slice(0, n).map((r) => <ResearchCard key={r.opp_key} r={r} o={by.get(r.opp_key)!} act={act} onPick={onPick} />)}</div>
            {list.length > n && <button className="btn w-full" onClick={() => setN(n + 6)}>Show more ({num(list.length - n)} left)</button>}
          </div>;
        }}
      </Load>
    </Section>
  );
}
function ResearchCard({ r, o, act, onPick }: { r: ResearchRow; o: Opp; act: string; onPick: (k: string) => void }) {
  const a = [...r.research.actions].sort((x, y) => Number(y.key === act) - Number(x.key === act));
  return (
    <Card>
      <div className="flex items-start justify-between gap-3">
        <button className="min-w-0 text-left" onClick={() => onPick(o.opp_key)}><h4 className="font-semibold leading-snug">{o.name}</h4><span className="text-xs text-muted">{num(o.n_games)} games</span></button>
        <span className="shrink-0 text-right"><b className="text-lg tabular-nums">{Math.round(r.research.priority)}</b> <TermHelp k="priority" /><span className="block text-xs text-muted">priority</span></span>
      </div>
      {r.top && <div className="mt-2"><Range e={r.top} label="Reaches a top 25" /><p className="text-xs text-muted">{pc(r.top.mean)} reach a top 25, likely {pc(r.top.lo90)}–{pc(r.top.hi90)}</p></div>}
      <ol className="mt-3 space-y-2 text-sm">{a.slice(0, 3).map((x, i) => <li key={x.key} className="flex gap-2"><span className="text-muted">{i + 1}.</span><span><b className="font-semibold">{x.title}</b><span className="block text-muted">{x.why}</span></span></li>)}</ol>
    </Card>
  );
}

// --- data readiness --------------------------------------------------------------------------------------------

export function DataStatus({ run, scope, scopeLabel }: { run: ScoreRun; scope: string; scopeLabel: (s: string) => string }) {
  const q = useAsync(async () => { const [t, r, c] = await Promise.all([bayesApi.readiness(), bayesApi.reviews(), intelApi.coverage()]); return { t, r, c }; }, []);
  const days = Math.max(0, ...Object.values(run.sources.ranking_history_days ?? {})), gl = run.sources.genre_lists;
  return (
    <div className="space-y-6">
      <SampleNote run={run} scope={scope} />
      <Section title="What the numbers rest on" hint="More of each makes the ranges narrower and unlocks missing parts.">
        <Card><div className="space-y-4">
          <Progress value={Math.min(days, 14)} max={14} label={`Chart history, days (${days} collected; 14 needed for trends)`} />
          {gl && <Progress value={gl.genres_read} max={gl.genres} label="App Store genre lists read" />}
          <Load q={q} rows={2}>{({ r, c }) => <>
            <Progress value={run.sources.games_scored ?? 0} max={run.sources.games ?? 0} label="Games with known traits" />
            {c && <Progress value={c.fully_reviewed} max={c.games} label="Games checked by hand" />}
            <p className="text-sm"><b className="font-semibold">Player reviews: {num(r.stored)}.</b> <span className="text-muted">{r.approved ? `${r.approved} approved source${r.approved > 1 ? "s" : ""}.` : `None of the ${r.sources} sources we looked at is approved, so nothing is collected.`}</span></p></>}</Load>
        </div></Card>
      </Section>
      <Section title="Ready for predictions?" hint="No prediction model runs today. This shows what one would need first.">
        <Load q={q} rows={3}>{({ t }) => !t.length ? <Empty title="Collection of this data has not started." /> : (
          <Card><p className="mb-3 text-sm">What happens to each game after a while <TermHelp k="training" /></p>
            <ul className="space-y-4">{[...new Set(t.map((x) => x.horizon))].map((h) => { const l = t.filter((x) => x.horizon === h), w = Math.max(...l.map((x) => x.weeks)), need = Math.max(...l.map((x) => x.need_weeks)), ok = l.filter((x) => x.ready).length; return (
              <li key={h}><Progress value={Math.min(w, need)} max={need} label={`${h} days later: weeks with a known outcome`} />
                <p className="mt-1 text-xs text-muted">{ok ? `${ok} of ${l.length} outcomes ready.` : "Not ready."}{w === 0 && l[0].next_label_day ? ` First outcome on ${date(l[0].next_label_day)}.` : ""}</p></li>); })}</ul>
            <details className="mt-3 text-sm"><summary className="cursor-pointer text-muted">What counts as an outcome</summary><ul className="mt-2 space-y-1.5">{t.filter((x) => x.horizon === t[0].horizon).map((x) => <li key={x.label}><b className="font-semibold">{x.label.replace(/_/g, " ")}</b> <span className="text-muted">{x.description} Needs {num(x.need_games)} games with at least {num(x.need_each)} yes and {num(x.need_each)} no.</span></li>)}</ul>
              <p className="mt-2 text-muted">A game we no longer see is marked as unknown, never as a failure.</p></details></Card>)}</Load>
      </Section>
      <Section title="How the adjusted estimates work"><ModelNote run={run} scope={scope} label={scopeLabel(scope)} /></Section>
    </div>
  );
}
function ModelNote({ run, scope, label }: { run: ScoreRun; scope: string; label: string }) {
  const c = run.bayes_checks?.[scope];
  return (
    <Card>
      <ul className="list-disc space-y-1.5 pl-5 text-sm">
        <li>One game counts once, however many countries or days it appears in.</li>
        <li>An idea with few games is pulled towards similar games outside it. An idea with many games hardly moves.</li>
        <li>Similar games always come from the same store. App Store charts never fill in for Google Play.</li>
        <li>The original score is unchanged. These estimates stand next to it.</li>
      </ul>
      <details className="mt-3 text-sm"><summary className="cursor-pointer font-semibold text-accent">Model checks for {label.toLowerCase()}</summary>
        {!c ? <p className="mt-2 text-muted">No checks for this market.</p> : <ul className="mt-2 space-y-3">{OUTCOMES.filter((x) => c[x.key]?.baseline !== undefined).map((x) => { const k = c[x.key]; return (
          <li key={x.key}><p className="font-semibold">{x.label}</p><p className="text-muted">{num(k.games)} games, average {pc(k.baseline!)}, {num(k.groups)} ideas.{k.strength ? ` Similar games weigh as much as ${k.strength[0]} to ${k.strength[2]} games of its own.` : ""}
            {k.publisher_correlation !== undefined ? ` Games of one publisher resemble each other by ${k.publisher_correlation}.` : ""}{k.prior_predictive_90 !== undefined ? ` The expected 90% range contained ${pc(k.prior_predictive_90)} of the observed shares before, and ${pc(k.posterior_predictive_90 ?? 0)} after, using the idea's own games.` : ""}</p></li>); })}</ul>}
        <p className="mt-3 text-muted">Model {run.bayes_version ?? "–"}, settings {run.bayes_config ?? "–"}. Whether this ranks better than the original order can only be tested once future outcomes exist.</p>
      </details>
    </Card>
  );
}
