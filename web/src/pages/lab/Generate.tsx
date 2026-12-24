import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { CompareIdea, ConceptCard, ConceptReport, SaveIdea, useOpenBuilder } from "../../components/lab/ConceptReport";
import { COUNTRIES, genreOptions, KindLegend, mechanicOptions, Pick, Toggle, WithLab } from "../../components/lab/parts";
import { ProfileForm } from "../../components/lab/ProfileForm";
import { Sheet } from "../../components/Sheet";
import { Card, Chips, Empty, Note, Page, Select } from "../../components/ui";
import { EXPERIENCES, THEMES, type Experience } from "../../lab/design";
import type { Ctx } from "../../lab/engine";
import { ACTIONS, candidates, change, conflicts, constraintsOf, generate, leaders, request, SMALL, type Action, type Result } from "../../lab/generate";
import { getBench, labApi, setBench, useBench, useProfiles, withTexts } from "../../lab/store";
import { MODES, OBJECTIVES, type Concept, type Mode, type Objective, type Profile, type Request } from "../../lab/types";
import { countryName, num } from "../../lib/format";

const STEPS = ["Start", "Limits", "Genres", "Mechanics", "Market", "Feeling", "Risk"] as const;
const PICK_MODES: Mode[] = ["gap", "fusion", "transfer", "regional", "constraints", "reverse", "surprise"];
const seed = () => (crypto.getRandomValues(new Uint32Array(1))[0] % 999_999) + 1;

export default function Generate() {
  const p = useProfiles(), [edit, setEdit] = useState(false);
  return (
    <Page title="Generate Ideas" subtitle="Game ideas from your limits, design rules and what we see in the stores." actions={<button type="button" className="btn" onClick={() => setEdit(true)} disabled={!p.data && !p.error}>Profile: {p.row?.name ?? "standard"}</button>}>
      <WithLab>{(ctx) => <>
        <Workshop key={p.row?.profile_id ?? 0} ctx={ctx} profile={p.profile} />
        {edit && <Sheet full label="Your profile" title="Who makes the game?" onClose={() => setEdit(false)}><ProfileForm ctx={ctx} done={() => setEdit(false)} /></Sheet>}</>}</WithLab>
    </Page>
  );
}

function Workshop({ ctx, profile }: { ctx: Ctx; profile: Profile }) {
  const b = useBench(), [q, setQ] = useState<Request>(() => (b.request ? { ...b.request, profile } : request({ profile, risk: profile.risk, country: profile.countries[0] ?? "" }))), [step, setStep] = useState(0), [busy, setBusy] = useState(false), [open, setOpen] = useState<string | null>(null);
  const set = (x: Partial<Request>) => setQ((o) => ({ ...o, ...x })), problems = useMemo(() => conflicts(q), [q]), c = q.constraints, setC = (x: Partial<Request["constraints"]>) => set({ constraints: { ...c, ...x } });
  const show = async (r: Result, req: Request, keep: Concept[] = []) => {
    const all = [...keep, ...r.concepts]; setBench({ request: req, results: all, front: r.front, notes: r.notes, stats: r.stats });
    // descriptions are compared afterwards, so that the ideas are on the screen at once
    const better = await withTexts(ctx, r.concepts, req.profile), by = new Map(better.map((x) => [x.key, x]));
    if (getBench().request === req) setBench({ results: getBench().results.map((x) => by.get(x.key) ?? x) });
  };
  const go = (x: Partial<Request> = {}) => { const req = { ...q, ...x, seed: x.seed ?? seed() }; setQ(req); setBusy(true); setTimeout(() => { void show(generate(ctx, req), req); setBusy(false); document.getElementById("ideas")?.scrollIntoView({ behavior: "smooth", block: "start" }); }, 20); };
  const act = (base: Concept, a: Action) => {
    const req = { ...q, seed: seed() }, r = change(ctx, base, a, req); setOpen(null);
    if (a === "more" || a === "less") void labApi.feedback(a, [base.design.main, ...(base.design.second ? [base.design.second] : []), base.design.genre]).catch(() => undefined);
    void show({ ...r, notes: [`${ACTIONS[a].label}, starting from “${base.design.title}”. The original stays first in the list.`, ...r.notes] }, req, [base]);
    document.getElementById("ideas")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const cur = b.results.find((x) => x.key === open), best = useMemo(() => { const m = new Map<string, string[]>(); for (const l of leaders(b.results)) m.set(l.key, [...(m.get(l.key) ?? []), l.label]); return m; }, [b.results]);
  return (
    <>
      <Card title={`Step ${step + 1} of ${STEPS.length}: ${STEPS[step]}`} footer="Every step can be skipped. Nothing leaves your browser while ideas are made.">
        <div className="space-y-4">
          <Chips label="Step" value={String(step)} onChange={(v) => setStep(Number(v))} options={STEPS.map((s, i) => ({ value: String(i), label: s }))} />
          {step === 0 && <div role="radiogroup" aria-label="Way to start" className="grid gap-2 sm:grid-cols-2">{PICK_MODES.map((m) => <button key={m} type="button" role="radio" aria-checked={q.mode === m} onClick={() => set({ mode: m, ...(m === "constraints" ? { constraints: { ...c, ...SMALL } } : q.mode === "constraints" ? { constraints: constraintsOf(profile) } : {}), ...(m === "surprise" ? { risk: "experimental" as const } : {}) })} className={`rounded-xl border p-3 text-left ${q.mode === m ? "border-accent bg-accent/8" : "border-line hover:border-accent/60"}`}><span className="block font-semibold">{MODES[m].label}</span><span className="text-sm text-muted">{MODES[m].text}</span></button>)}</div>}
          {step === 1 && <><div className="grid gap-2 sm:grid-cols-2"><Toggle label="Works offline" checked={c.offline} onChange={(v) => setC({ offline: v, ...(v ? { noBackend: true, noMultiplayer: true } : {}) })} /><Toggle label="No multiplayer" checked={c.noMultiplayer} onChange={(v) => setC({ noMultiplayer: v })} /><Toggle label="No server" checked={c.noBackend} onChange={(v) => setC({ noBackend: v })} /><Toggle label="One finger" checked={c.oneFinger} onChange={(v) => setC({ oneFinger: v })} /><Toggle label="2D only" checked={c.twoD} onChange={(v) => setC({ twoD: v })} /></div>
            <div className="grid gap-2 sm:grid-cols-2"><Select label="Days for a first playable version" value={String(c.maxDays)} onChange={(v) => setC({ maxDays: Number(v) })}>{[...new Set([3, 5, 7, 10, 14, 21, c.maxDays])].sort((x, y) => x - y).map((n) => <option key={n} value={n}>Up to {n}</option>)}</Select><Select label="Art" value={String(c.maxArt)} onChange={(v) => setC({ maxArt: Number(v) as 1 | 2 | 3 })}><option value="1">Very little</option><option value="2">Some</option><option value="3">A lot is fine</option></Select></div></>}
          {step === 2 && <Pick label="Genres" hint="Leave empty to look at all of them." value={q.genres} onChange={(v) => set({ genres: v })} options={genreOptions(ctx)} />}
          {step === 3 && <><Pick label="Mechanics to use" hint="One or two. An idea contains all of them." max={2} value={q.mechanics} onChange={(v) => set({ mechanics: v })} options={mechanicOptions(ctx)} /><Pick label="Mechanics to leave out" value={q.avoid} onChange={(v) => set({ avoid: v })} options={mechanicOptions(ctx)} /></>}
          {step === 4 && <><Select label="Target country" value={q.country} onChange={(v) => set({ country: v })}><option value="">None in particular</option>{COUNTRIES.map((k) => <option key={k} value={k}>{countryName(k)}</option>)}</Select><p className="text-sm text-muted">Adds what the App Store lists of this country show. Google Play has no ranking we can read.</p></>}
          {step === 5 && <><div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Feeling">{(Object.keys(EXPERIENCES) as Experience[]).map((k) => <button key={k} type="button" role="radio" aria-checked={q.feeling === k} onClick={() => set({ feeling: q.feeling === k ? null : k })} className={`min-h-9 rounded-full border px-3 py-1.5 text-sm ${q.feeling === k ? "border-accent bg-accent font-semibold text-white dark:text-slate-900" : "border-line hover:border-accent/60"}`}>{EXPERIENCES[k]}</button>)}</div>
            <Select label="Theme" value={q.theme ?? ""} onChange={(v) => set({ theme: v || null })}><option value="">Surprise me</option>{THEMES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}</Select></>}
          {step === 6 && <><Chips label="How unusual" value={q.risk} onChange={(v) => set({ risk: v })} options={[{ value: "conservative", label: "Conservative" }, { value: "balanced", label: "Balanced" }, { value: "experimental", label: "Experimental" }]} />
            <p className="text-sm text-muted">{{ conservative: "Only mechanics that some game we know already joins.", balanced: "Known and new mixes side by side.", experimental: "Prefers mixes we have never seen. Expect little evidence." }[q.risk]}</p>
            <fieldset><legend className="text-sm font-semibold">What matters more to you?</legend><p className="text-sm text-muted">Only decides which ideas are shown first.</p><div className="mt-2 grid gap-2 sm:grid-cols-2">{(Object.keys(OBJECTIVES) as Objective[]).map((k) => <Select key={k} label={OBJECTIVES[k].label} value={String(q.weights[k])} onChange={(v) => set({ weights: { ...q.weights, [k]: Number(v) as 0 | 1 | 2 | 3 } })}><option value="0">Ignore</option><option value="1">A little</option><option value="2">Important</option><option value="3">Very important</option></Select>)}</div></fieldset></>}
          {problems.length > 0 && <Note tone="warn"><ul className="space-y-1">{problems.map((x) => <li key={x}>{x}</li>)}</ul></Note>}
          <div className="flex flex-wrap gap-2 border-t border-line pt-3"><button type="button" className="btn-primary" disabled={busy || (q.mode === "regional" && !q.country) || (q.mode === "reverse" && !q.feeling)} onClick={() => go()}>{busy ? "Working…" : b.results.length ? "Make new ideas" : "Make ideas"}</button>
            {step > 0 && <button type="button" className="btn" onClick={() => setStep(step - 1)}>Back</button>}{step < STEPS.length - 1 && <button type="button" className="btn" onClick={() => setStep(step + 1)}>Next: {STEPS[step + 1]}</button>}</div>
        </div>
      </Card>
      <section id="ideas" aria-live="polite" className="scroll-mt-20 space-y-4">
        {b.stats ? <>
          <h2 className="text-lg font-semibold">{b.results.length} idea{b.results.length === 1 ? "" : "s"}</h2>
          <p className="text-sm text-muted">Chosen from {num(b.stats.considered)} pairs of mechanics, and picked to be unlike each other. Nobody has played any of them.</p>
          {b.notes.length > 0 && <Note><ul className="space-y-1">{b.notes.map((n) => <li key={n}>{n}</li>)}</ul></Note>}
          <div className="grid gap-4 lg:grid-cols-2">{b.results.map((x) => <ConceptCard key={x.key} c={x} ctx={ctx} best={best.get(x.key)} open={() => setOpen(x.key)} />)}</div>
          {b.results.length > 0 && <Proto cs={b.results} open={setOpen} front={b.front} />}
          {b.compare.length > 1 && <Link className="btn-primary inline-flex" to="/lab/compare">Compare {b.compare.length} ideas</Link>}
          <details className="text-sm text-muted"><summary className="min-h-9 cursor-pointer py-1.5">How these ideas were made</summary><p>Seed {b.request?.seed}. The same seed, limits and data give the same ideas. Left out: {Object.entries(b.stats.rejected).map(([k, n]) => `${num(n)} because: ${k}`).join("; ") || "nothing"}. No language model is used.</p>{b.request && <button type="button" className="btn mt-2" onClick={() => go({ seed: b.request!.seed })}>Repeat with the same seed</button>}</details><KindLegend /></>
          : <Empty icon="lab" title="No ideas yet">Press “Make ideas”, or go through the steps first. You can also <Link className="link" to="/lab/validate">check an idea of your own</Link>.</Empty>}
      </section>
      {cur && <Sheet full label={`Report of ${cur.design.title}`} title={cur.design.title} onClose={() => setOpen(null)}><IdeaSheet key={cur.key} c={cur} ctx={ctx} act={(a) => act(cur, a)} /></Sheet>}
    </>
  );
}

function Proto({ cs, open, front }: { cs: Concept[]; open: (k: string) => void; front: string[] }) {
  const pass = candidates(cs).filter((x) => x.pass).slice(0, 3);
  return <Card title="Worth a prototype first">{pass.length ? <><p className="mb-2 text-sm text-muted">These meet all five of our checks. That makes them good to test, not likely to succeed.</p><ul className="space-y-1.5">{pass.map((x) => <li key={x.concept.key}><button type="button" className="link min-h-9 text-left font-semibold" onClick={() => open(x.concept.key)}>{x.concept.design.title}</button></li>)}</ul>{pass.length < 3 && <p className="mt-2 text-sm text-muted">Only {pass.length} of {cs.length}: the evidence does not support more.</p>}</>
    : <p className="text-sm">None of these ideas meets all five checks. Usually the evidence about players is missing. Open a report to see which check fails.</p>}
    {front.length > 0 && <p className="mt-2 text-sm text-muted">{front.length} of these ideas are not beaten by another one on every measure at once.</p>}</Card>;
}

export function IdeaSheet({ c, ctx, act }: { c: Concept; ctx: Ctx; act?: (a: Action) => void }) {
  const build = useOpenBuilder();
  return <div className="space-y-5 p-4"><div className="flex flex-wrap gap-2"><SaveIdea c={c} /><button type="button" className="btn" onClick={() => build(c)}>Edit</button><CompareIdea c={c} /></div>
    <ConceptReport c={c} ctx={ctx} />
    {act && <section className="border-t border-line pt-4"><h3 className="mb-2 font-semibold">Change this idea</h3><div className="grid grid-cols-2 gap-2 sm:grid-cols-3">{(Object.keys(ACTIONS) as Action[]).filter((a) => a !== "rewrite").map((a) => <button key={a} type="button" onClick={() => act(a)} className="rounded-xl border border-line p-2.5 text-left hover:border-accent/60"><span className="block text-sm font-semibold">{ACTIONS[a].label}</span><span className="block text-xs text-muted">{ACTIONS[a].text}</span></button>)}</div><p className="mt-2 text-sm text-muted">The original stays in the list. Save it if you want to keep it for longer.</p></section>}</div>;
}
