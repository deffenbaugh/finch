/**
 * Fast studentized-range (Tukey) probabilities for many comparisons that share
 * the same number of groups k and degrees of freedom.
 *
 * P(Q ≤ q) = ∫ f(s) R_k(q s) ds, where R_k(w) is the CDF of the range of k
 * standard normals and f is the density of s = sqrt(χ²_ν / ν). R_k depends on
 * w only, so it is tabulated once per k on a fine grid and interpolated; each
 * P value then costs a few hundred interpolations instead of tens of thousands
 * of normal CDF evaluations. Accuracy is about 1e-9 (absolute).
 */
import { logGamma, normCdf, normPdf } from "./distributions";

/** n-point Gauss–Legendre nodes and weights on [-1, 1]. */
function gaussLegendre(n: number): { x: number[]; w: number[] } {
  const x: number[] = [];
  const w: number[] = [];
  for (let i = 1; i <= n; i++) {
    let z = Math.cos((Math.PI * (i - 0.25)) / (n + 0.5));
    let pp = 0;
    for (let it = 0; it < 100; it++) {
      let p1 = 1;
      let p2 = 0;
      for (let j = 1; j <= n; j++) {
        const p3 = p2;
        p2 = p1;
        p1 = ((2 * j - 1) * z * p2 - (j - 1) * p3) / j;
      }
      pp = (n * (z * p1 - p2)) / (z * z - 1);
      const z1 = z;
      z = z1 - p1 / pp;
      if (Math.abs(z - z1) < 1e-16) break;
    }
    x.push(z);
    w.push(2 / ((1 - z * z) * pp * pp));
  }
  return { x, w };
}

const GL = gaussLegendre(20);

function composite(a: number, b: number, panels: number, xs: number[], ws: number[]) {
  const h = (b - a) / panels;
  for (let p = 0; p < panels; p++) {
    const c = a + (p + 0.5) * h;
    for (let i = 0; i < GL.x.length; i++) {
      xs.push(c + 0.5 * h * GL.x[i]);
      ws.push(0.5 * h * GL.w[i]);
    }
  }
}

const W_MAX = 16;
const W_STEP = 0.01;
const rangeTables = new Map<number, Float64Array>();

/** R_k(w) tabulated on [0, W_MAX]. */
function rangeTable(k: number): Float64Array {
  let tab = rangeTables.get(k);
  if (tab) return tab;
  const zx: number[] = [];
  const zw: number[] = [];
  composite(-8.5, 8.5, 12, zx, zw);
  const phi = zx.map(normPdf);
  const cdf = zx.map(normCdf);
  const n = Math.round(W_MAX / W_STEP) + 1;
  tab = new Float64Array(n);
  for (let g = 1; g < n; g++) {
    const w = g * W_STEP;
    let v = 0;
    for (let i = 0; i < zx.length; i++) {
      const d = normCdf(zx[i] + w) - cdf[i];
      if (d > 0) v += zw[i] * phi[i] * Math.pow(d, k - 1);
    }
    tab[g] = Math.min(1, Math.max(0, k * v));
  }
  rangeTables.set(k, tab);
  return tab;
}

/** Cubic (4-point Lagrange) interpolation of the tabulated R_k. */
function rangeCdf(tab: Float64Array, w: number): number {
  if (w <= 0) return 0;
  const u = w / W_STEP;
  const n = tab.length;
  if (u >= n - 1) return 1;
  let i = Math.floor(u) - 1;
  if (i < 0) i = 0;
  if (i > n - 4) i = n - 4;
  const t = u - i;
  const y0 = tab[i];
  const y1 = tab[i + 1];
  const y2 = tab[i + 2];
  const y3 = tab[i + 3];
  const v = (-y0 * (t - 1) * (t - 2) * (t - 3)) / 6 + (y1 * t * (t - 2) * (t - 3)) / 2 - (y2 * t * (t - 1) * (t - 3)) / 2 + (y3 * t * (t - 1) * (t - 2)) / 6;
  return Math.min(1, Math.max(0, v));
}

/** Nodes and density weights for s = sqrt(χ²_ν / ν). */
function sNodes(nu: number): { s: number[]; w: number[] } {
  if (!Number.isFinite(nu) || nu > 1e5) return { s: [1], w: [1] };
  const spread = 9 / Math.sqrt(nu);
  const lo = Math.max(0, 1 - spread);
  const hi = 1 + spread + (nu < 5 ? 4 : 0);
  const mode = Math.sqrt(Math.max(nu - 1, 0) / nu);
  const segs: Array<[number, number]> = mode > lo && mode < hi ? [[lo, mode], [mode, hi]] : [[lo, hi]];
  const xs: number[] = [];
  const ws: number[] = [];
  for (const [a, b] of segs) composite(a, b, 8, xs, ws);
  const c = (nu / 2) * Math.log(nu) - logGamma(nu / 2) - (nu / 2 - 1) * Math.LN2;
  const s: number[] = [];
  const w: number[] = [];
  xs.forEach((x, i) => {
    if (x <= 0) return;
    const ld = c + (nu - 1) * Math.log(x) - (nu * x * x) / 2;
    if (ld < -745) return;
    s.push(x);
    w.push(ws[i] * Math.exp(ld));
  });
  return { s, w };
}

export interface TukeyDistribution {
  /** P(Q ≤ q). */
  cdf: (q: number) => number;
  /** Upper-tail P value P(Q > q). */
  pValue: (q: number) => number;
  /** Quantile: q with P(Q ≤ q) = p. */
  quantile: (p: number) => number;
}

const cache = new Map<string, TukeyDistribution>();

/** Studentized range distribution for k means and ν error degrees of freedom (cached). */
export function tukeyDistribution(k: number, nu: number): TukeyDistribution {
  const key = `${k}|${nu}`;
  const hit = cache.get(key);
  if (hit) return hit;
  if (!(k >= 2) || !(nu > 0)) {
    const nan: TukeyDistribution = { cdf: () => NaN, pValue: () => NaN, quantile: () => NaN };
    return nan;
  }
  const tab = rangeTable(k);
  const { s, w } = sNodes(nu);
  const cdf = (q: number) => {
    if (!(q > 0)) return q === 0 ? 0 : NaN;
    let v = 0;
    for (let i = 0; i < s.length; i++) v += w[i] * rangeCdf(tab, q * s[i]);
    return Math.min(1, Math.max(0, v));
  };
  const quantile = (p: number) => {
    let lo = 0;
    let hi = 1;
    while (cdf(hi) < p && hi < 1e4) hi *= 2;
    for (let i = 0; i < 100 && hi - lo > 1e-10 * Math.max(1, hi); i++) {
      const mid = 0.5 * (lo + hi);
      if (cdf(mid) < p) lo = mid;
      else hi = mid;
    }
    return 0.5 * (lo + hi);
  };
  const d: TukeyDistribution = { cdf, pValue: (q) => Math.min(1, Math.max(0, 1 - cdf(q))), quantile };
  if (cache.size > 200) cache.clear();
  cache.set(key, d);
  return d;
}
