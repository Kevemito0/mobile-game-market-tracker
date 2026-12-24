import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { cell, hhi, index, known, madeBy, NO_SCORES, shareRange, useAtlas, type Atlas, type Cell, type G, type Measure, type Scores, type Trust } from "../lib/atlas";
import { must } from "../lib/data";
import { countryName, date, flag, num } from "../lib/format";
import { splitMarket } from "../lib/mechanics";
import { useQuery } from "../lib/query";
import { norm } from "../lib/search";
import { db } from "../lib/supabase";
import { useTaxonomy, type Tax } from "../lib/taxonomy";
import { GameList } from "../components/Games";
import { Word } from "../components/Glossary";
import { Sheet } from "../components/Sheet";
import { SourceButton } from "../components/SourceInspector";
import { About } from "../components/viz/ChartCard";
import { Badge, Card, Empty, ErrorBox, Filters, Loading, Note, Page, Select } from "../components/ui";

const TABLES = [["genre-mechanic", "Genre and mechanic", "genre", "mechanic"], ["mechanic-mechanic", "Mechanic and mechanic", "mechanic", "mechanic"], ["theme-mechanic", "Theme and mechanic", "setting", "mechanic"], ["genre-country", "Genre and country", "genre", "country"], ["mechanic-country", "Mechanic and country", "mechanic", "country"], ["loop-genre", "Core loop and genre", "core_loop", "genre"]] as const;
const MEASURES: { key: Measure; label: string; what: string; show: (v: number) => string; read: string }[] = [
  { key: "games", label: "Number of games", what: "Games we know that have both.", show: (v) => String(v), read: "Stronger blue = more games. Many games can mean demand, and also a crowd." },
  { key: "lift", label: "Compared with chance", what: "Games with both, divided by what chance alone would give.", show: (v) => `${v >= 10 ? Math.round(v) : v.toFixed(1)}×`, read: "Blue = together more often than chance, orange = less often." },
  { key: "demand", label: "Demand signs", what: "Position, reach and ratings of its games compared with other groups, 0 to 1. Not downloads.", show: (v) => v.toFixed(2), read: "Stronger blue = its games do better on the lists we read." },
  { key: "competition", label: "Competition", what: "How crowded the group is compared with others, 0 to 1.", show: (v) => v.toFixed(2), read: "Stronger blue = more crowded." },
  { key: "opportunity", label: "Opportunity points", what: "Points found so far in the Opportunity Radar, before missing parts.", show: (v) => String(Math.round(v)), read: "Stronger blue = more points. Not a chance of success." },
  { key: "coverage", label: "Evidence found", what: "Share of the evidence we look for that exists.", show: (v) => `${Math.round(v)}%`, read: "Stronger blue = we know more, good or bad." },
  { key: "estimate", label: "Reaches a top 25 (adjusted)", what: "Share of its listed games that reach a top 25, corrected for small samples.", show: (v) => `${Math.round(v * 100)}%`, read: "Stronger blue = a larger share. Open a cell for the likely range." },
  { key: "concentration", label: "Held by few developers", what: "HHI of its games: 1 = one developer has all of them.", show: (v) => v.toFixed(2), read: "Stronger blue = fewer developers hold it." },
  { key: "recent", label: "New games", what: "Share of its games released in the last 90 days.", show: (v) => `${Math.round(v * 100)}%`, read: "Stronger blue = more of it is new." },
  { key: "momentum", label: "Momentum", what: "Whether it gains places on the lists.", show: (v) => String(v), read: "Needs 14 complete days of lists." },
];
interface Seg { scope: string; items: string[]; demand_index: number | null; competition_index: number | null }
interface Idea { opp_key: string; scope: string; items: string[]; contribution: number | null; coverage: number; name: string }
interface Est { mean: number; lo90: number; hi90: number; own: number; games: number }
const id = (scope: string, items: string[]) => `${scope}#${[...items].sort().join("|")}`;
async function pages<T>(q: (from: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> { const out: T[] = []; for (let i = 0; ; i += 1000) { const r = must((await q(i)) as never) as T[]; out.push(...r); if (r.length < 1000) return out; } }

export default function Heatmap() {
  const q = useAtlas(), tax = useTaxonomy();
  return (
    <Page title="Heatmap" subtitle="Two kinds of traits against each other. Tap a cell to see the games and the evidence behind it.">
      {q.error && !q.data ? <ErrorBox error={q.error} retry={q.reload} /> : q.data === undefined || !tax.ready ? <Loading rows={6} retry={q.reload} />
        : !q.data ? <Empty icon="heatmap" title="The heatmap is not ready yet">It is prepared by the daily analysis.</Empty> : <View a={q.data} tax={tax} />}
    </Page>
  );
}

const isMarket = (k: string) => k.includes(":");
const colName = (k: string, tax: Tax) => { if (!isMarket(k)) return tax.label(k); const [s, c] = splitMarket(k); return s === "apple_app_store" ? `${flag(c)} ${c.toUpperCase()}` : { taptap_cn: "TapTap", xiaomi_cn: "Xiaomi", "9game_cn": "9Game" }[s] ?? s; };
const fullName = (k: string, tax: Tax) => { if (!isMarket(k)) return tax.label(k); const [s, c] = splitMarket(k); return s === "apple_app_store" ? `${countryName(c)}, App Store lists` : `${colName(k, tax)} lists`; };

function View({ a, tax }: { a: Atlas; tax: Tax }) {
  const [sp, setSp] = useSearchParams();
  const set = (o: Record<string, string>) => setSp((p) => { const n = new URLSearchParams(p); for (const [k, v] of Object.entries(o)) if (v) n.set(k, v); else n.delete(k); return n; }, { replace: true });
  const t = TABLES.find((x) => x[0] === sp.get("table")) ?? TABLES[0], m = MEASURES.find((x) => x.key === sp.get("show")) ?? MEASURES[0], trust: Trust = sp.get("trust") === "sure" ? "sure" : "all";
  const sort = sp.get("sort") ?? "size", find = sp.get("q") ?? "", [cols, setCols] = useState(16), [rows, setRows] = useState(18);
  const pop = useMemo(() => known(a.games), [a]), today = a.at.slice(0, 10);
  const country = t[3] === "country";
  const segs = useQuery("heat-segs", () => pages<Seg>((i) => db().from("gap_segments_latest").select("scope,items,demand_index,competition_index").eq("mode", "supported").in("seg_type", ["pair", "genre_trait", "trait", "genre"]).or("scope.eq.all,scope.like.market:*").order("scope").order("items").range(i, i + 999)), { enabled: m.key === "demand" || m.key === "competition", ttlMs: 30 * 60_000 });
  const ideas = useQuery("heat-ideas", async () => { const [o, b] = await Promise.all([
    pages<Idea>((i) => db().from("opportunities_latest").select("opp_key,scope,items,contribution,coverage,name").order("opp_key").range(i, i + 999)),
    pages<{ opp_key: string; top: Est | null }>((i) => db().from("opportunity_bayes_latest").select("opp_key,top:estimates->top").order("opp_key").range(i, i + 999))]);
    const e = new Map(b.map((x) => [x.opp_key, x.top])); return new Map(o.map((x) => [id(x.scope, x.items), { ...x, est: e.get(x.opp_key) ?? null }])); }, { ttlMs: 30 * 60_000, enabled: ["opportunity", "coverage", "estimate"].includes(m.key) || !!sp.get("cell") });
  const waits = (m.key === "demand" || m.key === "competition") ? segs : ["opportunity", "coverage", "estimate"].includes(m.key) ? ideas : null;
  const at = (r: string, c: string) => (isMarket(c) ? id(`market:${c}`, [r]) : id("all", [r, c]));
  const scores = useMemo((): Scores => { const s = new Map((segs.data ?? []).map((x) => [id(x.scope, x.items), x])); return segs.data || ideas.data ? { segment: (r, c) => { const x = s.get(at(r, c)); return x ? { demand: x.demand_index, competition: x.competition_index } : null; }, idea: (r, c) => { const x = ideas.data?.get(at(r, c)); return x ? { contribution: x.contribution, coverage: x.coverage, estimate: x.est?.mean ?? null } : null; } } : NO_SCORES; }, [segs.data, ideas.data]);
  const grid = useMemo(() => {
    const ix = index(pop, trust);
    if (country) for (const g of pop) for (const k of g.markets) ix.set(k, [...(ix.get(k) ?? []), g]);
    const keys = (dim: string) => (dim === "country" ? [...new Set(pop.flatMap((g) => g.markets))].filter((k) => !k.startsWith("google_play")) : [...ix.keys()].filter((k) => !isMarket(k) && tax.dim(k) === dim)).sort((x, y) => (ix.get(y)?.length ?? 0) - (ix.get(x)?.length ?? 0) || (x < y ? -1 : 1));
    return { ix, r: keys(t[2]), c: keys(t[3]) };
  }, [pop, trust, t, tax, country]);
  const w = norm(find), hit = (k: string) => norm(fullName(k, tax)).includes(w);
  const pickC = w && t[2] !== t[3] && !grid.r.some(hit) ? grid.c.filter(hit) : grid.c, C = pickC.slice(0, country ? 20 : cols), rowKeys = w && grid.r.some(hit) ? grid.r.filter(hit) : grid.r;
  const make = (r: string, c: string): Cell | null => { if (r === c) return null; const b = new Set(grid.ix.get(c)); const games = (grid.ix.get(r) ?? []).filter((g) => b.has(g)); return cell({ row: r, col: c, games, nRow: grid.ix.get(r)?.length ?? 0, nCol: b.size, total: pop.length }, m.key, scores, today); };
  const all = useMemo(() => { const x = rowKeys.map((r) => ({ r, cells: C.map((c) => make(r, c)) })); if (sort === "name") x.sort((p, q) => tax.label(p.r).localeCompare(tax.label(q.r))); else if (sort !== "size") { const i = C.indexOf(sort); const v = (p: (typeof x)[number]) => (i >= 0 ? p.cells[i]?.value : Math.max(...p.cells.map((c) => c?.value ?? -1))) ?? -1; x.sort((p, q) => v(q) - v(p)); } return x; }, [rowKeys.join(), C.join(), sort, m, scores, grid]);
  const R = all.slice(0, rows), max = Math.max(1e-9, ...R.flatMap((r) => r.cells.map((c) => c?.value ?? 0)));
  const open = sp.get("cell")?.split("~"), cur = open?.length === 2 && grid.ix.has(open[0]) && grid.ix.has(open[1]) ? make(open[0], open[1]) : null;
  const seen = R.flatMap((r) => r.cells).filter((c): c is Cell => !!c), n = (s: Cell["state"]) => seen.filter((c) => c.state === s).length;
  return (
    <>
      <Filters className="lg:grid-cols-5" active={["table", "show", "sort", "trust", "q"].filter((k) => sp.get(k)).length}>
        <Select label="Compare" value={t[0]} onChange={(v) => set({ table: v === TABLES[0][0] ? "" : v, cell: "", sort: "", q: "" })}>{TABLES.map((x) => <option key={x[0]} value={x[0]}>{x[1]}</option>)}</Select>
        <Select label="Show" value={m.key} onChange={(v) => set({ show: v === "games" ? "" : v })}>{MEASURES.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}</Select>
        <Select label="Order of rows" value={sort} onChange={(v) => set({ sort: v === "size" ? "" : v })}><option value="size">Most games first</option><option value="value">Highest value first</option><option value="name">By name</option>{C.map((c) => <option key={c} value={c}>Highest in {fullName(c, tax)}</option>)}</Select>
        <Select label="Traits to trust" value={trust} onChange={(v) => set({ trust: v === "sure" ? v : "" })}><option value="all">Also AI suggestions</option><option value="sure">Store or checked only</option></Select>
        <label className="col-span-2 flex flex-col gap-1 text-xs font-semibold text-muted lg:col-span-1">Find a row or column<input type="search" className="field" value={find} onChange={(e) => set({ q: e.target.value })} placeholder="Name" /></label>
      </Filters>
      <p className="text-sm text-muted"><b className="text-fg">{m.what}</b> {m.read} {m.key === "concentration" && <Word k="hhi" />}{m.key === "lift" && <Word k="lift" />}{m.key === "estimate" && <Word k="bayesian" />}</p>
      {trust === "sure" && ["demand", "competition", "opportunity", "coverage", "estimate"].includes(m.key) && <Note>These scores are calculated once a day with well-supported AI suggestions included. The filter only changes which games are counted in a cell.</Note>}
      {m.key === "momentum" ? <Empty icon="clock" title="Momentum cannot be measured yet">It needs at least 14 complete days of rankings. We show nothing instead of a guess. <Link className="link" to="/trend-radar">See when each result starts</Link></Empty>
        : waits?.error && !waits.data ? <ErrorBox error={waits.error} retry={waits.reload} /> : waits && !waits.data ? <Loading rows={6} /> : !R.length || !C.length ? <Empty icon="heatmap" title="Nothing matches">Try another word.</Empty> : (
        <Card pad={false}>
          <div className="max-h-[78vh] overflow-auto overscroll-x-contain" tabIndex={0} role="region" aria-label={`${t[1]}: ${m.label}. Scrolls sideways.`}>
            <table className="border-separate border-spacing-[2px] text-xs">
              <thead><tr><th className="sticky left-0 top-0 z-20 bg-panel" />{C.map((c) => <th key={c} scope="col" className="sticky top-0 z-10 bg-panel px-1 pb-1.5 align-bottom font-semibold"><button type="button" title={`Sort by ${fullName(c, tax)}`} onClick={() => set({ sort: c })} className={`mx-auto block max-h-28 min-h-6 min-w-6 ${country || colName(c, tax).length < 7 ? "" : "[writing-mode:vertical-rl] rotate-180"} overflow-hidden text-ellipsis whitespace-nowrap ${sort === c ? "text-accent" : ""}`}>{colName(c, tax)}</button></th>)}</tr></thead>
              <tbody>{R.map(({ r, cells }) => <tr key={r}><th scope="row" className="sticky left-0 z-10 max-w-32 bg-panel pl-2 pr-2 text-left font-semibold sm:max-w-52"><span className="line-clamp-2">{tax.label(r)}</span></th>
                {cells.map((c, i) => <td key={C[i]} className="p-0">{c ? <Box c={c} max={max} m={m} tax={tax} on={() => set({ cell: `${c.row}~${c.col}` })} made={!!madeBy(a, c.row, c.col)} /> : <span className="block h-9 min-w-10 rounded bg-sunken/40" />}</td>)}</tr>)}</tbody>
            </table>
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-line px-3 py-2 text-xs text-muted">
            <span className="flex items-center gap-1.5"><i className="inline-block h-3.5 w-5 rounded" style={{ background: "var(--q3)" }} />measured ({n("value")})</span>
            <span className="flex items-center gap-1.5"><i className="grid h-3.5 w-5 place-items-center rounded border-2 border-fg/60 text-[9px] font-bold not-italic text-fg">0</i>none seen, about 3 or more expected ({n("zero")})</span>
            <span className="flex items-center gap-1.5"><i className="grid h-3.5 w-5 place-items-center rounded bg-sunken not-italic">·</i>too few games to say ({n("few")})</span>
            {n("missing") > 0 && <span className="flex items-center gap-1.5"><i className="hatch inline-block h-3.5 w-5 rounded border border-line" />not measured ({n("missing")})</span>}
            <span>* belongs together by definition</span>
          </div>
          {(all.length > rows || (!country && pickC.length > cols)) && <div className="flex gap-2 border-t border-line p-2">{all.length > rows && <button type="button" className="btn flex-1" onClick={() => setRows(rows + 20)}>More rows ({all.length - rows})</button>}{!country && pickC.length > cols && <button type="button" className="btn flex-1" onClick={() => setCols(cols + 16)}>More columns ({pickC.length - cols})</button>}</div>}
        </Card>)}
      <Note>An empty or pale cell is not an opportunity. It can mean that nobody wants it, that nobody makes it, or that we do not know.</Note>
      <Card><div className="flex items-center gap-2 text-sm"><span className="text-muted">{num(pop.length)} of {num(a.games.length)} games have known traits; only those are counted. Data of {date(a.at)}.</span><SourceButton target={{ kind: "calc", topic: "heatmap", title: `${t[1]}: ${m.label}`, at: a.at }} /></div>
        <About title="About this heatmap" explain={{
          shows: `${t[1]}: every cell is the group of games that has both.${country ? " A country column holds the games we saw on any list there; Chinese Android stores have their own columns." : ""}`, interpret: m.read,
          how: `${m.what} Each game counts once, even when it is in several stores. “None seen” is only said when chance alone would give at least three such games.`,
          why: "It shows at once where games crowd, and which combinations deserve a closer look.",
          limits: "Games whose traits we do not know are left out, not counted as “no”. Many traits are AI suggestions. We mostly know games that reached a list, so failed ones are missing.",
          sources: "Store tags, people's checks, AI suggestions from descriptions, and the lists we read.", next: <>Open a cell, play two or three of its games, then read the reasons against it in the <Link className="link" to="/radar">Opportunity Radar</Link>.</> }} /></Card>
      {cur && <Sheet label="Details of the cell" title={`${fullName(cur.row, tax)} + ${fullName(cur.col, tax)}`} onClose={() => set({ cell: "" })}><Detail c={cur} a={a} tax={tax} m={m} idea={ideas.data?.get(at(cur.row, cur.col)) ?? null} busy={!ideas.data && !ideas.error} total={pop.length} /></Sheet>}
    </>
  );
}

function Box({ c, max, m, tax, on, made }: { c: Cell; max: number; m: (typeof MEASURES)[number]; tax: Tax; on: () => void; made: boolean }) {
  const say = `${fullName(c.row, tax)} and ${fullName(c.col, tax)}: ${c.state === "value" ? m.show(c.value!) : c.state === "zero" ? "none seen" : c.state === "few" ? "too few games to say" : "not measured"}`;
  const base = "relative block h-9 w-full min-w-10 rounded px-1 text-center tabular-nums outline-none hover:ring-2 hover:ring-accent focus-visible:ring-2 focus-visible:ring-accent";
  if (c.state !== "value") return <button type="button" aria-label={say} title={say} onClick={on} className={`${base} ${c.state === "zero" ? "border-2 border-fg/60 font-bold" : c.state === "few" ? "bg-sunken text-muted" : "hatch border border-line"}`}>{c.state === "zero" ? 0 : c.state === "few" ? "·" : ""}</button>;
  const v = c.value!; let step: number, bg: string;
  if (m.key === "lift") { step = Math.min(7, Math.max(1, Math.ceil(Math.abs(Math.log2(Math.max(v, 1 / 16))) * 2.2))); bg = Math.abs(v - 1) < 0.1 ? "var(--sunken)" : v > 1 ? `var(--q${step})` : `color-mix(in oklab, var(--s2) ${step * 9}%, var(--panel))`; if (v <= 1.1) step = 1; }
  else { step = Math.min(7, Math.max(1, Math.ceil((v / max) * 7))); bg = `var(--q${step})`; }
  return <button type="button" aria-label={say} title={say} onClick={on} className={`${base} heat${step} font-semibold`} style={{ background: bg }}>{m.show(v)}{made ? "*" : ""}</button>;
}

const pc = (v: number) => `${Math.round(v * 100)}%`;
function Detail({ c, a, tax, m, idea, busy, total }: { c: Cell; a: Atlas; tax: Tax; m: (typeof MEASURES)[number]; idea: (Idea & { est: Est | null }) | null; busy: boolean; total: number }) {
  const g = [...c.games].sort((x, y) => (x.best ?? 9999) - (y.best ?? 9999)), n = g.length, made = madeBy(a, c.row, c.col), h = hhi(g), market = isMarket(c.col);
  const sure = g.filter((x) => x.sure.has(c.row) && (market || x.sure.has(c.col))).length, onList = g.filter((x) => x.best !== null).length;
  // games of the row whose other traits are unknown: they might belong here
  const genre = [c.row, c.col].find((k) => k.startsWith("genre_")), gaps = genre ? a.games.filter((x) => x.genre === genre && !x.known).length : 0, inGenre = genre ? a.games.filter((x) => x.genre === genre).length : 0;
  const [lo, hi] = shareRange(n, c.nRow);
  const near = useMemo(() => { const ids = new Set(g.map((x) => x.id)); const want = new Set<string>(); const cnt = new Map<string, number>(); for (const x of g) for (const t of x.all) if (t !== c.row && t !== c.col) cnt.set(t, (cnt.get(t) ?? 0) + 1); [...cnt].sort((p, q) => q[1] - p[1]).slice(0, 5).forEach(([t]) => want.add(t));
    return n ? a.games.filter((x) => !ids.has(x.id) && (x.all.has(c.row) || x.all.has(c.col))).map((x) => ({ x, s: [...x.all].filter((t) => want.has(t)).length })).filter((x) => x.s > 1).sort((p, q) => q.s - p.s || (p.x.best ?? 9999) - (q.x.best ?? 9999)).slice(0, 12).map((x) => x.x) : []; }, [c.row, c.col, n]);
  return (
    <div className="space-y-5 p-4 text-sm">
      <div className="rounded-xl bg-sunken p-3">
        <p className="text-base font-semibold">{c.state === "value" ? `${m.label}: ${m.show(c.value!)}` : c.state === "zero" ? "None seen" : c.state === "few" ? "Too few games to say" : "Not measured"}</p>
        {c.why && <p className="mt-1">{c.why}</p>}
        <p className="mt-1 text-muted">{n} game{n === 1 ? "" : "s"} have both. Chance alone would give about {c.expected < 10 ? c.expected.toFixed(1) : Math.round(c.expected)} ({c.nRow} and {c.nCol} of {num(total)} games).</p>
        {made && <p className="mt-2"><Badge tone="warn">By definition</Badge> {made}.</p>}
      </div>
      {n > 0 && <section><h3 className="mb-1 font-semibold">Evidence</h3><ul className="space-y-1">
        <li><Badge tone={sure ? "ver" : "ai"}>{sure} of {n}</Badge> stated by the store or checked by a person; the rest are AI suggestions.</li>
        <li>{n >= 5 ? <>{pc(n / c.nRow)} of {fullName(c.row, tax)} games are here. With this many games the true share is probably between {pc(lo)} and {pc(hi)}.</> : "Fewer than 5 games: any percentage would mislead."}</li>
        <li>{onList} of {n} reached a ranking we read.</li></ul></section>}
      {h && n >= 2 && <section><h3 className="mb-1 font-semibold">Who makes them <Word k="concentration" /></h3><p>{h.devs} developer{h.devs === 1 ? "" : "s"} for {h.known} games. {h.top} has the most: {pc(h.share)}.{h.known >= 5 ? ` HHI ${h.hhi.toFixed(2)}.` : ""}</p></section>}
      <section><h3 className="mb-1 font-semibold">In the Opportunity Radar</h3>{busy ? <Loading rows={1} /> : idea ? <div><p>{idea.contribution === null ? "No points yet" : `${Math.round(idea.contribution)} points found`}, {Math.round(idea.coverage)}% of the evidence is there.{idea.est && ` Reaches a top 25: ${pc(idea.est.mean)}, likely ${pc(idea.est.lo90)} to ${pc(idea.est.hi90)}${idea.est.own < 0.5 ? ", mostly based on similar games" : ""}.`}</p><Link className="link" to={`/radar?opp=${encodeURIComponent(idea.opp_key)}`}>Reasons for and against</Link></div> : <p className="text-muted">Not scored: too few games, or the pair says the same thing twice.</p>}</section>
      {genre && inGenre > 0 && <section><h3 className="mb-1 font-semibold">What we do not know</h3><p>{gaps} of {inGenre} {tax.label(genre)} games have no known traits yet. Some of them may belong here.{gaps > 0 && <> <Link className="link" to="/review">Check a few</Link></>}</p></section>}
      {n > 0 && <section><h3 className="mb-1 font-semibold">Games with both</h3><GameList games={g} sub={(x) => { const y = x as G; return [y.dev, y.best && `best #${y.best}`].filter(Boolean).join(" · ") || "Developer not known"; }} /></section>}
      {near.length > 0 && <section><h3 className="mb-1 font-semibold">Comparable games</h3><p className="mb-1 text-xs text-muted">They have one of the two, and share at least two other common traits.</p><GameList games={near} step={4} /></section>}
      {!market && <p><Link className="link" to={`/mechanics?tab=combos&traits=${[c.row, c.col].filter((k) => !k.startsWith("genre_")).join(",")}`}>Explore the combination</Link></p>}
    </div>
  );
}
