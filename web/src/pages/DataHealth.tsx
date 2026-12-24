import { useState } from "react";
import { Link } from "react-router-dom";
import { byDay, COV_FIELDS, daysUntil, GAP_TEXT, healthApi, HOST_NAME, pilotAdvice, projectBytes, share, type CovRow, type Facet, type HealthReport } from "../lib/health";
import { useQuery } from "../lib/query";
import { ago, bytes, countryName, date, num, storeName } from "../lib/format";
import { Badge, Card, Empty, Help, Load, Note, Page, Progress, Section, Select, Stat } from "../components/ui";
import { ChartCard, InView, Legend, NotEnough } from "../components/viz/ChartCard";
import { Bars, Heatmap, Lines } from "../components/viz/charts";

const PATHS = ["ranking", "new_release", "genre_list", "editorial", "cross_store", "similar", "developer_catalogue"];
const pathColor = (k: string) => { const i = PATHS.indexOf(k); return i < 0 ? "var(--s-other)" : `var(--s${i + 1})`; };
const order = (k: string) => { const i = PATHS.indexOf(k); return i < 0 ? 99 : i; };
const LANG: Record<string, string> = { none: "No description", und: "Not recognised", en: "English", tr: "Turkish", zh: "Chinese (simplified)", "zh-Hans": "Chinese (simplified)", "zh-Hant": "Chinese (traditional)", ja: "Japanese", ko: "Korean", de: "German", fr: "French", es: "Spanish", it: "Italian", pt: "Portuguese" };
const FACETS: { value: Facet; label: string }[] = [
  { value: "store", label: "Store" }, { value: "country", label: "Country" }, { value: "genre", label: "Genre" }, { value: "subgenre", label: "Subgenre" }, { value: "mechanic", label: "Mechanic" }, { value: "setting", label: "Theme" },
  { value: "core_loop", label: "Core loop" }, { value: "developer", label: "Largest developers" }, { value: "release_year", label: "Release year" }, { value: "age", label: "Age of the game" }, { value: "language", label: "Text language" }, { value: "ranking", label: "Ranking status" }, { value: "cohort", label: "How we found it" },
];
const LEVEL = { ok: ["Plenty of room", "ok"], notice: ["Keep an eye on it", "info"], warning: ["Extra discovery paused", "warn"], high: ["Nearly full", "bad"], critical: ["Full soon", "bad"] } as const;
const GATES: [string, string][] = [["movement", "Weekly movement"], ["direction", "Direction of a trend"], ["cusum", "Turning points"], ["saturation", "Saturated markets"], ["forecast", "Forecast test"], ["adoption_curve", "Adoption curve"], ["seasonality", "Seasonal patterns"]];
const ADVICE = { waiting: ["Needs a second reading", "neutral"], continue: ["Continue", "ok"], reduce: ["Read less often", "warn"], stop: ["Stop", "bad"] } as const;

export default function DataHealth() {
  const q = useQuery("health", () => healthApi.report());
  return (
    <Page title="Data health" subtitle="How complete our data is, what is missing, and what that means for the results." actions={<Link to="/status" className="btn">Today's collection</Link>}>
      <Load q={q} empty={(d) => (d ? null : <Empty title="No report yet">It is written once a day, after the daily collection.</Empty>)}>
        {(d) => <Report r={d!.report} at={d!.computed_at} />}
      </Load>
    </Page>
  );
}

function Report({ r, at }: { r: HealthReport; at: string }) {
  const t = r.totals, st = r.storage;
  const label = (k: string) => r.cohorts.find((c) => c.cohort === k)?.label ?? "Other";
  return (
    <>
      <p className="text-sm text-muted">Calculated {ago(at)}.</p>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Games" value={num(t.games)} hint={`${num(t.listings)} store pages; a game in two stores counts once`} />
        <Stat label="With a description" value={`${share(["", t.listings, t.descriptions] as CovRow, 2) ?? 0}%`} hint={`${num(t.descriptions)} of ${num(t.listings)} store pages`} />
        <Stat label="With known traits" value={`${t.classified_pct ?? 0}%`} hint="two independent signs, or the store itself" />
        <Stat label="Database space" value={`${st.pct}%`} tone={LEVEL[st.level][1] === "info" ? undefined : LEVEL[st.level][1] as "ok" | "warn" | "bad"} hint={LEVEL[st.level][0]} />
      </div>

      <Section title="What to fix first" hint="Biggest gaps on top. The order follows how much each gap holds back the results.">
        <ol className="space-y-2">
          {(r.gaps ?? []).slice(0, 6).map((g, i) => {
            const x = GAP_TEXT[g.key] ?? { title: g.key, text: "" };
            return (
              <li key={g.key} className="flex gap-3 rounded-2xl border border-line bg-panel p-4">
                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-sunken text-sm font-bold">{i + 1}</span>
                <div className="min-w-0"><p className="font-semibold">{x.title}</p><p className="text-sm text-muted">{x.text}</p>
                  {g.of > 1 && <p className="mt-1 text-xs text-muted">{g.key === "never_ranked" ? "Aim: nine of ten games in our data should be found without a ranking" : `${num(Math.round(g.missing))} of ${num(Math.round(g.of))} still missing`}</p>}
                  {g.key === "manual_checks" && <Link to="/review" className="mt-1 inline-block text-sm font-semibold text-accent">Open Quick review</Link>}</div>
              </li>
            );
          })}
        </ol>
      </Section>

      <Findings />

      <Section title="How complete is it?">
        <div className="grid gap-4 lg:grid-cols-2">
          <CoverageBars r={r} />
          <MissingMatrix r={r} />
        </div>
      </Section>
      <CountryMap r={r} />

      <Section title="How games got here" hint="The way we find games decides which games we can learn from.">
        <div className="grid gap-4 lg:grid-cols-2">
          <Paths r={r} label={label} />
          <NewGames r={r} label={label} />
        </div>
        <Card title="What each way leaves out" className="mt-4" pad={false}>
          <ul className="divide-y divide-line">
            {r.cohorts.filter((c) => c.any > 0 || c.in_analysis).map((c) => (
              <li key={c.cohort} className="px-4 py-3 text-sm">
                <p className="font-semibold">{c.label} <span className="font-normal text-muted">· {num(c.any)} games, {num(c.only_here)} only here</span> {!c.in_analysis && <Badge>not in market analysis</Badge>}</p>
                <p className="text-muted">{c.how}</p><p className="mt-1"><b>Leaves out:</b> {c.bias}</p>
              </li>
            ))}
          </ul>
        </Card>
      </Section>

      <Section title="Database space" hint="Our free plan has a fixed size. Nothing is deleted to make room.">
        <InView><StorageChart r={r} /></InView>
      </Section>

      <Section title="Over time"><InView><Timeline /></InView></Section>

      <Section title="Is it ready to learn from?">
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Days of history">
            <div className="space-y-3">
              {GATES.map(([k, l]) => <Progress key={k} label={l} value={Math.min(r.history.chart_days, r.history.gates[k] ?? 0)} max={r.history.gates[k] ?? 0} />)}
              <p className="text-xs text-muted">Complete days of App Store lists, out of the number each method needs. Methods stay off until then.</p>
            </div>
          </Card>
          <Card title="Learning from results">
            <div className="space-y-3 text-sm">
              <Progress label="Games checked at random (measures the AI)" value={r.manual.random_done} max={r.manual.random_needed} />
              <p><b>{num(r.manual.active_done)}</b> hand-picked games checked. They teach the AI and are never used to measure it.</p>
              <p><b>{num(r.training.observed_games)}</b> games are followed since {r.training.observations} day{r.training.observations === 1 ? "" : "s"}. {r.training.labelled ? <><b>{num(r.training.labelled)}</b> results are known.</> : <>No result is known yet{r.training.next_label && <>; the first ones come on {date(r.training.next_label)}</>}.</>}</p>
              <p>{Object.values(r.leakage).every((v) => v === 0) ? "✅ No record of a past day uses something we learned later." : `⚠️ ${Object.values(r.leakage).reduce((a, b) => a + b, 0)} records use later knowledge.`} <Help>We keep what was known on each day apart from what we know today. Otherwise a test on past days would look better than it is.</Help></p>
              <Note>Model training has not started. It needs known results first.</Note>
            </div>
          </Card>
        </div>
      </Section>

      <Section title="Requests to the stores" hint="Each store has a daily limit that we set ourselves and never pass."><Requests r={r} /></Section>
      {r.pilot && <Pilot r={r} />}
      <Card title="Daily steps" pad={false}>
        <ul className="divide-y divide-line">
          {r.health.steps.map((s) => (
            <li key={s.step} className="flex items-start gap-3 px-4 py-2.5 text-sm"><Badge tone={s.ok ? "ok" : "bad"}>{s.ok ? "ok" : "check"}</Badge>
              <span className="min-w-0"><b>{s.step}</b> <span className="text-muted">· {s.last_at ? ago(s.last_at) : "never"}</span><span className="block break-words text-xs text-muted">{s.detail}</span></span></li>
          ))}
        </ul>
      </Card>
      <p className="text-sm text-muted">{num(r.duplicates.same_game_two_stores)} games are known in two stores and counted once. {num(r.duplicates.waiting_links)} possible pair{r.duplicates.waiting_links === 1 ? "" : "s"} to check by hand. <Link className="text-accent" to="/reports/matches">Check pairs</Link></p>
    </>
  );
}

function Findings() {
  const q = useQuery("health-findings", () => healthApi.findings());
  const [all, setAll] = useState(false);
  return (
    <Section title="Automatic checks" hint="Fourteen checks run every day. A problem is listed once until it is gone."
      action={<button className="btn text-xs" aria-pressed={all} onClick={() => setAll(!all)}>{all ? "Open only" : "Show history"}</button>}>
      <Load q={q} rows={2}>
        {(d) => {
          const rows = d.findings.filter((f) => all || !f.closed_at);
          if (!rows.length) return <Note>{all ? "Nothing was found so far." : "No open problems."}</Note>;
          return (
            <ul className="space-y-2">
              {rows.map((f) => {
                const c = d.checks.find((x) => x.check_key === f.check_key);
                return (
                  <li key={f.finding_id} className="rounded-2xl border border-line bg-panel p-4 text-sm">
                    <div className="flex flex-wrap items-center gap-2"><Badge tone={f.closed_at ? "ok" : c?.level === "problem" ? "bad" : c?.level === "warning" ? "warn" : "info"}>{f.closed_at ? "solved" : c?.level ?? "note"}</Badge>
                      <b>{c?.label ?? f.check_key}</b><span className="text-xs text-muted">since {date(f.opened_at)}{f.closed_at && `, solved ${date(f.closed_at)}`}</span></div>
                    <p className="mt-1 break-words">{f.subject && f.subject !== "all" && <b className="font-medium">{/^(\w+)_(app_store|play|cn)$/.test(f.subject) ? storeName(f.subject) : f.subject}: </b>}{f.detail}</p><p className="text-xs text-muted">{c?.help}</p>
                  </li>
                );
              })}
            </ul>
          );
        }}
      </Load>
    </Section>
  );
}

const valueName = (f: Facet, v: string, r: HealthReport) => f === "store" ? storeName(v) : f === "language" ? LANG[v] ?? v : f === "cohort" ? r.cohorts.find((c) => c.cohort === v)?.label ?? v
  : f === "country" ? `${countryName(v.split(":")[1])} · ${storeName(v.split(":")[0])}` : v;

function CoverageBars({ r }: { r: HealthReport }) {
  const [store, setStore] = useState("");
  const rows = r.coverage.store ?? [];
  const row = (rows.find((x) => x[0] === store) ?? rows.reduce<CovRow>((a, x) => a.map((v, i) => (i === 0 ? "all" : (v as number) + (x[i] as number))) as CovRow, ["all", ...Array(12).fill(0)] as CovRow));
  return (
    <ChartCard title="What we know about each game" subtitle="Share of store pages that have it" actions={<Select label="Store" value={store} onChange={setStore}><option value="">All stores</option>{rows.map((x) => <option key={x[0]} value={x[0]}>{storeName(x[0])}</option>)}</Select>}
      takeaway={null} csvName="coverage" table={{ columns: [{ key: "field", label: "Information" }, { key: "n", label: "Store pages", num: true }, { key: "pct", label: "%", num: true }], rows: COV_FIELDS.map((f) => ({ field: f.label, n: row[f.i], pct: share(row, f.i) })) }}
      explain={{ shows: "For each kind of information, how many store pages have it.", how: "Counted once a day from the database.", why: "A result can only be as good as the information behind it.", interpret: "A short bar means the results about that topic rest on few games.", limits: "Having a value does not mean it is right.", sources: "Store pages collected by us." }}>
      {() => (
        <ul className="space-y-2.5">
          {COV_FIELDS.map((f) => {
            const p = share(row, f.i) ?? 0;
            return (
              <li key={f.i} title={f.help}>
                <div className="mb-1 flex justify-between text-xs"><span>{f.label}</span><span className="tabular-nums text-muted">{num(row[f.i] as number)} · {p}%</span></div>
                <div className="h-2.5 overflow-hidden rounded-full bg-sunken" role="progressbar" aria-label={f.label} aria-valuenow={p} aria-valuemin={0} aria-valuemax={100}><div className="h-full rounded-full bg-accent" style={{ width: `${p}%` }} /></div>
              </li>
            );
          })}
        </ul>
      )}
    </ChartCard>
  );
}

function MissingMatrix({ r }: { r: HealthReport }) {
  const [f, setF] = useState<Facet>("genre");
  const rows = (r.coverage[f] ?? []).slice(0, 20);
  const names = new Map(rows.map((x) => [`${valueName(f, x[0], r)} (${num(x[1] as number)})`, x]));
  const cols = COV_FIELDS.filter((c) => ![5, 9].includes(c.i));
  return (
    <ChartCard title="What is missing where" subtitle="Share of store pages WITHOUT the information; dark means a lot is missing" actions={<Select label="Split by" value={f} onChange={(v) => setF(v as Facet)}>{FACETS.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}</Select>}
      takeaway={null} csvName={`missing-${f}`} table={{ columns: [{ key: "group", label: "Group" }, { key: "listings", label: "Store pages", num: true }, ...cols.map((c) => ({ key: c.label, label: `${c.label} %`, num: true })), { key: "days", label: "Ranking days", num: true }],
        rows: (r.coverage[f] ?? []).map((x) => ({ group: valueName(f, x[0], r), listings: x[1], ...Object.fromEntries(cols.map((c) => [c.label, share(x, c.i)])), days: x[12] })) }}
      explain={{ shows: "Groups of games as rows, kinds of information as columns. The number is the share that is missing.", how: "Counted once a day. The table view shows the share that is present, for every group.", why: "It shows which markets or genres we know least about.", interpret: "Look at rows with many dark cells: results about them are weak.", limits: "Only the 20 largest groups are drawn. A mechanic or theme only counts games where it is already known, so those groups look better than they are.", sources: "Store pages collected by us." }}>
      {() => rows.length ? <Heatmap rows={[...names.keys()]} cols={cols.map((c) => String(c.i))} label={(c) => cols.find((x) => String(x.i) === c)!.label} fmt={(v) => `${v}%`}
        value={(n, c) => { const s = share(names.get(n)!, Number(c)); return s === null ? null : 100 - s; }} /> : <NotEnough>No games in this split yet.</NotEnough>}
    </ChartCard>
  );
}

function CountryMap({ r }: { r: HealthReport }) {
  const rows = (r.coverage.country ?? []).map((x) => ({ store: x[0].split(":")[0], country: x[0].split(":")[1], n: x[1] as number }));
  const stores = [...new Set(rows.map((x) => x.store))], countries = [...new Set(rows.map((x) => x.country))];
  return (
    <ChartCard title="Games per country and store" subtitle="An empty cell means we do not collect that country in that store" takeaway={null} csvName="countries"
      table={{ columns: [{ key: "country", label: "Country" }, { key: "store", label: "Store" }, { key: "n", label: "Games", num: true }], rows: rows.map((x) => ({ country: countryName(x.country), store: storeName(x.store), n: x.n })) }}
      explain={{ shows: "How many different games we have seen in each country's store.", how: "A game seen in several countries counts in each of them.", why: "Countries with few games give weaker results.", interpret: "Compare countries within one store only.", limits: "Google Play shows hand-picked lists and the Chinese stores only one list each, so their numbers cannot be compared with the App Store.", sources: "Daily store lists." }}>
      {() => rows.length ? <Heatmap rows={countries.map(countryName)} cols={stores} label={storeName} fmt={num} value={(c, s) => rows.find((x) => countryName(x.country) === c && x.store === s)?.n ?? null} /> : <NotEnough>No countries yet.</NotEnough>}
    </ChartCard>
  );
}

function Paths({ r, label }: { r: HealthReport; label: (k: string) => string }) {
  const stores = [...new Set(r.cohort_by_store.map((x) => x[0]))];
  const used = [...new Set(r.cohort_by_store.map((x) => x[1]))].sort((a, b) => order(a) - order(b));
  const data = stores.map((s) => ({ name: storeName(s), ...Object.fromEntries(r.cohort_by_store.filter((x) => x[0] === s).map((x) => [x[1], x[2]])) }));
  return (
    <ChartCard title="First way we found each game" subtitle="Store pages, by store" takeaway={{ kind: "observed", text: <>{num(r.cohorts.filter((c) => ["ranking", "editorial"].includes(c.cohort)).reduce((a, c) => a + c.first, 0))} of {num(r.totals.listings)} store pages came from a ranking or a hand-picked list: games that were already visible.</> }}
      csvName="discovery" table={{ columns: [{ key: "store", label: "Store" }, { key: "path", label: "Found through" }, { key: "n", label: "Store pages", num: true }], rows: r.cohort_by_store.map((x) => ({ store: storeName(x[0]), path: label(x[1]), n: x[2] })) }}
      explain={{ shows: "The very first way each game reached us.", how: "Recorded when a game is first seen, and never changed.", why: "If all games come from top lists, we only learn about successful games.", interpret: "More colours mean a more mixed view of the market.", limits: "Games found through similar games or a developer's page are kept out of the market analysis until a list shows them.", sources: "Our own collection log." }}>
      {() => <><Bars data={data} series={used.map((k) => ({ key: k, name: label(k), color: pathColor(k) }))} stacked /><Legend items={used.map((k) => ({ name: label(k), color: pathColor(k) }))} /></>}
    </ChartCard>
  );
}

function NewGames({ r, label }: { r: HealthReport; label: (k: string) => string }) {
  const data = byDay(r.new_games, PATHS), used = [...PATHS, "rest"].filter((k) => data.some((d) => d[k] !== undefined));
  const name = (k: string) => (k === "rest" ? "Other" : label(k));
  return (
    <ChartCard title="Games seen for the first time" subtitle="Per day, last 60 days" takeaway={data.length < 7 ? { kind: "insufficient", text: "The first day counts every game as new, so the daily number only means something after about a week." } : null}
      csvName="new-games" table={{ columns: [{ key: "day", label: "Day" }, { key: "path", label: "Found through" }, { key: "n", label: "Games", num: true }], rows: r.new_games.map((x) => ({ day: x[0], path: label(x[1]), n: x[2] })) }}
      explain={{ shows: "How many games we had never seen before, per day.", how: "The day of our first sighting.", why: "It shows whether we still discover something new.", interpret: "New to us does not mean newly released.", limits: "Days without a collection are left out, not shown as zero.", sources: "Our own collection log." }}>
      {() => data.length ? <><Bars data={data} xKey="day" series={used.map((k) => ({ key: k, name: name(k), color: pathColor(k) }))} stacked /><Legend items={used.map((k) => ({ name: name(k), color: pathColor(k) }))} /></> : <NotEnough>No new games in the last 60 days.</NotEnough>}
    </ChartCard>
  );
}

function StorageChart({ r }: { r: HealthReport }) {
  const s = r.storage, q = useQuery("storage-days", () => healthApi.storageDays()), mb = (b: number) => Math.round(b / 1048576);
  const until = daysUntil(s, s.discovery_stop_pct), at = [30, 90, 180, 365].map((d) => ({ d, b: projectBytes(s, d) }));
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title={`${bytes(s.bytes)} of ${bytes(s.limit_bytes)} used`}>
        <div className="relative h-4 rounded-full bg-sunken" role="progressbar" aria-label="Database space used" aria-valuenow={s.pct} aria-valuemin={0} aria-valuemax={100}>
          <div className="h-full rounded-full bg-accent" style={{ width: `${Math.min(100, s.pct)}%` }} />
          {s.levels.map((l) => <span key={l} className="absolute top-0 h-full w-0.5 bg-fg/50" style={{ left: `${l}%` }} title={`Warning at ${l}%`} />)}
        </div>
        <p className="mt-2 text-xs text-muted">Lines mark the warnings at {s.levels.join("%, ")}%. Extra discovery stops at {s.discovery_stop_pct}%; the daily lists go on.</p>
        <ul className="mt-3 grid grid-cols-2 gap-2 text-sm">
          {at.map((x) => <li key={x.d} className="rounded-xl bg-sunken px-3 py-2"><span className="text-xs text-muted">In {x.d} days</span><span className={`block font-semibold ${x.b > s.limit_bytes ? "text-down" : ""}`}>about {bytes(x.b)}{x.b > s.limit_bytes && " · too much"}</span></li>)}
        </ul>
        <p className="mt-3 text-sm">{until === null ? "The database is not growing." : until === 0 ? "The mark for extra discovery is passed." : `At this speed, extra discovery stops in about ${num(until)} days.`} <Help>{s.basis === "measured" ? `Speed measured over ${s.measured_days} days: ${bytes(s.per_day)} a day.` : `Estimate: ${bytes(s.per_day)} a day. After ${s.days_needed} measured days we use the real speed.`}</Help> <Badge tone={s.basis === "measured" ? "ok" : "warn"}>{s.basis === "measured" ? "measured" : "estimate"}</Badge></p>
      </Card>
      <ChartCard title="Size of the database" subtitle="MB per day" takeaway={null} csvName="storage" table={{ columns: [{ key: "day", label: "Day" }, { key: "mb", label: "MB", num: true }], rows: (q.data ?? []).map((x) => ({ day: x.day, mb: mb(x.bytes) })) }}
        explain={{ shows: "The size of the whole database each day.", how: "Measured after the daily run.", why: "The free plan allows 500 MB.", interpret: "A steady slope is normal. A jump needs a look.", limits: "Emptied space is reused, so the line can stay flat while data is added.", sources: "The database itself." }}>
        {() => <Load q={q} rows={2}>{(d) => d.length < 2 ? <NotEnough>One measurement so far. The line starts with the second day.</NotEnough> : <Lines data={d.map((x) => ({ day: x.day, mb: mb(x.bytes) }))} xKey="day" series={[{ key: "mb", name: "MB", color: "var(--s1)" }]} />}</Load>}
      </ChartCard>
    </div>
  );
}

function Timeline() {
  const q = useQuery("health-days", () => healthApi.days());
  const series = [{ key: "described", name: "With a description", color: "var(--s1)" }, { key: "traits", name: "With known traits", color: "var(--s2)" }, { key: "confirmed", name: "Confirmed by store or person", color: "var(--s3)" }];
  const rows = (q.data ?? []).map((d) => ({ day: d.day, described: d.stats.listings ? Math.round((1000 * d.stats.descriptions) / d.stats.listings) / 10 : null, traits: d.stats.classified_pct, confirmed: d.stats.confirmed_pct }));
  return (
    <ChartCard title="Coverage from day to day" subtitle="Percent of games" takeaway={null} csvName="coverage-days" table={{ columns: [{ key: "day", label: "Day" }, ...series.map((s) => ({ key: s.key, label: s.name, num: true }))], rows }}
      explain={{ shows: "How much we know about our games, day by day.", how: "Saved once a day.", why: "It shows whether the data gets better.", interpret: "A fall can come from many new games at once, or from stricter rules for traits.", limits: "It starts on the day this page was added.", sources: "Our own database." }}>
      {() => <Load q={q} rows={2}>{() => rows.length < 2 ? <NotEnough>One day so far. The line starts tomorrow.</NotEnough> : <><Lines data={rows} xKey="day" series={series} yLabel={(v) => `${v}%`} domain={[0, 100]} /><Legend items={series} /></>}</Load>}
    </ChartCard>
  );
}

function Requests({ r }: { r: HealthReport }) {
  const last = r.requests.find((x) => x.hosts);
  if (!last) return <Empty title="No finished run yet" />;
  return (
    <Card footer={<>Run {last.run_id}, {ago(last.at)}</>}>
      <div className="space-y-3">
        {Object.entries(r.request_limits).map(([h, max]) => <Progress key={h} label={HOST_NAME[h] ?? h} value={last.hosts![h] ?? 0} max={max} />)}
      </div>
    </Card>
  );
}

function Pilot({ r }: { r: HealthReport }) {
  const p = r.pilot!, read = p.filter((x) => x.readings > 0), sum = (f: (x: (typeof p)[number]) => number) => read.reduce((a, x) => a + f(x), 0), per = (x: number, n: number) => (n ? (x / n).toFixed(1) : "—");
  return (
    <Section title="Test: US lists by genre" hint="Runs until 30 December 2026, at most five lists a day, inside the normal App Store limit.">
      <Card pad={false} footer={<>“New” counts games we did not know before the first reading of that list. Advice needs at least two readings of a list.</>}>
        <p className="px-4 pt-3 text-sm"><b>{read.length} of {p.length}</b> lists read, {num(sum((x) => x.new))} new games in {num(sum((x) => x.readings))} requests ({per(sum((x) => x.new), sum((x) => x.readings))} per request).</p>
        <ul className="mt-2 divide-y divide-line">
          {read.map((x) => {
            const a = ADVICE[pilotAdvice(x)];
            return (
              <li key={x.genre} className="px-4 py-2.5 text-sm">
                <div className="flex items-center justify-between gap-2"><b>{x.genre}</b><Badge tone={a[1]}>{a[0]}</Badge></div>
                <p className="text-xs text-muted">{num(x.new)} new games · {x.readings} request{x.readings === 1 ? "" : "s"}, {x.failures} failed · {x.entries ? Math.round(100 - (100 * x.new) / x.games) : 0}% already known · {num(x.described)} with a description, {num(x.classified)} read by the AI</p>
              </li>
            );
          })}
          {read.length < p.length && <li className="px-4 py-2.5 text-xs text-muted">Not read yet: {p.filter((x) => !x.readings).map((x) => x.genre).join(", ")}</li>}
        </ul>
      </Card>
    </Section>
  );
}
