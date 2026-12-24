import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useSlow } from "../lib/hooks";
import { getLang, inLab, sayLab, setLang, useLang, type Lang } from "../lib/lang";
import { Icon } from "./Icon";
import { CHINA_STORES, rankChange, storeName, type ChartLike } from "../lib/format";

/** Turkish or English, for the Game Idea Lab and everything that learns from the user. */
export function LangSwitch() {
  const lang = useLang();
  return <div role="radiogroup" aria-label={lang === "tr" ? "Dil" : "Language"} className="flex shrink-0 rounded-full border border-line p-0.5">{([["en", "English"], ["tr", "Türkçe"]] as [Lang, string][]).map(([k, l]) => <button key={k} type="button" role="radio" aria-checked={lang === k} lang={k} onClick={() => setLang(k)} className={`min-h-9 rounded-full px-3 text-sm ${lang === k ? "bg-accent font-semibold text-white dark:text-slate-900" : "text-muted hover:text-accent"}`}>{l}</button>)}</div>;
}
const say = (x: ReactNode) => (typeof x === "string" ? sayLab(x) : x);
export function Page({ title, subtitle, actions, children }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  useLang(); const lab = inLab();
  return (
    <div lang={lab ? getLang() : undefined} className="mx-auto w-full max-w-6xl px-4 pb-28 pt-5 md:px-8 md:pb-12 md:pt-8">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight md:text-3xl">{say(title)}</h1>
          {subtitle && <p className="mt-1.5 max-w-2xl text-[15px] text-muted">{say(subtitle)}</p>}
        </div>
        {lab ? <div className="flex flex-wrap items-center gap-2"><LangSwitch />{actions}</div> : actions}
      </header>
      <div className="space-y-6">{children}</div>
    </div>
  );
}

export function Section({ title, hint, action, children }: { title: ReactNode; hint?: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="min-w-0">
      <div className="mb-3 flex items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold">{title}</h2>
          {hint && <p className="text-sm text-muted">{hint}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

export function Card({ title, action, children, footer, className = "", pad = true }: { title?: ReactNode; action?: ReactNode; children: ReactNode; footer?: ReactNode; className?: string; pad?: boolean }) {
  return (
    <section className={`min-w-0 overflow-hidden rounded-2xl border border-line bg-panel shadow-[0_1px_2px_rgba(0,0,0,.04)] ${className}`}>
      {title && <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3"><h2 className="min-w-0 font-semibold">{title}</h2>{action}</div>}
      <div className={pad ? "p-4" : ""}>{children}</div>
      {footer && <div className="border-t border-line bg-sunken/40 px-4 py-2.5 text-xs text-muted">{footer}</div>}
    </section>
  );
}

export function Stat({ label, value, hint, tone, icon }: { label: string; value: ReactNode; hint?: ReactNode; tone?: "ok" | "warn" | "bad"; icon?: ReactNode }) {
  const color = tone === "ok" ? "text-up" : tone === "warn" ? "text-warn" : tone === "bad" ? "text-down" : "";
  return (
    <div className="rounded-2xl border border-line bg-panel p-4">
      <div className="flex items-center gap-2 text-sm text-muted">{icon}{label}</div>
      <div className={`mt-1 text-2xl font-bold tabular-nums ${color}`}>{value}</div>
      {hint && <div className="mt-0.5 text-xs text-muted">{hint}</div>}
    </div>
  );
}

/** Grey shapes while a part loads. After a while it says so and offers a retry, so nothing spins forever. */
export function Loading({ label = "Loading…", rows = 4, retry }: { label?: string; rows?: number; retry?: () => void }) {
  const slow = useSlow();
  return (
    <div role="status" aria-live="polite" className="space-y-2">
      <span className="sr-only">{sayLab(label)}</span>
      {Array.from({ length: rows }, (_, i) => <div key={i} className="h-14 animate-pulse rounded-xl bg-sunken" />)}
      {slow && <p className="text-sm text-muted">{sayLab("Still loading. Your connection or the database is slow right now.")} <button type="button" className="link" onClick={retry ?? (() => window.location.reload())}>{sayLab(retry ? "Try again" : "Reload the page")}</button></p>}
    </div>
  );
}

/** Shape of a page while its code loads. */
export function PageSkeleton() {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return <Page title="You are offline"><Empty icon="warning" title="This page has not been opened on this device yet.">It opens by itself as soon as the connection is back.</Empty></Page>;
  return <div className="mx-auto w-full max-w-6xl px-4 pb-28 pt-5 md:px-8 md:pt-8"><div className="mb-6 h-9 w-52 animate-pulse rounded-lg bg-sunken" /><Loading rows={5} /></div>;
}

export function Empty({ title, children, icon = "🗂️" }: { title: string; children?: ReactNode; icon?: string }) {
  return (
    <div className="rounded-2xl border border-dashed border-line px-5 py-8 text-center">
      <span className="mx-auto grid h-11 w-11 place-items-center rounded-full bg-sunken text-muted"><Icon name={icon} /></span>
      <p className="mt-2 font-semibold">{title}</p>
      {children && <div className="mx-auto mt-1.5 max-w-md text-sm text-muted">{children}</div>}
    </div>
  );
}

/** Plain-language reason for a failed request; the technical message stays available. */
export function friendlyError(error: string): string {
  if (/57014|statement timeout|canceling statement/i.test(error)) return "The database took too long to answer this. It was not retried automatically, so it adds no extra load. Try again in a moment.";
  if (/timed out|AbortError/i.test(error)) return "The server took too long to answer (we tried again automatically). Check your connection, then try again.";
  if (/Failed to fetch|NetworkError|Load failed|network/i.test(error)) return "No connection to the server. Check your internet connection, then try again.";
  if (/JWT|session/i.test(error)) return "Your sign-in needs refreshing. Try again; if it keeps failing, sign out and in.";
  return error;
}

export function ErrorBox({ error, retry }: { error: string; retry?: () => void }) {
  const plain = friendlyError(error), friendly = sayLab(plain);
  return (
    <div role="alert" className="rounded-2xl border border-down/40 bg-down/10 px-4 py-3 text-sm">
      <p className="font-semibold text-down">{sayLab("This section could not be loaded.")}</p>
      <p className="mt-1 break-words text-muted">{friendly}</p>
      {plain !== error && <details className="mt-1 text-xs text-muted"><summary className="cursor-pointer">{sayLab("Details")}</summary><span className="break-words">{error}</span></details>}
      {retry && <button onClick={retry} className="btn mt-2">{sayLab("Try again")}</button>}
    </div>
  );
}

/** Wraps a load: loading → error → empty → content. */
export function Load<T>({ q, empty, children, rows }: {
  q: { data: T | undefined; error: string | null; loading: boolean; reload: () => void; stale?: boolean };
  empty?: (d: T) => ReactNode | null; children: (d: T) => ReactNode; rows?: number;
}) {
  if (q.error && q.data === undefined) return <ErrorBox error={q.error} retry={q.reload} />;
  // data for earlier inputs (another store, chart or game) is never shown as current
  if (q.data === undefined || q.stale) return <Loading rows={rows} retry={q.reload} />;
  const e = empty?.(q.data);
  return <>{q.error && <ErrorBox error={q.error} retry={q.reload} />}{e ?? children(q.data)}</>;
}

/** Rank movement as a coloured pill with a spoken label. */
export function Move({ value, size = "sm" }: { value: number | null | undefined; size?: "sm" | "md" }) {
  const c = rankChange(value);
  const style = c.tone === "up" ? "bg-up/12 text-up" : c.tone === "down" ? "bg-down/12 text-down"
    : c.tone === "flat" ? "bg-sunken text-muted" : "text-muted";
  return (
    <span className={`inline-flex items-center justify-center rounded-full font-semibold tabular-nums ${size === "md" ? "min-w-12 px-2.5 py-1 text-sm" : "min-w-10 px-2 py-0.5 text-xs"} ${style}`}
      title={c.say} aria-label={c.say}>{c.text}</span>
  );
}

/** Colours carry a meaning and always come with the word: opp = opportunity, risk, none = cannot be judged, ver = from the store or checked, ai = AI suggestion. */
export type Tone = "neutral" | "ok" | "warn" | "bad" | "info" | "opp" | "risk" | "none" | "ver" | "ai";
export function Badge({ children, tone = "neutral" }: { children: ReactNode; tone?: Tone }) {
  const map = {
    neutral: "bg-sunken text-muted", ok: "bg-up/12 text-up", warn: "bg-warn/15 text-warn",
    bad: "bg-down/12 text-down", info: "bg-accent/12 text-accent",
    opp: "bg-opp/12 text-opp", risk: "bg-risk/12 text-risk", none: "border border-nodata/50 text-nodata", ver: "bg-ver/12 text-ver", ai: "border border-dashed border-ai/60 bg-ai/8 text-ai",
  };
  return <span className={`inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ${map[tone]}`}>{children}</span>;
}

const STATUS_TR: Record<string, [string, "ok" | "warn" | "bad" | "info"]> = {
  ok: ["ok", "ok"], success: ["success", "ok"], partial: ["incomplete", "warn"], failed: ["failed", "bad"], running: ["running", "info"],
};
export function StatusBadge({ status }: { status: string | null | undefined }) {
  if (!status) return <Badge>no data</Badge>;
  const [t, tone] = STATUS_TR[status] ?? [status, "neutral"];
  return <Badge tone={tone}>{t}</Badge>;
}

/** App icon from the store, or the first letter when the store gives none. */
export function GameIcon({ src, name, size = 44 }: { src?: string | null; name: string; size?: number }) {
  const [broken, setBroken] = useState(false);
  const style = { width: size, height: size, borderRadius: size * 0.23 };
  if (src && !broken) {
    return <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)}
      className="shrink-0 border border-line bg-sunken object-cover" style={style} />;
  }
  const hue = [...name].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) % 360, 7);
  return (
    <span aria-hidden="true" className="grid shrink-0 place-items-center font-bold text-white"
      style={{ ...style, background: `hsl(${hue} 45% 34%)`, fontSize: size * 0.42 }}>{[...name.trim()][0]?.toUpperCase() ?? "?"}</span>
  );
}

/** Plain-language explanation behind a small "?" button. */
export function Help({ children, label = "What does this mean?" }: { children: ReactNode; label?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="relative inline-block align-middle">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} aria-label={label}
        className="grid h-5 w-5 place-items-center rounded-full border border-line text-[11px] font-bold text-muted hover:text-accent">?</button>
      {open && (
        <span role="note" className="absolute left-1/2 top-7 z-30 w-64 -translate-x-1/2 rounded-xl border border-line bg-panel p-3 text-left text-sm font-normal text-fg shadow-lg">
          {children}
          <button onClick={() => setOpen(false)} className="mt-2 block text-xs font-semibold text-accent">Close</button>
        </span>
      )}
    </span>
  );
}

/** A gentle explanatory note. */
export function Note({ children, tone = "info" }: { children: ReactNode; tone?: "info" | "warn" }) {
  return (
    <div className={`flex gap-2.5 rounded-xl px-3.5 py-2.5 text-sm ${tone === "warn" ? "bg-warn/10" : "bg-accent/8"}`}>
      <span className={`mt-0.5 shrink-0 ${tone === "warn" ? "text-warn" : "text-accent"}`}><Icon name={tone === "warn" ? "warning" : "info"} className="h-4 w-4" /></span>
      <div className="min-w-0 text-fg">{children}</div>
    </div>
  );
}

export function Progress({ value, max, label }: { value: number; max: number; label: string }) {
  const p = Math.min(1, max ? value / max : 0);
  return (
    <div>
      <div className="mb-1 flex justify-between text-xs text-muted"><span>{label}</span><span className="tabular-nums">{value}/{max}</span></div>
      <div className="h-2.5 overflow-hidden rounded-full bg-sunken" role="progressbar" aria-valuenow={value} aria-valuemin={0} aria-valuemax={max} aria-label={label}>
        <div className="h-full rounded-full bg-accent transition-all" style={{ width: `${p * 100}%` }} />
      </div>
    </div>
  );
}

export function MarketNote({ chart }: { chart: ChartLike }) {
  if (!CHINA_STORES.has(chart.store_id)) return null;
  return (
    <Note>{storeName(chart.store_id)} is just one of many Android stores in China. This is that store's own list — it does not represent all of China.</Note>
  );
}

export function GameLink({ appId, children, className = "" }: { appId: number; children: ReactNode; className?: string }) {
  return <Link to={`/game/${appId}`} className={`font-semibold hover:text-accent ${className}`}>{children}</Link>;
}

export function Select({ label, value, onChange, children, className = "" }: {
  label: string; value: string; onChange: (v: string) => void; children: ReactNode; className?: string;
}) {
  return (
    <label className={`flex min-w-0 flex-col gap-1 text-xs font-semibold text-muted ${className}`}>
      {label}
      <select value={value} onChange={(e) => onChange(e.target.value)} className="field">{children}</select>
    </label>
  );
}

/** Large, thumb-friendly choice chips; scrolls sideways inside itself on small screens. */
export function Chips<T extends string>({ value, options, onChange, label }: {
  value: T; options: { value: T; label: ReactNode; count?: number }[]; onChange: (v: T) => void; label: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none]">
      {options.map((o) => {
        const on = value === o.value;
        return (
          <button key={o.value} role="radio" aria-checked={on} onClick={() => onChange(o.value)}
            className={`shrink-0 rounded-full border px-3.5 py-2 text-sm transition ${on ? "border-accent bg-accent font-semibold text-white dark:text-slate-900" : "border-line bg-panel text-fg hover:border-accent/60"}`}>
            {o.label}{o.count !== undefined && <span className={`ml-1.5 text-xs ${on ? "" : "text-muted"}`}>{o.count}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** Filters that stay folded on a phone, so that the picture is on the first screen. Always open on wider screens. */
export function Filters({ active = 0, className = "", children }: { active?: number; className?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" className="btn w-full justify-between md:hidden" aria-expanded={open} onClick={() => setOpen(!open)}><span>Filters{active > 0 && <span className="text-muted"> · {active} set</span>}</span><span aria-hidden="true">{open ? "▴" : "▾"}</span></button>
      <div className={`${open ? "mt-2" : "max-md:hidden"} grid grid-cols-2 gap-2 ${className}`}>{children}</div>
    </div>
  );
}
