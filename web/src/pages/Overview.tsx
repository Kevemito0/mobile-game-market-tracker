import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { api, type AppMeta } from "../lib/data";
import { bayesApi } from "../lib/bayes";
import { useRef_ } from "../lib/hooks";
import { useQuery, type Query } from "../lib/query";
import { CHINA_STORES, ago, chartShort, countryName, date, flag, num } from "../lib/format";
import { mechApi, pct } from "../lib/mechanics";
import { radarApi } from "../lib/radar";
import { trendApi } from "../lib/trends";
import { briefingApi, homeOrder, prefsApi, type Briefing } from "../lib/workspace";
import { useTaxonomy } from "../lib/taxonomy";
import { InView } from "../components/viz/ChartCard";
import { displayName } from "../components/GameRow";
import { SourceButton } from "../components/SourceInspector";
import { Icon } from "../components/Icon";
import { Badge, Empty, ErrorBox, GameIcon, Load, Loading, Page } from "../components/ui";

type Ctx = { b: Query<Briefing | null>; meta: Map<number, AppMeta> };

/** Home: the day's changes first, then what is worth your time. Order and choice of parts are the user's own. */
export function Overview() {
  const { status } = useRef_();
  const prefs = useQuery("prefs", prefsApi.get, { ttlMs: 10 * 60_000 });
  const b = useQuery("briefing:", () => briefingApi.get(), { ttlMs: 5 * 60_000 });
  const ids = b.data ? [...new Set([...b.data.data.movers.up.slice(0, 5), ...b.data.data.movers.down.slice(0, 5)].map((m) => m.app).concat(b.data.data.sections.filter((s) => s.key === "turkiye").flatMap((s) => s.items.at(-1)?.apps ?? [])))].sort((x, y) => x - y) : [];
  const meta = useQuery(`meta:${ids.join(",")}`, () => api.meta(ids), { enabled: ids.length > 0, ttlMs: 30 * 60_000 });
  const ctx: Ctx = { b, meta: meta.data ?? new Map() };
  const order = homeOrder(prefs.data ?? {}).filter((w) => w.on);
  const stats = b.data?.data.stats;
  return (
    <Page title="Dashboard" subtitle={b.data ? <>Lists last read {ago(stats!.last_list)}{b.data.previous_day && <>. Changes are between the readings of {date(b.data.previous_day)} and {date(b.data.day)}</>}.</> : status ? undefined : "The database did not answer; some parts may be missing."}
      actions={<Link to="/settings" className="btn"><Icon name="settings" className="h-4 w-4" />Customize</Link>}>
      {!order.length && <Empty icon="settings" title="Every part is hidden."><Link className="link" to="/settings">Choose what to show</Link></Empty>}
      <div className="grid gap-4 lg:grid-cols-2">
        {order.map((w, i) => { const W = PARTS[w.key]; return <div key={w.key} className={`min-w-0 ${WIDE.has(w.key) ? "lg:col-span-2" : ""}`}>{i < 4 ? <W {...ctx} /> : <InView minHeight={180}><W {...ctx} /></InView>}</div>; })}
      </div>
      <p className="text-xs text-muted">Positions come from the stores' own lists. They are not downloads or revenue. TapTap, Xiaomi and 9Game are three separate stores, not all of China.</p>
    </Page>
  );
}

const WIDE = new Set(["briefing", "numbers", "leaders"]);

/** One part: a title that opens the full page behind it, and compact content. */
function Part({ title, to, more, children, note }: { title: string; to: string; more: string; children: ReactNode; note?: ReactNode }) {
  return (
    <section className="flex h-full min-w-0 flex-col rounded-2xl border border-line bg-panel">
      <h2 className="flex items-baseline justify-between gap-3 px-4 pt-3"><Link to={to} className="font-semibold hover:text-accent">{title}</Link><Link to={to} className="shrink-0 text-xs font-semibold text-accent">{more}</Link></h2>
      {note && <p className="px-4 text-xs text-muted">{note}</p>}
      <div className="min-w-0 flex-1 px-4 pb-3 pt-2">{children}</div>
    </section>
  );
}
function NoBriefing({ b }: { b: Query<Briefing | null> }) {
  if (b.error && !b.data) return <ErrorBox error={b.error} retry={b.reload} />;
  if (b.data === undefined) return <Loading rows={2} retry={b.reload} />;
  return <p className="text-sm text-muted">Not calculated yet. It is made once a day, after the lists are read.</p>;
}

function Short({ b }: Ctx) {
  const d = b.data?.data;
  return (
    <Part title="Today in short" to="/briefing" more="Full briefing" note={d ? `${date(b.data!.day)} · from ${d.compared} of ${d.lists} lists` : undefined}>
      {!d ? <NoBriefing b={b} /> : <ul className="space-y-1.5 text-[15px] leading-snug">{d.headline.map((h) => <li key={h} className="flex gap-2"><span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-accent" aria-hidden="true" />{h}</li>)}</ul>}
    </Part>
  );
}

function Numbers({ b }: Ctx) {
  const d = b.data?.data;
  if (!d) return <Part title="Numbers" to="/health" more="Data health"><NoBriefing b={b} /></Part>;
  const s = d.stats;
  const cells: [string, string, string, string][] = [
    ["Games tracked", num(s.games), `${num(s.listings)} store pages`, "/games"], ["New to us", num(s.new_listings), "store pages found in the last collection", "/new?tab=spotted"],
    ["Released in 7 days", num(s.released_7d), "by the store's own date", "/new"], ["Came onto a list", num(d.entered), b.data!.previous_day ? "since the reading before" : "nothing to compare yet", "/briefing"]];
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4">{cells.map(([l, v, h, to]) => (
      <Link key={l} to={to} className="rounded-2xl border border-line bg-panel px-4 py-3 hover:border-accent"><span className="block text-xs text-muted">{l}</span><span className="block text-2xl font-bold tabular-nums">{v}</span><span className="block text-xs leading-snug text-muted">{h}</span></Link>))}</div>
  );
}

function GameLine({ id, name, meta, sub, right, source }: { id: number; name: string; meta?: AppMeta; sub: ReactNode; right?: ReactNode; source?: ReactNode }) {
  return (
    <li className="flex items-center gap-1">
      <Link to={`/game/${id}`} className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg py-1.5 hover:text-accent"><GameIcon src={meta?.icon} name={name} size={36} />
        <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{meta ? displayName(name, meta.en).main : name}</span><span className="block truncate text-xs text-muted">{sub}</span></span>{right}</Link>
      {source}
    </li>
  );
}

function Movers({ b, meta }: Ctx) {
  const { chartById } = useRef_();
  const [up, setUp] = useState(true);
  const d = b.data?.data;
  const rows = d ? (up ? d.movers.up : d.movers.down).slice(0, 5) : [];
  return (
    <Part title="Biggest moves" to="/briefing" more="All changes" note="Moves near the top count more than moves far down.">
      <div role="group" aria-label="Direction" className="mb-1 flex gap-1">{([[true, "Up"], [false, "Down"]] as const).map(([v, l]) => <button key={l} type="button" aria-pressed={up === v} onClick={() => setUp(v)} className={`inline-flex min-h-8 items-center gap-1 rounded-lg px-3 text-xs font-semibold ${up === v ? "bg-sunken" : "text-muted hover:bg-sunken"}`}><Icon name={v ? "up" : "down"} className={`h-3.5 w-3.5 ${v ? "text-up" : "text-down"}`} />{l}</button>)}</div>
      {!d ? <NoBriefing b={b} /> : !rows.length ? <p className="text-sm text-muted">Two complete readings of the same list are needed to show moves.</p> : (
        <ul>{rows.map((m) => { const c = chartById.get(m.chart_id); const n = d.names[m.app] ?? `App ${m.app}`; return (
          <GameLine key={m.app} id={m.app} name={n} meta={meta.get(m.app)} sub={c ? <>{CHINA_STORES.has(c.store_id) ? "" : <span aria-hidden="true">{flag(c.country)} </span>}{chartShort(c)}</> : m.chart_id}
            right={<span className={`shrink-0 text-sm font-semibold tabular-nums ${up ? "text-up" : "text-down"}`} aria-label={`from ${m.from} to ${m.to}`}>{up ? "▲" : "▼"} {m.from}→{m.to}</span>}
            source={<SourceButton compact target={{ kind: "rank", chartId: m.chart_id, appId: m.app, name: n, rank: m.to }} />} />); })}</ul>)}
    </Part>
  );
}

function Watch() {
  const { chartById, analytics } = useRef_();
  const q = useQuery("home:watch", async () => {
    const list = await api.watchlist();
    const ids = list.map((w) => w.app_id);
    if (!ids.length) return { list, meta: new Map<number, AppMeta>(), names: new Map<number, string>(), stats: [] };
    const [names, meta, stats] = await Promise.all([api.names(ids), api.meta(ids), analytics ? api.statsForApps(ids) : Promise.resolve([])]);
    return { list, names, meta, stats };
  }, { ttlMs: 60_000 });
  return (
    <Part title="Your watchlist" to="/watchlist" more="Open">
      <Load q={q} rows={2} empty={(d) => (d.list.length ? null : <p className="text-sm text-muted">Nothing saved yet. Open a game and tap “Add to watchlist”.</p>)}>
        {(d) => {
          const rows = d.list.map((w) => { const s = d.stats.filter((x) => x.app_id === w.app_id && x.on_chart_now).sort((a, b) => a.current_rank! - b.current_rank!); return { w, best: s[0], moved: s.filter((x) => x.change_1d).sort((a, b) => Math.abs(b.change_1d!) - Math.abs(a.change_1d!))[0], n: s.length }; })
            .sort((a, b) => Math.abs(b.moved?.change_1d ?? 0) - Math.abs(a.moved?.change_1d ?? 0));
          return <ul>{rows.slice(0, 5).map(({ w, best, moved, n }) => { const s = moved ?? best; const c = s && chartById.get(s.chart_id); const name = d.names.get(w.app_id) ?? `App ${w.app_id}`; return (
            <GameLine key={w.app_id} id={w.app_id} name={name} meta={d.meta.get(w.app_id)} sub={s && c ? <>{chartShort(c)} · on {n} list{n === 1 ? "" : "s"}</> : "On none of the lists at our last reading"}
              right={s ? <span className="shrink-0 text-right text-sm font-bold tabular-nums">#{s.current_rank}{moved && <span className={`ml-1.5 text-xs ${moved.change_1d! > 0 ? "text-up" : "text-down"}`}>{moved.change_1d! > 0 ? "▲" : "▼"}{Math.abs(moved.change_1d!)}</span>}</span> : undefined}
              source={s ? <SourceButton compact target={{ kind: "rank", chartId: s.chart_id, appId: w.app_id, name, rank: s.current_rank }} /> : undefined} />); })}</ul>;
        }}
      </Load>
    </Part>
  );
}

function Ideas() {
  const run = useQuery("radar:run", () => radarApi.run(), { ttlMs: 10 * 60_000 });
  const q = useQuery("radar:all", () => radarApi.scope("all"), { ttlMs: 10 * 60_000 });
  return (
    <Part title="Ideas to investigate" to="/radar" more="Opportunity Radar" note="Leads, not proof. The percentage says how much of the evidence we look for exists.">
      <Load q={q} rows={3} empty={(d) => (d.length ? null : <p className="text-sm text-muted">Not calculated yet.</p>)}>
        {(d) => <ul className="divide-y divide-line">{d.filter((o) => o.position !== null && o.opp_type !== "genre").sort((a, b) => a.position! - b.position!).slice(0, 5).map((o) => (
          <li key={o.opp_key} className="flex items-center gap-2 py-2"><Link to={`/radar?opp=${encodeURIComponent(o.opp_key)}`} className="min-w-0 flex-1 hover:text-accent"><span className="block truncate text-sm font-semibold">{o.name}</span>
            <span className="block text-xs text-muted">{o.n_games} games · {Math.round(o.coverage)}% of the evidence · {o.confidence === "high" ? "high" : o.confidence === "medium" ? "medium" : "low"} confidence</span></Link>
            <SourceButton compact target={{ kind: "calc", topic: "opportunity", title: o.name, at: run.data?.published_at, version: run.data?.algorithm_version, facts: [["Games", String(o.n_games)], ["Evidence present", `${Math.round(o.coverage)}%`], ["Missing parts", o.missing?.length ? o.missing.join(", ") : "none"]], to: `/radar?opp=${encodeURIComponent(o.opp_key)}` }} /></li>))}</ul>}
      </Load>
    </Part>
  );
}

function Mixes() {
  const tax = useTaxonomy();
  const q = useQuery("home:mixes", async () => { const [a, b] = await Promise.all([mechApi.pairs("supported", "more_common", 40), mechApi.pairs("supported", "rarer", 6)]); return { a, b }; }, { ttlMs: 10 * 60_000 });
  return (
    <Part title="Unusual combinations" to="/mechanics?tab=combos" more="Mechanics" note="Compared with what chance alone would give. Counted with AI labels, so check a few games first.">
      <Load q={q} rows={3} empty={(d) => (d.a.length + d.b.length ? null : <p className="text-sm text-muted">No pair stands out from chance.</p>)}>
        {(d) => { const own = (k: string) => tax.dim(k) === "mechanic";     // a core loop is partly defined by its mechanics
          const list = [...d.b.slice(0, 2), ...d.a.filter((p) => own(p.a) && own(p.b)).slice(0, 4)].slice(0, 5);
          return <ul className="divide-y divide-line">{list.map((p) => (
            <li key={p.a + p.b} className="py-2"><Link className="block hover:text-accent" to={`/mechanics?tab=combos&traits=${p.a},${p.b}`}><span className="block text-sm font-semibold">{tax.label(p.a)} + {tax.label(p.b)}</span>
              <span className="block text-xs text-muted">{p.verdict === "rarer" ? "Rarer" : "More common"} than chance: {p.observed} game{p.observed === 1 ? "" : "s"}, {Math.round(p.expected)} expected</span></Link></li>))}</ul>; }}
      </Load>
    </Part>
  );
}

function Leaders() {
  const { chartById } = useRef_();
  const q = useQuery("home:leaders", async () => { const rows = (await api.leaders()).filter((l) => /:top_free$|:hot$|game_top_list$|:daily$/.test(l.chart_id)); return { rows, meta: await api.meta(rows.map((l) => l.app_id)) }; }, { ttlMs: 5 * 60_000 });
  const place = (id: string) => ["tr", "us", "gb", "de", "fr", "es", "it", "jp", "kr", "cn"].indexOf(id.split(":")[1]) + (id.startsWith("apple") ? 0 : 20);
  return (
    <Part title="Number one at our last reading" to="/rankings" more="All rankings" note="Top Free in every App Store country, and the main list of each Chinese store.">
      <Load q={q} rows={2}>{(d) => {
        // the same game often leads in several countries: one line per game
        const by = new Map<string, typeof d.rows>();
        for (const l of [...d.rows].sort((a, b) => place(a.chart_id) - place(b.chart_id))) { const n = displayName(l.name ?? "?", d.meta.get(l.app_id)?.en).main; by.set(n, [...(by.get(n) ?? []), l]); }
        return <ul className="grid gap-x-4 sm:grid-cols-2">{[...by].map(([n, ls]) => { const c = chartById.get(ls[0].chart_id)!; return (
          <GameLine key={ls[0].chart_id} id={ls[0].app_id} name={n} meta={d.meta.get(ls[0].app_id)} sub={CHINA_STORES.has(c.store_id) ? chartShort(c) : <><span className="sr-only">Top Free in {ls.map((l) => countryName(chartById.get(l.chart_id)!.country)).join(", ")}</span><span aria-hidden="true">Top Free in {ls.map((l) => flag(chartById.get(l.chart_id)!.country)).join(" ")}</span></>}
            source={<SourceButton compact target={{ kind: "rank", chartId: ls[0].chart_id, appId: ls[0].app_id, name: n, rank: 1 }} />} />); })}</ul>; }}</Load>
    </Part>
  );
}

function OnlyHere({ b, meta }: Ctx) {
  const s = b.data?.data.sections.find((x) => x.key === "turkiye")?.items.find((i) => i.apps.length > 1);
  return (
    <Part title="Only in Türkiye" to="/turkiye" more="Türkiye">
      {!b.data ? <NoBriefing b={b} /> : !s ? <p className="text-sm text-muted">Nothing to show for this day.</p> : <><p className="text-sm">{s.text}</p><ul className="mt-1">{s.apps.map((a) => <GameLine key={a} id={a} name={b.data!.data.names[a] ?? `App ${a}`} meta={meta.get(a)} sub={meta.get(a)?.developer ?? ""} source={<SourceButton compact target={{ kind: "rank", chartId: "apple_app_store:tr:top_free", appId: a, name: b.data!.data.names[a] }} />} />)}</ul></>}
    </Part>
  );
}

function Trends() {
  const q = useQuery("home:trend", async () => { const run = await trendApi.run(); return run ? { run, segs: await trendApi.scope(run.run_id, "all") } : null; }, { ttlMs: 10 * 60_000 });
  return (
    <Part title="Emerging genres and mechanics" to="/trend-radar" more="Trend Radar">
      <Load q={q} rows={2} empty={(d) => (d ? null : <p className="text-sm text-muted">Not calculated yet.</p>)}>
        {(d) => { const up = d!.segs.filter((s) => ["emerging", "accelerating", "growing", "resurging"].includes(s.stage)); const wait = d!.run.maturity.methods.filter((m) => m.state === "waiting" && m.earliest).sort((a, b) => a.earliest!.localeCompare(b.earliest!)); const days = Math.max(0, ...Object.values(d!.run.scopes).map((s) => s.complete_days));
          return up.length ? <ul className="divide-y divide-line">{up.slice(0, 5).map((s) => <li key={s.seg_key} className="py-2 text-sm"><Link to="/trend-radar" className="font-semibold hover:text-accent">{s.name}</Link> <Badge tone="ok">{s.stage}</Badge></li>)}</ul>
            : <><p className="text-sm">Nothing can be called emerging yet: we have {days} complete day{days === 1 ? "" : "s"} of lists.</p>{wait.length > 0 && <ul className="mt-2 space-y-1 text-sm text-muted">{wait.slice(0, 3).map((m) => <li key={m.key} className="flex justify-between gap-3"><span>{m.label}</span><span className="shrink-0 tabular-nums">from {date(m.earliest)}</span></li>)}</ul>}</>; }}
      </Load>
    </Part>
  );
}

function Next() {
  const q = useQuery("bayes:research", () => bayesApi.research("all"), { ttlMs: 10 * 60_000 });
  const tax = useTaxonomy();
  const name = (k: string) => k.split("|").slice(2).map((x) => tax.label(x)).join(" + ");
  return (
    <Part title="Research next" to="/radar?tab=research" more="Full list" note="Where another hour of looking may teach the most.">
      <Load q={q} rows={3} empty={(d) => (d.length ? null : <p className="text-sm text-muted">Not calculated yet.</p>)}>
        {(d) => <ul className="divide-y divide-line">{d.slice(0, 4).map((r) => <li key={r.opp_key} className="py-2"><Link to={`/radar?opp=${encodeURIComponent(r.opp_key)}`} className="text-sm font-semibold hover:text-accent">{name(r.opp_key)}</Link>{r.research.actions[0] && <p className="text-xs text-muted">{r.research.actions[0].title}</p>}</li>)}</ul>}
      </Load>
    </Part>
  );
}

function Health({ b }: Ctx) {
  const d = b.data?.data;
  if (!d) return <Part title="Collection health" to="/status" more="Status"><NoBriefing b={b} /></Part>;
  const s = d.stats, all = s.lists_fresh === s.lists_active;
  const rows: [string, ReactNode][] = [["Lists up to date", <>{all ? <Icon name="check" className="mr-1 inline h-4 w-4 text-up" /> : <Icon name="warning" className="mr-1 inline h-4 w-4 text-warn" />}{s.lists_fresh} of {s.lists_active}</>], ["Days of rankings", `${s.chart_days}`], ["Games with known traits", pct(s.classified_pct / 100)], ["Checked by a person", `${s.verified}`]];
  return (
    <Part title="Collection health" to="/status" more="Status" note={s.chart_days < 14 ? "Directions need at least 14 days of lists; until then we only show day-to-day changes." : undefined}>
      <dl className="divide-y divide-line text-sm">{rows.map(([k, v]) => <div key={k} className="flex justify-between gap-3 py-1.5"><dt className="text-muted">{k}</dt><dd className="font-semibold tabular-nums">{v}</dd></div>)}</dl>
    </Part>
  );
}

const PARTS: Record<string, (c: Ctx) => ReactNode> = { briefing: Short, numbers: Numbers, movers: Movers, watchlist: Watch, ideas: Ideas, mixes: Mixes, leaders: Leaders, regions: OnlyHere, trends: Trends, next: Next, health: Health };
