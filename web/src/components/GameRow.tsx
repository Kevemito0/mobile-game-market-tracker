import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import type { AppMeta, EnName } from "../lib/data";
import type { SourceTarget } from "../lib/sources";
import { SourceButton } from "./SourceInspector";
import { GameIcon } from "./ui";

/** One stable name per game (migration 0011: US listing, then UK, Google Play, another Latin-script
 *  listing, then the China listing). A Chinese canonical name is shown in English (official listing,
 *  else a labelled machine translation) with the Chinese original under it. `local` is the title this
 *  list or storefront uses, when it differs from the canonical name. */
export function displayName(name: string, en?: EnName | null): { main: string; original: string | null; machine: boolean; local: string | null } {
  const canonical = en?.canonical_name ?? en?.original_name ?? name;
  const local = name && name !== canonical ? name : null;
  if (en && en.original_is_chinese && en.en_name && en.en_name_basis !== "original" && en.en_name_basis !== "none") {
    return { main: en.en_name, original: canonical, machine: en.en_name_basis === "machine", local: local && local !== en.en_name ? local : null };
  }
  return { main: canonical, original: null, machine: false, local };
}

export function MachineTag({ engine }: { engine?: string | null }) {
  return (
    <span className="ml-1 rounded bg-sunken px-1 py-px text-[10px] font-semibold uppercase tracking-wide text-muted"
      title={`Machine translation${engine ? ` (${engine})` : ""}; may be inaccurate`}>MT</span>
  );
}

/** One game in a list: rank, icon, name, a line of context, and something on the right. */
export function GameRow({ appId, rank, name, meta, sub, right, source }: {
  appId: number; rank?: number | null; name: string; meta?: AppMeta; sub?: ReactNode; right?: ReactNode; source?: SourceTarget;
}) {
  const dn = displayName(name, meta?.en);
  return (
    <li className="flex items-center">
      <Link to={`/game/${appId}`} className="flex min-w-0 flex-1 items-center gap-3 rounded-xl px-2 py-2.5 hover:bg-sunken focus-visible:outline-2 focus-visible:outline-accent">
        {rank !== undefined && (
          <span className={`w-8 shrink-0 text-right text-lg font-bold tabular-nums ${rank && rank <= 3 ? "text-accent" : "text-muted"}`}>{rank ?? "—"}</span>
        )}
        <GameIcon src={meta?.icon} name={name} />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold">{dn.main}{dn.machine && <MachineTag engine={meta?.en?.machine_engine} />}</span>
          {dn.original && <span className="block truncate text-xs text-muted" lang="zh">{dn.original}</span>}
          {dn.local && !dn.original && <span className="block truncate text-xs text-muted" title="Title in this store">{dn.local}</span>}
          {(sub || meta?.developer) && <span className="block truncate text-xs text-muted">{sub ?? meta?.developer}</span>}
        </span>
        {right && <span className="shrink-0">{right}</span>}
      </Link>
      {source && <SourceButton compact target={source} />}
    </li>
  );
}

/** Square tiles with icons, for the visual grid mode. */
export function GameTile({ appId, rank, name, meta, right }: { appId: number; rank?: number | null; name: string; meta?: AppMeta; right?: ReactNode }) {
  const dn = displayName(name, meta?.en);
  return (
    <li>
      <Link to={`/game/${appId}`} className="flex h-full flex-col items-center gap-1.5 rounded-2xl border border-line bg-panel p-3 text-center hover:border-accent focus-visible:outline-2 focus-visible:outline-accent">
        <span className="relative">
          <GameIcon src={meta?.icon} name={name} size={72} />
          {rank != null && <span className="absolute -left-2 -top-2 grid h-6 min-w-6 place-items-center rounded-full bg-accent px-1 text-xs font-bold text-white tabular-nums dark:text-slate-900">{rank}</span>}
        </span>
        <span className="line-clamp-2 text-sm font-semibold leading-tight">{dn.main}{dn.machine && <MachineTag engine={meta?.en?.machine_engine} />}</span>
        {dn.original && <span className="line-clamp-1 text-[11px] text-muted" lang="zh">{dn.original}</span>}
        {right}
      </Link>
    </li>
  );
}
