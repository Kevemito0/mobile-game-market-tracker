import { Link } from "react-router-dom";
import { api } from "../lib/data";
import { useAsync, useRef_ } from "../lib/hooks";
import { ago, chartTitle, countryName, dateTime, num, storeName } from "../lib/format";
import { Badge, Card, Empty, GameLink, Load, Page, Stat, StatusBadge } from "../components/ui";

export function Overview() {
  const { charts, analytics } = useRef_();
  const q = useAsync(async () => {
    const [games, fresh, runs] = await Promise.all([api.trackedGames(), api.freshness(), api.runs(1)]);
    let emerging = null, coverage = null, names = new Map<number, string>();
    if (analytics) {
      const [trends, cov] = await Promise.all([api.trends(), api.coverage()]);
      emerging = trends.filter((t) => t.trend_type === "emerging" || t.trend_type === "rising").slice(0, 6);
      coverage = cov.filter((c) => c.active && c.is_ranking);
      names = await api.names(emerging.map((t) => t.app_id!).filter(Boolean));
    }
    return { games, fresh, run: runs[0], emerging, coverage, names };
  }, [analytics]);

  const active = charts.filter((c) => c.active);
  const stores = new Set(active.map((c) => c.store_id));
  const countries = new Set(active.map((c) => c.country));

  return (
    <Page title="Overview" subtitle="What the tracker holds right now. All figures come from stored collections.">
      <Load q={q}>
        {(d) => {
          const act = d.fresh.filter((f) => f.active);
          const complete = act.filter((f) => !f.is_stale).length;
          const stale = act.length - complete;
          const lastComplete = act.map((f) => f.last_complete_at).filter(Boolean).sort().pop() ?? null;
          const maxDays = d.coverage ? Math.max(0, ...d.coverage.map((c) => c.observed_days)) : 0;
          return (
            <>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <Stat label="Tracked games" value={num(d.games)} hint="distinct store apps seen on any chart" />
                <Stat label="Active charts" value={active.length} hint={`${stores.size} stores · ${countries.size} countries`} />
                <Stat label="Fresh charts" value={`${complete}/${act.length}`} tone={stale ? "warn" : "ok"}
                  hint={stale ? `${stale} without a complete list in 36 h` : "all have a complete list from the last 36 h"} />
                <Stat label="Last complete data" value={ago(lastComplete)} hint={dateTime(lastComplete)} />
              </div>

              <div className="grid gap-5 lg:grid-cols-2">
                <Card title="Latest collection run" footer={<Link to="/status" className="hover:underline">Data status →</Link>}>
                  {d.run ? (
                    <dl className="grid grid-cols-2 gap-y-2 text-sm">
                      <dt className="text-muted">Status</dt><dd><StatusBadge status={d.run.status} /></dd>
                      <dt className="text-muted">Started</dt><dd>{dateTime(d.run.started_at)}</dd>
                      <dt className="text-muted">Finished</dt><dd>{dateTime(d.run.finished_at)}</dd>
                      <dt className="text-muted">Trigger</dt><dd>{d.run.trigger}</dd>
                    </dl>
                  ) : <Empty title="No collection run stored yet." />}
                </Card>

                <Card title="Markets covered">
                  <ul className="space-y-2 text-sm">
                    {[...stores].map((s) => {
                      const cs = active.filter((c) => c.store_id === s);
                      return (
                        <li key={s} className="flex flex-wrap items-baseline justify-between gap-x-3">
                          <span className="font-medium">{storeName(s)}</span>
                          <span className="text-muted">{[...new Set(cs.map((c) => countryName(c.country)))].join(", ")} · {cs.length} {cs.length === 1 ? "chart" : "charts"}</span>
                        </li>
                      );
                    })}
                  </ul>
                  <p className="mt-3 text-xs text-muted">China stores are separate markets. None of them is a national China Android ranking.</p>
                </Card>
              </div>

              <Card title="Emerging and rising games" footer={<Link to="/trends" className="hover:underline">All trends →</Link>}>
                {!analytics ? (
                  <Empty title="Analytics are not installed yet.">Apply migration 0004 to enable trend detection.</Empty>
                ) : d.emerging && d.emerging.length ? (
                  <ul className="divide-y divide-line">
                    {d.emerging.map((t, i) => (
                      <li key={i} className="py-2.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <GameLink appId={t.app_id!}>{d.names.get(t.app_id!) ?? `App ${t.app_id}`}</GameLink>
                          <Badge tone="info">{t.trend_type}</Badge>
                          <span className="text-xs text-muted">{t.chart_id ? chartTitle(charts.find((c) => c.chart_id === t.chart_id)!) : storeName(t.store_id)}</span>
                        </div>
                        <p className="mt-0.5 text-sm text-muted">{t.explanation}</p>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <Empty title="Not enough history for trends yet.">
                    Trends need at least 7 days of observed data per chart, with no more than 30% of the days missing.
                    The longest history so far is {maxDays} observed {maxDays === 1 ? "day" : "days"}.
                  </Empty>
                )}
              </Card>
            </>
          );
        }}
      </Load>
    </Page>
  );
}
