import { useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/data";
import { useQuery } from "../lib/query";
import { useAuth } from "../lib/hooks";
import type { G } from "../lib/atlas";
import { norm } from "../lib/search";
import { Icon } from "./Icon";
import { GameIcon } from "./ui";

export interface GameLike { id: number; name: string; dev?: string | null }

/** Games with their store icons, a few at a time. */
export function GameList({ games, step = 6, sub, right, empty = "No games." }: { games: GameLike[]; step?: number; sub?: (g: GameLike) => ReactNode; right?: (g: GameLike) => ReactNode; empty?: ReactNode }) {
  const [n, setN] = useState(step);
  const vis = games.slice(0, n), ids = vis.map((g) => g.id);
  const meta = useQuery(`icons:${ids.join()}`, () => api.meta(ids), { ttlMs: 10 * 60_000, enabled: ids.length > 0 });
  if (!games.length) return <p className="text-sm text-muted">{empty}</p>;
  return (
    <>
      <ul className="-mx-2">{vis.map((g) => (
        <li key={g.id} className="flex items-center">
          <Link to={`/game/${g.id}`} className="flex min-w-0 flex-1 items-center gap-2.5 rounded-xl px-2 py-1.5 hover:bg-sunken focus-visible:outline-2 focus-visible:outline-accent">
            <GameIcon src={meta.data?.get(g.id)?.icon} name={g.name} size={32} />
            <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{g.name}</span><span className="block truncate text-xs text-muted">{sub?.(g) ?? g.dev ?? "Developer not known"}</span></span>
          </Link>
          {right?.(g)}
        </li>))}</ul>
      {games.length > n && <button type="button" className="mt-1 min-h-9 text-sm font-semibold text-accent" onClick={() => setN(n + step * 2)}>Show more ({games.length - n} left)</button>}
    </>
  );
}

/** The user's watchlist as a set, shared by every button on the page. */
export function useWatched() {
  const uid = useAuth().session?.user.id ?? "";
  return useQuery(`watched:${uid}`, async () => new Set((await api.watchlist()).map((w) => w.app_id)), { ttlMs: 60_000 });
}
export function WatchButton({ id, compact }: { id: number; compact?: boolean }) {
  const q = useWatched();
  const [busy, setBusy] = useState(false), [err, setErr] = useState(false);
  const on = !!q.data?.has(id);
  const go = async () => { setBusy(true); setErr(false); try { await (on ? api.unwatch(id) : api.watch(id)); q.reload(); } catch { setErr(true); } finally { setBusy(false); } };
  return (
    <button type="button" className={compact ? "icon-btn" : "btn"} aria-pressed={on} disabled={busy || !q.data} onClick={go} aria-label={compact ? (on ? "Remove from watchlist" : "Add to watchlist") : undefined}>
      <Icon name="watchlist" className={`h-4 w-4 ${on ? "fill-current text-accent" : ""}`} />{!compact && (err ? "Not saved, try again" : on ? "In watchlist" : "Watch")}
    </button>
  );
}

/** Type a name, pick a game. Looks only through games already in memory. */
export function FindGame({ games, onPick, label, none = "No game found.", hint = "Name", className = "" }: { games: G[]; onPick: (id: number) => void; label: string; none?: string; hint?: string; className?: string }) {
  const [s, setS] = useState(""), q = norm(s);
  const flat = useMemo(() => games.map((g) => ({ g, f: norm(`${g.name} ${g.others}`) })), [games]);
  const hits = q.length < 2 ? [] : flat.filter((x) => x.f.includes(q)).sort((x, y) => Number(y.f.startsWith(q)) - Number(x.f.startsWith(q)) || (x.g.best ?? 9999) - (y.g.best ?? 9999)).slice(0, 7);
  return (
    <div className={`relative ${className}`} onKeyDown={(e) => { if (e.key === "Escape") setS(""); }}>
      <label className="flex flex-col gap-1 text-xs font-semibold text-muted">{label}<input type="search" className="field" value={s} onChange={(e) => setS(e.target.value)} placeholder={hint} autoComplete="off" /></label>
      {q.length >= 2 && <ul className="absolute inset-x-0 top-full z-20 mt-1 overflow-hidden rounded-xl border border-line bg-panel shadow-lg">{hits.length ? hits.map(({ g }) => <li key={g.id}><button type="button" className="block min-h-11 w-full truncate px-3 text-left text-sm hover:bg-sunken" onClick={() => { onPick(g.id); setS(""); }}>{g.name} <span className="text-muted">{g.dev}</span></button></li>) : <li className="px-3 py-3 text-sm text-muted">{none}</li>}</ul>}
    </div>
  );
}
