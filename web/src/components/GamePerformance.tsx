import { useMemo, useState } from "react";
import { analyticsApi, rankPerf, type RankPoint, type RatingPoint } from "../lib/analytics";
import type { Chart } from "../lib/data";
import { CHINA_STORES, chartShort, countryName, date, flag, num } from "../lib/format";
import { useQuery } from "../lib/query";
import { ChartCard, NotEnough } from "./viz/ChartCard";
import { Lines } from "./viz/charts";
import { slot } from "./viz/palette";

/** Ranking history, positions summary and rating history for one game. */
export default function GamePerformance({ appId, history, chartById }: { appId: number; history: RankPoint[]; chartById: Map<string, Chart> }) {
  const charts = useMemo(() => [...new Set(history.map((h) => h.chart_id))]
    .map((id) => ({ id, points: history.filter((h) => h.chart_id === id), chart: chartById.get(id) }))
    .filter((c) => c.chart?.is_ranking !== false)
    .sort((a, b) => b.points.length - a.points.length || Math.min(...a.points.map((p) => p.rank)) - Math.min(...b.points.map((p) => p.rank))), [history, chartById]);
  const [on, setOn] = useState<string[] | null>(null);
  const shown = (on ?? charts.slice(0, 4).map((c) => c.id)).filter((id) => charts.some((c) => c.id === id));
  const colorOf = (id: string) => slot(charts.findIndex((c) => c.id === id) % 8);
  const label = (id: string) => { const c = chartById.get(id); return c ? `${CHINA_STORES.has(c.store_id) ? "" : `${flag(c.country)} `}${chartShort(c)}` : id; };
  const days = [...new Set(history.filter((h) => shown.includes(h.chart_id)).map((h) => h.obs_date))].sort();
  const data = days.map((d) => Object.fromEntries([["date", d], ...shown.map((id) => [id, history.find((h) => h.chart_id === id && h.obs_date === d)?.rank ?? null])]));
  const perf = charts.map((c) => ({ id: c.id, p: rankPerf(c.points)! }));
  const allDays = new Set(history.map((h) => h.obs_date)).size;
  const best = perf.length ? perf.reduce((a, b) => (b.p.best < a.p.best ? b : a)) : null;
  const toggle = (id: string) => setOn(shown.includes(id) ? shown.filter((x) => x !== id) : [...shown, id].slice(-8));

  return (
    <div className="space-y-4">
      <ChartCard title="Ranking history" subtitle="#1 is at the top · tap a chart below to add or remove it"
        takeaway={!charts.length ? { kind: "insufficient", text: "This game has not been on a ranking chart we track." }
          : allDays < 2 ? { kind: "insufficient", text: <>Observed on one day so far ({date(days[0] ?? history[0]?.obs_date)}): {perf.slice(0, 3).map((x) => `#${x.p.latest} on ${label(x.id)}`).join(", ")}. A line appears after the next collection day.</> }
          : { kind: "observed", text: <>Best position: <b>#{best!.p.best}</b> on {label(best!.id)} ({date(best!.p.bestDate)}). Observed on {allDays} days across {charts.length} chart{charts.length === 1 ? "" : "s"}.</> }}
        table={{ columns: [{ key: "chart", label: "Chart" }, { key: "date", label: "Day" }, { key: "rank", label: "Rank", num: true }],
          rows: history.map((h) => ({ chart: label(h.chart_id), date: h.obs_date, rank: h.rank })) }}
        csvName={`ranking-history-${appId}`}
        explain={{
          shows: "The game's position on each ranking chart for every day we collected it.",
          how: "One point per chart per collected day. A gap means the game was not on that chart that day, or the collection that day was incomplete; gaps are never filled in.",
          why: "Shows whether a game is climbing, holding or fading, and in which countries.",
          interpret: "The axis is upside down: #1 is at the top, so a rising line means a better position. Lines of the same chart type in different countries compare the game across markets.",
          limits: "Top Grossing order is not revenue. Charts have different lengths, so dropping off a 100-place chart and a 200-place chart are not the same.",
          sources: "Daily chart snapshots collected by this project.",
        }}>
        {() => !charts.length ? <NotEnough>No ranking history.</NotEnough> : (
          <>
            {allDays < 2 ? <SinglePoint perf={perf.slice(0, 6)} label={label} /> : <Lines data={data} series={shown.map((id) => ({ key: id, name: label(id), color: colorOf(id) }))} reversed yLabel={(v) => `#${v}`} height={260} />}
            {charts.length > 1 && (
              <ul className="mt-3 flex flex-wrap gap-1.5">
                {charts.slice(0, 16).map((c) => (
                  <li key={c.id}>
                    <button type="button" aria-pressed={shown.includes(c.id)} onClick={() => toggle(c.id)}
                      className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs ${shown.includes(c.id) ? "border-accent" : "border-line text-muted"}`}>
                      <span className="h-2.5 w-2.5 rounded-sm" style={{ background: shown.includes(c.id) ? colorOf(c.id) : "var(--line)" }} aria-hidden="true" />{label(c.id)}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </ChartCard>

      {perf.length > 0 && (
        <ChartCard title="Positions summary" subtitle="Per chart, over all observed days"
          takeaway={{ kind: allDays < 2 ? "insufficient" : "observed", text: allDays < 2 ? "Volatility and days-in-top counts need more than one day." : <>Most stable chart: {(() => { const s = perf.filter((x) => x.p.volatility !== null).sort((a, b) => a.p.volatility! - b.p.volatility!)[0]; return s ? `${label(s.id)} (moves ±${s.p.volatility!.toFixed(1)} places a day)` : "not enough days yet"; })()}.</> }}
          table={{ columns: [{ key: "chart", label: "Chart" }, { key: "best", label: "Best", num: true }, { key: "worst", label: "Worst", num: true }, { key: "latest", label: "Latest", num: true }, { key: "volatility", label: "Volatility", num: true }, { key: "top10", label: "Days Top 10", num: true }, { key: "top50", label: "Days Top 50", num: true }, { key: "top100", label: "Days Top 100", num: true }, { key: "days", label: "Days seen", num: true }],
            rows: perf.map((x) => ({ chart: label(x.id), ...x.p, volatility: x.p.volatility === null ? null : Math.round(x.p.volatility * 10) / 10 })) }}
          csvName={`positions-${appId}`}
          explain={{
            shows: "Best and worst positions, latest position, volatility and how many days the game spent in the Top 10, 50 and 100 of each chart.",
            how: "Volatility = standard deviation of the day-to-day change in position (needs at least three days). Days are collected days on which the game was on the chart.",
            why: "Separates games that hold their place from games that spike and drop.",
            interpret: "Low volatility = steady; high = moves a lot from day to day.",
            limits: "Only days we collected count; a missed collection day is not counted as a day off the chart.",
            sources: "Daily chart snapshots collected by this project.",
          }}>
          {() => (
            <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Scrollable table">
              <table className="w-full min-w-[520px] text-left text-sm">
                <thead className="text-xs text-muted"><tr><th className="py-1.5 pr-2">Chart</th><th className="text-right">Best</th><th className="text-right">Worst</th><th className="text-right">Latest</th><th className="text-right">Volatility</th><th className="text-right">Top 10</th><th className="text-right">Top 50</th><th className="text-right">Top 100</th></tr></thead>
                <tbody className="divide-y divide-line">
                  {perf.slice(0, 12).map((x) => (
                    <tr key={x.id}>
                      <td className="max-w-[10rem] truncate py-1.5 pr-2">{label(x.id)}</td>
                      <td className="text-right tabular-nums" title={date(x.p.bestDate)}>#{x.p.best}</td>
                      <td className="text-right tabular-nums" title={date(x.p.worstDate)}>#{x.p.worst}</td>
                      <td className="text-right tabular-nums">#{x.p.latest}</td>
                      <td className="text-right tabular-nums">{x.p.volatility === null ? "—" : `±${x.p.volatility.toFixed(1)}`}</td>
                      <td className="text-right tabular-nums">{x.p.top10}</td><td className="text-right tabular-nums">{x.p.top50}</td><td className="text-right tabular-nums">{x.p.top100}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </ChartCard>
      )}

      <RatingHistory appId={appId} />
    </div>
  );
}

function SinglePoint({ perf, label }: { perf: { id: string; p: NonNullable<ReturnType<typeof rankPerf>> }[]; label: (id: string) => string }) {
  return (
    <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
      {perf.map((x) => (
        <li key={x.id} className="rounded-xl bg-sunken px-3 py-2">
          <p className="text-2xl font-bold tabular-nums">#{x.p.latest}</p>
          <p className="truncate text-xs text-muted">{label(x.id)}</p>
        </li>
      ))}
    </ul>
  );
}

function RatingHistory({ appId }: { appId: number }) {
  const q = useQuery(`an:ratings:${appId}`, () => analyticsApi.ratingHistory(appId), { ttlMs: 5 * 60_000 });
  const rows = q.data ?? [];
  const keys = [...new Set(rows.map((r) => `${r.source_id}|${r.country}`))];
  const days = [...new Set(rows.map((r) => r.obs_date))].sort();
  const byKey = (k: string) => rows.filter((r) => `${r.source_id}|${r.country}` === k);
  const latest = keys.map((k) => { const s = byKey(k); return { k, last: s[s.length - 1], first: s[0] }; }).filter((x) => x.last);
  const lbl = (k: string) => { const [src, c] = k.split("|"); return `${flag(c)} ${countryName(c)}${src.startsWith("google") ? " (Play)" : src.startsWith("apple") ? "" : ` (${src.split("_")[0]})`}`; };
  const top = latest.sort((a, b) => (b.last.rating_count ?? 0) - (a.last.rating_count ?? 0)).slice(0, 6);
  const series = top.map((x, i) => ({ key: x.k, name: lbl(x.k), color: slot(i) }));
  const mk = (field: "rating" | "rating_count") => days.map((d) => Object.fromEntries([["date", d], ...top.map((x) => [x.k, (byKey(x.k).find((r) => r.obs_date === d) as RatingPoint | undefined)?.[field] ?? null])]));
  const grow = top.filter((x) => x.first.rating_count !== null && x.last.rating_count !== null && x.first.obs_date !== x.last.obs_date)
    .map((x) => ({ k: x.k, d: (x.last.rating_count ?? 0) - (x.first.rating_count ?? 0) })).sort((a, b) => b.d - a.d)[0];
  return (
    <ChartCard title="Rating and review history" subtitle="Six storefronts with the most ratings"
      takeaway={q.data ? (!rows.length ? { kind: "insufficient", text: "No ratings collected for this game." }
        : days.length < 2 ? { kind: "insufficient", text: <>One observation so far ({date(days[0])}): {top.slice(0, 3).map((x) => `${lbl(x.k)} ${x.last.rating ?? "—"}${x.last.rating_scale_max ? `/${x.last.rating_scale_max}` : ""} from ${num(x.last.rating_count)} ratings`).join("; ")}.</> }
        : { kind: "observed", text: grow ? <>{lbl(grow.k)} gained {num(grow.d)} ratings between {date(days[0])} and {date(days[days.length - 1])}.</> : `Ratings observed on ${days.length} days.` }) : null}
      table={{ columns: [{ key: "storefront", label: "Storefront" }, { key: "obs_date", label: "Day" }, { key: "rating", label: "Rating", num: true }, { key: "rating_scale_max", label: "Scale", num: true }, { key: "rating_count", label: "Ratings", num: true }, { key: "review_count", label: "Reviews", num: true }],
        rows: rows.map((r) => ({ storefront: lbl(`${r.source_id}|${r.country}`), ...r })) }}
      csvName={`ratings-${appId}`}
      explain={{
        shows: "The store rating and the number of ratings over time, per country storefront.",
        how: "The last observation of each collected day per storefront. Ratings are shown on the store's own scale.",
        why: "A fast-growing rating count suggests many new players; a falling rating can point to a problem after an update.",
        interpret: "Compare lines within one store only.",
        limits: "Different stores use different scales (5 or 10 points) and count ratings differently, so they are never put on one scale. Google Play shows worldwide numbers.",
        sources: "App Store lookups, Google Play details pages and China store pages collected by this project.",
      }}>
      {() => (q.data === undefined ? <div className="h-40 animate-pulse rounded-xl bg-sunken" /> : !rows.length ? <NotEnough>No ratings.</NotEnough>
        : days.length < 2 ? (
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">{top.map((x) => (
            <li key={x.k} className="rounded-xl bg-sunken px-3 py-2"><p className="text-lg font-bold tabular-nums">★ {x.last.rating ?? "—"}<span className="text-xs font-normal text-muted">{x.last.rating_scale_max ? ` / ${x.last.rating_scale_max}` : ""}</span></p>
              <p className="truncate text-xs text-muted">{lbl(x.k)} · {num(x.last.rating_count)} ratings</p></li>))}</ul>
        ) : (
          <div className="space-y-3">
            <p className="text-xs font-semibold text-muted">Number of ratings</p>
            <Lines data={mk("rating_count")} series={series} height={200} />
            <p className="text-xs font-semibold text-muted">Rating</p>
            <Lines data={mk("rating")} series={series} height={180} domain={["auto", "auto"]} />
          </div>
        ))}
    </ChartCard>
  );
}
