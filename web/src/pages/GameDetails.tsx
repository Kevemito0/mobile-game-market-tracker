import { useParams, Link } from "react-router-dom";
import { api, type Profile } from "../lib/data";
import { useAsync, useRef_ } from "../lib/hooks";
import { chartTitle, countryName, date, dateTime, DASH, flag, num, rating, storeName, CHINA_STORES } from "../lib/format";
import { RankChart } from "../components/LineChart";
import { Badge, Card, Change, Empty, Load, Page } from "../components/ui";

const SOURCE_NAMES: Record<string, string> = {
  apple_lookup: "iTunes Lookup API", apple_itunes_rss_legacy: "Apple RSS feed", taptap_html: "TapTap web page",
  xiaomi_html: "Xiaomi web page", "9game_html": "9Game web page", google_play_details: "Google Play details page",
};

/** Without analytics: show the latest raw snapshot in the same shape. */
function fromSnapshot(s: Record<string, string | number | null>): Profile {
  return {
    app_id: 0, store_id: "", store_app_id: "", country: String(s.country), name: s.name as string | null,
    developer: s.developer as string | null, release_date: s.release_date as string | null,
    rating: s.rating as number | null, rating_scale_max: s.rating_scale_max as number | null,
    rating_count: s.rating_count as number | null, price: null, currency: null, store_url: s.store_url as string | null,
    primary_source: String(s.source_id), last_updated: String(s.collected_at),
  };
}

export default function GameDetails() {
  const appId = Number(useParams().appId);
  const { chartById, analytics } = useRef_();

  const q = useAsync(async () => {
    const [app, watch] = await Promise.all([api.app(appId), api.watchlist()]);
    if (!app) return null;
    if (!analytics) {
      return { app, watched: watch.some((w) => w.app_id === appId), snaps: await api.snapshots(appId),
               profiles: [] as Profile[], stats: [], history: [], genres: [], ratings: [] };
    }
    const [profiles, stats, history, genres, ratings] = await Promise.all([
      api.profiles(appId), api.statsForApp(appId), api.history(appId), api.genres(appId), api.ratingChanges(appId)]);
    return { app, watched: watch.some((w) => w.app_id === appId), snaps: [], profiles, stats, history, genres, ratings };
  }, [appId, analytics]);

  const toggleWatch = async (on: boolean) => {
    try {
      if (on) await api.watch(appId); else await api.unwatch(appId);
      q.reload();
    } catch (e) {
      alert(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <Load q={q} empty={(d) => d ? null : <Page title="Game not found"><Empty title="This game is not in the database." /></Page>}>
      {(d) => {
        const p = d!.profiles[0];
        const snap = d!.snaps[0] as Record<string, string | number | null> | undefined;
        const name = p?.name ?? (snap?.name as string | undefined) ?? `App ${appId}`;
        const store = d!.app.store_id;
        const series = [...new Set(d!.history.map((h) => h.chart_id))].map((cid) => {
          const c = chartById.get(cid);
          return { key: cid, label: c ? chartTitle(c) : cid, points: d!.history.filter((h) => h.chart_id === cid).map((h) => ({ x: h.obs_date, y: h.rank })) };
        }).sort((a, b) => b.points.length - a.points.length).slice(0, 6);
        const best = d!.stats.length ? Math.min(...d!.stats.map((s) => s.best_rank)) : null;
        const genre = d!.genres.find((g) => g.original_genre);
        return (
          <Page title={name} subtitle={<>{storeName(store)}{CHINA_STORES.has(store) && " · separate China market"}</>}
            actions={
              <button onClick={() => toggleWatch(!d!.watched)} className="btn" aria-pressed={d!.watched}>
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill={d!.watched ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M12 17.3l-6.2 3.7 1.6-7L2 9.2l7.1-.6L12 2l2.9 6.6 7.1.6-5.4 4.8 1.6 7z" /></svg>
                {d!.watched ? "In watchlist" : "Add to watchlist"}
              </button>}>
            <div className="grid gap-5 lg:grid-cols-3">
              <Card title="Details" className="lg:col-span-1">
                <dl className="grid grid-cols-[7rem_1fr] gap-x-3 gap-y-2 text-sm">
                  <dt className="text-muted">Developer</dt><dd className="break-words">{p?.developer ?? (snap?.developer as string) ?? DASH}</dd>
                  <dt className="text-muted">Genre</dt>
                  <dd>{genre ? <>{genre.original_genre}{genre.normalized_genre && genre.normalized_genre !== genre.original_genre && <span className="text-muted"> ({genre.normalized_genre})</span>}</> : (snap?.genre as string) ?? <span className="text-muted">not given by the store</span>}</dd>
                  <dt className="text-muted">Release date</dt><dd>{p?.release_date ? date(p.release_date) : <span className="text-muted">not given by the source</span>}</dd>
                  <dt className="text-muted">Store id</dt><dd className="break-all text-xs">{d!.app.store_app_id}</dd>
                  <dt className="text-muted">Best rank</dt><dd>{best ? `#${best}` : DASH}</dd>
                  <dt className="text-muted">First seen</dt><dd>{dateTime(d!.app.first_seen_at)}</dd>
                </dl>
                {(p?.store_url || snap?.store_url) && (
                  <a href={(p?.store_url ?? snap?.store_url) as string} target="_blank" rel="noopener noreferrer" className="btn mt-4 w-full">Open in store ↗</a>
                )}
              </Card>

              <Card title="Ratings by storefront" className="lg:col-span-2"
                footer="Each store uses its own rating scale and counting rules; values are never combined across stores.">
                {d!.profiles.length || snap ? (
                  <ul className="divide-y divide-line text-sm">
                    {(d!.profiles.length ? d!.profiles : [fromSnapshot(snap!)]).map((pr) => {
                      const rc = d!.ratings.find((r) => r.country === pr.country && r.source_id === pr.primary_source);
                      return (
                        <li key={`${pr.country}`} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2">
                          <span>{flag(pr.country)} {countryName(pr.country)}</span>
                          <span className="tabular-nums">{rating(pr.rating, pr.rating_scale_max)}
                            <span className="ml-2 text-muted">{pr.rating_count !== null && pr.rating_count !== undefined ? `${num(pr.rating_count)} ratings` : "count not given"}</span>
                            {rc?.rating_count_change_7d != null && <span className="ml-2 text-xs text-muted">{rc.rating_count_change_7d >= 0 ? "+" : ""}{num(rc.rating_count_change_7d)} in 7 days</span>}
                          </span>
                          <span className="w-full text-xs text-muted">Source: {SOURCE_NAMES[pr.primary_source] ?? pr.primary_source ?? DASH} · updated {dateTime(pr.last_updated)}</span>
                        </li>
                      );
                    })}
                  </ul>
                ) : <Empty title="No rating data from the sources." />}
              </Card>
            </div>

            <Card title="Ranking history" footer="One point per observed day (complete lists only). Lines break where the game was absent or the chart was not observed.">
              {!analytics ? <Empty title="Ranking history needs analytics (migration 0004)." />
                : series.length ? <RankChart series={series} />
                  : <Empty title="No ranking history yet." />}
            </Card>

            {d!.stats.length > 0 && (
              <Card title="Charts">
                <table className="w-full table-fixed text-sm">
                  <thead className="text-left text-xs text-muted">
                    <tr className="border-b border-line">
                      <th scope="col" className="py-2 font-medium">Chart</th>
                      <th scope="col" className="w-14 py-2 text-right font-medium">Now</th>
                      <th scope="col" className="w-14 py-2 text-right font-medium">1 day</th>
                      <th scope="col" className="hidden w-14 py-2 text-right font-medium sm:table-cell">Best</th>
                      <th scope="col" className="hidden w-16 py-2 text-right font-medium sm:table-cell">Avg</th>
                      <th scope="col" className="hidden w-16 py-2 text-right font-medium md:table-cell">Days</th>
                      <th scope="col" className="hidden w-20 py-2 text-right font-medium md:table-cell">Streak</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d!.stats.sort((a, b) => (a.current_rank ?? 999) - (b.current_rank ?? 999)).map((s) => {
                      const c = chartById.get(s.chart_id);
                      return (
                        <tr key={s.chart_id} className="border-b border-line/60 last:border-0">
                          <td className="truncate py-2"><Link to={`/rankings?chart=${encodeURIComponent(s.chart_id)}`} className="hover:underline">{c ? chartTitle(c) : s.chart_id}</Link></td>
                          <td className="py-2 text-right tabular-nums">{s.current_rank ? `#${s.current_rank}` : <Badge>off</Badge>}</td>
                          <td className="py-2 text-right"><Change value={s.change_1d} /></td>
                          <td className="hidden py-2 text-right tabular-nums sm:table-cell">#{s.best_rank}</td>
                          <td className="hidden py-2 text-right tabular-nums sm:table-cell">{Number(s.avg_rank).toFixed(1)}</td>
                          <td className="hidden py-2 text-right tabular-nums md:table-cell">{s.days_on_chart}</td>
                          <td className="hidden py-2 text-right tabular-nums md:table-cell">{s.consecutive_days ?? DASH}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </Card>
            )}
          </Page>
        );
      }}
    </Load>
  );
}
