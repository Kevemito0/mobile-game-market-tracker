// Parser for a Google Trends "Interest over time" CSV that the user downloaded by hand
// (Download button on trends.google.com). Nothing is fetched automatically.
//
// Values are kept exactly as exported: "<1" becomes value 1 with qualifier "less_than",
// never 0. Empty cells are skipped, never filled.

import type { MetricInput } from "./data";

export interface TrendsSeries { keyword: string; region: string | null; country: string | null; points: number }
export interface TrendsParse {
  granularity: "day" | "week" | "month";
  category: string | null;
  series: TrendsSeries[];
  metrics: MetricInput[];
  firstDate: string; lastDate: string;
  skipped: number;
}

const REGIONS: Record<string, string> = {
  worldwide: "ww", "united states": "us", china: "cn", "united kingdom": "gb", germany: "de", france: "fr",
  spain: "es", italy: "it",
};

/** Minimal CSV line splitter with quotes. */
export function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "", q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") { out.push(cur); cur = ""; }
    else cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
function addDays(d: string, n: number): string { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return iso(x); }
function monthEnd(d: string): string { const x = new Date(`${d}T00:00:00Z`); return iso(new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 0))); }

function parseDate(raw: string): string | null {
  const m = raw.match(/^(\d{4})-(\d{2})(?:-(\d{2}))?/);
  if (!m) return null;
  return `${m[1]}-${m[2]}-${m[3] ?? "01"}`;
}

export function parseTrendsCsv(text: string): TrendsParse {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  let category: string | null = null;
  let h = -1;
  for (let i = 0; i < lines.length; i++) {
    const cells = splitCsvLine(lines[i]);
    if (/^category:/i.test(cells[0] ?? "")) category = cells[0].replace(/^category:\s*/i, "");
    if (/^(week|day|month|time|date)$/i.test(cells[0] ?? "") && cells.length >= 2) { h = i; break; }
  }
  if (h < 0) throw new Error("This doesn't look like a Google Trends “Interest over time” CSV (no Week / Day / Month column found).");

  const header = splitCsvLine(lines[h]);
  const series: TrendsSeries[] = header.slice(1).map((col) => {
    const m = col.match(/^(.*?):\s*\((.*)\)\s*$/);
    const keyword = (m ? m[1] : col).trim();
    const region = m ? m[2].trim() : null;
    return { keyword, region, country: region ? REGIONS[region.toLowerCase()] ?? null : null, points: 0 };
  });
  if (series.some((s) => !s.keyword)) throw new Error("A column has no search term in its header.");

  const rows: { date: string; cells: string[] }[] = [];
  for (const line of lines.slice(h + 1)) {
    if (!line.trim()) continue;
    const cells = splitCsvLine(line);
    const date = parseDate(cells[0]);
    if (!date) throw new Error(`Unreadable date “${cells[0]}”.`);
    rows.push({ date, cells: cells.slice(1) });
  }
  if (!rows.length) throw new Error("The file has a header but no data rows.");

  let granularity: TrendsParse["granularity"];
  const label = header[0].toLowerCase();
  if (label === "week") granularity = "week";
  else if (label === "day") granularity = "day";
  else if (label === "month") granularity = "month";
  else {
    // "Time"/"Date": infer from the spacing of the first two rows
    const gap = rows.length > 1 ? (Date.parse(rows[1].date) - Date.parse(rows[0].date)) / 86_400_000 : 1;
    granularity = gap >= 28 ? "month" : gap >= 7 ? "week" : "day";
  }
  const end = (d: string) => (granularity === "week" ? addDays(d, 6) : granularity === "month" ? monthEnd(d) : d);

  const metrics: MetricInput[] = [];
  let skipped = 0;
  for (const r of rows) {
    series.forEach((s, i) => {
      const raw = (r.cells[i] ?? "").trim();
      if (raw === "") { skipped++; return; }
      let value: number, qualifier = "exact";
      if (raw === "<1") { value = 1; qualifier = "less_than"; }
      else if (/^\d+(\.\d+)?$/.test(raw)) value = Number(raw);
      else throw new Error(`Unexpected value “${raw}” for ${s.keyword} on ${r.date}.`);
      if (value > 100) throw new Error(`Value ${value} is above 100: Google Trends values are 0–100.`);
      s.points++;
      metrics.push({
        metric_type: "search_interest", metric_name: `Google search interest: ${s.keyword}`, unit: "index_0_100",
        value, value_qualifier: qualifier, data_class: "derived", period_start: r.date, period_end: end(r.date),
        market_scope: `Google Search, ${s.region ?? "region not stated in file"}${category ? `, category: ${category}` : ""}`,
        country: s.country, keyword: s.keyword,
      });
    });
  }
  return { granularity, category, series, metrics, firstDate: rows[0].date, lastDate: end(rows[rows.length - 1].date), skipped };
}

export const TRENDS_METHODOLOGY =
  "Google Trends interest over time, exported by hand as CSV from trends.google.com. Each value is the search interest " +
  "for the term relative to the highest point in the chosen region and period (100 = peak, 50 = half as popular). " +
  "Google computes it from a sample of searches. Data source: Google Trends (https://www.google.com/trends).";

export const TRENDS_LIMITATIONS =
  "Relative index, not a search volume: values are only comparable within the same export (same terms, region, period). " +
  "Based on a sample, so re-exports can differ slightly. “<1” means below 1, not zero. Search interest is not downloads or revenue.";
