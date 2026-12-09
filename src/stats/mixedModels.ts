/**
 * Mixed-effects models with a random intercept and, optionally, a random slope per subject (correlated,
 * unstructured 2 × 2 covariance), fit like R's lme4:
 *  - linear mixed models by REML, with Satterthwaite degrees of freedom for t and F tests (as lmerTest);
 *  - generalized linear mixed models (logistic for 0/1 outcomes, Poisson for counts) by the Laplace
 *    approximation (glmer's default), with Wald z tests and a covariance from the Hessian (as vcov.merMod).
 * Random effects are independent between subjects, so every matrix is a small per-subject block.
 */
import { invert, symmetricEigen, type Matrix } from "./linalg";
import { chi2Sf, fCdf, logGamma, normCdf, normInv, tCdf, tInv } from "./distributions";

export type MixedFamily = "gaussian" | "binomial" | "poisson";

export interface MixedData {
  y: number[];
  /** Fixed-effects design (n × p), intercept column included. */
  X: Matrix;
  /** Random-effects design (n × q, q = 1 or 2): a column of 1s, then the random-slope variable. */
  Z: Matrix;
  cluster: Array<string | number>;
  names: string[];
}

export interface FixedEffect {
  name: string;
  estimate: number;
  se: number;
  /** Satterthwaite df (linear models); Infinity for z tests. */
  df: number;
  stat: number;
  p: number;
  ci: [number, number];
}

export interface MixedFit {
  family: MixedFamily;
  beta: number[];
  /** Covariance of the fixed effects. */
  vcov: Matrix;
  fixed: FixedEffect[];
  /** Random-effects covariance (q × q) and the residual variance (linear models; 1 otherwise). */
  G: Matrix;
  sigma2: number;
  nObs: number;
  nClusters: number;
  /** REML criterion (linear) or −2 log-likelihood (Laplace). */
  deviance: number;
  logLik: number;
  aic: number;
  /** The variance parameters are on the boundary (a variance of 0 or a correlation of ±1). */
  singular: boolean;
  converged: boolean;
  /** Joint test that the coefficients L·β are 0 (Satterthwaite F for linear models, Wald χ² otherwise). */
  test: (L: Matrix) => { stat: number; dfn: number; dfd: number; p: number; kind: "F" | "chi2" };
}

// ---------------------------------------------------------------- small dense helpers

const dot = (a: number[], b: number[]) => a.reduce((s, v, i) => s + v * b[i], 0);

function chol(A: Matrix): Matrix | null {
  const n = A.length;
  const L: Matrix = Array.from({ length: n }, () => new Array(n).fill(0));
  for (let i = 0; i < n; i++)
    for (let j = 0; j <= i; j++) {
      let s = A[i][j];
      for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k];
      if (i === j) {
        if (!(s > 0)) return null;
        L[i][i] = Math.sqrt(s);
      } else L[i][j] = s / L[j][j];
    }
  return L;
}

function logDetChol(L: Matrix): number {
  return 2 * L.reduce((s, r, i) => s + Math.log(r[i]), 0);
}

/** Solve A x = b with A = L L'. */
function cholSolve(L: Matrix, b: number[]): number[] {
  const n = L.length;
  const z = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    let s = b[i];
    for (let k = 0; k < i; k++) s -= L[i][k] * z[k];
    z[i] = s / L[i][i];
  }
  const x = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let s = z[i];
    for (let k = i + 1; k < n; k++) s -= L[k][i] * x[k];
    x[i] = s / L[i][i];
  }
  return x;
}

/** Λ (lower triangular q × q) from θ: q = 1 → [θ0]; q = 2 → [[θ0, 0], [θ1, θ2]] (lme4's order). */
function lambdaOf(theta: number[], q: number): Matrix {
  return q === 1 ? [[theta[0]]] : [
    [theta[0], 0],
    [theta[1], theta[2]],
  ];
}

const nTheta = (q: number) => (q * (q + 1)) / 2;

/** Rows of each cluster, in order of first appearance. */
function clusters(cluster: Array<string | number>): number[][] {
  const map = new Map<string, number[]>();
  cluster.forEach((c, i) => {
    const k = String(c);
    if (!map.has(k)) map.set(k, []);
    map.get(k)!.push(i);
  });
  return [...map.values()];
}

/** Nelder-Mead minimization (restarted until it stops improving). */
function nelderMead(f: (x: number[]) => number, x0: number[], opts: { step?: number[]; maxIter?: number; tol?: number } = {}): { x: number[]; value: number; converged: boolean } {
  const n = x0.length;
  const tol = opts.tol ?? 1e-10;
  let best = { x: x0.slice(), value: f(x0) };
  let converged = false;
  for (let restart = 0; restart < 8; restart++) {
    const simplex = [best.x.slice()];
    for (let i = 0; i < n; i++) {
      const p = best.x.slice();
      const s = opts.step?.[i] ?? Math.max(0.1, Math.abs(p[i]) * 0.2) / (restart + 1);
      p[i] += s;
      simplex.push(p);
    }
    let vals = simplex.map(f);
    let it = 0;
    const maxIter = opts.maxIter ?? 400 * n;
    for (; it < maxIter; it++) {
      const order = vals.map((_, i) => i).sort((a, b) => vals[a] - vals[b]);
      const S = order.map((i) => simplex[i]);
      vals = order.map((i) => vals[i]);
      simplex.splice(0, simplex.length, ...S);
      if (Math.abs(vals[n] - vals[0]) <= tol * (Math.abs(vals[0]) + 1e-8) && simplex.every((p) => p.every((v, j) => Math.abs(v - simplex[0][j]) < 1e-9 * (Math.abs(v) + 1)))) break;
      if (Math.abs(vals[n] - vals[0]) <= 1e-14 * (Math.abs(vals[0]) + 1)) break;
      const c = new Array(n).fill(0);
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) c[j] += simplex[i][j] / n;
      const pt = (a: number) => c.map((v, j) => v + a * (simplex[n][j] - v));
      const xr = pt(-1);
      const fr = f(xr);
      if (fr < vals[0]) {
        const xe = pt(-2);
        const fe = f(xe);
        if (fe < fr) [simplex[n], vals[n]] = [xe, fe];
        else [simplex[n], vals[n]] = [xr, fr];
      } else if (fr < vals[n - 1]) [simplex[n], vals[n]] = [xr, fr];
      else {
        const xc = fr < vals[n] ? pt(-0.5) : pt(0.5);
        const fc = f(xc);
        if (fc < Math.min(fr, vals[n])) [simplex[n], vals[n]] = [xc, fc];
        else {
          for (let i = 1; i <= n; i++) {
            simplex[i] = simplex[i].map((v, j) => simplex[0][j] + 0.5 * (v - simplex[0][j]));
            vals[i] = f(simplex[i]);
          }
        }
      }
    }
    const i0 = vals.indexOf(Math.min(...vals));
    const improved = vals[i0] < best.value - 1e-12 * (Math.abs(best.value) + 1);
    if (vals[i0] <= best.value) best = { x: simplex[i0].slice(), value: vals[i0] };
    if (!improved && restart > 0) {
      converged = it < maxIter;
      break;
    }
  }
  return { ...best, converged };
}

/** Central-difference gradient and Hessian. */
function derivatives(f: (x: number[]) => number, x: number[], rel = 1e-4): { g: number[]; H: Matrix } {
  const n = x.length;
  const h = x.map((v) => rel * Math.max(Math.abs(v), 0.1));
  const f0 = f(x);
  const at = (d: Array<[number, number]>) => {
    const p = x.slice();
    for (const [i, s] of d) p[i] += s * h[i];
    return f(p);
  };
  const g = x.map((_, i) => (at([[i, 1]]) - at([[i, -1]])) / (2 * h[i]));
  const H: Matrix = Array.from({ length: n }, () => new Array(n).fill(0));
  for (let i = 0; i < n; i++) {
    H[i][i] = (at([[i, 1]]) - 2 * f0 + at([[i, -1]])) / (h[i] * h[i]);
    for (let j = 0; j < i; j++) {
      const v = (at([[i, 1], [j, 1]]) - at([[i, 1], [j, -1]]) - at([[i, -1], [j, 1]]) + at([[i, -1], [j, -1]])) / (4 * h[i] * h[j]);
      H[i][j] = H[j][i] = v;
    }
  }
  return { g, H };
}

/** Jacobian of a matrix-valued function (one matrix per parameter), central differences. */
function matJacobian(f: (x: number[]) => Matrix, x: number[], rel = 1e-4): Matrix[] {
  return x.map((v, i) => {
    const h = rel * Math.max(Math.abs(v), 0.1);
    const a = x.slice();
    const b = x.slice();
    a[i] += h;
    b[i] -= h;
    const A = f(a);
    const B = f(b);
    return A.map((r, k) => r.map((u, l) => (u - B[k][l]) / (2 * h)));
  });
}

const quad = (L: number[], M: Matrix) => dot(L, M.map((r) => dot(r, L)));

// ---------------------------------------------------------------- linear mixed model (REML)

interface Profiled {
  beta: number[];
  r2: number;
  logDetV: number;
  logDetXVX: number;
  XVXinv: Matrix;
}

/** For a given θ: β̂, the penalized residual sum of squares and the log determinants (σ² profiled out). */
function profile(d: MixedData, groups: number[][], theta: number[]): Profiled | null {
  const p = d.X[0].length;
  const q = d.Z[0].length;
  const Lam = lambdaOf(theta, q);
  const XVX: Matrix = Array.from({ length: p }, () => new Array(p).fill(0));
  const XVy = new Array(p).fill(0);
  let yVy = 0;
  let logDetV = 0;
  for (const rows of groups) {
    // ZΛ for this subject
    const ZL = rows.map((i) => Array.from({ length: q }, (_, b) => d.Z[i].reduce((s, z, a) => s + z * Lam[a][b], 0)));
    const A: Matrix = Array.from({ length: q }, (_, a) => Array.from({ length: q }, (_, b) => ZL.reduce((s, r) => s + r[a] * r[b], 0) + (a === b ? 1 : 0)));
    const L = chol(A);
    if (!L) return null;
    logDetV += logDetChol(L);
    // V⁻¹ = I − ZΛ A⁻¹ Λ'Z' (Woodbury); work with w = Λ'Z' v
    const proj = (v: number[]) => {
      const w = Array.from({ length: q }, (_, a) => ZL.reduce((s, r, k) => s + r[a] * v[k], 0));
      const s = cholSolve(L, w);
      return v.map((x, k) => x - dot(ZL[k], s));
    };
    const ys = rows.map((i) => d.y[i]);
    const Vy = proj(ys);
    yVy += dot(ys, Vy);
    for (let a = 0; a < p; a++) {
      const xa = rows.map((i) => d.X[i][a]);
      XVy[a] += dot(xa, Vy);
      const Vxa = proj(xa);
      for (let b = 0; b <= a; b++) {
        const v = dot(rows.map((i) => d.X[i][b]), Vxa);
        XVX[a][b] += v;
        if (b !== a) XVX[b][a] += v;
      }
    }
  }
  const LX = chol(XVX);
  if (!LX) return null;
  const beta = cholSolve(LX, XVy);
  const r2 = yVy - dot(beta, XVy);
  const XVXinv = invert(XVX);
  if (!XVXinv) return null;
  return { beta, r2, logDetV, logDetXVX: logDetChol(LX), XVXinv };
}

function remlProfiled(d: MixedData, groups: number[][], theta: number[]): number {
  const pr = profile(d, groups, theta);
  if (!pr || !(pr.r2 > 0)) return Infinity;
  const n = d.y.length;
  const p = d.X[0].length;
  return pr.logDetV + pr.logDetXVX + (n - p) * (1 + Math.log((2 * Math.PI * pr.r2) / (n - p)));
}

/** REML deviance at given θ and σ (not profiled), for the Satterthwaite derivatives. */
function remlAt(d: MixedData, groups: number[][], theta: number[], sigma: number): number {
  const pr = profile(d, groups, theta);
  if (!pr) return Infinity;
  const n = d.y.length;
  const p = d.X[0].length;
  return pr.logDetV + pr.logDetXVX + (n - p) * Math.log(2 * Math.PI * sigma * sigma) + pr.r2 / (sigma * sigma);
}

function thetaStart(q: number): number[] {
  return q === 1 ? [1] : [1, 0, 1];
}

/** A variance on the boundary or a correlation of ±1. */
function isSingular(theta: number[], q: number): boolean {
  if (q === 1) return Math.abs(theta[0]) < 1e-4;
  return Math.abs(theta[0]) < 1e-4 || Math.abs(theta[2]) < 1e-4;
}

function lmmFixedTable(names: string[], beta: number[], V: Matrix, dfs: number[], conf: number): FixedEffect[] {
  return beta.map((b, i) => {
    const se = Math.sqrt(V[i][i]);
    const df = dfs[i];
    const t = b / se;
    const p = Number.isFinite(df) ? 2 * (1 - tCdf(Math.abs(t), df)) : 2 * (1 - normCdf(Math.abs(t)));
    const crit = Number.isFinite(df) ? tInv(1 - (1 - conf) / 2, df) : normInv(1 - (1 - conf) / 2);
    return { name: names[i], estimate: b, se, df, stat: t, p, ci: [b - crit * se, b + crit * se] };
  });
}

/** Linear mixed model by REML (lme4's lmer), with Satterthwaite tests (lmerTest). */
export function fitLmm(d: MixedData, opts: { confidence?: number } = {}): MixedFit {
  const conf = opts.confidence ?? 0.95;
  const n = d.y.length;
  const p = d.X[0].length;
  const q = d.Z[0].length;
  const groups = clusters(d.cluster);
  if (groups.length < 2) throw new Error("A mixed model needs at least two subjects.");
  if (n <= p) throw new Error("Too few observations for the fixed effects.");
  const obj = (th: number[]) => remlProfiled(d, groups, th);
  let opt = nelderMead(obj, thetaStart(q), { step: thetaStart(q).map(() => 0.5) });
  // try a start near the boundary too: the optimum is sometimes there
  const alt = nelderMead(obj, thetaStart(q).map((v) => v * 0.05), { step: thetaStart(q).map(() => 0.2) });
  if (alt.value < opt.value) opt = alt;
  let theta = opt.x;
  // lme4 reports the diagonal of Λ as non-negative
  if (theta[0] < 0) theta = q === 1 ? [-theta[0]] : [-theta[0], -theta[1], theta[2]];
  if (q === 2 && theta[2] < 0) theta = [theta[0], theta[1], -theta[2]];
  const pr = profile(d, groups, theta)!;
  const sigma2 = pr.r2 / (n - p);
  const sigma = Math.sqrt(sigma2);
  const Lam = lambdaOf(theta, q);
  const G = Lam.map((r) => Lam.map((s) => dot(r, s) * sigma2));
  const vcovAt = (vp: number[]) => {
    const pp = profile(d, groups, vp.slice(0, -1));
    const s2 = vp[vp.length - 1] ** 2;
    return pp ? pp.XVXinv.map((r) => r.map((v) => v * s2)) : pr.XVXinv.map((r) => r.map(() => NaN));
  };
  const vcov = pr.XVXinv.map((r) => r.map((v) => v * sigma2));
  // Satterthwaite: covariance of the variance parameters from the Hessian of the REML deviance
  const varpar = [...theta, sigma];
  const singular = isSingular(theta, q);
  // at the boundary the derivatives of the zero parameter are dropped, as lmerTest does
  const free = varpar.map((_, i) => !(singular && i < theta.length && Math.abs(varpar[i]) < 1e-4));
  const idx = free.map((f, i) => (f ? i : -1)).filter((i) => i >= 0);
  const sub = (x: number[]) => {
    const full = varpar.slice();
    idx.forEach((k, j) => (full[k] = x[j]));
    return full;
  };
  const { H } = derivatives((x) => {
    const v = sub(x);
    return remlAt(d, groups, v.slice(0, -1), v[v.length - 1]);
  }, idx.map((k) => varpar[k]));
  const Hinv = invert(H);
  const A = Hinv ? Hinv.map((r) => r.map((v) => 2 * v)) : null;
  const jac = matJacobian((x) => vcovAt(sub(x)), idx.map((k) => varpar[k]));
  const ddf = (L: number[]) => {
    if (!A) return NaN;
    const v = quad(L, vcov);
    const g = jac.map((J) => quad(L, J));
    return (2 * v * v) / quad(g, A);
  };
  const dfs = d.names.map((_, i) => ddf(d.X[0].map((__, j) => (j === i ? 1 : 0))));
  const fixed = lmmFixedTable(d.names, pr.beta, vcov, dfs, conf);
  const test = (L: Matrix) => {
    // lmerTest's contestMD: rotate the contrasts to independent ones, one Satterthwaite df each
    const VL = L.map((a) => L.map((b) => dot(a, vcov.map((r) => dot(r, b)))));
    const eig = symmetricEigen(VL);
    const keep = eig.values.map((_, i) => i).filter((i) => eig.values[i] > 1e-10 * Math.max(...eig.values));
    const k = keep.length;
    const rot = keep.map((i) => L[0].map((_, j) => L.reduce((s, row, r) => s + eig.vectors[r][i] * row[j], 0)));
    const ests = rot.map((c) => dot(c, pr.beta));
    const F = rot.reduce((s, _c, i) => s + (ests[i] * ests[i]) / eig.values[keep[i]], 0) / k;
    const nu = rot.map((c) => ddf(c));
    let dfd: number;
    if (k === 1) dfd = nu[0];
    else if (nu.every((v) => Math.abs(v - nu[0]) < 1e-8)) dfd = nu[0];
    else if (nu.some((v) => v <= 2)) dfd = 2;
    else {
      const E = nu.reduce((s, v) => s + v / (v - 2), 0);
      dfd = (2 * E) / (E - k);
    }
    return { stat: F, dfn: k, dfd, p: 1 - fCdf(F, k, dfd), kind: "F" as const };
  };
  const deviance = obj(theta);
  const npar = p + nTheta(q) + 1;
  return {
    family: "gaussian",
    beta: pr.beta,
    vcov,
    fixed,
    G,
    sigma2,
    nObs: n,
    nClusters: groups.length,
    deviance,
    logLik: -deviance / 2,
    aic: deviance + 2 * npar,
    singular,
    converged: opt.converged,
    test,
  };
}

// ---------------------------------------------------------------- generalized linear mixed model (Laplace)

const logistic = (x: number) => (x >= 0 ? 1 / (1 + Math.exp(-x)) : Math.exp(x) / (1 + Math.exp(x)));

/** −2 log p(y | η) and its working weight / score pieces for one observation. */
function obsTerms(family: "binomial" | "poisson", y: number, eta: number): { m2ll: number; mu: number; w: number } {
  if (family === "binomial") {
    const mu = Math.min(1 - 1e-15, Math.max(1e-15, logistic(eta)));
    return { m2ll: -2 * (y * Math.log(mu) + (1 - y) * Math.log(1 - mu)), mu, w: mu * (1 - mu) };
  }
  const mu = Math.exp(Math.min(eta, 700));
  return { m2ll: -2 * (y * Math.log(Math.max(mu, 1e-300)) - mu - logGamma(y + 1)), mu, w: mu };
}

/** Laplace approximation of −2 log L at (θ, β): conditional modes by Newton's method, subject by subject. */
function laplace(family: "binomial" | "poisson", d: MixedData, groups: number[][], theta: number[], beta: number[], modes?: number[][]): number {
  const q = d.Z[0].length;
  const Lam = lambdaOf(theta, q);
  let total = 0;
  groups.forEach((rows, gi) => {
    const ZL = rows.map((i) => Array.from({ length: q }, (_, b) => d.Z[i].reduce((s, z, a) => s + z * Lam[a][b], 0)));
    const off = rows.map((i) => dot(d.X[i], beta));
    let u = modes?.[gi]?.slice() ?? new Array(q).fill(0);
    const pen = (uu: number[]) => rows.reduce((s, i, k) => s + obsTerms(family, d.y[i], off[k] + dot(ZL[k], uu)).m2ll, 0) + dot(uu, uu);
    let cur = pen(u);
    let Lc: Matrix | null = null;
    for (let it = 0; it < 60; it++) {
      const grad = new Array(q).fill(0);
      const Hm: Matrix = Array.from({ length: q }, (_, a) => Array.from({ length: q }, (_, b) => (a === b ? 1 : 0)));
      rows.forEach((i, k) => {
        const o = obsTerms(family, d.y[i], off[k] + dot(ZL[k], u));
        for (let a = 0; a < q; a++) {
          grad[a] += ZL[k][a] * (d.y[i] - o.mu);
          for (let b = 0; b < q; b++) Hm[a][b] += o.w * ZL[k][a] * ZL[k][b];
        }
      });
      for (let a = 0; a < q; a++) grad[a] -= u[a];
      Lc = chol(Hm);
      if (!Lc) return void (total = Infinity);
      const step = cholSolve(Lc, grad);
      let t = 1;
      let next = u.map((v, a) => v + step[a]);
      let val = pen(next);
      while (val > cur + 1e-12 && t > 1e-8) {
        t /= 2;
        next = u.map((v, a) => v + t * step[a]);
        val = pen(next);
      }
      const done = Math.abs(cur - val) < 1e-12 * (1 + Math.abs(cur)) && Math.max(...step.map(Math.abs)) * t < 1e-10;
      u = next;
      cur = val;
      if (done) break;
    }
    // log|Λ'Z'WZΛ + I| at the mode
    const Hm: Matrix = Array.from({ length: q }, (_, a) => Array.from({ length: q }, (_, b) => (a === b ? 1 : 0)));
    rows.forEach((i, k) => {
      const o = obsTerms(family, d.y[i], off[k] + dot(ZL[k], u));
      for (let a = 0; a < q; a++) for (let b = 0; b < q; b++) Hm[a][b] += o.w * ZL[k][a] * ZL[k][b];
    });
    const L = chol(Hm);
    if (!L) return void (total = Infinity);
    if (modes) modes[gi] = u;
    total += cur + logDetChol(L);
  });
  return total;
}

/** Ordinary GLM by IRLS (the starting values). */
function glmStart(family: "binomial" | "poisson", d: MixedData): number[] {
  const p = d.X[0].length;
  let beta = new Array(p).fill(0);
  if (family === "poisson") beta[0] = Math.log(Math.max(1e-3, d.y.reduce((s, v) => s + v, 0) / d.y.length));
  for (let it = 0; it < 50; it++) {
    const XWX: Matrix = Array.from({ length: p }, () => new Array(p).fill(0));
    const XWz = new Array(p).fill(0);
    d.y.forEach((y, i) => {
      const eta = dot(d.X[i], beta);
      const o = obsTerms(family, y, eta);
      const w = Math.max(o.w, 1e-10);
      const z = eta + (y - o.mu) / w;
      for (let a = 0; a < p; a++) {
        XWz[a] += w * d.X[i][a] * z;
        for (let b = 0; b < p; b++) XWX[a][b] += w * d.X[i][a] * d.X[i][b];
      }
    });
    const L = chol(XWX);
    if (!L) break;
    const next = cholSolve(L, XWz);
    const change = Math.max(...next.map((v, a) => Math.abs(v - beta[a])));
    beta = next;
    if (change < 1e-10) break;
  }
  return beta;
}

/** Generalized linear mixed model (glmer, Laplace approximation): logistic (0/1 outcome) or Poisson (counts). */
export function fitGlmm(family: "binomial" | "poisson", d: MixedData, opts: { confidence?: number } = {}): MixedFit {
  const conf = opts.confidence ?? 0.95;
  const n = d.y.length;
  const p = d.X[0].length;
  const q = d.Z[0].length;
  const nt = nTheta(q);
  const groups = clusters(d.cluster);
  if (groups.length < 2) throw new Error("A mixed model needs at least two subjects.");
  if (family === "binomial" && d.y.some((v) => v !== 0 && v !== 1)) throw new Error("A logistic mixed model needs a 0/1 outcome.");
  if (family === "poisson" && d.y.some((v) => !(v >= 0) || Math.round(v) !== v)) throw new Error("A Poisson mixed model needs counts (whole numbers ≥ 0).");
  const modes = groups.map(() => new Array(q).fill(0));
  const obj = (x: number[]) => laplace(family, d, groups, x.slice(0, nt), x.slice(nt), modes);
  const beta0 = glmStart(family, d);
  // stage 1: θ with β at the GLM fit; stage 2: θ and β together (as glmer with nAGQ = 1)
  const s1 = nelderMead((th) => obj([...th, ...beta0]), thetaStart(q), { step: thetaStart(q).map(() => 0.5) });
  let opt = nelderMead(obj, [...s1.x, ...beta0], { step: [...s1.x.map(() => 0.2), ...beta0.map((b) => Math.max(0.1, Math.abs(b) * 0.2))] });
  // polish with Newton steps on numerical derivatives
  let x = opt.x;
  for (let it = 0; it < 6; it++) {
    const { g, H } = derivatives(obj, x, 1e-4);
    const Hi = invert(H);
    if (!Hi) break;
    const step = Hi.map((r) => -dot(r, g));
    const next = x.map((v, i) => v + step[i]);
    if (!(obj(next) < obj(x) + 1e-10)) break;
    x = next;
    if (Math.max(...step.map(Math.abs)) < 1e-9) break;
  }
  opt = { ...opt, x, value: obj(x) };
  let theta = opt.x.slice(0, nt);
  if (theta[0] < 0) theta = q === 1 ? [-theta[0]] : [-theta[0], -theta[1], theta[2]];
  if (q === 2 && theta[2] < 0) theta = [theta[0], theta[1], -theta[2]];
  const beta = opt.x.slice(nt);
  const full = [...theta, ...beta];
  const singular = isSingular(theta, q);
  // covariance of β: 2 × the β block of the inverse Hessian of the deviance in (θ, β), as vcov.merMod
  const keep = full.map((_, i) => !(singular && i < nt && Math.abs(full[i]) < 1e-4));
  const idx = keep.map((k, i) => (k ? i : -1)).filter((i) => i >= 0);
  const { H } = derivatives((y) => {
    const v = full.slice();
    idx.forEach((k, j) => (v[k] = y[j]));
    return obj(v);
  }, idx.map((k) => full[k]));
  const Hi = invert(H);
  if (!Hi) throw new Error("The model could not be fit (the information matrix is singular).");
  const bpos = idx.map((k, j) => (k >= nt ? j : -1)).filter((j) => j >= 0);
  const vcov = bpos.map((a) => bpos.map((b) => 2 * Hi[a][b]));
  const fixed = lmmFixedTable(d.names, beta, vcov, beta.map(() => Infinity), conf);
  const Lam = lambdaOf(theta, q);
  const G = Lam.map((r) => Lam.map((s) => dot(r, s)));
  const deviance = obj(full);
  const npar = p + nt;
  const test = (L: Matrix) => {
    const Lb = L.map((r) => dot(r, beta));
    const VL = L.map((a) => L.map((b) => dot(a, vcov.map((r) => dot(r, b)))));
    const Vi = invert(VL);
    const chi2 = Vi ? dot(Lb, Vi.map((r) => dot(r, Lb))) : NaN;
    return { stat: chi2, dfn: L.length, dfd: Infinity, p: chi2Sf(chi2, L.length), kind: "chi2" as const };
  };
  return { family, beta, vcov, fixed, G, sigma2: 1, nObs: n, nClusters: groups.length, deviance, logLik: -deviance / 2, aic: deviance + 2 * npar, singular, converged: opt.converged, test };
}

/** Fit by family. */
export function fitMixed(family: MixedFamily, d: MixedData, opts: { confidence?: number } = {}): MixedFit {
  return family === "gaussian" ? fitLmm(d, opts) : fitGlmm(family, d, opts);
}

/** −2 log L (Laplace) of a generalized linear mixed model at given θ and β. */
export function glmmDeviance(family: "binomial" | "poisson", d: MixedData, theta: number[], beta: number[]): number {
  return laplace(family, d, clusters(d.cluster), theta, beta);
}
