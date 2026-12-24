import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useAtlas, type Atlas } from "../lib/atlas";
import { api } from "../lib/data";
import { chartShort, countryName, date, dateTime, flag, num } from "../lib/format";
import { useRef_ } from "../lib/hooks";
import { useQuery } from "../lib/query";
import { calendar, days as decodeDays, knower, mix, replayApi, step, type ChartRaw, type Day, type Lens, type Spot } from "../lib/replay";
import { useTaxonomy, type Tax } from "../lib/taxonomy";
import { SourceButton } from "../components/SourceInspector";
import { About } from "../components/viz/ChartCard";
import { Card, Chips, Empty, ErrorBox, GameIcon, Loading, Page, Select } from "../components/ui";

const SPEEDS = [["3000", "Slow"], ["1600", "Normal"], ["800", "Fast"]] as const;
const ROW = 48;

export default function Replay() {
  const [sp, setSp] = useSearchParams(), { charts } = useRef_();
  const set = (o: Record<string, string>) => setSp((p) => { const n = new URLSearchParams(p); for (const [k, v] of Object.entries(o)) if (v) n.set(k, v); else n.delete(k); return n; }, { replace: true });
  const lists = useMemo(() => charts.filter((c) => c.is_ranking && c.active !== false).sort((a, b) => Number(b.country === "tr") - Number(a.country === "tr") || chartShort(a).localeCompare(chartShort(b))), [charts]);
  const id = lists.some((c) => c.chart_id === sp.get("list")) ? sp.get("list")! : lists.find((c) => c.chart_id === "apple_app_store:tr:top_free")?.chart_id ?? lists[0]?.chart_id ?? "";
  const q = useQuery(`replay:${id}`, () => replayApi.chart(id), { enabled: !!id, ttlMs: 10 * 60_000 }), atlas = useAtlas(), tax = useTaxonomy();
  return (
    <Page title="Market Replay" subtitle="Go back to any day we recorded, and see the list as it was.">
      {!id ? <Empty icon="replay" title="No list has been read yet">Replay starts with the first complete reading.</Empty> : <>
      <Select label="List" value={id} onChange={(v) => set({ list: v })}>{lists.map((c) => <option key={c.chart_id} value={c.chart_id}>{chartShort(c)}</option>)}</Select>
      {q.error && !q.data ? <ErrorBox error={q.error} retry={q.reload} /> : !q.data || q.stale || !tax.ready || atlas.data === undefined && !atlas.error ? <Loading rows={6} retry={q.reload} />
        : !q.data.days.length ? <Empty icon="replay" title="No day recorded yet">This list has no complete reading so far.</Empty> : <View key={id} id={id} raw={q.data} atlas={atlas.data ?? null} tax={tax} sp={sp} set={set} />}
      </>}
    </Page>
  );
}

function View({ id, raw, atlas, tax, sp, set }: { id: string; raw: ChartRaw; atlas: Atlas | null; tax: Tax; sp: URLSearchParams; set: (o: Record<string, string>) => void }) {
  const all = useMemo(() => decodeDays(raw), [raw]), cal = useMemo(() => calendar(all.map((d) => d.day)), [all]);
  const asked = sp.get("day"), found = all.findIndex((d) => d.day === asked), i = found >= 0 ? found : all.length - 1, d = all[i], last = i === all.length - 1;
  const lens: Lens = sp.get("lens") === "now" ? "now" : "then", [playing, setPlaying] = useState(false), [speed, setSpeed] = useState("1600"), [top, setTop] = useState(15);
  const go = (n: number) => set({ day: all[Math.min(all.length - 1, Math.max(0, n))].day });
  useEffect(() => { if (!playing) return; if (last) { setPlaying(false); return; } const t = setTimeout(() => go(i + 1), Number(speed)); return () => clearTimeout(t); }, [playing, i, speed]);
  const s = useMemo(() => step(all, i), [all, i]), look = useMemo(() => knower(raw, atlas), [raw, atlas]);
  const name = (x: Spot) => atlas?.byId.get(x.app)?.name ?? `Game ${x.app}`;
  const shown = s.rows.slice(0, top), ids = [...new Set([...shown.map((r) => r.spot.app), ...s.entered.slice(0, 8).map((x) => x.app), ...s.left.slice(0, 8).map((x) => x.app)])].sort((a, b) => a - b);
  const meta = useQuery(`icons:${ids.join()}`, () => api.meta(ids), { ttlMs: 10 * 60_000, enabled: !playing });
  const [icons, setIcons] = useState(new Map<number, string | null>());
  useEffect(() => { if (meta.data && !meta.stale) setIcons((o) => { const n = new Map(o); for (const [k, v] of meta.data!) n.set(k, v.icon ?? null); return n; }); }, [meta.data, meta.stale]);
  const missing = cal.filter((c) => !c.read).length;
  const Mini = ({ x, note }: { x: Spot; note: string }) => <li><Link to={`/game/${x.app}`} className="flex items-center gap-2.5 rounded-lg px-2 py-1.5 hover:bg-sunken"><GameIcon src={icons.get(x.app)} name={name(x)} size={28} /><span className="min-w-0 flex-1 truncate text-sm font-semibold">{name(x)}</span><span className="text-xs tabular-nums text-muted">{note}</span></Link></li>;
  return (
    <>
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div><p className="text-xl font-bold tabular-nums">{date(d.day)}</p><p className="text-xs text-muted">Read {dateTime(d.at)} · recorded day {i + 1} of {all.length}{last ? " (the newest)" : ""}</p></div>
          <SourceButton target={{ kind: "calc", topic: "count", title: `Recorded list of ${date(d.day)}`, at: d.at, facts: [["List", id], ["Games on it", num(d.spots.length)]] }} />
        </div>
        <input type="range" min={0} max={Math.max(1, all.length - 1)} value={i} disabled={all.length < 2} onChange={(e) => { setPlaying(false); go(Number(e.target.value)); }} aria-label="Recorded day" aria-valuetext={date(d.day)} className="mt-3 h-8 w-full accent-accent" />
        <div className="flex h-3 gap-px" role="img" aria-label={`${all.length} recorded days, ${missing} days without a reading`}>{cal.map((c) => <span key={c.day} title={`${date(c.day)}${c.read ? "" : ": not read"}`} className={`min-w-px flex-1 rounded-sm ${c.read ? "" : "hatch"}`} style={c.read ? { background: c.day === d.day ? "var(--accent)" : "var(--q3)" } : undefined} />)}</div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button type="button" className="btn" disabled={i === 0} onClick={() => { setPlaying(false); go(i - 1); }}>Previous</button>
          <button type="button" className="btn-primary min-w-20" disabled={all.length < 2} aria-pressed={playing} onClick={() => { if (!playing && last) go(0); setPlaying(!playing); }}>{playing ? "Pause" : "Play"}</button>
          <button type="button" className="btn" disabled={last} onClick={() => { setPlaying(false); go(i + 1); }}>Next</button>
          <Chips label="Speed" value={speed} onChange={setSpeed} options={SPEEDS.map(([value, label]) => ({ value, label }))} />
        </div>
        <p className="mt-3 text-sm text-muted">We started recording this list on {date(all[0].day)}. {all.length < 8 ? `Only ${all.length} day${all.length === 1 ? "" : "s"} exist${all.length === 1 ? "s" : ""}, so this is what you can replay.` : ""} {missing > 0 ? `${missing} day${missing === 1 ? " was" : "s were"} not read (hatched); nothing is filled in.` : "No day in between is missing."}</p>
      </Card>
      <div className="space-y-2">
        <Chips label="What we know about the games" value={lens} onChange={(v) => set({ lens: v === "now" ? "now" : "" })} options={[{ value: "then", label: "As known on that day" }, { value: "now", label: "With today's knowledge" }]} />
        <p className="text-sm text-muted">{lens === "then" ? <>Genres and mechanics as our database had them on {date(d.day)}.{raw.traits_since && d.day < raw.traits_since && <> We began recording them on {date(raw.traits_since)}, so nothing is known for this day.</>}</> : "Looking back: today's genres and mechanics laid over the old list. Good for understanding, but nobody knew this on that day."}</p>
      </div>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_24rem]">
        <Card title="Positions" pad={false}>
          <p className="border-b border-line px-4 py-2 text-xs text-muted">{s.prev ? `Movement since ${date(s.prev)}${s.gap > 1 ? ` (${s.gap} days earlier: the days between were not read)` : ""}` : "The first recorded day: there is nothing earlier to compare with."}</p>
          <ol className="relative" style={{ height: shown.length * ROW }}>{[...shown].sort((a, b) => a.spot.app - b.spot.app).map(({ spot, from }) => { const y = shown.findIndex((r) => r.spot.app === spot.app) * ROW, k = look(spot.concept, d.day, lens), m = from === null ? null : from - spot.rank; return (
            <li key={spot.app} className="absolute inset-x-0 transition-transform duration-500 motion-reduce:transition-none" style={{ transform: `translateY(${y}px)`, height: ROW }}>
              <Link to={`/game/${spot.app}`} className="flex h-full items-center gap-3 px-4 hover:bg-sunken"><span className="w-8 shrink-0 text-right font-bold tabular-nums">{spot.rank}</span><GameIcon src={icons.get(spot.app)} name={name(spot)} size={32} />
                <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{name(spot)}</span><span className="block truncate text-xs text-muted">{k?.genre ? tax.label(k.genre) : lens === "then" ? "Genre not recorded then" : "Genre not known"}</span></span>
                <span className={`w-14 shrink-0 text-right text-sm tabular-nums ${m === null ? "text-muted" : m > 0 ? "text-up" : m < 0 ? "text-down" : "text-muted"}`}>{m === null ? (s.prev ? "entered" : "") : m > 0 ? `▲ ${m}` : m < 0 ? `▼ ${-m}` : "same"}</span></Link></li>); })}</ol>
          {s.rows.length > top && <button type="button" className="min-h-11 w-full border-t border-line text-sm font-semibold text-accent" onClick={() => setTop(top === 15 ? 50 : 200)}>Show more ({s.rows.length - top} left)</button>}
        </Card>
        <div className="min-w-0 space-y-4">
          <Card title={s.prev ? `Entered (${s.entered.length})` : "Entered"}>{!s.prev ? <p className="text-sm text-muted">Unknown on the first recorded day.</p> : s.entered.length ? <ul className="-mx-2">{s.entered.slice(0, 8).map((x) => <Mini key={x.app} x={x} note={`at #${x.rank}`} />)}</ul> : <p className="text-sm text-muted">No game.</p>}{s.entered.length > 8 && <p className="mt-1 text-xs text-muted">The 8 highest of {s.entered.length}.</p>}</Card>
          <Card title={s.prev ? `Left (${s.left.length})` : "Left"}>{!s.prev ? <p className="text-sm text-muted">Unknown on the first recorded day.</p> : s.left.length ? <ul className="-mx-2">{s.left.slice(0, 8).map((x) => <Mini key={x.app} x={x} note={`was #${x.rank}`} />)}</ul> : <p className="text-sm text-muted">No game.</p>}<p className="mt-1 text-xs text-muted">Left this list only. We read {num(d.spots.length)} places, so a game may still be just below.</p></Card>
        </div>
      </div>
      <Share all={all} i={i} lens={lens} look={look} tax={tax} />
      {!playing && <OtherLists id={id} d={d} lens={lens} atlas={atlas} tax={tax} />}
      <Card><About title="About Market Replay" explain={{
        shows: "One store list on each day we read it completely.", interpret: "Press Play, or move the slider. ▲ means a better place than on the recorded day before.",
        how: "Every list is stored once a day and never changed afterwards. What we knew about a game (genre, mechanics) is stored with the dates between which we believed it.", why: "Judging an old idea fairly means using only what could be known then.",
        limits: "Our history is short. Rankings are places, not downloads or money. With today's knowledge an old day looks clearer than it was.", sources: "The store's own list on that day.",
        next: <>For movement over many days, use the <Link className="link" to="/trend-radar">Trend Radar</Link>; it says when there is enough history.</> }} /></Card>
    </>
  );
}

/** Places per genre or mechanic, day by day up to the chosen one. */
function Share({ all, i, lens, look, tax }: { all: Day[]; i: number; lens: Lens; look: ReturnType<typeof knower>; tax: Tax }) {
  const [by, setBy] = useState<"genre" | "traits">("genre");
  const cols = all.slice(Math.max(0, i - 6), i + 1).map((d) => ({ d, m: mix(d.spots, (c) => look(c, d.day, lens), by) })), now = cols[cols.length - 1].m;
  const keys = [...new Set(cols.flatMap((c) => [...c.m.counts.keys()]))].filter((k) => by === "genre" || tax.dim(k) === "mechanic").sort((a, b) => (now.counts.get(b) ?? 0) - (now.counts.get(a) ?? 0) || a.localeCompare(b)).slice(0, 10);
  const max = Math.max(1, ...cols.flatMap((c) => keys.map((k) => c.m.counts.get(k) ?? 0)));
  return (
    <Card title={by === "genre" ? "Genres on this list" : "Mechanics on this list"} action={<Chips label="Count" value={by} onChange={(v) => setBy(v as "genre")} options={[{ value: "genre", label: "Genres" }, { value: "traits", label: "Mechanics" }]} />} pad={false}>
      {!keys.length ? <p className="p-4 text-sm text-muted">Nothing was recorded about these games by {date(all[i].day)}. Switch to today's knowledge to look back.</p> : (
        <div className="overflow-x-auto p-3" tabIndex={0} role="region" aria-label="Places per day"><table className="w-full border-separate border-spacing-0.5 text-sm">
          <thead><tr className="text-xs text-muted"><th className="text-left font-semibold">Places held</th>{cols.map((c) => <th key={c.d.day} className="min-w-12 px-1 text-center font-semibold">{c.d.day.slice(8)}.{c.d.day.slice(5, 7)}.</th>)}</tr></thead>
          <tbody>{keys.map((k) => <tr key={k}><th scope="row" className="max-w-40 truncate pr-2 text-left font-medium">{tax.label(k)}</th>{cols.map((c) => { const n = c.m.counts.get(k) ?? 0, st = Math.max(1, Math.ceil((n / max) * 7)); return c.m.known ? <td key={c.d.day} className={`h-8 rounded text-center tabular-nums ${n ? `heat${st}` : "text-muted"}`} style={{ background: n ? `var(--q${st})` : "var(--sunken)" }}>{n}</td> : <td key={c.d.day} className="hatch h-8 rounded" title="Not recorded" />; })}</tr>)}
            <tr className="text-xs text-muted"><th scope="row" className="text-left font-normal">Nothing known</th>{cols.map((c) => <td key={c.d.day} className="text-center tabular-nums">{c.m.unknown}</td>)}</tr></tbody></table></div>)}
      <p className="border-t border-line px-4 py-2 text-xs text-muted">{by === "traits" ? "A game can have several mechanics. " : ""}When the number of places we know nothing about changes, the other numbers change too, without any change in the market.</p>
    </Card>
  );
}

/** The same kind of list in other countries, and the ideas scored on that day. */
function OtherLists({ id, d, lens, atlas, tax }: { id: string; d: Day; lens: Lens; atlas: Atlas | null; tax: Tax }) {
  const [open, setOpen] = useState(false), q = useQuery(`replay-day:${d.day}`, () => replayApi.day(d.day), { enabled: open, ttlMs: 10 * 60_000 });
  const [store, , type] = id.split(":"), raw = q.data;
  const rows = useMemo(() => {
    if (!raw) return [];
    const k = new Map(raw.known.map((x) => [x[0], x[1] === null ? null : raw.keys[x[1]] ?? null]));
    return Object.entries(raw.lists).filter(([c]) => c.startsWith(`${store}:`) && c.endsWith(`:${type}`)).map(([c, l]) => {
      const cc = c.split(":")[1], m = mix(l.a.map((app, i) => ({ app, concept: l.g[i] ?? null, rank: i + 1 })), (x) => { if (x === null) return null; const g = lens === "now" ? atlas?.byId.get(x)?.genre : k.get(x); return g ? { genre: g, traits: [] } : null; }, "genre");
      const same = new Set(l.a), here = d.spots.filter((s) => same.has(s.app)).length;
      return { c, cc, first: l.a[0], m, here };
    }).sort((x, y) => Number(y.c === id) - Number(x.c === id) || y.here - x.here);
  }, [raw, lens, atlas, id, d]);
  if (!open) return <button type="button" className="btn w-full" onClick={() => setOpen(true)}>Show other countries and opportunity scores of {date(d.day)}</button>;
  if (q.error && !raw) return <ErrorBox error={q.error} retry={q.reload} />;
  if (!raw || q.stale) return <Loading rows={4} />;
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Card title="The same list elsewhere on that day" pad={false}>{rows.length < 2 ? <p className="p-4 text-sm text-muted">No other country has this kind of list on that day.</p> : <ul className="divide-y divide-line text-sm">{rows.map((r) => { const g = [...r.m.counts].sort((a, b) => b[1] - a[1]).slice(0, 2); return <li key={r.c} className="px-4 py-2.5"><p className="flex justify-between gap-2"><b>{flag(r.cc)} {countryName(r.cc)}</b>{r.c !== id && <span className="tabular-nums text-muted">{r.here} games in common</span>}</p><p className="text-muted">First: {atlas?.byId.get(r.first)?.name ?? `Game ${r.first}`}. {g.length ? `Most places: ${g.map(([k, n]) => `${tax.label(k)} (${n})`).join(", ")}; ${r.m.unknown} unknown.` : "Genres not recorded then."}</p></li>; })}</ul>}</Card>
      <Card title="Opportunity scores of that day" pad={false}>{raw.ideas.length ? <><ul className="divide-y divide-line text-sm">{raw.ideas.map((o) => <li key={o.key}><Link to={`/radar?opp=${encodeURIComponent(o.key)}`} className="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-sunken"><span className="min-w-0"><b className="block truncate">{o.name ?? o.key}</b><span className="text-xs text-muted">{o.games} games, {Math.round(o.coverage)}% of the evidence</span></span><span className="shrink-0 tabular-nums">{Math.round(o.points)} points</span></Link></li>)}</ul><p className="border-t border-line px-4 py-2 text-xs text-muted">As stored on that day, method {raw.ideas[0].version}, settings {raw.ideas[0].config}. Scores of different methods cannot be compared. Not a chance of success.</p></>
        : <p className="p-4 text-sm text-muted">No score was stored on that day.{raw.scores_since && <> The first scores are from {date(raw.scores_since)}.</>} We do not calculate them afterwards.</p>}</Card>
    </div>
  );
}
