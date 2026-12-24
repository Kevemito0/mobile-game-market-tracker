import { T } from "../../lib/lang";
import { useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ConceptReport } from "../../components/lab/ConceptReport";
import { ExportButton } from "../../components/lab/ExportMenu";
import { WithLab } from "../../components/lab/parts";
import { useResearch } from "../../components/Save";
import { Badge, Card, Chips, Empty, ErrorBox, Loading, Note, Page, Select } from "../../components/ui";
import type { Ctx } from "../../lab/engine";
import { DECISIONS } from "../../lab/plan";
import { IdeaSay } from "../../components/taste/parts";
import { labApi, rowConcept, useProfiles, setBench, useConcepts, useExperiments, type Link as Ref, type Row, type Version } from "../../lab/store";
import { STATUSES, STATUS_LABEL, type Design, type Field, type Status } from "../../lab/types";
import { date } from "../../lib/format";
import { useQuery } from "../../lib/query";
import { norm } from "../../lib/search";
import { itemLink, parseTags } from "../../lib/workspace";

const tone = (s: Status) => (s === "archived" ? "none" : s === "testing" || s === "prototyping" || s === "in_development" ? "ok" : s === "prototype_candidate" ? "opp" : "neutral") as "none" | "ok" | "opp" | "neutral";
export default function Ideas() {
  const q = useConcepts(), [sp] = useSearchParams(), id = Number(sp.get("id")) || null, row = q.data?.find((r) => r.concept_id === id);
  if (row) return <Page title={row.title}><Detail key={id} r={row} /></Page>;
  return <Page title="My Ideas" subtitle={T`Your saved ideas. Only you can read them, and no analysis uses them.`}>
    {q.error && !q.data ? <ErrorBox error={q.error} retry={q.reload} /> : !q.data ? <Loading rows={5} retry={q.reload} /> : id ? <Empty icon="lab" title={T`This idea does not exist any more`}><Link className="link" to="/lab/ideas">{T`My ideas`}</Link></Empty> : <List rows={q.data} />}
  </Page>;
}
function List({ rows }: { rows: Row[] }) {
  const [text, setText] = useState(""), [st, setSt] = useState<string>("active"), [fav, setFav] = useState(false), [sel, setSel] = useState<number[]>([]), nav = useNavigate(), w = norm(text);
  const list = rows.filter((r) => (st === "active" ? r.status !== "archived" : r.status === st) && (!fav || r.favorite) && (!w || norm([r.title, r.note ?? "", r.tags.join(" "), r.design.pitch].join(" ")).includes(w)));
  if (!rows.length) return <Empty icon="lab" title={T`No saved ideas yet`}><Link className="link" to="/lab">{T`Generate some`}</Link>{" "}{T`or`}{" "}<Link className="link" to="/lab/validate">{T`describe your own`}</Link>{T`, then press “Save idea”.`}</Empty>;
  return <>
    <Chips label={T`Status`} value={st} onChange={setSt} options={[{ value: "active", label: T`All open`, count: rows.filter((r) => r.status !== "archived").length }, ...STATUSES.filter((s) => rows.some((r) => r.status === s)).map((s) => ({ value: s as string, label: STATUS_LABEL[s], count: rows.filter((r) => r.status === s).length }))]} />
    <div className="flex flex-wrap items-end gap-3"><label className="flex min-w-0 flex-1 flex-col gap-1 text-xs font-semibold text-muted">{T`Search titles, notes and tags`}<input type="search" className="field" value={text} onChange={(e) => setText(e.target.value)} /></label><label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={fav} onChange={(e) => setFav(e.target.checked)} />{T`Favorites only`}</label>{sel.length > 1 && <button type="button" className="btn-primary" onClick={() => { setBench({ compare: [] }); nav(`/lab/compare?ids=${sel.join()}`); }}>{T`Compare ${sel.length}`}</button>}</div>
    {list.length ? <Card pad={false}><ul className="divide-y divide-line">{list.map((r) => <li key={r.concept_id} className="flex items-start gap-3 px-4 py-3"><input type="checkbox" className="mt-1.5 h-4 w-4" aria-label={T`Pick ${r.title} for comparison`} checked={sel.includes(r.concept_id)} disabled={!sel.includes(r.concept_id) && sel.length >= 4} onChange={(e) => setSel(e.target.checked ? [...sel, r.concept_id] : sel.filter((x) => x !== r.concept_id))} />
      <Link to={`/lab/ideas?id=${r.concept_id}`} className="min-w-0 flex-1 hover:text-accent"><span className="block font-semibold">{r.favorite && <span role="img" aria-label={T`Favorite`}>★ </span>}{r.title}</span><span className="line-clamp-2 text-sm text-muted">{r.design.pitch}</span><span className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted"><Badge tone={tone(r.status)}>{STATUS_LABEL[r.status]}</Badge>{r.tags.map((t) => <Badge key={t}>{t}</Badge>)}{T`Version ${r.version}, ${date(r.updated_at)}`}</span></Link></li>)}</ul></Card> : <Empty icon="search" title={T`No idea fits this filter`} />}
  </>;
}
function Detail({ r }: { r: Row }) {
  const q = useConcepts(), tests = useExperiments(), { profile } = useProfiles(), nav = useNavigate(), [f, setF] = useState({ note: r.note ?? "", tags: r.tags.join(", ") }), [msg, setMsg] = useState<string | null>(null), mine = (tests.data ?? []).filter((e) => e.concept_id === r.concept_id);
  const run = async (p: Promise<unknown>, ok = T`Saved.`) => { setMsg(null); try { await p; await q.refresh(); setMsg(ok); } catch (e) { setMsg(/foreign key|23503/.test(String((e as Error).message)) ? T`This idea has tests, and tests are kept. Archive it instead.` : T`That did not work. Try again.`); } };
  const edit = () => { setBench({ draft: rowConcept(r), draftId: r.concept_id, draftDirty: false }); nav(`/lab/builder?id=${r.concept_id}`); };
  return <>
    <p className="text-sm"><Link className="link" to="/lab/ideas">{T`All my ideas`}</Link></p>
    <Card footer={T`Version ${r.version}. Created ${date(r.created_at)}, changed ${date(r.updated_at)}.`}>
      <p className="text-[15px]">{r.design.pitch}</p>
      <div className="mt-3 flex flex-wrap items-end gap-2"><Select label={T`Status`} value={r.status} onChange={(v) => void run(labApi.update(r.concept_id, { status: v as Status }))}>{STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}</Select><button type="button" className="btn-primary" onClick={edit}>{T`Edit`}</button><button type="button" className="btn" aria-pressed={r.favorite} onClick={() => void run(labApi.update(r.concept_id, { favorite: !r.favorite }))}>{r.favorite ? T`★ Favorite` : T`☆ Favorite`}</button><button type="button" className="btn" onClick={() => void run(labApi.create({ ...rowConcept(r), design: { ...r.design, title: T`${r.title} (copy)`.slice(0, 120) }, origin: { ...r.origin, parent: `saved-${r.concept_id}` } }, "interested", { tags: r.tags }), T`Copied. The copy is in your list.`)}>{T`Duplicate`}</button><WithCtx>{(ctx) => <ExportButton c={rowConcept(r)} ctx={ctx} note={r.note} extra={{ status: r.status, version: r.version, links: r.links, tests: mine }} />}</WithCtx></div>
      <p role="status" className="mt-2 min-h-5 text-sm text-muted">{msg}</p>
      <IdeaSay c={rowConcept(r)} p={profile} source="my-ideas" version={r.version} more={{ concept: r.concept_id }} />
    </Card>
    <div className="grid gap-6 lg:grid-cols-2">
      <Card title={T`Notes and tags`}><div className="space-y-3"><label className="block text-sm font-semibold">{T`Notes`}<textarea className="field mt-1 min-h-28 w-full font-normal" maxLength={8000} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></label><label className="block text-sm font-semibold">{T`Tags, separated by commas`}<input className="field mt-1 w-full font-normal" value={f.tags} onChange={(e) => setF({ ...f, tags: e.target.value })} /></label><button type="button" className="btn" onClick={() => void run(labApi.update(r.concept_id, { note: f.note.trim() || null, tags: parseTags(f.tags) }))}>{T`Save notes`}</button></div></Card>
      <Links r={r} run={run} />
      <Card title={T`Tests with people`} action={<Link className="link text-sm" to={`/lab/tests?id=${r.concept_id}`}>{T`Open`}</Link>}>{mine.length ? <ul className="space-y-1.5 text-sm">{mine.slice(0, 5).map((e) => <li key={e.experiment_id}><b>{e.name}</b>: {e.decision ? DECISIONS[e.decision as keyof typeof DECISIONS] : T`no decision yet`}</li>)}</ul> : <p className="text-sm text-muted">{T`No test yet. Start with a`}{" "}<Link className="link" to={`/lab/planner?id=${r.concept_id}`}>{T`prototype plan`}</Link>.</p>}</Card>
      <History r={r} run={run} />
    </div>
    <Card title={T`Report`}><WithLab>{(ctx) => <ConceptReport c={rowConcept(r)} ctx={ctx} />}</WithLab></Card>
    <button type="button" className="btn text-risk" onClick={() => { if (confirm(T`Delete this idea with all its versions? This cannot be undone.`)) void run(labApi.remove(r.concept_id).then(() => { setBench({ draft: null, draftId: null, draftDirty: false }); nav("/lab/ideas"); })); }}>{T`Delete this idea`}</button>
  </>;
}
const WithCtx = ({ children }: { children: (c: Ctx) => React.ReactNode }) => <WithLab>{children}</WithLab>;
function Links({ r, run }: { r: Row; run: (p: Promise<unknown>) => Promise<void> }) {
  const res = useResearch(), [pick, setPick] = useState(""), items = (res.data?.items ?? []).filter((i) => !i.archived && !r.links.some((l) => l.kind === "research" && l.ref === String(i.item_id)));
  const add = (l: Ref) => run(labApi.update(r.concept_id, { links: [...r.links, l].slice(0, 40) })), to = (l: Ref) => { if (l.kind === "game") return `/game/${l.ref}`; const i = res.data?.items.find((x) => String(x.item_id) === l.ref); return i ? itemLink(i) : null; };
  const games = r.report.originality?.close?.slice(0, 6).filter((g) => !r.links.some((l) => l.kind === "game" && l.ref === String(g.id))) ?? [];
  return <Card title={T`Attached games and research`}><div className="space-y-3 text-sm">
    {r.links.length ? <ul className="space-y-1">{r.links.map((l, i) => { const h = to(l); return <li key={l.kind + l.ref} className="flex items-center justify-between gap-2"><span className="min-w-0 truncate">{h ? <Link className="link" to={h}>{l.title}</Link> : l.title}</span><button type="button" className="min-h-9 shrink-0 text-accent" aria-label={T`Remove ${l.title}`} onClick={() => void run(labApi.update(r.concept_id, { links: r.links.filter((_, j) => j !== i) }))}>{T`Remove`}</button></li>; })}</ul> : <p className="text-muted">{T`Nothing attached yet.`}</p>}
    {items.length > 0 && <div className="flex items-end gap-2"><Select className="flex-1" label={T`From Saved Research`} value={pick} onChange={setPick}><option value="">{T`Choose…`}</option>{items.slice(0, 200).map((i) => <option key={i.item_id} value={i.item_id}>{i.title}</option>)}</Select><button type="button" className="btn" disabled={!pick} onClick={() => { const i = items.find((x) => String(x.item_id) === pick); if (i) void add({ kind: "research", ref: pick, title: i.title }); setPick(""); }}>{T`Attach`}</button></div>}
    {games.length > 0 && <p>{T`Nearest games:`}{" "}{games.map((g) => <button key={g.id} type="button" className="link mr-2 min-h-9" onClick={() => void add({ kind: "game", ref: String(g.id), title: g.name })}>+ {g.name}</button>)}</p>}
  </div></Card>;
}
function History({ r, run }: { r: Row; run: (p: Promise<unknown>, ok?: string) => Promise<void> }) {
  const q = useQuery(`lab-versions:${r.concept_id}:${r.version}`, () => labApi.versions(r.concept_id), { ttlMs: 60_000 }), [open, setOpen] = useState<number | null>(null), v = q.data?.find((x) => x.version === open);
  const diff = useMemo(() => (v ? (Object.keys(r.design) as Field[]).filter((k) => JSON.stringify(v.design[k]) !== JSON.stringify(r.design[k])) : []), [v, r.design]), show = (x: Design[Field]) => (typeof x === "string" ? x : Array.isArray(x) ? x.join("; ") : x === null ? T`None` : T`Loop or targets`);
  const back = (x: Version) => run(labApi.update(r.concept_id, { title: x.title, design: x.design, change: T`Went back to version ${x.version}` }), T`Version ${x.version} is current again. The other one is kept.`);
  return <Card title={T`Versions`}>{q.error && !q.data ? <ErrorBox error={q.error} retry={q.reload} /> : !q.data ? <Loading rows={2} /> : <ul className="divide-y divide-line text-sm"><li className="py-2"><b>{T`Version ${r.version}`}</b>{T`, now. ${r.change}`}</li>{q.data.map((x) => <li key={x.version} className="py-2"><div className="flex items-center justify-between gap-2"><span><b>{T`Version ${x.version}`}</b>, {date(x.created_at)}. {x.change}</span><button type="button" className="link min-h-9 shrink-0" aria-expanded={open === x.version} onClick={() => setOpen(open === x.version ? null : x.version)}>{open === x.version ? T`Close` : T`Compare`}</button></div>
    {v && open === x.version && <div className="mt-2 space-y-2">{diff.length ? diff.map((k) => <div key={k}><p className="font-semibold">{k}</p><p className="text-muted">{T`Then: ${show(v.design[k])}`}</p><p>{T`Now: ${show(r.design[k])}`}</p></div>) : <p className="text-muted">{T`Only the title differs.`}</p>}<button type="button" className="btn" onClick={() => void back(v)}>{T`Go back to this version`}</button></div>}</li>)}</ul>}
    {q.data?.length === 0 && <Note>{T`Every saved change keeps the earlier version.`}</Note>}</Card>;
}
