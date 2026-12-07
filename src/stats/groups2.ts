/**
 * More group comparisons:
 *  - three-way ANOVA (Type III sums of squares, unbalanced designs)
 *  - sphericity (Mauchly's test, Geisser-Greenhouse and Huynh-Feldt epsilons)
 *    for one-way repeated measures and for designs with a between-subjects factor
 *  - two-way ANOVA with repeated measures on both factors
 *  - two-way ANOVA from summary data (mean, SD, N per cell)
 *  - Dunnett's T3 comparisons, the test for linear trend, Dunn's test with a
 *    choice of correction (after Kruskal-Wallis or Friedman)
 *  - two-sample Kolmogorov-Smirnov test
 */
import { type AnovaRow, type Comparison, repeatedMeasuresAnova, twoWayAnova, type TwoWayAnovaResult } from "./anova";
import { clean, mean, rank, variance } from "./descriptive";
import { fSf, integrate, logGamma, normCdf, normSf, tTwoTailed, chi2Sf } from "./distributions";
import { leastSquares } from "./linalg";
import { brentSolve } from "./noncentral";
import { correctPValues } from "./pvalues";

// ------------------------------------------------------------------ small matrix helpers

/** Orthonormal Helmert contrasts: k − 1 columns of length k, each orthogonal to the constant. */
function helmert(k: number): number[][] {
  // returns columns as arrays
  const cols: number[][] = [];
  for (let j = 1; j < k; j++) {
    const c = new Array<number>(k).fill(0);
    const s = Math.sqrt(j * (j + 1));
    for (let i = 0; i < j; i++) c[i] = 1 / s;
    c[j] = -j / s;
    cols.push(c);
  }
  return cols;
}

function determinant(Min: number[][]): number {
  const n = Min.length;
  const M = Min.map((r) => [...r]);
  let det = 1;
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    if (M[piv][c] === 0) return 0;
    if (piv !== c) {
      [M[piv], M[c]] = [M[c], M[piv]];
      det = -det;
    }
    det *= M[c][c];
    for (let r = c + 1; r < n; r++) {
      const f = M[r][c] / M[c][c];
      for (let j = c; j < n; j++) M[r][j] -= f * M[c][j];
    }
  }
  return det;
}

// ------------------------------------------------------------------ three-way ANOVA

export interface ThreeWayAnovaResult {
  /** A, B, C, A×B, A×C, B×C, A×B×C, Residual, Total (Type III SS). */
  table: AnovaRow[];
  cellMeans: number[][][];
  cellNs: number[][][];
  mse: number;
  dfResidual: number;
  balanced: boolean;
}

/**
 * Three-way ANOVA with Type III sums of squares (sum-to-zero coding), as R
 * car::Anova(lm(y ~ A*B*C, contrasts = contr.sum), type = 3).
 * data[a][b][c] holds the replicate values of each cell. Every cell needs at
 * least one value and at least one cell needs replicates.
 */
export function threeWayAnova(
  data: ReadonlyArray<ReadonlyArray<ReadonlyArray<ReadonlyArray<number | null>>>>,
  opts: { factorNames?: [string, string, string] } = {},
): ThreeWayAnovaResult {
  const [nA, nB, nC] = [data.length, data[0]?.length ?? 0, data[0]?.[0]?.length ?? 0];
  const [fa, fb, fc] = opts.factorNames ?? ["A", "B", "C"];
  const ys: number[] = [];
  const lv: Array<[number, number, number]> = [];
  const cellMeans: number[][][] = [];
  const cellNs: number[][][] = [];
  for (let a = 0; a < nA; a++) {
    cellMeans.push([]);
    cellNs.push([]);
    for (let b = 0; b < nB; b++) {
      cellMeans[a].push([]);
      cellNs[a].push([]);
      for (let c = 0; c < nC; c++) {
        const v = clean(data[a]?.[b]?.[c] ?? []);
        if (!v.length) throw new Error("three-way ANOVA needs at least one value in every cell");
        cellMeans[a][b].push(mean(v));
        cellNs[a][b].push(v.length);
        for (const y of v) {
          ys.push(y);
          lv.push([a, b, c]);
        }
      }
    }
  }
  const N = ys.length;
  const cells = nA * nB * nC;
  if (N <= cells) throw new Error("three-way ANOVA needs replicate values");
  const code = (level: number, n: number): number[] => {
    const out = new Array<number>(n - 1).fill(0);
    if (level === n - 1) out.fill(-1);
    else out[level] = 1;
    return out;
  };
  const outer = (...vs: number[][]): number[] => vs.reduce((acc, v) => acc.flatMap((x) => v.map((y) => x * y)), [1]);
  type Term = "A" | "B" | "C" | "AB" | "AC" | "BC" | "ABC";
  const terms: Term[] = ["A", "B", "C", "AB", "AC", "BC", "ABC"];
  const termCols = (t: Term, i: number): number[] => {
    const [a, b, c] = lv[i];
    const parts: number[][] = [];
    if (t.includes("A")) parts.push(code(a, nA));
    if (t.includes("B")) parts.push(code(b, nB));
    if (t.includes("C")) parts.push(code(c, nC));
    return outer(...parts);
  };
  const fit = (use: Term[]) => leastSquares(ys.map((_, i) => [1, ...use.flatMap((t) => termCols(t, i))]), ys);
  const full = fit(terms);
  const dfRes = N - full.rank;
  const mse = full.rss / dfRes;
  const label: Record<Term, string> = {
    A: fa,
    B: fb,
    C: fc,
    AB: `${fa} × ${fb}`,
    AC: `${fa} × ${fc}`,
    BC: `${fb} × ${fc}`,
    ABC: `${fa} × ${fb} × ${fc}`,
  };
  const grand = mean(ys);
  const sst = ys.reduce((s, y) => s + (y - grand) ** 2, 0);
  const table: AnovaRow[] = terms.map((t) => {
    const red = fit(terms.filter((u) => u !== t));
    const ss = Math.max(0, red.rss - full.rss);
    const df = full.rank - red.rank;
    const ms = ss / df;
    const f = ms / mse;
    return { source: label[t], ss, df, ms, f, p: fSf(f, df, dfRes), percentVariation: (100 * ss) / sst };
  });
  table.push({ source: "Residual", ss: full.rss, df: dfRes, ms: mse });
  table.push({ source: "Total", ss: sst, df: N - 1, ms: NaN });
  const n0 = cellNs[0][0][0];
  return { table, cellMeans, cellNs, mse, dfResidual: dfRes, balanced: cellNs.flat(2).every((n) => n === n0) };
}

// ------------------------------------------------------------------ sphericity

export interface SphericityResult {
  /** Number of repeated levels (k) and of transformed variables (p = k − 1, or the effect df). */
  p: number;
  /** Error df of the covariance matrix (subjects − 1, or subjects − groups). */
  dfError: number;
  mauchlyW: number;
  /** Mauchly chi-square statistic, its df and P (with the second-order correction of R mauchly.test). */
  chi2: number;
  chi2Df: number;
  mauchlyP: number;
  /** Geisser-Greenhouse epsilon. */
  ggEpsilon: number;
  /** Huynh-Feldt epsilon (as R / car, with the Lecoutre correction for between-subjects groups); not capped at 1. */
  hfEpsilon: number;
  /** Lower-bound epsilon 1 / p. */
  lowerBoundEpsilon: number;
}

/**
 * Sphericity statistics from per-subject contrast scores Z (rows = subjects,
 * columns = orthonormal contrasts of the repeated levels). `groups` gives each
 * subject's between-subjects group; the covariance is then pooled within groups.
 */
function sphericityFromScores(Z: number[][], groups: number[] | undefined, columns: number): SphericityResult {
  const n = Z.length;
  const p = Z[0].length;
  const gid = groups ?? Z.map(() => 0);
  const levels = [...new Set(gid)];
  const dfError = n - levels.length;
  // pooled within-group SSCP
  const S = Array.from({ length: p }, () => new Array<number>(p).fill(0));
  for (const g of levels) {
    const rows = Z.filter((_, i) => gid[i] === g);
    const m = Array.from({ length: p }, (_, j) => mean(rows.map((r) => r[j])));
    for (const r of rows)
      for (let i = 0; i < p; i++) for (let j = 0; j < p; j++) S[i][j] += (r[i] - m[i]) * (r[j] - m[j]);
  }
  for (let i = 0; i < p; i++) for (let j = 0; j < p; j++) S[i][j] /= dfError;
  let tr = 0;
  let tr2 = 0;
  for (let i = 0; i < p; i++) {
    tr += S[i][i];
    for (let j = 0; j < p; j++) tr2 += S[i][j] * S[j][i];
  }
  const gg = (tr * tr) / (p * tr2);
  const hf = ((dfError + 1) * p * gg - 2) / (p * (dfError - p * gg));
  // Mauchly (as R mauchly.test, whose second-order term w2 uses 3·(number of original columns)
  // where the textbook formula has 3p; kept so that P values agree with R and car)
  const logW = Math.log(determinant(S)) - p * Math.log(tr / p);
  const rho = 1 - (2 * p * p + p + 2) / (6 * p * dfError);
  const w2 = ((p + 2) * (p - 1) * (p - 2) * (2 * p ** 3 + 6 * p * p + 3 * columns + 2)) / (288 * (dfError * p * rho) ** 2);
  const z = -dfError * rho * logW;
  const f = (p * (p + 1)) / 2 - 1;
  let pval = NaN;
  if (p > 1 && Number.isFinite(z)) {
    const pr1 = chi2Sf(z, f);
    const pr2 = chi2Sf(z, f + 4);
    pval = pr1 + w2 * (pr2 - pr1);
  }
  return {
    p,
    dfError,
    mauchlyW: Math.exp(logW),
    chi2: z,
    chi2Df: f,
    mauchlyP: p > 1 ? pval : NaN,
    ggEpsilon: gg,
    hfEpsilon: hf,
    lowerBoundEpsilon: 1 / p,
  };
}

/** Project each subject's k repeated values onto orthonormal contrasts. */
function contrastScores(Y: number[][], C: number[][]): number[][] {
  return Y.map((r) => C.map((c) => c.reduce((s, w, i) => s + w * r[i], 0)));
}

/**
 * Sphericity for one repeated factor: Y has one row per subject and one
 * column per repeated level (complete rows only). With `groups` (one group
 * index per subject) the covariance is pooled within the between-subjects
 * groups, as for the within-subjects factor of a two-way mixed design.
 * With two levels sphericity holds trivially (epsilon 1, no Mauchly test).
 */
export function sphericity(Y: ReadonlyArray<ReadonlyArray<number>>, groups?: ReadonlyArray<number>): SphericityResult {
  const k = Y[0]?.length ?? 0;
  if (k < 2) throw new Error("sphericity needs at least two repeated levels");
  return sphericityFromScores(contrastScores(Y as number[][], helmert(k)), groups as number[] | undefined, k);
}

export interface CorrectedP {
  epsilon: number;
  df1: number;
  df2: number;
  p: number;
}

/** Re-evaluate an F test with both df multiplied by epsilon (capped at 1). */
export function epsilonCorrectedP(f: number, df1: number, df2: number, epsilon: number): CorrectedP {
  const e = Math.min(1, epsilon);
  return { epsilon: e, df1: df1 * e, df2: df2 * e, p: fSf(f, df1 * e, df2 * e) };
}

/**
 * One-way repeated-measures ANOVA (columns = treatments, rows = subjects)
 * with Mauchly's test and Geisser-Greenhouse / Huynh-Feldt corrected P values
 * for the treatment effect.
 */
export function repeatedMeasuresAnovaSphericity(columns: ReadonlyArray<ReadonlyArray<number | null>>) {
  const base = repeatedMeasuresAnova(columns);
  const k = columns.length;
  const nRows = Math.min(...columns.map((c) => c.length));
  const Y: number[][] = [];
  for (let i = 0; i < nRows; i++) {
    const r = columns.map((c) => c[i]);
    if (r.every((v) => v != null && Number.isFinite(v))) Y.push(r as number[]);
  }
  const sph = sphericity(Y);
  const dfT = k - 1;
  const dfR = base.df;
  return {
    ...base,
    sphericity: sph,
    geisserGreenhouse: epsilonCorrectedP(base.f, dfT, dfR, sph.ggEpsilon),
    huynhFeldt: epsilonCorrectedP(base.f, dfT, dfR, sph.hfEpsilon),
  };
}

// ------------------------------------------------------------------ two-way, repeated measures on both factors

export interface WithinEffect {
  effect: AnovaRow;
  /** Subject × effect interaction, the error term of this effect. */
  error: AnovaRow;
  sphericity: SphericityResult | null;
  geisserGreenhouse: CorrectedP;
  huynhFeldt: CorrectedP;
}

export interface TwoWayRMBothResult {
  /** A, A × Subjects, B, B × Subjects, A × B, A × B × Subjects, Subjects, Total. */
  table: AnovaRow[];
  factorA: WithinEffect;
  factorB: WithinEffect;
  interaction: WithinEffect;
  subjects: AnovaRow;
  /** Number of complete subjects used. */
  n: number;
  cellMeans: number[][];
}

/**
 * Two-way ANOVA with repeated measures on both factors (every subject is
 * measured in every A × B cell), as R aov(y ~ A*B + Error(subject/(A*B))).
 * data[s][a][b] is subject s's value in cell (a, b); subjects with a missing
 * value are left out. Each effect has its own error term (subject × effect),
 * plus sphericity epsilons computed from orthonormal contrasts of that effect.
 */
export function twoWayRMBothFactors(
  data: ReadonlyArray<ReadonlyArray<ReadonlyArray<number | null>>>,
  opts: { factorNames?: [string, string] } = {},
): TwoWayRMBothResult {
  const [fa, fb] = opts.factorNames ?? ["A", "B"];
  const a = data[0]?.length ?? 0;
  const b = data[0]?.[0]?.length ?? 0;
  const Ys = data.filter((s) => s.length === a && s.every((row) => row.length === b && row.every((v) => v != null && Number.isFinite(v)))) as number[][][];
  const n = Ys.length;
  if (n < 2 || a < 2 || b < 2) throw new Error("needs at least two complete subjects and two levels of each factor");
  const shift = Ys[0][0][0];
  const Y = Ys.map((s) => s.map((r) => r.map((v) => v - shift)));
  const m = mean(Y.flat(2));
  const mS = Y.map((s) => mean(s.flat()));
  const mA = Array.from({ length: a }, (_, i) => mean(Y.flatMap((s) => s[i])));
  const mB = Array.from({ length: b }, (_, j) => mean(Y.map((s) => s.map((r) => r[j])).flat()));
  const mAB = Array.from({ length: a }, (_, i) => Array.from({ length: b }, (_, j) => mean(Y.map((s) => s[i][j]))));
  const mSA = Y.map((s) => s.map((r) => mean(r)));
  const mSB = Y.map((s) => Array.from({ length: b }, (_, j) => mean(s.map((r) => r[j]))));
  let ssA = 0;
  let ssB = 0;
  let ssAB = 0;
  let ssSA = 0;
  let ssSB = 0;
  let ssSAB = 0;
  let ssS = 0;
  let ssT = 0;
  for (let i = 0; i < a; i++) ssA += n * b * (mA[i] - m) ** 2;
  for (let j = 0; j < b; j++) ssB += n * a * (mB[j] - m) ** 2;
  for (let i = 0; i < a; i++) for (let j = 0; j < b; j++) ssAB += n * (mAB[i][j] - mA[i] - mB[j] + m) ** 2;
  for (let s = 0; s < n; s++) {
    ssS += a * b * (mS[s] - m) ** 2;
    for (let i = 0; i < a; i++) ssSA += b * (mSA[s][i] - mS[s] - mA[i] + m) ** 2;
    for (let j = 0; j < b; j++) ssSB += a * (mSB[s][j] - mS[s] - mB[j] + m) ** 2;
    for (let i = 0; i < a; i++)
      for (let j = 0; j < b; j++) {
        const y = Y[s][i][j];
        ssT += (y - m) ** 2;
        ssSAB += (y - mSA[s][i] - mSB[s][j] - mAB[i][j] + mS[s] + mA[i] + mB[j] - m) ** 2;
      }
  }
  // contrasts in the vec(cell) space (index i*b + j) for each effect
  const HA = helmert(a);
  const HB = helmert(b);
  const kron = (u: number[], v: number[]) => u.flatMap((x) => v.map((y) => x * y));
  const oneA = new Array<number>(a).fill(1 / Math.sqrt(a));
  const oneB = new Array<number>(b).fill(1 / Math.sqrt(b));
  const vecY = Y.map((s) => s.flat());
  const effect = (name: string, ss: number, df: number, ssErr: number, dfErr: number, C: number[][]): WithinEffect => {
    const ms = ss / df;
    const mse = ssErr / dfErr;
    const f = ms / mse;
    const sph = df > 1 ? sphericityFromScores(contrastScores(vecY, C), undefined, a * b) : null;
    const eps = (e: number | undefined) => epsilonCorrectedP(f, df, dfErr, e ?? 1);
    return {
      effect: { source: name, ss, df, ms, f, p: fSf(f, df, dfErr) },
      error: { source: `${name} × Subjects`, ss: ssErr, df: dfErr, ms: mse },
      sphericity: sph,
      geisserGreenhouse: eps(sph?.ggEpsilon),
      huynhFeldt: eps(sph?.hfEpsilon),
    };
  };
  const factorA = effect(fa, ssA, a - 1, ssSA, (a - 1) * (n - 1), HA.map((h) => kron(h, oneB)));
  const factorB = effect(fb, ssB, b - 1, ssSB, (b - 1) * (n - 1), HB.map((h) => kron(oneA, h)));
  const interaction = effect(`${fa} × ${fb}`, ssAB, (a - 1) * (b - 1), ssSAB, (a - 1) * (b - 1) * (n - 1), HA.flatMap((h) => HB.map((g) => kron(h, g))));
  const subjects: AnovaRow = { source: "Subjects", ss: ssS, df: n - 1, ms: ssS / (n - 1) };
  return {
    table: [factorA.effect, factorA.error, factorB.effect, factorB.error, interaction.effect, interaction.error, subjects, { source: "Total", ss: ssT, df: n * a * b - 1, ms: NaN }],
    factorA,
    factorB,
    interaction,
    subjects,
    n,
    cellMeans: mAB.map((r) => r.map((v) => v + shift)),
  };
}

// ------------------------------------------------------------------ two-way ANOVA from summary data

export interface CellSummary {
  mean: number;
  sd: number;
  n: number;
}

/**
 * Two-way ANOVA from the mean, SD and N of each cell. Builds, for each cell,
 * n values with exactly that mean and SD, then runs the raw-data two-way ANOVA:
 * every result (Type III SS, F, P, post-hoc comparisons) depends on the data
 * only through these summaries, so it equals the raw-data analysis.
 * Cells with n = 1 must have SD 0 (or NaN).
 */
export function twoWayAnovaSummary(cells: ReadonlyArray<ReadonlyArray<CellSummary>>, opts: Parameters<typeof twoWayAnova>[1] = {}): TwoWayAnovaResult {
  const data = cells.map((row) =>
    row.map(({ mean: m, sd, n }) => {
      if (!(n >= 1) || !Number.isFinite(m)) return [];
      const k = Math.round(n);
      if (k === 1) return [m];
      // z scores with mean 0 and sample SD 1
      const z = Array.from({ length: k }, (_, i) => i - (k - 1) / 2);
      const zsd = Math.sqrt(variance(z));
      const s = Number.isFinite(sd) ? sd : 0;
      return z.map((v) => m + (s * v) / zsd);
    }),
  );
  return twoWayAnova(data, opts);
}

// ------------------------------------------------------------------ Dunnett's T3

/** Lower-tail CDF of the studentized maximum modulus: P(max_{i≤m} |Zᵢ| / S ≤ c), S = sqrt(χ²_ν / ν). */
function smmCdf(c: number, m: number, nu: number): number {
  if (!(c > 0)) return 0;
  if (!Number.isFinite(nu) || nu > 1e6) return Math.pow(2 * normCdf(c) - 1, m);
  const logK = (nu / 2) * Math.log(nu) - logGamma(nu / 2) - (nu / 2 - 1) * Math.LN2;
  const dens = (s: number) => (s <= 0 ? 0 : Math.exp(logK + (nu - 1) * Math.log(s) - (nu * s * s) / 2));
  // upper tail integrand for accuracy at small P values
  const up = (s: number) => dens(s) * -Math.expm1(m * Math.log1p(-2 * normSf(c * s)));
  const hi = 1 + 12 / Math.sqrt(nu);
  return 1 - Math.min(1, integrate(up, 0, 1, 1e-13) + integrate(up, 1, hi, 1e-13) + integrate(up, hi, hi + 40 / Math.sqrt(nu), 1e-13));
}

/**
 * Dunnett's T3 comparisons for unequal variances: Welch t and df for each
 * pair, with P values and CIs from the studentized maximum modulus
 * distribution for m = k(k − 1)/2 comparisons.
 */
export function dunnettT3(groups: ReadonlyArray<CellSummary>, labels: string[], alpha = 0.05): Comparison[] {
  const k = groups.length;
  const m = (k * (k - 1)) / 2;
  const out: Comparison[] = [];
  for (let i = 0; i < k; i++)
    for (let j = i + 1; j < k; j++) {
      const A = groups[i];
      const B = groups[j];
      const va = (A.sd * A.sd) / A.n;
      const vb = (B.sd * B.sd) / B.n;
      const se = Math.sqrt(va + vb);
      const df = (va + vb) ** 2 / (va ** 2 / (A.n - 1) + vb ** 2 / (B.n - 1));
      const diff = A.mean - B.mean;
      const t = Math.abs(diff) / se;
      const p = Math.min(1, Math.max(0, 1 - smmCdf(t, m, df)));
      let hi = 5;
      while (smmCdf(hi, m, df) < 1 - alpha && hi < 1e6) hi *= 2;
      const crit = brentSolve((c) => smmCdf(c, m, df) - (1 - alpha), 0, hi, 1e-10);
      out.push({
        a: i,
        b: j,
        labelA: labels[i],
        labelB: labels[j],
        meanDiff: diff,
        ciLower: diff - crit * se,
        ciUpper: diff + crit * se,
        statistic: t,
        statLabel: "t",
        df,
        pAdjusted: p,
        pUnadjusted: tTwoTailed(t, df),
        significant: p < alpha,
      });
    }
  return out;
}

/** Dunnett's T3 from raw data. */
export function dunnettT3Raw(groups: ReadonlyArray<ReadonlyArray<number | null>>, labels: string[], alpha = 0.05): Comparison[] {
  return dunnettT3(
    groups.map((g) => {
      const v = clean(g);
      return { mean: mean(v), sd: Math.sqrt(variance(v)), n: v.length };
    }),
    labels,
    alpha,
  );
}

// ------------------------------------------------------------------ test for linear trend

export interface LinearTrendResult {
  /** Contrast weights cᵢ = scoreᵢ − mean(scores). */
  weights: number[];
  /** Contrast estimate L = Σ cᵢ ȳᵢ, its SE, t and P (df = ANOVA residual df). */
  contrast: number;
  se: number;
  t: number;
  df: number;
  p: number;
  /** Slope of the group means against the scores: L / Σ cᵢ². */
  slope: number;
  /** SS for the linear trend (1 df) and F = SS / MSE (= t²). */
  ssTrend: number;
  f: number;
  /** Departure from linearity: SS_between − SS_trend on k − 2 df. */
  ssNonlinear: number;
  dfNonlinear: number;
  fNonlinear: number;
  pNonlinear: number;
  /** Fraction of the total variation explained by the trend. */
  r2: number;
}

/**
 * Test for linear trend across ordered group means (one-way ANOVA contrast).
 * Scores default to 1, 2, …, k (equal spacing in column order).
 */
export function linearTrendTest(groups: ReadonlyArray<CellSummary>, scores?: ReadonlyArray<number>): LinearTrendResult {
  const k = groups.length;
  const x = scores ?? groups.map((_, i) => i + 1);
  const xm = mean([...x]);
  const c = x.map((v) => v - xm);
  const N = groups.reduce((s, g) => s + g.n, 0);
  const grand = groups.reduce((s, g) => s + g.n * g.mean, 0) / N;
  const ssb = groups.reduce((s, g) => s + g.n * (g.mean - grand) ** 2, 0);
  const ssw = groups.reduce((s, g) => s + (g.n > 1 ? (g.n - 1) * g.sd * g.sd : 0), 0);
  const df = N - k;
  const mse = ssw / df;
  const L = groups.reduce((s, g, i) => s + c[i] * g.mean, 0);
  const sumC2n = groups.reduce((s, g, i) => s + (c[i] * c[i]) / g.n, 0);
  const se = Math.sqrt(mse * sumC2n);
  const t = L / se;
  const ssTrend = (L * L) / sumC2n;
  const ssNon = Math.max(0, ssb - ssTrend);
  const dfNon = k - 2;
  const fNon = dfNon > 0 ? ssNon / dfNon / mse : NaN;
  return {
    weights: c,
    contrast: L,
    se,
    t,
    df,
    p: tTwoTailed(t, df),
    slope: L / c.reduce((s, v) => s + v * v, 0),
    ssTrend,
    f: ssTrend / mse,
    ssNonlinear: ssNon,
    dfNonlinear: dfNon,
    fNonlinear: fNon,
    pNonlinear: dfNon > 0 ? fSf(fNon, dfNon, df) : NaN,
    r2: ssTrend / (ssb + ssw),
  };
}

// ------------------------------------------------------------------ Dunn's test

export type DunnCorrection = "bonferroni" | "sidak" | "holm" | "holmSidak" | "none";

export interface DunnTestComparison {
  a: number;
  b: number;
  /** Difference in mean ranks, a − b. */
  meanRankDiff: number;
  z: number;
  p: number;
  pAdjusted: number;
  significant: boolean;
}

function dunnFamily(
  meanRanks: number[],
  seOf: (a: number, b: number) => number,
  opts: { control?: number; pairs?: Array<[number, number]>; correction?: DunnCorrection; alpha?: number },
): DunnTestComparison[] {
  const k = meanRanks.length;
  const alpha = opts.alpha ?? 0.05;
  let pairs = opts.pairs;
  if (!pairs) {
    pairs = [];
    if (opts.control != null) {
      for (let i = 0; i < k; i++) if (i !== opts.control) pairs.push([opts.control, i]);
    } else for (let i = 0; i < k; i++) for (let j = i + 1; j < k; j++) pairs.push([i, j]);
  }
  const raw = pairs.map(([a, b]) => {
    const diff = meanRanks[a] - meanRanks[b];
    const se = seOf(a, b);
    const z = se > 0 ? diff / se : NaN;
    return { a, b, meanRankDiff: diff, z, p: 2 * normSf(Math.abs(z)) };
  });
  const method = opts.correction ?? "bonferroni";
  const adj = method === "none" ? raw.map((r) => r.p) : correctPValues(raw.map((r) => r.p), method, alpha).adjusted;
  return raw.map((r, i) => ({ ...r, pAdjusted: adj[i], significant: adj[i] < alpha }));
}

/**
 * Dunn's test after Kruskal-Wallis (tie-corrected), all pairs or each group
 * against a control, with a choice of correction for multiple comparisons.
 */
export function dunnAfterKruskal(
  groupsIn: ReadonlyArray<ReadonlyArray<number | null>>,
  opts: { control?: number; pairs?: Array<[number, number]>; correction?: DunnCorrection; alpha?: number } = {},
): { meanRanks: number[]; ns: number[]; comparisons: DunnTestComparison[] } {
  const groups = groupsIn.map(clean);
  const all: number[] = [];
  const gid: number[] = [];
  groups.forEach((g, i) => g.forEach((v) => (all.push(v), gid.push(i))));
  const N = all.length;
  const { ranks, tieGroups } = rank(all);
  const ns = groups.map((g) => g.length);
  const rsum = new Array<number>(groups.length).fill(0);
  ranks.forEach((r, i) => (rsum[gid[i]] += r));
  const meanRanks = rsum.map((s, i) => s / ns[i]);
  const tieSum = tieGroups.reduce((s, t) => s + (t ** 3 - t), 0);
  const base = (N * (N + 1)) / 12 - tieSum / (12 * (N - 1));
  const ok = base > 1e-12 * ((N * (N + 1)) / 12);
  const comparisons = dunnFamily(meanRanks, (a, b) => (ok ? Math.sqrt(base * (1 / ns[a] + 1 / ns[b])) : NaN), opts);
  return { meanRanks, ns, comparisons };
}

/**
 * Dunn-type comparisons after the Friedman test (rows = subjects, complete
 * rows only): z = (R̄ᵢ − R̄ⱼ) / sqrt(k(k + 1) / (6n)) on the mean within-subject ranks.
 */
export function dunnAfterFriedman(
  columns: ReadonlyArray<ReadonlyArray<number | null>>,
  opts: { control?: number; pairs?: Array<[number, number]>; correction?: DunnCorrection; alpha?: number } = {},
): { meanRanks: number[]; n: number; comparisons: DunnTestComparison[] } {
  const k = columns.length;
  const nRows = Math.min(...columns.map((c) => c.length));
  const rsum = new Array<number>(k).fill(0);
  let n = 0;
  for (let i = 0; i < nRows; i++) {
    const r = columns.map((c) => c[i]);
    if (!r.every((v) => v != null && Number.isFinite(v))) continue;
    rank(r as number[]).ranks.forEach((v, j) => (rsum[j] += v));
    n++;
  }
  const meanRanks = rsum.map((s) => s / n);
  const se = Math.sqrt((k * (k + 1)) / (6 * n));
  return { meanRanks, n, comparisons: dunnFamily(meanRanks, () => se, opts) };
}

// ------------------------------------------------------------------ two-sample Kolmogorov-Smirnov

export interface KSTwoSampleResult {
  /** D (two-sided), D⁺ = max(F_A − F_B) ("greater") or D⁻ = max(F_B − F_A) ("less"). */
  D: number;
  p: number;
  exact: boolean;
  ties: boolean;
  nA: number;
  nB: number;
  alternative: "two" | "greater" | "less";
}

/** Kolmogorov limiting distribution: P(K > x). */
function kolmogorovUpper(x: number): number {
  if (x <= 0) return 1;
  if (x < 1) {
    // P(K ≤ x) = sqrt(2π)/x Σ_{j odd} exp(−j²π²/(8x²))
    let s = 0;
    for (let j = 1; j < 200; j += 2) {
      const t = Math.exp((-j * j * Math.PI * Math.PI) / (8 * x * x));
      s += t;
      if (t < 1e-17) break;
    }
    return 1 - (Math.sqrt(2 * Math.PI) / x) * s;
  }
  let s = 0;
  for (let k = 1; k < 200; k++) {
    const t = Math.exp(-2 * k * k * x * x);
    s += (k % 2 ? 1 : -1) * t;
    if (t < 1e-17) break;
  }
  return Math.min(1, 2 * s);
}

/**
 * Two-sample Kolmogorov-Smirnov test, as R ks.test(a, b). Exact P values
 * (counting lattice paths, exact also with ties) when nA·nB < 10000 unless
 * exact = false; otherwise the asymptotic distribution. "greater" tests
 * whether the CDF of A lies above that of B (A tends to be smaller).
 */
export function ksTwoSample(
  a: ReadonlyArray<number | null>,
  b: ReadonlyArray<number | null>,
  opts: { alternative?: "two" | "greater" | "less"; exact?: boolean } = {},
): KSTwoSampleResult {
  const A = clean(a);
  const B = clean(b);
  const m = A.length;
  const n = B.length;
  const alt = opts.alternative ?? "two";
  if (!m || !n) return { D: NaN, p: NaN, exact: false, ties: false, nA: m, nB: n, alternative: alt };
  const w = [...A.map((v) => ({ v, x: true })), ...B.map((v) => ({ v, x: false }))].sort((p, q) => p.v - q.v);
  const N = m + n;
  // check[k] (k = 1..N): may the path be evaluated after k observations (no tie with the next)?
  const check = new Array<boolean>(N + 1).fill(false);
  let ties = false;
  for (let k = 1; k <= N; k++) {
    check[k] = k === N || w[k].v !== w[k - 1].v;
    if (!check[k]) ties = true;
  }
  // integer statistic: i·n − j·m at evaluation points (D = value / (m n))
  const stat = (i: number, j: number) => (alt === "two" ? Math.abs(i * n - j * m) : alt === "greater" ? i * n - j * m : j * m - i * n);
  let i = 0;
  let j = 0;
  let Dint = 0;
  for (let k = 1; k <= N; k++) {
    if (w[k - 1].x) i++;
    else j++;
    if (check[k]) Dint = Math.max(Dint, stat(i, j));
  }
  const D = Dint / (m * n);
  const exact = opts.exact ?? m * n < 10000;
  let p: number;
  if (exact) {
    // probability that a random path (all C(N, m) orders equally likely) reaches stat ≥ Dint at an evaluation point
    // u[j] = P(path at (i, j) has not hit), h[j] = P(path at (i, j) has hit), as path counts scaled by C(i+j, i)
    let notHit = new Float64Array(n + 1);
    let hit = new Float64Array(n + 1);
    notHit[0] = 1;
    for (let ii = 0; ii <= m; ii++) {
      const nh = new Float64Array(n + 1);
      const ht = new Float64Array(n + 1);
      for (let jj = 0; jj <= n; jj++) {
        if (ii === 0 && jj === 0) {
          nh[0] = 1;
          continue;
        }
        // arriving from (ii−1, jj) with prob ii/(ii+jj), from (ii, jj−1) with prob jj/(ii+jj)
        const wx = ii / (ii + jj);
        const wy = jj / (ii + jj);
        let a0 = 0;
        let h0 = 0;
        if (ii > 0) {
          a0 += wx * notHit[jj];
          h0 += wx * hit[jj];
        }
        if (jj > 0) {
          a0 += wy * nh[jj - 1];
          h0 += wy * ht[jj - 1];
        }
        if (check[ii + jj] && stat(ii, jj) >= Dint) {
          h0 += a0;
          a0 = 0;
        }
        nh[jj] = a0;
        ht[jj] = h0;
      }
      notHit = nh;
      hit = ht;
    }
    p = hit[n];
  } else if (alt === "two") {
    p = kolmogorovUpper(Math.sqrt((m * n) / N) * D);
  } else {
    p = Math.exp((-2 * m * n * D * D) / N);
  }
  return { D, p: Math.min(1, Math.max(0, p)), exact, ties, nA: m, nB: n, alternative: alt };
}
