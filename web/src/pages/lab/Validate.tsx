import { useMemo, useState } from "react";
import { CompareIdea, ConceptCard, ConceptReport, SaveIdea, useOpenBuilder } from "../../components/lab/ConceptReport";
import { Bullets, COUNTRIES, Pick, Toggle, WithLab, genreOptions, mechanicOptions } from "../../components/lab/parts";
import { Sheet } from "../../components/Sheet";
import { Badge, Card, Note, Page, Select } from "../../components/ui";
import { critique, type Critique } from "../../lab/critique";
import { SUPPORT, THEMES } from "../../lab/design";
import type { Ctx } from "../../lab/engine";
import { extract, type Extracted } from "../../lab/extract";
import { compose, constraintsOf, request } from "../../lab/generate";
import { setBench, useBench, useProfiles, withTexts } from "../../lab/store";
import type { Concept, Constraints } from "../../lab/types";
import { countryName } from "../../lib/format";
import { IdeaSheet } from "./Generate";

interface Form { genre: string; mechanics: string[]; supports: string[]; theme: string; custom: string; audience: string; country: string; limits: Pick2 }
type Pick2 = Some<Constraints, "offline" | "noMultiplayer" | "noBackend" | "oneFinger" | "twoD">;
type Some<T, K extends keyof T> = { [P in K]: T[P] };
const LIMIT: Record<string, string> = { offline: "Works offline", oneFinger: "One finger", noMultiplayer: "One player", twoD: "2D" };
const EXAMPLE = "Müzede geçen, tek parmakla oynanan bir birleştirme oyunu. Birleştirdiğin eserler hırsızlara karşı kule savunma yapıyor. İnternetsiz çalışsın.";

export default function Validate() {
  return <Page title="Idea Validator" subtitle="Describe your own idea in Turkish or English. We compare it with real games and tell you what is weak about it."><WithLab>{(ctx) => <Steps ctx={ctx} />}</WithLab></Page>;
}
function Steps({ ctx }: { ctx: Ctx }) {
  const b = useBench(), p = useProfiles(), [found, setFound] = useState<Extracted | null>(null), [form, setForm] = useState<Form | null>(null), [out, setOut] = useState<{ c: Concept; k: Critique } | null>(null);
  const read = () => { const e = extract(b.idea), known = THEMES.some((t) => t.key === e.theme); setFound(e); setOut(null); setForm({ genre: e.genre ?? "genre_puzzle", mechanics: [e.main, e.second, ...e.more].filter((x): x is string => !!x), supports: e.supports, theme: known ? e.theme : "custom", custom: "", audience: e.audience ?? "", country: p.profile.countries[0] ?? "", limits: { offline: !!e.limits.offline, noMultiplayer: !!e.limits.noMultiplayer, noBackend: !!e.limits.offline, oneFinger: !!e.limits.oneFinger, twoD: !!e.limits.twoD } }); };
  const run = async () => {
    if (!form?.mechanics.length) return;
    const q = request({ profile: { ...p.profile, audience: form.audience || p.profile.audience }, country: form.country, constraints: { ...constraintsOf(p.profile), ...form.limits, maxDays: 14, maxArt: 3 } }), [main, second = null, ...more] = form.mechanics;
    let c = compose(ctx, { genre: form.genre, main, second, supports: form.supports, theme: form.theme === "custom" ? form.custom.trim() || "your world" : form.theme, ...(form.theme === "custom" ? { setting: found?.setting ?? null } : {}) }, q, "Your own idea, read from your description and corrected by you.");
    const k = critique(ctx, c, { profile: p.profile, country: form.country, constraints: q.constraints, seed: q.seed }, more);
    setOut({ c, k }); [c] = await withTexts(ctx, [c], q.profile); setOut({ c, k });
  };
  const words = useMemo(() => new Map(found?.hits.map((h) => [h.key, h.words.join(", ")])), [found]);
  return (
    <>
      <Card title="1. Your idea" footer="Read in your browser with word lists. Your text is not stored and not sent anywhere.">
        <label className="block text-sm font-semibold">What does the player do, where, and why?<textarea className="field mt-1 min-h-32 w-full font-normal" maxLength={6000} value={b.idea} onChange={(e) => setBench({ idea: e.target.value })} placeholder={EXAMPLE} /></label>
        <div className="mt-3 flex flex-wrap gap-2"><button type="button" className="btn-primary" disabled={b.idea.trim().length < 10} onClick={read}>Read my idea</button>{!b.idea && <button type="button" className="btn" onClick={() => setBench({ idea: EXAMPLE })}>Try an example</button>}</div>
      </Card>
      {found && form && <Card title="2. Did we understand it?">
        <div className="space-y-4">
          <p className="text-sm">{found.hits.length ? <>We read {found.lang === "tr" ? "Turkish" : "English"} and noticed: {found.hits.slice(0, 14).map((h) => <span key={h.group + h.key} className="mr-1 inline-block"><Badge tone="info">{h.group === "theme" ? THEMES.find((t) => t.key === h.key)?.label ?? h.key : LIMIT[h.key] ?? ctx.label(h.key)}</Badge> <span className="text-xs text-muted">“{h.words[0]}”</span></span>)}</> : "We recognised no game words. Please choose below."}</p>
          {found.unknown.length > 0 && <Note><p>Your text does not say {found.unknown.slice(0, 5).join("; ")}. We filled in a guess where we needed one.</p></Note>}
          {found.injected && <Note tone="warn">Your text contains a command to a computer. We treat it as ordinary text.</Note>}
          <Pick label="Mechanics, the most important first" max={5} hint="Correct what is wrong. The first is the main mechanic, the second its partner." value={form.mechanics} onChange={(v) => setForm({ ...form, mechanics: v })} options={mechanicOptions(ctx).map((o) => ({ ...o, hint: words.get(o.value) }))} />
          {form.mechanics.length > 0 && <p className="text-sm">Main: <b>{ctx.label(form.mechanics[0])}</b>{form.mechanics[1] && <>. Partner: <b>{ctx.label(form.mechanics[1])}</b> <button type="button" className="link min-h-9" onClick={() => setForm({ ...form, mechanics: [form.mechanics[1], form.mechanics[0], ...form.mechanics.slice(2)] })}>Swap</button></>}</p>}
          <div className="grid gap-2 sm:grid-cols-2"><Select label="Genre" value={form.genre} onChange={(v) => setForm({ ...form, genre: v })}>{genreOptions(ctx).map((g) => <option key={g.value} value={g.value}>{g.label}</option>)}</Select><Select label="Theme" value={form.theme} onChange={(v) => setForm({ ...form, theme: v })}><option value="custom">Something else</option>{THEMES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}</Select>
            {form.theme === "custom" && <label className="flex flex-col gap-1 text-xs font-semibold text-muted">Your theme in a few words<input className="field" maxLength={60} value={form.custom} onChange={(e) => setForm({ ...form, custom: e.target.value })} /></label>}
            <label className="flex flex-col gap-1 text-xs font-semibold text-muted">For whom?<input className="field" maxLength={200} value={form.audience} onChange={(e) => setForm({ ...form, audience: e.target.value })} /></label><Select label="Target country" value={form.country} onChange={(v) => setForm({ ...form, country: v })}><option value="">None in particular</option>{COUNTRIES.map((k) => <option key={k} value={k}>{countryName(k)}</option>)}</Select></div>
          <Pick label="What surrounds it" value={form.supports} max={5} onChange={(v) => setForm({ ...form, supports: v })} options={Object.keys(SUPPORT).map((k) => ({ value: k, label: ctx.label(k) }))} />
          <div className="grid gap-2 sm:grid-cols-2">{([["offline", "Works offline"], ["noMultiplayer", "One player"], ["oneFinger", "One finger"], ["twoD", "2D"]] as const).map(([k, l]) => <Toggle key={k} label={l} checked={form.limits[k]} onChange={(v) => setForm({ ...form, limits: { ...form.limits, [k]: v, ...(k === "offline" ? { noBackend: v } : {}) } })} />)}</div>
          <button type="button" className="btn-primary" disabled={!form.mechanics.length} onClick={() => void run()}>Check this idea</button>{!form.mechanics.length && <p className="text-sm text-muted">Choose at least one mechanic first.</p>}
        </div></Card>}
      {out && <Verdict {...out} ctx={ctx} />}
    </>
  );
}
function Verdict({ c, k, ctx }: { c: Concept; k: Critique; ctx: Ctx }) {
  const build = useOpenBuilder(), [open, setOpen] = useState<Concept | null>(null);
  return (
    <>
      <Card title="3. Honest feedback">
        {k.contradictions.length > 0 && <div className="mb-4"><Note tone="warn"><p className="font-semibold">This does not fit together yet</p><ul className="mt-1 space-y-1">{k.contradictions.map((x) => <li key={x}>{x}</li>)}</ul></Note></div>}
        <dl className="grid gap-4 text-sm sm:grid-cols-2">{([["Strongest part", k.strongest], ["Weakest part", k.weakest], ["Biggest market risk", k.market], ["Biggest gameplay risk", k.gameplay], ["Biggest production risk", k.production]] as const).map(([t, x]) => <div key={t}><dt className="font-semibold">{t}</dt><dd className="mt-0.5">{x}</dd></div>)}</dl>
        <div className="mt-5 grid gap-5 sm:grid-cols-2"><section><h3 className="mb-1.5 font-semibold">What would make it better</h3><Bullets items={k.improve} /></section><section><h3 className="mb-1.5 font-semibold">The smallest version worth testing</h3><Bullets items={k.mvp.keep} />{k.mvp.drop.length > 0 && <p className="mt-2 text-sm"><b>Leave out:</b> {k.mvp.drop.join(", ")}.</p>}<p className="mt-2 text-sm">{k.mvp.test}</p></section></div>
      </Card>
      <Card title="4. The full report" action={<span className="flex flex-wrap justify-end gap-2"><SaveIdea c={c} /><button type="button" className="btn" onClick={() => build(c)}>Edit</button><CompareIdea c={c} /></span>}><ConceptReport c={c} ctx={ctx} /></Card>
      <section><h2 className="mb-3 text-lg font-semibold">Three other directions</h2>{k.alternatives.length ? <div className="grid gap-4 lg:grid-cols-3">{k.alternatives.map((a) => <ConceptCard key={a.key} c={a} ctx={ctx} open={() => setOpen(a)} />)}</div> : <p className="text-sm text-muted">We found no other direction within your limits.</p>}</section>
      {open && <Sheet full label={`Report of ${open.design.title}`} title={open.design.title} onClose={() => setOpen(null)}><IdeaSheet c={open} ctx={ctx} /></Sheet>}
    </>
  );
}
