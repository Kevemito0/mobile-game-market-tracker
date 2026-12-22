import { api } from "../lib/data";
import { useAsync, useRef_ } from "../lib/hooks";
import { ago, bytes, chartTypeName, countryName, dateTime, flag, num, storeName } from "../lib/format";
import { Badge, Card, Load, Page, Stat, StatusBadge } from "../components/ui";

const FREE_PLAN_BYTES = 500 * 1024 * 1024;   // Supabase Free plan database limit

export default function DataStatus() {
  const { charts } = useRef_();
  const q = useAsync(async () => {
    const [fresh, runs, status, sources] = await Promise.all([api.freshness(), api.runs(10), api.status(), api.sources()]);
    return { fresh, runs, status, sources };
  }, []);

  return (
    <Page title="Data status" subtitle="Collection health, completeness and storage.">
      <Load q={q}>
        {(d) => {
          const act = d.fresh.filter((f) => f.active);
          const ok = act.filter((f) => f.last_attempt_status === "ok").length;
          const partial = act.filter((f) => f.last_attempt_status === "partial").length;
          const failed = act.filter((f) => f.last_attempt_status === "failed").length;
          const stale = act.filter((f) => f.is_stale);
          const used = d.status.database_bytes / FREE_PLAN_BYTES;
          const last = d.runs[0];
          return (
            <>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <Stat label="Last run" value={last ? ago(last.started_at) : "none"} hint={last ? <><StatusBadge status={last.status} /> {dateTime(last.started_at)}</> : undefined} />
                <Stat label="Charts ok" value={`${ok}/${act.length}`} tone={ok === act.length ? "ok" : "warn"} hint={`${partial} partial · ${failed} failed (latest attempt)`} />
                <Stat label="Stale charts" value={stale.length} tone={stale.length ? "warn" : "ok"} hint="no complete list in 36 h" />
                <Stat label="Database" value={bytes(d.status.database_bytes)} tone={used > 0.7 ? "warn" : undefined} hint={`${(used * 100).toFixed(1)}% of the 500 MB free plan`} />
              </div>

              <Card title="Charts" footer="Latest attempt and latest complete list per chart. Incomplete lists are kept but never used for rankings or analytics.">
                <table className="w-full table-fixed text-sm">
                  <thead className="text-left text-xs text-muted">
                    <tr className="border-b border-line">
                      <th scope="col" className="py-2 font-medium">Chart</th>
                      <th scope="col" className="w-20 py-2 font-medium">Latest</th>
                      <th scope="col" className="hidden w-16 py-2 text-right font-medium sm:table-cell">Rows</th>
                      <th scope="col" className="w-24 py-2 text-right font-medium">Complete</th>
                    </tr>
                  </thead>
                  <tbody>
                    {act.sort((a, b) => a.chart_id.localeCompare(b.chart_id)).map((f) => (
                      <tr key={f.chart_id} className="border-b border-line/60 last:border-0">
                        <td className="truncate py-1.5" title={f.chart_id}>{flag(f.country)} {storeName(f.store_id)} · <span className="text-muted">{countryName(f.country)} · {chartTypeName(f.chart_type)}</span></td>
                        <td className="py-1.5"><StatusBadge status={f.last_attempt_status} /></td>
                        <td className="hidden py-1.5 text-right tabular-nums sm:table-cell">{num(f.last_attempt_rows)}</td>
                        <td className={`py-1.5 text-right text-xs ${f.is_stale ? "text-warn" : "text-muted"}`}>{f.last_complete_at ? ago(f.last_complete_at) : "never"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>

              <div className="grid gap-5 lg:grid-cols-2">
                <Card title="Recent runs">
                  <ul className="divide-y divide-line text-sm">
                    {d.runs.map((r) => (
                      <li key={r.run_id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                        <span>{dateTime(r.started_at)} <span className="text-xs text-muted">{r.trigger}</span></span>
                        <StatusBadge status={r.status} />
                      </li>
                    ))}
                  </ul>
                </Card>
                <Card title="Sources">
                  <ul className="divide-y divide-line text-sm">
                    {d.sources.map((s) => (
                      <li key={s.source_id} className="py-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium">{s.name}</span>
                          {s.enabled ? <Badge tone="ok">enabled</Badge> : <Badge>disabled</Badge>}
                          <Badge>{s.method.replace(/_/g, " ")}</Badge>
                        </div>
                        {s.notes && <p className="text-xs text-muted">{s.notes}</p>}
                      </li>
                    ))}
                  </ul>
                  <p className="mt-3 text-xs text-muted">Google Play charts are not collected (robots.txt). {charts.filter((c) => !c.active).length} catalogued charts are inactive.</p>
                </Card>
              </div>

              <Card title="Storage by table">
                <ul className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
                  {Object.entries(d.status.tables ?? {}).sort((a, b) => b[1] - a[1]).map(([t, b]) => (
                    <li key={t} className="flex justify-between gap-3"><span className="truncate text-muted">{t}</span><span className="tabular-nums">{bytes(b)}</span></li>
                  ))}
                </ul>
              </Card>
            </>
          );
        }}
      </Load>
    </Page>
  );
}
