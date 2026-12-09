import { clean, mean, median, variance, sum } from "./descriptive";
import { chi2Sf, dunnettPValue, fInv, fSf, qdunnett, qtukey, tInv, tTwoTailed, tukeyPValue } from "./distributions";
import { leastSquares, type Matrix } from "./linalg";

export type PostHoc = "tukey" | "dunnett" | "sidak" | "bonferroni" | "fisher" | "scheffe" | "none";

export interface Comparison {
  /** Index of first group ("A vs B" with difference = mean A - mean B). */
  a: number;
  b: number;
  labelA: string;
  labelB: string;
  meanDiff: number;
  ciLower: number;
  ciUpper: number;
  /** Test statistic: q for Tukey, t for others. */
  statistic: number;
  statLabel: "q" | "t" | "z";
  df: number;
  pAdjusted: number;
  pUnadjusted?: number;
  significant: boolean;
  /** Optional grouping key (e.g. row level for two-way simple effects). */
  family?: string;
  /** Optional indexes into grouped tables for bracket placement. */
  keyA?: string;
  keyB?: string;
}

export interface AnovaRow {
  source: string;
  ss: number;
  df: number;
  ms: number;
  f?: number;
  p?: number;
  percentVariation?: number;
}

export interface OneWayAnovaResult {
  table: AnovaRow[];
  f: number;
  dfBetween: number;
  dfWithin: number;
  p: number;
  r2: number;
  mse: number;
  means: number[];
  sds: number[];
  ns: number[];
  brownForsythe?: { f: number; dfn: number; dfd: number; p: number };
  welch?: { f: number; dfn: number; dfd: number; p: number };
  brownForsytheVariance?: { f: number; dfn: number; dfd: number; p: number };
  bartlett?: { chi2: number; df: number; p: number };
  comparisons: Comparison[];
  postHoc: PostHoc;
}

export interface GroupSummary {
  mean: number;
  sd: number;
  n: number;
  /** Raw values (optional) – needed for variance-equality tests. */
  values?: number[];
}

function summarize(groups: ReadonlyArray<ReadonlyArray<number | null>>): GroupSummary[] {
  return groups.map((g) => {
    const v = clean(g);
    return { mean: mean(v), sd: Math.sqrt(variance(v)), n: v.length, values: v };
  });
}

/** Ordinary one-way ANOVA from raw data. */
export function oneWayAnova(
  groups: ReadonlyArray<ReadonlyArray<number | null>>,
  opts: { postHoc?: PostHoc; control?: number; labels?: string[]; comparisons?: Array<[number, number]>; alpha?: number } = {},
): OneWayAnovaResult {
  return oneWayAnovaSummary(summarize(groups), opts);
}

/** One-way ANOVA computed from group summaries (mean, SD, n). */
export function oneWayAnovaSummary(
  g: GroupSummary[],
  opts: { postHoc?: PostHoc; control?: number; labels?: string[]; comparisons?: Array<[number, number]>; alpha?: number } = {},
): OneWayAnovaResult {
  const k = g.length;
  const ns = g.map((x) => x.n);
  const means = g.map((x) => x.mean);
  const sds = g.map((x) => x.sd);
  const N = sum(ns);
  const grand = sum(g.map((x) => x.mean * x.n)) / N;
  const ssb = sum(g.map((x) => x.n * (x.mean - grand) ** 2));
  const ssw = sum(g.map((x) => (x.n > 1 ? (x.n - 1) * x.sd * x.sd : 0)));
  const dfb = k - 1;
  const dfw = N - k;
  const msb = ssb / dfb;
  const msw = ssw / dfw;
  const f = msb / msw;
  const p = fSf(f, dfb, dfw);
  const sst = ssb + ssw;

  // Welch's ANOVA
  const w = g.map((x) => x.n / (x.sd * x.sd));
  const sw = sum(w);
  const wMean = sum(w.map((wi, i) => wi * means[i])) / sw;
  const a = sum(w.map((wi, i) => wi * (means[i] - wMean) ** 2)) / (k - 1);
  const lam = sum(w.map((wi, i) => (1 - wi / sw) ** 2 / (ns[i] - 1)));
  const bW = 1 + ((2 * (k - 2)) / (k * k - 1)) * lam;
  const welchF = a / bW;
  const welchDfd = (k * k - 1) / (3 * lam);

  // Brown–Forsythe F* test for equal means
  const bfDen = sum(g.map((x) => (1 - x.n / N) * x.sd * x.sd));
  const bfF = ssb / bfDen;
  const bfDfd = bfDen ** 2 / sum(g.map((x) => ((1 - x.n / N) * x.sd * x.sd) ** 2 / (x.n - 1)));

  const result: OneWayAnovaResult = {
    table: [
      { source: "Treatment (between columns)", ss: ssb, df: dfb, ms: msb, f, p },
      { source: "Residual (within columns)", ss: ssw, df: dfw, ms: msw },
      { source: "Total", ss: sst, df: N - 1, ms: NaN },
    ],
    f,
    dfBetween: dfb,
    dfWithin: dfw,
    p,
    r2: ssb / sst,
    mse: msw,
    means,
    sds,
    ns,
    welch: { f: welchF, dfn: k - 1, dfd: welchDfd, p: fSf(welchF, k - 1, welchDfd) },
    brownForsythe: { f: bfF, dfn: k - 1, dfd: bfDfd, p: fSf(bfF, k - 1, bfDfd) },
    comparisons: [],
    postHoc: opts.postHoc ?? "tukey",
  };

  // Tests for equal variances
  if (g.every((x) => x.values && x.values.length > 1)) {
    // Brown–Forsythe (Levene with medians)
    const z = g.map((x) => {
      const md = median(x.values!);
      return x.values!.map((v) => Math.abs(v - md));
    });
    const zr = oneWayCore(z);
    result.brownForsytheVariance = { f: zr.f, dfn: zr.dfb, dfd: zr.dfw, p: fSf(zr.f, zr.dfb, zr.dfw) };
    // Bartlett
    const lnTerm = sum(g.map((x) => (x.n - 1) * Math.log(x.sd * x.sd)));
    const num = dfw * Math.log(msw) - lnTerm;
    const c = 1 + (1 / (3 * (k - 1))) * (sum(g.map((x) => 1 / (x.n - 1))) - 1 / dfw);
    const chi2 = num / c;
    result.bartlett = { chi2, df: k - 1, p: chi2Sf(chi2, k - 1) };
  }

  const labels = opts.labels ?? g.map((_, i) => String.fromCharCode(65 + i));
  result.comparisons = multipleComparisons(means, ns, msw, dfw, labels, opts.postHoc ?? "tukey", {
    control: opts.control ?? 0,
    pairs: opts.comparisons,
    alpha: opts.alpha,
  });
  return result;
}

function oneWayCore(groups: number[][]) {
  const all = groups.flat();
  const N = all.length;
  const k = groups.length;
  const grand = mean(all);
  let ssb = 0;
  let ssw = 0;
  for (const gr of groups) {
    const m = mean(gr);
    ssb += gr.length * (m - grand) ** 2;
    for (const v of gr) ssw += (v - m) ** 2;
  }
  const dfb = k - 1;
  const dfw = N - k;
  return { f: ssb / dfb / (ssw / dfw), dfb, dfw };
}

/**
 * Post-hoc multiple comparisons using a pooled error term.
 * Mean difference reported as mean[a] - mean[b] (conventional order).
 */
export function multipleComparisons(
  means: number[],
  ns: number[],
  mse: number,
  df: number,
  labels: string[],
  method: PostHoc,
  opts: { control?: number; pairs?: Array<[number, number]>; alpha?: number; family?: string; keys?: string[]; kOverride?: number } = {},
): Comparison[] {
  if (method === "none") return [];
  const alpha = opts.alpha ?? 0.05;
  const k = means.length;
  let pairs: Array<[number, number]> = opts.pairs ?? [];
  if (!opts.pairs) {
    if (method === "dunnett") {
      const c = opts.control ?? 0;
      for (let i = 0; i < k; i++) if (i !== c) pairs.push([c, i]);
    } else {
      for (let i = 0; i < k; i++) for (let j = i + 1; j < k; j++) pairs.push([i, j]);
    }
  }
  const m = pairs.length;
  const out: Comparison[] = [];

  if (method === "dunnett") {
    const c = opts.control ?? 0;
    const treat = pairs.map(([a, b]) => (a === c ? b : a));
    const lambdas = treat.map((i) => Math.sqrt(ns[i] / (ns[i] + ns[c])));
    const crit = qdunnett(1 - alpha, lambdas, df);
    for (const [a, b] of pairs) {
      const diff = means[a] - means[b];
      const se = Math.sqrt(mse * (1 / ns[a] + 1 / ns[b]));
      const t = diff / se;
      const pAdj = dunnettPValue(t, lambdas, df);
      out.push(mk(a, b, diff, diff - crit * se, diff + crit * se, Math.abs(t), "t", pAdj, tTwoTailed(t, df)));
    }
    return out;
  }

  if (method === "tukey") {
    const kk = opts.kOverride ?? k;
    const qcrit = qtukey(1 - alpha, kk, df);
    for (const [a, b] of pairs) {
      const diff = means[a] - means[b];
      const se = Math.sqrt((mse / 2) * (1 / ns[a] + 1 / ns[b]));
      const q = Math.abs(diff) / se;
      const pAdj = tukeyPValue(q, kk, df);
      out.push(mk(a, b, diff, diff - qcrit * se, diff + qcrit * se, q, "q", pAdj, tTwoTailed(diff / (se * Math.SQRT2), df)));
    }
    return out;
  }

  if (method === "scheffe") {
    // Scheffé: protects every possible contrast among the k means, so it is the most conservative
    // for pairs. F = t²/(k−1) on (k−1, df); the CI uses √((k−1)·F crit).
    const kk = opts.kOverride ?? k;
    const crit = Math.sqrt((kk - 1) * fInv(1 - alpha, kk - 1, df));
    for (const [a, b] of pairs) {
      const diff = means[a] - means[b];
      const se = Math.sqrt(mse * (1 / ns[a] + 1 / ns[b]));
      const t = diff / se;
      out.push(mk(a, b, diff, diff - crit * se, diff + crit * se, Math.abs(t), "t", fSf((t * t) / (kk - 1), kk - 1, df), tTwoTailed(t, df)));
    }
    return out;
  }

  // Šídák, Bonferroni, Fisher LSD
  let tcrit: number;
  if (method === "sidak") tcrit = tInv(1 - (1 - Math.pow(1 - alpha, 1 / m)) / 2, df);
  else if (method === "bonferroni") tcrit = tInv(1 - alpha / (2 * m), df);
  else tcrit = tInv(1 - alpha / 2, df);
  for (const [a, b] of pairs) {
    const diff = means[a] - means[b];
    const se = Math.sqrt(mse * (1 / ns[a] + 1 / ns[b]));
    const t = diff / se;
    const pu = tTwoTailed(t, df);
    let pAdj = pu;
    if (method === "sidak") pAdj = 1 - Math.pow(1 - pu, m);
    else if (method === "bonferroni") pAdj = Math.min(1, pu * m);
    out.push(mk(a, b, diff, diff - tcrit * se, diff + tcrit * se, Math.abs(t), "t", pAdj, pu));
  }
  return out;

  function mk(a: number, b: number, diff: number, lo: number, hi: number, stat: number, statLabel: "q" | "t", pAdj: number, pu: number): Comparison {
    return {
      a,
      b,
      labelA: labels[a],
      labelB: labels[b],
      meanDiff: diff,
      ciLower: lo,
      ciUpper: hi,
      statistic: stat,
      statLabel,
      df,
      pAdjusted: Math.min(1, Math.max(0, pAdj)),
      pUnadjusted: pu,
      significant: pAdj < alpha,
      family: opts.family,
      keyA: opts.keys?.[a],
      keyB: opts.keys?.[b],
    };
  }
}

// ------------------------------------------------------------------ Two-way ANOVA

export interface TwoWayAnovaResult {
  table: AnovaRow[];
  interaction: AnovaRow;
  rowFactor: AnovaRow;
  columnFactor: AnovaRow;
  residual: AnovaRow;
  cellMeans: number[][];
  cellNs: number[][];
  cellSds: number[][];
  mse: number;
  dfResidual: number;
  comparisons: Comparison[];
  balanced: boolean;
  /**
   * True when the additive model (no interaction) was fit, because there is
   * no replication (one value per cell) or opts.additive was set. The
   * interaction row then has no F or P value and is left out of `table`.
   */
  additive?: boolean;
}

/**
 * Two-way ANOVA (rows × columns, replicates in each cell).
 * data[r][c] = replicate values. Uses Type III sums of squares via
 * sum-to-zero effect coding, which equals the classical result for
 * balanced designs and uses the regression approach otherwise.
 */
export function twoWayAnova(
  data: ReadonlyArray<ReadonlyArray<ReadonlyArray<number | null>>>,
  opts: {
    rowLabels?: string[];
    colLabels?: string[];
    postHoc?: PostHoc;
    compare?: "withinRows" | "withinColumns" | "columnMeans" | "rowMeans" | "allCells";
    alpha?: number;
    /** Fit the additive model (no interaction), as R aov(y ~ R + C). Automatic when there is no replication. */
    additive?: boolean;
  } = {},
): TwoWayAnovaResult {
  const R = data.length;
  const C = data[0]?.length ?? 0;
  const ys: number[] = [];
  const ri: number[] = [];
  const ci: number[] = [];
  const cellMeans: number[][] = [];
  const cellNs: number[][] = [];
  const cellSds: number[][] = [];
  for (let r = 0; r < R; r++) {
    cellMeans.push([]);
    cellNs.push([]);
    cellSds.push([]);
    for (let c = 0; c < C; c++) {
      const v = clean(data[r][c] ?? []);
      cellMeans[r].push(mean(v));
      cellNs[r].push(v.length);
      cellSds[r].push(Math.sqrt(variance(v)));
      for (const y of v) {
        ys.push(y);
        ri.push(r);
        ci.push(c);
      }
    }
  }
  // Every cell has a value: exact closed forms, linear in the number of cells (a regression with
  // one column per cell would take minutes on tables with hundreds of rows).
  const fast = R >= 2 && C >= 2 ? twoWayCompleteCells(cellMeans, cellNs, ys, ri, ci, !!opts.additive) : null;
  let ssRes: number, dfRes: number, additive: boolean;
  let ssInt: number, dfInt: number, ssRow: number, dfRow: number, ssCol: number, dfCol: number;
  if (fast) ({ ssRes, dfRes, additive, ssInt, dfInt, ssRow, dfRow, ssCol, dfCol } = fast);
  else ({ ssRes, dfRes, additive, ssInt, dfInt, ssRow, dfRow, ssCol, dfCol } = twoWayByRegression(ys, ri, ci, R, C, !!opts.additive));
  const mse = ssRes / dfRes;
  const grand = mean(ys);
  const sst = sum(ys.map((y) => (y - grand) ** 2));
  const mkRow = (source: string, ss: number, df: number): AnovaRow => {
    const ms = ss / df;
    const f = ms / mse;
    return { source, ss, df, ms, f, p: fSf(f, df, dfRes), percentVariation: (100 * ss) / sst };
  };
  const interaction: AnovaRow = additive ? { source: "Interaction", ss: NaN, df: 0, ms: NaN } : mkRow("Interaction", Math.max(0, ssInt), dfInt);
  const rowFactor = mkRow("Row Factor", Math.max(0, ssRow), dfRow);
  const columnFactor = mkRow("Column Factor", Math.max(0, ssCol), dfCol);
  const residual: AnovaRow = { source: "Residual", ss: ssRes, df: dfRes, ms: mse };
  const balanced = cellNs.flat().every((n) => n === cellNs[0][0]);
  const rowLabels = opts.rowLabels ?? Array.from({ length: R }, (_, i) => `Row ${i + 1}`);
  const colLabels = opts.colLabels ?? Array.from({ length: C }, (_, i) => String.fromCharCode(65 + i));
  const method = opts.postHoc ?? "sidak";
  const compare = opts.compare ?? "withinRows";
  let comparisons: Comparison[] = [];
  if (method !== "none") {
    if (compare === "withinRows" || compare === "withinColumns") {
      // Simple effects: within each row compare columns (or vice versa). Family = all comparisons.
      const families: Array<{ name: string; means: number[]; ns: number[]; labels: string[]; keys: string[] }> = [];
      if (compare === "withinRows") {
        for (let r = 0; r < R; r++)
          families.push({ name: rowLabels[r], means: cellMeans[r], ns: cellNs[r], labels: colLabels, keys: colLabels.map((_, c) => `${r}:${c}`) });
      } else {
        for (let c = 0; c < C; c++)
          families.push({
            name: colLabels[c],
            means: cellMeans.map((row) => row[c]),
            ns: cellNs.map((row) => row[c]),
            labels: rowLabels,
            keys: rowLabels.map((_, r) => `${r}:${c}`),
          });
      }
      const perFamily = (families[0]?.means.length ?? 0) * ((families[0]?.means.length ?? 1) - 1) / 2;
      const totalM = perFamily * families.length;
      for (const fam of families) {
        const kk = fam.means.length;
        const pairs: Array<[number, number]> = [];
        for (let i = 0; i < kk; i++) for (let j = i + 1; j < kk; j++) pairs.push([i, j]);
        if (method === "sidak" || method === "bonferroni") {
          // Adjust across the whole family of comparisons (all rows).
          const alpha = opts.alpha ?? 0.05;
          const tcrit =
            method === "sidak" ? tInv(1 - (1 - Math.pow(1 - alpha, 1 / totalM)) / 2, dfRes) : tInv(1 - alpha / (2 * totalM), dfRes);
          for (const [a, b] of pairs) {
            const diff = fam.means[a] - fam.means[b];
            const se = Math.sqrt(mse * (1 / fam.ns[a] + 1 / fam.ns[b]));
            const t = diff / se;
            const pu = tTwoTailed(t, dfRes);
            const pAdj = method === "sidak" ? 1 - Math.pow(1 - pu, totalM) : Math.min(1, pu * totalM);
            comparisons.push({
              a,
              b,
              labelA: fam.labels[a],
              labelB: fam.labels[b],
              meanDiff: diff,
              ciLower: diff - tcrit * se,
              ciUpper: diff + tcrit * se,
              statistic: Math.abs(t),
              statLabel: "t",
              df: dfRes,
              pAdjusted: Math.min(1, pAdj),
              pUnadjusted: pu,
              significant: pAdj < alpha,
              family: fam.name,
              keyA: fam.keys[a],
              keyB: fam.keys[b],
            });
          }
        } else {
          comparisons.push(
            ...multipleComparisons(fam.means, fam.ns, mse, dfRes, fam.labels, method, { family: fam.name, keys: fam.keys, alpha: opts.alpha, control: 0 }),
          );
        }
      }
    } else if (compare === "columnMeans" || compare === "rowMeans") {
      // Main-effect comparisons on marginal means
      const byCol = compare === "columnMeans";
      const L = byCol ? C : R;
      const mm: number[] = [];
      const nn: number[] = [];
      // least-squares (estimated marginal) means: the mean of the cell means, so unequal cell sizes
      // don't let one level of the other factor dominate; n_eff gives the matching standard error
      const K = byCol ? R : C;
      for (let l = 0; l < L; l++) {
        const cm: number[] = [];
        let inv = 0;
        for (let k = 0; k < K; k++) {
          const r = byCol ? k : l;
          const c = byCol ? l : k;
          cm.push(cellMeans[r][c]);
          inv += 1 / cellNs[r][c];
        }
        mm.push(mean(cm));
        nn.push((K * K) / inv);
      }
      comparisons = multipleComparisons(mm, nn, mse, dfRes, byCol ? colLabels : rowLabels, method, {
        alpha: opts.alpha,
        keys: Array.from({ length: L }, (_, l) => (byCol ? `*:${l}` : `${l}:*`)),
      });
    } else {
      const mm: number[] = [];
      const nn: number[] = [];
      const lab: string[] = [];
      const keys: string[] = [];
      for (let r = 0; r < R; r++)
        for (let c = 0; c < C; c++) {
          mm.push(cellMeans[r][c]);
          nn.push(cellNs[r][c]);
          lab.push(`${rowLabels[r]}:${colLabels[c]}`);
          keys.push(`${r}:${c}`);
        }
      comparisons = multipleComparisons(mm, nn, mse, dfRes, lab, method, { alpha: opts.alpha, keys });
    }
  }

  return {
    table: additive ? [rowFactor, columnFactor, residual] : [interaction, rowFactor, columnFactor, residual],
    interaction,
    rowFactor,
    columnFactor,
    residual,
    cellMeans,
    cellNs,
    cellSds,
    mse,
    dfResidual: dfRes,
    comparisons,
    balanced,
    ...(additive ? { additive: true } : {}),
  };
}

interface TwoWaySS {
  ssRes: number;
  dfRes: number;
  additive: boolean;
  ssInt: number;
  dfInt: number;
  ssRow: number;
  dfRow: number;
  ssCol: number;
  dfCol: number;
}

/**
 * Type III sums of squares when every cell has at least one value.
 * Saturated model: the row test is the test of equal unweighted row means, which are independent
 * with variance σ²·Σc(1/n_rc)/C², so SS = Σ (m_r − m̄)² / v_r with m̄ their inverse-variance mean
 * (likewise for columns); the interaction SS is RSS(additive) − RSS(saturated).
 * The additive model y ~ R + C is fit on the cell means with weights n_rc by alternating updates.
 * Returns null when a cell is empty (then only the regression handles the confounding).
 */
function twoWayCompleteCells(
  m: number[][],
  n: number[][],
  ys: number[],
  ri: number[],
  ci: number[],
  forceAdditive: boolean,
): TwoWaySS | null {
  const R = m.length;
  const C = m[0].length;
  if (n.some((row) => row.some((x) => x < 1))) return null;

  const N = ys.length;
  let within = 0;
  for (let i = 0; i < N; i++) within += (ys[i] - m[ri[i]][ci[i]]) ** 2;
  const nRow = n.map((row) => sum(row));
  const nCol = Array.from({ length: C }, (_, c) => sum(n.map((row) => row[c])));
  // additive fit: fitted_rc = a_r + b_c (weighted least squares on the cell means)
  const a = new Array(R).fill(0);
  const b = new Array(C).fill(0);
  const additiveDev = () => {
    let s = 0;
    for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) s += n[r][c] * (m[r][c] - a[r] - b[c]) ** 2;
    return s;
  };
  let prev = Infinity;
  for (let it = 0; it < 100000; it++) {
    for (let r = 0; r < R; r++) {
      let s = 0;
      for (let c = 0; c < C; c++) s += n[r][c] * (m[r][c] - b[c]);
      a[r] = s / nRow[r];
    }
    for (let c = 0; c < C; c++) {
      let s = 0;
      for (let r = 0; r < R; r++) s += n[r][c] * (m[r][c] - a[r]);
      b[c] = s / nCol[c];
    }
    const d = additiveDev();
    if (Math.abs(prev - d) <= 1e-14 * Math.max(1, d, within)) {
      prev = d;
      break;
    }
    prev = d;
  }
  const rssAdd = within + prev;
  const replicated = N > R * C;
  const additive = forceAdditive || !replicated;
  if (additive) {
    // main effects in the additive model: compare with the model that drops the factor
    let ssColOnly = within;
    let ssRowOnly = within;
    const colMean = Array.from({ length: C }, (_, c) => sum(n.map((row, r) => row[c] * m[r][c])) / nCol[c]);
    const rowMean = m.map((row, r) => sum(row.map((x, c) => n[r][c] * x)) / nRow[r]);
    for (let r = 0; r < R; r++)
      for (let c = 0; c < C; c++) {
        ssColOnly += n[r][c] * (m[r][c] - colMean[c]) ** 2;
        ssRowOnly += n[r][c] * (m[r][c] - rowMean[r]) ** 2;
      }
    return { ssRes: rssAdd, dfRes: N - (R + C - 1), additive: true, ssInt: NaN, dfInt: 0, ssRow: ssColOnly - rssAdd, dfRow: R - 1, ssCol: ssRowOnly - rssAdd, dfCol: C - 1 };
  }
  const marginSS = (means: number[], vars: number[]) => {
    const w = vars.map((v) => 1 / v);
    const centre = sum(means.map((x, i) => w[i] * x)) / sum(w);
    return sum(means.map((x, i) => w[i] * (x - centre) ** 2));
  };
  const rowM = m.map((row) => sum(row) / C);
  const rowV = n.map((row) => sum(row.map((x) => 1 / x)) / (C * C));
  const colM = Array.from({ length: C }, (_, c) => sum(m.map((row) => row[c])) / R);
  const colV = Array.from({ length: C }, (_, c) => sum(n.map((row) => 1 / row[c])) / (R * R));
  return {
    ssRes: within,
    dfRes: N - R * C,
    additive: false,
    ssInt: rssAdd - within,
    dfInt: (R - 1) * (C - 1),
    ssRow: marginSS(rowM, rowV),
    dfRow: R - 1,
    ssCol: marginSS(colM, colV),
    dfCol: C - 1,
  };
}

/** Type III sums of squares by regression with sum-to-zero effect coding (handles empty cells through the model ranks). */
function twoWayByRegression(ys: number[], ri: number[], ci: number[], R: number, C: number, forceAdditive: boolean): TwoWaySS {
  const N = ys.length;
  const code = (level: number, nLevels: number): number[] => {
    const out = new Array(nLevels - 1).fill(0);
    if (level === nLevels - 1) out.fill(-1);
    else out[level] = 1;
    return out;
  };
  const rowCols = (i: number) => code(ri[i], R);
  const colCols = (i: number) => code(ci[i], C);
  const intCols = (i: number) => {
    const a = rowCols(i);
    const b = colCols(i);
    const out: number[] = [];
    for (const x of a) for (const y of b) out.push(x * y);
    return out;
  };
  const build = (terms: Array<"row" | "col" | "int">): Matrix =>
    ys.map((_, i) => {
      const row = [1];
      for (const t of terms) row.push(...(t === "row" ? rowCols(i) : t === "col" ? colCols(i) : intCols(i)));
      return row;
    });
  const saturated = leastSquares(build(["row", "col", "int"]), ys);
  const noInt = leastSquares(build(["row", "col"]), ys);
  // No replication (one value per cell): the full model has no residual df,
  // so fit the additive model y ~ Row + Column instead (as R aov(y ~ R + C)).
  const additive = forceAdditive || N - saturated.rank === 0;
  const full = additive ? noInt : saturated;
  const noRow = leastSquares(build(additive ? ["col"] : ["col", "int"]), ys);
  const noCol = leastSquares(build(additive ? ["row"] : ["row", "int"]), ys);
  // degrees of freedom from model ranks (correct even when some levels are confounded)
  return {
    ssRes: full.rss,
    dfRes: N - full.rank,
    additive,
    ssInt: additive ? NaN : noInt.rss - full.rss,
    dfInt: additive ? 0 : full.rank - noInt.rank,
    ssRow: noRow.rss - full.rss,
    dfRow: full.rank - noRow.rank,
    ssCol: noCol.rss - full.rss,
    dfCol: full.rank - noCol.rank,
  };
}

/** Repeated-measures one-way ANOVA (rows = subjects, columns = treatments). */
export function repeatedMeasuresAnova(columns: ReadonlyArray<ReadonlyArray<number | null>>) {
  const k = columns.length;
  const nRows = Math.min(...columns.map((c) => c.length));
  const rows: number[][] = [];
  for (let i = 0; i < nRows; i++) {
    const r = columns.map((c) => c[i]);
    if (r.every((v) => v != null && Number.isFinite(v))) rows.push(r as number[]);
  }
  const n = rows.length;
  // Work on values shifted by a data value (improves precision when the
  // values are large relative to their spread)
  const shift = n > 0 ? rows[0][0] : 0;
  const Y = rows.map((r) => r.map((v) => v - shift));
  const all = Y.flat();
  const grand = mean(all);
  const colMeansY = Array.from({ length: k }, (_, j) => mean(Y.map((r) => r[j])));
  const colMeans = colMeansY.map((m) => m + shift);
  const rowMeans = Y.map((r) => mean(r));
  const ssTreat = n * sum(colMeansY.map((m) => (m - grand) ** 2));
  const ssSubj = k * sum(rowMeans.map((m) => (m - grand) ** 2));
  const ssTot = sum(all.map((v) => (v - grand) ** 2));
  // Residuals computed directly (y − subject mean − treatment mean + grand
  // mean); SS_total − SS_treatment − SS_subjects cancels catastrophically
  // when subjects differ a lot relative to the residual variation.
  let ssRes = 0;
  for (let i = 0; i < n; i++) for (let j = 0; j < k; j++) ssRes += (Y[i][j] - rowMeans[i] - colMeansY[j] + grand) ** 2;
  const dfT = k - 1;
  const dfS = n - 1;
  const dfR = dfT * dfS;
  const f = ssTreat / dfT / (ssRes / dfR);
  return {
    table: [
      { source: "Treatment (between columns)", ss: ssTreat, df: dfT, ms: ssTreat / dfT, f, p: fSf(f, dfT, dfR) },
      { source: "Individual (between rows)", ss: ssSubj, df: dfS, ms: ssSubj / dfS, f: ssSubj / dfS / (ssRes / dfR), p: fSf(ssSubj / dfS / (ssRes / dfR), dfS, dfR) },
      { source: "Residual (random)", ss: ssRes, df: dfR, ms: ssRes / dfR },
      { source: "Total", ss: ssTot, df: n * k - 1, ms: NaN },
    ] as AnovaRow[],
    f,
    p: fSf(f, dfT, dfR),
    mse: ssRes / dfR,
    df: dfR,
    colMeans,
    n,
  };
}
