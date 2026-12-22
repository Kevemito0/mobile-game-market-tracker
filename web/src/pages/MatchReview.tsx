import { useState } from "react";
import { Link } from "react-router-dom";
import { api, type MatchSuggestion } from "../lib/data";
import { useAsync } from "../lib/hooks";
import { storeName } from "../lib/format";
import { Badge, Card, Empty, Help, Load, Note, Page, Section } from "../components/ui";

const METHOD: Record<string, string> = {
  exact_title: "Same title (ignoring case and punctuation)",
  title_with_subtitle: "Store title starts with this name, then a subtitle",
  title_and_publisher: "Same title, and the publisher appears in the store's developer name",
};

/** Suggested links between game names in imported figures and our games. Nothing is linked until
 *  a person allowed to import confirms the store listing. */
export default function MatchReview() {
  const q = useAsync(async () => {
    const access = await api.externalAccess();
    return { access, rows: access.installed ? await api.matchSuggestions() : [] };
  }, []);
  const [busy, setBusy] = useState<number | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const decide = async (s: MatchSuggestion, d: "confirm" | "reject") => {
    setBusy(s.suggestion_id); setMsg(null);
    try {
      const r = await api.decideMatch(s.suggestion_id, d);
      setMsg(d === "confirm" ? `Linked “${s.target_name}” (${r.linked} ${r.linked === 1 ? "record" : "records"}).` : `Rejected the suggestion for “${s.target_name}”.`);
      q.reload();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally { setBusy(null); }
  };
  const refresh = async () => {
    setMsg(null);
    try { const r = await api.refreshMatches(); setMsg(`${r.new_suggestions} new suggestions.`); q.reload(); }
    catch (e) { setMsg(e instanceof Error ? e.message : String(e)); }
  };

  return (
    <Page title="Match imported games" subtitle="Link game names from imported figures and release news to the games we track."
      actions={q.data?.access.canImport ? <button className="btn" onClick={refresh}>Look for new matches</button> : undefined}>
      <Note>Imported sources give a game's name, not its store ID. We suggest a game only when exactly one game we track has that title. A person must check the store listing and confirm; nothing is linked automatically.</Note>
      {msg && <p role="status" className="text-sm">{msg}</p>}
      <Load q={q}>
        {(d) => !d.access.installed ? <Empty title="External data is not set up." />
          : !d.rows.length ? <Empty icon="✅" title="No open suggestions">Names without a single clear match stay “not matched”.</Empty>
            : (
              <Section title={`${d.rows.length} suggestions`} hint={<>Check the store link before confirming. <Help>Confirming links every figure with this exact name to the game. Rejecting hides the suggestion; it will not come back.</Help></>}>
                <div className="space-y-3">
                  {d.rows.map((s) => (
                    <Card key={s.suggestion_id}>
                      <p className="flex flex-wrap items-center gap-2 font-semibold">“{s.target_name}” <Badge>{s.kind === "metric" ? `${s.figures} ${s.figures === 1 ? "figure" : "figures"}` : "release"}</Badge></p>
                      <p className="mt-1 text-sm">→ <Link to={`/game/${s.app_id}`} className="font-semibold text-accent">{s.evidence.store_title ?? `App ${s.store_app_id}`}</Link> <span className="text-muted">· {storeName(s.store_id)} ID {s.store_app_id}</span></p>
                      <p className="text-xs text-muted">{METHOD[s.method] ?? s.method}{s.evidence.developers ? ` · developer: ${s.evidence.developers}` : ""}{s.evidence.publisher ? ` · source's publisher: ${s.evidence.publisher}` : ""}</p>
                      {d.access.canImport ? (
                        <div className="mt-3 flex gap-2">
                          <button className="btn-primary" disabled={busy === s.suggestion_id} onClick={() => decide(s, "confirm")}>Confirm link</button>
                          <button className="btn" disabled={busy === s.suggestion_id} onClick={() => decide(s, "reject")}>Not the same game</button>
                        </div>
                      ) : <p className="mt-2 text-xs text-muted">Only an account allowed to import can confirm links.</p>}
                    </Card>
                  ))}
                </div>
              </Section>
            )}
      </Load>
    </Page>
  );
}
