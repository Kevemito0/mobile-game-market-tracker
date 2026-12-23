import { useMemo } from "react";
import type { Chart } from "../lib/data";
import { CHART_TYPE_HELP, chartTypeName, countryName, flag, storeName } from "../lib/format";
import { Chips } from "./ui";

/** Store → country → list, as chips. Only lists the collector actually runs are offered. */
export function ChartPicker({ charts, value, onChange, rankingOnly = false, hideStore = false }: {
  charts: Chart[]; value: string; onChange: (chartId: string) => void; rankingOnly?: boolean; hideStore?: boolean;
}) {
  const active = useMemo(() => charts.filter((c) => c.active && (!rankingOnly || c.is_ranking)), [charts, rankingOnly]);
  const cur = active.find((c) => c.chart_id === value) ?? active[0];
  const stores = [...new Set(active.map((c) => c.store_id))];
  const countries = [...new Set(active.filter((c) => c.store_id === cur?.store_id).map((c) => c.country))];
  const types = active.filter((c) => c.store_id === cur?.store_id && c.country === cur?.country);

  const pick = (store: string, country?: string, type?: string) => {
    const pool = active.filter((c) => c.store_id === store);
    const byCountry = pool.filter((c) => c.country === (country ?? cur?.country));
    const list = byCountry.length ? byCountry : pool;
    const next = list.find((c) => c.chart_type === (type ?? cur?.chart_type)) ?? list[0];
    if (next) onChange(next.chart_id);
  };

  if (!cur) return null;
  return (
    <div className="space-y-3">
      {!hideStore && <Chips label="Store" value={cur.store_id} onChange={(s) => pick(s)}
        options={stores.map((s) => ({ value: s, label: storeName(s) }))} />}
      {countries.length > 1 && (
        <Chips label="Country" value={cur.country} onChange={(c) => pick(cur.store_id, c)}
          options={countries.map((c) => ({ value: c, label: <><span aria-hidden="true">{flag(c)}</span> {countryName(c)}</> }))} />
      )}
      <Chips label="List" value={cur.chart_type} onChange={(t) => pick(cur.store_id, cur.country, t)}
        options={types.map((c) => ({ value: c.chart_type, label: chartTypeName(c.chart_type) }))} />
      {CHART_TYPE_HELP[cur.chart_type] && <p className="text-sm text-muted">{CHART_TYPE_HELP[cur.chart_type]}</p>}
    </div>
  );
}
