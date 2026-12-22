import { useMemo } from "react";
import type { Chart } from "../lib/data";
import { chartTypeName, countryName, flag, storeName } from "../lib/format";
import { Select } from "./ui";

/** Store → country → chart type. Only charts the collector actually runs are offered. */
export function ChartPicker({ charts, value, onChange }: { charts: Chart[]; value: string; onChange: (chartId: string) => void }) {
  const active = useMemo(() => charts.filter((c) => c.active), [charts]);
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
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
      <Select label="Store" value={cur.store_id} onChange={(s) => pick(s)}>
        {stores.map((s) => <option key={s} value={s}>{storeName(s)}</option>)}
      </Select>
      <Select label="Country" value={cur.country} onChange={(c) => pick(cur.store_id, c)}>
        {countries.map((c) => <option key={c} value={c}>{flag(c)} {countryName(c)}</option>)}
      </Select>
      <Select label="Chart" value={cur.chart_type} onChange={(t) => pick(cur.store_id, cur.country, t)}>
        {types.map((c) => <option key={c.chart_type} value={c.chart_type}>{chartTypeName(c.chart_type)}{c.is_ranking ? "" : " (release list)"}</option>)}
      </Select>
    </div>
  );
}
