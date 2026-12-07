/**
 * Extra column statistics (the geometric mean is in describe()): harmonic mean, coefficient of variation, sample
 * skewness and kurtosis, an exact confidence interval for the median, and a
 * lognormality test.
 */
import { clean, mean, sortedCopy, variance } from "./descriptive";
import { logGamma } from "./distributions";
import { normalityTests, type NormalityResult } from "./extras";

/** Harmonic mean n / Σ(1/x); NaN unless every value is positive. */
export function harmonicMean(values: ReadonlyArray<number | null | undefined>): number {
  const x = clean(values);
  if (!x.length || x.some((v) => !(v > 0))) return NaN;
  return x.length / x.reduce((s, v) => s + 1 / v, 0);
}

/** Coefficient of variation SD / mean (as a fraction; multiply by 100 for %), with the n − 1 SD. */
export function coefficientOfVariation(values: ReadonlyArray<number | null | undefined>): number {
  const x = clean(values);
  return Math.sqrt(variance(x)) / mean(x);
}

/**
 * Sample skewness G1 and excess kurtosis G2 with the usual small-sample
 * corrections (the estimators of SAS/SPSS/Excel; R e1071::skewness/kurtosis type = 2):
 *   g1 = m3 / m2^1.5, g2 = m4 / m2² − 3 (m_k = central moments with divisor n)
 *   G1 = g1 · sqrt(n(n−1)) / (n−2)                       (n ≥ 3)
 *   G2 = ((n+1) g2 + 6) (n−1) / ((n−2)(n−3))              (n ≥ 4)
 * A normal distribution has skewness 0 and (excess) kurtosis 0.
 */
export function skewnessKurtosis(values: ReadonlyArray<number | null | undefined>): { skewness: number; kurtosis: number } {
  const x = clean(values);
  const n = x.length;
  const m = mean(x);
  let m2 = 0;
  let m3 = 0;
  let m4 = 0;
  for (const v of x) {
    const d = v - m;
    m2 += d * d;
    m3 += d * d * d;
    m4 += d * d * d * d;
  }
  m2 /= n;
  m3 /= n;
  m4 /= n;
  const g1 = m3 / m2 ** 1.5;
  const g2 = m4 / (m2 * m2) - 3;
  return {
    skewness: n >= 3 && m2 > 0 ? (g1 * Math.sqrt(n * (n - 1))) / (n - 2) : NaN,
    kurtosis: n >= 4 && m2 > 0 ? (((n + 1) * g2 + 6) * (n - 1)) / ((n - 2) * (n - 3)) : NaN,
  };
}

/** P(X ≤ k) for X ~ Binomial(n, 1/2). */
function pbinomHalf(k: number, n: number): number {
  if (k < 0) return 0;
  if (k >= n) return 1;
  let s = 0;
  for (let i = 0; i <= k; i++) s += Math.exp(logGamma(n + 1) - logGamma(i + 1) - logGamma(n - i + 1) - n * Math.LN2);
  return Math.min(1, s);
}

export interface MedianCI {
  median: number;
  lower: number;
  upper: number;
  /** 1-based ranks of the order statistics used as limits. */
  lowerRank: number;
  upperRank: number;
  /** Requested confidence level. */
  confidence: number;
  /** Actual coverage 1 − 2 P(B ≤ lowerRank − 1), B ~ Binomial(n, ½); at least the requested level. NaN when n is too small. */
  actualConfidence: number;
}

/**
 * Distribution-free CI of the median from order statistics (exact binomial
 * method): [x₍ₗ₎, x₍ₙ₊₁₋ₗ₎] with l the largest rank such that P(B ≤ l − 1) ≤ α/2.
 * With too few values for the requested level (n < 6 for 95%), the limits are NaN.
 */
export function medianCI(values: ReadonlyArray<number | null | undefined>, confidence = 0.95): MedianCI {
  const s = sortedCopy(clean(values));
  const n = s.length;
  const med = n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : NaN;
  const half = (1 - confidence) / 2;
  let l = 0;
  for (let k = 1; k <= Math.floor((n + 1) / 2); k++) {
    if (pbinomHalf(k - 1, n) <= half + 1e-12) l = k;
    else break;
  }
  if (l === 0) return { median: med, lower: NaN, upper: NaN, lowerRank: NaN, upperRank: NaN, confidence, actualConfidence: NaN };
  return {
    median: med,
    lower: s[l - 1],
    upper: s[n - l],
    lowerRank: l,
    upperRank: n + 1 - l,
    confidence,
    actualConfidence: 1 - 2 * pbinomHalf(l - 1, n),
  };
}

export interface LognormalityResult {
  n: number;
  /** False (and everything else NaN / empty) when a value is ≤ 0 or n < 3. */
  ok: boolean;
  /** Normality tests on the logarithms of the values (a lognormal sample passes these). */
  logTests: NormalityResult[];
  /** Normality tests on the values themselves, for comparison. */
  rawTests: NormalityResult[];
  /** Maximized log-likelihood under a normal model (MLE, SD with divisor n). */
  logLikNormal: number;
  /** Maximized log-likelihood under a lognormal model. */
  logLikLognormal: number;
  /** Likelihood ratio L(lognormal) / L(normal). Both models have two parameters. */
  likelihoodRatio: number;
  /** Relative likelihood that the data came from the lognormal rather than the normal model: LR / (1 + LR). */
  probLognormal: number;
}

function normalLogLik(x: number[]): number {
  const n = x.length;
  const m = mean(x);
  const ss = x.reduce((s, v) => s + (v - m) ** 2, 0);
  return (-n / 2) * (Math.log((2 * Math.PI * ss) / n) + 1);
}

/** Lognormality test: normality tests on log(values) plus a likelihood comparison of the normal and lognormal models. */
export function lognormalityTest(values: ReadonlyArray<number | null | undefined>): LognormalityResult {
  const x = clean(values);
  const n = x.length;
  if (n < 3 || x.some((v) => !(v > 0)))
    return { n, ok: false, logTests: [], rawTests: [], logLikNormal: NaN, logLikLognormal: NaN, likelihoodRatio: NaN, probLognormal: NaN };
  const logs = x.map(Math.log);
  const llN = normalLogLik(x);
  const llLN = normalLogLik(logs) - logs.reduce((s, v) => s + v, 0);
  const diff = llLN - llN;
  return {
    n,
    ok: true,
    logTests: normalityTests(logs),
    rawTests: normalityTests(x),
    logLikNormal: llN,
    logLikLognormal: llLN,
    likelihoodRatio: Math.exp(diff),
    probLognormal: diff > 0 ? 1 / (1 + Math.exp(-diff)) : Math.exp(diff) / (1 + Math.exp(diff)),
  };
}
