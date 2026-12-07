/**
 * Validates the Finch statistics engine against reference values
 * produced by R 4.x (base stats, survival, car, mvtnorm). Regenerate the
 * fixture with:  Rscript scripts/generate_reference.R
 */
import { describe as suite, expect, it } from "vitest";
import ref from "./reference.json";
import {
  betaInc,
  chi2Sf,
  chiSquare,
  describe,
  fSf,
  fisherExact,
  fitCurve,
  friedman,
  kaplanMeier,
  kruskalWallis,
  linearRegression,
  logRank,
  mannWhitney,
  normCdf,
  normInv,
  oneWayAnova,
  pairedTTest,
  pearson,
  ptukey,
  qtukey,
  repeatedMeasuresAnova,
  spearman,
  stars,
  tCdf,
  tInv,
  twoWayAnova,
  unpairedTTest,
  wilcoxonMatchedPairs,
  formatP,
} from "../index";

/** Assert agreement to `digits` decimal places (relative for |expected| > 1). */
function close(actual: number, expected: number, digits = 6) {
  const tol = Math.pow(10, -digits) * Math.max(1, Math.abs(expected));
  if (!(Math.abs(actual - expected) <= tol)) {
    throw new Error(`expected ${actual} ≈ ${expected} (±${tol})`);
  }
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(tol);
}

const R: any = ref;

suite("probability distributions", () => {
  it("Student t CDF matches R pt()", () => {
    for (const c of R.dist_t) close(tCdf(c.x, c.df), c.cdf, 10);
  });
  it("Student t quantile matches R qt()", () => {
    for (const row of R.dist_qt) for (const c of row) close(tInv(c.p, c.df), c.q, 9);
  });
  it("F upper tail matches R pf()", () => {
    for (const c of R.dist_f) close(fSf(c.x, c.d1, c.d2), c.sf, 10);
  });
  it("chi-square upper tail matches R pchisq()", () => {
    for (const row of R.dist_chi2) for (const c of row) close(chi2Sf(c.x, c.k), c.sf, 10);
  });
  it("normal CDF and inverse match R", () => {
    for (const c of R.dist_norm) close(normCdf(c.z), c.cdf, 12);
    close(normInv(0.975), 1.959963984540054, 12);
    close(normInv(1e-6), -4.753424308822899, 10);
  });
  it("studentized range CDF matches R ptukey()", () => {
    for (const c of R.dist_ptukey) close(ptukey(c.q, c.k, c.df), c.cdf, 7);
  });
  it("studentized range quantile matches R qtukey()", () => {
    for (const row of R.dist_qtukey) for (const c of row) close(qtukey(0.95, c.k, c.df), c.q, 6);
  });
  it("incomplete beta edge cases", () => {
    expect(betaInc(0, 2, 3)).toBe(0);
    expect(betaInc(1, 2, 3)).toBe(1);
    close(betaInc(0.5, 2, 2), 0.5, 12);
  });
});

suite("descriptive statistics", () => {
  const d = describe(R.descriptive.x);
  it("mean, SD, SEM, median", () => {
    close(d.mean, R.descriptive.mean, 10);
    close(d.sd, R.descriptive.sd, 10);
    close(d.sem, R.descriptive.sem, 10);
    close(d.median, R.descriptive.median, 10);
  });
  it("quartiles use the (n+1)p method (R type 6)", () => {
    close(d.q1, R.descriptive.q1, 10);
    close(d.q3, R.descriptive.q3, 10);
  });
  it("geometric mean and 95% CI of mean", () => {
    close(d.geoMean, R.descriptive.geoMean, 10);
    close(d.ciLower, R.descriptive.ciLower, 9);
    close(d.ciUpper, R.descriptive.ciUpper, 9);
  });
  it("summary stars and P formatting follow the conventional style", () => {
    expect(stars(0.2)).toBe("ns");
    expect(stars(0.03)).toBe("*");
    expect(stars(0.003)).toBe("**");
    expect(stars(0.0003)).toBe("***");
    expect(stars(0.00003)).toBe("****");
    expect(formatP(0.00001)).toBe("<0.0001");
    expect(formatP(0.0321)).toBe("0.0321");
  });
});

suite("t tests", () => {
  const T = R.ttest;
  it("unpaired Student's t test", () => {
    const r = unpairedTTest(T.a, T.b);
    close(r.t, T.student.t, 9);
    close(r.df, T.student.df, 12);
    close(r.p, T.student.p, 9);
    close(r.ciLower, T.student.lo, 9);
    close(r.ciUpper, T.student.hi, 9);
    close(r.fTest!.p, T.ftest.p, 9);
  });
  it("one-tailed unpaired t test", () => {
    close(unpairedTTest(T.a, T.b, { tails: "greater" }).p, T.student_greater.p, 9);
  });
  it("Welch's t test", () => {
    const r = unpairedTTest(T.a, T.b, { welch: true });
    close(r.t, T.welch.t, 9);
    close(r.df, T.welch.df, 9);
    close(r.p, T.welch.p, 9);
    close(r.ciLower, T.welch.lo, 8);
    close(r.ciUpper, T.welch.hi, 8);
  });
  it("paired t test", () => {
    const r = pairedTTest(T.a, T.b);
    close(r.t, T.paired.t, 9);
    close(r.df, T.paired.df, 12);
    close(r.p, T.paired.p, 9);
    close(r.ciLower, T.paired.lo, 9);
    close(r.ciUpper, T.paired.hi, 9);
  });
});

suite("nonparametric tests", () => {
  const N = R.nonparametric;
  it("Mann–Whitney exact (no ties)", () => {
    const r = mannWhitney(N.mw_exact.a, N.mw_exact.b);
    expect(r.exact).toBe(true);
    close(r.U, Math.min(N.mw_exact.W, N.mw_exact.a.length * N.mw_exact.b.length - N.mw_exact.W), 12);
    close(r.p, N.mw_exact.p, 10);
  });
  it("Mann–Whitney normal approximation with ties", () => {
    const r = mannWhitney(N.mw_approx.a, N.mw_approx.b, { exact: false });
    close(r.p, N.mw_approx.p, 9);
  });
  it("Wilcoxon matched-pairs signed-rank exact", () => {
    const r = wilcoxonMatchedPairs(N.wx_exact.a, N.wx_exact.b);
    close(r.sumPositive, N.wx_exact.V, 12);
    close(r.p, N.wx_exact.p, 10);
  });
  it("Wilcoxon approximation with ties and zero differences", () => {
    const r = wilcoxonMatchedPairs(N.wx_approx.a, N.wx_approx.b, { exact: false });
    expect(r.nZero).toBe(1);
    close(r.p, N.wx_approx.p, 9);
  });
  it("Kruskal–Wallis with Dunn's multiple comparisons", () => {
    const r = kruskalWallis(N.kw.groups);
    close(r.H, N.kw.H, 9);
    close(r.p, N.kw.p, 9);
    N.dunn.forEach((d: any, i: number) => {
      expect(r.dunn[i].a).toBe(d.a);
      expect(r.dunn[i].b).toBe(d.b);
      close(r.dunn[i].z, d.z, 9);
      close(r.dunn[i].pAdjusted, d.padj, 9);
    });
  });
  it("Friedman test", () => {
    const r = friedman(N.friedman.cols);
    close(r.Q, N.friedman.Q, 9);
    close(r.p, N.friedman.p, 9);
  });
});

suite("one-way ANOVA", () => {
  const A = R.anova1;
  const tk = oneWayAnova(A.groups, { postHoc: "tukey" });
  it("ANOVA table", () => {
    close(tk.f, A.f, 9);
    close(tk.p, A.p, 9);
    close(tk.table[0].ss, A.ssb, 9);
    close(tk.table[1].ss, A.ssw, 9);
    expect(tk.dfBetween).toBe(A.dfb);
    expect(tk.dfWithin).toBe(A.dfw);
  });
  it("Tukey HSD adjusted P values and CIs match TukeyHSD()", () => {
    A.tukey.forEach((t: any, i: number) => {
      const c = tk.comparisons[i];
      close(c.meanDiff, -t.diff, 10);
      close(c.ciLower, -t.upr, 6);
      close(c.ciUpper, -t.lwr, 6);
      close(c.pAdjusted, t.padj, 6);
    });
  });
  it("Dunnett vs control matches mvtnorm", () => {
    const r = oneWayAnova(A.groups, { postHoc: "dunnett", control: 0 });
    r.comparisons.forEach((c, i) => close(c.pAdjusted, A.dunnett[i], 5));
  });
  it("Šídák multiple comparisons", () => {
    const r = oneWayAnova(A.groups, { postHoc: "sidak" });
    r.comparisons.forEach((c, i) => close(c.pAdjusted, A.sidak[i], 9));
  });
  it("Welch and Brown–Forsythe ANOVA", () => {
    close(tk.welch!.f, A.welch.f, 9);
    close(tk.welch!.dfd, A.welch.dfd, 9);
    close(tk.welch!.p, A.welch.p, 9);
    close(tk.brownForsythe!.f, A.bf.f, 9);
    close(tk.brownForsythe!.dfd, A.bf.dfd, 9);
    close(tk.brownForsythe!.p, A.bf.p, 9);
  });
  it("Bartlett and Brown–Forsythe tests for equal variances", () => {
    close(tk.bartlett!.chi2, A.bartlett.chi2, 9);
    close(tk.bartlett!.p, A.bartlett.p, 9);
    close(tk.brownForsytheVariance!.f, A.levene.f, 9);
    close(tk.brownForsytheVariance!.p, A.levene.p, 9);
  });
  it("repeated-measures one-way ANOVA", () => {
    const r = repeatedMeasuresAnova(R.rmanova.cols);
    close(r.f, R.rmanova.f, 9);
    close(r.p, R.rmanova.p, 9);
  });
});

suite("two-way ANOVA", () => {
  it("balanced design (Type III == Type I)", () => {
    const B = R.anova2.balanced;
    const r = twoWayAnova(B.cells, { postHoc: "sidak", compare: "withinRows" });
    close(r.rowFactor.ss, B.row.ss, 9);
    close(r.rowFactor.f!, B.row.f, 9);
    close(r.rowFactor.p!, B.row.p, 9);
    close(r.columnFactor.ss, B.col.ss, 9);
    close(r.columnFactor.p!, B.col.p, 9);
    close(r.interaction.ss, B.int.ss, 9);
    close(r.interaction.f!, B.int.f, 9);
    close(r.interaction.p!, B.int.p, 9);
    close(r.residual.ss, B.res.ss, 9);
    expect(r.dfResidual).toBe(B.res.df);
    r.comparisons.forEach((c, i) => close(c.pAdjusted, B.sidak[i], 9));
  });
  it("unbalanced design uses Type III sums of squares", () => {
    const U = R.anova2.unbalanced;
    const r = twoWayAnova(U.cells);
    close(r.rowFactor.ss, U.row.ss, 8);
    close(r.rowFactor.p!, U.row.p, 8);
    close(r.columnFactor.ss, U.col.ss, 8);
    close(r.columnFactor.p!, U.col.p, 8);
    close(r.interaction.ss, U.int.ss, 8);
    close(r.interaction.p!, U.int.p, 8);
    close(r.residual.ss, U.res.ss, 8);
  });
});

suite("correlation and linear regression", () => {
  it("Pearson correlation", () => {
    const C = R.correlation;
    const r = pearson(C.x, C.y);
    close(r.r, C.pearson.r, 12);
    close(r.t, C.pearson.t, 10);
    close(r.p, C.pearson.p, 12);
    close(r.ciLower, C.pearson.lo, 10);
    close(r.ciUpper, C.pearson.hi, 10);
  });
  it("Spearman rank correlation", () => {
    const C = R.correlation;
    const r = spearman(C.x, C.y);
    close(r.r, C.spearman.r, 12);
    close(r.p, C.spearman.p, 10);
  });
  it("simple linear regression with confidence and prediction bands", () => {
    const L = R.linreg;
    const r = linearRegression(L.x, L.y);
    close(r.slope, L.slope, 10);
    close(r.intercept, L.intercept, 10);
    close(r.seSlope, L.seSlope, 10);
    close(r.seIntercept, L.seIntercept, 10);
    close(r.r2, L.r2, 10);
    close(r.syx, L.sigma, 10);
    close(r.f, L.f, 10);
    close(r.p, L.p, 10);
    close(r.slopeCI[0], L.slopeLo, 9);
    close(r.slopeCI[1], L.slopeHi, 9);
    const band = r.confidenceBand(21);
    close(band[0], L.band21[0], 9);
    close(band[1], L.band21[1], 9);
    const pred = r.predictionBand(21);
    close(pred[0], L.pred21[0], 9);
    close(pred[1], L.pred21[1], 9);
  });
});

suite("nonlinear regression (Levenberg–Marquardt)", () => {
  it("4PL dose-response matches R nls()", () => {
    const F = R.nls4pl;
    const r = fitCurve("log_inhibitor_4pl", F.x, F.y);
    expect(r.converged).toBe(true);
    r.params.forEach((p, i) => {
      close(p.value, F.est[i], 6);
      close(p.se, F.se[i], 5);
      close(p.ci[0], F.lo[i], 5);
      close(p.ci[1], F.hi[i], 5);
    });
    close(r.r2, F.r2, 8);
    close(r.syx, F.sigma, 7);
    close(r.derived[0].value, Math.pow(10, F.est[2]), 6);
  });
  it("4PL recovers exact parameters from noise-free data", () => {
    const xs = [-9, -8.5, -8, -7.5, -7, -6.5, -6, -5.5, -5];
    const truth = [2, 100, -7.2, 0.9];
    const ys = xs.map((x) => truth[0] + (truth[1] - truth[0]) / (1 + Math.pow(10, (truth[2] - x) * truth[3])));
    const r = fitCurve("log_agonist_4pl", xs, ys);
    r.params.forEach((p, i) => close(p.value, truth[i], 7));
    close(r.r2, 1, 10);
  });
  it("3PL with fixed Hill slope", () => {
    const xs = [-9, -8, -7, -6, -5];
    const ys = xs.map((x) => 10 + 90 / (1 + Math.pow(10, -7 - x)));
    const r = fitCurve("log_agonist_3pl", xs, ys);
    close(r.params[2].value, -7, 7);
  });
  it("Michaelis–Menten matches R nls() (Puromycin)", () => {
    const M = R.nlsmm;
    const r = fitCurve("michaelis_menten", M.x, M.y);
    r.params.forEach((p, i) => {
      close(p.value, M.est[i], 6);
      close(p.se, M.se[i], 5);
    });
  });
  it("one-phase exponential decay matches R nls()", () => {
    const D = R.nlsdecay;
    const r = fitCurve("one_phase_decay", D.x, D.y);
    r.params.forEach((p, i) => {
      close(p.value, D.est[i], 6);
      close(p.se, D.se[i], 5);
    });
    close(r.derived[0].value, Math.LN2 / D.est[2], 6);
  });
  it("interpolation inverts the fitted curve", () => {
    const F = R.nls4pl;
    const r = fitCurve("log_inhibitor_4pl", F.x, F.y);
    const y = r.predict(-7.3);
    close(r.inverse!(y), -7.3, 9);
  });
});

suite("contingency tables", () => {
  const C = R.contingency;
  it("Fisher's exact test", () => {
    close(fisherExact([[3, 1], [1, 3]]).p, C.fisher1, 10);
    close(fisherExact([[12, 5], [3, 15]]).p, C.fisher2, 10);
  });
  it("chi-square with and without Yates correction", () => {
    const a = chiSquare([[12, 5], [3, 15]]);
    close(a.chi2, C.chi2.x, 10);
    close(a.p, C.chi2.p, 10);
    const b = chiSquare([[12, 5], [3, 15]], { yates: true });
    close(b.chi2, C.chi2yates.x, 10);
    close(b.p, C.chi2yates.p, 10);
  });
  it("R×C chi-square", () => {
    const r = chiSquare([[20, 15, 30], [25, 10, 35], [12, 18, 22]]);
    close(r.chi2, C.chi2rc.x, 10);
    close(r.p, C.chi2rc.p, 10);
  });
});

suite("survival analysis", () => {
  const S = R.survival;
  const g1 = S.g1.time.map((t: number, i: number) => ({ time: t, event: S.g1.event[i] }));
  const g2 = S.g2.time.map((t: number, i: number) => ({ time: t, event: S.g2.event[i] }));
  it("Kaplan–Meier estimates, Greenwood SE, log-log CI", () => {
    const km = kaplanMeier(g1);
    S.km1.time.forEach((t: number, i: number) => {
      const step = [...km.steps].reverse().find((s) => s.time === t)!;
      close(step.survival, S.km1.surv[i], 10);
      if (S.km1.std[i] != null) close(step.se, S.km1.std[i], 9);
      if (S.km1.lower[i] != null) close(step.lower, S.km1.lower[i], 8);
      if (S.km1.upper[i] != null) close(step.upper, S.km1.upper[i], 8);
    });
    close(km.median, S.median1, 10);
  });
  it("log-rank (Mantel–Cox) test and hazard ratio", () => {
    const r = logRank([g1, g2]);
    close(r.chi2, S.chisq, 9);
    close(r.p, S.p, 9);
    r.observed.forEach((o, i) => close(o, S.obs[i], 12));
    r.expected.forEach((e, i) => close(e, S.exp[i], 9));
    close(r.hazardRatio!, S.hr, 9);
    close(r.hazardRatioCI![0], S.hrLo, 9);
    close(r.hazardRatioCI![1], S.hrHi, 9);
  });
});
