import { cap, lazy, low, T } from "../../lib/lang";
import { useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { BELIEF, fun, loopIssues, transfer } from "../../lab/critique";
import { themeOf, TEXT_CLOSE, type Ctx } from "../../lab/engine";
import { candidates, specOf } from "../../lab/generate";
import { fill, CORE } from "../../lab/design";
import { MODES, type Concept, type Design } from "../../lab/types";
import { getBench, labApi, sameIdea, setBench, useBench, useConcepts, useSpoken } from "../../lab/store";
import { GameList } from "../Games";
import { Icon } from "../Icon";
import { Badge, Chips, Note } from "../ui";
import { Bullets, daysOver, daysText, Done, Facts, GameIcons, KindBadge, KindLegend, Measures } from "./parts";
import { LoopDiagram } from "./LoopDiagram";

const LEVEL = lazy({ observed: ["Seen together in games", "ok"], designed: ["Fits by design rules", "info"], inferred: ["Weak clue only", "warn"], unknown: ["No reason found yet", "none"], clash: ["Works against each other", "risk"] } as const);
export const levelBadge = (l: keyof typeof LEVEL) => <Badge tone={LEVEL[l][1]}>{LEVEL[l][0]}</Badge>;

export function SaveIdea({ c, onSaved }: { c: Concept; onSaved?: (id: number) => void }) {
  const q = useConcepts(), row = q.data?.find((r) => sameIdea({ ...c, design: r.design }, c)), [busy, setBusy] = useState(false), [err, setErr] = useState(false);
  const go = async () => { setBusy(true); setErr(false); try { const r = await labApi.create(c); await q.refresh(); onSaved?.(r.concept_id); } catch { setErr(true); } finally { setBusy(false); } };
  return row ? <Link className="btn" to={`/lab/ideas?id=${row.concept_id}`}><Icon name="check" className="h-4 w-4 text-up" />{T`Saved`}</Link> : <button type="button" className="btn-primary" disabled={busy || !q.data} onClick={go}>{err ? T`Not saved, try again` : busy ? T`Saving…` : T`Save idea`}</button>;
}
/** Up to four ideas next to each other. */
export function CompareIdea({ c }: { c: Concept }) {
  const { compare } = useBench(), on = compare.some((x) => x.key === c.key);
  return <button type="button" className="btn" aria-pressed={on} disabled={!on && compare.length >= 4} onClick={() => { const l = getBench().compare; setBench({ compare: on ? l.filter((x) => x.key !== c.key) : [...l, c] }); }}><Icon name="compare" className={`h-4 w-4 ${on ? "text-accent" : ""}`} />{on ? T`In comparison` : T`Compare`}</button>;
}
export function useOpenBuilder() { const nav = useNavigate(); return (c: Concept, id: number | null = null) => { setBench({ draft: c, draftId: id, draftDirty: id === null }); nav(id ? `/lab/builder?id=${id}` : "/lab/builder"); }; }

export function ConceptCard({ c: raw, ctx, best, open }: { c: Concept; ctx: Ctx; best?: string[]; open: () => void }) {
  const c = useSpoken(raw), d = c.design, r = c.report, L = ctx.label, close = r.originality.close.slice(0, 3), miss = r.answered[1] - r.answered[0];
  return (
    <article className="flex min-w-0 flex-col rounded-2xl border border-line bg-panel p-4">
      <p className="mb-1.5 flex flex-wrap gap-1.5"><Badge>{L(d.genre)}</Badge><Badge tone="info">{L(d.main)}</Badge>{d.second && <Badge tone="info">{L(d.second)}</Badge>}{best?.map((b) => <Badge key={b} tone="opp">{b}</Badge>)}</p>
      <h3 className="text-lg font-bold">{d.title}</h3>
      <p className="mt-1 text-[15px]">{d.pitch}</p>
      <dl className="mt-3 space-y-1.5 text-sm">
        <div><dt className="inline font-semibold">{T`What sets it apart:`}{" "}</dt><dd className="inline">{r.originality.uncommon[0] ? `${r.originality.uncommon[0]}.` : T`Mostly the theme. Our data has games with the same mechanics.`}</dd></div>
        <div><dt className="inline font-semibold">{T`Riskiest guess:`}{" "}</dt><dd className="inline">{d.weakest}</dd></div>
        <div><dt className="inline font-semibold">{T`First playable version:`}{" "}</dt><dd className="inline">{daysText(c)}. {daysOver(c)}</dd></div>
        <div><dt className="inline font-semibold">{T`Market questions answered:`}{" "}</dt><dd className="inline">{T`${r.answered[0]} of ${r.answered[1]}${miss > 0 && T`, ${miss} open`}`}</dd></div>
      </dl>
      <div className="mt-3 flex items-center justify-between gap-3 border-t border-line pt-3">{close.length ? <span className="flex min-w-0 items-center gap-2 text-xs text-muted"><GameIcons games={close} /><span className="truncate">{T`Nearest games`}</span></span> : <span className="text-xs text-muted">{T`No near game known`}</span>}
        <button type="button" className="btn shrink-0" onClick={open} aria-label={T`Open the report of ${d.title}`}>{T`Open report`}</button></div>
    </article>
  );
}

const Block = ({ title, children }: { title: ReactNode; children: ReactNode }) => <section className="min-w-0"><h3 className="mb-1.5 font-semibold">{title}</h3>{children}</section>;
type Tab = "idea" | "evidence" | "play" | "original" | "work";
export function ConceptReport({ c: raw, ctx }: { c: Concept; ctx: Ctx }) {
  const c = useSpoken(raw), [tab, setTab] = useState<Tab>("idea"), d = c.design, r = c.report, L = ctx.label, name = (id: number) => ctx.atlas.byId.get(id)?.name ?? T`Game ${id}`;
  return (
    <div className="space-y-5">
      <Chips<Tab> label={T`Part of the report`} value={tab} onChange={setTab} options={[{ value: "idea", label: T`Idea` }, { value: "play", label: T`Gameplay` }, { value: "evidence", label: T`Evidence` }, { value: "original", label: T`Similar games` }, { value: "work", label: T`Work and risks` }]} />
      {c.origin.evidenceLang && <Note>{T`The evidence was saved in another language on ${c.report.dataDay} and is shown as it was written.`}</Note>}
      {tab === "idea" && <Idea c={c} ctx={ctx} />}
      {tab === "play" && <Play c={c} ctx={ctx} />}
      {tab === "evidence" && <>
        <Note>{T`These facts are about comparable games. No number here predicts what your game will do.`}</Note>
        <Facts facts={r.facts} name={name} /><p className="text-sm text-muted">{T`Data of ${r.dataDay}. ${r.answered[0]} of ${r.answered[1]} questions about the market can be answered.`}</p><KindLegend /></>}
      {tab === "original" && <Original c={c} ctx={ctx} />}
      {tab === "work" && <>
        <Block title={T`First playable version`}><p className="text-sm">{T`${cap(daysText(c))} for ${low(r.effort.team)}, by our effort rules. An estimate, not a promise. ${daysOver(c)}`}</p>
          <ul className="mt-2 divide-y divide-line text-sm">{r.effort.parts.map((p) => <li key={p.label} className="flex justify-between gap-3 py-1.5"><span>{p.label}</span><span className="tabular-nums text-muted">{p.days} {p.days === 1 ? "day" : "days"}</span></li>)}</ul></Block>
        <div className="flex flex-wrap gap-1.5"><Badge>{T`Art: ${["", "little", "some", "much"][r.effort.art]}`}</Badge><Badge>{T`Content: ${["", "little", "some", "much"][r.effort.content]}`}</Badge><Badge tone={r.effort.risk === 3 ? "warn" : "neutral"}>{T`Technical risk: ${["", "low", "medium", "high"][r.effort.risk]}`}</Badge></div>
        <Block title={T`Arguments against this idea`}><Bullets items={r.against} empty={T`We found none. That usually means missing data.`} /></Block>
        <Block title={<>{T`What must be true`}{" "}<KindBadge kind="assumption" /></>}><Bullets items={d.assumptions} /></Block>
        <Block title={T`Ready for a prototype?`}><ul className="space-y-1">{candidates([c])[0].checks.map((x) => <Done key={x.text} on={x.ok} text={x.text} />)}</ul></Block></>}
      {tab === "idea" && <p className="text-xs text-muted">{T`Way of generating: ${MODES[c.origin.mode]?.label}. ${c.origin.reason} Seed ${c.origin.seed}, ${c.origin.engine}, ${c.origin.rules}, data of ${c.origin.dataDay}. Genre ${L(d.genre)}.`}</p>}
    </div>
  );
}

function Idea({ c, ctx }: { c: Concept; ctx: Ctx }) {
  const d = c.design, L = ctx.label, p = c.report.pairs[0], t = useMemo(() => transfer(ctx, c), [ctx, c]);
  const rows: [string, string][] = [[T`For whom`, d.audience], [T`What it should feel like`, d.fantasy], [T`Goal`, d.win], [T`Losing`, d.fail], [T`A session`, d.session], [T`Controls`, d.input], [T`View`, d.camera], [T`Progress`, d.progression], [T`Long-term`, d.meta], [T`Economy`, d.economy], [T`Look`, d.art], [T`Friends`, d.social], [T`Money`, d.money.join(". ")]];
  return <>
    <p className="text-[15px]">{d.pitch}</p>
    <Block title={T`What sets it apart`}><p className="text-sm">{d.usp} {d.twist}</p></Block>
    {p && <Block title={<>{L(d.main)} + {L(d.second!)} {levelBadge(p.level)}</>}><Bullets items={p.why} empty={T`No reason found.`} />{p.doubts.length > 0 && <><p className="mb-1 mt-2 text-sm font-semibold">{T`Doubts`}</p><Bullets items={p.doubts} /></>}</Block>}
    {t && <Block title={T`Moving ${t.mechanic} into ${t.to} games`}>{t.reskin && <Note tone="warn">{T`This may be only a new coat of paint. The mechanic needs a job in the game.`}</Note>}<dl className="mt-1 space-y-1 text-sm">{([[T`Comes from`, t.from], [T`Why it works there`, t.why], [T`What must change`, t.adapt], [T`What players get`, t.benefit], [T`Technical difficulty`, t.difficulty], [T`Risks`, t.risks.join(" ")], [T`Evidence`, t.strength]] as const).map(([k, v]) => <div key={k}><dt className="inline font-semibold">{k}: </dt><dd className="inline">{v}</dd></div>)}</dl>{t.others.length > 0 && <><p className="mb-1 mt-2 text-sm font-semibold">{T`Other ways to do it`}</p><Bullets items={t.others} /></>}</Block>}
    <Block title={T`Separate measures`}><Measures o={c.report.objectives} /><p className="mt-2 text-sm text-muted">{T`0 to 100, each on its own. They are never added up to a chance of success.`}</p></Block>
    <Block title={<>{T`The design`}{" "}<KindBadge kind="design" /></>}><dl className="divide-y divide-line text-sm">{rows.map(([k, v]) => <div key={k} className="grid gap-0.5 py-2 sm:grid-cols-[10rem_1fr]"><dt className="font-semibold">{k}</dt><dd>{v}</dd></div>)}</dl></Block>
  </>;
}
const TARGET: [keyof Design["targets"], string][] = lazy([["interaction", "First interaction"], ["reward", "First reward"], ["choice", "First real choice"], ["failure", "First failure"], ["upgrade", "First upgrade"], ["replay", "Reason to play again"]]);
export const seconds = (s: number) => (s < 90 ? T`${s} seconds` : T`${Math.round((s / 60) * 10) / 10} minutes`);
function Play({ c, ctx }: { c: Concept; ctx: Ctx }) {
  const d = c.design, issues = loopIssues(d.loops, d.targets, d.supports);
  return <>
    <LoopDiagram loops={d.loops} />
    {issues.length > 0 && <Bullets items={issues.map((i) => i.text)} />}
    <Block title={T`When things should happen`}><p className="mb-1 text-sm text-muted">{T`Our design targets, not measured values.`}</p><dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">{TARGET.map(([k, l]) => <div key={k} className="rounded-xl bg-sunken px-3 py-2"><dt className="text-muted">{l}</dt><dd className="font-semibold">{seconds(d.targets[k])}</dd></div>)}</dl></Block>
    <div className="grid gap-5 sm:grid-cols-2"><Block title={T`Why would someone keep playing?`}><Bullets items={d.keep} /></Block><Block title={T`Why might someone quit after one minute?`}><Bullets items={d.quit} /></Block></div>
    <Block title={T`The heart of it`}><dl className="space-y-1.5 text-sm">{([[T`Main enjoyment`, d.enjoyment], [T`Most important decision`, d.decision], [T`Most interesting interaction`, d.interaction], [T`Main reason to replay`, d.replay], [T`Possible frustration`, d.frustration], [T`Possible boredom`, d.boredom], [T`Weakest assumption`, d.weakest]] as const).map(([k, v]) => <div key={k}><dt className="inline font-semibold">{k}: </dt><dd className="inline">{v}</dd></div>)}</dl></Block>
    <Block title={<>{T`Fourteen questions about fun`}{" "}<KindBadge kind="assumption" /></>}><p className="mb-1 text-sm text-muted">{T`Guesses from design rules. Only people who play can answer them.`}</p><ul className="divide-y divide-line text-sm">{fun(d).map((f) => <li key={f.key} className="py-2"><p className="flex flex-wrap items-center gap-1.5"><b>{f.key}</b><Badge tone={f.belief === "strong" ? "info" : f.belief === "weak" ? "warn" : "none"}>{BELIEF[f.belief]}</Badge></p><p>{f.text}</p></li>)}</ul></Block>
    {!CORE[d.main] && <p className="text-sm text-muted">{ctx.label(d.main)}</p>}
  </>;
}
function Original({ c, ctx }: { c: Concept; ctx: Ctx }) {
  const o = c.report.originality, L = ctx.label, by = new Map(o.close.map((x) => [x.id, x])), loop = CORE[c.design.main]?.loop, sp = specOf(c.design);
  const themed = o.close.filter((x) => c.design.setting && x.shared.includes(c.design.setting)), looped = o.close.filter((x) => x.sameLoop), mech = o.close.filter((x) => x.shared.includes(sp.main) || (sp.second && x.shared.includes(sp.second)));
  return <>
    {o.duplicate && <Note tone="warn">{T`A game we know already has the same mechanics${c.design.setting ? T`, genre and theme` : T` and genre`}. Change something players notice.`}</Note>}
    <Block title={T`Nearest games we know`}><GameList games={o.close.slice(0, 8)} sub={(g) => { const x = by.get(g.id)!; return T`Shares ${x.shared.map(L).join(", ") || T`no known trait`}${x.text !== null ? T` · description ${x.text >= TEXT_CLOSE ? T`very alike` : x.text >= 0.5 ? T`alike` : T`a little alike`} (${x.text.toFixed(2)})` : ""}`; }} right={(g) => <span className="shrink-0 pr-2 text-sm tabular-nums text-muted">{Math.round(by.get(g.id)!.overlap * 100)}%</span>} />
      <p className="mt-1 text-sm text-muted">{T`The percentage is the share of this idea's traits that the game also has; rare traits count more.`}</p></Block>
    <dl className="grid gap-2 text-sm sm:grid-cols-3">{([[T`Same mechanics`, mech.length], [T`Same theme`, c.design.setting ? themed.length : null], [loop ? T`Same loop (${L(loop)})` : T`Same loop`, looped.length]] as const).map(([k, v]) => <div key={k} className="rounded-xl bg-sunken px-3 py-2"><dt className="text-muted">{k}</dt><dd className="font-semibold">{v === null ? T`Theme is not in our list` : T`${v} of these ${o.close.length}`}</dd></div>)}</dl>
    <Block title={T`Unusual in our data`}><Bullets items={o.uncommon} empty={T`Nothing: every pair of traits appears in at least five games.`} /></Block><Block title={T`Common features`}><p className="text-sm">{o.common.join(", ") || T`None`}</p></Block><Block title={T`How it differs`}><Bullets items={o.differ} /></Block><Block title={<>{T`What we cannot know`}{" "}<KindBadge kind="missing" /></>}><Bullets items={o.unknown} /></Block>
    <p className="text-sm text-muted">{T`Make your own names, characters and pictures. ${fill(T`Never copy those of a similar game, even with a {place} as a new setting.`, themeOf(c.design.theme))}`}</p>
  </>;
}
