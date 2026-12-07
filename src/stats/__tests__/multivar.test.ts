import { describe, expect, it } from "vitest";
import ref from "./reference_multivar.json";
import { correlationMatrix, coxRegression, logisticRegression, multipleLinearRegression } from "..";

const d = ref.data;
const X = d.age.map((_, i) => [d.age[i], d.dose[i], d.sex[i]]);
const close = (a: number, b: number, rel = 1e-6) => expect(Math.abs(a - b)).toBeLessThanOrEqual(rel * Math.max(1, Math.abs(b)));

describe("multiple variable models match R", () => {
  it("multiple linear regression = lm()", () => {
    const r = multipleLinearRegression(d.y, X, ["age", "dose", "sex"]);
    r.coefs.forEach((c, j) => {
      close(c.estimate, ref.lm.coef[j]);
      close(c.se, ref.lm.se[j]);
      close(c.stat, ref.lm.t[j]);
      close(c.p, ref.lm.p[j], 1e-5);
      close(c.ci[0], ref.lm.lo[j]);
      close(c.ci[1], ref.lm.hi[j]);
    });
    close(r.r2, ref.lm.r2);
    close(r.adjR2, ref.lm.adjr2);
    close(r.sigma, ref.lm.sigma);
    close(r.f, ref.lm.f);
    close(r.pF, ref.lm.pf, 1e-5);
    r.vif.forEach((v, j) => close(v, ref.lm.vif[j]));
  });
  it("logistic regression = glm(binomial)", () => {
    const r = logisticRegression(d.resp, X, ["age", "dose", "sex"]);
    expect(r.converged).toBe(true);
    r.coefs.forEach((c, j) => {
      close(c.estimate, ref.glm.coef[j], 1e-5);
      close(c.se, ref.glm.se[j], 1e-5);
      close(c.stat, ref.glm.z[j], 1e-5);
      close(c.p, ref.glm.p[j], 1e-5);
    });
    close(r.deviance, ref.glm.dev);
    close(r.nullDeviance, ref.glm.nulldev);
    close(r.aic, ref.glm.aic);
  });
  it("Cox regression with several covariates = coxph()", () => {
    const r = coxRegression(d.time, d.event, X);
    r.coef.forEach((b, j) => {
      close(b, ref.cox.coef[j], 1e-5);
      close(r.se[j], ref.cox.se[j], 1e-5);
      close(r.p[j], ref.cox.p[j], 1e-4);
    });
    close(r.lr.chi2, ref.cox.lr, 1e-4);
    close(r.wald.chi2, ref.cox.wald, 1e-2);
    close(r.score.chi2, ref.cox.score, 1e-4);
  });
  it("correlation matrix = cor.test()", () => {
    const m = correlationMatrix([d.age, d.y]);
    close(m.r[0][1], ref.cor.r);
    close(m.p[0][1], ref.cor.p, 1e-5);
    const s = correlationMatrix([d.dose, d.y], "spearman");
    close(s.r[0][1], ref.cor.rs);
    close(s.p[0][1], ref.cor.ps, 1e-4);
  });
});
