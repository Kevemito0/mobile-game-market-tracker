import { lazy, Suspense, useEffect, useMemo, useState, type ReactNode } from "react";
import { NavLink, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { CHART_TYPE_NAMES, COUNTRY_NAMES, STORE_NAMES, genreName } from "../lib/format";
import { FILTER_KEYS, resolveFilters, type Filters } from "../lib/analytics";
import { useQuery } from "../lib/query";
import { api } from "../lib/data";
import { ErrorBoundary } from "../components/ErrorBoundary";
import { Loading, Page, Select } from "../components/ui";

// each tab is its own chunk: opening Analytics loads one tab's code and queries, never all of them
const TABS = {
  overview: { label: "Overview", page: lazy(() => import("./analytics/OverviewTab")) },
  genres: { label: "Genres", page: lazy(() => import("./analytics/GenresTab")) },
  releases: { label: "Releases", page: lazy(() => import("./analytics/ReleasesTab")) },
  countries: { label: "Countries", page: lazy(() => import("./analytics/CountriesTab")) },
  external: { label: "External estimates", page: lazy(() => import("./analytics/ExternalTab")) },
} as const;
type TabKey = keyof typeof TABS;

const STORE_KEY = "analytics-filters";
const PERIODS = [{ value: "7", label: "7 days" }, { value: "30", label: "30 days" }, { value: "90", label: "90 days" }, { value: "custom", label: "Custom" }];
export const RANKING_TYPES = ["top_free", "top_grossing", "top_paid", "hot", "new", "reserve"];
export const COUNTRIES = ["tr", "us", "gb", "de", "fr", "es", "it", "jp", "kr", "cn", "in", "br"];

/** Shared filters: kept in the address (so links and Back work) and in this tab's session storage
 *  (so they survive going to a game page and back). */
export function useFilters(): [Filters, (k: string, v: string) => void, () => void] {
  const [sp, setSp] = useSearchParams();
  useEffect(() => {
    if (FILTER_KEYS.some((k) => sp.has(k))) { sessionStorage.setItem(STORE_KEY, sp.toString()); return; }
    const saved = sessionStorage.getItem(STORE_KEY);
    if (saved) setSp(new URLSearchParams(saved), { replace: true });
  }, [sp, setSp]);
  const f = useMemo(() => resolveFilters(Object.fromEntries(FILTER_KEYS.map((k) => [k, sp.get(k)]))), [sp]);
  const set = (k: string, v: string) => {
    const n = new URLSearchParams(sp);
    if (v) n.set(k, v); else n.delete(k);
    if (k === "genre") n.delete("subgenre");
    if (k === "period" && v !== "custom") { n.delete("from"); n.delete("to"); }
    if (!n.has("period")) n.set("period", f.period);
    setSp(n, { replace: true });
  };
  const reset = () => { sessionStorage.removeItem(STORE_KEY); setSp(new URLSearchParams({ period: "30" }), { replace: true }); };
  return [f, set, reset];
}

export function Analytics() {
  const { tab = "overview" } = useParams();
  const key = (tab in TABS ? tab : "overview") as TabKey;
  const [f, set, reset] = useFilters();
  const [sp] = useSearchParams();
  const Tab = TABS[key].page;
  return (
    <Page title="Analytics" subtitle="Charts built from the rankings and store pages we collect, plus clearly labelled outside estimates.">
      <nav aria-label="Analytics sections" className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1 [scrollbar-width:none]">
        {(Object.keys(TABS) as TabKey[]).map((k) => (
          <NavLink key={k} to={{ pathname: `/analytics/${k}`, search: sp.toString() }} replace
            className={({ isActive }) => `shrink-0 rounded-full px-3.5 py-2 text-sm ${isActive || (k === "overview" && key === "overview") ? "bg-accent font-semibold text-white dark:text-slate-900" : "border border-line bg-panel hover:border-accent/60"}`}>
            {TABS[k].label}
          </NavLink>
        ))}
      </nav>
      <FilterBar f={f} set={set} reset={reset} tab={key} />
      <ErrorBoundary resetKey={key}>
        <Suspense fallback={<Loading rows={5} />}>
          <Tab f={f} set={set} />
        </Suspense>
      </ErrorBoundary>
    </Page>
  );
}

export default Analytics;

function FilterBar({ f, set, reset, tab }: { f: Filters; set: (k: string, v: string) => void; reset: () => void; tab: TabKey }) {
  const subs = useQuery(`subgenres:${f.genre}`, () => (f.genre ? api.subgenres(f.genre) : Promise.resolve([])), { ttlMs: 10 * 60_000 });
  const genres = useQuery("normalized-genres", () => api.normalizedGenres(), { ttlMs: 30 * 60_000 });
  const [pub, setPub] = useState(f.publisher);
  useEffect(() => setPub(f.publisher), [f.publisher]);
  useEffect(() => {
    if (pub.trim() === f.publisher) return;
    const t = setTimeout(() => set("pub", pub.trim()), 450);
    return () => clearTimeout(t);
  }, [pub]); // eslint-disable-line react-hooks/exhaustive-deps
  const usesCharts = tab !== "external";
  const active = (usesCharts ? [f.country, f.store, f.genre, f.subgenre, f.chart, f.publisher] : [f.genre]).filter(Boolean).length;
  return (
    <details className="rounded-2xl border border-line bg-panel" open={active > 0 || undefined}>
      <summary className="flex cursor-pointer items-center justify-between gap-2 px-4 py-3 text-sm">
        <span className="font-semibold">Filters <span className="font-normal text-muted">· {PERIODS.find((p) => p.value === f.period)?.label}{f.period === "custom" ? ` ${f.from} → ${f.to}` : ""}{active ? ` · ${active} more` : ""}</span></span>
        <span className="text-xs text-muted">Apply to every chart that can use them</span>
      </summary>
      <div className="space-y-3 border-t border-line px-4 py-3">
        <div role="radiogroup" aria-label="Period" className="flex flex-wrap gap-2">
          {PERIODS.map((p) => (
            <button key={p.value} role="radio" aria-checked={f.period === p.value} onClick={() => set("period", p.value)}
              className={`rounded-full border px-3 py-1.5 text-sm ${f.period === p.value ? "border-accent bg-accent font-semibold text-white dark:text-slate-900" : "border-line"}`}>{p.label}</button>
          ))}
        </div>
        {f.period === "custom" && (
          <div className="grid grid-cols-2 gap-2 sm:max-w-sm">
            <label className="text-xs font-semibold text-muted">From<input type="date" className="field mt-1 w-full" value={f.from} onChange={(e) => set("from", e.target.value)} /></label>
            <label className="text-xs font-semibold text-muted">To<input type="date" className="field mt-1 w-full" value={f.to} onChange={(e) => set("to", e.target.value)} /></label>
          </div>
        )}
        {f.note && <p role="status" className="text-xs text-warn">{f.note}</p>}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          {usesCharts && <Select label="Country" value={f.country} onChange={(v) => set("country", v)}>
            <option value="">All countries</option>
            {COUNTRIES.map((c) => <option key={c} value={c}>{COUNTRY_NAMES[c]}</option>)}
          </Select>}
          {usesCharts && <Select label="Store" value={f.store} onChange={(v) => set("store", v)}>
            <option value="">All stores</option>
            {Object.entries(STORE_NAMES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </Select>}
          <Select label="Genre" value={f.genre} onChange={(v) => set("genre", v)}>
            <option value="">All genres</option>
            {(genres.data ?? []).map((g) => <option key={g} value={g}>{genreName(g)}</option>)}
          </Select>
          {usesCharts && <Select label="Subgenre" value={f.subgenre} onChange={(v) => set("subgenre", v)}>
            <option value="">{f.genre ? "All subgenres" : "Pick a genre first"}</option>
            {dedupeTags(subs.data ?? []).slice(0, 40).map((s) => <option key={s.tag} value={s.tag}>{s.tag} ({s.games})</option>)}
          </Select>}
          {usesCharts && <Select label="Chart" value={f.chart} onChange={(v) => set("chart", v)}>
            <option value="">All ranking charts</option>
            {RANKING_TYPES.map((t) => <option key={t} value={t}>{CHART_TYPE_NAMES[t]}</option>)}
          </Select>}
          {usesCharts && <label className="flex min-w-0 flex-col gap-1 text-xs font-semibold text-muted">Publisher
            <input className="field" value={pub} onChange={(e) => setPub(e.target.value)} placeholder="Name contains…" />
          </label>}
        </div>
        {(active > 0 || f.period !== "30") && <button type="button" className="btn text-sm" onClick={reset}>Reset filters</button>}
      </div>
    </details>
  );
}

/** "Uses: period, country…" line so it is clear which filters a chart follows. */
export function Uses({ f, keys }: { f: Filters; keys: ("period" | "country" | "store" | "genre" | "subgenre" | "chart" | "publisher")[] }) {
  const on: string[] = [];
  for (const k of keys) {
    if (k === "period") on.push(`${f.from} → ${f.to}`);
    else if (k === "country" && f.country) on.push(COUNTRY_NAMES[f.country] ?? f.country);
    else if (k === "store" && f.store) on.push(STORE_NAMES[f.store] ?? f.store);
    else if (k === "genre" && f.genre) on.push(genreName(f.genre));
    else if (k === "subgenre" && f.subgenre) on.push(f.subgenre);
    else if (k === "chart" && f.chart) on.push(CHART_TYPE_NAMES[f.chart] ?? f.chart);
    else if (k === "publisher" && f.publisher) on.push(`publisher “${f.publisher}”`);
  }
  return <>{on.join(" · ") || "All data"}</>;
}

/** Small KPI tile. */
export function Kpi({ label, value, hint, kind }: { label: string; value: ReactNode; hint?: ReactNode; kind?: "estimate" }) {
  return (
    <div className="min-w-0 rounded-2xl border border-line bg-panel p-3.5">
      <p className="text-xs font-semibold text-muted">{label}{kind === "estimate" && <span className="ml-1 rounded bg-warn/15 px-1 text-[10px] uppercase text-warn">estimate</span>}</p>
      <p className="mt-1 text-2xl font-bold tabular-nums leading-tight">{value}</p>
      {hint && <p className="mt-0.5 text-xs text-muted">{hint}</p>}
    </div>
  );
}

export function useGo() {
  const nav = useNavigate();
  return nav;
}

/** The same tag can come from several stores: keep it once, with its largest count. */
export function dedupeTags<T extends { tag: string; games: number }>(rows: T[]): T[] {
  const m = new Map<string, T>();
  for (const r of rows) if (!m.has(r.tag.toLowerCase()) || m.get(r.tag.toLowerCase())!.games < r.games) m.set(r.tag.toLowerCase(), r);
  return [...m.values()].sort((a, b) => b.games - a.games);
}
