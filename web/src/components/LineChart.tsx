import { useEffect, useMemo, useRef, useState } from "react";
import { date } from "../lib/format";

export interface Series { key: string; label: string; points: { x: string; y: number }[] }

const dayNum = (d: string) => Math.round(Date.parse(`${d}T00:00:00Z`) / 86_400_000);

const COLORS = ["var(--c1)", "var(--c2)", "var(--c3)", "var(--c4)", "var(--c5)", "var(--c6)"];

/**
 * Rank history. Rank 1 is at the top. Points are drawn only for observed days;
 * a line is broken where the game was absent or the day was not observed, so
 * gaps are never interpolated.
 */
export function RankChart({ series, height = 220 }: { series: Series[]; height?: number }) {
  // drawn at the real width, so that the labels keep their size on a phone
  const box = useRef<HTMLElement>(null), [W, setW] = useState(640);
  useEffect(() => { const el = box.current; if (!el) return; const ro = new ResizeObserver(() => setW(Math.max(240, el.clientWidth))); ro.observe(el); return () => ro.disconnect(); }, [series.length > 0]);
  const [hover, setHover] = useState<number | null>(null);
  const { days, maxRank } = useMemo(() => {
    const all = new Set<string>();
    let m = 1;
    for (const s of series) for (const p of s.points) { all.add(p.x); m = Math.max(m, p.y); }
    return { days: [...all].sort(), maxRank: m };
  }, [series]);

  if (!days.length) return null;
  const H = height, L = 36, R = 12, T = 10, B = 26;
  const x = (i: number) => (days.length === 1 ? (L + W - R) / 2 : L + (i * (W - L - R)) / (days.length - 1));
  const top = 1, bottom = Math.max(maxRank, 10);
  const y = (r: number) => T + ((r - top) * (H - T - B)) / (bottom - top);
  const ticks = [1, Math.round(bottom / 2), bottom].filter((v, i, a) => a.indexOf(v) === i);
  const idx = new Map(days.map((d, i) => [d, i]));

  return (
    <figure ref={box}>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img"
        aria-label={`Rank history over ${days.length} observed days`}
        onMouseLeave={() => setHover(null)}
        onMouseMove={(e) => {
          const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
          const px = ((e.clientX - r.left) / r.width) * W;
          let best = 0;
          days.forEach((_, i) => { if (Math.abs(x(i) - px) < Math.abs(x(best) - px)) best = i; });
          setHover(best);
        }}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="var(--line)" strokeDasharray="3 4" />
            <text x={L - 6} y={y(t) + 4} textAnchor="end" fontSize="11" fill="var(--muted)">#{t}</text>
          </g>
        ))}
        <text x={L} y={H - 6} fontSize="11" fill="var(--muted)">{date(days[0])}</text>
        <text x={W - R} y={H - 6} fontSize="11" textAnchor="end" fill="var(--muted)">{date(days[days.length - 1])}</text>
        {series.map((s, si) => {
          const pts = s.points.map((p) => ({ i: idx.get(p.x)!, y: p.y })).sort((a, b) => a.i - b.i);
          // connect only consecutive calendar days: a missing day is a gap, never interpolated
          const segs: { i: number; y: number }[][] = [];
          pts.forEach((p, k) => {
            const prev = pts[k - 1];
            if (prev && dayNum(days[p.i]) - dayNum(days[prev.i]) === 1) segs[segs.length - 1].push(p);
            else segs.push([p]);
          });
          const d = segs.map((sg) => sg.map((p, k) => `${k ? "L" : "M"}${x(p.i).toFixed(1)},${y(p.y).toFixed(1)}`).join("")).join(" ");
          const color = COLORS[si % COLORS.length];
          return (
            <g key={s.key}>
              <path d={d} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" />
              {pts.map((p) => <circle key={p.i} cx={x(p.i)} cy={y(p.y)} r={pts.length < 40 ? 3 : 1.8} fill={color} />)}
            </g>
          );
        })}
        {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={T} y2={H - B} stroke="var(--muted)" strokeOpacity=".5" />}
      </svg>
      <figcaption className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
        {series.map((s, si) => {
          const at = hover !== null ? s.points.find((p) => p.x === days[hover]) : undefined;
          return (
            <span key={s.key} className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full" style={{ background: COLORS[si % COLORS.length] }} />
              {s.label}{hover !== null && <b className="text-fg">{at ? ` #${at.y}` : " —"}</b>}
            </span>
          );
        })}
        {hover !== null && <span className="ml-auto">{date(days[hover])}</span>}
      </figcaption>
    </figure>
  );
}

/** Horizontal share bars (genre mix). */
export function ShareBars({ rows }: { rows: { label: string; share: number; note?: string; muted?: boolean }[] }) {
  return (
    <ul className="space-y-1.5">
      {rows.map((r) => (
        <li key={r.label} className="grid grid-cols-[minmax(0,8rem)_1fr_3rem] items-center gap-2 text-sm">
          <span className={`truncate ${r.muted ? "text-muted" : ""}`} title={r.label}>{r.label}</span>
          <span className="h-2 overflow-hidden rounded bg-sunken">
            <span className={`block h-full rounded ${r.muted ? "bg-muted/40" : "bg-accent"}`} style={{ width: `${Math.max(1, r.share * 100)}%` }} />
          </span>
          <span className="text-right tabular-nums text-muted" title={r.note}>{(r.share * 100).toFixed(0)}%</span>
        </li>
      ))}
    </ul>
  );
}
