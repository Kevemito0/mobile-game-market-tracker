import { Link } from "react-router-dom";
import { api, type CrossStoreGame } from "../lib/data";
import { useAsync } from "../lib/hooks";
import { fetchQuery } from "../lib/query";
import { countryName, date, num } from "../lib/format";
import { KIND_LABEL, installsShort } from "../pages/GooglePlay";
import { Badge, Card, Help, Section } from "./ui";

/** On a game page: the same game on the other store (verified links only), and Google's lists it is in. */
export function CrossStore({ appId, store }: { appId: number; store: string }) {
  const q = useAsync(async () => {
    if (store !== "apple_app_store" && store !== "google_play") return null;
    const [pairs, featured] = await Promise.all([fetchQuery(`xstore:${appId}`, () => api.crossStoreFor(appId), { ttlMs: 10 * 60_000 }),
      store === "google_play" ? api.featuredFor(appId) : Promise.resolve([])]);
    const play = await api.playApps([appId, ...pairs.map((p) => p.play_app_id)]);
    return { pairs, featured, play };
  }, [appId, store]);
  const d = q.data;
  if (!d || q.stale) return null;
  const pair: CrossStoreGame | undefined = d.pairs[0];
  const p = d.play.get(store === "google_play" ? appId : pair?.play_app_id ?? -1);
  if (!pair && !p && !d.featured.length) {
    return store === "apple_app_store" ? (
      <p className="px-1 text-xs text-muted">Google Play: no verified Android version found yet. We look up iOS games on Google Play a little every day, by their app id.</p>
    ) : null;
  }
  return (
    <Section title={store === "apple_app_store" ? "Also on Google Play" : "Google Play details"}
      hint="Google Play has no collectable rankings; these are the store's own details.">
      <Card>
        {pair && (
          <p className="mb-3 flex flex-wrap items-center gap-2 text-sm">
            <Badge tone="ok">Same game on both stores</Badge>
            {store === "apple_app_store"
              ? <Link className="text-accent" to={`/game/${pair.play_app_id}`}>Open the Google Play version →</Link>
              : <Link className="text-accent" to={`/game/${pair.apple_app_id}`}>Open the App Store version →</Link>}
            <Help>{pair.status === "verified_manual" ? "Confirmed by a dashboard user." :
              <>Matched because both stores use the same app id (<code>{pair.evidence.bundle_id}</code>) and the {(pair.evidence.confirmations ?? []).join(" and ")} also match. We never match games by name alone.</>}</Help>
          </p>
        )}
        {p && (
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-3">
            <Item k="Installs" v={p.installs ? `${installsShort(p.installs)}` : "not shown"} help="Google's published range, worldwide. A lower bound: “10M+” means at least 10 million." />
            <Item k="Rating" v={p.rating ? `★ ${p.rating.toFixed(1)} (${num(p.rating_count ?? 0)})` : "no ratings yet"} />
            <Item k="Category" v={p.genre ?? "—"} />
            <Item k="Released on Google Play" v={p.release_date ? date(p.release_date) : "not given (maybe not released yet)"} />
            <Item k="Last update" v={p.updated_raw ?? "—"} />
            <Item k="Price" v={p.price === 0 ? "Free" : p.price ? `${p.price} ${p.currency ?? ""}` : "—"} />
            {p.tags && p.tags.length > 0 && (
              <div className="col-span-full">
                <dt className="text-xs text-muted">Store tags <Help>Google Play's own descriptors for this game, as the store shows them.</Help></dt>
                <dd className="mt-1 flex flex-wrap gap-1.5">{p.tags.map((t) => <Badge key={t}>{t}</Badge>)}</dd>
              </div>
            )}
          </dl>
        )}
        {d.featured.length > 0 && (
          <div className="mt-3 border-t border-line pt-3 text-sm">
            <p className="mb-1.5 font-medium">In Google's lists at our last reading</p>
            <ul className="space-y-1">
              {d.featured.map((f) => (
                <li key={`${f.country}-${f.collection_id}`} className="flex flex-wrap items-center gap-2">
                  <Link className="text-accent" to={`/play?country=${f.country}`}>{countryName(f.country)}</Link>
                  <span>“{f.title}”</span><Badge tone={KIND_LABEL[f.kind].tone}>{KIND_LABEL[f.kind].label}</Badge>
                </li>
              ))}
            </ul>
          </div>
        )}
        {p && <p className="mt-3 text-xs text-muted">Google Play details checked {date(p.collected_at)} ({countryName(p.details_country)} store).</p>}
      </Card>
    </Section>
  );
}

function Item({ k, v, help }: { k: string; v: string; help?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted">{k}{help && <> <Help>{help}</Help></>}</dt>
      <dd className="truncate font-medium">{v}</dd>
    </div>
  );
}
