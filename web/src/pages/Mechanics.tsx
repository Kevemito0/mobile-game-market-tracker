import { useMemo, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../lib/data";
import { useAsync } from "../lib/hooks";
import { intelApi, type TaxAttr } from "../lib/intel";
import { mechApi, pct, splitMarket, times, type Combo, type Facet, type MechStatus, type Mode, type Pair, type Rule, type Share } from "../lib/mechanics";
import { countryName, date, num, storeName } from "../lib/format";
import { Badge, Card, Chips, Empty, GameIcon, Help, Load, Note, Page, Section } from "../components/ui";

type Tab = "overview" | "groups" | "combos" | "together" | "unusual";
const TABS: { value: Tab; label: string; help: string }[] = [
  { value: "overview", label: "Overview", help: "Which game traits are most common, and which show up more in new or top-ranked games." },
  { value: "groups", label: "By genre, market, store", help: "How common each trait is inside one genre, one chart market or one store." },
  { value: "combos", label: "Combination explorer", help: "Pick one or more traits and see the games that have them, what usually comes with them and how those games do on the charts." },
  { value: "together", label: "Often together", help: "Traits that games tend to have together (association rules from FP-Growth)." },
  { value: "unusual", label: "Unusual pairs", help: "Trait pairs that are rarer or more common than expected for their genre and store. Rare does not mean it is a good idea." },
];

/** Labels and dimensions of traits. */
function useTaxonomy() {
  const q = useAsync(() => intelApi.taxonomy(), []);
  return useMemo(() => {
    const m = new Map<string, TaxAttr>();
    for (const t of q.data ?? []) m.set(t.attr_key, t);
    return { ready: !!q.data, get: (k: string) => m.get(k), label: (k: string) => m.get(k)?.label ?? k.replace(/_/g, " "), all: q.data ?? [] };
  }, [q.data]);
}
type Tax = ReturnType<typeof useTaxonomy>;

const DIM_LABEL: Record<string, string> = { mechanic: "Mechanic", subgenre: "Subgenre", setting: "Setting", core_loop: "Core loop" };
const groupLabel = (facet: Facet, v: string, tax: Tax) => {
  if (facet === "genre") return tax.label(v);
  if (facet === "store") return storeName(v);
  if (facet === "market") { const [s, c] = splitMarket(v); return `${storeName(s)} · ${countryName(c)}`; }
  return v;
};

export default function Mechanics() {
  const [sp, setSp] = useSearchParams();
  const tab = (TABS.find((t) => t.value === sp.get("tab"))?.value ?? "overview") as Tab;
  const mode: Mode = sp.get("mode") === "confirmed" ? "confirmed" : "supported";
  const set = (k: string, v: string) => setSp((p) => { p.set(k, v); return p; }, { replace: true });
  const st = useAsync(() => mechApi.status(), []);
  const tax = useTaxonomy();
  const current = TABS.find((t) => t.value === tab)!;
  return (
    <Page title="Mechanic intelligence" subtitle="Which gameplay traits appear in tracked games, which go together, and which combinations are rare.">
      <Load q={st} rows={1}>
        {(s) => !s ? <Empty title="Mechanic intelligence has not run yet.">It runs automatically after the daily game analysis.</Empty> : (
          <StatusLine s={s.stats} at={s.computed_at} mode={mode} />
        )}
      </Load>
      <Chips label="Evidence" value={mode} onChange={(v) => set("mode", v)} options={[
        { value: "supported", label: "Store, checked and well-supported AI" },
        { value: "confirmed", label: "Store and checked only" },
      ]} />
      <Chips label="Section" value={tab} onChange={(v) => set("tab", v)} options={TABS.map((t) => ({ value: t.value, label: t.label }))} />
      <p className="text-[15px] text-muted">{current.help}</p>
      {st.data && tax.ready && (
        <>
          {tab === "overview" && <OverviewTab mode={mode} s={st.data.stats} tax={tax} />}
          {tab === "groups" && <GroupsTab mode={mode} s={st.data.stats} tax={tax} />}
          {tab === "combos" && <ComboTab mode={mode} tax={tax} sel={(sp.get("traits") ?? "").split(",").filter(Boolean).slice(0, 6)}
            onChange={(t) => set("traits", t.join(","))} />}
          {tab === "together" && <TogetherTab mode={mode} tax={tax} />}
          {tab === "unusual" && <UnusualTab mode={mode} tax={tax} />}
        </>
      )}
    </Page>
  );
}

function StatusLine({ s, at, mode }: { s: MechStatus; at: string; mode: Mode }) {
  const n = mode === "confirmed" ? s.games_with_confirmed : s.games_with_supported;
  return (
    <p className="text-sm text-muted">
      {num(n)} of {num(s.games)} games have at least one known trait · each game counted once ({num(s.merged_cross_store)} App Store / Google Play twins merged) · updated {date(at)}
      {" "}<Help>
        A game's traits come from its store (genre, tags), from people who checked it, or — in the wider evidence setting — from AI
        suggestions that at least two independent methods agree on, or that a calibrated model gives at least 70%. Games without known
        traits are left out; a missing trait is unknown, never "no".
      </Help>
    </p>
  );
}

// ---------------------------------------------------------------------------------------------
function ShareRows({ rows, tax, base, onPick, empty }: { rows: Share[]; tax: Tax; base?: boolean; onPick?: (k: string) => void; empty?: ReactNode }) {
  if (!rows.length) return <>{empty ?? <p className="text-sm text-muted">Nothing to show.</p>}</>;
  const max = Math.max(...rows.map((r) => r.share), 0.0001);
  return (
    <ul className="divide-y divide-line">
      {rows.map((r) => {
        const t = tax.get(r.attr_key);
        return (
          <li key={r.attr_key} className="px-4 py-2.5">
            <div className="flex items-baseline justify-between gap-3">
              <button type="button" className="min-w-0 truncate text-left font-medium hover:text-accent" onClick={() => onPick?.(r.attr_key)} disabled={!onPick}>
                {tax.label(r.attr_key)} <span className="text-xs font-normal text-muted">{DIM_LABEL[t?.dimension ?? ""] ?? ""}</span>
              </button>
              <span className="shrink-0 text-sm tabular-nums">{pct(r.share)} <span className="text-xs text-muted">({num(r.games)})</span></span>
            </div>
            <div className="mt-1 h-1.5 rounded-full bg-sunken" aria-hidden="true">
              <div className="h-1.5 rounded-full bg-accent" style={{ width: `${(r.share / max) * 100}%` }} />
            </div>
            {base && r.base_share != null && (
              <p className="mt-1 text-xs text-muted">{pct(r.base_share)} of all games · {times(r.lift)} as common here</p>
            )}
          </li>
        );
      })}
    </ul>
  );
}

const DIMS = [
  { value: "all", label: "All traits" }, { value: "mechanic", label: "Mechanics" },
  { value: "subgenre", label: "Subgenres" }, { value: "setting", label: "Settings" },
] as const;

function OverviewTab({ mode, s, tax }: { mode: Mode; s: MechStatus; tax: Tax }) {
  const [dim, setDim] = useState<(typeof DIMS)[number]["value"]>("all");
  const all = useAsync(() => mechApi.shares(mode, "all"), [mode]);
  const pick = (k: string) => { location.hash = `#/mechanics?tab=combos&mode=${mode}&traits=${k}`; };
  return (
    <div className="space-y-6">
      <Section title="Most common traits" hint="Share of games (with known traits) that have each trait.">
        <Chips label="Trait type" value={dim} onChange={setDim} options={DIMS.map((d) => ({ value: d.value, label: d.label }))} />
        <Card pad={false} className="mt-2">
          <Load q={all}>{(rows) => (
            <ShareRows tax={tax} onPick={pick} rows={rows.filter((r) => dim === "all" || tax.get(r.attr_key)?.dimension === dim).slice(0, 25)}
              empty={<p className="p-4 text-sm text-muted">No traits of this type are known yet.</p>} />
          )}</Load>
        </Card>
      </Section>

      <Section title="Fastest-growing traits" hint="Change in share among games on ranking charts, latest period vs the one before.">
        {s.growth_available ? <GrowthList mode={mode} tax={tax} /> : (
          <Note>Not enough history yet: {s.history_days} of {s.growth_min_days} collected days. Growth is calculated automatically once
            there is enough chart history — a few days cannot show a trend.</Note>
        )}
      </Section>

      <Compare mode={mode} tax={tax} facet="release" a="recent" title="Traits in recently released games"
        hint={`Released in the last ${s.recent_days} days (store release date) compared with all games with a known release date (${num(s.games_with_release)}).`}
        caveat="Only games that reached the tracked charts or store pages are included, so this describes visible new games, not every release." min={s.min_group} />
      <Compare mode={mode} tax={tax} facet="rank" a="top" title={`Traits in highly ranked App Store games (top ${s.top_rank})`}
        hint={`Best observed rank ${s.top_rank} or better on a ranking chart, compared with all games seen on ranking charts (${num(s.games_ranked)}).`}
        caveat="Ranks are store positions, not downloads or revenue. Google Play has no ranking charts here (editorial lists only)." min={s.min_group} />
      {s.games_with_presence > 0 ? (
        <Compare mode={mode} tax={tax} facet="presence" a="sustained" title="Traits of games with sustained chart presence"
          hint={`On a chart on at least 80% of collected days since first seen, over at least ${s.sustained_min_days} days.`} min={s.min_group} />
      ) : (
        <Section title="Traits of games with sustained chart presence">
          <Note>Not enough history yet: chart presence is judged only after a game has been followed for {s.sustained_min_days} collected days.</Note>
        </Section>
      )}
    </div>
  );
}

function GrowthList({ mode, tax }: { mode: Mode; tax: Tax }) {
  const q = useAsync(() => mechApi.shares(mode, "window"), [mode]);
  return (
    <Load q={q}>{(rows) => {
      const cur = new Map(rows.filter((r) => r.facet_value === "current").map((r) => [r.attr_key, r]));
      const prev = new Map(rows.filter((r) => r.facet_value === "previous").map((r) => [r.attr_key, r]));
      const keys = [...new Set([...cur.keys(), ...prev.keys()])];
      const d = keys.map((k) => ({ k, c: cur.get(k), p: prev.get(k), delta: (cur.get(k)?.share ?? 0) - (prev.get(k)?.share ?? 0) }))
        .filter((x) => (x.c?.games ?? 0) + (x.p?.games ?? 0) >= 10).sort((a, b) => b.delta - a.delta).slice(0, 15);
      return (
        <Card pad={false}>
          <ul className="divide-y divide-line">
            {d.map((x) => (
              <li key={x.k} className="flex items-baseline justify-between gap-3 px-4 py-2.5 text-sm">
                <span className="min-w-0 truncate font-medium">{tax.label(x.k)}</span>
                <span className="shrink-0 tabular-nums">{pct(x.p?.share ?? 0)} → {pct(x.c?.share ?? 0)} <span className="text-xs text-muted">({num(x.c?.games ?? 0)} games now)</span></span>
              </li>
            ))}
          </ul>
        </Card>
      );
    }}</Load>
  );
}

function Compare({ mode, tax, facet, a, title, hint, caveat, min }: { mode: Mode; tax: Tax; facet: Facet; a: string; title: string; hint: string; caveat?: string; min: number }) {
  const q = useAsync(() => mechApi.shares(mode, facet, a), [mode, facet, a]);
  return (
    <Section title={title} hint={hint}>
      <Load q={q}>{(rows) => {
        const size = rows[0]?.group_games ?? 0;
        if (size < min) return <Note>Too few games in this group so far ({size}; at least {min} needed) — shares would be misleading.</Note>;
        const over = rows.filter((r) => r.games >= 5 && (r.lift ?? 0) > 1).sort((x, y) => (y.lift ?? 0) - (x.lift ?? 0)).slice(0, 10);
        return (
          <Card pad={false}>
            <p className="px-4 pt-3 text-xs text-muted">{num(size)} games in this group. Traits held by at least 5 of them that are more common here than overall:</p>
            <ShareRows rows={over} tax={tax} base empty={<p className="p-4 text-sm text-muted">No trait stands out in this group.</p>} />
            {caveat && <p className="border-t border-line px-4 py-2.5 text-xs text-muted">{caveat}</p>}
          </Card>
        );
      }}</Load>
    </Section>
  );
}

// ---------------------------------------------------------------------------------------------
const FACETS: { value: Facet; label: string; help: string }[] = [
  { value: "genre", label: "Genre", help: "Main store genre (normalized)." },
  { value: "market", label: "Chart market", help: "Games seen on a ranking chart of that store and country. China stores are separate markets." },
  { value: "store", label: "Store", help: "Games listed in that store." },
];

function GroupsTab({ mode, s, tax }: { mode: Mode; s: MechStatus; tax: Tax }) {
  const [facet, setFacet] = useState<Facet>("genre");
  const [value, setValue] = useState<string>("");
  const groups = useAsync(() => mechApi.groups(mode, facet), [mode, facet]);
  const usable = (groups.data ?? []).filter((g) => g.games >= s.min_group);
  const v = usable.some((g) => g.value === value) ? value : usable[0]?.value ?? "";
  const rows = useAsync(async () => (v ? mechApi.shares(mode, facet, v) : []), [mode, facet, v]);
  const small = (groups.data ?? []).length - usable.length;
  return (
    <div className="space-y-3">
      <Chips label="Group by" value={facet} onChange={(f) => { setFacet(f); setValue(""); }} options={FACETS.map((f) => ({ value: f.value, label: f.label }))} />
      <p className="text-sm text-muted">{FACETS.find((f) => f.value === facet)!.help}</p>
      <Load q={groups} rows={1}>{() => !usable.length ? <Note>No group has at least {s.min_group} games with known traits yet.</Note> : (
        <label className="block text-sm">
          <span className="mb-1 block text-muted">Group</span>
          <select className="field w-full" value={v} onChange={(e) => setValue(e.target.value)}>
            {usable.map((g) => <option key={g.value} value={g.value}>{groupLabel(facet, g.value, tax)} ({g.games} games)</option>)}
          </select>
        </label>
      )}</Load>
      {small > 0 && <p className="text-xs text-muted">{small} smaller groups are hidden (fewer than {s.min_group} games with known traits).</p>}
      {v && (
        <Card pad={false}>
          <Load q={rows}>{(r) => <ShareRows rows={r.slice(0, 30)} tax={tax} base />}</Load>
        </Card>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
function TraitPicker({ tax, selected, onAdd }: { tax: Tax; selected: string[]; onAdd: (k: string) => void }) {
  const [text, setText] = useState("");
  const avail = useAsync(() => mechApi.shares("supported", "all"), []);
  const known = new Map((avail.data ?? []).map((r) => [r.attr_key, r.games]));
  const t = text.trim().toLowerCase();
  const opts = tax.all.filter((a) => known.has(a.attr_key) && !selected.includes(a.attr_key) && (!t || a.label.toLowerCase().includes(t)))
    .sort((a, b) => (known.get(b.attr_key) ?? 0) - (known.get(a.attr_key) ?? 0)).slice(0, 12);
  return (
    <div className="space-y-2">
      <input className="field w-full" value={text} onChange={(e) => setText(e.target.value)} placeholder="Find a trait, e.g. tycoon, horror, merge" aria-label="Find a trait" />
      <div className="flex flex-wrap gap-2">
        {opts.map((o) => (
          <button key={o.attr_key} type="button" onClick={() => { onAdd(o.attr_key); setText(""); }} className="btn text-sm">
            + {o.label} <span className="text-xs text-muted">{known.get(o.attr_key)}</span>
          </button>
        ))}
        {!opts.length && <p className="text-sm text-muted">No known trait matches.</p>}
      </div>
    </div>
  );
}

/** The selection lives in the address (?traits=a,b), so links and the back button work. */
function ComboTab({ mode, tax, sel, onChange }: { mode: Mode; tax: Tax; sel: string[]; onChange: (t: string[]) => void }) {
  const update = (t: string[]) => onChange([...new Set(t)].slice(0, 6));
  const q = useAsync(async () => (sel.length ? mechApi.combo(sel, mode) : null), [sel.join(","), mode]);
  return (
    <div className="space-y-4">
      <Card>
        <p className="mb-2 text-sm font-semibold">Selected traits ({sel.length}/6)</p>
        <div className="mb-3 flex flex-wrap gap-2">
          {sel.map((k) => (
            <button key={k} type="button" className="btn-primary text-sm" onClick={() => update(sel.filter((x) => x !== k))} aria-label={`Remove ${tax.label(k)}`}>
              {tax.label(k)} ✕
            </button>
          ))}
          {!sel.length && <p className="text-sm text-muted">Nothing selected yet.</p>}
        </div>
        {sel.length < 6 && <TraitPicker tax={tax} selected={sel} onAdd={(k) => update([...sel, k])} />}
      </Card>
      {sel.length > 0 && <Load q={q}>{(c) => c && <ComboResult c={c} tax={tax} onSelect={update} />}</Load>}
    </div>
  );
}

function ComboResult({ c, tax, onSelect }: { c: Combo; tax: Tax; onSelect: (t: string[]) => void }) {
  const meta = useAsync(() => api.meta(c.games.map((g) => g.app_id)), [c.games.map((g) => g.app_id).join(",")]);
  const perf = c.performance;
  const comp = c.competition;
  const label = (ks: string[]) => ks.map((k) => tax.label(k)).join(" + ");
  return (
    <div className="space-y-6">
      <Section title="Games with all selected traits" hint={`Out of ${num(c.population)} games with known traits.`}>
        <Card>
          <p className="text-2xl font-semibold tabular-nums">{num(c.all_count)}</p>
          <p className="text-sm text-muted">
            {c.per_item.map((p) => `${tax.label(p.attr_key)}: ${num(p.games)}`).join(" · ")}
          </p>
          {c.selected.length > 1 && (
            <p className="mt-2 text-sm">Games with some of them: {c.some.filter((s) => s.matched < c.selected.length).map((s) => `${s.matched} of ${c.selected.length} traits — ${num(s.games)}`).join(" · ") || "none"}</p>
          )}
        </Card>
        {c.games.length > 0 && (
          <Card pad={false} className="mt-3">
            <ul className="divide-y divide-line">
              {c.games.map((g) => (
                <li key={g.app_id}>
                  <Link to={`/game/${g.app_id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-sunken">
                    <GameIcon src={meta.data?.get(g.app_id)?.icon} name={g.name ?? ""} size={36} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold">{g.name ?? `App ${g.app_id}`}</span>
                      <span className="block truncate text-xs text-muted">{g.stores.map(storeName).join(" + ")}{g.genre ? ` · ${tax.label(g.genre)}` : ""}{g.release_date ? ` · released ${date(g.release_date)}` : ""}</span>
                    </span>
                    <span className="shrink-0 text-right text-xs text-muted">
                      {g.best_rank != null ? <>App Store best<span className="block font-semibold tabular-nums text-fg">#{g.best_rank}</span></> : "not on App Store charts"}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
            {c.all_count > c.games.length && <p className="border-t border-line px-4 py-2.5 text-xs text-muted">Showing the {c.games.length} best-ranked of {c.all_count}.</p>}
          </Card>
        )}
      </Section>

      {c.all_count > 0 && (
        <>
          <Section title="Observed chart performance" hint="App Store charts only (other stores rank differently and are not mixed in). Ranks are store positions, not downloads or revenue.">
            <Card>
              <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                <Stat k="On a ranking chart" v={`${num(perf.ranked)} of ${num(c.all_count)}`} />
                <Stat k={`Reached top ${perf.top_rank}`} v={num(perf.top)} />
                <Stat k="Reached top 50" v={num(perf.top50)} />
                <Stat k="Median best rank" v={perf.median_best_rank != null ? `#${Math.round(perf.median_best_rank)}` : "—"} />
              </dl>
              {perf.presence_known === 0 && <p className="mt-2 text-xs text-muted">Sustained chart presence needs more collected days.</p>}
            </Card>
          </Section>

          <Section title="Competition indicators" hint="Counts among tracked games only — not the whole store.">
            <Card>
              <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                <Stat k="Games" v={num(comp.games)} />
                <Stat k="Different developers" v={`${num(comp.developers)}${comp.with_developer < comp.games ? ` (of ${comp.with_developer} known)` : ""}`} />
                <Stat k="Largest developer's share" v={pct(comp.top_developer_share)} />
                <Stat k={`Released in last ${comp.recent_days} days`} v={`${num(comp.recent)} of ${num(comp.release_known)}`} />
              </dl>
              <p className="mt-2 text-xs text-muted">Concentration (HHI, 0–1, higher = a few developers dominate): {comp.hhi ?? "—"}</p>
            </Card>
          </Section>

          {c.releases.length > 0 && (
            <Section title="Release activity" hint="Store release year of these games.">
              <Card>
                <ul className="space-y-1 text-sm">
                  {c.releases.map((r) => (
                    <li key={r.year} className="flex items-center gap-3">
                      <span className="w-12 tabular-nums text-muted">{r.year}</span>
                      <span className="h-2 rounded-full bg-accent" style={{ width: `${(r.games / Math.max(...c.releases.map((x) => x.games))) * 70}%` }} aria-hidden="true" />
                      <span className="tabular-nums">{r.games}</span>
                    </li>
                  ))}
                </ul>
              </Card>
            </Section>
          )}

          {c.associated.length > 0 && (
            <Section title="Often found with these traits" hint="Other traits of the games above, and how much more common they are there than overall.">
              <Card pad={false}>
                <ul className="divide-y divide-line">
                  {c.associated.map((a) => (
                    <li key={a.attr_key} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                      <button type="button" className="min-w-0 truncate text-left font-medium hover:text-accent" onClick={() => c.selected.length < 6 && onSelect([...c.selected, a.attr_key])}>
                        + {tax.label(a.attr_key)}
                      </button>
                      <span className="shrink-0 text-right tabular-nums">{pct(a.share)} <span className="text-xs text-muted">({a.games}) · {times(a.lift)} usual</span></span>
                    </li>
                  ))}
                </ul>
              </Card>
            </Section>
          )}
        </>
      )}

      {c.pairs.length > 0 && (
        <Section title="Is this combination unusual?" hint="Observed games vs. the number expected if the traits were unrelated within each genre and store.">
          <Card pad={false}><PairList pairs={c.pairs} tax={tax} /></Card>
        </Section>
      )}
      {c.uncommon.length > 0 && (
        <Section title="Uncommon combinations with these traits" hint="Pairs found less often than expected for their genres and stores.">
          <Card pad={false}><PairList pairs={c.uncommon} tax={tax} onPick={(p) => onSelect([p.a, p.b])} /></Card>
        </Section>
      )}
      {c.similar.length > 0 && (
        <Section title="Similar combinations" hint="Frequent combinations sharing traits with your selection (at least 5 games each).">
          <Card pad={false}>
            <ul className="divide-y divide-line">
              {c.similar.map((s) => (
                <li key={s.items.join()}>
                  <button type="button" className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left text-sm hover:bg-sunken" onClick={() => onSelect(s.items)}>
                    <span className="min-w-0">{label(s.items)}</span>
                    <span className="shrink-0 tabular-nums text-muted">{s.games} games</span>
                  </button>
                </li>
              ))}
            </ul>
          </Card>
        </Section>
      )}
      <Note>Measured among tracked games: what is on the charts and store pages we collect. A rare or missing combination is not proof of demand or of an opportunity.</Note>
    </div>
  );
}

function Stat({ k, v }: { k: string; v: ReactNode }) {
  return <div><dt className="text-xs text-muted">{k}</dt><dd className="font-semibold tabular-nums">{v}</dd></div>;
}

// ---------------------------------------------------------------------------------------------
function TogetherTab({ mode, tax }: { mode: Mode; tax: Tax }) {
  const [trait, setTrait] = useState("");
  const run = useAsync(() => mechApi.run(), []);
  const q = useAsync(() => mechApi.rules(mode, trait || undefined), [mode, trait]);
  const allTraits = useAsync(() => mechApi.shares(mode, "all"), [mode]);
  return (
    <div className="space-y-3">
      <Note>
        Read “When a game has <b>A</b>, it also has <b>B</b> in X% of cases.” Only combinations held by at least {run.data?.params.min_count ?? 5} games are
        considered. <Help>
          FP-Growth finds frequent trait combinations; rules are kept with confidence ≥ {pct(run.data?.params.min_confidence ?? 0.3)}.
          Lift = how many times more often B appears with A than in games overall (1× = unrelated). Leverage = extra share of games
          with both compared with chance; the list is sorted by it. Each game counts once.
        </Help>
      </Note>
      <label className="block text-sm">
        <span className="mb-1 block text-muted">Only rules with this trait</span>
        <select className="field w-full" value={trait} onChange={(e) => setTrait(e.target.value)}>
          <option value="">Any trait</option>
          {(allTraits.data ?? []).map((r) => <option key={r.attr_key} value={r.attr_key}>{tax.label(r.attr_key)} ({r.games})</option>)}
        </select>
      </label>
      <Load q={q} empty={(r) => r.length ? null : <Empty title="No rule with enough games yet." />}>
        {(rules) => <Card pad={false}><RuleList rules={rules} tax={tax} /></Card>}
      </Load>
    </div>
  );
}

function RuleList({ rules, tax }: { rules: Rule[]; tax: Tax }) {
  return (
    <ul className="divide-y divide-line">
      {rules.map((r) => (
        <li key={r.antecedent.join() + ">" + r.consequent.join()} className="px-4 py-3 text-sm">
          <p>When a game has <b>{r.antecedent.map(tax.label).join(" + ")}</b>, it also has <b>{r.consequent.map(tax.label).join(" + ")}</b> in {pct(r.confidence)} of cases.</p>
          <p className="mt-0.5 text-xs text-muted">{r.games} of {r.antecedent_games} games · {times(r.lift)} as often as usual · leverage {r.leverage.toFixed(3)}</p>
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------------------------------------
function PairList({ pairs, tax, onPick }: { pairs: Pair[]; tax: Tax; onPick?: (p: Pair) => void }) {
  const v: Record<Pair["verdict"], [string, "warn" | "info" | "neutral"]> = {
    rarer: ["rarer than expected", "warn"], more_common: ["more common than expected", "info"],
    as_expected: ["about as expected", "neutral"], too_little_evidence: ["too little evidence", "neutral"],
  };
  return (
    <ul className="divide-y divide-line">
      {pairs.map((p) => (
        <li key={p.a + p.b} className="px-4 py-3 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button type="button" disabled={!onPick} onClick={() => onPick?.(p)} className="min-w-0 text-left font-medium hover:text-accent">
              {tax.label(p.a)} + {tax.label(p.b)}
            </button>
            <Badge tone={v[p.verdict][1]}>{v[p.verdict][0]}</Badge>
          </div>
          <p className="mt-0.5 text-xs text-muted">
            {p.observed} games observed, {Number(p.expected).toFixed(1)} expected
            {p.ratio != null && <> · {times(p.ratio)} of expected (95% range {times(p.ratio_low)}–{times(p.ratio_high)})</>}
            {p.q_value != null && <> · false-discovery-adjusted p = {p.q_value < 0.001 ? "<0.001" : p.q_value.toFixed(3)}</>}
          </p>
        </li>
      ))}
    </ul>
  );
}

function UnusualTab({ mode, tax }: { mode: Mode; tax: Tax }) {
  const [verdict, setVerdict] = useState<"rarer" | "more_common">("rarer");
  const counts = useAsync(() => mechApi.pairCounts(mode), [mode]);
  const run = useAsync(() => mechApi.run(), []);
  const q = useAsync(() => mechApi.pairs(mode, verdict), [mode, verdict]);
  const c = counts.data ?? {};
  return (
    <div className="space-y-3">
      <Note tone="warn">
        Rare is not the same as promising: a pair can be rare because players don't want it, because it is hard to make, or because
        our data misses it. <Help>
          For each pair of traits we count games with both and compare with the number expected if the traits were unrelated inside each
          (genre × store) group. An exact Poisson test gives a p-value; p-values are adjusted for testing many pairs at once
          (Benjamini–Hochberg, false discovery rate {pct(run.data?.params.rare_fdr ?? 0.1)}). Pairs with fewer than
          {" "}{run.data?.params.rare_min_expected ?? 5} expected games are not judged.
        </Help>
      </Note>
      <p className="text-sm text-muted">
        Pairs judged: {num((c.rarer ?? 0) + (c.more_common ?? 0) + (c.as_expected ?? 0))} · rarer {num(c.rarer ?? 0)} · more common {num(c.more_common ?? 0)} ·
        about as expected {num(c.as_expected ?? 0)} · not enough evidence to judge {num(c.too_little_evidence ?? 0)}
      </p>
      <Chips label="Show" value={verdict} onChange={setVerdict} options={[{ value: "rarer", label: "Rarer than expected" }, { value: "more_common", label: "More common than expected" }]} />
      <Load q={q} empty={(r) => r.length ? null : <Empty title="No pair passes the test yet.">With more games and more known traits, the test gets more sensitive.</Empty>}>
        {(pairs) => <Card pad={false}><PairList pairs={pairs} tax={tax} onPick={(p) => { location.hash = `#/mechanics?tab=combos&mode=${mode}&traits=${p.a},${p.b}`; }} /></Card>}
      </Load>
    </div>
  );
}
