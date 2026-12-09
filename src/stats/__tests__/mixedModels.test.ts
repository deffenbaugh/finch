import { describe, expect, it } from "vitest";
import ref from "./reference-mixed.json";
import { fitGlmm, fitLmm, type MixedData } from "../mixedModels";

const close = (a: number, b: number, rel = 2e-3, abs = 1e-4) => expect(Math.abs(a - b), `${a} vs ${b}`).toBeLessThanOrEqual(rel * Math.abs(b) + abs);
const dummies = (x: string[], levels: string[]) => levels.slice(1).map((l) => x.map((v) => (v === l ? 1 : 0)));
const levelsOf = (x: string[]) => [...new Set(x)].sort();

function design(cols: number[][], z: number[][], y: number[], cluster: string[], names: string[]): MixedData {
  return { y, X: y.map((_, i) => [1, ...cols.map((c) => c[i])]), Z: y.map((_, i) => [1, ...z.map((c) => c[i])]), cluster, names };
}

describe("linear mixed models (lme4 / lmerTest)", () => {
  it("random intercept and slope: sleepstudy", () => {
    const r = ref.sleep;
    const d = r.data;
    const f = fitLmm(design([d.days], [d.days], d.y, d.subject, ["(Intercept)", "Days"]));
    close(f.deviance, r.reml, 1e-6);
    r.fixed.est.forEach((v, i) => close(f.fixed[i].estimate, v, 1e-5));
    r.fixed.se.forEach((v, i) => close(f.fixed[i].se, v));
    r.fixed.df!.forEach((v, i) => close(f.fixed[i].df, v));
    r.fixed.p.forEach((v, i) => close(f.fixed[i].p, v, 5e-3, 1e-8));
    // variances: intercept, slope, covariance, residual
    close(f.G[0][0], r.vc.vcov[0]);
    close(f.G[1][1], r.vc.vcov[1]);
    close(f.G[0][1], r.vc.vcov[2]);
    close(f.sigma2, r.vc.vcov[3]);
  });

  it("a 3-level factor with Satterthwaite F test", () => {
    const r = ref.phase;
    const d = ref.sleep.data;
    const phase = d.days.map((x) => (x < 3 ? "a" : x < 6 ? "b" : "c"));
    const f = fitLmm(design(dummies(phase, ["a", "b", "c"]), [], d.y, d.subject, r.fixed.names));
    close(f.deviance, r.reml, 1e-6);
    r.fixed.se.forEach((v, i) => close(f.fixed[i].se, v));
    r.fixed.df!.forEach((v, i) => close(f.fixed[i].df, v));
    const t = f.test([
      [0, 1, 0],
      [0, 0, 1],
    ]);
    close(t.stat, r.F);
    expect(t.dfn).toBe(r.dfn);
    close(t.dfd, r.dfd);
  });
});

// R was run with glmerControl(tolPwrss = 1e-12): with its default inner tolerance glmer stops the
// conditional-mode iterations early, which moves −2 log L by ~5e-4 and the SEs by up to 1%; Finch iterates
// to convergence and matches the tight-tolerance fit (reference-mixed.R writes reference-mixed.json).
describe("generalized linear mixed models (glmer, Laplace)", () => {
  it("logistic random intercept: cbpp", () => {
    const r = ref.cbpp;
    const d = r.data;
    const f = fitGlmm("binomial", design(dummies(d.period, levelsOf(d.period)), [], d.y, d.herd, r.fixed.names));
    close(f.deviance, r.m2ll, 1e-6);
    close(f.aic, r.aic, 1e-6);
    r.fixed.est.forEach((v, i) => close(f.fixed[i].estimate, v));
    r.fixed.se.forEach((v, i) => close(f.fixed[i].se, v));
    r.fixed.p.forEach((v, i) => close(f.fixed[i].p, v, 5e-3, 1e-8));
    close(f.G[0][0], r.vc.vcov as unknown as number);
  });

  it("Poisson random intercept: grouseticks", () => {
    const r = ref.grouse;
    const d = r.data;
    const f = fitGlmm("poisson", design([...dummies(d.year, levelsOf(d.year)), d.h], [], d.y, d.brood, r.fixed.names));
    close(f.deviance, r.m2ll, 1e-6);
    r.fixed.est.forEach((v, i) => close(f.fixed[i].estimate, v));
    r.fixed.se.forEach((v, i) => close(f.fixed[i].se, v));
    close(f.G[0][0], r.vc.vcov as unknown as number);
  });

  it("Poisson random slope", () => {
    const r = ref.pslope;
    const d = r.data;
    const f = fitGlmm("poisson", design([d.t], [d.t], d.y, d.s, r.fixed.names));
    close(f.deviance, r.m2ll, 1e-6);
    r.fixed.est.forEach((v, i) => close(f.fixed[i].estimate, v));
    r.fixed.se.forEach((v, i) => close(f.fixed[i].se, v, 5e-3));
    close(f.G[0][0], r.vc.vcov[0], 5e-3);
    close(f.G[1][1], r.vc.vcov[1], 5e-3);
  });
});
