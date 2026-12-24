import { SourceButton } from "./SourceInspector";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/data";
import { useAsync } from "../lib/hooks";
import { intelApi, DIMENSIONS, METHOD_LABEL, strength, type Decision, type GameAttribute, type TaxAttr } from "../lib/intel";
import { storeName } from "../lib/format";
import { Badge, Card, GameIcon, Help, Section } from "./ui";

const PROV: Record<string, { label: string; tone: "ver" | "info" | "ai" }> = {
  official: { label: "From the store", tone: "info" },
  manually_verified: { label: "Checked", tone: "ver" },
  machine_inferred: { label: "AI suggestion", tone: "ai" },
};

/** One row per attribute value (strongest provenance first). */
function collapse(rows: GameAttribute[]): GameAttribute[][] {
  const by = new Map<string, GameAttribute[]>();
  for (const r of rows) by.set(r.attr_key, [...(by.get(r.attr_key) ?? []), r]);
  return [...by.values()].map((v) => v.sort((a, b) => a.pri - b.pri));
}

/** What we know about the game's genre, mechanics and other traits, each value with where it came from.
 *  Reviewers can approve, reject or add values; their decisions are never overwritten by the AI. */
export function GameDNA({ appId, reviewMode = false, onReviewed }: { appId: number; reviewMode?: boolean; onReviewed?: () => void }) {
  const q = useAsync(async () => {
    const [rows, canReview] = await Promise.all([intelApi.attributes(appId), intelApi.canReview()]);
    return { rows, canReview };
  }, [appId]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const tax = useAsync(async () => (adding ? intelApi.taxonomy() : [] as TaxAttr[]), [adding]);

  const d = q.data;
  const groups = useMemo(() => {
    const m = new Map<string, GameAttribute[][]>();
    for (const g of collapse(d?.rows ?? [])) m.set(g[0].dimension, [...(m.get(g[0].dimension) ?? []), g]);
    return m;
  }, [d]);
  if (!d) return null;
  if (!d.rows.length && !reviewMode && !d.canReview) return null;
  const can = d.canReview;

  const decide = async (decisions: { attr_key: string; decision: Decision; note?: string }[], full = false) => {
    setBusy(true); setMsg(null);
    try {
      const r = await intelApi.review(appId, decisions, full, full ? ["mechanic"] : undefined);
      setMsg(full ? `Saved. This game now counts as fully checked${r.validation ? " (kept aside to measure accuracy)" : " (used to teach the AI)"}.` : "Saved.");
      q.reload(); onReviewed?.();
    } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };

  const genres = groups.get("genre") ?? [];
  const primary = genres.find((g) => g[0].provenance === "official" && g[0].method === "store_genre");
  const secondary = genres.filter((g) => g !== primary && g[0].provenance !== "machine_inferred");
  const subs = (groups.get("subgenre") ?? []).filter((g) => g[0].provenance !== "machine_inferred");

  return (
    <Section title="Game DNA" hint={<>Genre, mechanics and other traits, each with its source. <Help>
      “From the store” comes from the store itself (genre, tags, price). “Checked” means a person confirmed it.
      “AI suggestion” was read from the store description by an open-source language model or a keyword list; it can be wrong
      until someone checks it. A trait with nothing next to it is unknown: we never guess.</Help></>}>
      <Card>
        <p className="text-sm">
          <span className="font-semibold">Primary genre:</span> {primary ? primary[0].label : <span className="text-muted">unknown</span>}
          {secondary.length > 0 && <> · <span className="font-semibold">Also:</span> {secondary.map((g) => g[0].label).join(", ")}</>}
          {subs.length > 0 && <> · <span className="font-semibold">Subgenre:</span> {subs.map((g) => g[0].label).join(", ")}</>}
        </p>
        <dl className="mt-3 space-y-3">
          {DIMENSIONS.map((dim) => {
            const items = groups.get(dim.key) ?? [];
            if (!items.length && !reviewMode) return null;
            return (
              <div key={dim.key}>
                <dt className="text-sm font-semibold text-muted">{dim.label}</dt>
                <dd className="mt-1 flex flex-wrap gap-1.5">
                  {items.length ? items.map((g) => {
                    const top = g[0];
                    const machineOnly = top.provenance === "machine_inferred";
                    const id = `${top.attr_key}`;
                    return (
                      <span key={id} className="inline-flex max-w-full flex-col">
                        <button onClick={() => setOpen(open === id ? null : id)} aria-expanded={open === id}
                          className={`inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 text-left text-sm ${machineOnly ? "border-dashed border-ai/60" : "border-line bg-sunken"}`}>
                          <span className="truncate">{top.label}</span>
                          <Badge tone={PROV[top.provenance].tone}>{PROV[top.provenance].label}</Badge>
                        </button>
                      </span>
                    );
                  }) : <span className="text-sm text-muted">Unknown</span>}
                </dd>
                {items.filter((g) => open === g[0].attr_key).map((g) => (
                  <div key={g[0].attr_key} className="mt-2 space-y-2 rounded-xl bg-sunken p-3 text-sm">
                    {g.map((a, i) => (
                      <div key={i}>
                        <p className="font-semibold">{METHOD_LABEL[a.method] ?? a.method}{strength(a) && <span className="font-normal text-muted"> · {strength(a)}</span>}</p>
                        {a.evidence_text && <p className="break-words text-muted">{a.evidence_text}</p>}
                        {a.model_version && <p className="break-all text-xs text-muted">Model: {a.model_version}</p>}
                      </div>
                    ))}
                    <SourceButton label="What is this?" target={{ kind: "calc", topic: "trait", title: g[0].label, version: g[0].model_version ?? undefined, facts: [["Status", PROV[g[0].provenance].label], ["Method", METHOD_LABEL[g[0].method] ?? g[0].method]] }} />
                    {can && (
                      <div className="flex flex-wrap gap-2 pt-1">
                        {g[0].provenance === "machine_inferred" && <>
                          <button className="btn" disabled={busy} onClick={() => decide([{ attr_key: g[0].attr_key, decision: "approve" }])}>✓ Correct</button>
                          <button className="btn" disabled={busy} onClick={() => decide([{ attr_key: g[0].attr_key, decision: "reject" }])}>✕ Wrong</button>
                        </>}
                        {g[0].provenance === "manually_verified" && g[0].method === "manual_review" &&
                          <button className="btn" disabled={busy} onClick={() => decide([{ attr_key: g[0].attr_key, decision: "clear" }])}>Undo my decision</button>}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            );
          })}
        </dl>
        {can && (
          <div className="mt-4 space-y-3 border-t border-line pt-3">
            {(() => {
              const pending = collapse(d.rows).filter((g) => g[0].provenance === "machine_inferred");
              return pending.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm text-muted">{pending.length} AI suggestions to check.</span>
                  <button className="btn" disabled={busy} onClick={() => decide(pending.map((g) => ({ attr_key: g[0].attr_key, decision: "approve" as Decision })))}>All correct</button>
                </div>
              );
            })()}
            {adding ? <AddValue tax={tax.data ?? []} busy={busy} onAdd={(k) => decide([{ attr_key: k, decision: "add" }])} onClose={() => setAdding(false)} />
              : <button className="btn" onClick={() => setAdding(true)}>+ Add a missing trait</button>}
            <div>
              <button className="btn" disabled={busy} onClick={() => decide([], true)}>I checked every mechanic of this game</button>
              <p className="mt-1 text-xs text-muted">Use this once the mechanics list is complete. Mechanics you did not approve then count as “not in this game”, which lets us measure and improve the AI.</p>
            </div>
          </div>
        )}
        {msg && <p role="status" className="mt-2 text-sm">{msg}</p>}
      </Card>
    </Section>
  );
}

function AddValue({ tax, busy, onAdd, onClose }: { tax: TaxAttr[]; busy: boolean; onAdd: (key: string) => void; onClose: () => void }) {
  const [dim, setDim] = useState("mechanic");
  const [key, setKey] = useState("");
  const opts = tax.filter((t) => t.dimension === dim);
  return (
    <div className="flex flex-wrap items-end gap-2">
      <label className="text-sm">Kind
        <select className="field mt-1 block" value={dim} onChange={(e) => { setDim(e.target.value); setKey(""); }}>
          {DIMENSIONS.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
        </select>
      </label>
      <label className="min-w-0 flex-1 text-sm">Trait
        <select className="field mt-1 block w-full" value={key} onChange={(e) => setKey(e.target.value)}>
          <option value="">Choose…</option>
          {opts.map((t) => <option key={t.attr_key} value={t.attr_key}>{t.category ? `${t.category}: ` : ""}{t.label}</option>)}
        </select>
      </label>
      <button className="btn" disabled={!key || busy} onClick={() => { onAdd(key); setKey(""); }}>Add</button>
      <button className="btn" onClick={onClose}>Close</button>
    </div>
  );
}

/** Nearest games by the meaning of their store descriptions (multilingual embeddings). */
export function DescriptionTwins({ appId, limit = 10, title = "Games with similar descriptions" }: { appId: number; limit?: number; title?: string }) {
  const q = useAsync(async () => {
    const sim = await intelApi.similar(appId, limit);
    const meta = await api.meta(sim.map((s) => s.app_id));
    return { sim, meta };
  }, [appId, limit]);
  if (!q.data || !q.data.sim.length) return null;
  return (
    <Section title={title} hint={<>Games whose store descriptions mean similar things, in any language. <Help>
      An open-source language model turns each description into numbers; games with close numbers are listed here.
      The similarity (from −1 to 1) is not a probability and says nothing about sales or quality.</Help></>}>
      <Card pad={false}>
        <ul className="divide-y divide-line">
          {q.data.sim.map((s) => {
            const m = q.data!.meta.get(s.app_id);
            return (
              <li key={s.app_id}>
                <Link to={`/game/${s.app_id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-sunken">
                  <GameIcon src={m?.icon} name={s.name} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{s.name}</span>
                    <span className="block truncate text-xs text-muted">{storeName(s.store_id)}{s.main_genre ? ` · ${s.main_genre}` : ""}</span>
                  </span>
                  <span className="shrink-0 text-right text-xs text-muted">similarity<span className="block font-semibold tabular-nums text-fg">{s.similarity.toFixed(2)}</span></span>
                </Link>
              </li>
            );
          })}
        </ul>
      </Card>
    </Section>
  );
}
