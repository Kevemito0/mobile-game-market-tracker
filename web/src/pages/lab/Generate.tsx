import { lazy, say, T } from "../../lib/lang";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { CompareIdea, ConceptCard, ConceptReport, SaveIdea, useOpenBuilder } from "../../components/lab/ConceptReport";
import { Blocked, COUNTRIES, genreOptions, KindLegend, Limits, mechanicOptions, Pick, WithLab } from "../../components/lab/parts";
import { ProfileForm } from "../../components/lab/ProfileForm";
import { Sheet } from "../../components/Sheet";
import { Card, Chips, Empty, Note, Page, Select } from "../../components/ui";
import { EXPERIENCES, THEMES, type Experience } from "../../lab/design";
import type { Ctx } from "../../lab/engine";
import { ACTIONS, candidates, change, conflicts, constraintsOf, generate, leaders, request, SMALL, tighten, type Action, type Block, type Result } from "../../lab/generate";
import { getBench, setBench, useBench, useProfiles, withTexts } from "../../lab/store";
import { MODES, OBJECTIVES, type Concept, type Constraints, type Mode, type Objective, type Profile, type Request } from "../../lab/types";
import { countryName, num } from "../../lib/format";
import { IdeaSay } from "../../components/taste/parts";
import { keyOf, seenOf } from "../../taste/features";
import { useLog } from "../../taste/store";

const STEPS = lazy(["Start", "Limits", "Genres", "Mechanics", "Market", "Feeling", "Risk"] as const);
const PICK_MODES: Mode[] = ["gap", "fusion", "transfer", "regional", "constraints", "reverse", "surprise"];
const seed = () => (crypto.getRandomValues(new Uint32Array(1))[0] % 999_999) + 1;

export default function Generate() {
  const p = useProfiles(), [edit, setEdit] = useState(false);
  return (
    <Page title="Generate Ideas" subtitle={T`Game ideas from your limits, design rules and what we see in the stores.`} actions={<button type="button" className="btn" onClick={() => setEdit(true)} disabled={!p.data && !p.error}>{T`Profile: ${p.row?.name ?? "standard"}`}</button>}>
      <WithLab>{(ctx) => <>
        <Workshop key={p.row?.profile_id ?? 0} ctx={ctx} profile={p.profile} />
        {edit && <Sheet full label={T`Your profile`} title={T`Who makes the game?`} onClose={() => setEdit(false)}><ProfileForm ctx={ctx} done={() => setEdit(false)} /></Sheet>}</>}</WithLab>
    </Page>
  );
}

function Workshop({ ctx, profile }: { ctx: Ctx; profile: Profile }) {
  const b = useBench(), log = useLog(), [q, setQ] = useState<Request>(() => (b.request ? { ...b.request, profile, ...(JSON.stringify(b.request.profile) === JSON.stringify(profile) ? {} : { constraints: constraintsOf(profile) }) } : request({ profile, risk: profile.risk, country: profile.countries[0] ?? "" }))), [step, setStep] = useState(0), [busy, setBusy] = useState(false), [open, setOpen] = useState<string | null>(null), [before, setBefore] = useState<Constraints | null>(null), [stop, setStop] = useState<{ base: Concept; act: Action; blocked: Block[]; instead: Action | null } | null>(null);
  const set = (x: Partial<Request>) => setQ((o) => ({ ...o, ...x })), problems = useMemo(() => conflicts(q), [q]), c = q.constraints, setC = (x: Partial<Request["constraints"]>) => set({ constraints: { ...c, ...x } });
  const show = async (r: Result, req: Request, keep: Concept[] = []) => {
    const all = [...keep, ...r.concepts]; setBench({ request: req, results: all, front: r.front, notes: r.notes, stats: r.stats, blocked: r.blocked });
    // descriptions are compared afterwards, so that the ideas are on the screen at once
    const better = await withTexts(ctx, r.concepts, req.profile), by = new Map(better.map((x) => [x.key, x]));
    if (getBench().request === req) setBench({ results: getBench().results.map((x) => by.get(x.key) ?? x) });
  };
  const go = (x: Partial<Request> = {}) => { const req = { ...q, ...x, seed: x.seed ?? seed() }; setQ(req); setBusy(true); setStop(null); setTimeout(() => { void show(generate(ctx, req), req); setBusy(false); document.getElementById("ideas")?.scrollIntoView({ behavior: "smooth", block: "start" }); }, 20); };
  const act = (base: Concept, a: Action, allow: Partial<Constraints> = {}) => {
    const req = { ...q, seed: seed() }, r = change(ctx, base, a, { ...req, constraints: { ...req.constraints, ...allow } }); setOpen(null);
    setStop(r.concepts.length ? null : { base, act: a, blocked: r.blocked, instead: r.instead });
    if ((a === "more" || a === "less") && log.on) { const s = seenOf(base, q.profile), all = getBench().results; void log.log({ kind: "idea", ref: keyOf(s), action: `${a}_like`, source: "generate", shown: { idea: s, mode: base.origin.mode, day: ctx.day, position: all.findIndex((x) => x.key === base.key) + 1, others: all.filter((x) => x.key !== base.key).slice(0, 12).map((x) => keyOf(seenOf(x, q.profile))) } }).catch(() => undefined); }
    if (!r.concepts.length) { document.getElementById("ideas")?.scrollIntoView({ behavior: "smooth", block: "start" }); return; }
    void show({ ...r, notes: [T`${ACTIONS[a].label}, starting from “${base.design.title}”. The original stays first in the list.`, ...r.notes] }, req, [base]);
    document.getElementById("ideas")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const cur = b.results.find((x) => x.key === open), best = useMemo(() => { const m = new Map<string, string[]>(); for (const l of leaders(b.results)) m.set(l.key, [...(m.get(l.key) ?? []), l.label]); return m; }, [b.results]);
  return (
    <>
      <Card title={T`Step ${step + 1} of ${STEPS.length}: ${STEPS[step]}`} footer={T`Every step can be skipped. Nothing leaves your browser while ideas are made.`}>
        <div className="space-y-4">
          <Chips label={T`Step`} value={String(step)} onChange={(v) => setStep(Number(v))} options={STEPS.map((s, i) => ({ value: String(i), label: s }))} />
          {step === 0 && <div role="radiogroup" aria-label={T`Way to start`} className="grid gap-2 sm:grid-cols-2">{PICK_MODES.map((m) => <button key={m} type="button" role="radio" aria-checked={q.mode === m} onClick={() => { if (m === "constraints" && q.mode !== m) setBefore(c); set({ mode: m, ...(m === "constraints" && q.mode !== m ? { constraints: tighten(c, SMALL) } : m !== "constraints" && q.mode === "constraints" && before ? { constraints: before } : {}), ...(m === "surprise" ? { risk: "experimental" as const } : {}) }); }} className={`rounded-xl border p-3 text-left ${q.mode === m ? "border-accent bg-accent/8" : "border-line hover:border-accent/60"}`}><span className="block font-semibold">{MODES[m].label}</span><span className="text-sm text-muted">{MODES[m].text}</span></button>)}</div>}
          {step === 1 && <Limits c={c} set={setC} />}
          {step === 2 && <Pick label={T`Genres`} hint={T`Leave empty to look at all of them.`} value={q.genres} onChange={(v) => set({ genres: v })} options={genreOptions(ctx)} />}
          {step === 3 && <><Pick label={T`Mechanics to use`} hint={T`One or two. An idea contains all of them.`} max={2} value={q.mechanics} onChange={(v) => set({ mechanics: v })} options={mechanicOptions(ctx)} /><Pick label={T`Mechanics to leave out`} value={q.avoid} onChange={(v) => set({ avoid: v })} options={mechanicOptions(ctx)} /></>}
          {step === 4 && <><Select label={T`Target country`} value={q.country} onChange={(v) => set({ country: v })}><option value="">{T`None in particular`}</option>{COUNTRIES.map((k) => <option key={k} value={k}>{say(countryName(k))}</option>)}</Select><p className="text-sm text-muted">{T`Adds what the App Store lists of this country show. Google Play has no ranking we can read.`}</p></>}
          {step === 5 && <><div className="flex flex-wrap gap-2" role="radiogroup" aria-label={T`Feeling`}>{(Object.keys(EXPERIENCES) as Experience[]).map((k) => <button key={k} type="button" role="radio" aria-checked={q.feeling === k} onClick={() => set({ feeling: q.feeling === k ? null : k })} className={`min-h-9 rounded-full border px-3 py-1.5 text-sm ${q.feeling === k ? "border-accent bg-accent font-semibold text-white dark:text-slate-900" : "border-line hover:border-accent/60"}`}>{EXPERIENCES[k]}</button>)}</div>
            <Select label={T`Theme`} value={q.theme ?? ""} onChange={(v) => set({ theme: v || null })}><option value="">{T`Surprise me`}</option>{THEMES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}</Select></>}
          {step === 6 && <><Chips label={T`How unusual`} value={q.risk} onChange={(v) => set({ risk: v })} options={[{ value: "conservative", label: T`Conservative` }, { value: "balanced", label: T`Balanced` }, { value: "experimental", label: T`Experimental` }]} />
            <p className="text-sm text-muted">{{ conservative: T`Only mechanics that some game we know already joins.`, balanced: T`Known and new mixes side by side.`, experimental: T`Prefers mixes we have never seen. Expect little evidence.` }[q.risk]}</p>
            <fieldset><legend className="text-sm font-semibold">{T`What matters more to you?`}</legend><p className="text-sm text-muted">{T`Only decides which ideas are shown first.`}</p><div className="mt-2 grid gap-2 sm:grid-cols-2">{(Object.keys(OBJECTIVES) as Objective[]).map((k) => <Select key={k} label={OBJECTIVES[k].label} value={String(q.weights[k])} onChange={(v) => set({ weights: { ...q.weights, [k]: Number(v) as 0 | 1 | 2 | 3 } })}><option value="0">{T`Ignore`}</option><option value="1">{T`A little`}</option><option value="2">{T`Important`}</option><option value="3">{T`Very important`}</option></Select>)}</div></fieldset></>}
          {problems.length > 0 && <Note tone="warn"><ul className="space-y-1">{problems.map((x) => <li key={x}>{x}</li>)}</ul></Note>}
          <div className="flex flex-wrap gap-2 border-t border-line pt-3"><button type="button" className="btn-primary" disabled={busy || (q.mode === "regional" && !q.country) || (q.mode === "reverse" && !q.feeling)} onClick={() => go()}>{busy ? T`Working…` : b.results.length ? T`Make new ideas` : T`Make ideas`}</button>
            {step > 0 && <button type="button" className="btn" onClick={() => setStep(step - 1)}>{T`Back`}</button>}{step < STEPS.length - 1 && <button type="button" className="btn" onClick={() => setStep(step + 1)}>{T`Next: ${STEPS[step + 1]}`}</button>}</div>
        </div>
      </Card>
      <section id="ideas" aria-live="polite" className="scroll-mt-20 space-y-4">
        {stop && <Blocked what={T`${ACTIONS[stop.act].label}, starting from “${stop.base.design.title}”`} blocked={stop.blocked} instead={stop.instead} allow={(need) => act(stop.base, stop.act, need)} other={(a) => act(stop.base, a)} />}
        {b.stats && !b.results.length && b.blocked.length > 0 && <Blocked what={T`making ideas inside these limits`} blocked={b.blocked} allow={(need) => go({ constraints: { ...c, ...need } })} />}
        {b.stats ? <>
          <h2 className="text-lg font-semibold">{T`${b.results.length} idea${b.results.length === 1 ? "" : "s"}`}</h2>
          <p className="text-sm text-muted">{T`Chosen from ${num(b.stats.considered)} pairs of mechanics, and picked to be unlike each other. Nobody has played any of them.`}</p>
          {b.notes.length > 0 && <Note><ul className="space-y-1">{b.notes.map((n) => <li key={n}>{n}</li>)}</ul></Note>}
          <div className="grid gap-4 lg:grid-cols-2">{b.results.map((x) => <ConceptCard key={x.key} c={x} ctx={ctx} best={best.get(x.key)} open={() => setOpen(x.key)} />)}</div>
          {b.results.length > 0 && <Proto cs={b.results} open={setOpen} front={b.front} />}
          {b.compare.length > 1 && <Link className="btn-primary inline-flex" to="/lab/compare">{T`Compare ${b.compare.length} ideas`}</Link>}
          <details className="text-sm text-muted"><summary className="min-h-9 cursor-pointer py-1.5">{T`How these ideas were made`}</summary><p>{T`Seed ${b.request?.seed}. The same seed, limits and data give the same ideas. Left out:`}{" "}{Object.entries(b.stats.rejected).map(([k, n]) => T`${num(n)} because: ${k}`).join("; ") || T`nothing`}{T`. No language model is used.`}</p>{b.request && <button type="button" className="btn mt-2" onClick={() => go({ seed: b.request!.seed })}>{T`Repeat with the same seed`}</button>}</details><KindLegend /></>
          : <Empty icon="lab" title={T`No ideas yet`}>{T`Press “Make ideas”, or go through the steps first. You can also`}{" "}<Link className="link" to="/lab/validate">{T`check an idea of your own`}</Link>.</Empty>}
      </section>
      {cur && <Sheet full label={T`Report of ${cur.design.title}`} title={cur.design.title} onClose={() => setOpen(null)}><IdeaSheet key={cur.key} c={cur} ctx={ctx} act={(a) => act(cur, a)} /></Sheet>}
    </>
  );
}

function Proto({ cs, open, front }: { cs: Concept[]; open: (k: string) => void; front: string[] }) {
  const pass = candidates(cs).filter((x) => x.pass).slice(0, 3);
  return <Card title={T`Worth a prototype first`}>{pass.length ? <><p className="mb-2 text-sm text-muted">{T`These meet all five of our checks. That makes them good to test, not likely to succeed.`}</p><ul className="space-y-1.5">{pass.map((x) => <li key={x.concept.key}><button type="button" className="link min-h-9 text-left font-semibold" onClick={() => open(x.concept.key)}>{x.concept.design.title}</button></li>)}</ul>{pass.length < 3 && <p className="mt-2 text-sm text-muted">{T`Only ${pass.length} of ${cs.length}: the evidence does not support more.`}</p>}</>
    : <p className="text-sm">{T`None of these ideas meets all five checks. Usually the evidence about players is missing. Open a report to see which check fails.`}</p>}
    {front.length > 0 && <p className="mt-2 text-sm text-muted">{T`${front.length} of these ideas are not beaten by another one on every measure at once.`}</p>}</Card>;
}

export function IdeaSheet({ c, ctx, act }: { c: Concept; ctx: Ctx; act?: (a: Action) => void }) {
  const build = useOpenBuilder(), { profile } = useProfiles();
  return <div className="space-y-5 p-4"><IdeaSay c={c} p={profile} source="generate" /><div className="flex flex-wrap gap-2"><SaveIdea c={c} /><button type="button" className="btn" onClick={() => build(c)}>{T`Edit`}</button><CompareIdea c={c} /></div>
    <ConceptReport c={c} ctx={ctx} />
    {act && <section className="border-t border-line pt-4"><h3 className="mb-2 font-semibold">{T`Change this idea`}</h3><div className="grid grid-cols-2 gap-2 sm:grid-cols-3">{(Object.keys(ACTIONS) as Action[]).filter((a) => a !== "rewrite").map((a) => <button key={a} type="button" onClick={() => act(a)} className="rounded-xl border border-line p-2.5 text-left hover:border-accent/60"><span className="block text-sm font-semibold">{ACTIONS[a].label}</span><span className="block text-xs text-muted">{ACTIONS[a].text}</span></button>)}</div><p className="mt-2 text-sm text-muted">{T`The original stays in the list. Save it if you want to keep it for longer.`}</p></section>}</div>;
}
