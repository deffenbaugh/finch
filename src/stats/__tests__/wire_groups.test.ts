/** Group comparisons and descriptive statistics wired into analyses (round 2). Reference values from R (snippets in comments). */
import { describe, expect, it } from "vitest";
import { buildSample, SAMPLES } from "../../lib/samples";
import { analysisInfo, ANALYSES, runAnalysis, type ResultSheet } from "../../lib/analyses";
import type { AnalysisOptions, AnalysisType, DataTable } from "../../types";

const MINE: AnalysisType[] = ["descriptive", "normality", "onesample", "outliers", "freqdist", "ttest", "mannwhitney", "wilcoxon", "oneway", "rmanova", "kruskal", "friedman", "twoway", "nested", "multiplet", "threeway", "rmtwowayboth", "equivalence", "ks2", "pcorrect"];

function run(t: DataTable, type: AnalysisType, options: AnalysisOptions = {}): ResultSheet {
  return runAnalysis({ id: "a", name: type, tableId: t.id, type, options: { ...analysisInfo(type).defaults(t), ...options } }, t);
}

describe("smoke: every group analysis runs with default options on every sample", () => {
  it("no errors, no NaN / undefined in the result sheets", () => {
    let ran = 0;
    for (const s of SAMPLES) {
      const t = buildSample(s.id).tables[0];
      for (const info of ANALYSES.filter((a) => MINE.includes(a.type) && a.kinds.includes(t.kind))) {
        // two-way ANOVA on an XY table needs two or more curves (data sets); one curve is correctly refused
        if (info.type === "twoway" && t.kind === "xy" && t.datasets.length < 2) continue;
        for (const extra of [{}, { confidenceLevel: 0.9, alpha: 0.01 }]) {
          const r = run(t, info.type, extra);
          expect(r.error, `${s.id}/${info.type}: ${r.error}`).toBeUndefined();
          expect(r.sections.length).toBeGreaterThan(0);
          expect(JSON.stringify(r.sections), `${s.id}/${info.type}`).not.toMatch(/NaN|undefined/);
          ran++;
        }
      }
    }
    expect(ran).toBeGreaterThan(30);
  });
});

// ------------------------------------------------------------------ helpers

import { newTable } from "../../lib/factory";
import * as S from "../index";

function section(r: ResultSheet, title: string) {
  const s = r.sections.find((x) => x.title.startsWith(title));
  if (!s) throw new Error(`no section "${title}" in ${r.sections.map((x) => x.title).join(" | ")} ${r.error ?? ""}`);
  return s;
}
/** Value of the row whose label starts with `label` (first match). */
function row(r: ResultSheet, title: string, label: string): string {
  const s = section(r, title);
  const x = s.rows?.find(([k]) => k.startsWith(label));
  if (!x) throw new Error(`no row "${label}" in ${title}: ${JSON.stringify(s.rows)}`);
  return x[1];
}
/** Cell of a table section: row whose first cell starts with rowLabel, column index col. */
function cell(r: ResultSheet, title: string, rowLabel: string, col: number): string {
  const s = section(r, title);
  const x = s.table?.rows.find((rr) => rr[0].startsWith(rowLabel));
  if (!x) throw new Error(`no table row "${rowLabel}" in ${title}`);
  return x[col];
}
const num = (s: string) => Number((s.match(/-?\d+(\.\d+)?(e-?\d+)?/) ?? ["NaN"])[0]);
const nums = (s: string) => (s.match(/-?\d+(\.\d+)?(e-?\d+)?/g) ?? []).map(Number);
/** Relative closeness for 4-significant-digit output. */
function near(actual: number, expected: number, rel = 6e-4) {
  expect(Math.abs(actual - expected), `${actual} vs ${expected}`).toBeLessThanOrEqual(rel * Math.max(1e-12, Math.abs(expected)) + 1e-12);
}

function columnTable(cols: number[][]): DataTable {
  const n = Math.max(...cols.map((c) => c.length));
  const t = newTable("column", { datasets: cols.length, rows: n });
  cols.forEach((c, i) => (t.datasets[i].values[0] = Array.from({ length: n }, (_, k) => c[k] ?? null)));
  return t;
}

const A = [12.1, 14.3, 11.8, 13.5, 15.2, 12.9, 14.1, 13.3];
const B = [15.4, 16.8, 14.9, 17.2, 16.1, 15.7, 18.0, 13.9];
const B2 = [11.0, 16.8, 14.9, 17.2, 16.1, 15.7, 18.0, 13.9];

// ------------------------------------------------------------------ global options

describe("confidence level and alpha", () => {
  it("unpaired t test: 90% CI, Cohen's d / Hedges' g with noncentral-t CIs, alpha in the labels", () => {
    // tt <- t.test(B, A, var.equal=TRUE, conf.level=0.9)  → t 4.223715639, df 14, P 8.50437553e-4, CI 1.515787249 to 3.684212751
    // d = (mean(B)-mean(A))/sp = 2.111857819; CI by inverting pt(t, df, ncp): 1.034633173 to 3.131580708
    // g = d·J(14) = 1.996313283, CI 0.978026043 to 2.960244816
    const t = columnTable([A, B]);
    const r = run(t, "ttest", { confidenceLevel: 0.9, alpha: 0.01 });
    expect(r.error).toBeUndefined();
    expect(row(r, "Unpaired t test", "t, df")).toBe("t=4.224, df=14");
    expect(row(r, "Unpaired t test", "P value")).toBe("0.0009");
    expect(row(r, "Unpaired t test", "Significant (α = 0.01)?")).toBe("Yes");
    const [lo, hi] = nums(row(r, "How big", "90% CI"));
    near(lo, 1.515787249);
    near(hi, 3.684212751);
    const d = nums(row(r, "Effect size", "Cohen's d"));
    near(d[d.length - 3], 2.111857819);
    near(d[d.length - 2], 1.034633173);
    near(d[d.length - 1], 3.131580708);
    const g = nums(row(r, "Effect size", "Hedges' g"));
    near(g[g.length - 3], 1.996313283);
    near(g[g.length - 2], 0.978026043);
    near(g[g.length - 1], 2.960244816);
    expect(section(r, "Unpaired t test").reportSentence).toContain("Hedges' g = 1.996 [90% CI 0.978 to 2.96]");
    expect(r.assumptions?.map((a) => a.name)).toEqual(["Normality of each group", "Equal standard deviations (Brown-Forsythe)"]);
  });

  it("paired t test: dz with CI, d_av, and the same result from summary data", () => {
    // tp <- t.test(B, A, paired=TRUE) → t 5.98169862, df 7, P 5.52256734e-4, CI 1.572194447 to 3.627805553
    // dz = 2.114849827, 95% CI (noncentral t) 0.810080970 to 3.381928760; d_av = mean(dd)/((sd(A)+sd(B))/2) = 2.117544971
    const t = columnTable([A, B]);
    const r = run(t, "ttest", { paired: true });
    expect(row(r, "Paired t test", "t, df")).toBe("t=5.982, df=7");
    const dz = nums(row(r, "Effect size", "Cohen's dz"));
    near(dz[dz.length - 3], 2.114849827);
    near(dz[dz.length - 2], 0.81008097);
    near(dz[dz.length - 1], 3.38192876);
    near(num(row(r, "Effect size", "Cohen's d_av")), 2.117544971);
    expect(r.assumptions?.[0].name).toMatch(/differences/);
    // summary data: mean(dd) = 2.6, sd(dd) = 1.229401713, n = 8
    const s = newTable("column", { datasets: 2, rows: 1, entryMode: "meanSdN" });
    s.datasets[0].values = [[13.4], [1.1], [8]];
    s.datasets[1].values = [[16], [1.2], [8]];
    const rs = run(s, "ttest", { paired: true, diffMean: 2.6, diffSd: 1.229401712797, diffN: 8 });
    expect(rs.error).toBeUndefined();
    expect(row(rs, "Paired t test", "t, df")).toBe("t=5.982, df=7");
    expect(row(rs, "Paired t test", "P value")).toBe("0.0006");
    const ci = nums(row(rs, "How big", "95% CI"));
    near(ci[ci.length - 2], 1.572194447);
    near(ci[ci.length - 1], 3.627805553);
    expect(run(s, "ttest", { paired: true }).error).toMatch(/differences/);
  });

  it("Mann-Whitney and Wilcoxon: rank-biserial correlations with CIs", () => {
    // w <- wilcox.test(A, B): W = 4, P = 0.0018648; r = 1 - 2*4/64 = 0.875; Fisher-z CI 0.6474055 to 0.9593139
    const t = columnTable([A, B, B2]);
    const r = run(t, "mannwhitney");
    expect(row(r, "Mann Whitney", "P value")).toBe("0.0019");
    const rb = nums(row(r, "Effect size", "Rank-biserial"));
    near(rb[rb.length - 3], 0.875);
    near(rb[rb.length - 2], 0.6474055264);
    near(rb[rb.length - 1], 0.9593138581);
    // wilcox.test(B2, A, paired=TRUE): V = 33, P = 0.0390625; r = (33 - 3)/36 = 0.8333; CI 0.3980585 to 0.9623332
    const w = run(t, "wilcoxon", { a: 0, b: 2 });
    expect(row(w, "Wilcoxon", "P value")).toBe("0.0391");
    const rw = nums(row(w, "Effect size", "Matched-pairs"));
    near(rw[rw.length - 3], 0.8333333333);
    near(rw[rw.length - 2], 0.3980584725);
    near(rw[rw.length - 1], 0.9623332268);
    expect(section(w, "Wilcoxon").reportSentence).toContain("P = 0.0391");
  });

  it("one-sample t test CI follows the confidence level", () => {
    // o <- t.test(A, mu=13, conf.level=0.9): CI of mean - 13 = -0.3620487 to 1.1620487, P 0.3531214
    const r = run(columnTable([A]), "onesample", { hypothetical: 13, confidenceLevel: 0.9 });
    const [lo, hi] = nums(cell(r, "One sample t test", "90% CI", 1));
    near(lo, -0.3620486779);
    near(hi, 1.1620486779);
    expect(cell(r, "One sample t test", "P value", 1)).toBe("0.3531");
  });
});

// ------------------------------------------------------------------ describing data

describe("descriptive statistics and normality", () => {
  const x = [3.1, 4.7, 2.2, 5.9, 3.8, 4.4, 7.6, 2.9, 3.3, 4.1, 6.2, 3.6];
  it("harmonic mean, CV, skewness, kurtosis, CI of the mean and of the median at 90%", () => {
    // 1/mean(1/x) = 3.85576659; 100*sd/mean = 36.1707522; mean ± qt(.95, 11) sem = 3.507209429 to 5.126123904
    // median CI: l = max k with pbinom(k-1, 12, .5) <= 0.05 → sort(x)[l] = 3.1, sort(x)[n-l+1] = 5.9; coverage 1-2*pbinom(l-1,12,.5) = 0.96142578
    // G1 = 0.871456190, G2 = 0.283023660 (moment formulas with small-sample corrections)
    const r = run(columnTable([x]), "descriptive", { confidenceLevel: 0.9 });
    near(num(cell(r, "Descriptive statistics", "Harmonic mean", 1)), 3.85576659287);
    near(num(cell(r, "Descriptive statistics", "Coefficient of variation", 1)), 36.17075221841);
    near(num(cell(r, "Descriptive statistics", "Lower 90% CI of mean", 1)), 3.50720942927);
    near(num(cell(r, "Descriptive statistics", "Upper 90% CI of mean", 1)), 5.12612390406);
    expect(num(cell(r, "Descriptive statistics", "Lower 90% CI of median", 1))).toBe(3.1);
    expect(num(cell(r, "Descriptive statistics", "Upper 90% CI of median", 1))).toBe(5.9);
    near(num(cell(r, "Descriptive statistics", "Actual confidence", 1)), 96.142578125);
    near(num(cell(r, "Descriptive statistics", "Skewness", 1)), 0.871456190139);
    near(num(cell(r, "Descriptive statistics", "Kurtosis", 1)), 0.283023660029);
    expect(section(r, "Descriptive statistics").reportSentence).toMatch(/mean 4\.317 ± 1\.561 \(SD\)/);
  });
  it("summary-data CI uses the confidence level", () => {
    // 10 ± qt(0.995, 9) * 2/sqrt(10) = 7.944652 to 12.055348
    const s = newTable("column", { datasets: 1, rows: 1, entryMode: "meanSdN" });
    s.datasets[0].values = [[10], [2], [10]];
    const r = run(s, "descriptive", { confidenceLevel: 0.99 });
    near(num(cell(r, "Descriptive statistics", "Lower 99% CI", 1)), 10 - 3.249835541592 * 2 / Math.sqrt(10));
  });
  it("lognormality: likelihood comparison of the normal and lognormal models", () => {
    // llN <- sum(dnorm(x, mean(x), sd_mle, log=TRUE)) = -21.851964; llL <- sum(dlnorm(x, mean(log x), sd_mle(log x), log=TRUE)) = -20.838408
    // LR = 2.75538045, P(lognormal) = 0.733715395
    const r = run(columnTable([x]), "normality", { lognormal: true });
    near(num(cell(r, "Which distribution", "Log-likelihood, normal", 1)), -21.85196400835);
    near(num(cell(r, "Which distribution", "Log-likelihood, lognormal", 1)), -20.83840848169);
    near(num(cell(r, "Which distribution", "Likelihood ratio", 1)), 2.75538044783);
    near(num(cell(r, "Which distribution", "Probability", 1)), 73.371539478);
    expect(cell(r, "Which distribution", "More likely", 1)).toBe("Lognormal");
    expect(run(columnTable([x]), "normality", { alpha: 0.1 }).sections[0].table!.rows.some((rr) => rr[0].includes("alpha=0.1"))).toBe(true);
  });
});

// ------------------------------------------------------------------ ANOVA family

describe("one-way, repeated-measures and nonparametric ANOVA", () => {
  const g1 = [4.2, 5.1, 3.9, 4.8, 5.5, 4.4];
  const g2 = [5.9, 6.3, 5.2, 7.1, 6.6, 5.8, 6.0];
  const g3 = [7.4, 9.8, 6.1, 8.8, 11.2, 7.9];
  it("one-way: η², ω², linear trend, Dunnett T3, Brown-Forsythe assumption", () => {
    // a <- anova(lm(y ~ g)): F 18.11099, P 7.7648e-05, SSB 46.18895990, SSW 20.40261905, MSE 1.27516369
    // eta2 = 0.693615629, omega2 = (SSB - 2 MSE)/(SST + MSE) = 0.643004671
    // linear trend, c = (-1, 0, 1): L = 3.883333, t = 5.956379, P = 2.01164514e-05, slope = L/sum(c^2) = 1.9416667, F = 35.47845
    // car::leveneTest(y ~ g) (center = median): F 4.67169, P 0.025237
    const t = columnTable([g1, g2, g3]);
    const r = run(t, "oneway", { trend: true, postHoc: "dunnettt3", confidenceLevel: 0.9 });
    expect(row(r, "ANOVA summary", "F (DFn, DFd)")).toBe("18.111 (2, 16)");
    near(num(row(r, "Effect size", "Eta squared")), 0.693615628731);
    near(num(row(r, "Effect size", "Omega squared")), 0.643004670957);
    near(num(row(r, "Test for linear trend", "Slope")), 1.94166666667);
    near(nums(row(r, "Test for linear trend", "F (1, DFd)"))[0], 35.478451646);
    expect(row(r, "Test for linear trend", "P value")).toBe("<0.0001");
    const bf = r.assumptions!.find((a) => a.name.startsWith("Equal standard deviations"))!;
    expect(bf.ok).toBe(false);
    expect(bf.detail).toContain("P = 0.0252");
    // Dunnett T3 table equals the stats routine (verified against reference values in groups2.test.ts) at the 90% level
    const t3 = S.dunnettT3Raw([g1, g2, g3], ["Data Set-A", "Data Set-B", "Data Set-C"], 0.1);
    const sec = section(r, "Dunnett's T3");
    expect(sec.table!.headers).toContain("90% CI of diff.");
    expect(sec.table!.rows.map((x) => x[x.length - 1])).toEqual(t3.map((c) => (c.pAdjusted < 0.0001 ? "<0.0001" : c.pAdjusted.toFixed(4))));
    expect(r.brackets.length).toBe(3);
    expect(section(r, "ANOVA summary").reportSentence).toContain("F(2, 16) = 18.111, P < 0.0001, η² = 0.6936, ω² = 0.643");
  });

  it("repeated measures: Mauchly's test, GG / HF epsilons and the chosen correction", () => {
    // mlm <- lm(M ~ 1); mauchly.test(mlm, X = ~1): W = 0.296367848, P = 0.229703654
    // car::Anova(mlm, idata, idesign = ~f, type = 3): F 40.76679 (3, 21); GG eps 0.645247254, HF eps 0.887654450
    const M = [
      [10, 12, 9, 14, 11, 13, 10, 12],
      [12, 15, 10, 17, 12, 16, 13, 15],
      [13, 14, 12, 20, 15, 17, 13, 19],
      [15, 17, 13, 22, 15, 21, 14, 20],
    ];
    const t = columnTable(M);
    const r = run(t, "rmanova", { sphericity: "gg" });
    near(num(row(r, "Sphericity", "Mauchly's W")), 0.296367848);
    expect(row(r, "Sphericity", "P value (Mauchly)")).toBe("0.2297");
    near(num(row(r, "Sphericity", "Geisser-Greenhouse epsilon")), 0.645247253516);
    near(num(row(r, "Sphericity", "Huynh-Feldt epsilon")), 0.887654449855);
    const df = nums(row(r, "Repeated measures ANOVA summary", "F (DFn, DFd)"));
    near(df[0], 40.76679);
    near(df[1], 3 * 0.645247253516);
    near(df[2], 21 * 0.645247253516);
    expect(row(r, "Repeated measures ANOVA summary", "Sphericity correction")).toMatch(/^Geisser-Greenhouse/);
    // automatic: Mauchly P = 0.23 ≥ 0.05, so no correction
    expect(row(run(t, "rmanova", { sphericity: "auto" }), "Repeated measures ANOVA summary", "Sphericity correction")).toMatch(/^None/);
    expect(run(t, "rmanova", { sphericity: "auto" }).assumptions![0].ok).toBe(true);
  });

  it("Kruskal-Wallis and Friedman: Dunn's test with a control or all pairs and a choice of correction", () => {
    // R = rank(y); z = (Ri - Rj)/sqrt(N(N+1)/12 (1/ni + 1/nj)); p = 2 pnorm(-|z|)
    // kruskal.test: chi2 = 13.34558824, P = 0.00126486; p.adjust(p, "holm") = 0.11283380, 0.00077709, 0.11283380
    // vs. control (group 1), Šídák: 1 - (1 - p)^2 = 0.10965093, 0.00051800
    const k1 = [2.1, 3.4, 1.9, 2.8, 3.0];
    const k2 = [3.9, 4.4, 5.1, 3.6, 4.8, 4.1];
    const k3 = [6.2, 5.5, 7.8, 6.9, 5.9];
    const t = columnTable([k1, k2, k3]);
    const r = run(t, "kruskal", { dunnCorrection: "holm" });
    near(num(row(r, "Kruskal-Wallis test", "Kruskal-Wallis statistic")), 13.34558824);
    expect(row(r, "Kruskal-Wallis test", "P value")).toBe("0.0013");
    const holm = section(r, "Dunn's multiple comparisons test").table!.rows.map((x) => x[x.length - 1]);
    expect(holm).toEqual(["0.1128", "0.0008", "0.1128"]);
    const c = run(t, "kruskal", { dunnCorrection: "sidak", dunnCompare: "control", control: 0 });
    expect(section(c, "Dunn's multiple comparisons test").table!.rows.map((x) => x[x.length - 1])).toEqual(["0.1097", "0.0005"]);
    // friedman.test(M): chi2 = 22.42307692, P = 5.3258773e-05
    // Dunn after Friedman: z = (Ri - Rj)/sqrt(k(k+1)/(6n)), Bonferroni: 0.39490277, 0.02205367, 3.2072e-05, 1, 0.04023765, 0.59856042
    const M = [
      [10, 12, 9, 14, 11, 13, 10, 12],
      [12, 15, 10, 17, 12, 16, 13, 15],
      [13, 14, 12, 20, 15, 17, 13, 19],
      [15, 17, 13, 22, 15, 21, 14, 20],
    ];
    const f = run(columnTable(M), "friedman");
    near(num(row(f, "Friedman test", "Friedman statistic")), 22.42307692);
    expect(section(f, "Dunn's multiple comparisons test").table!.rows.map((x) => x[x.length - 1])).toEqual(["0.3949", "0.0221", "<0.0001", ">0.9999", "0.0402", "0.5986"]);
    expect(f.brackets.length).toBe(6);
  });
});

describe("two-way ANOVA", () => {
  // cells R1C1, R1C2, R1C3, R2C1, R2C2, R2C3 (n = 4 each)
  const v = [
    [5.1, 6.2, 5.8, 6.6],
    [7.2, 8.1, 6.9, 7.7],
    [6.0, 6.4, 5.5, 7.1],
    [5.9, 6.8, 6.1, 7.3],
    [9.4, 10.2, 8.8, 9.9],
    [6.5, 7.0, 6.2, 7.4],
  ];
  // anova(lm(y ~ Rf*Cf)): Rf F 18.71879 P 0.00040649; Cf F 33.91789 P 7.8422e-07; Rf:Cf F 4.26209 P 0.0305263; residual df 18
  // partial eta² = SS/(SS + SSres): R 0.509787703, C 0.790297217, R×C 0.321374046
  const expectTwoWay = (r: ResultSheet) => {
    expect(r.error).toBeUndefined();
    expect(cell(r, "Source of Variation", "Interaction", 5)).toBe("4.262 (2, 18)");
    expect(cell(r, "Source of Variation", "Interaction", 2)).toBe("0.0305");
    expect(cell(r, "Source of Variation", "Row factor", 2)).toBe("0.0004");
    near(num(cell(r, "Source of Variation", "Row factor", 6)), 0.509787703336);
    near(num(cell(r, "Source of Variation", "Column factor", 6)), 0.790297216543);
    near(num(cell(r, "Source of Variation", "Interaction", 6)), 0.321374045802);
  };
  it("raw data: partial η²", () => {
    const t = newTable("grouped", { datasets: 3, rows: 2, replicates: 4 });
    for (let c = 0; c < 3; c++) t.datasets[c].values = [0, 1, 2, 3].map((s) => [v[c][s], v[3 + c][s]]);
    expectTwoWay(run(t, "twoway"));
  });
  it("from mean, SD and N gives the same result", () => {
    const t = newTable("grouped", { datasets: 3, rows: 2, entryMode: "meanSdN" });
    for (let c = 0; c < 3; c++) {
      const a = v[c];
      const b = v[3 + c];
      t.datasets[c].values = [[S.mean(a), S.mean(b)], [Math.sqrt(S.variance(a)), Math.sqrt(S.variance(b))], [4, 4]];
    }
    const r = run(t, "twoway");
    expectTwoWay(r);
    expect(r.title).toMatch(/mean, SD and N/);
  });
  it("repeated measures (split plot): Geisser-Greenhouse and Huynh-Feldt corrected P values", () => {
    // options(contrasts = c("contr.sum", "contr.poly")); Y <- rbind(G1, G2)
    // car::Anova(lm(Y ~ grp), idata = data.frame(time = factor(1:3)), idesign = ~time, type = 3)
    // grp:time F 9.16071 (2, 12) P 0.0038423; GG eps 0.565146873 → P 0.01826920; HF eps 0.607023906 → P 0.01568237
    // time F 29.41071 (2, 12), GG P 0.00093086, HF P 0.00065090; Mauchly P 0.02552147
    const G1 = [[10, 13, 15], [12, 14, 19], [9, 12, 13], [11, 15, 16]];
    const G2 = [[10, 11, 11], [13, 13, 15], [8, 10, 9], [12, 12, 14]];
    const t = newTable("grouped", { datasets: 2, rows: 3, replicates: 4 });
    t.datasets[0].values = G1.map((s) => s);
    t.datasets[1].values = G2.map((s) => s);
    const r = run(t, "twoway", { repeated: true });
    expect(r.error).toBeUndefined();
    expect(cell(r, "Source of Variation", "Row factor × Column factor", 2)).toBe("0.0038");
    expect(cell(r, "Source of Variation", "Row factor × Column factor", 5)).toBe("0.0183");
    expect(cell(r, "Effect sizes and Huynh-Feldt", "Row factor × Column factor", 2)).toBe("0.0157");
    expect(cell(r, "Source of Variation", "Row factor (repeated)", 1)).toBe("29.411 (2, 12)");
    expect(cell(r, "Source of Variation", "Row factor (repeated)", 5)).toBe("0.0009");
    expect(cell(r, "Effect sizes and Huynh-Feldt", "Row factor (repeated)", 2)).toBe("0.0007");
    // partial η² = SS / (SS + SS error): interaction 14.25 / (14.25 + 9.333333)
    near(num(cell(r, "Effect sizes and Huynh-Feldt", "Row factor × Column factor", 1)), 14.25 / (14.25 + 9.333333333));
    expect(section(r, "Source of Variation").note).toContain("Mauchly's test: W = 0.2305, P = 0.0255");
    expect(r.assumptions![0].ok).toBe(false);
  });
});

// ------------------------------------------------------------------ new analyses

describe("three-way ANOVA", () => {
  // d <- data.frame(...) as below (Drug × M/O has one missing value: unbalanced)
  // car::Anova(lm(y ~ A*B*C, data = d, contrasts = list(A = contr.sum, B = contr.sum, C = contr.sum)), type = 3)
  //   A 59.402604 F 57.12082 P 1.722e-06; B 21.730651 F 20.89593 P 0.00036739; C 0.072533 F 0.06975 P 0.79529925
  //   A:B F 0.08485 P 0.77482389; A:C F 8.62089 P 0.0102172; B:C F 2.88052 P 0.11030194; A:B:C F 0.43081 P 0.52153595; Residuals 15.5992 on 15 df
  const make = () => {
    const t = newTable("grouped", { datasets: 4, rows: 2, replicates: 3 });
    t.rowTitles = ["Drug", "Veh"];
    const titles = ["M / Y", "M / O", "F / Y", "F / O"];
    const drug = [[11.37, 12.18, 11.16], [14.6, null, 12.18], [13.99, 14.24, 14.08], [14.19, 16.01, 14.89]];
    const veh = [[9.38, 7.79, 11.12], [8.96, 8.98, 9.94], [12.32, 12.09, 12.42], [11.28, 10.57, 8.51]];
    titles.forEach((ti, k) => {
      t.datasets[k].title = ti;
      t.datasets[k].values = [0, 1, 2].map((s) => [drug[k][s], veh[k][s]]);
    });
    return t;
  };
  it("matches R type III results on an unbalanced design", () => {
    const r = run(make(), "threeway", { factorNames: ["Treatment", "Sex", "Age"] });
    expect(r.error).toBeUndefined();
    expect(cell(r, "Source of Variation", "Treatment", 2)).toBe("57.121 (1, 15)");
    expect(cell(r, "Source of Variation", "Treatment", 3)).toBe("<0.0001");
    expect(cell(r, "Source of Variation", "Sex", 3)).toBe("0.0004");
    expect(cell(r, "Source of Variation", "Age", 3)).toBe("0.7953");
    expect(cell(r, "Source of Variation", "Treatment × Sex", 3)).toBe("0.7748");
    expect(cell(r, "Source of Variation", "Treatment × Age", 3)).toBe("0.0102");
    expect(cell(r, "Source of Variation", "Sex × Age", 3)).toBe("0.1103");
    expect(cell(r, "Source of Variation", "Treatment × Sex × Age", 3)).toBe("0.5215");
    // partial η² = SS / (SS + SSres) = 59.402604 / (59.402604 + 15.5992)
    near(num(cell(r, "Source of Variation", "Treatment", 6)), 59.402604 / (59.402604 + 15.5992), 2e-3);
    expect(section(r, "Source of Variation").reportSentence).toContain("Treatment × Age F(1, 15) = 8.621, P = 0.0102");
    expect(r.assumptions?.length).toBe(2);
  });
  it("explains the layout when the data-set titles don't encode two factors", () => {
    const t = make();
    t.datasets[2].title = "Female";
    const r = run(t, "threeway");
    expect(r.error).toBeUndefined();
    expect(r.warning).toMatch(/Female/);
    expect(section(r, "How to arrange").note).toMatch(/slash/);
  });
});

describe("two-way ANOVA with repeated measures on both factors", () => {
  // arr[s, a, b] (5 subjects, A = rows a1..a3, B = data sets b1, b2); summary(aov(y ~ A*B + Error(s/(A*B))))
  //   A F 243.05545 (2, 8) P 6.8717e-08; B F 5.02086 (1, 4) P 0.08855; A:B F 27.38391 (2, 8) P 0.00026388
  // car::Anova(lm(W ~ 1), idata, idesign = ~A*B, type = 3): A:B GG eps 0.588163714 (P 0.0035987), HF eps 0.687338394 (P 0.0019043)
  //   Mauchly A:B W 0.29979311 P 0.16414682; A GG eps 0.932681068, HF eps 1.716 (capped at 1)
  const b1 = [[23.4, 28.4, 28.4], [26.8, 30.4, 30.5], [27.0, 31.6, 32.6], [30.2, 33.5, 34.9], [30.5, 33.1, 35.5]];
  const b2 = [[25.7, 26.1, 32.7], [26.7, 28.8, 35.2], [27.3, 27.7, 35.5], [30.5, 30.6, 39.3], [28.6, 32.8, 38.8]];
  it("each effect against its own error term, with sphericity corrections", () => {
    const t = newTable("grouped", { datasets: 2, rows: 3, replicates: 5 });
    t.datasets[0].values = b1;
    t.datasets[1].values = b2;
    const r = run(t, "rmtwowayboth", { factorNames: ["A", "B"], sphericity: "gg" });
    expect(r.error).toBeUndefined();
    expect(cell(r, "Source of Variation", "B", 1)).toBe("5.021 (1, 4)");
    expect(cell(r, "Source of Variation", "B", 2)).toBe("0.0886");
    expect(cell(r, "Source of Variation", "A × B", 2)).toBe("0.0036");
    expect(cell(r, "Source of Variation", "A × B", 6)).toBe("0.0019");
    near(nums(cell(r, "Source of Variation", "A (Geisser", 1))[0], 243.05545);
    near(num(cell(r, "Sphericity", "A × B", 3)), 0.588163714157);
    near(num(cell(r, "Sphericity", "A × B", 4)), 0.687338394063);
    expect(cell(r, "Sphericity", "A × B", 2)).toBe("0.1641");
    near(num(cell(r, "Sphericity", "A", 3)), 0.932681068105);
    // no correction: A×B P from the uncorrected F test
    expect(cell(run(t, "rmtwowayboth", { factorNames: ["A", "B"] }), "Source of Variation", "A × B", 2)).toBe("0.0003");
  });
});

describe("equivalence and non-inferiority (TOST)", () => {
  // p1 <- t.test(B, A, mu = -1, alternative = "greater", var.equal = TRUE)$p.value = 2.116e-05
  // p2 <- t.test(B, A, mu = 3, alternative = "less", var.equal = TRUE)$p.value = 0.26316947 → TOST P = 0.2632; 90% CI 1.515787 to 3.684213
  // paired: t.test(B, A, paired = TRUE, mu = 3, alternative = "less")$p.value = 0.19402483
  // non-inferiority, Welch: t.test(B, A, mu = -0.5, alternative = "greater")$p.value = 9.70e-05
  const t = columnTable([A, B]);
  it("unpaired, paired and non-inferiority", () => {
    const r = run(t, "equivalence", { eqLower: -1, eqUpper: 3 });
    expect(row(r, "Equivalence (TOST)", "P value")).toBe("0.2632");
    const ci = nums(row(r, "Equivalence (TOST)", "90% CI"));
    near(ci[ci.length - 2], 1.515787249);
    near(ci[ci.length - 1], 3.684212751);
    expect(row(r, "Equivalence (TOST)", "Conclusion")).toMatch(/not shown to be equivalent/);
    expect(row(run(t, "equivalence", { eqLower: -1, eqUpper: 3, paired: true }), "Equivalence (TOST)", "P value")).toBe("0.1940");
    const ni = run(t, "equivalence", { eqKind: "noninferiority", eqLower: -0.5, welch: true });
    expect(row(ni, "Non-inferiority", "P value")).toBe("<0.0001");
    expect(row(ni, "Non-inferiority", "Conclusion")).toMatch(/is non-inferior/);
    expect(run(t, "equivalence", { eqLower: 1, eqUpper: 3 }).error).toMatch(/below zero/);
  });
});

describe("two-sample Kolmogorov-Smirnov and P value correction", () => {
  it("KS: D and exact P values, as ks.test", () => {
    // ks.test(A, B): D = 0.75, P = 0.018648019; alternative "greater": 0.009324009; "less": 1
    const t = columnTable([A, B]);
    const r = run(t, "ks2");
    expect(num(row(r, "Kolmogorov-Smirnov test", "Kolmogorov-Smirnov D"))).toBe(0.75);
    expect(row(r, "Kolmogorov-Smirnov test", "P value")).toBe("0.0186");
    expect(row(run(t, "ks2", { tails: "greater" }), "Kolmogorov-Smirnov test", "P value")).toBe("0.0093");
    expect(row(run(t, "ks2", { tails: "less" }), "Kolmogorov-Smirnov test", "P value")).toBe(">0.9999");
  });
  it("Correct a list of P values: every method", () => {
    // p <- c(0.001, 0.012, 0.03, 0.04, 0.2, 0.0004)
    // p.adjust(p, "holm") = 0.005 0.048 0.09 0.09 0.2 0.0024; "hochberg" = 0.005 0.048 0.08 0.08 0.2 0.0024
    // "BH" = 0.003 0.024 0.045 0.048 0.2 0.0024; "BY" = 0.00735 0.0588 0.11025 0.1176 0.49 0.00588; Šídák 1-(1-p)^6
    const t = columnTable([[0.001, 0.012, 0.03, 0.04, 0.2, 0.0004, 3]]);
    t.rowTitles = ["IL-6", "TNF", "IL-1b", "IL-10", "IFN-g", "CCL2", "oops"];
    const adj = (m: AnalysisOptions["pMethod"]) => {
      const r = run(t, "pcorrect", { pMethod: m });
      return section(r, m === "bh" || m === "by" || m === "bky" ? "Discoveries" : "Adjusted P").table!.rows.map((x) => (x[3] === ">0.9999" ? 1 : Number(x[3])));
    };
    const close = (a: number[], b: number[]) => a.forEach((v, i) => expect(Math.abs(v - b[i])).toBeLessThan(6e-5));
    close(adj("holm"), [0.005, 0.048, 0.09, 0.09, 0.2, 0.0024]);
    close(adj("hochberg"), [0.005, 0.048, 0.08, 0.08, 0.2, 0.0024]);
    close(adj("bh"), [0.003, 0.024, 0.045, 0.048, 0.2, 0.0024]);
    close(adj("by"), [0.00735, 0.0588, 0.11025, 0.1176, 0.49, 0.00588]);
    close(adj("sidak"), [0.00598501998501, 0.06987425045001, 0.167027995071, 0.217242210304, 0.737856, 0.00239760127962]);
    close(adj("bonferroni"), [0.006, 0.072, 0.18, 0.24, 1, 0.0024]);
    const r = run(t, "pcorrect", { pMethod: "holm", alpha: 0.05 });
    expect(row(r, "Method", "Number significant")).toBe("3");
    expect(section(r, "Left out").note).toMatch(/oops/);
    expect(section(r, "Method").reportSentence).toContain("IL-6, TNF, CCL2");
  });
});
