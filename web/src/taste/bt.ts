/** Bradley-Terry with features: P(left over right) = 1 / (1 + exp(-(u(left) - u(right) + side))), u(x) = sum of weight × feature.
 *  Every weight starts at 0 with a normal prior, so that few answers can only move it a little; related features share an effect.
 *  Found by Newton steps, uncertainty from the curvature at the top (Laplace). Runs in the browser in a few milliseconds. */
export interface Row { x: Record<string, number>; y: 0 | 1; w: number }
export interface Fit { keys: string[]; w: number[]; se: number[]; side: number; sideSe: number; n: number; eff: number; steps: number; cov?: Float64Array }
/** Wide for what most tastes hang on (feeling, size, genre), narrow for details with many values such as themes. Chosen by simulation, docs/PERSONAL.md. */
export const PRIOR = { sd: 0.4, sideSd: 0.3, max: 160, by: { exp: 1, num: 0.8, genre: 0.6, loop: 0.4, mech: 0.4, theme: 0.25, setting: 0.25, input: 0.4 } as Record<string, number> };
const sdOf = (k: string, p: typeof PRIOR) => p.by[k.split(":")[0]] ?? p.sd;
const sig = (z: number) => 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));

/** Lower triangle of a positive definite matrix; `a` is overwritten. */
function cholesky(a: Float64Array, n: number) { for (let j = 0; j < n; j++) { let d = a[j * n + j]; for (let k = 0; k < j; k++) d -= a[j * n + k] ** 2; d = Math.sqrt(Math.max(d, 1e-12)); a[j * n + j] = d; for (let i = j + 1; i < n; i++) { let s = a[i * n + j]; for (let k = 0; k < j; k++) s -= a[i * n + k] * a[j * n + k]; a[i * n + j] = s / d; } } }
function solve(l: Float64Array, n: number, b: Float64Array) { for (let i = 0; i < n; i++) { let s = b[i]; for (let k = 0; k < i; k++) s -= l[i * n + k] * b[k]; b[i] = s / l[i * n + i]; } for (let i = n - 1; i >= 0; i--) { let s = b[i]; for (let k = i + 1; k < n; k++) s -= l[k * n + i] * b[k]; b[i] = s / l[i * n + i]; } return b; }

export function fit(rows: Row[], prior = PRIOR): Fit {
  const seen = new Map<string, number>(); for (const r of rows) for (const k of Object.keys(r.x)) seen.set(k, (seen.get(k) ?? 0) + r.w);
  const keys = [...seen].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, prior.max).map((x) => x[0]).sort(), at = new Map(keys.map((k, i) => [k, i])), n = keys.length + 1, side = n - 1;
  const X = rows.map((r) => [...Object.entries(r.x).flatMap(([k, v]) => (at.has(k) ? [[at.get(k)!, v] as [number, number]] : [])), [side, 1] as [number, number]]), w = new Float64Array(n), prec = (i: number) => 1 / (i === side ? prior.sideSd : sdOf(keys[i], prior)) ** 2;
  let H = new Float64Array(n * n), steps = 0;
  const hess = () => { H = new Float64Array(n * n); const g = new Float64Array(n); for (let i = 0; i < n; i++) { H[i * n + i] = prec(i); g[i] = -prec(i) * w[i]; }
    rows.forEach((r, q) => { let z = 0; for (const [i, v] of X[q]) z += w[i] * v; const p = sig(z), h = r.w * p * (1 - p), e = r.w * (r.y - p); for (const [i, v] of X[q]) { g[i] += e * v; for (const [j, u] of X[q]) if (j <= i) H[i * n + j] += h * v * u; } }); return g; };
  for (; steps < 25; steps++) { const g = hess(); cholesky(H, n); const d = solve(H, n, g); let big = 0; for (let i = 0; i < n; i++) { w[i] += d[i]; big = Math.max(big, Math.abs(d[i])); } if (big < 1e-6) break; }
  hess(); cholesky(H, n);
  const cov = new Float64Array(n * n); for (let i = 0; i < n; i++) { const e = new Float64Array(n); e[i] = 1; solve(H, n, e); for (let j = 0; j < n; j++) cov[j * n + i] = e[j]; }
  const se = Array.from({ length: n }, (_, i) => Math.sqrt(Math.max(0, cov[i * n + i])));
  return { keys, w: [...w.slice(0, side)], se: se.slice(0, side), side: w[side], sideSe: se[side], n: rows.length, eff: rows.reduce((a, r) => a + r.w, 0), steps, cov };
}
/** Middle and spread of u(left) - u(right). Features the model never saw add only uncertainty. Without the side: we want the taste, not the habit of the thumb. */
export function gap(f: Fit, x: Record<string, number>, prior = PRIOR): { mean: number; sd: number } {
  const at = new Map(f.keys.map((k, i) => [k, i])), n = f.keys.length + 1, on: [number, number][] = []; let mean = 0, v = 0;
  for (const [k, a] of Object.entries(x)) { const i = at.get(k); if (i === undefined) v += (a * sdOf(k, prior)) ** 2; else { mean += f.w[i] * a; on.push([i, a]); if (!f.cov) v += (f.se[i] * a) ** 2; } }
  if (f.cov) for (const [i, a] of on) for (const [j, b] of on) v += a * b * f.cov[i * n + j];
  return { mean, sd: Math.sqrt(Math.max(0, v)) };
}
/** Chance that left is preferred, pulled towards one half by the uncertainty. */
export const chance = (g: { mean: number; sd: number }) => sig(g.mean / Math.sqrt(1 + (Math.PI * g.sd * g.sd) / 8));
/** What is stored: rounded, without the matrix. */
export const pack = (f: Fit) => ({ keys: f.keys, w: f.w.map((x) => +x.toFixed(4)), se: f.se.map((x) => +x.toFixed(4)), side: +f.side.toFixed(4), sideSe: +f.sideSe.toFixed(4), n: f.n, eff: +f.eff.toFixed(2), steps: f.steps });
