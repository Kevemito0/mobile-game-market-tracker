import { useMemo, useState } from "react";
import { api, type AppMeta } from "../lib/data";
import { useAsync, useRef_ } from "../lib/hooks";
import { CHART_TYPE_HELP, CHINA_STORES, ago, chartTypeName, countryName, flag, genreName, storeName } from "../lib/format";
import { ShareBars } from "../components/LineChart";
import { GameRow } from "../components/GameRow";
import { Card, Chips, Empty, GameIcon, Help, Load, Loading, Note, Page, Section } from "../components/ui";
import { Link, useSearchParams } from "react-router-dom";
import { lazy, Suspense } from "react";

const PlayCountries = lazy(() => import("../components/PlayCountries").then((m) => ({ default: m.PlayCountries })));

export default function Explorer() {
  const [sp, setSp] = useSearchParams();
  const mode = sp.get("mode") === "play" ? "play" : "rankings";
  const modeChips = <Chips label="Data" value={mode} onChange={(v) => setSp(v === "play" ? { mode: "play" } : {}, { replace: true })}
    options={[{ value: "rankings", label: "Ranking charts" }, { value: "play", label: "Google Play collections" }]} />;
  if (mode === "play") {
    return (
      <Page title="Countries" subtitle="Google Play: what Google features in each country. Editorial collections, not rankings.">
        {modeChips}
        <Suspense fallback={<Loading rows={6} />}><PlayCountries /></Suspense>
      </Page>
    );
  }
  return <RankingCountries modeChips={modeChips} />;
}

function RankingCountries({ modeChips }: { modeChips: React.ReactNode }) {
  const { charts, analytics } = useRef_();
  const active = charts.filter((c) => c.active && c.is_ranking);
  const stores = [...new Set(active.map((c) => c.store_id))];
  const [store, setStore] = useState(stores.includes("apple_app_store") ? "apple_app_store" : stores[0] ?? "apple_app_store");
  const types = [...new Set(active.filter((c) => c.store_id === store).map((c) => c.chart_type))];
  const [type, setType] = useState(types[0] ?? "top_free");
  const chartType = types.includes(type) ? type : types[0];
  const selected = active.filter((c) => c.store_id === store && c.chart_type === chartType);
  const ids = selected.map((c) => c.chart_id);

  const q = useAsync(async () => {
    if (!ids.length) return { entries: [], fresh: new Map(), mix: [], meta: new Map() } as never;
    const [entries, fresh, mix] = await Promise.all([
      api.latestEntriesFor(ids), api.freshness(), analytics ? api.genreMix(ids) : Promise.resolve([])]);
    const top = entries.filter((e) => e.rank <= 5);
    return { entries, fresh: new Map(fresh.map((f) => [f.chart_id, f])), mix, meta: await api.meta(top.map((e) => e.app_id)) };
  }, [ids.join(","), analytics]);

  const overlap = useMemo(() => {
    if (!q.data || q.stale || selected.length < 2) return [];
    const by = new Map<number, { name: string; ranks: Map<string, number> }>();
    for (const e of q.data.entries) {
      const c = selected.find((s) => s.chart_id === e.chart_id);
      if (!c?.country) continue;               // rows of another selection, or no country: never guessed
      const row = by.get(e.app_id) ?? { name: e.name ?? e.store_app_id, ranks: new Map() };
      row.ranks.set(c.country, e.rank);
      by.set(e.app_id, row);
    }
    return [...by.entries()].filter(([, r]) => r.ranks.size >= 3)
      .sort((a, b) => b[1].ranks.size - a[1].ranks.size || avg(a[1].ranks) - avg(b[1].ranks)).slice(0, 15);
  }, [q.data, q.stale, selected]);

  const multiCountry = selected.length > 1;

  return (
    <Page title="Countries" subtitle="See how the same list looks in different countries — and what kinds of games fill it.">
      {modeChips}
      <Card>
        <div className="space-y-3">
          <Chips label="Store" value={store} onChange={setStore} options={stores.map((s) => ({ value: s, label: storeName(s) }))} />
          <Chips label="List" value={chartType} onChange={setType} options={types.map((t) => ({ value: t, label: chartTypeName(t) }))} />
          {CHART_TYPE_HELP[chartType] && <p className="text-sm text-muted">{CHART_TYPE_HELP[chartType]}</p>}
          {CHINA_STORES.has(store) && <Note>{storeName(store)} is one store in China, so there is only one list here — it does not stand for all of China.</Note>}
        </div>
      </Card>

      <Load q={q} rows={6} empty={(d) => d.entries.length ? null : <Empty icon="📭" title="No lists collected for this choice yet." />}>
        {(d) => (
          <>
            <Section title={multiCountry ? "Top 5 in each country" : "Top 5"}>
              <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                {selected.map((c) => {
                  const top = d.entries.filter((e) => e.chart_id === c.chart_id).slice(0, 5);
                  const f = d.fresh.get(c.chart_id);
                  return (
                    <Card key={c.chart_id} pad={false}
                      title={<span className="flex items-center justify-between gap-2"><span><span aria-hidden="true">{flag(c.country)}</span> {countryName(c.country)}</span>
                        <Link to={`/rankings?chart=${encodeURIComponent(c.chart_id)}`} className="text-xs font-semibold text-accent">Full list ›</Link></span>}
                      footer={f?.last_complete_at ? `Updated ${ago(f.last_complete_at)}` : "No complete list yet"}>
                      {top.length ? (
                        <ul className="p-2">
                          {top.map((e) => <GameRow key={e.rank} appId={e.app_id} rank={e.rank} name={e.name ?? e.store_app_id} meta={d.meta.get(e.app_id) as AppMeta | undefined} />)}
                        </ul>
                      ) : <div className="p-4"><Empty icon="📭" title="No complete list." /></div>}
                    </Card>
                  );
                })}
              </div>
            </Section>

            {multiCountry && (
              <Section title="🌍 Popular in many countries" hint="Games on this list in at least 3 countries at once.">
                <Card pad={false}>
                  {overlap.length ? (
                    <ul className="divide-y divide-line">
                      {overlap.map(([id, r]) => (
                        <li key={id}>
                          <Link to={`/game/${id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-sunken">
                            <GameIcon src={d.meta.get(id)?.icon} name={r.name} size={36} />
                            <span className="min-w-0 flex-1">
                              <span className="block truncate font-semibold">{r.name}</span>
                              <span className="block text-xs text-muted">{[...r.ranks.entries()].sort((a, b) => a[1] - b[1]).map(([c, rk]) => `${flag(c)} #${rk}`).join("  ")}</span>
                            </span>
                            <span className="shrink-0 text-sm font-semibold">{r.ranks.size} countries</span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  ) : <div className="p-4"><Empty icon="🌍" title="No game is on this list in 3 or more countries." /></div>}
                </Card>
              </Section>
            )}

            {analytics && d.mix.length > 0 && (
              <Section title="🎭 What kinds of games are on the list"
                hint={<>Share of the list taken by each type of game. <Help>We use the store's own category for each game. Some stores don't give a category — those are counted as “No genre info”, never guessed.</Help></>}>
                <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                  {selected.map((c) => {
                    const mix = d.mix.filter((m) => m.chart_id === c.chart_id).sort((a, b) => b.share - a.share);
                    if (!mix.length) return null;
                    return (
                      <Card key={c.chart_id} title={<><span aria-hidden="true">{flag(c.country)}</span> {countryName(c.country)}</>}>
                        <ShareBars rows={mix.slice(0, 6).map((m) => ({
                          label: genreName(m.genre), share: Number(m.share),
                          muted: m.genre === "No genre data" || m.genre === "Unmapped",
                          note: m.share_change_7d === null ? "no week-ago list to compare" : `${m.share_change_7d >= 0 ? "+" : ""}${Math.round(m.share_change_7d * 100)} points this week`,
                        }))} />
                      </Card>
                    );
                  })}
                </div>
              </Section>
            )}
            {chartType === "top_grossing" && <Note>“Top Grossing” is the store's ranking only. It doesn't tell us how much money any game makes.</Note>}
          </>
        )}
      </Load>
    </Page>
  );
}

const avg = (m: Map<string, number>) => [...m.values()].reduce((a, b) => a + b, 0) / (m.size || 1);
