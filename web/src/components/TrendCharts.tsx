/** The twelve charts of the Trend Radar. Each one draws measured values only and says what is missing otherwise. */
import { useMemo, useState, type ReactNode } from "react";
import { Area, Bar, CartesianGrid, ComposedChart, Line, ReferenceArea, ReferenceLine, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis, ZAxis } from "recharts";
import { useAsync } from "../lib/hooks";
import { countryName, date, num, plural, shortDate } from "../lib/format";
import { SIGNS, STAGES, WINDOWS, calendar, comparePeriods, gate, scopeName, share, signed, stageOf, trendApi, type Seg, type TrendGame, type TrendRun } from "../lib/trends";
import { ChartCard, InView, Legend, NotEnough, type Explain, type Takeaway } from "./viz/ChartCard";
import { HBars, Heatmap, Lines, tooltipStyle } from "./viz/charts";
import { AXIS, GRID, slot } from "./viz/palette";
import { Chips, Load, Progress, Select } from "./ui";

const LIMITS = "Chart positions are not downloads or revenue. We see only the charts we collect.";
const SRC = "Store ranking charts, one complete reading a day.";
const ex = (shows: string, how: string, why: string, interpret: string, limits = LIMITS): Explain => ({ shows, how, why, interpret, limits, sources: SRC });
const early = (text: ReactNode): Takeaway => ({ kind: "insufficient", text });
const seen = (text: ReactNode): Takeaway => ({ kind: "observed", text });

/** Why a chart is empty, how far the data is, and when it can be ready at the earliest. */
export function Waiting({ run, scope, method, children }: { run: TrendRun; scope: string; method: string; children?: ReactNode }) {
  const g = gate(run, method, scope);
  return (
    <NotEnough>
      <div className="w-full max-w-sm space-y-2">
        <p>{children ?? "There is not enough history for this yet."}</p>
        <Progress value={Math.min(g.have, g.need)} max={g.need} label="Complete chart days" />
        {g.earliest && <p className="text-xs">Ready on {date(g.earliest)} at the earliest, if no day is missed.</p>}
      </div>
    </NotEnough>
  );
}
const NoneYet = ({ children }: { children: ReactNode }) => <NotEnough><p>{children}</p></NotEnough>;

/** Two hues around a neutral zero: blue = gains, orange = losses. */
export const diverging = (max: number) => (v: number) => {
  const p = Math.round(Math.min(1, Math.abs(v) / (max || 1)) * 70);
  return { background: `color-mix(in oklab, var(${v >= 0 ? "--s1" : "--s2"}) ${p}%, var(--sunken))`, color: "var(--fg)" };
};

interface P { run: TrendRun; scope: string; rows: Seg[]; all: Seg[]; games: TrendGame[]; name: (id: number) => string; sel: string; setSel: (k: string) => void }

export function TrendCharts(p: P) {
  return (
    <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-2">
      <div className="min-w-0 lg:col-span-2"><History {...p} /></div>
      {([Countries, GenreMechanic, Concentration, Breakouts, SpeedMap, DemandSupply, Signs, Diffusion, StageLine, Forecast] as ((x: P) => ReactNode)[]).map((C, i) => <div key={i} className="min-w-0"><InView><C {...p} /></InView></div>)}
      <div className="min-w-0 lg:col-span-2"><InView><MaturityChart {...p} /></InView></div>
    </div>
  );
}

function SegPicker({ rows, sel, setSel }: P) {
  const groups = [["Genres", ["genre", "subgenre"]], ["Mechanics, themes and core loops", ["mechanic", "setting", "core_loop"]], ["Combinations", ["hybrid"]], ["Publishers", ["developer"]]] as const;
  return (
    <Select label="Show" value={sel} onChange={setSel} className="max-w-xs">
      {groups.map(([g, t]) => <optgroup key={g} label={g}>{rows.filter((r) => (t as readonly string[]).includes(r.seg_type)).slice(0, 80).map((r) => <option key={r.seg_key} value={r.seg_key}>{r.name}</option>)}</optgroup>)}
    </Select>
  );
}

// 1 ------------------------------------------------------------------------------------------------
function History(p: P) {
  const { run, scope, rows, sel } = p, [win, setWin] = useState<string>("30"), [mode, setMode] = useState<"share" | "games">("share");
  const seg = rows.find((r) => r.seg_key === sel), days = run.scopes[scope]?.days ?? [];
  const q = useAsync(() => trendApi.series(run.run_id, sel), [run.run_id, sel]);
  const w = Number(win), y = q.data?.share ?? [];
  const pts = useMemo(() => calendar(days, y, w), [days, y, w]);
  const cmp = comparePeriods(days, y, w);
  const flow = useMemo(() => { const s = q.data; if (!s) return []; const n = Math.min(days.length, s.games.length), off = days.length - n; return s.games.map((g, i) => ({ date: days[off + i], games: g, in: i ? s.in[i] + s.back[i] : null, out: i ? s.out[i] : null })).slice(-w); }, [q.data, days, w]);
  const missing = pts.filter((x) => x.raw === null).length;
  return (
    <ChartCard title={`History: ${seg?.name ?? "choose a group"}`} subtitle={`${scopeName(scope)} · share of the chart positions we can classify`} csvName={`trend-${seg?.name}`}
      explain={ex("How much of the charts this group held on each day.", "Its chart positions divided by all positions held by games we can classify. The smooth line is a 7-day weighted average (alpha 0.25).", "A steady climb says more than one good day.",
        "Follow the smooth line. Breaks are days on which not every chart could be read.", "Today's classification is used for every past day, so classifying more games does not look like growth. " + LIMITS)}
      takeaway={!seg || !pts.length ? null : cmp ? seen(<>Average share {share(cmp.now)} in the last {w} days, {share(cmp.before)} in the {w} days before ({signed(cmp.change)}). This is a plain comparison, not a tested trend.</>)
        : early(<>{share(seg.share)} today. Comparing with an earlier period needs {w * 2} days; we have {plural(days.length, "complete day")}.</>)}
      table={mode === "share" ? { columns: [{ key: "date", label: "Day" }, { key: "raw", label: "Share %", num: true }, { key: "smooth", label: "Smoothed %", num: true }], rows: pts }
        : { columns: [{ key: "date", label: "Day" }, { key: "games", label: "Games", num: true }, { key: "in", label: "Entered", num: true }, { key: "out", label: "Left", num: true }], rows: flow }}
      actions={<div className="space-y-3"><SegPicker {...p} />
        <div className="flex flex-wrap gap-x-6 gap-y-2"><Chips label="Period" value={win} onChange={setWin} options={WINDOWS.map((x) => ({ value: String(x), label: `${x} days` }))} />
          <Chips label="Measure" value={mode} onChange={setMode} options={[{ value: "share", label: "Share of positions" }, { value: "games", label: "Number of games" }]} /></div></div>}>
      {() => <Load q={q} rows={4} empty={(d) => (d ? null : <NoneYet>Choose a group above.</NoneYet>)}>{() => mode === "share" ? <>
        <Lines data={pts} height={260} yLabel={(v) => `${v.toFixed(1)}%`} domain={["auto", "auto"]} series={[{ key: "raw", name: "Each day", color: "var(--s-other)" }, { key: "smooth", name: "7-day average", color: "var(--s1)" }]} />
        <Legend items={[{ name: "Each day", color: "var(--s-other)" }, { name: "7-day average", color: "var(--s1)" }]} />
        <p className="mt-1 text-xs text-muted">{days.length < w ? `Only ${plural(days.length, "day")} collected so far, so the ${w}-day view shows all of them. ` : ""}{missing > 0 ? `${plural(missing, "day")} without a complete reading. ` : ""}The axis does not start at zero.</p></>
        : <><Lines data={flow} height={260} series={[{ key: "games", name: "Games on the charts", color: "var(--s1)" }, { key: "in", name: "Entered", color: "var(--s3)" }, { key: "out", name: "Left", color: "var(--s2)" }]} />
          <Legend items={[{ name: "Games on the charts", color: "var(--s1)" }, { name: "Entered", color: "var(--s3)" }, { name: "Left", color: "var(--s2)" }]} /></>}</Load>}
    </ChartCard>
  );
}

// 2 ------------------------------------------------------------------------------------------------
type Dot = { x: number; y: number; z: number; name: string; key: string };
function Dots({ data, xName, yName, onPick, quad, diagonal }: { data: Dot[]; xName: string; yName: string; onPick: (k: string) => void; quad?: boolean; diagonal?: boolean }) {
  const m = Math.max(0.05, ...data.flatMap((d) => [Math.abs(d.x), Math.abs(d.y)])) * 1.1, f = (v: number) => signed(v), ticks = [-m, -m / 2, 0, m / 2, m];
  return (
    <div className="h-72 w-full">
      <ResponsiveContainer>
        <ScatterChart margin={{ top: 8, right: 12, bottom: 20, left: 4 }}>
          <CartesianGrid {...GRID} />
          {quad && <ReferenceArea x1={0} x2={m} y1={0} y2={m} fill="var(--s1)" fillOpacity={0.07} />}
          <XAxis type="number" dataKey="x" domain={[-m, m]} tick={AXIS} tickFormatter={f} ticks={ticks} label={{ value: xName, position: "insideBottom", offset: -12, fill: "var(--muted)", fontSize: 12 }} />
          <YAxis type="number" dataKey="y" domain={[-m, m]} tick={AXIS} tickFormatter={f} width={48} ticks={ticks} />
          <ZAxis type="number" dataKey="z" range={[64, 320]} />
          <ReferenceLine x={0} stroke="var(--muted)" /><ReferenceLine y={0} stroke="var(--muted)" />
          {diagonal && <ReferenceLine segment={[{ x: -m, y: -m }, { x: m, y: m }]} stroke="var(--muted)" strokeDasharray="4 4" />}
          <Tooltip cursor={false} content={({ active, payload }) => { const d = active && payload?.[0]?.payload as Dot | undefined; return d ? <div style={tooltipStyle.contentStyle} className="p-2"><b>{d.name}</b><br />{xName}: {f(d.x)}<br />{yName}: {f(d.y)}<br />{num(d.z)} games</div> : null; }} />
          <Scatter data={data} fill="var(--s1)" fillOpacity={0.75} stroke="var(--panel)" strokeWidth={2} isAnimationActive={false} cursor="pointer" onClick={(d) => onPick(String((d as unknown as { payload?: Dot }).payload?.key ?? ""))} />
        </ScatterChart>
      </ResponsiveContainer>
      <p className="text-xs text-muted">Up: {yName.toLowerCase()}. Larger dots have more games.</p>
    </div>
  );
}
const dotTable = (d: Dot[], x: string, y: string) => ({ columns: [{ key: "name", label: "Group" }, { key: "xs", label: x, num: true }, { key: "ys", label: y, num: true }, { key: "z", label: "Games", num: true }], rows: d.map((r) => ({ name: r.name, xs: signed(r.x), ys: signed(r.y), z: r.z })) });

function SpeedMap({ run, scope, rows, setSel }: P) {
  const ready = gate(run, "acceleration", scope).ready;
  const d = rows.filter((r) => r.velocity !== null && r.acceleration !== null && r.seg_type !== "developer" && r.seg_type !== "hybrid").map((r) => ({ x: r.velocity!, y: r.acceleration!, z: r.games, name: r.name, key: r.seg_key }));
  const best = d.filter((r) => r.x > 0 && r.y > 0).sort((a, b) => b.x + b.y - a.x - a.y)[0];
  return (
    <ChartCard title="Speed and acceleration" subtitle="Is it growing, and is the growth getting faster?" table={d.length ? dotTable(d, "Speed a week", "Change of speed") : undefined}
      explain={ex("Each dot is a genre, mechanic, theme or core loop.", "Speed: weekly change over the last 7 days. Acceleration: that speed minus the speed of the week before. Both on the 7-day average.", "Growth that speeds up is the earliest useful sign.",
        "Top right: growing faster and faster. Bottom right: still growing but losing pace.", "A dot is not tested on its own. Use the stage on the card. " + LIMITS)}
      takeaway={!ready ? early("Speed changes need four weeks of complete days.") : best ? seen(<>{best.name} moved fastest: {signed(best.x)} in the last week. Check its card before you read this as a trend.</>) : seen("Nothing is both growing and speeding up.")}>
      {() => !ready ? <Waiting run={run} scope={scope} method="acceleration" /> : d.length ? <Dots data={d} xName="Speed a week" yName="Change of speed" onPick={setSel} quad /> : <NoneYet>No group has enough games for this.</NoneYet>}
    </ChartCard>
  );
}

// 3 ------------------------------------------------------------------------------------------------
function DemandSupply({ run, scope, rows, setSel }: P) {
  const ready = gate(run, "saturation", scope).ready;
  const d = rows.filter((r) => r.saturation && r.saturation.demand_growth !== null && r.saturation.supply_growth !== null && r.seg_type !== "hybrid").map((r) => ({ x: r.saturation!.supply_growth!, y: r.saturation!.demand_growth!, z: r.games, name: r.name, key: r.seg_key }));
  const over = d.filter((r) => r.x > 0 && r.y < r.x).length;
  return (
    <ChartCard title="Demand and supply" subtitle="Do positions grow as fast as the number of games?" table={d.length ? dotTable(d, "More games a week", "Stronger positions a week") : undefined}
      explain={ex("Each dot is a group: growth of its games against growth of its chart strength.", "Demand: weekly change of its share of chart strength (higher places count more). Supply: weekly change of its share of charting games.", "When supply grows faster than demand, each game gets less room.",
        "Above the dashed line demand grows faster than supply. Below it, supply is ahead.", "Supply counts only games we see on charts, not every game in the store. " + LIMITS)}
      takeaway={!ready ? early("Demand and supply need six weeks of complete days.") : seen(<>In {plural(over, "group")} the number of games grows faster than their strength.</>)}>
      {() => !ready ? <Waiting run={run} scope={scope} method="saturation" /> : d.length ? <Dots data={d} xName="More games a week" yName="Stronger positions a week" onPick={setSel} diagonal /> : <NoneYet>No group has enough games for this.</NoneYet>}
    </ChartCard>
  );
}

// 4 ------------------------------------------------------------------------------------------------
function GenreMechanic({ run, rows, all, setSel }: P) {
  const [mode, setMode] = useState<"share" | "growth">("share");
  const mix = all.filter((r) => r.seg_type === "hybrid" && r.items.some((x) => x.startsWith("genre_")));
  const top = (f: (r: Seg) => string) => { const m = new Map<string, number>(); mix.forEach((r) => m.set(f(r), (m.get(f(r)) ?? 0) + r.share)); return [...m].sort((a, b) => b[1] - a[1]).slice(0, 8).map((x) => x[0]); };
  const gOf = (r: Seg) => r.items.find((x) => x.startsWith("genre_"))!, tOf = (r: Seg) => r.items.find((x) => !x.startsWith("genre_"))!;
  const label = useMemo(() => { const m = new Map(all.filter((r) => r.items.length === 1).map((r) => [r.items[0], r.name])); return (k: string) => m.get(k) ?? k.replace(/_/g, " "); }, [all]);
  const G = top(gOf), T = top(tOf), at = new Map(mix.map((r) => [gOf(r) + "|" + tOf(r), r])), ready = gate(run, "direction", "all").ready;
  const val = (t: string, g: string) => { const r = at.get(g + "|" + t); return !r ? null : mode === "share" ? r.share : r.growth; };
  const max = Math.max(0, ...mix.map((r) => Math.abs(r.growth ?? 0))), big = [...mix].sort((a, b) => b.share - a.share)[0];
  const byName = new Map(T.map((t) => [label(t), t]));
  return (
    <ChartCard title="Genre and mechanic momentum" subtitle="App Store, all countries" csvName="genre-mechanic"
      explain={ex("The largest genre and mechanic mixes.", "Share: part of the classified chart positions held by games with both. Momentum: weekly change of that share over 28 days.", "Shows where a mechanic is already common and where it gains.", "Blue gains, orange loses, darker is stronger. An empty cell had fewer than 8 games.")}
      takeaway={mode === "growth" && !ready ? early("Momentum needs two weeks of complete days.") : big ? seen(<>{big.name} is the largest mix: {share(big.share)} of positions, {num(big.games)} games.</>) : null}
      table={{ columns: [{ key: "name", label: "Mix" }, { key: "share", label: "Share", num: true }, { key: "growth", label: "Weekly change", num: true }, { key: "games", label: "Games", num: true }], rows: mix.map((r) => ({ name: r.name, share: share(r.share), growth: signed(r.growth), games: r.games })) }}
      actions={<Chips label="Measure" value={mode} onChange={setMode} options={[{ value: "share", label: "Share now" }, { value: "growth", label: "Momentum" }]} />}>
      {() => mode === "growth" && !ready ? <Waiting run={run} scope="all" method="direction" /> : !mix.length ? <NoneYet>No mix has at least 8 games.</NoneYet> :
        <Heatmap rows={T.map(label)} cols={G} value={(t, g) => val(byName.get(t)!, g)} label={label} fmt={mode === "share" ? share : signed} paint={mode === "growth" ? diverging(max) : undefined}
          onPick={(t, g) => { const r = at.get(g + "|" + byName.get(t)!); if (r && rows.some((x) => x.seg_key === r.seg_key)) setSel(r.seg_key); }} />}
    </ChartCard>
  );
}

// 5 ------------------------------------------------------------------------------------------------
function Countries({ run, all }: P) {
  const [type, setType] = useState<"genre" | "mechanic">("genre"), [mode, setMode] = useState<"share" | "growth">("share");
  const ready = gate(run, "direction", "all").ready, R = all.filter((r) => r.seg_type === type && r.markets).slice(0, 10);
  const cols = Object.keys(run.scopes).filter((s) => s.startsWith("market:")).sort(), code = (s: string) => s.split(":")[2].toUpperCase();
  const val = (n: string, c: string) => { const m = R.find((r) => r.name === n)?.markets?.[c]; return !m ? null : mode === "share" ? m.share : m.growth; };
  const wide = R.map((r) => { const v = cols.map((c) => [c, r.markets?.[c]?.share ?? 0] as const).sort((a, b) => b[1] - a[1]); return { r, hi: v[0], lo: v[v.length - 1] }; }).filter((x) => x.hi && x.lo).sort((a, b) => b.hi[1] - b.lo[1] - a.hi[1] + a.lo[1])[0];
  const max = Math.max(0, ...R.flatMap((r) => Object.values(r.markets ?? {}).map((m) => Math.abs(m.growth ?? 0))));
  return (
    <ChartCard title="Countries side by side" subtitle="App Store charts, share inside each country" csvName="countries-trends"
      explain={ex("How large each group is in every country.", "Its share of the classified positions on that country's own charts.", "A group that is large in one country and small in another may have room, or may simply not fit.", "Compare along a row. Japan and Korea have two charts instead of three.",
        "The Chinese Android stores are separate markets with other charts. They are never put next to these numbers. " + LIMITS)}
      takeaway={mode === "growth" && !ready ? early("Momentum needs two weeks of complete days.") : wide ? seen(<>Largest difference: {wide.r.name}, {share(wide.hi[1])} in {countryName(wide.hi[0].split(":")[2])} and {share(wide.lo[1])} in {countryName(wide.lo[0].split(":")[2])}.</>) : null}
      table={{ columns: [{ key: "name", label: "Group" }, ...cols.map((c) => ({ key: code(c), label: code(c), num: true }))], rows: R.map((r) => ({ name: r.name, ...Object.fromEntries(cols.map((c) => { const v = val(r.name, c); return [code(c), v === null ? "—" : mode === "share" ? share(v) : signed(v)]; })) })) }}
      actions={<div className="flex flex-wrap gap-x-6 gap-y-2"><Chips label="Groups" value={type} onChange={setType} options={[{ value: "genre", label: "Genres" }, { value: "mechanic", label: "Mechanics" }]} /><Chips label="Measure" value={mode} onChange={setMode} options={[{ value: "share", label: "Share now" }, { value: "growth", label: "Momentum" }]} /></div>}>
      {() => mode === "growth" && !ready ? <Waiting run={run} scope="all" method="direction" /> : <Heatmap rows={R.map((r) => r.name)} cols={cols} value={val} label={code} fmt={mode === "share" ? share : signed} paint={mode === "growth" ? diverging(max) : undefined} />}
    </ChartCard>
  );
}

// 6 ------------------------------------------------------------------------------------------------
function Diffusion({ run, all, rows, sel }: P) {
  const ready = gate(run, "direction", "all").ready, some = all.filter((r) => Object.values(r.arrival?.markets ?? {}).some((x) => x.state === "reached"));
  const here = rows.find((r) => r.seg_key === sel), want = here && all.find((r) => r.items.join() === here.items.join() && r.arrival);
  const [pick, setPick] = useState(""), r = all.find((x) => x.seg_key === pick) ?? (want && some.includes(want) ? want : some[0]);
  const M = Object.entries(r?.arrival?.markets ?? {}), hit = M.filter(([, a]) => a.state === "reached").sort((a, b) => a[1].day!.localeCompare(b[1].day!));
  const t = (d: string) => Date.parse(d), d0 = t(run.scopes.all?.first_day ?? run.day), d1 = Math.max(t(run.day), d0 + 864e5), pos = (d: string) => ((t(d) - d0) / (d1 - d0)) * 100;
  return (
    <ChartCard title="Arrival by country" subtitle={r ? `${r.name}: when it became usual in each country` : "When an idea became usual in each country"}
      explain={ex("The first day on which the group held half of its usual level, for at least three days.", "The level is half of the middle country's highest share. A country that was above it from our first day has no date.", "Ideas that arrived in similar countries first may reach the others later.", "Read from left to right. Earlier in one country does not mean it caused the others.",
        "We cannot date anything that started before our first day, and we name no source country in that case. " + LIMITS)}
      takeaway={!ready ? early("Arrival dates need two weeks of complete days.") : hit.length > 1 ? seen(<>{countryName(hit[0][0].split(":")[2])} came first, {countryName(hit[hit.length - 1][0].split(":")[2])} {Math.round((t(hit[hit.length - 1][1].day!) - t(hit[0][1].day!)) / 864e5)} days later. An order in time, not a cause.</>) : seen("No arrival in more than one country has been observed.")}
      table={r?.arrival ? { columns: [{ key: "c", label: "Country" }, { key: "s", label: "State" }, { key: "d", label: "Day" }], rows: M.map(([k, a]) => ({ c: countryName(k.split(":")[2]), s: ARRIVAL[a.state], d: a.day ?? "—" })) } : undefined}
      actions={some.length > 1 ? <Select label="Show" value={r?.seg_key ?? ""} onChange={setPick} className="max-w-xs">{some.map((x) => <option key={x.seg_key} value={x.seg_key}>{x.name}</option>)}</Select> : undefined}>
      {() => !ready ? <Waiting run={run} scope="all" method="direction" /> : !r ? <NoneYet>No group crossed its level in any country since we started. Groups that were common from the first day have no arrival date.</NoneYet> : (
        <ul className="space-y-2 text-sm">
          {[...M].sort((a, b) => (a[1].day ?? "9").localeCompare(b[1].day ?? "9")).map(([k, a]) => (
            <li key={k} className="grid grid-cols-[6.5rem_1fr] items-center gap-2"><span className="truncate">{countryName(k.split(":")[2])}</span>
              {a.day ? <span className="relative block h-6 rounded-full bg-sunken"><span className="absolute inset-y-0 right-0 rounded-full bg-accent/30" style={{ left: `${pos(a.day)}%` }} /><span className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent" style={{ left: `${Math.min(98, Math.max(2, pos(a.day)))}%` }} /><span className={`absolute top-1/2 -translate-y-1/2 px-3 text-xs ${pos(a.day) > 60 ? "right-[42%]" : ""}`} style={pos(a.day) > 60 ? undefined : { left: `${pos(a.day)}%` }}>{shortDate(a.day)}</span></span>
                : <span className="text-xs text-muted">{ARRIVAL[a.state]}</span>}</li>))}
        </ul>)}
    </ChartCard>
  );
}
const ARRIVAL = { reached: "Arrived", not_reached: "Not yet", before_our_data: "Already there on our first day", too_short: "Too few days" };

// 7 ------------------------------------------------------------------------------------------------
function StageLine({ run, scope, rows, sel }: P) {
  const seg = rows.find((r) => r.seg_key === sel), q = useAsync(() => trendApi.stages(sel), [sel]);
  const runs = useMemo(() => { const out: { stage: number; from: string; to: string; days: number }[] = []; for (const x of q.data ?? []) { const l = out[out.length - 1]; if (l && l.stage === x.stage) { l.to = x.day; l.days++; } else out.push({ stage: x.stage, from: x.day, to: x.day, days: 1 }); } return out; }, [q.data]);
  const tone = { neutral: "var(--sunken)", ok: "color-mix(in oklab, var(--up) 35%, var(--sunken))", warn: "color-mix(in oklab, var(--warn) 35%, var(--sunken))", bad: "color-mix(in oklab, var(--down) 35%, var(--sunken))", info: "color-mix(in oklab, var(--s1) 35%, var(--sunken))" };
  const ready = gate(run, "lifecycle", scope).ready;
  return (
    <ChartCard title="Life-cycle over time" subtitle={seg?.name} explain={ex("The stage we published for this group on each day.", "Rules on size, direction, speed and saturation. A new stage appears only after three days in a row. Past days are never rewritten.", "Shows whether a label is stable or flickers.", "Long blocks are more trustworthy than short ones.")}
      takeaway={!ready ? early("Stages need four weeks of complete days. Until then every day reads “Not enough data”.") : seg ? seen(<>{stageOf(seg.stage).label} since {date(seg.stage_since)}.</>) : null}
      table={runs.length ? { columns: [{ key: "s", label: "Stage" }, { key: "from", label: "From" }, { key: "to", label: "To" }, { key: "days", label: "Days", num: true }], rows: runs.map((r) => ({ ...r, s: STAGES[r.stage]?.label })) } : undefined}>
      {() => !ready ? <Waiting run={run} scope={scope} method="lifecycle" /> : <Load q={q} rows={2} empty={(d) => (d.length ? null : <NoneYet>No daily record yet for this group.</NoneYet>)}>{() => (
        <div>
          <div className="flex h-10 w-full gap-0.5 overflow-hidden rounded-lg">{runs.map((r) => <div key={r.from} style={{ flexGrow: r.days, background: tone[STAGES[r.stage].tone] }} title={`${STAGES[r.stage].label}: ${r.from} to ${r.to}`} className="grid min-w-1 place-items-center overflow-hidden text-xs"><span className="truncate px-1">{r.days >= 5 ? STAGES[r.stage].label : ""}</span></div>)}</div>
          <div className="mt-1 flex justify-between text-xs text-muted"><span>{shortDate(runs[0]?.from)}</span><span>{shortDate(runs[runs.length - 1]?.to)}</span></div>
          <ol className="mt-2 space-y-0.5 text-sm">{runs.slice(-4).map((r) => <li key={r.from}>{STAGES[r.stage].label} <span className="text-muted">· {shortDate(r.from)} to {shortDate(r.to)}</span></li>)}</ol>
        </div>)}</Load>}
    </ChartCard>
  );
}

// 8 ------------------------------------------------------------------------------------------------
function Signs({ run, scope, rows }: P) {
  const ready = gate(run, "saturation", scope).ready, R = rows.filter((r) => r.saturation && r.seg_type !== "hybrid").sort((a, b) => count(b) - count(a) || b.share - a.share).slice(0, 12);
  return (
    <ChartCard title="Signs of a full market" subtitle="Six separate signs" explain={ex("Which signs of a filling market were measured for each group.", "Each sign is its own test, for example whether newcomers of the second half rank lower than those of the first half.", "Entering a filling market usually means more rivals for the same places.", "● found, ○ not found, – could not be measured. Two or more signs deserve a look.",
      "A large number of games alone is not a sign. We give no date for when a market is “full”. " + LIMITS)}
      takeaway={!ready ? early("Saturation signs need six weeks of complete days.") : R[0] && count(R[0]) > 1 ? seen(<>{R[0].name} shows {count(R[0])} of {R[0].saturation!.measured} measured signs.</>) : seen("No group shows more than one sign.")}
      table={R.length ? { columns: [{ key: "name", label: "Group" }, ...Object.entries(SIGNS).map(([k, l]) => ({ key: k, label: l }))], rows: R.map((r) => ({ name: r.name, ...Object.fromEntries(Object.keys(SIGNS).map((k) => [k, mark(r.saturation!.signs[k])])) })) } : undefined}>
      {() => !ready ? <Waiting run={run} scope={scope} method="saturation" /> : !R.length ? <NoneYet>No group has enough games for this.</NoneYet> : (
        <ul className="divide-y divide-line text-sm">{R.map((r) => <li key={r.seg_key} className="flex items-center justify-between gap-3 py-1.5"><span className="min-w-0 truncate">{r.name}</span>
          <span className="flex shrink-0 gap-1.5" aria-label={`${count(r)} of ${r.saturation!.measured} signs`}>{Object.entries(SIGNS).map(([k, l]) => { const v = r.saturation!.signs[k]; return <span key={k} title={`${l}: ${v === null ? "not measured" : v ? "yes" : "no"}`} className={v ? "text-warn" : "text-muted"}>{v === null || v === undefined ? "–" : v ? "●" : "○"}</span>; })}</span></li>)}</ul>)}
    </ChartCard>
  );
}
const count = (r: Seg) => Object.values(r.saturation?.signs ?? {}).filter(Boolean).length;
const mark = (v: boolean | null | undefined) => (v === null || v === undefined ? "not measured" : v ? "yes" : "no");

// 9 ------------------------------------------------------------------------------------------------
function Breakouts({ run, scope, games, name }: P) {
  const sc = scope.startsWith("market:") ? "all" : scope, days = run.scopes[sc]?.days ?? [], top = games.slice(0, 5);
  const n = Math.max(0, ...top.map((g) => g.detail.history.length)), D = days.slice(-n);
  const data = D.map((d, i) => ({ date: d, ...Object.fromEntries(top.map((g) => [`g${g.app_id}`, g.detail.history[g.detail.history.length - n + i] ?? null])) }));
  return (
    <ChartCard title="Ranking of the strongest new games" subtitle={`${scopeName(sc)} · best position on any chart`} explain={ex("The best position of the five strongest new or fast rising games.", "The smallest rank over all collected charts of the day.", "A game that holds its place is a stronger example than one that jumps.", "Position 1 is at the top. A gap means the game was not on any chart we read.", "A high position can come from paid advertising. " + LIMITS)}
      takeaway={top[0] ? seen(<>{name(top[0].app_id)} is best at #{top[0].detail.best_now}{sc === "all" ? `, on charts in ${top[0].detail.countries_now} ${top[0].detail.countries_now === 1 ? "country" : "countries"}` : ""}.{days.length < 7 ? " Too early to call any of these a breakout." : ""}</>) : null}
      table={top.length ? { columns: [{ key: "date", label: "Day" }, ...top.map((g) => ({ key: `g${g.app_id}`, label: name(g.app_id), num: true }))], rows: data } : undefined}>
      {() => top.length ? <><Lines data={data} reversed height={260} series={top.map((g, i) => ({ key: `g${g.app_id}`, name: name(g.app_id), color: slot(i) }))} /><Legend items={top.map((g, i) => ({ name: name(g.app_id), color: slot(i), value: `#${g.detail.best_now}` }))} /></> : <NoneYet>No new game is on these charts.</NoneYet>}
    </ChartCard>
  );
}

// 10 -----------------------------------------------------------------------------------------------
function Forecast({ run, rows, sel }: P) {
  const seg = rows.find((r) => r.seg_key === sel), f = seg?.forecast, ready = gate(run, "forecast", "all").ready, days = run.scopes.all?.days ?? [];
  const q = useAsync(() => (f ? trendApi.series(run.run_id, sel) : Promise.resolve(null)), [run.run_id, sel, !!f]);
  const data = useMemo(() => { if (!f || !q.data) return []; const h = calendar(days, q.data.share, 45).map((x) => ({ date: x.date, raw: x.raw, mid: null as number | null, band: null as [number, number] | null })); const l = h[h.length - 1]; if (l) { l.mid = l.raw; l.band = l.raw === null ? null : [l.raw, l.raw]; }
    return [...h, ...Object.entries(f).map(([k, v]) => ({ date: new Date(Date.parse(run.day) + Number(k) * 864e5).toISOString().slice(0, 10), raw: null, mid: v.value * 100, band: [v.low * 100, v.high * 100] as [number, number] }))]; }, [f, q.data, days, run.day]);
  return (
    <ChartCard title="Forecast" subtitle={seg?.name} explain={ex("Where the share could be in 7, 14 and 30 days.", "Seven simple models are tested on past days they did not see. A forecast is shown only if the best one beats “nothing changes” by at least 5%.", "Helps to plan, but only if it has been right before.", "The band should contain the real value about 8 times in 10.", "Models are tested on overlapping periods of the same charts, so the test is less strict than new data. " + LIMITS)}
      takeaway={f ? { kind: "inferred", text: "A tested forecast. It can still be wrong." } : early(ready ? "No model beats the simple forecast “nothing changes”, so none is shown." : "Forecast tests need 60 complete days. No forecast is shown before that.")}
      table={f ? { columns: [{ key: "h", label: "Days ahead", num: true }, { key: "v", label: "Expected", num: true }, { key: "r", label: "Range" }, { key: "m", label: "Model" }], rows: Object.entries(f).map(([h, v]) => ({ h: Number(h), v: share(v.value), r: `${share(v.low)} to ${share(v.high)}`, m: v.model.replace(/_/g, " ") })) } : undefined}>
      {() => !ready ? <Waiting run={run} scope="all" method="forecast" /> : !f ? <NoneYet>There is no reliable forecast for this group. The readiness tab shows how each model did.</NoneYet> : <Load q={q}>{() => (
        <div className="h-64 w-full"><ResponsiveContainer><ComposedChart data={data} margin={{ top: 8, right: 12, bottom: 4, left: 0 }}><CartesianGrid vertical={false} {...GRID} /><XAxis dataKey="date" tick={AXIS} tickLine={false} minTickGap={24} tickFormatter={(v: string) => v.slice(5)} /><YAxis tick={AXIS} tickLine={false} axisLine={false} width={48} domain={["auto", "auto"]} tickFormatter={(v: number) => `${v.toFixed(1)}%`} />
          <Tooltip {...tooltipStyle} formatter={(v, n) => [Array.isArray(v) ? v.map((x) => `${Number(x).toFixed(1)}%`).join(" to ") : `${Number(v).toFixed(1)}%`, String(n)]} /><Area dataKey="band" name="Range (80%)" stroke="none" fill="var(--s1)" fillOpacity={0.18} connectNulls isAnimationActive={false} /><Line dataKey="raw" name="Observed" stroke="var(--s-other)" strokeWidth={2} dot={false} isAnimationActive={false} /><Line dataKey="mid" name="Forecast" stroke="var(--s1)" strokeWidth={2} strokeDasharray="5 4" connectNulls isAnimationActive={false} /></ComposedChart></ResponsiveContainer></div>)}</Load>}
    </ChartCard>
  );
}

// 11 -----------------------------------------------------------------------------------------------
function Concentration({ scope, rows, setSel }: P) {
  const R = rows.filter((r) => (r.seg_type === "genre" || r.seg_type === "mechanic") && r.games >= 5).map((r) => ({ ...r, eff: 1 / Math.max(r.hhi, 1e-6) }));
  const pick = [...R].sort((a, b) => b.share - a.share).slice(0, 12).sort((a, b) => b.hhi - a.hhi), t = pick[0];
  return (
    <ChartCard title="How concentrated is it?" subtitle={`${scopeName(scope)} · the 12 largest genres and mechanics`} explain={ex("How much a few publishers dominate a group.", "Concentration index: the sum of the squared shares of all publishers. 100% means one publisher holds everything.", "In a spread-out group a small team is not up against one giant.", "Shorter bars are more open.", "Publishers are named as the store names them. One company can appear under several names. " + LIMITS)}
      takeaway={t ? seen(<>{t.name} is the most concentrated: as if {t.eff.toFixed(1)} equally large publishers shared it ({num(t.developers)} are present).</>) : null}
      table={{ columns: [{ key: "name", label: "Group" }, { key: "hhi", label: "Concentration", num: true }, { key: "developers", label: "Publishers", num: true }, { key: "games", label: "Games", num: true }], rows: pick.map((r) => ({ name: r.name, hhi: share(r.hhi), developers: r.developers, games: r.games })) }}>
      {() => pick.length ? <HBars data={pick.map((r) => ({ name: r.name, value: r.hhi * 100 }))} color={() => "var(--s1)"} fmt={(v) => `${v.toFixed(v < 10 ? 1 : 0)}%`} onPick={(n) => { const r = pick.find((x) => x.name === n); if (r) setSel(r.seg_key); }} /> : <NoneYet>No group with five games here.</NoneYet>}
    </ChartCard>
  );
}

// 12 -----------------------------------------------------------------------------------------------
export function MaturityChart({ run, scope }: Pick<P, "run" | "scope">) {
  const M = run.maturity.methods.filter((m) => m.key !== "ratings"), have = run.scopes[scope]?.complete_days ?? 0, next = M.map((m) => ({ m, g: gate(run, m.key, scope) })).filter((x) => !x.g.ready).sort((a, b) => a.g.need - b.g.need)[0];
  const data = M.map((m) => { const g = gate(run, m.key, scope); return { name: m.label, done: Math.min(have, g.need), left: Math.max(0, g.need - have), need: g.need }; });
  return (
    <ChartCard title="How far is the data?" subtitle={`${scopeName(scope)} · ${plural(have, "complete chart day")}`} explain={ex("Complete chart days we have, against what each analysis needs.", "A day counts only when every chart of the market was read completely.", "Tells you which statements on this page can be trusted, and when the next ones start.", "A full bar means the history is long enough. It does not mean a result will be found.", "Dates assume that no day is missed.")}
      takeaway={next ? { kind: "inferred", text: <>Next: {next.m.label.toLowerCase()}, after {next.g.need} days{next.g.earliest ? `, on ${date(next.g.earliest)} at the earliest` : ""}.</> } : seen("Every analysis has enough history.")}
      table={{ columns: [{ key: "name", label: "Analysis" }, { key: "done", label: "Days we have", num: true }, { key: "need", label: "Days needed", num: true }], rows: data }}>
      {() => <><div style={{ height: data.length * 30 + 40 }} className="w-full"><ResponsiveContainer><ComposedChart data={data} layout="vertical" margin={{ top: 4, right: 16, bottom: 4, left: 4 }} barCategoryGap={6}><CartesianGrid horizontal={false} {...GRID} /><XAxis type="number" tick={AXIS} tickLine={false} axisLine={false} /><YAxis type="category" dataKey="name" width={150} tick={{ ...AXIS, fill: "var(--fg)" }} tickLine={false} axisLine={false} tickFormatter={(v: string) => (v.length > 23 ? `${v.slice(0, 22)}…` : v)} /><Tooltip {...tooltipStyle} formatter={(v, n) => [`${v} days`, String(n)]} />
        <Bar dataKey="done" name="Collected" stackId="a" fill="var(--s1)" isAnimationActive={false} /><Bar dataKey="left" name="Still needed" stackId="a" fill="var(--sunken)" stroke="var(--line)" isAnimationActive={false} radius={[0, 4, 4, 0]} /></ComposedChart></ResponsiveContainer></div><Legend items={[{ name: "Collected", color: "var(--s1)" }, { name: "Still needed", color: "var(--line)" }]} /></>}
    </ChartCard>
  );
}
