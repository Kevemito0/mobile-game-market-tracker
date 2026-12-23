import { useState } from "react";
import { Link } from "react-router-dom";
import { analyticsApi, changeText, payload, releaseBuckets, sumBy, type Filters, type Grain, type ReleaseCount } from "../../lib/analytics";
import { addDays, todayUtc } from "../../lib/dates";
import { api } from "../../lib/data";
import { CHART_TYPE_NAMES, COUNTRY_NAMES, STORE_NAMES, date, genreName } from "../../lib/format";
import { useQuery } from "../../lib/query";
import { ChartCard, InView, Legend, NotEnough } from "../../components/viz/ChartCard";
import { Bars, HBars } from "../../components/viz/charts";
import { genreColor, seqColor, slot } from "../../components/viz/palette";
import { Chips } from "../../components/ui";
import { Kpi, Uses } from "../Analytics";
import { Q, SRC_CATALOG, TabGrid, type TabProps } from "./shared";

/** Release kinds, never merged: a store date, each kind of report date, and newly discovered games. */
const KINDS = [
  { key: "store_released", name: "Store release date", color: slot(0) },
  { key: "report_official_release", name: "Official (report)", color: slot(1) },
  { key: "report_regional_release", name: "Regional (report)", color: slot(2) },
  { key: "report_announced", name: "Announced (report)", color: slot(3) },
  { key: "report_reported_available_by", name: "Available by (report)", color: slot(4) },
  { key: "store_scheduled", name: "Scheduled on store", color: slot(6) },
];
const STORE_ORDER = ["apple_app_store", "google_play", "taptap_cn", "xiaomi_cn", "9game_cn", "external"];

export default function ReleasesTab({ f }: TabProps) {
  const p = { ...payload(f), countries: undefined };
  const cur = useQuery(`an:rc:${JSON.stringify(p)}`, () => analyticsApi.releaseCounts(p), { ttlMs: 5 * 60_000 });
  const pp = { ...payload(f, "previous"), countries: undefined };
  const prev = useQuery(`an:rc:${JSON.stringify(pp)}`, () => analyticsApi.releaseCounts(pp), { ttlMs: 5 * 60_000 });
  const count = (rows: ReleaseCount[] | undefined, k: string) => (rows ?? []).filter((r) => r.kind === k).reduce((a, r) => a + r.n, 0);
  const released = count(cur.data, "store_released"), releasedPrev = count(prev.data, "store_released");
  const reports = (cur.data ?? []).filter((r) => r.kind.startsWith("report_")).reduce((a, r) => a + r.n, 0);
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Released (store date)" value={cur.data ? released : "…"} hint={prev.data ? `Previous ${f.days} days: ${releasedPrev}` : undefined} />
        <Kpi label="Release dates from reports" value={cur.data ? reports : "…"} hint="Official, regional or announced" />
        <Kpi label="Newly discovered" value={cur.data ? count(cur.data, "first_seen") : "…"} hint="First seen by us; not a release" />
        <Kpi label="Scheduled on a store" value={cur.data ? count(cur.data, "store_scheduled") : "…"} hint="Future store date in this period" />
      </div>
      <TabGrid>
        <Counts f={f} cur={cur} released={released} releasedPrev={releasedPrev} prevReady={!!prev.data} />
        <Discovered f={f} cur={cur} />
        <InView><CalendarHeat f={f} cur={cur} /></InView>
        <InView><ByGenreStore f={f} cur={cur} /></InView>
        <InView><Upcoming /></InView>
        <InView><QuickEntries f={f} /></InView>
      </TabGrid>
    </div>
  );
}

type RQ = ReturnType<typeof useQuery<ReleaseCount[]>>;

function Counts({ f, cur, released, releasedPrev, prevReady }: { f: Filters; cur: RQ; released: number; releasedPrev: number; prevReady: boolean }) {
  const [grain, setGrain] = useState<Grain>(f.days > 45 ? "week" : "day");
  const present = KINDS.filter((k) => (cur.data ?? []).some((r) => r.kind === k.key));
  const data = releaseBuckets(cur.data ?? [], present.map((k) => k.key), f.from, f.to, grain);
  return (
    <ChartCard title="Releases over time" subtitle={<Uses f={f} keys={["period", "store", "genre"]} />}
      actions={<Chips label="Group by" value={grain} onChange={setGrain} options={[{ value: "day", label: "Daily" }, { value: "week", label: "Weekly" }, { value: "month", label: "Monthly" }]} />}
      takeaway={cur.data ? (present.length ? { kind: "observed", text: prevReady ? changeText(released, releasedPrev, "tracked games with a store release date") : `${released} tracked games with a store release date.` }
        : { kind: "insufficient", text: "No release dates in this period." }) : null}
      table={{ columns: [{ key: "name", label: grain === "day" ? "Day" : grain === "week" ? "Week of" : "Month" }, ...present.map((k) => ({ key: k.key, label: k.name, num: true }))], rows: data }}
      explain={{
        shows: "How many tracked games got a release date on each day, week or month, by where the date comes from.",
        how: "Store release dates come from the listing. Report dates come from imported news and reports, each kept as its own type (official, regional, announced). Each colour is one type; they are stacked, never merged.",
        why: "Shows the release pace in the games and stores we follow.",
        interpret: "Taller bar = more releases in that day, week or month.",
        limits: "Only games we track (seen on a chart or store page) are counted. A store date is the date on the listing; Apple shows the first worldwide release, which can be earlier than a country launch.",
        sources: `${SRC_CATALOG} Report dates: imported public reports.`,
      }}>
      {() => <Q q={cur}>{() => (present.length ? <><Bars data={data} series={present} stacked /><Legend items={present.map((k) => ({ name: k.name, color: k.color }))} /></> : <NotEnough>No release dates in this period.</NotEnough>)}</Q>}
    </ChartCard>
  );
}

function Discovered({ f, cur }: { f: Filters; cur: RQ }) {
  const rows = (cur.data ?? []).filter((r) => r.kind === "first_seen");
  const byStore = STORE_ORDER.map((s) => ({ name: STORE_NAMES[s] ?? s, key: s, value: rows.filter((r) => r.store_id === s).reduce((a, r) => a + r.n, 0) })).filter((x) => x.value);
  const total = byStore.reduce((a, x) => a + x.value, 0);
  const tracking = rows.length ? rows.map((r) => r.day).sort()[0] : null;
  return (
    <ChartCard title="Newly discovered games (not releases)" subtitle={<Uses f={f} keys={["period", "store", "genre"]} />}
      takeaway={cur.data ? (total ? { kind: "observed", text: <>We saw {total.toLocaleString("en-US")} games for the first time in this period. Many of them are older games that are new to our tracking{tracking ? `, which started collecting this data around ${date(tracking)}` : ""}.</> }
        : { kind: "insufficient", text: "No game was seen for the first time in this period." }) : null}
      table={{ columns: [{ key: "name", label: "Store" }, { key: "value", label: "Games first seen", num: true }], rows: byStore }}
      explain={{
        shows: "Games that our collection saw for the first time, per store.",
        how: "Uses the first time a game appeared in any of our snapshots. This is when we discovered it, not when it came out.",
        why: "Kept apart from releases so that the start of our tracking does not look like a wave of new games.",
        interpret: "A spike on the first days of tracking is expected: everything is new to us then.",
        limits: "Adding a new store or country also creates a spike.",
        sources: SRC_CATALOG,
      }}>
      {() => <Q q={cur}>{() => (byStore.length ? <HBars data={byStore} color={(n) => slot(STORE_ORDER.indexOf(byStore.find((b) => b.name === n)?.key ?? ""))} /> : <NotEnough>None in this period.</NotEnough>)}</Q>}
    </ChartCard>
  );
}

function CalendarHeat({ f, cur }: { f: Filters; cur: RQ }) {
  const byDay = new Map<string, number>();
  for (const r of cur.data ?? []) if (r.kind === "store_released" || r.kind.startsWith("report_")) byDay.set(r.day, (byDay.get(r.day) ?? 0) + r.n);
  const start = addDays(f.from, -((new Date(`${f.from}T00:00:00Z`).getUTCDay() + 6) % 7));
  const weeks: string[][] = [];
  for (let d = start; d <= f.to; d = addDays(d, 7)) weeks.push(Array.from({ length: 7 }, (_, i) => addDays(d, i)));
  const max = Math.max(0, ...byDay.values());
  const busiest = [...byDay.entries()].sort((a, b) => b[1] - a[1])[0];
  const dow = [0, 0, 0, 0, 0, 0, 0];
  for (const [d, n] of byDay) dow[(new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7] += n;
  const topDow = dow.indexOf(Math.max(...dow));
  const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  return (
    <ChartCard title="Release calendar heatmap" subtitle={<Uses f={f} keys={["period", "store", "genre"]} />}
      takeaway={cur.data ? (busiest ? { kind: "observed", text: <>Busiest day: {date(busiest[0])} with {busiest[1]} releases. Most releases fall on a {DAYS[topDow]} ({dow[topDow]} in this period).</> }
        : { kind: "insufficient", text: "No release dates in this period." }) : null}
      table={{ columns: [{ key: "day", label: "Day" }, { key: "releases", label: "Releases", num: true }], rows: [...byDay.entries()].sort().map(([day, releases]) => ({ day, releases })) }}
      explain={{
        shows: "Each square is one day; darker means more releases (store and report dates together).",
        how: "Counts release dates per day in the selected period. Newly discovered games are not included.",
        why: "Reveals release habits, such as preferred weekdays, and quiet weeks.",
        interpret: "Columns are weeks, rows are weekdays (Monday at the top). Hover or tap a square for its count.",
        limits: "Only tracked games. Apple dates are worldwide first-release dates.",
        sources: SRC_CATALOG,
      }}>
      {() => <Q q={cur}>{() => (
        <div className="overflow-x-auto">
          <div className="inline-flex gap-[3px]">
            <div className="mr-1 grid grid-rows-7 gap-[3px] text-[10px] text-muted">{DAYS.map((d, i) => <span key={d} className="h-3.5 leading-[14px]">{i % 2 === 0 ? d : ""}</span>)}</div>
            {weeks.map((w) => (
              <div key={w[0]} className="grid grid-rows-7 gap-[3px]">
                {w.map((d) => {
                  const n = byDay.get(d) ?? 0, out = d < f.from || d > f.to;
                  return <span key={d} title={`${d}: ${out ? "outside period" : `${n} releases`}`} aria-label={`${d}: ${n} releases`}
                    className="h-3.5 w-3.5 rounded-[3px]" style={{ background: out ? "transparent" : seqColor(n, max), outline: out ? "none" : "1px solid var(--line)", outlineOffset: -1 }} />;
                })}
              </div>
            ))}
          </div>
          <div className="mt-2 flex items-center gap-1 text-[11px] text-muted">Fewer {[1, 2, 3, 4, 5, 6, 7].map((s) => <span key={s} className="h-3 w-3 rounded-sm" style={{ background: `var(--q${s})` }} />)} More</div>
        </div>
      )}</Q>}
    </ChartCard>
  );
}

function ByGenreStore({ f, cur }: { f: Filters; cur: RQ }) {
  const rel = (cur.data ?? []).filter((r) => r.kind === "store_released");
  const byGenre = sumBy(rel.filter((r) => r.genre !== "Unknown"), (r) => r.genre, (r) => r.n).slice(0, 10);
  const unknown = rel.filter((r) => r.genre === "Unknown").reduce((a, r) => a + r.n, 0);
  const byStore = sumBy(rel, (r) => STORE_NAMES[r.store_id] ?? r.store_id, (r) => r.n);
  const total = rel.reduce((a, r) => a + r.n, 0);
  return (
    <ChartCard title="New releases by genre and store" subtitle={<Uses f={f} keys={["period", "store", "genre"]} />}
      takeaway={cur.data ? (byGenre[0] ? { kind: "observed", text: <>{genreName(byGenre[0].name)} had the most releases ({byGenre[0].value} of {total}); {byStore.map((s) => `${s.name} ${s.value}`).join(", ")}.{unknown ? ` ${unknown} without a known genre.` : ""}</> }
        : { kind: "insufficient", text: "No store releases in this period." }) : null}
      table={{ columns: [{ key: "group", label: "Group" }, { key: "name", label: "Name" }, { key: "value", label: "Releases", num: true }],
        rows: [...byGenre.map((g) => ({ group: "genre", ...g })), ...byStore.map((s) => ({ group: "store", ...s }))] }}
      explain={{
        shows: "Store releases in the period, split by genre (top) and by store (bottom).",
        how: "Counts tracked games whose store release date falls in the period.",
        why: "Shows which genres and stores see the most new games right now.",
        interpret: "Longer bar = more releases.",
        limits: "China stores rarely publish release dates, so they look smaller than they are. Games without a known genre are counted in the store bars only.",
        sources: SRC_CATALOG,
      }}>
      {() => <Q q={cur}>{() => (total ? (
        <div className="space-y-3">
          <HBars data={byGenre} color={genreColor} />
          <HBars data={byStore} color={(n) => slot(STORE_ORDER.findIndex((s) => (STORE_NAMES[s] ?? s) === n))} />
        </div>
      ) : <NotEnough>No store releases in this period.</NotEnough>)}</Q>}
    </ChartCard>
  );
}

function Upcoming() {
  const today = todayUtc();
  const from = addDays(today, 1), to = addDays(today, 90);
  // same keys as the Release calendar page: shared cache, no duplicate requests
  const dated = useQuery(`calendar:${from}:${to}`, () => api.calendar(from, to), { ttlMs: 5 * 60_000 });
  const undated = useQuery("calendar:undated", () => api.undated(), { ttlMs: 10 * 60_000 });
  const rows = (dated.data?.rows ?? []).filter((r) => r.status === "scheduled" || r.kind === "external_report").sort((a, b) => (a.calendar_date ?? "").localeCompare(b.calendar_date ?? ""));
  const preReg = (undated.data ?? []).filter((r) => r.kind === "pre_registration");
  return (
    <ChartCard title="Upcoming releases" subtitle="Next 90 days, plus Google Play pre-registrations without a date"
      takeaway={dated.data && undated.data ? { kind: "observed", text: <>{rows.length} dated upcoming release{rows.length === 1 ? "" : "s"} and {preReg.length} games open for pre-registration on Google Play (no date given).</> } : null}
      table={{ columns: [{ key: "title", label: "Game" }, { key: "calendar_date", label: "Date" }, { key: "date_basis", label: "Date based on" }, { key: "kind", label: "Type" }],
        rows: [...rows, ...preReg] as unknown as Record<string, unknown>[] }}
      explain={{
        shows: "Games with a release date in the next 90 days, and Google Play pre-registrations.",
        how: "Dated rows come from store listings with a future date and from report dates; each shows what its date is based on. Pre-registration means the store lists the game as coming soon.",
        why: "Lets you see what is about to compete for attention.",
        interpret: "“Announced” dates can still move; store dates are firmer.",
        limits: "Only games already in our data. Pre-registration lists are Google Play editorial pages, not a complete list.",
        sources: "Store listings, Google Play pre-registration pages, imported reports.",
      }}>
      {() => <Q q={dated} h={160}>{() => (
        <ul className="divide-y divide-line text-sm">
          {rows.slice(0, 8).map((r, i) => (
            <li key={`${r.title}-${i}`} className="flex items-center justify-between gap-2 py-2">
              <span className="min-w-0 truncate">{r.app_id ? <Link className="font-semibold hover:text-accent" to={`/game/${r.app_id}`}>{r.title}</Link> : <b>{r.title}</b>}</span>
              <span className="shrink-0 text-xs text-muted">{date(r.calendar_date)} · {r.date_basis?.replace(/_/g, " ")}</span>
            </li>
          ))}
          {preReg.slice(0, 6).map((r, i) => (
            <li key={`p-${i}`} className="flex items-center justify-between gap-2 py-2">
              <span className="min-w-0 truncate">{r.app_id ? <Link className="font-semibold hover:text-accent" to={`/game/${r.app_id}`}>{r.title}</Link> : r.title}</span>
              <span className="shrink-0 text-xs text-muted">Pre-registration · no date</span>
            </li>
          ))}
          {!rows.length && !preReg.length && <li className="py-3 text-muted">Nothing upcoming in our data.</li>}
          <li className="pt-2"><Link to="/calendar?range=next90" className="text-sm font-semibold text-accent">Open the release calendar →</Link></li>
        </ul>
      )}</Q>}
    </ChartCard>
  );
}

function QuickEntries({ f }: { f: Filters }) {
  const p = { ...payload(f), max_days: 30 };
  const q = useQuery(`an:ear:${JSON.stringify(p)}`, () => analyticsApi.entriesAfterRelease(p), { ttlMs: 5 * 60_000 });
  const rows = (q.data ?? []).filter((r) => r.first_observed >= f.from && r.first_observed <= f.to);
  const buckets = [{ name: "Same day", lo: 0, hi: 0 }, { name: "1–3 days", lo: 1, hi: 3 }, { name: "4–7 days", lo: 4, hi: 7 }, { name: "8–14 days", lo: 8, hi: 14 }, { name: "15–30 days", lo: 15, hi: 30 }]
    .map((b) => ({ name: b.name, value: rows.filter((r) => r.days_after_release >= b.lo && r.days_after_release <= b.hi).length }));
  const games = new Set(rows.map((r) => r.app_id)).size;
  return (
    <ChartCard title="Games entering the charts soon after release" subtitle={<Uses f={f} keys={["period", "country", "store"]} />}
      takeaway={q.data ? (rows.length ? { kind: "observed", text: <>{games} game{games === 1 ? "" : "s"} entered a ranking chart within 30 days of release ({rows.length} chart entries).</> }
        : { kind: "insufficient", text: "No game entered a chart within 30 days of its release date in this period. On the first day of tracking every game is already on the chart, so these are only counted from the second day." }) : null}
      table={{ columns: [{ key: "name", label: "Game" }, { key: "chart", label: "Chart" }, { key: "release_date", label: "Released" }, { key: "first_observed", label: "Entered" }, { key: "days_after_release", label: "Days after", num: true }, { key: "rank", label: "Rank", num: true }],
        rows: rows.map((r) => ({ ...r, chart: `${COUNTRY_NAMES[r.country] ?? r.country} ${CHART_TYPE_NAMES[r.chart_type] ?? r.chart_type}` })) }}
      explain={{
        shows: "How quickly newly released games reached a ranking chart.",
        how: "A chart entry counts when a game appears on a chart for the first time after tracking began (not on the first tracked day) and its store release date is at most 30 days earlier.",
        why: "Fast chart entry suggests a strong launch (marketing, featuring or word of mouth).",
        interpret: "More entries in the early buckets = more fast-starting launches.",
        limits: "Needs at least two collection days; release dates must be known. Correlation only: it does not tell why a game charted.",
        sources: "Our daily chart snapshots plus store release dates.",
      }}>
      {() => <Q q={q}>{() => (rows.length ? <HBars data={buckets} color={() => slot(0)} /> : <NotEnough>Not enough history yet.</NotEnough>)}</Q>}
    </ChartCard>
  );
}
