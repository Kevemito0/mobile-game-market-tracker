// Reusable external-dataset import (migration 0008, import_external_dataset).
// JSON files are passed through unchanged; CSV files are converted to the same shape.
// Nothing is filled in or guessed here: empty cells stay absent, and the database decides
// what is accepted and reports every rejected record with its reason.
import { splitCsvLine } from "./trendsCsv";

export interface Dataset {
  schema_version: 1; retrieved_on: string; purpose?: string;
  sources: { id: string; provider: string; url: string; published_on?: string; scope: string }[];
  game_metrics: Record<string, unknown>[];
  market_metrics: Record<string, unknown>[];
  release_discovery: Record<string, unknown>[];
  benchmarks: Record<string, unknown>[];
}

export const CSV_COLUMNS = [
  "section", "source_url", "provider", "published_on", "scope", "title", "subject", "metric", "value", "unit", "rank",
  "period_start", "period_end", "period", "percentile", "status", "region", "release_date", "announced_release_date",
  "observed_available_by", "platforms", "genre", "subgenre", "publisher", "summary_en",
] as const;

const SECTIONS: Record<string, keyof Dataset> = {
  game: "game_metrics", market: "market_metrics", release: "release_discovery", benchmark: "benchmarks",
};

export function parseDatasetJson(text: string): Dataset {
  let d: Partial<Dataset>;
  try { d = JSON.parse(text); } catch { throw new Error("This is not valid JSON."); }
  if (!d || typeof d !== "object" || d.schema_version !== 1) throw new Error("Expected a dataset with \"schema_version\": 1.");
  if (!Array.isArray(d.sources) || !d.sources.length) throw new Error("The file lists no sources.");
  return {
    schema_version: 1, retrieved_on: d.retrieved_on ?? "", purpose: d.purpose, sources: d.sources,
    game_metrics: d.game_metrics ?? [], market_metrics: d.market_metrics ?? [],
    release_discovery: d.release_discovery ?? [], benchmarks: d.benchmarks ?? [],
  };
}

const NUMERIC = new Set(["value", "rank", "percentile"]);

/** One row per record; sources are taken from source_url/provider/published_on/scope columns. */
export function parseDatasetCsv(text: string, retrievedOn: string): Dataset {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) throw new Error("The CSV has no data rows.");
  const head = splitCsvLine(lines[0]).map((h) => h.trim().toLowerCase());
  const unknown = head.filter((h) => !(CSV_COLUMNS as readonly string[]).includes(h));
  if (unknown.length) throw new Error(`Unknown column(s): ${unknown.join(", ")}. Allowed: ${CSV_COLUMNS.join(", ")}.`);
  for (const need of ["section", "source_url", "provider", "scope"]) {
    if (!head.includes(need)) throw new Error(`Missing column "${need}".`);
  }
  const d: Dataset = { schema_version: 1, retrieved_on: retrievedOn, sources: [], game_metrics: [], market_metrics: [], release_discovery: [], benchmarks: [] };
  const srcIds = new Map<string, string>();
  lines.slice(1).forEach((line, i) => {
    const cells = splitCsvLine(line);
    const row: Record<string, string> = {};
    head.forEach((h, j) => { const v = (cells[j] ?? "").trim(); if (v) row[h] = v; });
    const section = SECTIONS[row.section?.toLowerCase() ?? ""];
    if (!section) throw new Error(`Row ${i + 2}: section must be game, market, release or benchmark.`);
    const key = `${row.source_url}|${row.published_on ?? ""}`;
    let sid = srcIds.get(key);
    if (!sid) {
      sid = `s${srcIds.size + 1}`;
      srcIds.set(key, sid);
      d.sources.push({ id: sid, provider: row.provider, url: row.source_url, scope: row.scope,
        ...(row.published_on ? { published_on: row.published_on } : {}) });
    }
    const rec: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(row)) {
      if (["section", "source_url", "provider", "published_on", "scope"].includes(k)) continue;
      if (NUMERIC.has(k)) {
        const n = Number(v.replace(/,/g, ""));
        if (!Number.isFinite(n)) throw new Error(`Row ${i + 2}: "${k}" is not a number (${v}).`);
        rec[k] = n;
      } else if (k === "platforms") rec[k] = v.split(/[;|]/).map((x) => x.trim()).filter(Boolean);
      else rec[k] = v;
    }
    if (section === "release_discovery") rec.source_ids = [sid];
    else rec.source_id = sid;
    (d[section] as Record<string, unknown>[]).push(rec);
  });
  return d;
}

export function datasetCounts(d: Dataset): Record<string, number> {
  return { sources: d.sources.length, game_metrics: d.game_metrics.length, market_metrics: d.market_metrics.length,
    benchmarks: d.benchmarks.length, releases: d.release_discovery.length };
}
