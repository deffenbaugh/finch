/**
 * Analysis options added in 1.3.4 (Scheffé comparisons, a hypothesized difference
 * in t tests, regression diagnostics and predictions, trimmed mean and MAD).
 * Expected values from R 4.6.0 (snippets in the comments).
 */
import { describe, expect, it } from "vitest";
import * as S from "../index";
import { runAnalysis } from "../../lib/analyses";
import { newTable } from "../../lib/factory";
import type { AnalysisSpec } from "../../types";

const close = (a: number, b: number, tol = 1e-9) => expect(Math.abs(a - b)).toBeLessThanOrEqual(tol * Math.max(1, Math.abs(b)));

describe("F quantile", () => {
  it("matches qf", () => {
    // R: qf(0.95,2,12); qf(0.99,3,7.5); qf(0.5,1,1)
    close(S.fInv(0.95, 2, 12), 3.88529383465);
    close(S.fInv(0.99, 3, 7.5), 7.97914813362);
    close(S.fInv(0.5, 1, 1), 1);
  });
});

describe("Scheffé multiple comparisons", () => {
  // R: g <- list(c(4.1,5.3,4.8,5.9,5.0), c(6.2,6.8,5.9,7.4,6.6,7.0), c(5.1,5.6,6.0,5.4)); aov(y ~ grp)
  //    F = t^2/(k-1), P = pf(F, k-1, dfe, lower.tail=FALSE); CI = d ± sqrt((k-1) qf(0.95,k-1,dfe)) se
  const g = [
    [4.1, 5.3, 4.8, 5.9, 5.0],
    [6.2, 6.8, 5.9, 7.4, 6.6, 7.0],
    [5.1, 5.6, 6.0, 5.4],
  ];
  const expected = [
    [-1.63, 0.00141374225201, -2.56099682711, -0.699003172886],
    [-0.505, 0.420683228992, -1.53638008792, 0.526380087919],
    [1.125, 0.0264445712468, 0.132554047672, 2.11744595233],
  ];
  it("adjusted P values and simultaneous CIs match R", () => {
    const r = S.oneWayAnova(g, { postHoc: "scheffe" });
    expect(r.comparisons.length).toBe(3);
    r.comparisons.forEach((c, i) => {
      close(c.meanDiff, expected[i][0]);
      close(c.pAdjusted, expected[i][1], 1e-8);
      close(c.ciLower, expected[i][2], 1e-8);
      close(c.ciUpper, expected[i][3], 1e-8);
    });
  });
  it("is offered in the one-way ANOVA analysis", () => {
    const t = newTable("column", { datasets: 3, rows: 6 });
    g.forEach((v, i) => (t.datasets[i].values = [v]));
    const spec: AnalysisSpec = { id: "a", name: "x", tableId: t.id, type: "oneway", options: { datasets: [0, 1, 2], postHoc: "scheffe" } };
    const res = runAnalysis(spec, t);
    const sec = res.sections.find((s) => s.title === "Scheffé's multiple comparisons test")!;
    expect(sec.table!.rows.length).toBe(3);
  });
});

describe("t tests against a hypothesized difference", () => {
  // R: A <- c(12.1,14.3,13.8,15.2,12.9,13.5); B <- c(15.8,16.1,17.4,15.0,16.6,18.2)
  const A = [12.1, 14.3, 13.8, 15.2, 12.9, 13.5];
  const B = [15.8, 16.1, 17.4, 15.0, 16.6, 18.2];
  it("unpaired (t.test(B, A, var.equal=TRUE, mu=1.5))", () => {
    const r = S.unpairedTTest(A, B, { nullDiff: 1.5 });
    close(r.t, 2.14806880666);
    close(r.p, 0.0572506700198);
    close(r.ciLower, 1.44843574733);
    close(r.ciUpper, 4.31823091934);
    // one-tailed (alternative = "greater")
    close(S.unpairedTTest(A, B, { nullDiff: 1.5, tails: "greater" }).p, 0.0286253350099);
  });
  it("Welch (var.equal=FALSE, mu=1.5)", () => {
    const r = S.unpairedTTest(A, B, { nullDiff: 1.5, welch: true });
    close(r.t, 2.14806880666);
    close(r.df, 9.96134867172);
    close(r.p, 0.0573542494312);
  });
  it("paired (paired=TRUE, mu=1.5)", () => {
    const r = S.pairedTTest(A, B, { nullDiff: 1.5 });
    close(r.t, 1.90445131771);
    close(r.p, 0.115203410883);
    close(r.ciLower, 1.01614381464);
    close(r.ciUpper, 4.75052285203);
  });
  it("the analysis shows the hypothesized difference only when it is set", () => {
    const t = newTable("column", { datasets: 2, rows: 6 });
    t.datasets[0].values = [A];
    t.datasets[1].values = [B];
    const run = (nullDiff?: number) => runAnalysis({ id: "a", name: "x", tableId: t.id, type: "ttest", options: { a: 0, b: 1, nullDiff } }, t);
    const rows = (nullDiff?: number) => run(nullDiff).sections.flatMap((s) => s.rows ?? []);
    expect(rows(1.5).find((r) => r[0] === "Hypothesized difference (B - A)")?.[1]).toBe("1.5");
    expect(rows().some((r) => r[0].startsWith("Hypothesized"))).toBe(false);
  });
});

describe("linear regression: diagnostics, predictions and unknowns", () => {
  // R: x <- c(1:9, 15); y <- c(2.1,3.9,6.2,7.8,10.1,12.2,13.8,16.1,18.3,24.0); l <- lm(y ~ x)
  const x = [1, 2, 3, 4, 5, 6, 7, 8, 9, 15];
  const y = [2.1, 3.9, 6.2, 7.8, 10.1, 12.2, 13.8, 16.1, 18.3, 24.0];
  it("leverage, standardized and studentized residuals, Cook's distance and Durbin–Watson", () => {
    const d = S.regressionDiagnostics(x, y)!;
    const hat = [0.266666666667, 0.206666666667, 0.16, 0.126666666667, 0.106666666667, 0.1, 0.106666666667, 0.126666666667, 0.16, 0.64];
    const rstd = [-0.99394599456, -0.823520383427, -0.262220217894, -0.291992074468, 0.233082939452, 0.593739369996, 0.561517990499, 1.09563998585, 1.57332130737, -2.80383599358];
    const rstu = [-0.993090081418, -0.805219014508, -0.246345499623, -0.27460076319, 0.218773230793, 0.568049098876, 0.535919186547, 1.11167047825, 1.7709800298, -19.9329191783];
    const cook = [0.17962338911, 0.0883351280652, 0.00654851834976, 0.00618293152477, 0.00324344218888, 0.0195848021935, 0.0188240270838, 0.0870538648595, 0.235746660591, 6.98799669234];
    d.points.forEach((p, i) => {
      close(p.leverage, hat[i], 1e-9);
      close(p.standardized, rstd[i], 1e-9);
      close(p.studentized, rstu[i], 1e-8);
      close(p.cooks, cook[i], 1e-9);
    });
    close(d.durbinWatson, 1.3498911085);
    expect(d.points.filter((p) => p.cooks > d.cooksCutoff).map((p) => p.x)).toEqual([15]);
  });
  it("the analysis reads unknowns and predicts Y with confidence and prediction intervals", () => {
    const t = newTable("xy", { datasets: 1, replicates: 1, rows: x.length });
    t.x = [...x];
    t.datasets[0].values = [y];
    const res = runAnalysis({ id: "a", name: "x", tableId: t.id, type: "linreg", options: { datasets: [0], unknowns: "10, 20", predictX: "5; 12", diagnostics: true } }, t);
    const unk = res.sections.find((s) => s.title.startsWith("Unknowns"))!.table!.rows;
    // R: (c(10, 20) - coef(l)[1]) / coef(l)[2]
    close(Number(unk[0][1]), 5.11764705882, 1e-4);
    close(Number(unk[1][1]), 11.2028397566, 1e-4);
    const pred = res.sections.find((s) => s.title.startsWith("Predicted Y"))!.table!.rows;
    // R: predict(l, data.frame(x = c(5, 12)), interval = "confidence" / "prediction")
    close(Number(pred[0][1]), 9.80666666667, 1e-4);
    expect(pred[0][2]).toMatch(/^8\.80\d* to 10\.8\d*$/);
    expect(pred[1][3]).toMatch(/^17\.7\d* to 24\.8\d*$/);
    expect(res.sections.some((s) => s.title.startsWith("Influence and residuals"))).toBe(true);
  });
});

describe("trimmed mean and median absolute deviation", () => {
  it("match R mean(x, trim = 0.1) and mad(x)", () => {
    // R: z <- c(3,7,1,9,4,22,5,6,8,2,40,5); mean(z, trim=0.1); mean(c(1,2,3,100), trim=0.1); mad(z)
    const z = [3, 7, 1, 9, 4, 22, 5, 6, 8, 2, 40, 5];
    close(S.trimmedMean(z, 0.1), 7.1);
    close(S.trimmedMean([1, 2, 3, 100], 0.1), 26.5);
    close(S.mad(z), 3.7065);
    const d = S.describe(z);
    close(d.trimmedMean, 7.1);
    close(d.mad, 3.7065);
  });
});

describe("ordered trend, equal-variance and median tests", () => {
  // R (Jonckheere-Terpstra written out from the textbook definition, tie-corrected variance;
  //    fligner.test; chisq.test(table(group, x > median(x)), correct = FALSE)):
  const g1 = [
    [40, 35, 38, 43, 44, 41],
    [38, 40, 47, 44, 40, 42],
    [48, 40, 45, 43, 46, 44],
  ];
  const g2 = [
    [1.2, 3.4, 2.2, 5.1],
    [2.9, 4.4, 6.0, 3.8, 5.5],
    [6.1, 7.3, 5.9, 8.8],
  ];
  it("Jonckheere-Terpstra, with and without ties", () => {
    const a = S.jonckheereTerpstra(g1);
    close(a.J, 79);
    close(a.mean, 54);
    close(a.sd, 12.259150244);
    close(a.z, 2.03929305884);
    close(a.p, 0.0414207879861);
    close(a.pIncreasing, 0.020710393993);
    const b = S.jonckheereTerpstra(g2);
    close(b.J, 51);
    close(b.z, 3.00283956524);
    close(b.p, 0.00267473395146);
  });
  it("Fligner-Killeen matches fligner.test", () => {
    const a = S.flignerKilleen(g1);
    close(a.chi2, 0.263546129801);
    close(a.p, 0.876539890178);
    const b = S.flignerKilleen(g2);
    close(b.chi2, 0.481089601979);
    close(b.p, 0.786199422147);
  });
  it("Mood's median test", () => {
    const a = S.moodMedianTest(g1);
    close(a.median, 42.5);
    close(a.chi2, 4);
    close(a.p, 0.135335283237);
    const b = S.moodMedianTest(g2);
    close(b.median, 5.1);
    close(b.chi2, 8.17142857143);
    close(b.p, 0.0168111270785);
  });
  it("appear in the Kruskal-Wallis and one-way ANOVA results when asked for", () => {
    const t = newTable("column", { datasets: 3, rows: 6 });
    g1.forEach((v, i) => (t.datasets[i].values = [v]));
    const kw = runAnalysis({ id: "a", name: "x", tableId: t.id, type: "kruskal", options: { datasets: [0, 1, 2], trend: true, medianTest: true } }, t);
    expect(kw.sections.map((s) => s.title)).toEqual(expect.arrayContaining(["Jonckheere-Terpstra test for an ordered trend", "Mood's median test", "Mood's median test: result"]));
    const plain = runAnalysis({ id: "a", name: "x", tableId: t.id, type: "kruskal", options: { datasets: [0, 1, 2] } }, t);
    expect(plain.sections.some((s) => s.title.startsWith("Jonckheere") || s.title.startsWith("Mood"))).toBe(false);
    const ow = runAnalysis({ id: "a", name: "x", tableId: t.id, type: "oneway", options: { datasets: [0, 1, 2] } }, t);
    const rows = ow.sections.find((s) => s.title === "Tests for equal variances")!.rows!;
    expect(rows.some((r) => r[0].startsWith("Fligner-Killeen"))).toBe(true);
  });
});
