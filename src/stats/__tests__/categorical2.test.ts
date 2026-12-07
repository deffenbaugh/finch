/**
 * Categorical, survival and diagnostic extras. Expected values come from R
 * (snippets in the comments); "by hand" means base R arithmetic on the formula
 * stated in the source.
 */
import { describe, expect, it } from "vitest";
import {
  binomialTest,
  classificationTable,
  diagnosticTest,
  epi2x2,
  expectedCountCheck,
  fisherExactRxC,
  fisherMonteCarlo,
  fisherRxC,
  hosmerLemeshowTest,
  mantelHaenszel,
  mcnemar,
  orient2x2,
  proportionCI,
  pseudoR2,
  tjurR2,
  trendTest,
  type Table2x2,
} from "../categorical2";
import {
  coxZph,
  holmAdjust,
  logRankTrend,
  medianRatio,
  medianSurvival,
  numberAtRisk,
  pairwiseLogRank,
  restrictedMeanSurvival,
  weightedLogRank,
} from "../survival2";
import { partialAuc, rocComparePaired, rocCompareUnpaired, youdenCutoff } from "../roc2";
import { logisticRegression } from "../multivar";
import { betaInv, binomCdf } from "../distributions";
import type { SurvivalSubject } from "../survival";

const close = (a: number, b: number, tol = 1e-6) => expect(Math.abs(a - b)).toBeLessThanOrEqual(tol * Math.max(1, Math.abs(b)));
const closeV = (a: number[], b: number[], tol = 1e-6) => b.forEach((v, i) => close(a[i], v, tol));

describe("distributions helpers", () => {
  it("qbeta and pbinom", () => {
    close(betaInv(0.025, 7, 14), 0.153909204785, 1e-9); // qbeta(0.025, 7, 14)
    close(binomCdf(7, 20, 0.3), 0.772271797418, 1e-9); // pbinom(7, 20, 0.3)
  });
});

describe("Fisher's exact test, r×c", () => {
  it("matches R fisher.test", () => {
    // fisher.test(matrix(c(3,1,4, 2,5,1, 0,3,6), 3, byrow=TRUE))$p.value
    close(fisherExactRxC([[3, 1, 4], [2, 5, 1], [0, 3, 6]])!.p, 0.0509255450432, 1e-8);
    // fisher.test(matrix(c(8,2,5,3, 1,7,4,6, 3,3,9,2), 3, byrow=TRUE))$p.value
    close(fisherExactRxC([[8, 2, 5, 3], [1, 7, 4, 6], [3, 3, 9, 2]])!.p, 0.0360139347741, 1e-8);
    // 2×2: fisher.test(matrix(c(10,2,3,15),2,byrow=TRUE))$p.value
    close(fisherExactRxC([[10, 2], [3, 15]])!.p, 0.000536724119143, 1e-8);
    // fisher.test(matrix(c(20,15,10,12,18,25,30,10,5,8,9,14),3,byrow=TRUE), workspace=2e8)$p.value
    close(fisherExactRxC([[20, 15, 10, 12], [18, 25, 30, 10], [5, 8, 9, 14]])!.p, 0.0076327213703, 1e-7);
  });
  it("stops at the time limit on a large table", () => {
    // R: fisher.test(matrix(c(12,8,5,9,10, 7,14,9,3,6, 9,4,12,8,5, 3,6,7,11,9), 4, byrow=TRUE))$p.value = 0.039254480604
    const t = [[12, 8, 5, 9, 10], [7, 14, 9, 3, 6], [9, 4, 12, 8, 5], [3, 6, 7, 11, 9]];
    const t0 = Date.now();
    expect(fisherExactRxC(t, { maxMillis: 200 })).toBeNull();
    expect(Date.now() - t0).toBeLessThan(2000);
    const mc = fisherRxC(t, { maxMillis: 200, replicates: 20000, seed: 3 });
    expect(mc.method).toBe("monte-carlo");
    expect(Math.abs(mc.p - 0.039254480604)).toBeLessThan(0.006);
  });
  it("ignores empty rows and columns", () => {
    close(fisherExactRxC([[3, 1, 0, 4], [0, 0, 0, 0], [2, 5, 0, 1], [0, 3, 0, 6]])!.p, 0.0509255450432, 1e-8);
  });
  it("gives up past the work limit and falls back to a reproducible Monte Carlo P", () => {
    const t = [[20, 15, 10, 12], [18, 25, 30, 10], [5, 8, 9, 14]];
    expect(fisherExactRxC(t, { maxWork: 100 })).toBeNull();
    const a = fisherRxC(t, { maxWork: 100, replicates: 20000, seed: 1 });
    const b = fisherMonteCarlo(t, { replicates: 20000, seed: 1 });
    expect(a.method).toBe("monte-carlo");
    expect(a.p).toBe(b.p);
    // R: fisher.test(..., simulate.p.value = TRUE, B = 20000) ≈ the exact 0.00763 (MC SE ≈ 0.0006)
    expect(Math.abs(a.p - 0.0076327)).toBeLessThan(0.0025);
  });
});

describe("McNemar", () => {
  // m <- matrix(c(794,86,150,570),2,byrow=TRUE)
  // mcnemar.test(m); mcnemar.test(m, correct=FALSE); binom.test(86, 236)
  it("matches R mcnemar.test and binom.test", () => {
    const r = mcnemar([
      [794, 86],
      [150, 570],
    ]);
    close(r.chi2Corrected, 16.8177966102);
    close(r.pCorrected, 4.11456228135e-5, 1e-5);
    close(r.chi2, 17.3559322034);
    close(r.p, 3.09929344105e-5, 1e-5);
    close(r.pExact, 3.71593613957e-5, 1e-6);
    // OR = 86/150; CI = binom.test(86,236)$conf.int transformed q/(1-q)
    close(r.oddsRatio, 0.573333333333);
    closeV(r.oddsRatioCI, [0.434597606084, 0.752316239171], 1e-7);
  });
});

describe("binomial test and proportion CIs", () => {
  it("matches R binom.test", () => {
    // binom.test(7, 20, 0.3)
    let r = binomialTest(7, 20, 0.3);
    close(r.p, 0.629497966677, 1e-8);
    closeV(r.ci, [0.153909204785, 0.592188534533], 1e-8);
    // binom.test(7, 20, 0.6, alternative = "less")
    r = binomialTest(7, 20, 0.6, "less");
    close(r.p, 0.0210289274778, 1e-8);
    closeV(r.ci, [0, 0.558034511315], 1e-8);
    // binom.test(17, 20, 0.6, alternative = "greater")
    r = binomialTest(17, 20, 0.6, "greater");
    close(r.p, 0.01596116279, 1e-8);
    closeV(r.ci, [0.656336195686, 1], 1e-8);
    // binom.test(15, 20, 0.3)$p.value
    close(binomialTest(15, 20, 0.3).p, 4.29400219536e-5, 1e-6);
  });
  it("Wilson, Wald and Clopper-Pearson intervals", () => {
    // prop.test(7, 20, correct = FALSE)$conf.int
    closeV(proportionCI(7, 20, "wilson"), [0.181191824101, 0.567145723315], 1e-9);
    // 0.35 ± qnorm(.975)*sqrt(.35*.65/20)
    closeV(proportionCI(7, 20, "wald"), [0.35 - 1.959963984540054 * Math.sqrt((0.35 * 0.65) / 20), 0.35 + 1.959963984540054 * Math.sqrt((0.35 * 0.65) / 20)], 1e-9);
    // binom.test(0, 15)$conf.int
    closeV(proportionCI(0, 15), [0, 0.218019360911], 1e-9);
  });
});

describe("chi-square test for trend", () => {
  // x <- c(15,10,8,4); n <- rep(30,4); prop.trend.test(x, n); prop.test(x, n)$statistic = 9.80788016933
  it("matches R prop.trend.test", () => {
    const r = trendTest([15, 10, 8, 4], [30, 30, 30, 30]);
    close(r.chi2, 9.57342885054);
    close(r.p, 0.00197413726357, 1e-6);
    expect(r.z).toBeLessThan(0);
    close(r.departure.chi2, 9.80788016933 - 9.57342885054, 1e-6);
    expect(r.departure.df).toBe(2);
    // prop.trend.test(x, n, score = c(0,1,2,5))$statistic
    close(trendTest([15, 10, 8, 4], [30, 30, 30, 30], [0, 1, 2, 5]).chi2, 8.75284923478);
  });
});

describe("expected-count check", () => {
  it("counts cells with expected < 5", () => {
    const r = expectedCountCheck([
      [3, 1, 4],
      [2, 5, 1],
      [0, 3, 6],
    ]);
    // rows 8, 8, 9; cols 5, 9, 11; n = 25 → min expected 8·5/25 = 1.6; all 9 cells < 5 except 9·11/25 = 3.96 … all < 5
    close(r.minExpected, 1.6);
    expect(r.cellsBelow5).toBe(9);
    expect(r.warn).toBe(true);
    expect(expectedCountCheck([[20, 30], [25, 25]]).warn).toBe(false);
  });
});

describe("diagnostic test summary", () => {
  const t: Table2x2 = [
    [45, 10],
    [5, 90],
  ];
  it("sensitivity, specificity, predictive values and likelihood ratios", () => {
    const r = diagnosticTest(t);
    // binom.test(45, 50)$conf.int; binom.test(90, 100)$conf.int; binom.test(45, 55)$conf.int
    close(r.sensitivity.estimate, 0.9);
    closeV(r.sensitivity.ci, [0.781864633566, 0.966724906411], 1e-8);
    closeV(r.specificity.ci, [0.82377740226, 0.950995310779], 1e-8);
    closeV(r.ppv.ci, [0.690951494781, 0.909209493336], 1e-8);
    // LR+ = se/(1-sp), log CI with var 1/tp - 1/nD + 1/fp - 1/nN (by hand)
    close(r.lrPositive.estimate, 9);
    closeV(r.lrPositive.ci, [4.96305024621, 16.3206084931], 1e-8);
    close(r.lrNegative.estimate, 0.111111111111);
    closeV(r.lrNegative.ci, [0.0482514494103, 0.255861309105], 1e-8);
    // Youden J ± z sqrt(se(1-se)/nD + sp(1-sp)/nN) (by hand)
    close(r.youden.estimate, 0.8);
    closeV(r.youden.ci, [0.698157283933, 0.901842716067], 1e-8);
    close(r.accuracy.estimate, 135 / 150);
  });
  it("Wilson CIs and predictive values at a given prevalence", () => {
    // prop.test(90, 95, correct = FALSE)$conf.int
    closeV(diagnosticTest(t, { ciMethod: "wilson" }).npv.ci, [0.88265113883, 0.977311886951], 1e-8);
    // prevalence 5%: logit CI (Mercaldo 2007), by hand in R
    const r = diagnosticTest(t, { prevalence: 0.05 });
    close(r.ppv.estimate, 0.321428571429);
    closeV(r.ppv.ci, [0.20711262528, 0.462070422606], 1e-8);
    close(r.npv.estimate, 0.994186046512);
    closeV(r.npv.ci, [0.986712549234, 0.997466883008], 1e-8);
  });
});

describe("2×2 epidemiology", () => {
  // treated 12/100 events, control 25/100. Wilson limits from prop.test(correct = FALSE),
  // Newcombe: L = rd - sqrt((p1-l1)^2 + (u2-p2)^2), U = rd + sqrt((u1-p1)^2 + (p2-l2)^2)
  it("risk difference (Newcombe), NNT, RR and OR", () => {
    const r = epi2x2([
      [12, 88],
      [25, 75],
    ]);
    close(r.riskDifference, -0.13);
    closeV(r.riskDifferenceCI, [-0.235630950909, -0.022017236984], 1e-8);
    expect(r.nnt.type).toBe("benefit");
    close(r.nnt.value, 7.69230769231);
    closeV(r.nnt.ci!, [4.24392464633, 45.4189597327], 1e-8);
    close(r.relativeRisk, 0.48);
    closeV(r.relativeRiskCI, [0.255633769299, 0.901289374373], 1e-8);
    close(r.oddsRatio, 0.409090909091);
    closeV(r.oddsRatioCI, [0.192452046757, 0.869595178233], 1e-8);
  });
  it("NNT CI crossing zero runs through infinity", () => {
    // 18/100 vs 22/100: rd CI (-0.1504, 0.0714) → NNTH 14.005 … ∞ … NNTB 6.647
    const r = epi2x2([
      [18, 82],
      [22, 78],
    ]);
    expect(r.nnt.ci).toBeNull();
    close(r.nnt.crossing!.nnth, 14.0051136622, 1e-8);
    close(r.nnt.crossing!.nntb, 6.6473976525, 1e-8);
  });
  it("orientation: reference row and event column", () => {
    const t: Table2x2 = [
      [12, 88],
      [25, 75],
    ];
    expect(orient2x2(t, { referenceRow: 0 })).toEqual([
      [25, 75],
      [12, 88],
    ]);
    close(epi2x2(t, { referenceRow: 0 }).relativeRisk, 1 / 0.48);
    close(epi2x2(t, { eventColumn: 1 }).relativeRisk, 0.88 / 0.75);
  });
});

describe("Mantel-Haenszel and Breslow-Day", () => {
  // s <- array(c(10,5,20,30, 8,7,15,25, 12,3,18,22), dim = c(2,2,3)); mantelhaen.test(s)
  const strata: Table2x2[] = [
    [
      [10, 20],
      [5, 30],
    ],
    [
      [8, 15],
      [7, 25],
    ],
    [
      [12, 18],
      [3, 22],
    ],
  ];
  it("matches R mantelhaen.test", () => {
    const r = mantelHaenszel(strata);
    close(r.chi2Corrected, 7.88154371242);
    close(r.pCorrected, 0.00499418316618, 1e-6);
    close(r.chi2, 8.88175958806); // correct = FALSE
    close(r.oddsRatio, 2.94663719608);
    closeV(r.oddsRatioCI, [1.43533539698, 6.0492277858], 1e-8);
  });
  it("MH relative risk and Breslow-Day (by hand in R)", () => {
    const r = mantelHaenszel(strata);
    close(r.relativeRisk, 2.25483411358);
    closeV(r.relativeRiskCI, [1.2895060373, 3.94280967492], 1e-8);
    // uniroot for the expected a under OR_MH, Σ (a - x)^2 / v
    close(r.breslowDay.chi2, 1.01360591955, 1e-6);
    close(r.breslowDay.p, 0.602418459459, 1e-6);
    close(r.breslowDayTarone.chi2, 1.01350964205, 1e-6);
  });
});

describe("logistic regression extras", () => {
  // set.seed(1); n<-80; x<-round(rnorm(n),4); y<-rbinom(n,1,plogis(-0.3+1.1*x)) (x rounded after drawing y)
  // fit <- glm(y ~ x, family = binomial)
  const x = [-0.6265, 0.1836, -0.8356, 1.5953, 0.3295, -0.8205, 0.4874, 0.7383, 0.5758, -0.3054, 1.5118, 0.3898, -0.6212, -2.2147, 1.1249, -0.0449, -0.0162, 0.9438, 0.8212, 0.5939, 0.919, 0.7821, 0.0746, -1.9894, 0.6198, -0.0561, -0.1558, -1.4708, -0.4782, 0.4179, 1.3587, -0.1028, 0.3877, -0.0538, -1.3771, -0.415, -0.3943, -0.0593, 1.1, 0.7632, -0.1645, -0.2534, 0.697, 0.5567, -0.6888, -0.7075, 0.3646, 0.7685, -0.1123, 0.8811, 0.3981, -0.612, 0.3411, -1.1294, 1.433, 1.9804, -0.3672, -1.0441, 0.5697, -0.1351, 2.4016, -0.0392, 0.6897, 0.028, -0.7433, 0.1888, -1.805, 1.4656, 0.1533, 2.1726, 0.4755, -0.7099, 0.6107, -0.9341, -1.2536, 0.2914, -0.4433, 0.0011, 0.0743, -0.5895];
  const y = [0, 1, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 1, 0, 1, 1, 1, 0, 1, 0, 1, 1, 1, 0, 0, 0, 1, 0, 1, 0, 1, 0, 1, 1, 0, 0, 0, 1, 1, 0, 0, 0, 1, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 0, 1, 0, 0, 0];
  const fit = logisticRegression(
    y,
    x.map((v) => [v]),
  );
  it("Cox-Snell, Nagelkerke and Tjur R²", () => {
    // cs <- 1-exp((fit$deviance-fit$null.deviance)/n); cs/(1-exp(-fit$null.deviance/n)); mean(pr[y==1])-mean(pr[y==0])
    const r = pseudoR2(fit.deviance, fit.nullDeviance, 80);
    close(r.coxSnell, 0.170009319785, 1e-6);
    close(r.nagelkerke, 0.228418278881, 1e-6);
    close(tjurR2(y, fit.probabilities), 0.171605197627, 1e-6);
  });
  it("Hosmer-Lemeshow with quantile groups", () => {
    // cut(pr, quantile(pr, 0:10/10), include.lowest=TRUE); sum((obs-ex)^2/ex) over both columns
    const r = hosmerLemeshowTest(y, fit.probabilities, 10);
    close(r.chi2, 5.12454125781, 1e-5);
    close(r.p, 0.744185856731, 1e-5);
    expect(r.df).toBe(8);
  });
  it("classification table at a cutoff", () => {
    // table(pr >= 0.4, y): FALSE 28 11 / TRUE 18 23
    const c = classificationTable(y, fit.probabilities, 0.4);
    expect([c.tn, c.fn, c.fp, c.tp]).toEqual([28, 11, 18, 23]);
    close(c.accuracy, 51 / 80);
  });
});

// ------------------------------------------------------------------ survival

// set.seed(7); n <- 18; g <- rep(1:3, each=n)
// time <- round(rexp(3*n, rate=c(0.08,0.12,0.2)[g]) * 2) / 2 + 0.5; status <- rbinom(3*n, 1, 0.75)
const TIME = [1, 21, 22, 10.5, 7.5, 33.5, 10, 54, 3, 1, 12.5, 10, 24, 24, 15.5, 5, 9, 12.5, 5, 8, 20.5, 6, 4, 4, 5, 2.5, 4, 11, 14.5, 16, 11, 7, 16.5, 0.5, 5, 3.5, 1, 2, 5, 5, 4, 1.5, 8, 1, 5.5, 3.5, 7.5, 13.5, 3, 6, 7.5, 6, 21.5, 1];
const STATUS = [1, 1, 1, 0, 1, 1, 1, 1, 1, 1, 1, 0, 1, 0, 1, 1, 1, 1, 1, 1, 1, 1, 0, 1, 0, 1, 1, 1, 1, 1, 1, 0, 1, 1, 1, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 0, 1];
const G = TIME.map((_, i) => Math.floor(i / 18));
const groups: SurvivalSubject[][] = [0, 1, 2].map((k) => TIME.map((t, i) => ({ time: t, event: STATUS[i] as 0 | 1 })).filter((_, i) => G[i] === k));

describe("survival extras", () => {
  it("median survival with Brookmeyer-Crowley CI (log and log-log)", () => {
    // print(survfit(Surv(time,status)~1, data=d[d$g==1,], conf.type="log")): 12.5 (9, NA)
    const a = medianSurvival(groups[0], { confType: "log" });
    expect([a.median, a.lower]).toEqual([12.5, 9]);
    expect(a.upper).toBeNaN();
    // conf.type = "log-log": 12.5 (7.5, 22)
    const b = medianSurvival(groups[0]);
    expect([b.median, b.lower, b.upper]).toEqual([12.5, 7.5, 22]);
    // survfit(Surv(time,status)~g, data=d): medians 8 (5, NA) and 6 (5, NA)
    const c = medianSurvival(groups[1], { confType: "log" });
    expect([c.median, c.lower]).toEqual([8, 5]);
    expect(medianSurvival(groups[2], { confType: "log" }).median).toBe(6);
  });
  it("number at risk", () => {
    // summary(f, times=c(0,5,10,20), extend=TRUE)$n.risk
    expect(numberAtRisk(groups, [0, 5, 10, 20])).toEqual([
      [18, 15, 12, 6],
      [18, 12, 6, 1],
      [18, 10, 2, 1],
    ]);
  });
  it("restricted mean survival time", () => {
    // print(f, rmean = 15): 10.8549383 (1.1939931), 9.0067999 (1.2424537), 7.6967338 (1.2582070)
    const exp = [
      [10.8549383, 1.1939931],
      [9.0067999, 1.2424537],
      [7.6967338, 1.258207],
    ];
    groups.forEach((g, k) => {
      const r = restrictedMeanSurvival(g, 15);
      close(r.rmst, exp[k][0], 1e-7);
      close(r.se, exp[k][1], 1e-6);
    });
  });
  it("log-rank, Peto-Peto, Gehan-Breslow and Tarone-Ware", () => {
    // survdiff(Surv(time,status)~g)$chisq; survdiff(..., rho = 1)$chisq
    close(weightedLogRank(groups).chi2, 4.87993985647, 1e-8);
    close(weightedLogRank(groups, "peto-peto").chi2, 3.17266089817, 1e-8);
    close(weightedLogRank(groups, { rho: 1 }).chi2, 3.17266089817, 1e-8);
    // by hand in R: weights N and sqrt(N) at each event time
    close(weightedLogRank(groups, "gehan-breslow").chi2, 2.46112279109, 1e-8);
    close(weightedLogRank(groups, "tarone-ware").chi2, 3.61413870091, 1e-8);
  });
  it("log-rank test for trend", () => {
    // sd <- survdiff(...); s <- 1:3; U <- sum(s*(sd$obs-sd$exp)); V <- t(s) %*% sd$var %*% s
    const r = logRankTrend(groups);
    close(r.statistic, 8.88036924984, 1e-8);
    close(r.variance, 19.339602305, 1e-8);
    close(r.chi2, 4.07769284859, 1e-8);
    close(r.p, 0.0434529523555, 1e-7);
  });
  it("pairwise log-rank with Holm and Bonferroni", () => {
    // survdiff on each pair; p.adjust(pv, "holm"), p.adjust(pv, "bonferroni")
    const holm = pairwiseLogRank(groups, ["A", "B", "C"]);
    closeV(
      holm.map((r) => r.chi2),
      [4.05321882793, 2.81608101201, 0.0440055055626],
      1e-8,
    );
    closeV(
      holm.map((r) => r.pAdjusted),
      [0.132261617162, 0.186648015754, 0.83384336986],
      1e-7,
    );
    const bonf = pairwiseLogRank(groups, [], { adjust: "bonferroni" });
    closeV(
      bonf.map((r) => r.pAdjusted),
      [0.132261617162, 0.279972023631, 1],
      1e-7,
    );
    closeV(holmAdjust([0.01, 0.04, 0.03]), [0.03, 0.06, 0.06]);
  });
  it("ratio of medians", () => {
    // m1/m2 * exp(±qnorm(.975) * sqrt(1/d1 + 1/d2)), d = events
    const r = medianRatio(groups[0], groups[1]);
    close(r.ratio, 1.5625);
    closeV(r.ci, [0.75422963661, 3.23695348405], 1e-8);
  });
  it("cox.zph: proportional-hazards test", () => {
    // set.seed(11); x1 <- round(rnorm(54),3); x2 <- rbinom(54,1,0.5)
    // fit <- coxph(Surv(time,status) ~ x1 + x2 + g, data = d); cox.zph(fit)$table
    const x1 = [-0.591, 0.027, -1.517, -1.363, 1.178, -0.934, 1.324, 0.625, -0.046, -1.004, -0.828, -0.348, -1.538, -0.256, -1.15, 0.012, -0.223, 0.888, -0.592, -0.656, -0.683, -0.016, -0.443, 0.353, 0.073, 0.007, -0.188, -0.766, -0.221, -0.984, -1.104, -0.938, 0.679, -1.577, -0.87, 0.485, -0.186, 1.546, -0.611, -0.348, -1.637, 0.02, 0.892, -0.873, 0.89, -0.344, -2.187, 0.88, 0.724, 0.22, 0.79, -0.23, -0.819, 0.5];
    const x2 = [1, 0, 1, 0, 0, 1, 1, 0, 1, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 1, 1, 1, 1, 1, 0, 1, 0, 0, 0, 1, 1, 1, 1, 1, 0, 1, 0, 1, 1, 0, 1, 0, 1, 1, 0, 1, 1, 1, 0, 0, 1, 1, 0, 0];
    const Z = TIME.map((_, i) => [x1[i], x2[i], G[i] + 1]);
    const km = coxZph(TIME, STATUS, Z);
    closeV(
      km.rows.map((r) => r.chi2),
      [0.0804971267681, 1.4662150248004, 0.2606043644225, 2.0381566383103],
      1e-5,
    );
    close(km.rows[3].p, 0.564525040519, 1e-5);
    // cox.zph(fit, transform = "identity")$table
    closeV(
      coxZph(TIME, STATUS, Z, { transform: "identity" }).rows.map((r) => r.chi2),
      [0.0591292624287, 1.6708407953103, 0.1503015383637, 1.9812522240339],
      1e-5,
    );
    // cox.zph(fit, transform = "rank")$table
    closeV(
      coxZph(TIME, STATUS, Z, { transform: "rank" }).rows.map((r) => r.chi2),
      [0.207187119585, 1.065971160771, 0.445509195445, 1.839919534924],
      1e-5,
    );
  });
});

// ------------------------------------------------------------------ ROC

describe("ROC extras", () => {
  // set.seed(3); n <- 40; st <- rbinom(n,1,0.45); m1 <- round(rnorm(n, 1.2*st, 1),2); m2 <- round(rnorm(n, 0.6*st + 0.5*m1, 1),2)
  const st = [0, 1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 0, 1, 1, 1, 0, 1, 1, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 1, 0, 1, 0];
  const m1 = [-0.58, 0.26, -0.2, -1.67, 0.72, 0.46, 1.16, 1.01, 1.13, 0.06, 0.9, 0.85, 0.73, 1.94, 0.85, 1.91, 1.3, 1.24, 0.22, 0.79, 0.79, -0.31, 1.7, -0.79, 0.35, -1.07, 1.04, 2.33, 0.74, 0.3, 0.73, -0.81, 0.27, -1.74, -1.41, -0.45, 0.16, 1.36, 2.12, -0.79];
  const m2 = [0.28, 1.65, 0.16, -0.48, 2.13, 0.35, 0.16, 1.46, -0.12, 0.82, 0.42, 0.89, 1.39, 1.84, 1.26, 2.3, 1.87, 1.6, -0.28, 0.24, 2.13, -0.51, 1.54, 0.83, 0.97, 0.06, 1.34, 0.88, 1.41, -0.14, -0.49, -1.39, -0.52, 0.18, -1.1, -0.3, 0.22, 1.22, 2.59, -0.6];
  const ctl1 = m1.filter((_, i) => !st[i]);
  const pat1 = m1.filter((_, i) => st[i]);
  it("paired DeLong test (pROC roc.test)", () => {
    // roc.test(roc(st, m1, direction="<"), roc(st, m2, direction="<"), method = "delong")
    const r = rocComparePaired(m1, m2, st);
    close(r.auc1, 0.661125319693, 1e-9);
    close(r.auc2, 0.694373401535, 1e-9);
    close(r.z, -0.440313737609, 1e-7);
    close(r.p, 0.659709892344, 1e-7);
    closeV(r.ci, [-0.181244924543, 0.11474876086], 1e-7);
  });
  it("unpaired DeLong test", () => {
    // set.seed(5); s3 <- rbinom(30,1,0.5); m3 <- round(rnorm(30, 0.8*s3, 1),2); roc.test(r1, roc(s3, m3, direction="<"), method="delong")
    const s3 = [0, 1, 1, 0, 0, 1, 1, 1, 1, 0, 0, 0, 0, 1, 0, 0, 0, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 1, 0, 1];
    const m3 = [-0.14, 0.2, -1.38, 0.24, -0.26, 1.7, 1.74, 2.27, 1.51, 0.82, -0.29, 1.42, 1.5, 0.14, -0.85, 0.32, 1.11, 3.02, 2.02, 2.28, 1.75, -0.21, -2, -1.76, -0.14, 1.55, -0.8, 0.73, 1.9, 0.34];
    const r = rocCompareUnpaired({ controls: ctl1, patients: pat1 }, { controls: m3.filter((_, i) => !s3[i]), patients: m3.filter((_, i) => s3[i]) });
    close(r.auc2, 0.745535714286, 1e-9);
    close(r.z, -0.658090362383, 1e-7);
    close(r.p, 0.5127925835, 1e-7);
  });
  it("Youden cutoff (pROC coords best/youden)", () => {
    const r = youdenCutoff(ctl1, pat1);
    close(r.cutoff, -0.07, 1e-12);
    close(r.sensitivity, 0.941176470588);
    close(r.specificity, 0.434782608696);
  });
  it("partial AUC over a specificity range", () => {
    // auc(r1, partial.auc = c(1, 0.8), partial.auc.focus = "specificity"[, partial.auc.correct = TRUE])
    const r = partialAuc(ctl1, pat1, [0.8, 1]);
    close(r.pauc, 0.0542199488491, 1e-9);
    close(r.corrected, 0.59505541347, 1e-9);
    // auc(r1, partial.auc = c(0.9, 0.55), partial.auc.focus = "specificity")
    close(partialAuc(ctl1, pat1, [0.55, 0.9]).pauc, 0.146930946292, 1e-9);
  });
});
