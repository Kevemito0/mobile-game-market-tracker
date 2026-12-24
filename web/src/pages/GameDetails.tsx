import { useParams, Link } from "react-router-dom";
import { api, type Profile } from "../lib/data";
import { useAsync, useRef_ } from "../lib/hooks";
import { CHINA_STORES, chartShort, countryName, date, DASH, flag, genreName, num, rating, storeName } from "../lib/format";
import { RankChart } from "../components/LineChart";
import { ErrorBoundary } from "../components/ErrorBoundary";

// charts library loads with this section only
const GamePerformance = lazy(() => import("../components/GamePerformance"));
import { Card, Empty, GameIcon, Help, Load, Move, Note, Page, Section } from "../components/ui";
import { Mechanics } from "../components/Mechanics";
import { CrossStore } from "../components/CrossStore";
import { CoreLoop, GameActions, GameFacts, GameSources, RelatedIdeas } from "../components/GameReport";
import { InView } from "../components/viz/ChartCard";
import { StoreButtons } from "../components/StoreButtons";
import { GameProfile, LocalizedTitles, ReleaseCheck, SimilarGames } from "../components/GameProfile";
import { DescriptionTwins, GameDNA } from "../components/Intel";
import { displayName, MachineTag } from "../components/GameRow";
import { SourceButton } from "../components/SourceInspector";
import type { Description, Media } from "../lib/data";
import { lazy, Suspense, useState } from "react";

const SOURCE_NAMES: Record<string, string> = {
  apple_lookup: "App Store", apple_itunes_rss_legacy: "App Store charts feed", taptap_html: "TapTap website",
  xiaomi_html: "Xiaomi website", "9game_html": "9Game website", google_play_details: "Google Play",
};

const CANONICAL_BASIS: Record<string, string> = {
  uk_app_store: "UK App Store listing", google_play_english: "Google Play listing", latin_script_listing: "store listing",
  china_listing: "China store listing", other_listing: "store listing",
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
    const [media, description, verification, play] = await Promise.all([api.media(appId), api.description(appId),
      api.verification(appId).catch(() => null), app.store_id === "google_play" ? api.playApps([appId]).then((m) => m.get(appId) ?? null) : Promise.resolve(null)]);
    const base = { app, watched: watch.some((w) => w.app_id === appId), icon: meta.get(appId)?.icon ?? null,
      en: meta.get(appId)?.en ?? null, media, description, verification, play };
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
        const storeNameRaw = p?.name ?? (snap?.name as string | undefined) ?? `App ${appId}`;
        const dn = displayName(g.en?.original_name ?? storeNameRaw, g.en);
        const name = dn.main;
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
                <span className="block">{name}{dn.machine && <MachineTag engine={g.en?.machine_engine} />}</span>
                {dn.original && <span className="mt-0.5 block text-base font-normal" lang="zh">{dn.original} <span className="text-xs text-muted">· original name{dn.machine ? "; English is a machine translation" : g.en?.official_en_storefront ? `; English from the ${countryName(g.en.official_en_storefront)} App Store` : ""}</span></span>}
                {g.en?.canonical_basis && g.en.canonical_basis !== "us_app_store" && !dn.original && (
                  <span className="mt-0.5 block text-xs font-normal text-muted">Name from the {CANONICAL_BASIS[g.en.canonical_basis] ?? "store listing"}{g.en.canonical_country && g.en.canonical_basis !== "google_play_english" ? ` (${countryName(g.en.canonical_country)})` : ""}</span>)}
                <span className="mt-1 block text-[15px] font-normal text-muted">{developer ?? DASH} · {storeName(store)}{genre?.normalized_genre && <> · {genreName(genre.normalized_genre)}</>}</span>
              </span>
            </span>}>
            <div className="flex flex-wrap gap-2">
              <button onClick={() => toggleWatch(!g.watched)} className={g.watched ? "btn" : "btn-primary"} aria-pressed={g.watched}>
                <svg viewBox="0 0 24 24" className="mr-1.5 h-4 w-4" fill={g.watched ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M12 17.3l-6.2 3.7 1.6-7L2 9.2l7.1-.6L12 2l2.9 6.6 7.1.6-5.4 4.8 1.6 7z" /></svg>
                {g.watched ? "In your watchlist" : "Add to watchlist"}
              </button>
              <StoreButtons appId={appId} store={store} storeAppId={g.app.store_app_id} url={url} country={p?.country ?? (snap?.country as string | undefined)} />
            </div>

            <GameActions appId={appId} name={name} />

            <LocalizedTitles appId={appId} shown={name} />

            <Gallery media={g.media} name={name} />

            <GameFacts appId={appId} store={store} developer={developer} genre={genre?.normalized_genre} v={g.verification} first={g.app.first_seen_at} updated={g.play?.updated_raw ?? null}
              release={g.verification?.store_date ?? p?.release_date ?? (snap?.release_date as string | undefined) ?? null} positions={
              <ul className="space-y-1.5 text-[15px]">
                {analytics && (onNow.length
                  ? <li>At our last reading it was on <b>{onNow.length} {onNow.length === 1 ? "list" : "lists"}</b>, highest at <b>#{onNow[0].current_rank}</b> ({chartShort(chartById.get(onNow[0].chart_id)!)}).</li>
                  : <li>At our last reading it was on none of the lists we track.</li>)}
                {best && <li>Its best position so far is <b>#{best.best_rank}</b> ({chartShort(chartById.get(best.chart_id)!)}, {date(best.best_rank_date)}). <SourceButton target={{ kind: "rank", chartId: best.chart_id, appId, name, rank: best.best_rank, day: best.best_rank_date, mode: "best" }} /></li>}
              </ul>} />

            <GameProfile appId={appId} englishText={g.description?.body_en ?? null} englishBasis={g.description?.basis ?? null} />

            <CoreLoop appId={appId} />

            <InView minHeight={400}><GameDNA appId={appId} /></InView>

            <Section title="Performance" hint={<>Ranking history, positions and ratings. <Help>Each point is one collected day. #1 is at the top, so a line going up means the game is climbing. A gap means the game was not on that list that day, or we could not collect it.</Help></>}>
              {!analytics ? <Card><Empty title="History needs the analytics update." /></Card> : (
                <ErrorBoundary resetKey={String(appId)}>
                  <Suspense fallback={<Card>{series.length ? <RankChart series={series} /> : <div className="h-56 animate-pulse rounded-xl bg-sunken" />}</Card>}>
                    <InView><GamePerformance appId={appId} history={g.history} chartById={chartById} /></InView>
                  </Suspense>
                </ErrorBoundary>
              )}
            </Section>

            {onNow.length > 0 && (
              <Section title="Lists it was on at our last reading" hint="Tap the i for the exact time and source of each position.">
                <Card pad={false}>
                  <ul className="divide-y divide-line">
                    {onNow.map((s) => {
                      const c = chartById.get(s.chart_id);
                      return (
                        <li key={s.chart_id} className="flex items-center pr-2 hover:bg-sunken">
                          <Link to={`/rankings?chart=${encodeURIComponent(s.chart_id)}`} className="flex min-w-0 flex-1 items-center gap-3 px-4 py-3">
                            <span className="w-12 shrink-0 text-xl font-bold tabular-nums">#{s.current_rank}</span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate font-medium">{c ? <>{CHINA_STORES.has(c.store_id) ? "" : <span aria-hidden="true">{flag(c.country)} </span>}{chartShort(c)}</> : s.chart_id}</span>
                              <span className="block text-xs text-muted">best #{s.best_rank} · on the list {s.days_on_chart} {s.days_on_chart === 1 ? "day" : "days"}</span>
                            </span>
                            <Move value={s.change_1d} />
                          </Link>
                          <SourceButton compact target={{ kind: "rank", chartId: s.chart_id, appId, name, rank: s.current_rank }} />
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
                          <span className="text-lg font-bold tabular-nums">{pr.rating != null ? <>★ {rating(pr.rating, pr.rating_scale_max)}</> : <span className="text-sm font-normal text-muted">no rating</span>}</span>
                        </li>
                      );
                    })}
                  </ul>
                ) : <div className="p-4"><Empty icon="⭐" title="No ratings from the stores." /></div>}
              </Card>
            </Section>

            <InView minHeight={120}><CrossStore appId={appId} store={store} /></InView>

            <About d={g.description} store={store} />

            <ReleaseCheck v={g.verification} />

            <InView minHeight={500}>
              <div className="space-y-6">
                <RelatedIdeas appId={appId} />
                <SimilarGames appId={appId} />
                <DescriptionTwins appId={appId} />
                <Mechanics appId={appId} />
              </div>
            </InView>

            <GameSources profiles={profiles} store={store} storeAppId={g.app.store_app_id} />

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

/** Official store screenshots, swipeable on phones. Nothing is shown when the store gave none. */
function Gallery({ media, name }: { media: Media[]; name: string }) {
  // Each storefront can have its own localised screenshots: show one set (US, then UK, China, any).
  const all = media.filter((m) => m.kind === "screenshot");
  const countries = [...new Set(all.map((m) => m.country ?? ""))];
  const pick = ["us", "gb", "cn"].find((c) => countries.includes(c)) ?? countries[0];
  const shots = all.filter((m) => (m.country ?? "") === pick).sort((a, b) => a.position - b.position);
  const [open, setOpen] = useState<number | null>(null);
  if (!shots.length) return null;
  const src = shots[0].source_id === "taptap_html" ? "TapTap" : "the App Store";
  return (
    <section aria-label="Screenshots">
      <ul className="-mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-2 [scrollbar-width:thin]">
        {shots.map((m, i) => (
          <li key={m.url} className="shrink-0 snap-start">
            <button type="button" onClick={() => setOpen(i)} className="block rounded-xl focus-visible:outline-2 focus-visible:outline-accent" aria-label={`Open screenshot ${i + 1} of ${shots.length}`}>
              <img src={m.url} alt={`${name} screenshot ${i + 1}`} loading="lazy" decoding="async" referrerPolicy="no-referrer"
                className="h-56 w-auto max-w-[70vw] rounded-xl border border-line bg-sunken object-contain sm:h-72"
                onError={(e) => { (e.currentTarget.closest("li") as HTMLElement).style.display = "none"; }} />
            </button>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted">Screenshots from {src}.</p>
      {open !== null && (
        <div role="dialog" aria-modal="true" aria-label="Screenshot" className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/85 p-4" onClick={() => setOpen(null)}>
          <img src={shots[open].url} alt={`${name} screenshot ${open + 1}`} referrerPolicy="no-referrer" className="max-h-[80vh] max-w-full rounded-xl object-contain" />
          <div className="mt-3 flex gap-2" onClick={(e) => e.stopPropagation()}>
            <button type="button" className="btn" disabled={open === 0} onClick={() => setOpen(open - 1)}>‹ Previous</button>
            <button type="button" className="btn" onClick={() => setOpen(null)}>Close</button>
            <button type="button" className="btn" disabled={open === shots.length - 1} onClick={() => setOpen(open + 1)}>Next ›</button>
          </div>
        </div>
      )}
    </section>
  );
}

function About({ d, store }: { d: Description | null; store: string }) {
  const [showOriginal, setShowOriginal] = useState(false);
  if (!d || (!d.body_en && !d.body_original)) return null;
  const machine = d.basis === "machine";
  return (
    <Section title="About the game" hint={machine ? "Machine-translated from the Chinese store text." : "From the store listing."}>
      <Card>
        {d.body_en ? (
          <p className="whitespace-pre-line text-[15px] leading-relaxed">{d.body_en.length > 900 ? `${d.body_en.slice(0, 900)}…` : d.body_en}</p>
        ) : <p className="text-sm text-muted">No English text yet: the Chinese description has not been translated.</p>}
        <p className="mt-2 text-xs text-muted">
          {machine ? <>Machine translation{d.machine_engine ? ` (${d.machine_engine})` : ""}{d.machine_truncated ? ", first part only" : ""}. It may contain mistakes.</>
            : d.body_en ? "Official English store text." : null}
          {d.body_original && <> <button type="button" className="text-accent" onClick={() => setShowOriginal((v) => !v)}>{showOriginal ? "Hide" : "Show"} original</button></>}
        </p>
        {showOriginal && d.body_original && <p lang="zh" className="mt-2 whitespace-pre-line rounded-xl bg-sunken p-3 text-sm">{d.body_original}</p>}
      </Card>
      {store !== "google_play" && <p className="text-xs text-muted">Trailers: {storeName(store)} data we collect has no video links, so none are shown.</p>}
    </Section>
  );
}
