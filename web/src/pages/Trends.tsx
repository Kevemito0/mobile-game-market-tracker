import { useMemo, useState } from "react";
import { api, type Trend } from "../lib/data";
import { useAsync, useRef_ } from "../lib/hooks";
import { chartTitle, chartTypeName, countryName, date, pct, storeName } from "../lib/format";
import { Badge, Card, Empty, GameLink, Load, Page, Segmented } from "../components/ui";

const TABS = [
  { value: "rising", label: "Rising" },
  { value: "declining", label: "Declining" },
  { value: "new", label: "Newly observed" },
  { value: "emerging", label: "Emerging" },
  { value: "consistently_popular", label: "Persistent" },
  { value: "short_lived", label: "Short-lived" },
  { value: "genres", label: "Genres" },
  { value: "multi_country_rising", label: "Cross-market" },
] as const;
type Tab = typeof TABS[number]["value"];

const WINDOW: Record<string, "short" | "long"> = {
  rising: "short", declining: "short", emerging: "short", multi_country_rising: "short", genres: "short",
  consistently_popular: "long", short_lived: "long",
};

export default function Trends() {
  const { chartById, analytics } = useRef_();
  const [tab, setTab] = useState<Tab>("rising");
  const q = useAsync(async () => {
    if (!analytics) return null;
    const [trends, coverage, fresh, config] = await Promise.all([api.trends(), api.coverage(), api.newEntries(150), api.config()]);
    const names = await api.names([...new Set([...trends.map((t) => t.app_id), ...fresh.map((f) => f.app_id)].filter((x): x is number => !!x))]);
    return { trends, coverage: coverage.filter((c) => c.active && c.is_ranking), fresh, config: new Map(config.map((c) => [c.key, Number(c.value)])), names };
  }, [analytics]);

  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of q.data?.trends ?? []) m.set(t.trend_type, (m.get(t.trend_type) ?? 0) + 1);
    m.set("genres", (m.get("emerging_genre") ?? 0) + (m.get("persistent_genre") ?? 0));
    m.set("new", q.data?.fresh.length ?? 0);
    return m;
  }, [q.data]);

  if (!analytics) {
    return <Page title="Trends"><Empty title="Analytics are not installed yet.">Apply migration 0004 to enable trend detection.</Empty></Page>;
  }

  return (
    <Page title="Trends" subtitle="Rule-based and explainable. Each result shows its period, data coverage and evidence.">
      <Segmented label="Trend type" value={tab} onChange={setTab}
        options={TABS.map((t) => ({ value: t.value, label: t.label, count: q.data ? counts.get(t.value) ?? 0 : undefined }))} />
      <Load q={q}>
        {(d) => {
          if (!d) return null;
          if (tab === "new") return <NewlyObserved rows={d.fresh} names={d.names} chartById={chartById} />;
          const items = tab === "genres" ? d.trends.filter((t) => t.trend_type.endsWith("_genre"))
            : d.trends.filter((t) => t.trend_type === tab);
          if (!items.length) {
            const win = WINDOW[tab];
            const need = win === "long" ? d.config.get("long_window_days") ?? 30 : d.config.get("short_window_days") ?? 7;
            const ready = d.coverage.filter((c) => (win === "long" ? c.long_window_ready : c.short_window_ready)).length;
            const maxDays = Math.max(0, ...d.coverage.map((c) => c.observed_days));
            return (
              <Empty title={ready ? "No result meets the rules right now." : "Not enough history yet."}>
                {ready
                  ? <>{ready} of {d.coverage.length} ranking charts have enough history for this {need}-day rule. No game or genre meets its thresholds at the moment.</>
                  : <>This rule needs {need} days of data per chart, with at least {pct(d.config.get("min_coverage") ?? 0.7)} of the days observed.
                      The longest history so far is {maxDays} observed {maxDays === 1 ? "day" : "days"}, so no chart qualifies yet. Results appear automatically once one does.</>}
              </Empty>
            );
          }
          return (
            <div className="grid gap-3 lg:grid-cols-2">
              {items.map((t, i) => <TrendCard key={i} t={t} name={t.app_id ? d.names.get(t.app_id) : undefined} chartById={chartById} />)}
            </div>
          );
        }}
      </Load>
    </Page>
  );
}

function TrendCard({ t, name, chartById }: { t: Trend; name?: string; chartById: Map<string, Parameters<typeof chartTitle>[0]> }) {
  const chart = t.chart_id ? chartById.get(t.chart_id) : undefined;
  const where = chart ? chartTitle(chart) : `${storeName(t.store_id)} · ${chartTypeName(t.chart_type)} · several countries`;
  return (
    <article className="rounded-xl border border-line bg-panel p-4">
      <div className="flex flex-wrap items-center gap-2">
        {t.app_id ? <GameLink appId={t.app_id}>{name ?? `App ${t.app_id}`}</GameLink> : <span className="font-medium">{t.genre}</span>}
        <Badge tone="info">{t.trend_type.replace(/_/g, " ")}</Badge>
      </div>
      <p className="mt-0.5 text-xs text-muted">{where}</p>
      <p className="mt-2 text-sm">{t.explanation}</p>
      <dl className="mt-3 grid grid-cols-3 gap-2 text-xs">
        <div><dt className="text-muted">Period</dt><dd>{date(t.period_start)} – {date(t.period_end)}</dd></div>
        <div><dt className="text-muted">Coverage</dt><dd>{t.observed_days} of {t.calendar_days} days ({pct(t.coverage)})</dd></div>
        <div><dt className="text-muted">Score</dt><dd className="tabular-nums">{Number(t.score).toFixed(3)}</dd></div>
      </dl>
      <details className="mt-2 text-xs">
        <summary className="cursor-pointer text-muted">Evidence</summary>
        <pre className="mt-1 overflow-x-auto whitespace-pre-wrap break-all rounded bg-sunken p-2">{JSON.stringify(t.evidence, null, 1)}</pre>
      </details>
    </article>
  );
}

function NewlyObserved({ rows, names, chartById }: {
  rows: Awaited<ReturnType<typeof api.newEntries>>; names: Map<number, string>; chartById: Map<string, Parameters<typeof chartTitle>[0]>;
}) {
  if (!rows.length) {
    return <Empty title="No newly observed games yet.">A game counts as newly observed when it appears on a chart after that chart's first observed day. That needs at least two days with complete lists.</Empty>;
  }
  const label = { recent_release: ["recent release", "ok"], older_game_newly_observed: ["older game", "neutral"], unknown_release_date: ["release date unknown", "neutral"] } as const;
  return (
    <Card footer="“Newly observed” means first seen on this chart by the tracker. It is not necessarily a new release: the release date decides that, where the store gives one.">
      <ul className="divide-y divide-line">
        {rows.map((r) => {
          const [text, tone] = label[r.release_status as keyof typeof label] ?? ["", "neutral"];
          const c = chartById.get(r.chart_id);
          return (
            <li key={`${r.chart_id}-${r.app_id}`} className="flex items-start gap-3 py-2.5 text-sm">
              <span className="w-10 shrink-0 pt-0.5 text-right font-semibold tabular-nums">#{r.rank}</span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <GameLink appId={r.app_id}>{r.name ?? names.get(r.app_id) ?? `App ${r.app_id}`}</GameLink>
                  <Badge tone={tone}>{text}</Badge>
                </div>
                <p className="truncate text-xs text-muted">{c ? chartTitle(c) : `${storeName(r.store_id)} · ${countryName(r.country)}`} · first observed {date(r.first_observed)}{r.release_date && ` · released ${date(r.release_date)}`}</p>
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
