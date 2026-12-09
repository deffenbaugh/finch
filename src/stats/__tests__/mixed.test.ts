import { describe, expect, it } from "vitest";
import ref from "./reference_mixed.json";
import { mixedOneFactor, mixedTwoFactor } from "../mixed";
import { coxRegression, rocCurve } from "../coxroc";
import { extraSSFTest, fitCurve } from "../nonlinear";

const R = ref as any;
const close = (a: number, b: number, tol = 1e-4) => expect(Math.abs(a - b)).toBeLessThanOrEqual(tol * Math.max(1, Math.abs(b)));

describe("mixed models vs lmerTest", () => {
  it("nested one-way (random subject intercept), Satterthwaite F and contrast", () => {
    const d = R.nested;
    const r = mixedOneFactor(d.y, d.g, d.s, 3);
    close(r.fit.sigma2, d.sigma2, 1e-4);
    close(r.fit.tau2, d.tau2, 1e-3);
    close(r.test.f, d.F, 1e-4);
    close(r.test.dfd, d.dfd, 1e-6);
    close(r.test.p, d.p, 1e-6);
    const c = r.fit.contrast([0, 1, -1]);
    close(c.estimate, d.est, 1e-5);
    close(c.se, d.se, 1e-4);
    close(c.df, d.df, 1e-6);
  });
  it("two-way repeated measures with missing values", () => {
    const d = R.rm;
    const r = mixedTwoFactor(d.y, d.g, d.t, d.s, 2, 5);
    close(r.fit.sigma2, d.sigma2, 1e-4);
    close(r.fit.tau2, d.tau2, 1e-3);
    const get = (name: string) => r.rows.find((x) => x.source === name)!;
    // R order: gf, tf, gf:tf
    close(get("Row factor").f, d.F[0], 1e-4);
    close(get("Row factor").dfd, d.dfd[0], 1e-6);
    close(get("Column factor").f, d.F[1], 1e-4);
    close(get("Column factor").dfd, d.dfd[1], 1e-6);
    close(get("Interaction").f, d.F[2], 1e-4);
    close(get("Interaction").p, d.p[2], 1e-6);
  });
});

describe("Cox, ROC, model comparison", () => {
  it("Cox regression matches survival::coxph (Efron)", () => {
    const d = R.cox;
    const levels = [...new Set<number>(d.grp)].sort();
    const z = d.grp.map((g: number) => levels.slice(1).map((l) => (g === l ? 1 : 0)));
    const r = coxRegression(d.time, d.event, z);
    r.coef.forEach((b, i) => close(b, d.coef[i], 1e-6));
    r.se.forEach((s, i) => close(s, d.se[i], 1e-5));
    close(r.lr.chi2, d.lr, 1e-6);
    expect(Math.abs(r.wald.chi2 - d.wald)).toBeLessThan(0.005); // R reports the Wald statistic rounded to 2 decimals
    close(r.score.chi2, d.score, 1e-5);
  });
  it("ROC AUC matches pROC", () => {
    close(rocCurve(R.roc.ctrl, R.roc.pat).auc, R.roc.auc, 1e-12);
  });
  it("extra sum-of-squares F test matches anova(nls)", () => {
    const d = R.nls;
    const f4 = fitCurve("log_agonist_4pl", d.x, d.y);
    const f3 = fitCurve("log_agonist_3pl", d.x, d.y);
    close(f4.ssRes, d.ss4, 1e-6);
    close(f3.ssRes, d.ss3, 1e-6);
    const t = extraSSFTest(f3.ssRes, f3.df, f4.ssRes, f4.df);
    close(t.f, d.F, 1e-5);
    close(t.p, d.p, 1e-5);
  });
});

import rm from "./reference_rm.json";
describe("complete-data repeated measures", () => {
  it("mixed model equals classical two-way RM ANOVA (aov with Error strata)", () => {
    const d = rm as any;
    const r = mixedTwoFactor(d.y, d.g, d.t, d.s, 2, 4);
    const get = (n: string) => r.rows.find((x) => x.source === n)!;
    close(get("Row factor").f, d.Fg, 1e-5);
    close(get("Row factor").dfd, d.dfg, 1e-7);
    close(get("Column factor").f, d.Ft, 1e-5);
    close(get("Column factor").dfd, d.dfw, 1e-7);
    close(get("Interaction").f, d.Fi, 1e-5);
  });
});
