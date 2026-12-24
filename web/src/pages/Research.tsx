import { useMemo, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { must } from "../lib/data";
import { date } from "../lib/format";
import { useQuery } from "../lib/query";
import { norm } from "../lib/search";
import { db } from "../lib/supabase";
import { itemLink, KINDS, PRIORITY, researchApi, type Item, type ItemKind } from "../lib/workspace";
import { GameList } from "../components/Games";
import { Icon } from "../components/Icon";
import { ItemForm, useResearch } from "../components/Save";
import { Sheet } from "../components/Sheet";
import { Badge, Card, Chips, Empty, ErrorBox, Loading, Note, Page, Select } from "../components/ui";

export default function Research() {
  const q = useResearch(), [sp, setSp] = useSearchParams(), tab = sp.get("view") === "follow" ? "follow" : sp.get("view") === "archive" ? "archive" : "saved";
  const set = (o: Record<string, string>) => setSp((p) => { const n = new URLSearchParams(p); for (const [k, v] of Object.entries(o)) if (v) n.set(k, v); else n.delete(k); return n; }, { replace: true });
  return (
    <Page title="Saved Research" subtitle="Your games, ideas and questions, with your own notes. Only you can see them.">
      <Chips label="View" value={tab} onChange={(v) => set({ view: v === "saved" ? "" : v })} options={[{ value: "saved", label: "Saved" }, { value: "follow", label: "Followed developers" }, { value: "archive", label: "Archive" }]} />
      {q.error && !q.data ? <ErrorBox error={q.error} retry={q.reload} /> : !q.data ? <Loading rows={5} retry={q.reload} /> : tab === "follow" ? <Followed items={q.data.items.filter((i) => i.kind === "developer" && i.follow)} /> : <Saved all={q.data.items} archive={tab === "archive"} sp={sp} set={set} />}
      <Note>What you save, rate or note here never enters a score, a trend or any other number of this dashboard. It is your taste, not evidence about the market.</Note>
    </Page>
  );
}

function Saved({ all, archive, sp, set }: { all: Item[]; archive: boolean; sp: URLSearchParams; set: (o: Record<string, string>) => void }) {
  const q = useResearch(), folders = q.data?.folders ?? [], kind = sp.get("kind") ?? "", folder = sp.get("folder") ?? "", tag = sp.get("tag") ?? "", sort = sp.get("sort") ?? "new", [text, setText] = useState(""), [open, setOpen] = useState<number | null>(null), [n, setN] = useState(20);
  const base = all.filter((i) => i.archived === archive), tags = [...new Set(base.flatMap((i) => i.tags))].sort(), w = norm(text);
  const list = useMemo(() => base.filter((i) => (!kind || i.kind === kind) && (!folder || (folder === "none" ? i.folder_id === null : i.folder_id === Number(folder))) && (!tag || i.tags.includes(tag)) && (sp.get("fav") !== "1" || i.favorite) && (!w || norm(`${i.title} ${i.note ?? ""} ${i.tags.join(" ")}`).includes(w)))
    .sort((a, b) => (sort === "priority" ? b.priority - a.priority : sort === "rating" ? (b.rating ?? 0) - (a.rating ?? 0) : sort === "name" ? a.title.localeCompare(b.title) : 0) || b.created_at.localeCompare(a.created_at)), [base.length, all, kind, folder, tag, sort, w, sp]);
  const cur = all.find((i) => i.item_id === open), count = (k: string) => base.filter((i) => i.kind === k).length;
  return (
    <>
      {!archive && <Ask done={q.reload} />}
      {!archive && <p className="text-sm text-muted">Also yours: your <Link className="link" to="/lab/ideas">game ideas</Link>, the <Link className="link" to="/watchlist">watchlist</Link> and the <Link className="link" to="/radar?view=saved">ideas you starred in the Opportunity Radar</Link>.</p>}
      {!base.length ? <Empty icon="research" title={archive ? "The archive is empty" : "Nothing saved yet"}>{archive ? "Archived things stay here with their notes." : "Use “Save” on a game, a developer, an opportunity, a combination or a trend."}</Empty> : (
        <>
          <Chips label="Kind" value={kind} onChange={(v) => set({ kind: v })} options={[{ value: "", label: `All (${base.length})` }, ...(Object.keys(KINDS) as ItemKind[]).filter(count).map((k) => ({ value: k as string, label: `${KINDS[k].label} (${count(k)})` }))]} />
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
            <label className="col-span-2 flex flex-col gap-1 text-xs font-semibold text-muted lg:col-span-1">Search titles, notes and tags<input type="search" className="field" value={text} onChange={(e) => setText(e.target.value)} /></label>
            <Select label="Folder" value={folder} onChange={(v) => set({ folder: v })}><option value="">All folders</option>{folders.map((f) => <option key={f.folder_id} value={f.folder_id}>{f.name}</option>)}<option value="none">No folder</option></Select>
            <Select label="Order" value={sort} onChange={(v) => set({ sort: v === "new" ? "" : v })}><option value="new">Newest first</option><option value="priority">Highest priority</option><option value="rating">Best liked</option><option value="name">By name</option></Select>
            {tags.length > 0 && <Select label="Tag" value={tag} onChange={(v) => set({ tag: v })}><option value="">All tags</option>{tags.map((t) => <option key={t}>{t}</option>)}</Select>}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm"><label className="flex min-h-9 items-center gap-2"><input type="checkbox" checked={sp.get("fav") === "1"} onChange={(e) => set({ fav: e.target.checked ? "1" : "" })} />Favorites only</label>
            {folder && folder !== "none" && <button type="button" className="min-h-9 text-risk" onClick={async () => { if (confirm("Delete this folder? What is in it stays saved.")) { await researchApi.removeFolder(Number(folder)); set({ folder: "" }); q.reload(); } }}>Delete this folder</button>}</div>
          {list.length ? <Card pad={false}><ul className="divide-y divide-line">{list.slice(0, n).map((i) => <Row key={i.item_id} i={i} folder={folders.find((f) => f.folder_id === i.folder_id)?.name} edit={() => setOpen(i.item_id)} />)}</ul>{list.length > n && <button type="button" className="min-h-11 w-full border-t border-line text-sm font-semibold text-accent" onClick={() => setN(n + 40)}>Show more ({list.length - n} left)</button>}</Card> : <p className="text-sm text-muted">Nothing matches these filters.</p>}
        </>)}
      {cur && <Sheet label="Saved research" title={cur.title} onClose={() => setOpen(null)}><ItemForm key={cur.updated_at} item={cur} done={() => { q.reload(); setOpen(null); }} /></Sheet>}
    </>
  );
}

function Row({ i, folder, edit }: { i: Item; folder?: string; edit: () => void }) {
  const to = itemLink(i), body = <><span className="block truncate font-semibold">{i.favorite && <span aria-label="Favorite" role="img">★ </span>}{i.title}</span><span className="block truncate text-xs text-muted">{[KINDS[i.kind].one, folder, date(i.created_at)].filter(Boolean).join(" · ")}</span></>;
  return (
    <li className="flex items-start gap-2 px-3 py-2.5"><Icon name={KINDS[i.kind].icon} className="mt-1 h-5 w-5 shrink-0 text-muted" />
      <div className="min-w-0 flex-1">{to ? <Link to={to} className="block hover:text-accent">{body}</Link> : body}{i.note && <p className="mt-1 line-clamp-3 whitespace-pre-line text-sm">{i.note}</p>}
        {(i.priority > 0 || i.rating || i.tags.length > 0) && <p className="mt-1 flex flex-wrap gap-1">{i.priority > 0 && <Badge tone={i.priority === 3 ? "warn" : "neutral"}>{PRIORITY[i.priority]} priority</Badge>}{i.rating && <Badge>{i.rating} of 5</Badge>}{i.tags.map((t) => <Badge key={t}>{t}</Badge>)}</p>}</div>
      <button type="button" className="btn shrink-0" onClick={edit} aria-label={`Edit ${i.title}`}>Edit</button></li>
  );
}

function Ask({ done }: { done: () => void }) {
  const [t, setT] = useState(""), [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const go = async (e: FormEvent) => { e.preventDefault(); if (!t.trim()) return; setBusy(true); setError(null); try { await researchApi.save("hypothesis", `q-${Date.now()}`, t.trim()); setT(""); done(); } catch (x) { setError(x instanceof Error ? x.message : String(x)); } finally { setBusy(false); } };
  return <form onSubmit={go}><label className="text-sm font-semibold">Write down a question or an idea to check<span className="mt-1 flex gap-2"><input className="field min-w-0 flex-1 font-normal" maxLength={200} value={t} onChange={(e) => setT(e.target.value)} placeholder="Would merge work with fishing?" /><button className="btn-primary" disabled={busy || !t.trim()}>Add</button></span></label>{error && <ErrorBox error={error} />}</form>;
}

/** New games of followed developers: released, or first seen by us, in the last 90 days. */
function Followed({ items }: { items: Item[] }) {
  const ids = items.map((i) => Number(i.ref)), since = new Date(Date.now() - 90 * 86_400_000).toISOString().slice(0, 10);
  const q = useQuery(`followed:${ids.join()}`, async () => {
    const c = must(await db().from("company_stats").select("company_id,name,app_ids,games").in("company_id", ids)) as { company_id: number; name: string; app_ids: number[]; games: number }[], apps = c.flatMap((x) => x.app_ids).slice(0, 400);
    const g: { app_id: number; canonical_name: string | null; en_name: string | null; release_date: string | null; first_seen_at: string }[] = [];
    for (let i = 0; i < apps.length; i += 100) g.push(...(must(await db().from("game_catalog").select("app_id,canonical_name,en_name,release_date,first_seen_at").in("app_id", apps.slice(i, i + 100))) as typeof g));
    return { c, g };
  }, { enabled: ids.length > 0, ttlMs: 10 * 60_000 });
  if (!ids.length) return <Empty icon="developers" title="You follow no developer yet">Open a <Link className="link" to="/developers">developer</Link> and press Follow. Its new games will appear here.</Empty>;
  if (q.error && !q.data) return <ErrorBox error={q.error} retry={q.reload} />;
  if (!q.data) return <Loading rows={4} retry={q.reload} />;
  const { c, g } = q.data;
  return <div className="space-y-4">{items.map((i) => { const x = c.find((y) => y.company_id === Number(i.ref)), mine = g.filter((y) => x?.app_ids.includes(y.app_id)), fresh = mine.filter((y) => y.release_date && y.release_date >= since).sort((p, r) => r.release_date!.localeCompare(p.release_date!)), dates = new Map(fresh.map((y) => [y.app_id, y.release_date!])); return (
    <Card key={i.item_id} title={<Link to={`/developers?id=${i.ref}`} className="hover:text-accent">{x?.name ?? i.title}</Link>}>
      <p className="mb-1 text-sm text-muted">{!x ? "No longer listed: its accounts may have been joined with another one." : `${x.games} game${x.games === 1 ? "" : "s"} in our data. ${fresh.length ? `Released in the last 90 days: ${fresh.length}.` : "None of them was released in the last 90 days."}`}</p>
      {fresh.length > 0 && <GameList games={fresh.map((y) => ({ id: y.app_id, name: y.en_name ?? y.canonical_name ?? `Game ${y.app_id}` }))} sub={(y) => date(dates.get(y.id))} />}
    </Card>); })}
    <p className="text-sm text-muted">Only games we found on a list or a store page. A developer may have released others.</p></div>;
}
