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
        if (!(s > 1e-12 * Math.abs(A[i][i]))) return null;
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

const matMul = (A: Matrix, B: Matrix): Matrix => A.map((r) => B[0].map((_, j) => r.reduce((s, v, k) => s + v * B[k][j], 0)));
const trace = (A: Matrix) => A.reduce((s, r, i) => s + r[i], 0);

/**
 * Exact second derivatives of the REML log-likelihood of y = Xβ + Zu + e in θ = (τ², σ²), and the
 * derivatives of Φ = (X'V⁻¹X)⁻¹, using the block-diagonal structure of V (one block per cluster:
 * V_g = σ²I + τ²J, so V_g⁻¹ = (I − c·J)/σ² with c = τ²/(σ² + nτ²)).
 */
function remlDerivatives(y: number[], X: Matrix, groups: number[][], tau2: number, sigma2: number): { hessian: Matrix; dPhi: [Matrix, Matrix] } | null {
  const p = X[0]?.length ?? 0;
  const zero = (): Matrix => Array.from({ length: p }, () => new Array(p).fill(0));
  // per cluster: V⁻¹X, V⁻¹y, and V⁻¹VᵢV⁻¹ applied to them (V₁ = J, V₂ = I)
  const blocks = groups.map((idx) => {
    const n = idx.length;
    const c = tau2 / (sigma2 + n * tau2);
    // V⁻¹ = (I − cJ)/σ²: apply to a vector
    const vinv = (v: number[]) => {
      const s = v.reduce((a, b) => a + b, 0);
      return v.map((x) => (x - c * s) / sigma2);
    };
    const Xg = idx.map((i) => X[i]);
    const yg = idx.map((i) => y[i]);
    const ViX = Array.from({ length: p }, (_, a) => vinv(Xg.map((r) => r[a]))); // p columns of V⁻¹X
    const Viy = vinv(yg);
    return { n, c, vinv, Xg, yg, ViX, Viy };
  });
  // A = X'V⁻¹X, Φ = A⁻¹, β̂, u = V⁻¹(y − Xβ̂)
  const A = zero();
  const b = new Array(p).fill(0);
  for (const g of blocks)
    for (let a = 0; a < p; a++) {
      for (let k = 0; k < g.n; k++) b[a] += g.ViX[a][k] * g.yg[k];
      for (let q = 0; q < p; q++) for (let k = 0; k < g.n; k++) A[a][q] += g.ViX[a][k] * g.Xg[k][q];
    }
  const Phi = symInvert(A);
  if (!Phi) return null;
  const beta = Phi.map((r) => r.reduce((s, v, k) => s + v * b[k], 0));
  // V₁ = J, V₂ = I on a cluster's vector
  const Vi = [(v: number[]) => new Array(v.length).fill(v.reduce((a, x) => a + x, 0)), (v: number[]) => v];
  const B: [Matrix, Matrix] = [zero(), zero()]; // X'V⁻¹VᵢV⁻¹X
  const C: Matrix[][] = [
    [zero(), zero()],
    [zero(), zero()],
  ]; // X'V⁻¹VᵢV⁻¹VⱼV⁻¹X
  const w: number[][] = [new Array(p).fill(0), new Array(p).fill(0)]; // X'V⁻¹Vᵢu
  const trVV = [
    [0, 0],
    [0, 0],
  ]; // Σ tr(V⁻¹VᵢV⁻¹Vⱼ)
  const uVVu = [
    [0, 0],
    [0, 0],
  ]; // Σ u'VᵢV⁻¹Vⱼu
  for (const g of blocks) {
    const r = g.yg.map((yy, k) => yy - g.Xg[k].reduce((s, v, a) => s + v * beta[a], 0));
    const u = g.vinv(r);
    // T[i][a] = V⁻¹VᵢV⁻¹X column a
    const T = [0, 1].map((i) => g.ViX.map((col) => g.vinv(Vi[i](col))));
    const Viu = [0, 1].map((i) => Vi[i](u));
    for (let i = 0; i < 2; i++) {
      for (let a = 0; a < p; a++) {
        for (let k = 0; k < g.n; k++) w[i][a] += g.ViX[a][k] * Viu[i][k];
        for (let q = 0; q < p; q++) {
          let sb = 0;
          for (let k = 0; k < g.n; k++) sb += g.Xg[k][a] * T[i][q][k];
          B[i][a][q] += sb;
        }
      }
      for (let j = 0; j < 2; j++) {
        // C_ij = (V⁻¹VᵢV⁻¹X)' Vⱼ (V⁻¹X) ... = X'V⁻¹VᵢV⁻¹VⱼV⁻¹X
        for (let a = 0; a < p; a++) {
          const vj = Vi[j](g.ViX[a]);
          for (let q = 0; q < p; q++) {
            let sc = 0;
            for (let k = 0; k < g.n; k++) sc += T[i][q][k] * vj[k];
            C[i][j][q][a] += sc;
          }
        }
        // tr(V⁻¹VᵢV⁻¹Vⱼ) for the block, in closed form
        const n = g.n;
        const s1 = 1 / sigma2;
        const dJ = (1 - g.c * n) * s1; // V⁻¹ acting on the ones vector: V⁻¹1 = dJ·1
        // V⁻¹J = dJ·J ; V⁻¹I = V⁻¹
        let tr: number;
        if (i === 0 && j === 0) tr = dJ * dJ * n * n; // tr(dJ J dJ J) = dJ²·n²
        else if (i === 1 && j === 1) tr = s1 * s1 * (n - 2 * g.c * n + g.c * g.c * n * n); // tr(V⁻²)
        else tr = dJ * dJ * n; // tr(V⁻¹JV⁻¹) = 1'V⁻²1 = n·dJ²
        trVV[i][j] += tr;
        const vu = Vi[j](u);
        const t = g.vinv(vu);
        uVVu[i][j] += Viu[i].reduce((s, x, k) => s + x * t[k], 0);
      }
    }
  }
  const H: Matrix = [
    [0, 0],
    [0, 0],
  ];
  for (let i = 0; i < 2; i++)
    for (let j = 0; j < 2; j++) {
      const trPP = trVV[i][j] - 2 * trace(matMul(Phi, C[i][j])) + trace(matMul(matMul(Phi, B[i]), matMul(Phi, B[j])));
      const quadTerm = uVVu[i][j] - w[i].reduce((s, x, a) => s + x * Phi[a].reduce((t, v, q) => t + v * w[j][q], 0), 0);
      H[i][j] = 0.5 * trPP - quadTerm;
    }
  const dPhi = [0, 1].map((i) => matMul(matMul(Phi, B[i]), Phi)) as [Matrix, Matrix];
  return { hessian: H, dPhi };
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
  // Per-cluster sufficient statistics, split into within-cluster (centered)
  // parts and cluster sums, so that V⁻¹ = (I − c·J)/σ² with
  // c = λ/(1+nλ) = (1 − d)/n, d = 1/(1+nλ), can be applied without
  // cancellation even for very large λ (σ² → 0).
  const S = groups.map((idx) => {
    const n = idx.length;
    const s = new Array(p).fill(0);
    let sy = 0;
    for (const i of idx) {
      for (let a = 0; a < p; a++) s[a] += X[i][a];
      sy += y[i];
    }
    const xm = s.map((v) => v / n);
    const ym = sy / n;
    const W: Matrix = Array.from({ length: p }, () => new Array(p).fill(0));
    const wy = new Array(p).fill(0);
    for (const i of idx) {
      const dy = y[i] - ym;
      for (let a = 0; a < p; a++) {
        const da = X[i][a] - xm[a];
        wy[a] += da * dy;
        for (let b = 0; b < p; b++) W[a][b] += da * (X[i][b] - xm[b]);
      }
    }
    return { n, W, wy, s, sy, idx };
  });

  const stats = (lambda: number) => {
    const A: Matrix = Array.from({ length: p }, () => new Array(p).fill(0));
    const b = new Array(p).fill(0);
    let logDetV = 0;
    for (const g of S) {
      const d = 1 / (1 + g.n * lambda);
      const w = d / g.n;
      logDetV += Math.log1p(g.n * lambda);
      for (let a = 0; a < p; a++) {
        b[a] += g.wy[a] + w * g.s[a] * g.sy;
        for (let q = 0; q < p; q++) A[a][q] += g.W[a][q] + w * g.s[a] * g.s[q];
      }
    }
    const L = cholesky(A);
    if (!L) return null;
    const Ainv = cholInverse(L);
    const beta = Ainv.map((row) => row.reduce((acc, v, k) => acc + v * b[k], 0));
    let Q = 0;
    // Σ over clusters of the squared cluster-mean residual (used at the σ² → 0 boundary)
    let meanSS = 0;
    for (const g of S) {
      const d = 1 / (1 + g.n * lambda);
      const r = g.idx.map((i) => {
        let fit = 0;
        for (let a = 0; a < p; a++) fit += X[i][a] * beta[a];
        return y[i] - fit;
      });
      const rm = r.reduce((acc, v) => acc + v, 0) / g.n;
      let within = 0;
      for (const v of r) within += (v - rm) ** 2;
      Q += within + d * g.n * rm * rm;
      meanSS += rm * rm;
    }
    let logDetA = 0;
    for (let i = 0; i < p; i++) logDetA += 2 * Math.log(L[i][i]);
    return { Ainv, beta, Q, logDetA, logDetV, meanSS };
  };
  const reml = (lambda: number) => {
    const s = stats(lambda);
    if (!s || !(s.Q > 0)) return -Infinity;
    const df = N - p;
    return -0.5 * (df * Math.log(s.Q / df) + s.logDetV + s.logDetA + df);
  };

  // Maximize the profiled REML over λ = τ²/σ² ∈ [0, ∞): a grid in log λ,
  // expanded upwards until the maximum is bracketed, then golden-section
  // refinement. λ = 0 (τ² = 0) and λ → ∞ (σ² = 0) are both handled.
  const LMAX = 1e15;
  const grid: Array<[number, number]> = [[0, reml(0)]];
  for (let e = -8; e <= 6; e += 0.25) grid.push([e, reml(10 ** e)]);
  let top = 6;
  while (top < Math.log10(LMAX) && grid[grid.length - 1][1] > grid[grid.length - 2][1] - 1e-12 * Math.abs(grid[grid.length - 1][1])) {
    top += 0.5;
    grid.push([top, reml(10 ** top)]);
  }
  let bi = 0;
  grid.forEach(([, v], i) => {
    if (v > grid[bi][1]) bi = i;
  });
  let bestL = bi === 0 ? 0 : 10 ** grid[bi][0];
  let bestV = grid[bi][1];
  let upperBoundary = false;
  if (bi === grid.length - 1 && bi > 1) upperBoundary = true;
  else if (bi > 0) {
    let lo = bi > 1 ? grid[bi - 1][0] : grid[bi][0] - 2;
    let hi = grid[bi + 1][0];
    const gr = (Math.sqrt(5) - 1) / 2;
    let c = hi - gr * (hi - lo);
    let d = lo + gr * (hi - lo);
    let fc = reml(10 ** c);
    let fd = reml(10 ** d);
    for (let it = 0; it < 100 && hi - lo > 1e-12; it++) {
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
    if (v >= bestV) (bestV = v), (bestL = l);
    if (bestL < 1e-7 && bestV <= grid[0][1] + 1e-9 * Math.max(1, Math.abs(grid[0][1]))) bestL = 0;
  }
  if (upperBoundary) bestL = 10 ** grid[grid.length - 1][0];
  const fit = stats(bestL);
  if (!fit) throw new Error("The design is not estimable (some groups have no data).");
  const df = N - p;
  let sigma2 = fit.Q / df;
  let tau2 = bestL * sigma2;
  let cov = fit.Ainv.map((r) => r.map((v) => v * sigma2));
  if (upperBoundary) {
    // σ² → 0: the replicates within each cluster are identical (up to rounding).
    // The fit reduces to the cluster means; τ² is their residual mean square.
    const dfc = Math.max(1, groups.length - p);
    sigma2 = 0;
    tau2 = fit.meanSS / dfc;
    cov = fit.Ainv.map((r) => r.map((v) => (v * tau2) / bestL));
  }
  const logLik = reml(bestL);
  const ll0 = reml(0);
  const chi2 = Math.max(0, 2 * (logLik - ll0));

  // Asymptotic covariance of θ = (τ², σ²) from the observed REML information, and the
  // derivatives of Φ = Cov(β̂) with respect to θ, for the Satterthwaite approximation.
  // Both are exact (closed form): V = τ²·ZZ' + σ²·I is linear in θ, so with V₁ = ZZ', V₂ = I
  // and P = V⁻¹ − V⁻¹XΦX'V⁻¹ (Harville 1977):
  //   ∂²ℓ/∂θᵢ∂θⱼ = ½·tr(P Vᵢ P Vⱼ) − y'P Vᵢ P Vⱼ P y,      ∂Φ/∂θᵢ = Φ·X'V⁻¹VᵢV⁻¹X·Φ.
  let W: Matrix | null = null;
  let dPhi: [Matrix, Matrix] | null = null;
  const boundary = bestL === 0 || upperBoundary;
  // Denominator df at a boundary: residual df (τ² = 0) or cluster-level df (σ² = 0)
  const dfBoundary = upperBoundary ? Math.max(1, groups.length - p) : df;
  if (!boundary) {
    const d = remlDerivatives(y, X, groups, tau2, sigma2);
    if (d) {
      W = symInvert(d.hessian.map((r) => r.map((v) => -v)));
      dPhi = d.dPhi;
    }
  }
  const quad = (c: number[], M: Matrix) => c.reduce((acc, ci, a) => acc + ci * M[a].reduce((s, v, b) => s + v * c[b], 0), 0);
  const satterthwaite = (c: number[]): number => {
    const v = quad(c, cov);
    if (boundary || !W || !dPhi) return dfBoundary;
    const g = [quad(c, dPhi[0]), quad(c, dPhi[1])];
    const denom = g[0] * (W[0][0] * g[0] + W[0][1] * g[1]) + g[1] * (W[1][0] * g[0] + W[1][1] * g[1]);
    const dd = (2 * v * v) / denom;
    return Number.isFinite(dd) && dd > 0 ? dd : dfBoundary;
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
    } else dfd = allBig && E > q ? (2 * E) / (E - q) : dfBoundary;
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

// ------------------------------------------------------------------ hypothesis matrices
//
// A multi-df Satterthwaite F test depends (slightly) on how its hypothesis is written: two
// matrices L that state the same hypothesis but are not orthogonal transforms of each other
// give slightly different denominator df. Finch writes them the way R's lmerTest anova() does,
// so its tables reproduce R's: sequential (type I) hypotheses for a one-factor model, and type III
// hypotheses (built from the cell-means model) for a two-factor model.

/**
 * Sequential (type I) hypothesis for columns [start, start+len) of X: those rows of the unit upper
 * triangular factor U of X'X = U'·D·U.
 */
export function sequentialHypothesis(X: Matrix, start: number, len: number): Matrix {
  const p = X[0].length;
  const A: Matrix = Array.from({ length: p }, (_, a) => Array.from({ length: p }, (_, b) => X.reduce((s, r) => s + r[a] * r[b], 0)));
  // A = L·D·L' with L unit lower triangular; U = L'
  const L: Matrix = Array.from({ length: p }, (_, i) => Array.from({ length: p }, (_, j) => (i === j ? 1 : 0)));
  const D = new Array(p).fill(0);
  for (let j = 0; j < p; j++) {
    let dj = A[j][j];
    for (let k = 0; k < j; k++) dj -= L[j][k] * L[j][k] * D[k];
    D[j] = dj;
    for (let i = j + 1; i < p; i++) {
      let v = A[i][j];
      for (let k = 0; k < j; k++) v -= L[i][k] * L[j][k] * D[k];
      L[i][j] = Math.abs(dj) > 1e-300 ? v / dj : 0;
    }
  }
  return Array.from({ length: len }, (_, r) => Array.from({ length: p }, (_, c) => L[c][start + r]));
}

/** Solve A·Xs = B for square A (Gaussian elimination with partial pivoting). */
function solveSquare(A: Matrix, B: Matrix): Matrix {
  const n = A.length;
  const M = A.map((r, i) => [...r, ...B[i]]);
  const m = B[0].length;
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    [M[c], M[piv]] = [M[piv], M[c]];
    const d = M[c][c];
    for (let j = c; j < n + m; j++) M[c][j] /= d;
    for (let r = 0; r < n; r++) {
      if (r === c || M[r][c] === 0) continue;
      const f = M[r][c];
      for (let j = c; j < n + m; j++) M[r][j] -= f * M[c][j];
    }
  }
  return M.map((r) => r.slice(n));
}

/** Residuals of regressing each column of Y on the columns of Z (least squares, no intercept). */
function residualize(Y: Matrix, Z: Matrix): Matrix {
  const q = Z[0]?.length ?? 0;
  if (!q) return Y.map((r) => [...r]);
  const ZtZ: Matrix = Array.from({ length: q }, (_, a) => Array.from({ length: q }, (_, b) => Z.reduce((s, r) => s + r[a] * r[b], 0)));
  const ZtY: Matrix = Array.from({ length: q }, (_, a) => Array.from({ length: Y[0].length }, (_, c) => Z.reduce((s, r, i) => s + r[a] * Y[i][c], 0)));
  const coef = solveSquare(ZtZ, ZtY);
  return Y.map((r, i) => r.map((v, c) => v - Z[i].reduce((s, z, a) => s + z * coef[a][c], 0)));
}

/**
 * Type III hypotheses of a two-factor model with every cell observed, written in Finch's effect coding
 * (columns: intercept, A, B, A×B with B varying fastest). They are found in the cell-means model:
 * the overparameterized design (all indicator columns) is expressed in reference coding (first level
 * as reference), each term's columns are made orthogonal to those of the terms containing it, and the
 * result is mapped to effect coding. With every cell observed this does not depend on the data.
 */
export function typeIIIHypotheses(kA: number, kB: number): { a: Matrix; b: Matrix; ab: Matrix } {
  const ca = kA - 1;
  const cb = kB - 1;
  const cells: Array<[number, number]> = [];
  for (let i = 0; i < kA; i++) for (let j = 0; j < kB; j++) cells.push([i, j]);
  const effect = ([i, j]: [number, number]) => {
    const ea = effectCode(i, kA);
    const eb = effectCode(j, kB);
    const inter: number[] = [];
    for (const x of ea) for (const z of eb) inter.push(x * z);
    return [1, ...ea, ...eb, ...inter];
  };
  const ind = (v: number, k: number, from: number) => Array.from({ length: k - from }, (_, l) => (v === l + from ? 1 : 0));
  const reference = ([i, j]: [number, number]) => {
    const ra = ind(i, kA, 1);
    const rb = ind(j, kB, 1);
    const inter: number[] = [];
    for (const x of ra) for (const z of rb) inter.push(x * z);
    return [1, ...ra, ...rb, ...inter];
  };
  const full = ([i, j]: [number, number]) => {
    const fa = ind(i, kA, 0);
    const fb = ind(j, kB, 0);
    const inter: number[] = [];
    for (const x of fa) for (const z of fb) inter.push(x * z);
    return [1, ...fa, ...fb, ...inter];
  };
  const Xe = cells.map(effect);
  const Xr = cells.map(reference);
  const Xf = cells.map(full);
  // rows: the overparameterized columns; columns: reference-coding parameters
  const G = solveSquare(Xr, Xf);
  let L: Matrix = G[0].map((_, r) => G.map((row) => row[r]));
  const cols = (start: number, len: number) => Array.from({ length: len }, (_, k) => start + k);
  const aCols = cols(1, ca);
  const bCols = cols(1 + ca, cb);
  const abCols = cols(1 + ca + cb, ca * cb);
  const pick = (M: Matrix, cs: number[]) => M.map((r) => cs.map((c) => r[c]));
  const put = (M: Matrix, cs: number[], V: Matrix) => M.map((r, i) => r.map((v, c) => (cs.includes(c) ? V[i][cs.indexOf(c)] : v)));
  // A and B are contained in A×B: make them orthogonal to it
  L = put(L, aCols, residualize(pick(L, aCols), pick(L, abCols)));
  L = put(L, bCols, residualize(pick(L, bCols), pick(L, abCols)));
  // keep the rows that correspond to the reference-coding parameters (intercept, levels 2…, cells 2…×2…)
  const fullIndex = (kind: "int" | "a" | "b" | "ab", x = 0, y = 0) => (kind === "int" ? 0 : kind === "a" ? 1 + x : kind === "b" ? 1 + kA + x : 1 + kA + kB + x * kB + y);
  const keep: number[] = [fullIndex("int")];
  for (let i = 1; i < kA; i++) keep.push(fullIndex("a", i));
  for (let j = 1; j < kB; j++) keep.push(fullIndex("b", j));
  for (let i = 1; i < kA; i++) for (let j = 1; j < kB; j++) keep.push(fullIndex("ab", i, j));
  const Lk = keep.map((r) => L[r]);
  // reference parameters = map · effect parameters
  const map = solveSquare(Xr, Xe);
  const term = (cs: number[]) =>
    cs
      .map((c) => Lk.map((row) => row[c]))
      .filter((r) => r.some((v) => Math.abs(v) > 1e-8))
      .map((r) => map[0].map((_, j) => r.reduce((s, v, k) => s + v * map[k][j], 0)));
  return { a: term(aCols), b: term(bCols), ab: term(abCols) };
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
  const row = (ai: number, bi: number) => {
    const ea = effectCode(ai, kA);
    const eb = effectCode(bi, kB);
    const inter: number[] = [];
    for (const x of ea) for (const z of eb) inter.push(x * z);
    return [1, ...ea, ...eb, ...inter];
  };
  const X = y.map((_, i) => row(a[i], b[i]));
  const fit = fitRandomIntercept(y, X, subject);
  const H = typeIIIHypotheses(kA, kB);
  const rows: MixedAnovaRow[] = [];
  const add = (source: string, L: Matrix) => {
    if (!L.length) return;
    const r = fit.fTest(L);
    rows.push({ source, ...r });
  };
  add("Interaction", H.ab);
  add("Row factor", H.a);
  add("Column factor", H.b);
  return { fit, rows, cellCoef: row };
}

/** One factor (fixed) + random intercept: nested designs and one-way repeated measures with missing values. */
export function mixedOneFactor(y: number[], level: number[], cluster: Array<string | number>, k: number) {
  const row = (l: number) => [1, ...effectCode(l, k)];
  const X = y.map((_, i) => row(level[i]));
  const fit = fitRandomIntercept(y, X, cluster);
  const test = fit.fTest(sequentialHypothesis(X, 1, k - 1));
  const means = Array.from({ length: k }, (_, l) => fit.contrast(row(l)));
  return { fit, test, means, coef: row };
}
