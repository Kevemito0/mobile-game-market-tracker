import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import type { CatalogGame } from "../lib/data";
import { genreName, storeName } from "../lib/format";
import { GameIcon } from "./ui";
import { MachineTag } from "./GameRow";

/** Name to show for a catalog row: canonical name, or English for a Chinese one (labelled). */
export function catalogName(g: CatalogGame): { main: string; original: string | null; machine: boolean } {
  const canonical = g.canonical_name ?? `App ${g.store_app_id}`;
  if (g.original_is_chinese && g.en_name && g.en_name_basis !== "original" && g.en_name_basis !== "none") {
    return { main: g.en_name, original: canonical, machine: g.en_name_basis === "machine" };
  }
  return { main: canonical, original: null, machine: false };
}

const STORE_SHORT: Record<string, string> = {
  apple_app_store: "iOS", google_play: "Android", taptap_cn: "TapTap", xiaomi_cn: "Xiaomi", "9game_cn": "9Game",
};

export function StoreTag({ g }: { g: CatalogGame }) {
  return (
    <span className="rounded bg-sunken px-1.5 py-px text-[11px] font-semibold text-muted" title={storeName(g.store_id)}>
      {STORE_SHORT[g.store_id] ?? storeName(g.store_id)}{g.play_twin ? " + Android" : ""}
    </span>
  );
}

export function CatalogRow({ g, sub, right }: { g: CatalogGame; sub?: ReactNode; right?: ReactNode }) {
  const n = catalogName(g);
  return (
    <li>
      <Link to={`/game/${g.app_id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-sunken focus-visible:outline-2 focus-visible:outline-accent">
        <GameIcon src={g.icon} name={n.main} />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold">{n.main}{n.machine && <MachineTag />}</span>
          {n.original && <span className="block truncate text-xs text-muted" lang="zh">{n.original}</span>}
          <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted">
            <StoreTag g={g} />
            {g.normalized_genre && <span>{genreName(g.normalized_genre)}</span>}
            {sub && <span>· {sub}</span>}
          </span>
        </span>
        {right && <span className="shrink-0 text-right">{right}</span>}
      </Link>
    </li>
  );
}

/** "Show more" paging for long lists. */
export function More({ shown, total, onMore }: { shown: number; total: number; onMore: () => void }) {
  if (shown >= total) return null;
  return (
    <div className="border-t border-line p-3 text-center">
      <button type="button" className="btn" onClick={onMore}>Show more ({total - shown} left)</button>
    </div>
  );
}
