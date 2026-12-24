import { useMemo } from "react";
import { intelApi, type TaxAttr } from "./intel";
import { useQuery } from "./query";

/** Names and kinds of genres, mechanics, themes and core loops: read once, shared by every page. */
export function useTaxonomy() {
  const q = useQuery("taxonomy", () => intelApi.taxonomy(), { ttlMs: 60 * 60_000 });
  return useMemo(() => {
    const m = new Map<string, TaxAttr>((q.data ?? []).map((t) => [t.attr_key, t]));
    return { ready: !!q.data, all: q.data ?? [], get: (k: string) => m.get(k), dim: (k: string) => m.get(k)?.dimension, label: (k: string) => m.get(k)?.label ?? k.replace(/^genre_/, "").replace(/_/g, " ") };
  }, [q.data]);
}
export type Tax = ReturnType<typeof useTaxonomy>;
