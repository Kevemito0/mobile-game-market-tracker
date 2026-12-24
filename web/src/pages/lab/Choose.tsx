import { lazy, low, T } from "../../lib/lang";
import { useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ConceptReport } from "../../components/lab/ConceptReport";
import { daysText, GameIcons, WithLab } from "../../components/lab/parts";
import { LearningOff, LevelCard } from "../../components/taste/parts";
import { Sheet } from "../../components/Sheet";
import { Badge, Card, Chips, Empty, ErrorBox, Loading, Note, Page } from "../../components/ui";
import { CORE, EXPERIENCES } from "../../lab/design";
import type { Ctx } from "../../lab/engine";
import { themeLabel } from "../../components/lab/parts";
import type { Concept } from "../../lab/types";
import { fit } from "../../taste/bt";
import { pairKey, pairsOf, rowsOf, type PairAction, type PairEv, type Question } from "../../taste/events";
import type { Seen } from "../../taste/features";
import { nextPair, type Ask } from "../../taste/pairs";
import { NEED } from "../../taste/stages";
import { pool, seenOf, tasteApi, today, useLog, useTaste } from "../../taste/store";

const LIKE = lazy({ fun: "More fun", original: "More original", easier: "Easier to develop", market: "Better market potential", visual: "Better visual potential", progression: "Better progression", depth: "Better gameplay depth", satisfying: "More satisfying interaction" } as const);
const DISLIKE = lazy({ complicated: "Too complicated", familiar: "Too familiar", expensive: "Too expensive", style: "Not my style" } as const);
const SIZES = [5, 10];

export default function Choose() {
  return <Page title="Which would you rather build?" subtitle={T`Two ideas at a time. Your choices teach the Lab what suits you, never what sells.`}><WithLab>{(ctx) => <Room ctx={ctx} />}</WithLab></Page>;
}
function Side({ c, ctx, name, open }: { c: Concept; ctx: Ctx; name: string; open: () => void }) {
  const d = c.design, m = CORE[d.main], near = c.report.originality.close.slice(0, 3), L = ctx.label;
  return <article className="flex min-w-0 flex-col rounded-2xl border border-line bg-panel p-4"><p className="mb-1.5 flex flex-wrap gap-1.5"><Badge tone="info">{name}</Badge><Badge>{L(d.genre)}</Badge></p><h2 className="text-lg font-bold">{d.title}</h2><p className="mt-1 text-[15px]">{d.pitch}</p>
    <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">{([[T`Main mechanic`, L(d.main)], [T`Joined with`, d.second ? L(d.second) : "–"], [T`Theme`, themeLabel(d.theme)], [T`Player feels`, m ? m.exp.map((e) => low(EXPERIENCES[e])).join(", ") : "–"], [T`Core loop`, L(d.coreLoop)], [T`First version`, daysText(c)]] as const).map(([k, v]) => <div key={k} className="contents"><dt className="text-muted">{k}</dt><dd className="min-w-0 break-words">{v}</dd></div>)}</dl>
    <div className="mt-auto flex items-center justify-between gap-2 pt-3">{near.length ? <span className="flex items-center gap-2 text-xs text-muted"><GameIcons games={near} />{T`Nearest games`}</span> : <span className="text-xs text-muted">{T`No near game known`}</span>}<button type="button" className="btn" onClick={open} aria-label={T`Show more details of ${d.title}`}>{T`Details`}</button></div></article>;
}
function Room({ ctx }: { ctx: Ctx }) {
  const t = useTaste(ctx), log = useLog(), [q, setQ] = useState<Question>("build"), [size, setSize] = useState(5), [run, setRun] = useState<{ n: number; seed: number } | null>(null), [ask, setAsk] = useState<Ask | null>(null), [open, setOpen] = useState<Concept | null>(null), [last, setLast] = useState<{ id: number; text: string; reasons: string[]; ask: Ask; none: boolean } | null>(null), [busy, setBusy] = useState(false), [msg, setMsg] = useState<string | null>(null), began = useRef(0);
  const ideas = useMemo(() => (run ? pool(ctx, t.profile, run.seed, { each: 9 }) : []), [ctx, t.profile, run?.seed]), seen = useMemo(() => ideas.map((c) => seenOf(c, t.profile)), [ideas, t.profile]);
  const draw = (xs: Seen[], just?: Ask) => { const ps = pairsOf(t.evs).filter((x) => x.q === q), rows = rowsOf(ps), now: PairEv[] = just ? [{ id: 0, a: xs[just.left], b: xs[just.right], action: "skip", q, random: false, key: pairKey(xs[just.left], xs[just.right]), reasons: [], at: "" }] : []; setAsk(nextPair(xs, [...ps, ...now], rows.length >= 5 ? fit(rows) : null, Math.random)); began.current = Date.now(); };
  if (t.error && !t.ready) return <ErrorBox error={t.error} retry={t.reload} />;
  if (!t.ready) return <Loading rows={5} retry={t.reload} />;
  if (!t.profile.learn.on) return <Card title={T`Learning is off`}><LearningOff /></Card>;
  const start = () => { const seed = today() * 7 + Math.floor(Math.random() * 1000); setRun({ n: 0, seed }); setLast(null); setMsg(null); draw(pool(ctx, t.profile, seed, { each: 9 }).map((c) => seenOf(c, t.profile))); };
  const finish = async () => { if (!t.due) return; setMsg(T`Checking whether the new answers make a better model…`); try { const r = await t.train("build"); setMsg(!r ? null : r.report.passed ? T`Version ${r.version} passed its test and is in use now.` : T`Version ${r.version} was trained, but did not beat the simpler ways on answers it had not seen. It is not used.`); } catch { setMsg(T`The training did not work this time. Your answers are safe.`); } };
  const answer = async (action: PairAction) => {
    if (!ask || !run) return; const a = seen[ask.left], b = seen[ask.right]; setBusy(true); setMsg(null);
    try {
      const e = await log.log({ kind: "pair", ref: pairKey(a, b).slice(0, 300), action, source: "choose", shown: { a, b, q, purpose: ask.purpose, chance: ask.chance, pool: ask.pool, position: run.n + 1, seconds: Math.round((Date.now() - began.current) / 1000), day: ctx.day } });
      const win = action === "prefer_a" ? a : action === "prefer_b" ? b : null;
      setLast({ id: e.event_id, reasons: [], ask, none: action === "neither", text: win ? T`You prefer “${win.title}”.` : { both: T`You like both.`, neither: T`You want neither.`, skip: T`Skipped. This is not counted as a dislike.`, unsure: T`Not sure. This is not counted as a dislike.` }[action as "both"] });
      const n = run.n + 1; setRun({ ...run, n }); if (n < size) { draw(seen, ask); window.scrollTo({ top: 0 }); } else { setAsk(null); void finish(); }
    } catch { setMsg(T`Not saved. Try again.`); } finally { setBusy(false); }
  };
  const reason = async (k: string) => { if (!last) return; const next = last.reasons.includes(k) ? last.reasons.filter((x) => x !== k) : [...last.reasons, k].slice(0, 8); setLast({ ...last, reasons: next }); try { await tasteApi.reasons(last.id, next); } catch { setMsg(T`The reason was not saved.`); } };
  const undo = async () => { if (!last || !run) return; setBusy(true); try { await log.undo(last.id); setAsk(last.ask); setRun({ ...run, n: Math.max(0, run.n - 1) }); setLast(null); } catch { setMsg(T`That did not work. Try again.`); } finally { setBusy(false); } };
  const why = last && <div className="rounded-2xl border border-line bg-panel p-3"><p role="status" className="flex flex-wrap items-center justify-between gap-2 text-sm"><b>{last.text}</b><button type="button" className="btn" disabled={busy} onClick={() => void undo()}>{T`Take back`}</button></p>
    <details className="text-sm"><summary className="min-h-9 cursor-pointer py-1.5 text-muted">{T`Why? (only if you want to)`}</summary><div className="flex flex-wrap gap-1.5 pb-1">{Object.entries({ ...(last.none ? {} : LIKE), ...DISLIKE }).map(([k]) => <button key={k} type="button" aria-pressed={last.reasons.includes(k)} onClick={() => void reason(k)} className={`min-h-9 rounded-full border px-3 text-sm ${last.reasons.includes(k) ? "border-accent bg-accent/12 font-semibold text-accent" : "border-line"}`}>{k in LIKE ? LIKE[k as keyof typeof LIKE] : DISLIKE[k as keyof typeof DISLIKE]}</button>)}</div></details></div>;
  if (!run || run.n >= size) return <>
    {why}{msg && <Note>{msg}</Note>}
    <Card title={run ? T`Done for now` : T`A short round`}><div className="space-y-4"><p className="text-[15px]">{run ? T`Thank you. A few answers now and then are worth more than many at once.` : T`You see two ideas inside your limits and say which one you would rather make. There is no right answer.`}</p>
      <Chips<Question> label={T`Question`} value={q} onChange={(v) => { setQ(v); setRun(null); }} options={[{ value: "build", label: T`Would rather build` }, { value: "play", label: T`Would rather play` }]} /><Chips label={T`Number of pairs`} value={String(size)} onChange={(v) => setSize(Number(v))} options={SIZES.map((n) => ({ value: String(n), label: T`${n} pairs` }))} />
      <div className="flex flex-wrap gap-2"><button type="button" className="btn-primary" onClick={start}>{run ? T`Another round` : T`Start the round`}</button>{run && <Link className="btn" to="/lab/for-you">{T`See my suggestions`}</Link>}<Link className="btn" to="/lab/me">{T`My Design Profile`}</Link></div></div></Card>
    <LevelCard s={t.state} on model={!!t.active}><p className="mt-2 text-sm text-muted">{T`A model needs ${NEED.test} different comparisons before it can be tested honestly. Until then, suggestions follow what you said and liked.`}</p></LevelCard></>;
  const A = ask && ideas[ask.left], B = ask && ideas[ask.right];
  return <>
    <p className="text-sm text-muted" aria-live="polite">{T`Pair ${Math.min(size, run.n + 1)} of ${size}.`}{" "}{q === "build" ? T`Which one would you rather build?` : T`Which one would you rather play?`}</p>
    {why}{msg && <Note tone="warn">{msg}</Note>}
    {A && B ? <><div className="grid gap-3 md:grid-cols-2"><Side c={A} ctx={ctx} name="A" open={() => setOpen(A)} /><Side c={B} ctx={ctx} name="B" open={() => setOpen(B)} /></div>
      <div className="sticky bottom-20 z-10 space-y-2 rounded-2xl border border-line bg-panel p-2 shadow-lg md:static md:border-0 md:bg-transparent md:p-0 md:shadow-none"><div className="grid grid-cols-2 gap-2"><button type="button" className="btn-primary min-h-12" disabled={busy} onClick={() => void answer("prefer_a")}>{T`Prefer A`}</button><button type="button" className="btn-primary min-h-12" disabled={busy} onClick={() => void answer("prefer_b")}>{T`Prefer B`}</button></div>
        <div className="grid grid-cols-4 gap-1.5">{([["both", T`Both`], ["neither", T`Neither`], ["unsure", T`Unsure`], ["skip", T`Skip`]] as const).map(([k, l]) => <button key={k} type="button" className="btn justify-center px-1" disabled={busy} onClick={() => void answer(k)}>{l}</button>)}</div></div></> : ideas.length ? <Empty icon="lab" title={T`No new pair inside your limits`}>{T`Loosen a limit in your profile, or come back tomorrow for other ideas.`}</Empty> : <Empty icon="lab" title={T`No idea fits your limits`}>{T`Allow more days or fewer restrictions in your profile.`}</Empty>}
    {open && <Sheet full label={open.design.title} title={open.design.title} onClose={() => setOpen(null)}><div className="p-4"><ConceptReport c={open} ctx={ctx} /></div></Sheet>}
    <p className="text-xs text-muted">{T`Sides are shuffled. About one pair in three is drawn at random and kept to test the model.`}</p>
  </>;
}
