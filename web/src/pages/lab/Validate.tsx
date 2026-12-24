import { lazy, say, T } from "../../lib/lang";
import { useMemo, useState } from "react";
import { CompareIdea, ConceptCard, ConceptReport, SaveIdea, useOpenBuilder } from "../../components/lab/ConceptReport";
import { Bullets, COUNTRIES, Limits, Pick, WithLab, genreOptions, mechanicOptions } from "../../components/lab/parts";
import { Sheet } from "../../components/Sheet";
import { Badge, Card, Note, Page, Select } from "../../components/ui";
import { critique, type Critique } from "../../lab/critique";
import { SUPPORT, THEMES } from "../../lab/design";
import type { Ctx } from "../../lab/engine";
import { extract, type Extracted } from "../../lab/extract";
import { compose, constraintsOf, request, tighten } from "../../lab/generate";
import { setBench, useBench, useProfiles, withTexts } from "../../lab/store";
import type { Concept, Constraints } from "../../lab/types";
import { countryName } from "../../lib/format";
import { IdeaSheet } from "./Generate";

interface Form { genre: string; mechanics: string[]; supports: string[]; theme: string; custom: string; audience: string; country: string; limits: Constraints }
const LIMIT: Record<string, string> = lazy({ offline: "Works offline", oneFinger: "One finger", noMultiplayer: "One player", twoD: "2D" });
const EXAMPLE = "Müzede geçen, tek parmakla oynanan bir birleştirme oyunu. Birleştirdiğin eserler hırsızlara karşı kule savunma yapıyor. İnternetsiz çalışsın.";

export default function Validate() {
  return <Page title="Idea Validator" subtitle={T`Describe your own idea in Turkish or English. We compare it with real games and tell you what is weak about it.`}><WithLab>{(ctx) => <Steps ctx={ctx} />}</WithLab></Page>;
}
function Steps({ ctx }: { ctx: Ctx }) {
  const b = useBench(), p = useProfiles(), [found, setFound] = useState<Extracted | null>(null), [form, setForm] = useState<Form | null>(null), [out, setOut] = useState<{ c: Concept; k: Critique } | null>(null);
  const read = () => { const e = extract(b.idea), known = THEMES.some((t) => t.key === e.theme); setFound(e); setOut(null); setForm({ genre: e.genre ?? "genre_puzzle", mechanics: [e.main, e.second, ...e.more].filter((x): x is string => !!x), supports: e.supports, theme: known ? e.theme : "custom", custom: "", audience: e.audience ? say(e.audience) : "", country: p.profile.countries[0] ?? "", limits: tighten(constraintsOf(p.profile), { ...e.limits, ...(e.limits.offline ? { noBackend: true, noMultiplayer: true } : {}) }) }); };
  const run = async () => {
    if (!form?.mechanics.length) return;
    const q = request({ profile: { ...p.profile, audience: form.audience || p.profile.audience }, country: form.country, constraints: form.limits }), [main, second = null, ...more] = form.mechanics;
    let c = compose(ctx, { genre: form.genre, main, second, supports: form.supports, theme: form.theme === "custom" ? form.custom.trim() || T`your world` : form.theme, ...(form.theme === "custom" ? { setting: found?.setting ?? null } : {}) }, q, T`Your own idea, read from your description and corrected by you.`);
    const k = critique(ctx, c, { profile: p.profile, country: form.country, constraints: q.constraints, seed: q.seed }, more);
    setOut({ c, k }); [c] = await withTexts(ctx, [c], q.profile); setOut({ c, k });
  };
  const words = useMemo(() => new Map(found?.hits.map((h) => [h.key, h.words.join(", ")])), [found]);
  return (
    <>
      <Card title={T`1. Your idea`} footer={T`Read in your browser with word lists. Your text is not stored and not sent anywhere.`}>
        <label className="block text-sm font-semibold">{T`What does the player do, where, and why?`}<textarea className="field mt-1 min-h-32 w-full font-normal" maxLength={6000} value={b.idea} onChange={(e) => setBench({ idea: e.target.value })} placeholder={EXAMPLE} /></label>
        <div className="mt-3 flex flex-wrap gap-2"><button type="button" className="btn-primary" disabled={b.idea.trim().length < 10} onClick={read}>{T`Read my idea`}</button>{!b.idea && <button type="button" className="btn" onClick={() => setBench({ idea: EXAMPLE })}>{T`Try an example`}</button>}</div>
      </Card>
      {found && form && <Card title={T`2. Did we understand it?`}>
        <div className="space-y-4">
          <p className="text-sm">{found.hits.length ? <>{T`We read ${found.lang === "tr" ? T`Turkish` : T`English`} and noticed:`}{" "}{found.hits.slice(0, 14).map((h) => <span key={h.group + h.key} className="mr-1 inline-block"><Badge tone="info">{h.group === "theme" ? THEMES.find((t) => t.key === h.key)?.label ?? h.key : LIMIT[h.key] ?? say(ctx.label(h.key))}</Badge> <span className="text-xs text-muted">“{h.words[0]}”</span></span>)}</> : T`We recognised no game words. Please choose below.`}</p>
          {found.unknown.length > 0 && <Note><p>{T`Your text does not say ${found.unknown.slice(0, 5).join("; ")}. We filled in a guess where we needed one.`}</p></Note>}
          {found.injected && <Note tone="warn">{T`Your text contains a command to a computer. We treat it as ordinary text.`}</Note>}
          <Pick label={T`Mechanics, the most important first`} max={5} hint={T`Correct what is wrong. The first is the main mechanic, the second its partner.`} value={form.mechanics} onChange={(v) => setForm({ ...form, mechanics: v })} options={mechanicOptions(ctx).map((o) => ({ ...o, hint: words.get(o.value) }))} />
          {form.mechanics.length > 0 && <p className="text-sm">{T`Main:`}{" "}<b>{ctx.label(form.mechanics[0])}</b>{form.mechanics[1] && <>{T`. Partner:`}{" "}<b>{ctx.label(form.mechanics[1])}</b> <button type="button" className="link min-h-9" onClick={() => setForm({ ...form, mechanics: [form.mechanics[1], form.mechanics[0], ...form.mechanics.slice(2)] })}>{T`Swap`}</button></>}</p>}
          <div className="grid gap-2 sm:grid-cols-2"><Select label={T`Genre`} value={form.genre} onChange={(v) => setForm({ ...form, genre: v })}>{genreOptions(ctx).map((g) => <option key={g.value} value={g.value}>{g.label}</option>)}</Select><Select label={T`Theme`} value={form.theme} onChange={(v) => setForm({ ...form, theme: v })}><option value="custom">{T`Something else`}</option>{THEMES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}</Select>
            {form.theme === "custom" && <label className="flex flex-col gap-1 text-xs font-semibold text-muted">{T`Your theme in a few words`}<input className="field" maxLength={60} value={form.custom} onChange={(e) => setForm({ ...form, custom: e.target.value })} /></label>}
            <label className="flex flex-col gap-1 text-xs font-semibold text-muted">{T`For whom?`}<input className="field" maxLength={200} value={form.audience} onChange={(e) => setForm({ ...form, audience: e.target.value })} /></label><Select label={T`Target country`} value={form.country} onChange={(v) => setForm({ ...form, country: v })}><option value="">{T`None in particular`}</option>{COUNTRIES.map((k) => <option key={k} value={k}>{say(countryName(k))}</option>)}</Select></div>
          <Pick label={T`What surrounds it`} value={form.supports} max={5} onChange={(v) => setForm({ ...form, supports: v })} options={Object.keys(SUPPORT).map((k) => ({ value: k, label: ctx.label(k) }))} />
          <fieldset><legend className="mb-1 text-sm font-semibold">{T`Limits, from your text and your profile`}</legend><Limits c={form.limits} set={(x) => setForm({ ...form, limits: { ...form.limits, ...x } })} /></fieldset>
          <button type="button" className="btn-primary" disabled={!form.mechanics.length} onClick={() => void run()}>{T`Check this idea`}</button>{!form.mechanics.length && <p className="text-sm text-muted">{T`Choose at least one mechanic first.`}</p>}
        </div></Card>}
      {out && <Verdict {...out} ctx={ctx} />}
    </>
  );
}
function Verdict({ c, k, ctx }: { c: Concept; k: Critique; ctx: Ctx }) {
  const build = useOpenBuilder(), [open, setOpen] = useState<Concept | null>(null);
  return (
    <>
      <Card title={T`3. Honest feedback`}>
        {k.contradictions.length > 0 && <div className="mb-4"><Note tone="warn"><p className="font-semibold">{T`This does not fit together yet`}</p><ul className="mt-1 space-y-1">{k.contradictions.map((x) => <li key={x}>{x}</li>)}</ul></Note></div>}
        <dl className="grid gap-4 text-sm sm:grid-cols-2">{([[T`Strongest part`, k.strongest], [T`Weakest part`, k.weakest], [T`Biggest market risk`, k.market], [T`Biggest gameplay risk`, k.gameplay], [T`Biggest production risk`, k.production]] as const).map(([t, x]) => <div key={t}><dt className="font-semibold">{t}</dt><dd className="mt-0.5">{x}</dd></div>)}</dl>
        <div className="mt-5 grid gap-5 sm:grid-cols-2"><section><h3 className="mb-1.5 font-semibold">{T`What would make it better`}</h3><Bullets items={k.improve} /></section><section><h3 className="mb-1.5 font-semibold">{T`The smallest version worth testing`}</h3><Bullets items={k.mvp.keep} />{k.mvp.drop.length > 0 && <p className="mt-2 text-sm"><b>{T`Leave out:`}</b> {k.mvp.drop.join(", ")}.</p>}<p className="mt-2 text-sm">{k.mvp.test}</p></section></div>
      </Card>
      <Card title={T`4. The full report`} action={<span className="flex flex-wrap justify-end gap-2"><SaveIdea c={c} /><button type="button" className="btn" onClick={() => build(c)}>{T`Edit`}</button><CompareIdea c={c} /></span>}><ConceptReport c={c} ctx={ctx} /></Card>
      <section><h2 className="mb-3 text-lg font-semibold">{T`Three other directions`}</h2>{k.alternatives.length ? <div className="grid gap-4 lg:grid-cols-3">{k.alternatives.map((a) => <ConceptCard key={a.key} c={a} ctx={ctx} open={() => setOpen(a)} />)}</div> : <p className="text-sm text-muted">{T`We found no other direction within your limits.`}</p>}{k.alternatives.length > 0 && k.alternatives.length < 3 && <p className="mt-2 text-sm text-muted">{T`Only ${k.alternatives.length} inside your limits. We do not stretch them to fill the list.`}</p>}</section>
      {open && <Sheet full label={T`Report of ${open.design.title}`} title={open.design.title} onClose={() => setOpen(null)}><IdeaSheet c={open} ctx={ctx} /></Sheet>}
    </>
  );
}
