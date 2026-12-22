import { Fragment } from "react";
import { Link } from "react-router-dom";
import { api, type AnyDescription, type Verification } from "../lib/data";
import { useAsync } from "../lib/hooks";
import { countryName, date, DASH, flag, genreName, storeName } from "../lib/format";
import { extractSummary, LANG_NAMES, matchLoops } from "../lib/profile";
import { Badge, Card, GameIcon, Help, Section } from "./ui";
import { displayName } from "./GameRow";

/** Summary, core loop and tags: what kind of game this is, each line saying what it is based on. */
export function GameProfile({ appId, englishText, englishBasis }: { appId: number; englishText: string | null; englishBasis: string | null }) {
  const q = useAsync(async () => {
    const [tags, mechanics, templates, any, cat] = await Promise.all([
      api.tags([appId]), api.mechanics(appId).catch(() => []), api.loopTemplates(), api.descriptionAny(appId), api.catalogFor([appId])]);
    // a verified Google Play twin adds its tags (Play has the richest tags)
    const twin = cat[0]?.play_twin ?? cat[0]?.ios_twin;
    const twinTags = twin ? await api.tags([twin]) : [];
    return { tags: [...tags, ...twinTags], mechanics: mechanics.map((m) => m.mechanic), templates, any, cat: cat[0] ?? null };
  }, [appId]);
  if (!q.data) return null;
  const { tags, mechanics, templates, any, cat } = q.data;
  const summary = extractSummary(englishText);
  const loops = matchLoops(tags, mechanics, templates);
  const genreKeys = new Set([cat?.normalized_genre, cat?.original_genre].filter(Boolean).map((x) => x!.toLowerCase()));
  const uniqTags = [...new Map(tags.filter((t) => !genreKeys.has(t.tag_key)).map((t) => [t.tag_key, t])).values()];
  const otherLang = !englishText && any && any.lang !== "en" && any.lang !== "zh" ? any : null;
  if (!summary && !loops.length && !uniqTags.length && !otherLang && !cat?.normalized_genre) return null;

  return (
    <Section title="What kind of game it is" hint={<>From the store's own text, categories and tags. <Help>The summary is the first lines of the official store description, copied word for word. The loop is a general pattern for games with that tag or mechanic, not a check of this game. Nothing here is written by us about the game.</Help></>}>
      <Card>
        <div className="space-y-4">
          {summary && (
            <div>
              <h3 className="text-sm font-semibold text-muted">Summary</h3>
              <p className="mt-1 text-[15px] leading-relaxed">“{summary}”</p>
              <p className="mt-1 text-xs text-muted">{englishBasis === "machine" ? "First lines of the machine-translated store description." : "First lines of the official store description."}</p>
            </div>
          )}
          {otherLang && <OtherLanguage d={otherLang} />}
          {(cat?.normalized_genre || uniqTags.length > 0) && (
            <div>
              <h3 className="text-sm font-semibold text-muted">Genre and tags</h3>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {cat?.normalized_genre && <Link to={`/genres/${encodeURIComponent(cat.normalized_genre)}`} className="rounded-full bg-accent/12 px-2.5 py-1 text-sm font-semibold text-accent">{genreName(cat.normalized_genre)}</Link>}
                {uniqTags.slice(0, 14).map((t) => (
                  <span key={t.tag_key} className="rounded-full border border-line px-2.5 py-1 text-sm" title={t.source.includes("machine") ? "Store tag, machine-translated" : "Store tag"}>{t.tag}{t.source.includes("machine") ? " ·MT" : ""}</span>
                ))}
              </div>
              <p className="mt-1 text-xs text-muted">Genre: the store's main category{cat?.original_genre && cat.original_genre !== cat.normalized_genre ? ` (“${cat.original_genre}”)` : ""}. Tags: as the stores show them.</p>
            </div>
          )}
          {loops.map((l) => (
            <div key={l.template.label}>
              <h3 className="text-sm font-semibold text-muted">Typical loop of a {l.template.label} game</h3>
              <ol className="mt-1.5 space-y-1">
                {l.template.steps.map((s, i) => (
                  <li key={i} className="flex gap-2 text-[15px]"><span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-sunken text-xs font-bold">{i + 1}</span>{s}</li>
                ))}
              </ol>
              <p className="mt-1 text-xs text-muted">
                {l.basis === "verified_mechanic" ? <>Based on the verified mechanic “{l.evidence}”.</> : <>Based on the store tag “{l.evidence}”. A general pattern for this kind of game; not checked for this game.</>}
              </p>
            </div>
          ))}
          {!loops.length && (uniqTags.length > 0 || cat?.normalized_genre) && (
            <p className="text-xs text-muted">Core loop: none shown — no store tag or verified mechanic matches a loop we describe.</p>
          )}
        </div>
      </Card>
    </Section>
  );
}

function OtherLanguage({ d }: { d: AnyDescription }) {
  return (
    <details>
      <summary className="cursor-pointer text-sm font-semibold text-muted">Store description in {LANG_NAMES[d.lang] ?? d.lang}{d.country ? ` (${countryName(d.country)} store)` : ""} — not translated</summary>
      <p lang={d.lang === "und" ? undefined : d.lang} className="mt-2 whitespace-pre-line rounded-xl bg-sunken p-3 text-sm">{d.body.length > 900 ? `${d.body.slice(0, 900)}…` : d.body}</p>
    </details>
  );
}

/** Every storefront's own title, when they differ from the name shown. */
export function LocalizedTitles({ appId, shown }: { appId: number; shown: string }) {
  const q = useAsync(() => api.localizedNames(appId), [appId]);
  const rows = (q.data ?? []).filter((r) => r.name !== shown);
  if (!rows.length) return null;
  const byName = new Map<string, string[]>();
  for (const r of rows) byName.set(r.name, [...(byName.get(r.name) ?? []), r.country]);
  return (
    <p className="text-sm text-muted">
      <span className="font-semibold">Titles in other stores: </span>
      {[...byName.entries()].map(([name, cs], i) => (
        <span key={name}>{i > 0 && " · "}<span className="text-fg">{name}</span> <span aria-label={cs.map(countryName).join(", ")}>{cs.map((c) => flag(c)).join("")}</span></span>
      ))}
    </p>
  );
}

const VERIFY: Record<string, { label: string; tone: "ok" | "warn" | "info" | "neutral"; text: string }> = {
  store_and_external_agree: { label: "Confirmed by two sources", tone: "ok", text: "The store's date and a release report agree (within two weeks)." },
  store_and_new_list: { label: "Store date and new-release list agree", tone: "ok", text: "The game appeared in the store's own New Releases list within 30 days of the store date." },
  store_listing_only: { label: "Store date only", tone: "neutral", text: "Only the store listing gives this date; no second source to check it against." },
  differs_from_external: { label: "Sources differ", tone: "warn", text: "A release report gives a date more than two weeks away from the store's date (often a regional or soft launch)." },
  scheduled: { label: "Scheduled", tone: "info", text: "The store lists a future release date." },
};

/** How well the release date is supported, with every date we have and what it is. */
export function ReleaseCheck({ v }: { v: Verification | null }) {
  if (!v) return null;
  const st = VERIFY[v.verification] ?? VERIFY.store_listing_only;
  return (
    <Section title="Release date check" hint="Every date we have for this game, and whether they agree.">
      <Card>
        <p className="flex flex-wrap items-center gap-2"><Badge tone={st.tone}>{st.label}</Badge><span className="text-sm text-muted">{st.text}</span></p>
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
          <dt className="text-muted">{storeName(v.store_id)} release date</dt><dd className="font-semibold">{date(v.store_date)}</dd>
          {v.other_store && <><dt className="text-muted">{storeName(v.other_store)} release date</dt><dd>{date(v.other_store_date)} <span className="text-xs text-muted">(other platform; launches can differ)</span></dd></>}
          {v.first_in_new_list && <><dt className="text-muted">First in a New Releases list</dt><dd>{date(v.first_in_new_list)}</dd></>}
          {(v.external_dates ?? []).map((d, i) => <Fragment key={i}><dt className="text-muted">Release report</dt><dd>{date(d)} <span className="text-xs text-muted">({(v.external_bases ?? [])[i]?.replace(/_/g, " ")})</span></dd></Fragment>)}
          <dt className="text-muted">First seen in our data</dt><dd>{date(v.first_observed)} <span className="text-xs text-muted">(when we started tracking it — not a release date)</span></dd>
        </dl>
      </Card>
    </Section>
  );
}

/** Games that share at least two store tags, with the shared tags as the reason. */
export function SimilarGames({ appId }: { appId: number }) {
  const q = useAsync(async () => {
    const sim = await api.similar(appId, 10);
    const [meta, cat] = await Promise.all([api.meta(sim.map((s) => s.app_id)), api.catalogFor(sim.map((s) => s.app_id))]);
    return { sim, meta, cat: new Map(cat.map((c) => [c.app_id, c])) };
  }, [appId]);
  if (!q.data) return null;
  const { sim, meta, cat } = q.data;
  return (
    <Section title="Similar games" hint={<>Games that share store tags with this one. <Help>Similarity = shared tags ÷ all tags of both games (Jaccard). A game needs at least two shared tags to appear. Tags come from the stores; we add none. Popularity is not part of it.</Help></>}>
      <Card pad={false}>
        {sim.length ? (
          <ul className="divide-y divide-line">
            {sim.map((s) => {
              const m = meta.get(s.app_id);
              const c = cat.get(s.app_id);
              const dn = displayName(c?.canonical_name ?? `App ${s.app_id}`, m?.en);
              return (
                <li key={s.app_id}>
                  <Link to={`/game/${s.app_id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-sunken">
                    <GameIcon src={m?.icon ?? c?.icon} name={dn.main} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold">{dn.main}</span>
                      <span className="block text-xs text-muted">Shares: {s.shared_tags.slice(0, 4).join(", ")}{s.shared_tags.length > 4 ? ` +${s.shared_tags.length - 4}` : ""}{s.same_genre ? " · same genre" : ""}</span>
                    </span>
                    <span className="shrink-0 text-right text-xs text-muted">{c ? storeName(c.store_id) : DASH}<span className="block font-semibold tabular-nums text-fg">{Math.round(s.score * 100)}% match</span></span>
                  </Link>
                </li>
              );
            })}
          </ul>
        ) : <p className="p-4 text-sm text-muted">No similar games yet: this game has fewer than two store tags in common with any other game we track.</p>}
      </Card>
    </Section>
  );
}
