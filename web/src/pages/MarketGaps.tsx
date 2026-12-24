import { SourceButton } from "../components/SourceInspector";
import { useTaxonomy, type Tax } from "../lib/taxonomy";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { CartesianGrid, ReferenceLine, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis, ZAxis } from "recharts";
import { api } from "../lib/data";
import { useAsync } from "../lib/hooks";
import { splitMarket, type Mode } from "../lib/mechanics";
import {
  COMP_LABEL, DEMAND_LABEL, FEAS_LABEL, GAP_TYPES, QUALITY_PARTS, SCOPE_ORDER, atLeast, f2, gapApi, qualityFact,
  type Finding, type GapRun, type Level, type Quality, type Scope, type Segment, type SegType,
} from "../lib/gaps";
import { countryName, date, num, storeName } from "../lib/format";
import { Badge, Card, Chips, Empty, GameIcon, Help, Load, Note, Page, Section } from "../components/ui";
import { Heatmap } from "../components/viz/charts";
import { AXIS, GRID } from "../components/viz/palette";


const scopeLabel = (s: string) => {
  if (s === "all") return "All tracked games";
  if (s.startsWith("store:")) return storeName(s.slice(6));
  const [st, c] = splitMarket(s.slice(7));
  return `${storeName(st)} · ${countryName(c)}`;
};
const segName = (s: { items: string[] }, tax: Tax) => s.items.map(tax.label).join(" + ");
const LEVEL_TONE: Record<Level, "ok" | "info" | "warn" | "neutral"> = { high: "ok", medium: "info", low: "warn", none: "neutral" };
const LEVEL_NAME: Record<Level, string> = { high: "High", medium: "Medium", low: "Low", none: "None" };
// three validated series slots for the three sample sizes
const SAMPLE_COLOR: Record<string, string> = { high: "var(--s1)", medium: "var(--s2)", low: "var(--s3)" };
const sampleLevel = (s: { quality: Quality }) => s.quality.sample?.level ?? "none";

function QualityPanel({ q }: { q: Quality }) {
  return (
    <ul className="grid grid-cols-1 gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2" aria-label="Evidence quality">
      {QUALITY_PARTS.map((p) => {
        const l = q[p.key]?.level ?? "none";
        return (
          <li key={p.key} className="flex items-start justify-between gap-3">
            <span className="min-w-0"><span className="text-muted">{p.label}</span> <Help>{p.help}</Help><span className="block text-xs text-muted">{qualityFact(q, p.key)}</span></span>
            <Badge tone={LEVEL_TONE[l]}>{LEVEL_NAME[l]}</Badge>
          </li>
        );
      })}
    </ul>
  );
}
type Keep = (s: { items: string[]; feas_scope?: Scope | null; quality: Quality }) => boolean;

export default function MarketGaps() {
  const [sp, setSp] = useSearchParams();
  const set = (k: string, v: string) => setSp((p) => { if (v) p.set(k, v); else p.delete(k); return p; }, { replace: true });
  const mode: Mode = sp.get("mode") === "confirmed" ? "confirmed" : "supported";
  const scope = sp.get("scope") ?? "all";
  const segType = (sp.get("type") as SegType) || "trait";
  const genre = sp.get("genre") ?? "";
  const trait = sp.get("trait") ?? "";
  const maxScope = (sp.get("size") as Scope) || "";
  const minSample = (sp.get("sample") as Level) || "";
  const minCls = (sp.get("certain") as Level) || "";
  const run = useAsync(() => gapApi.run(), []);
  const tax = useTaxonomy();
  const scopes = useAsync(() => gapApi.scopes(mode), [mode]);
  const effectiveType: SegType = scope === "all" ? segType : "trait";
  const segs = useAsync(() => gapApi.segments(mode, scope, [effectiveType]), [mode, scope, effectiveType]);
  const findings = useAsync(() => gapApi.findings(mode), [mode]);

  const keep: Keep = (s) =>
    (!genre || s.items.includes(genre)) && (!trait || s.items.includes(trait)) &&
    (!maxScope || (!!s.feas_scope && SCOPE_ORDER.indexOf(s.feas_scope) <= SCOPE_ORDER.indexOf(maxScope))) &&
    (!minSample || atLeast(s.quality.sample?.level, minSample)) && (!minCls || atLeast(s.quality.classification?.level, minCls));
  const shown = (segs.data ?? []).filter(keep);
  const genres = useMemo(() => [...new Set((segs.data ?? []).flatMap((s) => s.items.filter((x) => x.startsWith("genre_"))))].sort(), [segs.data]);
  const traits = useMemo(() => [...new Set((segs.data ?? []).flatMap((s) => s.items.filter((x) => !x.startsWith("genre_"))))]
    .sort((a, b) => tax.label(a).localeCompare(tax.label(b))), [segs.data, tax]);
  const [picked, setPicked] = useState<string | null>(null);
  const sel = shown.find((s) => s.items.join("|") === picked) ?? null;

  return (
    <Page title="Market Gaps" subtitle="Where tracked games are few but well placed, which traits are missing from related genres, and how markets differ — with the evidence and the reasons to be careful.">
      <Load q={run} rows={1}>
        {(r) => !r ? <Empty title="Market gap analysis has not run yet.">It runs automatically after the daily game analysis.</Empty> : <RunLine r={r} mode={mode} />}
      </Load>
      <Note tone="warn">
        These are leads for research, not predictions. Chart positions are not downloads or revenue, Google Play lists are editorial
        picks (not rankings), and only games visible in tracked charts and lists are observed — total store supply is larger.
      </Note>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Chips label="Evidence" value={mode} onChange={(v) => set("mode", v)} options={[
          { value: "supported", label: "Store + well-supported AI" }, { value: "confirmed", label: "Store & checked only" }]} />
      </div>
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <Select label="Market or store" value={scope} onChange={(v) => { set("scope", v === "all" ? "" : v); setPicked(null); }}
          options={["all", ...(scopes.data ?? []).filter((s) => s !== "all").sort()].map((s) => ({ value: s, label: scopeLabel(s) }))} />
        <Select label="Compare" value={effectiveType} disabled={scope !== "all"} onChange={(v) => { set("type", v === "trait" ? "" : v); setPicked(null); }}
          options={[{ value: "trait", label: "Single traits" }, { value: "pair", label: "Two-trait combinations" },
            { value: "genre_trait", label: "Genre + trait" }, { value: "genre", label: "Store genres" }]} />
        <Select label="Genre" value={genre} onChange={(v) => set("genre", v)}
          options={[{ value: "", label: "Any genre" }, ...genres.map((g) => ({ value: g, label: tax.label(g) }))]} />
        <Select label="Mechanic or trait" value={trait} onChange={(v) => set("trait", v)}
          options={[{ value: "", label: "Any trait" }, ...traits.map((t) => ({ value: t, label: tax.label(t) }))]} />
        <Select label="Largest project size" value={maxScope} onChange={(v) => set("size", v)}
          options={[{ value: "", label: "Any size" }, { value: "S", label: "S — solo, weeks" }, { value: "M", label: "M — small team, months" },
            { value: "L", label: "L — studio team" }, { value: "XL", label: "XL — large team" }]} />
        <Select label="Sample size" value={minSample} onChange={(v) => set("sample", v)}
          options={[{ value: "", label: "Any" }, { value: "high", label: "High (50+ games)" }, { value: "medium", label: "Medium or better (20+ games)" }]} />
        <Select label="How certain the traits are" value={minCls} onChange={(v) => set("certain", v)}
          options={[{ value: "", label: "Any" }, { value: "high", label: "High (also checked by hand)" }, { value: "medium", label: "Medium or better (mostly store-stated)" }]} />
      </div>
      {scope !== "all" && <p className="text-sm text-muted">Combinations and genre + trait are compared across all tracked games only (market samples are too small).</p>}

      {tax.ready && (
        <>
          <Section title="Demand vs competition" hint="Each dot is a group of games. Up = stronger store positions; left = fewer, less crowded games. Tap a dot for details.">
            <Load q={segs} rows={4}>
              {() => shown.length && shown.every((s) => s.demand_status === "no_ranking_source" || s.demand_status === "too_few_games") && shown.some((s) => s.demand_status === "no_ranking_source")
                ? <SupplyOnly segs={shown} scope={scope} tax={tax} onPick={setPicked} />
                : <MapChart segs={shown} tax={tax} picked={picked} onPick={setPicked} />}
            </Load>
            {sel && <SegmentDetail s={sel} tax={tax} onClose={() => setPicked(null)} />}
          </Section>

          <Section title="Findings" hint="Patterns that passed the statistical checks. Each card says why it was flagged and why it may be wrong.">
            <Load q={findings} rows={4}>
              {(f) => <FindingsList all={f.filter((x) => x.is_primary && !x.gap_type.startsWith("regional"))} keep={keep} tax={tax} />}
            </Load>
          </Section>

          <Section title="Regional differences" hint="Traits that are rarer or more common among one country's charted games than in the other countries of the same store.">
            <Load q={findings} rows={3}>
              {(f) => <Regional all={f.filter((x) => x.is_primary && x.gap_type.startsWith("regional"))} keep={keep} tax={tax} />}
            </Load>
          </Section>

          <Section title="Genre × trait map" hint="How many tracked games combine each store genre with each trait (all tracked games). Darker = more games.">
            <GenreHeatmap mode={mode} tax={tax} />
          </Section>

          <Section title="Data coverage and what is not available yet">
            <Load q={run} rows={2}>{(r) => r ? <Coverage r={r} mode={mode} /> : null}</Load>
          </Section>
        </>
      )}
    </Page>
  );
}

function Select({ label, value, options, onChange, disabled }: {
  label: string; value: string; options: { value: string; label: string }[]; onChange: (v: string) => void; disabled?: boolean;
}) {
  return (
    <label className="flex min-w-0 flex-col gap-1 text-sm">
      <span className="text-muted">{label}</span>
      <select className="field w-full min-w-0" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );
}

function RunLine({ r, mode }: { r: GapRun; mode: Mode }) {
  const m = r.stats.modes?.[mode];
  return (
    <p className="text-sm text-muted">
      {num(m?.games ?? 0)} of {num(r.stats.games)} games have known traits ({Math.round((m?.coverage_all ?? 0) * 100)}%) ·
      {" "}{num(m?.with_demand_index ?? 0)} groups with enough data · {r.stats.history.ranking_days?.apple_app_store ?? r.stats.history.chart_days} days of App Store chart history · updated {date(r.created_at)}
      {" "}<Help>
        Each game counts once (App Store and Google Play twins merged). Games without known traits are left out — an unknown trait is
        never read as "the game does not have it".
      </Help>
    </p>
  );
}

/** A store without a ranking source: what is on offer there, and nothing about demand. */
function SupplyOnly({ segs, scope, tax, onPick }: { segs: Segment[]; scope: string; tax: Tax; onPick: (k: string) => void }) {
  const [all, setAll] = useState(false);
  const rows = [...segs].sort((a, b) => b.n_games - a.n_games);
  return (
    <Card>
      <p className="font-semibold">Demand cannot be measured in {scopeLabel(scope)}.</p>
      <p className="mt-1 text-sm text-muted">
        We have no real ranking from this store: its lists are picked by editors. Chart positions from another store are never used in
        their place. Below is what is on offer. Tap a group for details, including how the same games do in other stores.
      </p>
      <ul className="mt-3 divide-y divide-line text-sm">
        {rows.slice(0, all ? rows.length : 15).map((s) => (
          <li key={s.items.join("|")}>
            <button className="flex min-h-11 w-full flex-wrap items-center justify-between gap-x-3 py-1.5 text-left hover:bg-sunken" onClick={() => onPick(s.items.join("|"))}>
              <span className="min-w-0 font-medium">{segName(s, tax)}</span>
              <span className="tabular-nums text-muted">{num(s.n_games)} games · {num(s.developers)} developers</span>
            </button>
          </li>
        ))}
      </ul>
      {!all && rows.length > 15 && <button className="btn mt-2" onClick={() => setAll(true)}>Show all {rows.length}</button>}
    </Card>
  );
}

function MapChart({ segs, tax, picked, onPick }: { segs: Segment[]; tax: Tax; picked: string | null; onPick: (k: string) => void }) {
  const pts = segs.filter((s) => s.demand_index !== null && s.competition_index !== null)
    .map((s) => ({ x: s.competition_index!, y: s.demand_index!, z: s.n_games, k: s.items.join("|"), name: segName(s, tax), g: sampleLevel(s), s }));
  const hidden = segs.length - pts.length;
  if (!pts.length) return <Empty title="Not enough data for this view.">Groups need at least 5 games and 2 demand signals. Try "All tracked games" or wider evidence.</Empty>;
  const bySample = (["high", "medium", "low"] as const).map((g) => ({ g, data: pts.filter((p) => p.g === g) }));
  return (
    <Card>
      <div className="h-[340px] w-full">
        <ResponsiveContainer>
          <ScatterChart margin={{ top: 10, right: 12, bottom: 28, left: 0 }}>
            <CartesianGrid {...GRID} />
            <XAxis type="number" dataKey="x" domain={[0, 1]} tick={AXIS} tickCount={6} label={{ value: "Competition (observed supply) →", position: "insideBottom", offset: -16, fill: "var(--muted)", fontSize: 12 }} />
            <YAxis type="number" dataKey="y" domain={[0, 1]} tick={AXIS} tickCount={6} width={36} label={{ value: "Demand signals →", angle: -90, position: "insideLeft", offset: 12, fill: "var(--muted)", fontSize: 12 }} />
            <ZAxis type="number" dataKey="z" range={[60, 360]} />
            <ReferenceLine x={0.5} stroke="var(--line)" />
            <ReferenceLine y={0.5} stroke="var(--line)" />
            <Tooltip cursor={{ strokeDasharray: "3 3" }} content={({ payload }) => {
              const p = payload?.[0]?.payload as (typeof pts)[number] | undefined;
              if (!p) return null;
              return (
                <div className="rounded-xl border border-line bg-panel px-3 py-2 text-[13px] shadow">
                  <div className="font-semibold">{p.name}</div>
                  <div>{num(p.z)} games · demand {f2(p.y)} · competition {f2(p.x)}</div>
                  <div className="text-muted">{LEVEL_NAME[p.g]} sample size{p.s.feas_scope ? ` · project size ${p.s.feas_scope}` : ""}</div>
                </div>
              );
            }} />
            {bySample.map(({ g, data }) => (
              <Scatter key={g} name={`${LEVEL_NAME[g]} sample size`} data={data} fill={SAMPLE_COLOR[g]} fillOpacity={0.75} stroke="var(--panel)" strokeWidth={2}
                onClick={(d: { payload?: { k: string } }) => d?.payload && onPick(d.payload.k)}
                shape={(props: { cx?: number; cy?: number; size?: number; payload?: { k: string } }) => {
                  const r = Math.max(5, Math.sqrt((props.size ?? 60) / Math.PI));
                  const on = props.payload?.k === picked;
                  return <circle cx={props.cx} cy={props.cy} r={on ? r + 3 : r} fill={SAMPLE_COLOR[g]} fillOpacity={on ? 1 : 0.7}
                    stroke={on ? "var(--fg)" : "var(--panel)"} strokeWidth={2} style={{ cursor: "pointer" }} />;
                }} />
            ))}
          </ScatterChart>
        </ResponsiveContainer>
      </div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
        {bySample.map(({ g, data }) => (
          <span key={g} className="inline-flex items-center gap-1.5"><span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: SAMPLE_COLOR[g] }} />{LEVEL_NAME[g]} sample size ({data.length})</span>
        ))}
        <span>Dot size = number of games</span>
        {hidden > 0 && <span>{hidden} groups too small to place</span>}
      </div>
      <p className="mt-2 text-xs text-muted">
        Both axes are percentiles among comparable groups (0 = lowest, 1 = highest), not scores. Top-left: few games with strong positions.
        {" "}{segs[0]?.scope === "all" ? "Demand comes from the App Store only; the number of games counts every store." : "Everything here comes from this store only."}
      </p>
      <details className="mt-3 text-sm">
        <summary className="cursor-pointer text-muted">Show as a list</summary>
        <ul className="mt-2 divide-y divide-line">
          {[...pts].sort((a, b) => (b.y - b.x) - (a.y - a.x)).slice(0, 40).map((p) => (
            <li key={p.k} className="flex flex-wrap justify-between gap-2 py-1.5">
              <button className="min-w-0 text-left underline-offset-2 hover:underline" onClick={() => onPick(p.k)}>{p.name}</button>
              <span className="tabular-nums text-muted">{num(p.z)} games · demand {f2(p.y)} · competition {f2(p.x)} · {LEVEL_NAME[p.g].toLowerCase()} sample</span>
            </li>
          ))}
        </ul>
      </details>
    </Card>
  );
}

type Names = Map<number, { icon: string | null; name: string }>;
/** Names and icons of several cards in one request; the old ones stay while more load. */
function useNames(ids: number[]): Names {
  const [all, setAll] = useState<Names>(new Map());
  const need = ids.filter((i) => !all.has(i));
  const q = useAsync(async () => {
    if (!need.length) return null;
    const [meta, cat] = await Promise.all([api.meta(need), api.catalogFor(need)]);
    const name = new Map(cat.map((c) => [c.app_id, c.en_name ?? c.canonical_name]));
    return new Map(need.map((id) => [id, { icon: meta.get(id)?.icon ?? null, name: name.get(id) ?? `Game ${id}` }]));
  }, [need.join(",")]);
  useEffect(() => { if (q.data) setAll((m) => new Map([...m, ...q.data!])); }, [q.data]);
  return all;
}
const Games = ({ ids }: { ids: number[] }) => <GameLinks ids={ids} names={useNames(ids)} />;
function GameLinks({ ids, names }: { ids: number[]; names: Names }) {
  if (!ids.length) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {ids.map((id) => ({ id, icon: null, name: "…", ...names.get(id) })).map((g) => (
        <Link key={g.id} to={`/game/${g.id}`} className="flex max-w-[11rem] items-center gap-2 rounded-xl border border-line px-2 py-1.5 text-sm hover:bg-sunken">
          <GameIcon src={g.icon} name={g.name} size={28} />
          <span className="truncate">{g.name}</span>
        </Link>
      ))}
    </div>
  );
}

function Feasibility({ s }: { s: { feas_factors: Record<string, number> | null; feas_scope: Scope | null; feas_team: string | null; feas_prototype: string | null; feas_known: boolean | null } }) {
  if (!s.feas_factors) return <p className="text-sm text-muted">No feasibility factors for these traits.</p>;
  return (
    <div className="space-y-2 text-sm">
      <p><b>Project size {s.feas_scope}</b> · {s.feas_team} · {s.feas_prototype}
        {" "}<Help>
          Each trait has default factors from 0 (none) to 3 (heavy) for networking, backend, art, animation, content volume, live operations
          and technical difficulty. A group takes the heaviest value of its traits; your experience lowers technical difficulty by one step.
          Size: total ≤5 S, ≤9 M, ≤14 L, otherwise XL. These are editable rules of thumb, not measurements.
        </Help>
        {s.feas_known === false && <span className="text-muted"> (some traits have no factors)</span>}
      </p>
      <div className="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-4">
        {Object.entries(FEAS_LABEL).map(([k, l]) => (
          <div key={k} className="flex items-center justify-between gap-2">
            <span className="text-muted">{l}</span>
            <span aria-label={`${s.feas_factors![k] ?? 0} of 3`} className="tracking-widest">{"●".repeat(s.feas_factors![k] ?? 0)}<span className="text-line">{"●".repeat(3 - (s.feas_factors![k] ?? 0))}</span></span>
          </div>
        ))}
      </div>
    </div>
  );
}

function Row({ k, v, help }: { k: ReactNode; v: ReactNode; help?: ReactNode }) {
  return <div className="flex justify-between gap-3 py-1"><dt className="text-muted">{k}{help && <> <Help>{help}</Help></>}</dt><dd className="text-right tabular-nums">{v}</dd></div>;
}

function SegmentDetail({ s, tax, onClose }: { s: Segment; tax: Tax; onClose: () => void }) {
  const traits = s.items.filter((x) => !x.startsWith("genre_"));
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-lg font-semibold">{segName(s, tax)}</h3>
          <p className="text-sm text-muted">{scopeLabel(s.scope)} · {num(s.n_games)} of {num(s.population)} games</p>
        </div>
        <div className="flex items-center gap-2">
          <button className="btn" onClick={onClose}>Close</button>
        </div>
      </div>
      <div className="mt-3"><h4 className="mb-1 font-semibold">How solid is this?</h4><QualityPanel q={s.quality} /></div>
      <div className="mt-3 grid gap-4 md:grid-cols-2">
        <div>
          <h4 className="font-semibold">Demand signals {s.demand_index !== null && <span className="font-normal text-muted">· {f2(s.demand_index)} (90%: {f2(s.demand_low)}–{f2(s.demand_high)})</span>}</h4>
          <dl className="text-sm">
            {s.demand_status === "no_ranking_source" && <p className="py-1 text-muted">No real ranking exists for this store, so there is no demand estimate.</p>}
            {Object.entries(DEMAND_LABEL).filter(([k]) => s.demand_status !== "no_ranking_source" || k === "rating_pct").map(([k, l]) => {
              const c = s.demand_components?.[k] as { value: number | null; percentile: number } | undefined;
              return <Row key={k} k={l} v={c ? `${f2(c.value)} · higher than ${Math.round(c.percentile * 100)}% of groups` : "not enough data"} />;
            })}
            {s.ranked !== null && <Row k="Top-10 positions" v={`${s.top10} of ${s.ranked} charted${s.top10_low !== null ? ` (95%: ${Math.round(s.top10_low * 100)}–${Math.round((s.top10_high ?? 0) * 100)}%)` : ""}`} />}
            {s.rank_games !== null && s.rank_games < s.n_games && <Row k="Games these signals cover" v={`${num(s.rank_games)} of ${num(s.n_games)}`} help="Only games listed in the store with rankings. The others are left out, not counted as zero." />}
            {s.related_demand !== null && <Row k="Demand of its parts" v={f2(s.related_demand)} help="Mean demand of the single traits it is made of (context, not in the index)." />}
          </dl>
        </div>
        <div>
          <h4 className="font-semibold">Observed supply {s.competition_index !== null && <span className="font-normal text-muted">· {f2(s.competition_index)}</span>}</h4>
          <dl className="text-sm">
            <Row k="Games / developers" v={`${num(s.n_games)} / ${num(s.developers)}`} />
            <Row k="Concentration (HHI)" v={f2(s.hhi)} help="Sum of squared developer shares: near 0 = many developers, 1 = one developer." />
            <Row k="Largest developer share" v={s.top_developer_share === null ? "–" : `${Math.round(s.top_developer_share * 100)}%`} />
            <Row k="Released in 30 / 90 / 365 days" v={`${s.rel_30} / ${s.rel_90} / ${s.rel_365} (of ${s.rel_known} with a date)`} />
            <Row k={COMP_LABEL.density} v={f2(s.density)} help="Mean description similarity of each game to its 5 closest games in the group (0–1)." />
            {!!s.twin_trait_share && <Row k="Traits known from another store" v={`${Math.round(s.twin_trait_share * 100)}% of games`} help="The same game (verified) states the trait in its listing in another store. Only what the game is comes from there, never how it performs." />}
          </dl>
        </div>
      </div>
      {s.single_game_driven && <div className="mt-3"><Note tone="warn">One game carries much of this group's demand signal: leaving it out lowers the index by {f2(s.loo_drop)}.</Note></div>}
      {s.cross_store && Object.values(s.cross_store).some((c) => c.ranked > 0) && (
        <div className="mt-3 rounded-xl border border-dashed border-line px-3 py-2 text-sm">
          <p><b>For comparison: the same games in other stores</b> <span className="text-muted">(not used in any number above)</span></p>
          <ul className="mt-1 text-muted">
            {Object.entries(s.cross_store).filter(([, c]) => c.ranked > 0).map(([st, c]) => (
              <li key={st}>{storeName(st)}: {num(c.games)} of these games are also there; {num(c.ranked)} are on a ranking chart, {num(c.top10)} in a top 10</li>
            ))}
          </ul>
        </div>
      )}
      <h4 className="mt-4 font-semibold">Can a small team build it?</h4>
      <Feasibility s={s} />
      <h4 className="mt-4 font-semibold">{s.ranked === null ? "Most-rated games in this group" : "Best-placed games in this group"}</h4>
      <Games ids={s.comparable.slice(0, 8)} />
      {traits.length > 0 && traits.length <= 6 && (
        <p className="mt-3 text-sm"><Link className="underline" to={`/mechanics?tab=combos&traits=${traits.join(",")}`}>Open in the combination explorer →</Link></p>
      )}
    </Card>
  );
}

function FindingCard({ f, tax, names }: { f: Finding; tax: Tax; names: Names }) {
  const t = GAP_TYPES[f.gap_type] ?? { label: f.gap_type, help: "" };
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="info">{t.label}</Badge>
        {f.group_size > 1 && <Badge>{f.group_size} related findings, counted once</Badge>}
        {f.stability !== null && <Badge tone={f.stability >= 0.7 ? "ok" : "warn"}>Holds in {Math.round(f.stability * 100)}% of checks</Badge>}
        {f.feas_scope && <Badge>Size {f.feas_scope}</Badge>}
        <span className="text-xs text-muted">{scopeLabel(f.scope)}</span>
        <span className="ml-auto"><SourceButton compact target={{ kind: "calc", topic: "gap", title: f.items.map(tax.label).join(" + "), facts: [["Kind of finding", t.label], ["Games", f.n === null ? "not counted" : num(f.n)], ["Market", scopeLabel(f.scope)]] }} /></span>
      </div>
      <h3 className="mt-2 text-lg font-semibold">{f.gap_type === "regional_gap" || f.gap_type === "regional_strength" ? f.title : f.items.map(tax.label).join(" + ")}
        {f.genre && f.gap_type === "missing_in_related_genre" && <span className="font-normal text-muted"> (in {tax.label(f.genre)})</span>}</h3>
      <p className="mt-1 text-[15px]">{f.explanation}</p>
      {f.related.length > 0 && (
        <p className="mt-1 text-sm text-muted">Same evidence seen another way: {f.related.map((r) => `${r.items.map(tax.label).join(" + ")}${r.scope === f.scope ? "" : ` (${scopeLabel(r.scope)})`}`).join("; ")}.</p>
      )}
      <dl className="mt-2 grid grid-cols-1 gap-x-6 text-sm sm:grid-cols-2">
        {f.n !== null && <Row k="Sample" v={`${num(f.n)} games`} />}
        {f.effect !== null && <Row k={f.gap_type === "high_demand_low_supply" ? "Demand index" : "Ratio"} v={`${f2(f.effect)}${f.ci_low !== null ? ` (${f2(f.ci_low)}–${f2(f.ci_high)})` : ""}`} />}
        {f.q_value !== null && <Row k="False-discovery adjusted p" v={f.q_value < 0.001 ? "<0.001" : f2(f.q_value)} help="Benjamini-Hochberg q-value: the expected share of false alarms among findings at this level." />}
      </dl>
      <div className="mt-3"><p className="mb-1 text-sm font-semibold">How solid is this?</p><QualityPanel q={f.quality} /></div>
      {f.diagnostics && <Diagnosis d={f.diagnostics} tax={tax} />}
      <details className="mt-3 text-sm" open={f.risks.length <= 3}>
        <summary className="cursor-pointer font-semibold">Why this may be wrong ({f.risks.length})</summary>
        <ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted">{f.risks.map((r) => <li key={r}>{r}</li>)}</ul>
      </details>
      {f.comparable.length > 0 && <div className="mt-3"><p className="mb-1.5 text-sm text-muted">Comparable games</p><GameLinks ids={f.comparable.slice(0, 6)} names={names} /></div>}
    </Card>
  );
}

const VERDICT: Record<string, string> = {
  classification_gap: "Missing classifications", store_coverage: "Store coverage", taxonomy: "Taxonomy limit", observed_scarcity: "Genuinely scarce in the data",
};
function Diagnosis({ d, tax }: { d: NonNullable<Finding["diagnostics"]>; tax: Tax }) {
  return (
    <div className="mt-3 rounded-xl bg-sunken px-3 py-2 text-sm">
      <p><b>Why is it rare?</b> {VERDICT[d.verdict]}</p>
      <p className="text-muted">{d.why}</p>
      <ul className="mt-1 text-muted">
        <li>Descriptions mentioning both: {d.text_mentions_both}; classified with both: {d.classified_both}; with one of them: {d.classified_one}</li>
        {Object.entries(d.by_store).map(([k, v]) => (
          <li key={k}>{tax.label(k)} known in: {Object.entries(v.all).map(([s, n]) => `${storeName(s)} ${n}`).join(", ") || "–"}</li>
        ))}
        {Object.entries(d.taxonomy).map(([k, v]) => <li key={k}>{tax.label(k)}: {v.keywords} keywords, {v.store_tags} store tags</li>)}
      </ul>
    </div>
  );
}

function FindingsList({ all, keep, tax }: { all: Finding[]; keep: Keep; tax: Tax }) {
  const types = Object.keys(GAP_TYPES).filter((t) => !t.startsWith("regional") && all.some((f) => f.gap_type === t));
  const [type, setType] = useState<string>("");
  const [n, setN] = useState(6);
  const rows = all.filter((f) => keep(f) && (!type || f.gap_type === type)), vis = rows.slice(0, n);
  const ids = [...new Set(vis.flatMap((f) => f.comparable.slice(0, 6)))];
  const names = useNames(ids);
  if (!all.length) return <Empty title="No findings passed the checks.">That is a valid result: with little history, few patterns are strong enough.</Empty>;
  return (
    <div className="space-y-3">
      <Chips label="Finding type" value={type} onChange={setType} options={[{ value: "", label: "All", count: all.length },
        ...types.map((t) => ({ value: t, label: GAP_TYPES[t].label, count: all.filter((f) => f.gap_type === t).length }))]} />
      {type && <p className="text-sm text-muted">{GAP_TYPES[type].help}</p>}
      {!rows.length && <Empty title="No findings match these filters." />}
      <div className="grid items-start gap-3 xl:grid-cols-2">{vis.map((f) => <FindingCard key={f.finding_id} f={f} tax={tax} names={names} />)}</div>
      {rows.length > n && <button className="btn w-full" onClick={() => setN(n + 6)}>Show more ({rows.length - n} left)</button>}
    </div>
  );
}

function Regional({ all, keep, tax }: { all: Finding[]; keep: Keep; tax: Tax }) {
  const markets = [...new Set(all.map((f) => f.scope.slice(7)))].sort();
  const [m, setM] = useState<string>(markets.includes("apple_app_store:tr") ? "apple_app_store:tr" : markets[0] ?? "");
  if (!markets.length) return <Empty title="No regional differences passed the checks." />;
  const rows = all.filter((f) => f.scope === `market:${m}` && keep(f));
  const gaps = rows.filter((f) => f.gap_type === "regional_gap");
  const strong = rows.filter((f) => f.gap_type === "regional_strength");
  const hasTr = markets.includes("apple_app_store:tr");
  return (
    <div className="space-y-3">
      <Select label="Market" value={m} onChange={setM} options={markets.map((x) => ({ value: x, label: scopeLabel(`market:${x}`) }))} />
      {!hasTr && <Note>Türkiye has no regional finding that passed the checks in this evidence setting.</Note>}
      <div className="grid gap-3 md:grid-cols-2">
        <RegionalList title="Rarer here than elsewhere" rows={gaps} tax={tax} />
        <RegionalList title="More common here" rows={strong} tax={tax} />
      </div>
    </div>
  );
}

function RegionalList({ title, rows, tax }: { title: string; rows: Finding[]; tax: Tax }) {
  return (
    <Card>
      <h3 className="font-semibold">{title}</h3>
      {!rows.length ? <p className="mt-1 text-sm text-muted">Nothing passed the checks.</p> : (
        <ul className="mt-1 divide-y divide-line text-sm">
          {rows.map((f) => {
            const e = f.evidence as { games: number; market_games: number; share: number; other_share: number };
            return (
              <li key={f.finding_id} className="py-2">
                <div className="flex flex-wrap justify-between gap-2"><b>{tax.label(f.items[0])}</b>
                  <span className="tabular-nums text-muted">{Math.round(e.share * 100)}% here vs {Math.round(e.other_share * 100)}% elsewhere</span></div>
                <div className="text-muted">{e.games} of {e.market_games} charted games · ratio {f2(f.effect)} ({f2(f.ci_low)}–{f2(f.ci_high)}) · {LEVEL_NAME[sampleLevel(f)].toLowerCase()} sample</div>
                {f.related.length > 0 && <div className="text-xs text-muted">Counted once with: {f.related.map((r) => r.items.map(tax.label).join(" + ")).join(", ")}</div>}
              </li>
            );
          })}
        </ul>
      )}
      <p className="mt-2 text-xs text-muted">A trait being rare in a market can mean low local interest as easily as an unserved market.</p>
    </Card>
  );
}

function GenreHeatmap({ mode, tax }: { mode: Mode; tax: Tax }) {
  const q = useAsync(() => gapApi.segments(mode, "all", ["genre_trait"]), [mode]);
  const [metric, setMetric] = useState<"games" | "demand">("games");
  return (
    <Load q={q} rows={4}>
      {(segs) => {
        if (!segs.length) return <Empty title="Not enough data." />;
        const gTot = new Map<string, number>(); const tTot = new Map<string, number>();
        for (const s of segs) { gTot.set(s.items[0], (gTot.get(s.items[0]) ?? 0) + s.n_games); tTot.set(s.items[1], (tTot.get(s.items[1]) ?? 0) + s.n_games); }
        const rows = [...gTot].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([g]) => g);
        const cols = [...tTot].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([t]) => t);
        const cell = new Map(segs.map((s) => [`${s.items[0]}|${s.items[1]}`, s]));
        return (
          <Card>
            <Chips label="Cell value" value={metric} onChange={setMetric} options={[{ value: "games", label: "Number of games" }, { value: "demand", label: "Demand signals" }]} />
            <div className="mt-2">
              <Heatmap rows={rows.map(tax.label)} cols={cols} label={tax.label}
                value={(r, c) => {
                  const s = cell.get(`${rows[rows.map(tax.label).indexOf(r)]}|${c}`);
                  if (!s) return metric === "games" ? 0 : null;
                  return metric === "games" ? s.n_games : (s.demand_index === null ? null : Math.round(s.demand_index * 100));
                }} />
            </div>
            <p className="mt-2 text-xs text-muted">
              {metric === "games" ? "Empty cells mean no tracked game is known to have both — not proof that none exists." :
                "Demand percentile ×100; dashed cells have too few games to estimate."} Top 10 genres and 12 traits by number of games.
            </p>
          </Card>
        );
      }}
    </Load>
  );
}

const COMPONENT_LABEL: Record<string, string> = {
  chart_representation: "Chart representation", rank_strength: "Top-10 positions", rating_volume: "Rating counts", cross_country: "Countries reached",
  persistence: "How long games stay on charts", ranking_improvement: "Ranking improvement", rating_growth: "Rating growth",
  review_growth: "Review growth", external: "External estimates", growing_demand: "Growing demand", player_needs: "Unmet player needs (reviews)",
};
function Coverage({ r, mode }: { r: GapRun; mode: Mode }) {
  const m = r.stats.modes?.[mode];
  return (
    <div className="space-y-3">
      <Card>
        <dl className="grid grid-cols-1 gap-x-6 text-sm sm:grid-cols-2">
          <Row k="Games with known traits" v={`${num(m?.games ?? 0)} of ${num(r.stats.games)} (${Math.round((m?.coverage_all ?? 0) * 100)}%)`} />
          <Row k="Games with a description" v={num(r.stats.with_text)} />
          <Row k="Games with a similarity fingerprint" v={num(r.stats.with_embeddings)} />
          {Object.entries(r.stats.history.ranking_days ?? {}).map(([st, d]) => <Row key={st} k={`Ranking days · ${storeName(st)}`} v={d} />)}
          <Row k="Ranking days · Google Play" v="no ranking source" />
          <Row k="Games with ratings a week apart" v={num(Object.values(r.stats.history.rating_repeat_games ?? {}).reduce((a, b) => a + b, 0))} help="Rating growth needs two readings of the same game at least 7 days apart." />
          <Row k="Player reviews collected" v={num(r.stats.history.review_count)} />
        </dl>
      </Card>
      <ul className="grid gap-2 sm:grid-cols-2">
        {Object.entries(r.stats.components ?? {}).map(([k, c]) => (
          <li key={k} className="flex items-start gap-2 rounded-xl border border-line px-3 py-2 text-sm">
            <Badge tone={c.available ? "ok" : "neutral"}>{c.available ? "Used" : "Not available"}</Badge>
            <div className="min-w-0"><div className="font-medium">{COMPONENT_LABEL[k] ?? k}</div>{(c.reason || c.note) && <div className="text-muted">{c.reason ?? c.note}</div>}</div>
          </li>
        ))}
      </ul>
      <p className="text-sm text-muted">Method details: <a className="underline" href="https://github.com/Kevemito0/mobile-game-market-tracker/blob/main/docs/MARKET_GAPS.md" target="_blank" rel="noreferrer">docs/MARKET_GAPS.md</a></p>
    </div>
  );
}
