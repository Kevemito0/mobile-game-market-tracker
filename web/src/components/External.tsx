import type { ReactNode } from "react";
import { Badge, Help } from "./ui";
import { date, num } from "../lib/format";

export const CLASS_INFO: Record<string, { label: string; tone: "ok" | "warn" | "info"; help: string }> = {
  actual: { label: "Actual", tone: "ok", help: "Measured or counted by the source (for example benchmarks from games that use its SDK)." },
  estimated: { label: "Estimate", tone: "warn", help: "The source's modelled guess, not a measured number. Real figures can differ a lot." },
  derived: { label: "Derived", tone: "info", help: "Calculated from other data, such as a relative index or a share. Not an absolute amount." },
};

export function ClassBadge({ value }: { value: string }) {
  const c = CLASS_INFO[value] ?? { label: value, tone: "info" as const, help: "" };
  return <Badge tone={c.tone}>{c.label}</Badge>;
}

export const METRIC_TYPES: Record<string, { label: string; help: string }> = {
  downloads: { label: "Downloads", help: "How many times games were downloaded, usually an estimate." },
  revenue: { label: "Revenue", help: "Money players spent, usually an estimate. Not shown anywhere as our own data." },
  market_size: { label: "Market size", help: "Total spending or players in a market." },
  genre_growth: { label: "Genre growth", help: "How fast a kind of game is growing (downloads, revenue or players)." },
  industry_benchmark: { label: "Benchmarks", help: "Typical results such as how many players return after 1 or 7 days." },
  search_interest: { label: "Search interest", help: "How much people search for a term on Google, as a 0–100 index." },
  video_interest: { label: "Video interest", help: "Interest signals from video platforms." },
  other: { label: "Other", help: "" },
};

export const UNITS: Record<string, string> = {
  count: "", percent: "%", percentage_points: " pp", index_0_100: " / 100", ratio: "×", seconds: " s", minutes: " min", days: " days",
};

function fmt(v: number | null, unit: string): string {
  if (v === null || v === undefined) return "—";
  if (/^[A-Z]{3}$/.test(unit)) {
    return new Intl.NumberFormat("en", { style: "currency", currency: unit, notation: Math.abs(v) >= 1e6 ? "compact" : "standard", maximumFractionDigits: 1 }).format(v);
  }
  const n = Math.abs(v) >= 1e6 ? new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(v) : num(v);
  return `${n}${UNITS[unit] ?? ` ${unit}`}`;
}

/** The value exactly as the source gave it: ranges stay ranges, "<1" stays "<1", approximations say so. */
export function metricValue(m: { value: number | null; value_qualifier: string; value_low?: number | null; value_high?: number | null; unit: string }): string {
  switch (m.value_qualifier) {
    case "range": return `${fmt(m.value_low ?? null, m.unit)} – ${fmt(m.value_high ?? null, m.unit)}`;
    case "less_than": return `< ${fmt(m.value, m.unit)}`;
    case "greater_than": return `> ${fmt(m.value, m.unit)}`;
    case "approx": return `≈ ${fmt(m.value, m.unit)}`;
    case "rounded": return `~${fmt(m.value, m.unit)}`;
    default: return fmt(m.value, m.unit);
  }
}

export function period(a: string, b: string): string {
  return a === b ? date(a) : `${date(a)} – ${date(b)}`;
}

export function Sparkline({ values, label }: { values: number[]; label: string }) {
  if (values.length < 2) return null;
  const w = 120, h = 32, max = Math.max(...values, 1);
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * w},${h - (v / max) * (h - 2) - 1}`).join(" ");
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-8 w-28 shrink-0 text-accent" role="img" aria-label={label}>
      <polyline points={pts} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
    </svg>
  );
}

export function SeparateNote({ children }: { children?: ReactNode }) {
  return (
    <div className="rounded-2xl border border-warn/40 bg-warn/10 px-4 py-3 text-sm">
      <b>Outside figures, not our data.</b> These numbers come from other companies' public reports or from exports you
      made yourself. They are kept apart from the rankings we collect and are never mixed into them.{" "}
      <Help>Ranking pages show positions we read from the stores ourselves. This section shows what other sources say — often estimates made with their own methods. Two sources can disagree; each figure links to where it came from.</Help>
      {children}
    </div>
  );
}
