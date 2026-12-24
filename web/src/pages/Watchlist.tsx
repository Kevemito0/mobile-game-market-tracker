import { Link } from "react-router-dom";
import { api } from "../lib/data";
import { useAsync, useRef_ } from "../lib/hooks";
import { chartShort, date } from "../lib/format";
import { SourceButton } from "../components/SourceInspector";
import { Card, Empty, GameIcon, Load, Move, Page } from "../components/ui";

export default function Watchlist() {
  const { chartById, analytics } = useRef_();
  const q = useAsync(async () => {
    const list = await api.watchlist();
    const ids = list.map((w) => w.app_id);
    const [names, meta, stats] = await Promise.all([api.names(ids), api.meta(ids), analytics ? api.statsForApps(ids) : Promise.resolve([])]);
    return { list, names, meta, stats };
  }, [analytics]);

  const remove = async (id: number) => { await api.unwatch(id).catch((e) => alert(String(e))); q.reload(); };

  return (
    <Page title="Watchlist" subtitle="Games you saved. Only you can see this list.">
      <Load q={q} empty={(d) => d.list.length ? null : (
        <Empty icon="⭐" title="You haven't saved any games yet">Open any game (for example from <Link to="/rankings" className="font-semibold text-accent">Rankings</Link>) and tap “Add to watchlist”.</Empty>)}>
        {(d) => (
          <div className="grid gap-3 md:grid-cols-2">
            {d.list.map((w) => {
              const name = d.names.get(w.app_id) ?? `App ${w.app_id}`;
              const stats = d.stats.filter((s) => s.app_id === w.app_id && s.on_chart_now).sort((a, b) => (a.current_rank ?? 0) - (b.current_rank ?? 0));
              return (
                <Card key={w.app_id}>
                  <div className="flex items-center gap-3">
                    <Link to={`/game/${w.app_id}`} className="flex min-w-0 flex-1 items-center gap-3 hover:text-accent">
                      <GameIcon src={d.meta.get(w.app_id)?.icon} name={name} size={48} />
                      <span className="min-w-0">
                        <span className="block truncate font-semibold">{name}</span>
                        <span className="block text-xs text-muted">Saved {date(w.added_at)}</span>
                      </span>
                    </Link>
                    <button onClick={() => remove(w.app_id)} className="btn shrink-0" aria-label={`Remove ${name} from watchlist`}>Remove</button>
                  </div>
                  {analytics && (stats.length ? (
                    <ul className="mt-3 space-y-1.5 border-t border-line pt-3 text-sm">
                      {stats.slice(0, 4).map((s) => (
                        <li key={s.chart_id} className="flex items-center justify-between gap-3">
                          <span className="truncate text-muted">{chartById.get(s.chart_id) ? chartShort(chartById.get(s.chart_id)!) : s.chart_id}</span>
                          <span className="flex shrink-0 items-center gap-2"><b className="tabular-nums">#{s.current_rank}</b><Move value={s.change_1d} /><SourceButton compact target={{ kind: "rank", chartId: s.chart_id, appId: w.app_id, name, rank: s.current_rank }} /></span>
                        </li>
                      ))}
                    </ul>
                  ) : <p className="mt-3 border-t border-line pt-3 text-sm text-muted">On none of the lists we track at our last reading.</p>)}
                </Card>
              );
            })}
          </div>
        )}
      </Load>
    </Page>
  );
}
