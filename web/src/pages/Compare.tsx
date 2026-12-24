import { useMemo, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useAtlas, type Atlas, type G } from "../lib/atlas";
import { byAge, byCountry, MAX, parseIds, setPicked, traitRows, usePicked } from "../lib/compare";
import { api, must, type Profile } from "../lib/data";
import { chartShort, countryName, date, flag, genreName, num, rating, storeName } from "../lib/format";
import { intelApi, type GameAttribute } from "../lib/intel";
import { useRef_ } from "../lib/hooks";
import { useQuery } from "../lib/query";
import { db } from "../lib/supabase";
import { useTaxonomy, type Tax } from "../lib/taxonomy";
import { FindGame } from "../components/Games";
import { Icon } from "../components/Icon";
import { RankChart } from "../components/LineChart";
import { SaveButton, useResearch } from "../components/Save";
import { SourceButton } from "../components/SourceInspector";
import { About } from "../components/viz/ChartCard";
import { Card, Empty, ErrorBox, GameIcon, Loading, Note, Page, Select } from "../components/ui";

const COUNTRIES = ["tr", "us", "gb", "de", "fr", "es", "it", "jp", "kr", "cn"];
const DAY = 86_400_000;

export default function Compare() {
  const [sp, setSp] = useSearchParams(), picked = usePicked(), atlas = useAtlas(), tax = useTaxonomy();
  const asked = parseIds(sp.get("g")), ids = asked.length ? asked : picked;
  const change = (n: number[]) => { setPicked(n); setSp(n.length ? { g: parseIds(n.join()).join() } : {}, { replace: true }); };
  return (
    <Page title="Game Comparison" subtitle={`Up to ${MAX} games side by side: what they share, and where each one stands.`}>
      {atlas.error && !atlas.data ? <ErrorBox error={atlas.error} retry={atlas.reload} /> : atlas.data === undefined || !tax.ready ? <Loading rows={6} retry={atlas.reload} /> : (
        <>
          {ids.length < MAX && atlas.data && <FindGame games={atlas.data.games} label={ids.length ? "Add another game" : "Which game first?"} onPick={(id) => change([...ids, id])} />}
          {ids.length ? <View key={ids.join()} ids={ids} a={atlas.data} tax={tax} change={change} /> : <Empty icon="compare" title="Pick two or more games">Use the search above, or “Compare” on a game page.</Empty>}
          <Groups />
        </>)}
    </Page>
  );
}

function Groups() {
  const q = useResearch(), list = (q.data?.items ?? []).filter((i) => i.kind === "comparison" && !i.archived);
  if (!list.length) return null;
  return <Card title="Saved comparisons" pad={false}><ul className="divide-y divide-line">{list.map((i) => <li key={i.item_id}><Link to={`/compare?g=${i.ref}`} className="flex min-h-11 items-center justify-between gap-3 px-4 py-2 text-sm hover:bg-sunken"><span className="min-w-0 truncate font-semibold">{i.title}</span><span className="shrink-0 text-xs text-muted">{date(i.created_at)}</span></Link></li>)}</ul></Card>;
}

function View({ ids, a, tax, change }: { ids: number[]; a: Atlas | null; tax: Tax; change: (n: number[]) => void }) {
  const { chartById } = useRef_();
  const q = useQuery(`compare:${ids.join()}`, async () => {
    const [cat, meta, profiles, stats, attrs, hist, sim] = await Promise.all([api.catalogFor(ids), api.meta(ids), api.profilesFor(ids), api.statsForApps(ids), intelApi.attributesFor(ids), Promise.all(ids.map((i) => api.history(i))),
      ids.length > 1 ? db().rpc("similarity_matrix", { payload: { apps: ids } }).then((r) => must(r) as { a: number; b: number; similarity: number }[]) : Promise.resolve([])]);
    return { cat: new Map(cat.map((c) => [c.app_id, c])), meta, profiles, stats, attrs, hist, sim };
  }, { ttlMs: 10 * 60_000 });
  const gs = ids.map((i) => a?.byId.get(i)), d = q.data;
  const name = (i: number) => a?.byId.get(i)?.name ?? d?.cat.get(i)?.canonical_name ?? `Game ${i}`;
  if (q.error && !d) return <ErrorBox error={q.error} retry={q.reload} />;
  if (!d) return <Loading rows={6} retry={q.reload} />;
  const names = ids.map(name), saveAs = names.map((n) => n.split(/[:\-–|]/)[0].trim().slice(0, 36)).join(" · ");
  const gone = ids.filter((i) => !d.cat.has(i) && !a?.byId.has(i));
  return (
    <>
      <div className="flex flex-wrap gap-2"><SaveButton kind="comparison" id={[...ids].sort((x, y) => x - y).join()} title={saveAs} label="Save this comparison" /><button type="button" className="btn" onClick={() => change([])}>Start again</button></div>
      {gone.length > 0 && <Note tone="warn">{gone.length === 1 ? "One game is" : `${gone.length} games are`} not in our data.</Note>}
      <Facts ids={ids} gs={gs} d={d} tax={tax} remove={(i) => change(ids.filter((x) => x !== i))} name={name} chart={(c) => { const x = chartById.get(c); return x ? chartShort(x) : c; }} />
      {ids.length > 1 ? <>
        <Traits ids={ids} gs={gs} tax={tax} name={name} />
        <Alike ids={ids} sim={d.sim} name={name} />
      </> : <Note>Add at least one more game to see what they share.</Note>}
      <Ranks ids={ids} hist={d.hist} name={name} label={(c) => { const x = chartById.get(c); return x ? chartShort(x) : c; }} releases={ids.map((i) => d.cat.get(i)?.release_date ?? a?.byId.get(i)?.released ?? null)} />
      {a && <Countries ids={ids} gs={gs} a={a} name={name} />}
      <Card><About title="About this comparison" explain={{
        shows: "The same facts for each game, taken from its stores.", interpret: "Look first at what is shared: it shows what players expect of this kind of game. Then at what only one has.",
        how: "Traits come from store tags, people's checks and AI suggestions, and each says which. Positions are our newest complete readings.", why: "Good ideas often sit between two games that look alike.",
        limits: "Ratings of different stores use different scales and crowds, so they are never put on one scale. Google Play has no ranking we can read: no position there means nothing.", sources: "Store pages and store lists we read ourselves.", next: "Save the group with a note on what you would do differently." }} /></Card>
    </>
  );
}
type D = { cat: Map<number, { store_id: string; release_date: string | null; normalized_genre: string | null; best_rank: number | null; ios_twin: number | null; play_twin: number | null; developer?: string | null }>; meta: Map<number, { icon?: string | null }>; profiles: Profile[]; stats: { app_id: number; chart_id: string; on_chart_now: boolean; current_rank: number | null; days_on_chart: number }[]; attrs: GameAttribute[]; hist: { chart_id: string; obs_date: string; rank: number }[][]; sim: { a: number; b: number; similarity: number }[] };

function Table({ label, head, children }: { label: string; head: ReactNode; children: ReactNode }) {
  return <div className="overflow-x-auto overscroll-x-contain" tabIndex={0} role="region" aria-label={`${label}. Scrolls sideways.`}><table className="w-full min-w-max text-sm"><thead><tr className="border-b border-line">{head}</tr></thead><tbody className="divide-y divide-line">{children}</tbody></table></div>;
}
const Th = ({ children }: { children?: ReactNode }) => <th scope="row" className="sticky left-0 z-10 w-28 min-w-28 max-w-36 bg-panel px-3 py-2 text-left align-top text-xs font-semibold text-muted sm:min-w-40">{children}</th>;
const none = <span className="text-muted">not known</span>;

function Facts({ ids, gs, d, tax, remove, name, chart }: { ids: number[]; gs: (G | undefined)[]; d: D; tax: Tax; remove: (i: number) => void; name: (i: number) => string; chart: (c: string) => string }) {
  // one country and one store for the rating row, so that the numbers can be compared at all
  const rate = (i: number) => { const p = d.profiles.filter((x) => x.app_id === i && x.rating !== null); return p.find((x) => x.country === "us") ?? p[0]; };
  const rows: [string, (i: number, k: number) => ReactNode][] = [
    ["Developer", (i, k) => gs[k]?.dev ?? d.cat.get(i)?.developer ?? none],
    ["Store page", (i) => storeName(d.cat.get(i)?.store_id ?? "")],
    ["Genre", (i, k) => { const g = d.cat.get(i)?.normalized_genre; return gs[k]?.genre ? tax.label(gs[k]!.genre!) : g ? genreName(g) : none; }],
    ["Released", (i, k) => { const r = d.cat.get(i)?.release_date ?? gs[k]?.released; if (!r) return none; const days = Math.floor((Date.now() - Date.parse(r)) / DAY); return <>{date(r)}<span className="block text-xs text-muted">{days < 0 ? `in ${-days} day${days === -1 ? "" : "s"}` : days < 90 ? days === 0 ? "today" : `${days} day${days === 1 ? "" : "s"} ago` : days < 730 ? `${Math.round(days / 30.4)} months ago` : `${Math.floor(days / 365.25)} years ago`}</span></>; }],
    ["Best position", (i, k) => { const b = d.cat.get(i)?.best_rank ?? gs[k]?.best; return b ? <b className="tabular-nums">#{b}</b> : <span className="text-muted">none seen</span>; }],
    ["Highest at our last reading", (i) => { const s = d.stats.filter((x) => x.app_id === i && x.on_chart_now && x.current_rank).sort((x, y) => x.current_rank! - y.current_rank!)[0]; return s ? <><span className="-my-2 flex items-center"><b className="tabular-nums">#{s.current_rank}</b><SourceButton compact target={{ kind: "rank", chartId: s.chart_id, appId: i, name: name(i), rank: s.current_rank }} /></span><span className="block text-xs text-muted">{chart(s.chart_id)}</span></> : <span className="text-muted">on no list</span>; }],
    ["Rating", (i) => { const p = rate(i); return p ? <>★ {rating(p.rating, p.rating_scale_max)}<span className="block text-xs text-muted">{num(p.rating_count)} rating{p.rating_count === 1 ? "" : "s"}, {storeName(p.store_id)} {countryName(p.country)}</span></> : none; }],
    ["Stayed on lists", (i) => { const s = d.stats.filter((x) => x.app_id === i).sort((x, y) => y.days_on_chart - x.days_on_chart)[0]; return s ? <>{s.days_on_chart} day{s.days_on_chart === 1 ? "" : "s"}<span className="block text-xs text-muted">longest, {chart(s.chart_id)}. Counted from our first reading</span></> : <span className="text-muted">none seen</span>; }],
    ["Seen in", (i) => { const c = [...new Set(d.stats.filter((x) => x.app_id === i && x.on_chart_now).map((x) => x.chart_id.split(":")[1]))]; return c.length ? <>{c.length} {c.length === 1 ? "country" : "countries"}<span className="block text-xs text-muted">{c.map((x) => x.toUpperCase()).join(", ")}</span></> : <span className="text-muted">no list now</span>; }],
    ["Earns money by", (i) => { const m = d.attrs.filter((x) => x.app_id === i && x.dimension === "monetization" && x.verification_status !== "unreviewed"), t = [...new Set(m.map((x) => x.label))]; return t.length ? t.join(", ") : none; }],
    ["How sure the traits are", (_, k) => { const n = gs[k]?.all.size ?? 0, s = gs[k]?.sure.size ?? 0; return n ? <>{s} of {n}<span className="block text-xs text-muted">stated or checked, the rest by AI</span></> : <span className="text-muted">no trait known</span>; }],
    ...(["subgenre", "core_loop", "setting"] as const).map((dim): [string, (i: number, k: number) => ReactNode] => [{ subgenre: "Subgenre", core_loop: "Core loop", setting: "Theme" }[dim], (_, k) => { const t = [...(gs[k]?.all ?? [])].filter((x) => tax.dim(x) === dim); return t.length ? t.map(tax.label).join(", ") : none; }]),
  ];
  const stores = new Set(ids.map((i) => rate(i)?.store_id).filter(Boolean));
  return (
    <Card title="Facts" pad={false}>
      <Table label="Facts" head={<><Th />{ids.map((i) => <th key={i} scope="col" className="w-40 min-w-36 max-w-48 px-3 py-3 text-left align-top"><div className="flex items-start justify-between"><GameIcon src={d.meta.get(i)?.icon} name={name(i)} size={44} /><button type="button" className="icon-btn -mr-2 -mt-1" aria-label={`Remove ${name(i)}`} onClick={() => remove(i)}><Icon name="close" className="h-4 w-4" /></button></div><Link to={`/game/${i}`} className="mt-1 line-clamp-2 font-semibold hover:text-accent">{name(i)}</Link></th>)}</>}>
        {rows.map(([l, f]) => <tr key={l}><Th>{l}</Th>{ids.map((i, k) => <td key={i} className="max-w-48 px-3 py-2 align-top">{f(i, k)}</td>)}</tr>)}
      </Table>
      {stores.size > 1 && <p className="border-t border-line px-4 py-2 text-xs text-muted">These ratings come from different stores. Do not compare them with each other.</p>}
    </Card>
  );
}

const SIGN = { sure: { t: "✓", l: "stated by the store or checked", c: "text-ver font-bold" }, ai: { t: "AI", l: "suggested by AI", c: "text-ai text-xs font-semibold" }, "no-sign": { t: "·", l: "no sign of it", c: "text-muted" }, unknown: { t: "?", l: "nothing known about this game's traits", c: "text-muted" } };
function Traits({ ids, gs, tax, name }: { ids: number[]; gs: (G | undefined)[]; tax: Tax; name: (i: number) => string }) {
  const rows = useMemo(() => traitRows(gs, (t) => tax.dim(t) !== "genre"), [gs, tax]), [all, setAll] = useState(false);
  const shared = rows.filter((r) => r.n > 1), own = rows.filter((r) => r.n === 1), vis = all ? rows : [...shared, ...own.slice(0, Math.max(4, 12 - shared.length))];
  return (
    <Card title="Mechanics and other traits" pad={false}>
      <p className="px-4 pt-3 text-sm">{rows.length ? <><b>{shared.length} shared</b>{shared.length > 0 && <>: {shared.slice(0, 5).map((r) => tax.label(r.trait)).join(", ")}</>}. {own.length} found in only one game.</> : "Nothing is known about the traits of these games yet."}</p>
      {rows.length > 0 && <><Table label="Traits" head={<><Th />{ids.map((i) => <th key={i} scope="col" className="w-24 max-w-28 px-2 py-2 text-center text-xs"><span className="line-clamp-2">{name(i)}</span></th>)}</>}>
        {vis.map((r) => <tr key={r.trait} className={r.n > 1 ? "bg-accent/5" : ""}><Th><span className="text-fg">{tax.label(r.trait)}</span></Th>{r.who.map((w, k) => <td key={ids[k]} className="px-2 py-2 text-center"><span className={SIGN[w].c} title={SIGN[w].l} aria-label={SIGN[w].l} role="img">{SIGN[w].t}</span></td>)}</tr>)}</Table>
        {vis.length < rows.length && <button type="button" className="min-h-11 w-full border-t border-line text-sm font-semibold text-accent" onClick={() => setAll(true)}>Show all {rows.length}</button>}
        <p className="border-t border-line px-4 py-2 text-xs text-muted">✓ stated by the store or checked · AI suggested from the description · “·” no sign of it, which does not prove that it is missing · ? nothing known</p></>}
    </Card>
  );
}

export function Alike({ ids, sim, name }: { ids: number[]; sim: { a: number; b: number; similarity: number }[]; name: (i: number) => string }) {
  const m = new Map(sim.flatMap((s) => [[`${s.a}|${s.b}`, Number(s.similarity)], [`${s.b}|${s.a}`, Number(s.similarity)]]));
  const best = [...sim].sort((x, y) => y.similarity - x.similarity)[0];
  return (
    <Card title="How alike the descriptions are" action={<SourceButton compact target={{ kind: "calc", topic: "similarity", title: "Similarity of the descriptions" }} />} pad={false}>
      <p className="px-4 pt-3 text-sm">{best ? <>Most alike: <b>{name(best.a)}</b> and <b>{name(best.b)}</b> ({Number(best.similarity).toFixed(2)}).</> : "None of these games has a description we can compare."}</p>
      {best && <Table label="Similarity" head={<><Th />{ids.map((i) => <th key={i} scope="col" className="w-24 max-w-28 px-2 py-2 text-center text-xs"><span className="line-clamp-2">{name(i)}</span></th>)}</>}>
        {ids.map((r) => <tr key={r}><Th><span className="line-clamp-2 text-fg">{name(r)}</span></Th>{ids.map((c) => { const v = m.get(`${r}|${c}`), st = v === undefined ? 0 : Math.min(7, Math.max(1, Math.ceil(v * 7))); return <td key={c} className="p-0.5">{r === c ? <span className="block h-9 rounded bg-sunken" /> : v === undefined ? <span className="hatch grid h-9 place-items-center rounded text-xs text-muted" title="No description to compare">no text</span> : <span className={`heat${st} grid h-9 place-items-center rounded tabular-nums`} style={{ background: `var(--q${st})` }}>{v.toFixed(2)}</span>}</td>; })}</tr>)}</Table>}
      <p className="border-t border-line px-4 py-2 text-xs text-muted">1 = the same text, around 0.3 = different games. Not a percentage, and it compares descriptions, not gameplay.</p>
    </Card>
  );
}

function Ranks({ ids, hist, name, label, releases }: { ids: number[]; hist: D["hist"]; name: (i: number) => string; label: (c: string) => string; releases: (string | null)[] }) {
  const on = useMemo(() => { const n = new Map<string, Set<number>>(); hist.forEach((h, k) => h.forEach((r) => n.set(r.chart_id, (n.get(r.chart_id) ?? new Set()).add(k)))); return [...n].sort((x, y) => y[1].size - x[1].size || label(x[0]).localeCompare(label(y[0]))); }, [hist]);
  const [pick, setPick] = useState(""), c = on.some(([k]) => k === pick) ? pick : on[0]?.[0];
  if (!c) return <Card title="Positions over time"><p className="text-sm text-muted">None of these games was on a ranking we read.</p></Card>;
  const rows = ids.map((i, k) => ({ i, k, points: hist[k].filter((h) => h.chart_id === c).map((h) => ({ x: h.obs_date, y: h.rank })) })), age = byAge(rows.map((r) => ({ release: releases[r.k], points: r.points })));
  return (
    <Card title="Positions over time">
      <Select label="List" value={c} onChange={setPick}>{on.map(([k, s]) => <option key={k} value={k}>{label(k)} ({s.size} of {ids.length})</option>)}</Select>
      <div className="mt-3"><RankChart series={rows.filter((r) => r.points.length).map((r) => ({ key: String(r.i), label: name(r.i), points: r.points }))} /></div>
      {rows.some((r) => !r.points.length) && <p className="mt-2 text-sm text-muted">Not seen on this list: {rows.filter((r) => !r.points.length).map((r) => name(r.i)).join(", ")}.</p>}
      <h3 className="mt-4 text-sm font-semibold">At the same age</h3>
      {age.ages.length ? <ul className="mt-1 space-y-1 text-sm">{age.ages.slice(-6).map((x) => <li key={x}><b>{x} days after release:</b> {age.series.map((s, k) => { const p = s?.find((y) => y.age === x); return p ? `${name(ids[k])} #${p.rank}` : null; }).filter(Boolean).join(", ")}</li>)}</ul>
        : <p className="mt-1 text-sm text-muted">Not possible yet: we have not seen two of these games on this list at the same number of days after release. It becomes possible as our history grows.</p>}
    </Card>
  );
}

function Countries({ ids, gs, a, name }: { ids: number[]; gs: (G | undefined)[]; a: Atlas; name: (i: number) => string }) {
  const [type, setType] = useState("top_free"), m = byCountry(a, gs, COUNTRIES, type);
  return (
    <Card title="Place in each country" action={<Select label="List" value={type} onChange={setType}><option value="top_free">Top Free</option><option value="top_grossing">Top Grossing</option></Select>} pad={false}>
      <Table label="Place in each country" head={<><Th />{COUNTRIES.map((c) => <th key={c} scope="col" className="px-1 py-2 text-center text-xs" title={countryName(c)}>{flag(c)} {c.toUpperCase()}</th>)}</>}>
        {ids.map((i, k) => <tr key={i}><Th><span className="line-clamp-2 text-fg">{name(i)}</span></Th>{m[k].map((r, j) => { const st = r ? Math.max(1, 7 - Math.floor(((r - 1) / 100) * 7)) : 0; return <td key={COUNTRIES[j]} className="p-0.5"><span title={`${countryName(COUNTRIES[j])}: ${r === null ? "not read" : r ? `#${r}` : "not on the list"}`} className={`grid h-9 min-w-11 place-items-center rounded tabular-nums ${r === null ? "hatch" : r ? `heat${st} font-semibold` : "bg-sunken text-muted"}`} style={r ? { background: `var(--q${st})` } : undefined}>{r === null ? "" : r || "–"}</span></td>; })}</tr>)}</Table>
      <p className="border-t border-line px-4 py-2 text-xs text-muted">App Store, newest complete lists. “–” = not among the places we read; the game may still be sold there. A game that we know only from another store cannot have a place here.</p>
    </Card>
  );
}
