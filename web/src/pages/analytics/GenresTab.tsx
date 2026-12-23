import { useNavigate } from "react-router-dom";
import {
  analyticsApi, days, fmtPct, fmtPp, genreSeries, genreTakeaway, genreTotals, payload, share, sumBy, changeText, type Filters, type GenreCountry,
} from "../../lib/analytics";
import { api } from "../../lib/data";
import { COUNTRY_NAMES, genreName } from "../../lib/format";
import { useQuery } from "../../lib/query";
import { ChartCard, InView, Legend, NotEnough } from "../../components/viz/ChartCard";
import { Bars, GenreTreemap, HBars, Heatmap, Lines } from "../../components/viz/charts";
import { GENRE_SLOTS, OTHER, genreColor, slot } from "../../components/viz/palette";
import { dedupeTags, Uses } from "../Analytics";
import { Q, SRC_CATALOG, SRC_RANKINGS, TabGrid, type TabProps } from "./shared";

const NO_GENRE = ["Unknown", "No genre data"];

export default function GenresTab({ f }: TabProps) {
  const nav = useNavigate();
  const open = (g: string) => g && g !== OTHER && !NO_GENRE.includes(g) && nav(`/genres/${encodeURIComponent(g)}`);
  const pf = { ...payload(f), genre: undefined };
  const cur = useQuery(`an:gh:${JSON.stringify(pf)}`, () => analyticsApi.genreHistory(pf), { ttlMs: 5 * 60_000 });
  const pprev = { ...payload(f, "previous"), genre: undefined };
  const prev = useQuery(`an:gh:${JSON.stringify(pprev)}`, () => analyticsApi.genreHistory(pprev), { ttlMs: 5 * 60_000 });
  return (
    <div className="space-y-4">
      <TabGrid>
        <OnCharts f={f} cur={cur} prev={prev} open={open} />
        <CurrentVsPrevious f={f} cur={cur} prev={prev} open={open} />
        <InView><History f={f} cur={cur} /></InView>
        <InView><ByCountry f={f} open={open} /></InView>
        <InView><Subgenres f={f} open={open} /></InView>
        <InView><ReleasePace f={f} open={open} /></InView>
      </TabGrid>
    </div>
  );
}

type GQ = ReturnType<typeof useQuery<Awaited<ReturnType<typeof analyticsApi.genreHistory>>>>;

function OnCharts({ f, cur, prev, open }: { f: Filters; cur: GQ; prev: GQ; open: (g: string) => void }) {
  const tot = genreTotals(cur.data ?? []).filter((g) => !NO_GENRE.includes(g.genre));
  const unknown = genreTotals(cur.data ?? []).filter((g) => NO_GENRE.includes(g.genre)).reduce((a, g) => a + g.games, 0);
  const t = cur.data && prev.data ? genreTakeaway(cur.data, prev.data) : null;
  const data = tot.slice(0, 12).map((g) => ({ name: g.genre, value: Math.round((g.share ?? 0) * 1000) / 10 }));
  return (
    <ChartCard title="Which genres fill the ranking charts" subtitle={<Uses f={f} keys={["period", "country", "store", "chart"]} />}
      takeaway={cur.data ? (t ? { kind: "observed", text: <>{genreName(t.genre)} holds <b>{fmtPct(t.share)}</b> of chart places in this selection.{" "}
        {t.change === null ? "There is no earlier period of observations to compare with yet." : <>That is {fmtPp(t.change)} compared with the previous {f.days} days.</>}</> }
        : { kind: "insufficient", text: "No ranking data for these filters in this period." }) : null}
      table={{ columns: [{ key: "genre", label: "Genre" }, { key: "games", label: "Chart places", num: true }, { key: "share", label: "Share" }],
        rows: tot.map((g) => ({ genre: g.genre, games: g.games, share: fmtPct(g.share, 1) })) }}
      explain={{
        shows: "The share of all ranking-chart places taken by each genre over the selected period.",
        how: "Every game on every matching ranking chart on every collected day is one chart place, counted under the game's main genre. Share = a genre's places ÷ all places held by games with a known genre.",
        why: "Shows which genres players are downloading or paying for most right now in the selected markets.",
        interpret: `Longer bar = more chart places. ${unknown ? `${unknown.toLocaleString("en-US")} places belong to games without genre data and are left out.` : ""} Tap a bar to see that genre's games.`,
        limits: "Charts have different lengths (100 to 200 places); a store with longer charts weighs more. Top Grossing order is not revenue. China store charts are their own platforms, not China as a whole.",
        sources: SRC_RANKINGS,
      }}>
      {() => <Q q={cur}>{() => (data.length ? <HBars data={data} color={genreColor} onPick={open} unit="%" /> : <NotEnough>No ranking data for these filters.</NotEnough>)}</Q>}
    </ChartCard>
  );
}

function CurrentVsPrevious({ f, cur, prev, open }: { f: Filters; cur: GQ; prev: GQ; open: (g: string) => void }) {
  const c = genreTotals(cur.data ?? []), p = genreTotals(prev.data ?? []);
  const genres = [...GENRE_SLOTS].filter((g) => c.some((x) => x.genre === g) || p.some((x) => x.genre === g));
  const rows = genres.map((g) => ({ name: g, current: pct(c.find((x) => x.genre === g)?.share), previous: pct(p.find((x) => x.genre === g)?.share) }));
  const prevDays = days(prev.data ?? []).length;
  const diffs = rows.filter((r) => r.previous !== null && r.current !== null).map((r) => ({ g: r.name, d: (r.current as number) - (r.previous as number) })).sort((a, b) => Math.abs(b.d) - Math.abs(a.d));
  const series = [{ key: "previous", name: `Previous ${f.days} days`, color: "var(--s-other)" }, { key: "current", name: `This period`, color: slot(0) }];
  return (
    <ChartCard title="This period vs. the previous one" subtitle={<Uses f={f} keys={["period", "country", "store", "chart"]} />}
      takeaway={cur.data && prev.data ? (prevDays === 0 ? { kind: "insufficient", text: `Nothing was collected in the previous ${f.days} days (${f.prevFrom} – ${f.prevTo}), so there is no comparison yet.` }
        : diffs[0] ? { kind: "observed", text: <>The biggest change is {genreName(diffs[0].g)}: {fmtPp(diffs[0].d)} ({days(cur.data).length} days observed now, {prevDays} before).</> } : null) : null}
      table={{ columns: [{ key: "name", label: "Genre" }, { key: "previous", label: "Previous %", num: true }, { key: "current", label: "This period %", num: true }], rows }}
      explain={{
        shows: "Each big genre's share of chart places in this period next to the same-length period just before it.",
        how: "The share is computed separately for both periods from the observed days in each, then shown side by side.",
        why: "Separates genres that are gaining ground from those losing it.",
        interpret: "A blue bar taller than the gray one means the genre took more chart places than before.",
        limits: "If the two periods have very different numbers of collected days or charts, the comparison is weaker; both counts are given in the takeaway. Needs observations in both periods.",
        sources: SRC_RANKINGS,
      }}>
      {() => <Q q={prev}>{() => (prevDays === 0 ? <NotEnough>The previous period ({f.prevFrom} – {f.prevTo}) has no collected rankings yet.</NotEnough> : (
        <><Bars data={rows} series={series} yLabel={(v) => `${v}%`} onPick={open} /><Legend items={series.map((s) => ({ name: s.name, color: s.color }))} /></>
      ))}</Q>}
    </ChartCard>
  );
}

const pct = (v: number | null | undefined) => (v === null || v === undefined ? null : Math.round(v * 1000) / 10);

function History({ f, cur }: { f: Filters; cur: GQ }) {
  const d = days(cur.data ?? []);
  const genres = [...GENRE_SLOTS].filter((g) => (cur.data ?? []).some((r) => r.genre === g));
  const data = genreSeries(cur.data ?? [], genres);
  const first = data[0], last = data[data.length - 1];
  const moves = d.length >= 2 ? genres.map((g) => ({ g, d: ((last[g] as number) ?? 0) - ((first[g] as number) ?? 0) })).sort((a, b) => Math.abs(b.d) - Math.abs(a.d)) : [];
  return (
    <ChartCard title="Genre share day by day" subtitle={<Uses f={f} keys={["period", "country", "store", "chart"]} />}
      takeaway={cur.data ? (d.length < 2 ? { kind: "insufficient", text: `Only ${d.length} collected day${d.length === 1 ? "" : "s"} in this period, so there is no line to draw yet.` }
        : moves[0] ? { kind: "observed", text: <>From {d[0]} to {d[d.length - 1]}, {genreName(moves[0].g)} changed the most: {fmtPp(moves[0].d)}.</> } : null) : null}
      table={{ columns: [{ key: "date", label: "Day" }, ...genres.map((g) => ({ key: g, label: `${g} %`, num: true }))], rows: data }}
      explain={{
        shows: "The share of chart places held by each of the eight biggest genres, for every collected day.",
        how: "For each day: a genre's chart places ÷ that day's chart places held by games with a known genre. Days without a complete collection are not drawn (gaps are left, never filled).",
        why: "Shows whether a genre's position is steady, growing or fading.",
        interpret: "A rising line means the genre takes more chart places over time.",
        limits: "Needs at least two collected days. Short periods move with single games entering or leaving charts.",
        sources: SRC_RANKINGS,
      }}>
      {() => <Q q={cur}>{() => (d.length < 2 ? <NotEnough>Lines appear after the second collected day.</NotEnough> : (
        <><Lines data={data} series={genres.map((g) => ({ key: g, name: g, color: genreColor(g) }))} yLabel={(v) => `${v}%`} /><Legend items={genres.map((g) => ({ name: g, color: genreColor(g) }))} /></>
      ))}</Q>}
    </ChartCard>
  );
}

function ByCountry({ f, open }: { f: Filters; open: (g: string) => void }) {
  const p = { ...payload(f), countries: undefined, genre: undefined };
  const q = useQuery(`an:gc:${JSON.stringify(p)}`, () => analyticsApi.genreByCountry(p), { ttlMs: 5 * 60_000 });
  const rows = (q.data ?? []).filter((r) => r.store_id === "apple_app_store" || f.store);   // one store family per comparison
  const countries = [...new Set(rows.filter((r) => !NO_GENRE.includes(r.genre)).map((r) => r.country))].sort((a, b) => (a === "tr" ? -1 : b === "tr" ? 1 : a.localeCompare(b)));
  const totals = new Map(countries.map((c) => [c, rows.filter((r) => r.country === c && !NO_GENRE.includes(r.genre)).reduce((a, r) => a + r.games, 0)]));
  const shareOf = (c: string, g: string) => {
    const t = totals.get(c) ?? 0;
    const v = rows.filter((r) => r.country === c && (g === OTHER ? !(GENRE_SLOTS as readonly string[]).includes(r.genre) && !NO_GENRE.includes(r.genre) : r.genre === g)).reduce((a, r) => a + r.games, 0);
    return t ? Math.round((v / t) * 1000) / 10 : null;
  };
  const genres = [...GENRE_SLOTS, OTHER];
  const stacked = countries.map((c) => Object.fromEntries([["name", c.toUpperCase()], ...genres.map((g) => [g, shareOf(c, g) ?? 0])]));
  const lead = countries.map((c) => ({ c, g: GENRE_SLOTS.map((g) => ({ g, v: shareOf(c, g) ?? 0 })).sort((a, b) => b.v - a.v)[0] }));
  const noGenre = [...new Set(rows.map((r) => r.country))].filter((c) => !countries.includes(c));
  const storeNote = f.store ? "" : "App Store charts only, so every country is measured the same way.";
  return (
    <>
      <ChartCard title="Genre mix by country" subtitle={<>{storeNote} <Uses f={f} keys={["store", "chart"]} /></>}
        takeaway={q.data ? (countries.length ? { kind: "observed", text: <>Top genre per country (latest day): {lead.map((l) => `${l.c.toUpperCase()} ${l.g.g} ${l.g.v}%`).join(" · ")}.{noGenre.length ? ` No genre data yet for ${noGenre.map((c) => c.toUpperCase()).join(", ")}.` : ""}</> }
          : { kind: "insufficient", text: "No country charts match these filters." }) : null}
        table={{ columns: [{ key: "name", label: "Country" }, ...genres.map((g) => ({ key: g, label: `${g} %`, num: true }))], rows: stacked }}
        explain={{
          shows: "For each country, how its chart places split across genres on the latest collected day.",
          how: "Latest day of each matching ranking chart; each country's bars add up to 100% of its places held by games with a known genre.",
          why: "Countries differ: a genre that is crowded in one market can be open in another.",
          interpret: "Compare the size of one colour across countries.",
          limits: "Countries have different chart sets (for example Japan and Korea only have Top Free and Top Grossing). Games without genre data are left out. Google Play has no country charts we may collect.",
          sources: SRC_RANKINGS,
        }}>
        {() => <Q q={q}>{() => (countries.length ? <><Bars data={stacked} series={genres.map((g) => ({ key: g, name: g, color: genreColor(g) }))} percent stacked height={280} /><Legend items={genres.map((g) => ({ name: g, color: genreColor(g) }))} onPick={open} /></> : <NotEnough>No country charts for these filters.</NotEnough>)}</Q>}
      </ChartCard>
      <div className="mt-4">
        <GenreHeatmap rows={rows} countries={countries} shareOf={shareOf} q={q} f={f} open={open} />
      </div>
    </>
  );
}

function GenreHeatmap({ rows, countries, shareOf, q, f, open }: { rows: GenreCountry[]; countries: string[]; shareOf: (c: string, g: string) => number | null;
  q: { data: unknown; error: string | null; reload: () => void }; f: Filters; open: (g: string) => void }) {
  const genres = sumBy(rows.filter((r) => !NO_GENRE.includes(r.genre)), (r) => r.genre, (r) => r.games).slice(0, 12).map((x) => x.name);
  const cells = genres.flatMap((g) => countries.map((c) => ({ genre: g, country: c, share: shareOf(c, g) })));
  const peak = [...cells].filter((x) => x.share !== null).sort((a, b) => (b.share ?? 0) - (a.share ?? 0))[0];
  return (
    <ChartCard title="Genre × country heatmap" subtitle={<Uses f={f} keys={["store", "chart"]} />}
      takeaway={peak ? { kind: "observed", text: <>The strongest pairing is {genreName(peak.genre)} in {COUNTRY_NAMES[peak.country] ?? peak.country}: {peak.share}% of its chart places.</> } : null}
      table={{ columns: [{ key: "genre", label: "Genre" }, { key: "country", label: "Country" }, { key: "share", label: "Share %", num: true }], rows: cells }}
      explain={{
        shows: "Each cell is a genre's share of one country's chart places on the latest day.",
        how: "Same numbers as the country bars, laid out as a grid. Darker blue = larger share.",
        why: "Quickly spots which markets favour which genres.",
        interpret: "Read across a row to compare countries for one genre; down a column for one country's mix. Tap a cell to open the genre.",
        limits: "Shares are relative to each country's own charts, which differ in number and type.",
        sources: SRC_RANKINGS,
      }}>
      {() => <Q q={q}>{() => (genres.length ? <Heatmap rows={genres} cols={countries} label={(c) => c.toUpperCase()} value={(g, c) => shareOf(c, g)} fmt={(v) => `${Math.round(v)}`} onPick={(g) => open(g)} /> : <NotEnough>No data.</NotEnough>)}</Q>}
    </ChartCard>
  );
}

function Subgenres({ f, open }: { f: Filters; open: (g: string) => void }) {
  const q = useQuery("subgenres:", () => api.subgenres(), { ttlMs: 10 * 60_000 });
  const genres = f.genre ? [f.genre] : [...GENRE_SLOTS];
  const data = genres.map((g) => ({ name: g, children: dedupeTags((q.data ?? []).filter((s) => s.normalized_genre === g)).slice(0, f.genre ? 16 : 6).map((s) => ({ name: s.tag, size: s.games })) }))
    .filter((g) => g.children.length);
  const biggest = data.flatMap((g) => g.children.map((c) => ({ g: g.name, ...c }))).sort((a, b) => b.size - a.size)[0];
  return (
    <ChartCard title="Genres and their subgenres" subtitle={f.genre ? genreName(f.genre) : "Eight biggest genres, top subgenres of each"}
      takeaway={biggest ? { kind: "observed", text: <>The most common subgenre tag is “{biggest.name}” within {genreName(biggest.g)} ({biggest.size} games).</> } : q.data ? { kind: "insufficient", text: "No subgenre tags found." } : null}
      table={{ columns: [{ key: "genre", label: "Genre" }, { key: "tag", label: "Subgenre" }, { key: "games", label: "Games", num: true }],
        rows: data.flatMap((g) => g.children.map((c) => ({ genre: g.name, tag: c.name, games: c.size }))) }}
      explain={{
        shows: "Each genre as a block, split into its most common subgenre tags; block size = number of games.",
        how: "Subgenres are the stores' own tags (Google Play tags, App Store secondary genres, TapTap tags), counted per main genre. Tags equal to the genre itself are left out.",
        why: "A genre is too broad to plan a game around; subgenres show the actual niches.",
        interpret: "Bigger tile = more tracked games with that tag. Tap a tile to open the genre.",
        limits: "Tags come only from stores that publish them, so App Store-only games have fewer tags. A game can carry several tags.",
        sources: SRC_CATALOG,
      }}>
      {() => <Q q={q} h={320}>{() => (data.length ? <GenreTreemap data={data} color={genreColor} onPick={(g) => open(g)} /> : <NotEnough>No subgenre tags yet.</NotEnough>)}</Q>}
    </ChartCard>
  );
}

function ReleasePace({ f, open }: { f: Filters; open: (g: string) => void }) {
  const p = { ...payload(f), countries: undefined };
  const cur = useQuery(`an:rc:${JSON.stringify(p)}`, () => analyticsApi.releaseCounts(p), { ttlMs: 5 * 60_000 });
  const pp_ = { ...payload(f, "previous"), countries: undefined };
  const prev = useQuery(`an:rc:${JSON.stringify(pp_)}`, () => analyticsApi.releaseCounts(pp_), { ttlMs: 5 * 60_000 });
  const rel = (rows: typeof cur.data) => (rows ?? []).filter((r) => r.kind === "store_released");
  const now = sumBy(rel(cur.data), (r) => r.genre, (r) => r.n);
  const before = sumBy(rel(prev.data), (r) => r.genre, (r) => r.n);
  const genres = [...new Set([...now, ...before].map((x) => x.name))].filter((g) => !NO_GENRE.includes(g));
  const rows = genres.map((g) => ({ name: g, current: now.find((x) => x.name === g)?.value ?? 0, previous: before.find((x) => x.name === g)?.value ?? 0 }))
    .sort((a, b) => b.current - a.current).slice(0, 10);
  const totNow = now.reduce((a, x) => a + x.value, 0), totPrev = before.reduce((a, x) => a + x.value, 0);
  const series = [{ key: "previous", name: `Previous ${f.days} days`, color: "var(--s-other)" }, { key: "current", name: "This period", color: slot(0) }];
  return (
    <ChartCard title="Release frequency by genre" subtitle={<Uses f={f} keys={["period", "store", "genre"]} />}
      takeaway={cur.data && prev.data ? (rows.length ? { kind: "observed", text: <>{changeText(totNow, totPrev, "releases of tracked games")} {rows[0] && `Most were ${rows[0].name} (${rows[0].current}).`}</> }
        : { kind: "insufficient", text: "No tracked game has a store release date in this period." }) : null}
      table={{ columns: [{ key: "name", label: "Genre" }, { key: "previous", label: "Previous", num: true }, { key: "current", label: "This period", num: true }], rows }}
      explain={{
        shows: "How many tracked games came out in each genre, this period and the previous one.",
        how: "Counts games whose store release date falls in the period. Release dates come from the store listing; newly discovered games are not counted as releases.",
        why: "A genre with many recent releases is getting more crowded.",
        interpret: "Compare the blue bar with the gray one for each genre.",
        limits: "Only games that appeared on a chart or store page we follow are counted — not every release in the stores. China stores rarely show release dates.",
        sources: SRC_CATALOG,
      }}>
      {() => <Q q={cur}>{() => (rows.length ? <><Bars data={rows} series={series} onPick={open} /><Legend items={series.map((s) => ({ name: s.name, color: s.color }))} /></> : <NotEnough>No releases in this period.</NotEnough>)}</Q>}
    </ChartCard>
  );
}

export { share };
