import { mean, rank } from "./descriptive";
import { fSf, normInv, tInv, tTwoTailed } from "./distributions";

export interface CorrelationResult {
  method: "pearson" | "spearman";
  r: number;
  r2: number;
  t: number;
  df: number;
  p: number;
  ciLower: number;
  ciUpper: number;
  n: number;
  /** Spearman: how the P value was computed (exact permutation distribution, or the t approximation). */
  pMethod?: "exact" | "t approximation";
}

function pairs(x: ReadonlyArray<number | null>, y: ReadonlyArray<number | null>): [number[], number[]] {
  const X: number[] = [];
  const Y: number[] = [];
  const n = Math.min(x.length, y.length);
  for (let i = 0; i < n; i++) {
    const a = x[i];
    const b = y[i];
    if (a != null && b != null && Number.isFinite(a) && Number.isFinite(b)) {
      X.push(a);
      Y.push(b);
    }
  }
  return [X, Y];
}

function pearsonCore(X: number[], Y: number[]): number {
  const mx = mean(X);
  const my = mean(Y);
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < X.length; i++) {
    sxy += (X[i] - mx) * (Y[i] - my);
    sxx += (X[i] - mx) ** 2;
    syy += (Y[i] - my) ** 2;
  }
  // Rounding can push |r| slightly above 1 for perfectly linear data
  return clampR(sxy / Math.sqrt(sxx * syy));
}

/** Clamp a correlation coefficient to [-1, 1] (NaN stays NaN). */
export function clampR(r: number): number {
  return r > 1 ? 1 : r < -1 ? -1 : r;
}

/** t statistic of a correlation coefficient: ±∞ when |r| = 1. */
function tOfR(r: number, df: number): number {
  const d = 1 - r * r;
  return d > 0 ? r * Math.sqrt(df / d) : r === 0 ? NaN : r * Infinity;
}

const spearmanCache = new Map<number, Float64Array>();
/**
 * Exact null distribution of D = Σ d² (rank differences) for n ≤ 9, by
 * enumerating all n! permutations. Index D/2 holds the count (D is always even).
 */
function spearmanDistribution(n: number): Float64Array {
  const hit = spearmanCache.get(n);
  if (hit) return hit;
  const maxD = (n * n * n - n) / 3;
  const counts = new Float64Array(maxD / 2 + 1);
  const used = new Array(n).fill(false);
  const rec = (i: number, d: number) => {
    if (i === n) {
      counts[d / 2]++;
      return;
    }
    for (let j = 0; j < n; j++) {
      if (used[j]) continue;
      used[j] = true;
      rec(i + 1, d + (i - j) * (i - j));
      used[j] = false;
    }
  };
  rec(0, 0);
  spearmanCache.set(n, counts);
  return counts;
}

/**
 * Exact two-sided P value of Spearman's rho without ties (as R cor.test,
 * method = "spearman", which enumerates permutations for n ≤ 9).
 */
export function spearmanExactP(rho: number, n: number): number {
  const counts = spearmanDistribution(n);
  const total = counts.reduce((a, b) => a + b, 0);
  const S = Math.round(((n * n * n - n) * (1 - rho)) / 6);
  const mid = (n * n * n - n) / 6;
  let tail = 0;
  for (let k = 0; k < counts.length; k++) {
    const d = 2 * k;
    if (S > mid ? d >= S : d <= S) tail += counts[k];
  }
  return Math.min(1, (2 * tail) / total);
}

export function pearson(x: ReadonlyArray<number | null>, y: ReadonlyArray<number | null>, confidence = 0.95): CorrelationResult {
  const [X, Y] = pairs(x, y);
  const n = X.length;
  const r = pearsonCore(X, Y);
  const df = n - 2;
  const t = tOfR(r, df);
  const z = Math.atanh(r);
  const zc = normInv(1 - (1 - confidence) / 2) / Math.sqrt(n - 3);
  return { method: "pearson", r, r2: r * r, t, df, p: tTwoTailed(t, df), ciLower: Math.tanh(z - zc), ciUpper: Math.tanh(z + zc), n };
}

export function spearman(x: ReadonlyArray<number | null>, y: ReadonlyArray<number | null>, confidence = 0.95): CorrelationResult {
  const [X, Y] = pairs(x, y);
  const n = X.length;
  const rx = rank(X);
  const ry = rank(Y);
  const r = pearsonCore(rx.ranks, ry.ranks);
  const df = n - 2;
  const t = tOfR(r, df);
  const ties = rx.tieGroups.some((g) => g > 1) || ry.tieGroups.some((g) => g > 1);
  const exact = n >= 3 && n <= 9 && !ties && Number.isFinite(r);
  // CI via Fisher z with Bonett–Wright variance (1 + r²/2)/(n - 3)
  const z = Math.atanh(r);
  const zc = normInv(1 - (1 - confidence) / 2) * Math.sqrt((1 + (r * r) / 2) / (n - 3));
  const p = exact ? spearmanExactP(r, n) : tTwoTailed(t, df);
  return { method: "spearman", r, r2: r * r, t, df, p, ciLower: Math.tanh(z - zc), ciUpper: Math.tanh(z + zc), n, pMethod: exact ? "exact" : "t approximation" };
}

export interface LinearRegressionResult {
  slope: number;
  intercept: number;
  seSlope: number;
  seIntercept: number;
  slopeCI: [number, number];
  interceptCI: [number, number];
  xIntercept: number;
  r2: number;
  syx: number;
  f: number;
  dfn: number;
  dfd: number;
  p: number;
  n: number;
  /** Mean of X and Sxx (for confidence/prediction bands). */
  meanX: number;
  sxx: number;
  tcrit: number;
  predict: (x: number) => number;
  confidenceBand: (x: number) => [number, number];
  predictionBand: (x: number) => [number, number];
}

/** Simple least-squares linear regression Y = slope·X + intercept. */
export function linearRegression(x: ReadonlyArray<number | null>, y: ReadonlyArray<number | null>, confidence = 0.95): LinearRegressionResult {
  const [X, Y] = pairs(x, y);
  const n = X.length;
  const mx = mean(X);
  const my = mean(Y);
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (X[i] - mx) * (Y[i] - my);
    sxx += (X[i] - mx) ** 2;
    syy += (Y[i] - my) ** 2;
  }
  const slope = sxy / sxx;
  const intercept = my - slope * mx;
  let rss = 0;
  for (let i = 0; i < n; i++) rss += (Y[i] - (intercept + slope * X[i])) ** 2;
  const df = n - 2;
  const s2 = rss / df;
  const syx = Math.sqrt(s2);
  const seSlope = Math.sqrt(s2 / sxx);
  const seIntercept = Math.sqrt(s2 * (1 / n + (mx * mx) / sxx));
  const tcrit = tInv(1 - (1 - confidence) / 2, df);
  const ssReg = syy - rss;
  const f = ssReg / s2;
  const predict = (v: number) => intercept + slope * v;
  return {
    slope,
    intercept,
    seSlope,
    seIntercept,
    slopeCI: [slope - tcrit * seSlope, slope + tcrit * seSlope],
    interceptCI: [intercept - tcrit * seIntercept, intercept + tcrit * seIntercept],
    xIntercept: -intercept / slope,
    r2: Math.min(1, Math.max(0, ssReg / syy)),
    syx,
    f,
    dfn: 1,
    dfd: df,
    p: fSf(f, 1, df),
    n,
    meanX: mx,
    sxx,
    tcrit,
    predict,
    confidenceBand: (v) => {
      const h = tcrit * syx * Math.sqrt(1 / n + (v - mx) ** 2 / sxx);
      return [predict(v) - h, predict(v) + h];
    },
    predictionBand: (v) => {
      const h = tcrit * syx * Math.sqrt(1 + 1 / n + (v - mx) ** 2 / sxx);
      return [predict(v) - h, predict(v) + h];
    },
  };
}
