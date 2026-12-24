import { SourceButton } from "../components/SourceInspector";
import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, type AppMeta, type CrossStoreGame, type FeaturedRow, type PlayApp } from "../lib/data";
import { useAsync, useRef_ } from "../lib/hooks";
import { chartTypeName, countryName, dateTime, flag, genreName, pct } from "../lib/format";
import { GameRow, GameTile } from "../components/GameRow";
import { Badge, Card, Chips, Empty, Help, Load, Note, Page, Section } from "../components/ui";

export const PLAY_COUNTRIES = ["tr", "us", "gb", "de", "fr", "es", "it", "jp", "kr", "in", "br"] as const;

export const KIND_LABEL: Record<FeaturedRow["kind"], { label: string; tone: "info" | "ok" | "warn" | "neutral"; help: string }> = {
  pre_registration: { label: "Not released yet", tone: "warn", help: "Google's pre-registration list: games you can sign up for before they launch." },
  early_access: { label: "Open beta", tone: "info", help: "Games in early access or open beta on Google Play." },
  live_events: { label: "Live events", tone: "ok", help: "Games running an in-game event, picked by Google." },
  made_in_country: { label: "Google's local pick", tone: "info", help: "Google's own 'Made in…' or 'Homegrown' collection. This is Google's label; we do not check or infer where a studio is based." },
  new: { label: "New", tone: "ok", help: "A collection of new games picked by Google." },
  editorial: { label: "Editors' list", tone: "neutral", help: "A list chosen by Google's editors or its store algorithms." },
};

/** "500,000,000+" -> "500M+" ; keeps the + : it is a lower bound. */
export function installsShort(s: string | null | undefined): string {
  if (!s) return "—";
  const n = Number(s.replace(/[^0-9]/g, ""));
  if (!n) return s;
  const f = (v: number, u: string) => `${v % 1 ? v.toFixed(1) : v}${u}+`;
  return n >= 1e9 ? f(n / 1e9, "B") : n >= 1e6 ? f(n / 1e6, "M") : n >= 1e3 ? f(n / 1e3, "K") : `${n}+`;
}

export function PlayLimitsNote() {
  return (
    <Note>
      Google Play does not publish its Top Free / Top Grossing / Top Paid charts in a way we are allowed to collect
      (the chart data loads from a part of the site that blocks automated access, and Google has no public charts API).
      So there are <strong>no Google Play rankings</strong> here. What you see are Google's own editorial lists, in the
      order the store shows them, plus each game's store details. Install counts are Google's published ranges
      (for example “10M+” means at least 10 million).
    </Note>
  );
}

export default function GooglePlay() {
  const [params, setParams] = useSearchParams();
  const country = (params.get("country") ?? "tr") as (typeof PLAY_COUNTRIES)[number];
  const tab = params.get("tab") ?? "lists";
  const set = (k: string, v: string) => { const p = new URLSearchParams(params); p.set(k, v); setParams(p, { replace: true }); };

  return (
    <Page title={<span><span aria-hidden="true">▶️ </span>Google Play</span>}
      subtitle="Google's game lists by country, store details, and how Android compares with iOS.">
      <Card>
        <div className="space-y-3">
          <Chips label="Section" value={tab} onChange={(v) => set("tab", v)} options={[
            { value: "lists", label: "Google's lists" }, { value: "compare", label: "Android vs iOS" }]} />
          <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1" role="group" aria-label="Country">
            {PLAY_COUNTRIES.map((c) => (
              <button key={c} onClick={() => set("country", c)} aria-pressed={c === country}
                className={`shrink-0 rounded-full border px-3 py-1 text-sm ${c === country ? "border-accent bg-accent/12 font-semibold text-accent" : "border-line text-muted"}`}>
                {flag(c)} {countryName(c)}
              </button>
            ))}
          </div>
        </div>
      </Card>
      {tab === "lists" ? <Lists country={country} /> : <Compare country={country} />}
      <PlayLimitsNote />
    </Page>
  );
}

export function Lists({ country, kinds }: { country: string; kinds?: FeaturedRow["kind"][] }) {
  const [view, setView] = useState<"list" | "grid">("list");
  const q = useAsync(async () => {
    const rows = await api.playFeatured(country);
    const ids = rows.map((r) => r.app_id);
    const [meta, play] = await Promise.all([api.meta(ids), api.playApps(ids)]);
    return { rows, meta, play };
  }, [country]);

  return (
    <Load q={q} rows={8} empty={(d) => d.rows.length ? null : (
      <Empty icon="⏳" title={`No Google Play lists for ${countryName(country)} yet`}>
        Google Play collection was added recently. Lists appear after the next daily collection (03:17 UTC).
      </Empty>)}>
      {(d) => {
        const cols = [...new Map(d.rows.map((r) => [r.collection_id, r])).values()].filter((c) => !kinds || kinds.includes(c.kind));
        return (
          <>
            <div className="flex items-center justify-between gap-2 px-1 text-xs text-muted">
              <span>Lists seen {dateTime(d.rows[0].collected_at)} · {cols.length} lists</span>
              <Chips label="View" value={view} onChange={setView} options={[{ value: "list", label: "List" }, { value: "grid", label: "Grid" }]} />
            </div>
            {cols.map((c) => {
              const items = d.rows.filter((r) => r.collection_id === c.collection_id);
              const k = KIND_LABEL[c.kind];
              return (
                <Card key={c.collection_id} pad={false} title={
                  <span className="flex flex-wrap items-center gap-2">
                    <span>{c.title}</span><Badge tone={k.tone}>{k.label}</Badge><Help>{k.help} The order is the store's display order, not a ranking.</Help>
                    <span className="ml-auto"><SourceButton target={{ kind: "editorial", title: c.title, country: countryName(c.country), url: `https://play.google.com/store/apps/category/GAME?gl=${c.country.toUpperCase()}`, collectedAt: c.collected_at }} /></span>
                  </span>}
                  footer={c.subtitle ?? undefined}>
                  {view === "grid" ? (
                    <ul className="grid grid-cols-2 gap-3 p-3 min-[420px]:grid-cols-3 sm:grid-cols-4 lg:grid-cols-6">
                      {items.map((r) => <GameTile key={r.position} appId={r.app_id} name={r.name ?? r.store_app_id} meta={d.meta.get(r.app_id)} />)}
                    </ul>
                  ) : (
                    <ul className="p-2">
                      {items.map((r) => {
                        const p = d.play.get(r.app_id);
                        return <GameRow key={r.position} appId={r.app_id} name={p?.name ?? r.name ?? r.store_app_id} meta={d.meta.get(r.app_id)}
                          sub={playSub(p, c.kind)} />;
                      })}
                    </ul>
                  )}
                </Card>
              );
            })}
          </>
        );
      }}
    </Load>
  );
}

function playSub(p: PlayApp | undefined, kind?: FeaturedRow["kind"]): string | undefined {
  if (!p) return kind === "pre_registration" ? "Not released yet" : undefined;
  const bits = [p.genre, p.installs ? `${installsShort(p.installs)} installs` : kind === "pre_registration" ? "not released yet" : null,
    p.rating ? `★ ${p.rating.toFixed(1)}` : null, p.release_date ? `out ${p.release_date.slice(0, 4)}` : null];
  return bits.filter(Boolean).join(" · ") || undefined;
}

// --- Android vs iOS ----------------------------------------------------------------------

function Compare({ country }: { country: string }) {
  const { chartById } = useRef_();
  const types = ["top_free", "top_grossing"].filter((t) => chartById.has(`apple_app_store:${country}:${t}`));
  const q = useAsync(async () => {
    const [coverage, pairs] = await Promise.all([api.playCoverage(), api.crossStoreAll()]);
    const ids = types.map((t) => `apple_app_store:${country}:${t}`);
    const entries = ids.length ? await api.latestEntriesFor(ids) : [];
    const appleIds = entries.filter((e) => e.rank <= 50).map((e) => e.app_id);
    const byApple = new Map(pairs.map((p) => [p.apple_app_id, p]));
    const meta = await api.meta(appleIds);
    return { coverage, pairs, entries, byApple, meta };
  }, [country, types.join()]);

  return (
    <Load q={q} rows={8}>
      {(d) => (
        <>
          <CoverageCard d={d} country={country} types={types} />
          {types.length > 0 && <TopWithPlay d={d} country={country} types={types} />}
          <GenreLabels pairs={d.pairs} />
        </>
      )}
    </Load>
  );
}

type CmpData = { coverage: Awaited<ReturnType<typeof api.playCoverage>>; pairs: CrossStoreGame[];
  entries: Awaited<ReturnType<typeof api.latestEntriesFor>>; byApple: Map<number, CrossStoreGame>; meta: Map<number, AppMeta> };

function CoverageCard({ d, country, types }: { d: CmpData; country: string; types: string[] }) {
  // Google Play is not available in mainland China: China's App Store lists are left out
  const rows = d.coverage.filter((c) => c.country !== "cn" && (c.chart_type === "top_free" || c.chart_type === "top_grossing"))
    .sort((a, b) => Number(b.country === country) - Number(a.country === country) || a.country.localeCompare(b.country) || a.chart_type.localeCompare(b.chart_type));
  return (
    <Section title={<span className="flex items-center gap-2">Which iOS hits are also on Google Play <Help>For our newest App Store lists: how many games we have looked up on Google Play so far, and how many have a verified Android version (same app id on both stores plus a matching developer, title or website). Games not looked up yet are not counted as missing. This compares availability, not rankings.</Help></span>}
      hint="App Store lists only: Google Play has no collectable rankings.">
      <Card pad={false}>
        {rows.length === 0 ? <div className="p-4"><Empty icon="⏳" title="No lookups yet">Android versions are looked up a little every day, best-ranked iOS games first.</Empty></div> : (
          <ul className="divide-y divide-line">
            {rows.map((r) => {
              const share = r.looked_up ? r.on_play_verified / r.looked_up : null;
              return (
                <li key={r.chart_id} className={`space-y-1 px-4 py-2.5 text-sm ${r.country === country ? "bg-accent/6" : ""}`}>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="min-w-0 truncate">{flag(r.country)} {countryName(r.country)} <span className="text-muted">· {chartTypeName(r.chart_type)}</span></span>
                    <span className="shrink-0 font-semibold tabular-nums">{share === null ? "—" : pct(share)}</span>
                  </div>
                  <span className="block h-2 overflow-hidden rounded-full bg-sunken"><span className="block h-full bg-accent" style={{ width: `${(share ?? 0) * 100}%` }} /></span>
                  <span className="block text-xs text-muted">{r.on_play_verified} of {r.looked_up} looked up have a verified Android version{r.looked_up < r.games ? ` · ${r.games - r.looked_up} still to check` : ""}</span>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
      {types.length === 0 && <Note>{countryName(country)} has no App Store lists in our data, so there is nothing to compare here.</Note>}
    </Section>
  );
}

function TopWithPlay({ d, country, types }: { d: CmpData; country: string; types: string[] }) {
  const [type, setType] = useState(types[0]);
  const rows = d.entries.filter((e) => e.chart_id === `apple_app_store:${country}:${type}` && e.rank <= 50).sort((a, b) => a.rank - b.rank);
  return (
    <Section title={`App Store ${countryName(country)} top 50, with Google Play details`}
      hint="Install ranges are Google's published lower bounds, worldwide.">
      <Card pad={false} title={<Chips label="List" value={type} onChange={setType} options={types.map((t) => ({ value: t, label: chartTypeName(t) }))} />}>
        <ul className="p-2">
          {rows.map((e) => {
            const p = d.byApple.get(e.app_id);
            const sub = p ? `On Google Play · ${installsShort(p.installs)} installs${p.play_rating ? ` · ★ ${p.play_rating.toFixed(1)}` : ""}${p.play_genre ? ` · ${p.play_genre}` : ""}`
              : "No verified Google Play version (yet)";
            return <GameRow key={e.rank} appId={e.app_id} rank={e.rank} name={e.name ?? e.store_app_id} meta={d.meta.get(e.app_id)} sub={sub} source={{ kind: "rank", chartId: e.chart_id, appId: e.app_id, name: e.name ?? undefined, rank: e.rank }}
              right={p ? <Badge tone="ok">Android</Badge> : undefined} />;
          })}
        </ul>
      </Card>
    </Section>
  );
}

function GenreLabels({ pairs }: { pairs: CrossStoreGame[] }) {
  const rows = useMemo(() => {
    const m = new Map<string, { apple: string; play: string; n: number }>();
    for (const p of pairs) {
      if (!p.apple_genre || !p.play_genre) continue;
      const k = `${p.apple_genre}→${p.play_genre}`;
      const x = m.get(k) ?? { apple: p.apple_genre, play: p.play_genre, n: 0 };
      x.n++; m.set(k, x);
    }
    return [...m.values()].sort((a, b) => b.n - a.n).slice(0, 15);
  }, [pairs]);
  const installs = useMemo(() => {
    const byGenre = new Map<string, number[]>();
    for (const p of pairs) if (p.play_genre && p.installs_min) byGenre.set(p.play_genre, [...(byGenre.get(p.play_genre) ?? []), p.installs_min]);
    return [...byGenre.entries()].map(([g, v]) => ({ g, n: v.length, median: [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)] }))
      .filter((x) => x.n >= 3).sort((a, b) => b.n - a.n).slice(0, 12);
  }, [pairs]);
  if (!pairs.length) return null;
  return (
    <Section title="Genres on both stores" hint={`${pairs.length} games with a verified Android and iOS version.`}>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={<span className="flex items-center gap-2">How the two stores label the same game <Help>Each store uses its own categories. The same game can be “Puzzle” on the App Store and “Casual” on Google Play. We keep both labels as the stores give them.</Help></span>}>
          <ul className="space-y-1.5 text-sm">
            {rows.map((r) => (
              <li key={`${r.apple}${r.play}`} className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate">{genreName(r.apple)} <span className="text-muted">(iOS)</span> → {r.play} <span className="text-muted">(Play)</span></span>
                <span className="font-semibold tabular-nums">{r.n}</span>
              </li>
            ))}
          </ul>
        </Card>
        <Card title={<span className="flex items-center gap-2">Typical Google Play installs by genre <Help>Middle value (median) of Google's published install range for the verified games in each Play category, only where we have at least 3 games. A lower bound, not a download count; it only covers games that also chart on iOS.</Help></span>}>
          {installs.length === 0 ? <p className="text-sm text-muted">Not enough verified games yet (at least 3 per genre).</p> : (
            <ul className="space-y-1.5 text-sm">
              {installs.map((x) => (
                <li key={x.g} className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate">{x.g}</span>
                  <span className="text-xs text-muted">{x.n} games</span>
                  <span className="w-16 text-right font-semibold tabular-nums">{installsShort(String(x.median))}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      <p className="px-1 text-xs text-muted">Want to check a pair yourself? Open a game: its page shows both store listings and why they were matched. <Link className="text-accent" to="/guide">How matching works</Link>.</p>
    </Section>
  );
}
