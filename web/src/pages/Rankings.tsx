import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api, type AppMeta, type GameStat } from "../lib/data";
import { useAsync, useRef_ } from "../lib/hooks";
import { chartShort, chartTitle, date, dateTime } from "../lib/format";
import { ChartPicker } from "../components/ChartPicker";
import { PlayRankings } from "../components/PlayRankings";
import { LIST_SOURCES } from "../lib/rankingSources";
import { storeName } from "../lib/format";
import { displayName, GameRow, GameTile } from "../components/GameRow";
import { SourceButton } from "../components/SourceInspector";
import { Card, Chips, Empty, Help, Load, MarketNote, Move, Note, Page, Select } from "../components/ui";

type SortKey = "rank" | "change_1d" | "change_7d" | "days_on_chart" | "name";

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
  const [view, setViewState] = useState<"list" | "grid">(() => (localStorage.getItem("rankings.view") === "grid" ? "grid" : "list"));
  const setView = (v: "list" | "grid") => { setViewState(v); localStorage.setItem("rankings.view", v); };

  const set = (k: string, v: string) => {
    const p = new URLSearchParams(params);
    if (v) p.set(k, v); else p.delete(k);
    if (k === "chart") p.delete("day");
    setParams(p, { replace: true });
  };

  const dates = useAsync(async () => (analytics && chartId ? api.observedDates(chartId) : []), [chartId, analytics]);

  const list = useAsync(async () => {
    if (!chartId) return { rows: [] as Row[], collectedAt: null as string | null, meta: new Map<number, AppMeta>() };
    const statsP = analytics ? api.statsForChart(chartId) : Promise.resolve([] as GameStat[]);
    let rows: Row[], collectedAt: string | null = null;
    if (day) {
      const [entries, stats] = await Promise.all([api.entriesOn(chartId, day), statsP]);
      const by = new Map(stats.map((s) => [s.app_id, s]));
      rows = entries.map((e) => ({ rank: e.rank, app_id: e.app_id, name: e.name ?? "—", stat: by.get(e.app_id) }));
    } else {
      const [entries, stats] = await Promise.all([api.latestEntries(chartId), statsP]);
      const by = new Map(stats.map((s) => [s.app_id, s]));
      rows = entries.map((e) => ({ rank: e.rank, app_id: e.app_id, name: e.name ?? e.store_app_id, stat: by.get(e.app_id) }));
      collectedAt = entries[0]?.collected_at ?? null;
    }
    return { rows, collectedAt, meta: await api.meta(rows.map((r) => r.app_id)) };
  }, [chartId, day, analytics]);

  const global = useAsync(async () => {
    if (!(allCharts && query.trim().length >= 2)) return { rows: [], meta: new Map<number, AppMeta>() };
    const rows = await api.searchLatest(query.trim());
    return { rows, meta: await api.meta(rows.map((r) => r.app_id)) };
  }, [allCharts, query]);

  const rows = useMemo(() => {
    const ql = query.trim().toLowerCase();
    // matches the store name, the English name and the original Chinese name
    const r = (list.data?.rows ?? []).filter((x) => !ql || x.name.toLowerCase().includes(ql)
      || (list.data?.meta.get(x.app_id)?.en?.en_name ?? "").toLowerCase().includes(ql));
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

  const store = params.get("store") === "google_play" ? "google_play" : chart?.store_id ?? "apple_app_store";
  const pickStore = (s: string) => {
    if (s === "google_play") { setParams(new URLSearchParams({ store: "google_play" }), { replace: true }); return; }
    const next = charts.find((c) => c.active && c.store_id === s && c.chart_id === `${s}:us:top_free`) ?? charts.find((c) => c.active && c.store_id === s);
    if (next) setParams(new URLSearchParams({ chart: next.chart_id }), { replace: true });
  };
  const storeChips = (
    <Card>
      <div className="space-y-2">
        <Chips label="Store" value={store} onChange={pickStore} options={LIST_SOURCES.filter((x) => x.store === "google_play" || charts.some((c) => c.active && c.store_id === x.store))
          .map((x) => ({ value: x.store, label: storeName(x.store) }))} />
        <p className="text-xs text-muted">{LIST_SOURCES.find((x) => x.store === store)?.note}</p>
      </div>
    </Card>
  );
  if (store === "google_play") {
    return (
      <Page title="Rankings" subtitle="Google Play: Google's own collections by country, with store details. Not popularity charts.">
        {storeChips}
        <PlayRankings />
      </Page>
    );
  }

  const isLatest = !day;
  const showMoves = analytics && isLatest && rows.some((r) => r.stat?.change_1d !== null && r.stat?.change_1d !== undefined);

  return (
    <Page title="Rankings" subtitle="Pick a store, a country and a list. You see the order at our last reading, not a live chart.">
      {storeChips}
      <Card>
        <div className="space-y-4">
          <ChartPicker charts={charts} value={chartId} onChange={(id) => set("chart", id)} hideStore />
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)}
            placeholder={allCharts ? "Search every list…" : "Search this list…"} aria-label="Search games" className="field w-full" />
          <details className="group">
            <summary className="cursor-pointer select-none text-sm font-semibold text-accent">More options</summary>
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
              <Select label="Day" value={day} onChange={(v) => set("day", v)}>
                <option value="">Newest reading</option>
                {(dates.data ?? []).map((d) => <option key={d} value={d}>{date(d)}</option>)}
              </Select>
              <Select label="Sort by" value={sort} onChange={(v) => setSort(v as SortKey)}>
                <option value="rank">Position on the list</option>
                {analytics && <><option value="change_1d">Biggest climb since yesterday</option>
                  <option value="change_7d">Biggest climb this week</option>
                  <option value="days_on_chart">Longest on the list</option></>}
                <option value="name">Name (A–Z)</option>
              </Select>
              <label className="flex items-center gap-2 self-end pb-2 text-sm">
                <input type="checkbox" checked={allCharts} onChange={(e) => setAllCharts(e.target.checked)} className="h-4 w-4 accent-[var(--accent)]" />
                Search every list
              </label>
            </div>
          </details>
          {chart && <MarketNote chart={chart} />}
        </div>
      </Card>

      {allCharts && query.trim().length >= 2 && (
        <Card title={`Found on these lists: “${query.trim()}”`} pad={false}>
          <Load q={global} empty={(g) => g.rows.length ? null : <div className="p-4"><Empty icon="🔍" title="No game with that name on the newest lists." /></div>}>
            {(g) => (
              <ul className="p-2">
                {g.rows.map((e) => (
                  <GameRow key={`${e.chart_id}-${e.rank}`} appId={e.app_id} rank={e.rank} name={e.name ?? e.store_app_id}
                    meta={g.meta.get(e.app_id)} sub={chartShort(chartById.get(e.chart_id) ?? e)} />
                ))}
              </ul>
            )}
          </Load>
        </Card>
      )}

      <Card pad={false} title={
        <span className="flex flex-wrap items-center justify-between gap-2">
          <span>{chart ? chartTitle(chart) : "Ranking"}{!isLatest && <span className="font-normal text-muted"> · {date(day)}</span>}</span>
          <Chips label="View" value={view} onChange={setView} options={[{ value: "list", label: "List" }, { value: "grid", label: "Grid" }]} />
          {showMoves && view === "list" && <span className="flex items-center gap-1.5 text-xs font-normal text-muted">vs the day before <Help>The coloured badge shows how many places a game moved since the day before. ▲ means it climbed, ▼ means it dropped, = means no change. “—” means we have no earlier day to compare with.</Help></span>}
        </span>}
        footer={<span className="flex flex-wrap items-center justify-between gap-2"><span>{isLatest ? (list.data?.collectedAt ? `Read ${dateTime(list.data.collectedAt)}. The store may show another order now.` : "") : `Order on ${date(day)}. This is history, not the current list.`}</span><SourceButton target={{ kind: "rank", chartId, day: day || undefined }} label="Source of this list" /></span>}>
        <Load q={list} rows={8} empty={(d) => d.rows.length ? null : (
          <div className="p-4"><Empty icon="📭" title="No complete list yet">The last time we checked, this list could not be read fully. See Collection Status for details.</Empty></div>)}>
          {(d) => rows.length === 0 ? <div className="p-4"><Empty icon="🔍" title="No game matches your search." /></div> : view === "grid" ? (
            <ul className="grid grid-cols-2 gap-3 p-3 min-[420px]:grid-cols-3 sm:grid-cols-4 lg:grid-cols-6">
              {rows.map((r) => <GameTile key={r.rank} appId={r.app_id} rank={r.rank} name={r.name} meta={d.meta.get(r.app_id)}
                right={showMoves ? <Move value={r.stat?.change_1d} /> : undefined} />)}
            </ul>
          ) : (
            <ul className="p-2">
              {rows.map((r) => {
                const s = r.stat;
                const isNew = s && s.first_observed === s.chart_last_date && !s.observed_since_tracking_start;
                const sub = isNew ? <span className="font-semibold text-accent">New on this list since the reading before</span>
                  : s && isLatest ? `Best #${s.best_rank} · on the list ${s.days_on_chart} ${s.days_on_chart === 1 ? "day" : "days"}`
                  : d.meta.get(r.app_id)?.developer ?? undefined;
                return (
                  <GameRow key={r.rank} appId={r.app_id} rank={r.rank} name={r.name} meta={d.meta.get(r.app_id)} sub={sub}
                    right={showMoves ? <Move value={s?.change_1d} /> : undefined}
                    source={{ kind: "rank", chartId, appId: r.app_id, name: displayName(r.name, d.meta.get(r.app_id)?.en).main, rank: r.rank, day: day || undefined }} />
                );
              })}
            </ul>
          )}
        </Load>
      </Card>
      {chart && !chart.is_ranking && <Note>This is a release list: games appear in the order the store shows them, not by popularity.</Note>}
    </Page>
  );
}
