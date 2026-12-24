import { useEffect, useMemo, useRef, useState, type KeyboardEvent as Key } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { select } from "d3-selection";
import { zoom, zoomIdentity, type ZoomBehavior, type ZoomTransform } from "d3-zoom";
import { useAtlas, type Atlas, type G } from "../lib/atlas";
import { countryName, date, num } from "../lib/format";
import { splitMarket } from "../lib/mechanics";
import { intelApi } from "../lib/intel";
import { api } from "../lib/data";
import { useQuery } from "../lib/query";
import { useTaxonomy, type Tax } from "../lib/taxonomy";
import { Icon } from "../components/Icon";
import { FindGame, GameList, WatchButton } from "../components/Games";
import { CompareButton } from "../components/Save";
import { SourceButton } from "../components/SourceInspector";
import { About } from "../components/viz/ChartCard";
import { Badge, Card, Empty, ErrorBox, GameIcon, Loading, Note, Page, Select } from "../components/ui";

const MODES = [["genre", "Genre"], ["subgenre", "Subgenre"], ["mechanic", "Mechanic"], ["setting", "Theme"], ["core_loop", "Core loop"], ["country", "On a list in…"], ["year", "Release year"], ["rank", "Best position"], ["dev", "Developer"], ["sure", "How sure the traits are"]] as const;
type Mode = (typeof MODES)[number][0];
interface Group { key: string; label: string; color: string; shape: number; n: number }
interface Paint { groups: Group[]; of: (g: G) => number; note: string }

const RANKS: [number, string][] = [[10, "Top 10"], [25, "11–25"], [50, "26–50"], [100, "51–100"]];
/** Splits the games into at most eight coloured groups plus "other" and "not known". Colour and shape go together. */
function paintBy(a: Atlas, games: G[], mode: Mode, tax: Tax, pick: string): Paint {
  const top = (vals: (g: G) => string[], label: (k: string) => string, none: string, note: string): Paint => {
    const n = new Map<string, number>(); for (const g of games) for (const v of vals(g)) n.set(v, (n.get(v) ?? 0) + 1);
    const best = [...n].sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1)).map(([k]) => k), keys = (pick && best.includes(pick) ? [pick, ...best.filter((k) => k !== pick)] : best).slice(0, 8);
    const at = new Map(keys.map((k, i) => [k, i]));
    const of = (g: G) => { const v = vals(g); if (!v.length) return 9; let m = 8; for (const x of v) m = Math.min(m, at.get(x) ?? 8); return m; };
    return finish([...keys.map((k, i) => ({ key: k, label: label(k), color: `--s${i + 1}`, shape: i % 4 })), { key: "~other", label: "Other", color: "--s-other", shape: 0 }, { key: "~none", label: none, color: "--s-other", shape: 4 }], of, note);
  };
  const finish = (gs: Omit<Group, "n">[], of: (g: G) => number, note: string): Paint => { const c = gs.map(() => 0); for (const g of games) c[of(g)]++; return { groups: gs.map((g, i) => ({ ...g, n: c[i] })), of, note }; };
  const steps = (labels: string[], of: (g: G) => number, none: string, note: string) => finish([...labels.map((l, i) => ({ key: l, label: l, color: `--q${7 - Math.round((i * 5) / Math.max(1, labels.length - 1))}`, shape: 0 })), { key: "~none", label: none, color: "--s-other", shape: 4 }], of, note);
  if (mode === "genre") return top((g) => (g.genre ? [g.genre] : []), tax.label, "Genre not known", "The store's own main genre.");
  if (mode === "dev") return top((g) => (g.dev ? [g.dev] : []), (k) => k, "Developer not known", "The eight developers with most games on the map.");
  if (mode === "country") { const m = pick || "apple_app_store:tr"; return finish([{ key: "on", label: `Seen on a list in ${marketName(m)}`, color: "--s1", shape: 0 }, { key: "~none", label: "Not seen there", color: "--s-other", shape: 4 }], (g) => (g.markets.includes(m) ? 0 : 1), "“Not seen” means on none of the lists we read there. The game may still be sold in that country."); }
  if (mode === "year") { const y = Number(a.at.slice(0, 4)), l = [`${y}`, `${y - 1}`, `${y - 2} – ${y - 3}`, `${y - 4} – ${y - 7}`, `${y - 8} or earlier`]; return steps(l, (g) => { if (!g.released) return 5; const d = y - Number(g.released.slice(0, 4)); return d <= 0 ? 0 : d === 1 ? 1 : d <= 3 ? 2 : d <= 7 ? 3 : 4; }, "Release date not known", "The earliest release date a store gives."); }
  if (mode === "rank") return steps(RANKS.map((r) => r[1]), (g) => { if (g.best === null) return 4; const i = RANKS.findIndex((r) => g.best! <= r[0]); return i < 0 ? 3 : i; }, "Never on a ranking we read", "The best position we ever saw, on any list. Not the position today.");
  if (mode === "sure") { return finish([{ key: "sure", label: "From the store or checked", color: "--ver", shape: 1 }, { key: "ai", label: "AI suggestions only", color: "--ai", shape: 3 }, { key: "~none", label: "Traits not known", color: "--s-other", shape: 4 }], (g) => (!g.known ? 2 : [...g.sure].some((t) => !t.startsWith("genre_")) ? 0 : 1), "Whether anything beyond the genre is known, and from where."); }
  return top((g) => [...g.all].filter((t) => tax.dim(t) === mode), tax.label, "Not known", "Read from store tags, or suggested by AI. A game with several values gets the most common one.");
}
const marketName = (m: string) => { const [s, c] = splitMarket(m); return s === "apple_app_store" ? `${countryName(c)} (App Store)` : { taptap_cn: "TapTap", xiaomi_cn: "Xiaomi", "9game_cn": "9Game", google_play: `${countryName(c)} (Google Play)` }[s] ?? m; };

export default function Universe() {
  const q = useAtlas(), tax = useTaxonomy();
  return (
    <Page title="Game Universe" subtitle="Every dot is a game. Games whose store descriptions are alike lie close together.">
      {q.error && !q.data ? <ErrorBox error={q.error} retry={q.reload} /> : !q.data && q.data !== null || !tax.ready ? <Loading rows={6} retry={q.reload} />
        : !q.data?.map ? <Empty icon="universe" title="The map is not drawn yet">It is drawn by the daily analysis.</Empty> : <View a={q.data} tax={tax} />}
    </Page>
  );
}

function View({ a, tax }: { a: Atlas; tax: Tax }) {
  const [sp, setSp] = useSearchParams();
  const set = (o: Record<string, string>) => setSp((p) => { const n = new URLSearchParams(p); for (const [k, v] of Object.entries(o)) if (v) n.set(k, v); else n.delete(k); return n; }, { replace: true });
  const mode = (MODES.some((m) => m[0] === sp.get("color")) ? sp.get("color") : "genre") as Mode, pick = sp.get("pick") ?? "", only = sp.get("only") ?? "";
  const games = useMemo(() => a.games.filter((g) => g.xy), [a]);
  const paint = useMemo(() => paintBy(a, games, mode, tax, pick), [a, games, mode, tax, pick]);
  const sel = a.byId.get(Number(sp.get("game"))) ?? null;
  const near = useQuery(`near:${sel?.id ?? 0}`, async () => { const r = await intelApi.similar(sel!.id, 24); const seen = new Set([sel!.id]); return r.flatMap((s) => { const g = concept(a, s.app_id); if (!g || seen.has(g.id)) return []; seen.add(g.id); return [{ g, s: s.similarity }]; }).slice(0, 8); }, { enabled: !!sel, ttlMs: 30 * 60_000 });
  const values = useMemo(() => { if (mode === "country") return [...new Set(games.flatMap((g) => g.markets))].sort().map((m) => [m, marketName(m)]); if (!["subgenre", "mechanic", "setting", "core_loop"].includes(mode)) return []; const n = new Map<string, number>(); for (const g of games) for (const t of g.all) if (tax.dim(t) === mode) n.set(t, (n.get(t) ?? 0) + 1); return [...n].filter(([, c]) => c >= 3).map(([t]) => [t, tax.label(t)]).sort((x, y) => x[1].localeCompare(y[1])); }, [games, mode, tax]);
  const m = a.map!, k = m.quality.k ?? 10;
  return (
    <>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-[14rem_14rem_1fr]">
        <Select label="Colour by" value={mode} onChange={(v) => set({ color: v === "genre" ? "" : v, pick: "", only: "" })}>{MODES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
        {values.length > 0 && <Select label={mode === "country" ? "Which market" : "Point out"} value={pick || (mode === "country" ? "apple_app_store:tr" : "")} onChange={(v) => set({ pick: v, only: "" })}>{mode !== "country" && <option value="">The most common</option>}{values.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>}
        <FindGame games={games} label="Find a game on the map" none="Not on the map. The game may have no description yet." className="col-span-2 sm:col-span-1" onPick={(id) => set({ game: String(id) })} />
      </div>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0">
          <MapCanvas a={a} games={games} paint={paint} only={only} sel={sel} near={near.stale ? [] : near.data ?? []} tax={tax} onPick={(g) => set({ game: g ? String(g.id) : "" })} />
          <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Legend. Tap a group to show only its games.">{paint.groups.filter((g) => g.n).map((g) => (
            <li key={g.key}><button type="button" aria-pressed={only === g.key} onClick={() => set({ only: only === g.key ? "" : g.key })} className={`flex min-h-8 items-center gap-1.5 rounded-full border px-2.5 text-xs ${only === g.key ? "border-accent font-semibold" : "border-line"} ${only && only !== g.key ? "text-muted" : ""}`}><Mark color={g.color} shape={g.shape} />{g.label} <span className="tabular-nums text-muted">{num(g.n)}</span></button></li>))}</ul>
          <p className="mt-2 text-xs text-muted">{paint.note} {num(games.length)} of {num(a.games.length)} games have a description we can compare; the others are not on the map.</p>
        </div>
        <aside className="min-w-0 space-y-4">{sel ? <Picked g={sel} near={near} tax={tax} close={() => set({ game: "" })} /> : <Card title="Tap a dot"><p className="text-sm text-muted">You will see the game and the games most like it. Zoom with two fingers, the wheel or the buttons; closer in, the dots become icons.</p></Card>}</aside>
      </div>
      <Note>An empty area is not a gap in the market. It only means that no description we read falls between the groups around it.</Note>
      <Card>
        <div className="flex flex-wrap items-center gap-2 text-sm"><Badge tone="info">Map version {m.version}</Badge><span className="text-muted">drawn {date(a.at)} from {num(m.ids.length)} descriptions</span><SourceButton target={{ kind: "calc", topic: "map", title: "Game Universe", at: a.at, version: `${m.method.toUpperCase()}, map version ${m.version}`, facts: [["Language model", m.model], ["Games", num(m.ids.length)]] }} /></div>
        {m.quality.recall !== undefined && <p className="mt-2 text-sm"><b>How far to trust it:</b> of the {k} dots nearest to a game, about {Math.round(m.quality.recall * k)} are really among its {k} most alike games. A flat picture cannot keep more. The list next to a game uses the full comparison, not the picture.</p>}
        <About title="About this map" explain={{
          shows: "All games with a store description of reasonable length. Two dots close together: the two descriptions speak of similar things.",
          interpret: "Look for groups, then open games in them. Left, right, up and down mean nothing. Neither does the size of a gap between groups.",
          how: "A language model that knows more than 50 languages turns each description into 384 numbers. UMAP, a common method for such maps, squeezes them into two. We compared it with PCA on our own games: UMAP keeps clearly more true neighbours, and gives the same map again for the same data.",
          why: "You see at a glance which kinds of games crowd together, and which games stand between two kinds.",
          limits: "It compares texts, not gameplay: a game with a vague description lands in the wrong place. A dot that moved from one day to the next moved because the map was drawn again, never because of the market. Places of different map versions cannot be compared.",
          sources: "Store descriptions from the App Store, Google Play, TapTap, Xiaomi and 9Game, collected by us.",
          next: <>Select a game and read the reasons next to its neighbours, or go to the <Link className="link" to="/network">Mechanic Network</Link> to see which mechanics go together.</> }} />
      </Card>
      <details className="rounded-2xl border border-line bg-panel p-4"><summary className="cursor-pointer font-semibold">Show as a list</summary><AsList a={a} games={games} paint={paint} only={only} tax={tax} /></details>
    </>
  );
}
/** The game a store page belongs to. */
const concept = (a: Atlas, id: number) => a.byId.get(id) ?? null;

function AsList({ a, games, paint, only, tax }: { a: Atlas; games: G[]; paint: Paint; only: string; tax: Tax }) {
  const gi = paint.groups.findIndex((g) => g.key === only), list = only ? games.filter((g) => paint.of(g) === gi) : games;
  return (
    <div className="mt-3 space-y-4">
      {!only && <div><h3 className="mb-1 text-sm font-semibold">Groups of very similar games</h3><ul className="grid gap-1 text-sm sm:grid-cols-2">{a.groups.filter((g) => g[1]).map((g) => <li key={g[0]} className="flex justify-between gap-2"><span>{tax.label(g[1]!)} <span className="text-muted">({g[2]})</span></span><span className="tabular-nums text-muted">{g[5]} games</span></li>)}</ul></div>}
      <div><h3 className="mb-1 text-sm font-semibold">{only ? paint.groups[gi]?.label : "Games"} · {num(list.length)}</h3>
        <GameList key={only} games={[...list].sort((x, y) => (x.best ?? 9999) - (y.best ?? 9999))} step={10} sub={(g) => { const x = g as G; return [x.genre && tax.label(x.genre), x.best && `best position #${x.best}`].filter(Boolean).join(" · ") || "No genre known"; }} /></div>
    </div>
  );
}

function Mark({ color, shape }: { color: string; shape: number }) {
  const c = `var(${color})`;
  return <svg viewBox="-6 -6 12 12" className="h-3 w-3 shrink-0" aria-hidden="true">{shape === 1 ? <rect x={-4} y={-4} width={8} height={8} fill={c} /> : shape === 2 ? <path d="M0-5L5 4H-5z" fill={c} /> : shape === 3 ? <path d="M0-5.5L5.5 0 0 5.5-5.5 0z" fill={c} /> : <circle r={4} fill={shape === 4 ? "none" : c} stroke={c} strokeWidth={1.5} />}</svg>;
}

function Picked({ g, near, tax, close }: { g: G; near: { data: { g: G; s: number }[] | undefined; stale: boolean; error: string | null; reload: () => void }; tax: Tax; close: () => void }) {
  const icon = useQuery(`icons:${g.id}`, () => api.meta([g.id]), { ttlMs: 10 * 60_000 });
  const traits = [...g.all].filter((t) => ["mechanic", "subgenre", "core_loop", "setting"].includes(tax.dim(t) ?? "")).slice(0, 8), mine = new Set(g.all), list = near.stale ? undefined : near.data;
  const common = (o: G) => [...o.all].filter((t) => mine.has(t) && !t.startsWith("genre_")).slice(0, 2).map(tax.label);
  return (
    <Card>
      <div className="flex items-start gap-3"><GameIcon src={icon.data?.get(g.id)?.icon} name={g.name} size={52} /><div className="min-w-0 flex-1"><h2 className="font-semibold leading-snug">{g.name}</h2><p className="text-sm text-muted">{[g.dev, g.genre && tax.label(g.genre), g.released && date(g.released)].filter(Boolean).join(" · ")}</p></div><button type="button" className="icon-btn -mr-2 -mt-2" aria-label="Close" onClick={close}><Icon name="close" /></button></div>
      <div className="mt-2 flex flex-wrap gap-1.5">{traits.length ? traits.map((t) => <Badge key={t} tone={g.sure.has(t) ? "ver" : "ai"}>{tax.label(t)}{g.sure.has(t) ? "" : " · AI"}</Badge>) : <Badge tone="none">Traits not known</Badge>}</div>
      <div className="mt-3 flex flex-wrap gap-2"><Link className="btn" to={`/game/${g.id}`}>Open</Link><WatchButton id={g.id} /><CompareButton id={g.id} /></div>
      {!g.xy && <p className="mt-2 text-sm text-muted">This game is not on the map: no description to compare yet.</p>}
      <h3 className="mt-4 text-sm font-semibold">Most alike descriptions</h3>
      <p className="mb-1 text-xs text-muted">Compared in full, not by the distance on the map. 1 = the same text.</p>
      {near.error ? <ErrorBox error={near.error} retry={near.reload} /> : !list ? <Loading rows={3} /> : <GameList key={g.id} games={list.map((n) => n.g)} step={8} empty="Nothing alike found." sub={(o) => { const c = common(o as G); return c.length ? `Both: ${c.join(", ")}` : g.known && (o as G).known ? "No shared known trait" : "Traits not known yet"; }} right={(o) => <span className="pr-1 text-xs tabular-nums text-muted">{list.find((n) => n.g.id === o.id)!.s.toFixed(2)}</span>} />}
    </Card>
  );
}

// ---- the picture ------------------------------------------------------------------------------------------------
const ICON_ZOOM = 7, MAX_ICONS = 90;
function MapCanvas({ a, games, paint, only, sel, near, tax, onPick }: { a: Atlas; games: G[]; paint: Paint; only: string; sel: G | null; near: { g: G; s: number }[]; tax: Tax; onPick: (g: G | null) => void }) {
  const box = useRef<HTMLDivElement>(null), cv = useRef<HTMLCanvasElement>(null), z = useRef<ZoomBehavior<HTMLCanvasElement, unknown> | null>(null);
  const t = useRef<ZoomTransform>(zoomIdentity), frame = useRef(0), images = useRef(new Map<number, HTMLImageElement | null>());
  const [size, setSize] = useState({ w: 0, h: 0 }), [hover, setHover] = useState<{ g: G; x: number; y: number } | null>(null), [close, setClose] = useState<number[]>([]);
  const bounds = useMemo(() => { const xs = games.map((g) => g.xy![0]), ys = games.map((g) => g.xy![1]); return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs) || 1, h: Math.max(...ys) - Math.min(...ys) || 1 }; }, [games]);
  const base = Math.min((size.w - 32) / bounds.w, (size.h - 32) / bounds.h) || 1;
  const px = (p: [number, number]): [number, number] => t.current.apply([(p[0] - bounds.x - bounds.w / 2) * base + size.w / 2, (p[1] - bounds.y - bounds.h / 2) * base + size.h / 2]);
  const shown = useMemo(() => { const i = only ? paint.groups.findIndex((g) => g.key === only) : -1; return games.map((g) => { const k = paint.of(g); return { g, k, on: i < 0 || i === k }; }).sort((x, y) => y.k - x.k); }, [games, paint, only]);

  useEffect(() => { const el = box.current!, ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight })); ro.observe(el); return () => ro.disconnect(); }, []);

  const draw = () => {
    const c = cv.current; if (!c || !size.w) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1), x = c.getContext("2d")!, css = getComputedStyle(document.documentElement), v = (n: string) => css.getPropertyValue(n).trim();
    if (c.width !== Math.round(size.w * dpr)) { c.width = Math.round(size.w * dpr); c.height = Math.round(size.h * dpr); }
    x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, 0, size.w, size.h);
    const k = t.current.k, r = Math.min(8, 2.4 + Math.sqrt(k) * 1.1), col = paint.groups.map((g) => v(g.color)), fg = v("--fg"), panel = v("--panel"), hi = new Set(near.map((n) => n.g.id));
    const inside: { g: G; x: number; y: number }[] = [];
    for (const { g, k: i, on } of shown) {
      const [cx, cy] = px(g.xy!); if (cx < -20 || cy < -20 || cx > size.w + 20 || cy > size.h + 20) continue;
      if (on) inside.push({ g, x: cx, y: cy });
      x.globalAlpha = !on ? 0.08 : sel && !hi.has(g.id) && g !== sel ? 0.35 : i >= paint.groups.length - 2 && paint.groups[i].color === "--s-other" ? 0.5 : 0.85;
      x.fillStyle = x.strokeStyle = col[i]; x.beginPath();
      const s = paint.groups[i].shape;
      if (s === 1) x.rect(cx - r * 0.85, cy - r * 0.85, r * 1.7, r * 1.7); else if (s === 2) { x.moveTo(cx, cy - r * 1.15); x.lineTo(cx + r * 1.1, cy + r * 0.85); x.lineTo(cx - r * 1.1, cy + r * 0.85); x.closePath(); }
      else if (s === 3) { x.moveTo(cx, cy - r * 1.25); x.lineTo(cx + r * 1.25, cy); x.lineTo(cx, cy + r * 1.25); x.lineTo(cx - r * 1.25, cy); x.closePath(); } else x.arc(cx, cy, s === 4 ? r * 0.8 : r, 0, 7);
      if (s === 4) { x.lineWidth = 1; x.stroke(); } else x.fill();
    }
    x.globalAlpha = 1;
    if (k >= ICON_ZOOM && inside.length <= MAX_ICONS) for (const p of inside) { const im = images.current.get(p.g.id); if (!im) continue; const s = 26; x.save(); x.beginPath(); x.roundRect(p.x - s / 2, p.y - s / 2, s, s, 6); x.fillStyle = panel; x.fill(); x.clip(); try { x.drawImage(im, p.x - s / 2, p.y - s / 2, s, s); } catch { /* picture not usable */ } x.restore(); }
    if (sel?.xy) {
      const [sx, sy] = px(sel.xy); x.strokeStyle = fg;
      for (const n of near) if (n.g.xy) { const [nx, ny] = px(n.g.xy); x.globalAlpha = 0.5; x.lineWidth = 1; x.beginPath(); x.moveTo(sx, sy); x.lineTo(nx, ny); x.stroke(); x.globalAlpha = 1; x.lineWidth = 1.5; x.beginPath(); x.arc(nx, ny, r + 3, 0, 7); x.stroke(); }
      x.lineWidth = 2.5; x.beginPath(); x.arc(sx, sy, r + 5, 0, 7); x.stroke(); label(x, sel.name, sx, sy - r - 10, 13, fg, panel, 700);
    }
    // names of the groups, largest first, only where they do not cover each other
    const taken: [number, number, number, number][] = [], size_ = 12;
    if (!sel) for (const g of [...a.groups].filter((g) => g[1]).sort((p, q) => q[5] - p[5])) {
      const [gx, gy] = px([g[3], g[4]]); if (gx < 30 || gy < 12 || gx > size.w - 30 || gy > size.h - 12) continue;
      const name = tax.label(g[1]!), w = name.length * 7 + 8, b: [number, number, number, number] = [gx - w / 2, gy - 10, gx + w / 2, gy + 10];
      if (taken.some((o) => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1])) continue;
      taken.push(b); label(x, name, gx, gy, size_, fg, panel, 600);
    }
    const want = k >= ICON_ZOOM && inside.length <= MAX_ICONS ? inside.map((p) => p.g.id) : [];
    if (want.some((i) => !images.current.has(i))) setClose((o) => (o.join() === want.join() ? o : want));
  };
  const redraw = () => { cancelAnimationFrame(frame.current); frame.current = requestAnimationFrame(draw); };
  const latest = useRef(redraw); latest.current = redraw;
  useEffect(() => { redraw(); });
  useEffect(() => { const mo = new MutationObserver(() => latest.current()); mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-theme"] }); return () => { mo.disconnect(); cancelAnimationFrame(frame.current); }; }, []);
  useEffect(() => {     // store pictures only for the few games in view when zoomed in
    const ids = close.filter((i) => !images.current.has(i)); if (!ids.length) return;
    ids.forEach((i) => images.current.set(i, null));
    api.meta(ids).then((m) => { for (const [i, x] of m) if (x.icon) { const im = new Image(); im.referrerPolicy = "no-referrer"; im.onload = () => { images.current.set(i, im); latest.current(); }; im.src = x.icon; } }).catch(() => ids.forEach((i) => images.current.delete(i)));
  }, [close]);

  useEffect(() => {
    if (!size.w) return;
    const s = select(cv.current!);
    z.current = zoom<HTMLCanvasElement, unknown>().scaleExtent([1, 40]).translateExtent([[-size.w * 0.3, -size.h * 0.3], [size.w * 1.3, size.h * 1.3]]).on("zoom", (e: { transform: ZoomTransform }) => { t.current = e.transform; setHover(null); latest.current(); });
    s.call(z.current).on("dblclick.zoom", null);
    return () => { s.on(".zoom", null); };
  }, [size.w, size.h]);
  const go = (g: G, k = Math.max(5, t.current.k)) => { if (!g.xy || !z.current) return; const x = (g.xy[0] - bounds.x - bounds.w / 2) * base + size.w / 2, y = (g.xy[1] - bounds.y - bounds.h / 2) * base + size.h / 2; select(cv.current!).call(z.current.transform, zoomIdentity.translate(size.w / 2 - k * x, size.h / 2 - k * y).scale(k)); };
  const from = useRef<number | null>(null);
  useEffect(() => { if (sel && size.w && from.current !== sel.id) go(sel); from.current = null; }, [sel, size.w]);
  const by = (f: number) => z.current && select(cv.current!).call(z.current.scaleBy, f), reset = () => z.current && select(cv.current!).call(z.current.transform, zoomIdentity);
  const hit = (e: { clientX: number; clientY: number }, reach: number) => { const b = cv.current!.getBoundingClientRect(), mx = e.clientX - b.left, my = e.clientY - b.top; let best: G | null = null, d = reach * reach; for (const { g, on } of shown) { if (!on) continue; const [x, y] = px(g.xy!), q = (x - mx) ** 2 + (y - my) ** 2; if (q < d) { d = q; best = g; } } return best ? { g: best as G, x: mx, y: my } : null; };
  const keys = (e: Key) => { const m: Record<string, [number, number]> = { ArrowLeft: [60, 0], ArrowRight: [-60, 0], ArrowUp: [0, 60], ArrowDown: [0, -60] }; if (m[e.key] && z.current) { e.preventDefault(); select(cv.current!).call(z.current.translateBy, m[e.key][0] / t.current.k, m[e.key][1] / t.current.k); } else if (e.key === "+" || e.key === "=") by(1.5); else if (e.key === "-") by(1 / 1.5); else if (e.key === "0") reset(); else if (e.key === "Escape") onPick(null); };
  return (
    <div ref={box} className="relative h-[62vh] min-h-80 overflow-hidden rounded-2xl border border-line bg-panel md:h-[68vh]">
      <canvas ref={cv} tabIndex={0} role="img" aria-label={`Map of ${games.length} games. Use the arrow keys to move, plus and minus to zoom. The same games are in the list below the map.`} className="block h-full w-full touch-none cursor-crosshair outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
        onKeyDown={keys} onPointerMove={(e) => { if (e.pointerType === "mouse" && !e.buttons) setHover(hit(e, 12)); }} onPointerLeave={() => setHover(null)}
        onClick={(e) => { const h = hit(e, 18); if (h) from.current = h.g.id; onPick(h?.g ?? null); }} />
      {hover && <div className="pointer-events-none absolute z-10 max-w-56 rounded-lg border border-line bg-panel px-2.5 py-1.5 text-xs shadow-lg" style={{ left: Math.min(hover.x + 12, size.w - 230), top: Math.max(4, hover.y - 44) }}><b className="block truncate">{hover.g.name}</b><span className="text-muted">{paint.groups[paint.of(hover.g)].label}</span></div>}
      <div className="absolute right-2 top-2 flex flex-col rounded-xl border border-line bg-panel">
        <button type="button" className="icon-btn" aria-label="Zoom in" onClick={() => by(1.7)}><Icon name="plus" /></button>
        <button type="button" className="icon-btn text-xl leading-none" aria-label="Zoom out" onClick={() => by(1 / 1.7)}><span aria-hidden="true">−</span></button>
        <button type="button" className="icon-btn" aria-label="Show the whole map" onClick={reset}><Icon name="fit" /></button>
      </div>
    </div>
  );
}
function label(x: CanvasRenderingContext2D, text: string, cx: number, cy: number, size: number, fg: string, bg: string, weight: number) {
  x.font = `${weight} ${size}px "Inter Variable", system-ui, sans-serif`; x.textAlign = "center"; x.textBaseline = "middle"; x.lineJoin = "round"; x.lineWidth = 4; x.strokeStyle = bg; x.strokeText(text, cx, cy); x.fillStyle = fg; x.fillText(text, cx, cy);
}
