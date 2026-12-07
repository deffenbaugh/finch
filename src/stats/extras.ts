/**
 * Additional analyses: normality tests, outlier detection, multiple-testing
 * corrections, area under the curve, frequency distributions, effect sizes
 * and Games-Howell / Holm-Šídák comparisons.
 */
import { clean, mean, median, percentile, sortedCopy, variance } from "./descriptive";
import { chi2Sf, normCdf, normInv, normSf, qtukey, tInv, tSf, tTwoTailed, tukeyPValue } from "./distributions";
import type { Comparison } from "./anova";

// ------------------------------------------------------------------ normality

export interface NormalityResult {
  name: string;
  statistic: number;
  statLabel: string;
  p: number;
  /** Minimum n this test needs; when n is smaller the test is skipped. */
  minN: number;
  ok: boolean;
}

function poly(c: number[], x: number): number {
  let r = 0;
  for (let i = c.length - 1; i >= 0; i--) r = r * x + c[i];
  return r;
}

/** Shapiro-Wilk W test (Royston 1995, algorithm AS R94 — the same as R's shapiro.test). */
export function shapiroWilk(xIn: ReadonlyArray<number>): { W: number; p: number } {
  const x = sortedCopy(xIn);
  const n = x.length;
  if (n < 3 || n > 5000) return { W: NaN, p: NaN };
  if (x[n - 1] - x[0] === 0) return { W: NaN, p: NaN };
  const nn2 = Math.floor(n / 2);
  const a = new Array<number>(nn2).fill(0);
  if (n === 3) a[0] = Math.SQRT1_2;
  else {
    const an25 = n + 0.25;
    const m: number[] = [];
    let summ2 = 0;
    for (let i = 1; i <= nn2; i++) {
      const mi = normInv((i - 0.375) / an25);
      m.push(mi);
      summ2 += mi * mi;
    }
    summ2 *= 2;
    const ssumm2 = Math.sqrt(summ2);
    const rsn = 1 / Math.sqrt(n);
    const c1 = [0, 0.221157, -0.147981, -2.07119, 4.434685, -2.706056];
    const c2 = [0, 0.042981, -0.293762, -1.752461, 5.682633, -3.582633];
    const a1 = poly(c1, rsn) - m[0] / ssumm2;
    let i1: number;
    let fac: number;
    if (n > 5) {
      i1 = 3;
      const a2 = -m[1] / ssumm2 + poly(c2, rsn);
      fac = Math.sqrt((summ2 - 2 * m[0] * m[0] - 2 * m[1] * m[1]) / (1 - 2 * a1 * a1 - 2 * a2 * a2));
      a[1] = a2;
    } else {
      i1 = 2;
      fac = Math.sqrt((summ2 - 2 * m[0] * m[0]) / (1 - 2 * a1 * a1));
    }
    a[0] = a1;
    for (let i = i1; i <= nn2; i++) a[i - 1] = -m[i - 1] / fac;
  }
  // W = (Σ a_i (x_(n+1-i) - x_(i)))² / SS
  let num = 0;
  for (let i = 0; i < nn2; i++) num += a[i] * (x[n - 1 - i] - x[i]);
  const mu = mean(x);
  const ss = x.reduce((s, v) => s + (v - mu) ** 2, 0);
  const W = Math.min(1, (num * num) / ss);
  const w1 = 1 - W;
  if (n === 3) {
    const p = Math.max(0, 1.90985931710274 * (Math.asin(Math.sqrt(W)) - 1.0471975511966));
    return { W, p: Math.min(1, p) };
  }
  let y = Math.log(w1);
  const xx = Math.log(n);
  let mm: number;
  let s: number;
  if (n <= 11) {
    const gamma = poly([-2.273, 0.459], n);
    if (y >= gamma) return { W, p: 1e-99 };
    y = -Math.log(gamma - y);
    mm = poly([0.544, -0.39978, 0.025054, -6.714e-4], n);
    s = Math.exp(poly([1.3822, -0.77857, 0.062767, -0.0020322], n));
  } else {
    mm = poly([-1.5861, -0.31082, -0.083751, 0.0038915], xx);
    s = Math.exp(poly([-0.4803, -0.082676, 0.0030302], xx));
  }
  return { W, p: normSf((y - mm) / s) };
}

/** D'Agostino-Pearson omnibus K² test (as scipy.stats.normaltest). Needs n ≥ 8. */
export function dagostinoPearson(xIn: ReadonlyArray<number>): { K2: number; p: number; skewZ: number; kurtZ: number; skewness: number; kurtosis: number } {
  const x = [...xIn];
  const n = x.length;
  const mu = mean(x);
  let m2 = 0;
  let m3 = 0;
  let m4 = 0;
  for (const v of x) {
    const d = v - mu;
    m2 += d * d;
    m3 += d * d * d;
    m4 += d * d * d * d;
  }
  m2 /= n;
  m3 /= n;
  m4 /= n;
  const b1 = m3 / Math.pow(m2, 1.5);
  const b2 = m4 / (m2 * m2);
  // skewness test
  const y = b1 * Math.sqrt(((n + 1) * (n + 3)) / (6 * (n - 2)));
  const beta2 = (3 * (n * n + 27 * n - 70) * (n + 1) * (n + 3)) / ((n - 2) * (n + 5) * (n + 7) * (n + 9));
  const W2 = -1 + Math.sqrt(2 * (beta2 - 1));
  const delta = 1 / Math.sqrt(0.5 * Math.log(W2));
  const alpha = Math.sqrt(2 / (W2 - 1));
  const ya = y / alpha;
  const Z1 = delta * Math.log(ya + Math.sqrt(ya * ya + 1));
  // kurtosis test
  const E = (3 * (n - 1)) / (n + 1);
  const varb2 = (24 * n * (n - 2) * (n - 3)) / ((n + 1) * (n + 1) * (n + 3) * (n + 5));
  const xk = (b2 - E) / Math.sqrt(varb2);
  const sqrtbeta1 = ((6 * (n * n - 5 * n + 2)) / ((n + 7) * (n + 9))) * Math.sqrt((6 * (n + 3) * (n + 5)) / (n * (n - 2) * (n - 3)));
  const A = 6 + (8 / sqrtbeta1) * (2 / sqrtbeta1 + Math.sqrt(1 + 4 / (sqrtbeta1 * sqrtbeta1)));
  const term1 = 1 - 2 / (9 * A);
  const denom = 1 + xk * Math.sqrt(2 / (A - 4));
  const term2 = Math.sign(denom) * Math.cbrt((1 - 2 / A) / Math.abs(denom));
  const Z2 = (term1 - term2) / Math.sqrt(2 / (9 * A));
  const K2 = Z1 * Z1 + Z2 * Z2;
  return { K2, p: chi2Sf(K2, 2), skewZ: Z1, kurtZ: Z2, skewness: b1, kurtosis: b2 - 3 };
}

/** Kolmogorov-Smirnov normality test with Dallal-Wilkinson-Lilliefors P value (as nortest::lillie.test). */
export function lilliefors(xIn: ReadonlyArray<number>): { D: number; p: number } {
  const x = sortedCopy(xIn);
  const n = x.length;
  const mu = mean(x);
  const s = Math.sqrt(variance(x));
  let D = 0;
  x.forEach((v, i) => {
    const p = normCdf((v - mu) / s);
    D = Math.max(D, (i + 1) / n - p, p - i / n);
  });
  let Kd = D;
  let nd = n;
  if (n > 100) {
    Kd = D * Math.pow(n / 100, 0.49);
    nd = 100;
  }
  let p = Math.exp(-7.01256 * Kd * Kd * (nd + 2.78019) + 2.99587 * Kd * Math.sqrt(nd + 2.78019) - 0.122119 + 0.974598 / Math.sqrt(nd) + 1.67997 / nd);
  if (p > 0.1) {
    const KK = (Math.sqrt(n) - 0.01 + 0.85 / Math.sqrt(n)) * D;
    if (KK <= 0.302) p = 1;
    else if (KK <= 0.5) p = 2.76773 - 19.828315 * KK + 80.709644 * KK ** 2 - 138.55152 * KK ** 3 + 81.218052 * KK ** 4;
    else if (KK <= 0.9) p = -4.901232 + 40.662806 * KK - 97.490286 * KK ** 2 + 94.029866 * KK ** 3 - 32.355711 * KK ** 4;
    else if (KK <= 1.31) p = 6.198765 - 19.558097 * KK + 23.186922 * KK ** 2 - 12.234627 * KK ** 3 + 2.423045 * KK ** 4;
    else p = 0;
  }
  return { D, p: Math.max(0, Math.min(1, p)) };
}

/** Anderson-Darling normality test (as nortest::ad.test). Needs n ≥ 8. */
export function andersonDarling(xIn: ReadonlyArray<number>): { A2: number; p: number } {
  const x = sortedCopy(xIn);
  const n = x.length;
  const mu = mean(x);
  const s = Math.sqrt(variance(x));
  let h = 0;
  for (let i = 0; i < n; i++) {
    const z1 = (x[i] - mu) / s;
    const z2 = (x[n - 1 - i] - mu) / s;
    h += (2 * (i + 1) - 1) * (Math.log(normCdf(z1)) + Math.log(normSf(z2)));
  }
  const A = -n - h / n;
  const AA = (1 + 0.75 / n + 2.25 / (n * n)) * A;
  let p: number;
  if (AA < 0.2) p = 1 - Math.exp(-13.436 + 101.14 * AA - 223.73 * AA * AA);
  else if (AA < 0.34) p = 1 - Math.exp(-8.318 + 42.796 * AA - 59.938 * AA * AA);
  else if (AA < 0.6) p = Math.exp(0.9177 - 4.279 * AA - 1.38 * AA * AA);
  else if (AA < 10) p = Math.exp(1.2937 - 5.709 * AA + 0.0186 * AA * AA);
  else p = 3.7e-24;
  return { A2: A, p: Math.max(0, Math.min(1, p)) };
}

/** Run all four normality tests on one sample. */
export function normalityTests(values: ReadonlyArray<number | null>): NormalityResult[] {
  const x = clean(values);
  const n = x.length;
  const constant = n > 0 && x.every((v) => v === x[0]);
  const out: NormalityResult[] = [];
  const add = (name: string, statLabel: string, minN: number, fn: () => { stat: number; p: number }) => {
    if (n < minN || constant) out.push({ name, statLabel, statistic: NaN, p: NaN, minN, ok: false });
    else {
      const r = fn();
      out.push({ name, statLabel, statistic: r.stat, p: r.p, minN, ok: Number.isFinite(r.p) });
    }
  };
  add("D'Agostino & Pearson test", "K2", 8, () => {
    const r = dagostinoPearson(x);
    return { stat: r.K2, p: r.p };
  });
  add("Anderson-Darling test", "A2*", 8, () => {
    const r = andersonDarling(x);
    return { stat: r.A2, p: r.p };
  });
  add("Shapiro-Wilk test", "W", 3, () => {
    const r = shapiroWilk(x);
    return { stat: r.W, p: r.p };
  });
  add("Kolmogorov-Smirnov test", "KS distance", 5, () => {
    const r = lilliefors(x);
    return { stat: r.D, p: r.p };
  });
  return out;
}

/** Theoretical normal quantiles (Blom plotting positions) for a QQ plot. */
export function qqPoints(values: ReadonlyArray<number | null>): Array<{ theoretical: number; sample: number }> {
  const x = sortedCopy(clean(values));
  const n = x.length;
  return x.map((v, i) => ({ theoretical: normInv((i + 1 - 0.375) / (n + 0.25)), sample: v }));
}

// ------------------------------------------------------------------ outliers

export interface OutlierResult {
  method: "grubbs" | "rout";
  /** Indexes into the cleaned value array that are outliers. */
  outliers: number[];
  values: number[];
  cleaned: number[];
  details: Array<{ value: number; statistic: number; p: number }>;
}

/** Iterative two-sided Grubbs test (extreme studentized deviate). */
export function grubbs(values: ReadonlyArray<number>, alpha = 0.05): OutlierResult {
  const x = [...values];
  const alive = x.map((_, i) => i);
  const outliers: number[] = [];
  const details: OutlierResult["details"] = [];
  while (alive.length >= 3) {
    const v = alive.map((i) => x[i]);
    const n = v.length;
    const mu = mean(v);
    const s = Math.sqrt(variance(v));
    if (!(s > 0)) break;
    let best = 0;
    for (let k = 1; k < n; k++) if (Math.abs(v[k] - mu) > Math.abs(v[best] - mu)) best = k;
    const G = Math.abs(v[best] - mu) / s;
    const t2 = (n * (n - 2) * G * G) / ((n - 1) ** 2 - n * G * G);
    const p = t2 > 0 && Number.isFinite(t2) ? Math.min(1, 2 * n * tSf(Math.sqrt(t2), n - 2)) : 0;
    details.push({ value: v[best], statistic: G, p });
    if (p >= alpha) break;
    outliers.push(alive[best]);
    alive.splice(best, 1);
  }
  return { method: "grubbs", outliers, values: x, cleaned: x.filter((_, i) => !outliers.includes(i)), details };
}

/**
 * ROUT outlier detection for a single group (Motulsky & Brown 2006):
 * robust (Lorentzian) fit of the center, robust SD of residuals (RSDR),
 * then a false-discovery-rate test on the residuals at the chosen Q (%).
 */
export function rout(values: ReadonlyArray<number>, Q = 1): OutlierResult {
  const x = [...values];
  const n = x.length;
  if (n < 3) return { method: "rout", outliers: [], values: x, cleaned: x, details: [] };
  // Robust location by iteratively reweighted least squares with Lorentzian weights
  let c = median(x);
  let rsdr = 0;
  for (let it = 0; it < 100; it++) {
    const res = x.map((v) => Math.abs(v - c));
    rsdr = (percentile(res, 0.6827) * n) / (n - 1);
    if (!(rsdr > 0)) break;
    let sw = 0;
    let swx = 0;
    for (const v of x) {
      const w = 1 / (1 + ((v - c) / rsdr) ** 2);
      sw += w;
      swx += w * v;
    }
    const next = swx / sw;
    if (Math.abs(next - c) < 1e-12 * (1 + Math.abs(c))) {
      c = next;
      break;
    }
    c = next;
  }
  const res = x.map((v) => Math.abs(v - c));
  rsdr = (percentile(res, 0.6827) * n) / (n - 1);
  const details = x.map((v, i) => {
    const t = rsdr > 0 ? res[i] / rsdr : 0;
    return { value: v, statistic: t, p: rsdr > 0 ? tTwoTailed(t, n - 1) : 1 };
  });
  const order = x.map((_, i) => i).sort((a, b) => res[b] - res[a]);
  const outliers: number[] = [];
  const q = Q / 100;
  for (let k = 0; k < order.length; k++) {
    const i = order[k];
    const alphaK = (q * (n - k)) / n;
    if (details[i].p < alphaK) outliers.push(i);
    else break;
  }
  return { method: "rout", outliers, values: x, cleaned: x.filter((_, i) => !outliers.includes(i)), details };
}

// ------------------------------------------------------------------ multiple testing

export type FdrMethod = "bky" | "bh" | "by" | "holm" | "sidak" | "bonferroni" | "none";

/** Benjamini-Hochberg adjusted P values (q values). */
export function bhAdjust(p: number[]): number[] {
  const m = p.length;
  const idx = p.map((_, i) => i).sort((a, b) => p[a] - p[b]);
  const out = new Array<number>(m);
  let prev = 1;
  for (let k = m - 1; k >= 0; k--) {
    const i = idx[k];
    prev = Math.min(prev, (p[i] * m) / (k + 1));
    out[i] = Math.min(1, prev);
  }
  return out;
}

/** Benjamini-Yekutieli adjusted P values. */
export function byAdjust(p: number[]): number[] {
  const m = p.length;
  let cm = 0;
  for (let i = 1; i <= m; i++) cm += 1 / i;
  return bhAdjust(p).map((q) => Math.min(1, q * cm));
}

/** Holm-Šídák step-down adjusted P values. */
export function holmSidakAdjust(p: number[]): number[] {
  const m = p.length;
  const idx = p.map((_, i) => i).sort((a, b) => p[a] - p[b]);
  const out = new Array<number>(m);
  let prev = 0;
  idx.forEach((i, k) => {
    prev = Math.max(prev, 1 - Math.pow(1 - p[i], m - k));
    out[i] = Math.min(1, prev);
  });
  return out;
}

/** Discoveries for the two-stage step-up method of Benjamini, Krieger & Yekutieli at FDR Q. */
function bkyDiscoveries(p: number[], Q: number): boolean[] {
  const m = p.length;
  const q1 = Q / (1 + Q);
  const stage = (q: number) => {
    const idx = p.map((_, i) => i).sort((a, b) => p[a] - p[b]);
    let r = 0;
    idx.forEach((i, k) => {
      if (p[i] <= ((k + 1) / m) * q) r = k + 1;
    });
    const set = new Set(idx.slice(0, r));
    return { r, set };
  };
  const s1 = stage(q1);
  if (s1.r === 0) return p.map(() => false);
  if (s1.r === m) return p.map(() => true);
  const m0 = m - s1.r;
  const s2 = stage((q1 * m) / m0);
  return p.map((_, i) => s2.set.has(i));
}

/** BKY q values: the smallest FDR at which each P value would be a discovery. */
export function bkyAdjust(p: number[]): number[] {
  return p.map((_, i) => {
    let lo = 0;
    let hi = 1;
    if (!bkyDiscoveries(p, hi)[i]) return 1;
    for (let it = 0; it < 40; it++) {
      const mid = (lo + hi) / 2;
      if (bkyDiscoveries(p, mid)[i]) hi = mid;
      else lo = mid;
    }
    return hi;
  });
}

export function adjustP(p: number[], method: FdrMethod): number[] {
  switch (method) {
    case "bky":
      return bkyAdjust(p);
    case "bh":
      return bhAdjust(p);
    case "by":
      return byAdjust(p);
    case "holm":
      return holmSidakAdjust(p);
    case "sidak":
      return p.map((x) => Math.min(1, 1 - Math.pow(1 - x, p.length)));
    case "bonferroni":
      return p.map((x) => Math.min(1, x * p.length));
    default:
      return [...p];
  }
}

export const FDR_LABEL: Record<FdrMethod, string> = {
  bky: "Two-stage step-up (Benjamini, Krieger & Yekutieli) FDR",
  bh: "Benjamini-Hochberg FDR",
  by: "Benjamini-Yekutieli FDR",
  holm: "Holm-Šídák",
  sidak: "Šídák-Bonferroni",
  bonferroni: "Bonferroni",
  none: "None (uncorrected)",
};

// ------------------------------------------------------------------ post tests

/** Games-Howell comparisons (unequal variances, Welch df, studentized range). */
export function gamesHowell(groups: ReadonlyArray<ReadonlyArray<number>>, labels: string[], alpha = 0.05): Comparison[] {
  const k = groups.length;
  const st = groups.map((g) => ({ m: mean([...g]), v: variance([...g]), n: g.length }));
  const out: Comparison[] = [];
  for (let a = 0; a < k; a++)
    for (let b = a + 1; b < k; b++) {
      const A = st[a];
      const B = st[b];
      const va = A.v / A.n;
      const vb = B.v / B.n;
      const df = (va + vb) ** 2 / (va ** 2 / (A.n - 1) + vb ** 2 / (B.n - 1));
      const se = Math.sqrt((va + vb) / 2);
      const diff = A.m - B.m;
      const q = Math.abs(diff) / se;
      const p = tukeyPValue(q, k, df);
      const crit = qtukey(1 - alpha, k, df);
      out.push({
        a,
        b,
        labelA: labels[a],
        labelB: labels[b],
        meanDiff: diff,
        ciLower: diff - crit * se,
        ciUpper: diff + crit * se,
        statistic: q,
        statLabel: "q",
        df,
        pAdjusted: Math.min(1, p),
        pUnadjusted: tTwoTailed(diff / Math.sqrt(va + vb), df),
        significant: p < alpha,
      });
    }
  return out;
}

/** Holm-Šídák comparisons using the pooled ANOVA error (no confidence intervals). */
export function holmSidakComparisons(means: number[], ns: number[], mse: number, df: number, labels: string[], opts: { control?: number; alpha?: number } = {}): Comparison[] {
  const alpha = opts.alpha ?? 0.05;
  const pairs: Array<[number, number]> = [];
  for (let i = 0; i < means.length; i++) for (let j = i + 1; j < means.length; j++) pairs.push([i, j]);
  const raw = pairs.map(([a, b]) => {
    const diff = means[a] - means[b];
    const se = Math.sqrt(mse * (1 / ns[a] + 1 / ns[b]));
    const t = diff / se;
    return { a, b, diff, t, p: tTwoTailed(t, df) };
  });
  const adj = holmSidakAdjust(raw.map((r) => r.p));
  return raw.map((r, i) => ({
    a: r.a,
    b: r.b,
    labelA: labels[r.a],
    labelB: labels[r.b],
    meanDiff: r.diff,
    ciLower: NaN,
    ciUpper: NaN,
    statistic: Math.abs(r.t),
    statLabel: "t" as const,
    df,
    pAdjusted: adj[i],
    pUnadjusted: r.p,
    significant: adj[i] < alpha,
  }));
}

// ------------------------------------------------------------------ effect sizes

export function cohensD(a: ReadonlyArray<number>, b: ReadonlyArray<number>) {
  const na = a.length;
  const nb = b.length;
  const va = variance([...a]);
  const vb = variance([...b]);
  const sp = Math.sqrt(((na - 1) * va + (nb - 1) * vb) / (na + nb - 2));
  return effectFromSummary(mean([...a]), Math.sqrt(va), na, mean([...b]), Math.sqrt(vb), nb, sp);
}

export function effectFromSummary(ma: number, sa: number, na: number, mb: number, sb: number, nb: number, pooled?: number) {
  const sp = pooled ?? Math.sqrt(((na - 1) * sa * sa + (nb - 1) * sb * sb) / (na + nb - 2));
  const d = (mb - ma) / sp;
  const J = 1 - 3 / (4 * (na + nb) - 9);
  const g = d * J;
  const glass = (mb - ma) / sa;
  // CI for d (Hedges & Olkin large-sample SE)
  const se = Math.sqrt((na + nb) / (na * nb) + (d * d) / (2 * (na + nb)));
  const z = normInv(0.975);
  return { d, g, glass, dCI: [d - z * se, d + z * se] as [number, number], gCI: [(d - z * se) * J, (d + z * se) * J] as [number, number] };
}

// ------------------------------------------------------------------ AUC

export interface AucPeak {
  start: number;
  end: number;
  peakX: number;
  peakY: number;
  area: number;
}

export interface AucResult {
  total: number;
  positive: number;
  negative: number;
  se?: number;
  ci?: [number, number];
  peaks: AucPeak[];
  n: number;
  xMin: number;
  xMax: number;
}

/**
 * Area under the curve by the trapezoid rule relative to a baseline.
 * `sems` (optional) gives the SEM at each point to propagate a standard error.
 */
export function areaUnderCurve(pts: ReadonlyArray<{ x: number; y: number; sem?: number; n?: number }>, baseline = 0): AucResult {
  const p = [...pts].filter((q) => Number.isFinite(q.x) && Number.isFinite(q.y)).sort((a, b) => a.x - b.x);
  let total = 0;
  let pos = 0;
  let neg = 0;
  const peaks: AucPeak[] = [];
  let cur: AucPeak | null = null;
  const flush = () => {
    if (cur && cur.area !== 0) peaks.push(cur);
    cur = null;
  };
  for (let i = 1; i < p.length; i++) {
    const x0 = p[i - 1].x;
    const x1 = p[i].x;
    const y0 = p[i - 1].y - baseline;
    const y1 = p[i].y - baseline;
    const dx = x1 - x0;
    total += ((y0 + y1) / 2) * dx;
    // Split segments that cross the baseline
    const segs: Array<[number, number, number, number]> = [];
    if (y0 * y1 < 0) {
      const xc = x0 + (dx * y0) / (y0 - y1);
      segs.push([x0, y0, xc, 0], [xc, 0, x1, y1]);
    } else segs.push([x0, y0, x1, y1]);
    for (const [sx0, sy0, sx1, sy1] of segs) {
      const a = ((sy0 + sy1) / 2) * (sx1 - sx0);
      if (a > 0) {
        pos += a;
        const c: AucPeak = cur ?? { start: sx0, end: sx1, peakX: sx0, peakY: sy0 + baseline, area: 0 };
        cur = c;
        c.area += a;
        c.end = sx1;
        if (sy0 + baseline > c.peakY) (c.peakY = sy0 + baseline), (c.peakX = sx0);
        if (sy1 + baseline > c.peakY) (c.peakY = sy1 + baseline), (c.peakX = sx1);
      } else {
        if (a < 0) neg += a;
        flush();
      }
    }
  }
  flush();
  let se: number | undefined;
  let ci: [number, number] | undefined;
  if (p.length > 1 && p.every((q) => q.sem != null && Number.isFinite(q.sem))) {
    let v = 0;
    p.forEach((q, i) => {
      const w = ((i > 0 ? q.x - p[i - 1].x : 0) + (i < p.length - 1 ? p[i + 1].x - q.x : 0)) / 2;
      v += w * w * q.sem! * q.sem!;
    });
    se = Math.sqrt(v);
    const dfs = p.reduce((s, q) => s + Math.max(0, (q.n ?? 2) - 1), 0);
    const crit = dfs > 0 ? tInv(0.975, dfs) : normInv(0.975);
    ci = [total - crit * se, total + crit * se];
  }
  return { total, positive: pos, negative: neg, se, ci, peaks, n: p.length, xMin: p[0]?.x ?? NaN, xMax: p[p.length - 1]?.x ?? NaN };
}

// ------------------------------------------------------------------ frequency distribution

/** Round a raw bin width to a "nice" 1, 2, 2.5 or 5 × 10^k value. */
export function niceBinWidth(raw: number): number {
  if (!(raw > 0) || !Number.isFinite(raw)) return 1;
  const e = Math.floor(Math.log10(raw));
  const f = raw / Math.pow(10, e);
  const nice = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  return nice * Math.pow(10, e);
}

/** Automatic bin width shared by all data sets (Freedman-Diaconis, made "nice"). */
export function autoBinWidth(all: number[]): number {
  if (all.length < 2) return 1;
  const s = sortedCopy(all);
  const iqr = percentile(s, 0.75, true) - percentile(s, 0.25, true);
  const range = s[s.length - 1] - s[0];
  let w = iqr > 0 ? (2 * iqr) / Math.cbrt(s.length) : range / Math.max(1, Math.ceil(Math.log2(s.length) + 1));
  if (!(w > 0)) w = Math.abs(s[0]) / 10 || 1;
  if (range / w > 60) w = range / 60;
  return niceBinWidth(w);
}

export interface Histogram {
  binWidth: number;
  start: number;
  /** Bin centers. */
  centers: number[];
  /** counts[ds][bin] */
  counts: number[][];
}

export function histogram(sets: number[][], binWidth?: number | null, binStart?: number | null): Histogram {
  const all = sets.flat();
  let w = binWidth && binWidth > 0 ? binWidth : autoBinWidth(all);
  if (!all.length) return { binWidth: w, start: 0, centers: [], counts: sets.map(() => []) };
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of all) (lo = Math.min(lo, v)), (hi = Math.max(hi, v));
  // a tiny bin width would mean millions of bins: widen it to at most MAX_BINS
  const MAX_BINS = 2000;
  if ((hi - lo) / w > MAX_BINS) w = niceBinWidth((hi - lo) / MAX_BINS);
  const start = binStart != null && Number.isFinite(binStart) && binStart <= lo ? binStart : Math.floor(lo / w + 1e-9) * w;
  const nb = Math.max(1, Math.floor((hi - start) / w + 1e-9) + 1);
  const counts = sets.map((s) => {
    const c = new Array<number>(nb).fill(0);
    for (const v of s) c[Math.min(nb - 1, Math.max(0, Math.floor((v - start) / w + 1e-9)))]++;
    return c;
  });
  return { binWidth: w, start, centers: Array.from({ length: nb }, (_, i) => start + (i + 0.5) * w), counts };
}
