import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../lib/data";
import { companyApi, type Company, type CompanySort } from "../lib/health";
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
  const [text, setText] = useState(""), [find, setFind] = useState(""), [sort, setSort] = useState<CompanySort>("games"), [view, setView] = useState<"all" | "small" | "check">("all"), [store, setStore] = useState("");
  const q = useQuery(`companies:${find}:${sort}:${view === "small"}:${store}`, () => companyApi.list({ text: find, sort, small: view === "small", store }), { enabled: view !== "check" });
  return (
    <Page title="Developers" subtitle="Who makes the games we track, how often they release, and how their games do.">
      <Chips label="Show" value={view} onChange={setView} options={[{ value: "all", label: "All" }, { value: "small", label: "Small with strong games" }, { value: "check", label: "Same company?" }]} />
      {view === "check" ? <Relations /> : (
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

function Row({ c }: { c: Company }) {
  return (
    <Link to={`/developers?id=${c.company_id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-sunken">
      <GameIcon name={c.name} size={36} />
      <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{c.name}</span>
        <span className="block text-xs text-muted">{n1(c.games, "game")} · {c.stores.map(storeName).join(", ")}{c.releases_12m > 0 && ` · ${c.releases_12m} released in 12 months`}</span></span>
      <span className="flex shrink-0 flex-col items-end gap-1">{c.best_rank !== null && <Badge tone="info">best #{c.best_rank}</Badge>}{c.small_strong && <Badge tone="ok">small, strong</Badge>}</span>
    </Link>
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
    <Page title={q.data?.c.name ?? "Developer"} actions={<Link to="/developers" className="btn">All developers</Link>}>
      <Load q={q} empty={(d) => (d ? null : <Empty title="This developer is no longer listed">Its accounts may have been joined with another one. <Link className="text-accent" to="/developers">Search again</Link></Empty>)}>
        {(d) => {
          const { c, games, names } = d!;
          return (
            <>
              {c.small_strong && <Note><b>Small with strong games.</b> {SMALL}</Note>}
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
