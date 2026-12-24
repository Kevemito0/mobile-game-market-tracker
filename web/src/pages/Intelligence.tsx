import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, type CatalogGame } from "../lib/data";
import { useAsync } from "../lib/hooks";
import { intelApi, type Cluster, type Quality } from "../lib/intel";
import { date, storeName } from "../lib/format";
import { DescriptionTwins, GameDNA } from "../components/Intel";
import { Badge, Card, Chips, Empty, GameIcon, Help, Load, Note, Page, Section } from "../components/ui";

type Tab = "similar" | "groups" | "review" | "quality" | "about";
const TABS: { value: Tab; label: string; help: string }[] = [
  { value: "similar", label: "Similar games", help: "Pick a game and see games whose store descriptions mean similar things, in any language." },
  { value: "groups", label: "Game groups", help: "Groups of games that describe themselves alike. A group can hint at a subgenre; its name is only a suggestion." },
  { value: "review", label: "Check AI suggestions", help: "Confirm or correct what the AI read from store descriptions. Your answers are kept and teach the AI." },
  { value: "quality", label: "Accuracy", help: "How often the AI agrees with the stores and with people who checked games." },
  { value: "about", label: "How it works", help: "Where the data comes from, what is covered, and what it costs." },
];

export default function Intelligence() {
  const [sp, setSp] = useSearchParams();
  const tab = (TABS.find((t) => t.value === sp.get("tab"))?.value ?? "similar") as Tab;
  const setTab = (t: Tab) => setSp((p) => { p.set("tab", t); return p; }, { replace: true });
  const cov = useAsync(() => intelApi.coverage(), []);
  const current = TABS.find((t) => t.value === tab)!;
  return (
    <Page title="Similar Games" subtitle="What games are about, read from their store descriptions — with the source of every answer.">
      <Load q={cov} rows={1}>
        {(c) => !c ? <Empty title="Game intelligence is not set up yet." /> : c.embedded === 0 ? (
          <Note>The first analysis has not finished yet. It runs automatically after the daily collection.</Note>
        ) : (
          <p className="text-sm text-muted">{c.embedded} of {c.games} games have enough store text to analyse · last analysis {c.last_run ? date(c.last_run) : "—"} · {c.fully_reviewed} games fully checked by people</p>
        )}
      </Load>
      <Chips label="Section" value={tab} onChange={setTab} options={TABS.map((t) => ({ value: t.value, label: t.label }))} />
      <p className="text-[15px] text-muted">{current.help}</p>
      {tab === "similar" && <SimilarTab />}
      {tab === "groups" && <GroupsTab />}
      {tab === "review" && <ReviewTab />}
      {tab === "quality" && <QualityTab />}
      {tab === "about" && <AboutTab />}
    </Page>
  );
}

// ---------------------------------------------------------------------------------------------
function GamePicker({ onPick }: { onPick: (g: CatalogGame) => void }) {
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  const q = useAsync(async () => {
    if (query.trim().length < 2) return [] as CatalogGame[];
    const ids = await api.searchNames(query.trim());
    return api.catalogFor(ids.slice(0, 40));
  }, [query]);
  return (
    <div className="space-y-2">
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); setQuery(text); }}>
        <input className="field min-w-0 flex-1" value={text} onChange={(e) => setText(e.target.value)} placeholder="Game name, e.g. Royal Match" aria-label="Game name" />
        <button className="btn-primary">Search</button>
      </form>
      {q.loading && <p className="text-sm text-muted">Searching…</p>}
      {q.data && query && (q.data.length ? (
        <Card pad={false}>
          <ul className="divide-y divide-line">
            {q.data.map((g) => (
              <li key={g.app_id}>
                <button onClick={() => onPick(g)} className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-sunken">
                  <GameIcon src={g.icon} name={g.canonical_name ?? String(g.app_id)} size={36} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{g.canonical_name ?? g.en_name ?? `App ${g.app_id}`}</span>
                    <span className="block truncate text-xs text-muted">{storeName(g.store_id)}{g.normalized_genre ? ` · ${g.normalized_genre}` : ""}{g.has_description ? "" : " · no store description"}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </Card>
      ) : <p className="text-sm text-muted">No game found with that name.</p>)}
    </div>
  );
}

function SimilarTab() {
  const [g, setG] = useState<CatalogGame | null>(null);
  const has = useAsync(async () => (g ? intelApi.hasEmbedding(g.app_id) : null), [g?.app_id]);
  return (
    <div className="space-y-4">
      <GamePicker onPick={setG} />
      {g && (
        <>
          <Card>
            <div className="flex items-center gap-3">
              <GameIcon src={g.icon} name={g.canonical_name ?? ""} />
              <div className="min-w-0">
                <Link to={`/game/${g.app_id}`} className="block truncate font-semibold text-accent">{g.canonical_name ?? `App ${g.app_id}`}</Link>
                <p className="text-xs text-muted">{storeName(g.store_id)}</p>
              </div>
            </div>
          </Card>
          {has.data === false && <Note>We don't have enough store text for this game yet, so we can't compare it. Games without a store description are left out instead of being guessed.</Note>}
          {has.data && <DescriptionTwins appId={g.app_id} limit={15} title="Closest games" />}
          {has.data && <GameDNA appId={g.app_id} />}
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
function GroupsTab() {
  const q = useAsync(() => intelApi.clusters(), []);
  const [openId, setOpenId] = useState<number | null>(null);
  return (
    <Load q={q}>
      {(d) => !d.run ? <Empty title="No groups yet">Groups are formed once enough games have been analysed.</Empty> : (
        <div className="space-y-3">
          <Note>{d.clusters.length} groups from {d.run.n_games} games ({d.run.n_clustered} in a group, {d.run.n_noise} unlike any group). Formed {date(d.run.created_at)} with HDBSCAN on description embeddings. Group names are suggestions made from frequent words and store genres — not official subgenres.</Note>
          {d.clusters.map((c) => <ClusterCard key={c.cluster_id} c={c} open={openId === c.cluster_id} onToggle={() => setOpenId(openId === c.cluster_id ? null : c.cluster_id)} all={d.clusters} />)}
        </div>
      )}
    </Load>
  );
}

function ClusterCard({ c, open, onToggle, all }: { c: Cluster; open: boolean; onToggle: () => void; all: Cluster[] }) {
  const reps = useAsync(async () => {
    const ids = c.representative_app_ids;
    const [cat, meta] = await Promise.all([api.catalogFor(ids), api.meta(ids)]);
    return ids.map((id) => ({ id, c: cat.find((x) => x.app_id === id), m: meta.get(id) }));
  }, [c.run_id, c.cluster_id]);
  const members = useAsync(async () => {
    if (!open) return null;
    const m = await intelApi.clusterMembers(c.run_id, c.cluster_id);
    const cat = await api.catalogFor(m.map((x) => x.app_id));
    return m.map((x) => ({ ...x, c: cat.find((y) => y.app_id === x.app_id) }));
  }, [open, c.run_id, c.cluster_id]);
  const name = (id: number) => all.find((x) => x.cluster_id === id)?.suggested_name ?? `Group ${id + 1}`;
  return (
    <Card>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-semibold">{c.suggested_name} <span className="text-xs font-normal text-muted">(suggested name)</span></h3>
        <Badge>{c.size} games</Badge>
      </div>
      {c.keywords.length > 0 && <p className="mt-1 text-sm text-muted">Frequent words: {c.keywords.join(", ")}</p>}
      <div className="mt-3 flex -space-x-2 overflow-hidden">
        {(reps.data ?? []).map((r) => (
          <Link key={r.id} to={`/game/${r.id}`} title={r.c?.canonical_name ?? ""} className="rounded-xl ring-2 ring-panel">
            <GameIcon src={r.m?.icon ?? r.c?.icon} name={r.c?.canonical_name ?? String(r.id)} size={40} />
          </Link>
        ))}
      </div>
      <p className="mt-1 truncate text-xs text-muted">Typical: {(reps.data ?? []).slice(0, 4).map((r) => r.c?.canonical_name ?? `App ${r.id}`).join(", ")}</p>
      <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
        <div><dt className="text-xs font-semibold uppercase tracking-wide text-muted">Store genres</dt>
          <dd>{c.genre_distribution.map((g) => `${g.genre} ${Math.round(g.share * 100)}%`).join(" · ")}</dd></div>
        <div><dt className="text-xs font-semibold uppercase tracking-wide text-muted">Stores</dt>
          <dd>{c.store_distribution.map((s) => `${storeName(s.store_id)} ${s.games}`).join(" · ")}</dd></div>
        <div><dt className="text-xs font-semibold uppercase tracking-wide text-muted">Common mechanics</dt>
          <dd>{c.common_mechanics.length ? c.common_mechanics.slice(0, 5).map((m) => `${m.label} ${Math.round(m.share * 100)}%`).join(" · ") : <span className="text-muted">none shared by most games</span>}
            <Help>Share of games in the group with this mechanic from the store, a person, or an AI suggestion that has not been checked yet.</Help></dd></div>
        <div><dt className="text-xs font-semibold uppercase tracking-wide text-muted">Closest groups</dt>
          <dd>{c.similar_clusters.map((s) => name(s.cluster_id)).join(" · ") || "—"}</dd></div>
      </dl>
      <button className="btn mt-3" onClick={onToggle} aria-expanded={open}>{open ? "Hide games" : "Show games"}</button>
      {open && members.data && (
        <ul className="mt-2 divide-y divide-line">
          {members.data.map((m) => (
            <li key={m.app_id} className="flex items-center justify-between gap-2 py-1.5 text-sm">
              <Link to={`/game/${m.app_id}`} className="min-w-0 truncate text-accent">{m.c?.canonical_name ?? `App ${m.app_id}`}</Link>
              <span className="shrink-0 text-xs text-muted">{m.c ? storeName(m.c.store_id) : ""}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------------------------------
function ReviewTab() {
  const q = useAsync(async () => {
    const [can, first] = await Promise.all([intelApi.canReview(), intelApi.verifyQueue(30)]);
    const rows = first.length ? first.map((r) => ({ app_id: r.app_id, why: r.reasons.join(" · "), n: r.candidates.length + r.unconfirmed.length }))
      : (await intelApi.queue(30)).map((r) => ({ app_id: r.app_id, why: r.best_rank ? `Best rank at our last reading #${r.best_rank}` : "", n: r.suggestions }));
    const cat = await api.catalogFor(rows.map((r) => r.app_id));
    return { can, rows, cat: new Map(cat.map((c) => [c.app_id, c])) };
  }, []);
  const [sel, setSel] = useState<number | null>(null);
  return (
    <Load q={q}>
      {(d) => (
        <div className="space-y-3">
          {!d.can && <Note>You can look, but only people with reviewer access can confirm or correct suggestions. The owner can grant it.</Note>}
          <Note>Games are ordered by how much a check helps: visible on many charts, used in market findings, and still uncertain. Open a game, check its store page if unsure, then mark each AI suggestion ✓ or ✕ and add what is missing. When the mechanics list is complete, press “I checked every mechanic”. One in four fully checked games is kept aside to measure accuracy; the rest teach the AI.</Note>
          {sel != null && <GameDNA appId={sel} reviewMode onReviewed={() => q.reload()} />}
          {d.rows.length ? (
            <Card pad={false}>
              <ul className="divide-y divide-line">
                {d.rows.map((r) => {
                  const c = d.cat.get(r.app_id);
                  return (
                    <li key={r.app_id}>
                      <button onClick={() => { setSel(r.app_id); window.scrollTo({ top: 0, behavior: "smooth" }); }}
                        className={`flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-sunken ${sel === r.app_id ? "bg-sunken" : ""}`}>
                        <GameIcon src={c?.icon} name={c?.canonical_name ?? String(r.app_id)} size={36} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-semibold">{c?.canonical_name ?? `App ${r.app_id}`}</span>
                          <span className="block text-xs text-muted">{c ? `${storeName(c.store_id)} · ` : ""}{r.why}</span>
                        </span>
                        <Badge tone="warn">{r.n ? `${r.n} to check` : "Add traits"}</Badge>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </Card>
          ) : <Empty icon="✅" title="Nothing to check">Every AI suggestion has been reviewed.</Empty>}
        </div>
      )}
    </Load>
  );
}

// ---------------------------------------------------------------------------------------------
const METHOD_NAME: Record<string, string> = { keyword: "Keywords", zero_shot: "AI reading (zero-shot)", trained_classifier: "AI trained on checked games", store_label_classifier: "AI trained on store labels" };
const pct = (x: number | null) => (x == null ? "—" : `${Math.round(x * 100)}%`);

function QualityList({ rows, minSupport, lowerBound }: { rows: Quality[]; minSupport: number; lowerBound?: boolean }) {
  const ok = rows.filter((r) => r.support >= minSupport).sort((a, b) => b.support - a.support);
  const few = rows.length - ok.length;
  return (
    <>
      {ok.length ? (
        <Card pad={false}>
          <ul className="divide-y divide-line">
            {ok.map((r) => (
              <li key={`${r.attr_key}:${r.method}`} className="px-4 py-2.5">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span className="font-semibold">{r.label}</span>
                  <span className="text-xs text-muted">{METHOD_NAME[r.method] ?? r.method} · {r.support} reference games</span>
                </div>
                <p className="text-sm tabular-nums">
                  Right when it says yes: <b>{pct(r.precision)}</b>{lowerBound ? " (at least)" : ""} · Finds: <b>{pct(r.recall)}</b> · F1 <b>{r.f1 == null ? "—" : r.f1.toFixed(2)}</b>
                </p>
              </li>
            ))}
          </ul>
        </Card>
      ) : <p className="text-sm text-muted">Not enough reference games yet.</p>}
      {few > 0 && <p className="text-xs text-muted">{few} more traits have fewer than {minSupport} reference games, so no score is shown for them.</p>}
    </>
  );
}

function QualityTab() {
  const q = useAsync(async () => {
    const [official, manual, cv, cov] = await Promise.all([intelApi.officialQuality(), intelApi.manualQuality(), intelApi.classifierEval(), intelApi.coverage()]);
    return { official, manual, cv, cov };
  }, []);
  const MIN = 5;
  return (
    <Load q={q}>
      {(d) => (
        <div className="space-y-5">
          <Note>“Right when it says yes” is precision; “Finds” is recall: of the games that really have the trait, how many the AI found. F1 combines both (1 is perfect). Scores are only shown with at least {MIN} reference games.</Note>
          <Section title="Against the store's genre" hint={<>Every game has one main store genre, so this check is exact. <Help>The AI never sees the store genre: it reads only the name and description, then picks the genre that fits best.</Help></>}>
            <QualityList rows={d.official.filter((r) => r.eval_set === "official_genre")} minSupport={MIN} />
          </Section>
          <Section title="Against store tags" hint={<>Google Play and TapTap tags such as “Match 3” or “Offline”. <Help>Stores show only some tags, so a correct suggestion can be missing from the tags. That is why “right when it says yes” is a lower bound here.</Help></>}>
            <QualityList rows={d.official.filter((r) => r.eval_set === "official_tags")} minSupport={MIN} lowerBound />
          </Section>
          <Section title="Against games checked by people" hint="The validation set: fully checked games kept aside, never used for training.">
            {d.cov && d.cov.validation_games > 0 ? <QualityList rows={d.manual} minSupport={MIN} />
              : <Empty icon="🧪" title="No validation games yet">Fully check some games in “Check AI suggestions”. About one in four is kept aside here; with {MIN} or more examples of a mechanic, its scores appear.</Empty>}
          </Section>
          <Section title="AI trained on store labels" hint={<>Learns from the stores' own genres and tags, then suggests them for games where the store says nothing. <Help>Scores come from 5-fold cross-validation: each game is predicted by a model that never saw it. For tags, a game without the tag counts as “no”, so “right when it says yes” is a lower bound.</Help></>}>
            <p className="text-sm font-semibold">Genre</p>
            <QualityList rows={d.cv.filter((r) => r.eval_set === "store_genre_cv")} minSupport={MIN} />
            <p className="pt-2 text-sm font-semibold">Store tags</p>
            <QualityList rows={d.cv.filter((r) => r.eval_set === "store_tags_cv")} minSupport={MIN} lowerBound />
          </Section>
          {d.cv.some((r) => r.eval_set === "manual_cv") && (
            <Section title="AI trained on checked games" hint="Cross-validated on the checked games it learned from.">
              <QualityList rows={d.cv.filter((r) => r.eval_set === "manual_cv")} minSupport={MIN} />
            </Section>
          )}
        </div>
      )}
    </Load>
  );
}

// ---------------------------------------------------------------------------------------------
function AboutTab() {
  const q = useAsync(async () => {
    const [cov, runs] = await Promise.all([intelApi.coverage(), intelApi.runs()]);
    return { cov, runs };
  }, []);
  return (
    <Load q={q}>
      {(d) => (
        <div className="space-y-4">
          {d.cov && (
            <Card title="Coverage">
              <ul className="space-y-1 text-sm">
                <li>{d.cov.games} games tracked; {d.cov.embedded} have a store description we could analyse.</li>
                <li>{d.cov.with_official} have traits from the store (genre, tags, price).</li>
                <li>{d.cov.with_machine} have AI suggestions; {d.cov.with_manual} have traits checked by a person ({d.cov.decisions} decisions, {d.cov.fully_reviewed} games fully checked).</li>
                <li>Games without a description get no AI suggestions: their traits stay unknown.</li>
              </ul>
            </Card>
          )}
          <Card title="Where each answer comes from">
            <ul className="space-y-2 text-sm">
              <li><Badge tone="info">From the store</Badge> genre, tags and price exactly as the store lists them.</li>
              <li><Badge tone="ok">Checked</Badge> a person confirmed or added it. The AI never overwrites this.</li>
              <li><Badge tone="warn">AI suggestion</Badge> one of three methods: a listed phrase appears in the store text; the description reads like the trait (similarity from an open-source multilingual model, not a probability); or a small model trained on checked games (shown with a calibrated probability, only when enough checked examples exist).</li>
              <li><span className="font-semibold">Unknown</span>: no evidence, nothing shown. Nothing is guessed from a game's name or language.</li>
            </ul>
          </Card>
          <Card title="Model and cost">
            <ul className="space-y-1 text-sm">
              <li>Model: paraphrase-multilingual-MiniLM-L12-v2 (open source, 50+ languages, 384 numbers per text). Runs on a free GitHub Actions computer, never in the database or your browser.</li>
              <li>Only games whose text changed are processed again. The database stores about 2 KB per game.</li>
              <li>No paid service, API or translation is used.</li>
            </ul>
          </Card>
          {d.runs.length > 0 && (
            <Section title="Recent analyses">
              <Card pad={false}>
                <ul className="divide-y divide-line">
                  {d.runs.map((r) => {
                    const s = r.stats as { processed?: number; duration_s?: number; suggestions?: Record<string, number> };
                    return (
                      <li key={r.run_id} className="px-4 py-2.5 text-sm">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span>{date(r.started_at)}</span>
                          <Badge tone={r.status === "success" ? "ok" : r.status === "failed" ? "bad" : "neutral"}>{r.status}</Badge>
                        </div>
                        <p className="text-xs text-muted">{s.processed ?? 0} games processed{s.duration_s ? ` in ${Math.round(s.duration_s)} s` : ""}</p>
                        <p className="break-all text-xs text-muted">{r.model_version}</p>
                      </li>
                    );
                  })}
                </ul>
              </Card>
            </Section>
          )}
        </div>
      )}
    </Load>
  );
}
