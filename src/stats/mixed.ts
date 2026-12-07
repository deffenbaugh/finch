/**
 * Linear mixed-effects model with one random intercept (e.g. subject or
 * nested replicate), fit by REML. Used for nested t tests / nested ANOVA and
 * for repeated-measures designs with missing values ("mixed-effects
 * analysis"). Denominator degrees of freedom use the Satterthwaite
 * approximation (single- and multi-df, as in lmerTest).
 */
import { chi2Sf, fSf, tInv, tTwoTailed } from "./distributions";
import type { Matrix } from "./linalg";

function cholesky(A: Matrix): Matrix | null {
  const n = A.length;
  const L: Matrix = Array.from({ length: n }, () => new Array(n).fill(0));
  for (let i = 0; i < n; i++)
    for (let j = 0; j <= i; j++) {
      let s = A[i][j];
      for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k];
      if (i === j) {
        if (!(s > 1e-12 * Math.max(1, Math.abs(A[i][i])))) return null;
        L[i][i] = Math.sqrt(s);
      } else L[i][j] = s / L[j][j];
    }
  return L;
}

function cholInverse(L: Matrix): Matrix {
  const n = L.length;
  // inverse of L
  const Li: Matrix = Array.from({ length: n }, () => new Array(n).fill(0));
  for (let i = 0; i < n; i++) {
    Li[i][i] = 1 / L[i][i];
    for (let j = 0; j < i; j++) {
      let s = 0;
      for (let k = j; k < i; k++) s -= L[i][k] * Li[k][j];
      Li[i][j] = s / L[i][i];
    }
  }
  const out: Matrix = Array.from({ length: n }, () => new Array(n).fill(0));
  for (let i = 0; i < n; i++)
    for (let j = 0; j <= i; j++) {
      let s = 0;
      for (let k = i; k < n; k++) s += Li[k][i] * Li[k][j];
      out[i][j] = out[j][i] = s;
    }
  return out;
}

function symInvert(A: Matrix): Matrix | null {
  const L = cholesky(A);
  return L ? cholInverse(L) : null;
}

/** Eigen-decomposition of a small symmetric matrix (Jacobi rotations). */
function symEigen(Ain: Matrix): { values: number[]; vectors: Matrix } {
  const n = Ain.length;
  const A = Ain.map((r) => [...r]);
  const V: Matrix = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)));
  for (let sweep = 0; sweep < 100; sweep++) {
    let off = 0;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) off += A[i][j] ** 2;
    if (off < 1e-22) break;
    for (let p = 0; p < n; p++)
      for (let q = p + 1; q < n; q++) {
        if (Math.abs(A[p][q]) < 1e-300) continue;
        const theta = (A[q][q] - A[p][p]) / (2 * A[p][q]);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < n; k++) {
          const akp = A[k][p];
          const akq = A[k][q];
          A[k][p] = c * akp - s * akq;
          A[k][q] = s * akp + c * akq;
        }
        for (let k = 0; k < n; k++) {
          const apk = A[p][k];
          const aqk = A[q][k];
          A[p][k] = c * apk - s * aqk;
          A[q][k] = s * apk + c * aqk;
        }
        for (let k = 0; k < n; k++) {
          const vkp = V[k][p];
          const vkq = V[k][q];
          V[k][p] = c * vkp - s * vkq;
          V[k][q] = s * vkp + c * vkq;
        }
      }
  }
  // columns of V are eigenvectors
  return { values: A.map((r, i) => r[i]), vectors: Array.from({ length: n }, (_, j) => V.map((r) => r[j])) };
}

export interface ContrastResult {
  estimate: number;
  se: number;
  df: number;
  t: number;
  p: number;
  ci: [number, number];
}

export interface FTestResult {
  f: number;
  dfn: number;
  dfd: number;
  p: number;
}

export interface LmmFit {
  beta: number[];
  /** Covariance of the fixed effects. */
  cov: Matrix;
  /** Residual variance σ². */
  sigma2: number;
  /** Random-intercept variance τ². */
  tau2: number;
  nObs: number;
  nClusters: number;
  p: number;
  logLik: number;
  /** REML likelihood-ratio test of the random effect (τ² = 0). */
  lrt: { chi2: number; df: number; p: number };
  contrast: (c: number[], alpha?: number) => ContrastResult;
  fTest: (L: Matrix) => FTestResult;
}

/**
 * Fit y = Xβ + u[cluster] + e with u ~ N(0, τ²), e ~ N(0, σ²) by REML.
 * X must have full column rank.
 */
export function fitRandomIntercept(y: number[], X: Matrix, cluster: Array<string | number>): LmmFit {
  const N = y.length;
  const p = X[0]?.length ?? 0;
  const ids = new Map<string, number[]>();
  cluster.forEach((c, i) => {
    const k = String(c);
    const a = ids.get(k) ?? [];
    a.push(i);
    ids.set(k, a);
  });
  const groups = [...ids.values()];
  // Per-cluster sufficient statistics
  const S = groups.map((idx) => {
    const XtX: Matrix = Array.from({ length: p }, () => new Array(p).fill(0));
    const Xty = new Array(p).fill(0);
    const s = new Array(p).fill(0);
    let sy = 0;
    let yy = 0;
    for (const i of idx) {
      const xi = X[i];
      for (let a = 0; a < p; a++) {
        s[a] += xi[a];
        Xty[a] += xi[a] * y[i];
        for (let b = 0; b < p; b++) XtX[a][b] += xi[a] * xi[b];
      }
      sy += y[i];
      yy += y[i] * y[i];
    }
    return { n: idx.length, XtX, Xty, s, sy, yy, idx };
  });

  const stats = (lambda: number) => {
    const A: Matrix = Array.from({ length: p }, () => new Array(p).fill(0));
    const b = new Array(p).fill(0);
    let logDetV = 0;
    for (const g of S) {
      const c = lambda / (1 + g.n * lambda);
      logDetV += Math.log(1 + g.n * lambda);
      for (let a = 0; a < p; a++) {
        b[a] += g.Xty[a] - c * g.s[a] * g.sy;
        for (let q = 0; q < p; q++) A[a][q] += g.XtX[a][q] - c * g.s[a] * g.s[q];
      }
    }
    const L = cholesky(A);
    if (!L) return null;
    const Ainv = cholInverse(L);
    const beta = Ainv.map((row) => row.reduce((acc, v, k) => acc + v * b[k], 0));
    let Q = 0;
    for (const g of S) {
      const c = lambda / (1 + g.n * lambda);
      let rs = 0;
      let rr = 0;
      for (const i of g.idx) {
        let fit = 0;
        for (let a = 0; a < p; a++) fit += X[i][a] * beta[a];
        const r = y[i] - fit;
        rs += r;
        rr += r * r;
      }
      Q += rr - c * rs * rs;
    }
    let logDetA = 0;
    for (let i = 0; i < p; i++) logDetA += 2 * Math.log(L[i][i]);
    return { Ainv, beta, Q, logDetA, logDetV };
  };
  const reml = (lambda: number) => {
    const s = stats(lambda);
    if (!s) return -Infinity;
    const df = N - p;
    return -0.5 * (df * Math.log(s.Q / df) + s.logDetV + s.logDetA + df);
  };

  // Maximize the profiled REML over λ = τ²/σ² ≥ 0
  let bestL = 0;
  let bestV = reml(0);
  for (let e = -6; e <= 4; e += 0.25) {
    const v = reml(Math.pow(10, e));
    if (v > bestV) (bestV = v), (bestL = Math.pow(10, e));
  }
  if (bestL > 0) {
    let lo = Math.log10(bestL) - 0.3;
    let hi = Math.log10(bestL) + 0.3;
    const gr = (Math.sqrt(5) - 1) / 2;
    let c = hi - gr * (hi - lo);
    let d = lo + gr * (hi - lo);
    let fc = reml(10 ** c);
    let fd = reml(10 ** d);
    for (let it = 0; it < 80; it++) {
      if (fc > fd) {
        hi = d;
        d = c;
        fd = fc;
        c = hi - gr * (hi - lo);
        fc = reml(10 ** c);
      } else {
        lo = c;
        c = d;
        fc = fd;
        d = lo + gr * (hi - lo);
        fd = reml(10 ** d);
      }
    }
    const l = 10 ** ((lo + hi) / 2);
    const v = reml(l);
    if (v > bestV) (bestV = v), (bestL = l);
    if (bestL < 1e-6) bestL = 0;
  }
  const fit = stats(bestL);
  if (!fit) throw new Error("The design is not estimable (some groups have no data).");
  const df = N - p;
  const sigma2 = fit.Q / df;
  const tau2 = bestL * sigma2;
  const cov = fit.Ainv.map((r) => r.map((v) => v * sigma2));
  const logLik = reml(bestL);
  const ll0 = reml(0);
  const chi2 = Math.max(0, 2 * (logLik - ll0));

  // Full REML log-likelihood in θ = (τ², σ²), for the Satterthwaite approximation
  const llTheta = (t2: number, s2: number) => {
    const s = stats(t2 / s2);
    if (!s) return NaN;
    return -0.5 * ((N - p) * Math.log(s2) + s.logDetV + s.logDetA + s.Q / s2);
  };
  const phiOf = (t2: number, s2: number) => {
    const s = stats(Math.max(0, t2) / s2);
    return s ? s.Ainv.map((r) => r.map((v) => v * s2)) : null;
  };
  // Asymptotic covariance of θ from the numerical Hessian (or σ² alone at the boundary)
  let W: Matrix | null = null;
  const boundary = bestL === 0;
  if (!boundary) {
    const th = [tau2, sigma2];
    const h = th.map((v) => Math.max(1e-8, Math.abs(v) * 1e-3));
    const f = (a: number, b: number) => llTheta(a, b);
    const H: Matrix = [
      [0, 0],
      [0, 0],
    ];
    const f0 = f(th[0], th[1]);
    H[0][0] = (f(th[0] + h[0], th[1]) - 2 * f0 + f(th[0] - h[0], th[1])) / (h[0] * h[0]);
    H[1][1] = (f(th[0], th[1] + h[1]) - 2 * f0 + f(th[0], th[1] - h[1])) / (h[1] * h[1]);
    H[0][1] = H[1][0] = (f(th[0] + h[0], th[1] + h[1]) - f(th[0] + h[0], th[1] - h[1]) - f(th[0] - h[0], th[1] + h[1]) + f(th[0] - h[0], th[1] - h[1])) / (4 * h[0] * h[1]);
    W = symInvert(H.map((r) => r.map((v) => -v)));
  }
  const quad = (c: number[], M: Matrix) => c.reduce((acc, ci, a) => acc + ci * M[a].reduce((s, v, b) => s + v * c[b], 0), 0);
  const satterthwaite = (c: number[]): number => {
    const v = quad(c, cov);
    if (boundary || !W) return df;
    const th = [tau2, sigma2];
    const g = th.map((_, k) => {
      const hk = Math.max(1e-8, Math.abs(th[k]) * 1e-4);
      const up = [...th];
      const dn = [...th];
      up[k] += hk;
      dn[k] -= hk;
      const pu = phiOf(up[0], up[1]);
      const pd = phiOf(dn[0], dn[1]);
      if (!pu || !pd) return NaN;
      return (quad(c, pu) - quad(c, pd)) / (2 * hk);
    });
    const denom = g[0] * (W![0][0] * g[0] + W![0][1] * g[1]) + g[1] * (W![1][0] * g[0] + W![1][1] * g[1]);
    const d = (2 * v * v) / denom;
    return Number.isFinite(d) && d > 0 ? d : df;
  };

  const contrast = (c: number[], alpha = 0.05): ContrastResult => {
    const est = c.reduce((acc, v, k) => acc + v * fit.beta[k], 0);
    const se = Math.sqrt(Math.max(0, quad(c, cov)));
    const d = satterthwaite(c);
    const t = est / se;
    const crit = tInv(1 - alpha / 2, d);
    return { estimate: est, se, df: d, t, p: tTwoTailed(t, d), ci: [est - crit * se, est + crit * se] };
  };

  const fTest = (L: Matrix): FTestResult => {
    const q = L.length;
    const M = L.map((li) => L.map((lj) => li.reduce((acc, v, a) => acc + v * cov[a].reduce((s, w, b) => s + w * lj[b], 0), 0)));
    const Lb = L.map((li) => li.reduce((acc, v, k) => acc + v * fit.beta[k], 0));
    const Minv = symInvert(M);
    if (!Minv) return { f: NaN, dfn: q, dfd: NaN, p: NaN };
    const f = quad(Lb, Minv) / q;
    // Multi-df Satterthwaite (eigen-decomposition of L Φ L', as in lmerTest)
    const { values, vectors } = symEigen(M);
    let E = 0;
    let allBig = true;
    vectors.forEach((pv, m) => {
      if (!(values[m] > 1e-14)) return;
      const cm = new Array(fit.beta.length).fill(0);
      L.forEach((li, r) => li.forEach((v, k) => (cm[k] += pv[r] * v)));
      const nu = satterthwaite(cm);
      if (nu > 2) E += nu / (nu - 2);
      else allBig = false;
    });
    let dfd: number;
    if (q === 1) {
      const cm = L[0];
      dfd = satterthwaite(cm);
    } else dfd = allBig && E > q ? (2 * E) / (E - q) : df;
    return { f, dfn: q, dfd, p: fSf(f, q, dfd) };
  };

  return {
    beta: fit.beta,
    cov,
    sigma2,
    tau2,
    nObs: N,
    nClusters: groups.length,
    p,
    logLik,
    lrt: { chi2, df: 1, p: chi2Sf(chi2, 1) },
    contrast,
    fTest,
  };
}

// ------------------------------------------------------------------ design helpers

/** Sum-to-zero (effect) coding columns for a factor with k levels: level k-1 is -1 on every column. */
export function effectCode(level: number, k: number): number[] {
  const out = new Array(Math.max(0, k - 1)).fill(0);
  if (level < k - 1) out[level] = 1;
  else out.fill(-1);
  return out;
}

export interface MixedAnovaRow {
  source: string;
  f: number;
  dfn: number;
  dfd: number;
  p: number;
}

export interface CellMeanEstimate {
  /** Coefficient vector giving the model-estimated cell mean. */
  c: number[];
}

/**
 * Two-factor model (A × B) with a random intercept per subject, Type III
 * F tests with effect coding. levelsA/levelsB index each observation.
 */
export function mixedTwoFactor(y: number[], a: number[], b: number[], subject: Array<string | number>, kA: number, kB: number) {
  const ca = kA - 1;
  const cb = kB - 1;
  const row = (ai: number, bi: number) => {
    const ea = effectCode(ai, kA);
    const eb = effectCode(bi, kB);
    const inter: number[] = [];
    for (const x of ea) for (const z of eb) inter.push(x * z);
    return [1, ...ea, ...eb, ...inter];
  };
  const X = y.map((_, i) => row(a[i], b[i]));
  const fit = fitRandomIntercept(y, X, subject);
  const p = 1 + ca + cb + ca * cb;
  const sel = (start: number, len: number) => Array.from({ length: len }, (_, k) => Array.from({ length: p }, (_, j) => (j === start + k ? 1 : 0)));
  const rows: MixedAnovaRow[] = [];
  const add = (source: string, start: number, len: number) => {
    if (len <= 0) return;
    const r = fit.fTest(sel(start, len));
    rows.push({ source, ...r });
  };
  add("Interaction", 1 + ca + cb, ca * cb);
  add("Row factor", 1, ca);
  add("Column factor", 1 + ca, cb);
  return { fit, rows, cellCoef: row };
}

/** One factor (fixed) + random intercept: nested designs and one-way repeated measures with missing values. */
export function mixedOneFactor(y: number[], level: number[], cluster: Array<string | number>, k: number) {
  const row = (l: number) => [1, ...effectCode(l, k)];
  const X = y.map((_, i) => row(level[i]));
  const fit = fitRandomIntercept(y, X, cluster);
  const L = Array.from({ length: k - 1 }, (_, j) => Array.from({ length: k }, (_, c) => (c === j + 1 ? 1 : 0)));
  const test = fit.fTest(L);
  const means = Array.from({ length: k }, (_, l) => fit.contrast(row(l)));
  return { fit, test, means, coef: row };
}
