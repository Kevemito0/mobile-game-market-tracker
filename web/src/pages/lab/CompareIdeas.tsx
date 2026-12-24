import { Link, useSearchParams } from "react-router-dom";
import { WithLab } from "../../components/lab/parts";
import { levelBadge } from "../../components/lab/ConceptReport";
import { Card, Empty, Note, Page } from "../../components/ui";
import type { Ctx } from "../../lab/engine";
import { leaders, pareto } from "../../lab/generate";
import { rowConcept, setBench, useBench, useConcepts } from "../../lab/store";
import { OBJECTIVES, type Concept, type Objective } from "../../lab/types";

export default function CompareIdeas() {
  return <Page title="Concept Comparison" subtitle="Up to four ideas side by side. Each measure stands alone; there is no winner."><WithLab>{(ctx) => <View ctx={ctx} />}</WithLab></Page>;
}
function View({ ctx }: { ctx: Ctx }) {
  const b = useBench(), q = useConcepts(), [sp, setSp] = useSearchParams(), ids = (sp.get("ids") ?? "").split(",").map(Number).filter(Boolean).slice(0, 4), saved = (q.data ?? []).filter((r) => r.status !== "archived");
  const picked: Concept[] = [...ids.map((i) => q.data?.find((r) => r.concept_id === i)).filter((r) => !!r).map(rowConcept), ...b.compare].slice(0, 4);
  const drop = (c: Concept) => { if (c.key.startsWith("saved-")) { const n = ids.filter((i) => `saved-${i}` !== c.key); setSp(n.length ? { ids: n.join() } : {}, { replace: true }); } setBench({ compare: b.compare.filter((x) => x.key !== c.key) }); };
  const add = saved.filter((r) => !ids.includes(r.concept_id) && !b.compare.some((c) => c.key === `saved-${r.concept_id}`)).slice(0, 12);
  return <>
    {picked.length < 4 && add.length > 0 && <Card title="Add a saved idea"><div className="flex flex-wrap gap-2">{add.map((r) => <button key={r.concept_id} type="button" className="btn" onClick={() => setSp({ ids: [...ids, r.concept_id].join() }, { replace: true })}>{r.title}</button>)}</div></Card>}
    {picked.length ? <Table cs={picked} ctx={ctx} drop={drop} /> : <Empty icon="compare" title="Nothing to compare yet">Press “Compare” on an idea in <Link className="link" to="/lab">Generate Ideas</Link>{saved.length ? ", or add a saved one above" : ""}.</Empty>}
  </>;
}
function Table({ cs, ctx, drop }: { cs: Concept[]; ctx: Ctx; drop: (c: Concept) => void }) {
  const L = ctx.label, front = pareto(cs.map((c) => c.report.objectives)), best = leaders(cs), stale = new Set(cs.map((c) => c.report.dataDay)).size > 1;
  const rows: [string, (c: Concept) => React.ReactNode][] = [["Mechanics", (c) => <>{L(c.design.main)}{c.design.second && <> + {L(c.design.second)}</>}{c.report.pairs[0] && <span className="mt-1 block">{levelBadge(c.report.pairs[0].level)}</span>}</>], ["Genre", (c) => L(c.design.genre)], ["Main interaction", (c) => c.design.interaction], ["First playable version", (c) => `${c.report.effort.days[0]} to ${c.report.effort.days[1]} working days`],
    ["Market questions answered", (c) => `${c.report.answered[0]} of ${c.report.answered[1]}`], ["Nearest game we know", (c) => c.report.originality.close[0]?.name ?? "None"], ["Riskiest guess", (c) => c.design.weakest], ["Why quit?", (c) => c.design.quit[0]]];
  return <>
    {stale && <Note tone="warn">These reports come from different days. Open an older idea in the builder and change a block to refresh it.</Note>}
    {/* one card per idea on a phone, so nothing has to be scrolled sideways */}
    <div className={`grid gap-4 md:grid-cols-2 ${cs.length > 2 ? "xl:grid-cols-4" : ""}`}>{cs.map((c, i) => (
      <Card key={c.key} title={c.design.title} action={<button type="button" className="text-sm font-semibold text-accent min-h-9" onClick={() => drop(c)} aria-label={`Remove ${c.design.title}`}>Remove</button>}>
        <ul className="space-y-2.5">{(Object.keys(OBJECTIVES) as Objective[]).map((k) => { const v = c.report.objectives[k], lead = best.some((x) => x.key === c.key && x.label === { market: "Best market evidence", effort: "Least work", different: "Most different", compat: "Best fitting mechanics", personal: "Closest to your taste", competition: "", certainty: "" }[k]); return <li key={k}><div className="flex justify-between gap-2 text-sm"><span className={lead ? "font-semibold" : ""}>{OBJECTIVES[k].label}{lead && cs.length > 1 && <span className="text-muted"> · highest here</span>}</span><span className="tabular-nums text-muted">{v === null ? "not known" : Math.round(v * 100)}</span></div><div className={`mt-1 h-1.5 overflow-hidden rounded-full ${v === null ? "border border-dashed border-nodata/60" : "bg-sunken"}`} aria-hidden="true">{v !== null && <div className="h-full rounded-full bg-accent" style={{ width: `${Math.max(2, v * 100)}%` }} />}</div></li>; })}</ul>
        <dl className="mt-4 divide-y divide-line border-t border-line text-sm">{rows.map(([t, f]) => <div key={t} className="py-2"><dt className="text-muted">{t}</dt><dd>{f(c)}</dd></div>)}</dl>
        {cs.length > 1 && <p className="mt-2 text-sm text-muted">{front[i] ? "No other idea here is at least as good on every measure." : "Another idea here is at least as good on every measure."}</p>}
      </Card>))}</div>
    <p className="text-sm text-muted">Market evidence and room belong to comparable games, not to the ideas. A missing value is unknown, not low.</p></>;
}
