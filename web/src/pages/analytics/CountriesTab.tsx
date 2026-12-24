import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { analyticsApi, fmtPct, payload, share, type CountryGame, type Filters, type GenreCountry } from "../../lib/analytics";
import { api, type CatalogGame, type Chart } from "../../lib/data";
import { CHART_TYPE_NAMES, COUNTRY_NAMES, STORE_NAMES, date, flag, genreName } from "../../lib/format";
import { useQuery } from "../../lib/query";
import { ChartCard, InView, Legend, NotEnough } from "../../components/viz/ChartCard";
import { Bars, HBars } from "../../components/viz/charts";
import { GENRE_SLOTS, genreColor, slot } from "../../components/viz/palette";
import { WorldMap } from "../../components/viz/WorldMap";
import { Chips, GameIcon } from "../../components/ui";
import { COUNTRIES, Uses } from "../Analytics";
import { gameName, Q, SRC_RANKINGS, TabGrid, useCatalog, type TabProps } from "./shared";

const NO_GENRE = ["Unknown", "No genre data"];
const COMPARE = ["us", "de", "cn", "jp", "kr"];
const cname = (c: string) => COUNTRY_NAMES[c] ?? c.toUpperCase();

export default function CountriesTab({ f, set }: TabProps) {
  const country = f.country || "tr";
  const p = { ...payload(f), countries: undefined, genre: undefined };
  const all = useQuery(`an:gc:${JSON.stringify(p)}`, () => analyticsApi.genreByCountry(p), { ttlMs: 5 * 60_000 });
  const charts = useQuery("charts", () => api.charts(), { ttlMs: 10 * 60_000 });
  const places = (c: string) => (all.data ?? []).filter((r) => r.country === c).reduce((a, r) => a + r.games, 0) || null;
  return (
    <div className="space-y-4">
      <ChartCard title="Countries we cover" subtitle={<>Tap a country · <Uses f={f} keys={["store", "chart"]} /></>}
        takeaway={all.data ? { kind: "observed", text: <>{COUNTRIES.filter((c) => places(c)).length} countries have ranking charts in this selection. Selected: <b>{cname(country)}</b> with {places(country)?.toLocaleString("en-US") ?? 0} chart places on the latest day.</> } : null}
        table={{ columns: [{ key: "country", label: "Country" }, { key: "places", label: "Chart places (latest day)", num: true }], rows: COUNTRIES.map((c) => ({ country: cname(c), places: places(c) ?? 0 })) }}
        explain={{
          shows: "The countries this project collects, coloured by how many chart places we observed there on the latest day.",
          how: "Sum of all positions on the matching ranking charts of each country, latest collected day. Gray countries are not collected.",
          why: "Shows where our data is deep and where it is thin, before comparing countries.",
          interpret: "Darker = more chart places (more charts or longer charts), not a bigger market.",
          limits: "India and Brazil have Google Play editorial pages only (no rankings we may collect), so they show no chart places. China combines the App Store and three separate China Android stores.",
          sources: SRC_RANKINGS,
        }}>
        {() => <Q q={all} h={260}>{() => <WorldMap value={places} selected={country} onPick={(c) => set("country", c)} label={cname} />}</Q>}
      </ChartCard>
      <Chips label="Country" value={country} onChange={(c) => set("country", c)} options={COUNTRIES.map((c) => ({ value: c, label: <>{flag(c)} {c.toUpperCase()}</> }))} />
      <CountryPanel f={f} country={country} all={all.data} charts={charts.data} />
      <InView><Compare all={all.data} charts={charts.data} /></InView>
    </div>
  );
}

function genreShares(rows: GenreCountry[], c: string) {
  const mine = rows.filter((r) => r.country === c && !NO_GENRE.includes(r.genre));
  const t = mine.reduce((a, r) => a + r.games, 0);
  const m = new Map<string, number>();
  for (const r of mine) m.set(r.genre, (m.get(r.genre) ?? 0) + r.games);
  return { total: t, share: (g: string) => (t ? (m.get(g) ?? 0) / t : null), list: [...m.entries()].map(([genre, games]) => ({ genre, games, share: games / (t || 1) })).sort((a, b) => b.games - a.games) };
}

function CountryPanel({ f, country, all, charts }: { f: Filters; country: string; all: GenreCountry[] | undefined; charts: Chart[] | undefined }) {
  const nav = useNavigate();
  const p = { country, ...(f.store ? { stores: [f.store] } : {}) };
  const games = useQuery(`an:cg:${JSON.stringify(p)}`, () => analyticsApi.countryGames(p), { ttlMs: 5 * 60_000 });
  const cat = useCatalog();
  const byId = useMemo(() => new Map((cat.data ?? []).map((g) => [g.app_id, g])), [cat.data]);
  const rows = (games.data ?? []).filter((r) => !f.chart || r.chart_type === f.chart);
  const g = genreShares(all ?? [], country);
  // all other countries pooled, for local characteristics
  const others = (all ?? []).filter((r) => r.country !== country && !NO_GENRE.includes(r.genre) && r.store_id === "apple_app_store");
  const othersTotal = others.reduce((a, r) => a + r.games, 0);
  const otherShare = (genre: string) => (othersTotal ? others.filter((r) => r.genre === genre).reduce((a, r) => a + r.games, 0) / othersTotal : null);
  const gApple = genreShares((all ?? []).filter((r) => r.store_id === "apple_app_store"), country);
  const local = gApple.list.filter((x) => x.games >= 5).map((x) => ({ genre: x.genre, diff: (x.share - (otherShare(x.genre) ?? 0)) * 100 })).sort((a, b) => b.diff - a.diff);
  const distinct = [...new Set(rows.map((r) => r.app_id))];
  const shared = distinct.filter((id) => rows.find((r) => r.app_id === id)!.other_countries > 0);
  const newRel = distinct.map((id) => byId.get(id)).filter((x): x is CatalogGame => !!x && !!x.release_date && x.release_date >= f.from && x.release_date <= f.to);
  const mineCharts = (charts ?? []).filter((c) => c.country === country && c.active);
  const top = (type: string) => rows.filter((r) => r.chart_type === type && r.store_id === "apple_app_store").sort((a, b) => a.rank - b.rank).slice(0, 10);
  const name = (id: number) => { const x = byId.get(id); return x ? gameName(x) : `Game ${id}`; };
  return (
    <TabGrid>
      <ChartCard title={`Top genres in ${cname(country)}`} subtitle={<Uses f={f} keys={["store", "chart"]} />}
        takeaway={all ? (g.list[0] ? { kind: "observed", text: <>{genreName(g.list[0].genre)} leads with {fmtPct(g.list[0].share)} of chart places, followed by {g.list.slice(1, 3).map((x) => `${genreName(x.genre)} (${fmtPct(x.share)})`).join(" and ")}.</> }
          : { kind: "insufficient", text: `No ranking charts for ${cname(country)} in this selection.` }) : null}
        table={{ columns: [{ key: "genre", label: "Genre" }, { key: "games", label: "Chart places", num: true }, { key: "share", label: "Share" }], rows: g.list.map((x) => ({ ...x, share: fmtPct(x.share, 1) })) }}
        explain={{
          shows: `Genres of the games on ${cname(country)}'s ranking charts on the latest day.`,
          how: "Chart places per genre ÷ all chart places with a known genre.",
          why: "The genre mix of a market tells you what its players pick most.",
          interpret: "Tap a bar to see that genre's games.",
          limits: "Chart places, not revenue or downloads. Games without genre data are left out.",
          sources: SRC_RANKINGS,
        }}>
        {() => (all ? (g.list.length ? <HBars data={g.list.slice(0, 10).map((x) => ({ name: x.genre, value: Math.round(x.share * 1000) / 10 }))} color={genreColor} unit="%" onPick={(x) => nav(`/genres/${encodeURIComponent(x)}`)} /> : <NotEnough>No charts here.</NotEnough>) : <div className="h-56 animate-pulse rounded-xl bg-sunken" />)}
      </ChartCard>

      <ChartCard title={`Top games in ${cname(country)} at our last reading`} subtitle="App Store Top Free and Top Grossing, first 10"
        takeaway={games.data ? (rows.length ? { kind: "observed", text: <>{distinct.length} different games are on {cname(country)}'s charts; {shared.length} ({fmtPct(share(shared.length, distinct.length))}) are also on a chart in another country today.</> }
          : { kind: "insufficient", text: "No chart games here in this selection." }) : null}
        table={{ columns: [{ key: "chart", label: "Chart" }, { key: "rank", label: "Rank", num: true }, { key: "name", label: "Game" }, { key: "genre", label: "Genre" }, { key: "other_countries", label: "Other countries", num: true }],
          rows: rows.map((r) => ({ chart: r.chart_id, rank: r.rank, name: name(r.app_id), genre: r.genre, other_countries: r.other_countries })) }}
        explain={{
          shows: "The ten highest positions on the App Store Top Free and Top Grossing charts, with how many other countries list the same game.",
          how: "Latest collected day. “Also in N countries” counts other countries where the same App Store game is on a ranking chart that day.",
          why: "Separates global hits from local favourites.",
          interpret: "A game with 0 other countries is, in our data, local to this market.",
          limits: "Top Grossing is a ranking order, not revenue. Google Play has no rankings we may collect.",
          sources: SRC_RANKINGS,
        }}>
        {() => <Q q={games}>{() => (
          <div className="grid gap-4 sm:grid-cols-2">
            {["top_free", "top_grossing"].map((t) => (
              <div key={t} className="min-w-0">
                <p className="mb-1 text-xs font-semibold text-muted">{CHART_TYPE_NAMES[t]}</p>
                {top(t).length ? <ol className="space-y-1 text-sm">{top(t).map((r) => (
                  <li key={r.app_id} className="flex min-w-0 items-center gap-2">
                    <span className="w-5 shrink-0 text-right text-xs tabular-nums text-muted">{r.rank}</span>
                    <GameIcon src={byId.get(r.app_id)?.icon} name={name(r.app_id)} size={24} />
                    <Link to={`/game/${r.app_id}`} className="min-w-0 truncate font-medium hover:text-accent">{name(r.app_id)}</Link>
                    <span className="ml-auto shrink-0 text-[11px] text-muted" title="Other countries with this game on a chart that day">{r.other_countries ? `+${r.other_countries}` : "local"}</span>
                  </li>))}</ol> : <p className="text-sm text-muted">Not collected here.</p>}
              </div>
            ))}
          </div>
        )}</Q>}
      </ChartCard>

      <ChartCard title={`What stands out in ${cname(country)}`} subtitle="App Store charts compared with all other covered countries"
        takeaway={all ? (local.length ? { kind: "inferred", text: <>Compared with the other countries, {genreName(local[0].genre)} is {local[0].diff >= 0 ? "more" : "less"} common here ({local[0].diff >= 0 ? "+" : ""}{local[0].diff.toFixed(1)} percentage points){local.length > 1 && local[local.length - 1].diff < 0 ? <>, and {genreName(local[local.length - 1].genre)} is less common ({local[local.length - 1].diff.toFixed(1)} points)</> : null}.</> }
          : { kind: "insufficient", text: "Not enough App Store chart data for this country." }) : null}
        table={{ columns: [{ key: "genre", label: "Genre" }, { key: "diff", label: "Difference (points)", num: true }], rows: local.map((x) => ({ genre: x.genre, diff: Math.round(x.diff * 10) / 10 })) }}
        explain={{
          shows: "Genres that take a noticeably bigger or smaller share of this country's App Store charts than in the other covered countries together.",
          how: "Share here minus the pooled share in all other countries (App Store charts, latest day). Genres with fewer than 5 chart places are left out.",
          why: "Points to local tastes worth checking before launching in this market.",
          interpret: "Positive = more common here than elsewhere. This is an observed difference, not an explanation of why.",
          limits: "Countries have different chart sets; Japan and Korea have only Top Free and Top Grossing.",
          sources: SRC_RANKINGS,
        }}>
        {() => (local.length ? <Bars data={local.slice(0, 5).concat(local.slice(-3).filter((x) => !local.slice(0, 5).includes(x))).map((x) => ({ name: x.genre, diff: Math.round(x.diff * 10) / 10 }))}
          series={[{ key: "diff", name: "Difference (points)", color: slot(0) }]} yLabel={(v) => `${v > 0 ? "+" : ""}${v}`} /> : <NotEnough>Not enough data.</NotEnough>)}
      </ChartCard>

      <ChartCard title={`Data we have for ${cname(country)}`} subtitle="Chart appearances, new releases and coverage"
        takeaway={charts && games.data ? { kind: "observed", text: <>{mineCharts.filter((c) => c.is_ranking).length} ranking charts and {mineCharts.filter((c) => !c.is_ranking).length} other lists; {rows.length.toLocaleString("en-US")} chart appearances by {distinct.length} games; {newRel.length} of them were released in this period.</> } : null}
        explain={{
          shows: "Which stores and lists we collect for this country, how many chart appearances we saw, and recent releases among them.",
          how: "Lists our active collections for the country and counts chart appearances on the newest day.",
          why: "Coverage differences explain many differences between countries.",
          interpret: "Compare countries only on lists both have.",
          limits: "Google Play: editorial collections only (featured, new, pre-registration); its popularity charts cannot be collected under its robots rules. Install ranges on Google Play are worldwide, not per country.",
          sources: "Our collection catalog.",
        }}>
        {() => (
          <div className="space-y-3 text-sm">
            <ul className="space-y-1">
              {["apple_app_store", "google_play", "taptap_cn", "xiaomi_cn", "9game_cn"].map((s) => {
                const cs = mineCharts.filter((c) => c.store_id === s);
                if (!cs.length && !(s === "google_play" && country !== "cn")) return null;
                return (
                  <li key={s} className="flex flex-wrap gap-x-2">
                    <b>{STORE_NAMES[s]}</b>
                    <span className="text-muted">{cs.length ? [...new Set(cs.map((c) => CHART_TYPE_NAMES[c.chart_type] ?? c.chart_label ?? c.chart_type))].join(", ") : "Not collected"}{s === "google_play" && cs.length ? " (editorial lists, not rankings)" : ""}</span>
                  </li>
                );
              })}
            </ul>
            {newRel.length > 0 && <div><p className="text-xs font-semibold text-muted">Released in this period and on a chart here</p>
              <ul className="mt-1 space-y-0.5">{newRel.slice(0, 6).map((x) => <li key={x.app_id} className="truncate"><Link to={`/game/${x.app_id}`} className="font-medium hover:text-accent">{gameName(x)}</Link> <span className="text-xs text-muted">{date(x.release_date)}</span></li>)}</ul></div>}
            <Link to="/explorer" className="inline-block font-semibold text-accent">Compare the same list across countries →</Link>
          </div>
        )}
      </ChartCard>
    </TabGrid>
  );
}

function Compare({ all, charts }: { all: GenreCountry[] | undefined; charts: Chart[] | undefined }) {
  const [other, setOther] = useState("us");
  const pTr = { country: "tr", stores: ["apple_app_store"] }, pO = { country: other, stores: ["apple_app_store"] };
  const tr = useQuery(`an:cg:${JSON.stringify(pTr)}`, () => analyticsApi.countryGames(pTr), { ttlMs: 5 * 60_000 });
  const ot = useQuery(`an:cg:${JSON.stringify(pO)}`, () => analyticsApi.countryGames(pO), { ttlMs: 5 * 60_000 });
  const apple = (all ?? []).filter((r) => r.store_id === "apple_app_store");
  const a = genreShares(apple, "tr"), b = genreShares(apple, other);
  const genres = [...GENRE_SLOTS].filter((g) => a.share(g) || b.share(g));
  const data = genres.map((g) => ({ name: g, tr: Math.round((a.share(g) ?? 0) * 1000) / 10, other: Math.round((b.share(g) ?? 0) * 1000) / 10 }));
  const types = (c: string) => new Set((charts ?? []).filter((x) => x.country === c && x.store_id === "apple_app_store" && x.is_ranking && x.active).map((x) => x.chart_type));
  const tA = types("tr"), tB = types(other);
  const common = [...tA].filter((t) => tB.has(t));
  const ids = (rows: CountryGame[] | undefined) => new Set((rows ?? []).filter((r) => common.includes(r.chart_type)).map((r) => r.app_id));
  const sA = ids(tr.data), sB = ids(ot.data);
  const both = [...sA].filter((x) => sB.has(x)).length;
  const jacc = share(both, new Set([...sA, ...sB]).size);
  const gap = data.map((d) => ({ g: d.name, d: d.tr - d.other })).sort((x, y) => Math.abs(y.d) - Math.abs(x.d))[0];
  const series = [{ key: "tr", name: "Türkiye", color: slot(0) }, { key: "other", name: cname(other), color: slot(1) }];
  return (
    <ChartCard title={`Türkiye vs. ${cname(other)}`} subtitle="App Store ranking charts both countries have, latest day"
      actions={<Chips label="Compare with" value={other} onChange={setOther} options={COMPARE.map((c) => ({ value: c, label: <>{flag(c)} {c.toUpperCase()}</> }))} />}
      takeaway={tr.data && ot.data && all ? { kind: "observed", text: <>{both} games are on both countries' charts ({fmtPct(jacc)} overlap of all games on either side).{gap ? <> Biggest genre gap: {genreName(gap.g)}, {gap.d >= 0 ? "more" : "less"} common in Türkiye by {Math.abs(gap.d).toFixed(1)} points.</> : null}</> } : null}
      table={{ columns: [{ key: "name", label: "Genre" }, { key: "tr", label: "Türkiye %", num: true }, { key: "other", label: `${cname(other)} %`, num: true }], rows: data }}
      explain={{
        shows: `Genre shares on Türkiye's and ${cname(other)}'s App Store charts side by side, and how many games the two have in common.`,
        how: `Overlap uses only the chart types both countries have (${common.map((t) => CHART_TYPE_NAMES[t]).join(", ") || "none"}): games on both ÷ games on either. Genre shares use each country's own charts.`,
        why: "Shows whether a game that works in one market is likely to meet familiar competition in the other.",
        interpret: "Bars of similar height = similar taste; a low overlap = very different top games.",
        limits: `Coverage differs: Türkiye has ${[...tA].map((t) => CHART_TYPE_NAMES[t]).join(", ")}; ${cname(other)} has ${[...tB].map((t) => CHART_TYPE_NAMES[t]).join(", ")}.${other === "cn" ? " China's App Store is only part of China; its Android stores are separate markets and are not used here." : ""}`,
        sources: SRC_RANKINGS,
      }}>
      {() => <Q q={ot}>{() => (data.length ? <><Bars data={data} series={series} yLabel={(v) => `${v}%`} /><Legend items={series.map((s) => ({ name: s.name, color: s.color }))} /></> : <NotEnough>No common data.</NotEnough>)}</Q>}
    </ChartCard>
  );
}
