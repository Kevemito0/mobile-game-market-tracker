import { api } from "../lib/data";
import { useAsync, useRef_ } from "../lib/hooks";
import { ago, bytes, chartShort, dateTime, num, storeName } from "../lib/format";
import { Badge, Card, Load, Page, Progress, Section, StatusBadge } from "../components/ui";


export default function DataStatus() {
  const { chartById } = useRef_();
  const q = useAsync(async () => {
    const [fresh, runs, status, sources, desc] = await Promise.all([api.freshness(), api.runs(10), api.status(), api.sources(),
      api.descriptionCoverage().catch(() => [])]);
    return { fresh, runs, status, sources, desc };
  }, []);

  return (
    <Page title="Data status" subtitle="Is the data fresh and complete? Everything about the daily collection, in one place.">
      <Load q={q}>
        {(d) => {
          const act = d.fresh.filter((f) => f.active);
          const stale = act.filter((f) => f.is_stale);
          const problems = act.filter((f) => f.last_attempt_status !== "ok");
          const last = d.runs[0];
          const usedMb = Math.round(d.status.database_bytes / 1024 / 1024);
          const allGood = !stale.length && !problems.length && last?.status === "success";
          return (
            <>
              <div className={`rounded-2xl border p-5 ${allGood ? "border-up/30 bg-up/8" : "border-warn/40 bg-warn/10"}`}>
                <p className="text-lg font-semibold">{allGood ? "✅ Everything is working" : "⚠️ Some lists need attention"}</p>
                <p className="mt-1 text-[15px] text-muted">
                  {last ? <>The last collection ran {ago(last.started_at)} ({dateTime(last.started_at)}). </> : "No collection has run yet. "}
                  {allGood ? `All ${act.length} lists were read completely.` : `${act.length - stale.length} of ${act.length} lists are up to date.`}
                  {" "}A new collection runs automatically once a day.
                </p>
              </div>

              {d.desc.length > 0 && (
                <Section title="Game descriptions" hint="How many games have a store description. Missing ones are filled a few hundred a day (App Store: US store first, then where the game charts).">
                  <Card>
                    <ul className="space-y-3">
                      {d.desc.sort((a, b) => b.apps - a.apps).map((x) => (
                        <li key={x.store_id}>
                          <Progress value={x.any_language} max={x.apps} label={`${storeName(x.store_id)}: ${num(x.any_language)} of ${num(x.apps)} (${num(x.english)} in English)`} />
                        </li>
                      ))}
                    </ul>
                  </Card>
                </Section>
              )}

              {(stale.length > 0 || problems.length > 0) && (
                <Section title="Lists with a problem" hint="When a list can't be read fully, we keep the previous complete one and never fill in gaps.">
                  <Card pad={false}>
                    <ul className="divide-y divide-line">
                      {[...new Map([...stale, ...problems].map((f) => [f.chart_id, f])).values()].map((f) => (
                        <li key={f.chart_id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                          <span className="min-w-0 truncate">{chartById.get(f.chart_id) ? chartShort(chartById.get(f.chart_id)!) : f.chart_id}</span>
                          <span className="flex shrink-0 items-center gap-2 text-xs text-muted">last complete {ago(f.last_complete_at)} <StatusBadge status={f.last_attempt_status} /></span>
                        </li>
                      ))}
                    </ul>
                  </Card>
                </Section>
              )}

              <Card>
                <h2 className="mb-1 font-semibold">💾 Storage</h2>
                <p className="mb-3 text-sm text-muted">The free database plan holds 500 MB. We use about {bytes(d.status.database_bytes)} now.</p>
                <Progress value={usedMb} max={500} label="MB used" />
              </Card>

              <details className="group rounded-2xl border border-line bg-panel">
                <summary className="cursor-pointer select-none px-4 py-3 font-semibold">Technical details</summary>
                <div className="space-y-5 border-t border-line p-4">
                  <div>
                    <h3 className="mb-2 text-sm font-semibold">Every list</h3>
                    <ul className="divide-y divide-line text-sm">
                      {act.sort((a, b) => a.chart_id.localeCompare(b.chart_id)).map((f) => (
                        <li key={f.chart_id} className="flex items-center justify-between gap-3 py-1.5">
                          <span className="min-w-0 truncate">{chartById.get(f.chart_id) ? chartShort(chartById.get(f.chart_id)!) : f.chart_id}</span>
                          <span className="flex shrink-0 items-center gap-2 text-xs text-muted">{num(f.last_attempt_rows)} games <StatusBadge status={f.last_attempt_status} /></span>
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <h3 className="mb-2 text-sm font-semibold">Recent collections</h3>
                    <ul className="divide-y divide-line text-sm">
                      {d.runs.map((r) => (
                        <li key={r.run_id} className="flex items-center justify-between gap-2 py-1.5">
                          <span>{dateTime(r.started_at)} <span className="text-xs text-muted">{r.trigger === "schedule" ? "automatic" : r.trigger}</span></span>
                          <StatusBadge status={r.status} />
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <h3 className="mb-2 text-sm font-semibold">Where the data comes from</h3>
                    <ul className="space-y-2 text-sm">
                      {d.sources.map((s) => (
                        <li key={s.source_id}>
                          <span className="font-medium">{s.name}</span> {s.enabled ? <Badge tone="ok">in use</Badge> : <Badge>off</Badge>}
                          {s.notes && <p className="text-xs text-muted">{s.notes}</p>}
                        </li>
                      ))}
                    </ul>
                    <p className="mt-2 text-xs text-muted">Google Play's own charts are not collected: the site doesn't allow automated reading of them.</p>
                  </div>
                  <div>
                    <h3 className="mb-2 text-sm font-semibold">Storage by table</h3>
                    <ul className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
                      {Object.entries(d.status.tables ?? {}).sort((a, b) => b[1] - a[1]).map(([t, b]) => (
                        <li key={t} className="flex justify-between gap-3"><span className="truncate text-muted">{t}</span><span className="tabular-nums">{bytes(b)}</span></li>
                      ))}
                    </ul>
                  </div>
                </div>
              </details>
            </>
          );
        }}
      </Load>
    </Page>
  );
}
