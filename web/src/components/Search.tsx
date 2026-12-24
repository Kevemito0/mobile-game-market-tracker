import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../lib/data";
import { useQuery } from "../lib/query";
import { DIM_LABEL, loadIndex, prepare, search, type Hit, type Kind } from "../lib/search";
import { ALL_PAGES } from "../lib/nav";
import { itemLink, KINDS } from "../lib/workspace";
import { useResearch } from "./Save";
import { Icon } from "./Icon";
import { Sheet } from "./Sheet";
import { ErrorBox, GameIcon, Loading } from "./ui";

const GROUPS: { kind: Kind; label: string }[] = [{ kind: "game", label: "Games" }, { kind: "saved", label: "Your saved research" }, { kind: "trait", label: "Genres, mechanics and themes" }, { kind: "developer", label: "Developers" }, { kind: "page", label: "Pages" }];
const RECENT = "recent-searches";
const recent = (): string[] => { try { return JSON.parse(localStorage.getItem(RECENT) ?? "[]").slice(0, 6); } catch { return []; } };
const START = ["/briefing", "/radar", "/rankings", "/new", "/sources"];

/** Search for everything. The index loads once, when search first opens; each key press only looks through memory. */
export default function Search({ onClose }: { onClose: () => void }) {
  const go = useNavigate();
  const [text, setText] = useState("");
  const [at, setAt] = useState(0);
  const idx = useQuery("view:search", loadIndex, { ttlMs: 30 * 60_000 });
  const mine = useResearch();
  const all = useMemo(() => idx.data && [...idx.data, ...prepare((mine.data?.items ?? []).filter((i) => !i.archived).map((i) => ({ kind: "saved" as const, id: String(i.item_id), to: itemLink(i) ?? "/research", title: i.title, sub: `Saved: ${KINDS[i.kind].one}${i.tags.length ? `, ${i.tags.join(", ")}` : ""}`, also: i.tags, weight: 0.03 })))], [idx.data, mine.data]);
  const res = useMemo(() => (all ? search(all, text, { game: 7, saved: 4, trait: 6, developer: 4, page: 4 }) : null), [all, text]);
  // the group with the best match comes first
  const groups = GROUPS.map((g) => ({ ...g, hits: res?.[g.kind] ?? [] })).filter((g) => g.hits.length).sort((a, b) => b.hits[0].score - a.hits[0].score);
  const flat = groups.flatMap((g) => g.hits);
  useEffect(() => setAt(0), [text]);

  // icons only for the games on screen, after typing stops
  const ids = (res?.game ?? []).map((h) => h.doc.appId!).join(",");
  const [wanted, setWanted] = useState("");
  useEffect(() => { const t = setTimeout(() => setWanted(ids), 300); return () => clearTimeout(t); }, [ids]);
  const icons = useQuery(`meta:${wanted}`, () => api.meta(wanted.split(",").map(Number)), { enabled: wanted !== "", ttlMs: 30 * 60_000 });

  const open = (h: Hit) => {
    try { localStorage.setItem(RECENT, JSON.stringify([h.doc.title, ...recent().filter((r) => r !== h.doc.title)].slice(0, 6))); } catch { /* private mode */ }
    onClose(); go(h.doc.to);
  };
  const key = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); const n = flat.length || 1; const next = (at + (e.key === "ArrowDown" ? 1 : n - 1)) % n; setAt(next); document.getElementById(`hit-${next}`)?.scrollIntoView({ block: "nearest" }); }
    if (e.key === "Enter" && flat[at]) { e.preventDefault(); open(flat[at]); }
  };
  let n = -1;
  return (
    <Sheet full label="Search" onClose={onClose}>
      <div className="sticky top-0 z-10 flex items-center gap-2 border-b border-line bg-panel px-3 py-2" style={{ paddingTop: "max(.5rem, env(safe-area-inset-top))" }}>
        <Icon name="search" className="h-5 w-5 shrink-0 text-muted" />
        <input autoFocus type="search" enterKeyHint="go" role="combobox" aria-expanded={flat.length > 0} aria-controls="hits" aria-activedescendant={flat[at] ? `hit-${at}` : undefined} aria-label="Search games, developers, mechanics and pages"
          value={text} onChange={(e) => setText(e.target.value)} onKeyDown={key} placeholder="Games, developers, mechanics, pages…" className="min-h-11 min-w-0 flex-1 bg-transparent text-base outline-none" autoComplete="off" spellCheck={false} />
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close search"><Icon name="close" /></button>
      </div>
      <div className="p-2">
        {idx.error && !idx.data && <ErrorBox error={idx.error} retry={idx.reload} />}
        {!idx.data && !idx.error && text && <Loading rows={3} />}
        {!text && (
          <div className="space-y-4 p-2">
            {recent().length > 0 && <div><p className="mb-1.5 text-xs font-semibold text-muted">Recent</p><div className="flex flex-wrap gap-2">{recent().map((r) => <button key={r} type="button" className="btn max-w-full" onClick={() => setText(r)}><span className="truncate">{r}</span></button>)}</div></div>}
            <div><p className="mb-1.5 text-xs font-semibold text-muted">Go to</p><ul>{ALL_PAGES.filter((p) => START.includes(p.to)).map((p) => (
              <li key={p.to}><button type="button" className="flex w-full items-center gap-3 rounded-xl px-2 py-2.5 text-left hover:bg-sunken" onClick={() => { onClose(); go(p.to); }}><Icon name={p.icon} className="h-5 w-5 text-muted" />{p.label}</button></li>))}</ul></div>
            <p className="text-xs text-muted">Finds names in other languages and forgives small typos.<span className="hidden md:inline"> Arrow keys and Enter work too.</span></p>
          </div>
        )}
        {text && idx.data && !flat.length && <p className="p-6 text-center text-muted">Nothing in our data matches “{text}”. We only know games from the stores and lists we read.</p>}
        <div id="hits" role="listbox" aria-label="Results">
          {groups.map((g) => (
            <div key={g.kind} role="group" aria-label={g.label} className="mb-2">
              <p className="px-2 py-1 text-xs font-semibold text-muted" aria-hidden="true">{g.label}</p>
              {g.hits.map((h) => { n += 1; const i = n; return (
                <div key={`${g.kind}${h.doc.id}`} id={`hit-${i}`} role="option" aria-selected={i === at} onClick={() => open(h)} onMouseMove={() => setAt(i)}
                  className={`flex cursor-pointer items-center gap-3 rounded-xl px-2 py-2 ${i === at ? "bg-sunken" : ""}`}>
                  {h.doc.kind === "game" ? <GameIcon src={icons.data?.get(h.doc.appId!)?.icon} name={h.doc.title} size={36} />
                    : <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-accent/10 text-accent"><Icon name={h.doc.icon ?? (h.doc.kind === "developer" ? "developers" : h.doc.kind === "saved" ? "research" : h.doc.dim === "genre" ? "genres" : "mechanics")} /></span>}
                  <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{h.doc.title}</span>
                    <span className="block truncate text-xs text-muted">{h.via && h.doc.kind !== "page" ? `also “${h.via}” · ` : ""}{h.doc.sub}</span></span>
                  {h.doc.kind === "trait" && <span className="sr-only">{DIM_LABEL[h.doc.dim!] ?? ""}</span>}
                </div>); })}
            </div>
          ))}
        </div>
      </div>
    </Sheet>
  );
}
