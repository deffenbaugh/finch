/**
 * Group comparisons, effect sizes, equivalence, power, column extras and
 * P-value corrections, checked against R. Reference values come from
 * reference_groups2.R (run it with Rscript to regenerate reference_groups2.json);
 * the R call behind each value is quoted in the comments.
 */
import { describe, expect, it } from "vitest";
import ref from "./reference_groups2.json";
import {
  dunnAfterFriedman,
  dunnAfterKruskal,
  dunnettT3Raw,
  ksTwoSample,
  linearTrendTest,
  repeatedMeasuresAnovaSphericity,
  sphericity,
  threeWayAnova,
  twoWayAnovaSummary,
  twoWayRMBothFactors,
} from "../groups2";
import { twoWayAnova } from "../anova";
import {
  anovaEffectSizes,
  cohensDPaired,
  cohensDUnpaired,
  equivalencePaired,
  equivalenceUnpaired,
  pairedTTestSummary,
  rankBiserialPaired,
  rankBiserialUnpaired,
} from "../effects";
import { mannWhitney, wilcoxonMatchedPairs } from "../nonparametric";
import { oneWayAnova } from "../anova";
import { coefficientOfVariation, harmonicMean, lognormalityTest, medianCI, skewnessKurtosis } from "../columnExtras";
import { correctPValues } from "../pvalues";
import { powerAnova, powerCorrelation, powerLogRank, powerTTest, powerTwoProportions } from "../power";
import { pfNoncentralUpper, ptNoncentral } from "../noncentral";
import * as S from "../index";

const R = ref as any;
const close = (a: number, b: number, tol = 1e-8) => expect(Math.abs(a - b)).toBeLessThanOrEqual(tol * Math.max(1, Math.abs(b)));
const closeAll = (a: number[], b: number[], tol = 1e-8) => {
  expect(a.length).toBe(b.length);
  a.forEach((v, i) => close(v, b[i], tol));
};

describe("noncentral distributions", () => {
  it("noncentral t CDF matches R pt(q, df, ncp)", () => {
    // pt(1.5, 8, 2); pt(-0.7, 3.5, 1.2); pt(10, 25, 6); pt(-2, 12, -4); pt(0.3, 40, 0.5)
    close(ptNoncentral(1.5, 8, 2), R.nct.a, 1e-9);
    close(ptNoncentral(-0.7, 3.5, 1.2), R.nct.b, 1e-9);
    close(ptNoncentral(10, 25, 6), R.nct.c, 1e-9);
    close(ptNoncentral(-2, 12, -4), R.nct.d, 1e-9);
    close(ptNoncentral(0.3, 40, 0.5), R.nct.e, 1e-9);
  });
  it("noncentral F upper tail matches R pf(q, df1, df2, ncp, lower.tail = FALSE)", () => {
    // pf(2.5, 3, 16, 4.2, lower = F); pf(1.2, 5, 40, 25, lower = F); pf(4, 2, 10, 0.5, lower = F)
    close(pfNoncentralUpper(2.5, 3, 16, 4.2), R.nct.f1, 1e-9);
    close(pfNoncentralUpper(1.2, 5, 40, 25), R.nct.f2, 1e-9);
    close(pfNoncentralUpper(4, 2, 10, 0.5), R.nct.f3, 1e-9);
  });
});

describe("three-way ANOVA", () => {
  // car::Anova(lm(y ~ A*B*C, contrasts = list(A = contr.sum, B = contr.sum, C = contr.sum)), type = 3)
  it("matches car Type III on an unbalanced 2×3×2 design", () => {
    const t = R.threeWay;
    const data: number[][][][] = [0, 1].map(() => [0, 1, 2].map(() => [0, 1].map(() => [] as number[])));
    t.y.forEach((y: number, i: number) => data[t.A[i] - 1][t.B[i] - 1][t.C[i] - 1].push(y));
    const r = threeWayAnova(data);
    const rows = r.table.slice(0, 7);
    closeAll(rows.map((x) => x.ss), t.ss, 1e-9);
    expect(rows.map((x) => x.df)).toEqual(t.df);
    closeAll(rows.map((x) => x.f!), t.F, 1e-8);
    closeAll(rows.map((x) => x.p!), t.p, 1e-8);
    close(r.table[7].ss, t.ssRes, 1e-10);
    expect(r.dfResidual).toBe(t.dfRes);
    expect(r.balanced).toBe(false);
    expect(rows.map((x) => x.source)).toEqual(["A", "B", "C", "A × B", "A × C", "B × C", "A × B × C"]);
  });
  it("rejects designs without replicates or with empty cells", () => {
    expect(() => threeWayAnova([[[[1], [2]], [[3], [4]]], [[[5], [6]], [[7], [8]]]])).toThrow();
    expect(() => threeWayAnova([[[[1, 2], []], [[3], [4]]], [[[5], [6]], [[7], [8]]]])).toThrow();
  });
});

describe("repeated measures: sphericity", () => {
  it("one-way: Mauchly, GG and HF epsilons and corrected P match car::Anova on an mlm", () => {
    // Anova(lm(Y ~ 1), idata = data.frame(cond = factor(1:4)), idesign = ~cond, type = 3); summary(, multivariate = FALSE)
    const t = R.rm1;
    const cols = [0, 1, 2, 3].map((j) => t.Y.map((r: number[]) => r[j]));
    const r = repeatedMeasuresAnovaSphericity(cols);
    close(r.f, t.F, 1e-9);
    close(r.p, t.p, 1e-8);
    close(r.sphericity.mauchlyW, t.W, 1e-9);
    close(r.sphericity.mauchlyP, t.mauchlyP, 1e-8);
    // stats::mauchly.test(lm(Y ~ 1), X = ~1) (its second-order term uses 3 × the number of columns k
    // where textbooks have 3(k − 1); Finch follows R)
    close(r.sphericity.mauchlyW, t.mauchlyStat, 1e-9);
    close(r.sphericity.mauchlyP, t.mauchlyP_stats, 1e-8);
    close(r.sphericity.ggEpsilon, t.gg, 1e-9);
    close(r.sphericity.hfEpsilon, t.hf, 1e-9);
    close(r.geisserGreenhouse.p, t.ggP, 1e-8);
    close(r.huynhFeldt.p, t.hfP, 1e-8);
    close(r.sphericity.lowerBoundEpsilon, 1 / 3, 1e-15);
  });
  it("between × within design: pooled-covariance epsilons match car (HF not capped)", () => {
    // Anova(lm(Ym ~ factor(g)), idata = data.frame(time = factor(1:3)), idesign = ~time, type = 3)
    const t = R.mixed;
    const s = sphericity(t.Y, t.g);
    expect(s.dfError).toBe(t.Y.length - 3);
    close(s.mauchlyW, t.W, 1e-9);
    close(s.mauchlyP, t.mauchlyP, 1e-8);
    close(s.ggEpsilon, t.gg, 1e-9);
    close(s.hfEpsilon, t.hf, 1e-9);
  });
});

describe("two-way ANOVA, repeated measures on both factors", () => {
  // summary(aov(y ~ A*B + Error(subj/(A*B)))); epsilons from car::Anova(lm(W ~ 1), idata, idesign = ~A*B, type = 3)
  const t = R.rm2;
  const r = twoWayRMBothFactors(t.data);
  it("sums of squares, F and P match aov with Error(subj/(A*B))", () => {
    expect(r.n).toBe(7);
    for (const [mine, theirs] of [
      [r.factorA, t.A],
      [r.factorB, t.B],
      [r.interaction, t.AB],
    ] as const) {
      close(mine.effect.ss, theirs.ss, 1e-9);
      expect(mine.effect.df).toBe(theirs.df);
      close(mine.effect.f!, theirs.F, 1e-8);
      close(mine.effect.p!, theirs.p, 1e-8);
      close(mine.error.ss, theirs.ssErr, 1e-9);
    }
  });
  it("Geisser-Greenhouse / Huynh-Feldt epsilons and corrected P match car", () => {
    close(r.factorB.sphericity!.ggEpsilon, t.ggB, 1e-9);
    close(r.factorB.sphericity!.hfEpsilon, t.hfB, 1e-9);
    close(r.interaction.sphericity!.ggEpsilon, t.ggAB, 1e-9);
    close(r.interaction.sphericity!.hfEpsilon, t.hfAB, 1e-9);
    close(r.factorB.geisserGreenhouse.p, t.ggPB, 1e-8);
    close(r.interaction.huynhFeldt.p, t.hfPAB, 1e-8);
    close(r.factorB.sphericity!.mauchlyW, t.mauchlyB, 1e-9);
    close(r.factorB.sphericity!.mauchlyP, t.mauchlyPB, 1e-8);
    // a two-level factor has no sphericity issue
    expect(r.factorA.sphericity).toBeNull();
    expect(r.factorA.geisserGreenhouse.p).toBe(r.factorA.effect.p);
  });
});

describe("two-way RM, 3 × 3: interaction with 4 df", () => {
  // summary(Anova(lm(W3 ~ 1), idata = idata3, idesign = ~A*B, type = 3), multivariate = FALSE)
  it("Mauchly, epsilons and F match car", () => {
    const t = R.rm3;
    const r = twoWayRMBothFactors(t.data);
    close(r.interaction.effect.f!, t.FAB, 1e-9);
    close(r.interaction.sphericity!.mauchlyW, t.mauchlyAB, 1e-9);
    close(r.interaction.sphericity!.mauchlyP, t.mauchlyPAB, 1e-8);
    close(r.interaction.sphericity!.ggEpsilon, t.ggAB, 1e-9);
    close(r.interaction.sphericity!.hfEpsilon, t.hfAB, 1e-9);
  });
});

describe("two-way ANOVA from summary data", () => {
  // car::Anova(lm(yy ~ factor(RR)*factor(CC), contrasts = contr.sum), type = 3) on the raw values behind the summaries
  it("equals the raw-data ANOVA", () => {
    const cells: Array<Array<{ mean: number; sd: number; n: number }>> = [[], []];
    for (const c of R.sum2.cells) cells[c.r][c.c] = { mean: c.mean, sd: c.sd, n: c.n };
    const r = twoWayAnovaSummary(cells);
    close(r.rowFactor.ss, R.sum2.ss[0], 1e-9);
    close(r.columnFactor.ss, R.sum2.ss[1], 1e-9);
    close(r.interaction.ss, R.sum2.ss[2], 1e-8);
    close(r.rowFactor.f!, R.sum2.F[0], 1e-8);
    close(r.interaction.p!, R.sum2.p[2], 1e-8);
    close(r.residual.ss, R.sum2.ssRes, 1e-9);
    expect(r.cellNs).toEqual([
      [4, 3, 4],
      [5, 6, 5],
    ]);
  });
  it("gives the same post-hoc comparisons as raw data", () => {
    const raw = [
      [[1, 2, 4], [3, 5]],
      [[2, 2.5], [6, 7, 9, 8]],
    ];
    const summ = raw.map((row) => row.map((v) => ({ mean: S.mean(v), sd: S.sd(v), n: v.length })));
    const a = twoWayAnova(raw, { postHoc: "tukey", compare: "allCells" });
    const b = twoWayAnovaSummary(summ, { postHoc: "tukey", compare: "allCells" });
    a.comparisons.forEach((c, i) => close(b.comparisons[i].pAdjusted, c.pAdjusted, 1e-9));
    close(b.interaction.f!, a.interaction.f!, 1e-9);
  });
});

describe("post-hoc tests", () => {
  it("Dunnett T3 matches the studentized maximum modulus computed in R", () => {
    // P = 1 - integrate(dS(s) * (2*pnorm(t*s) - 1)^m, 0, Inf), Welch df, m = k(k-1)/2
    const g = R.t3.groups;
    const r = dunnettT3Raw(g, ["A", "B", "C", "D"]);
    R.t3.cmp.forEach((c: any, i: number) => {
      expect([r[i].a, r[i].b]).toEqual([c.a, c.b]);
      close(r[i].statistic, c.t, 1e-10);
      close(r[i].df, c.df, 1e-10);
      close(r[i].pAdjusted, c.p, 1e-7);
      close(r[i].ciLower, c.lo, 1e-7);
    });
  });
  it("Fisher's LSD is available through the one-way ANOVA (postHoc 'fisher')", () => {
    const r = oneWayAnova(R.t3.groups, { postHoc: "fisher" });
    // unadjusted: pAdjusted equals the plain t test P using the pooled MSE
    r.comparisons.forEach((c) => close(c.pAdjusted, c.pUnadjusted!, 1e-15));
  });
  it("test for linear trend matches the hand calculation in R", () => {
    // L = sum(c * means), se = sqrt(MSE * sum(c^2 / n)), c = 1:k - mean(1:k)
    const groups = R.t3.groups.map((v: number[]) => ({ mean: S.mean(v), sd: S.sd(v), n: v.length }));
    const r = linearTrendTest(groups);
    close(r.contrast, R.trend.L, 1e-10);
    close(r.se, R.trend.se, 1e-10);
    close(r.t, R.trend.t, 1e-10);
    close(r.p, R.trend.p, 1e-8);
    close(r.slope, R.trend.slope, 1e-10);
    close(r.fNonlinear, R.trend.fNon, 1e-9);
    close(r.pNonlinear, R.trend.pNon, 1e-8);
    close(r.f, r.t * r.t, 1e-10);
  });
  it("Dunn's test against a control after Kruskal-Wallis (Holm)", () => {
    // z = (meanrank_i - meanrank_j) / sqrt(base * (1/n_i + 1/n_j)); p.adjust(p, "holm")
    const r = dunnAfterKruskal(R.dunnKW.groups, { control: 0, correction: "holm" });
    expect(r.comparisons.map((c) => [c.a, c.b])).toEqual([
      [0, 1],
      [0, 2],
    ]);
    closeAll(
      r.comparisons.map((c) => c.z),
      R.dunnKW.z,
      1e-10,
    );
    closeAll(
      r.comparisons.map((c) => c.pAdjusted),
      R.dunnKW.holm,
      1e-9,
    );
  });
  it("Dunn's test after Friedman (Šídák and Bonferroni)", () => {
    // z = (mean rank_i - mean rank_j) / sqrt(k(k+1)/(6n)); 1 - (1-p)^3; pmin(1, 3p)
    const s = dunnAfterFriedman(R.dunnFr.cols, { correction: "sidak" });
    closeAll(
      s.comparisons.map((c) => c.z),
      R.dunnFr.z,
      1e-12,
    );
    closeAll(
      s.comparisons.map((c) => c.pAdjusted),
      R.dunnFr.sidak,
      1e-9,
    );
    const b = dunnAfterFriedman(R.dunnFr.cols, { correction: "bonferroni" });
    closeAll(
      b.comparisons.map((c) => c.pAdjusted),
      R.dunnFr.bonf,
      1e-9,
    );
  });
});

describe("equivalence (TOST) and effect sizes", () => {
  it("unpaired TOST matches pt() by hand", () => {
    // pt((d - lo)/se, df, lower = FALSE); pt((d - hi)/se, df); CI d ± qt(0.95, df) se
    const r = equivalenceUnpaired(R.tost.a, R.tost.b, { lower: -1.5, upper: 1.5 });
    close(r.pLower, R.tost.pLower, 1e-9);
    close(r.pUpper, R.tost.pUpper, 1e-9);
    close(r.p, Math.max(R.tost.pLower, R.tost.pUpper), 1e-9);
    close(r.ciLower, R.tost.ciLo, 1e-10);
    close(r.ciUpper, R.tost.ciHi, 1e-10);
    expect(r.equivalent).toBe(false);
    close(equivalenceUnpaired(R.tost.a, R.tost.b, { lower: -1.5, upper: 1.5, welch: true }).p, R.tost.welchP, 1e-9);
  });
  it("non-inferiority uses one margin only", () => {
    const r = equivalenceUnpaired(R.tost.a, R.tost.b, { lower: -1.5, upper: Infinity });
    close(r.p, R.tost.pLower, 1e-9);
    expect(r.equivalent).toBe(true);
  });
  it("paired TOST matches pt() by hand", () => {
    const r = equivalencePaired(R.tostP.a, R.tostP.b, { lower: -0.3, upper: 0.3 });
    close(r.p, R.tostP.p, 1e-9);
  });
  it("Cohen's d and Hedges' g with noncentral-t CIs (uniroot on pt(t, df, ncp))", () => {
    const r = cohensDUnpaired(R.tost.a, R.tost.b);
    close(r.d, R.cohen.d, 1e-10);
    close(r.dCI[0], R.cohen.lo, 1e-8);
    close(r.dCI[1], R.cohen.hi, 1e-8);
    close(r.g, R.cohen.g, 1e-10);
    close(r.gCI[0], R.cohen.glo, 1e-8);
  });
  it("paired d_z with CI, and d_av", () => {
    const r = cohensDPaired(R.tostP.a, R.tostP.b);
    close(r.d, R.cohenPaired.dz, 1e-10);
    close(r.dCI[0], R.cohenPaired.lo, 1e-8);
    close(r.dCI[1], R.cohenPaired.hi, 1e-8);
    close(r.dav!, R.cohenPaired.dav, 1e-10);
  });
  it("rank-biserial correlations", () => {
    // 1 - 2 U_A / (nA nB), Fisher-z CI with SE sqrt((nA+nB+1)/(3 nA nB))
    const mw = mannWhitney(R.tost.a, R.tost.b);
    const r = rankBiserialUnpaired(mw.rankSumA, mw.nA, mw.nB);
    close(r.r, R.rbs.r, 1e-12);
    close(r.ci[0], R.rbs.lo, 1e-10);
    const w = wilcoxonMatchedPairs(R.tostP.a, R.tostP.b);
    const rp = rankBiserialPaired(w.sumPositive, w.sumNegative, w.nPairs);
    close(rp.r, R.rbsPaired.r, 1e-12);
    close(rp.ci[1], R.rbsPaired.hi, 1e-10);
  });
  it("η² and ω² for one-way ANOVA", () => {
    // SSb/(SSb+SSw); (SSb - (k-1) MSw)/(SST + MSw)
    const a = oneWayAnova(R.t3.groups);
    const [e] = anovaEffectSizes([{ source: "Treatment", ss: a.table[0].ss, df: a.table[0].df }], a.table[1]);
    close(e.eta2, R.eta.eta2, 1e-10);
    close(e.omega2, R.eta.omega2, 1e-10);
    close(e.partialOmega2, R.eta.omega2, 1e-10);
    close(e.partialEta2, e.eta2, 1e-12);
  });
  it("paired t test from summary data equals t.test(paired = TRUE)", () => {
    const s = R.pairedSummary;
    const r = pairedTTestSummary(s.md, s.sdd, s.n);
    close(r.t, s.t, 1e-10);
    close(r.p, s.p, 1e-9);
    close(r.ciLower, s.lo, 1e-10);
  });
});

describe("column statistics extras", () => {
  const x = R.col.x;
  it("skewness and kurtosis = e1071 type 2; harmonic mean; CV", () => {
    // e1071::skewness(x, type = 2); e1071::kurtosis(x, type = 2); 1/mean(1/x); sd(x)/mean(x)
    const s = skewnessKurtosis(x);
    close(s.skewness, R.col.skew, 1e-10);
    close(s.kurtosis, R.col.kurt, 1e-10);
    close(harmonicMean(x), R.col.hm, 1e-11);
    close(coefficientOfVariation(x), R.col.cv, 1e-11);
    // describe() uses the same convention
    close(S.describe(x).skewness, R.col.skew, 1e-10);
    close(S.describe(x).kurtosis, R.col.kurt, 1e-10);
    expect(harmonicMean([1, -2])).toBeNaN();
  });
  it("exact CI of the median from order statistics", () => {
    // l = max(which(pbinom(0:(n-1), n, 0.5) <= 0.025)); sort(x)[c(l, n + 1 - l)]; 1 - 2 pbinom(l - 1, n, 0.5)
    const r = medianCI(x);
    expect(r.lowerRank).toBe(R.col.lrank);
    expect(r.lower).toBe(R.col.medLo);
    expect(r.upper).toBe(R.col.medHi);
    close(r.actualConfidence, R.col.conf, 1e-12);
    expect(medianCI([1, 2, 3, 4, 5]).lower).toBeNaN(); // n = 5 is too small for 95%
    expect(medianCI([1, 2, 3, 4, 5, 6]).lower).toBe(1); // n = 6: [x(1), x(6)], 96.9%
  });
  it("lognormality: normality tests on logs and the likelihood comparison", () => {
    // sum(dnorm(x, mean, sqrt(mean((x-mean)^2)), log = TRUE)); same with dlnorm; shapiro.test(log(x))
    const r = lognormalityTest(x);
    expect(r.ok).toBe(true);
    close(r.logLikNormal, R.col.llN, 1e-10);
    close(r.logLikLognormal, R.col.llLN, 1e-10);
    close(r.probLognormal, 1 / (1 + Math.exp(R.col.llN - R.col.llLN)), 1e-10);
    const sw = r.logTests.find((t) => t.name.includes("Shapiro"))!;
    close(sw.p, R.col.swLog, 1e-4);
    expect(lognormalityTest([1, 2, 0]).ok).toBe(false);
  });
});

describe("P value corrections", () => {
  const p = R.padj.p;
  it("matches R p.adjust", () => {
    closeAll(correctPValues(p, "holm").adjusted, R.padj.holm, 1e-12);
    closeAll(correctPValues(p, "hochberg").adjusted, R.padj.hochberg, 1e-12);
    closeAll(correctPValues(p, "bh").adjusted, R.padj.BH, 1e-12);
    closeAll(correctPValues(p, "by").adjusted, R.padj.BY, 1e-12);
    closeAll(correctPValues(p, "bonferroni").adjusted, R.padj.bonf, 1e-12);
  });
  it("Šídák and Holm-Šídák, discoveries, and invalid entries", () => {
    const s = correctPValues(p, "sidak");
    s.adjusted.forEach((v, i) => close(v, 1 - (1 - p[i]) ** 8, 1e-14));
    const hs = correctPValues(p, "holmSidak");
    // smallest P: 1 - (1 - 0.0001)^8; Holm-Šídák ≤ Holm
    close(hs.adjusted[5], 1 - (1 - 0.0001) ** 8, 1e-14);
    hs.adjusted.forEach((v, i) => expect(v).toBeLessThanOrEqual(R.padj.holm[i] + 1e-15));
    expect(correctPValues(p, "holm").discovery).toEqual(p.map((_: number, i: number) => R.padj.holm[i] < 0.05));
    const bky = correctPValues(p, "bky", 0.05);
    // the two-stage method is at least as powerful as BH
    R.padj.BH.forEach((q: number, i: number) => q <= 0.05 && expect(bky.discovery[i]).toBe(true));
    const withNaN = correctPValues([0.01, NaN, 0.02], "bonferroni");
    expect(withNaN.m).toBe(2);
    expect(withNaN.adjusted[1]).toBeNaN();
    close(withNaN.adjusted[2], 0.04, 1e-15);
  });
});

describe("power and sample size", () => {
  const P = R.power;
  it("t tests match power.t.test", () => {
    // power.t.test(n = 12, delta = 1.1, sd = 1.4)
    close(powerTTest({ design: "two", n: 12, delta: 1.1, sd: 1.4 }).power, P.t2, 1e-8);
    // power.t.test(delta = 1, sd = 1.5, power = 0.8, tol = 1e-12)$n
    const n = powerTTest({ design: "two", delta: 1, sd: 1.5, power: 0.8 });
    close(n.n, P.t2n, 1e-7);
    expect(n.nCeiling).toBe(37);
    // power.t.test(n = 20, sd = 2, power = 0.9, tol = 1e-12)$delta
    close(powerTTest({ design: "two", n: 20, sd: 2, power: 0.9 }).delta, P.t2d, 1e-7);
    // power.t.test(n = 15, delta = 0.6, type = "paired", alternative = "one.sided")
    close(powerTTest({ design: "paired", n: 15, delta: 0.6, tails: "one" }).power, P.paired1, 1e-8);
    // power.t.test(n = 6, delta = 0.5, type = "one.sample", strict = TRUE)
    close(powerTTest({ design: "one", n: 6, delta: 0.5, strict: true }).power, P.oneStrict, 1e-8);
  });
  it("one-way ANOVA matches power.anova.test", () => {
    // power.anova.test(groups = 4, n = 5, between.var = 1, within.var = 3)
    close(powerAnova({ groups: 4, n: 5, betweenVar: 1, withinVar: 3 }).power, P.anova, 1e-8);
    // uniroot(function(n) power.anova.test(groups = 3, n = n, between.var = 2, within.var = 6)$power - 0.8, c(2, 100), tol = 1e-12)
    close(powerAnova({ groups: 3, betweenVar: 2, withinVar: 6, power: 0.8 }).n, P.anovaN, 1e-7);
  });
  it("two proportions match power.prop.test", () => {
    close(powerTwoProportions({ n: 50, p1: 0.5, p2: 0.75 }).power, P.prop, 1e-10);
    close(powerTwoProportions({ p1: 0.3, p2: 0.5, power: 0.9 }).n, P.propN, 1e-8);
    close(powerTwoProportions({ n: 80, p1: 0.2, power: 0.8 }).p2, P.propP2, 1e-8);
  });
  it("correlation (Fisher z) and log-rank (Schoenfeld)", () => {
    // ((qnorm(.975) + qnorm(.8)) / atanh(0.3))^2 + 3; pnorm(atanh(0.4) * sqrt(37) - qnorm(.975))
    close(powerCorrelation({ r: 0.3, power: 0.8 }).n, P.corrN, 1e-10);
    close(powerCorrelation({ r: 0.4, n: 40 }).power, P.corrPow, 1e-10);
    const r = powerCorrelation({ n: 85, power: 0.8 }).r;
    close(powerCorrelation({ r, n: 85 }).power, 0.8, 1e-10);
    // (qnorm(.975) + qnorm(.8))^2 / (0.25 * log(0.7)^2); pnorm(sqrt(120 * .3 * .7) * log(1.6) - qnorm(.975))
    close(powerLogRank({ hazardRatio: 0.7, power: 0.8 }).events, P.lrEvents, 1e-10);
    close(powerLogRank({ hazardRatio: 1.6, events: 120, allocation: 0.3 }).power, P.lrPow, 1e-10);
    const hr = powerLogRank({ events: 247, power: 0.8 }).hazardRatio;
    close(1 / hr, 0.7, 1e-3);
    expect(powerLogRank({ hazardRatio: 0.7, power: 0.8, eventProbability: 0.5 }).subjects).toBeCloseTo(2 * P.lrEvents, 8);
  });
  it("requires exactly one unknown", () => {
    expect(() => powerTTest({ design: "two", n: 10, delta: 1, power: 0.8 })).toThrow();
    expect(() => powerTTest({ design: "two", n: 10 })).toThrow();
  });
});

describe("two-sample Kolmogorov-Smirnov test", () => {
  const k = R.ks;
  it("exact P values without ties match ks.test (two-sided and one-sided)", () => {
    const a = ksTwoSample(k.k1, k.k2);
    expect(a.exact).toBe(true);
    close(a.D, k.D, 1e-12);
    close(a.p, k.p, 1e-9);
    const g = ksTwoSample(k.k1, k.k2, { alternative: "greater" });
    close(g.D, k.Dg, 1e-12);
    close(g.p, k.pg, 1e-9);
    const l = ksTwoSample(k.k1, k.k2, { alternative: "less" });
    close(l.D, k.Dl, 1e-12);
    close(l.p, k.pl, 1e-9);
  });
  it("exact P with ties and asymptotic P match ks.test", () => {
    const t = ksTwoSample(k.t1, k.t2);
    expect(t.ties).toBe(true);
    close(t.D, k.Dt, 1e-12);
    close(t.p, k.pt, 1e-9);
    close(ksTwoSample(k.t1, k.t2, { exact: false }).p, k.pta, 1e-6);
    const b = ksTwoSample(k.b1, k.b2);
    expect(b.exact).toBe(false); // 120 × 100 ≥ 10000
    close(b.D, k.Db, 1e-12);
    close(b.p, k.pb, 1e-6);
  });
});

describe("index re-exports", () => {
  it("exposes the new functions", () => {
    for (const name of ["threeWayAnova", "twoWayRMBothFactors", "powerTTest", "correctPValues", "ksTwoSample", "medianCI", "cohensDUnpaired", "ptNoncentral"])
      expect(typeof (S as any)[name]).toBe("function");
  });
});
