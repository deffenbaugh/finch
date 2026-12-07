/**
 * Smoothing and calculus on XY data (pure functions, no UI):
 * LOWESS (as R lowess), cubic smoothing spline at a chosen number of
 * degrees of freedom (as R smooth.spline), numerical first and second
 * derivatives, cumulative area (trapezoid rule) and moving averages.
 */

export interface XYCurve {
  x: number[];
  y: number[];
}

/** Finite pairs sorted by X (stable, so ties keep their order). */
function sortedPairs(x: ReadonlyArray<number | null>, y: ReadonlyArray<number | null>): XYCurve {
  const idx: number[] = [];
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const a = x[i];
    const b = y[i];
    if (a != null && b != null && Number.isFinite(a) && Number.isFinite(b)) idx.push(i);
  }
  idx.sort((a, b) => (x[a] as number) - (x[b] as number) || a - b);
  return { x: idx.map((i) => x[i] as number), y: idx.map((i) => y[i] as number) };
}

/** Average the Y values of points that share an X (input sorted by X). */
function collapseTies(c: XYCurve): XYCurve & { w: number[] } {
  const x: number[] = [];
  const y: number[] = [];
  const w: number[] = [];
  for (let i = 0; i < c.x.length; i++) {
    const k = x.length - 1;
    if (k >= 0 && x[k] === c.x[i]) {
      y[k] = (y[k] * w[k] + c.y[i]) / (w[k] + 1);
      w[k]++;
    } else {
      x.push(c.x[i]);
      y.push(c.y[i]);
      w.push(1);
    }
  }
  return { x, y, w };
}

// ------------------------------------------------------------------ LOWESS

function lowest(x: number[], y: number[], n: number, xs: number, nleft: number, nright: number, w: number[], userw: boolean, rw: number[]): number | null {
  const range = x[n - 1] - x[0];
  const h = Math.max(xs - x[nleft], x[nright] - xs);
  const h9 = 0.999 * h;
  const h1 = 0.001 * h;
  let a = 0;
  let j = nleft;
  while (j < n) {
    w[j] = 0;
    const r = Math.abs(x[j] - xs);
    if (r <= h9) {
      w[j] = r <= h1 ? 1 : (1 - (r / h) ** 3) ** 3;
      if (userw) w[j] *= rw[j];
      a += w[j];
    } else if (x[j] > xs) break;
    j++;
  }
  const nrt = j - 1;
  if (a <= 0) return null;
  for (j = nleft; j <= nrt; j++) w[j] /= a;
  if (h > 0) {
    a = 0;
    for (j = nleft; j <= nrt; j++) a += w[j] * x[j];
    let b = xs - a;
    let c = 0;
    for (j = nleft; j <= nrt; j++) c += w[j] * (x[j] - a) * (x[j] - a);
    if (Math.sqrt(c) > 0.001 * range) {
      b /= c;
      for (j = nleft; j <= nrt; j++) w[j] *= b * (x[j] - a) + 1;
    }
  }
  let ys = 0;
  for (j = nleft; j <= nrt; j++) ys += w[j] * y[j];
  return ys;
}

/**
 * LOWESS scatterplot smoother (Cleveland 1979), a line-by-line port of the
 * algorithm used by R lowess(x, y, f, iter, delta). Returns the points sorted
 * by X with their smoothed Y values.
 * @param f smoother span: fraction of the points used for each local fit (default 2/3)
 * @param iter number of robustness iterations (default 3)
 * @param delta points closer than this in X reuse a linear interpolation (default 1% of the X range)
 */
export function lowess(xIn: ReadonlyArray<number | null>, yIn: ReadonlyArray<number | null>, opts: { f?: number; iter?: number; delta?: number } = {}): XYCurve {
  const { x, y } = sortedPairs(xIn, yIn);
  const n = x.length;
  if (n === 0) return { x: [], y: [] };
  if (n < 2) return { x, y: [...y] };
  const f = opts.f ?? 2 / 3;
  const nsteps = opts.iter ?? 3;
  const delta = opts.delta ?? 0.01 * (x[n - 1] - x[0]);
  const ys = new Array<number>(n).fill(0);
  const rw = new Array<number>(n).fill(0);
  const res = new Array<number>(n).fill(0);
  const ns = Math.max(2, Math.min(n, Math.floor(f * n + 1e-7)));
  // 0-based translation of R's clowess (indices there are 1-based)
  for (let iter = 1; iter <= nsteps + 1; iter++) {
    let nleft = 0;
    let nright = ns - 1;
    let last = -1;
    let i = 0;
    for (;;) {
      if (nright < n - 1) {
        const d1 = x[i] - x[nleft];
        const d2 = x[nright + 1] - x[i];
        if (d1 > d2) {
          nleft++;
          nright++;
          continue;
        }
      }
      const v = lowest(x, y, n, x[i], nleft, nright, res, iter > 1, rw);
      ys[i] = v ?? y[i];
      if (last < i - 1) {
        const denom = x[i] - x[last];
        for (let j = last + 1; j < i; j++) {
          const alpha = (x[j] - x[last]) / denom;
          ys[j] = alpha * ys[i] + (1 - alpha) * ys[last];
        }
      }
      last = i;
      const cut = x[last] + delta;
      for (i = last + 1; i < n; i++) {
        if (x[i] > cut) break;
        if (x[i] === x[last]) {
          ys[i] = ys[last];
          last = i;
        }
      }
      i = Math.max(last + 1, i - 1);
      if (last >= n - 1) break;
    }
    for (let k = 0; k < n; k++) res[k] = y[k] - ys[k];
    let sc = 0;
    for (let k = 0; k < n; k++) sc += Math.abs(res[k]);
    sc /= n;
    if (iter > nsteps) break;
    const sorted = res.map(Math.abs).sort((a, b) => a - b);
    const m1 = Math.floor(n / 2);
    const cmad = n % 2 === 0 ? 3 * (sorted[m1] + sorted[n - m1 - 1]) : 6 * sorted[m1];
    if (cmad < 1e-7 * sc) break;
    const c9 = 0.999 * cmad;
    const c1 = 0.001 * cmad;
    for (let k = 0; k < n; k++) {
      const r = Math.abs(res[k]);
      rw[k] = r <= c1 ? 1 : r <= c9 ? (1 - (r / cmad) ** 2) ** 2 : 0;
    }
  }
  return { x, y: ys };
}

// ------------------------------------------------------------------ smoothing spline

export interface SmoothingSplineResult {
  /** Distinct X values (knots) and the fitted values there. */
  x: number[];
  fitted: number[];
  /** Equivalent degrees of freedom (trace of the smoother matrix). */
  df: number;
  /** Penalty λ in Σw(y − f)² + λ∫f''² (on the original X scale). */
  lambda: number;
  /** Residual sum of squares at the distinct X values (weighted by the number of tied points). */
  rss: number;
  /** Evaluate the natural cubic spline (straight-line extrapolation outside the data). */
  predict: (x: number) => number;
  /** First derivative of the spline. */
  derivative: (x: number) => number;
}

/** Cholesky factor of a symmetric positive definite band matrix (half-bandwidth 2), stored as rows [d, l1, l2]. */
function bandCholesky(diag: number[], off1: number[], off2: number[]) {
  const m = diag.length;
  const L0 = new Array<number>(m).fill(0); // L[i][i]
  const L1 = new Array<number>(m).fill(0); // L[i][i-1]
  const L2 = new Array<number>(m).fill(0); // L[i][i-2]
  for (let i = 0; i < m; i++) {
    L2[i] = i >= 2 ? off2[i - 2] / L0[i - 2] : 0;
    L1[i] = i >= 1 ? (off1[i - 1] - (i >= 2 ? L2[i] * L1[i - 1] : 0)) / L0[i - 1] : 0;
    L0[i] = Math.sqrt(diag[i] - L1[i] * L1[i] - L2[i] * L2[i]);
  }
  const solve = (b: number[]) => {
    const z = new Array<number>(m);
    for (let i = 0; i < m; i++) z[i] = (b[i] - (i >= 1 ? L1[i] * z[i - 1] : 0) - (i >= 2 ? L2[i] * z[i - 2] : 0)) / L0[i];
    const v = new Array<number>(m);
    for (let i = m - 1; i >= 0; i--) v[i] = (z[i] - (i + 1 < m ? L1[i + 1] * v[i + 1] : 0) - (i + 2 < m ? L2[i + 2] * v[i + 2] : 0)) / L0[i];
    return v;
  };
  return { solve };
}

/**
 * Cubic smoothing spline (Reinsch form, knots at every distinct X) with the
 * smoothing chosen to give `df` equivalent degrees of freedom, or with a
 * given penalty `lambda`. Points with the same X are averaged and weighted
 * by their count. This is the exact penalized least-squares natural spline
 * (Green & Silverman 1994); with ≤ 49 distinct X values R smooth.spline(x, y,
 * df = df) agrees to about 1e-4 (R uses a B-spline basis, and fewer knots
 * for larger data). O(n²) per evaluation of the df, so fine for a few
 * thousand points.
 */
export function smoothingSpline(xIn: ReadonlyArray<number | null>, yIn: ReadonlyArray<number | null>, opts: { df?: number; lambda?: number } = {}): SmoothingSplineResult {
  const { x, y, w } = collapseTies(sortedPairs(xIn, yIn));
  const n = x.length;
  if (n < 3) throw new Error("A smoothing spline needs at least three distinct X values.");
  const m = n - 2;
  const h = x.slice(1).map((v, i) => v - x[i]);
  // Q (n × m) has column j non-zero in rows j, j+1, j+2
  const qcol = (j: number) => [1 / h[j], -1 / h[j] - 1 / h[j + 1], 1 / h[j + 1]];
  const Rd = Array.from({ length: m }, (_, j) => (h[j] + h[j + 1]) / 3);
  const R1 = Array.from({ length: Math.max(0, m - 1) }, (_, j) => h[j + 1] / 6);
  // B = Qᵀ W⁻¹ Q (pentadiagonal)
  const Bd = new Array<number>(m).fill(0);
  const B1 = new Array<number>(Math.max(0, m - 1)).fill(0);
  const B2 = new Array<number>(Math.max(0, m - 2)).fill(0);
  for (let j = 0; j < m; j++) {
    const a = qcol(j);
    for (let r = 0; r < 3; r++) Bd[j] += (a[r] * a[r]) / w[j + r];
    if (j + 1 < m) {
      const b = qcol(j + 1);
      B1[j] = (a[1] * b[0]) / w[j + 1] + (a[2] * b[1]) / w[j + 2];
    }
    if (j + 2 < m) {
      const b = qcol(j + 2);
      B2[j] = (a[2] * b[0]) / w[j + 2];
    }
  }
  const Qty = Array.from({ length: m }, (_, j) => {
    const a = qcol(j);
    return a[0] * y[j] + a[1] * y[j + 1] + a[2] * y[j + 2];
  });
  const factor = (lambda: number) =>
    bandCholesky(
      Rd.map((v, j) => v + lambda * Bd[j]),
      R1.map((v, j) => v + lambda * B1[j]),
      B2.map((v) => lambda * v),
    );
  const dfOf = (lambda: number) => {
    // trace(S) = n − λ·trace(M⁻¹B), M = R + λB; only the band of M⁻¹ is needed
    const ch = factor(lambda);
    let tr = 0;
    for (let c = 0; c < m; c++) {
      const e = new Array<number>(m).fill(0);
      e[c] = 1;
      const col = ch.solve(e);
      tr += col[c] * Bd[c];
      if (c + 1 < m) tr += 2 * col[c + 1] * B1[c];
      if (c + 2 < m) tr += 2 * col[c + 2] * B2[c];
    }
    return n - lambda * tr;
  };
  let lambda: number;
  if (opts.lambda != null) lambda = opts.lambda;
  else {
    const target = opts.df ?? 4;
    if (!(target > 2 && target < n)) throw new Error(`Degrees of freedom must be between 2 and ${n}.`);
    // bisection on log λ, starting from the natural scale of the problem
    const scale = Rd.reduce((s, v) => s + v, 0) / Bd.reduce((s, v) => s + v, 0);
    let lo = Math.log(scale) - 50;
    let hi = Math.log(scale) + 50;
    for (let it = 0; it < 200 && hi - lo > 1e-13; it++) {
      const mid = (lo + hi) / 2;
      if (dfOf(Math.exp(mid)) > target) lo = mid;
      else hi = mid;
    }
    lambda = Math.exp((lo + hi) / 2);
  }
  const gammaInner = factor(lambda).solve(Qty);
  const gamma = [0, ...gammaInner, 0];
  // g = y − λ W⁻¹ Q γ
  const fitted = y.map((v, i) => {
    let qg = 0;
    for (let j = Math.max(0, i - 2); j <= Math.min(m - 1, i); j++) qg += qcol(j)[i - j] * gammaInner[j];
    return v - (lambda * qg) / w[i];
  });
  const rss = fitted.reduce((s, f, i) => s + w[i] * (y[i] - f) ** 2, 0);
  const seg = (t: number) => {
    let lo = 0;
    let hi = n - 2;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (x[mid] <= t) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };
  // s'(t) = (f₁ − f₀)/h − (h/6)(2γ₀ + γ₁) + γ₀·a + (γ₁ − γ₀)·a²/(2h), a = t − xᵢ (clamped to the data range)
  const deriv = (t: number) => {
    const tc = Math.min(Math.max(t, x[0]), x[n - 1]);
    const i = seg(tc);
    const hi = h[i];
    const a = tc - x[i];
    return (fitted[i + 1] - fitted[i]) / hi - (hi / 6) * (2 * gamma[i] + gamma[i + 1]) + gamma[i] * a + ((gamma[i + 1] - gamma[i]) * a * a) / (2 * hi);
  };
  const predict = (t: number) => {
    if (t < x[0]) return fitted[0] + deriv(x[0]) * (t - x[0]);
    if (t > x[n - 1]) return fitted[n - 1] + deriv(x[n - 1]) * (t - x[n - 1]);
    const i = seg(t);
    const a = t - x[i];
    const b = x[i + 1] - t;
    const hi = h[i];
    return (a * fitted[i + 1] + b * fitted[i]) / hi - ((a * b) / 6) * ((1 + a / hi) * gamma[i + 1] + (1 + b / hi) * gamma[i]);
  };
  return { x, fitted, df: dfOf(lambda), lambda, rss, predict, derivative: deriv };
}

// ------------------------------------------------------------------ derivatives, area, moving average

/**
 * Numerical first derivative of XY data (points sorted by X; tied X values
 * averaged). Interior points use the second-order three-point formula for
 * uneven spacing (exact for a parabola); the two end points use one-sided
 * differences.
 */
export function derivative(xIn: ReadonlyArray<number | null>, yIn: ReadonlyArray<number | null>): XYCurve {
  const { x, y } = collapseTies(sortedPairs(xIn, yIn));
  const n = x.length;
  if (n < 2) return { x, y: x.map(() => NaN) };
  const d = x.map((_, i) => {
    if (i === 0) return (y[1] - y[0]) / (x[1] - x[0]);
    if (i === n - 1) return (y[n - 1] - y[n - 2]) / (x[n - 1] - x[n - 2]);
    const h1 = x[i] - x[i - 1];
    const h2 = x[i + 1] - x[i];
    return (-h2 / (h1 * (h1 + h2))) * y[i - 1] + ((h2 - h1) / (h1 * h2)) * y[i] + (h1 / (h2 * (h1 + h2))) * y[i + 1];
  });
  return { x, y: d };
}

/**
 * Numerical second derivative (three-point formula for uneven spacing,
 * exact for a parabola). The end points copy their neighbour's value.
 */
export function secondDerivative(xIn: ReadonlyArray<number | null>, yIn: ReadonlyArray<number | null>): XYCurve {
  const { x, y } = collapseTies(sortedPairs(xIn, yIn));
  const n = x.length;
  if (n < 3) return { x, y: x.map(() => NaN) };
  const d = x.map(() => 0);
  for (let i = 1; i < n - 1; i++) {
    const h1 = x[i] - x[i - 1];
    const h2 = x[i + 1] - x[i];
    d[i] = 2 * (y[i - 1] / (h1 * (h1 + h2)) - y[i] / (h1 * h2) + y[i + 1] / (h2 * (h1 + h2)));
  }
  d[0] = d[1];
  d[n - 1] = d[n - 2];
  return { x, y: d };
}

/** Cumulative area under the curve by the trapezoid rule, starting at 0 at the first X (tied X values averaged). */
export function cumulativeIntegral(xIn: ReadonlyArray<number | null>, yIn: ReadonlyArray<number | null>): XYCurve {
  const { x, y } = collapseTies(sortedPairs(xIn, yIn));
  const out = x.map(() => 0);
  for (let i = 1; i < x.length; i++) out[i] = out[i - 1] + ((x[i] - x[i - 1]) * (y[i] + y[i - 1])) / 2;
  return { x, y: out };
}

/**
 * Moving average of a sequence of values (in their order; null = missing).
 * "centered": window [i − (k−1−⌊k/2⌋), i + ⌊k/2⌋] (as R stats::filter(x, rep(1/k, k), sides = 2));
 * "trailing": the k values ending at i (sides = 1). Positions whose window
 * runs past either end, or holds a missing value, are NaN, unless
 * `partial` is true, in which case the available values are averaged.
 */
export function movingAverage(values: ReadonlyArray<number | null>, k: number, opts: { mode?: "centered" | "trailing"; partial?: boolean } = {}): number[] {
  const n = values.length;
  const mode = opts.mode ?? "centered";
  const fwd = mode === "centered" ? Math.floor(k / 2) : 0;
  const back = k - 1 - fwd;
  return values.map((_, i) => {
    let s = 0;
    let c = 0;
    for (let j = i - back; j <= i + fwd; j++) {
      const v = j >= 0 && j < n ? values[j] : undefined;
      if (v != null && Number.isFinite(v)) {
        s += v;
        c++;
      } else if (!opts.partial) return NaN;
    }
    return c ? s / c : NaN;
  });
}
