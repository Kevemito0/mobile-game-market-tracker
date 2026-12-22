import { useState } from "react";
import { api } from "../lib/data";
import { useAsync } from "../lib/hooks";
import { date } from "../lib/format";
import { Badge, Card, Help, Section } from "./ui";

/** Gameplay mechanics checked by hand, each with a link as evidence. Never inferred automatically. */
export function Mechanics({ appId }: { appId: number }) {
  const q = useAsync(async () => {
    const access = await api.externalAccess();
    if (!access.installed) return null;
    const [list, vocab] = await Promise.all([api.mechanics(appId), api.mechanicVocab()]);
    return { list, vocab, canEdit: access.canImport };
  }, [appId]);
  const [form, setForm] = useState({ mechanic: "", is_core: true, evidence_url: "", evidence_note: "", verified_on: new Date().toISOString().slice(0, 10) });
  const [err, setErr] = useState<string | null>(null);
  const d = q.data;
  if (!d) return null;
  const label = (m: string) => d.vocab.find((v) => v.mechanic === m)?.label ?? m;
  const add = async () => {
    setErr(null);
    try { await api.recordMechanic({ app_id: appId, ...form }); setForm((f) => ({ ...f, mechanic: "", evidence_url: "", evidence_note: "" })); q.reload(); }
    catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
  };
  const del = async (id: number) => { if (confirm("Remove this mechanic?")) { await api.deleteMechanic(id).catch((e) => alert(String(e))); q.reload(); } };
  if (!d.list.length && !d.canEdit) return null;
  return (
    <Section title="Gameplay mechanics" hint={<>Checked by hand, each with proof. <Help>Mechanics are never guessed from the name or genre. Someone looked at the store page, a gameplay video or the game itself and linked it.</Help></>}>
      <Card pad={false}>
        {d.list.length ? (
          <ul className="divide-y divide-line">
            {d.list.map((m) => (
              <li key={m.mechanic_id} className="flex items-start justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <p className="font-medium">{label(m.mechanic)} {!m.is_core && <Badge>secondary</Badge>}</p>
                  <p className="text-xs text-muted">{m.evidence_note} · verified {date(m.verified_on)} · <a href={m.evidence_url} target="_blank" rel="noopener noreferrer" className="text-accent">evidence ↗</a></p>
                </div>
                {d.canEdit && <button className="btn shrink-0 text-xs" onClick={() => del(m.mechanic_id)}>Remove</button>}
              </li>
            ))}
          </ul>
        ) : <p className="px-4 py-3 text-sm text-muted">No mechanics verified for this game yet.</p>}
        {d.canEdit && (
          <form className="grid gap-2 border-t border-line p-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); add(); }}>
            <select className="field" aria-label="Mechanic" value={form.mechanic} onChange={(e) => setForm({ ...form, mechanic: e.target.value })} required>
              <option value="">Add a mechanic…</option>
              {d.vocab.map((v) => <option key={v.mechanic} value={v.mechanic} title={v.description}>{v.label}</option>)}
            </select>
            <input className="field" type="url" required placeholder="Evidence link (store page, video…)" aria-label="Evidence link"
              value={form.evidence_url} onChange={(e) => setForm({ ...form, evidence_url: e.target.value })} />
            <input className="field sm:col-span-2" required minLength={5} placeholder="What shows it, e.g. “gameplay video at 0:45 shows merging”" aria-label="Evidence note"
              value={form.evidence_note} onChange={(e) => setForm({ ...form, evidence_note: e.target.value })} />
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.is_core} onChange={(e) => setForm({ ...form, is_core: e.target.checked })} className="h-4 w-4 accent-[var(--accent)]" /> Core part of the game</label>
            <button className="btn-primary justify-self-start" type="submit">Save mechanic</button>
            {err && <p role="alert" className="text-sm text-down sm:col-span-2">{err}</p>}
          </form>
        )}
      </Card>
    </Section>
  );
}
