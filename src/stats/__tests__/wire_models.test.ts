/**
 * Relationships, curves and multivariable models wired into analyses (src/lib/analyses/models.tsx):
 * correlation (Kendall), linear regression (through a point, comparison of lines, runs / replicates tests),
 * nonlinear regression (constraints, weighting, profile CIs, typed equations, required fixed values),
 * multiple linear regression with categorical X and interactions, logistic regression extras,
 * correlation matrix (Kendall), AUC at another confidence level, and the new analyses:
 * Deming, Bland-Altman, Poisson, PCA, partial correlation, smoothing / derivative / integral.
 * Expected values come from R (the snippet is next to each value).
 */
import { describe, it, expect } from "vitest";
import type { AnalysisOptions, AnalysisType, DataTable } from "../../types";
import { newTable } from "../../lib/factory";
import { runAnalysis, analysisInfo, type ResultSheet, type ResultSection } from "../../lib/analyses";

function run(type: AnalysisType, t: DataTable, options: AnalysisOptions = {}): ResultSheet {
  return runAnalysis({ id: "a1", name: type, tableId: t.id, type, options: { ...analysisInfo(type).defaults(t), ...options } }, t);
}
const sec = (r: ResultSheet, title: string): ResultSection => {
  const s = r.sections.find((x) => x.title.startsWith(title));
  if (!s) throw new Error(`No section "${title}" in ${r.sections.map((x) => x.title).join(" | ")} ${r.error ?? ""}`);
  return s;
};
const row = (s: ResultSection, label: string) => {
  const r = s.table!.rows.find((x) => x[0] === label);
  if (!r) throw new Error(`No row "${label}"`);
  return r.slice(1);
};
const kv = (s: ResultSection, label: string) => {
  const r = s.rows!.find((x) => x[0] === label);
  if (!r) throw new Error(`No row "${label}"`);
  return r[1];
};
const num = (s: string) => parseFloat(s);
const ci = (s: string) => s.split(" to ").map(parseFloat);
const close = (a: number, b: number, rel = 1e-3) => expect(Math.abs(a - b)).toBeLessThanOrEqual(rel * Math.max(1, Math.abs(b)));

/** XY table: x values, data sets as [replicate][row]. */
function xyTable(x: number[], sets: number[][][]): DataTable {
  const t = newTable("xy", { datasets: sets.length, rows: x.length, replicates: sets[0].length });
  t.x = [...x];
  sets.forEach((d, i) => {
    t.datasets[i].title = String.fromCharCode(65 + i);
    t.datasets[i].values = d.map((col) => [...col]);
  });
  return t;
}
/** Column or multiple-variables table: one column per variable. */
function colTable(kind: "column" | "multivar", cols: Record<string, number[]>): DataTable {
  const names = Object.keys(cols);
  const n = Math.max(...names.map((k) => cols[k].length));
  const t = newTable(kind, { datasets: names.length, rows: n });
  names.forEach((nm, i) => {
    t.datasets[i].title = nm;
    t.datasets[i].values = [Array.from({ length: n }, (_, r) => cols[nm][r] ?? null)];
  });
  return t;
}
/** [replicate][row] from values listed row by row (rep values per row). */
const byRow = (v: number[], rep: number) => Array.from({ length: rep }, (_, s) => Array.from({ length: v.length / rep }, (_, r) => v[r * rep + s]));

// ---------------------------------------------------------------- data shared by several tests
const X6 = [1, 2, 3, 4, 5, 6];
const A = [3.4, 3.9, 3.1, 5.2, 4.8, 5.6, 6.3, 6.9, 6.1, 8.3, 7.7, 8.0, 9.6, 9.1, 10.2, 11.4, 10.8, 11.1];
const B = [4.0, 4.4, 3.8, 5.1, 5.5, 5.0, 6.6, 6.2, 6.3, 7.3, 7.6, 7.0, 8.7, 8.2, 8.5, 9.5, 9.9, 9.3];
const lines = () => xyTable(X6, [byRow(A, 3), byRow(B, 3)]);

const age = [68, 41, 68, 57, 63, 61, 45, 52, 46, 62, 56, 54, 51, 49, 65, 44, 54, 58, 67, 48, 52, 42, 51, 51, 69, 61, 56, 64, 52, 55, 59, 72, 62, 60, 39, 58, 57, 46, 56, 57];
const dose = [7.1, 3.2, 7.6, 1.6, 6.3, 1.1, 8.7, 7.8, 7.8, 5.1, 8.8, 6.6, 9, 8.1, 7.6, 8.1, 6.7, 5.1, 1.8, 5.6, 2.7, 7.2, 1.9, 9.2, 0.5, 9.7, 0.9, 9, 1.9, 2, 2.9, 8, 4.8, 7.7, 9.9, 8.1, 6.3, 8.5, 5, 6.6];
const grp = [3, 2, 3, 3, 1, 3, 2, 2, 1, 2, 1, 2, 1, 2, 3, 3, 1, 3, 2, 3, 2, 1, 3, 2, 2, 2, 2, 1, 2, 3, 1, 1, 3, 2, 2, 3, 3, 1, 2, 3];
const yv = [37.3, 28.5, 38.9, 29, 38.3, 25, 43.3, 35.8, 36.5, 41.7, 38.3, 33.8, 40.8, 41.1, 36.1, 33.1, 38.8, 33, 35.7, 24.7, 35.4, 29.5, 28, 43.8, 35.5, 48.3, 28.8, 41.3, 34, 27.7, 34.2, 36.8, 29.7, 42.3, 39.2, 36.6, 32.4, 31.3, 38.3, 34];
const ev = [1, 0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 1, 1, 1, 1, 0, 0, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 0, 1, 1, 1, 0, 0, 1, 0, 0, 1, 1];
const tm = [0.57, 1.31, 0.52, 1.6, 2.21, 0.97, 2.7, 1.68, 0.75, 1.49, 2.33, 2.22, 2, 1.39, 2.42, 0.63, 2.77, 1.36, 1.9, 1.59, 1.19, 0.79, 2.96, 2.82, 2.98, 1.89, 2.68, 2.38, 1.56, 1.55, 2.21, 0.81, 1.23, 1, 2.64, 0.62, 2.17, 1.49, 0.59, 0.91];
const cnt = [1, 1, 0, 3, 8, 3, 5, 3, 0, 2, 6, 7, 6, 3, 5, 1, 6, 1, 2, 1, 2, 1, 8, 8, 6, 10, 3, 3, 3, 0, 6, 2, 1, 4, 4, 4, 5, 1, 0, 2];
const cohort = () => colTable("multivar", { Age: age, Dose: dose, Group: grp, Y: yv, Event: ev, Time: tm, Count: cnt });

const XN = [-9, -8.5, -8, -7.5, -7, -6.5, -6, -5.5, -5, -4.5, -4];
const y1 = [108.8, 94.3, 94.3, 89.7, 73.3, 48.7, 30.8, 13.2, 8.5, 14.7, 6.7];
const y2 = [110.6, 108.2, 98.4, 98.9, 79, 48.9, 26.6, 13.6, 11.9, 9.3, 8.1];
const doseResp = () => xyTable(XN, [[y1, y2]]);

// ---------------------------------------------------------------- correlation
describe("correlation: Kendall's tau", () => {
  // ka <- c(12.1,14.3,11.8,15.2,13.6,16.8,12.9,17.4,14.9,13.1); kb <- c(20.5,23.1,21.9,24.8,22.0,27.3,20.1,26.2,25.5,21.4)
  const t = colTable("column", { A: [12.1, 14.3, 11.8, 15.2, 13.6, 16.8, 12.9, 17.4, 14.9, 13.1], B: [20.5, 23.1, 21.9, 24.8, 22.0, 27.3, 20.1, 26.2, 25.5, 21.4] });
  it("matches cor.test(method = 'kendall') with a Fisher-z CI", () => {
    const r = run("correlation", t, { method: "kendall" });
    const s = sec(r, "Correlation");
    close(num(row(s, "Kendall's tau-b")[0]), 0.7333333333); // cor.test(ka, kb, method = "kendall")$estimate
    close(num(row(s, "P (two-tailed)")[0]), 0.002212852734); // cor.test(...)$p.value (exact)
    const [lo, hi] = ci(row(s, "95% confidence interval")[0]);
    close(lo, 0.385882311); // tanh(atanh(tau) - qnorm(.975) * sqrt(0.437 / 6))
    close(hi, 0.8985903463);
    expect(row(s, "P value method")[0]).toBe("Exact");
    expect(s.reportSentence).toMatch(/Kendall τb = 0\.733 \[95% CI 0\.3859 to 0\.8986\], P = 0\.0022, n = 10/);
  });
  it("Pearson honours the confidence level and lists normality checks", () => {
    const r = run("correlation", t, { method: "pearson", confidenceLevel: 0.9 });
    expect(row(sec(r, "Correlation"), "90% confidence interval")).toHaveLength(1);
    expect(r.assumptions?.length).toBe(2);
  });
});

// ---------------------------------------------------------------- linear regression
describe("linear regression", () => {
  it("slope and intercept with 90% CIs, runs and replicates tests, bands", () => {
    const r = run("linreg", lines(), { confidenceLevel: 0.9, datasets: [0] });
    const s = sec(r, "Best-fit values");
    close(num(row(s, "Slope")[0].split(" ± ")[0]), 1.515238095); // coef(lm(A ~ x))
    const [lo, hi] = ci(row(s, "Slope 90% CI")[0]);
    close(lo, 1.427689591); // confint(lm(A ~ x), level = 0.9)
    close(hi, 1.602786599);
    const g = sec(r, "Goodness of fit tests");
    // anova(lm(A ~ x), lm(A ~ factor(x))): F = 0.23304, P = 0.91443
    expect(row(g, "Replicates test: lack of fit F (DFn, DFd)")[0]).toBe("0.233 (4, 12)");
    close(num(row(g, "Replicates test: P")[0]), 0.91443);
    // residual signs sorted by X: length(rle(sign(resid))$lengths) = 16 runs; exact P(runs <= 16) = 0.99963
    expect(row(g, "Runs test: number of runs")[0]).toMatch(/^16 /);
    close(num(row(g, "Runs test: P (too few runs)")[0]), 0.999629782);
    expect(s.reportSentence).toMatch(/slope = 1\.515 \[90% CI 1\.428 to 1\.603\]/);
    expect(r.assumptions!.map((a) => a.name)).toEqual(expect.arrayContaining(["Runs test: A", "Replicates test: A", "Equal scatter at every X: A"]));
    expect(r.curves[0].predBand).toBeTypeOf("function");
    // prediction band is wider than the confidence band
    const [pl, ph] = r.curves[0].predBand!(3);
    const [cl, chh] = r.curves[0].band!(3);
    expect(ph - pl).toBeGreaterThan(chh - cl);
  });
  it("compares slopes, then elevations (ANCOVA)", () => {
    const r = run("linreg", lines());
    const s = sec(r, "Compare the lines");
    // anova(lm(yy ~ xx + g), lm(yy ~ xx * g)): F = 49.0795 (1, 32), P = 6.1209e-08
    const rows = s.rows!;
    expect(rows[1][1]).toBe("49.08 (1, 32)");
    expect(rows[2][1]).toBe("<0.0001");
    expect(kv(s, "Conclusion")).toBe("The slopes differ significantly");
    expect(s.reportSentence).toMatch(/slopes of A, B differed significantly \(F\(1, 32\) = 49\.08/);
    // anova(lm(yy ~ xx), lm(yy ~ xx + g)): F = 8.74341 (1, 33)
    expect(rows[6][1]).toBe("8.743 (1, 33)");
  });
  it("forced through the origin or a fixed point", () => {
    const r = run("linreg", lines(), { lineThrough: "origin", datasets: [1] });
    const s = sec(r, "Best-fit values");
    close(num(row(s, "Slope")[0]), 1.785714286); // coef(lm(B ~ 0 + x))
    const [lo, hi] = ci(row(s, "Slope 95% CI")[0]);
    close(lo, 1.609991489); // confint(lm(B ~ 0 + x))
    close(hi, 1.961437083);
    close(r.curves[0].predict(0), 0, 1e-9);
    const p = run("linreg", lines(), { lineThrough: "point", fixedX: 2, fixedY: 5, datasets: [1] });
    const sp = sec(p, "Best-fit values");
    close(num(row(sp, "Slope")[0]), 1.147311828); // coef(lm(I(B - 5) ~ 0 + I(x - 2)))
    close(ci(row(sp, "Slope 95% CI")[0])[0], 1.086537943);
    close(p.curves[0].predict(2), 5, 1e-9);
    expect(p.sections.some((x) => x.title.startsWith("Compare the lines"))).toBe(false);
  });
});

// ---------------------------------------------------------------- nonlinear regression
describe("nonlinear regression", () => {
  // X <- rep(seq(-9, -4, by = 0.5), 2); Y <- c(y1, y2)
  // m <- nls(Y ~ B + (T-B)/(1+10^((C-X)*H)), start = list(B=5, T=100, C=-6.5, H=-1))
  it("4PL fit with 90% CIs, profile-likelihood CIs, replicates test and prediction band", () => {
    const r = run("nonlin", doseResp(), { model: "log_inhibitor_4pl", confidenceLevel: 0.9, profileCI: true });
    const s = sec(r, "Curve fit results");
    const rows = s.table!.rows;
    const at = (label: string, k: number) => rows.filter((x) => x[0] === label)[k][1];
    close(num(at("LogIC50", 0)), -6.6343260639); // coef(m)
    close(num(at("Top", 0)), 105.314422937);
    close(num(at("LogIC50", 1)), 0.05162085058); // SE
    const [lo, hi] = ci(at("LogIC50", 2));
    close(lo, -6.723839902); // C ± qt(0.95, 18) * SE
    close(hi, -6.544812226);
    // profile CIs (here 90%): check the 95% ones separately below
    expect(rows.some((x) => x[0] === "90% CI (profile likelihood)")).toBe(true);
    const g = sec(r, "Goodness of fit tests");
    // sspe <- sum(resid(aov(Y ~ factor(X)))^2); F = ((deviance(m) - sspe)/7) / (sspe/11) = 1.1226, P = 0.4143
    expect(row(g, "Replicates test: lack of fit F (DFn, DFd)")[0]).toBe("1.123 (7, 11)");
    close(num(row(g, "Replicates test: P")[0]), 0.414311086);
    expect(r.curves[0].predBand).toBeTypeOf("function");
    expect(s.reportSentence).toMatch(/^A was fit to the log\(inhibitor\) vs\. response -- Variable slope model by least-squares nonlinear regression \(n = 22\): Bottom = 8\.181/);
    expect(r.assumptions!.some((a) => a.name === "Replicates test: A")).toBe(true);
  });
  it("profile-likelihood 95% CIs match confint(nls)", () => {
    const r = run("nonlin", doseResp(), { model: "log_inhibitor_4pl", profileCI: true });
    const rows = sec(r, "Curve fit results").table!.rows;
    const i = rows.findIndex((x) => x[0] === "95% CI (profile likelihood)");
    const lc = rows.slice(i).find((x) => x[0] === "LogIC50")![1];
    const [lo, hi] = lc.split(" to ").map(parseFloat);
    close(lo, -6.745139663, 2e-3); // confint(m)["C", ]
    close(hi, -6.5263335363, 2e-3);
  });
  it("fixed parameters, weighting and typed equations", () => {
    const fixed = run("nonlin", doseResp(), { model: "log_inhibitor_4pl", constraints: { Bottom: { mode: "fixed", value: 5 } } });
    const rows = sec(fixed, "Curve fit results").table!.rows;
    expect(rows.find((x) => x[0] === "Bottom")![1]).toBe("5 (fixed)");
    close(num(rows.find((x) => x[0] === "LogIC50")![1]), -6.6054512958); // nls(Y ~ 5 + (T-5)/(1+10^((C-X)*H)), ...)
    close(num(rows.find((x) => x[0] === "HillSlope")![1]), -0.8600323266);
    const w = run("nonlin", doseResp(), { model: "log_inhibitor_4pl", weighting: "1/Y^2" });
    // nls(..., weights = 1/Y^2): C = -6.603647752, H = -1.027819328
    close(num(sec(w, "Curve fit results").table!.rows.find((x) => x[0] === "LogIC50")![1]), -6.603647752);
    const eq = run("nonlin", doseResp(), { useEquation: true, equation: "Y = Bottom + (Top-Bottom)/(1+10^((LogIC50-X)*Hill))", initialValues: { Bottom: 5, Top: 100, LogIC50: -6.5, Hill: -1 } });
    close(num(sec(eq, "Curve fit results").table!.rows.find((x) => x[0] === "LogIC50")![1]), -6.6343260639);
    const bad = run("nonlin", doseResp(), { useEquation: true, equation: "Y = Top * (X +" });
    expect(bad.error).toMatch(/at character \d+/);
  });
  it("bounds hold a parameter inside its limits", () => {
    const r = run("nonlin", doseResp(), { model: "log_inhibitor_4pl", constraints: { Top: { mode: "range", lower: 0, upper: 100 } } });
    const top = sec(r, "Curve fit results").table!.rows.find((x) => x[0] === "Top")![1];
    expect(top).toBe("100 (at a limit)");
  });
  it("models that need fixed values ask for them; competitive Ki matches nls", () => {
    const miss = run("nonlin", doseResp(), { model: "competitive_ki" });
    expect(miss.error).toMatch(/needs fixed values for RadioligandNM and HotKdNM/);
    expect(run("nonlin", doseResp(), { model: "operational_agonist" }).error).toMatch(/Emax/);
    const r = run("nonlin", doseResp(), { model: "competitive_ki", constraints: { RadioligandNM: { mode: "fixed", value: 2 }, HotKdNM: { mode: "fixed", value: 1 } } });
    // nls(Y ~ B + (T-B)/(1+10^(X-(K+log10(1+2/1)))), start = list(B=5, T=100, K=-7)): K = -7.109329394, 10^K = 7.774466664e-08
    const rows = sec(r, "Curve fit results").table!.rows;
    close(num(rows.find((x) => x[0] === "LogKi")![1]), -7.109329394);
    close(num(rows.find((x) => x[0] === "Ki")![1]), 7.774466664e-8);
  });
  it("ROUT removes a planted outlier, and an ambiguous fit is flagged", () => {
    const yo = [...y1];
    yo[8] = 60; // far above the curve at X = -5
    const r = run("nonlin", xyTable(XN, [[yo, y2]]), { model: "log_inhibitor_4pl", removeOutliers: true, outlierQ: 1 });
    expect(sec(r, "Curve fit results").table!.rows.find((x) => x[0].startsWith("Outliers removed"))![1]).toBe("1");
    // A and B only appear as their product, so they can't be told apart
    const amb = run("nonlin", lines(), { useEquation: true, equation: "Y = A*B*X + C", datasets: [0] });
    expect(amb.warning).toMatch(/^Ambiguous fit \(A\): A, B.* depend almost entirely on the other parameters/);
    const dep = sec(amb, "Curve fit results").table!.rows;
    const i = dep.findIndex((x) => x[0].startsWith("Dependency"));
    expect(num(dep[i + 1][1])).toBeGreaterThan(0.99);
  });
  it("Cheng-Prusoff Ki from an IC50", () => {
    const r = run("nonlin", doseResp(), { model: "log_inhibitor_4pl", radioligand: 2, kd: 1 });
    const rows = sec(r, "Curve fit results").table!.rows;
    // 10^(-6.6343260639) / (1 + 2/1) = 7.7e-8
    close(num(rows.find((x) => x[0] === "Ki (Cheng-Prusoff)")![1]), Math.pow(10, -6.6343260639) / 3);
  });
});

// ---------------------------------------------------------------- multiple linear and logistic regression
describe("multiple regression with categorical X and interactions", () => {
  // m <- lm(y ~ age + dose + factor(grp) + dose:factor(grp)); confint(m, level = 0.9)
  it("matches lm with factor() and an interaction", () => {
    const r = run("multreg", cohort(), { yVar: 3, xVars: [0, 1, 2], categorical: [2], interactions: [[1, 2]], confidenceLevel: 0.9 });
    const s = sec(r, "Parameter estimates");
    const coef = (n: string) => s.table!.rows.find((x) => x[0] === n)!;
    close(num(coef("Age")[1]), 0.2841420817);
    close(num(coef("Group3")[1]), -6.2605961444);
    close(num(coef("Dose:Group2")[1]), 0.7106953115);
    const [lo, hi] = ci(coef("Group3")[3]);
    close(lo, -13.1456500695);
    close(hi, 0.6244577807);
    expect(s.table!.headers[3]).toBe("90% CI");
    close(num(kv(sec(r, "Goodness of fit"), "R squared")), 0.7896784934); // summary(m)$r.squared
    // anova(m): factor(grp) F = 22.32167, dose:factor(grp) F = 0.95148, P = 0.396508
    const a = sec(r, "Effect of each term");
    const term = (n: string) => a.table!.rows.find((x) => x[0] === n)!;
    close(num(term("Group")[4]), 22.32167);
    close(num(term("Dose:Group")[5]), 0.396508);
    expect(r.forest!.rows).toHaveLength(6);
    close(r.forest!.rows[0].lower, 0.1889860577);
    expect(r.forest!.level).toBe(90);
    expect(s.reportSentence).toMatch(/explained 78\.97% of the variance/);
    expect(r.assumptions!.map((x) => x.name)).toEqual(expect.arrayContaining(["Normality: residuals", "Multicollinearity (VIF)"]));
  });
});

describe("logistic regression extras", () => {
  // g <- glm(ev ~ age + dose, family = binomial)
  it("odds-ratio forest, Nagelkerke R² and the classification table at a cutoff", () => {
    const r = run("logistic", cohort(), { yVar: 4, xVars: [0, 1], cutoff: 0.4, confidenceLevel: 0.9 });
    const f = r.forest!;
    expect(f.ratio).toBe(true);
    close(f.rows[0].estimate, Math.exp(0.1055407058));
    close(f.rows[0].lower, 1.024651222); // exp(confint.default(g, level = 0.9))
    close(f.rows[1].upper, 1.62315071368);
    const g = sec(r, "Model tests");
    // cs <- 1 - exp((g$deviance - g$null.deviance)/n); cs / (1 - exp(-g$null.deviance/n))
    close(num(kv(g, "Cox-Snell R squared")), 0.17355686);
    close(num(kv(g, "Nagelkerke R squared")), 0.2331846236);
    // table(fitted(g) >= 0.4, ev): TN 13, FN 5, FP 10, TP 12
    const c = sec(r, "Classification (cutoff = 0.4)");
    expect(c.table!.rows[0].slice(1, 3)).toEqual(["13", "10"]);
    expect(c.table!.rows[1].slice(1, 3)).toEqual(["5", "12"]);
    expect(r.sections[0].reportSentence).toMatch(/Age had an odds ratio of 1\.11 \[90% CI 1\.025 to 1\.205\] \(P = 0\.0325\)/);
    expect(r.assumptions![0].name).toBe("Events per variable");
  });
});

describe("correlation matrix: Kendall", () => {
  it("matches cor(method = 'kendall')", () => {
    const r = run("corrmatrix", cohort(), { method: "kendall", datasets: [0, 1, 3] });
    const s = sec(r, "Kendall");
    close(num(row(s, "Dose")[2]), 0.4786581973); // cor(cbind(age, dose, y), method = "kendall")
    close(num(row(s, "Age")[1]), -0.1618821027);
    close(num(row(sec(r, "P value"), "Age")[2]), 0.2882060833); // cor.test(age, y, method = "kendall", exact = FALSE)$p.value
    expect(s.reportSentence).toMatch(/strongest correlation was between Dose and Y/);
  });
});

describe("area under the curve at another confidence level", () => {
  // mA <- tapply(A, x, mean); trapezoid AUC = 36.55; SE = 0.5131601439; CI = AUC ± qt(0.95, 12) * SE
  it("uses the chosen level", () => {
    const r = run("auc", lines(), { confidenceLevel: 0.9, datasets: [0] });
    const s = sec(r, "Area under curve");
    close(num(row(s, "Total area")[0]), 36.55);
    const [lo, hi] = ci(row(s, "90% confidence interval")[0]);
    close(lo, 35.63540106);
    close(hi, 37.46459894);
    expect(s.reportSentence).toMatch(/was 36\.55 \(SE 0\.5132; 90% CI/);
  });
});

// ---------------------------------------------------------------- new analyses
describe("Deming regression", () => {
  // dem(x, B, 2) with jackknife SEs: slope 1.098580367 (SE 0.03822167562), intercept 2.982746492 (SE 0.14556677093)
  it("matches the closed form and jackknife SEs", () => {
    const r = run("deming", lines(), { errorRatio: 2, datasets: [1] });
    const s = sec(r, "Best-fit values");
    const [b, se] = row(s, "Slope")[0].split(" ± ").map(parseFloat);
    close(b, 1.098580367);
    close(se, 0.03822167562);
    close(num(row(s, "Y-intercept")[0]), 2.982746492);
    const [lo, hi] = ci(row(s, "Slope 95% CI")[0]);
    close(lo, 1.017554035); // slope ± qt(0.975, 16) * SE
    close(hi, 1.1796067);
    close(r.curves[0].predict(10), 2.982746492 + 10 * 1.098580367);
    expect(s.reportSentence).toMatch(/Deming regression \(error ratio 2\)/);
  });
});

describe("Bland-Altman", () => {
  const t = colTable("column", { M1: [102, 95, 110, 87, 120, 99, 105, 93, 115, 101, 98, 108], M2: [100, 97, 106, 90, 115, 101, 101, 94, 110, 99, 99, 104] });
  // d <- m1 - m2; mean(d) = 1.416666667, sd(d) = 3.028901191, LoA = mean ± 1.96 sd
  it("bias, limits of agreement and their CIs", () => {
    const r = run("blandaltman", t);
    const s = sec(r, "Agreement");
    close(num(kv(s, "Bias (mean)")), 1.416666667);
    const [lo, hi] = ci(kv(s, "95% CI of the bias"));
    close(lo, -0.507805336); // mean(d) ± qt(0.975, 11) * sd(d) / sqrt(12)
    close(hi, 3.341138669);
    close(ci(kv(s, "95% CI of the lower limit"))[0], -7.905706123); // seL <- sd * sqrt(1/n + z^2/(2(n-1)))
    expect(kv(s, "95% limits of agreement")).toBe("-4.52 to 7.353");
    expect(r.assumptions!.map((a) => a.name)).toEqual(["Normality: differences", "No proportional bias"]);
    expect(s.reportSentence).toMatch(/Compared with M2, M1 had a mean difference \(bias\) of 1\.417/);
  });
});

describe("Poisson regression", () => {
  // p <- glm(cnt ~ age + dose + offset(log(tm)), family = poisson)
  it("rate ratios with the exposure offset", () => {
    const r = run("poisson", cohort(), { yVar: 6, offsetVar: 5, xVars: [0, 1] });
    expect(r.error).toBeUndefined();
    const f = r.forest!;
    close(f.rows[0].estimate, 1.0194850609); // exp(coef(p))
    close(f.rows[1].lower, 1.0030350378); // exp(confint.default(p))
    close(f.rows[1].upper, 1.130577907);
    const g = sec(r, "Model tests");
    close(num(kv(g, "Dispersion (Pearson χ² / df)")), 0.9363257811);
    close(num(kv(g, "AIC")), 154.0769592458);
    expect(r.assumptions!.find((a) => a.name === "No overdispersion")!.ok).toBe(true);
    expect(r.sections[0].reportSentence).toMatch(/with log\(Time\) as offset/);
  });
  it("defaults guess the count and exposure columns", () => {
    const d = analysisInfo("poisson").defaults(cohort());
    expect(d.yVar).toBe(6);
    expect(d.offsetVar).toBe(5);
  });
});

describe("principal component analysis", () => {
  // pc <- prcomp(cbind(age, dose, y), scale. = TRUE); pc$sdev^2 = 1.63245, 1.09416, 0.27339
  it("eigenvalues, loadings (sign-fixed) and scores match prcomp", () => {
    const r = run("pca", cohort(), { datasets: [0, 1, 3], parallelIters: 200 });
    const e = sec(r, "Eigenvalues");
    close(num(row(e, "PC1")[0]), 1.6324518939);
    close(num(row(e, "PC2")[0]), 1.0941552584);
    expect(r.sections[0].note).toMatch(/keep 2 components/); // sum(pc$sdev^2 > 1) = 2
    const l = sec(r, "Loadings");
    close(num(row(l, "Dose")[0]), 0.70941695899);
    close(num(row(l, "Age")[1]), 0.9406562007); // R gives -0.9407; Finch makes the largest weight positive
    const sc = sec(r, "Scores");
    close(num(row(sc, "Row 1")[0]), 0.5177559035);
    close(num(row(sc, "Row 2")[1]), -1.797020912);
    expect(e.table!.headers).toContain("Parallel analysis: 95th percentile");
  });
});

describe("partial correlation", () => {
  // rx <- resid(lm(dose ~ age)); ry <- resid(lm(y ~ age)); r <- cor(rx, ry); t = r * sqrt(37 / (1 - r^2))
  it("matches the residual method", () => {
    const r = run("partialcorr", cohort(), { a: 1, b: 3, xVars: [0] });
    const s = sec(r, "Partial correlation");
    close(num(kv(s, "Partial r")), 0.6901904409);
    expect(kv(s, "t, df")).toBe("t = 5.802, df = 37");
    const [lo, hi] = ci(kv(s, "95% confidence interval"));
    close(lo, 0.4789791778); // tanh(atanh(r) ± qnorm(.975) / sqrt(n - 4))
    close(hi, 0.8258621015);
    expect(s.reportSentence).toMatch(/After controlling for Age, Dose and Y were significantly correlated \(partial r = 0\.69/);
  });
});

describe("smoothing, derivative and integral", () => {
  const xs2 = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  const ys2 = [1.2, 1.9, 3.1, 4.8, 6.2, 6.9, 7.1, 6.8, 5.9, 4.6, 3.8, 3.1];
  const t = xyTable(xs2, [[ys2]]);
  const values = (r: ResultSheet) => sec(r, "A").table!.rows.map((x) => parseFloat(x[1]));
  it("LOWESS matches R lowess and gives an overlay curve", () => {
    const r = run("smoothing", t, { smoothMethod: "lowess", span: 0.5 });
    const v = values(r);
    // lowess(xs2, ys2, f = 0.5)$y
    close(v[0], 0.9590252822);
    close(v[6], 6.758788646);
    close(v[11], 2.9859552655);
    expect(r.curves).toHaveLength(1);
    close(r.curves[0].predict(0.5), (0.9590252822 + 2.1406053298) / 2);
  });
  it("smoothing spline at 5 df matches smooth.spline", () => {
    const v = values(run("smoothing", t, { smoothMethod: "spline", splineDf: 5 }));
    // predict(smooth.spline(xs2, ys2, df = 5), xs2)$y
    close(v[0], 1.000294398, 2e-3);
    close(v[6], 6.979357978, 2e-3);
  });
  it("moving average, derivative and cumulative integral", () => {
    // stats::filter(ys2, rep(1/3, 3), sides = 2): NA, 2.0667, 3.2667, ..., NA
    const ma = values(run("smoothing", t, { smoothMethod: "movingAverage", window: 3 }));
    expect(ma).toHaveLength(10);
    close(ma[0], 2.066666667);
    // central differences: c(y[2]-y[1], (y[3:12]-y[1:10])/2, y[12]-y[11])
    const d = values(run("smoothing", t, { smoothMethod: "none", calculus: "derivative" }));
    expect(d.map((x) => Math.round(x * 100) / 100)).toEqual([0.7, 0.95, 1.45, 1.55, 1.05, 0.45, -0.05, -0.6, -1.1, -1.05, -0.75, -0.7]);
    // cumsum(c(0, (head(y, -1) + tail(y, -1)) / 2))
    const r = run("smoothing", t, { smoothMethod: "none", calculus: "integral" });
    expect(values(r)[11]).toBe(53.25);
    expect(r.sections[0].reportSentence).toMatch(/reached 53\.25 at X = 11/);
  });
});

describe("option panels render", () => {
  it("every option panel renders without errors", async () => {
    const React = await import("react");
    const { renderToString } = await import("react-dom/server");
    const M = await import("../../lib/analyses/models");
    const set = () => {};
    const html = (el: React.ReactElement) => renderToString(el);
    expect(html(React.createElement(M.NonlinFitOptions, { t: doseResp(), opts: { model: "competitive_ki" }, set }))).toContain("Fixed (required)");
    expect(html(React.createElement(M.NonlinFitOptions, { t: doseResp(), opts: { useEquation: true, equation: "Y = A*(X" }, set }))).toContain("^");
    expect(html(React.createElement(M.LinregOptions, { t: lines(), opts: { lineThrough: "point" }, set }))).toContain("X of the point");
    expect(html(React.createElement(M.MultivarModelOptions, { type: "multreg", t: cohort(), opts: { yVar: 3, xVars: [0, 1, 2] }, set }))).toContain("Age × Dose");
    for (const info of M.MODELS_ANALYSES) {
      const t = info.kinds[0] === "xy" ? lines() : info.kinds[0] === "column" ? colTable("column", { A: [1, 2], B: [2, 3] }) : cohort();
      expect(html(React.createElement(info.Options!, { t, opts: info.defaults(t), set })).length).toBeGreaterThan(20);
    }
  });
});
