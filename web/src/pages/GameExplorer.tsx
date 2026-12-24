import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import type { CatalogGame } from "../lib/data";
import { useAsync } from "../lib/hooks";
import { date, genreName } from "../lib/format";
import { foldTwins, inGroup, loadCatalog, STORE_GROUPS } from "../lib/profile";
import { CatalogRow, catalogName, More } from "../components/CatalogRow";
import { Card, Empty, Load, Page, Section, Select } from "../components/ui";

const SORTS = [
  { value: "rank", label: "Best chart position" },
  { value: "new", label: "Newest release" },
  { value: "seen", label: "Recently spotted" },
  { value: "name", label: "Name A–Z" },
];

/** Every game we track, with filters: store, genre, store tag, release year, on a chart now. */
export default function GameExplorer() {
  const q = useAsync(loadCatalog, []);
  return (
    <Page title="Games" subtitle="Browse every game we track by store, genre, tag and release year.">
      <Load q={q} empty={(d) => d === null ? <Empty icon="🧩" title="This page needs the database update 0011." /> : null}>
        {(all) => <Body all={all!} />}
      </Load>
    </Page>
  );
}

function Body({ all }: { all: CatalogGame[] }) {
  const [sp, setSp] = useSearchParams();
  const get = (k: string, d = "") => sp.get(k) ?? d;
  const set = (k: string, v: string) => { const n = new URLSearchParams(sp); if (v) n.set(k, v); else n.delete(k); setSp(n, { replace: true }); setShown(50); };
  const [shown, setShown] = useState(50);
  const [text, setText] = useState(get("q"));
  const store = get("store", "all"), genre = get("genre"), tag = get("tag"), year = get("year"), sort = get("sort", "rank"), now = get("now") === "1";

  const games = useMemo(() => foldTwins(all), [all]);
  const options = useMemo(() => {
    const inStore = games.filter((g) => inGroup(g.store_id, store));
    const count = (xs: string[]) => [...xs.reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map<string, number>())].sort((a, b) => b[1] - a[1]);
    return {
      genres: count(inStore.map((g) => g.normalized_genre ?? "Unknown")),
      tags: count(inStore.flatMap((g) => g.tags ?? [])).filter(([, n]) => n >= 2).slice(0, 80),
      years: [...new Set(inStore.map((g) => g.release_date?.slice(0, 4)).filter(Boolean) as string[])].sort().reverse(),
    };
  }, [games, store]);

  const list = useMemo(() => {
    const needle = (get("q") || "").toLowerCase();
    const out = games.filter((g) => inGroup(g.store_id, store)
      && (!genre || (g.normalized_genre ?? "Unknown") === genre)
      && (!tag || (g.tags ?? []).includes(tag))
      && (!year || g.release_date?.startsWith(year))
      && (!now || g.on_chart_now)
      && (!needle || [g.canonical_name, g.en_name].some((n) => n?.toLowerCase().includes(needle))));
    const by: Record<string, (a: CatalogGame, b: CatalogGame) => number> = {
      rank: (a, b) => (a.best_rank ?? 9999) - (b.best_rank ?? 9999),
      new: (a, b) => (b.release_date ?? "").localeCompare(a.release_date ?? ""),
      seen: (a, b) => b.first_seen_at.localeCompare(a.first_seen_at),
      name: (a, b) => catalogName(a).main.localeCompare(catalogName(b).main),
    };
    return out.sort(by[sort] ?? by.rank);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [games, store, genre, tag, year, now, sort, sp]);

  return (
    <>
      <form role="search" onSubmit={(e) => { e.preventDefault(); set("q", text.trim()); }} className="flex gap-2">
        <input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Search by name" aria-label="Search games by name" className="field min-w-0 flex-1" />
        <button className="btn-primary" type="submit">Search</button>
      </form>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Select label="Store" value={store} onChange={(v) => set("store", v === "all" ? "" : v)}>
          {STORE_GROUPS.map((g) => <option key={g.value} value={g.value}>{g.label}</option>)}
        </Select>
        <Select label="Genre" value={genre} onChange={(v) => set("genre", v)}>
          <option value="">All genres</option>
          {options.genres.map(([g, n]) => <option key={g} value={g}>{genreName(g)} ({n})</option>)}
        </Select>
        <Select label="Store tag" value={tag} onChange={(v) => set("tag", v)}>
          <option value="">Any tag</option>
          {options.tags.map(([t, n]) => <option key={t} value={t}>{t} ({n})</option>)}
        </Select>
        <Select label="Released in" value={year} onChange={(v) => set("year", v)}>
          <option value="">Any year</option>
          {options.years.map((y) => <option key={y} value={y}>{y}</option>)}
        </Select>
        <Select label="Sort by" value={sort} onChange={(v) => set("sort", v === "rank" ? "" : v)} className="col-span-2 lg:col-span-1">
          {SORTS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
        </Select>
      </div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={now} onChange={(e) => set("now", e.target.checked ? "1" : "")} /> Only games on a ranking chart at our last reading</label>
      <Section title={`${list.length} ${list.length === 1 ? "game" : "games"}`} hint="A game on both App Store and Google Play (verified match) is shown once.">
        <Card pad={false}>
          {list.length ? (
            <>
              <ul className="divide-y divide-line">
                {list.slice(0, shown).map((g) => (
                  <CatalogRow key={g.app_id} g={g}
                    sub={g.release_date ? <>released {date(g.release_date)}</> : <>first seen {date(g.first_seen_at)}</>}
                    right={g.best_rank ? <span className="text-xs text-muted">best<span className="block text-base font-bold tabular-nums text-fg">#{g.best_rank}</span></span> : undefined} />
                ))}
              </ul>
              <More shown={shown} total={list.length} onMore={() => setShown(shown + 50)} />
            </>
          ) : <div className="p-4"><Empty icon="🔍" title="No games match">Remove a filter or search for another name.</Empty></div>}
        </Card>
      </Section>
      <p className="text-xs text-muted">Genres are each store's main category mapped to one shared list. Tags are shown as the stores give them; China store tags are machine-translated (MT).</p>
    </>
  );
}
