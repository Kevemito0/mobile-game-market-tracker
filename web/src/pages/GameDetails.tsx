import { useParams, Link } from "react-router-dom";
import { api, type Profile } from "../lib/data";
import { useAsync, useRef_ } from "../lib/hooks";
import { CHINA_STORES, chartShort, countryName, date, dateTime, DASH, flag, genreName, num, rating, storeName } from "../lib/format";
import { RankChart } from "../components/LineChart";
import { Card, Empty, GameIcon, Help, Load, Move, Note, Page, Section } from "../components/ui";
import { Mechanics } from "../components/Mechanics";

const SOURCE_NAMES: Record<string, string> = {
  apple_lookup: "App Store", apple_itunes_rss_legacy: "App Store charts feed", taptap_html: "TapTap website",
  xiaomi_html: "Xiaomi website", "9game_html": "9Game website", google_play_details: "Google Play",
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
    const [app, watch, meta] = await Promise.all([api.app(appId), api.watchlist(), api.meta([appId])]);
    if (!app) return null;
    const base = { app, watched: watch.some((w) => w.app_id === appId), icon: meta.get(appId)?.icon ?? null };
    if (!analytics) {
      return { ...base, snaps: await api.snapshots(appId), profiles: [] as Profile[], stats: [], history: [], genres: [], ratings: [] };
    }
    const [profiles, stats, history, genres, ratings] = await Promise.all([
      api.profiles(appId), api.statsForApp(appId), api.history(appId), api.genres(appId), api.ratingChanges(appId)]);
    return { ...base, snaps: [], profiles, stats, history, genres, ratings };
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
    <Load q={q} rows={6} empty={(d) => d ? null : <Page title="Game not found"><Empty icon="🔍" title="This game is not in our data." /></Page>}>
      {(d) => {
        const g = d!;
        const p = g.profiles.find((x) => x.country === "us") ?? g.profiles[0];
        const snap = g.snaps[0] as Record<string, string | number | null> | undefined;
        const name = p?.name ?? (snap?.name as string | undefined) ?? `App ${appId}`;
        const developer = p?.developer ?? (snap?.developer as string | undefined);
        const store = g.app.store_id;
        const series = [...new Set(g.history.map((h) => h.chart_id))].map((cid) => {
          const c = chartById.get(cid);
          return { key: cid, label: c ? chartShort(c) : cid, points: g.history.filter((h) => h.chart_id === cid).map((h) => ({ x: h.obs_date, y: h.rank })) };
        }).sort((a, b) => b.points.length - a.points.length).slice(0, 6);
        const onNow = g.stats.filter((s) => s.on_chart_now).sort((a, b) => (a.current_rank ?? 999) - (b.current_rank ?? 999));
        const best = g.stats.length ? g.stats.reduce((a, b) => (b.best_rank < a.best_rank ? b : a)) : null;
        const genre = g.genres.find((x) => x.original_genre);
        const profiles = g.profiles.length ? g.profiles : snap ? [fromSnapshot(snap)] : [];
        const url = p?.store_url ?? (snap?.store_url as string | undefined);

        return (
          <Page title={
            <span className="flex items-center gap-4">
              <GameIcon src={g.icon} name={name} size={72} />
              <span className="min-w-0">
                <span className="block">{name}</span>
                <span className="mt-1 block text-[15px] font-normal text-muted">{developer ?? DASH} · {storeName(store)}{genre?.normalized_genre && <> · {genreName(genre.normalized_genre)}</>}</span>
              </span>
            </span>}>
            <div className="flex flex-wrap gap-2">
              <button onClick={() => toggleWatch(!g.watched)} className={g.watched ? "btn" : "btn-primary"} aria-pressed={g.watched}>
                <svg viewBox="0 0 24 24" className="mr-1.5 h-4 w-4" fill={g.watched ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M12 17.3l-6.2 3.7 1.6-7L2 9.2l7.1-.6L12 2l2.9 6.6 7.1.6-5.4 4.8 1.6 7z" /></svg>
                {g.watched ? "In your watchlist" : "Add to watchlist"}
              </button>
              {url && <a href={url} target="_blank" rel="noopener noreferrer" className="btn">Open in {storeName(store)} ↗</a>}
            </div>

            <Card>
              <h2 className="mb-2 font-semibold">In short</h2>
              <ul className="space-y-1.5 text-[15px]">
                {analytics && (onNow.length
                  ? <li>📋 Right now it is on <b>{onNow.length} {onNow.length === 1 ? "list" : "lists"}</b>, highest at <b>#{onNow[0].current_rank}</b> ({chartShort(chartById.get(onNow[0].chart_id)!)}).</li>
                  : <li>📋 It is not on any list we track today.</li>)}
                {best && <li>🏆 Its best position so far is <b>#{best.best_rank}</b> ({chartShort(chartById.get(best.chart_id)!)}, {date(best.best_rank_date)}).</li>}
                <li>📅 {p?.release_date ? <>Released on <b>{date(p.release_date)}</b>.</> : "The store does not give a release date."}</li>
                <li>👀 We first saw it on {dateTime(g.app.first_seen_at)}.</li>
              </ul>
            </Card>

            <Section title="Position over time" hint={<>Higher on the chart = better position. <Help>Each dot is one day. #1 is at the top, so a line going up means the game is climbing. A gap means the game was not on that list that day, or we could not collect it.</Help></>}>
              <Card>
                {!analytics ? <Empty title="History needs the analytics update." />
                  : series.length ? <RankChart series={series} />
                    : <Empty icon="📈" title="No history yet" />}
              </Card>
            </Section>

            {onNow.length > 0 && (
              <Section title="Lists it's on today">
                <Card pad={false}>
                  <ul className="divide-y divide-line">
                    {onNow.map((s) => {
                      const c = chartById.get(s.chart_id);
                      return (
                        <li key={s.chart_id}>
                          <Link to={`/rankings?chart=${encodeURIComponent(s.chart_id)}`} className="flex items-center gap-3 px-4 py-3 hover:bg-sunken">
                            <span className="w-12 shrink-0 text-xl font-bold tabular-nums">#{s.current_rank}</span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate font-medium">{c ? <>{CHINA_STORES.has(c.store_id) ? "" : <span aria-hidden="true">{flag(c.country)} </span>}{chartShort(c)}</> : s.chart_id}</span>
                              <span className="block text-xs text-muted">best #{s.best_rank} · on the list {s.days_on_chart} {s.days_on_chart === 1 ? "day" : "days"}</span>
                            </span>
                            <Move value={s.change_1d} />
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                </Card>
              </Section>
            )}

            <Section title="Ratings" hint="What players rate the game in each country's store.">
              <Card pad={false}>
                {profiles.length ? (
                  <ul className="divide-y divide-line">
                    {profiles.map((pr) => {
                      const rc = g.ratings.find((r) => r.country === pr.country && r.source_id === pr.primary_source);
                      return (
                        <li key={pr.country} className="flex items-center gap-3 px-4 py-3">
                          <span className="text-xl" aria-hidden="true">{flag(pr.country)}</span>
                          <span className="min-w-0 flex-1">
                            <span className="block font-medium">{countryName(pr.country)}</span>
                            <span className="block text-xs text-muted">
                              {pr.rating_count != null ? `${num(pr.rating_count)} ratings` : "number of ratings not shown"}
                              {rc?.rating_count_change_7d != null && rc.rating_count_change_7d > 0 && ` · +${num(rc.rating_count_change_7d)} this week`}
                              {` · from ${SOURCE_NAMES[pr.primary_source] ?? pr.primary_source}`}
                            </span>
                          </span>
                          <span className="text-lg font-bold tabular-nums">{pr.rating != null ? <>⭐ {rating(pr.rating, pr.rating_scale_max)}</> : <span className="text-sm font-normal text-muted">no rating</span>}</span>
                        </li>
                      );
                    })}
                  </ul>
                ) : <div className="p-4"><Empty icon="⭐" title="No ratings from the stores." /></div>}
              </Card>
            </Section>

            <Mechanics appId={appId} />

            {CHINA_STORES.has(store) && <Note>{storeName(store)} uses a 10-point rating scale. Ratings from different stores can't be compared directly.</Note>}
            {genre && genre.original_genre && genre.original_genre !== genre.normalized_genre && (
              <p className="text-xs text-muted">The store's own category: “{genre.original_genre}”.</p>
            )}
          </Page>
        );
      }}
    </Load>
  );
}
