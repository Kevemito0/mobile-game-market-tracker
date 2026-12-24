import { SourceButton } from "../components/SourceInspector";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api, type AppMeta, type LatestEntry } from "../lib/data";
import { useAsync, useRef_ } from "../lib/hooks";
import { chartTypeName, countryName, dateTime, flag, genreName, pct } from "../lib/format";
import { GameRow } from "../components/GameRow";
import { Lists } from "./GooglePlay";
import { Badge, Card, Chips, Empty, Help, Load, Note, Page, Section } from "../components/ui";

const TYPES = ["top_free", "top_grossing", "top_paid", "new_releases"] as const;
const COMPARE = ["us", "jp", "kr", "gb", "de"] as const;

export default function Turkiye() {
  const { chartById } = useRef_();
  const [type, setType] = useState<(typeof TYPES)[number]>("top_free");
  const trIds = TYPES.map((t) => `apple_app_store:tr:${t}`).filter((id) => chartById.has(id));
  const installed = trIds.length > 0;

  const q = useAsync(async () => {
    if (!installed) return null;
    const cmpIds = ["top_free", "top_grossing"].flatMap((t) => COMPARE.map((c) => `apple_app_store:${c}:${t}`)).filter((id) => chartById.has(id));
    const [tr, cmp, mix] = await Promise.all([api.latestEntriesFor(trIds), api.latestEntriesFor(cmpIds),
      api.genreMix(trIds).catch(() => [])]);
    const meta = await api.meta(tr.filter((e) => e.rank <= 100).map((e) => e.app_id));
    return { tr, cmp, mix, meta };
  }, [installed, trIds.join()]);

  return (
    <Page title={<span><span aria-hidden="true">🇹🇷 </span>Türkiye</span>}
      subtitle="What's popular in the Turkish App Store, and how it compares with other countries.">
      {!installed ? (
        <Empty icon="🧩" title="Türkiye isn't set up yet">Run database migration <code>0008_phase3a.sql</code>. The next daily collection then adds the Turkish App Store lists.</Empty>
      ) : (
        <Load q={q} rows={8} empty={(d) => d && d.tr.length ? null : (
          <Empty icon="⏳" title="Waiting for the first Turkish lists">The Turkish App Store lists were added recently. They appear after the next daily collection (03:17 UTC).</Empty>)}>
          {(d) => <Body d={d!} type={type} setType={setType} />}
        </Load>
      )}
      <Section title="Google Play Türkiye" hint="Google's own lists for Türkiye, in the store's order. Not a ranking.">
        <Lists country="tr" kinds={["made_in_country", "pre_registration", "live_events"]} />
      </Section>
      <Coverage />
    </Page>
  );
}

function Body({ d, type, setType }: { d: { tr: LatestEntry[]; cmp: LatestEntry[]; mix: { chart_id: string; genre: string; games: number; share: number }[]; meta: Map<number, AppMeta> };
  type: (typeof TYPES)[number]; setType: (t: (typeof TYPES)[number]) => void }) {
  const { chartById } = useRef_();
  const chartId = `apple_app_store:tr:${type}`;
  const rows = d.tr.filter((e) => e.chart_id === chartId).sort((a, b) => a.rank - b.rank);
  const collected = rows[0]?.collected_at;

  // TR vs other markets: shared games in the top 100 of the same list
  const compare = useMemo(() => {
    if (type !== "top_free" && type !== "top_grossing") return null;
    const trSet = new Set(rows.map((r) => r.app_id));
    return COMPARE.map((c) => {
      const other = d.cmp.filter((e) => e.chart_id === `apple_app_store:${c}:${type}`);
      if (!other.length) return { country: c, available: false, shared: 0, of: 0 };
      const shared = other.filter((e) => trSet.has(e.app_id)).length;
      return { country: c, available: true, shared, of: Math.min(other.length, rows.length) };
    });
  }, [d.cmp, rows, type]);
  const onlyTr = useMemo(() => {
    if (!compare) return [];
    const elsewhere = new Set(d.cmp.filter((e) => e.chart_id.endsWith(`:${type}`)).map((e) => e.app_id));
    return rows.filter((r) => r.rank <= 50 && !elsewhere.has(r.app_id)).slice(0, 10);
  }, [compare, d.cmp, rows, type]);
  const mix = d.mix.filter((m) => m.chart_id === chartId).sort((a, b) => b.share - a.share).slice(0, 8);

  return (
    <>
      <Chips label="List" value={type} onChange={setType} options={TYPES.filter((t) => chartById.has(`apple_app_store:tr:${t}`)).map((t) => ({
        value: t, label: chartTypeName(t), count: d.tr.filter((e) => e.chart_id === `apple_app_store:tr:${t}`).length || undefined }))} />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Card pad={false} title={<span className="flex items-center justify-between gap-2"><span>App Store Türkiye · {chartTypeName(type)}</span><SourceButton target={{ kind: "rank", chartId }} /></span>} footer={collected ? `Read ${dateTime(collected)}, your time. Not a live chart.` : undefined}>
          {rows.length ? (
            <ul className="p-2">
              {rows.slice(0, 50).map((r) => <GameRow key={r.rank} appId={r.app_id} rank={type === "new_releases" ? undefined : r.rank}
                name={r.name ?? r.store_app_id} meta={d.meta.get(r.app_id)} source={{ kind: "rank", chartId, appId: r.app_id, name: r.name ?? undefined, rank: r.rank }} />)}
            </ul>
          ) : <div className="p-4"><Empty icon="📭" title="No complete list yet" /></div>}
          {rows.length > 50 && <p className="px-4 pb-3 text-sm"><Link className="text-accent" to={`/rankings?chart=${encodeURIComponent(chartId)}`}>See all {rows.length} →</Link></p>}
        </Card>

        <div className="space-y-4">
          {compare && (
            <Card title={<span className="flex items-center gap-2">Shared with other countries <Help>How many of the games in Türkiye's list are also in the same list of another country. A high number means Turkish players like the same games as players there. Based on the newest observed App Store lists only.</Help></span>}>
              <ul className="space-y-2.5">
                {compare.map((c) => (
                  <li key={c.country} className="flex items-center gap-3 text-sm">
                    <span aria-hidden="true" className="text-lg">{flag(c.country)}</span>
                    <span className="w-28 shrink-0">{countryName(c.country)}</span>
                    {c.available ? (
                      <>
                        <span className="h-2 flex-1 overflow-hidden rounded-full bg-sunken"><span className="block h-full rounded-full bg-accent" style={{ width: `${c.of ? (c.shared / c.of) * 100 : 0}%` }} /></span>
                        <span className="w-16 shrink-0 text-right tabular-nums">{c.shared} / {c.of}</span>
                      </>
                    ) : <span className="text-muted">no list yet</span>}
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {onlyTr.length > 0 && (
            <Card pad={false} title={<span className="flex items-center gap-2">Big in Türkiye only <Help>Games in Türkiye's top 50 that are in none of the compared countries' lists. This says where a game is popular, not where it was made.</Help></span>}>
              <ul className="p-2">{onlyTr.map((r) => <GameRow key={r.app_id} appId={r.app_id} rank={r.rank} name={r.name ?? r.store_app_id} meta={d.meta.get(r.app_id)} source={{ kind: "rank", chartId, appId: r.app_id, name: r.name ?? undefined, rank: r.rank }} />)}</ul>
            </Card>
          )}
          {mix.length > 0 && (
            <Card title="Kinds of games in this list">
              <ul className="space-y-1.5 text-sm">
                {mix.map((m) => (
                  <li key={m.genre} className="flex justify-between gap-3"><span>{genreName(m.genre)}</span><span className="tabular-nums text-muted">{m.games} games · {pct(m.share)}</span></li>
                ))}
              </ul>
              <p className="mt-2 text-xs text-muted">Store categories of the games in this list, not the whole Turkish market.</p>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}

function Coverage() {
  return (
    <Section title="What this page covers" hint="And what it does not, yet.">
      <Card>
        <ul className="space-y-2 text-sm">
          <li className="flex gap-2"><Badge tone="ok">Collected daily</Badge> App Store Türkiye: Top Free, Top Paid, Top Grossing and New Releases (Apple's public feeds). Top Grossing is a position, not revenue.</li>
          <li className="flex gap-2"><Badge tone="ok">Collected daily</Badge> Google Play Türkiye: Google's editorial game lists (pre-registration, open beta, live events, “Made in Turkey”) and store details such as install ranges. <Link className="text-accent" to="/play?country=tr">Open →</Link></li>
          <li className="flex gap-2"><Badge tone="bad">Not available</Badge> Google Play Türkiye rankings: the chart data loads from a part of the site that blocks automated access, and there is no free official API.</li>
          <li className="flex gap-2"><Badge tone="info">Manual</Badge> Google Trends Türkiye: download a CSV from trends.google.com (region: Turkey) and add it under External Reports → Import Center.</li>
          <li className="flex gap-2"><Badge>Not available yet</Badge> Turkish studios and publishers: we have no verified list of where developers are based. We never guess a studio's country from a game's name or language. Google's own “Made in Turkey” list is shown as Google's label, not as our check.</li>
          <li className="flex gap-2"><Badge>Not available yet</Badge> Download and revenue estimates for Türkiye: only shown when an imported source covers Türkiye.</li>
        </ul>
      </Card>
      <Note>“Popular in Türkiye” (on Turkish lists) and “made in Türkiye” (by a Turkish studio) are different things. This page shows the first; the second needs verified studio data.</Note>
    </Section>
  );
}
