import { tInv } from "./distributions";

export function clean(values: ReadonlyArray<number | null | undefined>): number[] {
  const out: number[] = [];
  for (const v of values) if (v !== null && v !== undefined && Number.isFinite(v)) out.push(v);
  return out;
}

export function sum(x: ReadonlyArray<number>): number {
  // Neumaier compensated summation for stability
  let s = 0;
  let c = 0;
  for (const v of x) {
    const t = s + v;
    if (Math.abs(s) >= Math.abs(v)) c += s - t + v;
    else c += v - t + s;
    s = t;
  }
  return s + c;
}

export function mean(x: ReadonlyArray<number>): number {
  return x.length ? sum(x) / x.length : NaN;
}

/** Sample variance (n - 1 denominator), two-pass algorithm. */
export function variance(x: ReadonlyArray<number>): number {
  const n = x.length;
  if (n < 2) return NaN;
  const m = mean(x);
  let ss = 0;
  let comp = 0;
  for (const v of x) {
    ss += (v - m) ** 2;
    comp += v - m;
  }
  return (ss - (comp * comp) / n) / (n - 1);
}

export function sd(x: ReadonlyArray<number>): number {
  return Math.sqrt(variance(x));
}

export function sem(x: ReadonlyArray<number>): number {
  return sd(x) / Math.sqrt(x.length);
}

export function sortedCopy(x: ReadonlyArray<number>): number[] {
  return [...x].sort((a, b) => a - b);
}

/**
 * Percentile using the (n + 1)p interpolation method (R type 6),
 * the conventional method for quartiles in biostatistics software.
 */
export function percentile(x: ReadonlyArray<number>, p: number, sorted = false): number {
  const s = sorted ? (x as number[]) : sortedCopy(x);
  const n = s.length;
  if (n === 0) return NaN;
  if (n === 1) return s[0];
  const h = (n + 1) * p;
  if (h <= 1) return s[0];
  if (h >= n) return s[n - 1];
  const lo = Math.floor(h);
  return s[lo - 1] + (h - lo) * (s[lo] - s[lo - 1]);
}

export function median(x: ReadonlyArray<number>): number {
  const s = sortedCopy(x);
  const n = s.length;
  if (!n) return NaN;
  return n % 2 ? s[(n - 1) / 2] : 0.5 * (s[n / 2 - 1] + s[n / 2]);
}

export interface Descriptive {
  n: number;
  mean: number;
  sd: number;
  sem: number;
  median: number;
  q1: number;
  q3: number;
  iqr: number;
  min: number;
  max: number;
  range: number;
  sum: number;
  cv: number;
  geoMean: number;
  geoSdFactor: number;
  ciLower: number;
  ciUpper: number;
  skewness: number;
  kurtosis: number;
  /** Mean of the middle 80% (10% trimmed from each end, as R mean(x, trim = 0.1)). */
  trimmedMean: number;
  /** Median absolute deviation, scaled to estimate the SD for normal data (R mad(x)). */
  mad: number;
}

/** Mean after dropping floor(n·trim) values from each end (R: mean(x, trim)). */
export function trimmedMean(x: ReadonlyArray<number>, trim = 0.1): number {
  const s = sortedCopy(x);
  const n = s.length;
  if (!n) return NaN;
  if (trim >= 0.5) return median(s);
  const k = Math.floor(n * trim);
  return mean(s.slice(k, n - k));
}

/** Median absolute deviation from the median, times 1.4826 (R: mad(x)). */
export function mad(x: ReadonlyArray<number>, constant = 1.4826): number {
  if (!x.length) return NaN;
  const m = median(x);
  return constant * median(x.map((v) => Math.abs(v - m)));
}

/** Full descriptive statistics for one column ("Column statistics"). */
export function describe(values: ReadonlyArray<number | null | undefined>, confidence = 0.95): Descriptive {
  const x = clean(values);
  const n = x.length;
  const s = sortedCopy(x);
  const m = mean(x);
  const v = variance(x);
  const sdv = Math.sqrt(v);
  const semv = sdv / Math.sqrt(n);
  const tcrit = n > 1 ? tInv(1 - (1 - confidence) / 2, n - 1) : NaN;
  const allPositive = n > 0 && x.every((d) => d > 0);
  const logs = allPositive ? x.map(Math.log) : [];
  const gm = allPositive ? Math.exp(mean(logs)) : NaN;
  const gsdf = allPositive && n > 1 ? Math.exp(sd(logs)) : NaN;

  // Sample skewness and excess kurtosis with small-sample corrections
  let skew = NaN;
  let kurt = NaN;
  if (n > 2 && sdv > 0) {
    let m3 = 0;
    for (const d of x) m3 += ((d - m) / sdv) ** 3;
    skew = (n / ((n - 1) * (n - 2))) * m3;
  }
  if (n > 3 && sdv > 0) {
    let m4 = 0;
    for (const d of x) m4 += ((d - m) / sdv) ** 4;
    kurt = ((n * (n + 1)) / ((n - 1) * (n - 2) * (n - 3))) * m4 - (3 * (n - 1) ** 2) / ((n - 2) * (n - 3));
  }

  const q1 = percentile(s, 0.25, true);
  const q3 = percentile(s, 0.75, true);
  return {
    n,
    mean: m,
    sd: sdv,
    sem: semv,
    median: median(s),
    q1,
    q3,
    iqr: q3 - q1,
    min: n ? s[0] : NaN,
    max: n ? s[n - 1] : NaN,
    range: n ? s[n - 1] - s[0] : NaN,
    sum: sum(x),
    cv: (sdv / m) * 100,
    geoMean: gm,
    geoSdFactor: gsdf,
    ciLower: m - tcrit * semv,
    ciUpper: m + tcrit * semv,
    skewness: skew,
    kurtosis: kurt,
    trimmedMean: trimmedMean(s),
    mad: mad(x),
  };
}

/** Average ranks (1-based), ties receive the mean of their ranks. */
export function rank(x: ReadonlyArray<number>): { ranks: number[]; tieGroups: number[] } {
  const idx = x.map((v, i) => [v, i] as [number, number]).sort((a, b) => a[0] - b[0]);
  const ranks = new Array<number>(x.length);
  const tieGroups: number[] = [];
  let i = 0;
  while (i < idx.length) {
    let j = i;
    while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++;
    const r = (i + j + 2) / 2;
    for (let k = i; k <= j; k++) ranks[idx[k][1]] = r;
    if (j > i) tieGroups.push(j - i + 1);
    i = j + 1;
  }
  return { ranks, tieGroups };
}

/** Conventional significance summary (ns, *, **, ***, ****). */
export function stars(p: number): string {
  if (!Number.isFinite(p)) return "";
  if (p < 0.0001) return "****";
  if (p < 0.001) return "***";
  if (p < 0.01) return "**";
  if (p < 0.05) return "*";
  return "ns";
}

/** P value formatting with four decimals (<0.0001 / >0.9999 bounds). */
export function formatP(p: number): string {
  if (!Number.isFinite(p)) return "—";
  if (p < 0.0001) return "<0.0001";
  if (p >= 0.9999) return ">0.9999";
  return p.toFixed(4);
}
