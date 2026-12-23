import { Link } from "react-router-dom";
import { api, type AppMeta, type GameStat } from "../lib/data";
import { useAsync, useRef_ } from "../lib/hooks";
import { soft } from "../lib/query";
import { CHINA_STORES, ago, chartShort, flag, num, storeName } from "../lib/format";
import { GameRow } from "../components/GameRow";
import { Badge, Card, Empty, GameIcon, Help, Load, Move, Note, Page, Progress, Section } from "../components/ui";

const TREND_DAYS = 7;

export function Overview() {
  const { chartById, analytics } = useRef_();
  const q = useAsync(async () => {
    const [fresh, leaders, games] = await Promise.all([api.freshness(), api.leaders(), api.trackedGames()]);
    let up: GameStat[] = [], down: GameStat[] = [], fresh_entries: Awaited<ReturnType<typeof api.newEntries>> = [], days = 0;
    const missing: string[] = [];
    if (analytics) {
      const rankingIds = [...chartById.values()].filter((c) => c.is_ranking && c.active).map((c) => c.chart_id);
      const [u, dn, ne, cov] = await Promise.all([soft(api.movers("up", rankingIds, 6), [], missing, "climbers"),
        soft(api.movers("down", rankingIds, 6), [], missing, "fallers"), soft(api.newEntries(60), [], missing, "new on the charts"),
        soft(api.coverage(), [], missing, "history coverage")]);
      up = u; down = dn;
      const latest = ne[0]?.first_observed;
      fresh_entries = ne.filter((n) => n.first_observed === latest && chartById.get(n.chart_id)?.is_ranking).slice(0, 6);
      days = Math.max(0, ...cov.filter((c) => c.active && c.is_ranking).map((c) => c.observed_days));
    }
    const ids = [...leaders.map((l) => l.app_id), ...up.map((s) => s.app_id), ...down.map((s) => s.app_id), ...fresh_entries.map((n) => n.app_id)];
    const [names, meta] = await Promise.all([soft(api.names([...up, ...down].map((s) => s.app_id)), new Map<number, string>(), missing, "game names"),
      soft(api.meta(ids), new Map<number, AppMeta>(), missing, "icons and publishers")]);
    return { fresh, leaders, games, up, down, fresh_entries, days, names, meta, missing };
  }, [analytics]);

  return (
    <Page title="What's happening in the market today?" subtitle="A summary of the app store charts we collect. It updates automatically every day.">
      <Load q={q} rows={6}>
        {(d) => {
          const act = d.fresh.filter((f) => f.active);
          const stale = act.filter((f) => f.is_stale).length;
          const last = act.map((f) => f.last_complete_at).filter(Boolean).sort().pop() ?? null;
          const meta = (id: number): AppMeta | undefined => d.meta.get(id);
          const leaders = pickLeaders(d.leaders, chartById);
          return (
            <>
              {d.missing.length > 0 && <Note>Some parts could not be loaded right now ({d.missing.join(", ")}); the rest is shown. <button className="underline" onClick={q.reload}>Try again</button></Note>}
              <Link to="/status" className={`flex items-center gap-3 rounded-2xl border px-4 py-3 ${stale ? "border-warn/40 bg-warn/10" : "border-up/30 bg-up/8"}`}>
                <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${stale ? "bg-warn" : "bg-up"}`} aria-hidden="true" />
                <span className="min-w-0 flex-1 text-sm">
                  <b>{stale ? "Some lists are out of date" : "Data is up to date"}</b>
                  <span className="text-muted"> · updated {ago(last)} · {act.length - stale} of {act.length} lists fresh · {num(d.games)} games tracked</span>
                </span>
                <span className="text-muted" aria-hidden="true">›</span>
              </Link>

              <Section title="Number one right now" hint="The game at the top of each list today.">
                <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
                  {leaders.map((l) => {
                    const c = chartById.get(l.chart_id)!;
                    return (
                      <Link key={l.chart_id} to={`/game/${l.app_id}`} className="group rounded-2xl border border-line bg-panel p-3 hover:border-accent/60">
                        <div className="truncate text-xs font-semibold text-muted">
                          <span aria-hidden="true">{CHINA_STORES.has(c.store_id) ? "🇨🇳" : flag(c.country)}</span> {chartShort(c)}
                        </div>
                        <div className="mt-2 flex items-center gap-2.5">
                          <GameIcon src={meta(l.app_id)?.icon} name={l.name ?? "?"} size={40} />
                          <span className="line-clamp-2 text-sm font-semibold leading-snug group-hover:text-accent">{l.name}</span>
                        </div>
                      </Link>
                    );
                  })}
                </div>
              </Section>

              {!analytics ? null : (
                <div className="grid gap-6 lg:grid-cols-2">
                  <Section title="📈 Biggest climbers since yesterday"
                    hint={<>Games that moved up the most places. <Help>“▲ 14” means the game is 14 places higher than yesterday. A smaller rank number means a more popular game: #1 is the top.</Help></>}>
                    <Card pad={false}>
                      {d.up.length ? (
                        <ul className="p-2">
                          {d.up.map((s) => (
                            <GameRow key={`${s.chart_id}-${s.app_id}`} appId={s.app_id} name={d.names.get(s.app_id) ?? "?"} meta={meta(s.app_id)}
                              sub={`${chartShort(chartById.get(s.chart_id)!)} · #${s.rank_1d_ago} → #${s.current_rank}`}
                              right={<Move value={s.change_1d} size="md" />} />
                          ))}
                        </ul>
                      ) : <div className="p-4"><Empty icon="⏳" title="Nothing to compare yet">We need at least two days of data to show who moved.</Empty></div>}
                    </Card>
                  </Section>
                  <Section title="📉 Biggest drops" hint="Games that fell the most places since yesterday.">
                    <Card pad={false}>
                      {d.down.length ? (
                        <ul className="p-2">
                          {d.down.map((s) => (
                            <GameRow key={`${s.chart_id}-${s.app_id}`} appId={s.app_id} name={d.names.get(s.app_id) ?? "?"} meta={meta(s.app_id)}
                              sub={`${chartShort(chartById.get(s.chart_id)!)} · #${s.rank_1d_ago} → #${s.current_rank}`}
                              right={<Move value={s.change_1d} size="md" />} />
                          ))}
                        </ul>
                      ) : <div className="p-4"><Empty icon="⏳" title="Nothing to compare yet" /></div>}
                    </Card>
                  </Section>
                </div>
              )}

              {analytics && (
                <Section title="🆕 New on the lists"
                  hint={<>Games we saw on a list for the first time today. <Help>“New on the list” doesn't always mean “just released”. An older game can enter a list after an update or a promotion. When the store gives a release date, we tell you which one it is.</Help></>}>
                  <Card pad={false}>
                    {d.fresh_entries.length ? (
                      <ul className="p-2">
                        {d.fresh_entries.map((n) => (
                          <GameRow key={`${n.chart_id}-${n.app_id}`} appId={n.app_id} rank={n.rank} name={n.name ?? "?"} meta={meta(n.app_id)}
                            sub={chartShort(chartById.get(n.chart_id)!)}
                            right={n.release_status === "recent_release" ? <Badge tone="ok">just released</Badge>
                              : n.release_status === "older_game_newly_observed" ? <Badge>older game</Badge> : undefined} />
                        ))}
                      </ul>
                    ) : <div className="p-4"><Empty icon="⏳" title="No new entries yet">To say a game is new on a list, we first need to have seen that list the day before.</Empty></div>}
                  </Card>
                </Section>
              )}

              {analytics && d.days < TREND_DAYS && (
                <Card>
                  <div className="space-y-3">
                    <div>
                      <h2 className="font-semibold">🔭 Trends are on their way</h2>
                      <p className="text-sm text-muted">To spot trends like “rising star” or “consistently popular” reliably, we need to watch each list for at least {TREND_DAYS} days. They will appear here by themselves as data comes in.</p>
                    </div>
                    <Progress value={d.days} max={TREND_DAYS} label="Days collected" />
                  </div>
                </Card>
              )}

              <Note>
                This dashboard shows the stores' <b>rankings</b> — not download counts or revenue. {storeName("taptap_cn")}, {storeName("xiaomi_cn")} and {storeName("9game_cn")} are separate stores in China, and each one only reflects its own users. Every term is explained in the <Link to="/guide" className="font-semibold text-accent">Guide</Link>.
              </Note>
            </>
          );
        }}
      </Load>
    </Page>
  );
}

/** App Store free list per country first, then one list per China store. */
function pickLeaders<T extends { chart_id: string }>(rows: T[], chartById: Map<string, { store_id: string; country: string; chart_type: string; is_ranking: boolean }>): T[] {
  const order = ["us", "gb", "de", "fr", "es", "it", "cn"];
  const apple = rows.filter((r) => { const c = chartById.get(r.chart_id); return c?.store_id === "apple_app_store" && c.chart_type === "top_free"; })
    .sort((a, b) => order.indexOf(chartById.get(a.chart_id)!.country) - order.indexOf(chartById.get(b.chart_id)!.country));
  const china = ["taptap_cn:cn:hot", "xiaomi_cn:cn:game_top_list", "9game_cn:cn:daily"]
    .map((id) => rows.find((r) => r.chart_id === id)).filter((r): r is T => !!r);
  return [...apple, ...china];
}

