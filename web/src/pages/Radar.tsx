import { SaveButton as KeepButton } from "../components/Save";
import { SourceButton } from "../components/SourceInspector";
import { useTaxonomy, type Tax } from "../lib/taxonomy";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { CartesianGrid, PolarAngleAxis, PolarGrid, PolarRadiusAxis, Radar as RadarShape, RadarChart, ReferenceLine, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis, ZAxis } from "recharts";
import { api } from "../lib/data";
import { useAsync } from "../lib/hooks";
import { intelApi } from "../lib/intel";
import { FEAS_LABEL, QUALITY_PARTS, qualityFact, type Level } from "../lib/gaps";
import { splitMarket } from "../lib/mechanics";
import { countryName, date, num, storeName } from "../lib/format";
import {
  COMPONENTS, DIFFICULTY, FEEDBACK, STATUS, STATUS_ORDER, byBand, comparableHistory, difficulty, evidenceRisk, matches, measured, radarApi, weightsOk,
  type CompKey, type Detail, type Filters, type Mine, type Opp, type Profile, type ScoreConfig, type ScoreRun, type Similar,
} from "../lib/radar";
import { Badge, Card, Chips, Empty, GameIcon, Help, Load, Note, Page, Progress, Section, Select } from "../components/ui";
import { BayesPanel, Compare, DataStatus, EstimateLine, MAX_COMPARE, RangeHistory, ReliabilityMap, ResearchNext, SampleNote } from "../components/RadarStats";
import { WARNING_LABEL } from "../lib/trends";
import { ORDERS, bayesApi, fits, positionOf, sortBy, type Bayes, type Order } from "../lib/bayes";
import { HBars, Heatmap, Lines, tooltipStyle } from "../components/viz/charts";
import { AXIS, GRID } from "../components/viz/palette";

type Tab = "ideas" | "map" | "compare" | "research" | "data";
type View = "ranked" | "emerging" | "underserved" | "hybrid" | "regional" | "indie" | "experimental" | "saved" | "every";
const VIEWS: { value: View; label: string; hint: string; none: string }[] = [
  { value: "ranked", label: "Ranked", hint: "Everything with enough data for at least an early signal. Ideas are only ranked against others with similar evidence.", none: "Nothing here has enough data for an early signal." },
  { value: "emerging", label: "Emerging", hint: "Kinds of games whose share of chart positions is growing.", none: "Growth cannot be measured yet. It needs 14 collected chart days." },
  { value: "underserved", label: "Underserved mechanics", hint: "Single mechanics with good chart positions and no unusual crowding.", none: "No mechanic combines good positions with room to enter." },
  { value: "hybrid", label: "Hybrids", hint: "Two traits, or a genre and a trait, whose games are well placed.", none: "No combination has enough well-placed games." },
  { value: "regional", label: "By country", hint: "Traits that do well in one country's charts.", none: "No country result has enough data." },
  { value: "indie", label: "Indie-friendly", hint: "Well placed, and light on networking, content and live operation by our effort rules.", none: "Nothing both does well and stays small enough." },
  { value: "experimental", label: "Experimental", hint: "Mixes almost nobody has made, and ideas with very uncertain demand. High risk: there may be a reason nobody made them.", none: "No untested mix has supporting evidence." },
  { value: "saved", label: "Saved", hint: "Your own list. Only you can see it.", none: "You have not saved anything yet. Use the star on a card." },
  { value: "every", label: "Everything", hint: "All ideas, including those without enough data.", none: "No ideas match." },
];
const TYPE: Record<Opp["opp_type"], string> = { trait: "Mechanic or genre trait", theme: "Theme", genre: "Store genre", genre_trait: "Genre + trait", pair: "Two traits" };
const LEVEL: Record<Level, { label: string; tone: "ok" | "info" | "warn" | "neutral" }> = {
  high: { label: "High", tone: "ok" }, medium: { label: "Medium", tone: "info" }, low: { label: "Low", tone: "warn" }, none: { label: "None", tone: "neutral" } };
const SAMPLE_COLOR: Record<string, string> = { high: "var(--s1)", medium: "var(--s2)", low: "var(--s3)" };
const PAGE = typeof window !== "undefined" && window.innerWidth < 700 ? 4 : 8;   // cards are long on a phone
const n0 = (v: number | null | undefined) => (v === null || v === undefined ? "–" : String(Math.round(v)));
const scopeLabel = (s: string) => {
  if (s === "all") return "All tracked games";
  if (s.startsWith("store:")) return storeName(s.slice(6));
  const [st, c] = splitMarket(s.slice(7));
  return `${storeName(st)} · ${countryName(c)}`;
};
const bandLabel = (b: string) => (b === "none" ? "Too little evidence to rank" : `Evidence ${b.replace("-", "–")}%`);


export default function Radar() {
  const [sp, setSp] = useSearchParams();
  const set = (kv: Record<string, string>) => setSp((p) => { for (const [k, v] of Object.entries(kv)) if (v) p.set(k, v); else p.delete(k); return p; }, { replace: true });
  const g = (k: string) => sp.get(k) ?? "";
  const view = (VIEWS.some((v) => v.value === g("view")) ? g("view") : "ranked") as View;
  const store = g("store"), country = g("country");
  const scope = country ? `market:${store || "apple_app_store"}:${country}` : store ? `store:${store}` : "all";
  const f: Filters = { genre: g("genre"), subgenre: g("subgenre"), mechanic: g("mechanic"), theme: g("theme"), loop: g("loop"), difficulty: g("difficulty"), team: g("team"),
    coverage: g("coverage"), confidence: g("confidence"), competition: g("competition"), status: g("status") };
  const bf = { size: g("size"), width: g("width") };
  const nFilters = [...Object.values(f), ...Object.values(bf)].filter(Boolean).length;
  const tab = (["map", "compare", "research", "data"].includes(g("tab")) ? g("tab") : "ideas") as Tab;
  const cmp = g("cmp").split("~").filter(Boolean).slice(0, MAX_COMPARE);
  const toggle = (k: string) => set({ cmp: (cmp.includes(k) ? cmp.filter((x) => x !== k) : [...cmp, k].slice(0, MAX_COMPARE)).join("~") });
  const everywhere = view === "regional" && !country && (!store || store === "apple_app_store");
  const run = useAsync(() => radarApi.run(), []);
  const mine = useAsync(() => radarApi.mine(), []);
  const savedKeys = view === "saved" ? [...(mine.data?.saved ?? [])].sort() : [];
  const rows = useAsync(() => (view === "saved" ? radarApi.byKeys(savedKeys) : everywhere ? radarApi.regional() : radarApi.scope(scope)), [view === "saved", everywhere, scope, savedKeys.join()]);
  const tax = useTaxonomy();
  const all = rows.data ?? [];
  // one market at a time: places in different markets cannot be compared
  const single = view !== "saved" && !everywhere;
  const est = useAsync(() => (single ? bayesApi.scope(scope) : Promise.resolve([] as Bayes[])), [single, scope]);
  const by = useMemo(() => new Map((est.stale ? [] : est.data ?? []).map((b) => [b.opp_key, b])), [est.data, est.stale]);
  const order = (single && ORDERS.some((x) => x.value === g("order")) ? g("order") : "original") as Order;
  const plotted = all.filter((o) => matches(o, f) && fits(o, by.get(o.opp_key), bf));
  const inView = plotted.filter((o) => view === "saved" || view === "every" || o.sections.includes(view) || (order === "explore" && view === "ranked"));
  const shown = order === "original" ? inView : inView.filter((o) => positionOf(o, by.get(o.opp_key), order) !== null);
  const [picked, setPicked] = useState<string | null>(null);
  // a link to one idea (search, briefing, home) opens it, wherever it was calculated
  const linked = g("opp");
  const one = useAsync(() => (linked ? radarApi.byKeys([linked]) : Promise.resolve([] as Opp[])), [linked]);
  const pick = (k: string) => { setPicked(k); setTimeout(() => document.getElementById("picked")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50); };
  const sel = picked ? all.find((o) => o.opp_key === picked) : linked ? one.data?.find((o) => o.opp_key === linked) : undefined;
  const meta = VIEWS.find((v) => v.value === view)!;
  const opts = (dim: string) => [...new Set(all.flatMap((o) => [...o.items, ...o.traits]).filter((t) => tax.dim(t) === dim))].sort((a, b) => tax.label(a).localeCompare(tax.label(b)));
  const genres = [...new Set(all.flatMap((o) => o.genres))].sort((a, b) => tax.label(a).localeCompare(tax.label(b)));
  const S = ({ k, label, any, options }: { k: string; label: string; any: string; options: { value: string; label: string }[] }) => (
    <Select label={label} value={g(k)} onChange={(v) => set({ [k]: v })}>
      <option value="">{any}</option>{options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </Select>
  );
  const traitOpts = (dim: string) => opts(dim).map((t) => ({ value: t, label: tax.label(t) }));

  return (
    <Page title="Opportunity Radar" subtitle="Kinds of games worth a closer look for a small team: what supports each idea, what speaks against it, and what we do not know yet.">
      <Load q={run} rows={2}>
        {(r) => !r ? <Empty title="No scores yet.">They are calculated once a day, after the game analysis.</Empty> : <RunNote r={r} />}
      </Load>
      <Chips<Tab> label="Radar pages" value={tab} onChange={(v) => { set({ tab: v === "ideas" ? "" : v }); setPicked(null); }}
        options={[{ value: "ideas", label: "Ideas" }, { value: "map", label: "Map" }, { value: "compare", label: "Compare", count: cmp.length || undefined }, { value: "research", label: "Research" }, { value: "data", label: "Data" }]} />
      {tab === "ideas" && <Chips label="Section" value={view} onChange={(v) => set({ view: v === "ranked" ? "" : v })} options={VIEWS.map(({ value, label }) => ({ value, label }))} />}
      {tab !== "compare" && <><div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <Select label="Store" value={store} onChange={(v) => { set({ store: v, country: "" }); setPicked(null); }}>
          <option value="">All games</option>
          {["apple_app_store", "google_play", "taptap_cn", "xiaomi_cn", "9game_cn"].map((s) => <option key={s} value={s}>{storeName(s)}</option>)}
        </Select>
        <Select label="Country" value={country} onChange={(v) => { set({ country: v, store: v ? "apple_app_store" : store }); setPicked(null); }}>
          <option value="">All countries</option>
          {["tr", "us", "gb", "de", "fr", "es", "it", "jp", "kr", "cn"].map((c) => <option key={c} value={c}>{countryName(c)}</option>)}
        </Select>
        {tab !== "data" && <>{S({ k: "genre", label: "Genre", any: "Any genre", options: genres.map((x) => ({ value: x, label: tax.label(x) })) })}
        {S({ k: "mechanic", label: "Mechanic", any: "Any mechanic", options: traitOpts("mechanic") })}</>}
      </div>
      {tab !== "data" && <details open={nFilters > Number(!!f.genre) + Number(!!f.mechanic)}>
        <summary className="cursor-pointer text-sm font-semibold text-accent">More filters{nFilters ? ` (${nFilters} on)` : ""}</summary>
        <div className="mt-2 grid grid-cols-2 gap-2 lg:grid-cols-4">
          {S({ k: "subgenre", label: "Subgenre", any: "Any subgenre", options: traitOpts("subgenre") })}
          {S({ k: "theme", label: "Theme", any: "Any theme", options: traitOpts("setting") })}
          {S({ k: "loop", label: "Core loop", any: "Any core loop", options: traitOpts("core_loop") })}
          {S({ k: "difficulty", label: "Difficulty to build", any: "Any difficulty", options: [...DIFFICULTY] })}
          {S({ k: "team", label: "Team size", any: "Any team", options: [{ value: "S", label: "1 person" }, { value: "M", label: "Up to 3 people" }, { value: "L", label: "Up to 8 people" }] })}
          {S({ k: "coverage", label: "Evidence", any: "Any", options: ["50", "60", "80"].map((c) => ({ value: c, label: `${c}% or more` })) })}
          {S({ k: "confidence", label: "Confidence", any: "Any", options: [{ value: "low", label: "Low or better" }, { value: "medium", label: "Medium or better" }, { value: "high", label: "High" }] })}
          {S({ k: "competition", label: "Competition", any: "Any", options: [{ value: "low", label: "Low" }, { value: "medium", label: "Medium" }, { value: "high", label: "High" }] })}
          {S({ k: "status", label: "Status", any: "Any status", options: STATUS_ORDER.map((s) => ({ value: s, label: STATUS[s].label })) })}
          {S({ k: "size", label: "Sample size", any: "Any", options: ["5", "10", "20", "50"].map((c) => ({ value: c, label: `${c} games or more` })) })}
          {S({ k: "width", label: "Uncertainty", any: "Any", options: ["20", "30", "40"].map((c) => ({ value: c, label: `Range up to ${c} points` })) })}
        </div>
        {nFilters > 0 && <button className="btn mt-2" onClick={() => set(Object.fromEntries([...Object.keys(f), ...Object.keys(bf)].map((k) => [k, ""])))}>Clear filters</button>}
      </details>}</>}

      {sel && run.data && (
        <div id="picked" className="scroll-mt-20">
          <Section title="Selected" action={<button className="btn" onClick={() => { setPicked(null); set({ opp: "" }); }}>Close</button>}>
            <Cards rows={[sel]} run={run.data} tax={tax} mine={mine.data} reload={mine.reload} cmp={cmp} toggle={toggle} open />
          </Section>
        </div>
      )}

      {tab === "map" && <Section title="Reliability map" hint="Good chart positions, and how far we can trust them. Tap a dot or a name to open it.">
        <Load q={rows} rows={4}>{() => <Load q={est} rows={4}>{() => <div className="space-y-3">{run.data && <SampleNote run={run.data} scope={scope} />}<ReliabilityMap rows={plotted} by={by} onPick={pick} picked={picked} /></div>}</Load>}</Load></Section>}
      {tab === "compare" && run.data && <Section title="Compare ideas" hint={`Up to ${MAX_COMPARE} side by side.`}>
        <Compare keys={cmp} run={run.data} scopeLabel={scopeLabel} chip={(ids) => <GameChips ids={ids} />} onRemove={toggle} onPick={(k) => { set({ tab: "" }); pick(k); }} /></Section>}
      {tab === "research" && <Load q={rows} rows={4}>{() => <ResearchNext scope={scope} rows={plotted} onPick={pick} />}</Load>}
      {tab === "data" && run.data && <DataStatus run={run.data} scope={scope} scopeLabel={scopeLabel} />}
      {tab === "ideas" && cmp.length > 0 && <div className="sticky top-16 z-10 flex items-center justify-between gap-3 rounded-xl border border-line bg-panel px-3 py-2 text-sm shadow-sm"><span>{cmp.length} of {MAX_COMPARE} chosen to compare</span>
        <span className="flex gap-2"><button className="btn" onClick={() => set({ cmp: "" })}>Clear</button><button className="btn" onClick={() => set({ tab: "compare" })}>Compare</button></span></div>}

      {tab === "ideas" && <><Section title={meta.label} hint={meta.hint}>
        {single && <div className="mb-4">
          <p className="mb-1.5 text-sm text-muted">Order</p>
          <Chips label="Order" value={order} onChange={(v) => set({ order: v === "original" ? "" : v })} options={ORDERS.map(({ value, label }) => ({ value, label }))} />
          <p className="mt-1.5 text-sm text-muted">{ORDERS.find((x) => x.value === order)!.hint}</p>
          {order !== "original" && run.data && <div className="mt-2"><SampleNote run={run.data} scope={scope} /></div>}
        </div>}
        <Load q={order === "original" ? rows : est.data && !est.stale ? rows : { ...rows, loading: est.loading, error: est.error, data: undefined, reload: est.reload }} rows={4}>
          {() => !run.data ? null : shown.length === 0 ? (
            <Empty title={nFilters && view !== "saved" ? "Nothing matches these filters." : order === "original" ? meta.none : "No idea here has an estimate for this order."}>
              {store === "google_play" && !country ? "Google Play publishes no ranking we can use, so demand cannot be measured there. We never fill it in from the App Store. Choose Everything to see what is on offer." : null}
              {view === "saved" && (mine.data?.saved.size ?? 0) > 0 ? "Your saved ideas are not in the latest calculation." : null}
            </Empty>
          ) : byBand(shown).map(({ band, rows: rs }) => (
            <div key={band} className="mb-6">
              <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold text-muted">{bandLabel(band)} · {num(rs.length)} ideas
                <Help>Share of the score's weight that could be measured. Ideas with very different shares are listed apart, because their points are not comparable.</Help></h3>
              <Cards key={`${view}|${scope}|${order}|${JSON.stringify([f, bf])}`} rows={sortBy(rs, by, order)} run={run.data!} tax={tax} mine={mine.data} reload={mine.reload} by={by} order={order} cmp={cmp} toggle={toggle} />
            </div>
          ))}
        </Load>
      </Section>

      {rows.data && !rows.stale && view !== "saved" && (
        <>
          <Section title="Demand and competition" hint="Each dot is an idea. Up = its games are better placed. Right = less competition. Tap a dot to open it.">
            <Dots rows={plotted} x={(o) => o.competition} y={(o) => o.demand} xl="Less competition →" yl="Demand →" onPick={pick} picked={picked}
              note="Both are 0–100 compared with similar groups. Ideas without a measured value are left out, not placed at zero." />
          </Section>
          <Section title="Risk and feasibility" hint="Right = easier for a small team. Up = we know less, so a surprise is more likely.">
            <Dots rows={plotted} x={(o) => o.feasibility} y={evidenceRisk} xl="Easier to build →" yl="Evidence risk →" onPick={pick} picked={picked}
              note="Evidence risk is the average of missing evidence, traits not confirmed by a store, small sample and the width of the demand range. It says how little we know, not how likely a game is to fail." />
          </Section>
        </>
      )}
      <Section title="Genre and mechanic map" hint="Score from available evidence for each genre and trait seen together in at least 5 games. A dot means not enough data.">
        <GenreMap tax={tax} onPick={(a, b) => set({ genre: a, mechanic: tax.dim(b) === "mechanic" ? b : "", subgenre: tax.dim(b) === "subgenre" ? b : "", loop: tax.dim(b) === "core_loop" ? b : "", theme: "", view: "every", store: "", country: "" })} />
      </Section>
      <Section title="App Store genre lists" hint="A one-week trial reads the US Top Free list of each game genre, five a day.">
        <Pilot />
      </Section>
      {run.data && <Section title="How the score works"><Method version={run.data.config_version} tax={tax} /></Section>}</>}
    </Page>
  );
}

function RunNote({ r }: { r: ScoreRun }) {
  const s = r.stats.status ?? {}, days = r.sources.ranking_history_days?.apple_app_store ?? 0, gl = r.sources.genre_lists;
  const best = [...STATUS_ORDER].reverse().find((k) => s[k]);
  return (
    <div className="space-y-3">
      <Note tone="warn">
        <b>Best status today: {best ? STATUS[best].label : "none"}.</b> We have {days} days of chart history{r.stats.available?.needs === 0 ? " and no player reviews" : ""}. {[r.stats.available?.momentum === 0 && "Trend", r.stats.available?.needs === 0 && "Player needs"].filter(Boolean).join(" and ") || "Nothing"} cannot be measured yet.
        {best === "early_signal" && " Nothing is ready to act on yet."} Scores describe evidence. They are not a chance of success.
      </Note>
      <p className="text-sm text-muted">{num(r.stats.primary)} ideas from {num(r.sources.games_scored)} of {num(r.sources.games)} games with known traits · calculated {date(r.calc_date)}
        {gl && gl.rotations < 1 ? ` · ${gl.genres_read} of ${gl.genres} App Store genre lists read` : ""}</p>
    </div>
  );
}

interface CardExtras { by?: Map<string, Bayes>; order?: Order; cmp: string[]; toggle: (k: string) => void }
function Cards({ rows, run, tax, mine, reload, open, by, order = "original", cmp, toggle }: { rows: Opp[]; run: ScoreRun; tax: Tax; mine?: Mine; reload: () => void; open?: boolean } & CardExtras) {
  const [n, setN] = useState(PAGE);
  const vis = rows.slice(0, n), keys = vis.map((o) => o.opp_key).join("\n");
  const det = useAsync(() => radarApi.details(vis[0]?.run_id ?? run.run_id, vis.map((o) => o.opp_key)), [keys]);
  // details already shown stay while the next page loads
  const [seen, setSeen] = useState<Map<string, Detail>>(new Map());
  useEffect(() => { if (det.data) setSeen((m) => new Map([...m, ...det.data!])); }, [det.data]);
  const lack = vis.map((o) => o.opp_key).filter((k) => !by?.has(k));
  const own = useAsync(() => bayesApi.byKeys(lack), [lack.join("\n")]);
  const est = new Map([...(own.stale ? [] : own.data ?? []).map((b) => [b.opp_key, b] as const), ...(by ?? [])]);
  const ids = [...new Set(vis.flatMap((o) => [...(seen.get(o.opp_key)?.examples.slice(0, 6) ?? []), ...o.comparables.slice(0, 6)]))];
  const games = useGames(ids);
  return (
    <div className="space-y-3">
      {det.error && <Note tone="warn">Some details could not be loaded. <button className="font-semibold text-accent" onClick={det.reload}>Try again</button></Note>}
      <div className="grid gap-3 lg:grid-cols-2">
        {vis.map((o) => <OppCard run={run} key={o.opp_key} o={o} d={seen.get(o.opp_key)} tax={tax} games={games} mine={mine} reload={reload} open={open} b={est.get(o.opp_key)} order={order} cmp={cmp} toggle={toggle} />)}
      </div>
      {rows.length > n && <button className="btn w-full" onClick={() => setN(n + PAGE)}>Show more ({num(rows.length - n)} left)</button>}
    </div>
  );
}

type Games = Map<number, { name: string; icon: string | null }>;
function useGames(ids: number[]): Games {
  const key = ids.join();
  const q = useAsync(async (): Promise<Games> => {
    if (!ids.length) return new Map();
    const [m, c] = await Promise.all([api.meta(ids), api.catalogFor(ids)]);
    const names = new Map(c.map((x) => [x.app_id, x.en_name ?? x.canonical_name]));
    return new Map(ids.map((i) => [i, { name: names.get(i) ?? `Game ${i}`, icon: m.get(i)?.icon ?? null }]));
  }, [key]);
  return q.data ?? new Map();
}
function GameChip({ id, games, extra }: { id: number; games: Games; extra?: string }) {
  const g = games.get(id);
  return (
    <Link to={`/game/${id}`} className="flex max-w-full items-center gap-2 rounded-xl border border-line px-2 py-1.5 text-sm hover:bg-sunken">
      <GameIcon src={g?.icon} name={g?.name ?? "…"} size={28} /><span className="max-w-[9rem] truncate">{g?.name ?? "…"}</span>{extra && <span className="shrink-0 text-xs text-muted">{extra}</span>}
    </Link>
  );
}

function GameChips({ ids }: { ids: number[] }) {
  const games = useGames(ids);
  return <div className="flex flex-wrap gap-2">{ids.map((i) => <GameChip key={i} id={i} games={games} />)}</div>;
}

function OppCard({ run, o, d, tax, games, mine, reload, open, b, order, cmp, toggle }: { run: ScoreRun; o: Opp; d?: Detail; tax: Tax; games: Games; mine?: Mine; reload: () => void; open?: boolean; b?: Bayes; order: Order; cmp: string[]; toggle: (k: string) => void }) {
  const pos = positionOf(o, b, order), chosen = cmp.includes(o.opp_key);
  const [more, setMore] = useState(!!open);
  const mech = [...new Set([...o.items, ...o.traits])].filter((t) => tax.dim(t) === "mechanic" || tax.dim(t) === "subgenre")
    .map(tax.label).filter((l, i, a) => a.findIndex((x) => x.toLowerCase().replace(/s$/, "") === l.toLowerCase().replace(/s$/, "")) === i).slice(0, 4);
  return (
    <Card className={open ? "lg:col-span-2" : ""}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h4 className="text-lg font-semibold leading-snug">{pos ? <span className="text-muted">{pos}. </span> : null}{o.name}</h4>
          <p className="text-sm text-muted">{TYPE[o.opp_type]} · {scopeLabel(o.scope)} · {num(o.n_games)} games{order !== "original" ? ` · ${o.position ? `${o.position}. by points found` : "not ranked by points found"}` : ""}</p>
        </div>
        <div className="flex shrink-0 items-center gap-1"><SourceButton compact target={{ kind: "calc", topic: "opportunity", title: o.name, at: run.published_at, version: `${run.algorithm_version}, settings ${run.config_version}`, facts: [["Based on", `${num(o.n_games)} games in ${scopeLabel(o.scope)}`], ["Evidence found", `${Math.round(o.coverage * 100)}% of what we look for`], ["Not measured", o.missing.length ? o.missing.map((k) => COMPONENTS.find((c) => c.key === k)!.label.toLowerCase()).join(", ") : "nothing"]] }} /><SaveButton o={o} mine={mine} reload={reload} /></div>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <Badge tone={STATUS[o.status].tone}>{STATUS[o.status].label}</Badge>
        <Badge tone={LEVEL[o.confidence].tone}>{LEVEL[o.confidence].label} confidence</Badge>
        {order === "explore" && <Badge tone="warn">Open question, not a finding</Badge>}
        {o.group_size > 1 && <Badge>{o.group_size} similar ideas in one</Badge>}
        {o.provisional_comparison && <Badge tone="warn">Collection still growing</Badge>}
      </div>
      <dl className="mt-3 space-y-0.5 text-sm">
        {o.genres.length > 0 && <Fact k="Genre" v={o.genres.map(tax.label).join(", ")} />}
        {mech.length > 0 && <Fact k="Mechanics" v={mech.join(", ")} />}
        {o.core_loop && <Fact k="Core loop" v={tax.label(o.core_loop)} />}
      </dl>
      <Score o={o} />
      {b?.top && <EstimateLine e={b.top} />}
      <div className="mt-3 grid grid-cols-2 gap-x-5 gap-y-2 sm:grid-cols-3">
        {(["demand", "competition", "momentum", "novelty", "feasibility"] as CompKey[]).map((k) => <Mini key={k} k={k} v={o[k]} />)}
      </div>
      {d ? (
        <>
          <Why title="Why this opportunity?" mark="+" tone="text-up" items={d.why} none="Nothing measured speaks clearly for it yet." max={more ? 99 : 2} />
          <Why title="Why this might fail?" mark="–" tone="text-down" items={d.fail} none="" max={more ? 99 : 2} />
          <div className="mt-3">
            <p className="mb-1.5 text-sm text-muted">{d.examples.length ? "Games in this group" : "Similar games"}</p>
            <div className="flex flex-wrap gap-2">{(d.examples.length ? d.examples : o.comparables).slice(0, more ? 6 : 3).map((i) => <GameChip key={i} id={i} games={games} />)}</div>
          </div>
        </>
      ) : <div className="mt-3 h-24 animate-pulse rounded-xl bg-sunken" />}
      {d?.trend && d.trend.warnings.length > 0 && <div className="mt-3 flex flex-wrap items-center gap-1.5 text-sm"><span className="text-muted">Trend:</span>{d.trend.warnings.map((w) => <Badge key={w} tone={w === "accelerating" || w === "regional" ? "info" : w === "insufficient_history" ? "neutral" : "warn"}>{WARNING_LABEL[w] ?? w}</Badge>)}
        <Help>{d.trend.warnings.includes("insufficient_history") ? `Trend notes need ${d.trend.days_needed} complete chart days; we have ${d.trend.days ?? 0}.` : "From the Trend Radar, App Store in all countries. These notes do not change the score."}</Help></div>}
      {o.missing.length > 0 && <p className="mt-3 text-sm text-muted"><b className="font-semibold text-fg">Not measured:</b> {o.missing.map((k) => COMPONENTS.find((c) => c.key === k)!.label.toLowerCase()).join(", ")}</p>}
      <div className="mt-3 flex gap-2">
        <KeepButton compact kind="opportunity" id={o.opp_key} title={o.name} payload={{ scope: o.scope }} />
        {!open && <button className="btn flex-1" aria-expanded={more} onClick={() => setMore(!more)}>{more ? "Show less" : "Show all the evidence"}</button>}
        <button className="btn" aria-pressed={chosen} disabled={!chosen && cmp.length >= MAX_COMPARE} title={!chosen && cmp.length >= MAX_COMPARE ? `At most ${MAX_COMPARE} ideas` : undefined} onClick={() => toggle(o.opp_key)}>{chosen ? "Added ✓" : "Compare"}</button>
      </div>
      {more && d && <Evidence o={o} d={d} games={games} mine={mine} reload={reload} />}
    </Card>
  );
}
const Fact = ({ k, v }: { k: string; v: ReactNode }) => <div className="flex gap-2"><dt className="w-20 shrink-0 text-muted">{k}</dt><dd className="min-w-0">{v}</dd></div>;

/** Points found so far, and where the full score could end up once everything is measured. */
function Score({ o }: { o: Opp }) {
  return (
    <div className="mt-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <p className="text-sm"><span className="text-2xl font-bold tabular-nums">{n0(o.provisional)}</span> <span className="text-muted">provisional score</span>{" "}
          <Help>The average of what we could measure, 0–100. Parts we could not measure are left out, so treat it as provisional. The full score, once everything is measured, lies between {n0(o.full_low)} and {n0(o.full_high)}. That range comes from missing data; it is not a statistical confidence interval.</Help></p>
        <p className="text-sm tabular-nums text-muted">{n0(o.coverage)}% of evidence</p>
      </div>
      <div className="relative mt-1.5 h-3 overflow-hidden rounded-full bg-sunken" role="img" aria-label={`${n0(o.contribution)} points found; the full score lies between ${n0(o.full_low)} and ${n0(o.full_high)}`}>
        <div className="absolute inset-y-0 bg-accent/25" style={{ left: `${o.full_low}%`, width: `${o.full_high - o.full_low}%` }} />
        <div className="absolute inset-y-0 left-0 bg-accent" style={{ width: `${o.contribution}%` }} />
      </div>
      <p className="mt-1 text-xs text-muted">{n0(o.contribution)} points found · full score between {n0(o.full_low)} and {n0(o.full_high)}</p>
    </div>
  );
}
function Mini({ k, v }: { k: CompKey; v: number | null }) {
  const c = COMPONENTS.find((x) => x.key === k)!;
  return (
    <div>
      <div className="flex justify-between gap-2 text-xs"><span className="text-muted">{c.short}</span><span className="tabular-nums">{v === null ? <span className="text-muted">no data</span> : n0(v)}</span></div>
      {v === null ? <div className="mt-1 h-1.5 rounded-full border border-dashed border-line" /> : <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-sunken"><div className="h-full bg-accent" style={{ width: `${v}%` }} /></div>}
    </div>
  );
}
function Why({ title, mark, tone, items, none, max }: { title: string; mark: string; tone: string; items: string[]; none: string; max: number }) {
  if (!items.length && !none) return null;
  return (
    <div className="mt-3">
      <h5 className="text-sm font-semibold">{title}</h5>
      {items.length ? <ul className="mt-1 space-y-1 text-sm">{items.slice(0, max).map((t) => <li key={t} className="flex gap-2"><span aria-hidden="true" className={`font-bold ${tone}`}>{mark}</span><span>{t}</span></li>)}
        {items.length > max && <li className="text-muted">and {items.length - max} more</li>}</ul> : <p className="mt-1 text-sm text-muted">{none}</p>}
    </div>
  );
}

function Evidence({ o, d, games, mine, reload }: { o: Opp; d: Detail; games: Games; mine?: Mine; reload: () => void }) {
  const cfg = useAsync(async () => { const r = await radarApi.run(); return r ? radarApi.config(r.config_version) : null; }, []);
  const axes = measured(o).map((a) => (a.name === "Low competition" ? { ...a, name: "Few rivals" } : a)), sim = (d.components.comparable?.games as Similar[] | undefined) ?? [];
  const next = STATUS_ORDER.slice(1).find((s) => d.checks.some((c) => c.status === s && !c.ok));
  const feas = d.components.feasibility as { factors?: Record<string, number> };
  return (
    <div className="mt-4 space-y-5 border-t border-line pt-4">
      <div>
        <h5 className="mb-2 font-semibold">Where the points come from</h5>
        <Load q={cfg} rows={2}>{(c) => c ? <Breakdown o={o} d={d} c={c} /> : null}</Load>
      </div>
      <BayesPanel o={o} />
      {axes.length >= 3 && (
        <div>
          <h5 className="font-semibold">Shape of the evidence</h5>
          <div className="h-60 w-full">
            <ResponsiveContainer>
              <RadarChart data={axes} outerRadius="65%">
                <PolarGrid stroke="var(--grid)" /><PolarAngleAxis dataKey="name" tick={{ ...AXIS, fill: "var(--fg)" }} />
                <PolarRadiusAxis domain={[0, 100]} tick={false} axisLine={false} />
                <RadarShape dataKey="value" name="Score" stroke="var(--s1)" strokeWidth={2} fill="var(--s1)" fillOpacity={0.2} dot={{ r: 3, fill: "var(--s1)" }} isAnimationActive={false} />
                <Tooltip {...tooltipStyle} formatter={(v) => [`${n0(Number(v))} of 100`, ""]} separator="" />
              </RadarChart>
            </ResponsiveContainer>
          </div>
          <p className="text-xs text-muted">Only measured parts have an axis. The outer edge is 100.</p>
        </div>
      )}
      <div>
        <h5 className="font-semibold">How solid is this?</h5>
        <ul className="mt-1 space-y-1.5 text-sm">
          {QUALITY_PARTS.map((p) => { const l = o.quality[p.key]?.level ?? "none"; return (
            <li key={p.key} className="flex items-start justify-between gap-3"><span><span className="text-muted">{p.label}</span> <Help>{p.help}</Help><span className="block text-xs text-muted">{qualityFact(o.quality, p.key)}</span></span><Badge tone={LEVEL[l].tone}>{LEVEL[l].label}</Badge></li>); })}
        </ul>
        {o.demand_low !== null && <p className="mt-2 text-sm text-muted">Demand range from resampling its games: {n0(o.demand_low)}–{n0(o.demand_high)} (90%).</p>}
        <p className="mt-1 text-sm text-muted">Charts until {date(d.data_until.charts)}, ratings until {date(d.data_until.ratings)}.</p>
        {o.genre_list_extra > 0 && <p className="mt-1 text-sm text-muted">{num(o.genre_list_extra)} more games of this kind were found in the App Store genre lists. They are not in the score yet.</p>}
      </div>
      {next && (
        <div>
          <h5 className="font-semibold">What is needed for “{STATUS[next].label}”</h5>
          <ul className="mt-1 space-y-0.5 text-sm">{d.checks.filter((c) => c.status === next).map((c) => <li key={c.text} className="flex gap-2"><span aria-label={c.ok ? "met" : "not met"} className={c.ok ? "text-up" : "text-muted"}>{c.ok ? "✓" : "○"}</span><span className={c.ok ? "" : "text-muted"}>{c.text}</span></li>)}</ul>
        </div>
      )}
      {sim.length > 0 && (
        <div>
          <h5 className="font-semibold">Comparable games</h5>
          <p className="text-sm text-muted">The most similar games that are not part of this idea: similar description{sim.some((s) => s.shared.length) ? ", shared traits" : ""} and genre. At most two per publisher.</p>
          <ul className="mt-2 divide-y divide-line text-sm">
            {sim.slice(0, 6).map((s) => (
              <li key={s.game} className="flex flex-wrap items-center justify-between gap-2 py-1.5"><GameChip id={s.game} games={games} />
                <span className="text-xs text-muted">{Math.round(s.similarity * 100)}% similar{s.shared.length ? ` · ${s.shared.slice(0, 2).join(", ")}` : s.same_genre ? " · same genre" : ""} · performance {n0(s.performance)}{s.best_position ? ` · best #${s.best_position}` : ""}</span></li>
            ))}
          </ul>
        </div>
      )}
      {feas.factors && (
        <div>
          <h5 className="font-semibold">What it takes to build</h5>
          <p className="text-sm text-muted">Size {o.feas_scope} · about {o.feas_team} · {DIFFICULTY.find((x) => x.value === difficulty(o))?.label.toLowerCase()} by our effort rules, after your developer profile.</p>
          <div className="mt-1 grid grid-cols-2 gap-x-4 gap-y-1 text-sm">{Object.entries(FEAS_LABEL).map(([k, l]) => (
            <div key={k} className="flex justify-between gap-2"><span className="text-muted">{l}</span><span aria-label={`${feas.factors![k] ?? 0} of 3`} className="tracking-widest">{"●".repeat(feas.factors![k] ?? 0)}<span className="text-line">{"●".repeat(3 - (feas.factors![k] ?? 0))}</span></span></div>))}</div>
        </div>
      )}
      <Countries o={o} />
      <History o={o} />
      {(d.related?.length ?? 0) > 0 && <p className="text-sm text-muted">Nearly the same games: {d.related!.map((r) => `${r.name} (${r.games})`).join(", ")}.</p>}
      <Personal o={o} mine={mine} reload={reload} />
    </div>
  );
}

function Breakdown({ o, d, c }: { o: Opp; d: Detail; c: ScoreConfig }) {
  return (
    <ul className="space-y-2.5 text-sm">
      {COMPONENTS.map((x) => {
        const v = o[x.key], w = c.weights[x.key];
        return (
          <li key={x.key}>
            <div className="flex justify-between gap-3"><span>{x.label} <Help>{x.help}</Help></span>
              <span className="tabular-nums">{v === null ? <span className="text-muted">not measured (weight {w})</span> : <><b>{(v * w / 100).toFixed(1)}</b> <span className="text-muted">of {w} points</span></>}</span></div>
            {v === null ? <p className="text-xs text-muted">{d.components[x.key]?.reason}</p>
              : <div className="mt-1 h-2 rounded-full bg-sunken" style={{ width: `${Math.max(12, w * 4)}%` }}><div className="h-full rounded-full bg-accent" style={{ width: `${v}%` }} /></div>}
          </li>
        );
      })}
      <li className="flex justify-between gap-3 border-t border-line pt-2"><span>Points found</span><span className="tabular-nums"><b>{o.contribution.toFixed(1)}</b> <span className="text-muted">of {n0(o.coverage)} measurable</span></span></li>
    </ul>
  );
}

function Countries({ o }: { o: Opp }) {
  const single = o.opp_type === "trait" || o.opp_type === "theme" || o.opp_type === "genre";
  const q = useAsync(() => (single ? radarApi.countries(o.items) : Promise.resolve([])), [o.opp_key]);
  if (!single) return null;
  return (
    <div>
      <h5 className="font-semibold">Demand by country</h5>
      <Load q={q} rows={2}>
        {(rs) => {
          const apple = rs.filter((r) => r.scope.startsWith("market:apple_app_store:"));
          const ok = apple.filter((r) => r.demand !== null).sort((a, b) => b.demand! - a.demand!);
          if (!ok.length) return <p className="text-sm text-muted">No country has 5 charted games of this kind.</p>;
          return <>
            <HBars data={ok.map((r) => ({ name: countryName(splitMarket(r.scope.slice(7))[1]), value: Math.round(r.demand!) }))} color={() => "var(--s1)"} />
            <p className="text-xs text-muted">App Store only, compared with other groups in the same country. Countries not listed have too few games to measure.</p>
          </>;
        }}
      </Load>
    </div>
  );
}

function History({ o }: { o: Opp }) {
  const q = useAsync(() => radarApi.history(o.opp_key), [o.opp_key]);
  return (
    <div>
      <h5 className="font-semibold">Score over time</h5>
      <Load q={q} rows={2}>
        {(s) => {
          const h = comparableHistory(s);
          if (h.rows.length < 2) return <p className="text-sm text-muted">{h.rows.length ? `One snapshot so far (${date(h.rows[0].calc_date)}). A line appears after the second day.` : "No snapshot yet."}</p>;
          return <>
            <Lines data={h.rows.map((r) => ({ date: r.calc_date, points: r.contribution, coverage: r.coverage }))} domain={[0, 100]}
              series={[{ key: "points", name: "Points found", color: "var(--s1)" }, { key: "coverage", name: "Evidence measured (%)", color: "var(--s2)" }]} />
            <p className="flex flex-wrap gap-x-4 text-xs text-muted">{[["var(--s1)", "Points found"], ["var(--s2)", "Evidence measured (%)"]].map(([c, l]) => <span key={l} className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full" style={{ background: c }} />{l}</span>)}</p>
            <p className="mt-1 text-xs text-muted">Points can rise only because more could be measured: compare both lines.{h.cohortChanged ? " The set of observed games was extended during this period." : ""}{h.other ? ` ${h.other} older snapshots used other rules or weights and are not drawn.` : ""}</p>
            <RangeHistory s={s} />
          </>;
        }}
      </Load>
    </div>
  );
}

function SaveButton({ o, mine, reload }: { o: Opp; mine?: Mine; reload: () => void }) {
  const [busy, setBusy] = useState(false), [err, setErr] = useState("");
  const on = !!mine?.saved.has(o.opp_key);
  return (
    <span className="shrink-0 text-right">
      <button className="icon-btn" disabled={busy || !mine} aria-pressed={on} aria-label={on ? `Remove ${o.name} from saved` : `Save ${o.name}`}
        onClick={async () => { setBusy(true); setErr(""); try { await radarApi.save(o.opp_key, !on); reload(); } catch { setErr("Not saved"); } finally { setBusy(false); } }}>
        <svg viewBox="0 0 24 24" className={`h-6 w-6 ${on ? "text-accent" : "text-muted"}`} fill={on ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M12 17.3l-6.2 3.7 1.6-7L2 9.2l7.1-.6L12 2l2.9 6.6 7.1.6-5.4 4.8 1.6 7z" /></svg>
      </button>
      {err && <span role="alert" className="block text-xs text-down">{err}</span>}
    </span>
  );
}

function Personal({ o, mine, reload }: { o: Opp; mine?: Mine; reload: () => void }) {
  const saved = mine?.notes.get(o.opp_key) ?? "";
  const [text, setText] = useState<string | null>(null), [msg, setMsg] = useState("");
  const act = async (f: () => Promise<void>, ok: string) => { setMsg(""); try { await f(); reload(); setMsg(ok); } catch (e) { setMsg(`Not saved: ${(e as Error).message}`); } };
  return (
    <div>
      <h5 className="font-semibold">Your view</h5>
      <p className="text-sm text-muted">Only you can see this. It never changes a score.</p>
      <div className="mt-2 flex flex-wrap gap-2">{FEEDBACK.map((x) => { const now = mine?.feedback.get(o.opp_key), on = now?.kind === x.key; return (
        <button key={x.key} aria-pressed={on} disabled={!mine} onClick={() => act(() => (on ? radarApi.unreact(now!.id) : radarApi.react(o.opp_key, x.key)), on ? "Taken back." : "Saved. Press again to take it back.")}
          className={`rounded-full border px-3 py-1.5 text-sm ${on ? "border-accent bg-accent/12 font-semibold text-accent" : "border-line hover:border-accent/60"}`}>{x.label}</button>); })}</div>
      <label className="mt-3 block text-sm"><span className="text-muted">Note</span>
        <textarea className="field mt-1 min-h-20 w-full" maxLength={4000} value={text ?? saved} onChange={(e) => setText(e.target.value)} /></label>
      <div className="mt-2 flex items-center gap-3"><button className="btn" disabled={text === null || text === saved} onClick={() => act(async () => { await radarApi.note(o.opp_key, text ?? ""); }, "Note saved.")}>Save note</button>
        <span role="status" className="text-sm text-muted">{msg}</span></div>
    </div>
  );
}

function Dots({ rows, x, y, xl, yl, onPick, picked, note }: {
  rows: Opp[]; x: (o: Opp) => number | null; y: (o: Opp) => number | null; xl: string; yl: string; onPick: (k: string) => void; picked: string | null; note: string;
}) {
  const pts = rows.flatMap((o) => { const a = x(o), b = y(o); return a === null || b === null ? [] : [{ x: a, y: b, z: o.n_games, k: o.opp_key, name: o.name, g: o.quality.sample?.level ?? "low", o }]; });
  if (!pts.length) return <Empty title="Nothing here can be placed on both axes.">The store may have no ranking we can use, or the groups are too small.</Empty>;
  const by = (["high", "medium", "low"] as const).map((g) => ({ g, data: pts.filter((p) => p.g === g) })).filter((b) => b.data.length);
  const span = (k: "x" | "y"): [number, number] => { const v = pts.map((p) => p[k]); return [Math.max(0, Math.floor(Math.min(...v) / 10) * 10 - 5), Math.min(100, Math.ceil(Math.max(...v) / 10) * 10 + 5)]; };
  return (
    <Card>
      <div className="h-[320px] w-full">
        <ResponsiveContainer>
          <ScatterChart margin={{ top: 10, right: 12, bottom: 28, left: 0 }}>
            <CartesianGrid {...GRID} />
            <XAxis type="number" dataKey="x" domain={span("x")} tick={AXIS} tickCount={6} label={{ value: xl, position: "insideBottom", offset: -16, fill: "var(--muted)", fontSize: 12 }} />
            <YAxis type="number" dataKey="y" domain={span("y")} tick={AXIS} tickCount={6} width={36} label={{ value: yl, angle: -90, position: "insideLeft", offset: 12, fill: "var(--muted)", fontSize: 12 }} />
            <ZAxis type="number" dataKey="z" range={[60, 360]} />
            <ReferenceLine x={50} stroke="var(--line)" /><ReferenceLine y={50} stroke="var(--line)" />
            <Tooltip cursor={{ strokeDasharray: "3 3" }} content={({ payload }) => {
              const p = payload?.[0]?.payload as (typeof pts)[number] | undefined;
              return p ? <div className="max-w-60 rounded-xl border border-line bg-panel px-3 py-2 text-[13px] shadow"><div className="font-semibold">{p.name}</div><div>{num(p.z)} games · {yl.replace(" →", "").toLowerCase()} {n0(p.y)} · {xl.replace(" →", "").toLowerCase()} {n0(p.x)}</div><div className="text-muted">{STATUS[p.o.status].label} · {n0(p.o.coverage)}% of evidence</div></div> : null;
            }} />
            {by.map(({ g, data }) => (
              <Scatter key={g} data={data} fill={SAMPLE_COLOR[g]} onClick={(e: { payload?: { k: string } }) => e?.payload && onPick(e.payload.k)} isAnimationActive={false}
                shape={(p: { cx?: number; cy?: number; size?: number; payload?: { k: string } }) => { const on = p.payload?.k === picked; return <circle cx={p.cx} cy={p.cy} r={Math.max(5, Math.sqrt((p.size ?? 60) / Math.PI)) + (on ? 3 : 0)} fill={SAMPLE_COLOR[g]} fillOpacity={on ? 1 : 0.7} stroke={on ? "var(--fg)" : "var(--panel)"} strokeWidth={2} style={{ cursor: "pointer" }} />; }} />
            ))}
          </ScatterChart>
        </ResponsiveContainer>
      </div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
        {by.map(({ g, data }) => <span key={g} className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full" style={{ background: SAMPLE_COLOR[g] }} />{LEVEL[g].label} sample size ({data.length})</span>)}
        <span>Dot size = number of games</span>{rows.length > pts.length && <span>{rows.length - pts.length} ideas could not be placed</span>}
      </div>
      <p className="mt-2 text-xs text-muted">{note}</p>
      <details className="mt-3 text-sm"><summary className="cursor-pointer text-muted">Show as a list</summary>
        <ul className="mt-2 divide-y divide-line">{[...pts].sort((a, b) => b.y - a.y).slice(0, 40).map((p) => <li key={p.k} className="flex flex-wrap justify-between gap-2 py-1.5"><button className="min-w-0 text-left underline-offset-2 hover:underline" onClick={() => onPick(p.k)}>{p.name}</button><span className="tabular-nums text-muted">{n0(p.y)} / {n0(p.x)}</span></li>)}</ul></details>
    </Card>
  );
}

function GenreMap({ tax, onPick }: { tax: Tax; onPick: (genre: string, trait: string) => void }) {
  const q = useAsync(() => radarApi.genreTraits(), []);
  return (
    <Load q={q} rows={4} empty={(d) => (d.length ? null : <Empty title="No genre and trait pair has enough games yet." />)}>
      {(d) => {
        const cell = new Map<string, Opp>(), gc = new Map<string, number>(), tc = new Map<string, number>();
        for (const o of d) {
          const ge = o.items.find((x) => x.startsWith("genre_")), t = o.items.find((x) => !x.startsWith("genre_"));
          if (!ge || !t || o.n_games < 5) continue;
          cell.set(`${ge}|${t}`, o); gc.set(ge, (gc.get(ge) ?? 0) + 1); tc.set(t, (tc.get(t) ?? 0) + 1);
        }
        const top = (m: Map<string, number>, n: number) => [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, n).map((x) => x[0]);
        const rows = top(gc, 10), cols = top(tc, 12), byLabel = new Map(rows.map((r) => [tax.label(r), r]));
        return <Card>
          <Heatmap rows={[...byLabel.keys()]} cols={cols} label={tax.label} value={(r, c) => { const o = cell.get(`${byLabel.get(r)}|${c}`); return o && o.demand !== null ? o.provisional : null; }}
            fmt={(v) => String(Math.round(v))} onPick={(r, c) => onPick(byLabel.get(r)!, c)} />
          <p className="mt-2 text-xs text-muted">Darker = higher score from available evidence. Only pairs with measured demand are filled. Tap a cell to see the idea.</p>
        </Card>;
      }}
    </Load>
  );
}

function Pilot() {
  const q = useAsync(() => radarApi.rotation(), []);
  return (
    <Load q={q} rows={2}>
      {(r) => {
        const read = r.filter((x) => x.readings > 0), rot = Math.min(...r.map((x) => x.readings), 99);
        return <Card>
          <Progress value={read.length} max={r.length} label="Genre lists read at least once" />
          <p className="mt-3 text-sm">{read.length < r.length
            ? "Until every list was read once, games we only know from these lists are left out of all scores. Otherwise the genres read first would look as if they were growing."
            : `Every list was read at least once (${rot} full ${rot === 1 ? "round" : "rounds"}). Games found here now count as competitors, never as chart positions.`}</p>
          <p className="mt-1 text-sm text-muted">A game we find here is new to us, not newly released. Genre ranks are never mixed with the general charts.</p>
          <details className="mt-3 text-sm"><summary className="cursor-pointer text-muted">Show each genre</summary>
            <ul className="mt-2 divide-y divide-line">{r.map((x) => <li key={x.list_id} className="flex flex-wrap justify-between gap-2 py-1.5"><span>{x.genre_name}</span>
              <span className="text-muted">{x.readings ? `first read ${date(x.first_collected)} · read ${x.readings}× · ${num(x.new_games)} games new to us` : x.failures ? "refused so far" : "not read yet"}</span></li>)}</ul></details>
        </Card>;
      }}
    </Load>
  );
}

function Method({ version, tax }: { version: number; tax: Tax }) {
  const q = useAsync(async () => { const [c, last, can] = await Promise.all([radarApi.config(version), radarApi.latestConfig(), intelApi.canReview()]); return { c, last, can }; }, [version]);
  return (
    <Load q={q} rows={3}>
      {({ c, last, can }) => !c ? null : (
        <Card>
          <p className="text-sm">Each part gets 0–100 points, compared with similar groups, and counts by its weight. The weights are a starting guess, not learned from data. A part we cannot measure keeps its weight and lowers the evidence share; it is never filled in.</p>
          <div className="mt-3"><HBars data={COMPONENTS.map((x) => ({ name: x.short, value: c.weights[x.key] }))} color={() => "var(--s1)"} unit="%" /></div>
          <dl className="mt-3 space-y-1.5 text-sm">{STATUS_ORDER.map((s) => <div key={s} className="sm:flex sm:gap-3"><dt className="w-48 shrink-0 font-semibold">{STATUS[s].label}</dt><dd className="text-muted">{STATUS[s].help}</dd></div>)}</dl>
          {last && last.version !== c.version && <p className="mt-3 text-sm text-muted">New weights (version {last.version}) are saved and will be used from the next calculation.</p>}
          {can && last && <Settings key={last.version} last={last} tax={tax} reload={q.reload} />}
        </Card>
      )}
    </Load>
  );
}

function Settings({ last, tax, reload }: { last: ScoreConfig; tax: Tax; reload: () => void }) {
  const [w, setW] = useState(last.weights), [msg, setMsg] = useState("");
  const sum = COMPONENTS.reduce((s, c) => s + (Number.isFinite(w[c.key]) ? w[c.key] : 0), 0);
  const prof = useAsync(() => radarApi.profile(), []);
  const [edit, setEdit] = useState<Profile | null>(null);
  const p = edit ?? prof.data ?? {};
  const tx = useAsync(() => intelApi.taxonomy(), []);
  const go = async (f: () => Promise<unknown>, ok: string) => { setMsg(""); try { await f(); setMsg(ok); reload(); } catch (e) { setMsg(`Not saved: ${(e as Error).message}`); } };
  return (
    <details className="mt-4 text-sm">
      <summary className="cursor-pointer font-semibold text-accent">Change weights or your developer profile</summary>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">{COMPONENTS.map((c) => (
        <label key={c.key} className="text-muted">{c.short}<input type="number" min={0} max={100} className="field mt-1 w-full" value={Number.isFinite(w[c.key]) ? w[c.key] : ""} onChange={(e) => setW({ ...w, [c.key]: e.target.value === "" ? NaN : Number(e.target.value) })} /></label>))}</div>
      <div className="mt-2 flex flex-wrap items-center gap-3"><button className="btn" disabled={!weightsOk(w) || COMPONENTS.every((c) => w[c.key] === last.weights[c.key])} onClick={() => go(() => radarApi.addConfig(w, "Changed on the dashboard"), "Saved. Used from the next daily calculation.")}>Save as a new version</button>
        <span className={sum === 100 ? "text-muted" : "text-down"}>Total {sum}{sum === 100 ? "" : " (must be 100)"}</span></div>
      <h5 className="mt-4 font-semibold">Developer profile</h5>
      <label className="mt-1 flex items-center gap-2"><input type="checkbox" checked={!!p.asset_reuse} disabled={!prof.data} onChange={(e) => setEdit({ ...p, asset_reuse: e.target.checked })} />I can reuse ready-made art and animation</label>
      <p className="mt-2 text-muted">Mechanics I have built before (these count as easier):</p>
      <div className="mt-1 flex flex-wrap gap-1.5">{(p.experience ?? []).map((t) => <button key={t} className="rounded-full border border-line px-2.5 py-1" aria-label={`Remove ${tax.label(t)}`} onClick={() => setEdit({ ...p, experience: p.experience!.filter((x) => x !== t) })}>{tax.label(t)} ×</button>)}</div>
      <div className="mt-2 max-w-xs"><Select label="Add a mechanic" value="" onChange={(t) => t && setEdit({ ...p, experience: [...new Set([...(p.experience ?? []), t])] })}>
        <option value="">Choose…</option>{(tx.data ?? []).filter((t) => (t.dimension === "mechanic" || t.dimension === "subgenre") && !(p.experience ?? []).includes(t.attr_key)).map((t) => <option key={t.attr_key} value={t.attr_key}>{t.label}</option>)}</Select></div>
      <div className="mt-2 flex items-center gap-3"><button className="btn" disabled={!edit} onClick={() => go(async () => { await radarApi.saveProfile({ asset_reuse: !!p.asset_reuse, experience: p.experience ?? [] }); setEdit(null); prof.reload(); }, "Profile saved. Used from the next daily calculation.")}>Save profile</button><span role="status" className="text-muted">{msg}</span></div>
    </details>
  );
}
