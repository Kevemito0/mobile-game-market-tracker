import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { analyticsApi } from "../lib/analytics";
import { api, type CatalogGame } from "../lib/data";
import { countryName, flag, genreName } from "../lib/format";
import { loadCatalog } from "../lib/profile";
import { useQuery } from "../lib/query";
import { KIND_LABEL, PLAY_COUNTRIES, installsShort } from "../pages/GooglePlay";
import { catalogName } from "./CatalogRow";
import { ChartCard, Legend, NotEnough } from "./viz/ChartCard";
import { Bars, HBars } from "./viz/charts";
import { genreColor, slot } from "./viz/palette";
import { Chips, ErrorBox, GameIcon, Loading } from "./ui";

const SRC = "Google Play collection pages and game details pages, collected by this project (editorial lists, not rankings).";

/** Google Play in the Countries page: Google's collections compared across countries. */
export function PlayCountries() {
  const [country, setCountry] = useState<string>("tr");
  const [other, setOther] = useState<string>("us");
  const all = useQuery("play:featured:all", () => api.playFeaturedAll(), { ttlMs: 5 * 60_000 });
  const cat = useQuery("catalog", () => loadCatalog(), { ttlMs: 5 * 60_000 });
  const byId = useMemo(() => new Map((cat.data ?? []).map((g) => [g.app_id, g])), [cat.data]);
  const rows = all.data ?? [];
  const inCountry = (c: string) => [...new Set(rows.filter((r) => r.country === c).map((r) => r.app_id))];
  const mine = inCountry(country);
  const countriesOf = useMemo(() => {
    const m = new Map<number, Set<string>>();
    for (const r of rows) { if (!m.has(r.app_id)) m.set(r.app_id, new Set()); m.get(r.app_id)!.add(r.country); }
    return m;
  }, [rows]);
  const play = useQuery(`play:apps:${country}:${mine.length}`, () => api.playApps(mine), { ttlMs: 5 * 60_000 });
  const appleP = { country, stores: ["apple_app_store"] };
  const apple = useQuery(`an:cg:${JSON.stringify(appleP)}`, () => analyticsApi.countryGames(appleP), { ttlMs: 5 * 60_000 });

  if (all.error && !all.data) return <ErrorBox error={all.error} retry={all.reload} />;
  if (!all.data) return <Loading rows={6} />;

  const name = (id: number) => { const g = byId.get(id); return g ? catalogName(g).main : `Game ${id}`; };
  const cols = [...new Map(rows.filter((r) => r.country === country).map((r) => [r.collection_id, r])).values()];
  const kinds = Object.keys(KIND_LABEL).map((k) => ({ k, n: cols.filter((c) => c.kind === k).length })).filter((x) => x.n);
  const known = mine.map((id) => byId.get(id)).filter((g): g is CatalogGame => !!g);
  const genres = new Map<string, number>();
  for (const g of known) if (g.normalized_genre) genres.set(g.normalized_genre, (genres.get(g.normalized_genre) ?? 0) + 1);
  const genreRows = [...genres.entries()].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value).slice(0, 10);
  const shared = mine.filter((id) => (countriesOf.get(id)?.size ?? 0) > 1);
  const exclusive = mine.filter((id) => (countriesOf.get(id)?.size ?? 0) === 1);
  const widest = [...mine].sort((a, b) => (countriesOf.get(b)?.size ?? 0) - (countriesOf.get(a)?.size ?? 0)).slice(0, 8);
  const theirs = new Set(inCountry(other));
  const both = mine.filter((id) => theirs.has(id)).length;
  const union = new Set([...mine, ...theirs]).size;
  const kindCmp = Object.keys(KIND_LABEL).map((k) => ({ name: KIND_LABEL[k as keyof typeof KIND_LABEL].label,
    a: rows.filter((r) => r.country === country && r.kind === k).length, b: rows.filter((r) => r.country === other && r.kind === k).length })).filter((x) => x.a || x.b);
  const withTwin = known.filter((g) => g.ios_twin);
  const appleIds = new Set((apple.data ?? []).map((r) => r.app_id));
  const twinOnChart = withTwin.filter((g) => appleIds.has(g.ios_twin!));
  const p = play.data ?? new Map();
  const cov = [
    { name: "Store details", value: mine.filter((id) => p.has(id)).length },
    { name: "Install range", value: mine.filter((id) => p.get(id)?.installs).length },
    { name: "Rating", value: mine.filter((id) => p.get(id)?.rating).length },
    { name: "Genre", value: known.filter((g) => g.normalized_genre).length },
    { name: "Release date", value: known.filter((g) => g.release_date).length },
    { name: "Verified iOS version", value: withTwin.length },
  ].map((x) => ({ ...x, value: mine.length ? Math.round((x.value / mine.length) * 100) : 0 }));

  return (
    <div className="space-y-4">
      <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1" role="group" aria-label="Country">
        {PLAY_COUNTRIES.map((c) => (
          <button key={c} onClick={() => setCountry(c)} aria-pressed={c === country}
            className={`shrink-0 rounded-full border px-3 py-1 text-sm ${c === country ? "border-accent bg-accent/12 font-semibold text-accent" : "border-line text-muted"}`}>
            {flag(c)} {countryName(c)}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 [&>*]:min-w-0">
        <ChartCard title={`Featured on Google Play in ${countryName(country)}`} subtitle={`${cols.length} collections · ${mine.length} games`}
          takeaway={mine.length ? { kind: "observed", text: <>{shared.length} of {mine.length} featured games ({Math.round((shared.length / mine.length) * 100)}%) are also featured in another country; {exclusive.length} appear only in {countryName(country)}'s collections in our data.</> }
            : { kind: "insufficient", text: "No Google Play collections collected for this country yet." }}
          table={{ columns: [{ key: "name", label: "Game" }, { key: "countries", label: "Countries featuring it", num: true }], rows: mine.map((id) => ({ name: name(id), countries: countriesOf.get(id)?.size ?? 0 })) }}
          explain={{
            shows: "Google's collections for this country and the games featured most widely across countries.",
            how: "A game counts once per country however many collections it is in. “Only here” means we saw it in no other country's collections — not that it is unavailable elsewhere.",
            why: "Games Google features in many countries have global reach; local-only features show what Google promotes to this market.",
            interpret: "Use the list to see which games get Google's attention here.",
            limits: "Editorial collections are chosen by Google; they are not a measure of popularity. Collections differ by country in number and type.",
            sources: SRC,
          }}>
          {() => (
            <div className="space-y-3 text-sm">
              <ul className="flex flex-wrap gap-1.5">{kinds.map((x) => <li key={x.k} className="rounded-full bg-sunken px-2.5 py-1 text-xs">{KIND_LABEL[x.k as keyof typeof KIND_LABEL].label}: {x.n}</li>)}</ul>
              <p className="text-xs font-semibold text-muted">Featured in the most countries</p>
              <ol className="space-y-1">{widest.map((id) => (
                <li key={id} className="flex min-w-0 items-center gap-2">
                  <GameIcon src={byId.get(id)?.icon} name={name(id)} size={24} />
                  <Link to={`/game/${id}`} className="min-w-0 truncate font-medium hover:text-accent">{name(id)}</Link>
                  <span className="ml-auto shrink-0 text-xs text-muted">{countriesOf.get(id)?.size} countries</span>
                </li>))}</ol>
              <Link to={`/rankings?store=google_play&country=${country}`} className="inline-block font-semibold text-accent">See every collection in Rankings →</Link>
            </div>
          )}
        </ChartCard>

        <ChartCard title="Genres of featured games" subtitle={countryName(country)}
          takeaway={genreRows[0] ? { kind: "observed", text: <>{genreName(genreRows[0].name)} is the most featured genre ({genreRows[0].value} of {known.filter((g) => g.normalized_genre).length} games with a known genre).</> } : { kind: "insufficient", text: "No genre data for these games yet." }}
          table={{ columns: [{ key: "name", label: "Genre" }, { key: "value", label: "Games", num: true }], rows: genreRows }}
          explain={{ shows: "Main genre of the games in this country's Google collections.", how: "Each game counted once, by its main genre from the Google Play details page.", why: "Shows which kinds of games Google promotes here.", interpret: "Longer bar = more featured games in that genre.", limits: "Games whose details page we have not collected yet have no genre and are left out.", sources: SRC }}>
          {() => (genreRows.length ? <HBars data={genreRows} color={genreColor} /> : <NotEnough>No genre data.</NotEnough>)}
        </ChartCard>

        <ChartCard title={`${countryName(country)} vs. ${countryName(other)}: Google's collections`}
          actions={<Chips label="Compare with" value={other} onChange={setOther} options={PLAY_COUNTRIES.filter((c) => c !== country).map((c) => ({ value: c, label: <>{flag(c)} {c.toUpperCase()}</> }))} />}
          takeaway={union ? { kind: "observed", text: <>{both} games are featured in both countries ({Math.round((both / union) * 100)}% of all games featured in either).</> } : null}
          table={{ columns: [{ key: "name", label: "Collection type" }, { key: "a", label: countryName(country), num: true }, { key: "b", label: countryName(other), num: true }], rows: kindCmp }}
          explain={{ shows: "How many places each kind of Google collection has in the two countries, and how many featured games they share.", how: "Places = games listed in collections of that kind. Overlap = games in both ÷ games in either.", why: "Shows whether Google promotes the same games in both markets.", interpret: "A low overlap means Google's picks are very local.", limits: "Collections are editorial; Google decides how many lists each country gets.", sources: SRC }}>
          {() => (kindCmp.length ? <><Bars data={kindCmp} series={[{ key: "a", name: countryName(country), color: slot(0) }, { key: "b", name: countryName(other), color: slot(1) }]} />
            <Legend items={[{ name: countryName(country), color: slot(0) }, { name: countryName(other), color: slot(1) }]} /></> : <NotEnough>No collections.</NotEnough>)}
        </ChartCard>

        <ChartCard title="Android and iOS overlap" subtitle={`Featured on Google Play in ${countryName(country)}`}
          takeaway={mine.length ? { kind: "observed", text: <>{withTwin.length} of {mine.length} featured games have a verified iOS version; {twinOnChart.length} of those are on {countryName(country)}'s App Store charts today.{country === "in" || country === "br" ? ` We do not collect App Store charts for ${countryName(country)}.` : ""}</> } : null}
          table={{ columns: [{ key: "name", label: "Game" }, { key: "ios", label: "Verified iOS version" }, { key: "chart", label: "On App Store chart here" }],
            rows: known.map((g) => ({ name: catalogName(g).main, ios: g.ios_twin ? "yes" : "not found", chart: g.ios_twin && appleIds.has(g.ios_twin) ? "yes" : "no" })) }}
          explain={{ shows: "How many games Google features here also exist on the App Store, and how many of those chart on the App Store in the same country.", how: "Uses verified cross-store links only (same app id, matching developer, title or website). An unverified game counts as “not found”, not as Android-only.", why: "Tells you whether the same games lead on both platforms in this market.", interpret: "A high share means the two platforms promote similar games.", limits: "iOS versions are looked up a little every day, so recent games may not be checked yet.", sources: `${SRC} App Store charts.` }}>
          {() => (
            <ul className="space-y-1 text-sm">{twinOnChart.slice(0, 8).map((g) => (
              <li key={g.app_id} className="flex min-w-0 items-center gap-2">
                <GameIcon src={g.icon} name={catalogName(g).main} size={24} />
                <Link to={`/game/${g.app_id}`} className="min-w-0 truncate font-medium hover:text-accent">{catalogName(g).main}</Link>
                <span className="ml-auto shrink-0 text-xs text-muted">{installsShort(p.get(g.app_id)?.installs)}</span>
              </li>))}
              {!twinOnChart.length && <li className="text-muted">None found yet.</li>}
            </ul>
          )}
        </ChartCard>

        <ChartCard title="Metadata coverage" subtitle={`${mine.length} featured games in ${countryName(country)}`}
          takeaway={mine.length ? { kind: "observed", text: <>Install range known for {cov[1].value}% and genre for {cov[3].value}% of featured games. Install ranges are worldwide totals, not downloads in {countryName(country)}.</> } : null}
          table={{ columns: [{ key: "name", label: "Detail" }, { key: "value", label: "% of featured games", num: true }], rows: cov }}
          explain={{ shows: "The share of this country's featured games for which we have each detail.", how: "Games with the detail ÷ all featured games in this country.", why: "Low coverage means the charts above describe only part of the list.", interpret: "Higher is better.", limits: "Details pages are collected gradually (up to 120 a day).", sources: SRC }}>
          {() => <HBars data={cov} color={() => slot(0)} unit="%" />}
        </ChartCard>
      </div>
    </div>
  );
}
