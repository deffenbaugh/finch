import type { AnalysisOptions, AnalysisSpec, AnalysisType, DataTable } from "../types";
import * as S from "../stats";
import { stars } from "../stats/descriptive";
import { tukeyDistribution } from "../stats/tukeyFast";
import { bkyAdjustFast } from "../stats/fdrFast";
import { columnValues, groupedCells, isSummaryMode, nestedSubjects, summarize, usable, usedRows, xyPoints } from "./tableData";
import { subcolumnCount } from "./factory";
import { all, dsHasValues, dsTitle, empty, fmt, fmtCI, formatP, missingN, missingNMessage, keepBelowCut, pairProblem, tailText, type AnalysisInfo, type ResultSection, type ResultSheet } from "./analysisKit";
export * from "./analysisKit";
import { FAMILY_ANALYSES } from "./analyses/index";
import { runContingency, runCox, runRoc, runSurvival } from "./analyses/categorical";
import { runAuc, runCorrelation, runCorrmatrix, runLinreg, runLogistic, runMultreg, runNonlin } from "./analyses/models";
import * as GK from "./analyses/groupsKit";
import { alphaOf, confOf, pct, pRowA, sigText } from "./analyses/groupsKit";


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

// Leaving `datasets` undefined means "every data set", so data sets added to the table later are
// included automatically; an explicit list is stored only when the user deselects some.
export const ANALYSES: AnalysisInfo[] = [
  { type: "multreg", label: "Multiple linear regression", category: "Multivariable models", kinds: ["multivar"], description: "Least-squares fit of one Y variable to several X variables: coefficients with SE, t, P and CI, R², ANOVA F test, VIF (multicollinearity) and AICc.", defaults: (t) => mvDefaults(t, "multreg") },
  { type: "logistic", label: "Logistic regression", category: "Multivariable models", kinds: ["multivar"], description: "Predict a binary (0/1) outcome from one or more X variables: odds ratios with CI, likelihood-ratio test, pseudo R², ROC AUC, Hosmer-Lemeshow and classification table.", defaults: (t) => mvDefaults(t, "logistic") },
  { type: "corrmatrix", label: "Correlation matrix", category: "Multivariable models", kinds: ["multivar", "column"], description: "Pearson, Spearman or Kendall correlation (and P value) between every pair of variables.", defaults: () => ({ method: "pearson" }) },
  { type: "nested", label: "Nested (hierarchical) comparison", category: "Compare groups", kinds: ["nested"], description: "Mixed-effects model (REML) with subcolumns (subjects) as a random factor: compares groups without pseudoreplication; Tukey comparisons for 3+ groups.", defaults: () => ({ postHoc: "tukey" }) },
  { type: "descriptive", label: "Descriptive statistics", category: "Describe & explore", kinds: ["column", "grouped", "xy", "nested", "multivar"], description: "Mean, SD, SEM, median, quartiles, CIs of the mean and of the median, CV, skewness, kurtosis, geometric and harmonic means for each data set.", defaults: () => ({}) },
  { type: "normality", label: "Normality tests", category: "Describe & explore", kinds: ["column", "multivar"], description: "D'Agostino-Pearson, Anderson-Darling, Shapiro-Wilk and Kolmogorov-Smirnov tests; optionally on log values, with a likelihood comparison of the normal and lognormal models.", defaults: () => ({ lognormal: false }) },
  { type: "onesample", label: "One-sample t / Wilcoxon signed-rank test", category: "Compare groups", kinds: ["column", "multivar"], description: "Compare the mean (t test) and median (Wilcoxon signed rank) of each column with a hypothetical value.", defaults: () => ({ hypothetical: 0, tails: "two" }) },
  { type: "outliers", label: "Outlier detection (ROUT / Grubbs)", category: "Describe & explore", kinds: ["column", "multivar"], description: "ROUT (robust regression + FDR) or iterative Grubbs test; lists outliers and the cleaned data.", defaults: () => ({ outlierMethod: "rout", outlierQ: 1 }) },
  { type: "freqdist", label: "Frequency distribution / histogram", category: "Describe & explore", kinds: ["column", "multivar"], description: "Counts, percentages or cumulative distribution in bins of equal width (histogram).", defaults: () => ({ binWidth: null, cumulative: false, relative: "count" }) },
  { type: "ttest", label: "Two-group comparison (t test or nonparametric)", category: "Compare groups", kinds: ["column"], description: "Unpaired, Welch's or paired t test comparing two columns, with Cohen's d / Hedges' g and their CIs. A paired test also runs from the mean and SD of the differences. Test against zero or against any difference you choose.", defaults: () => ({ a: 0, b: 1, paired: false, welch: false, tails: "two" }) },
  { type: "mannwhitney", label: "Mann-Whitney test", category: "Compare groups", kinds: ["column"], description: "Nonparametric comparison of two unpaired groups (exact P for small samples), with the rank-biserial correlation.", defaults: () => ({ a: 0, b: 1, tails: "two" }) },
  { type: "wilcoxon", label: "Wilcoxon matched-pairs signed-rank test", category: "Compare groups", kinds: ["column"], description: "Nonparametric comparison of two paired groups, with the matched-pairs rank-biserial correlation.", defaults: () => ({ a: 0, b: 1, tails: "two" }) },
  { type: "oneway", label: "One-way ANOVA / Kruskal-Wallis", category: "Compare groups", kinds: ["column"], description: "Ordinary one-way ANOVA with Brown-Forsythe & Welch tests, η² and ω², an optional test for linear trend, multiple comparisons (including Games-Howell and Dunnett's T3 for unequal SDs, and Scheffé), and Brown-Forsythe, Bartlett and Fligner-Killeen tests for equal variances.", defaults: () => ({ postHoc: "tukey", control: 0 }) },
  { type: "rmanova", label: "Repeated-measures ANOVA / mixed model", category: "Compare groups", kinds: ["column"], description: "Each row is a matched subject measured under every treatment. Mauchly's test with Geisser-Greenhouse or Huynh-Feldt correction. With missing values a mixed-effects model is fit instead.", defaults: () => ({ postHoc: "tukey", control: 0 }) },
  { type: "kruskal", label: "Kruskal-Wallis test", category: "Compare groups", kinds: ["column"], description: "Nonparametric one-way ANOVA with Dunn's multiple comparisons (all pairs or vs. a control; Bonferroni, Šídák, Holm or Holm-Šídák), an optional Jonckheere-Terpstra test for an ordered trend, and Mood's median test.", defaults: () => ({}) },
  { type: "friedman", label: "Friedman test", category: "Compare groups", kinds: ["column"], description: "Nonparametric repeated-measures comparison with Dunn's multiple comparisons.", defaults: () => ({}) },
  { type: "twoway", label: "Two-way ANOVA / mixed model", category: "Compare groups", kinds: ["grouped", "xy"], description: "Row factor, column factor and interaction with partial η² and Šídák or Tukey comparisons; also from mean, SD and N. Choose repeated measures when each subcolumn is one subject followed across rows (fit as a mixed-effects model, so missing values are allowed).", defaults: () => ({ postHoc: "sidak", compare: "withinRows", repeated: false }) },
  { type: "multiplet", label: "Row-by-row t tests (with FDR)", category: "Compare groups", kinds: ["grouped"], description: "Compare two data sets at every row with t (or Mann-Whitney) tests, corrected for multiple comparisons with FDR or Holm-Šídák. Pair with a volcano plot.", defaults: () => ({ a: 0, b: 1, mtTest: "ttest", fdr: "bky", fdrQ: 1 }) },
  { type: "auc", label: "Area under the curve", category: "Relationships & curves", kinds: ["xy"], description: "Total, positive and negative area by the trapezoid rule relative to a baseline, with peaks and SE.", defaults: () => ({ baseline: 0 }) },
  { type: "nonlin", label: "Curve fitting (nonlinear regression)", category: "Relationships & curves", kinds: ["xy"], description: "Fit dose-response, binding, enzyme kinetics, exponential and other models. Type your own equation, fix or limit parameters, weight points, fit robustly or remove outliers, get profile-likelihood CIs, share parameters between data sets (global fit), test whether a parameter differs between data sets, or compare two models.", defaults: () => ({ model: "log_agonist_4pl", interpolate: false, unknowns: "", compareModel: "", compareParam: "", shared: [] }) },
  { type: "linreg", label: "Linear regression", category: "Relationships & curves", kinds: ["xy"], description: "Slope, intercept, R², confidence intervals and test for non-zero slope; optionally through the origin or a fixed point. Compares slopes and elevations between data sets, with runs and replicates tests. Reads unknowns off the line, predicts Y with confidence and prediction intervals, and lists leverage, residuals and Cook's distance for each point.", defaults: () => ({}) },
  { type: "correlation", label: "Correlation", category: "Relationships & curves", kinds: ["xy", "column", "multivar"], description: "Pearson, Spearman or Kendall correlation coefficient with confidence interval and two-tailed P value.", defaults: () => ({ method: "pearson", a: 0, b: 1 }) },
  { type: "contingency", label: "Chi-square / Fisher's exact test", category: "Counts & diagnostics", kinds: ["contingency"], description: "Fisher's exact test (any table size) or chi-square test of independence, with expected counts. For 2×2 tables: relative risk, odds ratio, risk difference and number needed to treat, optionally sensitivity, specificity and predictive values of a diagnostic test. For two rows and ordered columns: chi-square test for trend.", defaults: () => ({ test: "fisher" }) },
  { type: "roc", label: "ROC curve", category: "Counts & diagnostics", kinds: ["column"], description: "Receiver-operator characteristic: area under the curve with SE and CI, the best cutoff by Youden's index, optional partial area, and sensitivity and specificity at every cutoff.", defaults: () => ({ a: 0, b: 1 }) },
  { type: "cox", label: "Cox regression (proportional hazards)", category: "Survival", kinds: ["survival", "multivar"], description: "Hazard ratios (Efron ties) with likelihood-ratio, Wald and score tests, and a test of proportional hazards. On a survival table: each group vs. a reference group. On a multiple-variables table: time + event columns and any covariates.", defaults: (t) => (t.kind === "multivar" ? mvDefaults(t, "cox") : { control: 0 }) },
  { type: "survival", label: "Kaplan-Meier survival", category: "Survival", kinds: ["survival"], description: "Kaplan-Meier estimates and median survival with CI; log-rank, Gehan-Breslow-Wilcoxon, Tarone-Ware or Peto-Peto test; pairwise and trend tests for 3+ groups; hazard ratios, ratio of medians, restricted mean survival time and number at risk.", defaults: () => ({}) },
  ...FAMILY_ANALYSES,
];

export function analysisInfo(type: AnalysisType): AnalysisInfo {
  return ANALYSES.find((a) => a.type === type)!;
}

/** Run an analysis against its data table. Pure and deterministic. */
/**
 * Results of recent runs, keyed by the analysis settings and the table's content. Every edit
 * copies the whole project, so object identity can't tell whether a table changed; without this,
 * each keystroke or format tweak re-ran every analysis shown in the navigator and graph panels.
 * Results are treated as read-only by every caller.
 */
const resultCache = new Map<string, ResultSheet>();
const RESULT_CACHE_SIZE = 150;
// The table is read afresh every time (not cached per object): some code edits a table in place and runs again.
const tableKey = (t: DataTable): string => JSON.stringify(t);

export function runAnalysis(spec: AnalysisSpec, t: DataTable | undefined): ResultSheet {
  if (!t) return runAnalysisNow(spec, t);
  const key = `${JSON.stringify(spec)}\u0000${tableKey(t)}`;
  const hit = resultCache.get(key);
  if (hit) {
    // most recently used goes last
    resultCache.delete(key);
    resultCache.set(key, hit);
    return hit;
  }
  const r = runAnalysisNow(spec, t);
  resultCache.set(key, r);
  if (resultCache.size > RESULT_CACHE_SIZE) resultCache.delete(resultCache.keys().next().value!);
  return r;
}

function runAnalysisNow(spec: AnalysisSpec, t: DataTable | undefined): ResultSheet {
  if (!t) return empty(spec.name, "", "The linked data table no longer exists.");
  if (spec.options.deletedDataset) return empty(spec.name, t.name, spec.options.deletedDataset);
  try {
    const info = analysisInfo(spec.type);
    if (!info) return empty(spec.name, t.name, "This analysis type isn't available in this version of Finch.");
    if (info.usesDatasetList && !(spec.options.datasets ?? all(t)).some((i) => i < t.datasets.length && dsHasValues(t, i)))
      return empty(info.label, `Data table: ${t.name}`, "None of the selected data sets has any values.");
    const r = info.run ? info.run(spec, t) : runInner(spec, t);
    // data sets with no values are left out (one empty column would otherwise spoil the analysis)
    const dropped = (spec.options.datasets ?? all(t)).filter((i) => i < t.datasets.length && !dsHasValues(t, i));
    if (dropped.length && !["multivar", "contingency", "survival"].includes(t.kind) && !r.error)
      r.sections.push({ title: "Note", note: `Left out because ${dropped.length === 1 ? "it has" : "they have"} no values: ${dropped.map((i) => dsTitle(t, i)).join(", ")}.` });
    return r;
  } catch (e) {
    return empty(spec.name, t.name, `Unable to compute: ${(e as Error).message}`);
  }
}

/** Analyses whose data sets come from the "datasets" option. */
const USES_DATASET_LIST = new Set<AnalysisType>(["descriptive", "normality", "onesample", "outliers", "freqdist", "oneway", "rmanova", "kruskal", "friedman", "twoway", "auc", "nonlin", "linreg", "corrmatrix", "nested", "correlation"]);

function runInner(spec: AnalysisSpec, t: DataTable): ResultSheet {
  const o = spec.options;
  const res = empty(analysisInfo(spec.type).label, `Data table: ${t.name}`);
  const dsList = (o.datasets ?? all(t)).filter((i) => i < t.datasets.length && dsHasValues(t, i));
  const summaryMode = isSummaryMode(t);
  if (USES_DATASET_LIST.has(spec.type) && !dsList.length && !(spec.type === "correlation" && t.kind !== "xy"))
    return empty(res.title, res.subtitle, o.datasets && !o.datasets.some((i) => i < t.datasets.length) ? "No data sets are selected. Choose at least one data set." : "None of the selected data sets has any values.");

  switch (spec.type) {
    case "descriptive": {
      const headers = ["", ...dsList.map((i) => dsTitle(t, i))];
      const conf = confOf(o);
      const cl = pct(conf);
      if (summaryMode) {
        // only what the entered mean, SD/SEM and N can tell; one column per data set and row
        // (column tables have a single row, grouped and XY tables one per row with a mean)
        const nr = t.kind === "column" ? Math.min(1, usedRows(t)) : usedRows(t);
        const rowName = (r: number) => t.rowTitles[r] || (t.kind === "xy" && t.x[r] != null ? `X = ${fmt(t.x[r]!)}` : `Row ${r + 1}`);
        const cols: Array<{ head: string; ds: number; row: number; s: ReturnType<typeof summarize> }> = [];
        for (const i of dsList)
          for (let r = 0; r < nr; r++) {
            if (usable(t, i, 0, r) == null) continue;
            cols.push({ head: t.kind === "column" ? dsTitle(t, i) : `${dsTitle(t, i)}: ${rowName(r)}`, ds: i, row: r, s: missingN(t, i, r) ? null : summarize(t, i, r) });
          }
        if (!cols.length) return empty(res.title, res.subtitle, "Enter a mean (and SD or SEM, and N) for at least one data set.");
        const line = (label: string, f: (d: NonNullable<ReturnType<typeof summarize>>) => number) => [label, ...cols.map((c) => (c.s ? fmt(f(c.s)) : "N missing"))];
        const half = (d: NonNullable<ReturnType<typeof summarize>>) => (d.n > 1 ? GK.tCrit(conf, d.n - 1) * d.sem : NaN);
        const missing = cols.filter((c) => !c.s);
        res.sections.push({
          title: "Descriptive statistics (from the entered mean, SD/SEM and N)",
          table: {
            headers: ["", ...cols.map((c) => c.head)],
            rows: [line("N", (d) => d.n), line("Mean", (d) => d.mean), line("Std. Deviation", (d) => d.sd), line("Std. Error of Mean", (d) => d.sem), line(`Lower ${cl} CI of mean`, (d) => d.mean - half(d)), line(`Upper ${cl} CI of mean`, (d) => d.mean + half(d)), line("Coefficient of variation (%)", (d) => (100 * d.sd) / d.mean)],
          },
          note: missing.length ? `N is missing for ${missing.map((c) => c.head).join(", ")}: enter the number of values in the N column.` : undefined,
          reportSentence: cols
            .filter((c) => c.s)
            .map((c) => `${c.head}: mean ${fmt(c.s!.mean)} ± ${fmt(c.s!.sd)} (SD), n = ${c.s!.n}`)
            .join("; ") + ".",
        });
        return res;
      }
      const sets = dsList.map((i) => {
        if (t.kind === "column" || t.kind === "nested" || t.kind === "multivar") return S.clean(columnValues(t, i));
        const vals: number[] = [];
        if (t.kind === "xy") xyPoints(t, i).forEach((p) => vals.push(p.y));
        else groupedCells(t, [i]).forEach((row) => vals.push(...row[0]));
        return vals;
      });
      const ds = sets.map((v) => S.describe(v, conf));
      const mci = sets.map((v) => S.medianCI(v, conf));
      const line = (label: string, f: (d: S.Descriptive, k: number) => number) => [label, ...ds.map((d, k) => fmt(f(d, k)))];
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
            line(`Lower ${cl} CI of mean`, (d) => d.ciLower),
            line(`Upper ${cl} CI of mean`, (d) => d.ciUpper),
            line(`Lower ${cl} CI of median`, (_, k) => mci[k].lower),
            line(`Upper ${cl} CI of median`, (_, k) => mci[k].upper),
            ["Actual confidence level of the median CI", ...mci.map((m) => (Number.isFinite(m.actualConfidence) ? `${fmt(100 * m.actualConfidence, 4)}%` : "Too few values"))],
            line("Coefficient of variation (%)", (d) => d.cv),
            line("Geometric mean", (d) => d.geoMean),
            line("Geometric SD factor", (d) => d.geoSdFactor),
            line("Harmonic mean", (_, k) => S.harmonicMean(sets[k])),
            line("Trimmed mean (10% each end)", (d) => d.trimmedMean),
            line("Median absolute deviation (scaled)", (d) => d.mad),
            line("Skewness", (d) => d.skewness),
            line("Kurtosis (excess)", (d) => d.kurtosis),
            line("Sum", (d) => d.sum),
          ],
        },
        note: `The CI of the median is distribution-free (exact binomial method on order statistics); its actual coverage is at least ${cl}. Geometric and harmonic means need all values to be positive. The trimmed mean leaves out the lowest and highest 10% of values; the median absolute deviation is scaled by 1.4826 so it estimates the SD for normally distributed data.`,
        reportSentence: dsList.map((i, k) => `${dsTitle(t, i)}: mean ${fmt(ds[k].mean)} ± ${fmt(ds[k].sd)} (SD), median ${fmt(ds[k].median)} (IQR ${fmt(ds[k].q1)} to ${fmt(ds[k].q3)}), n = ${ds[k].n}`).join("; ") + ".",
      });
      return res;
    }

    case "ttest": {
      const a = o.a ?? 0;
      const b = o.b ?? 1;
      const conf = confOf(o);
      const alpha = alphaOf(o);
      const ciN = GK.ciName(o);
      /** Difference (B − A) under the null hypothesis; 0 unless the user sets one. */
      const delta = Number.isFinite(o.nullDiff) ? (o.nullDiff as number) : 0;
      // paired t test from summary data: mean and SD of the differences, number of pairs (entered as options)
      const pairedSummary = !!o.paired && summaryMode;
      const bad = pairedSummary ? null : pairProblem(t, a, b);
      if (bad) return empty(res.title, res.subtitle, bad);
      const nameA = dsTitle(t, a);
      const nameB = dsTitle(t, b);
      let r: S.TTestResult & Partial<{ meanDiff: number; sdDiff: number; pairingR: number; pairingP: number }>;
      let sa: ReturnType<typeof summarize> = null;
      let sb: ReturnType<typeof summarize> = null;
      if (pairedSummary) {
        const md = o.diffMean;
        const sdd = o.diffSd;
        const nn = o.diffN;
        if (md == null || sdd == null || nn == null || !(nn >= 2) || !(sdd >= 0))
          return empty(res.title, res.subtitle, "For a paired t test from summary data, enter the mean and SD of the differences (B - A) and the number of pairs in the analysis options.");
        const ps = S.pairedTTestSummary(md, sdd, Math.round(nn), { tails: o.tails, confidence: conf, nullDiff: delta });
        r = { test: ps.test, t: ps.t, df: ps.df, p: ps.p, meanA: NaN, meanB: NaN, difference: md, seDifference: ps.seDifference, ciLower: ps.ciLower, ciUpper: ps.ciUpper, r2: ps.r2, nA: ps.n, nB: ps.n, meanDiff: md, sdDiff: sdd, warning: ps.warning };
      } else if (summaryMode) {
        const noN = missingNMessage(t, [a, b]);
        if (noN) return empty(res.title, res.subtitle, noN);
        sa = summarize(t, a, 0);
        sb = summarize(t, b, 0);
        if (!sa || !sb) return empty(res.title, res.subtitle, "Enter Mean, SD and N in the first row.");
        r = S.unpairedTTestSummary(sa.mean, sa.sd, sa.n, sb.mean, sb.sd, sb.n, { welch: o.welch, tails: o.tails, confidence: conf, nullDiff: delta });
      } else if (o.paired) r = S.pairedTTest(columnValues(t, a), columnValues(t, b), { tails: o.tails, confidence: conf, nullDiff: delta });
      else r = S.unpairedTTest(columnValues(t, a), columnValues(t, b), { welch: o.welch, tails: o.tails, confidence: conf, nullDiff: delta });
      res.title = o.paired ? (pairedSummary ? "Paired t test (from summary data)" : "Paired t test") : o.welch ? "Unpaired t test with Welch's correction" : "Unpaired t test";
      if (r.warning) res.warning = "The data are essentially constant (no variation), so a t test is not possible.";
      res.sections.push({ title: "Table Analyzed", rows: [["Column A", nameA], ["vs.", "vs."], ["Column B", nameB]] });
      const main: ResultSection = {
        title: o.paired ? "Paired t test" : "Unpaired t test",
        rows: [
          ...pRowA(r.p, o),
          ["One- or two-tailed P value?", tailText(o.tails)],
          ...(delta !== 0 ? [["Hypothesized difference (B - A)", fmt(delta)] as [string, string]] : []),
          ["t, df", `t=${fmt(r.t)}, df=${fmt(r.df)}`],
          ...(o.paired ? [["Number of pairs", String(r.nA)] as [string, string]] : []),
        ],
      };
      res.sections.push(main);
      const rawA = summaryMode ? [] : S.clean(columnValues(t, a));
      const rawB = summaryMode ? [] : S.clean(columnValues(t, b));
      const testName = o.paired ? "paired t test" : o.welch ? "Welch's t test" : "unpaired t test";
      const stat = `${testName}, t(${fmt(r.df)}) = ${fmt(Math.abs(r.t))}, ${GK.pText(r.p)}`;
      if (o.paired) {
        res.sections.push({
          title: "How big is the difference?",
          rows: [
            ["Mean of differences (B - A)", fmt(r.meanDiff)],
            ["SD of differences", fmt(r.sdDiff)],
            ["SEM of differences", fmt(r.seDifference)],
            [`${ciN} of the mean difference`, fmtCI(r.ciLower, r.ciUpper)],
            ["R squared (partial eta squared)", fmt(r.r2)],
          ],
        });
        const e = pairedSummary ? S.cohensDPairedSummary(r.meanDiff ?? NaN, r.sdDiff ?? NaN, r.nA, { confidence: conf }) : S.cohensDPaired(columnValues(t, a), columnValues(t, b), conf);
        res.sections.push({
          title: "Effect size",
          rows: [
            [`Cohen's dz (mean / SD of differences), ${ciN}`, `${fmt(e.d)}  (${fmtCI(e.dCI[0], e.dCI[1])})`],
            [`Hedges' gz (bias corrected), ${ciN}`, `${fmt(e.g)}  (${fmtCI(e.gCI[0], e.gCI[1])})`],
            ...(e.dav != null ? ([["Cohen's d_av (mean difference / average SD)", fmt(e.dav)], ["Hedges' g_av", fmt(e.gav)]] as Array<[string, string]>) : []),
            ["Magnitude (|dz|)", GK.magnitudeText(e.d)],
          ],
        });
        if (!pairedSummary)
          res.sections.push({
            title: "How effective was the pairing?",
            rows: [
              ["Correlation coefficient (r)", fmt(r.pairingR)],
              ["P value (one tailed)", formatP(r.pairingP!)],
              [`Was the pairing significantly effective (α = ${fmt(alpha)})?`, (r.pairingP ?? 1) < alpha ? "Yes" : "No"],
            ],
          });
        main.reportSentence = `The mean difference ${nameB} − ${nameA} was ${fmt(r.meanDiff)} (${ciN} ${fmtCI(r.ciLower, r.ciUpper)}, n = ${r.nA} pairs); ${stat}, Cohen's dz = ${fmt(e.d)} [${ciN} ${fmtCI(e.dCI[0], e.dCI[1])}].`;
        if (pairedSummary) res.assumptions = [{ name: "Normality of the differences", ok: null, detail: "Can't be checked from summary data." }];
        else {
          const pr: number[] = [];
          const ca = columnValues(t, a);
          const cb = columnValues(t, b);
          for (let i = 0; i < Math.min(ca.length, cb.length); i++) if (ca[i] != null && cb[i] != null) pr.push(cb[i]! - ca[i]!);
          res.assumptions = [GK.normalityCheck([{ label: "the differences", values: pr }], alpha, "Normality of the differences (B - A)")];
        }
      } else {
        res.sections.push({
          title: "How big is the difference?",
          rows: [
            [`Mean of ${nameA}`, fmt(r.meanA)],
            [`Mean of ${nameB}`, fmt(r.meanB)],
            ["Difference between means (B - A) ± SEM", `${fmt(r.difference)} ± ${fmt(r.seDifference)}`],
            [ciN, fmtCI(r.ciLower, r.ciUpper)],
            ["R squared (eta squared)", fmt(r.r2)],
          ],
        });
        const e = summaryMode ? S.cohensDUnpairedSummary(sa!.mean, sa!.sd, sa!.n, sb!.mean, sb!.sd, sb!.n, conf) : S.cohensDUnpaired(rawA, rawB, conf);
        const sdA = summaryMode ? sa!.sd : Math.sqrt(S.variance(rawA));
        res.sections.push({
          title: "Effect size",
          rows: [
            [`Cohen's d (B - A) / pooled SD, ${ciN}`, `${fmt(e.d)}  (${fmtCI(e.dCI[0], e.dCI[1])})`],
            [`Hedges' g (bias corrected), ${ciN}`, `${fmt(e.g)}  (${fmtCI(e.gCI[0], e.gCI[1])})`],
            [`Glass's delta (SD of ${nameA})`, fmt((r.meanB - r.meanA) / sdA)],
            ["Magnitude (|d|)", GK.magnitudeText(e.d)],
          ],
        });
        if (r.fTest)
          res.sections.push({
            title: "F test to compare variances",
            rows: [
              ["F, DFn, Dfd", `${fmt(r.fTest.f)}, ${r.fTest.dfn}, ${r.fTest.dfd}`],
              ["P value", formatP(r.fTest.p)],
              [`Significantly different (P < ${fmt(alpha)})?`, sigText(r.fTest.p, alpha)],
            ],
          });
        const desc = (s: ReturnType<typeof summarize>, raw: number[]) => (summaryMode ? `${fmt(s!.mean)} ± ${fmt(s!.sd)}, n = ${s!.n}` : GK.meanSdText(raw));
        const verb = !(r.p < alpha) ? "did not differ significantly from" : r.meanB > r.meanA ? "was higher than" : "was lower than";
        main.reportSentence = `The mean of ${nameB} (${desc(sb, rawB)}) ${verb} ${nameA} (${desc(sa, rawA)}); ${stat}, Hedges' g = ${fmt(e.g)} [${ciN} ${fmtCI(e.gCI[0], e.gCI[1])}].`;
        res.assumptions = summaryMode
          ? [{ name: "Normality of each group", ok: null, detail: "Can't be checked from summary data." }]
          : [
              GK.normalityCheck([{ label: nameA, values: rawA }, { label: nameB, values: rawB }], alpha),
              o.welch ? { name: "Equal standard deviations", ok: true, detail: "Not required: Welch's correction does not assume equal SDs." } : GK.equalSdCheck([rawA, rawB], alpha),
            ];
      }
      res.brackets.push({ keyA: String(a), keyB: String(b), p: r.p, label: `${nameA} vs. ${nameB}` });
      return res;
    }

    case "mannwhitney": {
      const a = o.a ?? 0;
      const b = o.b ?? 1;
      if (summaryMode) return empty(res.title, res.subtitle, "Nonparametric tests require raw replicate values.");
      const bad = pairProblem(t, a, b);
      if (bad) return empty(res.title, res.subtitle, bad);
      const conf = confOf(o);
      const ciN = GK.ciName(o);
      const r = S.mannWhitney(columnValues(t, a), columnValues(t, b), { tails: o.tails });
      const rb = S.rankBiserialUnpaired(r.rankSumA, r.nA, r.nB, conf);
      res.sections.push({ title: "Table Analyzed", rows: [["Column A", dsTitle(t, a)], ["Column B", dsTitle(t, b)]] });
      res.sections.push({
        title: "Mann Whitney test",
        rows: [...pRowA(r.p, o), ["Exact or approximate P value?", r.exact ? "Exact" : "Approximate"], ["One- or two-tailed P value?", tailText(o.tails)], ["Sum of ranks in column A,B", `${fmt(r.rankSumA)} , ${fmt(r.rankSumB)}`], ["Mann-Whitney U", fmt(r.U)]],
        reportSentence: `The median of ${dsTitle(t, b)} (${fmt(r.medianB)}, n = ${r.nB}) ${!(r.p < alphaOf(o)) ? "did not differ significantly from" : r.medianB > r.medianA ? "was higher than" : "was lower than"} ${dsTitle(t, a)} (${fmt(r.medianA)}, n = ${r.nA}); Mann-Whitney U = ${fmt(r.U)}, ${GK.pText(r.p)}, rank-biserial r = ${fmt(rb.r)} [${ciN} ${fmtCI(rb.ci[0], rb.ci[1])}].`,
      });
      res.sections.push({
        title: "Difference between medians",
        rows: [
          [`Median of ${dsTitle(t, a)}, n=${r.nA}`, fmt(r.medianA)],
          [`Median of ${dsTitle(t, b)}, n=${r.nB}`, fmt(r.medianB)],
          ["Difference: Actual", fmt(r.medianB - r.medianA)],
          ["Difference: Hodges-Lehmann", fmt(r.hodgesLehmann)],
        ],
      });
      res.sections.push({
        title: "Effect size",
        rows: [
          [`Rank-biserial correlation r (B vs. A), ${ciN}`, `${fmt(rb.r)}  (${fmtCI(rb.ci[0], rb.ci[1])})`],
          ["Interpretation", "r > 0: values in B tend to be larger; r = ±1: complete separation."],
        ],
      });
      res.assumptions = [{ name: "Independent samples", ok: null, detail: "The Mann-Whitney test assumes the two groups are independent. It does not assume normality; to compare medians, the two distributions should have similar shapes." }];
      res.brackets.push({ keyA: String(a), keyB: String(b), p: r.p, label: `${dsTitle(t, a)} vs. ${dsTitle(t, b)}` });
      return res;
    }

    case "wilcoxon": {
      const a = o.a ?? 0;
      const b = o.b ?? 1;
      if (summaryMode) return empty(res.title, res.subtitle, "Nonparametric tests require raw replicate values.");
      const bad = pairProblem(t, a, b);
      if (bad) return empty(res.title, res.subtitle, bad);
      const conf = confOf(o);
      const ciN = GK.ciName(o);
      const r = S.wilcoxonMatchedPairs(columnValues(t, a), columnValues(t, b), { tails: o.tails });
      const rb = r.nPairs > 0 ? S.rankBiserialPaired(r.sumPositive, r.sumNegative, r.nPairs, conf) : null;
      res.sections.push({ title: "Table Analyzed", rows: [["Column A", dsTitle(t, a)], ["Column B", dsTitle(t, b)]] });
      res.sections.push({
        title: "Wilcoxon matched-pairs signed rank test",
        rows: [
          ...pRowA(r.p, o),
          ["Exact or estimate?", r.exact ? "Exact" : "Estimate"],
          ["One- or two-tailed P value?", tailText(o.tails)],
          ["Sum of positive, negative ranks", `${fmt(r.sumPositive)} , ${fmt(r.sumNegative)}`],
          ["Sum of signed ranks (W)", fmt(r.W)],
          ["Number of pairs", String(r.nPairs + r.nZero)],
          ["Number of pairs with zero difference (excluded)", String(r.nZero)],
          ["Median of differences", fmt(r.medianDiff)],
        ],
        reportSentence: `The median difference ${dsTitle(t, b)} − ${dsTitle(t, a)} was ${fmt(r.medianDiff)} (n = ${r.nPairs + r.nZero} pairs); Wilcoxon matched-pairs signed rank test, W = ${fmt(r.W)}, ${GK.pText(r.p)}${rb ? `, matched-pairs rank-biserial r = ${fmt(rb.r)} [${ciN} ${fmtCI(rb.ci[0], rb.ci[1])}]` : ""}.`,
      });
      if (rb)
        res.sections.push({
          title: "Effect size",
          rows: [
            [`Matched-pairs rank-biserial correlation r, ${ciN}`, `${fmt(rb.r)}  (${fmtCI(rb.ci[0], rb.ci[1])})`],
            ["Interpretation", "r > 0: B tends to be larger than A within pairs; r = ±1: every difference has the same sign."],
          ],
        });
      res.assumptions = [{ name: "Symmetric differences", ok: null, detail: "The Wilcoxon test assumes the differences (B - A) are distributed symmetrically around their median; it does not assume normality." }];
      res.brackets.push({ keyA: String(a), keyB: String(b), p: r.p, label: `${dsTitle(t, a)} vs. ${dsTitle(t, b)}` });
      return res;
    }

    case "oneway":
    case "rmanova": {
      if (dsList.length < 2) return empty(res.title, res.subtitle, "Select at least two data sets with values.");
      const labels = dsList.map((i) => dsTitle(t, i));
      const conf = confOf(o);
      const alpha = alphaOf(o);
      const postHoc = spec.type === "rmanova" && (o.postHoc === "gameshowell" || o.postHoc === "dunnettt3" || o.postHoc === "scheffe") ? "tukey" : o.postHoc ?? "tukey";
      const controlLocal = Math.max(0, dsList.indexOf(o.control ?? dsList[0]));
      const controlNote =
        postHoc === "dunnett" && o.control != null && !dsList.includes(o.control)
          ? `The chosen control (${o.control < t.datasets.length ? dsTitle(t, o.control) : "a removed data set"}) is not part of this analysis${o.control < t.datasets.length && !dsHasValues(t, o.control) ? " (it has no values)" : ""}, so ${labels[controlLocal]} was used as the control instead.`
          : undefined;
      if (summaryMode) {
        const noN = missingNMessage(t, dsList);
        if (noN) return empty(res.title, res.subtitle, noN);
      }
      let comparisons: S.Comparison[] = [];
      let usedMixed = false;
      let main: ResultSection | null = null;
      if (spec.type === "oneway") {
        const raws = summaryMode ? [] : dsList.map((i) => S.clean(columnValues(t, i)));
        const sums = summaryMode
          ? dsList.map((i) => {
              const s = summarize(t, i, 0);
              return { mean: s?.mean ?? NaN, sd: s?.sd ?? NaN, n: s?.n ?? 0 };
            })
          : raws.map((v) => ({ mean: S.mean(v), sd: Math.sqrt(S.variance(v)), n: v.length }));
        const r = summaryMode
          ? S.oneWayAnovaSummary(sums, { postHoc: fastPostHoc(postHoc), control: controlLocal, labels, alpha: 1 - conf })
          : S.oneWayAnova(dsList.map((i) => columnValues(t, i)), { postHoc: fastPostHoc(postHoc), control: controlLocal, labels, alpha: 1 - conf });
        res.title = "Ordinary one-way ANOVA";
        const es = S.anovaEffectSizes([{ source: "Treatment", ss: r.table[0]?.ss ?? NaN, df: r.dfBetween }], { ss: r.table[1]?.ss ?? NaN, df: r.dfWithin })[0];
        main = {
          title: "ANOVA summary",
          rows: [["F", fmt(r.f)], ["F (DFn, DFd)", `${fmt(r.f)} (${r.dfBetween}, ${r.dfWithin})`], ...pRowA(r.p, o), ["R squared", fmt(r.r2)]],
          reportSentence: `${r.p < alpha ? "The means of the" : "There was no significant difference among the means of the"} ${dsList.length} groups${r.p < alpha ? " differed significantly" : ""}; ordinary one-way ANOVA, F(${r.dfBetween}, ${r.dfWithin}) = ${fmt(r.f)}, ${GK.pText(r.p)}, η² = ${fmt(es.eta2)}, ω² = ${fmt(Math.max(0, es.omega2))}.`,
        };
        res.sections.push(main);
        const fk = summaryMode ? null : S.flignerKilleen(raws);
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
              ...(fk && Number.isFinite(fk.chi2)
                ? ([
                    ["Fligner-Killeen test (rank based, robust to non-normal data)", `χ² (${fk.df}) = ${fmt(fk.chi2)}`],
                    ["P value", formatP(fk.p)],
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
        res.sections.push({
          title: "Effect size",
          rows: [
            ["Eta squared (η²)", fmt(es.eta2)],
            ["Omega squared (ω², less biased)", fmt(Math.max(0, es.omega2))],
            ["Cohen's f", fmt(Math.sqrt(r.r2 / (1 - r.r2)))],
          ],
          note: es.omega2 < 0 ? "ω² was negative (the effect is smaller than expected by chance) and is shown as 0." : undefined,
        });
        if (o.trend) {
          if (dsList.length < 3) res.sections.push({ title: "Test for linear trend", note: "The test for linear trend needs at least three groups." });
          else {
            const lt = S.linearTrendTest(sums);
            res.sections.push({
              title: "Test for linear trend",
              rows: [
                ["Slope (change in mean per column, left to right)", fmt(lt.slope)],
                ["R squared (fraction of total variation)", fmt(lt.r2)],
                ["F (1, DFd)", `${fmt(lt.f)} (1, ${lt.df})`],
                ...pRowA(lt.p, o),
                ["Departure from linearity: F (DFn, DFd)", lt.dfNonlinear > 0 ? `${fmt(lt.fNonlinear)} (${lt.dfNonlinear}, ${lt.df})` : "—"],
                ["Departure from linearity: P value", formatP(lt.pNonlinear)],
              ],
              note: "The columns are scored 1, 2, 3, … in the order they were selected; the test asks whether the means increase or decrease steadily from left to right.",
              reportSentence: `There was ${lt.p < alpha ? "a significant" : "no significant"} linear trend across the ${dsList.length} ordered groups (slope ${fmt(lt.slope)} per group; F(1, ${lt.df}) = ${fmt(lt.f)}, ${GK.pText(lt.p)}).`,
            });
          }
        }
        comparisons = postHoc === "tukey" ? tukeyComparisons(r.means, r.ns, r.mse, r.dfWithin, labels, { conf }) : r.comparisons;
        if (postHoc === "holm") comparisons = S.holmSidakComparisons(r.means, r.ns, r.mse, r.dfWithin, labels, { alpha });
        if (postHoc === "gameshowell") {
          if (summaryMode) res.sections.push({ title: "Games-Howell", note: "Games-Howell comparisons require raw replicate values." });
          else comparisons = S.gamesHowell(raws, labels, 1 - conf);
        }
        if (postHoc === "dunnettt3") comparisons = S.dunnettT3(sums, labels, 1 - conf);
        res.assumptions = summaryMode
          ? [{ name: "Normality of each group", ok: null, detail: "Can't be checked from summary data." }]
          : [
              GK.normalityCheck(raws.map((v, k) => ({ label: labels[k], values: v })), alpha),
              GK.equalSdCheck(raws, alpha, "Consider Welch's ANOVA (above) with Games-Howell or Dunnett's T3 comparisons."),
            ];
      } else {
        if (summaryMode) return empty(res.title, res.subtitle, "Repeated measures ANOVA requires raw values.");
        const cols = dsList.map((i) => columnValues(t, i));
        const mixed = rmMixedIfMissing(cols, labels, postHoc, controlLocal, res, conf, alpha);
        usedMixed = !!mixed;
        if (mixed) {
          comparisons = mixed;
          res.assumptions = [{ name: "Sphericity", ok: null, detail: "Not needed: the mixed-effects model fit with missing values does not use the sphericity correction." }];
        } else {
          const r = S.repeatedMeasuresAnovaSphericity(cols);
          const sph = dsList.length > 2 ? r.sphericity : null;
          const mode = o.sphericity ?? "none";
          const useGG = mode === "gg" || (mode === "auto" && !!sph && sph.mauchlyP < alpha);
          const useHF = mode === "hf";
          const dfT = dsList.length - 1;
          const chosen = sph && useGG ? r.geisserGreenhouse : sph && useHF ? r.huynhFeldt : null;
          const pMain = chosen ? chosen.p : r.p;
          const corrName = chosen ? (useGG ? "Geisser-Greenhouse" : "Huynh-Feldt") : "";
          res.title = "Repeated measures one-way ANOVA";
          const ssT = r.table[0].ss;
          const ssR = r.table[2].ss;
          const partialEta = ssT / (ssT + ssR);
          main = {
            title: "Repeated measures ANOVA summary",
            rows: [
              ["F (DFn, DFd)", chosen ? `${fmt(r.f)} (${fmt(chosen.df1)}, ${fmt(chosen.df2)})` : `${fmt(r.f)} (${dfT}, ${r.df})`],
              ...pRowA(pMain, o),
              ["Sphericity correction", chosen ? `${corrName} (epsilon = ${fmt(chosen.epsilon)})` : sph ? "None (sphericity assumed)" : "Not needed (two treatments)"],
              ["Number of complete subjects", String(r.n)],
              ["Partial eta squared (η²p)", fmt(partialEta)],
            ],
            reportSentence: `The ${dsList.length} repeated treatments ${pMain < alpha ? "differed significantly" : "did not differ significantly"}; repeated-measures one-way ANOVA${chosen ? ` with the ${corrName} correction` : ""}, F(${fmt(chosen ? chosen.df1 : dfT)}, ${fmt(chosen ? chosen.df2 : r.df)}) = ${fmt(r.f)}, ${GK.pText(pMain)}, partial η² = ${fmt(partialEta)}, n = ${r.n} subjects.`,
          };
          res.sections.push(main);
          if (sph)
            res.sections.push({
              title: "Sphericity",
              rows: [
                ["Mauchly's W", fmt(sph.mauchlyW)],
                ["Chi-square, df", `${fmt(sph.chi2)}, ${sph.chi2Df}`],
                ["P value (Mauchly)", formatP(sph.mauchlyP)],
                ["Geisser-Greenhouse epsilon", fmt(sph.ggEpsilon)],
                ["Huynh-Feldt epsilon", `${fmt(sph.hfEpsilon)}${sph.hfEpsilon > 1 ? " (capped at 1 for the correction)" : ""}`],
                ["Lower-bound epsilon", fmt(sph.lowerBoundEpsilon)],
                ["Geisser-Greenhouse corrected P", formatP(r.geisserGreenhouse.p)],
                ["Huynh-Feldt corrected P", formatP(r.huynhFeldt.p)],
              ],
              note: "Epsilon = 1 means the variances of all differences between treatments are equal (sphericity). The corrected P values multiply both degrees of freedom by epsilon.",
            });
          res.sections.push(anovaTable(r.table));
          comparisons =
            postHoc === "holm"
              ? S.holmSidakComparisons(r.colMeans, r.colMeans.map(() => r.n), r.mse, r.df, labels, { alpha })
              : pooledComparisons(r.colMeans, r.colMeans.map(() => r.n), r.mse, r.df, labels, basicPostHoc(postHoc), { control: controlLocal, conf });
          // residuals (subject × treatment) of the complete rows, for the normality check
          const rowsC: number[][] = [];
          for (let i = 0; i < Math.min(...cols.map((c) => c.length)); i++) {
            const row = cols.map((c) => c[i]);
            if (row.every((v) => v != null)) rowsC.push(row as number[]);
          }
          const g = S.mean(rowsC.flat());
          const cm = dsList.map((_, j) => S.mean(rowsC.map((row) => row[j])));
          const resid = rowsC.flatMap((row) => row.map((v, j) => v - S.mean(row) - cm[j] + g));
          res.assumptions = [GK.sphericityCheck(sph, alpha), GK.normalityCheck([{ label: "the residuals", values: resid }], alpha, "Normality of the residuals")];
        }
      }
      if (comparisons.length) {
        const tbl = comparisonTable(comparisons, postHoc, o);
        if (usedMixed && postHoc === "dunnett") {
          tbl.title = "Comparisons with the control (Šídák-adjusted)";
          tbl.note = [tbl.note, "With missing values the mixed-effects model compares each group with the control using Šídák's correction, a close, slightly conservative stand-in for Dunnett's test."].filter(Boolean).join(" ");
        }
        if (controlNote) tbl.note = [controlNote, tbl.note].filter(Boolean).join(" ");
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
      if (dsList.length < 2) return empty(res.title, res.subtitle, `${spec.type === "friedman" ? "The Friedman" : "The Kruskal-Wallis"} test needs at least two data sets with values.`);
      const cols = dsList.map((i) => columnValues(t, i));
      const alpha = alphaOf(o);
      const correction = o.dunnCorrection ?? "bonferroni";
      const toControl = o.dunnCompare === "control";
      const controlLocal = Math.max(0, dsList.indexOf(o.control ?? dsList[0]));
      const dunnOpts = { correction, alpha, ...(toControl ? { control: controlLocal } : {}) };
      const dunnTable = (cmp: S.DunnTestComparison[]): ResultSection => ({
        title: `Dunn's multiple comparisons test (${GK.DUNN_LABEL[correction]}${toControl ? `, vs. ${dsTitle(t, dsList[controlLocal])}` : ", all pairs"})`,
        table: {
          headers: ["Comparison", "Mean rank diff.", "Z", "Unadjusted P", `Significant (α = ${fmt(alpha)})?`, "Summary", "Adjusted P Value"],
          rows: cmp.map((d) => [`${dsTitle(t, dsList[d.a])} vs. ${dsTitle(t, dsList[d.b])}`, fmt(d.meanRankDiff), fmt(Math.abs(d.z)), formatP(d.p), sigText(d.pAdjusted, alpha), stars(d.pAdjusted), formatP(d.pAdjusted)]),
        },
      });
      const pushBrackets = (cmp: S.DunnTestComparison[]) =>
        cmp.forEach((d) => res.brackets.push({ keyA: String(dsList[d.a]), keyB: String(dsList[d.b]), p: d.pAdjusted, label: `${dsTitle(t, dsList[d.a])} vs. ${dsTitle(t, dsList[d.b])}` }));
      if (spec.type === "friedman") {
        const r = S.friedman(cols);
        if (r.n < 2) return empty(res.title, res.subtitle, `The Friedman test needs at least two rows (subjects) with a value in every data set; ${r.n} found.`);
        const k = dsList.length;
        const kendallW = r.Q / (r.n * (k - 1));
        res.sections.push({
          title: "Friedman test",
          rows: [...pRowA(r.p, o), ["Friedman statistic", fmt(r.Q)], ["Number of treatments (columns)", String(k)], ["Number of subjects (rows)", String(r.n)], ["Kendall's W (effect size)", fmt(kendallW)]],
          reportSentence: `The ${k} repeated treatments ${r.p < alpha ? "differed significantly" : "did not differ significantly"}; Friedman test, χ²(${k - 1}) = ${fmt(r.Q)}, ${GK.pText(r.p)}, Kendall's W = ${fmt(kendallW)}, n = ${r.n} subjects.`,
        });
        res.sections.push({ title: "Rank sums", table: { headers: ["Data set", "Sum of ranks", "Mean rank"], rows: dsList.map((i, kk) => [dsTitle(t, i), fmt(r.rankSums[kk]), fmt(r.rankSums[kk] / r.n)]) } });
        if (k > 2) {
          const dn = S.dunnAfterFriedman(cols, dunnOpts);
          res.sections.push(dunnTable(dn.comparisons));
          pushBrackets(dn.comparisons);
        }
        res.assumptions = [{ name: "Matched subjects", ok: null, detail: "Each row must be one subject (or matched set) measured under every treatment; rows with a missing value are left out." }];
        return res;
      }
      const r = S.kruskalWallis(cols);
      const N = r.ns.reduce((s, n) => s + n, 0);
      const eps2 = r.H / (N - 1);
      res.sections.push({
        title: "Kruskal-Wallis test",
        rows: [...pRowA(r.p, o), ["Exact or approximate P value?", "Approximate"], ["Kruskal-Wallis statistic", fmt(r.H)], ["Number of groups", String(dsList.length)], ["Epsilon squared (ε², effect size)", fmt(eps2)]],
        reportSentence: `The distributions of the ${dsList.length} groups ${r.p < alpha ? "differed significantly" : "did not differ significantly"}; Kruskal-Wallis test, H(${r.df}) = ${fmt(r.H)}, ${GK.pText(r.p)}, ε² = ${fmt(eps2)}, N = ${N}.`,
      });
      res.sections.push({ title: "Data summary", table: { headers: ["Data set", "N", "Median", "Mean rank"], rows: dsList.map((i, k) => [dsTitle(t, i), String(r.ns[k]), fmt(r.medians[k]), fmt(r.meanRanks[k])]) } });
      if (o.trend && dsList.length >= 3) {
        const jt = S.jonckheereTerpstra(cols);
        res.sections.push({
          title: "Jonckheere-Terpstra test for an ordered trend",
          rows: [
            ["J statistic (expected if no trend)", `${fmt(jt.J)} (${fmt(jt.mean)})`],
            ["z", fmt(jt.z)],
            ["P value (two-tailed)", formatP(jt.p)],
            ["Direction", jt.z > 0 ? "Values increase from left to right" : jt.z < 0 ? "Values decrease from left to right" : "No trend"],
            [`Significant trend (α = ${fmt(alpha)})?`, jt.p < alpha ? "Yes" : "No"],
          ],
          note: "The groups are taken in the order they were selected. The test asks whether values tend to rise (or fall) steadily across that order, which is more powerful than the Kruskal-Wallis test when the groups have a natural order such as dose. Normal approximation with a correction for ties.",
          reportSentence: `Values ${jt.z > 0 ? "increased" : "decreased"} across the ${dsList.length} ordered groups${jt.p < alpha ? "" : " but the trend was not significant"} (Jonckheere-Terpstra test, J = ${fmt(jt.J)}, z = ${fmt(jt.z)}, ${GK.pText(jt.p)}).`,
        });
      }
      if (o.medianTest) {
        const md = S.moodMedianTest(cols);
        res.sections.push({
          title: "Mood's median test",
          table: {
            headers: ["Data set", "Above the overall median", "At or below"],
            rows: dsList.map((i, k) => [dsTitle(t, i), String(md.above[k]), String(md.notAbove[k])]),
          },
        });
        res.sections.push({
          title: "Mood's median test: result",
          rows: [["Overall median", fmt(md.median)], ["Chi-square (df)", `${fmt(md.chi2)} (${md.df})`], ...pRowA(md.p, o)],
          note: "Compares the share of each group above the pooled median. Less powerful than the Kruskal-Wallis test, but it compares medians directly and tolerates very different spreads. Chi-square approximation; check that the counts are not too small.",
        });
      }
      const dn = S.dunnAfterKruskal(cols, dunnOpts);
      res.sections.push(dunnTable(dn.comparisons));
      pushBrackets(dn.comparisons);
      res.assumptions = [{ name: "Independent samples", ok: null, detail: "The Kruskal-Wallis test assumes independent groups. It does not assume normality; to compare medians, the distributions should have similar shapes." }];
      return res;
    }

    case "twoway": {
      if (summaryMode && o.repeated) return empty(res.title, res.subtitle, "Repeated measures need raw values (one subcolumn per subject).");
      if (o.repeated) return twoWayRepeated(t, dsList, o, res);
      const conf = confOf(o);
      const alpha = alphaOf(o);
      // rows with no values at all (e.g. a titled but empty "Row 3") are not part of the design
      const allCells = summaryMode ? [] : groupedCells(t, dsList);
      const keptRows = summaryMode
        ? Array.from({ length: usedRows(t) }, (_, r) => (dsList.some((i) => usable(t, i, 0, r) != null) ? r : -1)).filter((r) => r >= 0)
        : allCells.map((row, r) => (row.some((c) => c.length > 0) ? r : -1)).filter((r) => r >= 0);
      const cells = keptRows.map((r) => allCells[r]);
      const nRows = keptRows.length;
      const rowLabels = keptRows.map((r) => factorRowLabel(t, r));
      const colLabels = dsList.map((i) => dsTitle(t, i));
      if (nRows < 2 || colLabels.length < 2) return empty(res.title, res.subtitle, "Two-way ANOVA needs at least two rows and two data sets with values.");
      const twOpts = { rowLabels, colLabels, postHoc: basicPostHoc(o.postHoc ?? "sidak"), compare: o.compare ?? "withinRows", alpha: 1 - conf };
      let r: S.TwoWayAnovaResult;
      if (summaryMode) {
        for (const r0 of keptRows) {
          const noN = missingNMessage(t, dsList, r0);
          if (noN) return empty(res.title, res.subtitle, noN);
        }
        const sumCells = keptRows.map((r0) => dsList.map((i) => summarize(t, i, r0)));
        const emptyS = sumCells.flatMap((row, ri) => row.map((c, k) => (c ? null : `${rowLabels[ri]} × ${colLabels[k]}`))).find((x) => x);
        if (emptyS) return empty(res.title, res.subtitle, `Every row × data set cell needs a mean, SD and N; ${emptyS} is empty.`);
        r = S.twoWayAnovaSummary(sumCells.map((row) => row.map((c) => ({ mean: c!.mean, sd: c!.sd, n: c!.n }))), twOpts);
      } else {
        const emptyCell = cells.flatMap((row, ri) => row.map((c, k) => (c.length ? null : `${rowLabels[ri]} × ${colLabels[k]}`))).find((x) => x);
        if (emptyCell) return empty(res.title, res.subtitle, `Every row × data set cell needs at least one value; ${emptyCell} is empty. Fill it in, or exclude that row or data set.`);
        r = S.twoWayAnova(cells, twOpts);
      }
      // with one value per cell (no replicates) the stats routine fits the additive (no-interaction) model
      const additive = !!r.additive;
      res.title = (additive ? "Two-way ANOVA (additive model, no interaction)" : "Two-way ANOVA") + (summaryMode ? " from mean, SD and N" : "");
      const effects = [r.interaction, r.rowFactor, r.columnFactor].filter((row): row is S.AnovaRow => !!row && !(additive && row === r.interaction && row.p === undefined));
      const es = S.anovaEffectSizes(effects.map((e) => ({ source: e.source, ss: e.ss, df: e.df })), { ss: r.residual.ss, df: r.residual.df });
      const dfRes = r.residual.df;
      // factor names given in the options, else generic ones
      const rowF = o.factorNames?.[0]?.trim() || "Row factor";
      const colF = o.factorNames?.[1]?.trim() || "Column factor";
      const srcName = (src: string) => (src === "Row Factor" ? rowF : src === "Column Factor" ? colF : src);
      const srcLower = (src: string) => (["Interaction", "Row factor", "Column factor"].includes(srcName(src)) ? srcName(src).toLowerCase() : srcName(src));
      res.sections.push({
        title: "Source of Variation",
        table: {
          headers: ["Source of Variation", "% of total variation", "P value", "P value summary", `Significant (α = ${fmt(alpha)})?`, "F (DFn, DFd)", "Partial η²"],
          rows: effects.map((row, k) => [srcName(row.source), fmt(row.percentVariation), row.p === undefined ? "—" : formatP(row.p), row.p === undefined ? "" : stars(row.p), row.p === undefined ? "" : sigText(row.p, alpha), row.f === undefined ? "—" : `${fmt(row.f)} (${row.df}, ${dfRes})`, fmt(es[k].partialEta2)]),
        },
        note: [additive ? "No replicates: interaction not tested (additive model)." : "", summaryMode ? "Computed from the mean, SD and N of each cell; the results equal those from the raw data." : ""].filter(Boolean).join(" ") || undefined,
        reportSentence:
          "Two-way ANOVA: " +
          effects
            .map((e, k) => (e.p === undefined ? "" : `${srcLower(e.source)} F(${e.df}, ${dfRes}) = ${fmt(e.f)}, ${GK.pText(e.p)}, partial η² = ${fmt(es[k].partialEta2)}`))
            .filter(Boolean)
            .join("; ") +
          ".",
      });
      res.sections.push(anovaTable((additive ? r.table.filter((row) => row !== r.interaction) : r.table).map((row) => ({ ...row, source: srcName(row.source) }))));
      res.sections.push({
        title: "Data summary",
        rows: [
          [`Number of columns (${colF})`, String(colLabels.length)],
          [`Number of rows (${rowF})`, String(nRows)],
          ["Number of values", String(r.cellNs.flat().reduce((a, b) => a + b, 0))],
          ["Design", r.balanced ? "Balanced" : "Unbalanced (Type III sums of squares)"],
        ],
      });
      if (summaryMode) res.assumptions = [{ name: "Normality of the residuals", ok: null, detail: "Can't be checked from summary data." }];
      else {
        const resid = cells.flatMap((row) => row.flatMap((c) => c.map((v) => v - S.mean(c))));
        const flatCells = cells.flat();
        res.assumptions = [
          GK.normalityCheck([{ label: "the residuals", values: resid }], alpha, "Normality of the residuals"),
          flatCells.every((c) => c.length >= 2) ? GK.equalSdCheck(flatCells, alpha, "The ANOVA is fairly robust to this with equal sample sizes; consider transforming the data.") : { name: "Equal standard deviations (Brown-Forsythe)", ok: null, detail: "Needs at least two values in every cell." },
        ];
      }
      if (r.comparisons.length) {
        res.sections.push(comparisonTable(r.comparisons, o.postHoc ?? "sidak", o));
        r.comparisons.forEach((c) => {
          if (!c.keyA || !c.keyB || c.keyA.includes("*") || c.keyB.includes("*")) return;
          const [ra, ca] = c.keyA.split(":").map(Number);
          const [rb, cb] = c.keyB.split(":").map(Number);
          res.brackets.push({ keyA: `${keptRows[ra]}:${dsList[ca]}`, keyB: `${keptRows[rb]}:${dsList[cb]}`, p: c.pAdjusted, label: `${c.family ? c.family + ": " : ""}${c.labelA} vs. ${c.labelB}` });
        });
      }
      return res;
    }

    case "correlation":
      return runCorrelation(spec, t, res, dsList);

    case "linreg":
      return runLinreg(spec, t, res, dsList);

    case "nonlin":
      return runNonlin(spec, t, res, dsList);

    case "contingency":
      return runContingency(spec, t, res.title);

    case "survival":
      return runSurvival(spec, t, res.title);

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
        const nci = GK.tCrit(confOf(o), d.df) * d.se;
        res.sections.push({
          title: "Nested comparison",
          rows: [...pRowA(d.p, o), ["t, df", `t=${fmt(Math.abs(d.t))}, df=${fmt(d.df)}`], ["Method", "Mixed-effects model (REML); subcolumns are a random factor"]],
          reportSentence: `The mean of ${labels[1]} (${fmt(r.means[1].estimate)}) ${!(d.p < alphaOf(o)) ? "did not differ significantly from" : d.estimate > 0 ? "was higher than" : "was lower than"} ${labels[0]} (${fmt(r.means[0].estimate)}); difference ${fmt(d.estimate)} (${GK.ciName(o)} ${fmtCI(d.estimate - nci, d.estimate + nci)}), nested t test (mixed-effects model with subcolumns as a random factor), t(${fmt(d.df)}) = ${fmt(Math.abs(d.t))}, ${GK.pText(d.p)}.`,
        });
        res.sections.push({
          title: "How big is the difference?",
          rows: [
            [`Mean of ${labels[0]}`, fmt(r.means[0].estimate)],
            [`Mean of ${labels[1]}`, fmt(r.means[1].estimate)],
            ["Difference between means (B - A) ± SE", `${fmt(d.estimate)} ± ${fmt(d.se)}`],
            [GK.ciName(o), fmtCI(d.estimate - nci, d.estimate + nci)],
          ],
        });
        res.brackets.push({ keyA: String(dsList[0]), keyB: String(dsList[1]), p: d.p, label: `${labels[0]} vs. ${labels[1]}` });
      } else {
        res.title = "Nested one-way ANOVA";
        res.sections.push({
          title: "Nested one-way ANOVA",
          rows: [["F (DFn, DFd)", `${fmt(r.test.f)} (${r.test.dfn}, ${fmt(r.test.dfd)})`], ...pRowA(r.test.p, o), ["Method", "Mixed-effects model (REML); subcolumns are a random factor"]],
          reportSentence: `The ${k} group means ${r.test.p < alphaOf(o) ? "differed significantly" : "did not differ significantly"}; nested one-way ANOVA (mixed-effects model with subcolumns as a random factor), F(${r.test.dfn}, ${fmt(r.test.dfd)}) = ${fmt(r.test.f)}, ${GK.pText(r.test.p)}.`,
        });
        const cmp = mixedComparisons(r.fit, r.coef, k, labels, o.postHoc ?? "tukey", 0, { conf: confOf(o) });
        if (cmp.length) {
          res.sections.push(comparisonTable(cmp, o.postHoc ?? "tukey", o));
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
      res.assumptions = [
        GK.normalityCheck(
          [{ label: "the residuals within subcolumns", values: subj.flatMap((ss) => ss.flatMap((sj) => sj.values.map((v) => v - S.mean(sj.values)))) }],
          alphaOf(o),
          "Normality of the residuals",
        ),
      ];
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
      return runMultreg(spec, t, res);

    case "logistic":
      return runLogistic(spec, t, res);

    case "corrmatrix":
      return runCorrmatrix(spec, t, res, dsList);

    case "cox":
      return runCox(spec, t, res.title);

    case "roc":
      return runRoc(spec, t, res.title);

    case "normality": {
      if (summaryMode) return empty(res.title, res.subtitle, "Normality tests require raw replicate values.");
      const log = !!o.lognormal;
      const alpha = alphaOf(o);
      res.title = log ? "Normality tests (normal and lognormal)" : "Normality tests";
      const cols = dsList.map((i) => S.clean(columnValues(t, i)));
      const block = (title: string, sets: number[][]) => {
        const tests = sets.map((x) => S.normalityTests(x));
        const rows: string[][] = [];
        tests[0]?.forEach((tt, k) => {
          rows.push([tt.name, ...dsList.map(() => "")]);
          rows.push([`  ${tt.statLabel}`, ...tests.map((r) => (r[k].ok ? fmt(r[k].statistic) : `N too small (needs ${r[k].minN})`))]);
          rows.push(["  P value", ...tests.map((r) => (r[k].ok ? formatP(r[k].p) : ""))]);
          rows.push([`  Passed normality test (alpha=${fmt(alpha)})?`, ...tests.map((r) => (r[k].ok ? (r[k].p >= alpha ? "Yes" : "No") : ""))]);
          rows.push(["  P value summary", ...tests.map((r) => (r[k].ok ? stars(r[k].p) : ""))]);
        });
        rows.push(["Number of values", ...sets.map((x) => String(x.length))]);
        const sec: ResultSection = { title, table: { headers: ["", ...dsList.map((i) => dsTitle(t, i))], rows } };
        res.sections.push(sec);
        return { sec, tests };
      };
      const first = block("Test for normal distribution", cols);
      // one sentence per data set from the preferred test (D'Agostino-Pearson, else Shapiro-Wilk)
      first.sec.reportSentence = dsList
        .map((i, k) => {
          const tt = first.tests[k].find((x) => x.ok && x.name.startsWith("D'Agostino")) ?? first.tests[k].find((x) => x.ok && x.name.startsWith("Shapiro"));
          return tt ? `${dsTitle(t, i)}: ${tt.p >= alpha ? "consistent with" : "departs from"} a Gaussian distribution (${tt.name}, ${tt.statLabel} = ${fmt(tt.statistic)}, ${GK.pText(tt.p)}, n = ${cols[k].length})` : `${dsTitle(t, i)}: too few values to test (n = ${cols[k].length})`;
        })
        .join("; ") + ".";
      if (log) {
        const logs = cols.map((x) => x.filter((v) => v > 0).map(Math.log10));
        block("Test for lognormal distribution (log10 of values)", logs);
        if (cols.some((x) => x.some((v) => v <= 0))) res.sections.push({ title: "Note", note: "Zero and negative values were omitted from the lognormality tests." });
        const lt = cols.map((x) => S.lognormalityTest(x));
        res.sections.push({
          title: "Which distribution fits best: normal or lognormal?",
          table: {
            headers: ["", ...dsList.map((i) => dsTitle(t, i))],
            rows: [
              ["Log-likelihood, normal model", ...lt.map((r) => (r.ok ? fmt(r.logLikNormal) : "—"))],
              ["Log-likelihood, lognormal model", ...lt.map((r) => (r.ok ? fmt(r.logLikLognormal) : "—"))],
              ["Likelihood ratio (lognormal / normal)", ...lt.map((r) => (r.ok ? fmt(r.likelihoodRatio) : "—"))],
              ["Probability the data are lognormal (vs. normal)", ...lt.map((r) => (r.ok ? `${fmt(100 * r.probLognormal)}%` : "—"))],
              ["More likely distribution", ...lt.map((r) => (!r.ok ? (r.n < 3 ? "Too few values" : "Needs all values > 0") : r.probLognormal > 0.5 ? "Lognormal" : "Normal"))],
            ],
          },
          note: "Both models have two parameters, so their maximized likelihoods can be compared directly. The probability assumes the data come from one of the two models, each equally likely beforehand.",
          reportSentence: dsList
            .map((i, k) => (lt[k].ok ? `${dsTitle(t, i)}: the lognormal model was ${fmt(lt[k].likelihoodRatio)} times as likely as the normal model (probability lognormal ${fmt(100 * lt[k].probLognormal)}%)` : `${dsTitle(t, i)}: comparison not possible`))
            .join("; ") + ".",
        });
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
      const conf = confOf(o);
      const alpha = alphaOf(o);
      const ciN = GK.ciName(o);
      res.title = "One sample t test and Wilcoxon test";
      const H = ["", ...dsList.map((i) => dsTitle(t, i))];
      const vals = dsList.map((i) => S.clean(columnValues(t, i)));
      const tt = dsList.map((i) => S.oneSampleTTest(columnValues(t, i), mu, o.tails ?? "two"));
      const ww = vals.map((v) => S.wilcoxonSignedRank(v.map((x) => x - mu), { tails: o.tails ?? "two" }));
      const sd = vals.map((v) => Math.sqrt(S.variance(v)));
      // CI of the mean at the chosen confidence level (two-sided)
      const ci = vals.map((v, k) => {
        const h = v.length > 1 ? GK.tCrit(conf, v.length - 1) * (sd[k] / Math.sqrt(v.length)) : NaN;
        return [tt[k].difference - h, tt[k].difference + h];
      });
      const dz = vals.map((v, k) => S.cohensDPairedSummary(tt[k].difference, sd[k], v.length, { confidence: conf }));
      res.sections.push({
        title: "One sample t test",
        table: {
          headers: H,
          rows: [
            ["Theoretical mean", ...tt.map(() => fmt(mu))],
            ["Actual mean", ...tt.map((r) => fmt(r.mean))],
            ["Number of values", ...vals.map((v) => String(v.length))],
            ["t, df", ...tt.map((r) => `t=${fmt(r.t)}, df=${r.df}`)],
            ["P value", ...tt.map((r) => formatP(r.p))],
            ["P value summary", ...tt.map((r) => stars(r.p))],
            [`Significant (α = ${fmt(alpha)})?`, ...tt.map((r) => sigText(r.p, alpha))],
            ["One- or two-tailed P value?", ...tt.map(() => tailText(o.tails))],
            ["Discrepancy (actual - theoretical)", ...tt.map((r) => fmt(r.difference))],
            [`${ciN} of the discrepancy`, ...ci.map(([lo, hi]) => fmtCI(lo, hi))],
            [`Effect size (Cohen's d), ${ciN}`, ...dz.map((e) => `${fmt(e.d)} (${fmtCI(e.dCI[0], e.dCI[1])})`)],
          ],
        },
        reportSentence: dsList
          .map((i, k) => `The mean of ${dsTitle(t, i)} (${GK.meanSdText(vals[k])}) ${tt[k].p < alpha ? "differed significantly" : "did not differ significantly"} from ${fmt(mu)} (difference ${fmt(tt[k].difference)}, ${ciN} ${fmtCI(ci[k][0], ci[k][1])}); one-sample t test, t(${tt[k].df}) = ${fmt(tt[k].t)}, ${GK.pText(tt[k].p)}`)
          .join("; ") + ".",
      });
      res.sections.push({
        title: "Wilcoxon signed rank test",
        table: {
          headers: H,
          rows: [
            ["Theoretical median", ...ww.map(() => fmt(mu))],
            ["Actual median", ...vals.map((v) => fmt(S.median(v)))],
            ["Sum of signed ranks (W)", ...ww.map((r) => fmt(r.W))],
            ["Sum of positive, negative ranks", ...ww.map((r) => `${fmt(r.sumPositive)} , ${fmt(r.sumNegative)}`)],
            ["P value", ...ww.map((r) => formatP(r.p))],
            ["Exact or estimate?", ...ww.map((r) => (r.exact ? "Exact" : "Estimate"))],
            ["P value summary", ...ww.map((r) => stars(r.p))],
            [`Significant (α = ${fmt(alpha)})?`, ...ww.map((r) => sigText(r.p, alpha))],
            ["Values equal to theoretical (excluded)", ...ww.map((r) => String(r.nZero))],
          ],
        },
      });
      res.assumptions = [GK.normalityCheck(dsList.map((i, k) => ({ label: dsTitle(t, i), values: vals[k] })), alpha, "Normality (t test only; the Wilcoxon test does not need it)")];
      return res;
    }

    case "outliers": {
      if (summaryMode) return empty(res.title, res.subtitle, "Outlier tests require raw replicate values.");
      const method = o.outlierMethod ?? "rout";
      const q = o.outlierQ ?? (method === "rout" ? 1 : 5);
      res.title = method === "rout" ? `ROUT outlier test (Q = ${q}%)` : `Grubbs' outlier test (α = ${q / 100})`;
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
        reportSentence: `${method === "rout" ? `The ROUT method (Q = ${q}%)` : `Grubbs' test (α = ${q / 100})`} identified ${dsList.map((i, k) => `${rs[k].outliers.length} outlier${rs[k].outliers.length === 1 ? "" : "s"} in ${dsTitle(t, i)} (n = ${rs[k].values.length})`).join(", ")}.`,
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
      const bad = pairProblem(t, a, b);
      if (bad) return empty(res.title, res.subtitle, bad);
      const test = o.mtTest ?? "ttest";
      const method = (o.fdr ?? "bky") as S.FdrMethod;
      const Q = (o.fdrQ ?? (method === "bky" || method === "bh" || method === "by" ? 1 : 5)) / 100;
      const isFdr = method === "bky" || method === "bh" || method === "by";
      const rows = multipleTTestRows(t, a, b, test);
      const valid = rows.filter((r) => Number.isFinite(r.p));
      const adj = method === "bky" ? bkyAdjustFast(valid.map((r) => r.p)) : S.adjustP(valid.map((r) => r.p), method);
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
        reportSentence: `${dsTitle(t, a)} and ${dsTitle(t, b)} were compared at each of ${valid.length} rows with ${test === "mannwhitney" ? "Mann-Whitney tests" : test === "welch" ? "Welch's t tests" : "unpaired t tests"}, corrected for multiple comparisons with ${FDR_NAME(method)} (${isFdr ? "Q" : "alpha"} = ${fmt(Q * 100)}%); ${valid.filter((r) => (r.q ?? 1) < Q).length} row${valid.filter((r) => (r.q ?? 1) < Q).length === 1 ? " was" : "s were"} ${isFdr ? "discoveries" : "significant"}.`,
      });
      res.sections.push({
        title: isFdr ? "Discoveries" : "Results",
        table: {
          headers: ["Row", isFdr ? "Discovery?" : "Significant?", "P value", isFdr ? "q value" : "Adjusted P", `Mean ${dsTitle(t, a)}`, `Mean ${dsTitle(t, b)}`, "Difference (B - A)", "SE of difference", test === "mannwhitney" ? "U" : "t ratio", "df"],
          rows: rows.map((r) => [r.label, Number.isFinite(r.p) ? ((r.q ?? 1) < Q ? "Yes" : "No") : missingN(t, a, r.row) || missingN(t, b, r.row) ? "N missing" : "Too few values", formatP(r.p), r.q != null ? formatP(r.q) : "—", fmt(r.meanA), fmt(r.meanB), fmt(r.diff), fmt(r.se), fmt(r.stat), fmt(r.df)]),
        },
      });
      valid.forEach((r) => res.brackets.push({ keyA: `${r.row}:${a}`, keyB: `${r.row}:${b}`, p: r.q ?? r.p, label: `${r.label}: ${dsTitle(t, a)} vs. ${dsTitle(t, b)}` }));
      return res;
    }

    case "auc":
      return runAuc(spec, t, res, dsList);
  }
  return res;
}

const FDR_NAME = (m: S.FdrMethod) => S.FDR_LABEL[m];

/** Y values typed as interpolation unknowns: numbers separated by spaces, commas or semicolons; blanks and text are ignored. */
export function parseUnknowns(text: string): number[] {
  return text
    .split(/[\s,;]+/)
    .filter((tok) => tok.trim() !== "")
    .map(Number)
    .filter((x) => Number.isFinite(x));
}


/** Tukey comparisons with a pooled error term (same results as the stats routine, using the fast cached distribution). */
function tukeyComparisons(means: number[], ns: number[], mse: number, df: number, labels: string[], opts: { family?: string; keys?: string[]; pairs?: Array<[number, number]>; k?: number; conf?: number } = {}): S.Comparison[] {
  const k = opts.k ?? means.length;
  const pairs = opts.pairs ?? allPairs(means.length);
  const dist = tukeyDistribution(k, df);
  const qcrit = dist.quantile(opts.conf ?? 0.95);
  return pairs.map(([a, b]) => {
    const diff = means[a] - means[b];
    const se = Math.sqrt((mse / 2) * (1 / ns[a] + 1 / ns[b]));
    const q = Math.abs(diff) / se;
    const p = dist.pValue(q);
    return {
      a,
      b,
      labelA: labels[a],
      labelB: labels[b],
      meanDiff: diff,
      ciLower: diff - qcrit * se,
      ciUpper: diff + qcrit * se,
      statistic: q,
      statLabel: "q" as const,
      df,
      pAdjusted: Math.min(1, Math.max(0, p)),
      pUnadjusted: S.tTwoTailed(diff / (se * Math.SQRT2), df),
      significant: p < 0.05,
      family: opts.family,
      keyA: opts.keys?.[a],
      keyB: opts.keys?.[b],
    };
  });
}

/** Pairwise comparisons with a pooled error term; Tukey uses the fast cached distribution. */
function pooledComparisons(means: number[], ns: number[], mse: number, df: number, labels: string[], method: S.PostHoc, opts: { control?: number; conf?: number } = {}): S.Comparison[] {
  if (method === "tukey") return tukeyComparisons(means, ns, mse, df, labels, { conf: opts.conf });
  return S.multipleComparisons(means, ns, mse, df, labels, method, { control: opts.control, alpha: 1 - (opts.conf ?? 0.95) });
}

/** Post-hoc option for the stats routines: Tukey is recomputed here (see tukeyComparisons), so it is skipped there. */
function fastPostHoc(p: string): S.PostHoc {
  const b = basicPostHoc(p);
  return b === "tukey" ? "none" : b;
}

function allPairs(k: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let i = 0; i < k; i++) for (let j = i + 1; j < k; j++) out.push([i, j]);
  return out;
}

/** One contrast (difference between two estimates) before multiplicity adjustment. */
interface RawContrast {
  a: number;
  b: number;
  estimate: number;
  se: number;
  df: number;
}

/**
 * Multiplicity-adjusted comparisons from raw contrasts.
 * k = number of means in the Tukey family, m = number of comparisons for Šídák / Bonferroni.
 */
function adjustContrasts(raw: RawContrast[], postHoc: string, k: number, m: number, labels: string[], opts: { family?: string; keys?: string[]; conf?: number } = {}): S.Comparison[] {
  const pu = raw.map((x) => S.tTwoTailed(x.estimate / x.se, x.df));
  const holm = postHoc === "holm" ? S.holmSidakAdjust(pu) : null;
  const conf = opts.conf ?? 0.95;
  return raw.map(({ a, b, estimate, se, df }, idx) => {
    const t = estimate / se;
    let p = pu[idx];
    let crit = S.tInv(1 - (1 - conf) / 2, df);
    if (postHoc === "tukey" || postHoc === "gameshowell" || postHoc === "dunnettt3") {
      const dist = tukeyDistribution(k, df);
      p = dist.pValue(Math.abs(t) * Math.SQRT2);
      crit = dist.quantile(conf) / Math.SQRT2;
    } else if (postHoc === "sidak" || postHoc === "dunnett") {
      p = 1 - Math.pow(1 - pu[idx], m);
      crit = S.tInv(1 - (1 - Math.pow(conf, 1 / m)) / 2, df);
    } else if (postHoc === "bonferroni") {
      p = Math.min(1, pu[idx] * m);
      crit = S.tInv(1 - (1 - conf) / (2 * m), df);
    } else if (holm) {
      p = holm[idx];
      crit = NaN;
    }
    return {
      a,
      b,
      labelA: labels[a],
      labelB: labels[b],
      meanDiff: estimate,
      ciLower: estimate - crit * se,
      ciUpper: estimate + crit * se,
      statistic: Math.abs(t),
      statLabel: "t" as const,
      df,
      pAdjusted: Math.min(1, p),
      pUnadjusted: pu[idx],
      significant: p < 0.05,
      family: opts.family,
      keyA: opts.keys?.[a],
      keyB: opts.keys?.[b],
    };
  });
}

/** Multiple comparisons between levels of a mixed model (estimated marginal means). */
function mixedComparisons(fit: S.LmmFit, coef: (l: number) => number[], k: number, labels: string[], postHoc: string, control: number, opts: { family?: string; keys?: string[]; pairs?: Array<[number, number]>; m?: number; conf?: number } = {}): S.Comparison[] {
  if (postHoc === "none") return [];
  let pairs: Array<[number, number]> = opts.pairs ?? [];
  if (!opts.pairs) {
    if (postHoc === "dunnett") for (let i = 0; i < k; i++) i !== control && pairs.push([control, i]);
    else pairs = allPairs(k);
  }
  const raw = pairs.map(([a, b]) => {
    const ca = coef(a);
    const cb = coef(b);
    const r = fit.contrast(ca.map((v, j) => v - cb[j]));
    return { a, b, estimate: r.estimate, se: r.se, df: r.df };
  });
  return adjustContrasts(raw, postHoc, k, opts.m ?? pairs.length, labels, opts);
}

/** One-way repeated measures with missing values → mixed-effects model. Returns comparisons, or null when data are complete. */
function rmMixedIfMissing(cols: Array<Array<number | null>>, labels: string[], postHoc: string, control: number, res: ResultSheet, conf = 0.95, alpha = 0.05): S.Comparison[] | null {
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
  res.sections.push({
    title: "Fixed effect (type III)",
    rows: [["Treatment: F (DFn, DFd)", `${fmt(r.test.f)} (${r.test.dfn}, ${fmt(r.test.dfd)})`], ...pRowA(r.test.p, { alpha })],
    reportSentence: `The ${k} repeated treatments ${r.test.p < alpha ? "differed significantly" : "did not differ significantly"}; mixed-effects model (REML, subjects as a random factor, used because of missing values), F(${r.test.dfn}, ${fmt(r.test.dfd)}) = ${fmt(r.test.f)}, ${GK.pText(r.test.p)}.`,
  });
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
  return mixedComparisons(r.fit, r.coef, k, labels, postHoc === "gameshowell" || postHoc === "dunnettt3" ? "tukey" : postHoc, control, { conf });
}

/** A family of pairwise comparisons for two-way repeated measures. */
interface RmFamily {
  name?: string;
  /** Number of means in the family (Tukey). */
  k: number;
  labels: string[];
  keys?: string[];
  pairs: Array<[number, number]>;
  contrast: (a: number, b: number) => { estimate: number; se: number; df: number };
}

/**
 * Two-way repeated measures: subcolumns are subjects followed across rows (the repeated, within-subject
 * factor); data sets are groups of subjects (the between-subject factor). Complete data → classical
 * split-plot ANOVA with error strata; missing values → mixed-effects model.
 */
/** A row as a level of the row factor: its title, or on an XY table its X value (e.g. minutes after a bolus). */
export function factorRowLabel(t: DataTable, r: number): string {
  return t.rowTitles[r] || (t.kind === "xy" && t.x[r] != null ? fmt(t.x[r]!) : `Row ${r + 1}`);
}

function twoWayRepeated(t: DataTable, dsList: number[], o: AnalysisOptions, res: ResultSheet): ResultSheet {
  if (dsList.length < 2) return empty(res.title, res.subtitle, "Select at least two data sets (groups) with values.");
  const nSub = subcolumnCount(t);
  // rows with no values at all (e.g. a titled but empty row) are not part of the design
  const allCells = groupedCells(t, dsList);
  const keptRows = allCells.map((row, r) => (row.some((c) => c.length > 0) ? r : -1)).filter((r) => r >= 0);
  const kA = keptRows.length;
  const kB = dsList.length;
  if (kA < 2) return empty(res.title, res.subtitle, "Repeated measures need at least two rows with values.");
  const subjects: Array<{ ci: number; vec: Array<number | null> }> = [];
  const y: number[] = [];
  const a: number[] = [];
  const b: number[] = [];
  const subj: string[] = [];
  dsList.forEach((ds, ci) => {
    for (let s = 0; s < nSub; s++) {
      const vec = keptRows.map((r) => usable(t, ds, s, r));
      if (!vec.some((v) => v != null)) continue;
      subjects.push({ ci, vec });
      vec.forEach((v, ri) => v != null && (y.push(v), a.push(ri), b.push(ci), subj.push(`${ds}:${s}`)));
    }
  });
  if (subjects.length < 3) return empty(res.title, res.subtitle, "Enter at least two rows and more subjects (subcolumns) than groups.");
  const complete = subjects.every((sj) => sj.vec.every((v) => v != null));
  const rowLabels = keptRows.map((r) => factorRowLabel(t, r));
  const colLabels = dsList.map((i) => dsTitle(t, i));
  const cellKey = (ri: number, ci: number) => `${keptRows[ri]}:${dsList[ci]}`;
  const fr = o.factorNames?.[0]?.trim() || "Row factor";
  const fc = o.factorNames?.[1]?.trim() || "Column factor";
  const name = (src: string) => (src === "Row factor" ? `${fr} (repeated)` : src === "Interaction" ? `${fr} × ${fc}` : `${fc} (between subjects)`);
  const postHoc = o.postHoc === "tukey" || o.postHoc === "bonferroni" || o.postHoc === "fisher" || o.postHoc === "none" ? o.postHoc : "sidak";
  const compare = o.compare ?? "withinRows";
  let families: RmFamily[] = [];

  /** Comparison families for the "Compare" option; contrast(x, z) compares two cells (r and c set) or two margins (one of them null). */
  const buildFamilies = (contrast: (ca: { r: number | null; c: number | null }, cb: { r: number | null; c: number | null }) => { estimate: number; se: number; df: number }) => {
    const out: RmFamily[] = [];
    if (compare === "withinRows")
      for (let ri = 0; ri < kA; ri++)
        out.push({ name: rowLabels[ri], k: kB, labels: colLabels, keys: colLabels.map((_, ci) => cellKey(ri, ci)), pairs: allPairs(kB), contrast: (x, z) => contrast({ r: ri, c: x }, { r: ri, c: z }) });
    else if (compare === "withinColumns")
      for (let ci = 0; ci < kB; ci++)
        out.push({ name: colLabels[ci], k: kA, labels: rowLabels, keys: rowLabels.map((_, ri) => cellKey(ri, ci)), pairs: allPairs(kA), contrast: (x, z) => contrast({ r: x, c: ci }, { r: z, c: ci }) });
    else if (compare === "columnMeans") out.push({ k: kB, labels: colLabels, pairs: allPairs(kB), contrast: (x, z) => contrast({ r: null, c: x }, { r: null, c: z }) });
    else if (compare === "rowMeans") out.push({ k: kA, labels: rowLabels, pairs: allPairs(kA), contrast: (x, z) => contrast({ r: x, c: null }, { r: z, c: null }) });
    else {
      const labels: string[] = [];
      const keys: string[] = [];
      for (let ri = 0; ri < kA; ri++)
        for (let ci = 0; ci < kB; ci++) {
          labels.push(`${rowLabels[ri]}:${colLabels[ci]}`);
          keys.push(cellKey(ri, ci));
        }
      out.push({ k: kA * kB, labels, keys, pairs: allPairs(kA * kB), contrast: (x, z) => contrast({ r: Math.floor(x / kB), c: x % kB }, { r: Math.floor(z / kB), c: z % kB }) });
    }
    return out;
  };

  if (complete) {
    // ------------------------------------------------ classical split-plot ANOVA (error strata)
    const groups = dsList.map((_, ci) => subjects.filter((sj) => sj.ci === ci).map((sj) => sj.vec as number[]));
    const ng = groups.map((g) => g.length);
    const N = subjects.length;
    const dfS = N - kB;
    if (dfS < 1) return empty(res.title, res.subtitle, "Repeated measures ANOVA needs at least one group with two or more subjects (subcolumns).");
    const G = S.mean(y);
    const Mg = groups.map((g) => S.mean(g.flat()));
    const Rw = Array.from({ length: kA }, (_, w) => S.mean(groups.flatMap((g) => g.map((v) => v[w]))));
    const C = Array.from({ length: kA }, (_, w) => groups.map((g) => S.mean(g.map((v) => v[w]))));
    let ssB = 0;
    let ssS = 0;
    let ssCellsWithin = 0;
    let ssWithinTotal = 0;
    groups.forEach((g, ci) => {
      ssB += ng[ci] * kA * (Mg[ci] - G) ** 2;
      for (let w = 0; w < kA; w++) ssCellsWithin += ng[ci] * (C[w][ci] - Mg[ci]) ** 2;
      g.forEach((v) => {
        const ms = S.mean(v);
        ssS += kA * (ms - Mg[ci]) ** 2;
        v.forEach((x) => (ssWithinTotal += (x - ms) ** 2));
      });
    });
    let ssW = 0;
    for (let w = 0; w < kA; w++) ssW += N * (Rw[w] - G) ** 2;
    const ssBW = Math.max(0, ssCellsWithin - ssW);
    const ssE = Math.max(0, ssWithinTotal - ssCellsWithin);
    const dfB = kB - 1;
    const dfW = kA - 1;
    const dfBW = dfB * dfW;
    const dfE = dfS * dfW;
    const msB = ssB / dfB;
    const msS = ssS / dfS;
    const msW = ssW / dfW;
    const msBW = ssBW / dfBW;
    const msE = ssE / dfE;
    const fB = msB / msS;
    const fW = msW / msE;
    const fBW = msBW / msE;
    const pB = S.fSf(fB, dfB, dfS);
    const pW = S.fSf(fW, dfW, dfE);
    const pBW = S.fSf(fBW, dfBW, dfE);
    // sphericity of the repeated factor: covariance pooled within the groups (Geisser-Greenhouse and Huynh-Feldt epsilons, Mauchly's test)
    const sph = kA > 2 ? S.sphericity(groups.flat(), groups.flatMap((g, ci) => g.map(() => ci))) : null;
    const eps = sph && Number.isFinite(sph.ggEpsilon) ? sph.ggEpsilon : null;
    const gg = (f: number, d1: number, d2: number) => (eps != null ? S.epsilonCorrectedP(f, d1, d2, eps).p : NaN);
    const hf = (f: number, d1: number, d2: number) => (sph && Number.isFinite(sph.hfEpsilon) ? S.epsilonCorrectedP(f, d1, d2, sph.hfEpsilon).p : NaN);
    const alpha = alphaOf(o);
    res.title = "Two-way repeated-measures ANOVA";
    const srcRows: Array<[string, number, number, number, number, number | null, number | null, number, number]> = [
      [name("Interaction"), fBW, dfBW, dfE, pBW, gg(fBW, dfBW, dfE), hf(fBW, dfBW, dfE), ssBW, ssE],
      [name("Row factor"), fW, dfW, dfE, pW, gg(fW, dfW, dfE), hf(fW, dfW, dfE), ssW, ssE],
      [name("Column factor"), fB, dfB, dfS, pB, null, null, ssB, ssS],
    ];
    res.sections.push({
      title: "Source of Variation",
      table: {
        headers: ["Source of Variation", "F (DFn, DFd)", "P value", "P value summary", `Significant (α = ${fmt(alpha)})?`, ...(eps != null ? ["Geisser-Greenhouse P"] : [])],
        rows: srcRows.map(([src, f, d1, d2, p, pg]) => [src, `${fmt(f)} (${d1}, ${d2})`, formatP(p), stars(p), sigText(p, alpha), ...(eps != null ? [pg == null ? "—" : formatP(pg)] : [])]),
      },
      note: [
        "Classical repeated-measures (split-plot) ANOVA: the column factor is tested against the variation between subjects; the row factor and the interaction against the residual variation within subjects.",
        sph ? `Geisser-Greenhouse epsilon = ${fmt(sph.ggEpsilon)}, Huynh-Feldt epsilon = ${fmt(sph.hfEpsilon)}${sph.hfEpsilon > 1 ? " (capped at 1)" : ""}: the corrected P values multiply both degrees of freedom of the repeated factor and the interaction by epsilon (correction for lack of sphericity). Mauchly's test: W = ${fmt(sph.mauchlyW)}, P = ${formatP(sph.mauchlyP)}.` : "",
      ]
        .filter(Boolean)
        .join(" "),
      reportSentence: `Two-way repeated-measures ANOVA: ${srcRows.map(([src, f, d1, d2, p, , , ss, se]) => `${src.toLowerCase()} F(${d1}, ${d2}) = ${fmt(f)}, ${GK.pText(p)}, partial η² = ${fmt(ss / (ss + se))}`).join("; ")}.`,
    });
    res.sections.push({
      title: "Effect sizes and Huynh-Feldt correction",
      table: {
        headers: ["Source of Variation", "Partial η²", ...(eps != null ? ["Huynh-Feldt P"] : [])],
        rows: srcRows.map(([src, , , , , , ph, ss, se]) => [src, fmt(ss / (ss + se)), ...(eps != null ? [ph == null ? "—" : formatP(ph)] : [])]),
      },
    });
    res.assumptions = [GK.sphericityCheck(sph, alpha)];
    res.sections.push(
      anovaTable([
        { source: name("Interaction"), ss: ssBW, df: dfBW, ms: msBW, f: fBW, p: pBW },
        { source: name("Row factor"), ss: ssW, df: dfW, ms: msW, f: fW, p: pW },
        { source: name("Column factor"), ss: ssB, df: dfB, ms: msB, f: fB, p: pB },
        { source: "Subjects (within data sets)", ss: ssS, df: dfS, ms: msS },
        { source: "Residual", ss: ssE, df: dfE, ms: msE },
        { source: "Total", ss: ssB + ssS + ssWithinTotal, df: N * kA - 1, ms: NaN },
      ]),
    );
    res.sections.push({
      title: "Data summary",
      rows: [
        ["Number of columns (Column factor)", String(kB)],
        ["Number of rows (Row factor)", String(kA)],
        ["Number of subjects", `${N} (${ng.map((n, ci) => `${colLabels[ci]}: ${n}`).join(", ")})`],
        ["Number of values", String(y.length)],
      ],
    });
    // variance of a single cell value (between + within subjects), with Satterthwaite df
    const vCell = (msS + (kA - 1) * msE) / kA;
    const dfCell = (msS + (kA - 1) * msE) ** 2 / (msS ** 2 / dfS + ((kA - 1) * msE) ** 2 / dfE);
    const lsRow = (w: number) => S.mean(C[w]);
    families = buildFamilies(
      (x, z) => {
        if (x.r != null && x.c != null && z.r != null && z.c != null) {
          const est = C[x.r][x.c] - C[z.r][z.c];
          if (x.c === z.c) return { estimate: est, se: Math.sqrt((2 * msE) / ng[x.c]), df: dfE };
          return { estimate: est, se: Math.sqrt(vCell * (1 / ng[x.c] + 1 / ng[z.c])), df: dfCell };
        }
        if (x.c != null && z.c != null) return { estimate: Mg[x.c] - Mg[z.c], se: Math.sqrt((msS / kA) * (1 / ng[x.c] + 1 / ng[z.c])), df: dfS };
        const inv = ng.reduce((acc, n) => acc + 1 / n, 0);
        return { estimate: lsRow(x.r!) - lsRow(z.r!), se: Math.sqrt((msE * 2 * inv) / (kB * kB)), df: dfE };
      },
    );
  } else {
    // ------------------------------------------------ missing values: mixed-effects model
    let m: ReturnType<typeof S.mixedTwoFactor>;
    try {
      m = S.mixedTwoFactor(y, a, b, subj, kA, kB);
    } catch (e) {
      return empty(res.title, res.subtitle, (e as Error).message);
    }
    res.title = "Mixed-effects analysis (two-way repeated measures, missing values)";
    res.sections.push({
      title: "Fixed effects (type III)",
      table: {
        headers: ["Source of Variation", "F (DFn, DFd)", "P value", "P value summary", "Significant?"],
        rows: m.rows.map((r) => [name(r.source), `${fmt(r.f)} (${r.dfn}, ${fmt(r.dfd)})`, formatP(r.p), stars(r.p), sigText(r.p, alphaOf(o))]),
      },
      note: "Some subjects have missing values, so a mixed-effects model (REML, Satterthwaite df) was fit instead of repeated-measures ANOVA; no subject is discarded. With complete data, classical repeated-measures ANOVA is used.",
    });
    res.sections.push({
      title: "Random effects",
      rows: [
        ["SD between subjects", fmt(Math.sqrt(m.fit.tau2))],
        ["Residual SD", fmt(Math.sqrt(m.fit.sigma2))],
        ["Number of subjects", String(subjects.length)],
        ["Number of missing values", String(subjects.length * kA - y.length)],
      ],
    });
    const avg = (vs: number[][]) => vs[0].map((_, j) => S.mean(vs.map((v) => v[j])));
    const coefOf = (x: { r: number | null; c: number | null }) =>
      x.r != null && x.c != null ? m.cellCoef(x.r, x.c) : x.c != null ? avg(Array.from({ length: kA }, (_, r) => m.cellCoef(r, x.c!))) : avg(Array.from({ length: kB }, (_, c) => m.cellCoef(x.r!, c)));
    families = buildFamilies(
      (x, z) => {
        const ca = coefOf(x);
        const cb = coefOf(z);
        const r = m.fit.contrast(ca.map((v, j) => v - cb[j]));
        return { estimate: r.estimate, se: r.se, df: r.df };
      },
    );
  }

  if (postHoc !== "none" && families.length) {
    const mTotal = families.reduce((acc, f) => acc + f.pairs.length, 0);
    const cmp: S.Comparison[] = [];
    for (const f of families) {
      const raw = f.pairs.map(([x, z]) => ({ a: x, b: z, ...f.contrast(x, z) }));
      cmp.push(...adjustContrasts(raw, postHoc, f.k, mTotal, f.labels, { family: f.name, keys: f.keys, conf: confOf(o) }));
    }
    if (cmp.length) {
      const tbl = comparisonTable(cmp, postHoc, o);
      const what =
        compare === "withinRows"
          ? "Within each row, the data sets are compared."
          : compare === "withinColumns"
            ? "Within each data set, the rows are compared."
            : compare === "columnMeans"
              ? "Column (data set) means, averaged over rows, are compared."
              : compare === "rowMeans"
                ? "Row means, averaged over data sets, are compared."
                : "Every cell is compared with every other cell.";
      tbl.note = [tbl.note, what].filter(Boolean).join(" ");
      res.sections.push(tbl);
      cmp.forEach((c) => c.keyA && c.keyB && res.brackets.push({ keyA: c.keyA, keyB: c.keyB, p: c.pAdjusted, label: `${c.family ? c.family + ": " : ""}${c.labelA} vs. ${c.labelB}` }));
    }
  }
  return res;
}

function basicPostHoc(p: string): S.PostHoc {
  if (p === "holm") return "none";
  if (p === "gameshowell" || p === "dunnettt3") return "none";
  return p as S.PostHoc;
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
  const nRows = usedRows(t);
  for (let r = 0; r < nRows; r++) {
    const label = t.rowTitles[r] || `Row ${r + 1}`;
    // a blank N in summary entry is missing, not N = 1
    const sa = missingN(t, a, r) ? null : summarize(t, a, r);
    const sb = missingN(t, b, r) ? null : summarize(t, b, r);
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
  scheffe: "Scheffé's multiple comparisons test",
  holm: "Holm-Šídák's multiple comparisons test",
  gameshowell: "Games-Howell's multiple comparisons test",
  dunnettt3: "Dunnett's T3 multiple comparisons test (unequal SDs)",
};

function comparisonTable(cs: S.Comparison[], method: string, o: AnalysisOptions = {}): ResultSection {
  const hasFamily = cs.some((c) => c.family);
  const alpha = alphaOf(o);
  return {
    title: POSTHOC_NAME[method] ?? "Multiple comparisons",
    table: {
      headers: [...(hasFamily ? ["Family"] : []), "Comparison", "Mean Diff.", `${pct(confOf(o))} CI of diff.`, cs[0]?.statLabel === "q" ? "q" : "t", "DF", `Significant (α = ${fmt(alpha)})?`, "Summary", "Adjusted P Value"],
      rows: cs.map((c) => [
        ...(hasFamily ? [c.family ?? ""] : []),
        `${c.labelA} vs. ${c.labelB}`,
        fmt(c.meanDiff),
        Number.isNaN(c.ciLower) ? "n/a" : fmtCI(c.ciLower, c.ciUpper),
        fmt(c.statistic),
        fmt(c.df),
        sigText(c.pAdjusted, alpha),
        stars(c.pAdjusted),
        formatP(c.pAdjusted),
      ]),
    },
  };
}

/**
 * Label for a significance bracket. "exact" gives 2 significant figures (P = 0.034, P = 0.00088);
 * "exact4" the older four-decimal form (P = 0.0342). Neither rounds a P value up to a threshold it is below.
 */
export function bracketLabel(p: number, style: "stars" | "exact" | "exact4"): string {
  if (!Number.isFinite(p)) return "n/a";
  if (style === "stars") return stars(p);
  if (p < 0.0001) return "P < 0.0001";
  if (style === "exact4") {
    if (p >= 0.9999) return "P > 0.9999";
    return `P = ${keepBelowCut(p, (k) => (p < 0.001 ? p.toPrecision(2 + k) : p.toFixed(4 + k)))}`;
  }
  if (p >= 0.995) return "P > 0.99";
  return `P = ${keepBelowCut(p, (k) => p.toPrecision(2 + k))}`;
}

/** Display order of the analysis categories in the Analyze dialog. */
export const CATEGORY_ORDER = ["Describe & explore", "Compare groups", "Relationships & curves", "Counts & diagnostics", "Survival", "Multivariable models"];
