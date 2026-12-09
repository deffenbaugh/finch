/**
 * Methods paragraph: the statistics section of a paper, written from the project's analyses and
 * graphs (which tests, with which options, how data are shown, the significance threshold), plus
 * the references for the methods used.
 */
import type { AnalysisSpec, DataTable, DerivedStep, GraphSpec, Project } from "../types";
import { MODELS } from "../stats/nonlinear";
import { sentenceModelName } from "./analyses/models";
import { dsTitle } from "./analysisKit";
import { isSummaryMode } from "./tableData";
import pkg from "../../package.json";

const REFS: Record<string, string> = {
  welch: "Welch BL. The generalization of 'Student's' problem when several different population variances are involved. Biometrika. 1947;34:28–35.",
  mannwhitney: "Mann HB, Whitney DR. On a test of whether one of two random variables is stochastically larger than the other. Ann Math Stat. 1947;18:50–60.",
  wilcoxon: "Wilcoxon F. Individual comparisons by ranking methods. Biometrics Bulletin. 1945;1:80–83.",
  tukey: "Tukey JW. Comparing individual means in the analysis of variance. Biometrics. 1949;5:99–114.",
  dunnett: "Dunnett CW. A multiple comparison procedure for comparing several treatments with a control. J Am Stat Assoc. 1955;50:1096–1121.",
  sidak: "Šidák Z. Rectangular confidence regions for the means of multivariate normal distributions. J Am Stat Assoc. 1967;62:626–633.",
  holm: "Holm S. A simple sequentially rejective multiple test procedure. Scand J Stat. 1979;6:65–70.",
  scheffe: "Scheffé H. A method for judging all contrasts in the analysis of variance. Biometrika. 1953;40:87–110.",
  gameshowell: "Games PA, Howell JF. Pairwise multiple comparison procedures with unequal n's and/or variances. J Educ Stat. 1976;1:113–125.",
  t3: "Dunnett CW. Pairwise multiple comparisons in the unequal variance case. J Am Stat Assoc. 1980;75:796–800.",
  brownforsythe: "Brown MB, Forsythe AB. Robust tests for the equality of variances. J Am Stat Assoc. 1974;69:364–367.",
  gg: "Greenhouse SW, Geisser S. On methods in the analysis of profile data. Psychometrika. 1959;24:95–112.",
  hf: "Huynh H, Feldt LS. Estimation of the Box correction for degrees of freedom from sample data in randomized block and split-plot designs. J Educ Stat. 1976;1:69–82.",
  kruskal: "Kruskal WH, Wallis WA. Use of ranks in one-criterion variance analysis. J Am Stat Assoc. 1952;47:583–621.",
  dunn: "Dunn OJ. Multiple comparisons using rank sums. Technometrics. 1964;6:241–252.",
  friedman: "Friedman M. The use of ranks to avoid the assumption of normality implicit in the analysis of variance. J Am Stat Assoc. 1937;32:675–701.",
  jt: "Jonckheere AR. A distribution-free k-sample test against ordered alternatives. Biometrika. 1954;41:133–145.",
  satterthwaite: "Satterthwaite FE. An approximate distribution of estimates of variance components. Biometrics Bulletin. 1946;2:110–114.",
  bh: "Benjamini Y, Hochberg Y. Controlling the false discovery rate: a practical and powerful approach to multiple testing. J R Stat Soc B. 1995;57:289–300.",
  bky: "Benjamini Y, Krieger AM, Yekutieli D. Adaptive linear step-up procedures that control the false discovery rate. Biometrika. 2006;93:491–507.",
  by: "Benjamini Y, Yekutieli D. The control of the false discovery rate in multiple testing under dependency. Ann Stat. 2001;29:1165–1188.",
  km: "Kaplan EL, Meier P. Nonparametric estimation from incomplete observations. J Am Stat Assoc. 1958;53:457–481.",
  logrank: "Mantel N. Evaluation of survival data and two new rank order statistics arising in its consideration. Cancer Chemother Rep. 1966;50:163–170.",
  cox: "Cox DR. Regression models and life-tables. J R Stat Soc B. 1972;34:187–220.",
  delong: "DeLong ER, DeLong DM, Clarke-Pearson DL. Comparing the areas under two or more correlated receiver operating characteristic curves: a nonparametric approach. Biometrics. 1988;44:837–845.",
  ba: "Bland JM, Altman DG. Statistical methods for assessing agreement between two methods of clinical measurement. Lancet. 1986;1:307–310.",
  shapiro: "Shapiro SS, Wilk MB. An analysis of variance test for normality (complete samples). Biometrika. 1965;52:591–611.",
  dagostino: "D'Agostino RB, Belanger A, D'Agostino RB Jr. A suggestion for using powerful and informative tests of normality. Am Stat. 1990;44:316–321.",
  grubbs: "Grubbs FE. Procedures for detecting outlying observations in samples. Technometrics. 1969;11:1–21.",
  fisher: "Fisher RA. On the interpretation of χ² from contingency tables, and the calculation of P. J R Stat Soc. 1922;85:87–94.",
  mcnemar: "McNemar Q. Note on the sampling error of the difference between correlated proportions or percentages. Psychometrika. 1947;12:153–157.",
  mh: "Mantel N, Haenszel W. Statistical aspects of the analysis of data from retrospective studies of disease. J Natl Cancer Inst. 1959;22:719–748.",
  tost: "Schuirmann DJ. A comparison of the two one-sided tests procedure and the power approach for assessing the equivalence of average bioavailability. J Pharmacokinet Biopharm. 1987;15:657–680.",
  deming: "Cornbleet PJ, Gochman N. Incorrect least-squares regression coefficients in method-comparison analysis. Clin Chem. 1979;25:432–438.",
  hedges: "Hedges LV. Distribution theory for Glass's estimator of effect size and related estimators. J Educ Stat. 1981;6:107–128.",
};

export interface MethodsText {
  paragraph: string;
  references: string[];
}

const pct = (x: number) => `${Math.round(x * 1000) / 10}%`;
const tailWords = (t?: string) => (t === "greater" || t === "less" ? "one-tailed" : "two-tailed");

const POSTHOC: Record<string, { text: string; ref?: string }> = {
  tukey: { text: "Tukey's multiple comparisons test", ref: "tukey" },
  dunnett: { text: "Dunnett's test against the control group", ref: "dunnett" },
  sidak: { text: "Šídák's multiple comparisons test", ref: "sidak" },
  bonferroni: { text: "Bonferroni-corrected comparisons" },
  holm: { text: "the Holm-Šídák multiple comparisons procedure", ref: "holm" },
  fisher: { text: "uncorrected Fisher's LSD comparisons" },
  scheffe: { text: "Scheffé's method", ref: "scheffe" },
  gameshowell: { text: "the Games-Howell test (which does not assume equal SDs)", ref: "gameshowell" },
  dunnettt3: { text: "Dunnett's T3 test (which does not assume equal SDs)", ref: "t3" },
};
const DUNN_CORR: Record<string, string> = { bonferroni: "Bonferroni", sidak: "Šídák", holm: "Holm", holmSidak: "Holm-Šídák", none: "no" };
const FDR: Record<string, { text: string; ref?: string }> = {
  bky: { text: "the two-stage step-up false discovery rate method of Benjamini, Krieger and Yekutieli", ref: "bky" },
  bh: { text: "the Benjamini-Hochberg false discovery rate method", ref: "bh" },
  by: { text: "the Benjamini-Yekutieli false discovery rate method", ref: "by" },
  holm: { text: "the Holm-Šídák method", ref: "holm" },
  sidak: { text: "Šídák's correction", ref: "sidak" },
  bonferroni: { text: "Bonferroni's correction" },
  hochberg: { text: "Hochberg's method" },
  holmSidak: { text: "the Holm-Šídák method", ref: "holm" },
  none: { text: "no correction for multiple comparisons" },
};

/** One sentence (or clause) per analysis, with the references it needs. */
function describe(a: AnalysisSpec, p: Project): { text: string; refs: string[] } | null {
  const t = p.tables.find((x) => x.id === a.tableId);
  if (!t) return null;
  const o = a.options;
  const refs: string[] = [];
  const ref = (k?: string) => k && refs.push(k);
  const name = (i: number) => `“${dsTitle(t, i)}”`;
  const post = (k: string | undefined, dflt = "tukey") => {
    const ph = POSTHOC[k ?? dflt];
    if (!ph || k === "none") return "";
    ref(ph.ref);
    return `, followed by ${ph.text}`;
  };
  let text: string;
  switch (a.type) {
    case "descriptive":
      return null;
    case "ttest":
      if (o.paired) text = `${name(o.b ?? 1)} and ${name(o.a ?? 0)} were compared with a ${tailWords(o.tails)} paired t test${isSummaryMode(t) ? " computed from the mean and SD of the differences" : ""}`;
      else {
        text = `${name(o.b ?? 1)} and ${name(o.a ?? 0)} were compared with a ${tailWords(o.tails)} ${o.welch ? "unpaired t test with Welch's correction for unequal variances" : "unpaired t test"}${isSummaryMode(t) ? " computed from the mean, SD and n of each group" : ""}`;
        if (o.welch) ref("welch");
      }
      if (o.nullDiff) text += ` against a hypothesized difference of ${o.nullDiff}`;
      text += "; effect sizes are given as Hedges' g with confidence intervals";
      ref("hedges");
      break;
    case "mannwhitney":
      text = `${name(o.b ?? 1)} and ${name(o.a ?? 0)} were compared with a ${tailWords(o.tails)} Mann-Whitney test`;
      ref("mannwhitney");
      break;
    case "wilcoxon":
      text = `paired values of ${name(o.b ?? 1)} and ${name(o.a ?? 0)} were compared with a ${tailWords(o.tails)} Wilcoxon matched-pairs signed-rank test`;
      ref("wilcoxon");
      break;
    case "onesample":
      text = `values were compared with a hypothetical value of ${o.hypothetical ?? 0} using one-sample t and Wilcoxon signed-rank tests (${tailWords(o.tails)})`;
      ref("wilcoxon");
      break;
    case "oneway":
      text = `groups were compared by ordinary one-way ANOVA${post(o.postHoc)}${o.trend ? ", with a test for linear trend across the ordered groups" : ""}; equality of variances was checked with the Brown-Forsythe test`;
      ref("brownforsythe");
      break;
    case "rmanova": {
      const sph = o.sphericity === "gg" ? " with the Geisser-Greenhouse correction" : o.sphericity === "hf" ? " with the Huynh-Feldt correction" : o.sphericity === "auto" ? " with the Geisser-Greenhouse correction when Mauchly's test indicated non-sphericity" : "";
      if (o.sphericity === "gg" || o.sphericity === "auto") ref("gg");
      if (o.sphericity === "hf") ref("hf");
      text = `repeated measurements were compared by repeated-measures one-way ANOVA${sph} (a mixed-effects model with subjects as a random factor when values were missing)${post(o.postHoc === "gameshowell" || o.postHoc === "dunnettt3" || o.postHoc === "scheffe" ? "tukey" : o.postHoc)}`;
      break;
    }
    case "kruskal":
      text = `groups were compared with the Kruskal-Wallis test followed by Dunn's multiple comparisons (${o.dunnCompare === "control" ? "each group vs. the control" : "all pairs"}, ${DUNN_CORR[o.dunnCorrection ?? "bonferroni"]} correction)`;
      ref("kruskal");
      ref("dunn");
      if (o.trend) (text += "; an ordered trend was tested with the Jonckheere-Terpstra test"), ref("jt");
      if (o.medianTest) text += "; medians were compared with Mood's median test";
      break;
    case "friedman":
      text = `repeated measurements were compared with the Friedman test followed by Dunn's multiple comparisons (${DUNN_CORR[o.dunnCorrection ?? "bonferroni"]} correction)`;
      ref("friedman");
      ref("dunn");
      break;
    case "twoway": {
      const fr = o.factorNames?.[0]?.trim();
      const fc = o.factorNames?.[1]?.trim();
      const both = fr && fc ? `${fr}, ${fc}` : "both factors";
      if (o.repeated) {
        text = `data were analyzed with a two-way mixed-effects model (fixed effects of ${both} and their interaction; subjects as a random factor; restricted maximum likelihood with Satterthwaite degrees of freedom)`;
        ref("satterthwaite");
      } else text = `data were analyzed by two-way ANOVA (${fr && fc ? `${fr} × ${fc}, ` : ""}type III sums of squares)`;
      text += post(o.postHoc, "sidak");
      break;
    }
    case "threeway":
      text = "data were analyzed by three-way ANOVA (type III sums of squares)";
      break;
    case "rmtwowayboth":
      text = "data were analyzed by two-way ANOVA with repeated measures on both factors, with Geisser-Greenhouse and Huynh-Feldt corrections reported";
      ref("gg");
      break;
    case "nested":
      text = "groups were compared with a nested (hierarchical) mixed-effects model with subcolumns (for example animals or cultures) as a random factor, fit by restricted maximum likelihood with Satterthwaite degrees of freedom";
      ref("satterthwaite");
      break;
    case "multiplet": {
      const f = FDR[o.fdr ?? "bky"];
      ref(f.ref);
      text = `each row was compared with ${o.mtTest === "mannwhitney" ? "a Mann-Whitney test" : o.mtTest === "welch" ? "Welch's t test" : "an unpaired t test"}, and P values were corrected with ${f.text}${o.fdr === "bky" || o.fdr === "bh" || o.fdr === "by" ? ` (Q = ${o.fdrQ ?? 1}%)` : ""}`;
      break;
    }
    case "pcorrect": {
      const f = FDR[o.pMethod ?? "holmSidak"];
      ref(f.ref);
      text = `the list of P values was corrected with ${f.text}`;
      break;
    }
    case "equivalence":
      text = `equivalence was tested with two one-sided tests (margins ${o.eqLower ?? "?"} to ${o.eqUpper ?? "?"})`;
      ref("tost");
      break;
    case "ks2":
      text = "distributions were compared with the two-sample Kolmogorov-Smirnov test";
      break;
    case "normality":
      text = "normality was assessed with the D'Agostino-Pearson and Shapiro-Wilk tests";
      ref("dagostino");
      ref("shapiro");
      break;
    case "outliers":
      text = o.outlierMethod === "grubbs" ? `outliers were identified with the iterative Grubbs test (α = ${(o.outlierQ ?? 5) / 100})` : `outliers were identified with the ROUT method (robust regression with false-discovery-rate outlier detection, Q = ${o.outlierQ ?? 1}%)`;
      if (o.outlierMethod === "grubbs") ref("grubbs");
      break;
    case "freqdist":
      return null;
    case "correlation":
    case "corrmatrix":
      text = `associations were assessed with ${o.method === "spearman" ? "Spearman's rank" : o.method === "kendall" ? "Kendall's tau-b" : "Pearson"} correlation`;
      break;
    case "partialcorr":
      text = "partial correlation coefficients were computed controlling for the selected covariates";
      break;
    case "linreg":
      text = `linear regression was fit by least squares${o.lineThrough === "origin" ? " through the origin" : ""}${(o.datasets ?? t.datasets.map((_, i) => i)).length > 1 && !o.lineThrough ? "; slopes and intercepts were compared between data sets with F tests" : ""}`;
      break;
    case "nonlin": {
      const m = MODELS[o.model ?? "log_agonist_4pl"];
      const model = o.useEquation || !m ? "a user-defined equation" : `the ${sentenceModelName(m.name)} model`;
      const w = o.weighting && o.weighting !== "none" ? ` with ${o.weighting} weighting` : "";
      text = `curves were fit with ${model} by nonlinear least squares${w}${o.robust ? " (robust fit)" : ""}${o.shared?.length ? `, sharing ${o.shared.join(", ")} between data sets` : ""}`;
      break;
    }
    case "deming":
      text = `methods were compared by Deming regression (error ratio ${o.errorRatio ?? 1})`;
      ref("deming");
      break;
    case "blandaltman":
      text = "agreement between methods was assessed with Bland-Altman analysis (bias and 95% limits of agreement)";
      ref("ba");
      break;
    case "auc":
      text = `areas under the curve were computed by the trapezoid rule (baseline ${o.baseline ?? 0})`;
      break;
    case "smoothing":
      return null;
    case "multreg":
      text = "relationships with several predictors were analyzed by multiple linear regression";
      break;
    case "logistic":
      text = "binary outcomes were analyzed by logistic regression (odds ratios with Wald confidence intervals)";
      break;
    case "poisson":
      text = "counts were analyzed by Poisson regression";
      break;
    case "mixed": {
      const fam = o.mixedFamily ?? "gaussian";
      const slope = o.slopeVar != null ? " and a random slope" : "";
      text =
        fam === "gaussian"
          ? `repeated measurements were analyzed with a linear mixed-effects model with a random intercept${slope} for each subject, fit by restricted maximum likelihood with Satterthwaite degrees of freedom`
          : `repeated ${fam === "binomial" ? "binary outcomes" : "counts"} were analyzed with a ${fam === "binomial" ? "logistic" : "Poisson"} mixed-effects model with a random intercept${slope} for each subject, fit by the Laplace approximation, with Wald tests`;
      if (fam === "gaussian") ref("satterthwaite");
      break;
    }
    case "pca":
      text = `principal component analysis was performed on ${o.standardize === false ? "centered" : "standardized"} variables`;
      break;
    case "contingency":
      text = o.test === "chi2" || o.test === "chi2yates" ? `proportions were compared with the chi-square test${o.test === "chi2yates" ? " with Yates' continuity correction" : ""}` : "proportions were compared with Fisher's exact test";
      if (!o.test || o.test === "fisher") ref("fisher");
      if (o.trendTest) text += "; a trend across ordered columns was tested with the chi-square test for trend";
      break;
    case "mcnemar":
      text = "paired proportions were compared with McNemar's test";
      ref("mcnemar");
      break;
    case "binomial":
      text = `proportions were compared with ${o.p0 ?? 0.5} using the exact binomial test, with ${o.ciMethod === "wilson" ? "Wilson" : o.ciMethod === "wald" ? "Wald" : "Clopper-Pearson"} confidence intervals`;
      break;
    case "mantelhaenszel":
      text = "stratified 2 × 2 tables were combined with the Mantel-Haenszel method";
      ref("mh");
      break;
    case "survival": {
      const w = { logrank: "log-rank (Mantel-Cox)", "gehan-breslow": "Gehan-Breslow-Wilcoxon", "tarone-ware": "Tarone-Ware", "peto-peto": "Peto-Peto" }[o.survWeight ?? "logrank"];
      text = `survival was estimated by the Kaplan-Meier method and compared with the ${w} test${o.pairAdjust && o.pairAdjust !== "none" ? ` (pairwise comparisons with ${o.pairAdjust === "holm" ? "Holm" : "Bonferroni"} correction)` : ""}`;
      ref("km");
      ref("logrank");
      break;
    }
    case "cox":
      text = "hazard ratios were estimated by Cox proportional-hazards regression (Efron's method for ties)";
      ref("cox");
      break;
    case "roc":
      text = "diagnostic performance was summarized by the area under the ROC curve with DeLong confidence intervals";
      ref("delong");
      break;
    case "roccompare":
      text = "areas under ROC curves were compared with DeLong's test";
      ref("delong");
      break;
    default:
      return null;
  }
  return { text, refs };
}

function errorBarWords(g: GraphSpec): string | null {
  if (!(g.kind === "bar" || g.kind === "scatter" || g.kind === "xy")) return null;
  switch (g.format.errorBar) {
    case "sem":
      return "mean ± SEM";
    case "sd":
      return "mean ± SD";
    case "ci":
      return "mean with 95% confidence interval";
    case "iqr":
    case "quartiles":
      return "median with interquartile range";
    case "range":
      return "mean with range";
    default:
      return null;
  }
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The methods paragraph for a project (or for some of its analyses). */
/** Words for a calculation step, as they read in a methods section. */
const STEP_WORDS: Record<DerivedStep["kind"], (s: DerivedStep, src: DataTable) => string> = {
  log10x: () => "X values were log10-transformed",
  log10y: () => "values were log10-transformed",
  log2y: () => "values were log2-transformed",
  lny: () => "values were natural-log-transformed",
  multiply: (s) => `values were multiplied by ${s.factor ?? 1}`,
  normalizeMinMax: () => "values were normalized within each group (0% = smallest, 100% = largest mean)",
  normalizeControl: (s, src) => `values were expressed as a percentage of the mean of ${src.datasets[s.control ?? 0]?.title ?? "the control group"}`,
  normalizeFirstRow: () => "values were expressed as a percentage of each group's first value",
  baselineFirstRow: () => "each group's first value was subtracted as a baseline",
  baselineDataset: (s, src) => `the ${src.datasets[s.control ?? 0]?.title ?? "control"} values were subtracted as a baseline`,
};

/** Sentences on how analyzed data were calculated from the raw data (calculated tables). */
function preprocessing(p: Project, list: AnalysisSpec[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const a of list) {
    const t = p.tables.find((x) => x.id === a.tableId);
    if (!t?.derived || seen.has(t.id) || !t.derived.steps.length) continue;
    seen.add(t.id);
    const src = p.tables.find((x) => x.id === t.derived!.sourceId);
    if (!src) continue;
    const words = t.derived.steps.map((s) => STEP_WORDS[s.kind](s, src));
    const joined = words.length === 1 ? words[0] : `${words.slice(0, -1).join(", ")}, and then ${words[words.length - 1]}`;
    out.push(`Before analysis of ${t.name}, ${joined}.`);
  }
  return out;
}

export function methodsText(p: Project, analysisIds?: string[]): MethodsText {
  const list = p.analyses.filter((a) => !analysisIds || analysisIds.includes(a.id));
  const seen = new Set<string>();
  const sentences: string[] = [];
  const refKeys: string[] = [];
  for (const a of list) {
    const d = describe(a, p);
    if (!d) continue;
    const s = capital(d.text) + ".";
    if (seen.has(s)) continue;
    seen.add(s);
    sentences.push(s);
    for (const r of d.refs) if (!refKeys.includes(r)) refKeys.push(r);
  }
  const alphas = [...new Set(list.map((a) => a.options.alpha ?? 0.05))];
  const levels = [...new Set(list.map((a) => a.options.confidenceLevel ?? 0.95))];
  const bars = [...new Set((analysisIds ? [] : p.graphs).map(errorBarWords).filter((x): x is string => !!x))];
  const parts: string[] = [];
  parts.push(`Statistical analyses were performed with Finch ${pkg.version}.`);
  parts.push(...preprocessing(p, list));
  parts.push(...sentences);
  if (bars.length) parts.push(`Graphs show ${bars.length === 1 ? bars[0] : bars.slice(0, -1).join(", ") + " or " + bars[bars.length - 1]}${bars.length > 1 ? " (as stated in each legend)" : ""}.`);
  if (list.length) {
    const aText = alphas.length === 1 ? `P < ${alphas[0]}` : `P below the threshold stated for each analysis`;
    parts.push(`${aText} was considered statistically significant${list.some((a) => a.options.tails === "greater" || a.options.tails === "less") ? "" : "; all tests were two-tailed"}${levels.length === 1 ? `, and confidence intervals are ${pct(levels[0])}` : ""}.`);
  }
  const references = refKeys.map((k) => REFS[k]).filter(Boolean);
  return { paragraph: parts.join(" "), references };
}
