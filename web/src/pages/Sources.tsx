import { Link, useSearchParams } from "react-router-dom";
import { api } from "../lib/data";
import { useRef_ } from "../lib/hooks";
import { useQuery } from "../lib/query";
import { chartShort, countryName, flag, storeName } from "../lib/format";
import { bothTimes, CALC, chartSource, DOCS, freshness, type CalcTopic } from "../lib/sources";
import { SourceButton } from "../components/SourceInspector";
import { Badge, Card, Chips, Load, Note, Page, Section } from "../components/ui";

const STORES = ["apple_app_store", "google_play", "taptap_cn", "xiaomi_cn", "9game_cn"];
/** Every list we read, where it lives and how fresh it is; and how calculated numbers are made. */
export default function Sources() {
  const { charts } = useRef_();
  const [sp, setSp] = useSearchParams();
  const store = STORES.includes(sp.get("store") ?? "") ? sp.get("store")! : "apple_app_store";
  const fresh = useQuery("freshness", () => api.freshness(), { ttlMs: 60_000 });
  const src = useQuery("sources", () => api.sources(), { ttlMs: 60 * 60_000 });
  const mine = charts.filter((c) => c.active && c.store_id === store);
  const s = mine[0] && chartSource(mine[0]);
  return (
    <Page title="Source Explorer" subtitle="Every list we read: its address, when we last read it, and where you can check it yourself.">
      <Note>We read each list once or twice a day. A position on this dashboard is always the last one we saw, never a live one.</Note>
      <Chips label="Store" value={store} onChange={(v) => setSp({ store: v }, { replace: true })} options={STORES.map((x) => ({ value: x, label: storeName(x) }))} />
      {store === "google_play" ? (
        <Section title="Google Play"><Card><div className="space-y-2 text-[15px]"><p>Google's rules do not allow automatic reading of its charts, so <b>we have no Google Play rankings</b>. We read only the collections Google's editors show on its games page, in 11 countries, and single game pages.</p><p>The order in a collection is the editors' choice. It is never used as popularity.</p><Link className="link" to="/play">Open Google Play</Link></div></Card></Section>
      ) : (
        <Section title={storeName(store)} hint={s ? `${s.provider}: ${s.method}. ${s.device}.` : undefined}>
          <Load q={fresh} rows={5}>{(f) => (
            <ul className="grid gap-3 md:grid-cols-2">{mine.map((c) => { const x = f.find((r) => r.chart_id === c.chart_id); const h = freshness(x?.last_complete_at ?? null); const i = chartSource(c); return (
              <li key={c.chart_id} className="min-w-0 rounded-2xl border border-line bg-panel p-3 text-sm">
                <div className="flex items-start justify-between gap-2"><p className="min-w-0 font-semibold"><Link className="hover:text-accent" to={`/rankings?chart=${encodeURIComponent(c.chart_id)}`}><span aria-hidden="true">{flag(c.country)}</span> {store === "apple_app_store" ? `${countryName(c.country)} · ${i.type}` : chartShort(c)}</Link></p><SourceButton target={{ kind: "rank", chartId: c.chart_id }} /></div>
                <p className="mt-1 flex flex-wrap items-center gap-2 text-xs"><Badge tone={h.tone === "ok" ? "ok" : h.tone === "warn" ? "warn" : "none"}>{h.label}</Badge><span className="text-muted">{i.kind === "ranking" ? "Ranking" : "Release list"} · {i.depth}</span></p>
                {x?.last_complete_at && <p className="mt-1 text-xs text-muted">{bothTimes(x.last_complete_at).utc}{x.last_attempt_status !== "ok" && " · the last try was not complete"}</p>}
              </li>); })}</ul>)}</Load>
        </Section>
      )}
      <Section title="Numbers we calculate" hint="These are ours, not the stores'.">
        <Card pad={false}><ul className="divide-y divide-line">{(Object.keys(CALC) as CalcTopic[]).filter((k) => k !== "count").map((k) => (
          <li key={k} className="px-4 py-3 text-sm"><p>{CALC[k].what}</p><p className="mt-0.5 text-muted">{CALC[k].from} <b>{CALC[k].not}</b></p><p className="mt-1 text-xs"><Link className="link" to={CALC[k].to}>See it</Link> · <a className="link" href={DOCS + CALC[k].doc} target="_blank" rel="noreferrer noopener">Formulas</a></p></li>))}</ul></Card>
      </Section>
      <Section title="All sources, on and off">
        <Load q={src} rows={4}>{(r) => <Card pad={false}><ul className="divide-y divide-line">{r.map((x) => <li key={x.source_id} className="px-4 py-3 text-sm"><p className="flex flex-wrap items-center gap-2 font-semibold">{x.name}<Badge tone={x.enabled ? "ok" : "none"}>{x.enabled ? "in use" : "switched off"}</Badge></p>{x.notes && <p className="text-muted">{x.notes}</p>}</li>)}</ul></Card>}</Load>
      </Section>
    </Page>
  );
}
