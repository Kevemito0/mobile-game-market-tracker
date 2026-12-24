import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, type CalendarRow } from "../lib/data";
import { useQuery } from "../lib/query";
import { resolveRange } from "../lib/dates";
import { date, genreName, storeName } from "../lib/format";
import { DATE_BASIS, RELEASE_STATUS } from "./MarketIntel";
import { Badge, Card, Chips, Empty, ErrorBox, GameIcon, Help, Load, Loading, Note, Page, Section, Select } from "../components/ui";

const RANGES = [
  { value: "7", label: "Last 7 days" }, { value: "30", label: "Last 30 days" }, { value: "90", label: "Last 90 days" },
  { value: "next90", label: "Next 90 days" }, { value: "custom", label: "Custom" },
];

const KIND_LABEL: Record<string, string> = { store_listing: "Store listing", external_report: "Release report", pre_registration: "Pre-registration" };

/** Release calendar: store release dates, release reports and pre-registrations, each with its date basis. */
export default function Calendar() {
  const [sp, setSp] = useSearchParams();
  const r = RANGES.some((x) => x.value === sp.get("range")) ? sp.get("range")! : "30";
  const { from, to, note } = resolveRange(r, sp.get("from"), sp.get("to"));
  const set = (k: string, v: string) => { const n = new URLSearchParams(sp); if (v) n.set(k, v); else n.delete(k); setSp(n, { replace: true }); };
  const view = sp.get("view") === "month" ? "month" : "list";
  const kind = sp.get("kind") ?? "all";
  const charted = sp.get("charted") === "1";
  const genre = sp.get("genre") ?? "";

  // dated and undated releases load independently: one failing never blocks the other
  const dated = useQuery(`calendar:${from}:${to}`, () => api.calendar(from, to), { ttlMs: 5 * 60_000 });
  const undated = useQuery("calendar:undated", () => api.undated(), { ttlMs: 10 * 60_000 });

  return (
    <Page title="Release Calendar" subtitle="When games came out or are due, with what each date is based on.">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Select label="Dates" value={r} onChange={(v) => set("range", v === "30" ? "" : v)}>
          {RANGES.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}
        </Select>
        <Select label="Source" value={kind} onChange={(v) => set("kind", v === "all" ? "" : v)}>
          <option value="all">All sources</option>
          <option value="store_listing">Store listings</option>
          <option value="external_report">Release reports</option>
        </Select>
        {r === "custom" && <>
          <label className="flex flex-col gap-1 text-xs font-semibold text-muted">From<input type="date" className="field" value={sp.get("from") ?? ""} onChange={(e) => set("from", e.target.value)} /></label>
          <label className="flex flex-col gap-1 text-xs font-semibold text-muted">To<input type="date" className="field" value={sp.get("to") ?? ""} onChange={(e) => set("to", e.target.value)} /></label>
        </>}
      </div>
      {note && <p role="status" className="text-sm text-warn">{note}</p>}
      <Load q={dated} rows={6} empty={(d) => d === null ? <Empty icon="🧩" title="This page needs the database update 0011." /> : null}>
        {(d) => <Body rows={d!.rows} truncated={d!.truncated} from={from} to={to} view={view} kind={kind} charted={charted} genre={genre} set={set} refreshing={dated.refreshing} />}
      </Load>
      <Undated q={undated} />
    </Page>
  );
}

function Body({ rows, truncated, from, to, view, kind, charted, genre, set, refreshing }: {
  rows: CalendarRow[]; truncated: boolean; from: string; to: string; view: string; kind: string; charted: boolean; genre: string;
  set: (k: string, v: string) => void; refreshing: boolean;
}) {
  const genres = useMemo(() => [...new Set(rows.map((r) => r.normalized_genre ?? "Unknown"))].sort(), [rows]);
  const list = rows.filter((r) => (kind === "all" || r.kind === kind) && (!charted || r.best_rank != null)
    && (!genre || (r.normalized_genre ?? "Unknown") === genre));
  const byDay = new Map<string, CalendarRow[]>();
  for (const r of list) byDay.set(r.calendar_date!, [...(byDay.get(r.calendar_date!) ?? []), r]);
  const [days, setDays] = useState(10);
  const dayList = [...byDay.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  // the pictures of all days on screen in one request
  const ids = dayList.slice(0, days).flatMap(([, x]) => preview(x)).map((r) => r.app_id).filter((x): x is number => x != null);
  const icons = useQuery(`cal-icons:${ids.join()}`, () => api.meta(ids), { ttlMs: 10 * 60_000, enabled: ids.length > 0 }).data;

  return (
    <>
      <div className="flex flex-wrap items-end gap-3">
        <Chips label="View" value={view} onChange={(v) => set("view", v === "list" ? "" : v)} options={[{ value: "list", label: "List" }, { value: "month", label: "Month grid" }]} />
        <Select label="Genre" value={genre} onChange={(v) => set("genre", v)} className="min-w-40">
          <option value="">All genres</option>
          {genres.map((g) => <option key={g} value={g}>{genreName(g)}</option>)}
        </Select>
        <label className="flex items-center gap-2 pb-2 text-sm"><input type="checkbox" checked={charted} onChange={(e) => set("charted", e.target.checked ? "1" : "")} /> Only games that reached a ranking chart</label>
      </div>
      <Note>
        <b>Store listing</b> dates come from the App Store or Google Play page (Apple: first release; Google Play: “Released on”). <b>Release reports</b> come from imported publisher or editorial sources, labelled as announced, regional or reported. We only list games that appeared in something we track, so this is not every release in the stores.
      </Note>
      {view === "month" && <MonthGrid byDay={byDay} from={from} to={to} onJump={() => setDays(dayList.length)} />}
      {truncated && <Note tone="warn">This range has more releases than we show at once ({rows.length}). Pick a shorter range to see all of them.</Note>}
      <Section title={`${list.length} ${list.length === 1 ? "release" : "releases"} · ${date(from)} – ${date(to)}`} hint={refreshing ? "Updating…" : undefined}>
        {list.length ? (
          <div className="space-y-3">
            {dayList.slice(0, days).map(([day, items]) => (
              <Day key={day} day={day} items={items} icons={icons} />
            ))}
            {dayList.length > days && <div className="text-center"><button type="button" className="btn" onClick={() => setDays(days + 10)}>Show more days ({dayList.length - days} left)</button></div>}
          </div>
        ) : <Card><Empty icon="📅" title="No releases in these dates">Try a longer period, or remove a filter.</Empty></Card>}
      </Section>
    </>
  );
}

type Icons = Awaited<ReturnType<typeof api.meta>> | undefined;
const ranked = (items: CalendarRow[]) => [...items].sort((a, b) => (a.best_rank ?? 9999) - (b.best_rank ?? 9999));
const preview = (items: CalendarRow[]) => ranked(items).slice(0, items.length <= 8 ? 8 : 6);
/** One day: games that reached a chart first, the rest behind a button. */
function Day({ day, items, icons }: { day: string; items: CalendarRow[]; icons: Icons }) {
  const [all, setAll] = useState(false);
  const vis = all ? ranked(items) : preview(items);
  const ids = vis.map((r) => r.app_id).filter((x): x is number => x != null);
  const own = useQuery(`cal-meta:${ids.join()}`, () => api.meta(ids), { ttlMs: 10 * 60_000, enabled: all });
  const icon = (id: number) => (own.data?.get(id) ?? icons?.get(id))?.icon ?? null;
  return (
    <Card pad={false}>
      <h3 id={`d-${day}`} className="border-b border-line px-4 py-2 text-sm font-semibold">{date(day)} <span className="font-normal text-muted">· {items.length}</span></h3>
      <ul className="divide-y divide-line">{vis.map((r, i) => <Item key={`${r.kind}-${r.app_id ?? r.release_id}-${i}`} r={r} icon={r.app_id ? icon(r.app_id) : undefined} />)}</ul>
      {vis.length < items.length && <button type="button" className="min-h-11 w-full border-t border-line text-sm font-semibold text-accent" onClick={() => setAll(true)}>Show all {items.length}</button>}
    </Card>
  );
}

/** Releases without a date. Loads on its own: a failure here shows a retry and leaves the calendar alone. */
function Undated({ q }: { q: ReturnType<typeof useQuery<CalendarRow[]>> }) {
  if (q.error && !q.data) return <Section title="Releases without a date"><ErrorBox error={q.error} retry={q.reload} /></Section>;
  if (!q.data) return <Section title="Releases without a date"><Loading rows={2} /></Section>;
  const preReg = q.data.filter((u) => u.kind === "pre_registration");
  const announced = q.data.filter((u) => u.kind === "external_report");
  return (
    <>
      {preReg.length > 0 && (
        <Section title="Pre-registration on Google Play" hint={<>No release date yet. <Help>Games in Google's own “pre-register” lists. Google does not give a date, so none is shown.</Help></>}>
          <Card pad={false}><ul className="divide-y divide-line">{preReg.map((r, i) => <Item key={`p${r.app_id}-${i}`} r={r} />)}</ul></Card>
        </Section>
      )}
      {announced.length > 0 && (
        <Section title="Announced, no date">
          <Card pad={false}><ul className="divide-y divide-line">{announced.map((r) => <Item key={`a${r.release_id}`} r={r} />)}</ul></Card>
        </Section>
      )}
    </>
  );
}

function Item({ r, icon }: { r: CalendarRow; icon?: string | null }) {
  const st = r.kind === "external_report" ? RELEASE_STATUS[r.status] : null;
  const name = r.app_id ? <Link to={`/game/${r.app_id}`} className="font-semibold hover:text-accent">{r.title}</Link> : <span className="font-semibold">{r.title}</span>;
  return (
    <li className="flex items-center gap-3 px-4 py-2.5">
      {icon !== undefined && <GameIcon src={icon} name={r.title ?? "?"} size={36} />}<div className="min-w-0 flex-1">
      <div className="flex flex-wrap items-center gap-1.5">
        {name}
        {r.status === "scheduled" && <Badge tone="info">Scheduled</Badge>}
        {st && <Badge tone={st.tone}>{st.label}</Badge>}
        {r.best_rank != null && <Badge tone="ok">Charted · best #{r.best_rank}</Badge>}
      </div>
      <p className="text-xs text-muted">
        {[KIND_LABEL[r.kind], r.store_id ? storeName(r.store_id) : null, r.normalized_genre ? genreName(r.normalized_genre) : null,
          r.kind === "external_report" && r.date_basis ? DATE_BASIS[r.date_basis] : null,
          r.region && r.kind === "external_report" ? r.region : null].filter(Boolean).join(" · ")}
        {r.kind === "store_listing" && r.first_observed && r.calendar_date && r.first_observed > r.calendar_date ? ` · first seen by us ${date(r.first_observed)}` : ""}
      </p></div>
    </li>
  );
}

/** Seven-column month grid with the number of releases per day; tap a day to jump to it. */
function MonthGrid({ byDay, from, to, onJump }: { byDay: Map<string, CalendarRow[]>; from: string; to: string; onJump: () => void }) {
  const months: string[] = [];
  for (let d = new Date(`${to.slice(0, 7)}-01T00:00:00Z`); d.toISOString().slice(0, 7) >= from.slice(0, 7); d.setUTCMonth(d.getUTCMonth() - 1)) {
    months.push(d.toISOString().slice(0, 7));
    if (months.length >= 4) break;
  }
  const [open, setOpen] = useState(months[0]);
  const m = open ?? months[0];
  const first = new Date(`${m}-01T00:00:00Z`);
  const lead = (first.getUTCDay() + 6) % 7;      // Monday first
  const daysIn = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  const cells = [...Array(lead).fill(null), ...Array.from({ length: daysIn }, (_, i) => `${m}-${String(i + 1).padStart(2, "0")}`)];
  return (
    <Card>
      {months.length > 1 && <Chips label="Month" value={m} onChange={setOpen} options={months.map((x) => ({ value: x, label: new Date(`${x}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" }) }))} />}
      <div className="mt-2 grid grid-cols-7 gap-1 text-center text-xs">
        {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => <div key={d} className="font-semibold text-muted">{d}</div>)}
        {cells.map((c, i) => {
          if (!c) return <div key={`e${i}`} />;
          const n = byDay.get(c)?.length ?? 0;
          const inRange = c >= from && c <= to;
          return (
            <button type="button" key={c} disabled={!n} onClick={() => { onJump(); setTimeout(() => document.getElementById(`d-${c}`)?.scrollIntoView({ behavior: "smooth" }), 50); }}
              className={`rounded-lg py-1.5 ${!inRange ? "opacity-30" : n ? "bg-accent/15 font-semibold text-accent" : "bg-sunken/60"}`}
              aria-label={`${date(c)}: ${n} releases`}>
              {Number(c.slice(8))}<span className="block text-[10px] tabular-nums">{n || "\u00a0"}</span>
            </button>
          );
        })}
      </div>
    </Card>
  );
}
