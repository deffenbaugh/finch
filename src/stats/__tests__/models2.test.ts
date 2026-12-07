// Reference values: src/stats/__tests__/reference_models2.json, written by the R
// script quoted in each test (set.seed(42); R 4.6.0, base R + jsonlite only).
import { describe, expect, it } from "vitest";
import ref from "./reference_models2.json";
import {
  blandAltman,
  compareLinearRegressions,
  demingRegression,
  fitDiagnostics,
  kendallTau,
  linearModel,
  linearRegressionFixedPoint,
  partialCorrelation,
  pca,
  poissonRegression,
  replicatesTest,
  runsTest,
} from "..";

const close = (a: number, b: number, rel = 1e-6) => expect(Math.abs(a - b)).toBeLessThanOrEqual(rel * Math.max(1, Math.abs(b)));

describe("linear regression extras match R", () => {
  it("compares slopes and elevations of three regressions", () => {
    // m1 <- lm(y~x); m2 <- lm(y~x+g); m3 <- lm(y~x*g)
    // anova(m1,m2,m3)$F[3] (slopes), anova(m1,m2)$F[2] (elevations), coef(m2)["x"]
    const c = ref.cmp;
    const r = compareLinearRegressions([
      { x: c.x1, y: c.y1 },
      { x: c.x2, y: c.y2 },
      { x: c.x3, y: c.y3 },
    ]);
    close(r.slopes.f, c.slopesF);
    close(r.slopes.p, c.slopesP);
    expect(r.slopesDiffer).toBe(false);
    close(r.intercepts.f, c.intF);
    close(r.intercepts.p, c.intP);
    close(r.interceptsVsSeparate.f, c.intF3); // anova(m1,m2,m3)$F[2]
    close(r.interceptsVsSeparate.p, c.intP3);
    close(r.pooledSlope, c.pooled);
    close(r.pooledSlopeSE, c.pooledSE);
  });

  it("fits a line through the origin = lm(y ~ 0 + x)", () => {
    // so <- summary(lm(yo ~ 0 + xo)); confint(); predict(..., interval = "prediction"/"confidence") at x = 3.5
    const o = ref.origin;
    const r = linearRegressionFixedPoint(o.x, o.y);
    close(r.slope, o.slope);
    close(r.seSlope, o.se);
    close(r.t, o.t);
    close(r.p, o.p, 1e-5);
    close(r.r2, o.r2);
    close(r.syx, o.sigma);
    close(r.slopeCI[0], o.ci[0]);
    close(r.slopeCI[1], o.ci[1]);
    const pb = r.predictionBand(3.5);
    const cb = r.confidenceBand(3.5);
    close(pb[0], o.pred[1]);
    close(pb[1], o.pred[2]);
    close(cb[0], o.conf[1]);
    close(cb[1], o.conf[2]);
  });

  it("fits a line through a fixed point = lm(I(y-3) ~ 0 + I(x-1))", () => {
    const r = linearRegressionFixedPoint(ref.origin.x, ref.origin.y, { x0: 1, y0: 3 });
    close(r.slope, ref.fixed.slope);
    close(r.seSlope, ref.fixed.se);
    close(r.predict(1), 3);
  });

  it("Deming regression matches the closed form computed by hand in R", () => {
    // dem <- function(x,y,l){ d <- Syy - l*Sxx; b <- (d + sqrt(d^2 + 4*l*Sxy^2))/(2*Sxy); c(b, mean(y) - b*mean(x)) }
    // jackknife: sqrt((n-1)/n * sum((b_i - mean(b_i))^2)) over leave-one-out fits
    const d = ref.deming;
    const r = demingRegression(d.x, d.y);
    close(r.slope, d.b);
    close(r.intercept, d.a);
    close(r.seSlope, d.seb);
    close(r.seIntercept, d.sea);
    // lambda = 1 is orthogonal regression: slope = direction of the first PC of cov(cbind(x, y))
    close(r.slope, d.pcSlope, 1e-9);
    const r2 = demingRegression(d.x, d.y, { lambda: 2 });
    close(r2.slope, d.b2);
    close(r2.intercept, d.a2);
    const ra = demingRegression(d.x, d.y, { se: "analytic" });
    expect(ra.seSlope).toBeGreaterThan(0);
    expect(ra.slopeCI[0]).toBeLessThan(ra.slope);
  });

  it("Bland-Altman bias and limits of agreement", () => {
    // d <- a - b; bias <- mean(d); s <- sd(d); LoA = bias -/+ 1.959964*s
    // SE(LoA) = s*sqrt(1/n + 1.959964^2/(2(n-1))), CI = LoA -/+ qt(.975, n-1)*SE
    const b = ref.ba;
    const r = blandAltman(b.a, b.b);
    close(r.bias, b.bias);
    close(r.sd, b.sd);
    close(r.lower, b.lo, 1e-6);
    close(r.upper, b.hi, 1e-6);
    close(r.lowerCI[0], b.loCI[0], 1e-6);
    close(r.lowerCI[1], b.loCI[1], 1e-6);
    close(r.biasCI[0], b.biasCI[0]);
    close(r.biasCI[1], b.biasCI[1]);
    // mean(100*d/((a+b)/2))
    close(blandAltman(b.a, b.b, { mode: "percent" }).bias, b.pctBias);
    expect(blandAltman([2, 4, 6], [1, 2, 3], { mode: "ratio" }).bias).toBe(2);
  });

  it("Poisson regression with an offset = glm(family = poisson)", () => {
    // pm <- glm(cnt ~ age + trt, family = poisson, offset = log(expo)); confint.default(pm)
    const p = ref.pois;
    const r = poissonRegression(
      p.y,
      p.age.map((a, i) => [a, p.trt[i]]),
      ["age", "trt"],
      { offset: p.expo.map(Math.log) },
    );
    expect(r.converged).toBe(true);
    r.coefs.forEach((c, j) => {
      close(c.estimate, p.coef[j], 1e-7);
      close(c.se, p.se[j], 1e-6);
      close(c.stat, p.z[j], 1e-6);
      close(c.p, p.p[j], 1e-5);
      close(c.ci[0], p.lo[j], 1e-6);
    });
    close(r.deviance, p.dev, 1e-8);
    close(r.nullDeviance, p.nulldev, 1e-8);
    close(r.aic, p.aic, 1e-8);
  });

  it("linear model with a factor, interaction and dummy coding = lm()", () => {
    // lmm <- lm(yy ~ xx + grp + sex + xx:grp); anova(lmm)
    const l = ref.lm;
    const r = linearModel(
      l.y,
      [
        { name: "xx", values: l.x, type: "numeric" },
        { name: "grp", values: l.grp, type: "categorical" },
        { name: "sex", values: l.sex, type: "categorical" },
      ],
      [["xx", "grp"]],
    );
    expect(["(Intercept)", ...r.names]).toEqual(l.names);
    r.coefs.forEach((c, j) => {
      close(c.estimate, l.coef[j]);
      close(c.se, l.se[j]);
      close(c.p, l.p[j], 1e-5);
    });
    close(r.r2, l.r2);
    r.anova.forEach((a, j) => {
      expect(a.df).toBe(l.aDf[j]);
      close(a.ss, l.aSS[j]);
      if (j < 4) close(a.f, l.aF[j]);
    });
  });
});

describe("goodness of fit diagnostics", () => {
  it("replicates test = anova(lm(y ~ x), lm(y ~ factor(x)))", () => {
    const f = ref.lof;
    const r = replicatesTest(f.x, f.y, f.fitted, 2)!;
    close(r.f, f.F);
    close(r.p, f.p);
    close(r.ssPureError, f.ssPE);
    expect(replicatesTest([1, 2, 3], [1, 2, 4], [1, 2, 3], 2)).toBeNull();
    const d = fitDiagnostics(f.x, f.y, f.fitted, 2);
    close(d.replicates!.f, f.F);
    expect(d.normality.length).toBeGreaterThan(0);
  });

  it("runs test P values equal brute-force enumeration of all sign orders", () => {
    // Exact distribution: every arrangement of n1 '+' and n2 '-' is equally likely.
    const enumerate = (n1: number, n2: number, runs: number) => {
      const N = n1 + n2;
      let le = 0;
      let ge = 0;
      let tot = 0;
      for (let m = 0; m < 1 << N; m++) {
        let ones = 0;
        for (let i = 0; i < N; i++) ones += (m >> i) & 1;
        if (ones !== n1) continue;
        let r = 1;
        for (let i = 1; i < N; i++) if (((m >> i) & 1) !== ((m >> (i - 1)) & 1)) r++;
        tot++;
        if (r <= runs) le++;
        if (r >= runs) ge++;
      }
      return { lo: le / tot, two: Math.min(1, (2 * Math.min(le, ge)) / tot) };
    };
    const res = [1, 2, 3, -1, -2, 4, 5, 6, -3, -4, -5, 1];
    const r = runsTest(res);
    expect(r.runs).toBe(5);
    const e = enumerate(r.nAbove, r.nBelow, r.runs);
    close(r.p, e.lo, 1e-12);
    close(r.pTwoSided, e.two, 1e-12);
    const r2 = runsTest([1, 1, 1, 1, -1, -1, -1, -1, 1, 1]);
    close(r2.p, enumerate(6, 4, 3).lo, 1e-12);
  });
});

describe("correlation extras match R", () => {
  it("Kendall tau without ties (exact P) = cor.test(method = 'kendall')", () => {
    const k = ref.kendall;
    const r = kendallTau(k.x, k.y);
    close(r.tau, k.tau);
    close(r.p, k.p);
    expect(r.pMethod).toBe("exact");
    expect(r.ci[0]).toBeLessThan(r.tau);
    expect(r.ci[1]).toBeGreaterThan(r.tau);
  });

  it("Kendall tau-b with ties (normal approximation) = cor.test(exact = FALSE)", () => {
    const k = ref.kendall;
    const r = kendallTau(k.x2, k.y2);
    close(r.tau, k.tau2);
    close(r.z!, k.z2);
    close(r.p, k.p2);
  });

  it("partial correlation = cor of residuals after lm on the covariates", () => {
    // rx <- resid(lm(px ~ pz1 + pz2)); ry <- resid(lm(py ~ pz1 + pz2)); cor(rx, ry); t on 11 df
    const c = ref.pcor;
    const r = partialCorrelation(c.x, c.y, [c.z1, c.z2]);
    close(r.r, c.r);
    close(r.p, c.p);
    expect(r.df).toBe(11);
  });
});

describe("principal component analysis = prcomp", () => {
  const align = (a: number[], b: number[]) => (a.reduce((s, v, i) => s + v * b[i], 0) < 0 ? a.map((v) => -v) : a);
  it("standardised and unstandardised", () => {
    const P = ref.pca;
    const r = pca(P.data, { standardize: true });
    r.sdev.forEach((s, k) => close(s, P.sdev[k]));
    for (let k = 0; k < 4; k++) {
      const ours = align(r.loadings.map((row) => row[k]), P.rot.map((row) => row[k]));
      ours.forEach((v, j) => close(v, P.rot[j][k], 1e-7));
      const sc = align(r.scores.map((row) => row[k]), P.x.map((row) => row[k]));
      sc.forEach((v, i) => close(v, P.x[i][k], 1e-7));
    }
    close(r.cumulative[3], 100);
    expect(r.kaiser).toBe(r.eigenvalues.filter((e) => e > 1).length);
    const u = pca(P.data, { standardize: false });
    u.sdev.forEach((s, k) => close(s, P.sdevU[k]));
    for (let k = 0; k < 4; k++) align(u.loadings.map((row) => row[k]), P.rotU.map((row) => row[k])).forEach((v, j) => close(v, P.rotU[j][k], 1e-7));
  });

  it("parallel analysis keeps the strong components and is reproducible", () => {
    const r = pca(ref.pca.data, { parallel: 200, seed: 7 });
    // the data were built with two correlated pairs, so two components stand out
    expect(r.parallel!.retain).toBe(2);
    expect(pca(ref.pca.data, { parallel: 200, seed: 7 }).parallel!.percentile95).toEqual(r.parallel!.percentile95);
    expect(r.parallel!.percentile95[0]).toBeGreaterThan(1);
  });
});

// ------------------------------------------------------------------ smoothing (reference_smooth.json)
// set.seed(7); x <- round(sort(runif(30,0,10)),2) (one tie); y <- round(sin(x)+rnorm(30,0,.3),3); y[15] <- y[15]+3
import sref from "./reference_smooth.json";
import { cumulativeIntegral, derivative, lowess, movingAverage, secondDerivative, smoothingSpline } from "..";

describe("smoothing and calculus match R", () => {
  it("lowess = R lowess() for several f / iter / delta", () => {
    // lowess(x, y); lowess(x, y, f = 0.3, iter = 0); lowess(x, y, f = 0.5, iter = 5, delta = 0)
    const a = lowess(sref.x, sref.y);
    expect(a.x).toEqual(sref.lx);
    a.y.forEach((v, i) => close(v, sref.l1[i], 1e-10));
    lowess(sref.x, sref.y, { f: 0.3, iter: 0 }).y.forEach((v, i) => close(v, sref.l2[i], 1e-10));
    lowess(sref.x, sref.y, { f: 0.5, iter: 5, delta: 0 }).y.forEach((v, i) => close(v, sref.l3[i], 1e-10));
  });

  it("smoothing spline = exact natural cubic smoothing spline, and R smooth.spline(x, y, df)", () => {
    // Exact reference (Green & Silverman, Reinsch form, dense in R): K <- Q %*% solve(Rm) %*% t(Q);
    // lambda solves sum(diag(solve(W + l*K) %*% W)) == 6; gs <- solve(W + lambda*K, W %*% ybar)
    const s = smoothingSpline(sref.x, sref.y, { df: 6 });
    expect(s.x).toEqual(sref.ssx);
    s.fitted.forEach((v, i) => close(v, sref.gs[i], 1e-9));
    close(s.lambda, sref.lam, 1e-7);
    close(s.df, 6, 1e-9);
    // R's smooth.spline (B-spline implementation) agrees to ~1e-4:
    // cs <- list(tol = 1e-10, eps = 1e-12); ss <- smooth.spline(x, y, df = 6, control.spar = cs)
    s.fitted.forEach((v, i) => expect(Math.abs(v - sref.ssy[i])).toBeLessThan(5e-4));
    // predict(ss, c(-1, .5, 3.3, 7.77, 12)) and predict(ss, ..., deriv = 1)
    sref.prx.forEach((t, i) => expect(Math.abs(s.predict(t) - sref.pry[i])).toBeLessThan(1e-3)); // incl. linear extrapolation
    [0.5, 3.3, 7.77].forEach((t, i) => expect(Math.abs(s.derivative(t) - sref.pdy[i])).toBeLessThan(5e-3));
    // the spline interpolates its own fitted values at the knots
    s.x.forEach((t, i) => close(s.predict(t), s.fitted[i], 1e-12));
    smoothingSpline(sref.x, sref.y, { df: 10 }).fitted.forEach((v, i) => expect(Math.abs(v - sref.ssy2[i])).toBeLessThan(5e-4));
  });

  it("derivatives and cumulative area are exact for a parabola", () => {
    const x = [0, 0.5, 1.5, 2, 3.5, 5];
    const y = x.map((v) => 2 * v * v - 3 * v + 1); // y' = 4x − 3, y'' = 4
    const d = derivative(x, y);
    for (let i = 1; i < x.length - 1; i++) close(d.y[i], 4 * x[i] - 3, 1e-12);
    close(d.y[0], (y[1] - y[0]) / 0.5, 1e-12);
    secondDerivative(x, y).y.forEach((v) => close(v, 4, 1e-10));
    const c = cumulativeIntegral([0, 1, 3], [0, 2, 2]);
    expect(c.y).toEqual([0, 1, 5]);
  });

  it("moving average = stats::filter(v, rep(1/k, k), sides)", () => {
    const nn = (a: Array<number | null>) => a.map((v) => (v == null ? NaN : v));
    expect(movingAverage(sref.v, 3)).toEqual(nn(sref.ma3).map((v, i) => (Number.isNaN(v) ? NaN : movingAverage(sref.v, 3)[i])));
    movingAverage(sref.v, 3).forEach((v, i) => (sref.ma3[i] == null ? expect(v).toBeNaN() : close(v, sref.ma3[i] as number, 1e-12)));
    movingAverage(sref.v, 4).forEach((v, i) => (sref.ma4[i] == null ? expect(v).toBeNaN() : close(v, sref.ma4[i] as number, 1e-12)));
    movingAverage(sref.v, 3, { mode: "trailing" }).forEach((v, i) => (sref.ma3t[i] == null ? expect(v).toBeNaN() : close(v, sref.ma3t[i] as number, 1e-12)));
    expect(movingAverage([1, 2, 3], 3, { partial: true })).toEqual([1.5, 2, 2.5]);
  });
});

// ------------------------------------------------------------------ curve fitting (reference_nonlin2.json)
// Each model: y <- round(f(x, true) + rnorm(n, 0, sd), 3) with set.seed(11); then
// nls(formula, start = true values, control = nls.control(tol = 1e-7, minFactor = 1e-10)).
// Our fits start from the automatic initial values.
import nref from "./reference_nonlin2.json";
import { chengPrusoff, compileEquation, fitCurve, fitModel, type EquationError, type ModelId } from "..";

const relClose = (a: number, b: number, rel: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(rel * Math.max(1e-3, Math.abs(b)));

describe("equation library = R nls on simulated data (automatic initial values)", () => {
  const ids = [
    "exponential_plateau", "two_phase_association", "gompertz", "logistic_growth", "weibull", "asymmetric_5pl", "biphasic", "bell_shaped",
    "one_site_total", "two_site_binding", "allosteric_sigmoidal", "substrate_inhibition", "lorentzian", "two_gaussians",
    "polynomial3", "polynomial4", "sine_wave", "power_law", "boltzmann",
  ] as const;
  for (const id of ids) {
    it(id, () => {
      const r = (nref as unknown as Record<string, { x: number[]; y: number[]; coef: number[]; se: number[]; ss: number }>)[id];
      const fit = fitCurve(id as ModelId, r.x, r.y);
      expect(fit.converged).toBe(true);
      relClose(fit.ssRes, r.ss, 1e-6);
      fit.params.forEach((p, j) => {
        relClose(p.value, r.coef[j], 1e-4);
        relClose(p.se, r.se[j], 1e-3);
      });
    });
  }

  it("operational model with Emax fixed at 100", () => {
    // nls(y ~ Basal + (100-Basal)/(1+((10^LogKA+10^x)/(10^(LogTau+x)))^n))
    const r = nref.operational;
    const fit = fitCurve("operational_agonist", r.x, r.y, { fixed: { Emax: 100 } });
    relClose(fit.ssRes, r.ss, 1e-6);
    [0, 1, 2, 4].forEach((j, k) => relClose(fit.params[j].value, r.coef[k], 1e-4));
    expect(fit.params[3]).toMatchObject({ value: 100, fixed: true, se: 0 });
  });

  it("competitive binding Ki (radioligand 2 nM, Kd 1 nM) and Cheng-Prusoff", () => {
    // nls(y ~ Bottom + (Top-Bottom)/(1+10^(x-(LogKi+log10(3)))))
    const r = nref.ki;
    const fit = fitCurve("competitive_ki", r.x, r.y, { fixed: { RadioligandNM: 2, HotKdNM: 1 } });
    r.coef.forEach((c, j) => relClose(fit.params[j].value, c, 1e-4));
    const ic50 = fitCurve("log_inhibitor_3pl", r.x, r.y).params[2].value;
    relClose(Math.log10(chengPrusoff(10 ** ic50, 2, 1)), r.coef[2], 1e-4);
  });
});

describe("curve-fitting options", () => {
  const w = nref.weights;
  it("weighting 1/Y², 1/Y, 1/X², 1/SD² = nls(weights = ...)", () => {
    // nls(y ~ (Y0-Plateau)*exp(-K*x)+Plateau, weights = 1/y^2 | 1/y | 1/x^2 | 1/sdv^2)
    const f1 = fitCurve("one_phase_decay", w.x, w.y, { weighting: "1/Y^2" });
    f1.params.forEach((p, j) => {
      relClose(p.value, w.y2[j], 1e-5);
      relClose(p.se, w.se2[j], 1e-4);
    });
    relClose(f1.ssRes, w.ss2, 1e-6);
    fitCurve("one_phase_decay", w.x, w.y, { weighting: "1/Y" }).params.forEach((p, j) => relClose(p.value, w.y1[j], 1e-5));
    fitCurve("one_phase_decay", w.x, w.y, { weighting: "1/X^2" }).params.forEach((p, j) => relClose(p.value, w.x2[j], 1e-5));
    fitCurve("one_phase_decay", w.x, w.y, { weighting: "1/SD^2", sd: w.sd }).params.forEach((p, j) => relClose(p.value, w.sd2[j], 1e-5));
    expect(() => fitCurve("one_phase_decay", w.x, w.y, { weighting: "1/SD^2" })).toThrow();
  });

  it("Poisson weighting = Poisson maximum likelihood (glm, quasipoisson SE)", () => {
    // g <- glm(cnt ~ x, family = quasipoisson): Y0 = exp(b0), K = b1
    const p = nref.pois;
    const fit = fitCurve("exponential_growth", p.x, p.y, { weighting: "poisson" });
    relClose(fit.params[0].value, p.y0, 1e-6);
    relClose(fit.params[1].value, p.k, 1e-6);
    relClose(fit.params[1].se, p.seK, 1e-4);
  });

  it("profile-likelihood CIs = confint(nls) (R interpolates the profile, so ~1e-3)", () => {
    const r = nref.profile;
    const fit = fitCurve("log_agonist_4pl", r.x, r.y, { profile: true });
    fit.params.forEach((p, j) => {
      expect(Math.abs(p.profileCI![0] - r.lo[j])).toBeLessThan(2e-3 * (r.hi[j] - r.lo[j]));
      expect(Math.abs(p.profileCI![1] - r.hi[j])).toBeLessThan(2e-3 * (r.hi[j] - r.lo[j]));
    });
    // EC50 = 10^LogEC50: the derived profile CI is the transformed CI
    relClose(fit.derived[0].profileCI![0], 10 ** fit.params[2].profileCI![0], 1e-12);
    // half-life = ln2/K: its profile CI comes from the profile CI of K
    const r2 = nref.profile2;
    const d = fitCurve("one_phase_decay", r2.x, r2.y, { profile: true });
    d.params.forEach((p, j) => {
      expect(Math.abs(p.profileCI![0] - r2.lo[j])).toBeLessThan(2e-3 * (r2.hi[j] - r2.lo[j]));
      expect(Math.abs(p.profileCI![1] - r2.hi[j])).toBeLessThan(2e-3 * (r2.hi[j] - r2.lo[j]));
    });
    relClose(d.derived[0].profileCI![0], Math.LN2 / d.params[2].profileCI![1], 1e-12);
  });

  it("bounds, initial values by name, dependency and the ambiguous flag", () => {
    const r = nref.profile;
    const free = fitCurve("log_agonist_4pl", r.x, r.y);
    const b = fitCurve("log_agonist_4pl", r.x, r.y, { bounds: { Top: [-Infinity, 90] }, initial: { HillSlope: 2 } });
    expect(b.params[1].value).toBeLessThanOrEqual(90);
    if (free.params[1].value > 90) expect(b.params[1].atBound).toBe(true);
    expect(free.ambiguous).toBe(false);
    free.dependency.forEach((d) => expect(d).toBeGreaterThanOrEqual(0));
    // dependency = 1 − 1/(JᵀJ_ii · (JᵀJ)⁻¹_ii): for a straight line, = r²(1, X) = mean(x)²/mean(x²)
    const x = [10, 11, 12, 13, 14];
    const line = fitCurve("straight_line", x, [1, 2.1, 2.9, 4.2, 5]);
    const mx = 12;
    const mx2 = x.reduce((s, v) => s + v * v, 0) / 5;
    relClose(line.dependency[0], (mx * mx) / mx2, 1e-9);
    // two sites with data that only show one site: redundant parameters
    const xs = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50];
    const amb = fitCurve("two_site_binding", xs, xs.map((v) => (100 * v) / (1 + v)), { initial: [50, 1, 50, 1] });
    expect(amb.ambiguous).toBe(true);
  });

  it("robust fit and ROUT remove an outlier", () => {
    const x = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    const noise = [0.3, -0.2, 0.1, -0.4, 0.2, 0.05, -0.15, 0.25, -0.3, 0.1, -0.1, 0.2];
    const y = x.map((v, i) => 2 + 1.5 * v + noise[i]);
    y[5] += 15;
    const ls = fitCurve("straight_line", x, y);
    const rob = fitCurve("straight_line", x, y, { robust: true });
    expect(Math.abs(rob.params[1].value - 1.5)).toBeLessThan(Math.abs(ls.params[1].value - 1.5));
    expect(rob.params[1].se).toBeNaN();
    const rout = fitCurve("straight_line", x, y, { outlierQ: 1 });
    expect(rout.outliers).toEqual([5]);
    expect(rout.n).toBe(11);
    // after removal it is an ordinary fit of the other points
    const clean = fitCurve("straight_line", x.filter((_, i) => i !== 5), y.filter((_, i) => i !== 5));
    relClose(rout.params[1].value, clean.params[1].value, 1e-10);
    expect(fitCurve("straight_line", x, x.map((v, i) => 2 + 1.5 * v + noise[i]), { outlierQ: 1 }).outliers).toEqual([]);
  });

  it("prediction band is wider than the confidence band, and fit diagnostics run on a curve", () => {
    const r = nref.profile;
    const fit = fitCurve("log_agonist_4pl", r.x, r.y);
    const c = fit.band(-6.5);
    const p = fit.predictionBand(-6.5);
    expect(p[1] - p[0]).toBeGreaterThan(c[1] - c[0]);
    // prediction band = ± t·sqrt(var(fit) + s²)
    const half = (p[1] - p[0]) / 2;
    const chalf = (c[1] - c[0]) / 2;
    relClose(half ** 2, chalf ** 2 + (fit.tcrit * fit.syx) ** 2, 1e-9);
    const d = fitDiagnostics(fit.x, fit.y, fit.x.map(fit.predict), 4);
    expect(d.replicates).not.toBeNull();
    expect(d.runs.p).toBeGreaterThan(0);
  });
});

describe("user-typed equations", () => {
  const ev = (eq: string, x: number, p: number[] = []) => compileEquation(eq).f(x, p);
  it("parses operators, precedence, functions and if()", () => {
    expect(ev("Y = 2 + 3*4 - 6/3 + A*0", 0, [0])).toBe(12);
    expect(ev("Y = -X^2 + A", 3, [0])).toBe(-9);
    expect(ev("Y = 2^3^2 + A", 0, [0])).toBe(512);
    expect(ev("Y = 2^-1 + A", 0, [0])).toBe(0.5);
    expect(ev("Y = (1+2)*(3+A)", 0, [1])).toBe(12);
    expect(ev("Y = exp(ln(A)) + log(1000) + sqrt(16) + abs(-2) + 1.5e1", 0, [7])).toBeCloseTo(7 + 3 + 4 + 2 + 15, 12);
    expect(ev("Y = sin(pi/2) + cos(0) + tan(0) + min(3, A, 5) + max(1, 2)", 0, [-1])).toBeCloseTo(1 + 1 + 0 - 1 + 2, 12);
    expect(ev("Y = if(X < A, 1, 2)", 1, [5])).toBe(1);
    expect(ev("Y = if(X >= A, 1, 2)", 1, [5])).toBe(2);
    const m = compileEquation("k = ln(2)/HalfLife; Y = Span*exp(-k*X) + Plateau", { initial: { Span: 90 } });
    expect(m.params).toEqual(["HalfLife", "Span", "Plateau"]);
    expect(m.intermediates).toEqual(["k"]);
    expect(m.init([], [])).toEqual([1, 90, 1]);
    expect(m.f(2, [2, 10, 1])).toBeCloseTo(6, 12);
  });

  it("reports errors with positions instead of running anything", () => {
    const err = (eq: string) => {
      try {
        compileEquation(eq);
      } catch (e) {
        return e as EquationError;
      }
      throw new Error("no error for " + eq);
    };
    expect(err("Y = A +").message).toMatch(/ends too early/);
    expect(err("Y = foo(A)").message).toMatch(/Unknown function/);
    expect(err("Y = A $ 2").position).toBe(6);
    expect(err("k = A; Z = k").message).toMatch(/last line must define Y/);
    expect(err("Y = 1 + 2").message).toMatch(/no parameters/);
    expect(err("Y = (A + 1").message).toMatch(/Expected "\)"/);
    expect(err("Y = alert(1)").message).toMatch(/Unknown function/);
  });

  it("a typed 4PL fits like the built-in model (= R nls)", () => {
    const r = nref.profile;
    const m = compileEquation("Y = Bottom + (Top-Bottom)/(1+10^((LogEC50-X)*HillSlope))", { initial: { Bottom: 0, Top: 100, LogEC50: -6, HillSlope: 1 } });
    const fit = fitModel(m, r.x, r.y);
    fit.params.forEach((p, j) => relClose(p.value, r.coef[j], 1e-4));
    // half-life parameterisation through an intermediate: the fitted HalfLife = ln 2 / K of R's fit
    const r2 = nref.profile2;
    const d = fitModel(compileEquation("K = ln(2)/HalfLife\nY = (Y0-Plateau)*exp(-K*X) + Plateau", { initial: { HalfLife: 3, Y0: 100, Plateau: 0 } }), r2.x, r2.y, { profile: true });
    relClose(d.params[0].value, Math.LN2 / r2.k, 1e-4);
    // profile CI of the half-life = ln2 / profile CI of K
    relClose(d.params[0].profileCI![0], Math.LN2 / r2.hi[2], 3e-3);
  });
});
