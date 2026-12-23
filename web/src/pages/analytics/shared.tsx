import type { ReactNode } from "react";
import type { CatalogGame } from "../../lib/data";
import type { Filters } from "../../lib/analytics";
import { loadCatalog } from "../../lib/profile";
import { useQuery } from "../../lib/query";
import { ErrorBox } from "../../components/ui";
import { catalogName } from "../../components/CatalogRow";

export function useCatalog() {
  return useQuery("catalog", () => loadCatalog(), { ttlMs: 5 * 60_000 });
}

/** Catalog games matching the store, genre, subgenre and publisher filters (country does not apply:
 *  a game's listing is not tied to one country). */
export function filterCatalog(cat: CatalogGame[], f: Filters): CatalogGame[] {
  const pub = f.publisher.toLowerCase();
  return cat.filter((g) =>
    (!f.store || g.store_id === f.store) &&
    (!f.genre || g.normalized_genre === f.genre) &&
    (!f.subgenre || (g.tags ?? []).includes(f.subgenre)) &&
    (!pub || (g.developer ?? "").toLowerCase().includes(pub)));
}

/** English name first (official or labelled machine translation of a Chinese title), as on the rest of the site. */
export const gameName = (g: CatalogGame) => catalogName(g).main;

/** One query's state inside a chart: skeleton, error with retry, or the content. */
export function Q<T>({ q, children, h = 220 }: { q: { data: T | undefined; error: string | null; reload: () => void }; children: (d: T) => ReactNode; h?: number }) {
  if (q.error && q.data === undefined) return <ErrorBox error={q.error} retry={q.reload} />;
  if (q.data === undefined) return <div className="animate-pulse rounded-xl bg-sunken" style={{ height: h }} role="status" aria-label="Loading chart" />;
  return <>{children(q.data)}</>;
}

export const TabGrid = ({ children }: { children: ReactNode }) => <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 [&>*]:min-w-0">{children}</div>;

export const SRC_RANKINGS = "Daily snapshots of App Store charts (Apple's public RSS feeds), TapTap, Xiaomi and 9Game ranking pages, collected by this project.";
export const SRC_CATALOG = "Store listings we collected: App Store lookups, Google Play details pages, China store pages. Genres are mapped from the store's own genre to one shared list.";

export interface TabProps { f: Filters; set: (k: string, v: string) => void }
