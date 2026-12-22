import { useMemo, useState } from "react";
import { api } from "../lib/data";
import { useAsync, useRef_ } from "../lib/hooks";
import { CHINA_STORES, chartTypeName, countryName, dateTime, flag, storeName, DASH } from "../lib/format";
import { ShareBars } from "../components/LineChart";
import { Card, Empty, GameLink, Load, Page, Segmented, Select } from "../components/ui";

export default function Explorer() {
  const { charts, analytics } = useRef_();
  const active = charts.filter((c) => c.active && c.is_ranking);
  const stores = [...new Set(active.map((c) => c.store_id))];
  const [store, setStore] = useState(stores[0] ?? "apple_app_store");
  const types = [...new Set(active.filter((c) => c.store_id === store).map((c) => c.chart_type))];
  const [type, setType] = useState(types[0] ?? "top_free");
  const chartType = types.includes(type) ? type : types[0];
  const [period, setPeriod] = useState<"7" | "30">("7");
  const selected = active.filter((c) => c.store_id === store && c.chart_type === chartType);
  const ids = selected.map((c) => c.chart_id);

  const q = useAsync(async () => {
    const [entries, fresh, mix] = await Promise.all([
      api.latestEntriesFor(ids), api.freshness(), analytics ? api.genreMix(ids) : Promise.resolve([])]);
    return { entries, fresh: new Map(fresh.map((f) => [f.chart_id, f])), mix };
  }, [ids.join(","), analytics]);

  const overlap = useMemo(() => {
    if (!q.data || selected.length < 2) return [];
    const by = new Map<number, { name: string; ranks: Map<string, number> }>();
    for (const e of q.data.entries) {
      const c = selected.find((s) => s.chart_id === e.chart_id)!;
      const row = by.get(e.app_id) ?? { name: e.name ?? e.store_app_id, ranks: new Map() };
      row.ranks.set(c.country, e.rank);
      by.set(e.app_id, row);
    }
    return [...by.entries()].filter(([, r]) => r.ranks.size >= 2)
      .sort((a, b) => b[1].ranks.size - a[1].ranks.size || avg(a[1].ranks) - avg(b[1].ranks)).slice(0, 25);
  }, [q.data, selected]);

  return (
    <Page title="Market explorer" subtitle="Compare one store and chart type across countries. Each store is its own market.">
      <Card>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Select label="Store" value={store} onChange={(s) => { setStore(s); }}>
            {stores.map((s) => <option key={s} value={s}>{storeName(s)}</option>)}
          </Select>
          <Select label="Chart" value={chartType} onChange={setType}>
            {types.map((t) => <option key={t} value={t}>{chartTypeName(t)}</option>)}
          </Select>
          {analytics && (
            <div className="flex flex-col gap-1 text-xs font-medium text-muted">Genre change over
              <Segmented label="Comparison period" value={period} onChange={setPeriod} options={[{ value: "7", label: "7 days" }, { value: "30", label: "30 days" }]} />
            </div>
          )}
        </div>
        <ul className="mt-3 space-y-1 text-xs text-muted">
          {CHINA_STORES.has(store) && <li>{storeName(store)} is one Chinese Android store, a separate market. It is not compared with other stores as if they were equivalent.</li>}
          {chartType === "top_grossing" && <li>Top Grossing shows list position only. It is not revenue.</li>}
          <li>Rating scales and ranking methods differ between stores, so this page compares countries within one store only.</li>
        </ul>
      </Card>

      <Load q={q} empty={(d) => d.entries.length ? null : <Empty title="No complete lists stored for this selection yet." />}>
        {(d) => (
          <>
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {selected.map((c) => {
                const top = d.entries.filter((e) => e.chart_id === c.chart_id).slice(0, 10);
                const f = d.fresh.get(c.chart_id);
                const mix = d.mix.filter((m) => m.chart_id === c.chart_id).sort((a, b) => b.share - a.share);
                return (
                  <Card key={c.chart_id} title={<>{flag(c.country)} {countryName(c.country)}</>}
                    footer={f?.last_complete_at ? `Complete list from ${dateTime(f.last_complete_at)}${f.is_stale ? " (stale)" : ""}` : "No complete list yet"}>
                    {top.length ? (
                      <ol className="space-y-1 text-sm">
                        {top.map((e) => (
                          <li key={e.rank} className="flex gap-2">
                            <span className="w-6 shrink-0 text-right tabular-nums text-muted">{e.rank}</span>
                            <span className="min-w-0 truncate"><GameLink appId={e.app_id}>{e.name ?? e.store_app_id}</GameLink></span>
                          </li>
                        ))}
                      </ol>
                    ) : <Empty title="No complete list." />}
                    {analytics && mix.length > 0 && (
                      <div className="mt-4">
                        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Genre mix</h3>
                        <ShareBars rows={mix.slice(0, 6).map((m) => {
                          const ch = period === "7" ? m.share_change_7d : m.share_change_30d;
                          return { label: m.genre, share: Number(m.share), muted: m.genre === "No genre data" || m.genre === "Unmapped",
                                   note: ch === null ? `no ${period}-day reference day` : `${ch >= 0 ? "+" : ""}${(ch * 100).toFixed(0)} points over ${period} days` };
                        })} />
                      </div>
                    )}
                  </Card>
                );
              })}
            </div>

            {selected.length > 1 && (
              <Card title="On the charts of several countries" footer={store === "apple_app_store" ? "Matched by App Store id: the same app in every storefront." : "Matched by the store's own app id."}>
                {overlap.length ? (
                  <table className="w-full table-fixed text-sm">
                    <thead className="text-left text-xs text-muted">
                      <tr className="border-b border-line">
                        <th scope="col" className="py-2 font-medium">Game</th>
                        <th scope="col" className="w-16 py-2 text-right font-medium">Countries</th>
                        <th scope="col" className="hidden py-2 pl-3 font-medium sm:table-cell">Ranks</th>
                      </tr>
                    </thead>
                    <tbody>
                      {overlap.map(([id, r]) => (
                        <tr key={id} className="border-b border-line/60 last:border-0">
                          <td className="truncate py-2"><GameLink appId={id}>{r.name}</GameLink>
                            <span className="block truncate text-xs text-muted sm:hidden">{fmtRanks(r.ranks)}</span></td>
                          <td className="py-2 text-right tabular-nums">{r.ranks.size}</td>
                          <td className="hidden truncate py-2 pl-3 text-xs text-muted sm:table-cell">{fmtRanks(r.ranks)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : <Empty title="No game is on more than one country's list." />}
              </Card>
            )}
          </>
        )}
      </Load>
    </Page>
  );
}

const avg = (m: Map<string, number>) => [...m.values()].reduce((a, b) => a + b, 0) / (m.size || 1);
const fmtRanks = (m: Map<string, number>) => [...m.entries()].map(([c, r]) => `${c.toUpperCase()} #${r}`).join(" · ") || DASH;
