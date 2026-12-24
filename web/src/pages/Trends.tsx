import { Icon } from "../components/Icon";
import { useMemo, useState } from "react";
import { api, type AppMeta, type Trend } from "../lib/data";
import { useAsync, useRef_ } from "../lib/hooks";
import { soft } from "../lib/query";
import { chartShort, chartTitle, chartTypeName, date, genreName, shortDate, storeName, type ChartLike } from "../lib/format";
import { GameRow } from "../components/GameRow";
import { Badge, Card, Chips, Empty, GameIcon, Load, Note, Page, Progress } from "../components/ui";

const TABS = [
  { value: "rising", label: "Climbing", help: "Games that moved clearly up a list over the last week, and stayed on it." },
  { value: "declining", label: "Falling", help: "Games that dropped clearly over the last week, or fell off the list." },
  { value: "new", label: "🆕 New on lists", help: "Games we saw on a list for the first time. Not always a new release — we tell you when the store says it is." },
  { value: "emerging", label: "Rising stars", help: "Games that recently appeared on a list and are holding their place." },
  { value: "consistently_popular", label: "Always popular", help: "Games that stayed near the top almost every day for a month." },
  { value: "short_lived", label: "Quick fades", help: "Games that appeared briefly and then disappeared from the list." },
  { value: "multi_country_rising", label: "Rising in many countries", help: "The same game climbing in several countries at once." },
  { value: "genres", label: "Game types", help: "Kinds of games (puzzle, strategy…) that are taking up more of a list, or that always fill a large part of it." },
] as const;
type Tab = typeof TABS[number]["value"];

const WINDOW: Record<string, "short" | "long"> = {
  rising: "short", declining: "short", emerging: "short", multi_country_rising: "short", genres: "short",
  consistently_popular: "long", short_lived: "long",
};

type Ev = Record<string, unknown>;
const n = (v: unknown) => (v === null || v === undefined ? "?" : String(v));

/** A plain-English sentence from the evidence behind each result. */
function sentence(t: Trend): string {
  const e = t.evidence as Ev;
  switch (t.trend_type) {
    case "rising": return `Climbed from #${n(e.start_rank)} to #${n(e.end_rank)} in a week — up ${n(e.positions_gained)} places.`;
    case "declining": return e.left_chart ? `Was #${n(e.start_rank)} a week ago and has now dropped off the list.`
      : `Dropped from #${n(e.start_rank)} to #${n(e.end_rank)} in a week.`;
    case "emerging": return `First appeared on ${shortDate(String(e.first_observed))} and has stayed on the list since. Now at #${n(e.current_rank)}, best so far #${n(e.best_rank)}.`;
    case "consistently_popular": return `On the list ${n(e.days_on_chart)} days out of the last month, at about #${Math.round(Number(e.avg_rank))} on average.`;
    case "short_lived": return `Appeared on ${shortDate(String(e.first_observed))}, stayed only ${n(e.days_on_chart)} days (best #${n(e.best_rank)}), and has been gone since ${shortDate(String(e.last_seen))}.`;
    case "multi_country_rising": {
      const cs = (e.countries as { country: string }[] | undefined) ?? [];
      return `Climbing at the same time in ${cs.length} countries: ${cs.map((c) => c.country.toUpperCase()).join(", ")}.`;
    }
    case "emerging_genre": return `${n(e.games_before)} → ${n(e.games_now)} games on this list in a week.`;
    case "persistent_genre": return `Makes up about ${Math.round(Number(e.avg_share) * 100)}% of this list, almost every day.`;
    default: return t.explanation;
  }
}

export default function Trends() {
  const { chartById, analytics } = useRef_();
  const [tab, setTab] = useState<Tab>("rising");
  const q = useAsync(async () => {
    if (!analytics) return null;
    const missing: string[] = [];
    const [trends, coverage, fresh, config] = await Promise.all([api.trends(), soft(api.coverage(), [], missing, "history coverage"),
      soft(api.newEntries(150), [], missing, "new on lists"), soft(api.config(), [], missing, "settings")]);
    const ids = [...new Set([...trends.map((t) => t.app_id), ...fresh.map((f) => f.app_id)].filter((x): x is number => !!x))];
    const [names, meta] = await Promise.all([soft(api.names(ids), new Map<number, string>(), missing, "game names"), soft(api.meta(ids), new Map<number, AppMeta>(), missing, "icons and publishers")]);
    return { missing, trends, coverage: coverage.filter((c) => c.active && c.is_ranking), fresh, config: new Map(config.map((c) => [c.key, Number(c.value)])), names, meta };
  }, [analytics]);

  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of q.data?.trends ?? []) m.set(t.trend_type, (m.get(t.trend_type) ?? 0) + 1);
    m.set("genres", (m.get("emerging_genre") ?? 0) + (m.get("persistent_genre") ?? 0));
    m.set("new", q.data?.fresh.length ?? 0);
    return m;
  }, [q.data]);

  if (!analytics) {
    return <Page title="Game Trends"><Empty title="Trends are not switched on yet." /></Page>;
  }
  const current = TABS.find((t) => t.value === tab)!;

  return (
    <Page title="Game Trends" subtitle="Patterns we found in the lists. Every result says why it was picked.">
      <Chips label="Kind of trend" value={tab} onChange={setTab}
        options={TABS.map((t) => ({ value: t.value, label: t.label, count: q.data ? counts.get(t.value) ?? 0 : undefined }))} />
      <p className="text-[15px] text-muted">{current.help}</p>
      <Load q={q} rows={5}>
        {(d) => {
          if (!d) return null;
          const note = d.missing.length > 0 && <Note>Some parts could not be loaded right now ({d.missing.join(", ")}); the rest is shown. <button className="underline" onClick={q.reload}>Try again</button></Note>;
          if (note) return <>{note}{render(d)}</>;
          return render(d);
        }}
      </Load>
    </Page>
  );

  function render(d: NonNullable<typeof q.data>) {
    {
          if (tab === "new") return <NewlyObserved rows={d.fresh} meta={d.meta} chartById={chartById} />;
          const items = tab === "genres" ? d.trends.filter((t) => t.trend_type.endsWith("_genre"))
            : d.trends.filter((t) => t.trend_type === tab);
          if (!items.length) {
            const win = WINDOW[tab];
            const need = win === "long" ? d.config.get("long_window_days") ?? 30 : d.config.get("short_window_days") ?? 7;
            const ready = d.coverage.filter((c) => (win === "long" ? c.long_window_ready : c.short_window_ready)).length;
            const have = Math.max(0, ...d.coverage.map((c) => c.observed_days));
            return ready ? (
              <Empty icon="🙂" title="Nothing stands out">We checked {ready} lists and no game matched this pattern on the newest day. That's normal — check back tomorrow.</Empty>
            ) : (
              <Card>
                <div className="space-y-3">
                  <h2 className="font-semibold">Not enough days yet</h2>
                  <p className="text-sm text-muted">To call something a trend, we need to watch the lists for {need} days. Results will show up here on their own once we have enough.</p>
                  <Progress value={Math.min(have, need)} max={need} label="Days collected" />
                </div>
              </Card>
            );
          }
          return (
            <div className="grid gap-3 lg:grid-cols-2">
              {items.map((t, i) => <TrendCard key={i} t={t} name={t.app_id ? d.names.get(t.app_id) : undefined}
                icon={t.app_id ? d.meta.get(t.app_id)?.icon : undefined} chartById={chartById} />)}
            </div>
          );
    }
  }
}

function TrendCard({ t, name, icon, chartById }: { t: Trend; name?: string; icon?: string | null; chartById: Map<string, ChartLike> }) {
  const chart = t.chart_id ? chartById.get(t.chart_id) : undefined;
  const where = chart ? chartTitle(chart) : `${storeName(t.store_id)} · ${chartTypeName(t.chart_type)} · several countries`;
  const title = t.app_id ? name ?? `App ${t.app_id}` : genreName(t.genre);
  const inner = (
    <>
      <div className="flex items-center gap-3">
        {t.app_id ? <GameIcon src={icon} name={title} /> : <span className="grid h-11 w-11 place-items-center rounded-xl bg-accent/12 text-accent"><Icon name="genres" /></span>}
        <div className="min-w-0">
          <p className="truncate font-semibold">{title}</p>
          <p className="truncate text-xs text-muted">{where}</p>
        </div>
      </div>
      <p className="mt-3 text-[15px]">{sentence(t)}</p>
      <p className="mt-2 text-xs text-muted">Based on {date(t.period_start)} – {date(t.period_end)} · we have data for {t.observed_days} of {t.calendar_days} days</p>
    </>
  );
  return (
    <article className="rounded-2xl border border-line bg-panel p-4">
      {t.app_id ? <a href={`#/game/${t.app_id}`} className="block hover:text-accent">{inner}</a> : inner}
      <details className="mt-2 text-xs">
        <summary className="cursor-pointer text-muted">How we decided</summary>
        <p className="mt-1">{t.explanation}</p>
        <pre className="mt-1 overflow-x-auto whitespace-pre-wrap break-all rounded-lg bg-sunken p-2">{JSON.stringify(t.evidence, null, 1)}</pre>
      </details>
    </article>
  );
}

function NewlyObserved({ rows, meta, chartById }: {
  rows: Awaited<ReturnType<typeof api.newEntries>>; meta: Map<number, AppMeta>; chartById: Map<string, ChartLike>;
}) {
  if (!rows.length) {
    return <Empty icon="⏳" title="No new entries yet">To say a game is new on a list, we first need to have seen that list on an earlier day.</Empty>;
  }
  return (
    <Card pad={false} footer="“New on the list” means we saw it there for the first time. Whether it is a brand-new game depends on the store's release date.">
      <ul className="p-2">
        {rows.map((r) => {
          const c = chartById.get(r.chart_id);
          const badge = r.release_status === "recent_release" ? <Badge tone="ok">just released</Badge>
            : r.release_status === "older_game_newly_observed" ? <Badge>older game</Badge> : <Badge>release date unknown</Badge>;
          return (
            <GameRow key={`${r.chart_id}-${r.app_id}`} appId={r.app_id} rank={r.rank} name={r.name ?? `App ${r.app_id}`} meta={meta.get(r.app_id)}
              sub={`${c ? chartShort(c) : storeName(r.store_id)} · first seen ${shortDate(r.first_observed)}`} right={badge} source={{ kind: "rank", chartId: r.chart_id, appId: r.app_id, name: r.name ?? undefined, rank: r.rank }} />
          );
        })}
      </ul>
    </Card>
  );
}
