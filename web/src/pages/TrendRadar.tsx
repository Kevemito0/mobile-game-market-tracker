import { SaveButton } from "../components/Save";
import { SourceButton } from "../components/SourceInspector";
import { useMemo, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../lib/data";
import { useAsync } from "../lib/hooks";
import { intelApi } from "../lib/intel";
import { radarApi } from "../lib/radar";
import { date, num, plural } from "../lib/format";
import {
  ALERTS, KIND, QUALITY, SECTIONS, STAGES, TYPE_LABEL, WINDOWS, cautions, gameMatches, gate, inSection, points, scopeName, segMatches, share, signed, stageOf, trendApi, watched, weekly,
  type Alert, type SectionKey, type Seg, type TrendFilters, type TrendGame, type TrendRun,
} from "../lib/trends";
import { Badge, Card, Chips, Empty, GameIcon, Help, Load, Note, Page, Section, Select, Stat } from "../components/ui";
import { MaturityChart, TrendCharts, Waiting } from "../components/TrendCharts";

type Tab = "trends" | "charts" | "alerts" | "data";
const NO: TrendFilters = { genre: "", mechanic: "", developer: "", stage: "", quality: "", age: "" };
type Names = Map<number, { name: string; icon: string | null }>;

function useGames(ids: number[]): Names {
  const u = [...new Set(ids)].slice(0, 200);
  const q = useAsync(async (): Promise<Names> => {
    if (!u.length) return new Map();
    const [m, c] = await Promise.all([api.meta(u), api.catalogFor(u)]);
    const names = new Map(c.map((x) => [x.app_id, x.en_name ?? x.canonical_name]));
    return new Map(u.map((i) => [i, { name: names.get(i) ?? `Game ${i}`, icon: m.get(i)?.icon ?? null }]));
  }, [u.join()]);
  return q.data ?? new Map();
}

export default function TrendRadar() {
  const [q, setQ] = useSearchParams();
  const tab = (["charts", "alerts", "data"].includes(q.get("tab") ?? "") ? q.get("tab") : "trends") as Tab;
  const set = (o: Record<string, string>) => { const n = new URLSearchParams(q); for (const [k, v] of Object.entries(o)) if (v) n.set(k, v); else n.delete(k); setQ(n, { replace: true }); };
  const run = useAsync(() => trendApi.run(), []);
  return (
    <Page title="Trend Radar" subtitle="Which kinds of games gain or lose room on the charts, and how sure we can be. Nothing is called a trend before the data allows it.">
      <Chips label="Part of the page" value={tab} onChange={(t) => set({ tab: t === "trends" ? "" : t })} options={[{ value: "trends", label: "Trends" }, { value: "charts", label: "Charts" }, { value: "alerts", label: "Alerts" }, { value: "data", label: "Data readiness" }]} />
      <Load q={run} empty={(r) => (r ? null : <Empty title="No trend results yet">The daily job writes them after the next collection.</Empty>)}>{(r) => <Body run={r!} tab={tab} q={q} set={set} />}</Load>
    </Page>
  );
}

function Body({ run, tab, q, set }: { run: TrendRun; tab: Tab; q: URLSearchParams; set: (o: Record<string, string>) => void }) {
  const scopes = Object.keys(run.scopes).sort((a, b) => Number(b === "all") - Number(a === "all") || a.localeCompare(b)), want = q.get("scope") ?? "all", scope = run.scopes[want] ? want : scopes[0], info = run.scopes[scope];
  const all = useAsync(() => trendApi.scope(run.run_id, "all"), [run.run_id]);
  const own = useAsync(() => (scope === "all" ? Promise.resolve([] as Seg[]) : trendApi.scope(run.run_id, scope)), [run.run_id, scope]);
  const gs = scope.startsWith("market:") ? "all" : scope, games = useAsync(() => trendApi.games(run.run_id, gs), [run.run_id, gs]);
  if (tab === "alerts") return <AlertCenter />;
  const days = info.complete_days;
  return (
    <>
      {days < gate(run, "direction", scope).need && <Note tone="warn"><b>{plural(days, "day")} of complete charts so far.</b> You can see what the charts look like today. Trends, stages and forecasts stay empty until there is enough history: directions from {date(gate(run, "direction", scope).earliest)}, stages from {date(gate(run, "lifecycle", scope).earliest)} at the earliest.</Note>}
      <div className="grid gap-3 sm:grid-cols-2">
        <Select label="Market" value={scope} onChange={(s) => set({ scope: s === "all" ? "" : s, seg: "" })}>
          {scopes.map((s) => <option key={s} value={s}>{scopeName(s)}</option>)}
        </Select>
        <p className="self-end text-sm text-muted">Charts until {date(info.last_day)} · {plural(info.charts, "chart")} · {num(info.games)} games{info.missing.length ? ` · ${plural(info.missing.length, "day")} missing` : ""}{info.store !== "apple_app_store" ? ". This store is its own market; its numbers cannot be compared with others." : ""}</p>
      </div>
      {tab === "data" ? <Readiness run={run} scope={scope} /> :
        <Load q={all}>{(a) => <Load q={scope === "all" ? { ...own, data: a, stale: false } : own}>{(o) => <Load q={games}>{(g) => tab === "charts"
          ? <ChartsTab run={run} scope={scope} all={a} rows={scope === "all" ? a : o} games={g} q={q} set={set} />
          : <TrendsTab run={run} scope={scope} all={a} rows={scope === "all" ? a : o} games={g} q={q} set={set} />}</Load>}</Load>}</Load>}
    </>
  );
}
interface T { run: TrendRun; scope: string; all: Seg[]; rows: Seg[]; games: TrendGame[]; q: URLSearchParams; set: (o: Record<string, string>) => void }

function ChartsTab({ run, scope, all, rows, games, q, set }: T) {
  const names = useGames(games.slice(0, 5).map((g) => g.app_id)), want = q.get("seg") ?? "";
  const sel = rows.some((r) => r.seg_key === want) ? want : rows.find((r) => r.seg_type === "genre")?.seg_key ?? rows[0]?.seg_key ?? "";
  if (!rows.length) return <Empty title="Nothing to draw for this market">No group with known traits is on its charts.</Empty>;
  return <TrendCharts run={run} scope={scope} rows={rows} all={all} games={games} name={(i) => names.get(i)?.name ?? `Game ${i}`} sel={sel} setSel={(k) => { set({ seg: k }); window.scrollTo({ top: 0, behavior: "smooth" }); }} />;
}

function TrendsTab({ run, scope, all, rows, games, q, set }: T) {
  const sec = SECTIONS.find((s) => s.key === q.get("show")) ?? SECTIONS[0], [f, setF] = useState<TrendFilters>(NO), [win, setWin] = useState("28"), [n, setN] = useState(8);
  const tax = useAsync(() => intelApi.taxonomy(), []), label = useMemo(() => { const m = new Map((tax.data ?? []).map((t) => [t.attr_key, t.label])); return (k: string) => m.get(k) ?? k.replace(/^genre_/, "").replace(/_/g, " "); }, [tax.data]);
  const src = sec.key === "regional" ? all : rows, gscope = sec.key === "regional" || (sec.key === "breakout" && scope.startsWith("market:")) ? "all" : scope;
  const g = gate(run, sec.gate, gscope), W = Number(win);
  const hits = src.filter((s) => inSection(s, sec.key) && segMatches(s, f)).sort((a, b) => Math.abs(weekly(b, W) ?? 0) - Math.abs(weekly(a, W) ?? 0) || b.share - a.share);
  const gm = games.filter((x) => gameMatches(x, f)), pick = (t: Seg["seg_type"]) => rows.filter((r) => r.seg_type === t);
  const vis = hits.slice(0, n), names = useGames([...vis.flatMap((s) => s.top_games.slice(0, 4)), ...(sec.key === "breakout" ? gm.slice(0, n).map((x) => x.app_id) : [])]);
  const upd = (k: keyof TrendFilters) => (v: string) => { setF({ ...f, [k]: v }); setN(8); }, on = Object.values(f).some(Boolean);
  const isGame = sec.key === "breakout";
  return (
    <>
      <Chips label="Kind of trend" value={sec.key} onChange={(k: SectionKey) => { set({ show: k === "emerging" ? "" : k }); setN(8); }} options={SECTIONS.map((s) => ({ value: s.key, label: s.label, count: s.key === "breakout" ? games.filter((x) => x.status !== "watching").length : (s.key === "regional" ? all : rows).filter((x) => inSection(x, s.key)).length }))} />
      <details className="rounded-2xl border border-line bg-panel px-4 py-3" open={on}>
        <summary className="cursor-pointer text-sm font-semibold">Filters{on ? " (active)" : ""}</summary>
        <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-4">
          <Select label="Genre" value={f.genre} onChange={upd("genre")}><option value="">Any</option>{pick("genre").map((r) => <option key={r.seg_key} value={r.items[0]}>{r.name}</option>)}</Select>
          <Select label="Mechanic" value={f.mechanic} onChange={upd("mechanic")}><option value="">Any</option>{pick("mechanic").map((r) => <option key={r.seg_key} value={r.items[0]}>{r.name}</option>)}</Select>
          {isGame ? <Select label="Released" value={f.age} onChange={upd("age")}><option value="">Any time</option>{[7, 14, 30, 60].map((d) => <option key={d} value={d}>In the last {d} days</option>)}</Select> : <>
            <Select label="Publisher" value={f.developer} onChange={upd("developer")}><option value="">Any</option>{pick("developer").map((r) => <option key={r.seg_key} value={r.name}>{r.name}</option>)}</Select>
            <Select label="Stage" value={f.stage} onChange={upd("stage")}><option value="">Any</option>{STAGES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}</Select>
            <Select label="Evidence" value={f.quality} onChange={upd("quality")}><option value="">Any</option><option value="low">Weak or better</option><option value="medium">Medium or better</option><option value="high">Strong</option></Select>
            <Select label="Change over" value={win} onChange={setWin}><option value="28">28 days (tested)</option>{WINDOWS.map((w) => <option key={w} value={w}>{w} days</option>)}</Select></>}
        </div>
        {on && <button className="btn mt-3" onClick={() => setF(NO)}>Clear filters</button>}
      </details>
      <Section title={sec.label} hint={<>{sec.what} <Help label="What is the rule?">{sec.rule}</Help></>}>
        {isGame ? <>
          {!g.ready && <div className="mb-3"><Waiting run={run} scope={gscope} method={sec.gate}>No game can be called a breakout yet. These are the strongest new games so far, to keep an eye on.</Waiting></div>}
          {gm.length ? <div className="grid gap-3 md:grid-cols-2">{gm.slice(0, n).map((x) => <GameCard key={x.app_id} g={x} names={names} label={label} scope={gscope} />)}</div> : <Empty title="No game matches">{on ? "Try fewer filters." : "No new or fast rising game is on these charts."}</Empty>}
        </> : !g.ready ? <Waiting run={run} scope={gscope} method={sec.gate}>{sec.label} cannot be judged yet. {sec.rule}</Waiting>
          : !hits.length ? <Empty title="Nothing meets the rule yet">{on ? "Try fewer filters. " : ""}{sec.rule}</Empty>
          : <div className="grid gap-3 lg:grid-cols-2">{vis.map((s) => <SegCard key={s.seg_key} s={s} names={names} label={label} win={W} open={() => set({ tab: "charts", seg: s.seg_key, scope: s.scope === "all" ? "" : s.scope })} />)}</div>}
        {(isGame ? gm.length : g.ready ? hits.length : 0) > n && <button className="btn mt-3 w-full" onClick={() => setN(n + 8)}>Show more</button>}
      </Section>
      {!gate(run, "direction", scope).ready && !isGame && <Now rows={rows} f={f} days={run.scopes[scope].complete_days} open={(k) => set({ tab: "charts", seg: k })} />}
    </>
  );
}

/** What can be said without history: sizes today. */
function Now({ rows, f, days, open }: { rows: Seg[]; f: TrendFilters; days: number; open: (k: string) => void }) {
  const [t, setT] = useState<Seg["seg_type"]>("genre"), R = rows.filter((r) => r.seg_type === t && segMatches(r, { ...f, stage: "", quality: "" })).slice(0, 10);
  return (
    <Section title="What the charts look like now, in our newest lists" hint={`Sizes, not trends. ${days > 1 ? "The change since our first day is shown only for information; it is well within normal day-to-day movement." : ""}`}>
      <Chips label="Groups" value={t} onChange={setT} options={(["genre", "mechanic", "setting", "core_loop", "hybrid", "developer"] as const).map((k) => ({ value: k, label: TYPE_LABEL[k] === "Core loop" ? "Core loops" : `${TYPE_LABEL[k]}s` }))} />
      <Card className="mt-3" pad={false}>
        {R.length ? <ul className="divide-y divide-line">{R.map((r) => (
          <li key={r.seg_key}><button className="grid w-full grid-cols-[1fr_auto] items-center gap-3 px-4 py-2.5 text-left hover:bg-sunken" onClick={() => open(r.seg_key)}>
            <span className="min-w-0"><span className="block truncate font-medium">{r.name}</span><span className="block text-xs text-muted">{plural(r.games, "game")} · {plural(r.developers, "publisher")}{r.top_game_share >= 0.5 && r.games > 1 ? " · one game holds half of it" : ""}</span></span>
            <span className="text-right tabular-nums"><span className="block font-semibold">{share(r.share)}</span><span className="block text-xs text-muted">{points(r.change_pp)}</span></span></button></li>))}</ul>
          : <p className="p-4 text-sm text-muted">No group of this kind on these charts{Object.values(f).some(Boolean) ? " with these filters" : ""}.</p>}
      </Card>
    </Section>
  );
}

const Fact = ({ k, v }: { k: string; v: ReactNode }) => <div><dt className="text-xs text-muted">{k}</dt><dd className="font-semibold tabular-nums">{v}</dd></div>;

function SegCard({ s, names, label, win, open }: { s: Seg; names: Names; label: (k: string) => string; win: number; open: () => void }) {
  const st = stageOf(s.stage), w = weekly(s, win), a = Object.entries(s.arrival?.markets ?? {}), c = (x: string) => x.split(":")[2].toUpperCase(), lag = s.lead_lag?.[0];
  const names_ = (state: string) => a.filter(([, v]) => v.state === state).map(([k]) => c(k)).join(", ");
  return (
    <Card>
      <div className="flex items-start justify-between gap-3"><div className="min-w-0"><h3 className="text-lg font-semibold leading-snug">{s.name}</h3><p className="text-sm text-muted">{TYPE_LABEL[s.seg_type]} · {scopeName(s.scope)}{s.items.length > 1 ? ` · ${s.items.map(label).join(" and ")}` : ""}</p></div></div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5"><SaveButton compact kind="trend" id={`${s.scope}|${s.seg_type}|${s.items.join("|")}`} title={`${s.name} (${scopeName(s.scope)})`} /><SourceButton target={{ kind: "calc", topic: "trend", title: s.name, facts: [["Days used", `${s.days}`], ["Until", date(s.last_day)], ["Games", num(s.games)], ["Market", scopeName(s.scope)]] }} /><Badge tone={st.tone}>{st.label}</Badge><Badge tone={QUALITY[s.quality].tone}>{QUALITY[s.quality].label}</Badge>{(s.driver === "single_game" || s.driver === "single_publisher") && <Badge tone="warn">{s.driver === "single_game" ? "One game drives this" : "One publisher drives this"}</Badge>}{s.warnings.includes("collection_change") && <Badge tone="warn">Our collection changed</Badge>}</div>
      <dl className="mt-3 grid grid-cols-3 gap-x-4 gap-y-3 text-sm">
        <Fact k="Change a week" v={<>{signed(w)}{win === 28 && s.growth_lo !== null && s.growth_hi !== null && <span className="block text-xs font-normal text-muted">{signed(s.growth_lo)} to {signed(s.growth_hi)}</span>}</>} />
        <Fact k="Change in share" v={points(win === 28 ? s.change_pp : s.windows?.[String(win)]?.points)} />
        <Fact k="Speeding up?" v={s.acceleration === null ? "not measured" : signed(s.acceleration)} />
        <Fact k="Share now" v={share(s.share)} /><Fact k="Games" v={num(s.games)} /><Fact k="Publishers" v={num(s.developers)} />
        {s.scope === "all" && <Fact k="Countries" v={num(s.countries)} />}<Fact k="Days used" v={`${s.days}`} /><Fact k="Until" v={date(s.last_day)} />
      </dl>
      <h4 className="mt-3 text-sm font-semibold">Why it is here</h4>
      <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm">{s.why.map((x) => <li key={x}>{x}</li>)}
        {lag && <li>{scopeName(lag.first)} moved about {lag.days} days before {scopeName(lag.then)}. An order in time, not a cause.</li>}
        {names_("reached") && <li>Arrived in {names_("reached")}{names_("not_reached") ? `, not yet in ${names_("not_reached")}` : ""}.</li>}
        {(s.saturation?.level === "high" || s.saturation?.level === "medium") && <li>{Object.values(s.saturation.signs).filter(Boolean).length} of {s.saturation.measured} measured signs of a filling market.</li>}</ul>
      <h4 className="mt-3 text-sm font-semibold">Why this might mislead</h4>
      <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm text-muted">{cautions(s).map((x) => <li key={x}>{x}</li>)}</ul>
      {s.top_games.length > 0 && <div className="mt-3 flex flex-wrap gap-2">{s.top_games.slice(0, 4).map((i) => <GameChip key={i} id={i} names={names} />)}</div>}
      <button className="btn mt-3 w-full" onClick={open}>Show the history</button>
    </Card>
  );
}
function GameChip({ id, names }: { id: number; names: Names }) {
  const g = names.get(id);
  return <Link to={`/game/${id}`} className="flex max-w-full items-center gap-2 rounded-xl border border-line px-2 py-1.5 text-sm hover:bg-sunken"><GameIcon src={g?.icon} name={g?.name ?? "…"} size={28} /><span className="max-w-[9rem] truncate">{g?.name ?? "…"}</span></Link>;
}

function GameCard({ g, names, label, scope }: { g: TrendGame; names: Names; label: (k: string) => string; scope: string }) {
  const d = g.detail, n = names.get(g.app_id), top = (v: number | null) => (v === null ? "too few games to compare" : `better than ${Math.floor(v * 100)}%`);
  return (
    <Card>
      <div className="flex items-start gap-3"><GameIcon src={n?.icon} name={n?.name ?? "…"} size={52} />
        <div className="min-w-0"><Link to={`/game/${g.app_id}`} className="block truncate text-lg font-semibold hover:text-accent">{n?.name ?? "…"}</Link>
          <p className="text-sm text-muted">{[d.genre && label(d.genre), ...d.traits.slice(0, 3).map(label)].filter(Boolean).join(" · ") || "Genre not known"}</p></div></div>
      <div className="mt-2 flex flex-wrap gap-1.5"><Badge tone={g.status === "breakout" ? "ok" : g.status === "candidate" ? "info" : "neutral"}>{g.status === "breakout" ? "Breakout" : g.status === "candidate" ? "Possible breakout" : "Keeping an eye on it"}</Badge><Badge>{KIND[g.kind] ?? g.kind}</Badge>{d.holiday_period && <Badge tone="warn">Holiday season</Badge>}</div>
      <dl className="mt-3 grid grid-cols-3 gap-3 text-sm"><Fact k="Best place" v={`#${d.best_now}`} /><Fact k={d.from_start ? "On our first day" : "When it entered"} v={`#${d.best_first}`} />{scope === "all" ? <Fact k="Countries" v={d.countries_now} /> : <Fact k="Days seen" v={`${d.days_seen} of ${d.days}`} />}<Fact k="Released" v={date(d.release)} /><Fact k="Within its genre" v={<span className="text-xs">{top(d.place_in_genre)}</span>} /><Fact k="Among new games" v={<span className="text-xs">{top(d.place_among_new)}</span>} /></dl>
      <p className="mt-3 text-sm text-muted">Seen on {d.days_seen} of {plural(d.days, "day")}{d.from_start ? "; it was there on our first day, so we cannot say when it entered" : ` since ${date(d.present_since)}`}. {d.updated ? `Last update ${date(d.updated)}. ` : ""}{d.other_games_of_developer ? `${plural(d.other_games_of_developer, "other game")} of its publisher on these charts. ` : ""}We cannot see advertising, so a high place may be paid for.</p>
    </Card>
  );
}

// --- alerts --------------------------------------------------------------------------------------
function AlertCenter() {
  const q = useAsync(() => trendApi.alerts(), []), mine = useAsync(() => radarApi.mine().catch(() => null), []), [show, setShow] = useState<"open" | "saved" | "dismissed">("open"), [busy, setBusy] = useState(""), [n, setN] = useState(20);
  const saved = mine.data?.saved ?? new Set<string>();
  const act = async (ids: number[], dismissed: boolean) => { setBusy("…"); try { await trendApi.mark(ids, dismissed); setBusy(""); q.reload(); } catch (e) { setBusy(e instanceof Error ? e.message : String(e)); } };
  return (
    <Section title="Alerts" hint="Written by the daily job, at most 20 a day. The same subject is not repeated for 14 days. Nothing is sent by e-mail or to your phone.">
      <Load q={q}>{({ alerts, state }) => {
        const list = alerts.filter((a) => (show === "dismissed" ? state.get(a.alert_id) === true : state.get(a.alert_id) !== true && (show === "open" || watched(a, saved)))), unread = alerts.filter((a) => !state.has(a.alert_id));
        return (<>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <Chips label="Which alerts" value={show} onChange={setShow} options={[{ value: "open", label: "Open", count: alerts.filter((a) => state.get(a.alert_id) !== true).length }, { value: "saved", label: "About my saved ideas" }, { value: "dismissed", label: "Dismissed" }]} />
            {unread.length > 0 && <button className="btn" disabled={busy === "…"} onClick={() => act(unread.map((a) => a.alert_id), false)}>Mark {unread.length} as read</button>}</div>
          {busy && busy !== "…" && <Note tone="warn">Could not save: {busy}</Note>}
          {!list.length ? <Empty icon="🔔" title={alerts.length ? "Nothing in this list" : "No alerts yet"}>{alerts.length ? null : "The first ones can appear once an analysis has enough data, or when the evidence for an idea improves for two days in a row."}</Empty>
            : <ul className="space-y-3">{list.slice(0, n).map((a) => <AlertRow key={a.alert_id} a={a} unread={!state.has(a.alert_id)} saved={watched(a, saved)} dismissed={state.get(a.alert_id) === true} act={act} busy={busy === "…"} />)}</ul>}
          {list.length > n && <button className="btn mt-3 w-full" onClick={() => setN(n + 20)}>Show more</button>}
        </>);
      }}</Load>
    </Section>
  );
}
function AlertRow({ a, unread, saved, dismissed, act, busy }: { a: Alert; unread: boolean; saved: boolean; dismissed: boolean; act: (ids: number[], d: boolean) => void; busy: boolean }) {
  const [open, setOpen] = useState(false), names = useGames(open || a.kind === "breakout" ? a.app_ids.slice(0, 4) : []), e = a.evidence as { weekly_change?: number; games?: number; developers?: number; days?: number; why?: string[]; best_now?: number; from?: string; to?: string };
  const title = a.kind === "breakout" && a.app_ids[0] ? `${names.get(a.app_ids[0])?.name ?? "…"} is unusually strong` : a.title;
  return (
    <li className={`rounded-2xl border bg-panel p-4 ${unread ? "border-accent" : "border-line"}`}>
      <div className="flex flex-wrap items-center gap-1.5"><Badge tone="info">{ALERTS[a.kind] ?? a.kind}</Badge>{unread && <Badge tone="ok">New</Badge>}{saved && <Badge tone="warn">About a saved idea</Badge>}<span className="text-xs text-muted">{date(a.day)} · {scopeName(a.scope)}</span></div>
      <h3 className="mt-1.5 font-semibold">{title}</h3>
      {open && <div className="mt-2 space-y-2 text-sm"><p><b>How it was found:</b> {a.method}. Evidence: {a.confidence === "high" ? "strong" : a.confidence === "medium" ? "medium" : "weak"}.</p>
        <p className="text-muted">{[e.weekly_change !== undefined && e.weekly_change !== null && `${signed(e.weekly_change)} a week`, e.games !== undefined && plural(e.games, "game"), e.developers !== undefined && plural(e.developers, "publisher"), e.best_now !== undefined && `best place #${e.best_now}`, e.days !== undefined && plural(e.days, "complete day"), e.from && e.to && `status went from ${e.from.replace(/_/g, " ")} to ${e.to.replace(/_/g, " ")}`].filter(Boolean).join(" · ")}</p>
        {e.why?.length ? <p>{e.why.join(", ")}.</p> : null}
        {a.app_ids.length > 0 && <div className="flex flex-wrap gap-2">{a.app_ids.slice(0, 4).map((i) => <GameChip key={i} id={i} names={names} />)}</div>}
        {a.opp_keys.length > 0 && <p><Link className="font-semibold text-accent" to="/radar">Look it up on the Opportunity Radar</Link></p>}</div>}
      <div className="mt-3 flex flex-wrap gap-2"><button className="btn" aria-expanded={open} onClick={() => { setOpen(!open); if (unread) act([a.alert_id], false); }}>{open ? "Less" : "Evidence"}</button><button className="btn" disabled={busy} onClick={() => act([a.alert_id], !dismissed)}>{dismissed ? "Restore" : "Dismiss"}</button></div>
    </li>
  );
}

// --- readiness and forecast tests ----------------------------------------------------------------
const FC: Record<string, string> = { not_enough_history: "Not enough history", no_better_than_baseline: "Not better than “nothing changes”", beats_baseline: "Reliable enough to show" };
function Readiness({ run, scope }: { run: TrendRun; scope: string }) {
  const ev = useAsync(() => trendApi.events(), []), err = useAsync(() => trendApi.errors(), []), info = run.scopes[scope], M = run.maturity.methods;
  const ok = (m: TrendRun["maturity"]["methods"][number]) => (m.scopes[scope]?.state === "ready" && m.state !== "waiting") || (m.key === "ratings" && m.state === "ready");
  return (
    <>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4"><Stat label="Complete days" value={info.complete_days} hint={`since ${date(info.first_day)}`} /><Stat label="Missing days" value={info.missing.length} tone={info.missing.length ? "warn" : undefined} hint="shown as gaps, never as zero" /><Stat label="Charts per day" value={info.charts} hint={info.left_out.length ? `${info.left_out.length} newer ones left out for now` : "the same set every day"} /><Stat label="Analyses available" value={`${M.filter(ok).length} of ${M.length}`} /></div>
      <MaturityChart run={run} scope={scope} />
      <Card title="What works today, and what is missing" pad={false}>
        <ul className="divide-y divide-line">{M.map((m) => { const s = m.scopes[scope], r = ok(m); return (
          <li key={m.key} className="flex items-start justify-between gap-3 px-4 py-2.5 text-sm"><span className="min-w-0"><span className="font-medium">{m.label}</span><span className="block text-xs text-muted">{m.missing.length ? m.missing.join(" ") : r ? `Needs ${m.need} days` : `${s?.have ?? 0} of ${m.need} days${s?.earliest ? `, ${date(s.earliest)} at the earliest` : ""}`}</span></span>
            <Badge tone={r ? (m.state === "tested_not_reliable" ? "warn" : "ok") : "neutral"}>{r ? (m.state === "tested_not_reliable" ? "Tested, not reliable" : "Available") : "Waiting"}</Badge></li>); })}</ul>
      </Card>
      <Section title="Forecast tests" hint="A forecast is only shown after it beat the simplest one, “nothing changes”, on days it had not seen.">
        <div className="grid gap-3 md:grid-cols-3">{run.forecasts.map((f) => (
          <Card key={f.horizon} title={`${f.horizon} days ahead`}><Badge tone={f.state === "beats_baseline" ? "ok" : "neutral"}>{FC[f.state] ?? f.state}</Badge>
            {f.state === "not_enough_history" ? <p className="mt-2 text-sm text-muted">{f.days !== undefined ? `${f.days} of ${f.days_needed} complete days.` : "Too few past start days to test this distance."}</p> :
              <div className="mt-2 overflow-x-auto"><table className="w-full text-left text-xs"><thead className="text-muted"><tr><th>Model</th><th className="text-right">Error</th><th className="text-right">Right direction</th></tr></thead><tbody>{Object.entries(f.models ?? {}).map(([k, v]) => <tr key={k} className={k === f.model ? "font-semibold" : ""}><td>{k.replace(/_/g, " ")}</td><td className="text-right tabular-nums">{v.mase?.toFixed(2) ?? "—"}</td><td className="text-right tabular-nums">{v.right_direction == null || k === "last_value" || k === "same_weekday" ? "—" : share(v.right_direction)}</td></tr>)}</tbody></table><p className="mt-2 text-xs text-muted">Error in units of the average daily step (MASE); smaller is better. {f.coverage != null && `${share(f.coverage)} of the real values fell inside the 80% range.`}</p></div>}
          </Card>))}</div>
        <Load q={err} rows={1}>{(e) => <p className="mt-3 text-sm text-muted">{e.length ? e.map((x) => `${x.horizon} days ahead (${x.model.replace(/_/g, " ")}): ${num(x.n)} real outcomes, ${share(x.inside)} inside the range, average error ${(x.mae * 100).toFixed(2)} points against ${(x.baseline_mae * 100).toFixed(2)} for “nothing changes”.`).join(" ") : "No stored forecast has reached its day yet, so nothing can be said about real accuracy."}</p>}</Load>
      </Section>
      <Card title="Changes in how we collect" pad={false} footer="These are our own changes, never market changes. Where one could look like a trend, directions are hidden.">
        <Load q={ev} rows={2}>{(e) => { const own = e.filter((x) => x.scope === scope || x.scope === "everything" || (x.scope === "all" && scope.startsWith("market:apple"))); return own.length ? <ul className="divide-y divide-line">{own.slice(0, 30).map((x) => <li key={x.day + x.kind + x.scope} className="px-4 py-2.5 text-sm"><span className="font-medium">{date(x.day)}</span> <span className="text-muted">{x.detail}</span>{x.blocks && <span className="ml-1.5"><Badge tone="warn">Hides directions</Badge></span>}</li>)}</ul> : <p className="p-4 text-sm text-muted">None recorded for this market.</p>; }}</Load>
      </Card>
    </>
  );
}
