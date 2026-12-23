import { useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { api, type FeaturedRow, type PlayApp } from "../lib/data";
import { countryName, dateTime, flag, genreName } from "../lib/format";
import { useQuery } from "../lib/query";
import { KIND_LABEL, PLAY_COUNTRIES, PlayLimitsNote, installsShort } from "../pages/GooglePlay";
import { GameRow } from "./GameRow";
import { Badge, Card, Chips, Empty, ErrorBox, Loading, Select } from "./ui";

const SORTS = {
  store: { label: "Store order", help: "The order Google Play shows in this collection. It is an editorial order, not a popularity ranking." },
  installs: { label: "Most installs", help: "By Google's published install range (for example 10M+ = at least 10 million). Ranges are worldwide, not per country, and games in the same range keep the store order." },
  rating: { label: "Highest rating", help: "By average star rating. Games without a rating go last. A high rating from few ratings is less reliable — check the number of ratings." },
  ratings: { label: "Most ratings", help: "By the number of ratings on Google Play (worldwide). A rough sign of how many people have played." },
  newest: { label: "Newest release", help: "By the release date on the Google Play listing. Games without a date go last." },
  name: { label: "Name (A–Z)", help: "Alphabetical." },
} as const;
type Sort = keyof typeof SORTS;

/** Google Play inside Rankings: Google's collections per country with store details. Never a ranking. */
export function PlayRankings() {
  const [sp, setSp] = useSearchParams();
  const country = (PLAY_COUNTRIES as readonly string[]).includes(sp.get("country") ?? "") ? sp.get("country")! : "tr";
  const sort = (sp.get("sort") ?? "store") as Sort;
  const set = (k: string, v: string) => { const p = new URLSearchParams(sp); if (v) p.set(k, v); else p.delete(k); if (k === "country") p.delete("list"); setSp(p, { replace: true }); };
  const q = useQuery(`play:featured:${country}`, async () => {
    const rows = await api.playFeatured(country);
    const ids = [...new Set(rows.map((r) => r.app_id))];
    const [meta, play] = await Promise.all([api.meta(ids), api.playApps(ids)]);
    return { rows, meta, play };
  }, { ttlMs: 5 * 60_000 });
  const cols = useMemo(() => [...new Map((q.data?.rows ?? []).map((r) => [String(r.collection_id), r])).values()], [q.data]);
  const listId = sp.get("list") && cols.some((c) => String(c.collection_id) === sp.get("list")) ? sp.get("list")! : cols[0] ? String(cols[0].collection_id) : "";
  const col = cols.find((c) => String(c.collection_id) === listId);
  const items = (q.data?.rows ?? []).filter((r) => String(r.collection_id) === listId);
  const sorted = sortItems(items, q.data?.play ?? new Map(), SORTS[sort] ? sort : "store");
  const withInstalls = items.filter((r) => q.data?.play.get(r.app_id)?.installs).length;

  return (
    <>
      <Card>
        <div className="space-y-3">
          <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1" role="group" aria-label="Country">
            {PLAY_COUNTRIES.map((c) => (
              <button key={c} onClick={() => set("country", c)} aria-pressed={c === country}
                className={`shrink-0 rounded-full border px-3 py-1 text-sm ${c === country ? "border-accent bg-accent/12 font-semibold text-accent" : "border-line text-muted"}`}>
                {flag(c)} {countryName(c)}
              </button>
            ))}
          </div>
          {cols.length > 0 && <Chips label="Collection" value={listId} onChange={(v) => set("list", v)}
            options={cols.map((c) => ({ value: String(c.collection_id), label: c.title }))} />}
          <Select label="Sort by" value={sort} onChange={(v) => set("sort", v === "store" ? "" : v)} className="sm:max-w-xs">
            {(Object.keys(SORTS) as Sort[]).map((k) => <option key={k} value={k}>{SORTS[k].label}</option>)}
          </Select>
          <p className="text-sm text-muted">{SORTS[sort]?.help}</p>
        </div>
      </Card>

      {q.error && !q.data ? <ErrorBox error={q.error} retry={q.reload} /> : !q.data ? <Loading rows={8} /> : !cols.length ? (
        <Empty icon="⏳" title={`No Google Play collections for ${countryName(country)} yet`}>They appear after the next daily collection (03:17 UTC).</Empty>
      ) : (
        <Card pad={false} title={
          <span className="flex flex-wrap items-center gap-2">
            <span>{col?.title}</span>{col && <Badge tone={KIND_LABEL[col.kind].tone}>{KIND_LABEL[col.kind].label}</Badge>}
            <Badge tone="neutral">Editorial list · not a ranking</Badge>
          </span>}
          footer={<>Seen {dateTime(items[0]?.collected_at)} in {countryName(country)} · {items.length} games · install range known for {withInstalls}. {col ? KIND_LABEL[col.kind].help : ""}</>}>
          <ul className="p-2">
            {sorted.map((r, i) => {
              const p = q.data!.play.get(r.app_id);
              return <GameRow key={`${r.app_id}-${r.position}`} appId={r.app_id} rank={sort === "store" ? r.position : i + 1}
                name={p?.name ?? r.name ?? r.store_app_id} meta={q.data!.meta.get(r.app_id)} sub={details(p, r.kind)}
                right={<span className="text-right text-xs tabular-nums text-muted">{p?.installs ? installsShort(p.installs) : r.kind === "pre_registration" ? "soon" : "—"}</span>} />;
            })}
          </ul>
        </Card>
      )}
      <p className="text-xs text-muted">{sort === "store" ? "Numbers are the position in Google's collection." : "Numbers are the position after your sort, not Google's order."} Install ranges and rating counts on Google Play are worldwide, not downloads in {countryName(country)}.</p>
      <PlayLimitsNote />
    </>
  );
}

function details(p: PlayApp | undefined, kind: FeaturedRow["kind"]): string | undefined {
  if (!p) return kind === "pre_registration" ? "Not released yet · details not collected yet" : "Details not collected yet";
  return [p.genre ? genreName(p.genre) : null, p.rating ? `★ ${p.rating.toFixed(1)}` : "no rating",
    p.rating_count ? `${p.rating_count.toLocaleString("en-US")} ratings` : null,
    p.release_date ? `out ${p.release_date}` : kind === "pre_registration" ? "not released yet" : null].filter(Boolean).join(" · ");
}

function sortItems(items: FeaturedRow[], play: Map<number, PlayApp>, sort: Sort): FeaturedRow[] {
  const v = (r: FeaturedRow): number | string | null => {
    const p = play.get(r.app_id);
    switch (sort) {
      case "installs": return p?.installs_min ?? null;
      case "rating": return p?.rating ?? null;
      case "ratings": return p?.rating_count ?? null;
      case "newest": return p?.release_date ?? null;
      case "name": return (p?.name ?? r.name ?? "").toLowerCase();
      default: return r.position;
    }
  };
  const asc = sort === "store" || sort === "name";
  return [...items].sort((a, b) => {
    const x = v(a), y = v(b);
    if (x === null && y === null) return a.position - b.position;
    if (x === null) return 1;      // unknown values last, never treated as zero
    if (y === null) return -1;
    const c = x < y ? -1 : x > y ? 1 : 0;
    return (asc ? c : -c) || a.position - b.position;
  });
}
