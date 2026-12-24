import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, type CatalogGame, type GenreReleaseStat, type Subgenre } from "../lib/data";
import { useAsync } from "../lib/hooks";
import { date, genreName, pct } from "../lib/format";
import { daysAgo, foldTwins, loadCatalog } from "../lib/profile";
import { CatalogRow, More } from "../components/CatalogRow";
import { Badge, Card, Chips, Empty, Help, Load, Loading, Note, Page, Section, Stat } from "../components/ui";

/** Release pace rule (documented on the page): compare the last 30 days with the 30 days before.
 *  Both periods need at least MIN_RELEASES releases, otherwise no label is given. */
export const MIN_RELEASES = 5;
export const PACE_RATIO = 1.5;

export function releasePace(last: number, prev: number): { label: string; tone: "ok" | "warn" | "neutral"; why: string } | null {
  if (last < MIN_RELEASES && prev < MIN_RELEASES) return null;
  if (prev < MIN_RELEASES || last < MIN_RELEASES) return { label: "Too few to compare", tone: "neutral", why: `${last} vs ${prev} releases; both periods need ${MIN_RELEASES}+` };
  if (last >= prev * PACE_RATIO) return { label: "More releases", tone: "ok", why: `${last} in the last 30 days vs ${prev} before (≥ ${PACE_RATIO}×)` };
  if (last * PACE_RATIO <= prev) return { label: "Fewer releases", tone: "warn", why: `${last} in the last 30 days vs ${prev} before (≤ 1/${PACE_RATIO})` };
  return { label: "Steady", tone: "neutral", why: `${last} in the last 30 days vs ${prev} before` };
}

const GROUPS = [
  { key: "ios", label: "App Store", stores: ["apple_app_store"] },
  { key: "play", label: "Google Play", stores: ["google_play"] },
  { key: "china", label: "China Android", stores: ["taptap_cn", "xiaomi_cn", "9game_cn"] },
];

interface GenreSummary {
  genre: string; total: number; byGroup: Record<string, number>; onChart: number;
  last30: number; prev30: number; released90: number; charted90: number; subs: Subgenre[];
}

function summarize(catalog: CatalogGame[], stats: GenreReleaseStat[], subs: Subgenre[]): GenreSummary[] {
  const games = foldTwins(catalog);
  const by = new Map<string, GenreSummary>();
  for (const g of games) {
    const key = g.normalized_genre ?? "Unknown";
    const s = by.get(key) ?? { genre: key, total: 0, byGroup: {}, onChart: 0, last30: 0, prev30: 0, released90: 0, charted90: 0, subs: [] };
    s.total += 1;
    const grp = GROUPS.find((x) => x.stores.includes(g.store_id))?.key ?? "other";
    s.byGroup[grp] = (s.byGroup[grp] ?? 0) + 1;
    if (g.play_twin) s.byGroup.play = (s.byGroup.play ?? 0) + 1;
    if (g.on_chart_now) s.onChart += 1;
    by.set(key, s);
  }
  for (const r of stats) {
    const s = by.get(r.genre);
    if (!s) continue;
    s.last30 += r.released_30d; s.prev30 += r.released_prev_30d; s.released90 += r.released_90d; s.charted90 += r.charted_90d;
  }
  const subMap = new Map<string, Map<string, Subgenre>>();
  for (const x of subs) {
    const m = subMap.get(x.normalized_genre) ?? new Map<string, Subgenre>();
    // the same tag from two stores (e.g. "Puzzle" on App Store and Google Play) is one subgenre
    const cur = m.get(x.tag.toLowerCase());
    m.set(x.tag.toLowerCase(), cur ? { ...cur, games: cur.games + x.games } : x);
    subMap.set(x.normalized_genre, m);
  }
  for (const s of by.values()) s.subs = [...(subMap.get(s.genre)?.values() ?? [])].sort((a, b) => b.games - a.games);
  return [...by.values()].sort((a, b) => b.total - a.total);
}

export default function Genres() {
  const genre = useParams().genre;
  const q = useAsync(async () => {
    const [catalog, stats, subs] = await Promise.all([loadCatalog(), api.genreReleaseStats(), api.subgenres()]);
    return catalog === null || stats === null ? null : { catalog, summary: summarize(catalog, stats, subs) };
  }, []);
  if (q.data === undefined && !q.error) return <Page title={genre ? genreName(genre) : "Genres"}><Loading rows={6} retry={q.reload} /></Page>;
  return (
    <Load q={q} empty={(d) => d === null ? <Page title="Genres"><Empty icon="🧩" title="This page needs the database update 0011." /></Page> : null}>
      {(d) => genre ? <GenreDetail genre={decodeURIComponent(genre)} catalog={d!.catalog} summary={d!.summary} /> : <Overview summary={d!.summary} />}
    </Load>
  );
}

function Overview({ summary }: { summary: GenreSummary[] }) {
  const [sort, setSort] = useState<"total" | "new" | "chart">("total");
  // games without a genre are listed last, never ranked against real genres
  const list = [...summary].sort((a, b) => Number(a.genre === "Unknown") - Number(b.genre === "Unknown")
    || (sort === "new" ? b.last30 - a.last30 : sort === "chart" ? b.onChart - a.onChart : b.total - a.total));
  return (
    <Page title="Genres" subtitle="What kinds of games we track, which subgenres they break into, and how many new ones come out.">
      <Note>Genre = each store's main category, mapped to one shared list. Subgenres are the stores' own tags (Google Play tags, App Store sub-categories, TapTap tags). Counts are games we track, not every game in the stores.</Note>
      <Chips label="Sort genres" value={sort} onChange={setSort} options={[
        { value: "total", label: "Most games" }, { value: "new", label: "Most new releases" }, { value: "chart", label: "Most on charts" }]} />
      <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {list.map((s) => {
          const pace = s.genre === "Unknown" ? null : releasePace(s.last30, s.prev30);
          return (
            <li key={s.genre} className="min-w-0">
              <Link to={`/genres/${encodeURIComponent(s.genre)}`} className="block h-full rounded-2xl border border-line bg-panel p-4 hover:border-accent/60">
                <div className="flex items-start justify-between gap-2">
                  <h2 className="font-semibold">{s.genre === "Unknown" ? "Genre not known yet" : genreName(s.genre)}</h2>
                  <span className="text-xl font-bold tabular-nums">{s.total}</span>
                </div>
                {s.genre === "Unknown" && <p className="text-xs text-muted">The store has not given these games' category to us yet (details are looked up a few hundred a day).</p>}
                <p className="text-xs text-muted">{GROUPS.filter((g) => s.byGroup[g.key]).map((g) => `${g.label} ${s.byGroup[g.key] ?? 0}`).join(" · ")}</p>
                <p className="mt-2 flex flex-wrap items-center gap-1.5 text-sm">
                  <span>{s.last30} new in 30 days</span>
                  {pace && <Badge tone={pace.tone}>{pace.label}</Badge>}
                  <span className="text-muted">· {s.onChart} on charts at our last reading</span>
                </p>
                {s.subs.length > 0 && <p className="mt-2 truncate text-xs text-muted">Top subgenres: {s.subs.slice(0, 4).map((x) => x.tag).join(", ")}</p>}
              </Link>
            </li>
          );
        })}
      </ul>
      <PaceHelp />
    </Page>
  );
}

function PaceHelp() {
  return (
    <p className="text-xs text-muted">
      Release pace: the last 30 days compared with the 30 days before, using store release dates. “More releases” = at least {PACE_RATIO}× as many,
      “Fewer releases” = at most 1/{PACE_RATIO}; both periods need {MIN_RELEASES}+ releases, otherwise no label is given. It counts releases, not downloads or revenue.
    </p>
  );
}

function GenreDetail({ genre, catalog, summary }: { genre: string; catalog: CatalogGame[]; summary: GenreSummary[] }) {
  const s = summary.find((x) => x.genre === genre);
  const [shown, setShown] = useState(20);
  const games = useMemo(() => foldTwins(catalog).filter((g) => (g.normalized_genre ?? "Unknown") === genre), [catalog, genre]);
  const recent = useMemo(() => games.filter((g) => g.release_date && daysAgo(g.release_date) >= 0 && daysAgo(g.release_date) < 90)
    .sort((a, b) => b.release_date!.localeCompare(a.release_date!)), [games]);
  const top = useMemo(() => games.filter((g) => g.best_rank != null).sort((a, b) => a.best_rank! - b.best_rank!).slice(0, 10), [games]);
  // the genre's share of each store's tracked games: iOS vs Android
  const share = GROUPS.map((g) => {
    const all = catalog.filter((c) => g.stores.includes(c.store_id)).length;
    const mine = catalog.filter((c) => g.stores.includes(c.store_id) && (c.normalized_genre ?? "Unknown") === genre).length;
    return { ...g, all, mine };
  });
  if (!s) return <Page title={genreName(genre)}><Empty title="No games in this genre." /></Page>;
  const pace = releasePace(s.last30, s.prev30);

  return (
    <Page title={genreName(genre)} subtitle={<Link to="/genres" className="text-accent">‹ All genres</Link>}>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Games we track" value={s.total} />
        <Stat label="On a ranking chart (last reading)" value={s.onChart} />
        <Stat label="Released, last 30 days" value={s.last30} hint={pace ? <>{pace.label}: {pace.why}</> : `fewer than ${MIN_RELEASES} releases in both periods`} />
        <Stat label="Charted, of 90-day releases" value={s.released90 ? `${s.charted90} of ${s.released90}` : "—"} hint="reached a Top Free / Grossing / Paid list" />
      </div>

      <Section title="App Store vs Google Play" hint={<>Share of each store's tracked games in this genre. <Help>Each store's own category is mapped to the shared genre list. Store coverage differs (Google Play: editorial lists and linked games, not charts), so this compares what we track, not whole stores.</Help></>}>
        <Card>
          <ul className="space-y-3">
            {share.filter((x) => x.all > 0).map((x) => (
              <li key={x.key}>
                <div className="flex justify-between text-sm"><span>{x.label}</span><span className="tabular-nums">{x.mine} of {x.all} · <b>{pct(x.mine / x.all, 1)}</b></span></div>
                <div className="mt-1 h-2 rounded-full bg-sunken"><div className="h-2 rounded-full bg-accent" style={{ width: `${Math.min(100, x.mine / x.all * 100)}%` }} /></div>
              </li>
            ))}
          </ul>
        </Card>
      </Section>

      <Section title="Subgenres" hint="Store tags used by games in this genre. Tap one to see those games.">
        <Card>
          {s.subs.length ? (
            <div className="flex flex-wrap gap-1.5">
              {s.subs.slice(0, 40).map((x) => (
                <Link key={x.tag} to={`/games?genre=${encodeURIComponent(genre)}&tag=${encodeURIComponent(x.tag)}`} className="rounded-full border border-line px-2.5 py-1 text-sm hover:border-accent">
                  {x.tag} <span className="text-xs text-muted">{x.games}</span>
                </Link>
              ))}
            </div>
          ) : <p className="text-sm text-muted">No store tags for games in this genre yet.</p>}
        </Card>
      </Section>

      <Section title="New releases in this genre" hint="Last 90 days, by store release date.">
        <Card pad={false}>
          {recent.length ? (
            <>
              <ul className="divide-y divide-line">
                {recent.slice(0, shown).map((g) => <CatalogRow key={g.app_id} g={g} sub={<>released {date(g.release_date)}</>}
                  right={g.best_rank ? <span className="text-xs text-muted">best<span className="block font-bold tabular-nums text-fg">#{g.best_rank}</span></span> : undefined} />)}
              </ul>
              <More shown={shown} total={recent.length} onMore={() => setShown(shown + 20)} />
            </>
          ) : <p className="p-4 text-sm text-muted">No releases in the last 90 days among games we track.</p>}
        </Card>
      </Section>

      {top.length > 0 && (
        <Section title="Highest-charting games" hint="Best position ever reached on a ranking chart we track.">
          <Card pad={false}>
            <ul className="divide-y divide-line">
              {top.map((g) => <CatalogRow key={g.app_id} g={g} right={<span className="text-xs text-muted">best<span className="block font-bold tabular-nums text-fg">#{g.best_rank}</span></span>} />)}
            </ul>
          </Card>
        </Section>
      )}
      <PaceHelp />
    </Page>
  );
}
