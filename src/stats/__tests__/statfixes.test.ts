/**
 * Regression tests for statistics bug fixes. Expected values come from R
 * (snippets in the comments) or from exact hand calculations.
 */
import { describe, expect, it } from "vitest";
import * as S from "../index";
import { mixedOneFactor, mixedTwoFactor } from "../mixed";
import { coxRegression, rocCurve } from "../coxroc";
import { fitCurve, reciprocalCI } from "../nonlinear";
import { invert } from "../linalg";

const close = (a: number, b: number, tol = 1e-6) => expect(Math.abs(a - b)).toBeLessThanOrEqual(tol * Math.max(1, Math.abs(b)));

describe("mixed model REML with nearly identical replicates", () => {
  // library(lmerTest)
  // d <- data.frame(y = c(10.01,10.02,10.00,14.03,14.01,12.00,12.02,12.01, 20.00,20.01,16.02,16.00,16.01,25.00,25.03,
  //                       11.0,11.02,9.01,9.0,9.02,13.0,13.01,13.02,7.03,7.0),
  //   g = factor(c(rep(1,8), rep(2,7), rep(3,10))), s = factor(c(1,1,1,2,2,3,3,3,4,4,5,5,5,6,6,7,7,8,8,8,9,9,9,10,10)))
  // m <- lmer(y ~ g + (1|s), d); VarCorr(m)  # 9.8180509, 0.00015666665
  // anova(m)  # F = 9.9491, NumDF 2, DenDF 7, P = 0.008991
  it("matches lmerTest when λ = τ²/σ² is very large", () => {
    const y = [10.01, 10.02, 10.0, 14.03, 14.01, 12.0, 12.02, 12.01, 20.0, 20.01, 16.02, 16.0, 16.01, 25.0, 25.03, 11.0, 11.02, 9.01, 9.0, 9.02, 13.0, 13.01, 13.02, 7.03, 7.0];
    const g = [...Array(8).fill(0), ...Array(7).fill(1), ...Array(10).fill(2)];
    const s = [1, 1, 1, 2, 2, 3, 3, 3, 4, 4, 5, 5, 5, 6, 6, 7, 7, 8, 8, 8, 9, 9, 9, 10, 10];
    const r = mixedOneFactor(y, g, s, 3);
    close(r.fit.tau2, 9.8180509, 1e-5);
    close(r.fit.sigma2, 0.00015666665, 1e-5);
    close(r.test.f, 9.9491, 1e-4);
    close(r.test.dfd, 7, 1e-4);
    close(r.test.p, 0.008991, 1e-3);
  });
  // Identical duplicates: σ² = 0 (boundary). The fit reduces to the subject means:
  // a <- aggregate(y ~ g + s, d, mean); summary(aov(y ~ g, a))  # F = 8.341 on (2, 6), P = 0.0185
  it("identical duplicates give the analysis of the subject means", () => {
    const y = [10, 10, 14, 14, 12, 12, 20, 20, 16, 16, 25, 25, 11, 11, 9, 9, 13, 13];
    const g = [0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 2];
    const s = [1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9];
    const r = mixedOneFactor(y, g, s, 3);
    close(r.test.f, 8.341176470588, 1e-8); // 78.78/9.444
    expect(r.test.dfd).toBe(6);
    close(r.test.p, 0.01850927634, 1e-6);
    close(r.fit.tau2, 56.666666666667 / 6, 1e-9);
  });
});

describe("half-life / tau CI when the rate constant's CI includes 0", () => {
  it("reciprocalCI (hand calculation)", () => {
    expect(reciprocalCI(1, 0.5, [0.25, 1])).toEqual([1, 4]);
    expect(reciprocalCI(1, 0.5, [-0.25, 1])).toEqual([1, Infinity]);
    expect(reciprocalCI(1, -0.5, [-1, 0.25])).toEqual([-Infinity, -1]);
    expect(reciprocalCI(1, -0.5, [-1, -0.25])).toEqual([-4, -1]);
  });
  // nls(y ~ (y0-pl)*exp(-k*x)+pl, start=list(y0=10, pl=9, k=0.3)), x = 0:4, y = c(10,9.8,9.9,9.5,9.6)
  // confint.default: k from -1.41 to 1.63, so the half-life CI is ln2/1.63 to ∞
  it("one phase decay on nearly flat data reports an unbounded upper limit", () => {
    const f = fitCurve("one_phase_decay", [0, 1, 2, 3, 4], [10, 9.8, 9.9, 9.5, 9.6]);
    const k = f.params[2];
    expect(k.ci[0]).toBeLessThan(0);
    const hl = f.derived.find((d) => d.name === "Half-life")!;
    expect(hl.ci![1]).toBe(Infinity);
    expect(hl.ci![0]).toBeLessThanOrEqual(hl.ci![1]);
    close(hl.ci![0], Math.LN2 / k.ci[1], 1e-12);
  });
});

describe("ROC: Mann-Whitney P value and DeLong CI", () => {
  // library(pROC); r <- roc(controls=ctrl, cases=pat); ci.auc(r, method="delong"); wilcox.test(pat, ctrl)$p.value
  it("with ties", () => {
    const r = rocCurve([1, 2, 2, 3, 3, 3, 4, 5, 5, 6], [3, 3, 4, 5, 5, 6, 6, 7, 8, 2, 9]);
    close(r.auc, 0.75, 1e-12);
    close(r.ci[0], 0.540974298808491, 1e-10);
    close(r.ci[1], 0.959025701191509, 1e-10);
    close(r.se, Math.sqrt(0.0113737373737374), 1e-10);
    close(r.p, 0.0548940223862819, 1e-9);
  });
  it("perfect separation: P from the exact distribution, not 0", () => {
    const r = rocCurve([1, 2, 3], [4, 5, 6]);
    expect(r.auc).toBe(1);
    expect(r.ci).toEqual([1, 1]);
    close(r.p, 0.1, 1e-12); // wilcox.test(4:6, 1:3)$p.value
  });
  it("CI clipped to [0, 1]", () => {
    const r = rocCurve([1.1, 2.3, 0.4, 3.3, 2.8, 1.9], [2.5, 4.1, 3.9, 5.2, 1.7, 4.4, 3.6]);
    close(r.ci[0], 0.637598533438759, 1e-10);
    expect(r.ci[1]).toBe(1);
    close(r.p, 0.034965034965035, 1e-10);
  });
});

describe("Cox regression monotone likelihood", () => {
  // tt <- 1:8; ee <- c(1,1,1,1,0,0,0,0); gg <- c(1,1,1,1,0,0,0,0)
  // coxph(Surv(tt,ee) ~ gg)  # warning: did not converge; summary()$logtest = 8.49699048
  it("flags a diverging coefficient and keeps the LR test", () => {
    const r = coxRegression([1, 2, 3, 4, 5, 6, 7, 8], [1, 1, 1, 1, 0, 0, 0, 0], [[1], [1], [1], [1], [0], [0], [0], [0]]);
    expect(r.converged).toBe(false);
    expect(r.warning).toMatch(/infinite/);
    expect(r.infinite).toEqual([true]);
    close(r.lr.chi2, 8.49699048, 1e-7);
  });
  it("an ordinary fit has no warning", () => {
    const time = [2, 2, 2, 3, 3, 5, 5, 5, 5, 7, 8, 8, 9, 10, 10, 12, 12, 15, 15, 20];
    const ev = [1, 1, 0, 1, 1, 1, 0, 1, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1, 0, 1];
    const x1 = [1.2, 0.5, 2.1, 0.3, 1.8, 0.9, 1.1, 2.5, 0.2, 0.7, 1.5, 0.4, 1.9, 0.6, 0.8, 1.3, 0.1, 1.0, 2.2, 0.35];
    const r = coxRegression(time, ev, x1.map((v) => [v]));
    expect(r.converged).toBe(true);
    expect(r.warning).toBeUndefined();
  });
});

describe("perfectly linear data", () => {
  // cor.test(c(.1,.2,.3,.4,.7), c(.3,.6,.9,1.2,2.1))  # r = 1, P = 0, CI 1 to 1
  it("Pearson r is clamped to 1 with P = 0", () => {
    const r = S.pearson([0.1, 0.2, 0.3, 0.4, 0.7], [0.3, 0.6, 0.9, 1.2, 2.1]);
    expect(r.r).toBe(1);
    expect(r.p).toBe(0);
    expect([r.ciLower, r.ciUpper]).toEqual([1, 1]);
    const n = S.pearson([1, 2, 3, 4, 5], [0.3, 0.2, 0.1, 0.0, -0.1]);
    expect(n.r).toBe(-1);
    expect(n.p).toBe(0);
  });
  it("paired t pairing P and regression R²", () => {
    const p = S.pairedTTest([0.1, 0.2, 0.3, 0.4, 0.7], [0.3, 0.6, 0.9, 1.2, 2.1]);
    expect(p.pairingR).toBe(1);
    expect(p.pairingP).toBe(0);
    const lr = S.linearRegression([0.1, 0.2, 0.3, 0.4, 0.7], [0.3, 0.6, 0.9, 1.2, 2.1]);
    expect(lr.r2).toBeLessThanOrEqual(1);
    expect(lr.p).toBeLessThan(1e-15);
  });
});

describe("repeated-measures ANOVA with a large between-subject spread", () => {
  // base <- c(12345.6, 23456.7, 34567.8, 45678.9, 56789.1); eff <- c(0, 0.003, 0.001)
  // noise <- rbind(c(.0011,-.0007,.0004), c(-.0009,.0012,.0001), c(.0005,.0002,-.0013), c(.0003,-.0004,.0008), c(-.0006,.001,-.0002))
  // d <- expand.grid(s=1:5, t=1:3); d$y <- base[d$s]*100 + eff[d$t] + noise[cbind(d$s,d$t)]
  // summary(aov(y ~ factor(t) + Error(factor(s)/factor(t)), d))  # F = 14.19267, P = 0.002337, SS_res = 7.598663556e-06
  it("matches R aov with an Error term", () => {
    const base = [12345.6, 23456.7, 34567.8, 45678.9, 56789.1];
    const eff = [0, 0.003, 0.001];
    const noise = [[0.0011, -0.0007, 0.0004], [-0.0009, 0.0012, 0.0001], [0.0005, 0.0002, -0.0013], [0.0003, -0.0004, 0.0008], [-0.0006, 0.001, -0.0002]];
    const cols = eff.map((e, c) => base.map((b, i) => b * 100 + e + noise[i][c]));
    const r = S.repeatedMeasuresAnova(cols);
    close(r.f, 14.19267, 1e-4);
    close(r.p, 0.002337, 2e-3);
    close(r.table[2].ss, 7.598663556e-6, 1e-4);
  });
});

describe("linear algebra and multiple regression", () => {
  it("invert uses a relative singularity test", () => {
    expect(invert([[1, 2], [2, 4.000000000000001]])).toBeNull();
    expect(invert([[0.1, 0.3], [0.3, 0.9]])).toBeNull();
    // badly scaled but well conditioned: still invertible (hand: diag inverse)
    const inv = invert([[1e12, 0], [0, 1e-12]])!;
    close(inv[0][0], 1e-12, 1e-12);
    close(inv[1][1], 1e12, 1e-12);
  });
  it("collinear X variables raise a clear error", () => {
    const y = [3.1, 4.9, 7.2, 8.8, 11.1, 12.7];
    const x1 = [0.1, 0.2, 0.3, 0.4, 0.5, 0.7];
    for (const X of [x1.map((v) => [v, 2 * v]), x1.map((v) => [v, v + 1])]) expect(() => S.multipleLinearRegression(y, X)).toThrow(/collinear/);
  });
  // y <- c(3.1,4.9,7.2,8.8,11.1,12.7); xc <- c(2.1,0.4,3.3,1.9,0.5,2.2); xb <- 1e7 + c(1,2,3,4,5,7)
  // summary(lm(y ~ xb + xc))$coefficients
  it("large X values match R lm", () => {
    const y = [3.1, 4.9, 7.2, 8.8, 11.1, 12.7];
    const xc = [2.1, 0.4, 3.3, 1.9, 0.5, 2.2];
    const xb = [1, 2, 3, 4, 5, 7].map((v) => 1e7 + v);
    const r = S.multipleLinearRegression(y, xb.map((v, i) => [v, xc[i]]));
    const ref = [
      [-1.66509006832879e7, 1.64148799909855e6],
      [1.66509027398633, 1.64148740495135e-1],
      [-1.12638322807009e-1, 3.20167808395629e-1],
    ];
    r.coefs.forEach((c, j) => {
      close(c.estimate, ref[j][0], 1e-8);
      close(c.se, ref[j][1], 1e-8);
    });
    close(r.r2, 0.971682292543991, 1e-9);
  });
});

describe("two-way ANOVA without replication", () => {
  // y <- c(1,4,3, 2,7,3.5, 0.5,3,2); R <- factor(rep(1:3,each=3)); C <- factor(rep(1:3,3)); summary(aov(y ~ R + C))
  // R: SS 8.388888889, F 6.42553, P 0.056346; C: SS 18.388888889, F 14.08511, P 0.015460; Residuals 2.611111111 on 4 df
  it("fits the additive model", () => {
    const r = S.twoWayAnova([[[1], [4], [3]], [[2], [7], [3.5]], [[0.5], [3], [2]]], { postHoc: "sidak" });
    expect(r.additive).toBe(true);
    expect(r.dfResidual).toBe(4);
    close(r.residual.ss, 2.611111111, 1e-8);
    close(r.rowFactor.f!, 6.42553, 1e-5);
    close(r.rowFactor.p!, 0.056346, 1e-4);
    close(r.columnFactor.f!, 14.08511, 1e-5);
    close(r.columnFactor.p!, 0.01546, 1e-3);
    expect(r.interaction.p).toBeUndefined();
    expect(r.table.map((x) => x.source)).toEqual(["Row Factor", "Column Factor", "Residual"]);
    // post tests use the additive residual
    expect(r.comparisons.length).toBe(9);
    r.comparisons.forEach((c) => {
      expect(c.df).toBe(4);
      expect(Number.isFinite(c.pAdjusted)).toBe(true);
    });
  });
  it("replicated data still fit the full model", () => {
    const r = S.twoWayAnova([[[1, 2], [4, 5]], [[2, 3], [7, 9]]]);
    expect(r.additive).toBeUndefined();
    expect(r.dfResidual).toBe(4);
  });
});

describe("relative risk with a zero cell", () => {
  // Haldane: add 0.5 to each cell. a=0,b=10,c=5,d=5:
  // rr <- (0.5/11)/(5.5/11); se <- sqrt(1/0.5 - 1/11 + 1/5.5 - 1/11); exp(log(rr) + c(-1,1)*qnorm(.975)*se)
  // = 0.0909090909, CI 0.00568625783328295 to 1.45340979115361
  it("CI is finite", () => {
    const r = S.fisherExact([[0, 10], [5, 5]]);
    close(r.relativeRisk, 1 / 11, 1e-12);
    close(r.relativeRiskCI[0], 0.00568625783328295, 1e-9);
    close(r.relativeRiskCI[1], 1.45340979115361, 1e-9);
    expect(r.haldane).toBe(true);
  });
});

describe("NaN in, NaN out", () => {
  it("distribution functions", () => {
    for (const v of [S.normCdf(NaN), S.normSf(NaN), S.normInv(NaN), S.tCdf(NaN, 3), S.tInv(NaN, 3), S.tSf(NaN, 3), S.chi2Sf(NaN, 2), S.fSf(NaN, 1, 2), S.ptukey(NaN, 3, 5), S.qtukey(NaN, 3, 5), S.tukeyPValue(NaN, 3, 5)])
      expect(v).toBeNaN();
  });
  it("Dunn's test with all values identical gives no P value", () => {
    const r = S.kruskalWallis([[1, 1], [1, 1, 1]]);
    expect(r.p).toBeNaN();
    expect(r.dunn[0].p).toBeNaN();
    expect(r.dunn[0].pAdjusted).toBeNaN();
  });
});

describe("zero-variance data in t tests", () => {
  // t.test(c(1.1,1.2,1.7), c(.1,.2,.7), paired=TRUE)  -> Error: data are essentially constant
  it("paired with constant differences", () => {
    const r = S.pairedTTest([0.1, 0.2, 0.7], [1.1, 1.2, 1.7]);
    expect(r.t).toBeNaN();
    expect(r.p).toBeNaN();
    expect(r.warning).toBe("data are essentially constant");
    close(r.meanDiff, 1, 1e-12);
  });
  it("unpaired with two constant groups", () => {
    const r = S.unpairedTTest([0.1, 0.1, 0.1], [0.3, 0.3, 0.3]);
    expect(r.p).toBeNaN();
    expect(r.ciLower).toBeNaN();
    expect(r.warning).toBe("data are essentially constant");
    expect(S.unpairedTTest([0.1, 0.1, 0.1], [0.3, 0.3, 0.3], { welch: true }).p).toBeNaN();
  });
  it("one sample", () => {
    const r = S.oneSampleTTest([5, 5, 5], 3);
    expect(r.p).toBeNaN();
    expect(r.warning).toBe("data are essentially constant");
  });
  it("ordinary data have no warning", () => {
    expect(S.unpairedTTest([1, 2, 3], [2, 4, 5]).warning).toBeUndefined();
  });
});

describe("Spearman exact P for small n", () => {
  // cor.test(1:7, c(3,1,4,7,5,9,2), method="spearman")$p.value = 0.444444444444444 (rho 0.357142857)
  // cor.test(1:9, c(2,1,4,3,6,5,8,7,9), method="spearman")$p.value = 0.000749559082892416
  // cor.test(1:3, c(1,3,2), method="spearman")$p.value = 1
  it("matches R cor.test exact", () => {
    const a = S.spearman([1, 2, 3, 4, 5, 6, 7], [3, 1, 4, 7, 5, 9, 2]);
    close(a.r, 0.357142857142857, 1e-12);
    close(a.p, 0.444444444444444, 1e-12);
    expect(a.pMethod).toBe("exact");
    close(S.spearman([1, 2, 3, 4, 5, 6, 7, 8, 9], [2, 1, 4, 3, 6, 5, 8, 7, 9]).p, 0.000749559082892416, 1e-12);
    expect(S.spearman([1, 2, 3], [1, 3, 2]).p).toBe(1);
  });
  // cor.test(1:10, c(3,1,4,2,6,5,8,10,7,9), method="spearman", exact=FALSE)$p.value = 0.00117353818015547
  it("uses the t approximation for n > 9 or ties", () => {
    const b = S.spearman([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], [3, 1, 4, 2, 6, 5, 8, 10, 7, 9]);
    expect(b.pMethod).toBe("t approximation");
    close(b.p, 0.00117353818015547, 1e-9);
    expect(S.spearman([1, 2, 3, 4, 5, 6, 7], [3, 1, 4, 1, 5, 9, 2]).pMethod).toBe("t approximation");
  });
});

describe("quantile caps", () => {
  // R's ptukey refuses df < 2; reference by integrating over s = sqrt(chi²_1/1):
  // f <- function(q,k,df) integrate(function(s) sapply(s, function(si) ptukey(q*si,k,Inf)*dchisq(df*si^2,df)*2*df*si), 0, Inf, rel.tol=1e-12)$value
  // uniroot(function(q) f(q,10,1) - 0.99, c(50,2000), tol=1e-10)$root  # 245.5416426
  it("qtukey beyond 200", () => {
    close(S.qtukey(0.99, 10, 1), 245.5416426, 1e-6);
    close(S.qtukey(0.95, 3, 10), 3.876776749, 1e-7); // qtukey(.95, 3, 10)
  });
  // qt(1e-12, 0.5) = -1.02849115631636e+23; qt(1e-8, 0.3) = -1.39581200706829e+25; qt(.975, .3) = 6582.03569940080
  it("tInv beyond 1e6", () => {
    close(S.tInv(1e-12, 0.5), -1.02849115631636e23, 1e-9);
    close(S.tInv(1e-8, 0.3), -1.39581200706829e25, 1e-9);
    close(S.tInv(0.975, 0.3), 6582.0356994008, 1e-9);
  });
});

describe("mixed-model F tests use the same hypotheses as R (lmerTest anova) and exact derivatives", () => {
  // R 4.6.0, lmerTest 3.2.1, options(contrasts = c("contr.sum", "contr.poly")),
  // lmer(..., control = lmerControl(optimizer = "bobyqa", optCtrl = list(rhoend = 1e-14))).
  // Before this fix the denominator df of multi-df F tests matched R only to ~4 digits.
  it("two factors with missing values: anova(lmer(y ~ factor(a) * factor(b) + (1 | s)))", () => {
    const y = [15.712, 14.927, 9.673, 9.111, 8.498, 13.847, 11.898, 10.087, 11.488, 7.594, 10.817, 10.528, 11.671, 11.496, 10.403, 10.251, 10.833, 10.746, 11.204, 9.862, 13.726, 12.187, 13.6, 15.304, 12.186, 11.024, 10.744, 16.174, 16.766];
    const a = [0, 0, 1, 1, 1, 2, 2, 0, 0, 0, 1, 1, 2, 2, 2, 0, 0, 1, 1, 1, 2, 2, 0, 0, 0, 1, 1, 2, 2];
    const b = [0, 2, 0, 1, 2, 1, 2, 0, 1, 2, 0, 1, 0, 1, 2, 0, 2, 0, 1, 2, 0, 2, 0, 1, 2, 1, 2, 0, 2];
    const s = [1, 1, 2, 2, 2, 3, 3, 4, 4, 4, 5, 5, 6, 6, 6, 7, 7, 8, 8, 8, 9, 9, 10, 10, 10, 11, 11, 12, 12];
    const r = mixedTwoFactor(y, a, b, s, 3, 3);
    const get = (n: string) => r.rows.find((x) => x.source === n)!;
    const F = [2.42331007881417, 13.2172195648059, 2.54214904257495];
    const dfd = [9.0198695966516, 11.1789496967884, 11.1643619007205];
    const p = [0.143779269105526, 0.00113415902725238, 0.0985761868657153];
    (["Row factor", "Column factor", "Interaction"] as const).forEach((n, i) => {
      close(get(n).f, F[i], 1e-6);
      close(get(n).dfd, dfd[i], 1e-6);
      close(get(n).p, p[i], 1e-6);
    });
  });
  it("one factor, unequal cluster sizes: anova() and contest1D(c(0, 1, -1, 0))", () => {
    const y = [3.778, 4.475, 4.89, 5.557, 4.669, 3.242, 3.226, 3.626, 3.37, 4.685, 4.518, 4.478, 6.648, 6.301, 4.727, 4.269, 4.197, 4.296, 5.266, 5.945, 6.369, 7.182, 6.551, 7.59, 5.692, 5.85, 5.077, 6.071, 5.731, 4.673, 5.73, 5.148, 4.042, 4.715, 4.621, 4.318, 3.589, 2.978, 2.624, 3.415, 4.366, 4.596];
    const g = [0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 3, 3, 3, 3, 3, 3, 3, 3, 3];
    const s = [1, 1, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 5, 5, 6, 6, 6, 6, 6, 7, 7, 7, 8, 8, 9, 9, 9, 9, 10, 10, 10, 11, 11, 12, 12, 12, 13, 13, 13, 13, 14, 14];
    const r = mixedOneFactor(y, g, s, 4);
    close(r.test.f, 2.65310689399698, 1e-7);
    close(r.test.dfd, 9.93690961505642, 1e-6);
    close(r.test.p, 0.106176003056973, 1e-7);
    const c = r.fit.contrast([0, 1, -1, 0]);
    close(c.se, 0.744326485919136, 1e-7);
    close(c.df, 9.88756500971223, 1e-6);
  });
  it("complete balanced repeated measures: Satterthwaite df are the exact classical df", () => {
    // 3 subjects × 2 groups, 4 times, no missing values: df = 4 (between) and 12 (within)
    const y: number[] = [], a: number[] = [], b: number[] = [], s: number[] = [];
    const base = [3.1, 4.7, 2.2, 5.0, 3.9, 4.4];
    for (let subj = 0; subj < 6; subj++)
      for (let t = 0; t < 4; t++) {
        y.push(base[subj] + t * 0.8 + ((subj * 7 + t * 3) % 5) * 0.37);
        a.push(subj < 3 ? 0 : 1);
        b.push(t);
        s.push(subj);
      }
    const r = mixedTwoFactor(y, a, b, s, 2, 4);
    const get = (n: string) => r.rows.find((x) => x.source === n)!;
    close(get("Row factor").dfd, 4, 1e-7);
    close(get("Column factor").dfd, 12, 1e-7);
    close(get("Interaction").dfd, 12, 1e-7);
  });
});

describe("two-way repeated measures on an XY table (glucose tolerance curve)", () => {
  // Each subcolumn is one mouse followed over time; X values are the levels of the repeated factor.
  // R: aov(value ~ time * diet + Error(mouse / time)) gives F = 13.125 on (5, 50) for the interaction
  // (also checked against R on every run by rcode.test.ts).
  it("uses X values as row levels and the typed factor names", async () => {
    const { buildSample } = await import("../../lib/samples");
    const { runAnalysis } = await import("../../lib/analyses");
    const p = buildSample("gtt");
    const spec = p.analyses.find((a) => a.type === "twoway")!;
    const r = runAnalysis(spec, p.tables[0]);
    expect(r.error).toBeUndefined();
    const src = r.sections.find((s) => s.title === "Source of Variation")!.table!.rows;
    expect(src.map((row) => row[0])).toEqual(["Time × Diet", "Time (repeated)", "Diet (between subjects)"]);
    expect(src[0][1]).toBe("13.125 (5, 50)");
    const sidak = r.sections.find((s) => s.title.startsWith("Šídák"))!.table!.rows;
    expect(sidak.map((row) => row[0])).toEqual(["0", "15", "30", "60", "90", "120"]);
  });
});

describe("two-way ANOVA on large tables (closed-form type III sums of squares)", () => {
  // Unequal cell sizes, every cell filled. R:
  // options(contrasts = c("contr.sum", "contr.poly")); car::Anova(lm(y ~ r * cc), type = 3)
  // r 18.581730989 (3), cc 13.387360427 (2), r:cc 75.221461499 (6), Residuals 12.3575 (17)
  const cells = [
    [[3.1, 4.2, 5.0], [6.3, 7.1], [2.2]],
    [[8.4, 9.0, 7.7, 8.8], [5.5, 6.1], [4.0, 4.9]],
    [[7.7, 6.6, 8.1], [3.3], [9.9, 10.2]],
    [[6.4, 5.8, 6.9], [2.9, 3.8, 4.4], [5.0, 7.2, 8.3]],
  ];
  it("matches R with unequal cell sizes", () => {
    const r = S.twoWayAnova(cells, { postHoc: "none" });
    close(r.rowFactor.ss, 18.581730989, 1e-9);
    close(r.columnFactor.ss, 13.387360427, 1e-9);
    close(r.interaction.ss, 75.221461499, 1e-9);
    close(r.residual.ss, 12.3575, 1e-9);
    expect([r.rowFactor.df, r.columnFactor.df, r.interaction.df, r.residual.df]).toEqual([3, 2, 6, 17]);
  });
  it("runs a 2000-row table in well under a second (took minutes before)", () => {
    const big = Array.from({ length: 2000 }, (_, i) => [0, 1, 2].map((c) => [1, 2, 3].map((k) => ((i * 7 + c * 13 + k * 31) % 17) + c)));
    const t0 = performance.now();
    const r = S.twoWayAnova(big, { postHoc: "none" });
    expect(performance.now() - t0).toBeLessThan(1000);
    expect(r.interaction.df).toBe(1999 * 2);
  });
});

describe("large-sample shortcuts give the same numbers as the pairwise definitions", () => {
  // deterministic data with many ties
  const gen = (n: number, seed: number, shift: number) => Array.from({ length: n }, (_, i) => Math.round(((Math.sin((i + 1) * seed) * 1e4) % 1) * 20) / 2 + shift);
  const bruteMedianDiff = (A: number[], B: number[]) => {
    const d: number[] = [];
    for (const x of A) for (const y of B) d.push(y - x);
    d.sort((a, b) => a - b);
    const m = d.length;
    return m % 2 ? d[(m - 1) / 2] : (d[m / 2 - 1] + d[m / 2]) / 2;
  };
  it("Hodges-Lehmann median of pairwise differences (odd and even counts)", async () => {
    const { pairDiffMedian } = await import("../nonparametric");
    for (const [nA, nB] of [[151, 149], [150, 160], [1, 7], [33, 1]]) {
      const A = gen(nA, 3.7, 0);
      const B = gen(nB, 5.3, 1.25);
      expect(pairDiffMedian(A, B)).toBe(bruteMedianDiff(A, B));
    }
  });
  it("ROC: AUC, DeLong SE and the cutoff table", async () => {
    const { rocCurve } = await import("../coxroc");
    for (const shift of [2, -2]) {
      const controls = gen(80, 2.3, 0);
      const patients = gen(70, 7.1, shift);
      const r = rocCurve(controls, patients);
      // pairwise definitions
      let wins = 0;
      for (const a of patients) for (const c of controls) wins += a > c ? 1 : a === c ? 0.5 : 0;
      let auc = wins / (80 * 70);
      const sgn = auc >= 0.5 ? 1 : -1;
      if (sgn < 0) auc = 1 - auc;
      const psi = (a: number, c: number) => (sgn * (a - c) > 0 ? 1 : a === c ? 0.5 : 0);
      const v10 = patients.map((a) => controls.reduce((s, c) => s + psi(a, c), 0) / 80);
      const v01 = controls.map((c) => patients.reduce((s, a) => s + psi(a, c), 0) / 70);
      const sv = (v: number[]) => {
        const m = v.reduce((s, x) => s + x, 0) / v.length;
        return v.reduce((s, x) => s + (x - m) ** 2, 0) / (v.length - 1);
      };
      close(r.auc, auc, 1e-12);
      close(r.se, Math.sqrt(sv(v10) / 70 + sv(v01) / 80), 1e-12);
      for (const pt of r.points) {
        const tp = sgn > 0 ? patients.filter((v) => v > pt.cutoff).length : patients.filter((v) => v < pt.cutoff).length;
        const tn = sgn > 0 ? controls.filter((v) => v < pt.cutoff).length : controls.filter((v) => v > pt.cutoff).length;
        expect([pt.sensitivity, pt.specificity]).toEqual([tp / 70, tn / 80]);
      }
    }
  });
});
