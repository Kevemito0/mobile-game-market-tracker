import { Link } from "react-router-dom";
import { externalGroups, extLabel, unitFmt, type ExtRow, type Filters } from "../../lib/analytics";
import { api } from "../../lib/data";
import { date, genreName } from "../../lib/format";
import { useQuery } from "../../lib/query";
import { ChartCard, InView, NotEnough } from "../../components/viz/ChartCard";
import { HBars } from "../../components/viz/charts";
import { slot } from "../../components/viz/palette";
import { Empty, Loading, ErrorBox } from "../../components/ui";
import { Kpi } from "../Analytics";
import type { TabProps } from "./shared";

/** Plain titles per kind of figure; every chart still shows the exact measure name from the report. */
const TYPE_TITLE: Record<string, string> = {
  downloads: "Estimated downloads",
  revenue: "Estimated revenue / spending",
  market_growth: "Growth or decline",
  market_share: "Spending distribution",
  industry_benchmark: "Benchmarks (retention)",
};
const ORDER = ["downloads", "revenue", "market_growth", "market_share", "industry_benchmark"];

export default function ExternalTab({ f }: TabProps) {
  const q = useQuery("ext:metrics", () => api.externalMetrics(), { ttlMs: 10 * 60_000 });
  if (q.error && !q.data) return <ErrorBox error={q.error} retry={q.reload} />;
  if (!q.data) return <Loading rows={4} />;
  const rows = (q.data as unknown as ExtRow[]).filter((r) => r.value !== null || r.metric_type === "industry_benchmark")
    .filter((r) => !f.genre || !r.genre_label || r.genre_label.toLowerCase().includes(f.genre.toLowerCase()) || genreName(f.genre).toLowerCase().includes(r.genre_label.toLowerCase()));
  const groups = externalGroups(rows).sort((a, b) => ORDER.indexOf(a.rows[0].metric_type) - ORDER.indexOf(b.rows[0].metric_type));
  if (!groups.length) return <Empty icon="📊" title="No outside estimates imported yet">Import a public report on the <Link className="text-accent" to="/reports/import">External Reports</Link> page.</Empty>;
  return (
    <div className="space-y-4">
      <p className="rounded-xl border border-warn/40 bg-warn/10 px-3 py-2 text-sm">
        Everything on this tab is an <b>estimate published by someone else</b> (Sensor Tower, AppMagic, GameAnalytics and others, via public articles).
        It is never mixed with our own ranking data, and each chart keeps one measure, one period and one source.
      </p>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 [&>*]:min-w-0">
        {groups.map((g) => <InView key={g.key}><Group rows={g.rows} /></InView>)}
      </div>
      <p className="text-xs text-muted">See every source, its terms and methodology on <Link className="text-accent" to="/reports">External Reports</Link>. Figures for named games are matched to our games only after a person confirms them (<Link className="text-accent" to="/reports/matches">review matches</Link>).</p>
    </div>
  );
}

function Group({ rows }: { rows: ExtRow[] }) {
  const r0 = rows[0];
  const fmt = unitFmt(r0.unit);
  const provider = r0.original_provider ?? r0.source_name;
  const period = `${date(r0.period_start)} – ${date(r0.period_end)}`;
  const data = rows.filter((r) => r.value !== null).map((r) => ({ name: extLabel(r), value: r.value as number })).sort((a, b) => b.value - a.value);
  const signed = r0.unit === "percent" && r0.metric_type === "market_growth";
  const top = data[0];
  const missing = rows.filter((r) => r.value === null);
  const takeText = !data.length ? "The report gives no value for this measure." :
    signed && data.length === 1 ? <>{top.name}: <b>{top.value > 0 ? "+" : ""}{fmt(top.value)}</b> ({r0.metric_name.toLowerCase()}).</> :
    signed ? <>{data.filter((d) => d.value > 0).length} rising, {data.filter((d) => d.value < 0).length} falling. Largest change: {top.name} {top.value > 0 ? "+" : ""}{fmt(top.value)}; lowest: {data[data.length - 1].name} {fmt(data[data.length - 1].value)}.</> :
    data.length === 1 ? <>{top.name}: <b>{fmt(top.value)}</b> ({period}).</> :
    <>{top.name} is highest at <b>{fmt(top.value)}</b>; {data.length} entries in total ({period}).</>;
  return (
    <ChartCard title={TYPE_TITLE[r0.metric_type] ?? r0.metric_type} subtitle={<>{r0.metric_name} · {period} · {provider}</>}
      takeaway={{ kind: data.length ? "estimate" : "insufficient", text: <>{takeText}{missing.length ? ` ${missing.map((m) => m.metric_name).join(", ")}: not published.` : ""}</> }}
      table={{ columns: [{ key: "name", label: "Subject" }, { key: "value", label: r0.unit, num: true }, { key: "data_class", label: "Type" }, { key: "source", label: "Source" }],
        rows: rows.map((r) => ({ name: extLabel(r), value: r.value, data_class: r.data_class, source: r.source_url, period: `${r.period_start}..${r.period_end}`, scope: r.market_scope })) }}
      csvName={`${r0.metric_name}-${r0.period_start}`}
      explain={{
        shows: `${r0.metric_name}, as published by ${provider}, for ${period}.`,
        how: r0.methodology || "As published in the report; not recalculated.",
        why: r0.metric_type === "industry_benchmark" ? "Benchmarks tell you what “normal” looks like, so you can judge your own game's numbers." : "Gives a rough sense of scale behind the rankings: which games and genres earn or attract the most.",
        interpret: signed ? "Bars right of zero grew, left of zero shrank, compared with the period named in the measure." : "Longer bar = larger estimate. Read as an order of magnitude, not an exact figure.",
        limits: <>{r0.limitations || "Third-party estimate."} Scope: {r0.market_scope}. Top Grossing positions in our own charts are not revenue and are not used here.</>,
        sources: <>{[...new Set(rows.map((r) => r.source_url))].map((u) => <a key={u} href={u} target="_blank" rel="noreferrer" className="mr-2 break-all text-accent">{r0.report_title || u}</a>)} (published {date(r0.publication_date)}, via {r0.source_name})</>,
      }}>
      {() => (!data.length ? <NotEnough>No value published.</NotEnough> : data.length === 1 && !signed ? (
        <Kpi kind="estimate" label={data[0].name} value={fmt(data[0].value)} hint={period} />
      ) : <SignedBars data={data} fmt={fmt} signed={signed} />)}
    </ChartCard>
  );
}

function SignedBars({ data, fmt, signed }: { data: { name: string; value: number }[]; fmt: (v: number) => string; signed: boolean }) {
  if (!signed) return <HBars data={data} color={() => slot(0)} fmt={fmt} height={Math.max(140, data.length * 30 + 30)} />;
  // diverging: growth on the blue pole, decline on the red pole, zero line in the middle
  const max = Math.max(...data.map((d) => Math.abs(d.value)), 1);
  return (
    <ul className="space-y-1.5 text-sm">
      {data.map((d) => (
        <li key={d.name} className="grid grid-cols-[minmax(0,7rem)_1fr] items-center gap-2">
          <span className="truncate text-right text-xs">{d.name}</span>
          <span className="relative h-5">
            <span className="absolute inset-y-0 left-1/2 w-px bg-line" />
            <span className="absolute inset-y-0.5 rounded" style={{ background: d.value >= 0 ? "var(--s1)" : "var(--s8)", width: `${(Math.abs(d.value) / max) * 50}%`, left: d.value >= 0 ? "50%" : undefined, right: d.value < 0 ? "50%" : undefined }} />
            <span className="absolute top-0 text-[11px] tabular-nums" style={d.value >= 0 ? { right: 2 } : { left: 2 }}>{d.value > 0 ? "+" : ""}{fmt(d.value)}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

export type { Filters };
