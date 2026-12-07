/**
 * Multiple-variable models: multiple linear regression (as R's lm), multiple
 * logistic regression (as R's glm(family = binomial)) and correlation matrices.
 */
import { chi2Sf, fSf, normInv, normSf, tInv, tTwoTailed } from "./distributions";
import { invert, leastSquares, type Matrix } from "./linalg";
import { pearson, spearman } from "./regression";

export interface CoefRow {
  name: string;
  estimate: number;
  se: number;
  stat: number;
  p: number;
  ci: [number, number];
}

export interface MultipleLinearResult {
  coefs: CoefRow[];
  vif: number[];
  n: number;
  p: number;
  dfResid: number;
  ssResid: number;
  ssTotal: number;
  ssReg: number;
  r2: number;
  adjR2: number;
  sigma: number;
  f: number;
  pF: number;
  aicc: number;
  fitted: number[];
  residuals: number[];
}

const mv = (A: Matrix, v: number[]) => A.map((r) => r.reduce((s, x, j) => s + x * v[j], 0));

/** OLS of y on an intercept plus the columns of X (n × p). */
export function multipleLinearRegression(y: number[], X: number[][], names: string[] = []): MultipleLinearResult {
  const n = y.length;
  const p = X[0]?.length ?? 0;
  const k = p + 1;
  if (n <= k) throw new Error("Too few observations for the number of variables.");
  // Householder QR on the column-centered design (as R lm, numerically stable
  // even when X values are large relative to their spread), with a rank check.
  const centers = Array.from({ length: p }, (_, j) => X.reduce((s, r) => s + r[j], 0) / n);
  const Dc = X.map((r) => [1, ...r.map((v, j) => v - centers[j])]);
  const qr = leastSquares(Dc, y);
  if (qr.rank < k || !qr.unscaledCov) throw new Error("The X variables are collinear (one is a combination of the others).");
  // Back-transform to the original X: β = T βc with T = [[1, −m'], [0, I]]
  const T: Matrix = Array.from({ length: k }, (_, i) => Array.from({ length: k }, (_, j) => (i === j ? 1 : i === 0 ? -centers[j - 1] : 0)));
  const beta = mv(T, qr.beta);
  const Cc = qr.unscaledCov;
  const inv: Matrix = T.map((ti) => T.map((tj) => ti.reduce((s, a, r) => s + a * Cc[r].reduce((s2, c, q) => s2 + c * tj[q], 0), 0)));
  const fitted = Dc.map((r) => r.reduce((s, v, j) => s + v * qr.beta[j], 0));
  const residuals = y.map((v, i) => v - fitted[i]);
  const ssResid = residuals.reduce((s, r) => s + r * r, 0);
  const my = y.reduce((s, v) => s + v, 0) / n;
  const ssTotal = y.reduce((s, v) => s + (v - my) ** 2, 0);
  const dfResid = n - k;
  const s2 = ssResid / dfResid;
  const tc = tInv(0.975, dfResid);
  const coefs = beta.map((b, j) => {
    const se = Math.sqrt(s2 * inv[j][j]);
    const t = b / se;
    return { name: j === 0 ? "Intercept" : names[j - 1] ?? `X${j}`, estimate: b, se, stat: t, p: tTwoTailed(t, dfResid), ci: [b - tc * se, b + tc * se] as [number, number] };
  });
  // VIF_j = 1 / (1 - R²_j) from regressing X_j on the other X's
  const vif = Array.from({ length: p }, (_, j) => {
    if (p < 2) return 1;
    const yj = X.map((r) => r[j]);
    const others = X.map((r) => r.filter((_, c) => c !== j));
    try {
      const r = multipleLinearRegression(yj, others);
      return 1 / (1 - r.r2);
    } catch {
      return Infinity;
    }
  });
  const ssReg = ssTotal - ssResid;
  const f = p > 0 ? ssReg / p / s2 : NaN;
  const kk = k + 1; // + sigma
  const aic = n * Math.log(ssResid / n) + 2 * kk;
  return {
    coefs,
    vif,
    n,
    p,
    dfResid,
    ssResid,
    ssTotal,
    ssReg,
    r2: 1 - ssResid / ssTotal,
    adjR2: 1 - (ssResid / dfResid) / (ssTotal / (n - 1)),
    sigma: Math.sqrt(s2),
    f,
    pF: p > 0 ? fSf(f, p, dfResid) : NaN,
    aicc: aic + (2 * kk * (kk + 1)) / (n - kk - 1),
    fitted,
    residuals,
  };
}

export interface LogisticResult {
  coefs: CoefRow[];
  oddsRatios: Array<{ name: string; or: number; ci: [number, number] }>;
  n: number;
  events: number;
  deviance: number;
  nullDeviance: number;
  lr: { chi2: number; df: number; p: number };
  aic: number;
  mcFaddenR2: number;
  tjurR2: number;
  /** Area under the ROC curve of the fitted probabilities. */
  auc: number;
  /** Classification at a 0.5 cutoff. */
  classification: { tp: number; fp: number; tn: number; fn: number };
  hosmerLemeshow: { chi2: number; df: number; p: number } | null;
  probabilities: number[];
  converged: boolean;
  separation: boolean;
}

/** Logistic regression (IRLS) of a 0/1 outcome on an intercept plus the columns of X. */
export function logisticRegression(y: number[], X: number[][], names: string[] = []): LogisticResult {
  const n = y.length;
  const p = X[0]?.length ?? 0;
  const D = X.map((r) => [1, ...r]);
  const k = p + 1;
  const ybar = y.reduce((s, v) => s + v, 0) / n;
  if (ybar === 0 || ybar === 1) throw new Error("The outcome must contain both 0 and 1 values.");
  let beta = new Array(k).fill(0);
  beta[0] = Math.log(ybar / (1 - ybar));
  const devOf = (b: number[]) => {
    let d = 0;
    D.forEach((r, i) => {
      const eta = r.reduce((s, v, j) => s + v * b[j], 0);
      const mu = 1 / (1 + Math.exp(-eta));
      d += -2 * (y[i] ? Math.log(Math.max(mu, 1e-300)) : Math.log(Math.max(1 - mu, 1e-300)));
    });
    return d;
  };
  let dev = devOf(beta);
  let converged = false;
  let info: Matrix = [];
  for (let it = 0; it < 100; it++) {
    const W: number[] = [];
    const U = new Array(k).fill(0);
    D.forEach((r, i) => {
      const eta = r.reduce((s, v, j) => s + v * beta[j], 0);
      const mu = 1 / (1 + Math.exp(-eta));
      W.push(mu * (1 - mu));
      r.forEach((v, j) => (U[j] += v * (y[i] - mu)));
    });
    info = Array.from({ length: k }, () => new Array(k).fill(0));
    D.forEach((r, i) => {
      for (let a = 0; a < k; a++) for (let b = 0; b < k; b++) info[a][b] += r[a] * r[b] * W[i];
    });
    const inv = invert(info);
    if (!inv) break;
    const step = mv(inv, U);
    let next = beta.map((b, j) => b + step[j]);
    let d2 = devOf(next);
    let h = 0;
    while (d2 > dev + 1e-12 && h < 30) {
      h++;
      next = beta.map((b, j) => b + step[j] / 2 ** h);
      d2 = devOf(next);
    }
    const done = Math.abs(d2 - dev) / (Math.abs(d2) + 0.1) < 1e-10;
    beta = next;
    dev = d2;
    if (done) {
      converged = true;
      break;
    }
  }
  // final information at the solution
  const probabilities = D.map((r) => 1 / (1 + Math.exp(-r.reduce((s, v, j) => s + v * beta[j], 0))));
  info = Array.from({ length: k }, () => new Array(k).fill(0));
  D.forEach((r, i) => {
    const w = probabilities[i] * (1 - probabilities[i]);
    for (let a = 0; a < k; a++) for (let b = 0; b < k; b++) info[a][b] += r[a] * r[b] * w;
  });
  const V = invert(info) ?? info.map((r) => r.map(() => NaN));
  const z975 = normInv(0.975);
  const coefs = beta.map((b, j) => {
    const se = Math.sqrt(V[j][j]);
    const z = b / se;
    return { name: j === 0 ? "Intercept" : names[j - 1] ?? `X${j}`, estimate: b, se, stat: z, p: 2 * normSf(Math.abs(z)), ci: [b - z975 * se, b + z975 * se] as [number, number] };
  });
  const nullDeviance = -2 * n * (ybar * Math.log(ybar) + (1 - ybar) * Math.log(1 - ybar));
  const lrChi = nullDeviance - dev;
  // AUC (Mann-Whitney on fitted probabilities)
  const pos = probabilities.filter((_, i) => y[i] === 1);
  const neg = probabilities.filter((_, i) => y[i] === 0);
  let wins = 0;
  for (const a of pos) for (const b of neg) wins += a > b ? 1 : a === b ? 0.5 : 0;
  const cls = { tp: 0, fp: 0, tn: 0, fn: 0 };
  probabilities.forEach((pr, i) => {
    if (pr >= 0.5) y[i] ? cls.tp++ : cls.fp++;
    else y[i] ? cls.fn++ : cls.tn++;
  });
  const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length;
  const separation = probabilities.every((pr, i) => (y[i] ? pr > 1 - 1e-8 : pr < 1e-8)) || coefs.some((c) => Math.abs(c.estimate) > 15 && c.se > 100);
  return {
    coefs,
    oddsRatios: coefs.map((c) => ({ name: c.name, or: Math.exp(c.estimate), ci: [Math.exp(c.ci[0]), Math.exp(c.ci[1])] as [number, number] })),
    n,
    events: pos.length,
    deviance: dev,
    nullDeviance,
    lr: { chi2: lrChi, df: p, p: chi2Sf(lrChi, p) },
    aic: dev + 2 * k,
    mcFaddenR2: 1 - dev / nullDeviance,
    tjurR2: mean(pos) - mean(neg),
    auc: wins / (pos.length * neg.length),
    classification: cls,
    hosmerLemeshow: hosmerLemeshow(y, probabilities),
    probabilities,
    converged,
    separation,
  };
}

/** Hosmer-Lemeshow goodness of fit with (up to) 10 groups of fitted probability. */
function hosmerLemeshow(y: number[], pr: number[], g = 10): { chi2: number; df: number; p: number } | null {
  const n = y.length;
  if (n < 2 * g) return null;
  const idx = pr.map((_, i) => i).sort((a, b) => pr[a] - pr[b]);
  let chi2 = 0;
  let groups = 0;
  for (let q = 0; q < g; q++) {
    const lo = Math.floor((q * n) / g);
    const hi = Math.floor(((q + 1) * n) / g);
    if (hi <= lo) continue;
    let obs = 0;
    let exp = 0;
    for (let k = lo; k < hi; k++) {
      obs += y[idx[k]];
      exp += pr[idx[k]];
    }
    const m = hi - lo;
    if (exp > 0 && exp < m) chi2 += (obs - exp) ** 2 / (exp * (1 - exp / m));
    groups++;
  }
  const df = groups - 2;
  return df > 0 ? { chi2, df, p: chi2Sf(chi2, df) } : null;
}

export interface CorrMatrix {
  r: number[][];
  p: number[][];
  n: number[][];
}

/** Pairwise correlation matrix (each pair uses the rows where both values exist). */
export function correlationMatrix(cols: Array<Array<number | null>>, method: "pearson" | "spearman" = "pearson"): CorrMatrix {
  const k = cols.length;
  const fn = method === "pearson" ? pearson : spearman;
  const r = Array.from({ length: k }, () => new Array(k).fill(1));
  const p = Array.from({ length: k }, () => new Array(k).fill(0));
  const n = Array.from({ length: k }, () => new Array(k).fill(0));
  for (let a = 0; a < k; a++) {
    n[a][a] = cols[a].filter((v) => v != null && Number.isFinite(v)).length;
    for (let b = a + 1; b < k; b++) {
      const xs: number[] = [];
      const ys: number[] = [];
      const len = Math.max(cols[a].length, cols[b].length);
      for (let i = 0; i < len; i++) {
        const x = cols[a][i];
        const y = cols[b][i];
        if (x != null && y != null && Number.isFinite(x) && Number.isFinite(y)) {
          xs.push(x);
          ys.push(y);
        }
      }
      const c = xs.length >= 3 ? fn(xs, ys) : null;
      r[a][b] = r[b][a] = c ? c.r : NaN;
      p[a][b] = p[b][a] = c ? c.p : NaN;
      n[a][b] = n[b][a] = xs.length;
    }
  }
  return { r, p, n };
}
