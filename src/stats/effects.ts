/**
 * Effect sizes with confidence intervals, equivalence / non-inferiority tests
 * (TOST), and the paired t test from summary data.
 *
 * Conventions: differences are B − A (as the t tests in ttest.ts), so a
 * positive d means group B has the larger mean.
 */
import { clean, mean, variance } from "./descriptive";
import { logGamma, normInv, tInv, tSf, tTwoTailed } from "./distributions";
import { ncpForT } from "./noncentral";
import type { Tails } from "./ttest";
import { CONSTANT_DATA_WARNING } from "./ttest";

// ------------------------------------------------------------------ helpers

function pairedRows(a: ReadonlyArray<number | null>, b: ReadonlyArray<number | null>): { A: number[]; B: number[] } {
  const A: number[] = [];
  const B: number[] = [];
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const x = a[i];
    const y = b[i];
    if (x != null && y != null && Number.isFinite(x) && Number.isFinite(y)) {
      A.push(x);
      B.push(y);
    }
  }
  return { A, B };
}

/** Exact small-sample bias correction for Hedges' g: J(df) = Γ(df/2) / (sqrt(df/2) Γ((df−1)/2)). */
export function hedgesCorrection(df: number): number {
  if (!(df > 1)) return NaN;
  return Math.exp(logGamma(df / 2) - 0.5 * Math.log(df / 2) - logGamma((df - 1) / 2));
}

/** CI for ncp/scale from an observed t with df, by inverting the noncentral t. */
function ncpInterval(t: number, df: number, scale: number, confidence: number): [number, number] {
  const a = (1 - confidence) / 2;
  return [ncpForT(t, df, 1 - a) / scale, ncpForT(t, df, a) / scale];
}

// ------------------------------------------------------------------ standardized mean differences

export interface StandardizedDifference {
  /** Cohen's d (B − A over the standardizer). */
  d: number;
  dCI: [number, number];
  /** Hedges' g = d · J(df), the bias-corrected d. */
  g: number;
  gCI: [number, number];
  /** Degrees of freedom of the underlying t test. */
  df: number;
  /** Bias correction factor J(df). */
  J: number;
  confidence: number;
}

/**
 * Cohen's d and Hedges' g for two independent groups from summary data,
 * standardized by the pooled SD. CIs invert the noncentral t distribution
 * (exact under normality), with t = d · sqrt(nA nB / (nA + nB)) and df = nA + nB − 2.
 */
export function cohensDUnpairedSummary(
  mA: number,
  sA: number,
  nA: number,
  mB: number,
  sB: number,
  nB: number,
  confidence = 0.95,
): StandardizedDifference {
  const df = nA + nB - 2;
  const sp = Math.sqrt(((nA - 1) * sA * sA + (nB - 1) * sB * sB) / df);
  const d = (mB - mA) / sp;
  const scale = Math.sqrt((nA * nB) / (nA + nB));
  const dCI = ncpInterval(d * scale, df, scale, confidence);
  const J = hedgesCorrection(df);
  return { d, dCI, g: d * J, gCI: [dCI[0] * J, dCI[1] * J], df, J, confidence };
}

/** Cohen's d and Hedges' g for two independent groups (raw data). */
export function cohensDUnpaired(a: ReadonlyArray<number | null>, b: ReadonlyArray<number | null>, confidence = 0.95): StandardizedDifference {
  const A = clean(a);
  const B = clean(b);
  return cohensDUnpairedSummary(mean(A), Math.sqrt(variance(A)), A.length, mean(B), Math.sqrt(variance(B)), B.length, confidence);
}

export interface PairedStandardizedDifference extends StandardizedDifference {
  /** d_av = mean difference / average of the two SDs (only with raw data or both SDs given). */
  dav?: number;
  /** g_av = d_av · J(n − 1). No CI is reported for d_av: it has no exact noncentral t pivot. */
  gav?: number;
}

/**
 * Paired effect size from summary data: d_z = mean difference / SD of the
 * differences (CI from the noncentral t with t = d_z sqrt(n), df = n − 1),
 * and, when the two SDs are given, d_av = mean difference / ((sdA + sdB) / 2).
 */
export function cohensDPairedSummary(
  meanDiff: number,
  sdDiff: number,
  n: number,
  opts: { sdA?: number; sdB?: number; confidence?: number } = {},
): PairedStandardizedDifference {
  const confidence = opts.confidence ?? 0.95;
  const df = n - 1;
  const d = meanDiff / sdDiff;
  const scale = Math.sqrt(n);
  const dCI = ncpInterval(d * scale, df, scale, confidence);
  const J = hedgesCorrection(df);
  const out: PairedStandardizedDifference = { d, dCI, g: d * J, gCI: [dCI[0] * J, dCI[1] * J], df, J, confidence };
  if (opts.sdA != null && opts.sdB != null) {
    out.dav = meanDiff / ((opts.sdA + opts.sdB) / 2);
    out.gav = out.dav * J;
  }
  return out;
}

/** Paired effect sizes (d_z with CI, and d_av) from matched columns; rows with a missing value are dropped. */
export function cohensDPaired(a: ReadonlyArray<number | null>, b: ReadonlyArray<number | null>, confidence = 0.95): PairedStandardizedDifference {
  const { A, B } = pairedRows(a, b);
  const d = A.map((x, i) => B[i] - x);
  return cohensDPairedSummary(mean(d), Math.sqrt(variance(d)), d.length, {
    sdA: Math.sqrt(variance(A)),
    sdB: Math.sqrt(variance(B)),
    confidence,
  });
}

// ------------------------------------------------------------------ ANOVA effect sizes

export interface AnovaEffectSize {
  source: string;
  /** η² = SS_effect / SS_total */
  eta2: number;
  /** partial η² = SS_effect / (SS_effect + SS_error) */
  partialEta2: number;
  /** ω² = (SS_effect − df · MS_error) / (SS_total + MS_error) */
  omega2: number;
  /** partial ω² = (SS_effect − df · MS_error) / (SS_effect + (N − df) · MS_error) */
  partialOmega2: number;
}

/**
 * η², partial η², ω² and partial ω² for each effect of a between-subjects
 * ANOVA. SS_total defaults to the sum of all effects plus the error SS, and
 * N (the number of observations) to the total df + 1. For one-way ANOVA ω²
 * and partial ω² coincide.
 */
export function anovaEffectSizes(
  effects: ReadonlyArray<{ source: string; ss: number; df: number }>,
  error: { ss: number; df: number },
  opts: { totalSS?: number; n?: number } = {},
): AnovaEffectSize[] {
  const mse = error.ss / error.df;
  const sst = opts.totalSS ?? effects.reduce((s, e) => s + e.ss, 0) + error.ss;
  const N = opts.n ?? effects.reduce((s, e) => s + e.df, 0) + error.df + 1;
  return effects.map((e) => ({
    source: e.source,
    eta2: e.ss / sst,
    partialEta2: e.ss / (e.ss + error.ss),
    omega2: (e.ss - e.df * mse) / (sst + mse),
    partialOmega2: (e.ss - e.df * mse) / (e.ss + (N - e.df) * mse),
  }));
}

// ------------------------------------------------------------------ rank-biserial correlation

export interface RankBiserial {
  /** r in [−1, 1]; positive when values in B (or the differences B − A) tend to be larger. */
  r: number;
  /** Approximate CI from Fisher's z transform (the method of the R package effectsize). */
  ci: [number, number];
  confidence: number;
}

function fisherCI(r: number, se: number, confidence: number): [number, number] {
  const z = normInv(1 - (1 - confidence) / 2);
  // |r| = 1 (complete separation): keep the interval finite by nudging r inside (−1, 1)
  const f = Math.atanh(Math.max(-1 + 1e-12, Math.min(1 - 1e-12, r)));
  return [Math.tanh(f - z * se), Math.tanh(f + z * se)];
}

/**
 * Rank-biserial correlation for the Mann-Whitney test, from the U statistic of group A
 * (U_A = rank sum of A − nA(nA+1)/2, the number of pairs with A > B, ties counting ½):
 * r = 1 − 2 U_A / (nA nB). SE of atanh(r) = sqrt((nA + nB + 1) / (3 nA nB)).
 */
export function rankBiserialUnpaired(rankSumA: number, nA: number, nB: number, confidence = 0.95): RankBiserial {
  const UA = rankSumA - (nA * (nA + 1)) / 2;
  const r = 1 - (2 * UA) / (nA * nB);
  return { r, ci: fisherCI(r, Math.sqrt((nA + nB + 1) / (3 * nA * nB)), confidence), confidence };
}

/**
 * Matched-pairs rank-biserial correlation for the Wilcoxon signed-rank test:
 * r = (T₊ − T₋) / (n(n+1)/2), with zero differences dropped (n = nonzero pairs).
 * SE of atanh(r) = sqrt((2n³ + 3n² + n) / 6) / (n(n+1)/2).
 */
export function rankBiserialPaired(sumPositive: number, sumNegative: number, nNonzero: number, confidence = 0.95): RankBiserial {
  const n = nNonzero;
  const maxw = (n * (n + 1)) / 2;
  const r = (sumPositive - Math.abs(sumNegative)) / maxw;
  return { r, ci: fisherCI(r, Math.sqrt((2 * n ** 3 + 3 * n ** 2 + n) / 6) / maxw, confidence), confidence };
}

// ------------------------------------------------------------------ equivalence (TOST)

export interface EquivalenceResult {
  test: string;
  /** Observed difference B − A (paired: mean of B − A). */
  difference: number;
  se: number;
  df: number;
  /** Equivalence margins for the difference; ±Infinity for a one-sided (non-inferiority) test. */
  lower: number;
  upper: number;
  /** t and one-sided P for H0: difference ≤ lower. */
  tLower: number;
  pLower: number;
  /** t and one-sided P for H0: difference ≥ upper. */
  tUpper: number;
  pUpper: number;
  /** TOST P value = max(pLower, pUpper). */
  p: number;
  /** 100(1 − 2α)% CI of the difference; equivalence ⇔ the CI lies inside (lower, upper). */
  ciLower: number;
  ciUpper: number;
  alpha: number;
  /** True when equivalence (or non-inferiority) is shown at level α. */
  equivalent: boolean;
}

function tost(test: string, diff: number, se: number, df: number, lower: number, upper: number, alpha: number): EquivalenceResult {
  if (!(lower < upper)) throw new Error("the lower margin must be below the upper margin");
  const tLower = (diff - lower) / se;
  const tUpper = (diff - upper) / se;
  const pLower = lower === -Infinity ? 0 : tSf(tLower, df);
  const pUpper = upper === Infinity ? 0 : tSf(-tUpper, df);
  const p = Math.max(pLower, pUpper);
  const crit = tInv(1 - alpha, df);
  return {
    test,
    difference: diff,
    se,
    df,
    lower,
    upper,
    tLower,
    pLower,
    tUpper,
    pUpper,
    p,
    ciLower: diff - crit * se,
    ciUpper: diff + crit * se,
    alpha,
    equivalent: p < alpha,
  };
}

/**
 * Two one-sided tests (TOST) for two independent groups from summary data.
 * Margins apply to the difference B − A; pass lower = -Infinity (or upper =
 * Infinity) for a non-inferiority / non-superiority test.
 */
export function equivalenceUnpairedSummary(
  mA: number,
  sA: number,
  nA: number,
  mB: number,
  sB: number,
  nB: number,
  opts: { lower: number; upper: number; welch?: boolean; alpha?: number },
): EquivalenceResult {
  const alpha = opts.alpha ?? 0.05;
  const vA = sA * sA;
  const vB = sB * sB;
  let se: number;
  let df: number;
  if (opts.welch) {
    const a = vA / nA;
    const b = vB / nB;
    se = Math.sqrt(a + b);
    df = (a + b) ** 2 / ((a * a) / (nA - 1) + (b * b) / (nB - 1));
  } else {
    df = nA + nB - 2;
    se = Math.sqrt((((nA - 1) * vA + (nB - 1) * vB) / df) * (1 / nA + 1 / nB));
  }
  return tost(opts.welch ? "Equivalence (TOST), Welch" : "Equivalence (TOST), unpaired", mB - mA, se, df, opts.lower, opts.upper, alpha);
}

/** TOST for two independent groups (raw data). */
export function equivalenceUnpaired(
  a: ReadonlyArray<number | null>,
  b: ReadonlyArray<number | null>,
  opts: { lower: number; upper: number; welch?: boolean; alpha?: number },
): EquivalenceResult {
  const A = clean(a);
  const B = clean(b);
  return equivalenceUnpairedSummary(mean(A), Math.sqrt(variance(A)), A.length, mean(B), Math.sqrt(variance(B)), B.length, opts);
}

/** TOST for paired data from the summary of the differences B − A. */
export function equivalencePairedSummary(meanDiff: number, sdDiff: number, n: number, opts: { lower: number; upper: number; alpha?: number }): EquivalenceResult {
  return tost("Equivalence (TOST), paired", meanDiff, sdDiff / Math.sqrt(n), n - 1, opts.lower, opts.upper, opts.alpha ?? 0.05);
}

/** TOST for paired data (rows with a missing value are dropped). */
export function equivalencePaired(
  a: ReadonlyArray<number | null>,
  b: ReadonlyArray<number | null>,
  opts: { lower: number; upper: number; alpha?: number },
): EquivalenceResult {
  const { A, B } = pairedRows(a, b);
  const d = A.map((x, i) => B[i] - x);
  return equivalencePairedSummary(mean(d), Math.sqrt(variance(d)), d.length, opts);
}

// ------------------------------------------------------------------ paired t test from summary data

export interface PairedSummaryTTestResult {
  test: string;
  t: number;
  df: number;
  p: number;
  meanDiff: number;
  sdDiff: number;
  n: number;
  seDifference: number;
  ciLower: number;
  ciUpper: number;
  r2: number;
  warning?: string;
}

/** Paired t test from the mean and SD of the differences (B − A) and the number of pairs. */
export function pairedTTestSummary(
  meanDiff: number,
  sdDiff: number,
  n: number,
  opts: { tails?: Tails; confidence?: number; nullDiff?: number } = {},
): PairedSummaryTTestResult {
  const tails = opts.tails ?? "two";
  const conf = opts.confidence ?? 0.95;
  const df = n - 1;
  const se = sdDiff / Math.sqrt(n);
  const constant = !(se > 10 * Number.EPSILON * Math.abs(meanDiff));
  const t = constant ? NaN : (meanDiff - (opts.nullDiff ?? 0)) / se;
  const p = tails === "two" ? tTwoTailed(t, df) : tails === "greater" ? tSf(t, df) : tSf(-t, df);
  const crit = tInv(1 - (1 - conf) / 2, df);
  return {
    test: "Paired t test",
    t,
    df,
    p,
    meanDiff,
    sdDiff,
    n,
    seDifference: se,
    ciLower: constant ? NaN : meanDiff - crit * se,
    ciUpper: constant ? NaN : meanDiff + crit * se,
    r2: (meanDiff / se) ** 2 / ((meanDiff / se) ** 2 + df),
    ...(constant ? { warning: CONSTANT_DATA_WARNING } : {}),
  };
}
