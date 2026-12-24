import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useAsync } from "../lib/hooks";
import { date, genreName } from "../lib/format";
import { daysAgo, foldTwins, inGroup, loadCatalog, STORE_GROUPS } from "../lib/profile";
import { CatalogRow, More } from "../components/CatalogRow";
import { Card, Chips, Empty, Help, Load, Note, Page, Section, Select } from "../components/ui";

const WINDOWS = [{ value: "7", label: "7 days" }, { value: "30", label: "30 days" }, { value: "90", label: "90 days" }] as const;

/** New games: released recently (store date) and, separately, older games we only started seeing. */
export default function NewGames() {
  const [sp, setSp] = useSearchParams();
  const tab = sp.get("tab") === "spotted" ? "spotted" : "released";
  const days = Number(sp.get("days") ?? 30);
  const store = sp.get("store") ?? "all";
  const genre = sp.get("genre") ?? "";
  const set = (k: string, v: string) => { const n = new URLSearchParams(sp); if (v) n.set(k, v); else n.delete(k); setSp(n, { replace: true }); };
  const [shown, setShown] = useState(60);
  const q = useAsync(loadCatalog, []);

  return (
    <Page title="New Releases" subtitle="Games that came out recently, and older games that only just showed up in the lists we track.">
      <Load q={q} empty={(d) => d === null ? <Empty icon="🧩" title="This page needs the database update 0011." /> : null}>
        {(all) => <Body all={all!} tab={tab} days={days} store={store} genre={genre} set={set} shown={shown} setShown={setShown} />}
      </Load>
    </Page>
  );
}

function Body({ all, tab, days, store, genre, set, shown, setShown }: {
  all: NonNullable<Awaited<ReturnType<typeof loadCatalog>>>; tab: string; days: number; store: string; genre: string;
  set: (k: string, v: string) => void; shown: number; setShown: (n: number) => void;
}) {
  const { released, spotted, genres } = useMemo(() => {
    const games = foldTwins(all).filter((g) => inGroup(g.store_id, store));
    const released = games.filter((g) => g.release_date && daysAgo(g.release_date) >= 0 && daysAgo(g.release_date) < days)
      .sort((a, b) => b.release_date!.localeCompare(a.release_date!) || (a.best_rank ?? 999) - (b.best_rank ?? 999));
    // first seen in our data inside the window, but released before it (or no release date)
    const spotted = games.filter((g) => daysAgo(g.first_seen_at) < days && !(g.release_date && daysAgo(g.release_date) < days))
      .sort((a, b) => b.first_seen_at.localeCompare(a.first_seen_at));
    const list = tab === "spotted" ? spotted : released;
    const genres = [...new Set(list.map((g) => g.normalized_genre ?? "Unknown"))].sort();
    return { released, spotted, genres };
  }, [all, store, days, tab]);
  const base = tab === "spotted" ? spotted : released;
  const list = genre ? base.filter((g) => (g.normalized_genre ?? "Unknown") === genre) : base;

  return (
    <>
      <Chips label="Which new games" value={tab} onChange={(v) => set("tab", v === "released" ? "" : v)} options={[
        { value: "released", label: "Recently released", count: released.length },
        { value: "spotted", label: "Newly spotted", count: spotted.length }]} />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Select label="Period" value={String(days)} onChange={(v) => set("days", v === "30" ? "" : v)}>
          {WINDOWS.map((w) => <option key={w.value} value={w.value}>Last {w.label}</option>)}
        </Select>
        <Select label="Store" value={store} onChange={(v) => set("store", v === "all" ? "" : v)}>
          {STORE_GROUPS.map((g) => <option key={g.value} value={g.value}>{g.label}</option>)}
        </Select>
        <Select label="Genre" value={genre} onChange={(v) => set("genre", v)} className="col-span-2 sm:col-span-1">
          <option value="">All genres</option>
          {genres.map((g) => <option key={g} value={g}>{genreName(g)}</option>)}
        </Select>
      </div>
      <Note>
        {tab === "released"
          ? <><b>Released</b> uses the release date on the store listing. Only games that appeared in a list we track are included, so this is not every game released in the stores.</>
          : <><b>Newly spotted</b> means we saw the game for the first time in this period, but it was released earlier (or the store gives no date). It is not a new release.</>}
      </Note>
      <Section title={`${list.length} ${list.length === 1 ? "game" : "games"}`} hint={tab === "released" ? <>Newest first. <Help>“Charted” means the game reached a ranking chart (Top Free, Top Grossing…) we track; new-release lists and editorial lists do not count.</Help></> : "Most recently spotted first."}>
        <Card pad={false}>
          {list.length ? (
            <>
              <ul className="divide-y divide-line">
                {list.slice(0, shown).map((g) => (
                  <CatalogRow key={g.app_id} g={g}
                    sub={tab === "released" ? <>released {date(g.release_date)}</> : <>first seen {date(g.first_seen_at)}{g.release_date ? ` · released ${date(g.release_date)}` : " · no release date"}</>}
                    right={g.best_rank ? <span className="text-xs text-muted">best<span className="block text-base font-bold tabular-nums text-fg">#{g.best_rank}</span></span> : undefined} />
                ))}
              </ul>
              <More shown={shown} total={list.length} onMore={() => setShown(shown + 60)} />
            </>
          ) : <div className="p-4"><Empty icon="🌱" title="No games in this period">Try a longer period or another store.</Empty></div>}
        </Card>
      </Section>
    </>
  );
}
