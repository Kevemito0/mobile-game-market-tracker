import { useMemo } from "react";
import { Link } from "react-router-dom";
import { api, type ExternalMetric, type Release } from "../lib/data";
import { useAsync } from "../lib/hooks";
import { date } from "../lib/format";
import { CLASS_INFO, ClassBadge, SeparateNote, metricValue, period } from "../components/External";
import { Badge, Card, Empty, GameLink, Help, Load, Note, Page, Section } from "../components/ui";

export const RELEASE_STATUS: Record<string, { label: string; tone: "ok" | "warn" | "info" | "neutral"; help: string }> = {
  announced_date: { label: "Date announced", tone: "info", help: "A date was announced in advance. It can still change; it is not a confirmed release." },
  upcoming_confirmed: { label: "Upcoming", tone: "info", help: "Confirmed as coming, date may be missing." },
  preregistration: { label: "Pre-registration", tone: "info", help: "Players can pre-register; not released yet." },
  soft_launch: { label: "Soft launch", tone: "warn", help: "Released in a few test countries only." },
  early_access: { label: "Early access", tone: "warn", help: "Playable before the full release." },
  reported_available: { label: "Reported available", tone: "neutral", help: "An editorial source reported it as playable. Not checked against the stores yet." },
  publisher_confirmed_available: { label: "Publisher: available", tone: "ok", help: "The publisher announced it is available (possibly in one region only)." },
  released_global: { label: "Released worldwide", tone: "ok", help: "Released globally according to the publisher or store." },
  released_regional: { label: "Released in a region", tone: "ok", help: "Released in one region only." },
  unknown: { label: "Status unknown", tone: "neutral", help: "" },
};
export const DATE_BASIS: Record<string, string> = {
  official_release: "official release date",
  regional_release: "regional release date",
  announced: "announced date (may change)",
  reported_available_by: "reported playable by this date (not a release date)",
};

interface Group { key: string; title: string; metrics: ExternalMetric[] }

function groupBy(ms: ExternalMetric[], key: (m: ExternalMetric) => string, title: (m: ExternalMetric) => string): Group[] {
  const by = new Map<string, Group>();
  for (const m of ms) {
    const k = key(m);
    const g = by.get(k) ?? { key: k, title: title(m), metrics: [] };
    g.metrics.push(m);
    by.set(k, g);
  }
  return [...by.values()];
}

/** Where a figure comes from, in one line. */
export function Provenance({ m }: { m: ExternalMetric }) {
  return (
    <span>
      {m.original_provider && m.published_via ? <>{m.original_provider}, published by {m.published_via}</> : m.source_name}
      {" · "}{m.publication_date ? <>published {date(m.publication_date)}</> : "publication date not stated"}
      {" · "}<a href={m.source_url} target="_blank" rel="noopener noreferrer" className="text-accent">source ↗</a>
      {" · "}retrieved {date(m.retrieved_on)}
    </span>
  );
}

function MethodDetails({ m }: { m: ExternalMetric }) {
  return (
    <details className="border-t border-line px-4 py-2 text-sm">
      <summary className="cursor-pointer text-muted">Scope, method and limits</summary>
      <p className="mt-2"><b>Scope:</b> {m.market_scope}</p>
      <p className="mt-1"><b>Method:</b> {m.methodology}</p>
      <p className="mt-1"><b>Limitations:</b> {m.limitations}</p>
      <p className="mt-1 text-xs text-muted">{CLASS_INFO[m.data_class]?.help}</p>
    </details>
  );
}

export default function MarketIntel() {
  const q = useAsync(async () => {
    const access = await api.externalAccess();
    if (!access.installed) return { access, metrics: [] as ExternalMetric[], releases: [] as Release[] };
    const [metrics, releases] = await Promise.all([api.externalMetrics(), api.releases()]);
    return { access, metrics, releases };
  }, []);

  return (
    <Page title="Market intelligence" subtitle="Downloads, spending and genre growth as other sources estimate them, plus release news."
      actions={q.data?.access.canImport ? <Link to="/reports/import" className="btn-primary">+ Import</Link> : undefined}>
      <Load q={q}>
        {(d) => !d.access.installed
          ? <Empty icon="🧩" title="This section isn't set up yet">Run the database migrations 0007 and 0008 (docs/EXTERNAL_DATA.md).</Empty>
          : <Body metrics={d.metrics} releases={d.releases} canImport={d.access.canImport} />}
      </Load>
    </Page>
  );
}

function Body({ metrics, releases, canImport }: { metrics: ExternalMetric[]; releases: Release[]; canImport: boolean }) {
  const parts = useMemo(() => {
    const games = metrics.filter((m) => m.subject_kind === "game" && m.source_rank != null);
    const gameOther = metrics.filter((m) => m.subject_kind === "game" && m.source_rank == null);
    const market = metrics.filter((m) => ["market", "country", "platform_market"].includes(m.subject_kind ?? ""));
    const genre = metrics.filter((m) => ["genre", "subgenre"].includes(m.subject_kind ?? ""));
    const bench = metrics.filter((m) => m.metric_type === "industry_benchmark");
    return {
      charts: groupBy(games, (m) => `${m.report_id}|${m.metric_name}`, (m) => m.metric_name)
        .map((g) => ({ ...g, metrics: g.metrics.sort((a, b) => (a.source_rank ?? 0) - (b.source_rank ?? 0)) })),
      market: groupBy([...market, ...gameOther], (m) => String(m.report_id), (m) => m.report_title),
      genre: groupBy(genre, (m) => String(m.report_id), (m) => m.report_title),
      bench,
    };
  }, [metrics]);

  if (!metrics.length && !releases.length) {
    return (
      <Empty icon="📥" title="Nothing imported yet">
        {canImport ? <>Use <b>Import</b> to add a dataset file or figures from a public report.</> : "Only an account allowed to import can add figures."}
      </Empty>
    );
  }
  return (
    <>
      <SeparateNote />
      {parts.charts.length > 0 && (
        <Section title="Top games, as estimated by others" hint={<>Positions in the source's own list. <Help>These are the source's estimates for the period shown, not our chart observations. A game is linked to our data only after its store ID was confirmed; until then it says “not matched”.</Help></>}>
          <div className="grid gap-4 lg:grid-cols-2">
            {parts.charts.map((g) => {
              const m0 = g.metrics[0];
              return (
                <Card key={g.key} pad={false}>
                  <div className="border-b border-line px-4 py-3">
                    <p className="flex flex-wrap items-center gap-2 font-semibold">{g.title} <ClassBadge value={m0.data_class} /></p>
                    <p className="text-xs text-muted">{period(m0.period_start, m0.period_end)}{m0.country === "ww" ? " · worldwide" : ""} · <Provenance m={m0} /></p>
                  </div>
                  <ol className="divide-y divide-line">
                    {g.metrics.map((m) => (
                      <li key={m.metric_id} className="flex items-center gap-3 px-4 py-2">
                        <span className="w-7 shrink-0 text-right font-bold tabular-nums text-muted">{m.source_rank}</span>
                        <span className="min-w-0 flex-1">
                          {m.app_id ? <GameLink appId={m.app_id} className="font-medium hover:text-accent">{m.game_name}</GameLink> : <span className="font-medium">{m.game_name}</span>}
                          {!m.app_id && <span className="block text-xs text-muted">not matched to our data yet · <Link to="/reports/matches" className="text-accent">review matches</Link></span>}
                        </span>
                        <span className="shrink-0 font-semibold tabular-nums">{metricValue(m)}</span>
                      </li>
                    ))}
                  </ol>
                  <MethodDetails m={m0} />
                </Card>
              );
            })}
          </div>
        </Section>
      )}
      {parts.market.length > 0 && <FigureGroups title="The whole market" hint="Totals, month-on-month changes and country shares, as the source states them." groups={parts.market} />}
      {parts.genre.length > 0 && <FigureGroups title="Genres and subgenres" hint="The source's own genre names. They may not match App Store categories." groups={parts.genre} />}
      {parts.bench.length > 0 && <FigureGroups title="Benchmarks" hint="Typical results across the provider's sample of games, not the whole market." groups={groupBy(parts.bench, (m) => String(m.report_id), (m) => m.report_title)} />}
      <ReleaseList releases={releases} />
    </>
  );
}

function FigureGroups({ title, hint, groups }: { title: string; hint: string; groups: Group[] }) {
  return (
    <Section title={title} hint={hint}>
      <div className="space-y-4">
        {groups.map((g) => (
          <Card key={g.key} pad={false}>
            <div className="border-b border-line px-4 py-3">
              <p className="font-semibold">{g.title}</p>
              <p className="text-xs text-muted"><Provenance m={g.metrics[0]} /></p>
            </div>
            <ul className="divide-y divide-line">
              {g.metrics.map((m) => (
                <li key={m.metric_id} className="px-4 py-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                    <p className="min-w-0 font-medium">{m.subject ? <>{m.subject}: </> : null}{m.metric_name}</p>
                    <p className="flex items-center gap-2 text-lg font-bold tabular-nums">{metricValue(m)} <ClassBadge value={m.data_class} /></p>
                  </div>
                  <p className="text-xs text-muted">{period(m.period_start, m.period_end)}{m.platform ? ` · ${m.platform === "ios" ? "iOS only" : m.platform}` : ""}{m.source_locator ? ` · ${m.source_locator}` : ""}</p>
                </li>
              ))}
            </ul>
            <MethodDetails m={g.metrics[0]} />
          </Card>
        ))}
      </div>
    </Section>
  );
}

export function ReleaseList({ releases, title = "Release news" }: { releases: Release[]; title?: string }) {
  if (!releases.length) return null;
  return (
    <Section title={title} hint={<>From publisher announcements and editorial calendars. <Help>Each date is labelled with what it is: an announced date can still change, and “reported playable by” is when a source said it was available, not a release date. These games are not linked to our charts until their store ID is confirmed.</Help></>}>
      <Card pad={false}>
        <ul className="divide-y divide-line">
          {releases.map((r) => {
            const st = RELEASE_STATUS[r.status] ?? RELEASE_STATUS.unknown;
            return (
              <li key={r.release_id} className="px-4 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  {r.app_id ? <GameLink appId={r.app_id} className="font-semibold hover:text-accent">{r.title}</GameLink> : <span className="font-semibold">{r.title}</span>}
                  <Badge tone={st.tone}>{st.label}</Badge>
                  {r.release_region && <Badge>{r.release_region === "Unverified" ? "Region not stated" : r.release_region}</Badge>}
                </div>
                <p className="mt-0.5 text-sm text-muted">
                  {[r.publisher ?? r.developer, [r.genre_label, r.subgenre_label].filter(Boolean).join(" › "), r.platforms?.join(", ")].filter(Boolean).join(" · ")}
                </p>
                {r.calendar_date && <p className="mt-1 text-sm"><b>{date(r.calendar_date)}</b> <span className="text-muted">— {DATE_BASIS[r.calendar_date_basis ?? ""] ?? r.calendar_date_basis}</span></p>}
                {r.observed_available_by && r.calendar_date_basis !== "reported_available_by" && (
                  <p className="text-xs text-muted">Reported playable by {date(r.observed_available_by)} (not a release date).</p>
                )}
                {r.summary_en && <p className="mt-1 text-sm">{r.summary_en}</p>}
                <p className="mt-1 text-xs text-muted">
                  {(r.sources ?? []).map((s, i) => (
                    <span key={s.report_id}>{i > 0 && " · "}<a href={s.url} target="_blank" rel="noopener noreferrer" className="text-accent">{s.published_via ?? s.source_name} ↗</a>{s.publication_date ? ` (${date(s.publication_date)})` : ""}</span>
                  ))}
                  {r.first_observed_in_db && <> · first seen in our charts {date(r.first_observed_in_db)}</>}
                </p>
              </li>
            );
          })}
        </ul>
      </Card>
      <Note>Nothing here is guessed: a date the source does not give stays empty, and a regional launch is never shown as worldwide.</Note>
    </Section>
  );
}
