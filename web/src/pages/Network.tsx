import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, type SimulationNodeDatum } from "d3-force";
import { select } from "d3-selection";
import { zoom, zoomIdentity, type ZoomBehavior } from "d3-zoom";
import { communities, edges, index, known, traitsOf, useAtlas, type Atlas, type Edge, type G, type Trust } from "../lib/atlas";
import { must } from "../lib/data";
import { num } from "../lib/format";
import { useQuery } from "../lib/query";
import { db } from "../lib/supabase";
import { useTaxonomy, type Tax } from "../lib/taxonomy";
import { GameList } from "../components/Games";
import { Word } from "../components/Glossary";
import { Icon } from "../components/Icon";
import { SaveButton } from "../components/Save";
import { SourceButton } from "../components/SourceInspector";
import { About } from "../components/viz/ChartCard";
import { Badge, Card, Chips, Empty, ErrorBox, Filters, Loading, Note, Page, Select } from "../components/ui";

const DIMS = [["mechanic", "Mechanics", "--s1", 0], ["core_loop", "Core loops", "--s2", 1], ["subgenre", "Subgenres", "--s3", 2], ["setting", "Themes", "--s4", 3], ["genre", "Genres", "--s6", 4]] as const;
type Dim = (typeof DIMS)[number][0];
const METRICS = [["low", "Careful lift"], ["lift", "Lift"], ["n", "Games together"], ["rule", "Rule strength"]] as const;
type Metric = (typeof METRICS)[number][0];
const SMALL = 10, MAX_EDGES = 140;
interface Tested { a: string; b: string; observed: number; expected: number; ratio: number; ratio_low: number; ratio_high: number; verdict: string }
const pct = (v: number) => `${Math.round(v * 100)}%`;
const x1 = (v: number) => `${v >= 10 ? Math.round(v) : v.toFixed(1)}×`;
const shownAs = (e: Edge, m: Metric) => (m === "n" ? `${e.n}` : m === "rule" ? pct(e.rule) : x1(e[m]));

export default function Network() {
  const q = useAtlas(), tax = useTaxonomy();
  return (
    <Page title="Mechanic Network" subtitle="Which mechanics, themes and core loops appear together in the same games.">
      {q.error && !q.data ? <ErrorBox error={q.error} retry={q.reload} /> : q.data === undefined || !tax.ready ? <Loading rows={6} retry={q.reload} />
        : !q.data ? <Empty icon="network" title="The network is not ready yet">It is prepared by the daily analysis.</Empty> : <View a={q.data} tax={tax} />}
    </Page>
  );
}

function View({ a, tax }: { a: Atlas; tax: Tax }) {
  const [sp, setSp] = useSearchParams();
  const set = (o: Record<string, string>) => setSp((p) => { const n = new URLSearchParams(p); for (const [k, v] of Object.entries(o)) if (v) n.set(k, v); else n.delete(k); return n; }, { replace: true });
  const kinds = useMemo(() => new Set<string>((sp.get("kinds") ?? "mechanic,core_loop").split(",")), [sp]);
  const metric = (METRICS.some((m) => m[0] === sp.get("by")) ? sp.get("by") : "low") as Metric, min = Number(sp.get("min")) || 8, trust: Trust = sp.get("trust") === "sure" ? "sure" : "all", genre = sp.get("genre") ?? "", made = sp.get("made") === "1", table = sp.get("view") === "table";
  const node = sp.get("node"), link = sp.get("link");
  const games = useMemo(() => known(genre ? a.games.filter((g) => g.genre === genre) : a.games), [a, genre]);
  const every = useMemo(() => edges(a, games, trust, (t) => kinds.has(tax.dim(t) ?? ""), min), [a, games, trust, kinds, tax, min]);
  const hidden = every.filter((e) => e.made).length;
  const list = useMemo(() => every.filter((e) => (made || !e.made) && (metric === "n" || metric === "rule" || e[metric] > 1)).sort((x, y) => y[metric] - x[metric] || y.n - x.n), [every, made, metric]);
  const ix = useMemo(() => index(games, trust), [games, trust]);
  const drawn = useMemo(() => { const e = node ? list.filter((x) => x.a === node || x.b === node) : list; return e.slice(0, MAX_EDGES); }, [list, node]);
  const tested = useQuery("mech-pairs", async () => must(await db().from("mech_pairs_latest").select("a,b,observed,expected,ratio,ratio_low,ratio_high,verdict").eq("mode", "supported").neq("verdict", "too_little_evidence").limit(1000)) as Tested[], { ttlMs: 30 * 60_000 });
  const proof = useMemo(() => new Map((tested.data ?? []).map((t) => [`${t.a}|${t.b}`, t])), [tested.data]);
  const picked = link ? every.find((e) => `${e.a}|${e.b}` === link) ?? null : null;
  const genres = useMemo(() => [...new Set(a.games.map((g) => g.genre).filter((g): g is string => !!g))].sort((x, y) => tax.label(x).localeCompare(tax.label(y))), [a, tax]);
  const toggle = (d: Dim) => { const n = new Set(kinds); if (n.has(d)) n.delete(d); else n.add(d); if (n.size) set({ kinds: [...n].join(","), node: "", link: "" }); };
  const nodes = useMemo(() => [...new Set(every.flatMap((e) => [e.a, e.b]))].sort((x, y) => tax.label(x).localeCompare(tax.label(y))), [every, tax]);
  return (
    <>
      <div className="space-y-3">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="What to show">{DIMS.map(([d, l, c, s]) => <button key={d} type="button" aria-pressed={kinds.has(d)} onClick={() => toggle(d)} className={`flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-sm ${kinds.has(d) ? "border-accent font-semibold" : "border-line text-muted"}`}><svg viewBox="-7 -7 14 14" className="h-3.5 w-3.5" aria-hidden="true"><Shape kind={s} r={5} fill={`var(${c})`} /></svg>{l}</button>)}</div>
        <Filters className="lg:grid-cols-5" active={["by", "min", "genre", "trust", "node"].filter((k) => sp.get(k)).length}>
          <Select label="Strength of a line" value={metric} onChange={(v) => set({ by: v === "low" ? "" : v })}>{METRICS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
          <Select label="At least" value={String(min)} onChange={(v) => set({ min: v === "8" ? "" : v, link: "" })}>{[3, 5, 8, 12, 20, 40].map((n) => <option key={n} value={n}>{n} games together</option>)}</Select>
          <Select label="Genre" value={genre} onChange={(v) => set({ genre: v, node: "", link: "" })}><option value="">All genres</option>{genres.map((g) => <option key={g} value={g}>{tax.label(g)}</option>)}</Select>
          <Select label="Traits to trust" value={trust} onChange={(v) => set({ trust: v === "sure" ? v : "", link: "" })}><option value="all">Also AI suggestions</option><option value="sure">Store or checked only</option></Select>
          <Select label="Find" value={node ?? ""} onChange={(v) => set({ node: v, link: "" })} className="col-span-2 lg:col-span-1"><option value="">Everything</option>{nodes.map((n) => <option key={n} value={n}>{tax.label(n)}</option>)}</Select>
        </Filters>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Chips label="View" value={table ? "table" : "net"} onChange={(v) => set({ view: v === "table" ? v : "" })} options={[{ value: "net", label: "Network" }, { value: "table", label: "Table" }]} />
          {hidden > 0 && <label className="flex min-h-9 items-center gap-2 text-sm"><input type="checkbox" checked={made} onChange={(e) => set({ made: e.target.checked ? "1" : "" })} />Also show {hidden} pairs that belong together by definition</label>}
        </div>
      </div>
      <p className="text-sm text-muted">{num(list.length)} pairs from {num(games.length)} games with known traits{genre ? ` in ${tax.label(genre)}` : ""}. {drawn.length < (node ? list.filter((x) => x.a === node || x.b === node).length : list.length) && `The strongest ${drawn.length} are drawn. `}<Word k="lift" /></p>
      {!drawn.length ? <><Empty icon="network" title={node ? `${tax.label(node)} has no pair that passes the filters` : "No pair has enough games"}>{min > 3 ? <button type="button" className="btn" onClick={() => set({ min: "3" })}>Allow pairs with 3 games</button> : "Add another kind of trait or choose all genres."}</Empty>{node && <Node t={node} es={list} games={ix.get(node) ?? []} total={games.length} tax={tax} metric={metric} pick={() => {}} close={() => set({ node: "" })} />}</> : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]">
          {table ? <PairTable rows={node ? list.filter((x) => x.a === node || x.b === node) : list} metric={metric} tax={tax} pick={(e) => set({ link: `${e.a}|${e.b}` })} picked={link} />
            : <Graph es={drawn} metric={metric} tax={tax} size={(t) => ix.get(t)?.length ?? 0} node={node} link={link} onNode={(n) => set({ node: n === node ? "" : n ?? "", link: "" })} onLink={(e) => set({ link: `${e.a}|${e.b}` })} />}
          <aside className="min-w-0 space-y-4">
            {picked ? <Pair e={picked} ix={ix} trust={trust} proof={genre || trust === "sure" ? null : proof.get(`${picked.a}|${picked.b}`) ?? null} tax={tax} close={() => set({ link: "" })} />
              : node ? <Node t={node} es={list} games={ix.get(node) ?? []} total={games.length} tax={tax} metric={metric} pick={(e) => set({ link: `${e.a}|${e.b}` })} close={() => set({ node: "" })} />
              : <Card title="Tap a dot or a line"><p className="text-sm text-muted">A dot shows everything it goes together with. A line shows the games behind it. Dashed lines rest on fewer than {SMALL} games.</p></Card>}
          </aside>
        </div>)}
      {!genre && trust === "all" && <Rare rows={(tested.data ?? []).filter((t) => t.verdict === "rarer" && kinds.has(tax.dim(t.a) ?? "") && kinds.has(tax.dim(t.b) ?? ""))} tax={tax} pick={(t) => set({ min: "3", link: `${t.a}|${t.b}` })} />}
      <Card><div className="flex items-center gap-2 text-sm"><span className="text-muted">Counted in your browser from {num(a.games.length)} games.</span><SourceButton target={{ kind: "calc", topic: "network", title: "Mechanic Network", at: a.at, facts: [["Games with known traits", num(known(a.games).length)]] }} /></div>
        <About title="About this network" explain={{
          shows: "Each dot is a trait, larger when more games have it. A line means that enough games have both.",
          interpret: "Start with careful lift: 2× means that the pair is at least about twice as common as chance would give. Dots of one group hold together more than with the rest.",
          how: "Games with both traits, divided by the number expected if the two had nothing to do with each other. Careful lift uses the low end of the 90% range of that count, so three lucky games cannot win. Rule strength: of the games with one trait, the share that also has the other. Each game counts once, even when it is in several stores.",
          why: "It shows what players already expect together, and which parts nobody has joined yet.",
          limits: "Some pairs only exist because of how we define the traits, such as a core loop that is worked out from a mechanic; those are hidden at first. Many traits are AI suggestions. We mostly see games that reached a list, so failed combinations are missing.",
          sources: "Store tags, people's checks and AI suggestions read from store descriptions.",
          next: <>Open a pair, play two of its games, then look at the same pair in the <Link className="link" to="/heatmap">heatmap</Link>.</> }} /></Card>
    </>
  );
}

function Shape({ kind, r, fill, ...p }: { kind: number; r: number; fill: string } & React.SVGProps<SVGPathElement>) {
  const d = kind === 1 ? `M${-r * 0.88} ${-r * 0.88}h${r * 1.76}v${r * 1.76}h${-r * 1.76}z` : kind === 2 ? `M0 ${-r * 1.15}L${r * 1.1} ${r * 0.85}H${-r * 1.1}z` : kind === 3 ? `M0 ${-r * 1.25}L${r * 1.25} 0 0 ${r * 1.25} ${-r * 1.25} 0z`
    : kind === 4 ? `M${-r * 0.5} ${-r}h${r}L${r * 1.05} 0 ${r * 0.5} ${r}h${-r}L${-r * 1.05} 0z` : `M${-r} 0a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`;
  return <path d={d} fill={fill} {...p} />;
}

interface N extends SimulationNodeDatum { id: string; r: number }
function Graph({ es, metric, tax, size, node, link, onNode, onLink }: { es: Edge[]; metric: Metric; tax: Tax; size: (t: string) => number; node: string | null; link: string | null; onNode: (n: string | null) => void; onLink: (e: Edge) => void }) {
  const svg = useRef<SVGSVGElement>(null), g = useRef<SVGGElement>(null), z = useRef<ZoomBehavior<SVGSVGElement, unknown> | null>(null);
  const [k, setK] = useState(1), [over, setOver] = useState<string | null>(null);
  const [narrow] = useState(() => window.innerWidth < 700), W = narrow ? 620 : 900, H = narrow ? 800 : 640;
  const key = es.map((e) => `${e.a}|${e.b}`).join();
  // laid out once per set of lines: same lines, same picture
  const { pos, group } = useMemo(() => {
    const ids = [...new Set(es.flatMap((e) => [e.a, e.b]))].sort(), most = Math.max(1, ...ids.map(size));
    const ns: N[] = ids.map((id, i) => ({ id, r: 5 + 13 * Math.sqrt(size(id) / most), x: W / 2 + 200 * Math.cos(i * 2.4), y: H / 2 + 200 * Math.sin(i * 2.4) }));
    const top = Math.max(...es.map((e) => e[metric]), 1), ls = es.map((e) => ({ source: e.a, target: e.b, w: 0.15 + 0.85 * Math.min(1, e[metric] / top) }));
    forceSimulation(ns).force("link", forceLink<N, { source: string; target: string; w: number }>(ls as never).id((d) => d.id).distance((l) => 120 - 60 * (l as { w: number }).w).strength((l) => 0.15 + 0.5 * (l as { w: number }).w))
      .force("charge", forceManyBody().strength(-260)).force("x", forceX(W / 2).strength(narrow ? 0.14 : 0.06)).force("y", forceY(H / 2).strength(narrow ? 0.05 : 0.09)).force("hit", forceCollide<N>((d) => d.r + 14)).stop().tick(260);
    const group = communities(ids, es.map((e) => ({ a: e.a, b: e.b, w: e[metric] })));
    const xs = ns.map((n) => n.x!), ys = ns.map((n) => n.y!), s = Math.min(1.6, (W - 190) / (Math.max(...xs) - Math.min(...xs) || 1), (H - 80) / (Math.max(...ys) - Math.min(...ys) || 1)), mx = (Math.max(...xs) + Math.min(...xs)) / 2, my = (Math.max(...ys) + Math.min(...ys)) / 2;
    return { pos: new Map(ns.map((n) => [n.id, { x: W / 2 + (n.x! - mx) * s, y: H / 2 + (n.y! - my) * s, r: n.r }])), group };
  }, [key, metric]);
  useEffect(() => {
    const s = select(svg.current!);
    z.current = zoom<SVGSVGElement, unknown>().scaleExtent([0.6, 8]).on("zoom", (e) => { g.current?.setAttribute("transform", e.transform.toString()); setK(e.transform.k); });
    s.call(z.current).on("dblclick.zoom", null); return () => { s.on(".zoom", null); };
  }, []);
  useEffect(() => { if (z.current) select(svg.current!).call(z.current.transform, zoomIdentity); }, [key]);
  const act = over ?? node, near = new Set(act ? es.filter((e) => e.a === act || e.b === act).flatMap((e) => [e.a, e.b]) : []);
  const best = Math.max(...es.map((e) => e[metric]), 1e-9), f = 1 / Math.sqrt(k), by = (x: number) => z.current && select(svg.current!).call(z.current.scaleBy, x);
  const font = (narrow ? 19 : 12) * f;
  // names, largest dots first, only where they do not cover each other
  const big = new Set<string>(), taken: number[][] = [];
  for (const [id, p] of [...pos].sort((x, y) => Number(near.has(y[0])) - Number(near.has(x[0])) || y[1].r - x[1].r)) { const w = tax.label(id).length * font * 0.29, y = p.y + (p.r + 11) * f, b = [p.x - w, y - font * 0.9, p.x + w, y + font * 0.25]; if (taken.some((o) => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1])) continue; taken.push(b); big.add(id); }
  const groups = [...new Set(group.values())].map((l) => [...group].filter(([, x]) => x === l).map(([id]) => id)).filter((m) => m.length > 2).sort((x, y) => y.length - x.length);
  return (
    <div className="min-w-0">
      <div className="relative overflow-hidden rounded-2xl border border-line bg-panel">
        <svg ref={svg} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet" className="block h-[60vh] min-h-80 w-full touch-none md:h-[68vh]" role="group" aria-label={`Network of ${pos.size} traits and ${es.length} pairs. The table view has the same pairs.`} onClick={(e) => { if (e.target === svg.current) onNode(null); }}>
          <g ref={g}>
            {es.map((e) => { const p = pos.get(e.a)!, q = pos.get(e.b)!, id = `${e.a}|${e.b}`, on = link === id, dim = act && e.a !== act && e.b !== act; return (
              <g key={id} className="cursor-pointer" onClick={() => onLink(e)}><title>{`${tax.label(e.a)} + ${tax.label(e.b)}: ${e.n} games, ${x1(e.lift)} chance`}</title>
                <line x1={p.x} y1={p.y} x2={q.x} y2={q.y} stroke="transparent" strokeWidth={14 * f} />
                <line x1={p.x} y1={p.y} x2={q.x} y2={q.y} stroke={on ? "var(--accent)" : "var(--muted)"} strokeOpacity={dim ? 0.08 : on ? 1 : 0.22 + 0.5 * (e[metric] / best)} strokeWidth={(on ? 4 : 0.8 + 4 * (e[metric] / best)) * f} strokeDasharray={e.n < SMALL ? `${5 * f} ${4 * f}` : undefined} /></g>); })}
            {[...pos].map(([id, p]) => { const d = DIMS.find((x) => x[0] === tax.dim(id)) ?? DIMS[0], faded = act && id !== act && !near.has(id); return (
              <g key={id} transform={`translate(${p.x} ${p.y})`} opacity={faded ? 0.2 : 1} role="button" tabIndex={0} aria-pressed={node === id} aria-label={`${tax.label(id)}, ${size(id)} games`} className="cursor-pointer outline-none [&:focus-visible>path]:stroke-[var(--accent)]"
                onClick={() => onNode(id)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onNode(id); } }} onPointerEnter={(e) => e.pointerType === "mouse" && setOver(id)} onPointerLeave={() => setOver(null)}>
                <circle r={Math.max(p.r, 14) * f} fill="transparent" /><Shape kind={d[3]} r={p.r * f} fill={`var(${d[2]})`} stroke={node === id ? "var(--fg)" : "var(--panel)"} strokeWidth={2 * f} />
              </g>); })}
            {[...pos].map(([id, p]) => (big.has(id) || id === act) && <text key={id} x={p.x} y={p.y + (p.r + 11) * f} textAnchor="middle" fontSize={font} fontWeight={600} fill="var(--fg)" stroke="var(--panel)" strokeWidth={3 * f} paintOrder="stroke" opacity={act && id !== act && !near.has(id) ? 0.25 : 1} className="pointer-events-none">{tax.label(id)}</text>)}
          </g>
        </svg>
        <div className="absolute right-2 top-2 flex flex-col rounded-xl border border-line bg-panel"><button type="button" className="icon-btn" aria-label="Zoom in" onClick={() => by(1.6)}><Icon name="plus" /></button><button type="button" className="icon-btn text-xl leading-none" aria-label="Zoom out" onClick={() => by(1 / 1.6)}><span aria-hidden="true">−</span></button><button type="button" className="icon-btn" aria-label="Show everything" onClick={() => { onNode(null); if (z.current) select(svg.current!).call(z.current.transform, zoomIdentity); }}><Icon name="fit" /></button></div>
      </div>
      {!node && groups.length > 1 && <details className="mt-2 text-sm"><summary className="min-h-9 cursor-pointer py-1.5 font-semibold">{groups.length} groups of traits that hold together</summary><ul className="space-y-1 text-muted">{groups.map((m) => <li key={m[0]}>{m.sort((x, y) => size(y) - size(x)).map(tax.label).join(" · ")}</li>)}</ul></details>}
    </div>
  );
}

function PairTable({ rows, metric, tax, pick, picked }: { rows: Edge[]; metric: Metric; tax: Tax; pick: (e: Edge) => void; picked: string | null }) {
  const [n, setN] = useState(25);
  return (
    <Card pad={false}>
      <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Pairs"><table className="w-full text-left text-sm">
        <thead className="border-b border-line text-xs text-muted"><tr><th className="px-3 py-2">Pair</th><th className="px-2 py-2 text-right">Games</th><th className="px-2 py-2 text-right">By chance</th><th className="px-2 py-2 text-right">{metric === "rule" ? "Rule" : "Lift"}</th><th className="px-3 py-2 text-right">At least</th></tr></thead>
        <tbody className="divide-y divide-line">{rows.slice(0, n).map((e) => <tr key={`${e.a}|${e.b}`} className={picked === `${e.a}|${e.b}` ? "bg-sunken" : ""}><td className="px-3 py-1"><button type="button" className="min-h-9 text-left font-semibold hover:text-accent" onClick={() => pick(e)}>{tax.label(e.a)} + {tax.label(e.b)}</button>{e.n < SMALL && <span className="block text-xs text-muted">small sample</span>}{e.made && <span className="block text-xs text-muted">by definition</span>}</td>
          <td className="px-2 text-right tabular-nums">{e.n}</td><td className="px-2 text-right tabular-nums text-muted">{e.expected.toFixed(1)}</td><td className="px-2 text-right tabular-nums">{metric === "rule" ? pct(e.rule) : x1(e.lift)}</td><td className="px-3 text-right tabular-nums">{x1(e.low)}</td></tr>)}</tbody></table></div>
      {rows.length > n && <button type="button" className="min-h-11 w-full border-t border-line text-sm font-semibold text-accent" onClick={() => setN(n + 50)}>Show more ({rows.length - n} left)</button>}
    </Card>
  );
}

const Close = ({ f }: { f: () => void }) => <button type="button" className="icon-btn -mr-2 -mt-2 shrink-0" aria-label="Close" onClick={f}><Icon name="close" /></button>;
function Pair({ e, ix, trust, proof, tax, close }: { e: Edge; ix: Map<string, G[]>; trust: Trust; proof: Tested | null; tax: Tax; close: () => void }) {
  const both = (ix.get(e.a) ?? []).filter((g) => traitsOf(g, trust).has(e.b)), sure = both.filter((g) => g.sure.has(e.a) && g.sure.has(e.b)).length, other = e.from === e.a ? e.b : e.a;
  return (
    <Card>
      <div className="flex items-start justify-between gap-2"><h2 className="font-semibold leading-snug">{tax.label(e.a)} + {tax.label(e.b)}</h2><Close f={close} /></div>
      <p className="mt-1 text-sm">{e.n} games have both. Chance alone would give about {e.expected < 10 ? e.expected.toFixed(1) : Math.round(e.expected)}: <b>{x1(e.lift)}</b> as many, and at least {x1(e.low)} after allowing for luck.</p>
      <p className="mt-1 text-sm">Of the games with {tax.label(e.from)}, {pct(e.rule)} also have {tax.label(other)}.</p>
      <div className="mt-2 flex flex-wrap gap-1.5">{e.n < SMALL && <Badge tone="none">Small sample</Badge>}<Badge tone={sure ? "ver" : "ai"}>{sure ? `${sure} of ${e.n} stated by the store or checked` : "All from AI suggestions"}</Badge>{e.made && <Badge tone="warn">By definition</Badge>}</div>
      {e.made && <p className="mt-2 text-sm text-muted">{e.made}. The link says nothing about what games choose to combine.</p>}
      {proof && !e.made && <p className="mt-2 text-sm text-muted">Compared only within the same genre and store: {proof.observed} seen, {proof.expected.toFixed(1)} expected ({x1(proof.ratio_low)} to {x1(proof.ratio_high)}). {proof.verdict === "as_expected" ? "So most of this link comes from the genre itself." : proof.verdict === "rarer" ? "Rarer than the genres would suggest." : "More common even within the same genre."}</p>}
      <div className="mt-2 flex flex-wrap gap-x-3 text-sm"><Link className="link" to={`/mechanics?tab=combos&traits=${e.a},${e.b}`}>Explore the combination</Link></div>
      <div className="mt-3"><SaveButton kind="trait" id={`${e.a}|${e.b}`} title={`${tax.label(e.a)} + ${tax.label(e.b)}`} /></div>
      <h3 className="mb-1 mt-3 text-sm font-semibold">Games with both</h3><GameList key={`${e.a}${e.b}`} games={[...both].sort((x, y) => (x.best ?? 9999) - (y.best ?? 9999))} />
    </Card>
  );
}
function Node({ t, es, games, total, tax, metric, pick, close }: { t: string; es: Edge[]; games: G[]; total: number; tax: Tax; metric: Metric; pick: (e: Edge) => void; close: () => void }) {
  const mine = es.filter((e) => e.a === t || e.b === t);
  return (
    <Card>
      <div className="flex items-start justify-between gap-2"><div><h2 className="font-semibold">{tax.label(t)}</h2><p className="text-sm text-muted">{games.length} games, {pct(games.length / total)} of those with known traits</p></div><Close f={close} /></div>
      {tax.get(t)?.description && <p className="mt-1 text-sm">{tax.get(t)!.description}</p>}
      <div className="mt-3"><SaveButton kind="trait" id={t} title={tax.label(t)} /></div>
      <h3 className="mt-3 text-sm font-semibold">Goes together with</h3>
      {mine.length ? <ul className="divide-y divide-line text-sm">{mine.slice(0, 10).map((e) => <li key={e.a + e.b}><button type="button" onClick={() => pick(e)} className="flex min-h-10 w-full items-center justify-between gap-2 text-left hover:text-accent"><span className="min-w-0 truncate">{tax.label(e.a === t ? e.b : e.a)}</span><span className="shrink-0 tabular-nums text-muted">{shownAs(e, metric)} · {e.n} games</span></button></li>)}</ul> : <p className="text-sm text-muted">Nothing passes the current filters.</p>}
      <h3 className="mb-1 mt-3 text-sm font-semibold">Games</h3><GameList key={t} games={[...games].sort((x, y) => (x.best ?? 9999) - (y.best ?? 9999))} />
    </Card>
  );
}
function Rare({ rows, tax, pick }: { rows: Tested[]; tax: Tax; pick: (t: Tested) => void }) {
  if (!rows.length) return null;
  return (
    <Card title="Rarer than expected">
      <p className="text-sm text-muted">Compared within the same genre and store, and checked for luck. Rare can mean room, or that it does not work.</p>
      <ul className="mt-1 divide-y divide-line text-sm">{rows.sort((a, b) => a.ratio - b.ratio).map((t) => <li key={t.a + t.b}><button type="button" disabled={t.observed < 3} className="flex min-h-10 w-full items-center justify-between gap-3 text-left enabled:hover:text-accent" onClick={() => pick(t)}><span>{tax.label(t.a)} + {tax.label(t.b)}</span><span className="shrink-0 tabular-nums text-muted">{t.observed} seen, {Math.round(t.expected)} expected</span></button></li>)}</ul>
      <Note tone="warn">Counted with AI suggestions too, so open a few games before you believe it.</Note>
    </Card>
  );
}
