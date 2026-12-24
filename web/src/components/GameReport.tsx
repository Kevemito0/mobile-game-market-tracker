import { lazy, Suspense, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useAtlas } from "../lib/atlas";
import { must, type Profile, type Verification } from "../lib/data";
import { countryName, date, dateTime, genreName, storeName } from "../lib/format";
import { companyApi } from "../lib/health";
import { intelApi } from "../lib/intel";
import { useQuery } from "../lib/query";
import { db } from "../lib/supabase";
import { useTaxonomy } from "../lib/taxonomy";
import { Badge, Card, Help, Section } from "./ui";
import { CompareButton, SaveButton } from "./Save";
import { SourceButton } from "./SourceInspector";

// brings the whole Lab with it, so it loads on its own
const GameSay = lazy(() => import("./taste/parts").then((m) => ({ default: m.GameSay })));
const CONFIDENCE: Record<string, { label: string; tone: "ver" | "warn" | "none" | "info" }> = {
  store_and_external_agree: { label: "two sources agree", tone: "ver" }, store_and_new_list: { label: "store and its new list agree", tone: "ver" },
  store_listing_only: { label: "store only", tone: "none" }, differs_from_external: { label: "sources differ", tone: "warn" }, scheduled: { label: "planned", tone: "info" },
};

export function useCompany(appId: number) { return useQuery(`company-of:${appId}`, () => companyApi.of(appId), { ttlMs: 30 * 60_000 }); }

/** What a visitor most often does next. */
export function GameActions({ appId, name }: { appId: number; name: string }) {
  const c = useCompany(appId), atlas = useAtlas(), tax = useTaxonomy(), g = atlas.data?.byId.get(appId);
  const trait = g && [...g.sure, ...g.all].find((t) => ["mechanic", "subgenre", "core_loop"].includes(tax.dim(t) ?? ""));
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label="Actions">
      <CompareButton id={appId} /><SaveButton kind="game" id={String(appId)} title={name} label="Save with a note" />
      {trait && <Link className="btn" to={`/network?min=3&kinds=mechanic,core_loop,subgenre,setting&node=${trait}`}>Related mechanics</Link>}
      {g?.xy && <Link className="btn" to={`/universe?game=${g.id}`}>On the map</Link>}
      {c.data && <Link className="btn" to={`/developers?id=${c.data.company_id}`}>View developer</Link>}
      <button type="button" className="btn" onClick={() => { const go = () => document.getElementById("sources")?.scrollIntoView(); go(); setTimeout(go, 700); /* parts above load when they come near */ }}>Inspect sources</button>
      <div className="basis-full"><p className="mb-1.5 text-xs text-muted">Your view, for your own suggestions only. It never changes a market number.</p><Suspense fallback={null}><GameSay id={appId} source="game" /></Suspense></div>
    </div>
  );
}

const F = ({ k, children }: { k: ReactNode; children: ReactNode }) => <div className="min-w-0"><dt className="text-xs text-muted">{k}</dt><dd className="mt-0.5 text-sm font-medium">{children}</dd></div>;
const no = (t = "not known") => <span className="font-normal text-muted">{t}</span>;

/** The game in ten facts, each with how sure it is. */
export function GameFacts({ appId, store, developer, genre, release, v, updated, first, positions }: { appId: number; store: string; developer?: string; genre?: string | null; release: string | null; v: Verification | null; updated: string | null; first: string; positions: ReactNode }) {
  const c = useCompany(appId), atlas = useAtlas(), tax = useTaxonomy(), g = atlas.data?.byId.get(appId);
  const at = useQuery(`attributes:${appId}`, () => intelApi.attributes(appId), { ttlMs: 10 * 60_000 }), rows = at.stale ? [] : at.data ?? [];
  // stated or checked first, then AI answers that passed the accuracy bar; weaker guesses are only counted
  const of = (dim: string, max = 3) => {
    const here = rows.filter((r) => r.dimension === dim), firm = [...new Set([...here.filter((r) => r.verification_status !== "unreviewed").map((r) => r.attr_key), ...[...(g?.sure ?? [])].filter((x) => tax.dim(x) === dim)])], ai = [...(g?.all ?? [])].filter((x) => tax.dim(x) === dim && !firm.includes(x)), t = [...firm, ...ai], weak = new Set(here.map((r) => r.attr_key)).size;
    return t.length ? <span className="flex flex-wrap gap-1">{t.slice(0, max).map((x) => <Badge key={x} tone={firm.includes(x) ? "ver" : "ai"}>{tax.label(x)}{firm.includes(x) ? "" : " · AI"}</Badge>)}</span> : weak ? no(`not certain, ${weak} AI guess${weak === 1 ? "" : "es"} below`) : no();
  };
  const conf = v ? CONFIDENCE[v.verification] : null, company = c.data;
  return (
    <Card title="At a glance">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
        <F k={<>Developer <Help>The company name on the store page. Stores show one name, which can be the maker or the publisher. They do not say which, so we do not guess.</Help></>}>{company ? <Link className="link" to={`/developers?id=${company.company_id}`}>{developer ?? company.name}</Link> : developer ?? no()}</F>
        <F k="Genre">{genre ? genreName(genre) : no()}</F><F k="Subgenre">{of("subgenre")}</F>
        <F k="Released">{release ? <>{date(release)} {conf && <Badge tone={conf.tone}>{conf.label}</Badge>}</> : no()}</F>
        <F k="Last update">{updated ?? no(store === "google_play" ? "not known" : "not collected for this store")}</F>
        <F k="First seen by us">{date(first)}</F>
        <F k="Theme">{of("setting")}</F><F k="Earns money by">{of("monetization")}</F><F k="Progress and motivation">{of("motivation")}</F>
      </dl>
      <div className="mt-4 border-t border-line pt-3">{positions}</div>
      <p className="mt-3 flex flex-wrap gap-1.5 text-xs text-muted"><Badge tone="ver">from the store or checked</Badge><Badge tone="ai">suggested by AI</Badge> “not known” means exactly that, not “no”.</p>
    </Card>
  );
}

/** The core loop as a circle of steps, only when a loop is known for this game. */
export function CoreLoop({ appId }: { appId: number }) {
  const atlas = useAtlas(), tax = useTaxonomy(), g = atlas.data?.byId.get(appId), loop = [...(g?.all ?? [])].find((t) => tax.dim(t) === "core_loop");
  if (!g || !loop) return null;
  const steps = tax.label(loop).split(",").map((s) => s.trim()).filter(Boolean), text = tax.get(loop)?.description;
  return (
    <Section title="Core loop" hint="What a player does again and again.">
      <Card>
        <ol className="flex flex-col items-stretch gap-1 sm:flex-row sm:items-center">{steps.map((s, i) => <li key={s} className="flex flex-1 flex-col items-center gap-1 sm:flex-row"><span className="grid min-h-12 w-full flex-1 place-items-center rounded-xl border border-line bg-sunken px-3 text-center text-sm font-semibold first-letter:uppercase"><span className="first-letter:uppercase">{s}</span></span>{i < steps.length - 1 && <span aria-hidden="true" className="rotate-90 text-lg text-muted sm:rotate-0">→</span>}</li>)}</ol>
        <p className="mt-1 text-center text-sm text-muted">↻ and again from the start</p>
        <p className="mt-2 flex flex-wrap items-center gap-2 text-sm"><Badge tone={g.sure.has(loop) ? "ver" : "ai"}>{g.sure.has(loop) ? "From the store or checked" : "Suggested by AI"}</Badge>{text && <span className="text-muted first-letter:uppercase">{text}.</span>}</p>
        <p className="mt-1 text-xs text-muted">A general pattern for this kind of game. The text behind it is under Game DNA: tap a trait to read it. <SourceButton target={{ kind: "calc", topic: "trait", title: tax.label(loop), at: atlas.data?.at }} /></p>
      </Card>
    </Section>
  );
}

/** Ideas of the Opportunity Radar whose every trait this game has. */
export function RelatedIdeas({ appId }: { appId: number }) {
  const atlas = useAtlas(), g = atlas.data?.byId.get(appId), traits = [...(g?.all ?? [])].sort();
  const q = useQuery(`ideas-of:${traits.join()}`, async () => must(await db().from("opportunities_latest").select("opp_key,name,n_games,contribution,coverage,status").eq("scope", "all").eq("is_primary", true).containedBy("items", traits).not("contribution", "is", null).order("contribution", { ascending: false }).limit(5)) as { opp_key: string; name: string; n_games: number; contribution: number; coverage: number }[], { enabled: traits.length > 0, ttlMs: 30 * 60_000 });
  if (!q.data?.length || q.stale) return null;
  return (
    <Section title="Related opportunities" hint="Kinds of games this one belongs to, from the Opportunity Radar.">
      <Card pad={false} footer="Points are a guide for research, not a chance of success.">
        <ul className="divide-y divide-line">{q.data.map((o) => <li key={o.opp_key}><Link to={`/radar?opp=${encodeURIComponent(o.opp_key)}`} className="flex min-h-12 items-center justify-between gap-3 px-4 py-2 text-sm hover:bg-sunken"><span className="min-w-0"><b className="block truncate">{o.name}</b><span className="text-xs text-muted">{o.n_games} games · {Math.round(o.coverage)}% of the evidence is there</span></span><span className="shrink-0 tabular-nums">{Math.round(o.contribution)} points</span></Link></li>)}</ul>
      </Card>
    </Section>
  );
}

const SOURCES: Record<string, string> = { apple_lookup: "App Store, Apple's lookup service", apple_itunes_rss_legacy: "App Store list feed", taptap_html: "TapTap website", xiaomi_html: "Xiaomi website", "9game_html": "9Game website", google_play_details: "Google Play store page" };
export function GameSources({ profiles, store, storeAppId }: { profiles: Profile[]; store: string; storeAppId: string }) {
  return (
    <section id="sources" className="scroll-mt-16"><Section title="Sources" hint="Where the facts on this page come from, and when we read them.">
      <Card>
        <p className="text-sm">{storeName(store)}, id <code className="break-all">{storeAppId}</code></p>
        {profiles.length ? <ul className="mt-2 divide-y divide-line text-sm">{profiles.map((p) => <li key={p.country + p.primary_source} className="flex flex-wrap justify-between gap-x-3 py-1.5"><span>{SOURCES[p.primary_source] ?? p.primary_source}, {countryName(p.country)}</span><span className="text-muted">read {dateTime(p.last_updated)}</span></li>)}</ul> : <p className="mt-2 text-sm text-muted">No store page read yet; we know this game from a list.</p>}
        <p className="mt-2 text-xs text-muted">Every position has its own source button with the list, the country and the exact time. <Link className="link" to="/sources">All lists we read</Link></p>
      </Card></Section></section>
  );
}
