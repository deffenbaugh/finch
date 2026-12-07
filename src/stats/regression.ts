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
  return sxy / Math.sqrt(sxx * syy);
}

export function pearson(x: ReadonlyArray<number | null>, y: ReadonlyArray<number | null>, confidence = 0.95): CorrelationResult {
  const [X, Y] = pairs(x, y);
  const n = X.length;
  const r = pearsonCore(X, Y);
  const df = n - 2;
  const t = r * Math.sqrt(df / (1 - r * r));
  const z = Math.atanh(r);
  const zc = normInv(1 - (1 - confidence) / 2) / Math.sqrt(n - 3);
  return { method: "pearson", r, r2: r * r, t, df, p: tTwoTailed(t, df), ciLower: Math.tanh(z - zc), ciUpper: Math.tanh(z + zc), n };
}

export function spearman(x: ReadonlyArray<number | null>, y: ReadonlyArray<number | null>, confidence = 0.95): CorrelationResult {
  const [X, Y] = pairs(x, y);
  const n = X.length;
  const r = pearsonCore(rank(X).ranks, rank(Y).ranks);
  const df = n - 2;
  const t = r * Math.sqrt(df / (1 - r * r));
  // CI via Fisher z with Bonett–Wright variance (1 + r²/2)/(n - 3)
  const z = Math.atanh(r);
  const zc = normInv(1 - (1 - confidence) / 2) * Math.sqrt((1 + (r * r) / 2) / (n - 3));
  return { method: "spearman", r, r2: r * r, t, df, p: tTwoTailed(t, df), ciLower: Math.tanh(z - zc), ciUpper: Math.tanh(z + zc), n };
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
    r2: ssReg / syy,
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
