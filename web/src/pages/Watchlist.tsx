import { Link } from "react-router-dom";
import { api } from "../lib/data";
import { useAsync, useRef_ } from "../lib/hooks";
import { chartTitle, date, DASH } from "../lib/format";
import { Card, Change, Empty, GameLink, Load, Page } from "../components/ui";

export default function Watchlist() {
  const { chartById, analytics } = useRef_();
  const q = useAsync(async () => {
    const list = await api.watchlist();
    const ids = list.map((w) => w.app_id);
    const [names, stats] = await Promise.all([api.names(ids), analytics ? api.statsForApps(ids) : Promise.resolve([])]);
    return { list, names, stats };
  }, [analytics]);

  const remove = async (id: number) => { await api.unwatch(id).catch((e) => alert(String(e))); q.reload(); };

  return (
    <Page title="Watchlist" subtitle="Your saved games. Private to your account.">
      <Load q={q} empty={(d) => d.list.length ? null : (
        <Empty title="No saved games yet.">Open a game from <Link to="/rankings" className="text-accent underline">Rankings</Link> and choose “Add to watchlist”.</Empty>)}>
        {(d) => (
          <div className="grid gap-3 md:grid-cols-2">
            {d.list.map((w) => {
              const stats = d.stats.filter((s) => s.app_id === w.app_id && s.on_chart_now).sort((a, b) => (a.current_rank ?? 0) - (b.current_rank ?? 0));
              return (
                <Card key={w.app_id}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <GameLink appId={w.app_id}><span className="block truncate">{d.names.get(w.app_id) ?? `App ${w.app_id}`}</span></GameLink>
                      <p className="text-xs text-muted">Saved {date(w.added_at)}</p>
                    </div>
                    <button onClick={() => remove(w.app_id)} className="btn shrink-0" aria-label="Remove from watchlist">Remove</button>
                  </div>
                  {analytics && (stats.length ? (
                    <ul className="mt-3 space-y-1 text-sm">
                      {stats.slice(0, 4).map((s) => (
                        <li key={s.chart_id} className="flex items-center justify-between gap-3">
                          <span className="truncate text-muted">{chartById.get(s.chart_id) ? chartTitle(chartById.get(s.chart_id)!) : s.chart_id}</span>
                          <span className="shrink-0 tabular-nums">#{s.current_rank ?? DASH} <Change value={s.change_1d} /></span>
                        </li>
                      ))}
                    </ul>
                  ) : <p className="mt-3 text-sm text-muted">Not on any tracked chart in the latest lists.</p>)}
                </Card>
              );
            })}
          </div>
        )}
      </Load>
    </Page>
  );
}
