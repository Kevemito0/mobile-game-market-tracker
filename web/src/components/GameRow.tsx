import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import type { AppMeta } from "../lib/data";
import { GameIcon } from "./ui";

/** One game in a list: rank, icon, name, a line of context, and something on the right. */
export function GameRow({ appId, rank, name, meta, sub, right }: {
  appId: number; rank?: number | null; name: string; meta?: AppMeta; sub?: ReactNode; right?: ReactNode;
}) {
  return (
    <li>
      <Link to={`/game/${appId}`} className="flex items-center gap-3 rounded-xl px-2 py-2.5 hover:bg-sunken focus-visible:outline-2 focus-visible:outline-accent">
        {rank !== undefined && (
          <span className={`w-8 shrink-0 text-right text-lg font-bold tabular-nums ${rank && rank <= 3 ? "text-accent" : "text-muted"}`}>{rank ?? "—"}</span>
        )}
        <GameIcon src={meta?.icon} name={name} />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold">{name}</span>
          {(sub || meta?.developer) && <span className="block truncate text-xs text-muted">{sub ?? meta?.developer}</span>}
        </span>
        {right && <span className="shrink-0">{right}</span>}
      </Link>
    </li>
  );
}
