import { T } from "../../lib/lang";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { CompareIdea, ConceptReport, SaveIdea, useOpenBuilder } from "../../components/lab/ConceptReport";
import { daysOver, daysText, GameIcons, WithLab } from "../../components/lab/parts";
import { IdeaSay, LearningOff, LevelCard, matchWord, NoClaim, whyText } from "../../components/taste/parts";
import { Sheet } from "../../components/Sheet";
import { Badge, Card, Chips, ErrorBox, Loading, Note, Page, Section } from "../../components/ui";
import { CORE, fill, THEMES } from "../../lab/design";
import type { Ctx, OppRow } from "../../lab/engine";
import { labApi, useConcepts } from "../../lab/store";
import type { Concept, Profile } from "../../lab/types";
import { keyOf, type Seen } from "../../taste/features";
import { match, rank, type Match, type Ranked } from "../../taste/rank";
import { pool, poolSteps, type PoolOpt, today, useTaste } from "../../taste/store";

export default function ForYou() {
  return <Page title="For You" subtitle={T`Ideas and questions picked for you. Your match and the market evidence stay two separate things.`}><WithLab>{(ctx) => <View ctx={ctx} />}</WithLab></Page>;
}
const market = (c: Concept) => { const d = c.report.objectives.market, n = c.report.answered; return d === null ? T`Not known. We could answer ${n[0]} of ${n[1]} questions.` : `${d >= 0.6 ? T`Comparable games do well on the lists we read.` : d >= 0.4 ? T`Comparable games do about average on the lists we read.` : T`Comparable games do below average on the lists we read.`} ${T`We could answer ${n[0]} of ${n[1]} questions.`}`; };
const doubt = (x: Ranked) => (x.m.sd !== null && x.m.sd > 1 ? T`We still know little about your view of such ideas.` : x.c.report.objectives.market === null ? T`Nothing in our data shows that players want this.` : x.c.design.weakest);
function Idea({ x, ctx, p, section, at, others, open }: { x: Ranked; ctx: Ctx; p: Profile; section: string; at: number; others: string[]; open: () => void }) {
  const d = x.c.design, w = matchWord(x.m), near = x.c.report.originality.close.slice(0, 3);
  return <article className="flex min-w-0 flex-col rounded-2xl border border-line bg-panel p-4">
    <p className="mb-1.5 flex flex-wrap gap-1.5"><Badge tone={w.tone}>{w.text}</Badge><Badge>{ctx.label(d.genre)}</Badge></p><h3 className="text-lg font-bold">{d.title}</h3><p className="mt-1 text-[15px]">{d.pitch}</p>
    <dl className="mt-3 space-y-1.5 text-sm">{([[T`Why you see it:`, whyText(x.m, ctx)], [T`Market evidence:`, market(x.c)], [T`Work:`, `${daysText(x.c)}. ${daysOver(x.c) ?? ""}`], [T`Still to prove:`, doubt(x)]] as const).map(([k, v]) => <div key={k}><dt className="inline font-semibold">{k}{" "}</dt><dd className="inline">{v}</dd></div>)}</dl>
    <div className="mt-3 flex items-center justify-between gap-3 border-t border-line pt-3">{near.length ? <span className="flex min-w-0 items-center gap-2 text-xs text-muted"><GameIcons games={near} /><span className="truncate">{T`Nearest games`}</span></span> : <span className="text-xs text-muted">{T`No near game known`}</span>}<button type="button" className="btn shrink-0" onClick={open} aria-label={T`Open the report of ${d.title}`}>{T`Open report`}</button></div>
    <div className="mt-3"><IdeaSay c={x.c} p={p} source="for-you" more={{ section, position: at + 1, others }} /></div></article>;
}
/** One building block on its own, to say how it fits. */
const alone = (m: string): Seen => ({ g: CORE[m].genres[0], m, s: null, t: "", set: null, title: "", n: { size: null, art: null, multi: 0, fresh: null, load: null } });
const oppVec = (o: OppRow, liked: Set<string>) => o.items.filter((i) => liked.has(i)).length / o.items.length;

function View({ ctx }: { ctx: Ctx }) {
  const t = useTaste(ctx), saved = useConcepts(), [open, setOpen] = useState<Concept | null>(null), [turn, setTurn] = useState(0), build = useOpenBuilder(), [err, setErr] = useState(false), p = t.profile;
  // frozen for this visit: an answer must not pull the list away from under the finger
  const key = JSON.stringify({ ...p, name: "", note: "" });
  const seed = today() + turn * 101, asks = useMemo(() => ({ short: { limits: { maxDays: 3 }, modes: ["constraints", "fusion"], each: 6 }, week: { limits: { maxDays: 7 }, modes: ["fusion", "gap"], each: 6 }, odd: { modes: ["surprise"], each: 8 } }) satisfies Record<string, PoolOpt>, []), work = `${JSON.stringify({ ...p, name: "", note: "", learn: null })}|${turn}`, [done, setDone] = useState("");
  // the searches run one by one with a pause in between, so that the page never freezes
  useEffect(() => {
    if (!t.ready || done === work) return;
    const steps = [...poolSteps(ctx, p, seed), ...poolSteps(ctx, p, seed + 1, asks.short), ...(p.prototypeDays >= 4 ? poolSteps(ctx, p, seed + 2, asks.week) : []), ...poolSteps(ctx, p, seed + 3, asks.odd)]; let i = 0, at = 0;
    const next = () => { if (i < steps.length) { steps[i++](); at = window.setTimeout(next, 0); } else setDone(work); }; at = window.setTimeout(next, 0); return () => window.clearTimeout(at);
  }, [ctx, t.ready, work, done]);
  const made = useMemo(() => {
    if (!t.ready || done !== work) return null;
    const used = new Set<string>(), said = new Set(t.evs.filter((e) => e.kind === "idea" && ["less_like", "archive", "too_generic", "too_complex"].includes(e.action)).map((e) => e.ref));
    // hard limits come first: every list is made inside the limits of the profile, the short ones only tighten them
    const take = (cs: Concept[], n: number, mode?: Profile["learn"]["explore"], bonus?: (x: Ranked) => number) => { const got = rank(cs, p, t.taste, 40, mode, bonus).filter((x) => !used.has(`${x.seen.m}|${x.seen.s}`) && !said.has(keyOf(x.seen))).slice(0, n); got.forEach((x) => used.add(`${x.seen.m}|${x.seen.s}`)); return got; };
    const all = pool(ctx, p, seed), limit = p.prototypeDays, top = take(all, 4);
    const weekend = take(pool(ctx, p, seed + 1, asks.short), 1), week = limit >= 4 ? take(pool(ctx, p, seed + 2, asks.week), 1) : [];
    const outside = take(all, 2, "balanced", (x) => (x.m.fresh >= 0.5 ? 0.6 : 0) - (x.m.score ?? 0.5)), odd = take(pool(ctx, p, seed + 3, asks.odd), 2, "experimental");
    const mech = Object.keys(CORE).filter((k) => !p.avoidedMechanics.includes(k) && (CORE[k].needs ? p.multiplayer !== "no" : true)).map((k) => ({ k, m: match(alone(k), { ...t.taste, stated: () => (p.likedMechanics.includes(k) ? 1 : null) }) })).filter((x) => x.m.score !== null && x.m.score > 0.55).sort((a, b) => b.m.score! - a.m.score!).slice(0, 5);
    const liked = new Set<string>([...p.likedGenres, ...p.likedMechanics, ...[...t.taste.af].filter(([k, a]) => a.value > 0.15 && /^(mech|genre|setting|loop):/.test(k)).map(([k]) => k.slice(k.indexOf(":") + 1))]), off = new Set([...p.avoidedGenres, ...p.avoidedMechanics]);
    const opps = [...ctx.opps.values()].filter((o) => o.items.length && !o.items.some((i) => off.has(i)) && oppVec(o, liked) > 0).sort((a, b) => oppVec(b, liked) - oppVec(a, liked) || (b.demand ?? 0) - (a.demand ?? 0));
    return { top, weekend, week, outside, odd, mech, opps: opps.filter((o) => o.status !== "insufficient_data").slice(0, 3), ask: opps.filter((o) => o.demand !== null && o.coverage < 60).slice(0, 3), some: liked.size > 0 };
  }, [ctx, t.ready, !!t.taste.near, key, work, done]);
  if (t.error && !t.ready) return <ErrorBox error={t.error} retry={t.reload} />;
  if (!made) return <Loading rows={6} retry={t.reload} />;
  const old = (saved.data ?? []).filter((r) => !["archived", "in_development", "prototyping", "testing"].includes(r.status) && Date.now() - Date.parse(r.updated_at) > 14 * 86_400_000).slice(-3), explore = async (v: Profile["learn"]["explore"]) => { setErr(false); try { const r = await labApi.saveProfile(t.profileId, p.name, { ...p, learn: { ...p.learn, explore: v } }); if (!t.profileId) await labApi.activate(r.profile_id); await t.profiles.refresh(); } catch { setErr(true); } };
  const list = (xs: Ranked[], section: string, none: ReactNode) => (xs.length ? <div className={`grid gap-3 ${xs.length > 1 ? "md:grid-cols-2" : ""}`}>{xs.map((x, i) => <Idea key={x.c.key} x={x} ctx={ctx} p={p} section={section} at={i} others={xs.filter((y) => y !== x).map((y) => keyOf(y.seen))} open={() => setOpen(x.c)} />)}</div> : <p className="text-sm text-muted">{none}</p>);
  const opp = (o: OppRow, extra: ReactNode) => <li key={o.opp_key} className="py-2.5 text-sm"><Link className="link font-semibold" to={`/radar?opp=${encodeURIComponent(o.opp_key)}`}>{o.name}</Link><span className="block text-muted">{extra}</span></li>, over = T`Nothing here fits inside your limits right now.`;
  return <>
    {!p.taught && !t.state.answers && <Card title={T`The Lab does not know you yet`}><p className="text-[15px]">{T`So this page shows varied ideas inside your limits, and says so. It becomes personal when you tell it something.`}</p><div className="mt-3 flex flex-wrap gap-2"><Link className="btn-primary" to="/lab/teach">{T`Teach the Lab`}</Link><Link className="btn" to="/lab/choose">{T`Compare two ideas`}</Link></div></Card>}
    {!p.learn.on && <LearningOff />}
    <div className="flex flex-wrap items-end justify-between gap-3"><div className="min-w-0"><p className="mb-1.5 text-sm font-semibold">{T`How far from what you know?`}</p><Chips<Profile["learn"]["explore"]> label={T`How far from what you know?`} value={p.learn.explore} onChange={(v) => void explore(v)} options={[{ value: "familiar", label: T`Familiar` }, { value: "balanced", label: T`Balanced` }, { value: "experimental", label: T`Experimental` }]} /></div><button type="button" className="btn" onClick={() => setTurn(turn + 1)}>{T`Show others`}</button></div>
    {err && <p role="alert" className="text-sm text-down">{T`Not saved. Try again.`}</p>}<NoClaim />
    <Section title={T`Recommended ideas`}>{list(made.top, "top", over)}</Section>
    <div className="grid gap-6 lg:grid-cols-2"><Section title={T`For a weekend`} hint={T`Up to three working days.`}>{list(made.weekend, "weekend", over)}</Section><Section title={T`For a week`} hint={T`Up to seven working days.`}>{list(made.week, "week", p.prototypeDays < 4 ? T`Your limit is ${p.prototypeDays} days, so nothing longer is offered.` : over)}</Section></div>
    <div className="grid gap-6 lg:grid-cols-2">
      <Card title={T`Mechanics you may enjoy building`} pad={false}>{made.mech.length ? <ul className="divide-y divide-line px-4">{made.mech.map(({ k, m }) => <li key={k} className="py-2.5 text-sm"><b>{ctx.label(k)}</b> <span className="text-muted">{fill(CORE[k].act, THEMES[0])}</span><span className="block text-muted">{p.likedMechanics.includes(k) ? T`You named it in your profile.` : whyText(m, ctx)} {T`${ctx.of.get(k)?.size ?? 0} games we know have it.`}</span></li>)}</ul> : <p className="p-4 text-sm text-muted">{T`Not known yet. Name a few mechanics or compare some ideas.`}</p>}</Card>
      <Card title={T`Market openings near your taste`} pad={false}>{made.opps.length ? <ul className="divide-y divide-line px-4">{made.opps.map((o) => opp(o, T`${o.n_games} games, ${o.coverage}% of the evidence found. The order here comes from your taste; the points are those of the Opportunity Radar.`))}</ul> : <p className="p-4 text-sm text-muted">{made.some ? T`The Opportunity Radar has nothing in this area with enough evidence.` : T`We need a genre or mechanic you like first.`}</p>}</Card>
      <Card title={T`Worth finding out`} pad={false}>{made.ask.length ? <ul className="divide-y divide-line px-4">{made.ask.map((o) => opp(o, T`Players seem interested, but ${100 - o.coverage}% of the evidence is missing. Look at a few of its games yourself.`))}</ul> : <p className="p-4 text-sm text-muted">{T`No open question near your taste.`}{" "}<Link className="link" to="/radar?tab=research">{T`All research questions`}</Link></p>}</Card>
      <Card title={T`Ideas worth another look`} pad={false}>{old.length ? <ul className="divide-y divide-line px-4">{old.map((r) => <li key={r.concept_id} className="py-2.5 text-sm"><Link className="link font-semibold" to={`/lab/ideas?id=${r.concept_id}`}>{r.title}</Link><span className="block text-muted">{T`Saved, but not touched for more than two weeks.`}</span></li>)}</ul> : <p className="p-4 text-sm text-muted">{T`No saved idea has been waiting for more than two weeks.`}</p>}</Card>
    </div>
    <Section title={T`Outside your usual taste`} hint={T`Chosen on purpose, so that you do not only see more of the same.`}>{list(made.outside, "outside", over)}</Section>
    <Section title={T`Experiments`} hint={T`Unusual mixes. Expect little or no evidence.`}>{list(made.odd, "odd", over)}</Section>
    <LevelCard s={t.state} on={p.learn.on} model={!!t.active}><div className="mt-3 flex flex-wrap gap-2"><Link className="btn" to="/lab/choose">{T`Compare two ideas`}</Link><Link className="btn" to="/lab/me">{T`My Design Profile`}</Link></div></LevelCard>
    {open && <Sheet full label={open.design.title} title={open.design.title} onClose={() => setOpen(null)}><div className="space-y-4 p-4"><div className="flex flex-wrap gap-2"><SaveIdea c={open} /><CompareIdea c={open} /><button type="button" className="btn" onClick={() => build(open)}>{T`Edit in the builder`}</button></div><ConceptReport c={open} ctx={ctx} /></div></Sheet>}
    <Note>{T`Ideas on this page are made in your browser and disappear unless you save them.`}</Note>
  </>;
}
export type { Match };
