import { api } from "../lib/data";
import { useQuery } from "../lib/query";
import { storeName } from "../lib/format";
import { STORE_PLATFORM, storePageUrl } from "../lib/storeLinks";
import { Help } from "./ui";

/** "Open in …" buttons: the game's own store, plus the other platform when the two listings are a
 *  verified match (same app id confirmed by the store data, or confirmed by a person). Never a
 *  name-based guess. */
export function StoreButtons({ appId, store, storeAppId, url, country }: {
  appId: number; store: string; storeAppId: string; url?: string | null; country?: string;
}) {
  const own = storePageUrl(store, storeAppId, url, country);
  const twins = useQuery(`xstore:${appId}`, () => api.crossStoreFor(appId), { ttlMs: 10 * 60_000,
    enabled: store === "apple_app_store" || store === "google_play" });
  const pair = twins.data?.[0];
  const other = pair && (store === "apple_app_store"
    ? { store: "google_play", url: storePageUrl("google_play", pair.play_store_app_id) }
    : { store: "apple_app_store", url: storePageUrl("apple_app_store", pair.apple_store_app_id, null, country) });
  return (
    <>
      {own && <StoreLink href={own} store={store} />}
      {other?.url && (
        <span className="inline-flex items-center gap-1">
          <StoreLink href={other.url} store={other.store} />
          <Help>Same game on the other store: {pair!.status === "verified_manual" ? "confirmed by a dashboard user" : "both stores list the same app id and their details match"}. Games are never matched by name alone.</Help>
        </span>
      )}
    </>
  );
}

function StoreLink({ href, store }: { href: string; store: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="btn" title={`${storeName(store)} · ${STORE_PLATFORM[store] ?? ""}`}>
      Open in {storeName(store)} <span className="ml-1 hidden text-xs text-muted sm:inline">{STORE_PLATFORM[store]}</span> ↗
    </a>
  );
}
