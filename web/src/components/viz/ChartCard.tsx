import { Component, useEffect, useRef, useState, type ReactNode } from "react";
import { downloadCsv } from "./csv";

export type TakeawayKind = "observed" | "estimate" | "inferred" | "insufficient";
export interface Takeaway { text: ReactNode; kind: TakeawayKind }

export interface Explain {
  shows: ReactNode; how: ReactNode; why: ReactNode; interpret: ReactNode; limits: ReactNode; sources: ReactNode; next?: ReactNode;
}

export interface TableSpec { columns: { key: string; label: string; num?: boolean }[]; rows: Record<string, unknown>[] }

const KIND_LABEL: Record<TakeawayKind, { label: string; cls: string }> = {
  observed: { label: "Observed", cls: "bg-accent/12 text-accent" },
  estimate: { label: "External estimate", cls: "bg-warn/15 text-warn" },
  inferred: { label: "Inferred pattern", cls: "bg-sunken text-muted" },
  insufficient: { label: "Not enough data", cls: "bg-sunken text-muted" },
};

/** Keeps a chart that fails to draw inside its own card: the rest of the tab keeps working. */
class CardBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error) { console.error("Chart error:", error); }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="rounded-xl border border-line px-4 py-6 text-center text-sm text-muted" role="alert">
        This chart could not be drawn. The table view still shows its numbers.{" "}
        <button className="underline" onClick={() => this.setState({ error: null })}>Try again</button>
      </div>
    );
  }
}

/** Renders its children only once scrolled near the screen: charts further down load later. */
export function InView({ children, minHeight = 240 }: { children: ReactNode; minHeight?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [on, setOn] = useState(typeof IntersectionObserver === "undefined");
  useEffect(() => {
    if (on || !ref.current) return;
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { setOn(true); io.disconnect(); } }, { rootMargin: "300px" });
    io.observe(ref.current);
    return () => io.disconnect();
  }, [on]);
  return <div ref={ref} style={on ? undefined : { minHeight }}>{on ? children : <div className="h-full animate-pulse rounded-2xl bg-sunken" style={{ minHeight }} />}</div>;
}

/** The seven questions behind a chart or a page, folded away until asked for. */
export function About({ explain, title = "About this chart" }: { explain: Explain; title?: string }) {
  return (
      <details className="mt-2 text-sm">
        <summary className="cursor-pointer text-xs font-semibold text-muted">{title}</summary>
        <dl className="mt-2 space-y-2 text-[13px]">
          {([["What am I looking at?", explain.shows], ["How should I read it?", explain.interpret], ["How was this calculated?", explain.how], ["Why does it matter?", explain.why],
            ["What could mislead me?", explain.limits], ["What should I look at next?", explain.next ?? "Open the table for the exact numbers, then one game or genre behind them to see its evidence."], ["Where does the data come from?", explain.sources]] as const).map(([q, a]) => (
            <div key={q}><dt className="font-semibold">{q}</dt><dd className="text-muted">{a}</dd></div>
          ))}
        </dl>
      </details>
  );
}

/** One chart: title, the chart, an automatic key takeaway, an explanation, and table / CSV / full-screen. */
export function ChartCard({ title, subtitle, takeaway, explain, table, csvName, children, actions }: {
  title: string; subtitle?: ReactNode; takeaway?: Takeaway | null; explain: Explain; table?: TableSpec;
  csvName?: string; children: (o: { full: boolean }) => ReactNode; actions?: ReactNode;
}) {
  const [full, setFull] = useState(false);
  const [showTable, setShowTable] = useState(false);
  useEffect(() => {
    if (!full) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setFull(false); };
    document.addEventListener("keydown", esc);
    document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", esc); document.body.style.overflow = ""; };
  }, [full]);

  const tools = (
    <div className="flex shrink-0 gap-1">
      {table && <button type="button" className="icon-btn text-xs" aria-pressed={showTable} onClick={() => setShowTable((v) => !v)} title="Show the numbers as a table" aria-label={`${showTable ? "Hide" : "Show"} table for ${title}`}>
        <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M4 5h16v14H4zM4 10h16M4 15h16M10 5v14" /></svg></button>}
      {table && table.rows.length > 0 && <button type="button" className="icon-btn" onClick={() => downloadCsv(csvName ?? title, table.rows)} title="Download CSV" aria-label={`Download ${title} as CSV`}>
        <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M12 4v11m0 0l-4-4m4 4l4-4M5 19h14" /></svg></button>}
      <button type="button" className="icon-btn" onClick={() => setFull((v) => !v)} title={full ? "Close full screen" : "Full screen"} aria-label={full ? `Close full screen ${title}` : `Open ${title} full screen`}>
        <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">{full ? <path d="M6 6l12 12M18 6L6 18" /> : <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />}</svg></button>
    </div>
  );

  const body = (
    <>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="font-semibold leading-snug">{title}</h3>
          {subtitle && <p className="text-xs text-muted">{subtitle}</p>}
        </div>
        {tools}
      </div>
      {actions && <div className="mt-2">{actions}</div>}
      <figure className="mt-3 min-w-0" aria-label={title}>
        {showTable && table ? <DataTable t={table} /> : <CardBoundary>{children({ full })}</CardBoundary>}
      </figure>
      {takeaway && (
        <p className="mt-3 rounded-xl bg-sunken/70 px-3 py-2 text-sm">
          <span className={`mr-1.5 rounded px-1.5 py-px text-[10px] font-bold uppercase tracking-wide ${KIND_LABEL[takeaway.kind].cls}`}>{KIND_LABEL[takeaway.kind].label}</span>
          {takeaway.text}
        </p>
      )}
      <About explain={explain} />
    </>
  );

  return (
    <>
      <section className="min-w-0 rounded-2xl border border-line bg-panel p-4">{body}</section>
      {full && (
        <div role="dialog" aria-modal="true" aria-label={title} className="fixed inset-0 z-50 overflow-y-auto bg-bg p-4 sm:p-8">
          <div className="mx-auto max-w-6xl">{body}</div>
        </div>
      )}
    </>
  );
}

function DataTable({ t }: { t: TableSpec }) {
  if (!t.rows.length) return <p className="text-sm text-muted">No rows.</p>;
  return (
    <div className="max-h-96 overflow-auto rounded-xl border border-line">
      <table className="w-full text-left text-sm">
        <thead className="sticky top-0 bg-sunken text-xs text-muted">
          <tr>{t.columns.map((c) => <th key={c.key} scope="col" className={`px-3 py-2 font-semibold ${c.num ? "text-right" : ""}`}>{c.label}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-line">
          {t.rows.map((r, i) => (
            <tr key={i}>{t.columns.map((c) => <td key={c.key} className={`px-3 py-1.5 ${c.num ? "text-right tabular-nums" : ""}`}>{fmtCell(r[c.key])}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function fmtCell(v: unknown): string {
  if (v === null || v === undefined || v === "") return "—";
  if (typeof v === "number") return Number.isInteger(v) ? v.toLocaleString("en-US") : v.toLocaleString("en-US", { maximumFractionDigits: 2 });
  return String(v);
}

/** Short state for a chart without enough data: say what is missing, never draw a misleading line. */
export function NotEnough({ children }: { children: ReactNode }) {
  return <div className="grid min-h-32 place-items-center rounded-xl border border-dashed border-line px-4 py-6 text-center text-sm text-muted">{children}</div>;
}

/** Legend with colour swatches; identity is never colour alone (names are always printed). */
export function Legend({ items, onPick }: { items: { name: string; color: string; value?: ReactNode }[]; onPick?: (name: string) => void }) {
  return (
    <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs">
      {items.map((i) => (
        <li key={i.name}>
          <button type="button" disabled={!onPick} onClick={() => onPick?.(i.name)} className="flex items-center gap-1.5 enabled:hover:underline">
            <span className="h-2.5 w-2.5 rounded-sm" style={{ background: i.color }} aria-hidden="true" />{i.name}{i.value !== undefined && <span className="tabular-nums text-muted">{i.value}</span>}
          </button>
        </li>
      ))}
    </ul>
  );
}
