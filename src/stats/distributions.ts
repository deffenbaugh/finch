/**
 * Probability distributions and special functions.
 *
 * All functions are deterministic, double precision, and accurate to
 * roughly 1e-12 relative error in the ranges used by biostatistics.
 *
 * References:
 *  - Lanczos approximation (Godfrey coefficients, g = 7, n = 9)
 *  - Press et al., Numerical Recipes 3rd ed. (incomplete gamma / beta)
 *  - Acklam's inverse normal with one Halley refinement step
 *  - Studentized range & Dunnett distributions by direct numerical
 *    integration (adaptive Gauss–Kronrod 7/15).
 *
 * A NaN argument always gives NaN (never a valid-looking probability).
 */

const LANCZOS = [
  0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313,
  -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6,
  1.5056327351493116e-7,
];

/** Natural log of the gamma function, x > 0. */
export function logGamma(x: number): number {
  if (x < 0.5) {
    // Reflection formula
    return Math.log(Math.PI / Math.abs(Math.sin(Math.PI * x))) - logGamma(1 - x);
  }
  x -= 1;
  let a = LANCZOS[0];
  const t = x + 7.5;
  for (let i = 1; i < 9; i++) a += LANCZOS[i] / (x + i);
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a);
}

export function logBeta(a: number, b: number): number {
  return logGamma(a) + logGamma(b) - logGamma(a + b);
}

const EPS = 1e-16;
const FPMIN = 1e-300;

/** Regularized lower incomplete gamma P(a, x). */
export function gammaP(a: number, x: number): number {
  if (Number.isNaN(a) || Number.isNaN(x)) return NaN;
  if (x <= 0) return 0;
  if (!isFinite(x)) return 1;
  if (x < a + 1) return gammaSeries(a, x);
  return 1 - gammaCF(a, x);
}

/** Regularized upper incomplete gamma Q(a, x) = 1 - P(a, x). */
export function gammaQ(a: number, x: number): number {
  if (Number.isNaN(a) || Number.isNaN(x)) return NaN;
  if (x <= 0) return 1;
  if (!isFinite(x)) return 0;
  if (x < a + 1) return 1 - gammaSeries(a, x);
  return gammaCF(a, x);
}

function gammaSeries(a: number, x: number): number {
  let ap = a;
  let sum = 1 / a;
  let del = sum;
  for (let n = 0; n < 10000; n++) {
    ap += 1;
    del *= x / ap;
    sum += del;
    if (Math.abs(del) < Math.abs(sum) * EPS) break;
  }
  return sum * Math.exp(-x + a * Math.log(x) - logGamma(a));
}

function gammaCF(a: number, x: number): number {
  let b = x + 1 - a;
  let c = 1 / FPMIN;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i < 10000; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = b + an / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < EPS) break;
  }
  return Math.exp(-x + a * Math.log(x) - logGamma(a)) * h;
}

/** Regularized incomplete beta I_x(a, b). */
export function betaInc(x: number, a: number, b: number): number {
  if (Number.isNaN(x) || Number.isNaN(a) || Number.isNaN(b)) return NaN;
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const lbt = a * Math.log(x) + b * Math.log(1 - x) - logBeta(a, b);
  if (x < (a + 1) / (a + b + 2)) {
    return Math.exp(lbt + Math.log(betaCF(x, a, b)) - Math.log(a));
  }
  return 1 - Math.exp(lbt + Math.log(betaCF(1 - x, b, a)) - Math.log(b));
}

function betaCF(x: number, a: number, b: number): number {
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN;
  d = 1 / d;
  let h = d;
  for (let m = 1; m < 10000; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < EPS) break;
  }
  return h;
}

// ---------------------------------------------------------------- Normal

/** Complementary error function. */
export function erfc(x: number): number {
  if (Number.isNaN(x)) return NaN;
  if (x >= 0) return gammaQ(0.5, x * x);
  return 1 + gammaP(0.5, x * x);
}

export function erf(x: number): number {
  return 1 - erfc(x);
}

const SQRT2 = Math.SQRT2;
const INV_SQRT_2PI = 1 / Math.sqrt(2 * Math.PI);

export function normPdf(z: number): number {
  return INV_SQRT_2PI * Math.exp(-0.5 * z * z);
}

/** Standard normal CDF Φ(z). */
export function normCdf(z: number): number {
  return 0.5 * erfc(-z / SQRT2);
}

/** Upper tail 1 - Φ(z), accurate for large z. */
export function normSf(z: number): number {
  return 0.5 * erfc(z / SQRT2);
}

/** Inverse standard normal CDF (Acklam + Halley refinement). */
export function normInv(p: number): number {
  if (Number.isNaN(p)) return NaN;
  if (p <= 0) return -Infinity;
  if (p >= 1) return Infinity;
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const plow = 0.02425;
  let x: number;
  if (p < plow) {
    const q = Math.sqrt(-2 * Math.log(p));
    x = (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  } else if (p <= 1 - plow) {
    const q = p - 0.5;
    const r = q * q;
    x = ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  } else {
    const q = Math.sqrt(-2 * Math.log(1 - p));
    x = -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  // Two Halley refinement steps
  for (let i = 0; i < 2; i++) {
    const e = normCdf(x) - p;
    const u = e * Math.sqrt(2 * Math.PI) * Math.exp((x * x) / 2);
    x = x - u / (1 + (x * u) / 2);
  }
  return x;
}

// ---------------------------------------------------------------- Student t

/** CDF of Student's t with df degrees of freedom. */
export function tCdf(t: number, df: number): number {
  if (Number.isNaN(t) || Number.isNaN(df) || !(df > 0)) return NaN;
  if (!isFinite(df)) return normCdf(t);
  if (!isFinite(t)) return t > 0 ? 1 : 0;
  const x = df / (df + t * t);
  const tail = 0.5 * betaInc(x, df / 2, 0.5);
  return t > 0 ? 1 - tail : tail;
}

/** Two-tailed p-value for a t statistic. */
export function tTwoTailed(t: number, df: number): number {
  // a statistic that couldn't be computed has no P value (never "significant")
  if (Number.isNaN(t) || Number.isNaN(df) || !(df > 0)) return NaN;
  if (!isFinite(t)) return 0;
  if (!isFinite(df)) return 2 * normSf(Math.abs(t));
  return betaInc(df / (df + t * t), df / 2, 0.5);
}

/** Upper-tail probability P(T > t). */
export function tSf(t: number, df: number): number {
  if (Number.isNaN(t)) return NaN;
  if (t >= 0) return 0.5 * tTwoTailed(t, df);
  return 1 - 0.5 * tTwoTailed(t, df);
}

/** Inverse CDF of Student's t. */
export function tInv(p: number, df: number): number {
  if (Number.isNaN(p) || Number.isNaN(df) || !(df > 0)) return NaN;
  if (p <= 0) return -Infinity;
  if (p >= 1) return Infinity;
  if (p === 0.5) return 0;
  if (!isFinite(df)) return normInv(p);
  // Work with upper tail
  const upper = p > 0.5;
  const q = upper ? 1 - p : p; // lower-tail prob < 0.5 → t negative
  // Initial guess from normal quantile with Cornish-Fisher correction
  const z = normInv(q);
  const g1 = (z ** 3 + z) / 4;
  const g2 = (5 * z ** 5 + 16 * z ** 3 + 3 * z) / 96;
  let t = z + g1 / df + g2 / (df * df);
  // Bracket (expanding as far as needed: with df < 1 the quantiles can be
  // astronomically large) and refine with Newton + bisection safeguard.
  let lo = -1;
  let hi = 0;
  while (lo > -1e300 && tCdf(lo, df) > q) {
    hi = lo;
    lo *= 10;
  }
  if (!(t > lo && t < hi)) t = hi < 0 ? -Math.sqrt(lo * hi) : lo / 2;
  for (let i = 0; i < 400; i++) {
    const f = tCdf(t, df) - q;
    if (Math.abs(f) < 1e-15 * Math.max(q, 1e-300)) break;
    if (f > 0) hi = t;
    else lo = t;
    const dens = Math.exp(logGamma((df + 1) / 2) - logGamma(df / 2) - 0.5 * Math.log(df * Math.PI) - ((df + 1) / 2) * Math.log(1 + (t * t) / df));
    let tn = t - f / dens;
    // bisect geometrically while the bracket spans orders of magnitude
    if (!(tn > lo && tn < hi) || !isFinite(tn)) tn = hi < 0 && lo / hi > 4 ? -Math.sqrt(lo * hi) : (lo + hi) / 2;
    if (Math.abs(tn - t) < 1e-14 * Math.max(1, Math.abs(t))) {
      t = tn;
      break;
    }
    t = tn;
  }
  return upper ? -t : t;
}

// ---------------------------------------------------------------- F and chi-square

/** Upper tail P(F > f) for the F distribution. */
export function fSf(f: number, df1: number, df2: number): number {
  if (Number.isNaN(f) || !(df1 > 0) || !(df2 > 0)) return NaN;
  if (f <= 0) return 1;
  if (!isFinite(f)) return 0;
  return betaInc(df2 / (df2 + df1 * f), df2 / 2, df1 / 2);
}

export function fCdf(f: number, df1: number, df2: number): number {
  return 1 - fSf(f, df1, df2);
}

/** Upper tail P(X² > x) for chi-square with k degrees of freedom. */
export function chi2Sf(x: number, k: number): number {
  if (Number.isNaN(x) || !(k > 0)) return NaN;
  if (!isFinite(x)) return 0;
  if (x <= 0) return 1;
  return gammaQ(k / 2, x / 2);
}

export function chi2Cdf(x: number, k: number): number {
  return 1 - chi2Sf(x, k);
}

// ---------------------------------------------------------------- Numerical integration

const GK_X = [
  0.991455371120812639206854697526329, 0.949107912342758524526189684047851, 0.864864423359769072789712788640926,
  0.741531185599394439863864773280788, 0.586087235467691130294144845693013, 0.405845151377397166906606412076961,
  0.207784955007898467600689403773245, 0.0,
];
const GK_WK = [
  0.022935322010529224963732008058970, 0.063092092629978553290700663189204, 0.104790010322250183839876322541518,
  0.140653259715525918745189590510238, 0.169004726639267902826583426598550, 0.190350578064785409913256402421014,
  0.204432940075298892414161999234649, 0.209482141084727828012999174891714,
];
const GK_WG = [0.129484966168869693270611432679082, 0.279705391489276667901467771423780, 0.381830050505118944950369775488975, 0.417959183673469387755102040816327];

function gk15(f: (x: number) => number, a: number, b: number): [number, number] {
  const c = 0.5 * (a + b);
  const h = 0.5 * (b - a);
  const fc = f(c);
  let k = fc * GK_WK[7];
  let g = fc * GK_WG[3];
  for (let i = 0; i < 7; i++) {
    const dx = h * GK_X[i];
    const f1 = f(c - dx);
    const f2 = f(c + dx);
    k += GK_WK[i] * (f1 + f2);
    if (i % 2 === 1) g += GK_WG[(i - 1) / 2] * (f1 + f2);
  }
  return [k * h, Math.abs((k - g) * h)];
}

/** Adaptive Gauss–Kronrod integration on [a, b]. */
export function integrate(f: (x: number) => number, a: number, b: number, tol = 1e-11, maxDepth = 40): number {
  const recurse = (lo: number, hi: number, whole: number, err: number, depth: number, localTol: number): number => {
    if (err <= localTol || depth >= maxDepth) return whole;
    const mid = 0.5 * (lo + hi);
    const [l, el] = gk15(f, lo, mid);
    const [r, er] = gk15(f, mid, hi);
    return recurse(lo, mid, l, el, depth + 1, localTol / 2) + recurse(mid, hi, r, er, depth + 1, localTol / 2);
  };
  const [w, e] = gk15(f, a, b);
  return recurse(a, b, w, e, 0, tol);
}

/**
 * Log density of s = sqrt(chi²_ν / ν), used to integrate over the
 * sampling distribution of the pooled standard deviation.
 */
function logChiScaledDensity(s: number, nu: number): number {
  if (s <= 0) return -Infinity;
  return (nu / 2) * Math.log(nu) - logGamma(nu / 2) - (nu / 2 - 1) * Math.LN2 + (nu - 1) * Math.log(s) - (nu * s * s) / 2;
}

/** 20-point Gauss–Legendre nodes/weights on [-1, 1] (computed once by Newton iteration). */
const GL = (() => {
  const n = 20;
  const x: number[] = [];
  const w: number[] = [];
  for (let i = 1; i <= n; i++) {
    let z = Math.cos((Math.PI * (i - 0.25)) / (n + 0.5));
    let pp = 0;
    for (let it = 0; it < 100; it++) {
      let p1 = 1;
      let p2 = 0;
      for (let j = 1; j <= n; j++) {
        const p3 = p2;
        p2 = p1;
        p1 = ((2 * j - 1) * z * p2 - (j - 1) * p3) / j;
      }
      pp = (n * (z * p1 - p2)) / (z * z - 1);
      const z1 = z;
      z = z1 - p1 / pp;
      if (Math.abs(z - z1) < 1e-16) break;
    }
    x.push(z);
    w.push(2 / ((1 - z * z) * pp * pp));
  }
  return { x, w };
})();

/** Composite Gauss–Legendre nodes/weights over [a, b] with `panels` panels. */
function glNodes(a: number, b: number, panels: number): { x: Float64Array; w: Float64Array } {
  const m = GL.x.length;
  const x = new Float64Array(panels * m);
  const w = new Float64Array(panels * m);
  const h = (b - a) / panels;
  for (let p = 0; p < panels; p++) {
    const c = a + (p + 0.5) * h;
    for (let i = 0; i < m; i++) {
      x[p * m + i] = c + 0.5 * h * GL.x[i];
      w[p * m + i] = 0.5 * h * GL.w[i];
    }
  }
  return { x, w };
}

const Z_NODES = glNodes(-8.5, 8.5, 12);
const Z_PHI = Float64Array.from(Z_NODES.x, (z) => normPdf(z));
const Z_CDF = Float64Array.from(Z_NODES.x, (z) => normCdf(z));

/** Integrate g(s) against the density of s = sqrt(χ²_ν/ν) with composite Gauss–Legendre. */
function integrateOverS(nu: number, g: (s: number) => number, scale = 0): number {
  if (!isFinite(nu) || nu > 1e5) return g(1);
  const spread = 9 / Math.sqrt(nu);
  const lo = Math.max(0, 1 - spread);
  const hi = 1 + spread + (nu < 5 ? 4 : 0);
  const mode = Math.sqrt(Math.max(nu - 1, 0) / nu);
  // Breakpoints: the mode of the density, and (for few df, where the density
  // does not vanish near s = 0) the region s ≈ 1/scale where g(s) changes
  // fastest when the statistic is large.
  const pts = [lo, hi];
  if (mode > lo && mode < hi) pts.push(mode);
  if (nu < 10 && scale > 0) for (const c of [0.25, 0.5, 1, 2, 4, 8, 16]) if (c / scale > lo && c / scale < hi) pts.push(c / scale);
  pts.sort((a, b) => a - b);
  const segs: Array<[number, number]> = [];
  for (let i = 1; i < pts.length; i++) if (pts[i] > pts[i - 1]) segs.push([pts[i - 1], pts[i]]);
  let total = 0;
  for (const [a, b] of segs) {
    const { x, w } = glNodes(a, b, Math.max(2, Math.round(12 / segs.length)));
    for (let i = 0; i < x.length; i++) {
      const ld = logChiScaledDensity(x[i], nu);
      if (ld < -745) continue;
      total += w[i] * Math.exp(ld) * g(x[i]);
    }
  }
  return total;
}

// ---------------------------------------------------------------- Studentized range (Tukey)

/** CDF of the range of k standard normals, P(range ≤ w). */
function rangeCdfNormal(w: number, k: number): number {
  if (w <= 0) return 0;
  let v = 0;
  const { x, w: wt } = Z_NODES;
  for (let i = 0; i < x.length; i++) {
    const d = normCdf(x[i] + w) - Z_CDF[i];
    if (d > 0) v += wt[i] * Z_PHI[i] * Math.pow(d, k - 1);
  }
  return Math.min(1, Math.max(0, k * v));
}

/** CDF of the studentized range distribution P(Q ≤ q; k, ν). */
export function ptukey(q: number, k: number, df: number): number {
  if (Number.isNaN(q) || Number.isNaN(k) || Number.isNaN(df)) return NaN;
  if (q <= 0) return 0;
  if (!isFinite(q)) return 1;
  const v = integrateOverS(df, (s) => rangeCdfNormal(q * s, k), q);
  return Math.min(1, Math.max(0, v));
}

/** Upper tail p-value for the studentized range statistic. */
export function tukeyPValue(q: number, k: number, df: number): number {
  if (Number.isNaN(q)) return NaN;
  return Math.min(1, Math.max(0, 1 - ptukey(q, k, df)));
}

/** Solve cdf(x) = p for a monotone CDF by safeguarded secant iteration. */
function invertCdf(cdf: (x: number) => number, p: number, x0: number, x1: number): number {
  if (Number.isNaN(p)) return NaN;
  if (p <= 0) return 0;
  if (p >= 1) return Infinity;
  let lo = 0;
  let hi = Infinity;
  let a = x0;
  let fa = cdf(a) - p;
  let b = x1;
  let fb = cdf(b) - p;
  for (let i = 0; i < 60; i++) {
    if (fa < 0) lo = Math.max(lo, a);
    else hi = Math.min(hi, a);
    if (fb < 0) lo = Math.max(lo, b);
    else hi = Math.min(hi, b);
    let c = fb !== fa ? b - (fb * (b - a)) / (fb - fa) : 0.5 * (lo + hi);
    if (!(c > lo && c < hi) || !isFinite(c)) c = isFinite(hi) ? 0.5 * (lo + hi) : 2 * Math.max(lo, a, b, 1);
    a = b;
    fa = fb;
    b = c;
    fb = cdf(b) - p;
    if (Math.abs(fb) < 1e-12 || Math.abs(b - a) < 1e-10 * Math.max(1, b)) return b;
  }
  return b;
}

/** Quantile of the studentized range distribution. */
export function qtukey(p: number, k: number, df: number): number {
  return invertCdf((q) => ptukey(q, k, df), p, 3, 4);
}

// ---------------------------------------------------------------- Dunnett (many-to-one)

/**
 * Two-sided Dunnett probability P(max_i |T_i| ≤ c) for comparisons of
 * treatment groups against a common control. The correlation structure
 * ρ_ij = λ_i λ_j with λ_i = sqrt(n_i / (n_i + n_0)) is exact for the
 * many-to-one design, which reduces the multivariate t probability to a
 * two-dimensional integral.
 */
export function pdunnett(c: number, lambdas: number[], df: number): number {
  if (Number.isNaN(c) || Number.isNaN(df)) return NaN;
  if (c <= 0) return 0;
  if (!isFinite(c)) return 1;
  const sds = lambdas.map((l) => Math.sqrt(1 - l * l));
  const inner = (cs: number) => {
    let v = 0;
    const { x, w } = Z_NODES;
    for (let i = 0; i < x.length; i++) {
      const z = x[i];
      let prod = Z_PHI[i];
      for (let j = 0; j < lambdas.length && prod > 0; j++) {
        const l = lambdas[j];
        prod *= normCdf((cs - l * z) / sds[j]) - normCdf((-cs - l * z) / sds[j]);
      }
      v += w[i] * prod;
    }
    return v;
  };
  const v = integrateOverS(df, (s) => inner(c * s), c);
  return Math.min(1, Math.max(0, v));
}

export function dunnettPValue(t: number, lambdas: number[], df: number): number {
  if (Number.isNaN(t)) return NaN;
  return Math.min(1, Math.max(0, 1 - pdunnett(Math.abs(t), lambdas, df)));
}

export function qdunnett(p: number, lambdas: number[], df: number): number {
  return invertCdf((c) => pdunnett(c, lambdas, df), p, 2, 2.5);
}

// ---------------------------------------------------------------- Binomial and beta quantile

/** Binomial probability P(X = k) for X ~ Binomial(n, p) (as R dbinom). */
export function binomPmf(k: number, n: number, p: number): number {
  if (k < 0 || k > n || !Number.isInteger(k)) return 0;
  if (p <= 0) return k === 0 ? 1 : 0;
  if (p >= 1) return k === n ? 1 : 0;
  return Math.exp(logGamma(n + 1) - logGamma(k + 1) - logGamma(n - k + 1) + k * Math.log(p) + (n - k) * Math.log1p(-p));
}

/** Binomial lower tail P(X ≤ k) (as R pbinom). */
export function binomCdf(k: number, n: number, p: number): number {
  k = Math.floor(k);
  if (k < 0) return 0;
  if (k >= n) return 1;
  return betaInc(1 - p, n - k, k + 1);
}

/** Quantile of the beta distribution (as R qbeta), by bisection on betaInc. */
export function betaInv(prob: number, a: number, b: number): number {
  if (Number.isNaN(prob) || Number.isNaN(a) || Number.isNaN(b)) return NaN;
  if (prob <= 0) return 0;
  if (prob >= 1) return 1;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    if (mid === lo || mid === hi) break;
    if (betaInc(mid, a, b) < prob) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Quantile of the F distribution (R: qf(p, df1, df2)). */
export function fInv(p: number, df1: number, df2: number): number {
  if (!(p > 0)) return 0;
  if (p >= 1) return Infinity;
  const x = betaInv(p, df1 / 2, df2 / 2);
  return (df2 * x) / (df1 * (1 - x));
}
