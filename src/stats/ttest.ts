import { clean, mean, variance } from "./descriptive";
import { tInv, tSf, tTwoTailed, fSf } from "./distributions";

export type Tails = "two" | "greater" | "less";

export interface TTestResult {
  test: string;
  t: number;
  df: number;
  p: number;
  meanA: number;
  meanB: number;
  /** Difference reported as B - A, (conventional order). */
  difference: number;
  seDifference: number;
  ciLower: number;
  ciUpper: number;
  r2: number;
  nA: number;
  nB: number;
  /** F test comparing variances (unpaired only). */
  fTest?: { f: number; dfn: number; dfd: number; p: number };
  /** Set (and t, P, CI are NaN) when the test cannot be computed, e.g. zero variance. */
  warning?: string;
}

export const CONSTANT_DATA_WARNING = "data are essentially constant";

/**
 * As R t.test: when the standard error is zero (to rounding) relative to the
 * means, the data are essentially constant and no t test is possible. A
 * difference in means with zero variance is not evidence of anything.
 */
function essentiallyConstant(se: number, ...means: number[]): boolean {
  return se <= 10 * Number.EPSILON * Math.max(...means.map(Math.abs));
}

function pFromT(t: number, df: number, tails: Tails): number {
  if (tails === "two") return tTwoTailed(t, df);
  if (tails === "greater") return tSf(t, df);
  return tSf(-t, df);
}

function varianceFTest(vA: number, nA: number, vB: number, nB: number) {
  const big = vA >= vB;
  const f = big ? vA / vB : vB / vA;
  const dfn = big ? nA - 1 : nB - 1;
  const dfd = big ? nB - 1 : nA - 1;
  const p = Math.min(1, 2 * fSf(f, dfn, dfd));
  return { f, dfn, dfd, p };
}

/** Summary statistics t-test (also used by the raw-data version). */
export function unpairedTTestSummary(
  mA: number,
  sA: number,
  nA: number,
  mB: number,
  sB: number,
  nB: number,
  opts: { welch?: boolean; tails?: Tails; confidence?: number; nullDiff?: number } = {},
): TTestResult {
  const tails = opts.tails ?? "two";
  const conf = opts.confidence ?? 0.95;
  const delta = opts.nullDiff ?? 0;
  const vA = sA * sA;
  const vB = sB * sB;
  const diff = mB - mA;
  let se: number;
  let df: number;
  if (opts.welch) {
    const a = vA / nA;
    const b = vB / nB;
    se = Math.sqrt(a + b);
    df = (a + b) ** 2 / ((a * a) / (nA - 1) + (b * b) / (nB - 1));
  } else {
    df = nA + nB - 2;
    const pooled = ((nA - 1) * vA + (nB - 1) * vB) / df;
    se = Math.sqrt(pooled * (1 / nA + 1 / nB));
  }
  const constant = essentiallyConstant(se, mA, mB);
  const t = constant ? NaN : (diff - delta) / se;
  const crit = tInv(1 - (1 - conf) / 2, df);
  return {
    test: opts.welch ? "Welch's t test" : "Unpaired t test",
    t,
    df,
    p: pFromT(t, df, tails),
    meanA: mA,
    meanB: mB,
    difference: diff,
    seDifference: se,
    ciLower: constant ? NaN : diff - crit * se,
    ciUpper: constant ? NaN : diff + crit * se,
    r2: (diff / se) ** 2 / ((diff / se) ** 2 + df),
    nA,
    nB,
    fTest: varianceFTest(vA, nA, vB, nB),
    ...(constant ? { warning: CONSTANT_DATA_WARNING } : {}),
  };
}

/** Unpaired Student's t-test (or Welch's when welch = true). */
export function unpairedTTest(
  a: ReadonlyArray<number | null>,
  b: ReadonlyArray<number | null>,
  opts: { welch?: boolean; tails?: Tails; confidence?: number; nullDiff?: number } = {},
): TTestResult {
  const A = clean(a);
  const B = clean(b);
  return unpairedTTestSummary(mean(A), Math.sqrt(variance(A)), A.length, mean(B), Math.sqrt(variance(B)), B.length, opts);
}

/** Paired t-test on matched rows (rows with a missing value are dropped). */
export function pairedTTest(
  a: ReadonlyArray<number | null>,
  b: ReadonlyArray<number | null>,
  opts: { tails?: Tails; confidence?: number; nullDiff?: number } = {},
): TTestResult & { meanDiff: number; sdDiff: number; pairingR: number; pairingP: number } {
  const tails = opts.tails ?? "two";
  const conf = opts.confidence ?? 0.95;
  const A: number[] = [];
  const B: number[] = [];
  const n0 = Math.min(a.length, b.length);
  for (let i = 0; i < n0; i++) {
    const x = a[i];
    const y = b[i];
    if (x != null && y != null && Number.isFinite(x) && Number.isFinite(y)) {
      A.push(x);
      B.push(y);
    }
  }
  const d = A.map((x, i) => B[i] - x);
  const n = d.length;
  const md = mean(d);
  const sdd = Math.sqrt(variance(d));
  const se = sdd / Math.sqrt(n);
  const constant = essentiallyConstant(se, md);
  const t = constant ? NaN : (md - (opts.nullDiff ?? 0)) / se;
  const df = n - 1;
  const crit = tInv(1 - (1 - conf) / 2, df);

  // Effectiveness of pairing: Pearson correlation between columns (one-tailed, r > 0)
  const mA = mean(A);
  const mB = mean(B);
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (A[i] - mA) * (B[i] - mB);
    sxx += (A[i] - mA) ** 2;
    syy += (B[i] - mB) ** 2;
  }
  const r0 = sxy / Math.sqrt(sxx * syy);
  const r = r0 > 1 ? 1 : r0 < -1 ? -1 : r0;
  const tr = r * r < 1 ? r * Math.sqrt((n - 2) / (1 - r * r)) : r * Infinity;
  const pr = tSf(tr, n - 2);

  return {
    test: "Paired t test",
    t,
    df,
    p: pFromT(t, df, tails),
    meanA: mA,
    meanB: mB,
    difference: md,
    seDifference: se,
    ciLower: constant ? NaN : md - crit * se,
    ciUpper: constant ? NaN : md + crit * se,
    r2: (md / se) ** 2 / ((md / se) ** 2 + df),
    nA: n,
    nB: n,
    meanDiff: md,
    sdDiff: sdd,
    pairingR: r,
    pairingP: pr,
    ...(constant ? { warning: CONSTANT_DATA_WARNING } : {}),
  };
}

/** One-sample t-test against a hypothetical value. */
export function oneSampleTTest(x: ReadonlyArray<number | null>, mu = 0, tails: Tails = "two") {
  const X = clean(x);
  const n = X.length;
  const m = mean(X);
  const se = Math.sqrt(variance(X) / n);
  const constant = essentiallyConstant(se, m);
  const t = constant ? NaN : (m - mu) / se;
  const df = n - 1;
  const crit = tInv(0.975, df);
  const out: { t: number; df: number; p: number; mean: number; difference: number; ciLower: number; ciUpper: number; warning?: string } = {
    t,
    df,
    p: pFromT(t, df, tails),
    mean: m,
    difference: m - mu,
    ciLower: constant ? NaN : m - mu - crit * se,
    ciUpper: constant ? NaN : m - mu + crit * se,
  };
  if (constant) out.warning = CONSTANT_DATA_WARNING;
  return out;
}
