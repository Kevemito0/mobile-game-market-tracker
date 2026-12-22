import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api, type GameStat } from "../lib/data";
import { useAsync, useRef_ } from "../lib/hooks";
import { chartTitle, date, dateTime, DASH } from "../lib/format";
import { ChartPicker } from "../components/ChartPicker";
import { Card, Change, Empty, GameLink, Load, MarketNote, Page, Select } from "../components/ui";

type SortKey = "rank" | "change_1d" | "change_7d" | "best_rank" | "days_on_chart" | "name";

interface Row { rank: number; app_id: number; name: string; stat?: GameStat }

export default function Rankings() {
  const { charts, chartById, analytics } = useRef_();
  const [params, setParams] = useSearchParams();
  const defaultChart = charts.find((c) => c.active && c.chart_id === "apple_app_store:us:top_free")?.chart_id
    ?? charts.find((c) => c.active)?.chart_id ?? "";
  const chartId = params.get("chart") ?? defaultChart;
  const day = params.get("day") ?? "";
  const chart = chartById.get(chartId);
  const [query, setQuery] = useState("");
  const [allCharts, setAllCharts] = useState(false);
  const [sort, setSort] = useState<SortKey>("rank");

  const set = (k: string, v: string) => {
    const p = new URLSearchParams(params);
    if (v) p.set(k, v); else p.delete(k);
    if (k === "chart") p.delete("day");
    setParams(p, { replace: true });
  };

  const dates = useAsync(async () => (analytics && chartId ? api.observedDates(chartId) : []), [chartId, analytics]);

  const list = useAsync(async () => {
    if (!chartId) return { rows: [] as Row[], collectedAt: null as string | null };
    const statsP = analytics ? api.statsForChart(chartId) : Promise.resolve([] as GameStat[]);
    if (day) {
      const [entries, stats] = await Promise.all([api.entriesOn(chartId, day), statsP]);
      const by = new Map(stats.map((s) => [s.app_id, s]));
      return { rows: entries.map((e) => ({ rank: e.rank, app_id: e.app_id, name: e.name ?? DASH, stat: by.get(e.app_id) })), collectedAt: null };
    }
    const [entries, stats] = await Promise.all([api.latestEntries(chartId), statsP]);
    const by = new Map(stats.map((s) => [s.app_id, s]));
    return {
      rows: entries.map((e) => ({ rank: e.rank, app_id: e.app_id, name: e.name ?? e.store_app_id, stat: by.get(e.app_id) })),
      collectedAt: entries[0]?.collected_at ?? null,
    };
  }, [chartId, day, analytics]);

  const global = useAsync(async () => (allCharts && query.trim().length >= 2 ? api.searchLatest(query.trim()) : []), [allCharts, query]);

  const rows = useMemo(() => {
    const r = (list.data?.rows ?? []).filter((x) => !query || x.name.toLowerCase().includes(query.toLowerCase()));
    const v = (x: Row): number | string | null => sort === "rank" ? x.rank : sort === "name" ? x.name.toLowerCase()
      : (x.stat?.[sort] ?? null) as number | null;
    const desc = sort === "change_1d" || sort === "change_7d" || sort === "days_on_chart";
    return [...r].sort((a, b) => {
      const va = v(a), vb = v(b);
      if (va === null && vb === null) return a.rank - b.rank;
      if (va === null) return 1;            // missing values last, never treated as 0
      if (vb === null) return -1;
      const c = va < vb ? -1 : va > vb ? 1 : 0;
      return (desc ? -c : c) || a.rank - b.rank;
    });
  }, [list.data, query, sort]);

  const isLatest = !day;
  const hist = analytics && rows.some((r) => r.stat);

  return (
    <Page title="Rankings" subtitle={chart ? chartTitle(chart) : undefined}>
      <Card>
        <div className="space-y-3">
          <ChartPicker charts={charts} value={chartId} onChange={(id) => set("chart", id)} />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Select label="Date" value={day} onChange={(v) => set("day", v)}>
              <option value="">Latest complete list</option>
              {(dates.data ?? []).map((d) => <option key={d} value={d}>{date(d)}</option>)}
            </Select>
            <Select label="Sort by" value={sort} onChange={(v) => setSort(v as SortKey)}>
              <option value="rank">Rank</option>
              {analytics && <><option value="change_1d">Change since previous day</option>
                <option value="change_7d">7-day change</option>
                <option value="best_rank">Best rank</option>
                <option value="days_on_chart">Days on chart</option></>}
              <option value="name">Name</option>
            </Select>
            <label className="flex min-w-0 flex-col gap-1 text-xs font-medium text-muted">
              Search
              <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Game name" className="field" />
            </label>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={allCharts} onChange={(e) => setAllCharts(e.target.checked)} className="h-4 w-4 accent-[var(--accent)]" />
            Search all charts (latest lists)
          </label>
          {chart && <MarketNote chart={chart} />}
          {chart && !chart.is_ranking && <p className="text-xs text-muted">This is a release list in feed order, not a popularity ranking.</p>}
          {chart?.chart_type === "top_grossing" && <p className="text-xs text-muted">Top Grossing is the store's list position. It is not revenue.</p>}
        </div>
      </Card>

      {allCharts && query.trim().length >= 2 && (
        <Card title={`Search results for “${query.trim()}”`}>
          <Load q={global} empty={(g) => g.length ? null : <Empty title="No game with that name on the latest lists." />}>
            {(g) => (
              <ul className="divide-y divide-line">
                {g.map((e) => (
                  <li key={`${e.chart_id}-${e.rank}`} className="flex items-center gap-3 py-2 text-sm">
                    <span className="w-10 shrink-0 text-right font-semibold tabular-nums">#{e.rank}</span>
                    <div className="min-w-0">
                      <GameLink appId={e.app_id}><span className="block truncate">{e.name ?? e.store_app_id}</span></GameLink>
                      <span className="block truncate text-xs text-muted">{chartTitle(chartById.get(e.chart_id) ?? e)}</span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Load>
        </Card>
      )}

      <Card footer={isLatest && list.data?.collectedAt ? `Collected ${dateTime(list.data.collectedAt)}. Changes compare observed days only; “—” means there is no comparable day.` : "Changes compare observed days only; “—” means there is no comparable day."}>
        <Load q={list} empty={(d) => d.rows.length ? null : (
          <Empty title="No complete list for this chart yet.">The latest collection for this chart was incomplete or failed. See Data status.</Empty>)}>
          {() => rows.length === 0 ? <Empty title="No game matches the search." /> : (
            <table className="w-full table-fixed text-sm">
              <caption className="sr-only">{chart ? chartTitle(chart) : "Ranking"}</caption>
              <thead className="text-left text-xs text-muted">
                <tr className="border-b border-line">
                  <th scope="col" className="w-12 py-2 pr-2 text-right font-medium">Rank</th>
                  <th scope="col" className="py-2 pl-2 font-medium">Game</th>
                  {hist && <>
                    <th scope="col" className="w-16 py-2 text-right font-medium" title="Positions gained since the previous observed day">1 day</th>
                    <th scope="col" className="hidden w-16 py-2 text-right font-medium sm:table-cell" title="Positions gained over 7 days">7 days</th>
                    <th scope="col" className="hidden w-16 py-2 text-right font-medium md:table-cell">Best</th>
                    <th scope="col" className="hidden w-20 py-2 text-right font-medium md:table-cell" title="Observed days on this chart">Days</th>
                  </>}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.rank} className="border-b border-line/60 last:border-0">
                    <td className="py-2 pr-2 text-right font-semibold tabular-nums">{r.rank}</td>
                    <td className="truncate py-2 pl-2"><GameLink appId={r.app_id}>{r.name}</GameLink>
                      {r.stat && r.stat.first_observed === r.stat.chart_last_date && !r.stat.observed_since_tracking_start && (
                        <span className="ml-2 text-[11px] font-medium text-accent">new on chart</span>)}
                    </td>
                    {hist && <>
                      <td className="py-2 text-right"><Change value={isLatest ? r.stat?.change_1d : null} /></td>
                      <td className="hidden py-2 text-right sm:table-cell"><Change value={isLatest ? r.stat?.change_7d : null} /></td>
                      <td className="hidden py-2 text-right tabular-nums md:table-cell">{r.stat ? `#${r.stat.best_rank}` : DASH}</td>
                      <td className="hidden py-2 text-right tabular-nums md:table-cell">{r.stat?.days_on_chart ?? DASH}</td>
                    </>}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Load>
        {!isLatest && <p className="mt-3 text-xs text-muted">Showing the list of {date(day)}. Rank changes are shown for the latest list only.</p>}
      </Card>
    </Page>
  );
}
