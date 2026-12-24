import { useMemo, useState } from "react";
import { REGIONS, useAtlas } from "../lib/atlas";
import { must } from "../lib/data";
import { db } from "../lib/supabase";
import { FollowButton, SaveButton } from "../components/Save";
import { Alike } from "./Compare";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../lib/data";
import { companyApi, reasons, type Company, type CompanySort } from "../lib/health";
import { intelApi } from "../lib/intel";
import { useQuery } from "../lib/query";
import { countryName, date, num, storeName } from "../lib/format";
import { Badge, Card, Chips, Empty, ErrorBox, GameIcon, Help, Load, Note, Page, Section, Select, Stat } from "../components/ui";

const n1 = (n: number, w: string) => `${num(n)} ${w}${n === 1 ? "" : "s"}`;
const SMALL = "At most three games in our data, none with more than 100,000 ratings in one country, a place in an App Store top 10 (free, paid or grossing) and lists in at least three countries. It says nothing about staff, money or owners: we do not know those.";

export default function Developers() {
  const [sp] = useSearchParams();
  const id = Number(sp.get("id"));
  return id ? <Profile id={id} /> : <List />;
}

function List() {
  const [sp, setSp] = useSearchParams();
  const [text, setText] = useState(""), [find, setFind] = useState(""), [sort, setSort] = useState<CompanySort>("games"), view = (["interesting", "small", "check"] as const).find((v) => v === sp.get("view")) ?? "all", [store, setStore] = useState("");
  const q = useQuery(`companies:${find}:${sort}:${view === "small"}:${store}`, () => companyApi.list({ text: find, sort, small: view === "small", store }), { enabled: view === "all" || view === "small" });
  return (
    <Page title="Developers" subtitle="Who makes the games we track, how often they release, and how their games do.">
      <Chips label="Show" value={view} onChange={(v) => setSp(v === "all" ? {} : { view: v }, { replace: true })} options={[{ value: "all", label: "All" }, { value: "interesting", label: "Interesting" }, { value: "small", label: "Few games, strong places" }, { value: "check", label: "Same company?" }]} />
      {view === "check" ? <Relations /> : view === "interesting" ? <Interesting /> : (
        <>
          <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); setFind(text.trim()); }}>
            <input className="field min-w-0 flex-1 basis-48" value={text} onChange={(e) => setText(e.target.value)} placeholder="Developer name" aria-label="Developer name" />
            <button className="btn-primary">Search</button>
            <Select label="Store" value={store} onChange={setStore}><option value="">All stores</option>{["apple_app_store", "google_play", "taptap_cn", "xiaomi_cn", "9game_cn"].map((s) => <option key={s} value={s}>{storeName(s)}</option>)}</Select>
            <Select label="Order" value={sort} onChange={(v) => setSort(v as CompanySort)}><option value="games">Most games</option><option value="best">Best rank</option><option value="active">Most releases in a year</option><option value="recent">Latest release</option></Select>
          </form>
          {view === "small" && <Note>{SMALL}</Note>}
          <Load q={q} empty={(d) => (d.length ? null : <Empty title="No developer found">{find ? "Try another spelling." : "The list is written once a day."}</Empty>)}>
            {(d) => <Card pad={false} footer={d.length === 60 ? "First 60. Search or filter to see others." : undefined}><ul className="divide-y divide-line">{d.map((c) => <li key={c.company_id}><Row c={c} /></li>)}</ul></Card>}
          </Load>
          <p className="text-sm text-muted">Only games we track are counted, not everything a developer has ever made. Accounts are joined by store number or a confirmed shared game, never because names look alike.</p>
        </>
      )}
    </Page>
  );
}

function Row({ c, why }: { c: Company; why?: string[] }) {
  return (
    <Link to={`/developers?id=${c.company_id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-sunken">
      <GameIcon name={c.name} size={36} />
      <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{c.name}</span>
        <span className="block text-xs text-muted">{n1(c.games, "game")} · {c.stores.map(storeName).join(", ")}{c.releases_12m > 0 && ` · ${c.releases_12m} released in 12 months`}</span>{why && <span className="mt-0.5 block text-sm">{why.join(" · ")}</span>}</span>
      <span className="flex shrink-0 flex-col items-end gap-1">{c.best_rank !== null && <Badge tone="info">best #{c.best_rank}</Badge>}{!why && c.small_strong && <Badge tone="ok">few games, strong places</Badge>}</span>
    </Link>
  );
}

function Interesting() {
  const q = useQuery("companies-interesting", () => companyApi.charted(), { ttlMs: 30 * 60_000 }), [n, setN] = useState(20);
  const list = useMemo(() => (q.data ?? []).map((c) => ({ c, why: reasons(c) })).filter((x) => x.why.length > 1).sort((a, b) => b.why.length - a.why.length || a.c.games - b.c.games || (a.c.best_rank ?? 9999) - (b.c.best_rank ?? 9999)), [q.data]);
  return (
    <>
      <Note>Developers with at least two of these signs: a top 25 place with at most three known games, a game of the last 12 months on a ranking, most of their games ranked, or six and more countries. We count only games in our data. This does not say that a developer is small or independent: staff, money and owners are unknown to us.</Note>
      <Load q={q} empty={() => (list.length ? null : <Empty title="No developer shows two signs">The list is written once a day.</Empty>)}>
        {() => <Card pad={false} footer={`${num(list.length)} developers.`}><ul className="divide-y divide-line">{list.slice(0, n).map(({ c, why }) => <li key={c.company_id}><Row c={c} why={why} /></li>)}</ul>{list.length > n && <button type="button" className="min-h-11 w-full border-t border-line text-sm font-semibold text-accent" onClick={() => setN(n + 40)}>Show more</button>}</Card>}
      </Load>
    </>
  );
}

function Relations() {
  const q = useQuery("company-relations", async () => { const [rows, can] = await Promise.all([companyApi.relations(), intelApi.canReview()]); return { rows, can }; });
  const [done, setDone] = useState<Record<number, string>>({}), [error, setError] = useState<string | null>(null);
  const decide = async (id: number, v: "confirmed" | "rejected") => { setError(null); try { await companyApi.decide(id, v); setDone((x) => ({ ...x, [id]: v })); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } };
  return (
    <Load q={q} empty={(d) => (d.rows.length ? null : <Empty icon="✅" title="Nothing to check">No pair of accounts is waiting.</Empty>)}>
      {(d) => (
        <div className="space-y-3">
          <Note>These accounts share a game under different names. It can be one company, or a studio and its publisher. Look at both, then decide. Your answer counts from the next daily run.{!d.can && " Your account can look but not decide."}</Note>
          {error && <ErrorBox error={error} />}
          {d.rows.map((r) => (
            <Card key={r.relation_id}>
              <div className="grid gap-2 sm:grid-cols-2">{([[r.a_name, r.a_store, r.a_games, r.a], [r.b_name, r.b_store, r.b_games, r.b]] as const).map(([name, store, games, id]) => <div key={id} className="min-w-0 rounded-xl bg-sunken px-3 py-2 text-sm"><b className="break-words">{name}</b><span className="block text-xs text-muted">{storeName(store)} · {n1(games, "game")}</span></div>)}</div>
              <p className="mt-2 text-sm text-muted">{r.method === "shared_game" ? `Shared games: ${String(r.evidence.games ?? "—")}` : r.method === "website" ? `Same website: ${String(r.evidence.website ?? "—")}` : r.method.replace(/_/g, " ")}{r.evidence.example ? <> · <Link className="text-accent" to={`/game/${r.evidence.example}`}>see one</Link></> : null}</p>
              {done[r.relation_id] ? <p className="mt-2 text-sm font-semibold">{done[r.relation_id] === "confirmed" ? "Saved: same company." : "Saved: different companies."}</p>
                : d.can && <div className="mt-3 flex gap-2"><button className="btn flex-1" onClick={() => decide(r.relation_id, "confirmed")}>Same company</button><button className="btn flex-1" onClick={() => decide(r.relation_id, "rejected")}>Different</button></div>}
            </Card>
          ))}
        </div>
      )}
    </Load>
  );
}

function Shares({ rows, total, names, empty }: { rows: [string, number][]; total: number; names: Map<string, string>; empty: string }) {
  if (!rows.length) return <p className="text-sm text-muted">{empty}</p>;
  return (
    <ul className="space-y-2">{rows.slice(0, 8).map(([k, n]) => (
      <li key={k}><div className="mb-1 flex justify-between text-xs"><span>{names.get(k) ?? k}</span><span className="tabular-nums text-muted">{n} of {total}</span></div>
        <div className="h-2 overflow-hidden rounded-full bg-sunken"><div className="h-full rounded-full bg-accent" style={{ width: `${Math.min(100, (100 * n) / total)}%` }} /></div></li>))}</ul>
  );
}

function Profile({ id }: { id: number }) {
  const q = useQuery(`company:${id}`, async () => {
    const c = await companyApi.get(id);
    if (!c) return null;
    const [games, tax] = await Promise.all([api.catalogFor(c.app_ids), intelApi.taxonomy()]);
    return { c, games, names: new Map(tax.map((t) => [t.attr_key, t.label])) };
  });
  return (
    <Page title={q.data?.c.name ?? "Developer"} actions={<div className="flex flex-wrap gap-2">{q.data && <><FollowButton id={id} name={q.data.c.name} /><SaveButton kind="developer" id={String(id)} title={q.data.c.name} label="Add a note" /></>}<Link to="/developers" className="btn">All developers</Link></div>}>
      <Load q={q} empty={(d) => (d ? null : <Empty title="This developer is no longer listed">Its accounts may have been joined with another one. <Link className="text-accent" to="/developers">Search again</Link></Empty>)}>
        {(d) => {
          const { c, games, names } = d!;
          return (
            <>
              {c.small_strong && <Note><b>Few games, strong places.</b> {SMALL}</Note>}
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <Stat label="Games we track" value={num(c.games)} hint={c.stores.map(storeName).join(", ")} />
                <Stat label="Best rank" value={c.best_rank === null ? "—" : `#${c.best_rank}`} hint={c.best_rank === null ? "none seen on a ranking" : "on any ranking we read"} />
                <Stat label="On a ranking now" value={num(c.on_charts_now)} hint={`${num(c.charted)} were on one, ${num(c.top25)} in a top 25`} />
                <Stat label="Released in 12 months" value={num(c.releases_12m)} hint={c.releases_per_year === null ? "too few dates for a yearly pace" : `about ${c.releases_per_year} a year`} />
              </div>
              <div className="grid gap-4 lg:grid-cols-2">
                <Card title="Genres"><Shares rows={c.genres} total={c.games} names={names} empty="No genre known." /></Card>
                <Card title={<>Gameplay traits <Help>Only traits given by the store or found by two independent signs.</Help></>}><Shares rows={c.traits} total={c.games} names={names} empty="Not enough is known about these games yet." /></Card>
              </div>
              <Portfolio games={games} />
              <Card title="More">
                <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
                  {([["Seen in", c.countries.length ? c.countries.map(countryName).join(", ") : "—"], ["First release we know", date(c.first_release)], ["Latest release we know", date(c.last_release)],
                    ["New games that reached a ranking", c.releases_12m ? `${c.new_charted} of ${c.releases_12m}` : "no recent releases"], ["Variety of genres", c.diversity === null ? "too few games" : c.diversity < 0.35 ? "focused on one genre" : c.diversity < 0.7 ? "a few genres" : "many genres"]] as const)
                    .map(([k, v]) => <div key={k}><dt className="text-xs text-muted">{k}</dt><dd>{v}</dd></div>)}
                </dl>
                <p className="mt-3 text-xs text-muted">Store accounts: {c.accounts.map((a) => `${a.name} (${storeName(a.store)}${a.id_known ? "" : ", by name only"})`).join(" · ")}</p>
              </Card>
              <Section title="Games">
                <Card pad={false}><ul className="divide-y divide-line">
                  {games.map((g) => <li key={g.app_id}><Link to={`/game/${g.app_id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-sunken"><GameIcon src={g.icon} name={g.canonical_name ?? "?"} size={36} />
                    <span className="min-w-0"><span className="block truncate font-semibold">{g.canonical_name ?? g.en_name ?? `App ${g.app_id}`}</span><span className="block truncate text-xs text-muted">{storeName(g.store_id)}{g.normalized_genre && ` · ${g.normalized_genre}`}</span></span></Link></li>)}
                </ul></Card>
              </Section>
              <p className="text-sm text-muted">Unknown to us: number of employees, budget, ownership. Rankings are positions on lists, not downloads or income.</p>
            </>
          );
        }}
      </Load>
    </Page>
  );
}

type Game = Awaited<ReturnType<typeof api.catalogFor>>[number];
const nameOf = (g: Game) => g.en_name ?? g.canonical_name ?? `App ${g.app_id}`;
/** When its games came out, how alike they are, and where they stand now. */
function Portfolio({ games }: { games: Game[] }) {
  // one entry per game: verified store pages of the same game are one game
  const atlas = useAtlas(), one = new Map<number, Game>();
  for (const g of games) { const k = atlas.data?.byId.get(g.app_id)?.id ?? g.ios_twin ?? g.app_id, o = one.get(k); if (!o || (!o.has_description && g.has_description) || (o.best_rank ?? 9999) > (g.best_rank ?? 9999)) one.set(k, g); }
  const own = [...one.values()], dated = own.filter((g) => g.release_date).sort((a, b) => a.release_date!.localeCompare(b.release_date!));
  const cmp = [...own].filter((g) => g.has_description).sort((a, b) => (a.best_rank ?? 9999) - (b.best_rank ?? 9999)).slice(0, 8), ids = cmp.map((g) => g.app_id);
  const sim = useQuery(`portfolio:${ids.join()}`, async () => must(await db().rpc("similarity_matrix", { payload: { apps: ids } })) as { a: number; b: number; similarity: number }[], { enabled: ids.length > 1, ttlMs: 30 * 60_000 });
  const avg = sim.data?.length ? sim.data.reduce((s, x) => s + Number(x.similarity), 0) / sim.data.length : null;
  return (
    <>
      <Timeline games={dated} missing={own.length - dated.length} />
      <Places games={own} />
      {ids.length > 1 && !sim.stale && sim.data && <><Alike ids={ids} sim={sim.data} name={(i) => nameOf(own.find((g) => g.app_id === i)!)} />
        {avg !== null && ids.length > 2 && <p className="text-sm text-muted">On average {avg.toFixed(2)} between {ids.length} of its games: {avg >= 0.65 ? "it keeps making one kind of game." : avg >= 0.45 ? "related, but not the same kind of game." : "quite different games."}</p>}
        <Link className="btn w-fit" to={`/compare?g=${ids.slice(0, 5).join()}`}>Compare {Math.min(5, ids.length)} of its games</Link></>}
    </>
  );
}
function Timeline({ games, missing }: { games: Game[]; missing: number }) {
  if (games.length < 2) return null;
  const t = (d: string) => Date.parse(d), first = new Date(games[0].release_date!).getUTCFullYear(), last = Math.max(new Date().getUTCFullYear(), new Date(games[games.length - 1].release_date!).getUTCFullYear()), a = Date.UTC(first, 0, 1), z = Date.UTC(last + 1, 0, 1), years = last - first + 1, step = Math.ceil(years / 6);
  // dots of the same weeks are stacked, so that none hides another
  const lanes: number[] = [], dots = games.map((g) => { const x = ((t(g.release_date!) - a) / (z - a)) * 100; let l = lanes.findIndex((e) => x - e > 7); if (l < 0) l = lanes.length; lanes[l] = x; return { g, x, l }; }), rows = Math.min(8, lanes.length);
  return (
    <Card title="Release timeline">
      <div className="relative" style={{ height: rows * 24 + 26 }}>
        {Array.from({ length: Math.ceil(years / step) }, (_, i) => first + i * step).map((y) => <span key={y} className="absolute inset-y-0 border-l border-line pl-1 text-xs text-muted" style={{ left: `${((Date.UTC(y, 0, 1) - a) / (z - a)) * 100}%`, paddingTop: rows * 24 + 8 }}>{y}</span>)}
        {dots.map(({ g, x, l }) => <Link key={g.app_id} to={`/game/${g.app_id}`} title={`${nameOf(g)}, ${date(g.release_date)}`} aria-label={`${nameOf(g)}, released ${date(g.release_date)}`} className="absolute grid h-6 w-6 -translate-x-1/2 place-items-center" style={{ left: `${x}%`, top: (l % 8) * 24 }}><span className={`h-2.5 w-2.5 rounded-full ${g.best_rank ? "" : "border-2"}`} style={g.best_rank ? { background: "var(--s1)" } : { borderColor: "var(--s1)" }} /></Link>)}
      </div>
      <p className="mt-2 text-xs text-muted">One dot per game: filled = seen on a ranking, ring = never seen on one.{missing > 0 && ` ${missing} more without a known date.`} The latest: {games.slice(-3).reverse().map((g) => `${nameOf(g)} (${date(g.release_date)})`).join(", ")}.</p>
    </Card>
  );
}
function Places({ games }: { games: Game[] }) {
  const atlas = useAtlas(), a = atlas.data;
  if (!a) return null;
  const mine = new Set(games.map((g) => a.byId.get(g.app_id)?.id).filter((x): x is number => x !== undefined)), countries = ["tr", ...REGIONS.us.countries, ...REGIONS.eu.countries, ...REGIONS.asia.countries];
  const rows = countries.map((c) => { const seen = new Map<number, number>(); for (const t of ["top_free", "top_grossing"]) a.lists.get(`apple_app_store:${c}:${t}`)?.places.forEach((p) => { if (mine.has(p.game.id)) seen.set(p.game.id, Math.min(p.rank, seen.get(p.game.id) ?? 9999)); }); return { c, n: seen.size, best: seen.size ? Math.min(...seen.values()) : null }; });
  const max = Math.max(...rows.map((r) => r.n));
  return (
    <Card title="Where its games are listed now">
      {max ? <ul className="grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2">{rows.map((r) => <li key={r.c} className="grid grid-cols-[8rem_1fr_6.5rem] items-center gap-2"><span className="truncate">{countryName(r.c)}</span><span className="h-2 rounded-full bg-sunken"><span className="block h-2 rounded-full" style={{ width: `${(r.n / max) * 100}%`, background: "var(--q5)" }} /></span><span className="text-right tabular-nums text-muted">{r.n ? `${n1(r.n, "game")}, #${r.best}` : "none"}</span></li>)}</ul> : <p className="text-sm text-muted">None of its games is on a Top Free or Top Grossing list we read in ten App Stores.</p>}
      <p className="mt-2 text-xs text-muted">Newest App Store lists, Top Free and Top Grossing together. The number after # is its best place. Google Play has no ranking we can read.</p>
    </Card>
  );
}
