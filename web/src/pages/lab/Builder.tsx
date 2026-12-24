import { lazy, T } from "../../lib/lang";
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ConceptReport, seconds } from "../../components/lab/ConceptReport";
import { ExportButton } from "../../components/lab/ExportMenu";
import { LoopDiagram } from "../../components/lab/LoopDiagram";
import { Blocked, genreOptions, Limits, mechanicOptions, WithLab } from "../../components/lab/parts";
import { Icon } from "../../components/Icon";
import { Card, Chips, Empty, ErrorBox, Loading, Note, Page, Select } from "../../components/ui";
import { contradictions, loopIssues } from "../../lab/critique";
import { SUPPORT, THEMES } from "../../lab/design";
import { limitText, type Ctx } from "../../lab/engine";
import { change, compose, constraintsOf, makeReport, request, specOf, verify, type Block } from "../../lab/generate";
import { getBench, labApi, rowConcept, setBench, useBench, useConcepts, useProfiles, useSpoken, withTexts, type Row } from "../../lab/store";
import type { Concept, Constraints, Design, Field } from "../../lab/types";

type TextField = { [K in Field]: Design[K] extends string ? K : never }[Field];
const TEXTS: [string, [TextField, string][]][] = lazy([
  ["The idea", [["title", T`Working title`], ["pitch", T`One-sentence pitch`], ["audience", T`For whom`], ["fantasy", T`What it should feel like`], ["usp", T`What sets it apart`], ["interaction", T`How the mechanics connect`]]],
  ["Playing", [["input", T`Controls`], ["camera", T`View`], ["session", T`A session`], ["win", T`Goal`], ["fail", T`Losing`], ["skill", T`Where skill shows`], ["difficulty", T`How it gets harder`], ["decision", T`Most important decision`], ["replay", T`Why play again`]]],
  ["Growing", [["progression", T`Progress`], ["meta", T`Long-term`], ["economy", T`Economy`], ["rewards", T`Rewards`], ["social", T`Friends`], ["art", T`Look`]]],
  ["Honesty", [["weakest", T`Weakest assumption`], ["frustration", T`Possible frustration`], ["boredom", T`Possible boredom`], ["enjoyment", T`Main enjoyment`]]],
]);
export default function Builder() {
  return <Page title="Concept Builder" subtitle={T`Change any part of an idea, lock what you like, and shape its core loop.`}><WithLab>{(ctx) => <Load ctx={ctx} />}</WithLab></Page>;
}
function Load({ ctx }: { ctx: Ctx }) {
  const [sp] = useSearchParams(), id = Number(sp.get("id")) || null, q = useConcepts(), b = useBench(), p = useProfiles(), row = id ? q.data?.find((r) => r.concept_id === id) : null;
  useEffect(() => { if (row && b.draftId !== row.concept_id) setBench({ draft: rowConcept(row), draftId: row.concept_id, draftDirty: false }); }, [row, b.draftId]);
  if (id && !row) return q.error && !q.data ? <ErrorBox error={q.error} retry={q.reload} /> : q.data ? <Empty icon="lab" title={T`This idea does not exist any more`}><Link className="link" to="/lab/ideas">{T`My ideas`}</Link></Empty> : <Loading rows={5} retry={q.reload} />;
  if (b.draft && (id ? b.draftId === id : true)) return <Editor ctx={ctx} c={b.draft} row={b.draftId ? q.data?.find((r) => r.concept_id === b.draftId) ?? null : null} />;
  if (id) return <Loading rows={5} />;
  const start = () => setBench({ draft: compose(ctx, { genre: "genre_puzzle", main: "merge", second: "tower_defense", supports: [], theme: "lighthouse" }, request({ profile: p.profile })), draftId: null, draftDirty: true });
  return <Empty icon="lab" title={T`No idea is open`}><span className="flex flex-wrap justify-center gap-2"><button type="button" className="btn-primary" onClick={start}>{T`Start from scratch`}</button><Link className="btn" to="/lab">{T`Generate ideas`}</Link>{(q.data?.length ?? 0) > 0 && <Link className="btn" to="/lab/ideas">{T`Open a saved idea`}</Link>}</span></Empty>;
}
const Area = ({ value, onChange, label, rows = 2, max = 1500 }: { value: string; onChange: (v: string) => void; label: string; rows?: number; max?: number }) => <textarea className="field w-full" rows={rows} maxLength={max} value={value} aria-label={label} onChange={(e) => onChange(e.target.value)} />;

function Editor({ ctx, c: raw, row }: { ctx: Ctx; c: Concept; row: Row | null }) {
  const c = useSpoken(raw), p = useProfiles(), q = useConcepts(), b = useBench(), [tab, setTab] = useState("parts"), [busy, setBusy] = useState(false), [msg, setMsg] = useState<string | null>(null), [stop, setStop] = useState<Block[] | null>(null), d = c.design, L = ctx.label, cons: Constraints = c.origin.limits ?? constraintsOf(p.profile), req = request({ profile: p.profile, country: c.report.market ?? "", constraints: cons, seed: c.origin.seed });
  const put = (x: Partial<Concept>) => { setMsg(null); setBench({ draft: { ...c, ...x }, draftDirty: true }); };
  const text = (x: Partial<Design>) => put({ design: { ...d, ...x } });
  /** genre, mechanics or theme changed: the evidence belongs to the new combination */
  const shape = (x: Partial<Design>) => { const design = { ...d, ...x }; if (x.theme !== undefined) design.setting = THEMES.find((t) => t.key === x.theme)?.setting ?? null; const n = { ...c, design, report: makeReport(ctx, specOf(design), p.profile, c.report.market) }; put(n); void withTexts(ctx, [n], p.profile).then(([y]) => { if (getBench().draft?.design === design) setBench({ draft: y }); }); };
  const lock = (k: Field) => put({ locked: c.locked.includes(k) ? c.locked.filter((x) => x !== k) : [...c.locked, k] });
  const rewrite = (allow: Partial<Constraints> = {}) => { const x = change(ctx, c, "rewrite", { ...req, constraints: { ...cons, ...allow }, seed: Math.floor(Math.random() * 1e6) + 1 }), r = x.concepts[0]; setStop(r ? null : x.blocked); if (r) put({ design: r.design, report: r.report, origin: { ...r.origin, mode: c.origin.mode, parent: c.key } }); };
  const limit = (x: Partial<Constraints>) => { const n = { ...cons, ...x }; put({ origin: { ...c.origin, limits: n }, design: c.locked.includes("limits") ? d : { ...d, limits: limitText(n) } }); };
  const save = async () => {
    setBusy(true); setMsg(null);
    try {
      if (row) { const diff = (Object.keys(d) as Field[]).filter((k) => JSON.stringify(d[k]) !== JSON.stringify(row.design[k])); const r = await labApi.update(row.concept_id, { title: d.title.trim().slice(0, 120) || T`Untitled idea`, design: d, report: c.report, origin: c.origin, locked: c.locked, change: diff.length ? T`Changed: ${diff.slice(0, 8).join(", ")}${diff.length > 8 ? T` and more` : ""}`.slice(0, 200) : undefined }); setBench({ draft: rowConcept(r), draftDirty: false }); }
      else { const r = await labApi.create(c); setBench({ draft: rowConcept(r), draftId: r.concept_id, draftDirty: false }); window.history.replaceState(null, "", `#/lab/builder?id=${r.concept_id}`); }
      await q.refresh(); setMsg(T`Saved.`);
    } catch { setMsg(T`Not saved. Your changes are still here; try again.`); } finally { setBusy(false); }
  };
  const Lock = ({ k, label }: { k: Field; label: string }) => { const on = c.locked.includes(k); return <button type="button" className="icon-btn" aria-pressed={on} aria-label={`${on ? T`Unlock` : T`Lock`} ${label}`} title={on ? T`Locked: stays when the idea is written again` : T`Lock`} onClick={() => lock(k)}><Icon name="lock" className={`h-4 w-4 ${on ? "text-accent" : "text-muted opacity-60"}`} /></button>; };
  const Head = ({ k, label }: { k: Field; label: string }) => <div className="flex items-center justify-between gap-2"><span className="text-sm font-semibold">{label}</span><Lock k={k} label={label} /></div>;
  const clash = [...contradictions(d, cons), ...verify(d, req).filter((x) => x.limit === "days" || x.limit === "art").map((x) => x.text)], issues = loopIssues(d.loops, d.targets, d.supports), others = new Set(THEMES.map((t) => t.key));
  return (
    <>
      <div className="sticky top-14 z-10 -mx-1 flex flex-wrap items-center gap-2 bg-bg/95 px-1 py-2"><button type="button" className="btn-primary" disabled={busy || (!b.draftDirty && !!row)} onClick={() => void save()}>{busy ? T`Saving…` : row ? T`Save changes` : T`Save idea`}</button><button type="button" className="btn" onClick={() => rewrite()}>{T`Write again`}</button><ExportButton c={c} ctx={ctx} /><span role="status" className="text-sm text-muted">{msg ?? (b.draftDirty ? T`Not saved yet` : row ? T`Version ${row.version}` : "")}</span></div>
      <Chips label={T`Part`} value={tab} onChange={setTab} options={[{ value: "parts", label: T`Building blocks` }, { value: "loop", label: T`Core loop` }, { value: "text", label: T`Description` }, { value: "report", label: T`Report` }]} />
      {stop && <Blocked what={T`writing this idea again`} blocked={stop} allow={rewrite} />}
      {clash.length > 0 && <Note tone="warn"><ul className="space-y-1">{clash.map((x) => <li key={x}>{x}</li>)}</ul></Note>}
      {tab === "parts" && <Card title={d.title || T`Untitled idea`} footer={T`Changing a block updates the evidence. The description stays yours until you press “Write again”; locked parts never change by themselves.`}>
        <div className="grid gap-4 sm:grid-cols-2">
          <div><Head k="genre" label={T`Genre`} /><Select label={T`Genre: choose`} value={d.genre} onChange={(v) => shape({ genre: v })}>{genreOptions(ctx).map((g) => <option key={g.value} value={g.value}>{g.label}</option>)}</Select></div>
          <div><Head k="theme" label={T`Theme`} /><Select label={T`Theme: choose`} value={d.theme} onChange={(v) => shape({ theme: v })}>{!others.has(d.theme) && <option value={d.theme}>{d.theme}</option>}{THEMES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}</Select></div>
          <div><Head k="main" label={T`Main mechanic`} /><Select label={T`Main mechanic: choose`} value={d.main} onChange={(v) => shape({ main: v, ...(v === d.second ? { second: null } : {}) })}>{mechanicOptions(ctx).map((g) => <option key={g.value} value={g.value}>{g.label}</option>)}</Select></div>
          <div><Head k="second" label={T`Second mechanic`} /><Select label={T`Second mechanic: choose`} value={d.second ?? ""} onChange={(v) => shape({ second: v || null })}><option value="">{T`None`}</option>{mechanicOptions(ctx).filter((g) => g.value !== d.main).map((g) => <option key={g.value} value={g.value}>{g.label}</option>)}</Select></div>
        </div>
        <div className="mt-4"><Head k="supports" label={T`What surrounds it`} /><p className="text-sm text-muted">{T`Helps the game, but is never the idea itself.`}</p><div className="mt-2 flex flex-wrap gap-2">{Object.keys(SUPPORT).map((k) => { const on = d.supports.includes(k); return <button key={k} type="button" aria-pressed={on} title={SUPPORT[k].text} onClick={() => shape({ supports: on ? d.supports.filter((x) => x !== k) : [...d.supports, k] })} className={`min-h-9 rounded-full border px-3 py-1.5 text-sm ${on ? "border-accent bg-accent font-semibold text-white dark:text-slate-900" : "border-line hover:border-accent/60"}`}>{L(k)}</button>; })}</div></div>
        <div className="mt-5"><p className="text-sm font-semibold">{T`Limits of this idea`}</p><p className="mb-2 text-sm text-muted">{T`They hold for every change. Only you can loosen them, here.`}</p><Limits c={cons} set={limit} /></div>
      </Card>}
      {tab === "loop" && <Card title={T`Core loop`} action={<Lock k="loops" label={T`the core loop`} />} footer={T`Pick a part of the ring and write what happens there.`}>
        <LoopDiagram loops={d.loops} onChange={(loops) => text({ loops })} />
        <div className="mt-5"><p className="text-sm font-semibold">{T`When should things happen?`}</p><p className="text-sm text-muted">{T`Your targets in seconds. They are not measured.`}</p><div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">{([["interaction", T`First interaction`], ["reward", T`First reward`], ["choice", T`First real choice`], ["failure", T`First failure`], ["upgrade", T`First upgrade`], ["replay", T`Reason to play again`]] as const).map(([k, l]) => <label key={k} className="flex flex-col gap-1 text-xs font-semibold text-muted">{l} ({seconds(d.targets[k])})<input type="number" className="field" min={0} max={7200} value={d.targets[k]} onChange={(e) => text({ targets: { ...d.targets, [k]: Math.max(0, Math.min(7200, Math.round(Number(e.target.value) || 0))) } })} /></label>)}</div></div>
        <div className="mt-5" aria-live="polite"><p className="mb-1 text-sm font-semibold">{T`Check of the loop`}</p>{issues.length ? <ul className="space-y-1.5 text-sm">{issues.map((i) => <li key={i.text} className="flex gap-2"><Icon name={i.tone === "warn" ? "warning" : "info"} className={`mt-0.5 h-4 w-4 shrink-0 ${i.tone === "warn" ? "text-warn" : "text-accent"}`} />{i.text}</li>)}</ul> : <p className="text-sm text-muted">{T`Nothing is missing. Whether it is fun, only players can tell.`}</p>}</div></Card>}
      {tab === "text" && <div className="space-y-4">{TEXTS.map(([g, fs]) => <Card key={g} title={g}><div className="grid gap-4 sm:grid-cols-2">{fs.map(([k, l]) => <div key={k} className={k === "pitch" ? "sm:col-span-2" : ""}><Head k={k} label={l} />{k === "title" ? <input className="field w-full" maxLength={120} value={d.title} aria-label={l} onChange={(e) => text({ title: e.target.value })} /> : <Area label={l} value={d[k] as string} onChange={(v) => text({ [k]: v })} rows={k === "pitch" ? 3 : 2} />}</div>)}</div></Card>)}
        <Card title={T`Lists`} footer={T`One entry per line.`}><div className="grid gap-4 sm:grid-cols-2">{([["keep", T`Why would someone keep playing?`], ["quit", T`Why might someone quit after one minute?`], ["assumptions", T`What must be true`], ["money", T`Ways to earn money`], ["tech", T`Technical parts`], ["limits", T`Limits`]] as const).map(([k, l]) => <div key={k}><Head k={k} label={l} /><Area label={l} rows={4} value={d[k].join("\n")} onChange={(v) => text({ [k]: v.split("\n").slice(0, 15) })} /></div>)}</div></Card></div>}
      {tab === "report" && <Card><ConceptReport c={c} ctx={ctx} /></Card>}
      {row && <p className="text-sm"><Link className="link" to={`/lab/ideas?id=${row.concept_id}`}>{T`Notes, versions and status`}</Link> · <Link className="link" to={`/lab/planner?id=${row.concept_id}`}>{T`Plan a prototype`}</Link></p>}
    </>
  );
}
