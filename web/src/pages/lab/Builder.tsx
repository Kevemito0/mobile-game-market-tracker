import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ConceptReport, seconds } from "../../components/lab/ConceptReport";
import { ExportButton } from "../../components/lab/ExportMenu";
import { LoopDiagram } from "../../components/lab/LoopDiagram";
import { genreOptions, mechanicOptions, WithLab } from "../../components/lab/parts";
import { Icon } from "../../components/Icon";
import { Card, Chips, Empty, ErrorBox, Loading, Note, Page, Select } from "../../components/ui";
import { contradictions, loopIssues } from "../../lab/critique";
import { SUPPORT, THEMES } from "../../lab/design";
import type { Ctx } from "../../lab/engine";
import { change, compose, constraintsOf, makeReport, request, specOf } from "../../lab/generate";
import { getBench, labApi, rowConcept, setBench, useBench, useConcepts, useProfiles, withTexts, type Row } from "../../lab/store";
import type { Concept, Design, Field } from "../../lab/types";

type TextField = { [K in Field]: Design[K] extends string ? K : never }[Field];
const TEXTS: [string, [TextField, string][]][] = [
  ["The idea", [["title", "Working title"], ["pitch", "One-sentence pitch"], ["audience", "For whom"], ["fantasy", "What it should feel like"], ["usp", "What sets it apart"], ["interaction", "How the mechanics connect"]]],
  ["Playing", [["input", "Controls"], ["camera", "View"], ["session", "A session"], ["win", "Goal"], ["fail", "Losing"], ["skill", "Where skill shows"], ["difficulty", "How it gets harder"], ["decision", "Most important decision"], ["replay", "Why play again"]]],
  ["Growing", [["progression", "Progress"], ["meta", "Long-term"], ["economy", "Economy"], ["rewards", "Rewards"], ["social", "Friends"], ["art", "Look"]]],
  ["Honesty", [["weakest", "Weakest assumption"], ["frustration", "Possible frustration"], ["boredom", "Possible boredom"], ["enjoyment", "Main enjoyment"]]],
];
export default function Builder() {
  return <Page title="Concept Builder" subtitle="Change any part of an idea, lock what you like, and shape its core loop."><WithLab>{(ctx) => <Load ctx={ctx} />}</WithLab></Page>;
}
function Load({ ctx }: { ctx: Ctx }) {
  const [sp] = useSearchParams(), id = Number(sp.get("id")) || null, q = useConcepts(), b = useBench(), p = useProfiles(), row = id ? q.data?.find((r) => r.concept_id === id) : null;
  useEffect(() => { if (row && b.draftId !== row.concept_id) setBench({ draft: rowConcept(row), draftId: row.concept_id, draftDirty: false }); }, [row, b.draftId]);
  if (id && !row) return q.error && !q.data ? <ErrorBox error={q.error} retry={q.reload} /> : q.data ? <Empty icon="lab" title="This idea does not exist any more"><Link className="link" to="/lab/ideas">My ideas</Link></Empty> : <Loading rows={5} retry={q.reload} />;
  if (b.draft && (id ? b.draftId === id : true)) return <Editor ctx={ctx} c={b.draft} row={b.draftId ? q.data?.find((r) => r.concept_id === b.draftId) ?? null : null} />;
  if (id) return <Loading rows={5} />;
  const start = () => setBench({ draft: compose(ctx, { genre: "genre_puzzle", main: "merge", second: "tower_defense", supports: [], theme: "lighthouse" }, request({ profile: p.profile })), draftId: null, draftDirty: true });
  return <Empty icon="lab" title="No idea is open"><span className="flex flex-wrap justify-center gap-2"><button type="button" className="btn-primary" onClick={start}>Start from scratch</button><Link className="btn" to="/lab">Generate ideas</Link>{(q.data?.length ?? 0) > 0 && <Link className="btn" to="/lab/ideas">Open a saved idea</Link>}</span></Empty>;
}
const Area = ({ value, onChange, label, rows = 2, max = 1500 }: { value: string; onChange: (v: string) => void; label: string; rows?: number; max?: number }) => <textarea className="field w-full" rows={rows} maxLength={max} value={value} aria-label={label} onChange={(e) => onChange(e.target.value)} />;

function Editor({ ctx, c, row }: { ctx: Ctx; c: Concept; row: Row | null }) {
  const p = useProfiles(), q = useConcepts(), b = useBench(), [tab, setTab] = useState("parts"), [busy, setBusy] = useState(false), [msg, setMsg] = useState<string | null>(null), d = c.design, L = ctx.label, cons = { ...constraintsOf(p.profile), offline: d.limits.includes("Works offline"), oneFinger: d.limits.includes("One finger"), noMultiplayer: d.limits.includes("Single player") }, req = request({ profile: p.profile, country: c.report.market ?? "", constraints: cons, seed: c.origin.seed });
  const put = (x: Partial<Concept>) => { setMsg(null); setBench({ draft: { ...c, ...x }, draftDirty: true }); };
  const text = (x: Partial<Design>) => put({ design: { ...d, ...x } });
  /** genre, mechanics or theme changed: the evidence belongs to the new combination */
  const shape = (x: Partial<Design>) => { const design = { ...d, ...x }; if (x.theme !== undefined) design.setting = THEMES.find((t) => t.key === x.theme)?.setting ?? null; const n = { ...c, design, report: makeReport(ctx, specOf(design), p.profile, c.report.market) }; put(n); void withTexts(ctx, [n], p.profile).then(([y]) => { if (getBench().draft?.design === design) setBench({ draft: y }); }); };
  const lock = (k: Field) => put({ locked: c.locked.includes(k) ? c.locked.filter((x) => x !== k) : [...c.locked, k] });
  const rewrite = () => { const r = change(ctx, c, "rewrite", { ...req, seed: Math.floor(Math.random() * 1e6) + 1 }).concepts[0]; if (r) put({ design: r.design, report: r.report, origin: { ...r.origin, mode: c.origin.mode, parent: c.key } }); else setMsg("Nothing else to write for this combination."); };
  const save = async () => {
    setBusy(true); setMsg(null);
    try {
      if (row) { const diff = (Object.keys(d) as Field[]).filter((k) => JSON.stringify(d[k]) !== JSON.stringify(row.design[k])); const r = await labApi.update(row.concept_id, { title: d.title.trim().slice(0, 120) || "Untitled idea", design: d, report: c.report, origin: c.origin, locked: c.locked, change: diff.length ? `Changed: ${diff.slice(0, 8).join(", ")}${diff.length > 8 ? " and more" : ""}`.slice(0, 200) : undefined }); setBench({ draft: rowConcept(r), draftDirty: false }); }
      else { const r = await labApi.create(c); setBench({ draft: rowConcept(r), draftId: r.concept_id, draftDirty: false }); window.history.replaceState(null, "", `#/lab/builder?id=${r.concept_id}`); }
      await q.refresh(); setMsg("Saved.");
    } catch { setMsg("Not saved. Your changes are still here; try again."); } finally { setBusy(false); }
  };
  const Lock = ({ k, label }: { k: Field; label: string }) => { const on = c.locked.includes(k); return <button type="button" className="icon-btn" aria-pressed={on} aria-label={`${on ? "Unlock" : "Lock"} ${label}`} title={on ? "Locked: stays when the idea is written again" : "Lock"} onClick={() => lock(k)}><Icon name="lock" className={`h-4 w-4 ${on ? "text-accent" : "text-muted opacity-60"}`} /></button>; };
  const Head = ({ k, label }: { k: Field; label: string }) => <div className="flex items-center justify-between gap-2"><span className="text-sm font-semibold">{label}</span><Lock k={k} label={label} /></div>;
  const clash = contradictions(d, cons), issues = loopIssues(d.loops, d.targets, d.supports), others = new Set(THEMES.map((t) => t.key));
  return (
    <>
      <div className="sticky top-14 z-10 -mx-1 flex flex-wrap items-center gap-2 bg-bg/95 px-1 py-2"><button type="button" className="btn-primary" disabled={busy || (!b.draftDirty && !!row)} onClick={() => void save()}>{busy ? "Saving…" : row ? "Save changes" : "Save idea"}</button><button type="button" className="btn" onClick={rewrite}>Write again</button><ExportButton c={c} ctx={ctx} /><span role="status" className="text-sm text-muted">{msg ?? (b.draftDirty ? "Not saved yet" : row ? `Version ${row.version}` : "")}</span></div>
      <Chips label="Part" value={tab} onChange={setTab} options={[{ value: "parts", label: "Building blocks" }, { value: "loop", label: "Core loop" }, { value: "text", label: "Description" }, { value: "report", label: "Report" }]} />
      {clash.length > 0 && <Note tone="warn"><ul className="space-y-1">{clash.map((x) => <li key={x}>{x}</li>)}</ul></Note>}
      {tab === "parts" && <Card title={d.title || "Untitled idea"} footer="Changing a block updates the evidence. The description stays yours until you press “Write again”; locked parts never change by themselves.">
        <div className="grid gap-4 sm:grid-cols-2">
          <div><Head k="genre" label="Genre" /><Select label="Genre: choose" value={d.genre} onChange={(v) => shape({ genre: v })}>{genreOptions(ctx).map((g) => <option key={g.value} value={g.value}>{g.label}</option>)}</Select></div>
          <div><Head k="theme" label="Theme" /><Select label="Theme: choose" value={d.theme} onChange={(v) => shape({ theme: v })}>{!others.has(d.theme) && <option value={d.theme}>{d.theme}</option>}{THEMES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}</Select></div>
          <div><Head k="main" label="Main mechanic" /><Select label="Main mechanic: choose" value={d.main} onChange={(v) => shape({ main: v, ...(v === d.second ? { second: null } : {}) })}>{mechanicOptions(ctx).map((g) => <option key={g.value} value={g.value}>{g.label}</option>)}</Select></div>
          <div><Head k="second" label="Second mechanic" /><Select label="Second mechanic: choose" value={d.second ?? ""} onChange={(v) => shape({ second: v || null })}><option value="">None</option>{mechanicOptions(ctx).filter((g) => g.value !== d.main).map((g) => <option key={g.value} value={g.value}>{g.label}</option>)}</Select></div>
        </div>
        <div className="mt-4"><Head k="supports" label="What surrounds it" /><p className="text-sm text-muted">Helps the game, but is never the idea itself.</p><div className="mt-2 flex flex-wrap gap-2">{Object.keys(SUPPORT).map((k) => { const on = d.supports.includes(k); return <button key={k} type="button" aria-pressed={on} title={SUPPORT[k].text} onClick={() => shape({ supports: on ? d.supports.filter((x) => x !== k) : [...d.supports, k] })} className={`min-h-9 rounded-full border px-3 py-1.5 text-sm ${on ? "border-accent bg-accent font-semibold text-white dark:text-slate-900" : "border-line hover:border-accent/60"}`}>{L(k)}</button>; })}</div></div>
      </Card>}
      {tab === "loop" && <Card title="Core loop" action={<Lock k="loops" label="the core loop" />} footer="Pick a part of the ring and write what happens there.">
        <LoopDiagram loops={d.loops} onChange={(loops) => text({ loops })} />
        <div className="mt-5"><p className="text-sm font-semibold">When should things happen?</p><p className="text-sm text-muted">Your targets in seconds. They are not measured.</p><div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">{([["interaction", "First interaction"], ["reward", "First reward"], ["choice", "First real choice"], ["failure", "First failure"], ["upgrade", "First upgrade"], ["replay", "Reason to play again"]] as const).map(([k, l]) => <label key={k} className="flex flex-col gap-1 text-xs font-semibold text-muted">{l} ({seconds(d.targets[k])})<input type="number" className="field" min={0} max={7200} value={d.targets[k]} onChange={(e) => text({ targets: { ...d.targets, [k]: Math.max(0, Math.min(7200, Math.round(Number(e.target.value) || 0))) } })} /></label>)}</div></div>
        <div className="mt-5" aria-live="polite"><p className="mb-1 text-sm font-semibold">Check of the loop</p>{issues.length ? <ul className="space-y-1.5 text-sm">{issues.map((i) => <li key={i.text} className="flex gap-2"><Icon name={i.tone === "warn" ? "warning" : "info"} className={`mt-0.5 h-4 w-4 shrink-0 ${i.tone === "warn" ? "text-warn" : "text-accent"}`} />{i.text}</li>)}</ul> : <p className="text-sm text-muted">Nothing is missing. Whether it is fun, only players can tell.</p>}</div></Card>}
      {tab === "text" && <div className="space-y-4">{TEXTS.map(([g, fs]) => <Card key={g} title={g}><div className="grid gap-4 sm:grid-cols-2">{fs.map(([k, l]) => <div key={k} className={k === "pitch" ? "sm:col-span-2" : ""}><Head k={k} label={l} />{k === "title" ? <input className="field w-full" maxLength={120} value={d.title} aria-label={l} onChange={(e) => text({ title: e.target.value })} /> : <Area label={l} value={d[k] as string} onChange={(v) => text({ [k]: v })} rows={k === "pitch" ? 3 : 2} />}</div>)}</div></Card>)}
        <Card title="Lists" footer="One entry per line."><div className="grid gap-4 sm:grid-cols-2">{([["keep", "Why would someone keep playing?"], ["quit", "Why might someone quit after one minute?"], ["assumptions", "What must be true"], ["money", "Ways to earn money"], ["tech", "Technical parts"], ["limits", "Limits"]] as const).map(([k, l]) => <div key={k}><Head k={k} label={l} /><Area label={l} rows={4} value={d[k].join("\n")} onChange={(v) => text({ [k]: v.split("\n").slice(0, 15) })} /></div>)}</div></Card></div>}
      {tab === "report" && <Card><ConceptReport c={c} ctx={ctx} /></Card>}
      {row && <p className="text-sm"><Link className="link" to={`/lab/ideas?id=${row.concept_id}`}>Notes, versions and status</Link> · <Link className="link" to={`/lab/planner?id=${row.concept_id}`}>Plan a prototype</Link></p>}
    </>
  );
}
