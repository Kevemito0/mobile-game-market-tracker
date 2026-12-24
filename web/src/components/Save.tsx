import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { MAX, setPicked, usePicked } from "../lib/compare";
import { useAuth } from "../lib/hooks";
import { refreshQuery, useQuery } from "../lib/query";
import { KINDS, parseTags, PRIORITY, researchApi, type Item, type ItemKind, type ItemPatch } from "../lib/workspace";
import { Icon } from "./Icon";
import { Sheet } from "./Sheet";
import { ErrorBox, Select } from "./ui";

/** The user's saved research, shared by every button and by the page. */
export function useResearch() {
  const uid = useAuth().session?.user.id ?? "";
  const key = `research:${uid}`, load = async () => { const [items, folders] = await Promise.all([researchApi.items(), researchApi.folders()]); return { items, folders }; };
  const q = useQuery(key, load, { ttlMs: 60_000 });
  return { ...q, reload: () => { void refreshQuery(key, load).catch(q.reload); } };
}
const say = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Saves something for later, or opens the note, folder and priority of what is already saved. */
export function SaveButton({ kind, id, title, payload, compact, label = "Save" }: { kind: ItemKind; id: string; title: string; payload?: Record<string, unknown>; compact?: boolean; label?: string }) {
  const q = useResearch(), item = q.data?.items.find((i) => i.kind === kind && i.ref === id);
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const go = async () => {
    if (item) { setOpen(true); return; }
    setBusy(true); setError(null);
    try { await researchApi.save(kind, id, title, payload ? { payload } : {}); q.reload(); setOpen(true); } catch (e) { setError(say(e)); } finally { setBusy(false); }
  };
  return (
    <>
      <button type="button" className={compact ? "icon-btn" : "btn"} disabled={busy || !q.data} onClick={go} aria-label={compact ? (item ? `Saved: ${title}. Open the note` : `Save ${title}`) : undefined} aria-pressed={!!item}>
        <Icon name="research" className={`h-4 w-4 ${item ? "text-accent" : ""}`} />{!compact && (error ? "Not saved, try again" : item ? "Saved · note" : label)}
      </button>
      {open && item && <Sheet label="Saved research" title={item.title} onClose={() => setOpen(false)}><ItemForm item={item} done={() => { q.reload(); setOpen(false); }} /></Sheet>}
    </>
  );
}

export function ItemForm({ item, done }: { item: Item; done: () => void }) {
  const q = useResearch(), [f, setF] = useState({ title: item.title, note: item.note ?? "", tags: item.tags.join(", "), folder: String(item.folder_id ?? ""), priority: String(item.priority), rating: item.rating ?? 0, favorite: item.favorite, newFolder: "" });
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<void>) => { setBusy(true); setError(null); try { await fn(); done(); } catch (e) { setError(say(e)); setBusy(false); } };
  const submit = (e: FormEvent) => { e.preventDefault(); void run(async () => {
    const folder = f.folder === "new" ? (f.newFolder.trim() ? (await researchApi.addFolder(f.newFolder)).folder_id : null) : f.folder ? Number(f.folder) : null;
    const p: ItemPatch = { title: f.title.trim() || item.title, note: f.note.trim() || null, tags: parseTags(f.tags), folder_id: folder, priority: Number(f.priority), rating: f.rating || null, favorite: f.favorite };
    await researchApi.update(item.item_id, p); }); };
  return (
    <form onSubmit={submit} className="space-y-4 p-4">
      <p className="text-sm text-muted">{KINDS[item.kind].one}. Only you can see this. It never changes any score or statistic.</p>
      {(item.kind === "hypothesis" || item.kind === "comparison") && <label className="block text-sm font-semibold">Title<input className="field mt-1 font-normal w-full" maxLength={200} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></label>}
      <label className="block text-sm font-semibold">Note<textarea className="field mt-1 font-normal min-h-28 w-full py-2" maxLength={4000} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder="What did you notice? What would you check next?" /></label>
      <div className="grid grid-cols-2 gap-2">
        <Select label="Folder" value={f.folder} onChange={(v) => setF({ ...f, folder: v })}><option value="">No folder</option>{q.data?.folders.map((x) => <option key={x.folder_id} value={x.folder_id}>{x.name}</option>)}<option value="new">New folder…</option></Select>
        <Select label="Priority" value={f.priority} onChange={(v) => setF({ ...f, priority: v })}>{PRIORITY.map((p, i) => <option key={p} value={i}>{p}</option>)}</Select>
      </div>
      {f.folder === "new" && <label className="block text-sm font-semibold">Name of the folder<input className="field mt-1 font-normal w-full" maxLength={80} value={f.newFolder} onChange={(e) => setF({ ...f, newFolder: e.target.value })} /></label>}
      <label className="block text-sm font-semibold">Tags, with commas between<input className="field mt-1 font-normal w-full" value={f.tags} onChange={(e) => setF({ ...f, tags: e.target.value })} placeholder="cozy, small team" /></label>
      <fieldset><legend className="text-sm font-semibold">How much do you like it?</legend><div className="mt-1 flex gap-1">{[1, 2, 3, 4, 5].map((n) => <button key={n} type="button" aria-pressed={f.rating === n} aria-label={`${n} of 5`} onClick={() => setF({ ...f, rating: f.rating === n ? 0 : n })} className="icon-btn border border-line"><span aria-hidden="true" className={n <= f.rating ? "text-accent" : "text-muted"}>{n <= f.rating ? "★" : "☆"}</span></button>)}</div></fieldset>
      <label className="flex min-h-9 items-center gap-2 text-sm"><input type="checkbox" checked={f.favorite} onChange={(e) => setF({ ...f, favorite: e.target.checked })} />Favorite</label>
      {error && <ErrorBox error={error} />}
      <div className="flex flex-wrap gap-2"><button className="btn-primary flex-1" disabled={busy}>Save changes</button><button type="button" className="btn" disabled={busy} onClick={() => run(() => researchApi.update(item.item_id, { archived: !item.archived }))}>{item.archived ? "Take out of the archive" : "Archive"}</button><button type="button" className="btn text-risk" disabled={busy} onClick={() => { if (confirm("Delete this and its note?")) void run(() => researchApi.remove(item.item_id)); }}>Delete</button></div>
      <Link to="/research" className="link text-sm">All saved research</Link>
    </form>
  );
}

/** Follow a developer: its new games appear in Saved Research. */
export function FollowButton({ id, name }: { id: number; name: string }) {
  const q = useResearch(), item = q.data?.items.find((i) => i.kind === "developer" && i.ref === String(id)), [busy, setBusy] = useState(false), [bad, setBad] = useState(false);
  const go = async () => { setBusy(true); setBad(false); try { await (item ? researchApi.update(item.item_id, { follow: !item.follow }) : researchApi.save("developer", String(id), name, { follow: true })); q.reload(); } catch { setBad(true); } finally { setBusy(false); } };
  return <button type="button" className={item?.follow ? "btn" : "btn-primary"} aria-pressed={!!item?.follow} disabled={busy || !q.data} onClick={go}>{bad ? "Not saved, try again" : item?.follow ? "Following" : "Follow"}</button>;
}

export function CompareButton({ id, compact }: { id: number; compact?: boolean }) {
  const ids = usePicked(), on = ids.includes(id), full = !on && ids.length >= MAX;
  return (
    <button type="button" className={compact ? "icon-btn" : "btn"} aria-pressed={on} disabled={full} title={full ? "Five games are already picked" : undefined} aria-label={compact ? (on ? "Remove from comparison" : "Add to comparison") : undefined}
      onClick={() => setPicked(on ? ids.filter((x) => x !== id) : [...ids, id])}><Icon name="compare" className={`h-4 w-4 ${on ? "text-accent" : ""}`} />{!compact && (on ? "Picked to compare" : full ? "Five already picked" : "Compare")}</button>
  );
}
/** Shown on every page while games are picked. */
export function CompareTray() {
  const ids = usePicked();
  if (!ids.length) return null;
  return (
    <div className="fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom))] left-1/2 z-30 flex -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-full border border-line bg-panel py-1 pl-4 pr-1 text-sm shadow-lg md:bottom-4">
      <span>{ids.length} picked</span>{ids.length > 1 ? <Link className="btn-primary min-h-9 rounded-full" to={`/compare?g=${ids.join()}`}>Compare</Link> : <span className="text-muted">add one more</span>}
      <button type="button" className="icon-btn" aria-label="Clear the picked games" onClick={() => setPicked([])}><Icon name="close" /></button>
    </div>
  );
}
