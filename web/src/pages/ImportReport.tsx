import { useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, type DatasetResult, type ExternalSource, type MetricInput, type ReportInput } from "../lib/data";
import { useAsync } from "../lib/hooks";
import { COUNTRY_NAMES, date } from "../lib/format";
import { parseTrendsCsv, TRENDS_LIMITATIONS, TRENDS_METHODOLOGY, type TrendsParse } from "../lib/trendsCsv";
import { CLASS_INFO, METRIC_TYPES, metricValue } from "../components/External";
import { Card, Chips, Empty, Help, Load, Note, Page } from "../components/ui";
import { CSV_COLUMNS, datasetCounts, parseDatasetCsv, parseDatasetJson, type Dataset } from "../lib/dataset";

const today = () => new Date().toISOString().slice(0, 10);
const CURRENCIES = ["USD", "EUR", "GBP", "CNY", "JPY", "KRW"];
const UNIT_OPTIONS: [string, string][] = [
  ["count", "Count (number)"], ["percent", "Percent (%)"], ["percentage_points", "Percentage points"], ["ratio", "Ratio (×)"],
  ["minutes", "Minutes"], ["seconds", "Seconds"], ["days", "Days"], ["index_0_100", "Index 0–100"],
  ...CURRENCIES.map((c) => [c, `Money (${c})`] as [string, string]),
];

function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    // the "?" button sits outside the <label>: a label binds to its first form control
    <div className="relative min-w-0">
      <label className="flex min-w-0 flex-col gap-1 text-xs font-semibold text-muted">
        <span className={hint ? "pr-7" : ""}>{label}</span>
        {children}
      </label>
      {hint && <span className="absolute right-0 top-[-3px]"><Help>{hint}</Help></span>}
    </div>
  );
}

const blankMetric = (): MetricInput => ({
  metric_type: "downloads", metric_name: "", unit: "count", value: null, value_qualifier: "exact", value_low: null, value_high: null,
  data_class: "estimated", period_start: "", period_end: "", country: "ww", platform: "ios_android", normalized_genre: null,
  genre_label: "", game_name: "", source_locator: "",
});

export default function ImportReport() {
  const q = useAsync(async () => {
    const access = await api.externalAccess();
    if (!access.canImport) return { access, sources: [] as ExternalSource[], genres: [] as string[] };
    const [sources, genres] = await Promise.all([api.externalSources(), api.normalizedGenres()]);
    return { access, sources: sources.filter((s) => s.import_status === "allowed" || s.import_status === "restricted"), genres };
  }, []);
  const [mode, setMode] = useState<"manual" | "trends" | "dataset">("manual");

  return (
    <Page title="Add outside figures" subtitle="Enter numbers from a public report, or upload a Google Trends CSV you downloaded yourself.">
      <Load q={q}>
        {(d) => !d.access.canImport ? (
          <Empty icon="🔒" title="This account can't import">Importing is switched on per account (see docs/EXTERNAL_DATA.md).</Empty>
        ) : (
          <>
            <Chips label="What are you adding?" value={mode} onChange={setMode}
              options={[{ value: "manual", label: "📄 Figures from a report or article" }, { value: "trends", label: "📈 Google Trends CSV" },
                { value: "dataset", label: "🗂️ Dataset file (JSON or CSV)" }]} />
            {mode === "manual" ? <ManualForm sources={d.sources} genres={d.genres} />
              : mode === "trends" ? <TrendsForm genres={d.genres} /> : <DatasetForm />}
          </>
        )}
      </Load>
    </Page>
  );
}

function useSubmit() {
  const nav = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (r: ReportInput) => {
    setBusy(true); setError(null);
    try { await api.importReport(r); nav("/reports"); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  return { busy, error, submit };
}

function ReportFields({ r, set, sources, fixedSource }: {
  r: ReportInput; set: (p: Partial<ReportInput>) => void; sources?: ExternalSource[]; fixedSource?: string;
}) {
  const src = sources?.find((s) => s.source_key === r.source_key);
  return (
    <Card title="1 · Where the figures come from">
      <div className="grid gap-3 sm:grid-cols-2">
        {sources && (
          <Field label="Source">
            <select className="field" value={r.source_key} onChange={(e) => set({ source_key: e.target.value })} required>
              <option value="">Choose…</option>
              {sources.map((s) => <option key={s.source_key} value={s.source_key}>{s.name}</option>)}
            </select>
          </Field>
        )}
        {fixedSource && <Field label="Source"><input className="field" value={fixedSource} disabled /></Field>}
        <Field label="Report or page title"><input className="field" value={r.title} onChange={(e) => set({ title: e.target.value })} required /></Field>
        <Field label="Link to the source" hint="The exact page or PDF the numbers come from, so anyone can check them.">
          <input className="field" type="url" placeholder="https://…" value={r.url} onChange={(e) => set({ url: e.target.value })} required />
        </Field>
        <Field label="Published on" hint="The date the source published it. For a Google Trends export, the day you downloaded it.">
          <input className="field" type="date" max={today()} value={r.publication_date} onChange={(e) => set({ publication_date: e.target.value })} required />
        </Field>
        <Field label="You read it on"><input className="field" type="date" max={today()} value={r.retrieved_on} onChange={(e) => set({ retrieved_on: e.target.value })} required /></Field>
        <Field label="Market covered" hint="For example “Worldwide, iOS and Google Play” or “United States, iPhone”.">
          <input className="field" value={r.market_scope} onChange={(e) => set({ market_scope: e.target.value })} required />
        </Field>
        <Field label="How the source made the numbers (methodology)" hint="Copy or summarise the source's own method note. At least a sentence.">
          <textarea className="field min-h-20" value={r.methodology} onChange={(e) => set({ methodology: e.target.value })} required minLength={10} />
        </Field>
        <Field label="Limitations" hint="What the numbers don't cover: for example “estimates from chart positions”, “only apps using its SDK”, “China Android not included”.">
          <textarea className="field min-h-20" value={r.limitations} onChange={(e) => set({ limitations: e.target.value })} required minLength={10} />
        </Field>
      </div>
      {src?.import_status === "restricted" && (
        <div className="mt-3"><Note tone="warn">{src.name}: figures may be noted here for your private use only, with the link. Don't republish them. {src.terms_note}</Note></div>
      )}
    </Card>
  );
}

function ManualForm({ sources, genres }: { sources: ExternalSource[]; genres: string[] }) {
  const [r, setR] = useState<ReportInput>({ source_key: "", title: "", url: "", publication_date: "", retrieved_on: today(),
    market_scope: "", methodology: "", limitations: "", metrics: [blankMetric()] });
  const set = (p: Partial<ReportInput>) => setR((x) => ({ ...x, ...p }));
  const setM = (i: number, p: Partial<MetricInput>) => setR((x) => ({ ...x, metrics: x.metrics.map((m, j) => (j === i ? { ...m, ...p } : m)) }));
  const { busy, error, submit } = useSubmit();

  const clean = (): ReportInput => ({
    ...r, metrics: r.metrics.map((m) => ({
      ...m, value: m.value_qualifier === "range" ? null : m.value,
      value_low: m.value_qualifier === "range" ? m.value_low : null, value_high: m.value_qualifier === "range" ? m.value_high : null,
      country: m.country || null, platform: m.platform || null, normalized_genre: m.normalized_genre || null,
    })),
  });

  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); submit(clean()); }}>
      <ReportFields r={r} set={set} sources={sources} />
      <Card title="2 · The figures">
        <div className="space-y-4">
          {r.metrics.map((m, i) => (
            <fieldset key={i} className="space-y-3 rounded-xl border border-line p-3">
              <legend className="px-1 text-xs font-semibold text-muted">Figure {i + 1}</legend>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <Field label="Kind of figure" hint={METRIC_TYPES[m.metric_type]?.help}>
                  <select className="field" value={m.metric_type} onChange={(e) => setM(i, { metric_type: e.target.value, unit: e.target.value === "revenue" || e.target.value === "market_size" ? "USD" : m.unit })}>
                    {Object.entries(METRIC_TYPES).filter(([k]) => k !== "search_interest").map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
                  </select>
                </Field>
                <Field label="What it measures" hint="In the source's words, e.g. “Puzzle game downloads, year-on-year change”.">
                  <input className="field" value={m.metric_name} onChange={(e) => setM(i, { metric_name: e.target.value })} required />
                </Field>
                <Field label="Is it measured or estimated?" hint={<>{Object.values(CLASS_INFO).map((c) => <span key={c.label} className="block"><b>{c.label}:</b> {c.help}</span>)}</>}>
                  <select className="field" value={m.data_class} onChange={(e) => setM(i, { data_class: e.target.value })}>
                    <option value="estimated">Estimate (the source's model)</option>
                    <option value="actual">Actual (measured by the source)</option>
                    <option value="derived">Derived (calculated from other data)</option>
                  </select>
                </Field>
                <Field label="How the value is given">
                  <select className="field" value={m.value_qualifier} onChange={(e) => setM(i, { value_qualifier: e.target.value })}>
                    <option value="exact">Exact number</option><option value="approx">About (≈)</option><option value="rounded">Rounded</option>
                    <option value="range">A range (from – to)</option><option value="less_than">Less than</option><option value="greater_than">More than</option>
                  </select>
                </Field>
                {m.value_qualifier === "range" ? (
                  <div className="grid grid-cols-2 gap-2">
                    <Field label="From"><input className="field" type="number" step="any" value={m.value_low ?? ""} onChange={(e) => setM(i, { value_low: e.target.value === "" ? null : Number(e.target.value) })} required /></Field>
                    <Field label="To"><input className="field" type="number" step="any" value={m.value_high ?? ""} onChange={(e) => setM(i, { value_high: e.target.value === "" ? null : Number(e.target.value) })} required /></Field>
                  </div>
                ) : (
                  <Field label="Value"><input className="field" type="number" step="any" value={m.value ?? ""} onChange={(e) => setM(i, { value: e.target.value === "" ? null : Number(e.target.value) })} required /></Field>
                )}
                <Field label="Unit">
                  <select className="field" value={m.unit} onChange={(e) => setM(i, { unit: e.target.value })}>
                    {UNIT_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                </Field>
                <Field label="Period from" hint="The time the figure describes (e.g. 2026-01-01 to 2026-03-31 for Q1), not the publication date.">
                  <input className="field" type="date" max={today()} value={m.period_start} onChange={(e) => setM(i, { period_start: e.target.value })} required />
                </Field>
                <Field label="Period to"><input className="field" type="date" max={today()} min={m.period_start} value={m.period_end} onChange={(e) => setM(i, { period_end: e.target.value })} required /></Field>
                <Field label="Country">
                  <select className="field" value={m.country ?? ""} onChange={(e) => setM(i, { country: e.target.value })}>
                    <option value="ww">Worldwide</option>
                    {Object.entries(COUNTRY_NAMES).map(([c, n]) => <option key={c} value={c}>{n}</option>)}
                    <option value="">Other / several (describe in “Market covered”)</option>
                  </select>
                </Field>
                <Field label="Platform">
                  <select className="field" value={m.platform ?? ""} onChange={(e) => setM(i, { platform: e.target.value })}>
                    <option value="ios_android">iOS + Android</option><option value="ios">iOS</option><option value="android">Android</option>
                    <option value="pc">PC</option><option value="all">All platforms</option><option value="">Not stated</option>
                  </select>
                </Field>
                <Field label="Genre (as the source calls it)"><input className="field" value={m.genre_label ?? ""} onChange={(e) => setM(i, { genre_label: e.target.value })} /></Field>
                <Field label="Matches our genre" hint="Only pick one when the source's genre clearly means the same thing. Leave empty if unsure — it is never guessed.">
                  <select className="field" value={m.normalized_genre ?? ""} onChange={(e) => setM(i, { normalized_genre: e.target.value })}>
                    <option value="">No clear match</option>
                    {genres.map((g) => <option key={g} value={g}>{g}</option>)}
                  </select>
                </Field>
                <Field label="Game (if about one game)"><input className="field" value={m.game_name ?? ""} onChange={(e) => setM(i, { game_name: e.target.value })} /></Field>
                <Field label="Where in the source" hint="Page, chart or table number, so it can be found again."><input className="field" value={m.source_locator ?? ""} onChange={(e) => setM(i, { source_locator: e.target.value })} /></Field>
              </div>
              <div className="flex items-center justify-between text-sm">
                <span className="text-muted">Shows as: <b className="text-fg">{metricValue({ ...m, value: m.value })}</b></span>
                {r.metrics.length > 1 && <button type="button" className="btn text-xs" onClick={() => set({ metrics: r.metrics.filter((_, j) => j !== i) })}>Remove</button>}
              </div>
            </fieldset>
          ))}
          <button type="button" className="btn" onClick={() => set({ metrics: [...r.metrics, { ...blankMetric(), period_start: r.metrics.at(-1)?.period_start ?? "", period_end: r.metrics.at(-1)?.period_end ?? "" }] })}>+ Another figure</button>
        </div>
      </Card>
      <SubmitBar busy={busy} error={error} label={`Save ${r.metrics.length} figure${r.metrics.length === 1 ? "" : "s"}`} />
    </form>
  );
}

function SubmitBar({ busy, error, label, disabled }: { busy: boolean; error: string | null; label: string; disabled?: boolean }) {
  return (
    <div className="space-y-2">
      {error && <p role="alert" className="rounded-xl bg-down/10 px-3 py-2 text-sm text-down">Not saved: {error}</p>}
      <div className="flex gap-2">
        <button type="submit" className="btn-primary" disabled={busy || disabled}>{busy ? "Saving…" : label}</button>
        <Link to="/reports" className="btn">Cancel</Link>
      </div>
    </div>
  );
}

function TrendsForm({ genres }: { genres: string[] }) {
  const [parsed, setParsed] = useState<TrendsParse | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [genreFor, setGenreFor] = useState<Record<string, string>>({});
  const [r, setR] = useState<ReportInput>({ source_key: "google_trends_csv", title: "", url: "", publication_date: today(), retrieved_on: today(),
    market_scope: "Google Search", methodology: TRENDS_METHODOLOGY, limitations: TRENDS_LIMITATIONS, metrics: [] });
  const set = (p: Partial<ReportInput>) => setR((x) => ({ ...x, ...p }));
  const { busy, error, submit } = useSubmit();

  const onFile = async (f: File | undefined) => {
    setParsed(null); setParseError(null);
    if (!f) return;
    try {
      const p = parseTrendsCsv(await f.text());
      setParsed(p);
      set({ title: `Google Trends: ${p.series.map((s) => s.keyword).join(", ")}`,
        market_scope: `Google Search, ${[...new Set(p.series.map((s) => s.region ?? "region not stated"))].join(", ")}` });
    } catch (e) { setParseError(e instanceof Error ? e.message : String(e)); }
  };

  return (
    <form className="space-y-4" onSubmit={(e) => {
      e.preventDefault();
      if (!parsed) return;
      submit({ ...r, metrics: parsed.metrics.map((m) => ({ ...m, normalized_genre: genreFor[m.keyword ?? ""] || null })) });
    }}>
      <Card title="1 · Your CSV file">
        <div className="space-y-3 text-sm">
          <p>On <a className="text-accent" href="https://trends.google.com" target="_blank" rel="noopener noreferrer">trends.google.com</a>, search your terms, then press the download button (⤓) on the <b>Interest over time</b> chart. Upload that file here. Nothing is downloaded automatically.</p>
          <input type="file" accept=".csv,text/csv" onChange={(e) => onFile(e.target.files?.[0])} className="block w-full text-sm" />
          {parseError && <p role="alert" className="rounded-xl bg-down/10 px-3 py-2 text-down">{parseError}</p>}
          {parsed && (
            <div className="rounded-xl bg-sunken p-3">
              <p><b>{parsed.series.length} search term{parsed.series.length === 1 ? "" : "s"}</b>, {parsed.granularity}ly values from {parsed.firstDate} to {parsed.lastDate} — {parsed.metrics.length} values{parsed.skipped ? `, ${parsed.skipped} empty cells left out` : ""}.</p>
              <ul className="mt-2 space-y-2">
                {parsed.series.map((s) => (
                  <li key={s.keyword} className="flex flex-wrap items-center justify-between gap-2">
                    <span>“{s.keyword}” · {s.region ?? "region not stated"} · {s.points} values</span>
                    <select className="field py-1 text-xs" aria-label={`Genre for ${s.keyword}`} value={genreFor[s.keyword] ?? ""} onChange={(e) => setGenreFor((g) => ({ ...g, [s.keyword]: e.target.value }))}>
                      <option value="">Not a genre term</option>
                      {genres.map((g) => <option key={g} value={g}>Genre: {g}</option>)}
                    </select>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-xs text-muted">Link a term to a genre only when the search term clearly names that kind of game (e.g. “puzzle games” → Puzzle).</p>
            </div>
          )}
        </div>
      </Card>
      {parsed && <ReportFields r={r} set={set} fixedSource="Google Trends (manual CSV export)" />}
      {parsed && <Note>Paste the address of your Google Trends page as the link. Values are a 0–100 index relative to the highest point in this export, saved as <b>Derived</b>.</Note>}
      <SubmitBar busy={busy} error={error} label={parsed ? `Save ${parsed.metrics.length} values` : "Choose a file first"} disabled={!parsed} />
    </form>
  );
}

const SECTION_LABEL: Record<string, string> = {
  sources: "Sources", game_metrics: "Game figures", market_metrics: "Market figures", benchmarks: "Benchmarks",
  releases: "Release news", release_discovery: "Release news", metrics: "Figures",
};

function DatasetForm() {
  const [data, setData] = useState<Dataset | null>(null);
  const [fileName, setFileName] = useState("");
  const [parseError, setParseError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<DatasetResult | null>(null);

  const onFile = async (f: File | undefined) => {
    setData(null); setParseError(null); setResult(null); setError(null);
    if (!f) return;
    setFileName(f.name);
    try {
      const text = await f.text();
      setData(/\.csv$/i.test(f.name) ? parseDatasetCsv(text, today()) : parseDatasetJson(text));
    } catch (e) { setParseError(e instanceof Error ? e.message : String(e)); }
  };
  const run = async () => {
    if (!data) return;
    setBusy(true); setError(null);
    try { setResult(await api.importDataset(data)); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    setBusy(false);
  };
  const counts = data ? datasetCounts(data) : null;

  return (
    <div className="space-y-4">
      <Card title="1 · Your file">
        <div className="space-y-3 text-sm">
          <p>A dataset file lists its sources (link, provider, scope, publication date if stated) and the figures or release news taken from them. JSON files use the <code>schema_version: 1</code> layout; CSV files have one row per record with these columns: <code className="break-words">{CSV_COLUMNS.join(", ")}</code>.</p>
          <input type="file" accept=".json,.csv,application/json,text/csv" onChange={(e) => onFile(e.target.files?.[0])} className="block w-full text-sm" aria-label="Dataset file" />
          {parseError && <p role="alert" className="rounded-xl bg-down/10 px-3 py-2 text-down">{parseError}</p>}
          {counts && (
            <div className="rounded-xl bg-sunken p-3">
              <p className="font-medium">{fileName}{data?.retrieved_on && <> · retrieved {date(data.retrieved_on)}</>}</p>
              <ul className="mt-1 grid grid-cols-2 gap-x-4 sm:grid-cols-3">
                {Object.entries(counts).map(([k, v]) => <li key={k}>{SECTION_LABEL[k] ?? k}: <b>{v}</b></li>)}
              </ul>
            </div>
          )}
        </div>
      </Card>
      <Note>Importing again is safe: records already saved are updated, never doubled. Games are linked to our data only by a verified store ID, never by name; everything else is kept as “not matched yet”. Sources whose website we have not evaluated are rejected.</Note>
      {error && <p role="alert" className="rounded-xl bg-down/10 px-3 py-2 text-sm text-down">Not imported: {error}</p>}
      <div className="flex gap-2">
        <button className="btn-primary" disabled={!data || busy} onClick={run}>{busy ? "Importing…" : data ? "Import" : "Choose a file first"}</button>
        <Link to="/market" className="btn">Go to Market intelligence</Link>
      </div>
      {result && (
        <Card title="Import result">
          <div className="space-y-3 text-sm" role="status">
            <ul className="grid grid-cols-2 gap-x-4 sm:grid-cols-3">
              {Object.entries(result.accepted).map(([k, v]) => <li key={k}>{SECTION_LABEL[k] ?? k}: <b>{v}</b> accepted</li>)}
            </ul>
            <p className="text-muted">New this time: {Object.entries(result.newly_created).map(([k, v]) => `${v} ${(SECTION_LABEL[k] ?? k).toLowerCase()}`).join(", ")} (the rest already existed and were refreshed).</p>
            {result.rejected_count === 0 ? <p className="font-medium text-up">Nothing was rejected.</p> : (
              <>
                <p className="font-medium text-down">{result.rejected_count} rejected:</p>
                <ul className="space-y-1">
                  {result.rejected.map((r, i) => (
                    <li key={i} className="rounded-lg bg-sunken px-3 py-2"><b>{SECTION_LABEL[r.section] ?? r.section} #{r.index}</b>{r.id && <> ({r.id})</>}: {r.reason}</li>
                  ))}
                </ul>
              </>
            )}
          </div>
        </Card>
      )}
    </div>
  );
}
