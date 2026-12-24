import { T } from "../../lib/lang";
import { useMemo } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ExportButton } from "../../components/lab/ExportMenu";
import { Bullets, WithLab } from "../../components/lab/parts";
import { Card, Chips, Empty, ErrorBox, Loading, Note, Page, Select } from "../../components/ui";
import { SLOW, type Ctx } from "../../lab/engine";
import { plan, SCOPES, type Engine, type Scope, type Task } from "../../lab/plan";
import { rowConcept, useBench, useConcepts, useProfiles, useSpoken } from "../../lab/store";
import type { Concept } from "../../lab/types";
import { Pace } from "../../components/taste/Pace";

/** Picks a saved idea, or the one on the workbench. Shared by the planner and the tests. */
export function usePicked() {
  const q = useConcepts(), b = useBench(), [sp, setSp] = useSearchParams(), id = Number(sp.get("id")) || null, open = (q.data ?? []).filter((r) => r.status !== "archived" || r.concept_id === id), row = id ? q.data?.find((r) => r.concept_id === id) ?? null : null;
  const set = (o: Record<string, string>) => setSp((p) => { const n = new URLSearchParams(p); for (const [k, v] of Object.entries(o)) if (v) n.set(k, v); else n.delete(k); return n; }, { replace: true });
  return { q, open, row, sp, set, draft: id ? null : b.draft };
}
export default function Planner() {
  const p = usePicked(), { q } = p;
  return <Page title="Prototype Planner" subtitle={T`The shortest way to find out whether an idea is fun.`}>{q.error && !q.data ? <ErrorBox error={q.error} retry={q.reload} /> : !q.data ? <Loading rows={5} retry={q.reload} /> : <>
    {q.data.length > 0 && <Select label={T`Idea`} value={String(p.row?.concept_id ?? "")} onChange={(v) => p.set({ id: v })}><option value="">{p.draft ? T`Open in the builder: ${p.draft.design.title}` : T`Choose an idea…`}</option>{p.open.map((r) => <option key={r.concept_id} value={r.concept_id}>{r.title}</option>)}</Select>}
    {p.row || p.draft ? <WithLab>{(ctx) => <View ctx={ctx} c={p.row ? rowConcept(p.row) : p.draft!} id={p.row?.concept_id ?? null} sp={p.sp} set={p.set} />}</WithLab> : <Empty icon="lab" title={T`Choose an idea to plan`}>{q.data.length ? T`Pick one above.` : <><Link className="link" to="/lab">{T`Generate ideas`}</Link>{" "}{T`and save the one you like.`}</>}</Empty>}</>}</Page>;
}
const Tasks = ({ title, hint, list }: { title: string; hint: string; list: Task[] }) => <section><h3 className="font-semibold">{title}</h3><p className="mb-1 text-sm text-muted">{hint}</p>{list.length ? <ul className="divide-y divide-line text-sm">{list.map((t) => <li key={t.text} className="flex justify-between gap-3 py-2"><span>{t.text}</span><span className="shrink-0 tabular-nums text-muted">{T`${t.days} days`}</span></li>)}</ul> : <p className="text-sm text-muted">{T`Nothing.`}</p>}</section>;
function View({ ctx, c: raw, id, sp, set }: { ctx: Ctx; c: Concept; id: number | null; sp: URLSearchParams; set: (o: Record<string, string>) => void }) {
  const c = useSpoken(raw), { profile } = useProfiles(), nav = useNavigate(), engine: Engine = sp.get("engine") === "Godot" ? "Godot" : sp.get("engine") === "Unity" || profile.engines.includes("Unity") || !profile.engines.includes("Godot") ? "Unity" : "Godot", scope = ([1, 3, 7, 14].includes(Number(sp.get("scope"))) ? Number(sp.get("scope")) : 1) as Scope, p = useMemo(() => plan(c, engine, scope, ctx.label, SLOW[profile.experience]), [c, engine, scope, ctx, profile.experience]);
  return <>
    <div className="flex flex-wrap items-center gap-3"><Chips label={T`Engine`} value={engine} onChange={(v) => set({ engine: v })} options={[{ value: "Unity", label: "Unity" }, { value: "Godot", label: "Godot" }]} /><ExportButton c={c} ctx={ctx} /></div>
    <Chips label={T`Scope`} value={String(scope)} onChange={(v) => set({ scope: v })} options={([1, 3, 7, 14] as Scope[]).map((s) => ({ value: String(s), label: SCOPES[s].label }))} />
    <Card title={T`One question first`}><p className="text-[15px] font-medium">{p.hypothesis}</p><p className="mt-1 text-sm text-muted">{T`${SCOPES[scope].aim} Work: about ${p.days[0]} to ${p.days[1]} days. An estimate from effort rules, not a promise.`}</p><Pace mid={(p.days[0] + p.days[1]) / 2} />{p.warning && <div className="mt-3"><Note tone="warn">{p.warning}</Note></div>}
      {id ? <button type="button" className="btn-primary mt-3" onClick={() => nav(`/lab/tests?id=${id}&new=${encodeURIComponent(SCOPES[scope].label)}&rule=${(p.days[0] + p.days[1]) / 2}&engine=${engine}`)}>{T`Set up a test with people`}</button> : <p className="mt-3 text-sm text-muted">{T`Save the idea to record tests with people.`}</p>}</Card>
    <Card title={T`What to build`}><div className="grid gap-6 lg:grid-cols-3"><Tasks title={T`Must`} hint={T`Without this the question cannot be answered.`} list={p.must} /><Tasks title={T`Should`} hint={T`Helps the test.`} list={p.should} /><Tasks title={T`Could`} hint={T`Only when everything else is done.`} list={p.could} /></div><section className="mt-5"><h3 className="mb-1 font-semibold">{T`Leave out on purpose`}</h3><Bullets items={p.excluded} /></section></Card>
    <div className="grid gap-6 lg:grid-cols-2">
      <Card title={T`Milestones`}><ol className="space-y-2 text-sm">{p.milestones.map((m, i) => <li key={i} className="flex gap-3"><b className="w-14 shrink-0">{T`Day ${m.day}`}</b><span>{m.text}</span></li>)}</ol></Card><Card title={T`What to watch when people play`}><Bullets items={p.objectives} /></Card>
      <Card title={T`Scenes and scripts`}><Bullets items={p.scenes} /><ul className="mt-3 space-y-1 text-sm">{p.scripts.map((s) => <li key={s.name}><code className="break-words text-xs">{s.name}</code><span className="text-muted">: {s.does}</span></li>)}</ul></Card>
      <Card title={T`Touch, screen and levels`}><dl className="space-y-2 text-sm"><div><dt className="font-semibold">{T`Touch`}</dt><dd>{p.input}</dd></div><div><dt className="font-semibold">{T`On the screen`}</dt><dd>{p.ui.join(". ")}</dd></div><div><dt className="font-semibold">{T`Levels`}</dt><dd>{p.level}</dd></div><div><dt className="font-semibold">{T`Stand-in art and sound`}</dt><dd>{p.assets.join(". ")}</dd></div><div><dt className="font-semibold">{T`Needed`}</dt><dd>{p.deps.join(". ")}</dd></div></dl></Card>
    </div>
    <Card title={T`Risks`}><Bullets items={p.risks} /></Card></>;
}
