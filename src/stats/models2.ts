/**
 * More regression models and related statistics (pure functions, no UI):
 *
 * - comparing linear regressions between data sets (slopes, then elevations),
 * - linear regression through the origin or through any fixed point,
 * - Deming regression (errors in both X and Y),
 * - Bland-Altman agreement statistics,
 * - Poisson regression (log link, optional offset),
 * - multiple linear regression with categorical predictors and interactions,
 * - goodness-of-fit diagnostics for a fitted curve (runs test, replicates
 *   test, normality of residuals),
 * - Kendall's tau-b with a confidence interval, and partial correlation,
 * - principal component analysis with Kaiser and parallel-analysis selection.
 *
 * Every function has been checked against R (see __tests__/models2.test.ts).
 */
import { mean, rank } from "./descriptive";
import { chi2Sf, fSf, logGamma, normInv, normSf, tInv, tTwoTailed } from "./distributions";
import { normalityTests, type NormalityResult } from "./extras";
import { invert, leastSquares, symmetricEigen, type Matrix } from "./linalg";
import { multipleLinearRegression, type CoefRow, type MultipleLinearResult } from "./multivar";

// ------------------------------------------------------------------ helpers

/** Keep the pairs where both values are finite numbers. */
function finitePairs(x: ReadonlyArray<number | null>, y: ReadonlyArray<number | null>): [number[], number[]] {
  const X: number[] = [];
  const Y: number[] = [];
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const a = x[i];
    const b = y[i];
    if (a != null && b != null && Number.isFinite(a) && Number.isFinite(b)) {
      X.push(a);
      Y.push(b);
    }
  }
  return [X, Y];
}

/** Least squares on the design D (no automatic intercept); throws when D is rank deficient. */
function ols(D: Matrix, y: number[]): { beta: number[]; rss: number; unscaledCov: Matrix } {
  const q = leastSquares(D, y);
  if (q.rank < (D[0]?.length ?? 0) || !q.unscaledCov) throw new Error("The model cannot be fit: the predictors are collinear.");
  return { beta: q.beta, rss: q.rss, unscaledCov: q.unscaledCov };
}

const tCrit = (confidence: number, df: number) => tInv(1 - (1 - confidence) / 2, df);

// ------------------------------------------------------------------ comparing linear regressions

export interface RegressionComparison {
  /** Per data set: separate slope and intercept. */
  separate: Array<{ slope: number; intercept: number; n: number; rss: number }>;
  /** Test of equal slopes: separate lines vs. parallel lines (= R anova(lm(y ~ x + g), lm(y ~ x * g))). */
  slopes: { f: number; dfn: number; dfd: number; p: number };
  /**
   * Test of equal elevations (intercepts) assuming parallel lines: one line vs. parallel
   * lines (= R anova(lm(y ~ x), lm(y ~ x + g)), i.e. ANCOVA). Only meaningful when the
   * slopes test is not significant; `slopesDiffer` tells.
   */
  intercepts: { f: number; dfn: number; dfd: number; p: number };
  /** Same elevation test but with the residual variance of the separate-lines model (= the 3-model R anova table). */
  interceptsVsSeparate: { f: number; dfn: number; dfd: number; p: number };
  slopesDiffer: boolean;
  /** Common slope of the parallel-lines model, with its SE. */
  pooledSlope: number;
  pooledSlopeSE: number;
  /** Intercepts of each data set in the parallel-lines model. */
  parallelIntercepts: number[];
  /** One line for all data. */
  single: { slope: number; intercept: number };
  rss: { single: number; parallel: number; separate: number };
  df: { single: number; parallel: number; separate: number };
}

/**
 * Compare the linear regressions of two or more data sets. First tests
 * whether the slopes are equal; then (assuming equal slopes) whether the
 * elevations are equal.
 */
export function compareLinearRegressions(sets: ReadonlyArray<{ x: ReadonlyArray<number | null>; y: ReadonlyArray<number | null> }>, alpha = 0.05): RegressionComparison {
  const data = sets.map((s) => finitePairs(s.x, s.y));
  const K = data.length;
  if (K < 2) throw new Error("At least two data sets are needed.");
  if (data.some(([x]) => x.length < 3)) throw new Error("Each data set needs at least three points.");
  const allX = data.flatMap(([x]) => x);
  const allY = data.flatMap(([, y]) => y);
  const g = data.flatMap(([x], k) => x.map(() => k));
  const N = allX.length;
  const separate = data.map(([x, y]) => {
    const f = ols(x.map((v) => [1, v]), y);
    return { slope: f.beta[1], intercept: f.beta[0], n: x.length, rss: f.rss };
  });
  const rssSep = separate.reduce((s, r) => s + r.rss, 0);
  const dfSep = N - 2 * K;
  const par = ols(
    allX.map((v, i) => [...Array.from({ length: K }, (_, k) => (g[i] === k ? 1 : 0)), v]),
    allY,
  );
  const dfPar = N - K - 1;
  const one = ols(allX.map((v) => [1, v]), allY);
  const dfOne = N - 2;
  const fTest = (rssSmall: number, dfSmall: number, rssBig: number, dfBig: number, denom: number, dfDen: number) => {
    const dfn = dfSmall - dfBig;
    const f = (rssSmall - rssBig) / dfn / denom;
    return { f, dfn, dfd: dfDen, p: fSf(Math.max(0, f), dfn, dfDen) };
  };
  const slopes = fTest(par.rss, dfPar, rssSep, dfSep, rssSep / dfSep, dfSep);
  const intercepts = fTest(one.rss, dfOne, par.rss, dfPar, par.rss / dfPar, dfPar);
  const interceptsVsSeparate = fTest(one.rss, dfOne, par.rss, dfPar, rssSep / dfSep, dfSep);
  return {
    separate,
    slopes,
    intercepts,
    interceptsVsSeparate,
    slopesDiffer: slopes.p < alpha,
    pooledSlope: par.beta[K],
    pooledSlopeSE: Math.sqrt((par.rss / dfPar) * par.unscaledCov[K][K]),
    parallelIntercepts: par.beta.slice(0, K),
    single: { slope: one.beta[1], intercept: one.beta[0] },
    rss: { single: one.rss, parallel: par.rss, separate: rssSep },
    df: { single: dfOne, parallel: dfPar, separate: dfSep },
  };
}

// ------------------------------------------------------------------ fixed-point regression

export interface FixedPointRegressionResult {
  slope: number;
  seSlope: number;
  slopeCI: [number, number];
  t: number;
  p: number;
  df: number;
  n: number;
  syx: number;
  /** R² about the fixed point: Σ(Ŷ−y0)² / Σ(Y−y0)² (as R's summary(lm(y ~ 0 + x)) when the point is the origin). */
  r2: number;
  /** 1 − SSres/SStot about the mean of Y; can be negative when the forced line fits worse than a horizontal line. */
  r2Centered: number;
  x0: number;
  y0: number;
  predict: (x: number) => number;
  confidenceBand: (x: number) => [number, number];
  predictionBand: (x: number) => [number, number];
}

/**
 * Linear regression forced through a fixed point (x0, y0), by default the
 * origin: Y = y0 + slope·(X − x0). Through the origin it equals R lm(y ~ 0 + x).
 */
export function linearRegressionFixedPoint(
  x: ReadonlyArray<number | null>,
  y: ReadonlyArray<number | null>,
  opts: { x0?: number; y0?: number; confidence?: number } = {},
): FixedPointRegressionResult {
  const [X, Y] = finitePairs(x, y);
  const x0 = opts.x0 ?? 0;
  const y0 = opts.y0 ?? 0;
  const n = X.length;
  if (n < 2) throw new Error("At least two points are needed.");
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    const u = X[i] - x0;
    const v = Y[i] - y0;
    sxx += u * u;
    sxy += u * v;
    syy += v * v;
  }
  const slope = sxy / sxx;
  const rss = syy - slope * sxy;
  const df = n - 1;
  const s2 = Math.max(0, rss) / df;
  const seSlope = Math.sqrt(s2 / sxx);
  const tc = tCrit(opts.confidence ?? 0.95, df);
  const t = slope / seSlope;
  const my = mean(Y);
  const sst = Y.reduce((s, v) => s + (v - my) ** 2, 0);
  const predict = (v: number) => y0 + slope * (v - x0);
  const syx = Math.sqrt(s2);
  return {
    slope,
    seSlope,
    slopeCI: [slope - tc * seSlope, slope + tc * seSlope],
    t,
    p: tTwoTailed(t, df),
    df,
    n,
    syx,
    r2: (slope * sxy) / syy,
    r2Centered: 1 - rss / sst,
    x0,
    y0,
    predict,
    confidenceBand: (v) => {
      const h = tc * seSlope * Math.abs(v - x0);
      return [predict(v) - h, predict(v) + h];
    },
    predictionBand: (v) => {
      const h = tc * syx * Math.sqrt(1 + (v - x0) ** 2 / sxx);
      return [predict(v) - h, predict(v) + h];
    },
  };
}

// ------------------------------------------------------------------ Deming regression

export interface DemingResult {
  slope: number;
  intercept: number;
  seSlope: number;
  seIntercept: number;
  slopeCI: [number, number];
  interceptCI: [number, number];
  /** Ratio of the error variances, Var(Y error) / Var(X error). */
  lambda: number;
  seMethod: "jackknife" | "analytic";
  n: number;
  df: number;
  predict: (x: number) => number;
}

function demingCore(X: number[], Y: number[], lambda: number): [number, number] {
  const mx = mean(X);
  const my = mean(Y);
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (let i = 0; i < X.length; i++) {
    sxx += (X[i] - mx) ** 2;
    syy += (Y[i] - my) ** 2;
    sxy += (X[i] - mx) * (Y[i] - my);
  }
  const d = syy - lambda * sxx;
  const slope = (d + Math.sqrt(d * d + 4 * lambda * sxy * sxy)) / (2 * sxy);
  return [slope, my - slope * mx];
}

/**
 * Deming regression (Deming 1943; Linnet 1993) for data with measurement error
 * in both X and Y. `lambda` = Var(Y error) / Var(X error) (1 = orthogonal regression).
 *
 *   slope = [Syy − λSxx + √((Syy − λSxx)² + 4λSxy²)] / (2Sxy),  intercept = Ȳ − slope·X̄.
 *
 * Standard errors: "jackknife" (leave-one-out, the default) or "analytic"
 * (Strike's large-sample approximation SE(b) = |b|·√((1 − r²)/(n − 2))/|r|,
 * SE(a) = SE(b)·√(ΣX²/n)). CIs use t with n − 2 df.
 */
export function demingRegression(
  x: ReadonlyArray<number | null>,
  y: ReadonlyArray<number | null>,
  opts: { lambda?: number; se?: "jackknife" | "analytic"; confidence?: number } = {},
): DemingResult {
  const [X, Y] = finitePairs(x, y);
  const n = X.length;
  if (n < 3) throw new Error("At least three points are needed.");
  const lambda = opts.lambda ?? 1;
  const [slope, intercept] = demingCore(X, Y, lambda);
  const seMethod = opts.se ?? "jackknife";
  let seSlope: number;
  let seIntercept: number;
  if (seMethod === "jackknife") {
    const bs: number[] = [];
    const as: number[] = [];
    for (let i = 0; i < n; i++) {
      const [b, a] = demingCore(
        X.filter((_, j) => j !== i),
        Y.filter((_, j) => j !== i),
        lambda,
      );
      bs.push(b);
      as.push(a);
    }
    const jk = (v: number[]) => {
      const m = mean(v);
      return Math.sqrt(((n - 1) / n) * v.reduce((s, q) => s + (q - m) ** 2, 0));
    };
    seSlope = jk(bs);
    seIntercept = jk(as);
  } else {
    const mx = mean(X);
    const my = mean(Y);
    let sxx = 0;
    let syy = 0;
    let sxy = 0;
    for (let i = 0; i < n; i++) {
      sxx += (X[i] - mx) ** 2;
      syy += (Y[i] - my) ** 2;
      sxy += (X[i] - mx) * (Y[i] - my);
    }
    const r = sxy / Math.sqrt(sxx * syy);
    seSlope = (Math.abs(slope) * Math.sqrt((1 - r * r) / (n - 2))) / Math.abs(r);
    seIntercept = seSlope * Math.sqrt(X.reduce((s, v) => s + v * v, 0) / n);
  }
  const df = n - 2;
  const tc = tCrit(opts.confidence ?? 0.95, df);
  return {
    slope,
    intercept,
    seSlope,
    seIntercept,
    slopeCI: [slope - tc * seSlope, slope + tc * seSlope],
    interceptCI: [intercept - tc * seIntercept, intercept + tc * seIntercept],
    lambda,
    seMethod,
    n,
    df,
    predict: (v) => intercept + slope * v,
  };
}

// ------------------------------------------------------------------ Bland-Altman

export type BlandAltmanMode = "difference" | "ratio" | "percent";

export interface BlandAltmanResult {
  mode: BlandAltmanMode;
  n: number;
  /** Per pair: the average of the two methods (X of the plot) and the difference / ratio / % difference (Y). */
  points: Array<{ average: number; value: number }>;
  bias: number;
  sd: number;
  biasCI: [number, number];
  /** Limits of agreement: bias ± z·SD (z = 1.96 for 95%). */
  lower: number;
  upper: number;
  lowerCI: [number, number];
  upperCI: [number, number];
}

/**
 * Bland-Altman agreement between two methods measuring the same samples.
 * `mode`: "difference" (A − B), "ratio" (A / B) or "percent" (100·(A − B)/mean).
 * Limits of agreement are bias ± z·SD; their confidence intervals use
 * SE = SD·√(1/n + z²/(2(n − 1))) (Bland & Altman 1999) with t(n − 1);
 * the bias CI is bias ± t·SD/√n.
 */
export function blandAltman(
  a: ReadonlyArray<number | null>,
  b: ReadonlyArray<number | null>,
  opts: { mode?: BlandAltmanMode; confidence?: number; limits?: number } = {},
): BlandAltmanResult {
  const [A, B] = finitePairs(a, b);
  const mode = opts.mode ?? "difference";
  const points = A.map((v, i) => {
    const avg = (v + B[i]) / 2;
    const value = mode === "ratio" ? v / B[i] : mode === "percent" ? (100 * (v - B[i])) / avg : v - B[i];
    return { average: avg, value };
  }).filter((p) => Number.isFinite(p.value));
  const n = points.length;
  if (n < 2) throw new Error("At least two pairs are needed.");
  const d = points.map((p) => p.value);
  const bias = mean(d);
  const sd = Math.sqrt(d.reduce((s, v) => s + (v - bias) ** 2, 0) / (n - 1));
  const z = normInv(1 - (1 - (opts.limits ?? 0.95)) / 2);
  const tc = tCrit(opts.confidence ?? 0.95, n - 1);
  const seBias = sd / Math.sqrt(n);
  const seLoa = sd * Math.sqrt(1 / n + (z * z) / (2 * (n - 1)));
  const lower = bias - z * sd;
  const upper = bias + z * sd;
  return {
    mode,
    n,
    points,
    bias,
    sd,
    biasCI: [bias - tc * seBias, bias + tc * seBias],
    lower,
    upper,
    lowerCI: [lower - tc * seLoa, lower + tc * seLoa],
    upperCI: [upper - tc * seLoa, upper + tc * seLoa],
  };
}

// ------------------------------------------------------------------ Poisson regression

export interface PoissonResult {
  coefs: CoefRow[];
  /** exp(coefficient) with Wald CI: rate ratios (the intercept row is the baseline rate). */
  rateRatios: Array<{ name: string; rr: number; ci: [number, number] }>;
  n: number;
  deviance: number;
  nullDeviance: number;
  dfResid: number;
  dfNull: number;
  /** Likelihood-ratio test of all predictors. */
  lr: { chi2: number; df: number; p: number };
  aic: number;
  logLik: number;
  /** Pearson χ² / residual df: values well above 1 suggest overdispersion. */
  dispersion: number;
  fitted: number[];
  converged: boolean;
  iterations: number;
}

/**
 * Poisson regression (log link) of counts y on an intercept plus the columns
 * of X, by iteratively reweighted least squares, as R
 * glm(y ~ X, family = poisson, offset = offset). `offset` is on the log scale
 * (e.g. log(exposure time)). CIs are Wald intervals (R confint.default).
 */
export function poissonRegression(y: number[], X: number[][], names: string[] = [], opts: { offset?: number[]; confidence?: number } = {}): PoissonResult {
  const n = y.length;
  if (y.some((v) => !(v >= 0) || !Number.isFinite(v))) throw new Error("Poisson regression needs non-negative counts.");
  const off = opts.offset ?? new Array(n).fill(0);
  const D = X.map((r) => [1, ...r]);
  const k = D[0].length;
  const irls = (Dm: Matrix) => {
    const kk = Dm[0].length;
    // start as R does: mu = y + 0.1
    let eta = y.map((v) => Math.log(v + 0.1));
    let beta = new Array(kk).fill(0);
    let dev = Infinity;
    let converged = false;
    let it = 0;
    let cov: Matrix | null = null;
    for (it = 1; it <= 100; it++) {
      const mu = eta.map(Math.exp);
      const sw = mu.map(Math.sqrt);
      const z = eta.map((e, i) => e - off[i] + (y[i] - mu[i]) / mu[i]);
      const q = leastSquares(
        Dm.map((r, i) => r.map((v) => v * sw[i])),
        z.map((v, i) => v * sw[i]),
      );
      if (q.rank < kk || !q.unscaledCov) throw new Error("The predictors are collinear.");
      beta = q.beta;
      cov = q.unscaledCov;
      eta = Dm.map((r, i) => r.reduce((s, v, j) => s + v * beta[j], 0) + off[i]);
      const d2 = poissonDeviance(y, eta.map(Math.exp));
      if (Math.abs(d2 - dev) / (Math.abs(d2) + 0.1) < 1e-10) {
        dev = d2;
        converged = true;
        break;
      }
      dev = d2;
    }
    // covariance at the final estimate
    const mu = eta.map(Math.exp);
    const info: Matrix = Array.from({ length: kk }, () => new Array(kk).fill(0));
    Dm.forEach((r, i) => {
      for (let a = 0; a < kk; a++) for (let b = 0; b < kk; b++) info[a][b] += r[a] * r[b] * mu[i];
    });
    cov = invert(info) ?? cov;
    return { beta, dev, mu, converged, it, cov: cov! };
  };
  const full = irls(D);
  const nul = irls(D.map(() => [1]));
  const zc = normInv(1 - (1 - (opts.confidence ?? 0.95)) / 2);
  const coefs = full.beta.map((b, j) => {
    const se = Math.sqrt(full.cov[j][j]);
    const z = b / se;
    return { name: j === 0 ? "Intercept" : names[j - 1] ?? `X${j}`, estimate: b, se, stat: z, p: 2 * normSf(Math.abs(z)), ci: [b - zc * se, b + zc * se] as [number, number] };
  });
  const logLik = y.reduce((s, v, i) => s + (v > 0 ? v * Math.log(full.mu[i]) : 0) - full.mu[i] - logGamma(v + 1), 0);
  const pearson = y.reduce((s, v, i) => s + (v - full.mu[i]) ** 2 / full.mu[i], 0);
  const lrChi = nul.dev - full.dev;
  return {
    coefs,
    rateRatios: coefs.map((c) => ({ name: c.name, rr: Math.exp(c.estimate), ci: [Math.exp(c.ci[0]), Math.exp(c.ci[1])] as [number, number] })),
    n,
    deviance: full.dev,
    nullDeviance: nul.dev,
    dfResid: n - k,
    dfNull: n - 1,
    lr: { chi2: lrChi, df: k - 1, p: chi2Sf(lrChi, k - 1) },
    aic: -2 * logLik + 2 * k,
    logLik,
    dispersion: pearson / (n - k),
    fitted: full.mu,
    converged: full.converged,
    iterations: full.it,
  };
}

function poissonDeviance(y: number[], mu: number[]): number {
  let d = 0;
  for (let i = 0; i < y.length; i++) d += 2 * ((y[i] > 0 ? y[i] * Math.log(y[i] / mu[i]) : 0) - (y[i] - mu[i]));
  return d;
}

// ------------------------------------------------------------------ linear model with factors and interactions

export interface PredictorSpec {
  name: string;
  /** Numbers for a numeric predictor; labels (or numbers used as labels) for a categorical one. */
  values: ReadonlyArray<number | string>;
  type: "numeric" | "categorical";
  /** Reference level of a categorical predictor (default: the first level in sorted order, as R). */
  reference?: string;
  /** Level order (default: sorted, numbers numerically, text alphabetically). */
  levels?: string[];
}

export interface DesignMatrix {
  /** Columns without the intercept (n × p). */
  X: number[][];
  /** Column names in R style: "x", "groupB", "x:groupB". */
  names: string[];
  /** For each term (main effects then interactions): its label and the design columns it owns. */
  terms: Array<{ label: string; columns: number[] }>;
}

function levelsOf(p: PredictorSpec): string[] {
  if (p.levels) return p.levels;
  const vals = Array.from(new Set(p.values.map(String)));
  const allNum = vals.every((v) => v.trim() !== "" && Number.isFinite(Number(v)));
  vals.sort((a, b) => (allNum ? Number(a) - Number(b) : a < b ? -1 : a > b ? 1 : 0));
  if (p.reference != null) {
    const i = vals.indexOf(p.reference);
    if (i > 0) vals.unshift(...vals.splice(i, 1));
  }
  return vals;
}

/**
 * Build a design matrix with treatment (dummy) coding for categorical
 * predictors and product columns for interactions, as R model.matrix.
 * `interactions` lists groups of predictor names, e.g. [["dose", "sex"]].
 */
export function buildDesign(predictors: ReadonlyArray<PredictorSpec>, interactions: ReadonlyArray<ReadonlyArray<string>> = []): DesignMatrix {
  const n = predictors[0]?.values.length ?? 0;
  const blocks = new Map<string, { names: string[]; cols: number[][] }>();
  for (const p of predictors) {
    if (p.type === "numeric") blocks.set(p.name, { names: [p.name], cols: [p.values.map((v) => Number(v))] });
    else {
      const lv = levelsOf(p);
      const vals = p.values.map(String);
      blocks.set(p.name, { names: lv.slice(1).map((l) => `${p.name}${l}`), cols: lv.slice(1).map((l) => vals.map((v) => (v === l ? 1 : 0))) });
    }
  }
  const X: number[][] = Array.from({ length: n }, () => []);
  const names: string[] = [];
  const terms: DesignMatrix["terms"] = [];
  const push = (label: string, b: { names: string[]; cols: number[][] }) => {
    const start = names.length;
    b.cols.forEach((c, j) => {
      names.push(b.names[j]);
      c.forEach((v, i) => X[i].push(v));
    });
    terms.push({ label, columns: b.cols.map((_, j) => start + j) });
  };
  for (const p of predictors) push(p.name, blocks.get(p.name)!);
  for (const inter of interactions) {
    let acc: { names: string[]; cols: number[][] } = { names: [""], cols: [new Array(n).fill(1)] };
    for (const nm of inter) {
      const b = blocks.get(nm);
      if (!b) throw new Error(`Unknown predictor in interaction: ${nm}`);
      const next: typeof acc = { names: [], cols: [] };
      // R varies the first factor fastest
      b.cols.forEach((bc, j) =>
        acc.cols.forEach((ac, i) => {
          next.names.push(acc.names[i] ? `${acc.names[i]}:${b.names[j]}` : b.names[j]);
          next.cols.push(ac.map((v, r) => v * bc[r]));
        }),
      );
      acc = next;
    }
    push(inter.join(":"), acc);
  }
  return { X, names, terms };
}

export interface LinearModelResult extends MultipleLinearResult {
  names: string[];
  /** Sequential (type I) ANOVA table, as R anova(lm(...)). */
  anova: Array<{ term: string; df: number; ss: number; ms: number; f: number; p: number }>;
}

/**
 * Multiple linear regression with numeric and categorical predictors and
 * interaction terms, as R lm(y ~ a + b + a:b). Rows with a missing value
 * (null, NaN or empty label) in y or any predictor are dropped.
 */
export function linearModel(y: ReadonlyArray<number | null>, predictors: ReadonlyArray<PredictorSpec>, interactions: ReadonlyArray<ReadonlyArray<string>> = []): LinearModelResult {
  const keep = y.map((v, i) => v != null && Number.isFinite(v) && predictors.every((p) => {
    const q = p.values[i];
    return p.type === "numeric" ? q != null && Number.isFinite(Number(q)) && String(q).trim() !== "" : q != null && String(q) !== "";
  }));
  const yy = y.filter((_, i) => keep[i]) as number[];
  const preds = predictors.map((p) => ({ ...p, values: p.values.filter((_, i) => keep[i]) }));
  const design = buildDesign(preds, interactions);
  const fit = multipleLinearRegression(yy, design.X, design.names);
  // sequential sums of squares
  const n = yy.length;
  const my = mean(yy);
  let prevRss = yy.reduce((s, v) => s + (v - my) ** 2, 0);
  const used: number[] = [];
  const s2 = fit.ssResid / fit.dfResid;
  const anova: LinearModelResult["anova"] = [];
  for (const t of design.terms) {
    used.push(...t.columns);
    const rss = ols(design.X.map((r) => [1, ...used.map((c) => r[c])]), yy).rss;
    const ss = prevRss - rss;
    const df = t.columns.length;
    const f = ss / df / s2;
    anova.push({ term: t.label, df, ss, ms: ss / df, f, p: fSf(f, df, fit.dfResid) });
    prevRss = rss;
  }
  anova.push({ term: "Residuals", df: fit.dfResid, ss: fit.ssResid, ms: s2, f: NaN, p: NaN });
  void n;
  return { ...fit, names: design.names, anova };
}

// ------------------------------------------------------------------ goodness-of-fit diagnostics

export interface RunsTestResult {
  /** Number of runs of residuals with the same sign (points exactly on the curve are skipped). */
  runs: number;
  nAbove: number;
  nBelow: number;
  expected: number;
  /** Exact probability of this few runs or fewer: a small value means the curve deviates systematically. */
  p: number;
  /** Exact two-sided P (too few or too many runs). */
  pTwoSided: number;
}

const lchoose = (n: number, k: number) => (k < 0 || k > n ? -Infinity : logGamma(n + 1) - logGamma(k + 1) - logGamma(n - k + 1));

/** Exact probability of exactly r runs with n1 and n2 elements of the two kinds. */
function runsPmf(r: number, n1: number, n2: number): number {
  const tot = lchoose(n1 + n2, n1);
  if (r % 2 === 0) {
    const m = r / 2;
    return 2 * Math.exp(lchoose(n1 - 1, m - 1) + lchoose(n2 - 1, m - 1) - tot);
  }
  const m = (r - 1) / 2;
  return Math.exp(lchoose(n1 - 1, m - 1) + lchoose(n2 - 1, m) - tot) + Math.exp(lchoose(n1 - 1, m) + lchoose(n2 - 1, m - 1) - tot);
}

/**
 * Wald-Wolfowitz runs test of residuals, in the order given (sort by X first).
 * Residuals equal to 0 are ignored. P values are exact.
 */
export function runsTest(residuals: ReadonlyArray<number>): RunsTestResult {
  const s = residuals.filter((r) => r !== 0 && Number.isFinite(r)).map((r) => r > 0);
  const n1 = s.filter((v) => v).length;
  const n2 = s.length - n1;
  let runs = s.length ? 1 : 0;
  for (let i = 1; i < s.length; i++) if (s[i] !== s[i - 1]) runs++;
  const N = n1 + n2;
  if (n1 === 0 || n2 === 0) return { runs, nAbove: n1, nBelow: n2, expected: 1, p: 1, pTwoSided: 1 };
  const maxR = 2 * Math.min(n1, n2) + (n1 === n2 ? 0 : 1);
  let lo = 0;
  let hi = 0;
  for (let r = 2; r <= maxR; r++) {
    const pr = runsPmf(r, n1, n2);
    if (r <= runs) lo += pr;
    if (r >= runs) hi += pr;
  }
  return { runs, nAbove: n1, nBelow: n2, expected: 1 + (2 * n1 * n2) / N, p: Math.min(1, lo), pTwoSided: Math.min(1, 2 * Math.min(lo, hi)) };
}

export interface ReplicatesTestResult {
  ssPureError: number;
  dfPureError: number;
  ssLackOfFit: number;
  dfLackOfFit: number;
  f: number;
  p: number;
}

/**
 * Replicates (lack-of-fit) test: compares the scatter of the points around
 * the curve with the scatter among replicates at the same X. Needs replicate
 * Y values. `nParams` is the number of fitted (free) parameters. Matches R
 * anova(lm(y ~ x), lm(y ~ factor(x))) for a straight line. Returns null when
 * there are no replicates or too few distinct X values.
 */
export function replicatesTest(x: ReadonlyArray<number>, y: ReadonlyArray<number>, fitted: ReadonlyArray<number>, nParams: number): ReplicatesTestResult | null {
  const groups = new Map<number, number[]>();
  let ssRes = 0;
  let n = 0;
  for (let i = 0; i < x.length; i++) {
    if (!Number.isFinite(x[i]) || !Number.isFinite(y[i])) continue;
    const g = groups.get(x[i]) ?? [];
    g.push(y[i]);
    groups.set(x[i], g);
    ssRes += (y[i] - fitted[i]) ** 2;
    n++;
  }
  const G = groups.size;
  const dfPe = n - G;
  const dfLof = G - nParams;
  if (dfPe < 1 || dfLof < 1) return null;
  let ssPe = 0;
  for (const g of groups.values()) {
    const m = mean(g);
    for (const v of g) ssPe += (v - m) ** 2;
  }
  const ssLof = Math.max(0, ssRes - ssPe);
  const f = ssLof / dfLof / (ssPe / dfPe);
  return { ssPureError: ssPe, dfPureError: dfPe, ssLackOfFit: ssLof, dfLackOfFit: dfLof, f, p: fSf(f, dfLof, dfPe) };
}

export interface FitDiagnostics {
  runs: RunsTestResult;
  replicates: ReplicatesTestResult | null;
  normality: NormalityResult[];
}

/** Runs test (residuals sorted by X), replicates test and normality tests of the residuals of any fit. */
export function fitDiagnostics(x: ReadonlyArray<number>, y: ReadonlyArray<number>, fitted: ReadonlyArray<number>, nParams: number): FitDiagnostics {
  const idx = x.map((_, i) => i).filter((i) => Number.isFinite(x[i]) && Number.isFinite(y[i]) && Number.isFinite(fitted[i]));
  idx.sort((a, b) => x[a] - x[b] || a - b);
  const res = idx.map((i) => y[i] - fitted[i]);
  return { runs: runsTest(res), replicates: replicatesTest(x, y, fitted, nParams), normality: normalityTests(res) };
}

// ------------------------------------------------------------------ Kendall's tau and partial correlation

export interface KendallResult {
  /** Kendall's tau-b (ties corrected). */
  tau: number;
  /** S = concordant − discordant pairs. */
  s: number;
  n: number;
  /** Exact (no ties and n < 50, as R) or normal approximation with tie-corrected variance. */
  p: number;
  pMethod: "exact" | "normal approximation";
  z?: number;
  /** Fisher-z CI with variance 0.437/(n − 4) (Fieller, Hartley & Pearson 1957). */
  ci: [number, number];
}

const kendallCache = new Map<number, Float64Array>();
/** Number of permutations of n with k inversions (R's ckendall), for all k. */
function kendallCounts(n: number): Float64Array {
  const hit = kendallCache.get(n);
  if (hit) return hit;
  let c = new Float64Array([1]);
  for (let m = 2; m <= n; m++) {
    const max = (m * (m - 1)) / 2;
    const next = new Float64Array(max + 1);
    for (let k = 0; k <= max; k++) {
      let s = 0;
      for (let i = 0; i <= Math.min(k, m - 1); i++) if (k - i < c.length) s += c[k - i];
      next[k] = s;
    }
    c = next;
  }
  kendallCache.set(n, c);
  return c;
}

/** Kendall's rank correlation tau-b, as R cor.test(x, y, method = "kendall"). */
export function kendallTau(x: ReadonlyArray<number | null>, y: ReadonlyArray<number | null>, confidence = 0.95): KendallResult {
  const [X, Y] = finitePairs(x, y);
  const n = X.length;
  if (n < 3) throw new Error("At least three pairs are needed.");
  let s = 0;
  let tx = 0;
  let ty = 0;
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) {
      const a = Math.sign(X[i] - X[j]);
      const b = Math.sign(Y[i] - Y[j]);
      s += a * b;
      if (a === 0) tx++;
      if (b === 0) ty++;
    }
  const n0 = (n * (n - 1)) / 2;
  const tau = s / Math.sqrt((n0 - tx) * (n0 - ty));
  const ties = tx > 0 || ty > 0;
  let p: number;
  let z: number | undefined;
  let pMethod: KendallResult["pMethod"];
  if (!ties && n < 50) {
    const counts = kendallCounts(n);
    const total = counts.reduce((a, b) => a + b, 0);
    const q = Math.round((tau + 1) * n0 / 2); // concordant pairs
    const cdf = (k: number) => {
      let t = 0;
      for (let i = 0; i <= Math.min(k, counts.length - 1); i++) t += counts[i];
      return t / total;
    };
    p = q > n0 / 2 ? 1 - cdf(q - 1) : cdf(q);
    p = Math.min(1, 2 * p);
    pMethod = "exact";
  } else {
    const tieSums = (v: number[]) => {
      const g = rank(v).tieGroups.filter((t) => t > 1);
      return {
        a: g.reduce((acc, t) => acc + t * (t - 1) * (2 * t + 5), 0),
        b: g.reduce((acc, t) => acc + t * (t - 1) * (t - 2), 0),
        c: g.reduce((acc, t) => acc + t * (t - 1), 0),
      };
    };
    const u = tieSums(X);
    const v = tieSums(Y);
    const varS = (n * (n - 1) * (2 * n + 5) - u.a - v.a) / 18 + (u.b * v.b) / (9 * n * (n - 1) * (n - 2)) + (u.c * v.c) / (2 * n * (n - 1));
    z = s / Math.sqrt(varS);
    p = 2 * normSf(Math.abs(z));
    pMethod = "normal approximation";
  }
  const zt = Math.atanh(tau);
  const half = normInv(1 - (1 - confidence) / 2) * Math.sqrt(0.437 / (n - 4));
  return { tau, s, n, p, pMethod, z, ci: n > 4 ? [Math.tanh(zt - half), Math.tanh(zt + half)] : [NaN, NaN] };
}

export interface PartialCorrelationResult {
  r: number;
  t: number;
  df: number;
  p: number;
  ci: [number, number];
  n: number;
  /** Number of variables controlled for. */
  k: number;
}

/**
 * Partial (Pearson) correlation of x and y controlling for the columns of Z
 * (each Z[j] is one variable): the correlation of the residuals of x and y
 * after regressing each on Z. t test with n − 2 − k df; Fisher-z CI with
 * SE = 1/√(n − 3 − k). Rows with any missing value are dropped.
 */
export function partialCorrelation(x: ReadonlyArray<number | null>, y: ReadonlyArray<number | null>, Z: ReadonlyArray<ReadonlyArray<number | null>>, confidence = 0.95): PartialCorrelationResult {
  const ok = (v: number | null | undefined): v is number => v != null && Number.isFinite(v);
  const idx = x.map((_, i) => i).filter((i) => ok(x[i]) && ok(y[i]) && Z.every((z) => ok(z[i])));
  const n = idx.length;
  const k = Z.length;
  const D = idx.map((i) => [1, ...Z.map((z) => z[i] as number)]);
  const resid = (v: ReadonlyArray<number | null>) => {
    const yy = idx.map((i) => v[i] as number);
    const b = ols(D, yy).beta;
    return yy.map((q, r) => q - D[r].reduce((s, d, j) => s + d * b[j], 0));
  };
  const ex = resid(x);
  const ey = resid(y);
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += ex[i] * ey[i];
    sxx += ex[i] * ex[i];
    syy += ey[i] * ey[i];
  }
  const r = Math.max(-1, Math.min(1, sxy / Math.sqrt(sxx * syy)));
  const df = n - 2 - k;
  const t = r * Math.sqrt(df / (1 - r * r));
  const zc = normInv(1 - (1 - confidence) / 2) / Math.sqrt(n - 3 - k);
  const z = Math.atanh(r);
  return { r, t, df, p: tTwoTailed(t, df), ci: [Math.tanh(z - zc), Math.tanh(z + zc)], n, k };
}

// ------------------------------------------------------------------ principal component analysis

export interface PcaResult {
  /** Variances of the components (eigenvalues), largest first; = R prcomp(...)$sdev². */
  eigenvalues: number[];
  sdev: number[];
  /** Percent of the total variance explained by each component, and cumulative. */
  percent: number[];
  cumulative: number[];
  /** loadings[j][k]: weight of variable j in component k (= R $rotation; signs fixed so the largest |weight| is positive). */
  loadings: number[][];
  /** scores[i][k]: row i on component k (= R $x with the same signs). */
  scores: number[][];
  center: number[];
  scale: number[] | null;
  n: number;
  /** Components kept by the Kaiser rule (eigenvalue above the average eigenvalue, i.e. > 1 when standardised). */
  kaiser: number;
  /** Horn's parallel analysis (eigenvalues of random normal data of the same size), when requested. */
  parallel?: { mean: number[]; percentile95: number[]; retain: number; iterations: number };
}

/** Small seeded PRNG (mulberry32) so results are reproducible. */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function covarianceEigen(rows: number[][], standardize: boolean) {
  const n = rows.length;
  const p = rows[0].length;
  const center = Array.from({ length: p }, (_, j) => rows.reduce((s, r) => s + r[j], 0) / n);
  const sds = Array.from({ length: p }, (_, j) => Math.sqrt(rows.reduce((s, r) => s + (r[j] - center[j]) ** 2, 0) / (n - 1)));
  const Z = rows.map((r) => r.map((v, j) => (v - center[j]) / (standardize ? sds[j] : 1)));
  const C: Matrix = Array.from({ length: p }, (_, a) => Array.from({ length: p }, (_, b) => Z.reduce((s, r) => s + r[a] * r[b], 0) / (n - 1)));
  return { center, sds, Z, eig: symmetricEigen(C) };
}

/**
 * Principal component analysis of the rows (observations) × columns
 * (variables), as R prcomp(data, scale. = standardize). Rows with a missing
 * value are dropped. Pass `parallel` to run Horn's parallel analysis with
 * that many random data sets (seeded, so the result is reproducible).
 */
export function pca(data: ReadonlyArray<ReadonlyArray<number | null>>, opts: { standardize?: boolean; parallel?: number; seed?: number } = {}): PcaResult {
  const rows = data.filter((r) => r.every((v) => v != null && Number.isFinite(v))) as number[][];
  const n = rows.length;
  const p = rows[0]?.length ?? 0;
  if (n < 2 || p < 1) throw new Error("PCA needs at least two complete rows.");
  const standardize = opts.standardize ?? true;
  const { center, sds, Z, eig } = covarianceEigen(rows, standardize);
  if (standardize && sds.some((s) => !(s > 0))) throw new Error("A variable is constant, so it cannot be standardised.");
  const m = Math.min(p, n - 1);
  const eigenvalues = eig.values.slice(0, m).map((v) => Math.max(0, v));
  const loadings = eig.vectors.map((r) => r.slice(0, m));
  for (let k = 0; k < m; k++) {
    let big = 0;
    for (let j = 0; j < p; j++) if (Math.abs(loadings[j][k]) > Math.abs(loadings[big][k]) + 1e-12) big = j;
    if (loadings[big][k] < 0) for (let j = 0; j < p; j++) loadings[j][k] = -loadings[j][k];
  }
  const scores = Z.map((r) => Array.from({ length: m }, (_, k) => r.reduce((s, v, j) => s + v * loadings[j][k], 0)));
  const total = eig.values.reduce((s, v) => s + Math.max(0, v), 0);
  const percent = eigenvalues.map((v) => (100 * v) / total);
  let acc = 0;
  const cumulative = percent.map((v) => (acc += v));
  const avg = total / p;
  let kaiser = 0;
  while (kaiser < m && eigenvalues[kaiser] > avg) kaiser++;
  const res: PcaResult = { eigenvalues, sdev: eigenvalues.map(Math.sqrt), percent, cumulative, loadings, scores, center, scale: standardize ? sds : null, n, kaiser };
  if (opts.parallel && opts.parallel > 0) {
    const iters = Math.floor(opts.parallel);
    const rnd = mulberry32(opts.seed ?? 12345);
    const normal = () => {
      const u = 1 - rnd();
      const v = rnd();
      return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
    };
    const sims: number[][] = [];
    for (let it = 0; it < iters; it++) {
      const R = Array.from({ length: n }, () => Array.from({ length: p }, normal));
      const e = covarianceEigen(R, standardize).eig.values;
      // compare like with like: unstandardised data are compared on the scale of the average variance
      sims.push(e.slice(0, m).map((v) => (standardize ? v : v * avg)));
    }
    const meanE = Array.from({ length: m }, (_, k) => sims.reduce((s, e) => s + e[k], 0) / iters);
    const p95 = Array.from({ length: m }, (_, k) => {
      const s = sims.map((e) => e[k]).sort((a, b) => a - b);
      return s[Math.min(iters - 1, Math.ceil(0.95 * iters) - 1)];
    });
    let retain = 0;
    while (retain < m && eigenvalues[retain] > p95[retain]) retain++;
    res.parallel = { mean: meanE, percentile95: p95, retain, iterations: iters };
  }
  return res;
}
