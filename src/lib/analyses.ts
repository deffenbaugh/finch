import type { AnalysisOptions, AnalysisSpec, AnalysisType, DataTable, TableKind } from "../types";
import * as S from "../stats";
import { MODELS, type FitResult, type ModelId } from "../stats/nonlinear";
import { formatP, stars } from "../stats/descriptive";
import { columnValues, contingencyMatrix, exKey, groupedCells, isSummaryMode, nestedSubjects, summarize, survivalSubjects, usable, usedRows, xyPoints } from "./tableData";
import { subcolumnCount } from "./factory";
import { letter } from "./factory";

export interface ResultTable {
  headers: string[];
  rows: string[][];
}

export interface ResultSection {
  title: string;
  rows?: Array<[string, string]>;
  table?: ResultTable;
  note?: string;
}

/** A multiplicity-adjusted comparison usable for significance brackets. */
export interface BracketSource {
  keyA: string;
  keyB: string;
  p: number;
  label: string;
}

export interface CurveData {
  ds: number;
  predict: (x: number) => number;
  band?: (x: number) => [number, number];
  xMin: number;
  xMax: number;
}

export interface ResultSheet {
  title: string;
  subtitle: string;
  sections: ResultSection[];
  error?: string;
  /** Advisory note (results are still valid). */
  warning?: string;
  brackets: BracketSource[];
  curves: CurveData[];
}

export interface AnalysisInfo {
  type: AnalysisType;
  label: string;
  category: string;
  kinds: TableKind[];
  description: string;
  defaults: (t: DataTable) => AnalysisOptions;
}

const all = (t: DataTable) => t.datasets.map((_, i) => i);

/** Guess outcome / predictor columns of a multiple-variables table from their titles. */
function mvDefaults(t: DataTable, kind: "multreg" | "logistic" | "cox"): AnalysisOptions {
  const titles = t.datasets.map((d) => d.title.toLowerCase());
  const find = (re: RegExp) => titles.findIndex((x) => re.test(x));
  const binary = (i: number) => {
    const v = columnValues(t, i).filter((x): x is number => x != null);
    return v.length > 0 && v.every((x) => x === 0 || x === 1);
  };
  if (kind === "cox") {
    let time = find(/time|days|months|years|weeks|survival|follow/);
    if (time < 0) time = 0;
    let ev = find(/event|status|death|died|dead|censor|outcome/);
    if (ev < 0 || ev === time) ev = t.datasets.findIndex((_, i) => i !== time && binary(i));
    if (ev < 0) ev = time === 0 ? 1 : 0;
    return { yVar: time, eventVar: ev, xVars: all(t).filter((i) => i !== time && i !== ev) };
  }
  let y = kind === "logistic" ? t.datasets.findIndex((_, i) => binary(i) && /resp|outcome|event|status|case|disease|y\b/.test(titles[i])) : find(/^y\b|outcome|response/);
  if (y < 0 && kind === "logistic") y = [...t.datasets.keys()].reverse().find((i) => binary(i)) ?? -1;
  if (y < 0) y = t.datasets.length - 1;
  return { yVar: y, xVars: all(t).filter((i) => i !== y) };
}

export const ANALYSES: AnalysisInfo[] = [
  { type: "multreg", label: "Multiple linear regression", category: "Multivariable models", kinds: ["multivar"], description: "Least-squares fit of one Y variable to several X variables: coefficients with SE, t, P and CI, R², ANOVA F test, VIF (multicollinearity) and AICc.", defaults: (t) => mvDefaults(t, "multreg") },
  { type: "logistic", label: "Logistic regression", category: "Multivariable models", kinds: ["multivar"], description: "Predict a binary (0/1) outcome from one or more X variables: odds ratios with CI, likelihood-ratio test, pseudo R², ROC AUC, Hosmer-Lemeshow and classification table.", defaults: (t) => mvDefaults(t, "logistic") },
  { type: "corrmatrix", label: "Correlation matrix", category: "Multivariable models", kinds: ["multivar", "column"], description: "Pearson or Spearman r (and P value) between every pair of variables.", defaults: (t) => ({ datasets: all(t), method: "pearson" }) },
  { type: "nested", label: "Nested (hierarchical) comparison", category: "Compare groups", kinds: ["nested"], description: "Mixed-effects model (REML) with subcolumns (subjects) as a random factor: compares groups without pseudoreplication; Tukey comparisons for 3+ groups.", defaults: (t) => ({ datasets: all(t), postHoc: "tukey" }) },
  { type: "descriptive", label: "Descriptive statistics", category: "Describe & explore", kinds: ["column", "grouped", "xy", "nested", "multivar"], description: "Mean, SD, SEM, median, quartiles, CI, geometric mean for each data set.", defaults: (t) => ({ datasets: all(t) }) },
  { type: "normality", label: "Normality tests", category: "Describe & explore", kinds: ["column", "multivar"], description: "D'Agostino-Pearson, Anderson-Darling, Shapiro-Wilk and Kolmogorov-Smirnov tests; optionally on log values (lognormality).", defaults: (t) => ({ datasets: all(t), lognormal: false }) },
  { type: "onesample", label: "One-sample t / Wilcoxon signed-rank test", category: "Compare groups", kinds: ["column", "multivar"], description: "Compare the mean (t test) and median (Wilcoxon signed rank) of each column with a hypothetical value.", defaults: (t) => ({ datasets: all(t), hypothetical: 0, tails: "two" }) },
  { type: "outliers", label: "Outlier detection (ROUT / Grubbs)", category: "Describe & explore", kinds: ["column", "multivar"], description: "ROUT (robust regression + FDR) or iterative Grubbs test; lists outliers and the cleaned data.", defaults: (t) => ({ datasets: all(t), outlierMethod: "rout", outlierQ: 1 }) },
  { type: "freqdist", label: "Frequency distribution / histogram", category: "Describe & explore", kinds: ["column", "multivar"], description: "Counts, percentages or cumulative distribution in bins of equal width (histogram).", defaults: (t) => ({ datasets: all(t), binWidth: null, cumulative: false, relative: "count" }) },
  { type: "ttest", label: "Two-group comparison (t test or nonparametric)", category: "Compare groups", kinds: ["column"], description: "Unpaired, Welch's or paired t test comparing two columns.", defaults: () => ({ a: 0, b: 1, paired: false, welch: false, tails: "two" }) },
  { type: "mannwhitney", label: "Mann-Whitney test", category: "Compare groups", kinds: ["column"], description: "Nonparametric comparison of two unpaired groups (exact P for small samples).", defaults: () => ({ a: 0, b: 1, tails: "two" }) },
  { type: "wilcoxon", label: "Wilcoxon matched-pairs signed-rank test", category: "Compare groups", kinds: ["column"], description: "Nonparametric comparison of two paired groups.", defaults: () => ({ a: 0, b: 1, tails: "two" }) },
  { type: "oneway", label: "One-way ANOVA / Kruskal-Wallis", category: "Compare groups", kinds: ["column"], description: "Ordinary one-way ANOVA with Brown-Forsythe & Welch tests and multiple comparisons.", defaults: (t) => ({ datasets: all(t), postHoc: "tukey", control: 0 }) },
  { type: "rmanova", label: "Repeated-measures ANOVA / mixed model", category: "Compare groups", kinds: ["column"], description: "Each row is a matched subject measured under every treatment. With missing values a mixed-effects model is fit instead.", defaults: (t) => ({ datasets: all(t), postHoc: "tukey", control: 0 }) },
  { type: "kruskal", label: "Kruskal-Wallis test", category: "Compare groups", kinds: ["column"], description: "Nonparametric one-way ANOVA with Dunn's multiple comparisons.", defaults: (t) => ({ datasets: all(t) }) },
  { type: "friedman", label: "Friedman test", category: "Compare groups", kinds: ["column"], description: "Nonparametric repeated-measures comparison.", defaults: (t) => ({ datasets: all(t) }) },
  { type: "twoway", label: "Two-way ANOVA / mixed model", category: "Compare groups", kinds: ["grouped"], description: "Row factor, column factor and interaction with Šídák or Tukey comparisons. Choose repeated measures when each subcolumn is one subject followed across rows (fit as a mixed-effects model, so missing values are allowed).", defaults: () => ({ postHoc: "sidak", compare: "withinRows", repeated: false }) },
  { type: "multiplet", label: "Row-by-row t tests (with FDR)", category: "Compare groups", kinds: ["grouped"], description: "Compare two data sets at every row with t (or Mann-Whitney) tests, corrected for multiple comparisons with FDR or Holm-Šídák. Pair with a volcano plot.", defaults: () => ({ a: 0, b: 1, mtTest: "ttest", fdr: "bky", fdrQ: 1 }) },
  { type: "auc", label: "Area under the curve", category: "Relationships & curves", kinds: ["xy"], description: "Total, positive and negative area by the trapezoid rule relative to a baseline, with peaks and SE.", defaults: (t) => ({ datasets: all(t), baseline: 0 }) },
  { type: "nonlin", label: "Curve fitting (nonlinear regression)", category: "Relationships & curves", kinds: ["xy"], description: "Fit dose-response, binding, enzyme kinetics, exponential and other models. Optionally share parameters between data sets (global fit), test whether a parameter differs between data sets, or compare two models.", defaults: (t) => ({ datasets: all(t), model: "log_agonist_4pl", interpolate: false, unknowns: "", compareModel: "", compareParam: "", shared: [] }) },
  { type: "linreg", label: "Linear regression", category: "Relationships & curves", kinds: ["xy"], description: "Slope, intercept, R², 95% CI and test for non-zero slope.", defaults: (t) => ({ datasets: all(t) }) },
  { type: "correlation", label: "Correlation", category: "Relationships & curves", kinds: ["xy", "column", "multivar"], description: "Pearson or Spearman correlation coefficient with two-tailed P value.", defaults: (t) => ({ datasets: all(t), method: "pearson", a: 0, b: 1 }) },
  { type: "contingency", label: "Chi-square / Fisher's exact test", category: "Counts & diagnostics", kinds: ["contingency"], description: "Fisher's exact test (2×2) or chi-square test of independence.", defaults: () => ({ test: "fisher" }) },
  { type: "roc", label: "ROC curve", category: "Counts & diagnostics", kinds: ["column"], description: "Receiver-operator characteristic: area under the curve with SE and CI, sensitivity and specificity at every cutoff.", defaults: () => ({ a: 0, b: 1 }) },
  { type: "cox", label: "Cox regression (proportional hazards)", category: "Survival", kinds: ["survival", "multivar"], description: "Hazard ratios (Efron ties) with likelihood-ratio, Wald and score tests. On a survival table: each group vs. a reference group. On a multiple-variables table: time + event columns and any covariates.", defaults: (t) => (t.kind === "multivar" ? mvDefaults(t, "cox") : { control: 0 }) },
  { type: "survival", label: "Kaplan-Meier survival", category: "Survival", kinds: ["survival"], description: "Kaplan-Meier estimates, log-rank (Mantel-Cox) test and hazard ratio.", defaults: () => ({}) },
];

export function analysisInfo(type: AnalysisType): AnalysisInfo {
  return ANALYSES.find((a) => a.type === type)!;
}

// ---------------------------------------------------------------- formatting

export function fmt(v: number | undefined, digits = 4): string {
  if (v === undefined || v === null || Number.isNaN(v)) return "—";
  if (!Number.isFinite(v)) return v > 0 ? "∞" : "-∞";
  const a = Math.abs(v);
  if (a !== 0 && (a < 1e-4 || a >= 1e7)) return v.toExponential(3);
  const s = v.toPrecision(Math.max(digits, 1) + (a >= 1 ? Math.floor(Math.log10(a)) : 0));
  return String(Number(s));
}

const fmtCI = (lo: number, hi: number) => `${fmt(lo)} to ${fmt(hi)}`;
const pRow = (p: number): Array<[string, string]> => [
  ["P value", formatP(p)],
  ["P value summary", stars(p)],
  ["Significant (alpha = 0.05)?", !Number.isFinite(p) ? "— (can't be computed: check for empty columns or identical values)" : p < 0.05 ? "Yes" : "No"],
];
const tailText = (t?: string) => (t === "two" || !t ? "Two-tailed" : "One-tailed");

function dsTitle(t: DataTable, i: number) {
  return t.datasets[i]?.title || letter(i);
}

/** Complete-case rows of a multiple-variables table: y, X (one column per x variable) and an optional extra column. */
function mvRows(t: DataTable, yv: number, xs: number[], extraVar?: number) {
  const y: number[] = [];
  const X: number[][] = [];
  const extra: number[] = [];
  let dropped = 0;
  for (let r = 0; r < t.nRows; r++) {
    const yy = usable(t, yv, 0, r);
    const xx = xs.map((i) => usable(t, i, 0, r));
    const ee = extraVar === undefined ? 0 : usable(t, extraVar, 0, r);
    const any = yy != null || xx.some((v) => v != null) || (extraVar !== undefined && ee != null);
    if (yy == null || ee == null || xx.some((v) => v == null)) {
      if (any) dropped++;
      continue;
    }
    y.push(yy);
    X.push(xx as number[]);
    extra.push(ee);
  }
  return { y, X, extra, dropped };
}

function empty(title: string, subtitle: string, error?: string): ResultSheet {
  return { title, subtitle, sections: [], error, brackets: [], curves: [] };
}

/** Run an analysis against its data table. Pure and deterministic. */
export function runAnalysis(spec: AnalysisSpec, t: DataTable | undefined): ResultSheet {
  if (!t) return empty(spec.name, "", "The linked data table no longer exists.");
  try {
    const r = runInner(spec, t);
    // data sets with no values are left out (one empty column would otherwise spoil the analysis)
    const dropped = (spec.options.datasets ?? all(t)).filter((i) => i < t.datasets.length && !dsHasValues(t, i));
    if (dropped.length && !["multivar", "contingency", "survival"].includes(t.kind) && !r.error)
      r.sections.push({ title: "Note", note: `Left out because ${dropped.length === 1 ? "it has" : "they have"} no values: ${dropped.map((i) => dsTitle(t, i)).join(", ")}.` });
    return r;
  } catch (e) {
    return empty(spec.name, t.name, `Unable to compute: ${(e as Error).message}`);
  }
}

function dsHasValues(t: DataTable, i: number): boolean {
  return t.datasets[i].values.some((col, sub) => col.some((v, r) => v != null && !t.excluded.includes(exKey(i, sub, r))));
}

function runInner(spec: AnalysisSpec, t: DataTable): ResultSheet {
  const o = spec.options;
  const res = empty(analysisInfo(spec.type).label, `Data table: ${t.name}`);
  const dsList = (o.datasets ?? all(t)).filter((i) => i < t.datasets.length && dsHasValues(t, i));
  const summaryMode = isSummaryMode(t);

  switch (spec.type) {
    case "descriptive": {
      const headers = ["", ...dsList.map((i) => dsTitle(t, i))];
      if (summaryMode) {
        // only what the entered mean, SD/SEM and N can tell
        const sums = dsList.map((i) => summarize(t, i, 0));
        const line = (label: string, f: (d: NonNullable<(typeof sums)[number]>) => number) => [label, ...sums.map((d) => (d ? fmt(f(d)) : "—"))];
        res.sections.push({
          title: "Descriptive statistics (from the entered mean, SD/SEM and N)",
          table: { headers, rows: [line("N", (d) => d.n), line("Mean", (d) => d.mean), line("Std. Deviation", (d) => d.sd), line("Std. Error of Mean", (d) => d.sem), line("Lower 95% CI of mean", (d) => d.mean - d.ci), line("Upper 95% CI of mean", (d) => d.mean + d.ci)] },
        });
        return res;
      }
      const ds = dsList.map((i) => {
        if (t.kind === "column" || t.kind === "nested" || t.kind === "multivar") return S.describe(columnValues(t, i));
        const vals: number[] = [];
        if (t.kind === "xy") xyPoints(t, i).forEach((p) => vals.push(p.y));
        else groupedCells(t, [i]).forEach((row) => vals.push(...row[0]));
        return S.describe(vals);
      });
      const line = (label: string, f: (d: S.Descriptive) => number) => [label, ...ds.map((d) => fmt(f(d)))];
      res.sections.push({
        title: "Descriptive statistics",
        table: {
          headers,
          rows: [
            line("Number of values", (d) => d.n),
            line("Minimum", (d) => d.min),
            line("25% Percentile", (d) => d.q1),
            line("Median", (d) => d.median),
            line("75% Percentile", (d) => d.q3),
            line("Maximum", (d) => d.max),
            line("Range", (d) => d.range),
            line("IQR", (d) => d.iqr),
            line("Mean", (d) => d.mean),
            line("Std. Deviation", (d) => d.sd),
            line("Std. Error of Mean", (d) => d.sem),
            line("Lower 95% CI of mean", (d) => d.ciLower),
            line("Upper 95% CI of mean", (d) => d.ciUpper),
            line("Coefficient of variation (%)", (d) => d.cv),
            line("Geometric mean", (d) => d.geoMean),
            line("Geometric SD factor", (d) => d.geoSdFactor),
            line("Skewness", (d) => d.skewness),
            line("Kurtosis", (d) => d.kurtosis),
            line("Sum", (d) => d.sum),
          ],
        },
      });
      return res;
    }

    case "ttest": {
      const a = o.a ?? 0;
      const b = o.b ?? 1;
      if (b >= t.datasets.length) return empty(res.title, res.subtitle, "Two data sets are required.");
      let r: S.TTestResult & Partial<{ meanDiff: number; sdDiff: number; pairingR: number; pairingP: number }>;
      if (summaryMode) {
        const sa = summarize(t, a, 0);
        const sb = summarize(t, b, 0);
        if (!sa || !sb) return empty(res.title, res.subtitle, "Enter Mean, SD and N in the first row.");
        if (o.paired) return empty(res.title, res.subtitle, "A paired t test requires raw replicate values.");
        r = S.unpairedTTestSummary(sa.mean, sa.sd, sa.n, sb.mean, sb.sd, sb.n, { welch: o.welch, tails: o.tails });
      } else if (o.paired) r = S.pairedTTest(columnValues(t, a), columnValues(t, b), { tails: o.tails });
      else r = S.unpairedTTest(columnValues(t, a), columnValues(t, b), { welch: o.welch, tails: o.tails });
      res.title = o.paired ? "Paired t test" : o.welch ? "Unpaired t test with Welch's correction" : "Unpaired t test";
      res.sections.push({ title: "Table Analyzed", rows: [["Column A", dsTitle(t, a)], ["vs.", "vs."], ["Column B", dsTitle(t, b)]] });
      res.sections.push({
        title: o.paired ? "Paired t test" : "Unpaired t test",
        rows: [
          ...pRow(r.p),
          ["One- or two-tailed P value?", tailText(o.tails)],
          ["t, df", `t=${fmt(r.t)}, df=${fmt(r.df)}`],
          ...(o.paired ? [["Number of pairs", String(r.nA)] as [string, string]] : []),
        ],
      });
      if (o.paired) {
        res.sections.push({
          title: "How big is the difference?",
          rows: [
            ["Mean of differences (B - A)", fmt(r.meanDiff)],
            ["SD of differences", fmt(r.sdDiff)],
            ["SEM of differences", fmt(r.seDifference)],
            ["95% confidence interval", fmtCI(r.ciLower, r.ciUpper)],
            ["R squared (partial eta squared)", fmt(r.r2)],
            ["Effect size dz (mean / SD of differences)", fmt((r.meanDiff ?? NaN) / (r.sdDiff ?? NaN))],
          ],
        });
        res.sections.push({
          title: "How effective was the pairing?",
          rows: [
            ["Correlation coefficient (r)", fmt(r.pairingR)],
            ["P value (one tailed)", formatP(r.pairingP!)],
            ["Was the pairing significantly effective?", (r.pairingP ?? 1) < 0.05 ? "Yes" : "No"],
          ],
        });
      } else {
        res.sections.push({
          title: "How big is the difference?",
          rows: [
            [`Mean of ${dsTitle(t, a)}`, fmt(r.meanA)],
            [`Mean of ${dsTitle(t, b)}`, fmt(r.meanB)],
            ["Difference between means (B - A) ± SEM", `${fmt(r.difference)} ± ${fmt(r.seDifference)}`],
            ["95% confidence interval", fmtCI(r.ciLower, r.ciUpper)],
            ["R squared (eta squared)", fmt(r.r2)],
          ],
        });
        {
          const e = summaryMode
            ? (() => {
                const sa = summarize(t, a, 0)!;
                const sb = summarize(t, b, 0)!;
                return S.effectFromSummary(sa.mean, sa.sd, sa.n, sb.mean, sb.sd, sb.n);
              })()
            : S.cohensD(S.clean(columnValues(t, a)), S.clean(columnValues(t, b)));
          res.sections.push({
            title: "Effect size",
            rows: [
              ["Cohen's d (B - A) / pooled SD", `${fmt(e.d)}  (95% CI ${fmtCI(e.dCI[0], e.dCI[1])})`],
              ["Hedges' g (bias corrected)", `${fmt(e.g)}  (95% CI ${fmtCI(e.gCI[0], e.gCI[1])})`],
              [`Glass's delta (SD of ${dsTitle(t, a)})`, fmt(e.glass)],
              ["Magnitude (|d|)", magnitude(Math.abs(e.d))],
            ],
          });
        }
        if (r.fTest)
          res.sections.push({
            title: "F test to compare variances",
            rows: [
              ["F, DFn, Dfd", `${fmt(r.fTest.f)}, ${r.fTest.dfn}, ${r.fTest.dfd}`],
              ["P value", formatP(r.fTest.p)],
              ["Significantly different (P < 0.05)?", r.fTest.p < 0.05 ? "Yes" : "No"],
            ],
          });
      }
      res.brackets.push({ keyA: String(a), keyB: String(b), p: r.p, label: `${dsTitle(t, a)} vs. ${dsTitle(t, b)}` });
      return res;
    }

    case "mannwhitney": {
      const a = o.a ?? 0;
      const b = o.b ?? 1;
      if (summaryMode) return empty(res.title, res.subtitle, "Nonparametric tests require raw replicate values.");
      const r = S.mannWhitney(columnValues(t, a), columnValues(t, b), { tails: o.tails });
      res.sections.push({ title: "Table Analyzed", rows: [["Column A", dsTitle(t, a)], ["Column B", dsTitle(t, b)]] });
      res.sections.push({
        title: "Mann Whitney test",
        rows: [...pRow(r.p), ["Exact or approximate P value?", r.exact ? "Exact" : "Approximate"], ["One- or two-tailed P value?", tailText(o.tails)], ["Sum of ranks in column A,B", `${fmt(r.rankSumA)} , ${fmt(r.rankSumB)}`], ["Mann-Whitney U", fmt(r.U)]],
      });
      res.sections.push({
        title: "Difference between medians",
        rows: [
          [`Median of ${dsTitle(t, a)}, n=${r.nA}`, fmt(r.medianA)],
          [`Median of ${dsTitle(t, b)}, n=${r.nB}`, fmt(r.medianB)],
          ["Difference: Actual", fmt(r.medianB - r.medianA)],
          ["Difference: Hodges-Lehmann", fmt(r.hodgesLehmann)],
          ["Rank-biserial correlation (effect size)", fmt(2 * (r.rankSumB / r.nB - r.rankSumA / r.nA) / (r.nA + r.nB))],
        ],
      });
      res.brackets.push({ keyA: String(a), keyB: String(b), p: r.p, label: `${dsTitle(t, a)} vs. ${dsTitle(t, b)}` });
      return res;
    }

    case "wilcoxon": {
      const a = o.a ?? 0;
      const b = o.b ?? 1;
      if (summaryMode) return empty(res.title, res.subtitle, "Nonparametric tests require raw replicate values.");
      const r = S.wilcoxonMatchedPairs(columnValues(t, a), columnValues(t, b), { tails: o.tails });
      res.sections.push({ title: "Table Analyzed", rows: [["Column A", dsTitle(t, a)], ["Column B", dsTitle(t, b)]] });
      res.sections.push({
        title: "Wilcoxon matched-pairs signed rank test",
        rows: [
          ...pRow(r.p),
          ["Exact or estimate?", r.exact ? "Exact" : "Estimate"],
          ["One- or two-tailed P value?", tailText(o.tails)],
          ["Sum of positive, negative ranks", `${fmt(r.sumPositive)} , ${fmt(r.sumNegative)}`],
          ["Sum of signed ranks (W)", fmt(r.W)],
          ["Number of pairs", String(r.nPairs + r.nZero)],
          ["Number of pairs with zero difference (excluded)", String(r.nZero)],
          ["Median of differences", fmt(r.medianDiff)],
        ],
      });
      res.brackets.push({ keyA: String(a), keyB: String(b), p: r.p, label: `${dsTitle(t, a)} vs. ${dsTitle(t, b)}` });
      return res;
    }

    case "oneway":
    case "rmanova": {
      if (dsList.length < 2) return empty(res.title, res.subtitle, "Select at least two data sets.");
      const labels = dsList.map((i) => dsTitle(t, i));
      const controlLocal = Math.max(0, dsList.indexOf(o.control ?? dsList[0]));
      const postHoc = o.postHoc ?? "tukey";
      let comparisons: S.Comparison[] = [];
      let usedMixed = false;
      if (spec.type === "oneway") {
        const r = summaryMode
          ? S.oneWayAnovaSummary(
              dsList.map((i) => {
                const s = summarize(t, i, 0);
                return { mean: s?.mean ?? NaN, sd: s?.sd ?? NaN, n: s?.n ?? 0 };
              }),
              { postHoc: basicPostHoc(postHoc), control: controlLocal, labels },
            )
          : S.oneWayAnova(dsList.map((i) => columnValues(t, i)), { postHoc: basicPostHoc(postHoc), control: controlLocal, labels });
        res.title = "Ordinary one-way ANOVA";
        res.sections.push({
          title: "ANOVA summary",
          rows: [["F", fmt(r.f)], ...pRow(r.p), ["R squared", fmt(r.r2)]],
        });
        if (r.brownForsytheVariance || r.bartlett)
          res.sections.push({
            title: "Tests for equal variances",
            rows: [
              ...(r.brownForsytheVariance
                ? ([
                    ["Brown-Forsythe test", `F (${r.brownForsytheVariance.dfn}, ${r.brownForsytheVariance.dfd}) = ${fmt(r.brownForsytheVariance.f)}`],
                    ["P value", formatP(r.brownForsytheVariance.p)],
                  ] as Array<[string, string]>)
                : []),
              ...(r.bartlett
                ? ([
                    ["Bartlett's test: Bartlett's statistic (corrected)", fmt(r.bartlett.chi2)],
                    ["P value", formatP(r.bartlett.p)],
                  ] as Array<[string, string]>)
                : []),
            ],
          });
        if (r.brownForsythe && r.welch)
          res.sections.push({
            title: "Brown-Forsythe and Welch ANOVA tests (unequal SDs)",
            rows: [
              ["Brown-Forsythe ANOVA: F* (DFn, DFd)", `${fmt(r.brownForsythe.f)} (${fmt(r.brownForsythe.dfn)}, ${fmt(r.brownForsythe.dfd)})`],
              ["P value", formatP(r.brownForsythe.p)],
              ["Welch's ANOVA: W (DFn, DFd)", `${fmt(r.welch.f)} (${fmt(r.welch.dfn)}, ${fmt(r.welch.dfd)})`],
              ["P value", formatP(r.welch.p)],
            ],
          });
        res.sections.push(anovaTable(r.table));
        {
          const ssb = r.table[0]?.ss ?? NaN;
          const sst = r.table[r.table.length - 1]?.ss ?? NaN;
          const omega = (ssb - r.dfBetween * r.mse) / (sst + r.mse);
          res.sections.push({
            title: "Effect size",
            rows: [
              ["Eta squared (η²)", fmt(r.r2)],
              ["Omega squared (ω²)", fmt(Math.max(0, omega))],
              ["Cohen's f", fmt(Math.sqrt(r.r2 / (1 - r.r2)))],
            ],
          });
        }
        comparisons = r.comparisons;
        if (postHoc === "holm") comparisons = S.holmSidakComparisons(r.means, r.ns, r.mse, r.dfWithin, labels);
        if (postHoc === "gameshowell") {
          if (summaryMode) res.sections.push({ title: "Games-Howell", note: "Games-Howell comparisons require raw replicate values." });
          else comparisons = S.gamesHowell(dsList.map((i) => S.clean(columnValues(t, i))), labels);
        }
      } else {
        if (summaryMode) return empty(res.title, res.subtitle, "Repeated measures ANOVA requires raw values.");
        const cols = dsList.map((i) => columnValues(t, i));
        const mixed = rmMixedIfMissing(cols, labels, postHoc, controlLocal, res);
        usedMixed = !!mixed;
        if (mixed) comparisons = mixed;
        else {
        const r = S.repeatedMeasuresAnova(cols);
        res.title = "Repeated measures one-way ANOVA";
        res.sections.push({ title: "Repeated measures ANOVA summary", rows: [["F", fmt(r.f)], ...pRow(r.p), ["Number of complete subjects", String(r.n)]] });
        res.sections.push(anovaTable(r.table));
        comparisons =
          postHoc === "holm"
            ? S.holmSidakComparisons(r.colMeans, r.colMeans.map(() => r.n), r.mse, r.df, labels)
            : S.multipleComparisons(r.colMeans, r.colMeans.map(() => r.n), r.mse, r.df, labels, basicPostHoc(postHoc === "gameshowell" ? "tukey" : postHoc), { control: controlLocal });
        }
      }
      if (comparisons.length) {
        const tbl = comparisonTable(comparisons, postHoc);
        if (usedMixed && postHoc === "dunnett") {
          tbl.title = "Comparisons with the control (Šídák-adjusted)";
          tbl.note = [tbl.note, "With missing values the mixed-effects model compares each group with the control using Šídák's correction, a close, slightly conservative stand-in for Dunnett's test."].filter(Boolean).join(" ");
        }
        res.sections.push(tbl);
        comparisons.forEach((c) =>
          res.brackets.push({ keyA: String(dsList[c.a]), keyB: String(dsList[c.b]), p: c.pAdjusted, label: `${c.labelA} vs. ${c.labelB}` }),
        );
      }
      return res;
    }

    case "kruskal":
    case "friedman": {
      if (summaryMode) return empty(res.title, res.subtitle, "Nonparametric tests require raw replicate values.");
      const cols = dsList.map((i) => columnValues(t, i));
      if (spec.type === "friedman") {
        const r = S.friedman(cols);
        res.sections.push({ title: "Friedman test", rows: [...pRow(r.p), ["Friedman statistic", fmt(r.Q)], ["Number of treatments (columns)", String(dsList.length)], ["Number of subjects (rows)", String(r.n)]] });
        res.sections.push({ title: "Rank sums", table: { headers: ["Data set", "Sum of ranks"], rows: dsList.map((i, k) => [dsTitle(t, i), fmt(r.rankSums[k])]) } });
        return res;
      }
      const r = S.kruskalWallis(cols);
      res.sections.push({ title: "Kruskal-Wallis test", rows: [...pRow(r.p), ["Exact or approximate P value?", "Approximate"], ["Kruskal-Wallis statistic", fmt(r.H)], ["Number of groups", String(dsList.length)]] });
      res.sections.push({ title: "Data summary", table: { headers: ["Data set", "N", "Median", "Mean rank"], rows: dsList.map((i, k) => [dsTitle(t, i), String(r.ns[k]), fmt(r.medians[k]), fmt(r.meanRanks[k])]) } });
      res.sections.push({
        title: "Dunn's multiple comparisons test",
        table: {
          headers: ["Comparison", "Mean rank diff.", "Z", "Significant?", "Summary", "Adjusted P Value"],
          rows: r.dunn.map((d) => [`${dsTitle(t, dsList[d.a])} vs. ${dsTitle(t, dsList[d.b])}`, fmt(d.meanRankDiff), fmt(Math.abs(d.z)), d.pAdjusted < 0.05 ? "Yes" : "No", stars(d.pAdjusted), formatP(d.pAdjusted)]),
        },
      });
      r.dunn.forEach((d) => res.brackets.push({ keyA: String(dsList[d.a]), keyB: String(dsList[d.b]), p: d.pAdjusted, label: `${dsTitle(t, dsList[d.a])} vs. ${dsTitle(t, dsList[d.b])}` }));
      return res;
    }

    case "twoway": {
      if (summaryMode) return empty(res.title, res.subtitle, "Two-way ANOVA here requires raw replicate values.");
      if (o.repeated) return twoWayRepeated(t, dsList, o, res);
      // rows with no values at all (e.g. a titled but empty "Row 3") are not part of the design
      const allCells = groupedCells(t, dsList);
      const keptRows = allCells.map((row, r) => (row.some((c) => c.length > 0) ? r : -1)).filter((r) => r >= 0);
      const cells = keptRows.map((r) => allCells[r]);
      const nRows = keptRows.length;
      const rowLabels = keptRows.map((r) => t.rowTitles[r] || `Row ${r + 1}`);
      const colLabels = dsList.map((i) => dsTitle(t, i));
      if (nRows < 2 || colLabels.length < 2) return empty(res.title, res.subtitle, "Two-way ANOVA needs at least two rows and two data sets with values.");
      const emptyCell = cells.flatMap((row, r) => row.map((c, k) => (c.length ? null : `${rowLabels[r]} × ${colLabels[k]}`))).find((x) => x);
      if (emptyCell) return empty(res.title, res.subtitle, `Every row × data set cell needs at least one value; ${emptyCell} is empty. Fill it in, or exclude that row or data set.`);
      const r = S.twoWayAnova(cells, { rowLabels, colLabels, postHoc: basicPostHoc(o.postHoc ?? "sidak"), compare: o.compare ?? "withinRows" });
      res.title = "Two-way ANOVA";
      res.sections.push({
        title: "Source of Variation",
        table: {
          headers: ["Source of Variation", "% of total variation", "P value", "P value summary", "Significant?"],
          rows: [r.interaction, r.rowFactor, r.columnFactor].map((row) => [row.source, fmt(row.percentVariation), formatP(row.p!), stars(row.p!), row.p! < 0.05 ? "Yes" : "No"]),
        },
      });
      res.sections.push(anovaTable(r.table));
      res.sections.push({
        title: "Data summary",
        rows: [
          ["Number of columns (Column Factor)", String(colLabels.length)],
          ["Number of rows (Row Factor)", String(nRows)],
          ["Number of values", String(r.cellNs.flat().reduce((a, b) => a + b, 0))],
          ["Design", r.balanced ? "Balanced" : "Unbalanced (Type III sums of squares)"],
        ],
      });
      if (r.comparisons.length) {
        res.sections.push(comparisonTable(r.comparisons, o.postHoc ?? "sidak"));
        r.comparisons.forEach((c) => {
          if (!c.keyA || !c.keyB || c.keyA.includes("*") || c.keyB.includes("*")) return;
          const [ra, ca] = c.keyA.split(":").map(Number);
          const [rb, cb] = c.keyB.split(":").map(Number);
          res.brackets.push({ keyA: `${keptRows[ra]}:${dsList[ca]}`, keyB: `${keptRows[rb]}:${dsList[cb]}`, p: c.pAdjusted, label: `${c.family ? c.family + ": " : ""}${c.labelA} vs. ${c.labelB}` });
        });
      }
      return res;
    }

    case "correlation": {
      if (summaryMode) return empty(res.title, res.subtitle, "Correlation requires raw values.");
      const method = o.method ?? "pearson";
      const fn = method === "pearson" ? S.pearson : S.spearman;
      res.title = method === "pearson" ? "Pearson correlation" : "Spearman correlation";
      const results: Array<[string, S.CorrelationResult]> = [];
      if (t.kind === "xy") {
        for (const i of dsList) {
          const pts = xyPoints(t, i);
          results.push([`X vs. ${dsTitle(t, i)}`, fn(pts.map((p) => p.x), pts.map((p) => p.y))]);
        }
      } else {
        const a = o.a ?? 0;
        const b = o.b ?? 1;
        results.push([`${dsTitle(t, a)} vs. ${dsTitle(t, b)}`, fn(columnValues(t, a), columnValues(t, b))]);
      }
      const rl = method === "pearson" ? "Pearson r" : "Spearman r";
      res.sections.push({
        title: "Correlation",
        table: {
          headers: ["", ...results.map((r) => r[0])],
          rows: [
            [rl, ...results.map((r) => fmt(r[1].r))],
            ["95% confidence interval", ...results.map((r) => fmtCI(r[1].ciLower, r[1].ciUpper))],
            ["R squared", ...results.map((r) => fmt(r[1].r2))],
            ["P (two-tailed)", ...results.map((r) => formatP(r[1].p))],
            ["P value summary", ...results.map((r) => stars(r[1].p))],
            ["Significant? (alpha = 0.05)", ...results.map((r) => (r[1].p < 0.05 ? "Yes" : "No"))],
            ["Number of XY Pairs", ...results.map((r) => String(r[1].n))],
          ],
        },
      });
      return res;
    }

    case "linreg": {
      const fits = dsList.map((i) => {
        const pts = xyPoints(t, i);
        return { i, pts, r: S.linearRegression(pts.map((p) => p.x), pts.map((p) => p.y)) };
      });
      const col = (f: (r: S.LinearRegressionResult) => string) => fits.map((x) => f(x.r));
      res.sections.push({
        title: "Best-fit values and statistics",
        table: {
          headers: ["", ...fits.map((f) => dsTitle(t, f.i))],
          rows: [
            ["Slope", ...col((r) => `${fmt(r.slope)} ± ${fmt(r.seSlope)}`)],
            ["Y-intercept", ...col((r) => `${fmt(r.intercept)} ± ${fmt(r.seIntercept)}`)],
            ["X-intercept", ...col((r) => fmt(r.xIntercept))],
            ["1/slope", ...col((r) => fmt(1 / r.slope))],
            ["Slope 95% CI", ...col((r) => fmtCI(r.slopeCI[0], r.slopeCI[1]))],
            ["Y-intercept 95% CI", ...col((r) => fmtCI(r.interceptCI[0], r.interceptCI[1]))],
            ["R squared", ...col((r) => fmt(r.r2))],
            ["Sy.x", ...col((r) => fmt(r.syx))],
            ["F", ...col((r) => fmt(r.f))],
            ["DFn, DFd", ...col((r) => `${r.dfn}, ${r.dfd}`)],
            ["P value (slope ≠ 0)", ...col((r) => formatP(r.p))],
            ["Deviation from zero?", ...col((r) => (r.p < 0.05 ? "Significant" : "Not significant"))],
            ["Equation", ...col((r) => `Y = ${fmt(r.slope)}*X ${r.intercept >= 0 ? "+" : "-"} ${fmt(Math.abs(r.intercept))}`)],
            ["Number of X values", ...col((r) => String(r.n))],
          ],
        },
      });
      fits.forEach((f) => {
        const xs = f.pts.map((p) => p.x);
        if (xs.length > 1) res.curves.push({ ds: f.i, predict: f.r.predict, band: f.r.confidenceBand, xMin: Math.min(...xs), xMax: Math.max(...xs) });
      });
      return res;
    }

    case "nonlin": {
      const modelId: ModelId = o.model ?? "log_agonist_4pl";
      const model = MODELS[modelId];
      res.title = "Nonlinear regression";
      res.subtitle = `${model.name} — ${res.subtitle}`;
      const fits: Array<{ i: number; fit: FitResult | null; xs: number[]; ys: number[]; err?: string }> = dsList.map((i) => {
        const pts = summaryMode
          ? Array.from({ length: usedRows(t) }, (_, r) => ({ x: t.x[r], y: summarize(t, i, r)?.mean ?? null })).filter((p) => p.x != null && p.y != null) as Array<{ x: number; y: number }>
          : xyPoints(t, i);
        if (pts.length <= model.params.length) return { i, fit: null, xs: [], ys: [], err: "Too few data points" };
        const fit = S.fitCurve(modelId, pts.map((p) => p.x), pts.map((p) => p.y));
        return { i, fit, xs: pts.map((p) => p.x), ys: pts.map((p) => p.y) };
      });
      const ok = fits.filter((f) => f.fit);
      const H = ["", ...fits.map((f) => dsTitle(t, f.i))];
      const v = (f: (fit: FitResult) => string) => fits.map((x) => (x.fit ? f(x.fit) : x.err ?? "—"));
      const rows: string[][] = [["Best-fit values", ...fits.map(() => "")]];
      model.params.forEach((p, k) => rows.push([p, ...v((fit) => fmt(fit.params[k].value))]));
      (ok[0]?.fit?.derived ?? []).forEach((d, k) => rows.push([d.name, ...v((fit) => fmt(fit.derived[k]?.value))]));
      rows.push(["Std. Error", ...fits.map(() => "")]);
      model.params.forEach((p, k) => rows.push([p, ...v((fit) => fmt(fit.params[k].se))]));
      rows.push(["95% CI (profile-free asymptotic)", ...fits.map(() => "")]);
      model.params.forEach((p, k) => rows.push([p, ...v((fit) => fmtCI(fit.params[k].ci[0], fit.params[k].ci[1]))]));
      (ok[0]?.fit?.derived ?? []).forEach((d, k) => {
        if (d.ci) rows.push([d.name, ...v((fit) => (fit.derived[k]?.ci ? fmtCI(fit.derived[k].ci![0], fit.derived[k].ci![1]) : "—"))]);
      });
      rows.push(["Goodness of Fit", ...fits.map(() => "")]);
      rows.push(["Degrees of Freedom", ...v((fit) => String(fit.df))]);
      rows.push(["R squared", ...v((fit) => fmt(fit.r2))]);
      rows.push(["Sum of Squares", ...v((fit) => fmt(fit.ssRes))]);
      rows.push(["Sy.x", ...v((fit) => fmt(fit.syx))]);
      rows.push(["Convergence", ...v((fit) => (fit.converged ? `Converged (${fit.iterations} iterations)` : fit.message ?? "Not converged"))]);
      rows.push(["Number of points analyzed", ...v((fit) => String(fit.n))]);
      res.sections.push({ title: "Curve fit results", table: { headers: H, rows }, note: model.equation });
      if (o.interpolate && o.unknowns) {
        const ys = o.unknowns
          .split(/[\s,;]+/)
          .map(Number)
          .filter((x) => Number.isFinite(x) && String(x) !== "");
        res.sections.push({
          title: "Interpolated X values (unknowns)",
          table: {
            headers: ["Y", ...fits.map((f) => `${dsTitle(t, f.i)}: X`), ...(modelId.startsWith("log_") ? fits.map((f) => `${dsTitle(t, f.i)}: 10^X`) : [])],
            rows: ys.map((y) => {
              const xs = fits.map((f) => (f.fit?.inverse ? f.fit.inverse(y) : NaN));
              return [fmt(y), ...xs.map((x) => fmt(x)), ...(modelId.startsWith("log_") ? xs.map((x) => fmt(Math.pow(10, x))) : [])];
            }),
          },
        });
      }
      const shared = (o.shared ?? []).filter((n) => model.params.includes(n));
      let global: S.GlobalFit | null = null;
      if (shared.length && ok.length >= 2) {
        global = S.fitGlobal(modelId, ok.map((f) => ({ x: f.xs, y: f.ys })), shared);
        const gr: string[][] = [];
        model.params.forEach((pn, j) => gr.push([`${pn}${shared.includes(pn) ? " (shared)" : ""}`, ...global!.sets.map((st) => `${fmt(st.values[j])} ± ${fmt(st.se[j])}`)]));
        gr.push(["Sum of squares (global)", ...global.sets.map((_, k) => (k === 0 ? fmt(global!.ss) : ""))]);
        gr.push(["Degrees of freedom (global)", ...global.sets.map((_, k) => (k === 0 ? String(global!.df) : ""))]);
        gr.push(["Convergence", ...global.sets.map(() => (global!.converged ? "Converged" : "Not converged"))]);
        res.sections.push({ title: `Global fit — shared: ${shared.join(", ")}`, table: { headers: ["Best-fit value ± SE", ...ok.map((f) => dsTitle(t, f.i))], rows: gr }, note: "Shared parameters have one value fit to all data sets at once; the graph shows the global fit." });
      }
      if (o.compareParam && model.params.includes(o.compareParam) && ok.length >= 2) {
        const pn = o.compareParam;
        const ssSep = ok.reduce((a, f) => a + f.fit!.ssRes, 0);
        const dfSep = ok.reduce((a, f) => a + f.fit!.df, 0);
        const g = S.fitGlobal(modelId, ok.map((f) => ({ x: f.xs, y: f.ys })), [pn]);
        const ft = S.extraSSFTest(g.ss, g.df, ssSep, dfSep);
        const nTot = ok.reduce((a, f) => a + f.fit!.n, 0);
        const kSep = ok.length * model.params.length;
        const ac = S.aiccCompare(S.aicc(g.ss, nTot, kSep - ok.length + 1), S.aicc(ssSep, nTot, kSep));
        const j = model.params.indexOf(pn);
        res.sections.push({
          title: `Does ${pn} differ between data sets?`,
          rows: [
            ["Null hypothesis", `${pn} is the same for all data sets`],
            ["Extra sum-of-squares F test: F (DFn, DFd)", `${fmt(ft.f)} (${ft.dfn}, ${ft.dfd})`],
            ...pRow(ft.p),
            ["Conclusion", ft.p < 0.05 ? `Reject the null hypothesis: ${pn} differs between data sets` : `Do not reject: one ${pn} fits all data sets`],
            [`Shared ${pn} (if the same)`, `${fmt(g.sets[0].values[j])} ± ${fmt(g.sets[0].se[j])}`],
            ["AICc: probability different", `${fmt(100 * ac.prob2, 3)}%`],
          ],
        });
      }
      if (o.compareModel && o.compareModel !== modelId) {
        const alt = MODELS[o.compareModel];
        const rows: string[][] = [];
        const cmp = ok.map((f) => {
          const g = S.fitCurve(o.compareModel as ModelId, f.xs, f.ys);
          const a = f.fit!;
          const simplerIsA = model.params.length <= alt.params.length;
          const [s1, s2] = simplerIsA ? [a, g] : [g, a];
          const ft = s1.df > s2.df ? S.extraSSFTest(s1.ssRes, s1.df, s2.ssRes, s2.df) : null;
          const ac = S.aiccCompare(S.aicc(a.ssRes, a.n, a.params.length), S.aicc(g.ssRes, g.n, g.params.length));
          return { a, g, ft, ac, simplerIsA };
        });
        rows.push([`SS: ${model.name}`, ...cmp.map((c) => fmt(c.a.ssRes))]);
        rows.push([`SS: ${alt.name}`, ...cmp.map((c) => fmt(c.g.ssRes))]);
        rows.push(["DF (model 1, model 2)", ...cmp.map((c) => `${c.a.df}, ${c.g.df}`)]);
        rows.push(["Extra sum-of-squares F test: F (DFn, DFd)", ...cmp.map((c) => (c.ft ? `${fmt(c.ft.f)} (${c.ft.dfn}, ${c.ft.dfd})` : "Same number of parameters"))]);
        rows.push(["P value", ...cmp.map((c) => (c.ft ? formatP(c.ft.p) : "—"))]);
        rows.push(["Preferred model (F test)", ...cmp.map((c) => (c.ft ? ((c.ft.p < 0.05) === c.simplerIsA ? alt.name : model.name) : "—"))]);
        rows.push(["AICc difference (model 2 - model 1)", ...cmp.map((c) => fmt(c.ac.delta))]);
        rows.push(["Probability model 1 is correct (AICc)", ...cmp.map((c) => `${fmt(100 * c.ac.prob1, 3)}%`)]);
        rows.push(["Preferred model (AICc)", ...cmp.map((c) => (c.ac.prob1 >= 0.5 ? model.name : alt.name))]);
        res.sections.push({ title: "Compare models", table: { headers: ["Model 1 vs. model 2", ...ok.map((f) => dsTitle(t, f.i))], rows }, note: "The F test is valid only when the simpler model is a special case of the other (nested models); AICc can compare any two models." });
      }
      if (global) global.sets.forEach((st, k) => res.curves.push({ ds: ok[k].i, predict: st.predict, band: st.band, xMin: Math.min(...ok[k].xs), xMax: Math.max(...ok[k].xs) }));
      else ok.forEach((f) => res.curves.push({ ds: f.i, predict: f.fit!.predict, band: f.fit!.band, xMin: Math.min(...f.xs), xMax: Math.max(...f.xs) }));
      return res;
    }

    case "contingency": {
      // rows and columns that are entirely empty / zero carry no information (and would give 0/0 expected counts)
      const full = contingencyMatrix(t);
      const keepR = full.map((row, i) => (row.some((v) => v > 0) ? i : -1)).filter((i) => i >= 0);
      const keepC = t.datasets.map((_, j) => (full.some((row) => (row[j] ?? 0) > 0) ? j : -1)).filter((j) => j >= 0);
      const m = keepR.map((i) => keepC.map((j) => full[i][j]));
      const colTitle = (k: number) => dsTitle(t, keepC[k]);
      const rowTitle = (k: number) => t.rowTitles[keepR[k]] || `Row ${keepR[k] + 1}`;
      if (m.length < 2 || (m[0]?.length ?? 0) < 2) return empty(res.title, res.subtitle, "Enter at least a 2×2 table of counts.");
      const is2x2 = m.length === 2 && m[0].length === 2;
      const test = o.test ?? "fisher";
      if (test === "fisher" && is2x2) {
        const r = S.fisherExact([
          [m[0][0], m[0][1]],
          [m[1][0], m[1][1]],
        ]);
        res.title = "Fisher's exact test";
        res.sections.push({ title: "P value and statistical significance", rows: [["Test", "Fisher's exact test"], ...pRow(r.p), ["One- or two-sided", "Two-sided"]] });
        res.sections.push({
          title: "Effect size",
          table: {
            headers: ["", "Value", "95% CI"],
            rows: [
              ["Relative Risk (Katz log)", fmt(r.relativeRisk), fmtCI(r.relativeRiskCI[0], r.relativeRiskCI[1])],
              ["Odds ratio (Woolf logit)", fmt(r.oddsRatio), fmtCI(r.oddsRatioCI[0], r.oddsRatioCI[1])],
            ],
          },
        });
        const cs = S.chiSquare(m);
        const N = m.flat().reduce((x, y) => x + y, 0);
        res.sections.push({ title: "Association", rows: [["Phi coefficient (φ)", fmt(Math.sqrt(cs.chi2 / N))]] });
        res.brackets.push({ keyA: "0", keyB: "1", p: r.p, label: "Fisher's exact" });
      } else {
        const r = S.chiSquare(m, { yates: test === "chi2yates" });
        res.title = "Chi-square test";
        res.sections.push({
          title: "P value and statistical significance",
          rows: [["Test", r.yates ? "Chi-square with Yates' continuity correction" : "Chi-square"], ["Chi-square, df", `${fmt(r.chi2)}, ${r.df}`], ...pRow(r.p)],
          note: is2x2 || test !== "fisher" ? undefined : "Fisher's exact test requires a 2×2 table; chi-square used instead.",
        });
        {
          const N = m.flat().reduce((x, y) => x + y, 0);
          const k = Math.min(m.length, m[0].length) - 1;
          res.sections.push({ title: "Effect size", rows: [["Cramér's V", fmt(Math.sqrt(r.chi2 / (N * k)))], ...(is2x2 ? ([["Phi coefficient (φ)", fmt(Math.sqrt(r.chi2 / N))]] as Array<[string, string]>) : [])] });
        }
        res.sections.push({
          title: "Expected counts",
          table: { headers: ["", ...keepC.map((_, k) => colTitle(k))], rows: r.expected.map((row, i) => [rowTitle(i), ...row.map((e) => fmt(e))]) },
        });
      }
      return res;
    }

    case "survival": {
      const groups = t.datasets.map((_, i) => survivalSubjects(t, i));
      const kms = groups.map((g) => S.kaplanMeier(g));
      res.title = "Survival analysis (Kaplan-Meier)";
      res.sections.push({
        title: "Data summary",
        table: {
          headers: ["", ...t.datasets.map((_, i) => dsTitle(t, i))],
          rows: [
            ["Number of subjects", ...kms.map((k) => String(k.n))],
            ["Number of events", ...kms.map((k) => String(k.events))],
            ["Number censored", ...kms.map((k) => String(k.n - k.events))],
            ["Median survival", ...kms.map((k) => (Number.isNaN(k.median) ? "Undefined" : fmt(k.median)))],
          ],
        },
      });
      // groups with subjects, by their position in the table (so labels match after skipping empty groups)
      const idx = groups.map((_, i) => i).filter((i) => groups[i].length > 0);
      if (idx.length >= 2) {
        const lr = S.logRank(idx.map((i) => groups[i]));
        const nA = dsTitle(t, idx[0]);
        const nB = dsTitle(t, idx[1]);
        res.sections.push({
          title: "Log-rank (Mantel-Cox) test",
          rows: [["Chi square", fmt(lr.chi2)], ["df", String(lr.df)], ...pRow(lr.p), ["Are the survival curves sig different?", lr.p < 0.05 ? "Yes" : "No"]],
        });
        if (lr.gehan) res.sections.push({ title: "Gehan-Breslow-Wilcoxon test", rows: [["Chi square", fmt(lr.gehan.chi2)], ["df", String(lr.df)], ...pRow(lr.gehan.p)] });
        if (lr.hazardRatio !== undefined)
          res.sections.push({
            title: "Hazard Ratio",
            table: {
              headers: ["Method", `Hazard ratio (${nA}/${nB})`, "95% CI of ratio", `Reciprocal (${nB}/${nA})`, "95% CI of reciprocal"],
              rows: [
                ["Mantel-Haenszel", fmt(lr.hazardRatioMH), fmtCI(lr.hazardRatioMHCI![0], lr.hazardRatioMHCI![1]), fmt(1 / lr.hazardRatioMH!), fmtCI(1 / lr.hazardRatioMHCI![1], 1 / lr.hazardRatioMHCI![0])],
                ["Logrank", fmt(lr.hazardRatio), fmtCI(lr.hazardRatioCI![0], lr.hazardRatioCI![1]), fmt(1 / lr.hazardRatio), fmtCI(1 / lr.hazardRatioCI![1], 1 / lr.hazardRatioCI![0])],
              ],
            },
          });
        res.sections.push({
          title: "Observed vs. expected events",
          table: { headers: ["Group", "Observed", "Expected"], rows: lr.observed.map((ob, i) => [dsTitle(t, idx[i]), fmt(ob), fmt(lr.expected[i])]) },
        });
      }
      kms.forEach((k, i) =>
        res.sections.push({
          title: `Survival proportions: ${dsTitle(t, i)}`,
          table: {
            headers: ["Time", "At risk", "Events", "Censored", "% Survival", "SE", "Lower 95% CI", "Upper 95% CI"],
            rows: k.steps.map((s) => [fmt(s.time), String(s.atRisk), String(s.events), String(s.censored), fmt(100 * s.survival), fmt(100 * s.se), fmt(100 * s.lower), fmt(100 * s.upper)]),
          },
        }),
      );
      return res;
    }

    case "nested": {
      if (t.kind !== "nested") return empty(res.title, res.subtitle, "Nested analyses require a nested data table.");
      if (dsList.length < 2) return empty(res.title, res.subtitle, "Select at least two groups.");
      const k = dsList.length;
      const labels = dsList.map((i) => dsTitle(t, i));
      const y: number[] = [];
      const lev: number[] = [];
      const cl: string[] = [];
      const subj = dsList.map((ds) => nestedSubjects(t, ds));
      subj.forEach((ss, li) => ss.forEach((sj) => sj.values.forEach((v) => (y.push(v), lev.push(li), cl.push(`${dsList[li]}:${sj.sub}`)))));
      if (subj.some((ss) => !ss.length)) return empty(res.title, res.subtitle, "Every group needs at least one subcolumn with data.");
      const r = S.mixedOneFactor(y, lev, cl, k);
      const icc = r.fit.tau2 / (r.fit.tau2 + r.fit.sigma2);
      if (k === 2) {
        const c = r.coef(1).map((v, j) => v - r.coef(0)[j]);
        const d = r.fit.contrast(c);
        res.title = "Nested comparison (two groups)";
        res.sections.push({ title: "Nested comparison", rows: [...pRow(d.p), ["t, df", `t=${fmt(Math.abs(d.t))}, df=${fmt(d.df)}`], ["Method", "Mixed-effects model (REML); subcolumns are a random factor"]] });
        res.sections.push({
          title: "How big is the difference?",
          rows: [
            [`Mean of ${labels[0]}`, fmt(r.means[0].estimate)],
            [`Mean of ${labels[1]}`, fmt(r.means[1].estimate)],
            ["Difference between means (B - A) ± SE", `${fmt(d.estimate)} ± ${fmt(d.se)}`],
            ["95% confidence interval", fmtCI(d.ci[0], d.ci[1])],
          ],
        });
        res.brackets.push({ keyA: String(dsList[0]), keyB: String(dsList[1]), p: d.p, label: `${labels[0]} vs. ${labels[1]}` });
      } else {
        res.title = "Nested one-way ANOVA";
        res.sections.push({ title: "Nested one-way ANOVA", rows: [["F (DFn, DFd)", `${fmt(r.test.f)} (${r.test.dfn}, ${fmt(r.test.dfd)})`], ...pRow(r.test.p), ["Method", "Mixed-effects model (REML); subcolumns are a random factor"]] });
        const cmp = mixedComparisons(r.fit, r.coef, k, labels, o.postHoc ?? "tukey", 0);
        if (cmp.length) {
          res.sections.push(comparisonTable(cmp, o.postHoc ?? "tukey"));
          cmp.forEach((cc) => res.brackets.push({ keyA: String(dsList[cc.a]), keyB: String(dsList[cc.b]), p: cc.pAdjusted, label: `${cc.labelA} vs. ${cc.labelB}` }));
        }
      }
      res.sections.push({
        title: "Random effects (variation between subcolumns)",
        rows: [
          ["Variance between subcolumns (τ²)", fmt(r.fit.tau2)],
          ["Residual variance within subcolumns (σ²)", fmt(r.fit.sigma2)],
          ["% of total variation from subcolumns (intraclass correlation)", `${fmt(100 * icc, 3)}%`],
          ["Likelihood ratio test: chi-square, df", `${fmt(r.fit.lrt.chi2)}, 1`],
          ["P value (are the subcolumns different?)", formatP(r.fit.lrt.p)],
        ],
      });
      res.sections.push({
        title: "Data summary",
        table: {
          headers: ["Group", "Subcolumns", "Values", "Mean of subcolumn means", "SD of subcolumn means", "Model mean ± SE"],
          rows: subj.map((ss, li) => {
            const ms = ss.map((sj) => S.mean(sj.values));
            return [labels[li], String(ss.length), String(ss.reduce((a, sj) => a + sj.values.length, 0)), fmt(S.mean(ms)), ms.length > 1 ? fmt(Math.sqrt(S.variance(ms))) : "—", `${fmt(r.means[li].estimate)} ± ${fmt(r.means[li].se)}`];
          }),
        },
      });
      return res;
    }

    case "multreg":
    case "logistic": {
      const yv = o.yVar ?? t.datasets.length - 1;
      const xs = (o.xVars ?? []).filter((i) => i !== yv && i < t.datasets.length);
      if (!xs.length) return empty(res.title, res.subtitle, "Choose at least one X (predictor) variable.");
      const { y, X, dropped } = mvRows(t, yv, xs);
      const names = xs.map((i) => dsTitle(t, i));
      res.subtitle = `Y = ${dsTitle(t, yv)} · X = ${names.join(", ")}`;
      if (spec.type === "multreg") {
        res.title = "Multiple linear regression";
        let r: S.MultipleLinearResult;
        try {
          r = S.multipleLinearRegression(y, X, names);
        } catch (e) {
          return empty(res.title, res.subtitle, (e as Error).message);
        }
        res.sections.push({
          title: "Parameter estimates",
          table: {
            headers: ["Variable", "Estimate", "SE", "95% CI", "|t|", "P value", "Summary", "VIF"],
            rows: r.coefs.map((c, j) => [c.name, fmt(c.estimate), fmt(c.se), fmtCI(c.ci[0], c.ci[1]), fmt(Math.abs(c.stat)), formatP(c.p), stars(c.p), j === 0 ? "" : fmt(r.vif[j - 1])]),
          },
        });
        res.sections.push({
          title: "Goodness of fit",
          rows: [
            ["R squared", fmt(r.r2)],
            ["Adjusted R squared", fmt(r.adjR2)],
            ["Sy.x (residual SD)", fmt(r.sigma)],
            ["AICc", fmt(r.aicc)],
          ],
        });
        res.sections.push({
          title: "Analysis of variance (is the model better than the mean alone?)",
          table: {
            headers: ["Source", "SS", "DF", "MS", "F (DFn, DFd)", "P value"],
            rows: [
              ["Regression", fmt(r.ssReg), String(r.p), fmt(r.ssReg / r.p), `F (${r.p}, ${r.dfResid}) = ${fmt(r.f)}`, formatP(r.pF)],
              ["Residual", fmt(r.ssResid), String(r.dfResid), fmt(r.ssResid / r.dfResid), "", ""],
              ["Total", fmt(r.ssTotal), String(r.n - 1), "", "", ""],
            ],
          },
        });
        const maxVif = Math.max(...r.vif);
        res.sections.push({
          title: "Data summary",
          rows: [
            ["Rows analyzed", String(r.n)],
            ["Rows skipped (missing or excluded values)", String(dropped)],
            ["Multicollinearity", maxVif > 10 ? `Severe (largest VIF = ${fmt(maxVif)})` : maxVif > 5 ? `Moderate (largest VIF = ${fmt(maxVif)})` : "Not a concern (all VIF < 5)"],
          ],
        });
      } else {
        res.title = "Multiple logistic regression";
        if (y.some((v) => v !== 0 && v !== 1)) return empty(res.title, res.subtitle, `The Y variable (${dsTitle(t, yv)}) must contain only 0 and 1.`);
        let r: S.LogisticResult;
        try {
          r = S.logisticRegression(y, X, names);
        } catch (e) {
          return empty(res.title, res.subtitle, (e as Error).message);
        }
        res.sections.push({
          title: "Parameter estimates",
          table: {
            headers: ["Variable", "β", "SE", "95% CI of β", "|Z|", "P value", "Summary"],
            rows: r.coefs.map((c) => [c.name, fmt(c.estimate), fmt(c.se), fmtCI(c.ci[0], c.ci[1]), fmt(Math.abs(c.stat)), formatP(c.p), stars(c.p)]),
          },
        });
        res.sections.push({
          title: "Odds ratios",
          table: { headers: ["Variable", "Odds ratio", "95% CI (Wald)"], rows: r.oddsRatios.map((x, j) => [j === 0 ? "Intercept (odds when all X = 0)" : x.name, fmt(x.or), fmtCI(x.ci[0], x.ci[1])]) },
        });
        res.sections.push({
          title: "Model tests and goodness of fit",
          rows: [
            ["Likelihood ratio test (vs. intercept only)", `χ² = ${fmt(r.lr.chi2)}, df = ${r.lr.df}, P ${formatP(r.lr.p).startsWith("<") ? "" : "= "}${formatP(r.lr.p)}`],
            ["Deviance (null deviance)", `${fmt(r.deviance)} (${fmt(r.nullDeviance)})`],
            ["AIC", fmt(r.aic)],
            ["Tjur's R squared", fmt(r.tjurR2)],
            ["McFadden's pseudo R squared", fmt(r.mcFaddenR2)],
            ["Area under the ROC curve", fmt(r.auc)],
            ["Hosmer-Lemeshow", r.hosmerLemeshow ? `χ² = ${fmt(r.hosmerLemeshow.chi2)}, df = ${r.hosmerLemeshow.df}, P = ${formatP(r.hosmerLemeshow.p)}` : "Too few rows"],
          ],
        });
        const c = r.classification;
        const pct = (a: number, b: number) => (b ? `${fmt((100 * a) / b)}%` : "—");
        res.sections.push({
          title: "Classification (cutoff = 0.5)",
          table: {
            headers: ["", "Predicted 0", "Predicted 1", "Total", "% correctly classified"],
            rows: [
              ["Observed 0", String(c.tn), String(c.fp), String(c.tn + c.fp), pct(c.tn, c.tn + c.fp)],
              ["Observed 1", String(c.fn), String(c.tp), String(c.fn + c.tp), pct(c.tp, c.fn + c.tp)],
              ["Total", String(c.tn + c.fn), String(c.fp + c.tp), String(r.n), pct(c.tn + c.tp, r.n)],
            ],
          },
        });
        res.sections.push({
          title: "Data summary",
          rows: [
            ["Rows analyzed", String(r.n)],
            ["Number of 1s (events)", String(r.events)],
            ["Number of 0s", String(r.n - r.events)],
            ["Rows skipped (missing or excluded values)", String(dropped)],
            ["Converged", r.converged ? "Yes" : "No"],
          ],
        });
        if (r.separation) res.warning = "Perfect or quasi-complete separation: an X variable predicts the outcome (almost) perfectly, so its odds ratio is not estimable.";
        else if (r.events < 10 * xs.length || r.n - r.events < 10 * xs.length) res.warning = `Fewer than 10 events per X variable (${Math.min(r.events, r.n - r.events)} for ${xs.length}): estimates may be unstable.`;
      }
      return res;
    }

    case "corrmatrix": {
      if (summaryMode) return empty(res.title, res.subtitle, "A correlation matrix requires raw values.");
      const method = o.method ?? "pearson";
      const vars = dsList;
      res.title = `Correlation matrix (${method === "pearson" ? "Pearson" : "Spearman"})`;
      if (vars.length < 2) return empty(res.title, res.subtitle, "Choose at least two variables.");
      const m = S.correlationMatrix(vars.map((i) => columnValues(t, i)), method);
      const names = vars.map((i) => dsTitle(t, i));
      const grid = (f: (a: number, b: number) => string) => names.map((nm, a) => [nm, ...names.map((_, b) => f(a, b))]);
      res.sections.push({ title: method === "pearson" ? "Pearson r" : "Spearman r", table: { headers: ["", ...names], rows: grid((a, b) => fmt(m.r[a][b])) } });
      res.sections.push({ title: "P value (two-tailed)", table: { headers: ["", ...names], rows: grid((a, b) => (a === b ? "" : formatP(m.p[a][b]))) } });
      res.sections.push({ title: "Number of XY pairs", table: { headers: ["", ...names], rows: grid((a, b) => String(m.n[a][b])) } });
      return res;
    }

    case "cox": {
      if (t.kind === "multivar") {
        const tv = o.yVar ?? 0;
        const ev = o.eventVar ?? 1;
        const xs = (o.xVars ?? []).filter((i) => i !== tv && i !== ev && i < t.datasets.length);
        res.title = "Cox proportional hazards regression";
        if (!xs.length) return empty(res.title, res.subtitle, "Choose at least one covariate.");
        const { y: time, X, extra, dropped } = mvRows(t, tv, xs, ev);
        if (extra.some((v) => v !== 0 && v !== 1)) return empty(res.title, res.subtitle, `The event variable (${dsTitle(t, ev)}) must be 1 (event) or 0 (censored).`);
        if (time.length < xs.length + 2 || !extra.some((v) => v === 1)) return empty(res.title, res.subtitle, `Cox regression needs more complete rows (time, event and every covariate filled in) and at least one event; ${time.length} complete row${time.length === 1 ? "" : "s"} found.`);
        const names = xs.map((i) => dsTitle(t, i));
        res.subtitle = `Time = ${dsTitle(t, tv)} · Event = ${dsTitle(t, ev)} · Covariates = ${names.join(", ")}`;
        const r = S.coxRegression(time, extra, X);
        res.sections.push({
          title: "Hazard ratios",
          table: {
            headers: ["Covariate", "β (log hazard ratio)", "SE", "Hazard ratio", "95% CI of HR", "|Z|", "P value", "Summary"],
            rows: names.map((nm, k) => [nm, fmt(r.coef[k]), fmt(r.se[k]), fmt(r.hr[k]), fmtCI(r.hrCI[k][0], r.hrCI[k][1]), fmt(Math.abs(r.z[k])), formatP(r.p[k]), stars(r.p[k])]),
          },
        });
        res.sections.push({
          title: "Model tests (does any covariate matter?)",
          table: {
            headers: ["Test", "Chi-square", "df", "P value"],
            rows: [
              ["Likelihood ratio", fmt(r.lr.chi2), String(r.lr.df), formatP(r.lr.p)],
              ["Wald", fmt(r.wald.chi2), String(r.wald.df), formatP(r.wald.p)],
              ["Score", fmt(r.score.chi2), String(r.score.df), formatP(r.score.p)],
            ],
          },
        });
        res.sections.push({ title: "Data summary", rows: [["Rows analyzed", String(r.n)], ["Number of events", String(r.events)], ["Rows skipped (missing or excluded values)", String(dropped)], ["Ties", "Efron"], ["Converged", r.converged ? "Yes" : "No"]] });
        if (r.events < 10 * xs.length) res.warning = `Fewer than 10 events per covariate (${r.events} events for ${xs.length} covariates): estimates may be unstable.`;
        return res;
      }
      const groups = t.datasets.map((_, i) => survivalSubjects(t, i));
      const present = groups.map((g, i) => ({ g, i })).filter((x) => x.g.length > 0);
      if (present.length < 2) return empty(res.title, res.subtitle, "At least two groups with subjects are required.");
      const ref = present.some((x) => x.i === (o.control ?? 0)) ? (o.control ?? 0) : present[0].i;
      const others = present.filter((x) => x.i !== ref).map((x) => x.i);
      const time: number[] = [];
      const event: number[] = [];
      const z: number[][] = [];
      present.forEach(({ g, i }) =>
        g.forEach((s) => {
          time.push(s.time);
          event.push(s.event);
          z.push(others.map((o2) => (o2 === i ? 1 : 0)));
        }),
      );
      const r = S.coxRegression(time, event, z);
      res.title = "Cox proportional hazards regression";
      res.sections.push({
        title: `Hazard ratios (reference group: ${dsTitle(t, ref)})`,
        table: {
          headers: ["Group", "β (log hazard ratio)", "SE", "Hazard ratio", "95% CI of HR", "|Z|", "P value", "Summary"],
          rows: others.map((gi, k) => [dsTitle(t, gi), fmt(r.coef[k]), fmt(r.se[k]), fmt(r.hr[k]), fmtCI(r.hrCI[k][0], r.hrCI[k][1]), fmt(Math.abs(r.z[k])), formatP(r.p[k]), stars(r.p[k])]),
        },
      });
      res.sections.push({
        title: "Model tests (is any group different?)",
        table: {
          headers: ["Test", "Chi-square", "df", "P value"],
          rows: [
            ["Likelihood ratio", fmt(r.lr.chi2), String(r.lr.df), formatP(r.lr.p)],
            ["Wald", fmt(r.wald.chi2), String(r.wald.df), formatP(r.wald.p)],
            ["Score (log-rank)", fmt(r.score.chi2), String(r.score.df), formatP(r.score.p)],
          ],
        },
      });
      res.sections.push({ title: "Data summary", rows: [["Number of subjects", String(r.n)], ["Number of events", String(r.events)], ["Ties", "Efron"], ["Converged", r.converged ? "Yes" : "No"]] });
      return res;
    }

    case "roc": {
      if (summaryMode) return empty(res.title, res.subtitle, "ROC analysis requires raw values.");
      const a = o.a ?? 0;
      const b = o.b ?? 1;
      const ctrl = S.clean(columnValues(t, a));
      const pat = S.clean(columnValues(t, b));
      if (ctrl.length < 2 || pat.length < 2) return empty(res.title, res.subtitle, "Enter at least two values in both columns.");
      const r = S.rocCurve(ctrl, pat);
      res.title = "ROC curve";
      res.subtitle = `Controls: ${dsTitle(t, a)} · Patients: ${dsTitle(t, b)} — ${res.subtitle}`;
      res.sections.push({
        title: "Area under the ROC curve",
        rows: [
          ["Area", fmt(r.auc)],
          ["Std. Error", fmt(r.se)],
          ["95% confidence interval", fmtCI(r.ci[0], r.ci[1])],
          ["P value (area = 0.5?)", formatP(r.p)],
          ["Direction", r.direction === "higher" ? `${dsTitle(t, b)} values are higher` : `${dsTitle(t, b)} values are lower`],
          ["Number of controls, patients", `${r.nControls}, ${r.nPatients}`],
        ],
        note: "SE by the method of Hanley & McNeil (1982).",
      });
      res.sections.push({
        title: "Sensitivity and specificity at each cutoff",
        table: {
          headers: ["Cutoff", "Sensitivity%", "95% CI", "Specificity%", "95% CI", "Likelihood ratio"],
          rows: r.points.map((q) => [`${r.direction === "higher" ? ">" : "<"} ${fmt(q.cutoff)}`, fmt(100 * q.sensitivity, 3), `${fmt(100 * q.sensCI[0], 3)} to ${fmt(100 * q.sensCI[1], 3)}`, fmt(100 * q.specificity, 3), `${fmt(100 * q.specCI[0], 3)} to ${fmt(100 * q.specCI[1], 3)}`, fmt(q.lr)]),
        },
      });
      return res;
    }

    case "normality": {
      if (summaryMode) return empty(res.title, res.subtitle, "Normality tests require raw replicate values.");
      const log = !!o.lognormal;
      res.title = log ? "Normality tests (normal and lognormal)" : "Normality tests";
      const cols = dsList.map((i) => S.clean(columnValues(t, i)));
      const block = (title: string, sets: number[][]) => {
        const tests = sets.map((x) => S.normalityTests(x));
        const rows: string[][] = [];
        tests[0]?.forEach((tt, k) => {
          rows.push([tt.name, ...dsList.map(() => "")]);
          rows.push([`  ${tt.statLabel}`, ...tests.map((r) => (r[k].ok ? fmt(r[k].statistic) : `N too small (needs ${r[k].minN})`))]);
          rows.push(["  P value", ...tests.map((r) => (r[k].ok ? formatP(r[k].p) : ""))]);
          rows.push(["  Passed normality test (alpha=0.05)?", ...tests.map((r) => (r[k].ok ? (r[k].p >= 0.05 ? "Yes" : "No") : ""))]);
          rows.push(["  P value summary", ...tests.map((r) => (r[k].ok ? stars(r[k].p) : ""))]);
        });
        rows.push(["Number of values", ...sets.map((x) => String(x.length))]);
        res.sections.push({ title, table: { headers: ["", ...dsList.map((i) => dsTitle(t, i))], rows } });
      };
      block("Test for normal distribution", cols);
      if (log) {
        const logs = cols.map((x) => x.filter((v) => v > 0).map(Math.log10));
        block("Test for lognormal distribution (log10 of values)", logs);
        if (cols.some((x) => x.some((v) => v <= 0))) res.sections.push({ title: "Note", note: "Zero and negative values were omitted from the lognormality tests." });
      }
      res.sections.push({
        title: "Interpretation",
        note: "A small P value means the data are unlikely to be sampled from a Gaussian distribution. A large P value is not proof of normality, especially with small samples. The D'Agostino-Pearson test is recommended for general use; Shapiro-Wilk works well with fewer values.",
      });
      return res;
    }

    case "onesample": {
      if (summaryMode) return empty(res.title, res.subtitle, "One sample tests require raw replicate values.");
      const mu = o.hypothetical ?? 0;
      res.title = "One sample t test and Wilcoxon test";
      const H = ["", ...dsList.map((i) => dsTitle(t, i))];
      const tt = dsList.map((i) => S.oneSampleTTest(columnValues(t, i), mu, o.tails ?? "two"));
      const ww = dsList.map((i) => S.wilcoxonSignedRank(S.clean(columnValues(t, i)).map((v) => v - mu), { tails: o.tails ?? "two" }));
      const sd = dsList.map((i) => Math.sqrt(S.variance(S.clean(columnValues(t, i)))));
      res.sections.push({
        title: "One sample t test",
        table: {
          headers: H,
          rows: [
            ["Theoretical mean", ...tt.map(() => fmt(mu))],
            ["Actual mean", ...tt.map((r) => fmt(r.mean))],
            ["Number of values", ...dsList.map((i) => String(S.clean(columnValues(t, i)).length))],
            ["t, df", ...tt.map((r) => `t=${fmt(r.t)}, df=${r.df}`)],
            ["P value", ...tt.map((r) => formatP(r.p))],
            ["P value summary", ...tt.map((r) => stars(r.p))],
            ["Significant (alpha=0.05)?", ...tt.map((r) => (r.p < 0.05 ? "Yes" : "No"))],
            ["One- or two-tailed P value?", ...tt.map(() => tailText(o.tails))],
            ["Discrepancy (actual - theoretical)", ...tt.map((r) => fmt(r.difference))],
            ["95% confidence interval", ...tt.map((r) => fmtCI(r.ciLower, r.ciUpper))],
            ["Effect size (Cohen's d)", ...tt.map((r, k) => fmt(r.difference / sd[k]))],
          ],
        },
      });
      res.sections.push({
        title: "Wilcoxon signed rank test",
        table: {
          headers: H,
          rows: [
            ["Theoretical median", ...ww.map(() => fmt(mu))],
            ["Actual median", ...dsList.map((i) => fmt(S.median(S.clean(columnValues(t, i)))))],
            ["Sum of signed ranks (W)", ...ww.map((r) => fmt(r.W))],
            ["Sum of positive, negative ranks", ...ww.map((r) => `${fmt(r.sumPositive)} , ${fmt(r.sumNegative)}`)],
            ["P value", ...ww.map((r) => formatP(r.p))],
            ["Exact or estimate?", ...ww.map((r) => (r.exact ? "Exact" : "Estimate"))],
            ["P value summary", ...ww.map((r) => stars(r.p))],
            ["Significant (alpha=0.05)?", ...ww.map((r) => (r.p < 0.05 ? "Yes" : "No"))],
            ["Values equal to theoretical (excluded)", ...ww.map((r) => String(r.nZero))],
          ],
        },
      });
      return res;
    }

    case "outliers": {
      if (summaryMode) return empty(res.title, res.subtitle, "Outlier tests require raw replicate values.");
      const method = o.outlierMethod ?? "rout";
      const q = o.outlierQ ?? (method === "rout" ? 1 : 5);
      res.title = method === "rout" ? `ROUT outlier test (Q = ${q}%)` : `Grubbs' outlier test (alpha = ${q / 100})`;
      const rs = dsList.map((i) => {
        const x = S.clean(columnValues(t, i));
        return method === "rout" ? S.rout(x, q) : S.grubbs(x, q / 100);
      });
      res.sections.push({
        title: "Summary",
        table: {
          headers: ["", ...dsList.map((i) => dsTitle(t, i))],
          rows: [
            ["Number of values", ...rs.map((r) => String(r.values.length))],
            ["Outliers found", ...rs.map((r) => String(r.outliers.length))],
            ["Values kept", ...rs.map((r) => String(r.cleaned.length))],
            ["Outlier values", ...rs.map((r) => (r.outliers.length ? r.outliers.map((k) => fmt(r.values[k])).join(", ") : "None"))],
          ],
        },
      });
      const maxLen = Math.max(0, ...rs.map((r) => r.cleaned.length));
      res.sections.push({
        title: "Cleaned data (outliers removed)",
        table: { headers: dsList.map((i) => dsTitle(t, i)), rows: Array.from({ length: maxLen }, (_, k) => rs.map((r) => (k < r.cleaned.length ? fmt(r.cleaned[k]) : ""))) },
      });
      res.sections.push({
        title: method === "rout" ? "About ROUT" : "About Grubbs' test",
        note:
          method === "rout"
            ? "ROUT fits a robust center, computes a robust SD of the residuals (RSDR) and flags points whose residuals are significant at the chosen false discovery rate Q. It can find any number of outliers. Remove outliers only with a sound scientific reason and report it."
            : "Grubbs' test (extreme studentized deviate) repeatedly tests the value furthest from the mean. It assumes the remaining values are sampled from a Gaussian distribution.",
      });
      return res;
    }

    case "freqdist": {
      if (summaryMode) return empty(res.title, res.subtitle, "A frequency distribution requires raw replicate values.");
      const sets = dsList.map((i) => S.clean(columnValues(t, i)));
      const h = S.histogram(sets, o.binWidth ?? null);
      const rel = o.relative ?? "count";
      const cols = h.counts.map((c, k) => {
        let v = [...c];
        if (o.cumulative) v = v.map(((acc) => (x: number) => (acc += x))(0));
        const n = sets[k].length || 1;
        if (rel === "percent") v = v.map((x) => (100 * x) / n);
        if (rel === "fraction") v = v.map((x) => x / n);
        return v;
      });
      res.title = o.cumulative ? "Cumulative frequency distribution" : "Frequency distribution";
      res.sections.push({
        title: `Bin width ${fmt(h.binWidth)}${o.binWidth ? "" : " (automatic)"}`,
        table: {
          headers: ["Bin center", "Bin range", ...dsList.map((i) => `${dsTitle(t, i)}${rel === "percent" ? " (%)" : rel === "fraction" ? " (fraction)" : ""}`)],
          rows: h.centers.map((c, b) => [fmt(c), `${fmt(c - h.binWidth / 2)} to ${fmt(c + h.binWidth / 2)}`, ...cols.map((v) => fmt(v[b]))]),
        },
      });
      return res;
    }

    case "multiplet": {
      const a = o.a ?? 0;
      const b = o.b ?? 1;
      if (b >= t.datasets.length || a === b) return empty(res.title, res.subtitle, "Choose two different data sets.");
      const test = o.mtTest ?? "ttest";
      const method = (o.fdr ?? "bky") as S.FdrMethod;
      const Q = (o.fdrQ ?? (method === "bky" || method === "bh" || method === "by" ? 1 : 5)) / 100;
      const isFdr = method === "bky" || method === "bh" || method === "by";
      const rows = multipleTTestRows(t, a, b, test);
      const valid = rows.filter((r) => Number.isFinite(r.p));
      const adj = S.adjustP(valid.map((r) => r.p), method);
      valid.forEach((r, k) => (r.q = adj[k]));
      res.title = "Row-by-row t tests";
      res.subtitle = `${dsTitle(t, a)} vs. ${dsTitle(t, b)} — ${res.subtitle}`;
      res.sections.push({
        title: "Method",
        rows: [
          ["Test", test === "mannwhitney" ? "Mann-Whitney test" : test === "welch" ? "Unpaired t test with Welch correction" : "Unpaired t test (pooled SD per row)"],
          ["Multiple comparisons", FDR_NAME(method)],
          [isFdr ? "Desired FDR (Q)" : "Alpha", `${fmt(Q * 100)}%`],
          ["Number of rows analyzed", String(valid.length)],
          [isFdr ? "Number of discoveries" : "Number significant", String(valid.filter((r) => (r.q ?? 1) < Q).length)],
        ],
      });
      res.sections.push({
        title: isFdr ? "Discoveries" : "Results",
        table: {
          headers: ["Row", isFdr ? "Discovery?" : "Significant?", "P value", isFdr ? "q value" : "Adjusted P", `Mean ${dsTitle(t, a)}`, `Mean ${dsTitle(t, b)}`, "Difference (B - A)", "SE of difference", test === "mannwhitney" ? "U" : "t ratio", "df"],
          rows: rows.map((r) => [r.label, Number.isFinite(r.p) ? ((r.q ?? 1) < Q ? "Yes" : "No") : "Too few values", formatP(r.p), r.q != null ? formatP(r.q) : "—", fmt(r.meanA), fmt(r.meanB), fmt(r.diff), fmt(r.se), fmt(r.stat), fmt(r.df)]),
        },
      });
      valid.forEach((r) => res.brackets.push({ keyA: `${r.row}:${a}`, keyB: `${r.row}:${b}`, p: r.q ?? r.p, label: `${r.label}: ${dsTitle(t, a)} vs. ${dsTitle(t, b)}` }));
      return res;
    }

    case "auc": {
      const base = o.baseline ?? 0;
      res.title = "Area under the curve";
      const rs = dsList.map((i) => {
        const pts: Array<{ x: number; y: number; sem?: number; n?: number }> = [];
        for (let r = 0; r < usedRows(t); r++) {
          const x = t.x[r];
          if (x == null || !Number.isFinite(x) || t.excluded.includes(`-1:0:${r}`)) continue;
          const s = summarize(t, i, r);
          if (!s) continue;
          pts.push({ x, y: s.mean, sem: s.n > 1 ? s.sem : undefined, n: s.n });
        }
        return S.areaUnderCurve(pts, base);
      });
      res.sections.push({
        title: "Area under curve",
        table: {
          headers: ["", ...dsList.map((i) => dsTitle(t, i))],
          rows: [
            ["Baseline", ...rs.map(() => fmt(base))],
            ["Total area", ...rs.map((r) => fmt(r.total))],
            ["Std. Error", ...rs.map((r) => (r.se != null ? fmt(r.se) : "—"))],
            ["95% confidence interval", ...rs.map((r) => (r.ci ? fmtCI(r.ci[0], r.ci[1]) : "—"))],
            ["Positive area", ...rs.map((r) => fmt(r.positive))],
            ["Negative area", ...rs.map((r) => fmt(r.negative))],
            ["Number of peaks", ...rs.map((r) => String(r.peaks.length))],
            ["First X", ...rs.map((r) => fmt(r.xMin))],
            ["Last X", ...rs.map((r) => fmt(r.xMax))],
            ["Number of points", ...rs.map((r) => String(r.n))],
          ],
        },
        note: "Trapezoid rule on the mean Y at each X. The SE is propagated from the SEM of replicates at each X.",
      });
      rs.forEach((r, k) => {
        if (r.peaks.length)
          res.sections.push({
            title: `Peaks: ${dsTitle(t, dsList[k])}`,
            table: { headers: ["Peak", "Start X", "End X", "Peak X", "Peak Y", "Area", "% of positive area"], rows: r.peaks.map((p, j) => [String(j + 1), fmt(p.start), fmt(p.end), fmt(p.peakX), fmt(p.peakY), fmt(p.area), fmt((100 * p.area) / r.positive)]) },
          });
      });
      return res;
    }
  }
  return res;
}

const FDR_NAME = (m: S.FdrMethod) => S.FDR_LABEL[m];

/** Multiple comparisons between levels of a mixed model (estimated marginal means). */
function mixedComparisons(fit: S.LmmFit, coef: (l: number) => number[], k: number, labels: string[], postHoc: string, control: number, opts: { family?: string; keys?: string[]; pairs?: Array<[number, number]>; m?: number } = {}): S.Comparison[] {
  if (postHoc === "none") return [];
  let pairs: Array<[number, number]> = opts.pairs ?? [];
  if (!opts.pairs) {
    if (postHoc === "dunnett") for (let i = 0; i < k; i++) i !== control && pairs.push([control, i]);
    else for (let i = 0; i < k; i++) for (let j = i + 1; j < k; j++) pairs.push([i, j]);
  }
  const m = opts.m ?? pairs.length;
  const raw = pairs.map(([a, b]) => {
    const ca = coef(a);
    const cb = coef(b);
    return { a, b, r: fit.contrast(ca.map((v, j) => v - cb[j])) };
  });
  const holm = postHoc === "holm" ? S.holmSidakAdjust(raw.map((x) => x.r.p)) : null;
  return raw.map(({ a, b, r }, idx) => {
    let p = r.p;
    let crit = S.tInv(0.975, r.df);
    if (postHoc === "tukey" || postHoc === "gameshowell") {
      p = S.tukeyPValue(Math.abs(r.t) * Math.SQRT2, k, r.df);
      crit = S.qtukey(0.95, k, r.df) / Math.SQRT2;
    } else if (postHoc === "sidak" || postHoc === "dunnett") {
      p = 1 - Math.pow(1 - r.p, m);
      crit = S.tInv(1 - (1 - Math.pow(0.95, 1 / m)) / 2, r.df);
    } else if (postHoc === "bonferroni") {
      p = Math.min(1, r.p * m);
      crit = S.tInv(1 - 0.05 / (2 * m), r.df);
    } else if (holm) {
      p = holm[idx];
      crit = NaN;
    }
    return {
      a,
      b,
      labelA: labels[a],
      labelB: labels[b],
      meanDiff: r.estimate,
      ciLower: r.estimate - crit * r.se,
      ciUpper: r.estimate + crit * r.se,
      statistic: Math.abs(r.t),
      statLabel: "t" as const,
      df: r.df,
      pAdjusted: Math.min(1, p),
      pUnadjusted: r.p,
      significant: p < 0.05,
      family: opts.family,
      keyA: opts.keys?.[a],
      keyB: opts.keys?.[b],
    };
  });
}

/** One-way repeated measures with missing values → mixed-effects model. Returns comparisons, or null when data are complete. */
function rmMixedIfMissing(cols: Array<Array<number | null>>, labels: string[], postHoc: string, control: number, res: ResultSheet): S.Comparison[] | null {
  const n = Math.max(0, ...cols.map((c) => c.length));
  let incomplete = false;
  const y: number[] = [];
  const lev: number[] = [];
  const subj: number[] = [];
  for (let r = 0; r < n; r++) {
    const vals = cols.map((c) => c[r] ?? null);
    const have = vals.filter((v) => v != null).length;
    if (have > 0 && have < cols.length) incomplete = true;
    vals.forEach((v, k) => v != null && (y.push(v), lev.push(k), subj.push(r)));
  }
  if (!incomplete) return null;
  const k = cols.length;
  const r = S.mixedOneFactor(y, lev, subj, k);
  res.title = "Mixed-effects analysis (repeated measures, missing values)";
  res.sections.push({ title: "Fixed effect (type III)", rows: [["Treatment: F (DFn, DFd)", `${fmt(r.test.f)} (${r.test.dfn}, ${fmt(r.test.dfd)})`], ...pRow(r.test.p)] });
  res.sections.push({
    title: "Random effects",
    rows: [
      ["SD between subjects", fmt(Math.sqrt(r.fit.tau2))],
      ["Residual SD", fmt(Math.sqrt(r.fit.sigma2))],
      ["Number of subjects", String(new Set(subj).size)],
      ["Number of missing values", String(n * k - y.length)],
    ],
    note: "Some subjects have missing values, so a mixed-effects model (REML, Satterthwaite df) was fit instead of repeated-measures ANOVA. With complete data the results are identical.",
  });
  res.sections.push({ title: "Estimated means", table: { headers: ["Treatment", "Mean", "SE"], rows: r.means.map((m, i) => [labels[i], fmt(m.estimate), fmt(m.se)]) } });
  return mixedComparisons(r.fit, r.coef, k, labels, postHoc === "gameshowell" ? "tukey" : postHoc, control);
}

/** Two-way repeated measures (subcolumns = subjects followed across rows) via a mixed-effects model. */
function twoWayRepeated(t: DataTable, dsList: number[], o: AnalysisOptions, res: ResultSheet): ResultSheet {
  const nRows = usedRows(t);
  const nSub = subcolumnCount(t);
  const y: number[] = [];
  const a: number[] = [];
  const b: number[] = [];
  const subj: string[] = [];
  const subjects = new Map<string, Array<number | null>>();
  dsList.forEach((ds, ci) => {
    for (let s = 0; s < nSub; s++) {
      const vec: Array<number | null> = [];
      for (let r = 0; r < nRows; r++) {
        const v = usable(t, ds, s, r);
        vec.push(v);
        if (v != null) y.push(v), a.push(r), b.push(ci), subj.push(`${ds}:${s}`);
      }
      if (vec.some((v) => v != null)) subjects.set(`${ci}:${s}`, vec);
    }
  });
  if (nRows < 2 || dsList.length < 1 || subjects.size < 2) return empty(res.title, res.subtitle, "Enter at least two rows and two subjects (subcolumns).");
  const kA = nRows;
  const kB = dsList.length;
  let m: ReturnType<typeof S.mixedTwoFactor>;
  try {
    m = kB >= 2 ? S.mixedTwoFactor(y, a, b, subj, kA, kB) : (null as never);
  } catch (e) {
    return empty(res.title, res.subtitle, (e as Error).message);
  }
  if (kB < 2) return empty(res.title, res.subtitle, "Select at least two data sets (groups).");
  const complete = [...subjects.values()].every((v) => v.every((x) => x != null));
  // Geisser-Greenhouse epsilon (complete data only)
  let eps: number | null = null;
  if (complete && kA > 2) {
    const T = kA;
    const S2 = Array.from({ length: T }, () => new Array(T).fill(0));
    let dfw = 0;
    for (let ci = 0; ci < kB; ci++) {
      const vecs = [...subjects.entries()].filter(([key]) => key.startsWith(`${ci}:`)).map(([, v]) => v as number[]);
      if (vecs.length < 2) continue;
      const mu = Array.from({ length: T }, (_, j) => S.mean(vecs.map((v) => v[j])));
      vecs.forEach((v) => {
        for (let i = 0; i < T; i++) for (let j = 0; j < T; j++) S2[i][j] += (v[i] - mu[i]) * (v[j] - mu[j]);
      });
      dfw += vecs.length - 1;
    }
    if (dfw > 0) {
      const Sm = S2.map((r) => r.map((v) => v / dfw));
      const rm = Sm.map((r) => S.mean(r));
      const gm = S.mean(rm);
      const Sc = Sm.map((r, i) => r.map((v, j) => v - rm[i] - rm[j] + gm));
      let tr = 0;
      let tr2 = 0;
      for (let i = 0; i < T; i++) {
        tr += Sc[i][i];
        for (let j = 0; j < T; j++) tr2 += Sc[i][j] * Sc[j][i];
      }
      eps = Math.min(1, Math.max(1 / (T - 1), (tr * tr) / ((T - 1) * tr2)));
    }
  }
  const rowLabels = Array.from({ length: nRows }, (_, r) => t.rowTitles[r] || `Row ${r + 1}`);
  const colLabels = dsList.map((i) => dsTitle(t, i));
  res.title = complete ? "Two-way repeated-measures ANOVA (mixed model)" : "Mixed-effects analysis (two-way, repeated measures)";
  const name = (src: string) => (src === "Row factor" ? "Row factor (repeated)" : src === "Interaction" ? "Row factor × Column factor" : "Column factor (between subjects)");
  res.sections.push({
    title: "Fixed effects (type III)",
    table: {
      headers: ["Source of Variation", "F (DFn, DFd)", "P value", "P value summary", "Significant?", ...(eps != null ? ["Geisser-Greenhouse P"] : [])],
      rows: m.rows.map((r) => {
        const gg = eps != null && r.source !== "Column factor" ? S.fSf(r.f, r.dfn * eps, r.dfd * eps) : null;
        return [name(r.source), `${fmt(r.f)} (${r.dfn}, ${fmt(r.dfd)})`, formatP(r.p), stars(r.p), r.p < 0.05 ? "Yes" : "No", ...(eps != null ? [gg != null ? formatP(gg) : "—"] : [])];
      }),
    },
    note: eps != null ? `Geisser-Greenhouse epsilon = ${fmt(eps)} (corrects the repeated factor for lack of sphericity).` : undefined,
  });
  res.sections.push({
    title: "Random effects",
    rows: [
      ["SD between subjects", fmt(Math.sqrt(m.fit.tau2))],
      ["Residual SD", fmt(Math.sqrt(m.fit.sigma2))],
      ["Number of subjects", String(subjects.size)],
      ["Number of missing values", String(subjects.size * nRows - y.length)],
    ],
    note: complete ? undefined : "Missing values are handled by the mixed-effects model (REML, Satterthwaite df); no subject is discarded.",
  });
  const postHoc = o.postHoc === "tukey" || o.postHoc === "bonferroni" || o.postHoc === "fisher" || o.postHoc === "none" ? o.postHoc : "sidak";
  if (postHoc !== "none") {
    const cmp: S.Comparison[] = [];
    const withinCols = (o.compare ?? "withinRows") === "withinColumns";
    // within columns, each later row is compared with the first row (Tukey does not apply to those comparisons)
    const method = withinCols && postHoc === "tukey" ? "sidak" : postHoc;
    if (withinCols) {
      const m2 = kB * (kA - 1);
      dsList.forEach((ds, ci) => {
        const coef = (r: number) => m.cellCoef(r, ci);
        cmp.push(...mixedComparisons(m.fit, coef, kA, rowLabels, method, 0, { family: colLabels[ci], pairs: Array.from({ length: kA - 1 }, (_, r) => [0, r + 1] as [number, number]), m: m2, keys: rowLabels.map((_, r) => `${r}:${ds}`) }));
      });
    } else {
      const per = (kB * (kB - 1)) / 2;
      for (let r = 0; r < kA; r++) {
        const coef = (c: number) => m.cellCoef(r, c);
        cmp.push(...mixedComparisons(m.fit, coef, kB, colLabels, postHoc, 0, { family: rowLabels[r], m: postHoc === "tukey" ? per : per * kA, keys: dsList.map((ds) => `${r}:${ds}`) }));
      }
    }
    if (cmp.length) {
      const tbl = comparisonTable(cmp, method);
      if (withinCols) tbl.note = [tbl.note, `Within each data set, every row is compared with ${rowLabels[0]}.`].filter(Boolean).join(" ");
      res.sections.push(tbl);
      cmp.forEach((c) => c.keyA && c.keyB && res.brackets.push({ keyA: c.keyA, keyB: c.keyB, p: c.pAdjusted, label: `${c.family}: ${c.labelA} vs. ${c.labelB}` }));
    }
  }
  return res;
}


function basicPostHoc(p: string): S.PostHoc {
  if (p === "holm") return "none";
  if (p === "gameshowell") return "none";
  return p as S.PostHoc;
}

function magnitude(d: number): string {
  if (!Number.isFinite(d)) return "—";
  return d < 0.2 ? "Negligible" : d < 0.5 ? "Small" : d < 0.8 ? "Medium" : "Large";
}

export interface RowTest {
  row: number;
  label: string;
  meanA: number;
  meanB: number;
  diff: number;
  se: number;
  stat: number;
  df: number;
  p: number;
  q?: number;
}

/** One test per row of a grouped table, comparing data sets a and b (used by multiple t tests and volcano plots). */
export function multipleTTestRows(t: DataTable, a: number, b: number, test: "ttest" | "welch" | "mannwhitney" = "ttest"): RowTest[] {
  const out: RowTest[] = [];
  const summary = isSummaryMode(t);
  for (let r = 0; r < usedRows(t); r++) {
    const label = t.rowTitles[r] || `Row ${r + 1}`;
    const sa = summarize(t, a, r);
    const sb = summarize(t, b, r);
    const base: RowTest = { row: r, label, meanA: sa?.mean ?? NaN, meanB: sb?.mean ?? NaN, diff: (sb?.mean ?? NaN) - (sa?.mean ?? NaN), se: NaN, stat: NaN, df: NaN, p: NaN };
    if (!sa || !sb || sa.n < 2 || sb.n < 2) {
      out.push(base);
      continue;
    }
    try {
      if (test === "mannwhitney") {
        if (summary) {
          out.push(base);
          continue;
        }
        const mw = S.mannWhitney(sa.values, sb.values);
        out.push({ ...base, stat: mw.U, p: mw.p });
      } else {
        const tt = S.unpairedTTestSummary(sa.mean, sa.sd, sa.n, sb.mean, sb.sd, sb.n, { welch: test === "welch" });
        out.push({ ...base, se: tt.seDifference, stat: tt.t, df: tt.df, p: tt.p });
      }
    } catch {
      out.push(base);
    }
  }
  return out;
}

function anovaTable(rows: S.AnovaRow[]): ResultSection {
  return {
    title: "ANOVA table",
    table: {
      headers: ["ANOVA table", "SS", "DF", "MS", "F (DFn, DFd)", "P value"],
      rows: rows.map((r) => [r.source, fmt(r.ss), fmt(r.df), Number.isNaN(r.ms) ? "" : fmt(r.ms), r.f !== undefined ? fmt(r.f) : "", r.p !== undefined ? formatP(r.p) : ""]),
    },
  };
}

const POSTHOC_NAME: Record<string, string> = {
  tukey: "Tukey's multiple comparisons test",
  dunnett: "Dunnett's multiple comparisons test",
  sidak: "Šídák's multiple comparisons test",
  bonferroni: "Bonferroni's multiple comparisons test",
  fisher: "Uncorrected Fisher's LSD",
  holm: "Holm-Šídák's multiple comparisons test",
  gameshowell: "Games-Howell's multiple comparisons test",
};

function comparisonTable(cs: S.Comparison[], method: string): ResultSection {
  const hasFamily = cs.some((c) => c.family);
  return {
    title: POSTHOC_NAME[method] ?? "Multiple comparisons",
    table: {
      headers: [...(hasFamily ? ["Family"] : []), "Comparison", "Mean Diff.", "95.00% CI of diff.", cs[0]?.statLabel === "q" ? "q" : "t", "DF", "Significant?", "Summary", "Adjusted P Value"],
      rows: cs.map((c) => [
        ...(hasFamily ? [c.family ?? ""] : []),
        `${c.labelA} vs. ${c.labelB}`,
        fmt(c.meanDiff),
        Number.isNaN(c.ciLower) ? "n/a" : fmtCI(c.ciLower, c.ciUpper),
        fmt(c.statistic),
        fmt(c.df),
        c.significant ? "Yes" : "No",
        stars(c.pAdjusted),
        formatP(c.pAdjusted),
      ]),
    },
  };
}

/** Label for a significance bracket. */
export function bracketLabel(p: number, style: "stars" | "exact"): string {
  if (!Number.isFinite(p)) return "n/a";
  if (style === "stars") return stars(p);
  if (p < 0.0001) return "p < 0.0001";
  return `p = ${p < 0.001 ? p.toPrecision(2) : p.toFixed(4)}`;
}

/** Display order of the analysis categories in the Analyze dialog. */
export const CATEGORY_ORDER = ["Describe & explore", "Compare groups", "Relationships & curves", "Counts & diagnostics", "Survival", "Multivariable models"];
