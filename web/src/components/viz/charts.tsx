import type { ReactNode } from "react";
import {
  Bar, BarChart, CartesianGrid, Cell, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, Treemap, XAxis, YAxis,
} from "recharts";
import { AXIS, GRID, seqColor, seqText } from "./palette";

export const tooltipStyle = {
  contentStyle: { background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 12, fontSize: 13, color: "var(--fg)" },
  labelStyle: { color: "var(--fg)", fontWeight: 600 },
  itemStyle: { color: "var(--fg)" },
  cursor: { fill: "var(--sunken)", opacity: 0.6 },
};

const num = (v: unknown) => (typeof v === "number" ? v.toLocaleString("en-US", { maximumFractionDigits: 1 }) : String(v ?? ""));

/** Horizontal bars, largest first; tap a bar to drill down. */
/** Recharts passes every field of a data row to the drawn shape as a React prop, so a field named
 *  `ref` or `key` breaks rendering. Rows are copied without those names before charting. */
const RESERVED = new Set(["ref", "key", "children", "dangerouslySetInnerHTML"]);
export function safeRows<T extends object>(rows: T[]): T[] {
  return rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !RESERVED.has(k))) as T);
}

export function HBars({ data, color, onPick, unit = "", height, fmt }: {
  data: { name: string; value: number; label?: string }[]; color: (name: string) => string; onPick?: (name: string) => void; unit?: string; height?: number;
  fmt?: (v: number) => string;
}) {
  const f = (v: unknown) => (fmt ? fmt(Number(v)) : `${num(v)}${unit}`);
  const h = height ?? Math.max(160, data.length * 30 + 30);
  return (
    <div style={{ height: h }} className="w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={safeRows(data)} layout="vertical" margin={{ top: 4, right: 52, bottom: 4, left: 4 }} barCategoryGap={6}>
          <CartesianGrid horizontal={false} {...GRID} />
          <XAxis type="number" tick={AXIS} tickLine={false} axisLine={false} allowDecimals={false} tickFormatter={(v: number) => f(v)} tickCount={4} />
          <YAxis type="category" dataKey="name" width={104} tick={{ ...AXIS, fill: "var(--fg)" }} tickLine={false} axisLine={false}
            tickFormatter={(v: string) => (v.length > 15 ? `${v.slice(0, 14)}…` : v)} />
          <Tooltip {...tooltipStyle} formatter={(v) => [f(v), ""]} separator="" />
          <Bar dataKey="value" radius={[0, 4, 4, 0]} isAnimationActive={false} onClick={(d) => onPick?.(String((d as { name?: string }).name ?? ""))}
            cursor={onPick ? "pointer" : undefined} label={{ position: "right", fill: "var(--muted)", fontSize: 12, formatter: (v: unknown) => f(v) }}>
            {data.map((d) => <Cell key={d.name} fill={color(d.name)} />)}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Donut with a centre total. */
export function Donut({ data, color, onPick, center }: {
  data: { name: string; value: number }[]; color: (name: string) => string; onPick?: (name: string) => void; center?: ReactNode;
}) {
  return (
    <div className="relative mx-auto h-56 w-full max-w-xs">
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <Pie data={safeRows(data)} dataKey="value" nameKey="name" innerRadius="58%" outerRadius="92%" paddingAngle={1.5} stroke="var(--panel)" strokeWidth={2}
            onClick={(d) => onPick?.(String((d as { name?: string }).name ?? ""))} cursor={onPick ? "pointer" : undefined} isAnimationActive={false}>
            {data.map((d) => <Cell key={d.name} fill={color(d.name)} />)}
          </Pie>
          <Tooltip {...tooltipStyle} formatter={(v, n) => [num(v), String(n)]} />
        </PieChart>
      </ResponsiveContainer>
      {center && <div className="pointer-events-none absolute inset-0 grid place-items-center text-center">{center}</div>}
    </div>
  );
}

/** Lines over time (one per series). `reversed` puts rank #1 at the top. */
export function Lines({ data, series, xKey = "date", reversed, yLabel, height = 240, domain }: {
  data: Record<string, unknown>[]; series: { key: string; name: string; color: string }[]; xKey?: string; reversed?: boolean;
  yLabel?: (v: number) => string; height?: number; domain?: [number | "auto", number | "auto"];
}) {
  return (
    <div style={{ height }} className="w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={safeRows(data)} margin={{ top: 8, right: 12, bottom: 4, left: 0 }}>
          <CartesianGrid vertical={false} {...GRID} />
          <XAxis dataKey={xKey} tick={AXIS} tickLine={false} axisLine={{ stroke: "var(--line)" }} minTickGap={24}
            tickFormatter={(v: string) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v.slice(5) : v)} />
          <YAxis reversed={reversed} tick={AXIS} tickLine={false} axisLine={false} width={44} allowDecimals={false}
            domain={domain ?? (reversed ? [1, "auto"] : [0, "auto"])} tickFormatter={(v: number) => (yLabel ? yLabel(v) : num(v))} />
          <Tooltip {...tooltipStyle} formatter={(v, n) => [yLabel ? yLabel(Number(v)) : num(v), String(n)]} />
          {series.map((s) => (
            <Line key={s.key} type="monotone" dataKey={s.key} name={s.name} stroke={s.color} strokeWidth={2} dot={{ r: 3, strokeWidth: 0, fill: s.color }}
              activeDot={{ r: 5, stroke: "var(--panel)", strokeWidth: 2 }} connectNulls={false} isAnimationActive={false} />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Vertical bars: grouped (several series side by side) or stacked. */
export function Bars({ data, series, xKey = "name", stacked, height = 260, onPick, yLabel, percent }: {
  data: Record<string, unknown>[]; series: { key: string; name: string; color: string }[]; xKey?: string; stacked?: boolean;
  height?: number; onPick?: (x: string) => void; yLabel?: (v: number) => string; percent?: boolean;
}) {
  return (
    <div style={{ height }} className="w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={safeRows(data)} margin={{ top: 8, right: 8, bottom: 4, left: 0 }} stackOffset={percent ? "expand" : undefined} barGap={2}
          onClick={(s) => { const l = (s as { activeLabel?: unknown } | null)?.activeLabel; if (onPick && l !== undefined) onPick(String(l)); }}>
          <CartesianGrid vertical={false} {...GRID} />
          <XAxis dataKey={xKey} tick={AXIS} tickLine={false} axisLine={{ stroke: "var(--line)" }} interval="preserveStartEnd" minTickGap={8}
            tickFormatter={(v: string) => (typeof v === "string" && v.length > 10 ? `${v.slice(0, 9)}…` : v)} />
          <YAxis tick={AXIS} tickLine={false} axisLine={false} width={44} allowDecimals={!!percent}
            tickFormatter={(v: number) => (percent ? `${Math.round(v * 100)}%` : yLabel ? yLabel(v) : num(v))} />
          <Tooltip {...tooltipStyle} formatter={(v, n) => [yLabel ? yLabel(Number(v)) : num(v), String(n)]} />
          {series.map((s, i) => (
            <Bar key={s.key} dataKey={s.key} name={s.name} fill={s.color} stackId={stacked || percent ? "a" : undefined} isAnimationActive={false}
              radius={stacked || percent ? (i === series.length - 1 ? [4, 4, 0, 0] : 0) : [4, 4, 0, 0]} cursor={onPick ? "pointer" : undefined}
              stroke="var(--panel)" strokeWidth={stacked || percent ? 1 : 0} />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Genres sized by games; each genre split into its subgenres. */
export function GenreTreemap({ data, color, onPick, height = 320 }: {
  data: { name: string; children: { name: string; size: number }[] }[]; color: (genre: string) => string; onPick?: (genre: string, sub?: string) => void; height?: number;
}) {
  return (
    <div style={{ height }} className="w-full">
      <ResponsiveContainer width="100%" height="100%">
        <Treemap data={data} dataKey="size" nameKey="name" stroke="var(--panel)" isAnimationActive={false}
          content={<TreeCell color={color} onPick={onPick} />} />
      </ResponsiveContainer>
    </div>
  );
}

interface TreeProps { x?: number; y?: number; width?: number; height?: number; name?: string; depth?: number; root?: { name?: string }; parent?: { name?: string };
  color: (g: string) => string; onPick?: (g: string, s?: string) => void }

function TreeCell({ x = 0, y = 0, width = 0, height = 0, name = "", depth = 0, parent, color, onPick }: TreeProps) {
  if (depth === 0) return null;
  const genre = depth === 1 ? name : parent?.name ?? "";
  const fill = color(genre);
  return (
    <g onClick={() => onPick?.(genre, depth === 2 ? name : undefined)} style={{ cursor: onPick ? "pointer" : undefined }}>
      <rect x={x} y={y} width={width} height={height} fill={fill} fillOpacity={depth === 1 ? 0.25 : 0.85} stroke="var(--panel)" strokeWidth={depth === 1 ? 3 : 1}>
        <title>{depth === 1 ? genre : `${genre} › ${name}`}</title>
      </rect>
      {depth === 2 && width > 54 && height > 22 && (
        <text x={x + 5} y={y + 15} fill="#fff" fontSize={11} fontWeight={600} style={{ pointerEvents: "none" }}>{name.length * 6.2 > width - 8 ? `${name.slice(0, Math.max(3, Math.floor((width - 14) / 6.2)))}…` : name}</text>
      )}
      {depth === 1 && width > 60 && <text x={x + 5} y={y + height - 6} fill="var(--fg)" fontSize={12} fontWeight={700} style={{ pointerEvents: "none" }}>{name}</text>}
    </g>
  );
}

/** Rows × columns of cells on one sequential ramp; tap a cell to drill down. */
export function Heatmap({ rows, cols, value, label, onPick, fmt = (v) => String(v), paint }: {
  rows: string[]; cols: string[]; value: (r: string, c: string) => number | null; label: (c: string) => string;
  onPick?: (r: string, c: string) => void; fmt?: (v: number) => string;
  /** other colours than the one-hue ramp, e.g. two hues around zero */
  paint?: (v: number) => { background: string; color: string };
}) {
  const all = rows.flatMap((r) => cols.map((c) => value(r, c) ?? 0));
  const max = Math.max(0, ...all);
  return (
    <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Scrollable table">
      <table className="w-full border-separate border-spacing-0.5 text-xs">
        <thead><tr><th className="sticky left-0 bg-panel" />{cols.map((c) => <th key={c} scope="col" className="px-1 py-1 font-semibold text-muted">{label(c)}</th>)}</tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r}>
              <th scope="row" className="sticky left-0 whitespace-nowrap bg-panel pr-2 text-left font-medium">{r}</th>
              {cols.map((c) => {
                const v = value(r, c);
                return (
                  <td key={c} className="p-0">
                    <button type="button" disabled={!onPick || v === null} onClick={() => onPick?.(r, c)}
                      title={`${r} · ${label(c)}: ${v === null ? "no data" : fmt(v)}`} aria-label={`${r} in ${label(c)}: ${v === null ? "no data" : fmt(v)}`}
                      className="block h-8 w-full min-w-10 rounded-md text-[11px] tabular-nums"
                      style={{ background: v === null ? "transparent" : paint ? paint(v).background : seqColor(v, max), color: v === null ? "var(--muted)" : paint ? paint(v).color : seqText(v, max),
                        border: v === null ? "1px dashed var(--line)" : undefined }}>
                      {v === null ? "·" : fmt(v)}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
