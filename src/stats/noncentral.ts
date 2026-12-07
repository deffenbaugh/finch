/**
 * Noncentral t and F distributions, the F quantile, and a bracketing root
 * finder. Used by effect-size confidence intervals and power analysis.
 *
 * - ptNoncentral: Lenth (1989), algorithm AS 243, the method R's pt(q, df, ncp) uses.
 * - pfNoncentral: Poisson mixture of incomplete beta functions, as R's pf(q, df1, df2, ncp).
 */
import { betaInc, fSf, logGamma, normCdf, normSf, tCdf } from "./distributions";

/**
 * Brent's root finder on [lo, hi]; f(lo) and f(hi) must have opposite signs
 * (returns NaN otherwise). Equivalent in purpose to R's uniroot.
 */
export function brentSolve(f: (x: number) => number, lo: number, hi: number, tol = 1e-12, maxIter = 300): number {
  let a = lo;
  let b = hi;
  let fa = f(a);
  let fb = f(b);
  if (Number.isNaN(fa) || Number.isNaN(fb)) return NaN;
  if (fa === 0) return a;
  if (fb === 0) return b;
  if (fa * fb > 0) return NaN;
  let c = a;
  let fc = fa;
  let d = b - a;
  let e = d;
  for (let i = 0; i < maxIter; i++) {
    if (fb * fc > 0) {
      c = a;
      fc = fa;
      d = b - a;
      e = d;
    }
    if (Math.abs(fc) < Math.abs(fb)) {
      a = b;
      b = c;
      c = a;
      fa = fb;
      fb = fc;
      fc = fa;
    }
    const tol1 = 2 * Number.EPSILON * Math.abs(b) + 0.5 * tol;
    const xm = 0.5 * (c - b);
    if (Math.abs(xm) <= tol1 || fb === 0) return b;
    if (Math.abs(e) >= tol1 && Math.abs(fa) > Math.abs(fb)) {
      const s = fb / fa;
      let p: number;
      let q: number;
      if (a === c) {
        p = 2 * xm * s;
        q = 1 - s;
      } else {
        const qq = fa / fc;
        const r = fb / fc;
        p = s * (2 * xm * qq * (qq - r) - (b - a) * (r - 1));
        q = (qq - 1) * (r - 1) * (s - 1);
      }
      if (p > 0) q = -q;
      p = Math.abs(p);
      if (2 * p < Math.min(3 * xm * q - Math.abs(tol1 * q), Math.abs(e * q))) {
        e = d;
        d = p / q;
      } else {
        d = xm;
        e = d;
      }
    } else {
      d = xm;
      e = d;
    }
    a = b;
    fa = fb;
    b += Math.abs(d) > tol1 ? d : xm > 0 ? tol1 : -tol1;
    fb = f(b);
  }
  return b;
}

/** Lower-tail CDF P(T ≤ t) of the noncentral t distribution (AS 243, as R pt(t, df, ncp)). */
export function ptNoncentral(t: number, df: number, ncp: number): number {
  if ([t, df, ncp].some(Number.isNaN) || !(df > 0)) return NaN;
  if (ncp === 0) return tCdf(t, df);
  if (!isFinite(t)) return t > 0 ? 1 : 0;
  let negdel = false;
  let tt = t;
  let del = ncp;
  if (t < 0) {
    if (ncp > 40) return 0;
    negdel = true;
    tt = -t;
    del = -ncp;
  }
  if (df > 4e5 || del * del > 2 * Math.LN2 * 1021) {
    // normal approximation for huge df or ncp (as R)
    const s = 1 / (4 * df);
    const z = (tt * (1 - s) - del) / Math.sqrt(1 + tt * tt * 2 * s);
    return negdel ? normSf(z) : normCdf(z);
  }
  let x = t * t;
  x = x / (x + df);
  let tnc = 0;
  if (x > 0) {
    const lambda = del * del;
    let p = 0.5 * Math.exp(-0.5 * lambda);
    let q = Math.sqrt(2 / Math.PI) * p * del;
    let s = 0.5 - p;
    if (s < 1e-7) s = -0.5 * Math.expm1(-0.5 * lambda);
    let a = 0.5;
    const b = 0.5 * df;
    const rxb = Math.pow(1 - x, b);
    const albeta = 0.5 * Math.log(Math.PI) + logGamma(b) - logGamma(0.5 + b);
    let xodd = betaInc(x, a, b);
    let godd = 2 * rxb * Math.exp(a * Math.log(x) - albeta);
    let tn = b * x;
    let xeven = tn < Number.EPSILON ? tn : 1 - rxb;
    let geven = tn * rxb;
    tnc = p * xodd + q * xeven;
    for (let it = 1; it <= 1000; it++) {
      a += 1;
      xodd -= godd;
      xeven -= geven;
      godd *= (x * (a + b - 1)) / a;
      geven *= (x * (a + b - 0.5)) / (a + 0.5);
      p *= lambda / (2 * it);
      q *= lambda / (2 * it + 1);
      tnc += p * xodd + q * xeven;
      s -= p;
      if (s < -1e-10) break;
      if (s <= 0 && it > 1) break;
      const errbd = 2 * s * (xodd - godd);
      if (Math.abs(errbd) < 1e-12) break;
    }
  }
  tnc += normCdf(-del);
  const v = Math.min(tnc, 1);
  return negdel ? 1 - v : v;
}

/**
 * The noncentrality parameter ncp at which P(T ≤ t | df, ncp) = prob.
 * Used to invert a t statistic into a confidence interval for ncp (and so for Cohen's d).
 */
export function ncpForT(t: number, df: number, prob: number): number {
  if (!isFinite(t) || !(df > 0)) return NaN;
  const f = (ncp: number) => ptNoncentral(t, df, ncp) - prob;
  // P(T ≤ t) decreases as ncp increases
  let lo = t - 10;
  let hi = t + 10;
  for (let i = 0; i < 60 && f(lo) < 0; i++) lo -= 10 * (i + 1);
  for (let i = 0; i < 60 && f(hi) > 0; i++) hi += 10 * (i + 1);
  return brentSolve(f, lo, hi, 1e-11);
}

/** Upper-tail P(F > f) of the noncentral F distribution (as R pf(f, df1, df2, ncp, lower.tail = FALSE)). */
export function pfNoncentralUpper(f: number, df1: number, df2: number, ncp: number): number {
  if ([f, df1, df2, ncp].some(Number.isNaN) || !(df1 > 0) || !(df2 > 0) || ncp < 0) return NaN;
  if (ncp === 0) return fSf(f, df1, df2);
  if (f <= 0) return 1;
  if (!isFinite(f)) return 0;
  // P(F ≤ f) = Σ_j Pois(j; λ/2) I_x(df1/2 + j, df2/2) with x = df1 f / (df1 f + df2)
  const x = (df1 * f) / (df1 * f + df2);
  const h = ncp / 2;
  const a = df1 / 2;
  const b = df2 / 2;
  const mode = Math.floor(h);
  const logPois = (j: number) => -h + j * Math.log(h) - logGamma(j + 1);
  // the upper tail of each beta term is 1 - I_x; sum those directly for accuracy
  let total = 0;
  for (let j = mode; ; j++) {
    const w = Math.exp(logPois(j));
    total += w * (1 - betaInc(x, a + j, b));
    if ((w < 1e-17 && j > mode + 5) || j > mode + 100000) break;
  }
  for (let j = mode - 1; j >= 0; j--) {
    const w = Math.exp(logPois(j));
    total += w * (1 - betaInc(x, a + j, b));
    if (w < 1e-17) break;
  }
  return Math.min(1, Math.max(0, total));
}

/** Quantile of the (central) F distribution: the f with P(F > f) = upper. */
export function fInvUpper(upper: number, df1: number, df2: number): number {
  if (!(upper > 0 && upper < 1) || !(df1 > 0) || !(df2 > 0)) return NaN;
  let hi = 1;
  while (fSf(hi, df1, df2) > upper && hi < 1e300) hi *= 2;
  return brentSolve((f) => fSf(f, df1, df2) - upper, 0, hi, 1e-13 * Math.max(1, hi));
}
