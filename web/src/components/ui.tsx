import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { CHINA_STORES, chartTitle, rankChange, type ChartLike } from "../lib/format";

export function Page({ title, subtitle, actions, children }: { title: string; subtitle?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-6xl px-4 pb-28 pt-5 md:px-8 md:pb-12 md:pt-8">
      <header className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold tracking-tight md:text-2xl">{title}</h1>
          {subtitle && <p className="mt-1 text-sm text-muted">{subtitle}</p>}
        </div>
        {actions}
      </header>
      <div className="space-y-5">{children}</div>
    </div>
  );
}

export function Card({ title, children, footer, className = "" }: { title?: ReactNode; children: ReactNode; footer?: ReactNode; className?: string }) {
  return (
    <section className={`rounded-xl border border-line bg-panel ${className}`}>
      {title && <h2 className="border-b border-line px-4 py-3 text-sm font-semibold">{title}</h2>}
      <div className="p-4">{children}</div>
      {footer && <div className="border-t border-line px-4 py-2.5 text-xs text-muted">{footer}</div>}
    </section>
  );
}

export function Stat({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: ReactNode; tone?: "ok" | "warn" | "bad" }) {
  const color = tone === "ok" ? "text-up" : tone === "warn" ? "text-warn" : tone === "bad" ? "text-down" : "";
  return (
    <div className="rounded-xl border border-line bg-panel p-4">
      <div className="text-xs font-medium uppercase tracking-wide text-muted">{label}</div>
      <div className={`mt-1 text-2xl font-semibold tabular-nums ${color}`}>{value}</div>
      {hint && <div className="mt-1 text-xs text-muted">{hint}</div>}
    </div>
  );
}

export function Loading({ label = "Loading…" }: { label?: string }) {
  return (
    <div role="status" aria-live="polite" className="space-y-2">
      <span className="sr-only">{label}</span>
      {[0, 1, 2].map((i) => <div key={i} className="h-10 animate-pulse rounded-lg bg-sunken" />)}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-lg border border-dashed border-line px-4 py-8 text-center">
      <p className="font-medium">{title}</p>
      {children && <div className="mx-auto mt-1.5 max-w-prose text-sm text-muted">{children}</div>}
    </div>
  );
}

export function ErrorBox({ error, retry }: { error: string; retry?: () => void }) {
  return (
    <div role="alert" className="rounded-lg border border-down/40 bg-down/10 px-4 py-3 text-sm">
      <p className="font-medium text-down">Could not load this data.</p>
      <p className="mt-1 break-words text-muted">{error}</p>
      {retry && <button onClick={retry} className="btn mt-2">Try again</button>}
    </div>
  );
}

/** Wraps a load: loading → error → empty → content. */
export function Load<T>({ q, empty, children }: {
  q: { data: T | undefined; error: string | null; loading: boolean; reload: () => void };
  empty?: (d: T) => ReactNode | null; children: (d: T) => ReactNode;
}) {
  if (q.error && q.data === undefined) return <ErrorBox error={q.error} retry={q.reload} />;
  if (q.data === undefined) return <Loading />;
  const e = empty?.(q.data);
  return <>{q.error && <ErrorBox error={q.error} retry={q.reload} />}{e ?? children(q.data)}</>;
}

export function Change({ value, title }: { value: number | null | undefined; title?: string }) {
  const c = rankChange(value);
  const color = c.tone === "up" ? "text-up" : c.tone === "down" ? "text-down" : "text-muted";
  const label = c.tone === "none" ? "no comparable day" : c.tone === "up" ? `up ${value}` : c.tone === "down" ? `down ${-(value ?? 0)}` : "unchanged";
  return <span className={`tabular-nums ${color}`} title={title ?? label} aria-label={label}>{c.text}</span>;
}

export function Badge({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "ok" | "warn" | "bad" | "info" }) {
  const map = {
    neutral: "bg-sunken text-muted", ok: "bg-up/15 text-up", warn: "bg-warn/15 text-warn",
    bad: "bg-down/15 text-down", info: "bg-accent/15 text-accent",
  };
  return <span className={`inline-flex items-center whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-medium ${map[tone]}`}>{children}</span>;
}

export function StatusBadge({ status }: { status: string | null | undefined }) {
  if (!status) return <Badge>no data</Badge>;
  const tone = status === "ok" || status === "success" ? "ok" : status === "partial" ? "warn" : status === "running" ? "info" : "bad";
  return <Badge tone={tone}>{status}</Badge>;
}

export function MarketNote({ chart }: { chart: ChartLike }) {
  if (!CHINA_STORES.has(chart.store_id)) return null;
  return (
    <p className="text-xs text-muted">
      {chartTitle(chart)} is a ranking from one Chinese Android store. It is a separate market, not a national China Android ranking.
    </p>
  );
}

export function GameLink({ appId, children }: { appId: number; children: ReactNode }) {
  return <Link to={`/game/${appId}`} className="font-medium hover:text-accent hover:underline">{children}</Link>;
}

export function Select({ label, value, onChange, children, className = "" }: {
  label: string; value: string; onChange: (v: string) => void; children: ReactNode; className?: string;
}) {
  return (
    <label className={`flex min-w-0 flex-col gap-1 text-xs font-medium text-muted ${className}`}>
      {label}
      <select value={value} onChange={(e) => onChange(e.target.value)} className="field">{children}</select>
    </label>
  );
}

export function Segmented<T extends string>({ value, options, onChange, label }: {
  value: T; options: { value: T; label: string; count?: number }[]; onChange: (v: T) => void; label: string;
}) {
  return (
    <div role="tablist" aria-label={label} className="flex gap-1 overflow-x-auto rounded-lg bg-sunken p-1 [scrollbar-width:none]">
      {options.map((o) => (
        <button key={o.value} role="tab" aria-selected={value === o.value} onClick={() => onChange(o.value)}
          className={`shrink-0 rounded-md px-3 py-1.5 text-sm ${value === o.value ? "bg-panel font-medium shadow-sm" : "text-muted hover:text-fg"}`}>
          {o.label}{o.count !== undefined && <span className="ml-1.5 text-xs text-muted">{o.count}</span>}
        </button>
      ))}
    </div>
  );
}
