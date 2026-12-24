import { createContext, useContext, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { db } from "../lib/supabase";
import { must, type Chart } from "../lib/data";
import { useRef_ } from "../lib/hooks";
import { useQuery } from "../lib/query";
import { chartTitle, date, flag, storeName } from "../lib/format";
import { bothTimes, CALC, chartSource, DOCS, freshness, OBSERVATION, sourceStamp, whyDifferent, type SourceTarget } from "../lib/sources";
import { Icon } from "./Icon";
import { Sheet } from "./Sheet";
import { Badge, ErrorBox, Loading } from "./ui";

const Ctx = createContext<(t: SourceTarget) => void>(() => {});
export const useSource = () => useContext(Ctx);

export function SourceProvider({ children }: { children: ReactNode }) {
  const [t, setT] = useState<SourceTarget | null>(null);
  const close = () => setT(null);
  return <Ctx.Provider value={setT}>{children}{t && (
    <Sheet title="Where this comes from" label="Source details" onClose={close}>
      <div className="space-y-5 p-4 text-sm">{t.kind === "rank" ? <RankSource t={t} close={close} /> : t.kind === "calc" ? <CalcSource t={t} close={close} /> : <EditorialSource t={t} />}</div>
    </Sheet>)}</Ctx.Provider>;
}

/** The small "source" control next to a number. */
export function SourceButton({ target, label = "Source", compact }: { target: SourceTarget; label?: string; compact?: boolean }) {
  const open = useSource();
  const what = target.kind === "rank" ? `position${target.name ? ` of ${target.name}` : ""}` : target.title;
  return (
    <button type="button" onClick={() => open(target)} aria-label={`Where this comes from: ${what}`} title="Where this comes from"
      className={compact ? "grid h-9 w-7 shrink-0 place-items-center rounded-lg text-muted hover:bg-sunken hover:text-accent focus-visible:outline-2 focus-visible:outline-accent"
        : "inline-flex min-h-8 items-center gap-1 rounded-lg px-1.5 text-xs font-semibold text-accent hover:bg-sunken focus-visible:outline-2 focus-visible:outline-accent"}>
      <Icon name="info" className="h-4 w-4" />{!compact && label}
    </button>
  );
}

interface Snap { snapshot_id: number; collected_at: string; status: string; entry_count: number | null; source_updated: string | null; error: string | null }
interface Loaded { shown: Snap | null; lastComplete: Snap | null; lastTry: Snap | null; days: { day: string; rank: number }[]; read: string[] }

/** The stored readings behind one position. `day` empty = the newest complete reading. */
async function load(chartId: string, appId: number | undefined, day: string | undefined): Promise<Loaded> {
  const cols = "snapshot_id,collected_at,status,entry_count,source_updated,error";
  const [last, complete, days, hist] = await Promise.all([
    db().from("chart_snapshots").select(cols).eq("chart_id", chartId).order("collected_at", { ascending: false }).limit(1).maybeSingle(),
    db().from("chart_snapshot_completeness").select("snapshot_id").eq("chart_id", chartId).eq("is_complete", true).order("collected_at", { ascending: false }).limit(1).maybeSingle(),
    db().from("trend_chart_days").select("day,snapshot_id").eq("chart_id", chartId).order("day", { ascending: false }).limit(60),
    appId ? db().from("analytics_game_days").select("obs_date,rank").eq("chart_id", chartId).eq("app_id", appId).order("obs_date", { ascending: false }).limit(60) : Promise.resolve({ data: [], error: null }),
  ]);
  const newest = (must(complete) as { snapshot_id: number } | null)?.snapshot_id ?? null;
  const read = must(days) as { day: string; snapshot_id: number }[];
  const of = day ? read.find((d) => d.day === day)?.snapshot_id ?? null : newest;
  const ids = [...new Set([of, newest].filter((x): x is number => x !== null))];
  const rows = ids.length ? must(await db().from("chart_snapshots").select(cols).in("snapshot_id", ids)) as Snap[] : [];
  return { shown: rows.find((r) => r.snapshot_id === of) ?? null, lastComplete: rows.find((r) => r.snapshot_id === newest) ?? null, lastTry: must(last) as Snap | null,
    days: (must(hist as { data: { obs_date: string; rank: number }[]; error: null }) ?? []).map((h) => ({ day: h.obs_date, rank: h.rank })), read: read.map((d) => d.day) };
}

function Row({ k, children }: { k: string; children: ReactNode }) {
  return <div className="grid grid-cols-[8.5rem_1fr] gap-2 border-t border-line py-2 first:border-t-0"><dt className="text-muted">{k}</dt><dd className="min-w-0 break-words font-medium">{children}</dd></div>;
}
function When({ iso }: { iso: string }) {
  const t = bothTimes(iso);
  return <>{t.local} <span className="font-normal text-muted">your time ({t.zone.replace(/_/g, " ")})</span><br /><span className="font-normal text-muted">{t.utc}</span></>;
}
const H = ({ children }: { children: ReactNode }) => <h3 className="mb-1.5 font-semibold">{children}</h3>;

function RankSource({ t, close }: { t: Extract<SourceTarget, { kind: "rank" }>; close: () => void }) {
  const { chartById } = useRef_();
  const c = chartById.get(t.chartId);
  const q = useQuery(`src:${t.chartId}:${t.appId ?? ""}:${t.day ?? ""}`, () => load(t.chartId, t.appId, t.day), { ttlMs: 60_000 });
  if (!c) return <p>This list is no longer in our data.</p>;
  const s = chartSource(c);
  const kind = t.mode ?? (t.day ? "past" : "latest");
  const d = q.data;
  const rank = t.rank ?? d?.days.find((x) => !t.day ? x.day === d.read[0] : x.day === t.day)?.rank ?? null;
  const fresh = d ? freshness(d.lastComplete?.collected_at ?? null) : null;
  const failed = d?.lastTry && d.lastComplete && d.lastTry.snapshot_id !== d.lastComplete.snapshot_id;
  const stamp = d?.shown ? sourceStamp(d.shown.source_updated, c.store_id) : null;
  return (
    <>
      <div className="rounded-xl bg-sunken p-3">
        <p className="flex flex-wrap items-center gap-2"><Badge tone={kind === "latest" ? "ver" : "neutral"}>{s.kind === "release list" ? "Place in a release list" : OBSERVATION[kind].label}</Badge>{fresh && <Badge tone={fresh.tone === "ok" ? "ok" : fresh.tone === "warn" ? "warn" : "none"}>{fresh.label}</Badge>}</p>
        <p className="mt-2 text-base font-semibold">{t.name && <>{t.name}<br /></>}{t.appId && rank !== null && <span className="text-2xl tabular-nums">#{rank} </span>}<span className="font-normal text-muted">{t.appId ? "on " : ""}{chartTitle(c as Chart)}</span></p>
        <p className="mt-1 text-muted">{s.kind === "release list" ? "The store lists these games by date or its own order. The place is not popularity." : OBSERVATION[kind].text}</p>
      </div>
      {q.error && <ErrorBox error={q.error} retry={q.reload} />}
      {!d && !q.error && <Loading rows={4} />}
      {d && (
        <section><H>When we read it</H>
          <dl>
            <Row k={t.day ? "This reading" : "Read at"}>{d.shown ? <When iso={d.shown.collected_at} /> : "No complete reading is stored for that day"}</Row>
            {t.day && d.lastComplete && d.lastComplete.snapshot_id !== d.shown?.snapshot_id && <Row k="Newest reading"><When iso={d.lastComplete.collected_at} /></Row>}
            <Row k="Result">{d.shown ? <>Complete, {d.shown.entry_count} places</> : "—"}</Row>
            {failed && <Row k="Last try"><span className="text-warn">Not complete</span> <span className="font-normal text-muted">({date(d.lastTry!.collected_at)}). We keep showing the last complete one.</span></Row>}
            {stamp && <Row k="Store's own stamp">{stamp.text}<br /><span className="font-normal text-muted">{stamp.note}</span></Row>}
          </dl>
        </section>
      )}
      <section><H>Which list exactly</H>
        <dl>
          <Row k="Provider">{s.provider}<br /><span className="font-normal text-muted">{s.method}</span></Row>
          <Row k="Store">{storeName(c.store_id)}</Row>
          <Row k="Country"><span aria-hidden="true">{flag(c.country)}</span> {s.country}</Row>
          <Row k="Device">{s.device}</Row>
          <Row k="Category">{s.category}</Row>
          <Row k="Chart">{s.type}</Row>
          <Row k="Length">{s.depth}</Row>
          <Row k="Kind of list">{s.kind === "ranking" ? "Popularity ranking made by the store" : "Release list, not a ranking"}</Row>
          {s.original && <Row k="Address we read"><a className="link break-all" href={s.original} target="_blank" rel="noreferrer noopener">{s.original}</a></Row>}
        </dl>
      </section>
      {d && t.appId && (
        <section><H>All stored positions on this list</H>
          {d.read.length ? <ul className="flex flex-wrap gap-1.5">{d.read.slice(0, 14).map((day) => { const x = d.days.find((h) => h.day === day); return (
            <li key={day} className="rounded-lg bg-sunken px-2 py-1 text-xs"><span className="text-muted">{date(day)}</span> <b className="tabular-nums">{x ? `#${x.rank}` : "not on it"}</b></li>); })}</ul> : <p className="text-muted">No complete day stored yet.</p>}
          <p className="mt-1 text-xs text-muted">Last complete reading of each day (UTC). Days we could not read are left out.</p>
        </section>
      )}
      <section><H>Your phone shows something else?</H>
        <ul className="space-y-2">{whyDifferent(c).map((w) => <li key={w.title}><b>{w.title}.</b> <span className="text-muted">{w.text}</span></li>)}</ul>
        {s.check ? <p className="mt-3"><a className="btn w-full" href={s.check.url} target="_blank" rel="noreferrer noopener"><Icon name="ext" className="h-4 w-4" />Compare on the store's own page</a><span className="mt-1 block text-xs text-muted">{s.check.note}</span></p>
          : <p className="mt-2 text-muted">The store has no public page for this list, so only the feed address above shows it.</p>}
      </section>
      <p className="border-t border-line pt-3"><Link className="link" to={`/rankings?chart=${encodeURIComponent(t.chartId)}${t.day ? `&day=${t.day}` : ""}`} onClick={close}>Open the full list</Link> · <Link className="link" to="/sources" onClick={close}>All sources</Link></p>
    </>
  );
}

function CalcSource({ t, close }: { t: Extract<SourceTarget, { kind: "calc" }>; close: () => void }) {
  const c = CALC[t.topic];
  return (
    <>
      <div className="rounded-xl bg-sunken p-3"><Badge tone="info">Calculated by us</Badge><p className="mt-2 text-base font-semibold">{t.title}</p><p className="mt-1 text-muted">{c.what}</p></div>
      <dl>
        <Row k="Made from">{c.from}</Row>
        {t.facts?.map(([k, v]) => <Row key={k} k={k}>{v}</Row>)}
        {t.at && <Row k="Calculated at"><When iso={t.at} /></Row>}
        {t.version && <Row k="Method version">{t.version}</Row>}
        <Row k="It is not">{c.not}</Row>
      </dl>
      <p className="border-t border-line pt-3"><Link className="link" to={t.to ?? c.to} onClick={close}>Data behind it</Link> · <a className="link" href={DOCS + c.doc} target="_blank" rel="noreferrer noopener">Formulas and settings</a></p>
    </>
  );
}

function EditorialSource({ t }: { t: Extract<SourceTarget, { kind: "editorial" }> }) {
  return (
    <>
      <div className="rounded-xl bg-sunken p-3"><Badge tone="warn">Picked by the store, not a ranking</Badge><p className="mt-2 text-base font-semibold">{t.title}</p>
        <p className="mt-1 text-muted">Google's editors choose these games and their order. The place says nothing about downloads or money.</p></div>
      <dl><Row k="Provider">Google Play store page</Row><Row k="Country">{t.country}</Row><Row k="Read at"><When iso={t.collectedAt} /></Row>
        <Row k="Address"><a className="link break-all" href={t.url} target="_blank" rel="noreferrer noopener">{t.url}</a></Row></dl>
      <p className="text-muted">Google Play's real charts are not in our data: its rules do not allow automatic reading.</p>
    </>
  );
}
