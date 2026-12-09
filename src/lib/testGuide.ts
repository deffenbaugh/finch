/**
 * "Which test should I use?": a few plain questions that end at one of Finch's analyses, with the
 * reason and the kind of data table it needs.
 */
import type { AnalysisType, TableKind } from "../types";

export interface GuideAnswer {
  /** Short label on the answer button. */
  label: string;
  /** One line under the label. */
  hint?: string;
  /** The next question, or the recommendation. */
  next: string | GuideResult;
}

export interface GuideQuestion {
  id: string;
  question: string;
  help?: string;
  answers: GuideAnswer[];
}

export interface GuideResult {
  analysis: AnalysisType;
  /** Why this test fits the answers. */
  why: string;
  /** The table to enter the data in. */
  table: TableKind;
  /** Other analyses worth running alongside. */
  also?: AnalysisType[];
}

const NORMAL_HELP =
  "Most measurements (weights, concentrations after log transform, blood pressure) are close enough. Counts of rare events, times, and ratios are often skewed. With fewer than ~10 values per group a normality test can't tell you, so go by what you know about the measurement; with large groups (30+), t tests and ANOVA are robust anyway.";

const r = (analysis: AnalysisType, table: TableKind, why: string, also?: AnalysisType[]): GuideResult => ({ analysis, table, why, also });

export const GUIDE: Record<string, GuideQuestion> = {
  start: {
    id: "start",
    question: "What do you want to find out?",
    answers: [
      { label: "Whether groups differ", hint: "treatment vs. control, several doses, genotypes…", next: "outcome" },
      { label: "How two or more variables are related", hint: "correlation, regression, curves", next: "relation" },
      { label: "How long until an event happens", hint: "survival, time to relapse", next: "survival" },
      { label: "How well a test or marker tells cases from controls", hint: "ROC curves", next: "diagnostic" },
      { label: "Describe my data or check assumptions", hint: "mean, SD, normality, outliers", next: "describe" },
      { label: "Test many things at once", hint: "genes, proteins, a list of P values", next: "many" },
    ],
  },
  outcome: {
    id: "outcome",
    question: "What kind of values did you measure?",
    answers: [
      { label: "Measurements", hint: "numbers on a scale: concentration, size, score", next: "design" },
      { label: "Counts of subjects in categories", hint: "responded / not, alive / dead, genotype frequencies", next: "counts" },
      { label: "Time until an event", next: "survival" },
    ],
  },
  design: {
    id: "design",
    question: "How are the groups arranged?",
    answers: [
      { label: "Two groups", next: "two_paired" },
      { label: "Three or more groups", hint: "one factor: dose, genotype, treatment", next: "many_paired" },
      { label: "Two factors at once", hint: "genotype × treatment, drug × time", next: "twofactor" },
      { label: "Several measurements per animal or culture", hint: "cells within mice, wells within plates", next: r("nested", "nested", "Values from the same animal or culture are not independent. A nested (mixed-effects) analysis treats each animal as one unit, so the many values from one animal don't overstate the evidence (pseudoreplication).") },
      { label: "One group against a known value", hint: "is the mean different from 100%?", next: r("onesample", "column", "The one-sample t test compares the mean with a fixed value; the Wilcoxon signed-rank test (shown alongside) does the same without assuming a normal distribution.") },
      { label: "Show that two groups are the same", hint: "within a margin you choose", next: r("equivalence", "column", "A non-significant difference doesn't show equality. The two one-sided tests (TOST) check that the whole confidence interval of the difference lies inside the margins you consider unimportant.") },
    ],
  },
  two_paired: {
    id: "two_paired",
    question: "Were the same subjects measured in both groups?",
    help: "Paired: before and after in the same patient, left vs. right eye, littermates matched in pairs. Unpaired: different subjects in each group.",
    answers: [
      { label: "Yes, paired", next: "two_paired_normal" },
      { label: "No, different subjects", next: "two_unpaired_normal" },
    ],
  },
  two_paired_normal: {
    id: "two_paired_normal",
    question: "Are the differences between pairs roughly normally distributed?",
    help: NORMAL_HELP,
    answers: [
      { label: "Yes, or the groups are large", next: r("ttest", "column", "The paired t test compares the mean of the differences with zero; pairing removes the variation between subjects, so it is more powerful than an unpaired test. In the analysis options, choose Paired.") },
      { label: "No, or not sure with small groups", next: r("wilcoxon", "column", "The Wilcoxon matched-pairs test uses the ranks of the differences, so it does not assume normality.") },
    ],
  },
  two_unpaired_normal: {
    id: "two_unpaired_normal",
    question: "Are the values in each group roughly normally distributed?",
    help: NORMAL_HELP,
    answers: [
      { label: "Yes, with similar spread", next: r("ttest", "column", "The unpaired t test compares the two means.") },
      { label: "Yes, but the spreads differ", hint: "one SD is much larger", next: r("ttest", "column", "Welch's t test compares the means without assuming equal SDs. In the analysis options, tick Welch's correction (many statisticians use it by default).") },
      { label: "No, skewed, or ranks", next: r("mannwhitney", "column", "The Mann-Whitney test compares the two groups by ranks, so it does not assume normality. It tests whether values in one group tend to be larger.") },
    ],
  },
  many_paired: {
    id: "many_paired",
    question: "Were the same subjects measured in every group?",
    help: "For example the same mice at 0, 1 and 2 hours, or each donor's cells under every treatment.",
    answers: [
      { label: "Yes, repeated measures", next: "many_rm_normal" },
      { label: "No, different subjects", next: "many_normal" },
    ],
  },
  many_rm_normal: {
    id: "many_rm_normal",
    question: "Are the values roughly normally distributed?",
    help: NORMAL_HELP,
    answers: [
      { label: "Yes", next: r("rmanova", "column", "Repeated-measures one-way ANOVA accounts for each subject being measured under every treatment. Finch corrects for unequal variances of the differences (sphericity) if you choose, and fits a mixed-effects model when values are missing.") },
      { label: "No, or not sure", next: r("friedman", "column", "The Friedman test ranks the values within each subject, so it does not assume normality.") },
    ],
  },
  many_normal: {
    id: "many_normal",
    question: "Are the values in each group roughly normally distributed?",
    help: NORMAL_HELP,
    answers: [
      { label: "Yes, with similar spread", next: r("oneway", "column", "One-way ANOVA tests whether any group mean differs; then compare the groups with Tukey's test (all pairs) or Dunnett's test (each vs. a control), chosen in the analysis options.") },
      { label: "Yes, but the spreads differ", next: r("oneway", "column", "Use one-way ANOVA and read Welch's ANOVA in the results; for comparisons choose Games-Howell or Dunnett's T3, which don't assume equal SDs.") },
      { label: "No, skewed, or ranks", next: r("kruskal", "column", "The Kruskal-Wallis test compares groups by ranks; Dunn's test then compares pairs of groups.") },
    ],
  },
  twofactor: {
    id: "twofactor",
    question: "Were subjects measured repeatedly?",
    answers: [
      { label: "No, every value is a different subject", next: r("twoway", "grouped", "Two-way ANOVA tests each factor and whether the effect of one depends on the other (interaction). Put one factor in rows and the other in data sets.") },
      { label: "Yes, over one factor", hint: "the same mice measured at every time point", next: r("twoway", "grouped", "Two-way ANOVA with repeated measures (a mixed-effects model): each subcolumn is one subject followed across the rows. Tick Repeated measures in the analysis options; Finch handles missing values.") },
      { label: "Yes, over both factors", hint: "each subject gets every combination", next: r("rmtwowayboth", "grouped", "Each subject (subcolumn) is measured in every row × data set combination, so both factors are within-subject.") },
      { label: "There are three factors", next: r("threeway", "grouped", "Three-way ANOVA. Name the data sets “level of factor 2 / level of factor 3”, for example “Male / Drug”.") },
    ],
  },
  counts: {
    id: "counts",
    question: "How were the subjects counted?",
    answers: [
      { label: "Two or more groups, each with an outcome", hint: "responded / not in drug and placebo groups", next: r("contingency", "contingency", "Fisher's exact test (or chi-square for large counts) tests whether the outcome depends on the group; for a 2×2 table Finch also gives the relative risk and odds ratio. Put groups in columns and outcomes in rows.") },
      { label: "The same subjects twice", hint: "positive / negative before and after", next: r("mcnemar", "contingency", "McNemar's test uses only the subjects whose result changed, which is right for paired yes/no data.") },
      { label: "One proportion against a known value", next: r("binomial", "contingency", "The exact binomial test compares an observed proportion with a hypothetical one, with a confidence interval for the proportion.") },
      { label: "Several 2×2 tables (strata)", hint: "the same comparison in several centers", next: r("mantelhaenszel", "contingency", "The Mantel-Haenszel method combines the 2×2 tables into one odds ratio, adjusting for the strata.") },
    ],
  },
  survival: {
    id: "survival",
    question: "What do you need?",
    answers: [
      { label: "Survival curves and a comparison of groups", next: r("survival", "survival", "Kaplan-Meier curves with the log-rank test; subjects lost to follow-up are counted until they leave (censored).", ["cox"]) },
      { label: "Hazard ratios adjusted for other variables", hint: "age, sex, dose…", next: r("cox", "multivar", "Cox proportional-hazards regression gives hazard ratios for each variable, adjusted for the others.") },
    ],
  },
  relation: {
    id: "relation",
    question: "What are you looking for?",
    answers: [
      { label: "Whether two variables go together", next: "corr_normal" },
      { label: "A straight line to predict Y from X", hint: "or a standard curve to read unknowns", next: r("linreg", "xy", "Linear regression gives the slope, intercept and R², compares lines between data sets, and reads unknown X values off the line.") },
      { label: "A curve", hint: "dose-response, binding, enzyme kinetics, decay", next: r("nonlin", "xy", "Curve fitting (nonlinear regression) fits a model such as the four-parameter logistic or Michaelis-Menten and reports EC50, Km, half-life and so on.") },
      { label: "Whether two methods agree", hint: "new device vs. reference", next: r("blandaltman", "column", "Bland-Altman analysis shows the bias between the methods and the limits within which 95% of differences fall. Correlation is the wrong tool here: two methods can correlate well and still disagree.", ["deming"]) },
      { label: "One outcome and several predictors", next: "multi_outcome" },
      { label: "Area under a curve", hint: "glucose tolerance, drug exposure", next: r("auc", "xy", "Area under the curve by the trapezoid rule, relative to a baseline you choose.") },
    ],
  },
  corr_normal: {
    id: "corr_normal",
    question: "Are both variables roughly normally distributed, with a straight-line relationship?",
    help: NORMAL_HELP,
    answers: [
      { label: "Yes", next: r("correlation", "xy", "Pearson correlation measures how close the points are to a straight line.") },
      { label: "No, or the relation is curved but steady", next: r("correlation", "xy", "Spearman rank correlation (choose Spearman in the options) measures whether Y tends to rise or fall with X, without assuming a straight line or normality.") },
    ],
  },
  multi_outcome: {
    id: "multi_outcome",
    question: "What kind of outcome?",
    answers: [
      { label: "A measurement", next: r("multreg", "multivar", "Multiple linear regression estimates the effect of each predictor, holding the others constant.") },
      { label: "Yes / no (0 or 1)", next: r("logistic", "multivar", "Logistic regression gives an odds ratio for each predictor.") },
      { label: "A count", hint: "number of events per subject", next: r("poisson", "multivar", "Poisson regression gives a rate ratio for each predictor; add an exposure variable if subjects were followed for different times.") },
      { label: "Time until an event", next: r("cox", "multivar", "Cox regression gives an adjusted hazard ratio for each predictor.") },
    ],
  },
  diagnostic: {
    id: "diagnostic",
    question: "How many markers?",
    answers: [
      { label: "One marker", next: r("roc", "column", "The ROC curve shows sensitivity and specificity at every cutoff; the area under it summarizes how well the marker separates patients from controls.") },
      { label: "Two markers to compare", next: r("roccompare", "multivar", "DeLong's test compares the areas under two ROC curves, measured on the same or different subjects.") },
    ],
  },
  describe: {
    id: "describe",
    question: "What do you need?",
    answers: [
      { label: "Mean, SD, median, confidence intervals", next: r("descriptive", "column", "Descriptive statistics for each data set.") },
      { label: "Whether the data look normally distributed", next: r("normality", "column", "Normality tests (D'Agostino-Pearson, Shapiro-Wilk and others). With small samples they can't tell much; a QQ plot helps.") },
      { label: "Find outliers", next: r("outliers", "column", "ROUT or Grubbs' test flags values that are unlikely to come from the same distribution. Only remove a value for a reason you would also accept if it went the other way.") },
      { label: "A histogram", next: r("freqdist", "column", "A frequency distribution: counts or percentages in bins of equal width.") },
    ],
  },
  many: {
    id: "many",
    question: "What do you have?",
    answers: [
      { label: "Two conditions measured for many genes or proteins", next: r("multiplet", "grouped", "A t test for each row, with a false discovery rate correction so that only a small, known share of the “discoveries” are false. Pair it with a volcano plot.") },
      { label: "A list of P values", next: r("pcorrect", "column", "Correct the P values for multiple comparisons (Holm-Šídák, Benjamini-Hochberg and others).") },
    ],
  },
};

/** Every recommendation the guide can make (for tests). */
export function allResults(): GuideResult[] {
  return Object.values(GUIDE).flatMap((q) => q.answers.map((a) => a.next).filter((n): n is GuideResult => typeof n !== "string"));
}
