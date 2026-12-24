import { useNavigate } from "react-router-dom";
import { analyticsApi, fmtPct, money, countFmt, payload, share, type Filters } from "../../lib/analytics";
import { api } from "../../lib/data";
import { STORE_NAMES, date, genreName } from "../../lib/format";
import { useQuery } from "../../lib/query";
import { ChartCard, InView, Legend, NotEnough } from "../../components/viz/ChartCard";
import { Bars, Donut } from "../../components/viz/charts";
import { foldGenres, genreColor, slot } from "../../components/viz/palette";
import { Kpi, Uses } from "../Analytics";
import { filterCatalog, Q, SRC_CATALOG, SRC_RANKINGS, TabGrid, useCatalog, type TabProps } from "./shared";

export default function OverviewTab({ f }: TabProps) {
  const nav = useNavigate();
  const cat = useCatalog();
  const cov = useQuery("an:coverage", () => analyticsApi.coverage(), { ttlMs: 5 * 60_000 });
  const games = cat.data ? filterCatalog(cat.data, f) : undefined;
  const inWin = (d: string | null | undefined, a: string, b: string) => !!d && d.slice(0, 10) >= a && d.slice(0, 10) <= b;
  const discovered = games?.filter((g) => inWin(g.first_seen_at, f.from, f.to)).length;
  const released = games?.filter((g) => inWin(g.release_date, f.from, f.to)).length;
  const releasedPrev = games?.filter((g) => inWin(g.release_date, f.prevFrom, f.prevTo)).length;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Games tracked" value={games ? games.length.toLocaleString("en-US") : "…"} hint={<Uses f={f} keys={["store", "genre", "subgenre", "publisher"]} />} />
        <Kpi label="Newly discovered" value={discovered ?? "…"} hint="First seen by us in this period (not a release date)" />
        <Kpi label="Released in this period" value={released ?? "…"} hint={releasedPrev === undefined ? "Store release dates" : `Previous period: ${releasedPrev}`} />
        <Kpi label="Stores · countries covered" value={cov.data ? `${(cov.data.stores ?? []).length} · ${new Set(cov.data.countries ?? []).size}` : "…"}
          hint={cov.data ? `${cov.data.charts_fresh} of ${cov.data.charts_active} charts up to date` : undefined} />
      </div>

      {cov.data && cov.data.history_days < 2 && (
        <p className="rounded-xl border border-warn/40 bg-warn/10 px-3 py-2 text-sm">
          Rankings have been collected on <b>{cov.data.history_days}</b> day{cov.data.history_days === 1 ? "" : "s"} so far ({date(cov.data.last_day)}).
          Charts about change over time stay empty until there are at least two days to compare.
        </p>
      )}

      <TabGrid>
        <GenreMix f={f} games={games} onPick={(g) => nav(`/genres/${encodeURIComponent(g)}`)} />
        <Movements f={f} />
        <InView><ExternalHeadline /></InView>
        <InView><Coverage cov={cov} /></InView>
      </TabGrid>
    </div>
  );
}

function GenreMix({ f, games, onPick }: { f: Filters; games: ReturnType<typeof filterCatalog> | undefined; onPick: (g: string) => void }) {
  const known = (games ?? []).filter((g) => g.normalized_genre);
  const folded = foldGenres([...known.reduce((m, g) => m.set(g.normalized_genre!, (m.get(g.normalized_genre!) ?? 0) + 1), new Map<string, number>())]
    .map(([genre, value]) => ({ genre, value })));
  const unknown = (games?.length ?? 0) - known.length;
  const top = folded[0];
  return (
    <ChartCard title="Genre mix of tracked games" subtitle={<Uses f={f} keys={["store", "genre", "subgenre", "publisher"]} />}
      takeaway={games ? (top && known.length ? { kind: "observed", text: <>{genreName(top.genre)} is the largest genre: <b>{fmtPct(share(top.value, known.length))}</b> of the {known.length.toLocaleString("en-US")} tracked games with a known genre.{unknown > 0 && ` ${unknown} games have no genre in their store data and are left out.`}</> }
        : { kind: "insufficient", text: "No games with a known genre match these filters." }) : null}
      table={{ columns: [{ key: "genre", label: "Genre" }, { key: "games", label: "Games", num: true }, { key: "share", label: "Share" }],
        rows: folded.map((g) => ({ genre: g.genre, games: g.value, share: fmtPct(share(g.value, known.length), 1), includes: g.members?.join("; ") })) }}
      explain={{
        shows: "How the games we track are spread across genres.",
        how: "Each tracked game counts once, under its main genre (store genre mapped to one shared list). The eight biggest genres get their own colour; the rest are grouped as “Other genres”.",
        why: "A crowded genre means more competition for attention; a small one may be a niche.",
        interpret: "Bigger slice = more tracked games in that genre. Tap a slice to see its games.",
        limits: "This is the set of games that appeared on the charts and store pages we follow, not every game in the stores. Games without genre data are left out, not guessed.",
        sources: SRC_CATALOG,
      }}>
      {() => (games === undefined ? <div className="h-56 animate-pulse rounded-xl bg-sunken" /> : !known.length ? <NotEnough>No games with genre data for these filters.</NotEnough> : (
        <>
          <Donut data={folded.map((g) => ({ name: g.genre, value: g.value }))} color={genreColor} onPick={(g) => g !== "Other genres" && onPick(g)}
            center={<div><p className="text-2xl font-bold tabular-nums">{known.length.toLocaleString("en-US")}</p><p className="text-xs text-muted">games</p></div>} />
          <Legend items={folded.map((g) => ({ name: genreName(g.genre), color: genreColor(g.genre), value: g.value }))} />
        </>
      ))}
    </ChartCard>
  );
}

function Movements({ f }: { f: Filters }) {
  const q = useQuery(`an:moves:${JSON.stringify(payload(f))}`, () => analyticsApi.rankMovement(payload(f)), { ttlMs: 5 * 60_000 });
  const rows = q.data ?? [];
  const tot = rows.reduce((a, r) => ({ up: a.up + r.up, down: a.down + r.down, same: a.same + r.same, fresh: a.fresh + r.new_entries, ref: a.ref + r.with_reference, on: a.on + r.on_chart }),
    { up: 0, down: 0, same: 0, fresh: 0, ref: 0, on: 0 });
  const series = [{ key: "up", name: "Moved up", color: slot(0) }, { key: "down", name: "Moved down", color: slot(1) }, { key: "same", name: "Same place", color: "var(--s-other)" }, { key: "fresh", name: "New on chart", color: slot(2) }];
  return (
    <ChartCard title="Ranking movement since the previous day" subtitle={<Uses f={f} keys={["country", "store", "chart"]} />}
      takeaway={q.data ? (tot.ref === 0 ? { kind: "insufficient", text: "There is no earlier day to compare with yet, so no game can be called a climber or faller." }
        : { kind: "observed", text: <>Of {tot.ref.toLocaleString("en-US")} chart places with a previous day, <b>{tot.up}</b> moved up and <b>{tot.down}</b> moved down; {tot.fresh} games were new on their chart.</> }) : null}
      table={{ columns: [{ key: "chart_id", label: "Chart" }, { key: "last_date", label: "Day" }, { key: "up", label: "Up", num: true }, { key: "down", label: "Down", num: true }, { key: "same", label: "Same", num: true }, { key: "new_entries", label: "New", num: true }],
        rows: rows as unknown as Record<string, unknown>[] }}
      explain={{
        shows: "How many games on the newest ranking charts moved up, down, stayed, or were new compared with the previous collected day.",
        how: "For every ranking chart, each game's latest position is compared with its position on the previous collected day. Only days with a complete snapshot count; a failed collection is never read as a game leaving the chart.",
        why: "Lots of movement means a chart is open to newcomers; little movement means the top is settled.",
        interpret: "Compare the bars: more “moved up” than “moved down” is normal when games drop out below the chart limit.",
        limits: "Needs at least two collection days. Top Grossing positions are a ranking order, not revenue.",
        sources: SRC_RANKINGS,
      }}>
      {() => <Q q={q}>{() => tot.ref === 0 ? <NotEnough>Movement appears after the second day of collection.</NotEnough> : (
        <><Bars data={[{ name: "All matching charts", up: tot.up, down: tot.down, same: tot.same, fresh: tot.fresh }]} series={series} height={200} /><Legend items={series.map((s) => ({ name: s.name, color: s.color }))} /></>
      )}</Q>}
    </ChartCard>
  );
}

function ExternalHeadline() {
  const q = useQuery("ext:metrics", () => api.externalMetrics(), { ttlMs: 10 * 60_000 });
  const pick = (name: RegExp, type: string) => (q.data ?? []).filter((m) => m.metric_type === type && name.test(m.metric_name) && m.country === "ww" && !m.game_name && m.value !== null)
    .sort((a, b) => b.period_end.localeCompare(a.period_end))[0];
  const spend = pick(/consumer spending/i, "revenue");
  const dl = pick(/downloads/i, "downloads");
  return (
    <ChartCard title="Whole-market estimates (outside sources)" subtitle="Not collected by us"
      takeaway={q.data ? (spend || dl ? { kind: "estimate", text: <>Latest worldwide figures: {spend && <>consumer spending about <b>{money(spend.value!)}</b> ({date(spend.period_start)} – {date(spend.period_end)}, {spend.source_name})</>}{spend && dl && "; "}{dl && <>downloads about <b>{countFmt(dl.value!)}</b> ({dl.source_name})</>}.</> }
        : { kind: "insufficient", text: "No whole-market estimate has been imported yet." }) : null}
      explain={{
        shows: "The latest whole-market spending and download estimates from imported public reports.",
        how: "Taken as published from each report; nothing is recalculated. Each figure keeps its own period and source.",
        why: "Gives a sense of the market size around the rankings we collect.",
        interpret: "Read as a rough scale, not an exact number.",
        limits: "These are third-party estimates with their own methods; they are kept separate from our own ranking data and never mixed into it.",
        sources: "Imported public reports (see External estimates tab and External Reports page for every source link).",
      }}>
      {() => <Q q={q} h={120}>{() => (
        <div className="grid grid-cols-2 gap-3">
          <Kpi kind="estimate" label="Consumer spending" value={spend ? money(spend.value!) : "—"} hint={spend ? `${date(spend.period_start)} – ${date(spend.period_end)}` : "Not available"} />
          <Kpi kind="estimate" label="Downloads" value={dl ? countFmt(dl.value!) : "—"} hint={dl ? `${date(dl.period_start)} – ${date(dl.period_end)}` : "Not available"} />
        </div>
      )}</Q>}
    </ChartCard>
  );
}

function Coverage({ cov }: { cov: ReturnType<typeof useQuery<Awaited<ReturnType<typeof analyticsApi.coverage>>>> }) {
  const stores = Object.keys(cov.data?.apps ?? {}).sort((a, b) => (cov.data!.apps![b] ?? 0) - (cov.data!.apps![a] ?? 0));
  const rows = stores.map((s) => {
    const n = cov.data!.apps![s] ?? 0;
    const p = (m: Record<string, number> | null) => Math.round(((m?.[s] ?? 0) / (n || 1)) * 100);
    return { name: STORE_NAMES[s] ?? s, games: n, genre: p(cov.data!.with_genre), release: p(cov.data!.with_release_date), description: p(cov.data!.with_description), icon: p(cov.data!.with_icon) };
  });
  const series = [{ key: "genre", name: "Genre", color: slot(0) }, { key: "release", name: "Release date", color: slot(1) }, { key: "description", name: "Description", color: slot(2) }, { key: "icon", name: "Icon", color: slot(3) }];
  const worst = rows.length ? [...rows].sort((a, b) => a.genre - b.genre)[0] : null;
  return (
    <ChartCard title="How complete our data is" subtitle="Share of tracked games per store with each detail"
      takeaway={cov.data ? (worst ? { kind: "observed", text: <>Genre is known for {rows.map((r) => `${r.genre}% of ${r.name}`).join(", ")} games. {worst.genre < 50 && `${worst.name} has the least detail, so its genre charts are the least complete.`}</> } : null) : null}
      table={{ columns: [{ key: "name", label: "Store" }, { key: "games", label: "Games", num: true }, { key: "genre", label: "Genre %", num: true }, { key: "release", label: "Release date %", num: true }, { key: "description", label: "Description %", num: true }, { key: "icon", label: "Icon %", num: true }], rows }}
      explain={{
        shows: "For each store, the percentage of tracked games for which we have a genre, release date, description and icon.",
        how: "Counts games in our catalog with each field filled, divided by all tracked games of that store.",
        why: "Every chart here is only as complete as these details. Low coverage means a chart describes a smaller part of that store.",
        interpret: "Higher bars are better. A low bar is a reason to read that store's charts with care.",
        limits: "Missing details are shown as missing, never filled in or guessed. 9Game pages carry no genre; Xiaomi has no descriptions we can read.",
        sources: SRC_CATALOG,
      }}>
      {() => <Q q={cov}>{() => <><Bars data={rows} series={series} yLabel={(v) => `${v}%`} height={240} /><Legend items={series.map((s) => ({ name: s.name, color: s.color }))} /></>}</Q>}
    </ChartCard>
  );
}
