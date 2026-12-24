import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { appleList, COMPARABLE, compare, places, REGIONS, useAtlas, type Atlas, type G, type Region, type Trust } from "../lib/atlas";
import { must } from "../lib/data";
import { countryName, date, flag, num } from "../lib/format";
import { useQuery } from "../lib/query";
import { db } from "../lib/supabase";
import { useTaxonomy, type Tax } from "../lib/taxonomy";
import { FindGame, GameList } from "../components/Games";
import { SourceButton } from "../components/SourceInspector";
import { About } from "../components/viz/ChartCard";
import { WorldMap } from "../components/viz/WorldMap";
import { Card, Chips, Empty, ErrorBox, Loading, Note, Page, Select } from "../components/ui";

const APPLE = ["tr", "us", "gb", "de", "fr", "es", "it", "jp", "kr", "cn"], ANDROID_ONLY = ["in", "br"];
const SHOWS = [["genre", "A genre"], ["trait", "A mechanic or theme"], ["game", "One game"], ["idea", "Opportunity points"], ["coverage", "What we know"], ["trend", "Change over time"]] as const;
type Show = (typeof SHOWS)[number][0];
const LISTS = { both: { label: "Top Free and Top Grossing", types: [...COMPARABLE] as string[] }, free: { label: "Top Free", types: ["top_free"] }, grossing: { label: "Top Grossing", types: ["top_grossing"] } };
const DIMS = ["mechanic", "subgenre", "core_loop", "setting"], DIM_LABEL: Record<string, string> = { mechanic: "Mechanics", subgenre: "Subgenres", core_loop: "Core loops", setting: "Themes" };
const pc = (v: number) => `${v > 0 && v < 0.01 ? "<1" : Math.round(v * 100)}%`;

export default function Regions() {
  const q = useAtlas(), tax = useTaxonomy();
  return (
    <Page title="World Map" subtitle="What each country has on its App Store lists. Only the countries we read, not the whole world.">
      {q.error && !q.data ? <ErrorBox error={q.error} retry={q.reload} /> : q.data === undefined || !tax.ready ? <Loading rows={6} retry={q.reload} />
        : !q.data ? <Empty icon="regions" title="The map is not ready yet">It is prepared by the daily analysis.</Empty> : <View a={q.data} tax={tax} />}
    </Page>
  );
}

function View({ a, tax }: { a: Atlas; tax: Tax }) {
  const [sp, setSp] = useSearchParams();
  const set = (o: Record<string, string>) => setSp((p) => { const n = new URLSearchParams(p); for (const [k, v] of Object.entries(o)) if (v) n.set(k, v); else n.delete(k); return n; }, { replace: true });
  const home = APPLE.includes(sp.get("compare") ?? "") ? sp.get("compare")! : null;
  return (
    <>
      <Chips label="View" value={home ? "compare" : "map"} onChange={(v) => set({ compare: v === "compare" ? "tr" : "" })} options={[{ value: "map", label: "World map" }, { value: "compare", label: `${countryName(home ?? "tr")} against others` }]} />
      {home ? <Against a={a} tax={tax} home={home} sp={sp} set={set} /> : <MapView a={a} tax={tax} sp={sp} set={set} />}
    </>
  );
}
interface P { a: Atlas; tax: Tax; sp: URLSearchParams; set: (o: Record<string, string>) => void }
const listsOf = (sp: URLSearchParams) => LISTS[(sp.get("list") ?? "both") as keyof typeof LISTS] ?? LISTS.both;
function Lists({ sp, set }: Pick<P, "sp" | "set">) { return <Select label="Lists" value={sp.get("list") ?? "both"} onChange={(v) => set({ list: v === "both" ? "" : v })}>{Object.entries(LISTS).map(([k, l]) => <option key={k} value={k}>{l.label}</option>)}</Select>; }
function Trusts({ trust, set }: { trust: Trust; set: P["set"] }) { return <Select label="Traits to trust" value={trust} onChange={(v) => set({ trust: v === "sure" ? v : "" })}><option value="all">Also AI suggestions</option><option value="sure">Store or checked only</option></Select>; }

/** Traits that appear on App Store lists, most common first. */
function useTraits(a: Atlas, tax: Tax, trust: Trust) {
  return useMemo(() => { const n = new Map<string, number>(); for (const g of a.games) if (g.markets.some((m) => m.startsWith("apple_app_store"))) for (const t of trust === "sure" ? g.sure : g.all) n.set(t, (n.get(t) ?? 0) + 1); return [...n].sort((x, y) => y[1] - x[1]).map(([t]) => ({ t, dim: tax.dim(t) ?? "" })); }, [a, tax, trust]);
}
function TraitOptions({ traits, tax }: { traits: { t: string; dim: string }[]; tax: Tax }) {
  return <>{DIMS.map((d) => <optgroup key={d} label={DIM_LABEL[d]}>{traits.filter((x) => x.dim === d).sort((x, y) => tax.label(x.t).localeCompare(tax.label(y.t))).map((x) => <option key={x.t} value={x.t}>{tax.label(x.t)}</option>)}</optgroup>)}</>;
}

function MapView({ a, tax, sp, set }: P) {
  const show = (SHOWS.some((s) => s[0] === sp.get("show")) ? sp.get("show") : "genre") as Show, trust: Trust = sp.get("trust") === "sure" ? "sure" : "all", cc = sp.get("country") ?? "tr", lists = listsOf(sp);
  const traits = useTraits(a, tax, trust), genres = traits.filter((x) => x.dim === "genre"), others = traits.filter((x) => DIMS.includes(x.dim));
  const ideas = useQuery("region-ideas", async () => must(await db().from("opportunities_latest").select("opp_key,scope,items,contribution,coverage").like("scope", "market:apple_app_store:%").limit(1000)) as { opp_key: string; scope: string; items: string[]; contribution: number | null; coverage: number }[], { enabled: show === "idea", ttlMs: 30 * 60_000 });
  const ideaTraits = useMemo(() => [...new Set((ideas.data ?? []).filter((i) => i.items.length === 1).map((i) => i.items[0]))].sort((x, y) => tax.label(x).localeCompare(tax.label(y))), [ideas.data, tax]);
  const wanted = sp.get("pick") ?? "", pick = show === "genre" ? (genres.some((g) => g.t === wanted) ? wanted : genres[0]?.t ?? "") : show === "trait" ? (others.some((g) => g.t === wanted) ? wanted : others[0]?.t ?? "") : show === "idea" ? (ideaTraits.includes(wanted) ? wanted : ideaTraits[0] ?? "") : "";
  const game = show === "game" ? a.byId.get(Number(sp.get("game"))) ?? null : null;
  const [focus, setFocus] = useState<"world" | "europe">("world");
  const best = (c: string) => { let r: number | null = null; for (const t of lists.types) { const p = a.lists.get(appleList(c, t))?.places.find((x) => x.game === game); if (p && (r === null || p.rank < r)) r = p.rank; } return r; };
  const row = (c: string): { v: number | null; text: string; dark: number; note: string } => {
    const none = (note: string) => ({ v: null, text: "No data", dark: 0, note });
    if (ANDROID_ONLY.includes(c)) return none("We read only Google's editorial pages here, which are not rankings.");
    const ids = lists.types.map((t) => appleList(c, t)), have = ids.filter((i) => a.lists.has(i));
    if (!have.length) return none("No complete list yet.");
    if (show === "genre" || show === "trait") { const p = places(a, ids, pick, trust); return p.n ? { v: p.k / p.n, text: pc(p.k / p.n), dark: 0, note: `${p.k} of ${p.n} places${p.unknown ? `; ${p.unknown} more with unknown ${show === "genre" ? "genre" : "traits"}` : ""}` } : none("No game with known traits."); }
    if (show === "game") { if (!game) return none("Pick a game."); const r = best(c); return r === null ? { v: 0, text: "Not on the list", dark: 0, note: "Not among the places we read. It may still be sold here." } : { v: 101 - Math.min(100, r), text: `#${r}`, dark: (101 - Math.min(100, r)) / 100, note: "Best place on the chosen lists" }; }
    if (show === "idea") { const i = ideas.data?.find((x) => x.scope === `market:apple_app_store:${c}` && x.items.length === 1 && x.items[0] === pick); return i && i.contribution !== null ? { v: i.contribution, text: `${Math.round(i.contribution)} points`, dark: 0, note: `${Math.round(i.coverage)}% of the evidence is there` } : none("Too few games here to score it."); }
    const p = places(a, ids, "-", "all"); return { v: p.n / Math.max(1, p.n + p.unknown), text: pc(p.n / Math.max(1, p.n + p.unknown)), dark: 0, note: `${p.n} of ${p.n + p.unknown} places have a game with known traits, on ${have.length} list${have.length === 1 ? "" : "s"}` };
  };
  const rows = [...APPLE, ...ANDROID_ONLY].map((c) => ({ c, ...row(c) })), by = new Map(rows.map((r) => [r.c, r])), max = Math.max(1e-9, ...rows.map((r) => r.v ?? 0));
  const title = show === "genre" || show === "trait" ? `Share of places held by ${tax.label(pick)}` : show === "game" ? (game ? `${game.name}: best place` : "Pick a game") : show === "idea" ? `Opportunity points for ${tax.label(pick)}` : "Places whose game has known traits";
  return (
    <>
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <Select label="Show" value={show} onChange={(v) => set({ show: v === "genre" ? "" : v, pick: "" })}>{SHOWS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
        {show === "genre" && <Select label="Genre" value={pick} onChange={(v) => set({ pick: v })}>{genres.map((g) => <option key={g.t} value={g.t}>{tax.label(g.t)}</option>)}</Select>}
        {show === "trait" && <Select label="Which one" value={pick} onChange={(v) => set({ pick: v })}><TraitOptions traits={others} tax={tax} /></Select>}
        {show === "idea" && <Select label="Which one" value={pick} onChange={(v) => set({ pick: v })}>{ideaTraits.map((t) => <option key={t} value={t}>{tax.label(t)}</option>)}</Select>}
        {show === "game" && <FindGame games={a.games} label="Which game" onPick={(id) => set({ game: String(id) })} />}
        {show !== "trend" && show !== "idea" && <Lists sp={sp} set={set} />}
        {(show === "genre" || show === "trait") && <Trusts trust={trust} set={set} />}
      </div>
      {show === "trend" ? <Empty icon="clock" title="Change over time cannot be measured yet">A country needs at least 14 complete days of lists before we speak of a direction. <Link className="link" to="/trend-radar">See when each result starts</Link></Empty>
        : show === "idea" && ideas.error && !ideas.data ? <ErrorBox error={ideas.error} retry={ideas.reload} /> : show === "idea" && !ideas.data ? <Loading rows={5} /> : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]">
          <div className="min-w-0 space-y-4">
            <Card title={title} action={<SourceButton compact target={{ kind: "calc", topic: show === "idea" ? "opportunity" : "regions", title, at: a.at }} />}>
              <WorldMap focus={focus} value={(c) => by.get(c)?.v ?? null} show={() => ""} selected={cc} onPick={(c) => set({ country: c })} label={(c) => `${countryName(c)}: ${by.get(c)?.text ?? "No data"}`} missing="" strength={(v) => (show === "game" ? v / 100 : v / max)} />
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                <span className="flex flex-wrap items-center gap-x-3 gap-y-1"><span className="flex items-center gap-1"><i className="inline-block h-3 w-4 rounded-sm" style={{ background: "var(--q2)" }} /><i className="inline-block h-3 w-4 rounded-sm" style={{ background: "var(--q7)" }} />{show === "game" ? "low to high place" : "less to more"}</span><span className="flex items-center gap-1"><i className="hatch inline-block h-3 w-4 rounded-sm border border-line" />no data</span><span className="flex items-center gap-1"><i className="inline-block h-3 w-4 rounded-sm border border-line bg-sunken" />not read</span></span>
                <Chips label="Map area" value={focus} onChange={(v) => setFocus(v as "world")} options={[{ value: "world", label: "World" }, { value: "europe", label: "Europe" }]} />
              </div>
            </Card>
            <Card title="The same as a table" pad={false}>
              <ul className="divide-y divide-line text-sm">{[...rows].sort((x, y) => (y.v ?? -1) - (x.v ?? -1)).map((r) => <li key={r.c}><button type="button" aria-pressed={cc === r.c} onClick={() => set({ country: r.c })} className={`flex w-full items-center gap-3 px-4 py-2 text-left hover:bg-sunken ${cc === r.c ? "bg-sunken" : ""}`}><span className="min-w-0 flex-1"><b className="block font-semibold">{flag(r.c)} {countryName(r.c)}</b><span className="text-xs text-muted">{r.note}</span></span><span className={`shrink-0 tabular-nums ${r.v === null ? "text-muted" : "font-semibold"}`}>{r.text}</span></button></li>)}</ul>
            </Card>
          </div>
          <aside className="min-w-0"><Country a={a} tax={tax} cc={cc} trust={trust} types={lists.types} pick={show === "genre" || show === "trait" ? pick : ""} /></aside>
        </div>)}
      <ChineseStores a={a} tax={tax} pick={show === "genre" || show === "trait" ? pick : ""} trust={trust} />
      <Notes a={a} />
    </>
  );
}

function Country({ a, tax, cc, trust, types, pick }: { a: Atlas; tax: Tax; cc: string; trust: Trust; types: string[]; pick: string }) {
  if (ANDROID_ONLY.includes(cc)) return <Card title={`${flag(cc)} ${countryName(cc)}`}><p className="text-sm">We read Google Play's own collections here. They are picked by Google, so they say nothing about what most people play.</p><Link className="link text-sm" to={`/play?country=${cc}`}>See Google Play in {countryName(cc)}</Link></Card>;
  const ids = types.map((t) => appleList(cc, t)).filter((i) => a.lists.has(i)), first = ids[0] && a.lists.get(ids[0]);
  const count = new Map<string, number>(); let known = 0, places_ = 0;
  for (const i of ids) for (const p of a.lists.get(i)!.places) { places_++; if (p.game.known) known++; for (const t of trust === "sure" ? p.game.sure : p.game.all) count.set(t, (count.get(t) ?? 0) + 1); }
  const top = (f: (d: string) => boolean, n: number) => [...count].filter(([t]) => f(tax.dim(t) ?? "")).sort((x, y) => y[1] - x[1]).slice(0, n);
  const games = first ? first.places.filter((p) => !pick || (trust === "sure" ? p.game.sure : p.game.all).has(pick)).map((p) => p.game) : [], rank = new Map(first ? first.places.map((p) => [p.game.id, p.rank]) : []);
  const Rows = ({ l, of }: { l: [string, number][]; of: number }) => <ul className="mt-1 space-y-1 text-sm">{l.map(([t, n]) => <li key={t} className="grid grid-cols-[8.5rem_1fr_2.5rem] items-center gap-2"><span className="truncate">{tax.label(t)}</span><span className="h-2 rounded-full bg-sunken"><span className="block h-2 rounded-full" style={{ width: `${(n / of) * 100}%`, background: "var(--q5)" }} /></span><span className="text-right tabular-nums text-muted">{pc(n / of)}</span></li>)}</ul>;
  return (
    <Card title={`${flag(cc)} ${countryName(cc)}`}>
      {!first ? <p className="text-sm text-muted">No complete list yet.</p> : <>
        <p className="text-xs text-muted">{ids.length} list{ids.length === 1 ? "" : "s"}, {places_} places, read {date(first.at)}. Shares count places, not downloads.</p>
        <h3 className="mt-3 text-sm font-semibold">Genres</h3><Rows l={top((d) => d === "genre", 6)} of={places_} />
        <h3 className="mt-3 text-sm font-semibold">Mechanics and themes</h3><Rows l={top((d) => d === "mechanic" || d === "setting", 6)} of={Math.max(1, known)} />
        <p className="mt-1 text-xs text-muted">Of the {known} places whose game has known traits.</p>
        <h3 className="mb-1 mt-3 text-sm font-semibold">{pick ? `${tax.label(pick)} on ` : ""}{types[0] === "top_grossing" ? "Top Grossing" : "Top Free"}</h3>
        <GameList key={cc + pick + types[0]} games={games} step={5} sub={(g) => `#${rank.get(g.id)} · ${g.dev ?? "Developer not known"}`} empty="None of its games has it, as far as we know." />
        <p className="mt-2 flex flex-wrap gap-x-3 text-sm"><Link className="link" to={`/rankings?country=${cc}`}>Open the full lists</Link><Link className="link" to={`/regions?compare=${cc}`}>Compare it with others</Link></p>
      </>}
    </Card>
  );
}

function ChineseStores({ a, tax, pick, trust }: { a: Atlas; tax: Tax; pick: string; trust: Trust }) {
  const stores = [["taptap_cn", "TapTap"], ["xiaomi_cn", "Xiaomi"], ["9game_cn", "9Game"]] as const;
  return (
    <Card title="Android stores in China">
      <p className="text-sm text-muted">Three stores, each with its own way of ranking. They are never added to the map, and none of them stands for all of China.</p>
      <ul className="mt-2 grid gap-3 sm:grid-cols-3">{stores.map(([s, l]) => { const ids = [...a.lists.keys()].filter((k) => k.startsWith(`${s}:`)); const p = pick ? places(a, ids, pick, trust) : null, n = ids.reduce((x, i) => x + a.lists.get(i)!.places.length, 0); return (
        <li key={s} className="rounded-xl border border-line p-3 text-sm"><b>{l}</b><p className="text-muted">{ids.length ? `${ids.length} list${ids.length === 1 ? "" : "s"}, ${n} places` : "No complete list yet"}</p>{p && ids.length > 0 && <p>{p.n >= 20 ? <>{tax.label(pick)}: <b className="tabular-nums">{pc(p.k / p.n)}</b> <span className="text-muted">({p.k} of {p.n})</span></> : <span className="text-muted">Too few places with a known value to give a share.</span>}</p>}</li>); })}</ul>
    </Card>
  );
}

function Against({ a, tax, home, sp, set }: P & { home: string }) {
  const trust: Trust = sp.get("trust") === "sure" ? "sure" : "all", lists = listsOf(sp), against = (sp.get("with") ?? (home === "us" ? "eu" : "us")) as Region, region = REGIONS[against] ?? REGIONS.eu, others = region.countries.filter((c) => c !== home);
  const kind = sp.get("kind") ?? "genre", traits = useTraits(a, tax, trust), use = useMemo(() => traits.filter((t) => (kind === "genre" ? t.dim === "genre" : kind === "mechanic" ? t.dim === "mechanic" || t.dim === "subgenre" : t.dim === "core_loop" || t.dim === "setting")).map((t) => t.t), [traits, kind]);
  const all = useMemo(() => compare(a, home, others, use, trust, lists.types).filter((d) => d.k + d.k2 >= 3).sort((x, y) => Number(y.clear) - Number(x.clear) || Math.abs(y.diff) - Math.abs(x.diff)), [a, home, others.join(), use, trust, lists]);
  const [n, setN] = useState(12), max = Math.max(0.01, ...all.map((d) => Math.max(d.share, d.share2))), open = sp.get("trait"), clear = all.filter((d) => d.clear), name = countryName(home);
  const only = useMemo(() => { const there = new Set<G>(); for (const c of others) for (const t of lists.types) a.lists.get(appleList(c, t))?.places.forEach((p) => there.add(p.game)); const mine = new Map<G, number>(); for (const t of lists.types) a.lists.get(appleList(home, t))?.places.forEach((p) => { if (!there.has(p.game)) mine.set(p.game, Math.min(p.rank, mine.get(p.game) ?? 9999)); }); return [...mine].sort((x, y) => x[1] - y[1]); }, [a, home, others.join(), lists]);
  const rank = new Map(only.map(([g, r]) => [g.id, r]));
  return (
    <>
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <Select label="Country" value={home} onChange={(v) => set({ compare: v })}>{APPLE.map((c) => <option key={c} value={c}>{countryName(c)}</option>)}</Select>
        <Select label="Against" value={against} onChange={(v) => set({ with: v })}>{(Object.keys(REGIONS) as Region[]).filter((r) => REGIONS[r].countries.some((c) => c !== home)).map((r) => <option key={r} value={r}>{REGIONS[r].label}</option>)}</Select>
        <Lists sp={sp} set={set} /><Trusts trust={trust} set={set} />
      </div>
      <Chips label="What to compare" value={kind} onChange={(v) => set({ kind: v === "genre" ? "" : v, trait: "" })} options={[{ value: "genre", label: "Genres" }, { value: "mechanic", label: "Mechanics" }, { value: "loop", label: "Core loops and themes" }]} />
      <Note>{region.note}{others.length < region.countries.length ? ` ${name} itself is left out of the group.` : ""} Same kinds of App Store lists on both sides.</Note>
      <Card title={`${name} and ${region.label}`} action={<SourceButton compact target={{ kind: "calc", topic: "regions", title: `${name} against ${region.label}`, at: a.at }} />}>
        <p className="text-sm">{clear.length ? <>{clear.length} of {all.length} differ clearly. The largest: <b>{tax.label(clear[0].trait)}</b> holds {pc(clear[0].share)} of the places in {name} and {pc(clear[0].share2)} in {region.label}.</> : all.length ? "No difference is large enough to be sure of on these lists." : "Nothing to compare: too few games with known values."}</p>
        <p className="mt-2 flex gap-4 text-xs text-muted" aria-hidden="true"><span className="flex items-center gap-1.5"><i className="h-3 w-3 rounded-full" style={{ background: "var(--s1)" }} />{name}</span><span className="flex items-center gap-1.5"><i className="h-3 w-3 rounded-sm border-2" style={{ borderColor: "var(--s2)" }} />{region.label}</span></p>
        <ul className="mt-2 divide-y divide-line">{all.slice(0, n).map((d) => <li key={d.trait}>
          <button type="button" aria-expanded={open === d.trait} onClick={() => set({ trait: open === d.trait ? "" : d.trait })} className="grid w-full grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 py-2 text-left hover:bg-sunken sm:grid-cols-[11rem_1fr_9rem]">
            <span className="text-sm font-semibold">{tax.label(d.trait)}</span>
            <span className="relative order-3 col-span-2 h-5 sm:order-none sm:col-span-1" aria-hidden="true"><i className="absolute inset-x-0 top-1/2 h-px bg-line" /><i className="absolute top-1/2 h-1 -translate-y-1/2 rounded" style={{ left: `${(Math.min(d.share, d.share2) / max) * 96}%`, width: `${(Math.abs(d.diff) / max) * 96}%`, background: d.clear ? "var(--muted)" : "var(--line)" }} /><i className="absolute top-1/2 h-3 w-3 -translate-y-1/2 rounded-sm border-2 bg-panel" style={{ left: `${(d.share2 / max) * 96}%`, borderColor: "var(--s2)" }} /><i className="absolute top-1/2 h-3 w-3 -translate-y-1/2 rounded-full" style={{ left: `${(d.share / max) * 96}%`, background: "var(--s1)" }} /></span>
            <span className="text-right text-sm tabular-nums">{pc(d.share)} <span className="text-muted">against {pc(d.share2)}</span><span className="block text-xs text-muted">{d.clear ? (d.diff > 0 ? "▲ clearly more" : "▼ clearly less") : "too close to call"}</span></span>
          </button>
          {open === d.trait && <div className="pb-3 text-sm"><p>{d.k} of {d.n} places in {name}. The difference is probably between {Math.round(d.low * 100)} and {Math.round(d.high * 100)} percentage points (90% range).</p><div className="mt-2 grid gap-4 sm:grid-cols-2"><div><h3 className="font-semibold">In {name}</h3><GameList games={[...places(a, lists.types.map((t) => appleList(home, t)), d.trait, trust).games]} step={4} /></div><div><h3 className="font-semibold">In {region.label}</h3><GameList games={[...places(a, others.flatMap((c) => lists.types.map((t) => appleList(c, t))), d.trait, trust).games]} step={4} /></div></div></div>}
        </li>)}</ul>
        {all.length > n && <button type="button" className="mt-2 min-h-10 text-sm font-semibold text-accent" onClick={() => setN(n + 20)}>Show more ({all.length - n} left)</button>}
      </Card>
      <Card title={`On ${name}'s lists, not on the others'`}><p className="mb-1 text-sm text-muted">{num(only.length)} games. They may be sold in the other countries too, only outside the places we read.</p><GameList key={home + against + (sp.get("list") ?? "")} games={only.map(([g]) => g)} sub={(g) => `#${rank.get(g.id)} · ${g.dev ?? "Developer not known"}`} /></Card>
      <Notes a={a} />
    </>
  );
}

function Notes({ a }: { a: Atlas }) {
  return (
    <Card><p className="text-sm text-muted">Newest complete lists, prepared {date(a.at)}.</p>
      <About title="About this page" explain={{
        shows: "How many places on a country's App Store lists belong to games of one kind, or where one game stands.",
        interpret: "Compare countries on the same lists only. A larger share means more games of that kind on the list, not more money.",
        how: "Places held by games with the trait, divided by the places whose game has a known value. In a group of countries every country counts the same. A difference is called clear when its 90% range does not include zero and at least five places stand behind it.",
        why: "A kind of game that does well elsewhere and is missing at home is worth a question, and so is the reverse.",
        limits: "We read 10 App Stores, not the world. India and Brazil have only Google's editorial pages. Many lists share the same games, so the ranges are a guide, not proof. Games with unknown traits are left out and counted next to each number.",
        sources: "Apple's Top Free and Top Grossing lists. The Chinese Android stores stay on their own.",
        next: <>Take one clear difference and look at its games on both sides, then at the <Link className="link" to="/market-gaps">Market Gaps</Link>.</> }} /></Card>
  );
}
