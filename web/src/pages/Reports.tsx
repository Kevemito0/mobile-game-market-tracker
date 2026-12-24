import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api, type ExternalMetric, type ExternalSource } from "../lib/data";
import { useAsync } from "../lib/hooks";
import { date, plural } from "../lib/format";
import { CLASS_INFO, ClassBadge, METRIC_TYPES, SeparateNote, Sparkline, metricValue, period } from "../components/External";
import { Badge, Card, Chips, Empty, Load, Note, Page, Section } from "../components/ui";

const STATUS: Record<string, { label: string; tone: "ok" | "warn" | "bad" | "info" | "neutral"; help: string }> = {
  allowed: { label: "Can import", tone: "ok", help: "Public data that may be used with attribution." },
  restricted: { label: "Private notes only", tone: "warn", help: "Figures may be noted for this private dashboard with a link, never republished." },
  not_enabled: { label: "API not enabled", tone: "info", help: "An official API was evaluated but is not switched on." },
  pending_review: { label: "Terms not checked", tone: "neutral", help: "No import until its terms have been read." },
  blocked: { label: "Not used", tone: "bad", help: "No permitted way to use its data." },
};
const VERIFY: Record<string, string> = {
  read_directly: "terms read directly", secondary_sources: "checked via search results quoting the source — confirm on the linked page",
  not_verified: "terms not found",
};

interface ReportGroup { report_id: number; title: string; url: string; source: string; published: string | null; via: string | null; provider: string | null; metrics: ExternalMetric[] }

export default function Reports() {
  const q = useAsync(async () => {
    const access = await api.externalAccess();
    if (!access.installed) return { access, sources: [] as ExternalSource[], metrics: [] as ExternalMetric[] };
    const [sources, metrics] = await Promise.all([api.externalSources(), api.externalMetrics()]);
    return { access, sources, metrics };
  }, []);
  const [type, setType] = useState("all");

  return (
    <Page title="External Reports" subtitle="What other sources say about the market: estimates, benchmarks and search interest."
      actions={q.data?.access.canImport ? <Link to="/reports/import" className="btn-primary">+ Add figures</Link> : undefined}>
      <Load q={q}>
        {(d) => {
          if (!d.access.installed) {
            return <Empty icon="🧩" title="This section isn't set up yet">Run migration <code>0007_external_intelligence.sql</code> in the Supabase SQL editor (see docs/EXTERNAL_DATA.md).</Empty>;
          }
          return (
            <>
              <SeparateNote />
              <ReportList metrics={d.metrics} type={type} setType={setType} canDelete={d.access.canImport} reload={q.reload} />
              <SourceList sources={d.sources} />
            </>
          );
        }}
      </Load>
    </Page>
  );
}

function ReportList({ metrics, type, setType, canDelete, reload }: {
  metrics: ExternalMetric[]; type: string; setType: (t: string) => void; canDelete: boolean; reload: () => void;
}) {
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const x of metrics) m.set(x.metric_type, (m.get(x.metric_type) ?? 0) + 1);
    return m;
  }, [metrics]);
  const groups = useMemo(() => {
    const by = new Map<number, ReportGroup>();
    for (const m of metrics.filter((x) => type === "all" || x.metric_type === type)) {
      const g = by.get(m.report_id) ?? { report_id: m.report_id, title: m.report_title, url: m.source_url, source: m.source_name, published: m.publication_date, via: m.published_via ?? null, provider: m.original_provider ?? null, metrics: [] };
      g.metrics.push(m);
      by.set(m.report_id, g);
    }
    return [...by.values()];
  }, [metrics, type]);

  if (!metrics.length) {
    return (
      <Empty icon="📥" title="No outside figures yet">
        Nothing has been imported. {canDelete ? <>Use <b>Add figures</b> to enter numbers from a public report, or upload a Google Trends CSV you downloaded.</> : "Only an account allowed to import can add figures."}
      </Empty>
    );
  }
  const del = async (id: number) => {
    if (!confirm("Delete this report and all its figures?")) return;
    try { await api.deleteReport(id); reload(); } catch (e) { alert(e instanceof Error ? e.message : String(e)); }
  };
  return (
    <Section title="Imported figures">
      <div className="space-y-4">
        <Chips label="Kind of figure" value={type} onChange={setType}
          options={[{ value: "all", label: "All", count: metrics.length },
            ...[...counts.keys()].map((k) => ({ value: k, label: METRIC_TYPES[k]?.label ?? k, count: counts.get(k) }))]} />
        {type !== "all" && METRIC_TYPES[type]?.help && <p className="text-sm text-muted">{METRIC_TYPES[type].help}</p>}
        {groups.map((g) => <ReportCard key={g.report_id} g={g} onDelete={canDelete ? () => del(g.report_id) : undefined} />)}
      </div>
    </Section>
  );
}

function ReportCard({ g, onDelete }: { g: ReportGroup; onDelete?: () => void }) {
  const first = g.metrics[0];
  const series = new Map<string, ExternalMetric[]>();
  const single: ExternalMetric[] = [];
  for (const m of g.metrics) {
    if (m.metric_type === "search_interest" || m.metric_type === "video_interest") {
      const k = `${m.keyword ?? m.metric_name}|${m.market_scope}`;
      series.set(k, [...(series.get(k) ?? []), m]);
    } else single.push(m);
  }
  return (
    <Card pad={false}>
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-line px-4 py-3">
        <div className="min-w-0">
          <a href={g.url} target="_blank" rel="noopener noreferrer" className="font-semibold hover:text-accent">{g.title} ↗</a>
          <p className="text-xs text-muted">{g.provider && g.via ? <>{g.provider}, published by {g.via}</> : g.source} · {g.published ? <>published {date(g.published)}</> : "publication date not stated"} · {plural(g.metrics.length, "figure")}</p>
        </div>
        {onDelete && <button onClick={onDelete} className="btn text-xs">Delete</button>}
      </div>
      <ul className="divide-y divide-line">
        {[...series.entries()].map(([k, pts]) => {
          const sorted = [...pts].sort((a, b) => a.period_start.localeCompare(b.period_start));
          const last = sorted[sorted.length - 1];
          const peak = sorted.reduce((a, b) => ((b.value ?? 0) > (a.value ?? 0) ? b : a));
          return (
            <li key={k} className="flex items-center gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="font-medium">“{last.keyword ?? last.metric_name}”</p>
                <p className="text-xs text-muted">{last.market_scope} · {period(sorted[0].period_start, last.period_end)} · {sorted.length} points</p>
                <p className="mt-0.5 text-xs">Latest {metricValue(last)} · peak on {date(peak.period_start)} <ClassBadge value={last.data_class} /></p>
              </div>
              <Sparkline values={sorted.map((p) => p.value ?? 0)} label={`Search interest for ${last.keyword}`} />
            </li>
          );
        })}
        {single.map((m) => (
          <li key={m.metric_id} className="px-4 py-3">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <p className="min-w-0 font-medium">{m.metric_name}</p>
              <p className="flex items-center gap-2 text-lg font-bold tabular-nums">{metricValue(m)} <ClassBadge value={m.data_class} /></p>
            </div>
            <p className="text-xs text-muted">
              {METRIC_TYPES[m.metric_type]?.label ?? m.metric_type} · {period(m.period_start, m.period_end)} · {m.market_scope}
              {m.normalized_genre && <> · genre: {m.normalized_genre}</>}{m.game_name && <> · {m.game_name}</>}
              {m.source_locator && <> · {m.source_locator}</>}
            </p>
          </li>
        ))}
      </ul>
      <details className="border-t border-line px-4 py-2 text-sm">
        <summary className="cursor-pointer text-muted">How the source made these numbers, and their limits</summary>
        <p className="mt-2"><b>Method:</b> {first.methodology}</p>
        <p className="mt-1"><b>Limitations:</b> {first.limitations}</p>
        <p className="mt-1 text-xs text-muted">{CLASS_INFO[first.data_class]?.help} Retrieved {date(first.retrieved_on)}.</p>
      </details>
    </Card>
  );
}

function SourceList({ sources }: { sources: ExternalSource[] }) {
  return (
    <details className="rounded-2xl border border-line bg-panel">
      <summary className="cursor-pointer select-none px-4 py-3 font-semibold">Sources we evaluated ({sources.length})</summary>
      <div className="border-t border-line p-4">
        <Note>Nothing here is collected automatically. Restricted websites are never scraped and no paid plan is used. Figures are added by hand from material that is free to read.</Note>
        <ul className="mt-3 divide-y divide-line">
          {sources.map((s) => {
            const st = STATUS[s.import_status];
            return (
              <li key={s.source_key} className="py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <a href={s.homepage_url} target="_blank" rel="noopener noreferrer" className="font-semibold hover:text-accent">{s.name}</a>
                  <Badge tone={st.tone}>{st.label}</Badge>
                </div>
                <p className="mt-1 text-sm">{s.terms_note}</p>
                <p className="mt-1 text-xs text-muted">Cost: {s.cost_note} · Evaluated {date(s.evaluated_on)}, {VERIFY[s.terms_verification]}
                  {s.terms_url && <> · <a href={s.terms_url} target="_blank" rel="noopener noreferrer" className="text-accent">terms</a></>}</p>
              </li>
            );
          })}
        </ul>
      </div>
    </details>
  );
}
