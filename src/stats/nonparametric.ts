import { clean, median, rank } from "./descriptive";
import { chi2Sf, normInv, normSf } from "./distributions";
import type { Tails } from "./ttest";

/**
 * Exact null distribution of a rank sum: number of ways to choose m of the
 * given (doubled, integer) ranks with each total. Works with tied mid-ranks
 * because doubled mid-ranks are always integers.
 */
function rankSumDistribution(doubledRanks: number[], m: number): Float64Array {
  const total = doubledRanks.reduce((a, b) => a + b, 0);
  // dp[j][s] = number of subsets of size j with sum s (using log-safe doubles)
  let dp: Float64Array[] = [];
  for (let j = 0; j <= m; j++) dp.push(new Float64Array(total + 1));
  dp[0][0] = 1;
  let reach = 0;
  for (const r of doubledRanks) {
    reach += r;
    for (let j = Math.min(m, dp.length - 1); j >= 1; j--) {
      const prev = dp[j - 1];
      const cur = dp[j];
      for (let s = reach; s >= r; s--) {
        const v = prev[s - r];
        if (v) cur[s] += v;
      }
    }
  }
  return dp[m];
}

function tailProbabilities(dist: Float64Array, observed: number): { le: number; ge: number } {
  let tot = 0;
  let le = 0;
  let ge = 0;
  for (let s = 0; s < dist.length; s++) {
    const c = dist[s];
    if (!c) continue;
    tot += c;
    if (s <= observed + 1e-9) le += c;
    if (s >= observed - 1e-9) ge += c;
  }
  return { le: le / tot, ge: ge / tot };
}

export interface MannWhitneyResult {
  U: number;
  /** Sum of ranks in group A and B */
  rankSumA: number;
  rankSumB: number;
  medianA: number;
  medianB: number;
  p: number;
  exact: boolean;
  nA: number;
  nB: number;
  /** Hodges–Lehmann estimate of the difference (B - A) */
  hodgesLehmann: number;
}

export function mannWhitney(
  a: ReadonlyArray<number | null>,
  b: ReadonlyArray<number | null>,
  opts: { tails?: Tails; exact?: boolean | "auto"; correct?: boolean } = {},
): MannWhitneyResult {
  const A = clean(a);
  const B = clean(b);
  const nA = A.length;
  const nB = B.length;
  const tails = opts.tails ?? "two";
  const all = [...A, ...B];
  const N = all.length;
  const { ranks, tieGroups } = rank(all);
  let rA = 0;
  for (let i = 0; i < nA; i++) rA += ranks[i];
  const rB = (N * (N + 1)) / 2 - rA;
  const UA = rA - (nA * (nA + 1)) / 2;
  const UB = nA * nB - UA;
  const U = Math.min(UA, UB);
  const useExact = opts.exact === true || ((opts.exact ?? "auto") === "auto" && N <= 60 && nA * nB <= 2500);

  let p: number;
  if (useExact) {
    const doubled = ranks.map((r) => Math.round(2 * r));
    const dist = rankSumDistribution(doubled, nA);
    const obs = Math.round(2 * rA);
    const { le, ge } = tailProbabilities(dist, obs);
    if (tails === "two") p = Math.min(1, 2 * Math.min(le, ge));
    // "greater" means B > A (as in the t test), i.e. small ranks for A
    else if (tails === "greater") p = le;
    else p = ge;
  } else {
    const tieAdj = tieGroups.reduce((s, t) => s + (t ** 3 - t), 0);
    const sigma = Math.sqrt(((nA * nB) / 12) * (N + 1 - tieAdj / (N * (N - 1))));
    const z0 = UA - (nA * nB) / 2;
    const correct = opts.correct ?? true;
    if (tails === "two") {
      const cc = correct ? 0.5 * Math.sign(z0) : 0;
      p = Math.min(1, 2 * normSf(Math.abs((z0 - cc) / sigma)));
    } else if (tails === "greater") {
      p = 1 - normSf((z0 + (correct ? 0.5 : 0)) / sigma);
    } else {
      p = normSf((z0 - (correct ? 0.5 : 0)) / sigma);
    }
  }

  // Hodges–Lehmann: median of all pairwise differences B_j - A_i
  let hl: number;
  if (nA * nB <= 20000) {
    const diffs: number[] = [];
    for (const x of A) for (const y of B) diffs.push(y - x);
    hl = median(diffs);
  } else hl = pairDiffMedian(A, B);
  return {
    U,
    rankSumA: rA,
    rankSumB: rB,
    medianA: median(A),
    medianB: median(B),
    p,
    exact: useExact,
    nA,
    nB,
    hodgesLehmann: hl,
  };
}

/**
 * Median of all nA·nB differences B_j − A_i without listing them (large samples):
 * the k-th smallest difference is found by bisection on its value, counting the
 * differences ≤ v with one pass over both sorted samples. Exact, O((nA + nB) · 64…1100).
 */
export function pairDiffMedian(Ain: readonly number[], Bin: readonly number[]): number {
  const A = [...Ain].sort((x, y) => x - y);
  const B = [...Bin].sort((x, y) => x - y);
  const m = A.length * B.length;
  if (!m) return NaN;
  /** Number of differences ≤ v, and the largest such difference. */
  const count = (v: number): [number, number] => {
    let j = 0;
    let n = 0;
    let best = -Infinity;
    // as A[i] grows, B[j] − A[i] shrinks, so more B values qualify and the pointer only moves forward
    for (let i = 0; i < A.length; i++) {
      while (j < B.length && B[j] - A[i] <= v) j++;
      n += j;
      if (j > 0 && B[j - 1] - A[i] > best) best = B[j - 1] - A[i];
    }
    return [n, best];
  };
  const kth = (k: number): number => {
    let lo = B[0] - A[A.length - 1]; // smallest difference: count(lo) ≥ 1
    let hi = B[B.length - 1] - A[0]; // largest: count(hi) = m
    if (count(lo)[0] >= k) return lo;
    // invariant: count(lo) < k ≤ count(hi)
    for (let it = 0; it < 2200; it++) {
      const mid = lo + (hi - lo) / 2;
      if (mid <= lo || mid >= hi) break;
      if (count(mid)[0] >= k) hi = mid;
      else lo = mid;
    }
    return count(hi)[1];
  };
  return m % 2 ? kth((m + 1) / 2) : (kth(m / 2) + kth(m / 2 + 1)) / 2;
}

export interface WilcoxonResult {
  /** Sum of signed ranks (positive - negative), reported as "W". */
  W: number;
  sumPositive: number;
  sumNegative: number;
  nPairs: number;
  nZero: number;
  p: number;
  exact: boolean;
  medianDiff: number;
}

/** Wilcoxon signed-rank test on differences (one-sample or matched pairs). */
export function wilcoxonSignedRank(
  diffsIn: ReadonlyArray<number>,
  opts: { tails?: Tails; exact?: boolean | "auto"; correct?: boolean } = {},
): WilcoxonResult {
  const tails = opts.tails ?? "two";
  const nonzero = diffsIn.filter((d) => d !== 0);
  const nZero = diffsIn.length - nonzero.length;
  const n = nonzero.length;
  const { ranks, tieGroups } = rank(nonzero.map(Math.abs));
  let sp = 0;
  let sn = 0;
  nonzero.forEach((d, i) => (d > 0 ? (sp += ranks[i]) : (sn += ranks[i])));
  const useExact = opts.exact === true || ((opts.exact ?? "auto") === "auto" && n <= 50);
  let p: number;
  if (n === 0) p = 1;
  else if (useExact) {
    // Distribution of positive rank sum: each rank included with prob 1/2
    const doubled = ranks.map((r) => Math.round(2 * r));
    const total = doubled.reduce((a, b) => a + b, 0);
    const dist = new Float64Array(total + 1);
    dist[0] = 1;
    let reach = 0;
    for (const r of doubled) {
      reach += r;
      for (let s = reach; s >= r; s--) dist[s] += dist[s - r];
    }
    const { le, ge } = tailProbabilities(dist, Math.round(2 * sp));
    if (tails === "two") p = Math.min(1, 2 * Math.min(le, ge));
    else if (tails === "greater") p = ge;
    else p = le;
  } else {
    const tieAdj = tieGroups.reduce((s, t) => s + (t ** 3 - t), 0);
    const sigma = Math.sqrt((n * (n + 1) * (2 * n + 1)) / 24 - tieAdj / 48);
    const z0 = sp - (n * (n + 1)) / 4;
    const correct = opts.correct ?? true;
    if (tails === "two") {
      const cc = correct ? 0.5 * Math.sign(z0) : 0;
      p = Math.min(1, 2 * normSf(Math.abs((z0 - cc) / sigma)));
    } else if (tails === "greater") p = normSf((z0 - (correct ? 0.5 : 0)) / sigma);
    else p = 1 - normSf((z0 + (correct ? 0.5 : 0)) / sigma);
  }
  return { W: sp - sn, sumPositive: sp, sumNegative: -sn, nPairs: n, nZero, p, exact: useExact, medianDiff: median([...diffsIn]) };
}

export function wilcoxonMatchedPairs(a: ReadonlyArray<number | null>, b: ReadonlyArray<number | null>, opts: { tails?: Tails; exact?: boolean | "auto" } = {}) {
  const d: number[] = [];
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const x = a[i];
    const y = b[i];
    if (x != null && y != null && Number.isFinite(x) && Number.isFinite(y)) d.push(y - x);
  }
  return wilcoxonSignedRank(d, opts);
}

export interface DunnComparison {
  a: number;
  b: number;
  meanRankDiff: number;
  z: number;
  p: number;
  pAdjusted: number;
}

export interface KruskalWallisResult {
  H: number;
  df: number;
  p: number;
  meanRanks: number[];
  ns: number[];
  medians: number[];
  dunn: DunnComparison[];
}

/** Kruskal–Wallis test with tie correction and Dunn's multiple comparisons. */
export function kruskalWallis(
  groupsIn: ReadonlyArray<ReadonlyArray<number | null>>,
  opts: { comparisons?: Array<[number, number]> } = {},
): KruskalWallisResult {
  const groups = groupsIn.map(clean);
  const all: number[] = [];
  const gid: number[] = [];
  groups.forEach((g, i) => g.forEach((v) => (all.push(v), gid.push(i))));
  const N = all.length;
  const k = groups.length;
  const { ranks, tieGroups } = rank(all);
  const rsum = new Array(k).fill(0);
  ranks.forEach((r, i) => (rsum[gid[i]] += r));
  const ns = groups.map((g) => g.length);
  const meanRanks = rsum.map((s, i) => s / ns[i]);
  let H = 0;
  for (let i = 0; i < k; i++) H += (rsum[i] * rsum[i]) / ns[i];
  H = (12 / (N * (N + 1))) * H - 3 * (N + 1);
  const tieSum = tieGroups.reduce((s, t) => s + (t ** 3 - t), 0);
  const C = 1 - tieSum / (N ** 3 - N);
  H /= C;
  const df = k - 1;

  const pairs: Array<[number, number]> = opts.comparisons ?? [];
  if (!opts.comparisons) for (let i = 0; i < k; i++) for (let j = i + 1; j < k; j++) pairs.push([i, j]);
  const m = pairs.length;
  const base = (N * (N + 1)) / 12 - tieSum / (12 * (N - 1));
  const dunn = pairs.map(([a, b]) => {
    const diff = meanRanks[a] - meanRanks[b];
    // All values tied: no rank variance, so no test (NaN, shown as "—")
    const z = base > 1e-12 * ((N * (N + 1)) / 12) ? diff / Math.sqrt(base * (1 / ns[a] + 1 / ns[b])) : NaN;
    const p = 2 * normSf(Math.abs(z));
    return { a, b, meanRankDiff: diff, z, p, pAdjusted: Math.min(1, p * m) };
  });
  return { H, df, p: chi2Sf(H, df), meanRanks, ns, medians: groups.map(median), dunn };
}

/** Friedman test for repeated-measures nonparametric comparison (rows = subjects). */
export function friedman(columns: ReadonlyArray<ReadonlyArray<number | null>>) {
  const k = columns.length;
  const nRows = Math.min(...columns.map((c) => c.length));
  const rows: number[][] = [];
  for (let i = 0; i < nRows; i++) {
    const r = columns.map((c) => c[i]);
    if (r.every((v) => v != null && Number.isFinite(v))) rows.push(r as number[]);
  }
  const n = rows.length;
  const rsum = new Array(k).fill(0);
  let tieSum = 0;
  for (const r of rows) {
    const { ranks, tieGroups } = rank(r);
    ranks.forEach((v, j) => (rsum[j] += v));
    tieSum += tieGroups.reduce((s, t) => s + (t ** 3 - t), 0);
  }
  let ss = 0;
  for (const s of rsum) ss += (s - (n * (k + 1)) / 2) ** 2;
  const Q = (12 * ss) / (n * k * (k + 1) - tieSum / (k - 1));
  return { Q, df: k - 1, p: chi2Sf(Q, k - 1), rankSums: rsum, n };
}

/**
 * Jonckheere–Terpstra test for an ordered trend across groups (in the order given).
 * J counts, over every pair of groups i < j, the pairs of values with the later group
 * higher (ties count ½). Normal approximation with the tie-corrected variance
 * (Hollander & Wolfe); z > 0 means values tend to increase across the groups.
 */
export function jonckheereTerpstra(groups: ReadonlyArray<ReadonlyArray<number | null>>): { J: number; mean: number; sd: number; z: number; p: number; pIncreasing: number; pDecreasing: number } {
  const g = groups.map((x) => x.filter((v): v is number => v != null && Number.isFinite(v)));
  let J = 0;
  for (let i = 0; i < g.length; i++)
    for (let j = i + 1; j < g.length; j++)
      for (const a of g[i]) for (const b of g[j]) J += b > a ? 1 : b === a ? 0.5 : 0;
  const ns = g.map((x) => x.length);
  const N = ns.reduce((a, b) => a + b, 0);
  const counts = new Map<number, number>();
  for (const v of g.flat()) counts.set(v, (counts.get(v) ?? 0) + 1);
  const ts = [...counts.values()];
  const sum = (xs: number[], f: (v: number) => number) => xs.reduce((a, v) => a + f(v), 0);
  const mean = (N * N - sum(ns, (n) => n * n)) / 4;
  const v =
    (N * (N - 1) * (2 * N + 5) - sum(ns, (n) => n * (n - 1) * (2 * n + 5)) - sum(ts, (t) => t * (t - 1) * (2 * t + 5))) / 72 +
    (sum(ns, (n) => n * (n - 1) * (n - 2)) * sum(ts, (t) => t * (t - 1) * (t - 2))) / (36 * N * (N - 1) * (N - 2)) +
    (sum(ns, (n) => n * (n - 1)) * sum(ts, (t) => t * (t - 1))) / (8 * N * (N - 1));
  const sd = Math.sqrt(v);
  const z = (J - mean) / sd;
  return { J, mean, sd, z, p: Math.min(1, 2 * normSf(Math.abs(z))), pIncreasing: normSf(z), pDecreasing: normSf(-z) };
}

/** Fligner–Killeen test of equal variances, robust to non-normal data (R: fligner.test). */
export function flignerKilleen(groups: ReadonlyArray<ReadonlyArray<number | null>>): { chi2: number; df: number; p: number } {
  const g = groups.map((x) => x.filter((v): v is number => v != null && Number.isFinite(v))).filter((x) => x.length > 0);
  const centered = g.map((x) => {
    const s = [...x].sort((a, b) => a - b);
    const n = s.length;
    const med = n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
    return x.map((v) => Math.abs(v - med));
  });
  const all = centered.flat();
  const N = all.length;
  const { ranks } = rank(all);
  const a = ranks.map((r) => normInv((1 + r / (N + 1)) / 2));
  const meanA = a.reduce((s, v) => s + v, 0) / N;
  const varA = a.reduce((s, v) => s + (v - meanA) ** 2, 0) / (N - 1);
  let k0 = 0;
  let stat = 0;
  for (const c of centered) {
    const part = a.slice(k0, k0 + c.length);
    k0 += c.length;
    const m = part.reduce((s, v) => s + v, 0) / part.length;
    stat += part.length * (m - meanA) ** 2;
  }
  const chi2 = stat / varA;
  const df = g.length - 1;
  return { chi2, df, p: chi2Sf(chi2, df) };
}

/**
 * Mood's median test: is the proportion of values above the overall median the same in
 * every group? Chi-square on the groups × (above, not above) table, without continuity
 * correction (R: chisq.test(table(group, x > median(x)), correct = FALSE)).
 */
export function moodMedianTest(groups: ReadonlyArray<ReadonlyArray<number | null>>): { median: number; above: number[]; notAbove: number[]; chi2: number; df: number; p: number } {
  const g = groups.map((x) => x.filter((v): v is number => v != null && Number.isFinite(v)));
  const s = g.flat().sort((a, b) => a - b);
  const n = s.length;
  const med = n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
  const above = g.map((x) => x.filter((v) => v > med).length);
  const notAbove = g.map((x, i) => x.length - above[i]);
  const totA = above.reduce((a, b) => a + b, 0);
  const totB = n - totA;
  let chi2 = 0;
  g.forEach((x, i) => {
    const eA = (x.length * totA) / n;
    const eB = (x.length * totB) / n;
    if (eA > 0) chi2 += (above[i] - eA) ** 2 / eA;
    if (eB > 0) chi2 += (notAbove[i] - eB) ** 2 / eB;
  });
  const df = g.length - 1;
  return { median: med, above, notAbove, chi2, df, p: chi2Sf(chi2, df) };
}
