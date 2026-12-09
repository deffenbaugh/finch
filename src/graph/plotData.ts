/**
 * Numbers drawn by the newer graph kinds (estimation plot, Bland-Altman plot, cumulative distribution,
 * floating bars, bubble plot). Pure functions, so they can be tested against R.
 */
import { tInv } from "../stats/distributions";
import type { Summary } from "../lib/tableData";

const finite = (v: number | null | undefined): v is number => v != null && Number.isFinite(v);
const meanOf = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
const varOf = (v: number[]) => {
  const m = meanOf(v);
  return v.reduce((a, b) => a + (b - m) ** 2, 0) / (v.length - 1);
};

export interface EstimationStats {
  meanA: number;
  meanB: number;
  /** Mean difference B − A. */
  diff: number;
  lower: number;
  upper: number;
  df: number;
  level: number;
}

/**
 * Mean difference (B − A) of two independent groups with its confidence interval (Welch, unequal
 * variances), as drawn on the floating axis of a two-group estimation plot.
 * R: t.test(b, a)$conf.int
 */
export function estimationStats(a: number[], b: number[], level = 0.95): EstimationStats | null {
  const x = a.filter(finite);
  const y = b.filter(finite);
  if (x.length < 2 || y.length < 2) return null;
  const ma = meanOf(x);
  const mb = meanOf(y);
  const va = varOf(x) / x.length;
  const vb = varOf(y) / y.length;
  const se = Math.sqrt(va + vb);
  const diff = mb - ma;
  if (!(se > 0)) return { meanA: ma, meanB: mb, diff, lower: diff, upper: diff, df: x.length + y.length - 2, level };
  const df = (va + vb) ** 2 / (va ** 2 / (x.length - 1) + vb ** 2 / (y.length - 1));
  const q = tInv(1 - (1 - level) / 2, df);
  return { meanA: ma, meanB: mb, diff, lower: diff - q * se, upper: diff + q * se, df, level };
}

export interface BlandAltman {
  /** One point per pair: mean of the two methods (x) and their difference B − A (y). */
  points: Array<{ mean: number; diff: number; row: number }>;
  bias: number;
  sd: number;
  /** 95% limits of agreement: bias ± 1.96 SD. */
  lower: number;
  upper: number;
}

/**
 * Bland-Altman agreement between two paired columns (rows with both values), as A − B,
 * the same direction as the Bland-Altman analysis.
 * R: d <- a - b; c(mean(d), mean(d) - 1.96*sd(d), mean(d) + 1.96*sd(d))
 */
export function blandAltman(a: Array<number | null>, b: Array<number | null>): BlandAltman | null {
  const points: BlandAltman["points"] = [];
  const n = Math.min(a.length, b.length);
  for (let r = 0; r < n; r++) {
    const x = a[r];
    const y = b[r];
    if (finite(x) && finite(y)) points.push({ mean: (x + y) / 2, diff: x - y, row: r });
  }
  if (points.length < 2) return null;
  const d = points.map((p) => p.diff);
  const bias = meanOf(d);
  const sd = Math.sqrt(varOf(d));
  return { points, bias, sd, lower: bias - 1.96 * sd, upper: bias + 1.96 * sd };
}

/**
 * Empirical cumulative distribution as step corners: for each distinct value v, the fraction of
 * values ≤ v. R: e <- ecdf(x); knots(e); e(knots(e))
 */
export function ecdfSteps(values: number[]): Array<{ x: number; p: number }> {
  const v = values.filter(finite).sort((p, q) => p - q);
  const out: Array<{ x: number; p: number }> = [];
  for (let i = 0; i < v.length; i++) {
    if (i + 1 < v.length && v[i + 1] === v[i]) continue;
    out.push({ x: v[i], p: (i + 1) / v.length });
  }
  return out;
}

/** Bottom and top of a floating bar (and the line drawn across it), or null when they cannot be computed. */
export function floatingExtent(s: Summary, mode: "range" | "sd" | "iqr"): { lo: number; hi: number; mid: number } | null {
  let r: { lo: number; hi: number; mid: number };
  if (mode === "sd") r = { lo: s.mean - s.sd, hi: s.mean + s.sd, mid: s.mean };
  else if (mode === "iqr") r = { lo: s.q1, hi: s.q3, mid: s.median };
  else r = { lo: s.min, hi: s.max, mid: s.mean };
  // data entered as mean, SD, N have no min / max or quartiles: fall back to mean ± SD
  if (!finite(r.lo) || !finite(r.hi)) r = { lo: s.mean - s.sd, hi: s.mean + s.sd, mid: s.mean };
  return finite(r.lo) && finite(r.hi) && finite(r.mid) ? r : null;
}

export interface Bubble {
  x: number;
  y: number;
  size: number;
  color: number | null;
  row: number;
}

/** Rows of a multiple-variables table with finite X, Y and size (and color, when a color variable is used). */
export function bubbleRows(x: Array<number | null>, y: Array<number | null>, size: Array<number | null>, color: Array<number | null> | null): Bubble[] {
  const out: Bubble[] = [];
  const n = Math.min(x.length, y.length, size.length);
  for (let r = 0; r < n; r++) {
    const c = color ? color[r] : null;
    if (!finite(x[r]) || !finite(y[r]) || !finite(size[r]) || (color && !finite(c))) continue;
    out.push({ x: x[r] as number, y: y[r] as number, size: size[r] as number, color: color ? (c as number) : null, row: r });
  }
  return out;
}

/** Bubble diameter: area proportional to |size|, the largest |size| drawn at `maxDiameter`. */
export function bubbleDiameter(size: number, maxAbs: number, maxDiameter: number): number {
  if (!(maxAbs > 0) || !Number.isFinite(size)) return Math.max(1, maxDiameter * 0.2);
  return Math.max(1, maxDiameter * Math.sqrt(Math.abs(size) / maxAbs));
}
