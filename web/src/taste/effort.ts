/** Compares how long prototypes were expected to take with how long they took. Until there are enough finished ones, our general rules stand alone. */
export const MIN_DONE = 5, PRIOR_SD = 0.35;
export interface DoneTest { est: number; actual: number; groups: string[] }
export interface Calibration { n: number; factor: number; low: number; high: number; groups: { key: string; n: number; factor: number }[] }
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
/** Works on ln(actual / expected), so that "twice as long" and "half as long" weigh the same. Outliers count less (Huber); few tests stay near the general rule. */
export function calibrate(done: DoneTest[]): Calibration | null {
  const xs = done.filter((d) => d.est > 0 && d.actual > 0).map((d) => ({ r: Math.log(d.actual / d.est), g: d.groups })); if (xs.length < MIN_DONE) return null;
  const mid = median(xs.map((x) => x.r)), sd = Math.max(0.25, 1.4826 * median(xs.map((x) => Math.abs(x.r - mid)))), w = (r: number) => Math.min(1, (1.5 * sd) / Math.max(1e-9, Math.abs(r - mid)));
  const post = (rs: number[], at: number, prior: number) => { const n = rs.reduce((a, r) => a + w(r), 0), v = 1 / (n / sd ** 2 + 1 / prior ** 2); return { mean: v * (rs.reduce((a, r) => a + w(r) * r, 0) / sd ** 2 + at / prior ** 2), v }; };
  const all = post(xs.map((x) => x.r), 0, PRIOR_SD), wide = 1.2816 * Math.sqrt(all.v + sd ** 2);   // 8 of 10 new prototypes should fall in here
  const keys = [...new Set(xs.flatMap((x) => x.g))], groups = keys.flatMap((key) => { const rs = xs.filter((x) => x.g.includes(key)).map((x) => x.r); return rs.length >= MIN_DONE ? [{ key, n: rs.length, factor: Math.exp(post(rs, all.mean, 0.2).mean) }] : []; });
  return { n: xs.length, factor: Math.exp(all.mean), low: Math.exp(all.mean - wide), high: Math.exp(all.mean + wide), groups };
}
/** Whole and half days only: more digits would pretend to know more. */
export const half = (d: number) => Math.max(0.5, Math.round(d * 2) / 2);
export const apply = (c: Calibration, mid: number): [number, number, number] => [half(mid * c.low), half(mid * c.factor), half(mid * c.high)];
