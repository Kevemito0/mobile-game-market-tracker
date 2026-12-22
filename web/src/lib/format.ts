// Labels and formatting. Nothing here invents data: unknown values render as "—".

export const DASH = "—";

export const STORE_NAMES: Record<string, string> = {
  apple_app_store: "App Store",
  google_play: "Google Play",
  taptap_cn: "TapTap (China)",
  xiaomi_cn: "Xiaomi Store (China)",
  "9game_cn": "9Game (China)",
};

/** China Android stores are single platforms, never national Android markets. */
export const CHINA_STORES = new Set(["taptap_cn", "xiaomi_cn", "9game_cn"]);

export const COUNTRY_NAMES: Record<string, string> = {
  us: "United States", cn: "China", gb: "United Kingdom", de: "Germany", fr: "France", es: "Spain", it: "Italy",
};

export const CHART_TYPE_NAMES: Record<string, string> = {
  top_free: "Top Free",
  top_paid: "Top Paid",
  top_grossing: "Top Grossing",
  new_free: "New Free",
  new_paid: "New Paid",
  new_releases: "New Releases",
  hot: "Hot",
  reserve: "Pre-register",
  sell: "Paid",
  game_top_list: "Game Top List",
  daily: "Daily",
  weekly: "Weekly",
  monthly: "Monthly",
};

export const storeName = (s: string) => STORE_NAMES[s] ?? s;
export const countryName = (c: string) => COUNTRY_NAMES[c?.trim()] ?? c?.toUpperCase();
export const chartTypeName = (t: string) => CHART_TYPE_NAMES[t] ?? t.replace(/_/g, " ");

export function flag(c: string): string {
  const cc = c?.trim().toUpperCase();
  if (!cc || cc.length !== 2) return "";
  return String.fromCodePoint(...[...cc].map((ch) => 0x1f1e6 + ch.charCodeAt(0) - 65));
}

export interface ChartLike { store_id: string; country: string; chart_type: string; chart_label?: string | null }

export function chartTitle(c: ChartLike): string {
  return `${storeName(c.store_id)} · ${countryName(c.country)} · ${chartTypeName(c.chart_type)}`;
}

export function num(n: number | null | undefined): string {
  return n === null || n === undefined ? DASH : new Intl.NumberFormat("en").format(n);
}

export function compact(n: number | null | undefined): string {
  return n === null || n === undefined ? DASH
    : new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(n);
}

export function bytes(n: number | null | undefined): string {
  if (n === null || n === undefined) return DASH;
  const u = ["B", "KB", "MB", "GB"];
  let i = 0, v = n;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(v >= 100 || i === 0 ? 0 : 1)} ${u[i]}`;
}

/** A rating always carries its own scale: stores use 5- and 10-point scales. */
export function rating(value: number | null | undefined, scale: number | null | undefined): string {
  if (value === null || value === undefined) return DASH;
  const v = Number(value);
  return scale ? `${v.toFixed(1)} / ${Number(scale)}` : v.toFixed(1);
}

export function date(d: string | null | undefined): string {
  if (!d) return DASH;
  const dt = new Date(d.length === 10 ? `${d}T00:00:00Z` : d);
  return dt.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

export function dateTime(d: string | null | undefined): string {
  if (!d) return DASH;
  return new Date(d).toLocaleString("en-GB", {
    day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC", timeZoneName: "short",
  });
}

export function ago(d: string | null | undefined, now = Date.now()): string {
  if (!d) return DASH;
  const h = (now - new Date(d).getTime()) / 3_600_000;
  if (h < 1) return `${Math.max(1, Math.round(h * 60))} min ago`;
  if (h < 48) return `${Math.round(h)} h ago`;
  return `${Math.round(h / 24)} days ago`;
}

/** Positions gained: positive = moved up. null = no comparable day (never 0). */
export function rankChange(change: number | null | undefined): { text: string; tone: "up" | "down" | "flat" | "none" } {
  if (change === null || change === undefined) return { text: DASH, tone: "none" };
  if (change > 0) return { text: `▲ ${change}`, tone: "up" };
  if (change < 0) return { text: `▼ ${-change}`, tone: "down" };
  return { text: "=", tone: "flat" };
}

export function pct(v: number | null | undefined, digits = 0): string {
  return v === null || v === undefined ? DASH : `${(Number(v) * 100).toFixed(digits)}%`;
}
