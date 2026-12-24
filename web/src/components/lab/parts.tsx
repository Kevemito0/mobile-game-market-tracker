import { useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { api } from "../../lib/data";
import { useQuery } from "../../lib/query";
import { norm } from "../../lib/search";
import { CORE, THEMES } from "../../lab/design";
import type { Ctx } from "../../lab/engine";
import { KIND, OBJECTIVES, type Concept, type Fact, type Kind, type Objective } from "../../lab/types";
import { useLab } from "../../lab/store";
import { Icon } from "../Icon";
import { Badge, Empty, ErrorBox, GameIcon, Loading } from "../ui";

export const COUNTRIES = ["tr", "us", "gb", "de", "fr", "es", "it", "jp", "kr", "cn"];
/** Waits for the data the engine needs. */
export function WithLab({ children }: { children: (ctx: Ctx) => ReactNode }) {
  const { ctx, error, reload, empty } = useLab();
  if (ctx) return <>{children(ctx)}</>;
  if (error) return <ErrorBox error={error} retry={reload} />;
  if (empty) return <Empty icon="lab" title="The daily analysis has not run yet">The Lab needs one finished analysis to compare ideas with real games.</Empty>;
  return <Loading rows={5} retry={reload} label="Reading the market data" />;
}
export const KindBadge = ({ kind }: { kind: Kind }) => <span title={KIND[kind].help}><Badge tone={KIND[kind].tone}>{KIND[kind].label}</Badge></span>;
export function KindLegend() {
  return <details className="text-sm text-muted"><summary className="min-h-9 cursor-pointer py-1.5">What the labels mean</summary><dl className="mt-1 grid gap-2 sm:grid-cols-2">{(Object.keys(KIND) as Kind[]).map((k) => <div key={k} className="flex items-start gap-2"><dt className="shrink-0"><KindBadge kind={k} /></dt><dd>{KIND[k].help}</dd></div>)}</dl></details>;
}
export function Facts({ facts, name }: { facts: Fact[]; name?: (id: number) => string }) {
  return <ul className="divide-y divide-line">{facts.map((f) => (
    <li key={f.id} id={`fact-${f.id}`} className="py-2.5 text-sm"><p className="mb-1 flex flex-wrap items-center gap-1.5"><span className="font-mono text-xs text-muted">{f.id}</span><b>{f.topic}</b><KindBadge kind={f.kind} />{f.for && <Badge tone={f.for === "for" ? "ok" : "risk"}>{f.for === "for" ? "speaks for it" : "speaks against it"}</Badge>}</p>
      <p>{f.text}</p>{name && f.games && f.games.length > 0 && <p className="mt-0.5 text-muted">For example {f.games.slice(0, 3).map((g, i) => <span key={g}>{i > 0 && ", "}<Link className="link" to={`/game/${g}`}>{name(g)}</Link></span>)}.</p>}
      <p className="mt-0.5 text-xs text-muted">Source: {f.link ? <Link className="link" to={f.link}>{f.source}</Link> : f.source}</p></li>))}</ul>;
}
/** Every measure on its own. No total, on purpose. */
export function Measures({ o, only }: { o: Record<Objective, number | null>; only?: Objective[] }) {
  return <ul className="grid gap-x-6 gap-y-2.5 sm:grid-cols-2">{(only ?? (Object.keys(OBJECTIVES) as Objective[])).map((k) => { const v = o[k]; return (
    <li key={k} title={OBJECTIVES[k].help}><div className="flex justify-between gap-2 text-sm"><span>{OBJECTIVES[k].label}</span><span className="tabular-nums text-muted">{v === null ? "not known" : Math.round(v * 100)}</span></div>
      <div className={`mt-1 h-1.5 overflow-hidden rounded-full ${v === null ? "border border-dashed border-nodata/60" : "bg-sunken"}`} aria-hidden="true">{v !== null && <div className="h-full rounded-full bg-accent" style={{ width: `${Math.max(2, v * 100)}%` }} />}</div></li>); })}</ul>;
}
export function GameIcons({ games, size = 28 }: { games: { id: number; name: string }[]; size?: number }) {
  const ids = games.map((g) => g.id), meta = useQuery(`icons:${ids.join()}`, () => api.meta(ids), { ttlMs: 10 * 60_000, enabled: ids.length > 0 });
  return <span className="flex gap-1">{games.map((g) => <span key={g.id} title={g.name}><GameIcon src={meta.data?.get(g.id)?.icon} name={g.name} size={size} /><span className="sr-only">{g.name}</span></span>)}</span>;
}
/** Several choices from a list, with a search when the list is long. */
export function Pick({ label, options, value, onChange, hint, max = 20 }: { label: string; options: { value: string; label: string; hint?: string }[]; value: string[]; onChange: (v: string[]) => void; hint?: string; max?: number }) {
  const [s, setS] = useState(""), [all, setAll] = useState(false), q = norm(s), flat = useMemo(() => options.map((o) => ({ o, f: norm(o.label) })), [options]), hit = flat.filter((x) => !q || x.f.includes(q)).map((x) => x.o), vis = all || q ? hit : [...new Set([...options.filter((o) => value.includes(o.value)), ...hit])].slice(0, 14);
  return (
    <fieldset className="min-w-0"><legend className="text-sm font-semibold">{label}{value.length > 0 && <span className="font-normal text-muted"> · {value.length} chosen</span>}</legend>{hint && <p className="text-sm text-muted">{hint}</p>}
      {options.length > 14 && <input type="search" className="field mt-2" value={s} onChange={(e) => setS(e.target.value)} placeholder="Search" aria-label={`Search ${label.toLowerCase()}`} />}
      <div className="mt-2 flex flex-wrap gap-2">{vis.map((o) => { const on = value.includes(o.value); return <button key={o.value} type="button" aria-pressed={on} title={o.hint} disabled={!on && value.length >= max} onClick={() => onChange(on ? value.filter((v) => v !== o.value) : [...value, o.value])} className={`min-h-9 rounded-full border px-3 py-1.5 text-sm ${on ? "border-accent bg-accent font-semibold text-white dark:text-slate-900" : "border-line bg-panel hover:border-accent/60 disabled:opacity-50"}`}>{o.label}</button>; })}
        {!q && hit.length > vis.length && <button type="button" className="min-h-9 px-2 text-sm font-semibold text-accent" onClick={() => setAll(true)}>All {options.length}</button>}{q && !hit.length && <p className="text-sm text-muted">Nothing found.</p>}</div>
    </fieldset>
  );
}
export const mechanicOptions = (ctx: Ctx) => Object.keys(CORE).map((k) => ({ value: k, label: ctx.label(k), hint: CORE[k].act.replace(/\{\w+\}/g, "thing") })).sort((a, b) => a.label.localeCompare(b.label));
export const genreOptions = (ctx: Ctx) => [...new Set(Object.values(CORE).flatMap((m) => m.genres))].map((k) => ({ value: k, label: ctx.label(k) })).sort((a, b) => a.label.localeCompare(b.label));
export const themeLabel = (k: string) => THEMES.find((t) => t.key === k)?.label ?? k;
export const Toggle = ({ label, checked, onChange, hint }: { label: string; checked: boolean; onChange: (v: boolean) => void; hint?: string }) => <label className="flex min-h-11 items-start gap-2.5 rounded-xl border border-line bg-panel px-3 py-2.5 text-sm"><input type="checkbox" className="mt-0.5 h-4 w-4" checked={checked} onChange={(e) => onChange(e.target.checked)} /><span><span className="font-semibold">{label}</span>{hint && <span className="block text-muted">{hint}</span>}</span></label>;
export const Bullets = ({ items, empty = "Nothing found." }: { items: string[]; empty?: string }) => (items.length ? <ul className="list-disc space-y-1 pl-5 text-sm">{items.map((x, i) => <li key={i}>{x}</li>)}</ul> : <p className="text-sm text-muted">{empty}</p>);
export const daysText = (c: Concept) => `about ${c.report.effort.days[0]} to ${c.report.effort.days[1]} working days`;
export function Done({ on, text }: { on: boolean; text: string }) { return <li className="flex items-start gap-2 text-sm"><Icon name={on ? "check" : "close"} className={`mt-0.5 h-4 w-4 shrink-0 ${on ? "text-up" : "text-muted"}`} /><span><span className="sr-only">{on ? "Yes: " : "No: "}</span>{text}</span></li>; }
