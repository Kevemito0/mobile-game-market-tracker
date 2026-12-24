import { useState } from "react";
import { Link } from "react-router-dom";
import { datasetCounts, parseDatasetCsv, parseDatasetJson } from "../lib/dataset";
import { importApi, LICENCES, parseGames, type ImportPreview } from "../lib/health";
import { useAsync } from "../lib/hooks";
import { bytes, date, num } from "../lib/format";
import { Badge, Card, Empty, Load, Note } from "./ui";

const today = () => new Date().toISOString().slice(0, 10);
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const SECTION: Record<string, string> = { sources: "Sources", game_metrics: "Game figures", market_metrics: "Market figures", benchmarks: "Benchmarks", releases: "Release news", release_discovery: "Release news", metrics: "Figures" };
const BASIS: Record<string, string> = { store_id: "same store ID", title_and_developer: "same title and developer", title: "same title only" };

/** Figures files carry our dataset layout; anything else is read as a list of games. */
function read(name: string, text: string): { kind: "figures" | "games"; body: Record<string, unknown>; summary: string } {
  const json = !/\.csv$/i.test(name);
  const figures = json ? /"schema_version"/.test(text.slice(0, 4000)) : /(^|,)\s*"?section"?\s*(,|$)/i.test(text.replace(/^\uFEFF/, "").split(/\r?\n/, 1)[0]);
  if (figures) {
    const data = json ? parseDatasetJson(text) : parseDatasetCsv(text, today());
    return { kind: "figures", body: { data }, summary: Object.entries(datasetCounts(data)).map(([k, v]) => `${SECTION[k] ?? k}: ${v}`).join(" · ") };
  }
  const rows = parseGames(text, json);
  return { kind: "games", body: { rows }, summary: `${num(rows.length)} games` };
}

export function FileImport() {
  const [file, setFile] = useState<(ReturnType<typeof read> & { name: string }) | null>(null), [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const [source, setSource] = useState(""), [url, setUrl] = useState(""), [licence, setLicence] = useState(""), [p, setP] = useState<ImportPreview | null>(null), [done, setDone] = useState(false);
  const change = <T,>(f: (v: T) => void) => (v: T) => { f(v); setP(null); setDone(false); };          // a preview only holds for exactly what was previewed
  const onFile = async (f?: File) => {
    setFile(null); setP(null); setError(null); setDone(false);
    if (!f) return;
    try { setFile({ ...read(f.name, await f.text()), name: f.name }); } catch (e) { setError(msg(e)); }
  };
  const payload = file && { kind: file.kind, file_name: file.name, source, source_url: url, licence, ...file.body };
  const act = async (f: () => Promise<void>) => { setBusy(true); setError(null); try { await f(); } catch (e) { setError(msg(e)); } setBusy(false); };
  return (
    <div className="space-y-4">
      <Card title="1 · Your file">
        <div className="space-y-3 text-sm">
          <p>A CSV or JSON file: either a list of games (columns such as <code>title</code>, <code>developer</code>, <code>apple_id</code>, <code>package_name</code>), or a file with figures in our dataset layout (see docs/EXTERNAL_DATA.md).</p>
          <input type="file" accept=".json,.csv,application/json,text/csv" onChange={(e) => onFile(e.target.files?.[0])} className="block w-full text-sm" aria-label="File to import" />
          {file && <p className="rounded-xl bg-sunken p-3"><b className="break-words">{file.name}</b><br />{file.summary}</p>}
        </div>
      </Card>
      <Card title="2 · Where it comes from">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-xs font-semibold text-muted">Source<input className="field" value={source} onChange={(e) => change(setSource)(e.target.value)} placeholder="Who made this file?" /></label>
          <label className="flex flex-col gap-1 text-xs font-semibold text-muted">Link (if there is one)<input className="field" type="url" value={url} onChange={(e) => change(setUrl)(e.target.value)} placeholder="https://…" /></label>
          <label className="flex flex-col gap-1 text-xs font-semibold text-muted">What are we allowed to do with it?<select className="field" value={licence} onChange={(e) => change(setLicence)(e.target.value)}><option value="">Choose…</option>{LICENCES.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}</select></label>
        </div>
        {licence && !LICENCES.find((l) => l.value === licence)?.ok && <div className="mt-3"><Note tone="warn">You can look at the file, but it cannot be imported with this licence.</Note></div>}
      </Card>
      {error && <p role="alert" className="rounded-xl bg-down/10 px-3 py-2 text-sm text-down">{error}</p>}
      <button className="btn-primary" disabled={!file || !source.trim() || !licence || busy} onClick={() => act(async () => setP(await importApi.preview(payload)))}>{busy && !p ? "Checking…" : "Check the file"}</button>
      {p && (
        <Card title="3 · What would happen">
          <div className="space-y-3 text-sm" role="status">
            {p.kind === "games" ? (
              <>
                <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {([["Rows", p.rows], ["Usable", p.usable], ["Known by store ID", p.matched], ["Possible match", p.suggested], ["Not known to us", p.unknown_game], ["Without a store ID", p.without_store_id], ["Twice in the file", p.duplicates], ["Imported before", p.already_imported]] as const)
                    .map(([l, v]) => <li key={l} className="rounded-xl bg-sunken px-3 py-2"><span className="block text-lg font-bold tabular-nums">{num(v ?? 0)}</span><span className="text-xs text-muted">{l}</span></li>)}
                </ul>
                <ul className="max-h-72 divide-y divide-line overflow-y-auto rounded-xl border border-line">
                  {(p.examples ?? []).slice(0, 50).map((x) => <li key={x.row} className="px-3 py-2"><b className="break-words">{x.title ?? `Row ${x.row}`}</b><span className={`block text-xs ${x.problem ? "text-down" : "text-muted"}`}>{x.problem ? `Left out: ${x.problem}` : x.match === "matched" ? "Match: same store ID" : x.match === "suggested" ? `Possible match, ${BASIS[x.basis ?? ""] ?? x.basis}: waits for your answer` : "No match"}</span></li>)}
                </ul>
              </>
            ) : (
              <>
                <p>Would be saved: {Object.entries(p.accepted ?? {}).map(([k, v]) => `${v} ${(SECTION[k] ?? k).toLowerCase()}`).join(", ") || "nothing"}. New: {Object.entries(p.newly_created ?? {}).map(([k, v]) => `${v} ${(SECTION[k] ?? k).toLowerCase()}`).join(", ") || "nothing"}.</p>
                {(p.rejected ?? []).map((r, i) => <p key={i} className="rounded-lg bg-sunken px-3 py-2"><b>{SECTION[r.section] ?? r.section} #{r.index}</b>: {r.reason}</p>)}
              </>
            )}
            <p className="text-muted">Needs about {bytes(p.bytes)}. The database is {p.storage.pct}% full.</p>
            {p.licence_problem && <Note tone="warn">{p.licence_problem}</Note>}
            {!p.fits && <Note tone="warn">There is not enough room for this file.</Note>}
            <p>Nothing is saved yet. Imported values are kept as written, apart from our own store data, and never change a score.</p>
            {done ? <p className="font-semibold text-up">Imported. You can undo it under “Imported so far”.</p>
              : <button className="btn-primary" disabled={busy || !!p.licence_problem || !p.fits || (p.kind === "games" && !p.usable)} onClick={() => act(async () => { await importApi.run(payload); setDone(true); })}>{busy ? "Importing…" : "Import"}</button>}
          </div>
        </Card>
      )}
    </div>
  );
}

export function ImportHistory() {
  const q = useAsync(async () => { const [batches, open, audit] = await Promise.all([importApi.batches(), importApi.openRows(), importApi.audit()]); return { batches, open, audit }; }, []);
  const [error, setError] = useState<string | null>(null), [ask, setAsk] = useState<number | null>(null);
  const act = async (f: () => Promise<unknown>) => { setError(null); try { await f(); setAsk(null); q.reload(); } catch (e) { setError(msg(e)); } };
  return (
    <Load q={q}>
      {(d) => (
        <div className="space-y-4">
          {error && <p role="alert" className="rounded-xl bg-down/10 px-3 py-2 text-sm text-down">{error}</p>}
          {d.open.length > 0 && (
            <Card title="Is it the same game?" pad={false}>
              <ul className="divide-y divide-line">{d.open.map((r) => (
                <li key={r.row_id} className="flex flex-wrap items-center gap-2 px-4 py-3 text-sm"><span className="min-w-0 flex-1 basis-52"><b className="break-words">{r.title}</b>{r.developer && ` · ${r.developer}`}<span className="block text-xs text-muted">{BASIS[r.match_basis] ?? r.match_basis} · <Link className="text-accent" to={`/game/${r.app_id}`}>our game</Link></span></span>
                  <button className="btn" onClick={() => act(() => importApi.decide(r.row_id, "confirmed"))}>Same game</button><button className="btn" onClick={() => act(() => importApi.decide(r.row_id, "rejected"))}>Different</button></li>))}</ul>
            </Card>
          )}
          {d.batches.length ? (
            <Card title="Files imported so far" pad={false}>
              <ul className="divide-y divide-line">{d.batches.map((b) => (
                <li key={b.batch_id} className="px-4 py-3 text-sm">
                  <div className="flex flex-wrap items-center gap-2"><b className="min-w-0 break-words">{b.file_name}</b><Badge tone={b.status === "undone" ? "neutral" : "ok"}>{b.status === "undone" ? "undone" : "imported"}</Badge></div>
                  <p className="text-xs text-muted">{date(b.imported_at)} · {b.source} · {LICENCES.find((l) => l.value === b.licence)?.label ?? b.licence}</p>
                  {b.status === "imported" && (ask === b.batch_id
                    ? <div className="mt-2 flex flex-wrap items-center gap-2"><span>Remove everything this file added?</span><button className="btn text-down" onClick={() => act(() => importApi.undo(b.batch_id))}>Yes, undo</button><button className="btn" onClick={() => setAsk(null)}>Keep</button></div>
                    : <button className="btn mt-2 text-xs" onClick={() => setAsk(b.batch_id)}>Undo</button>)}
                </li>))}</ul>
            </Card>
          ) : <Empty title="No file imported yet" />}
          <Audit rows={d.audit} />
        </div>
      )}
    </Load>
  );
}

const USE: Record<string, [string, "ok" | "warn" | "info" | "neutral"]> = { waiting_for_match: ["waits for a match", "warn"], game_context: ["shown with its game", "ok"], market_context: ["background", "info"], benchmark: ["benchmark", "info"] };
function Audit({ rows }: { rows: Awaited<ReturnType<typeof importApi.audit>> }) {
  if (!rows.length) return null;
  const by = rows.reduce<Record<string, typeof rows>>((a, r) => { (a[r.use] ??= []).push(r); return a; }, {});
  return (
    <Card title={`Outside figures we hold (${rows.length})`} pad={false} footer="None of these figures is part of a score. They are estimates by others, with their own periods and methods.">
      {Object.entries(by).map(([use, rs]) => (
        <details key={use} className="border-b border-line px-4 py-3 text-sm last:border-0"><summary className="cursor-pointer"><Badge tone={USE[use]?.[1] ?? "neutral"}>{USE[use]?.[0] ?? use.replace(/_/g, " ")}</Badge> <b>{rs.length}</b></summary>
          <ul className="mt-2 space-y-2">{rs.map((r) => <li key={r.metric_id}><b>{r.subject ?? r.metric_name}</b> · {r.metric_name}<span className="block text-xs text-muted">{r.reason}</span></li>)}</ul></details>))}
    </Card>
  );
}
