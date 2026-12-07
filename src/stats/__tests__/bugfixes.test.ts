/** Regression tests for bugs found in the December 2026 review (reference values from R). */
import { describe, it, expect } from "vitest";
import { mannWhitney } from "../nonparametric";
import { tTwoTailed, fSf, chi2Sf } from "../distributions";

describe("P values", () => {
  it("uncomputable statistics give no P value", () => {
    expect(tTwoTailed(NaN, 4)).toBeNaN();
    expect(fSf(NaN, 2, 6)).toBeNaN();
    expect(chi2Sf(NaN, 1)).toBeNaN();
    expect(tTwoTailed(1, 0)).toBeNaN();
  });
  it("Mann-Whitney one-tailed 'greater' means B > A (R: wilcox.test(b, a, 'greater'))", () => {
    const a = [1, 2, 3, 4, 5];
    const b = [11, 12, 13, 14, 15];
    expect(mannWhitney(a, b, { tails: "greater" }).p).toBeCloseTo(0.003968254, 6);
    expect(mannWhitney(a, b, { tails: "less" }).p).toBeGreaterThan(0.99);
    const A = [1.1, 2.3, 3.1, 4.8, 5.2, 6.6, 7.1, 8.4, 9.9, 10.2, 11.5, 12.1, 13.3, 14.2, 15.8, 16.1, 17.4, 18.2, 19.9, 20.5, 21.1, 22.3, 23.4, 24.1, 25.6, 26.2, 27.7, 28.1, 29.5, 30.3, 31.4, 32.6];
    const B = A.map((v) => v + 3.3);
    expect(mannWhitney(A, B, { tails: "greater", exact: false }).p).toBeCloseTo(0.0929834, 5);
  });
});

import { twoWayAnova } from "../anova";
describe("two-way ANOVA", () => {
  // R: options(contrasts = c("contr.sum", "contr.poly")); car::Anova(lm(y ~ r * c), type = 3)
  const cells = [
    [[3, 5, 4], [6, 8, 7]],
    [[2, 3, 4], [9, 8, 10, 5]],
  ];
  it("matches R type III for unbalanced cells", () => {
    const r = twoWayAnova(cells);
    expect(r.columnFactor.ss).toBeCloseTo(51.2, 6);
    expect(r.interaction.ss).toBeCloseTo(3.2, 6);
    expect(r.rowFactor.ss).toBeCloseTo(0, 6);
    expect(r.residual.ss).toBeCloseTo(20, 6);
    expect(r.dfResidual).toBe(9);
    expect(r.columnFactor.p).toBeCloseTo(0.0009737, 6);
  });
  it("an all-empty row does not change degrees of freedom", () => {
    const r = twoWayAnova([...cells, [[], []]]);
    expect(r.rowFactor.df).toBe(1);
    expect(r.interaction.df).toBe(1);
    expect(r.dfResidual).toBe(9);
  });
  it("column-mean comparisons use least-squares means (t² equals the type III F)", () => {
    const r = twoWayAnova(cells, { compare: "columnMeans", postHoc: "bonferroni" });
    expect(Math.abs(r.comparisons[0].meanDiff)).toBeCloseTo(4, 6); // (4+3)/2 vs (7+8)/2
    expect(r.comparisons[0].statistic ** 2).toBeCloseTo(23.04, 4);
  });
});

import { buildAxis, formatTick, valueLabel } from "../../graph/scales";
import { defaultAxis } from "../../lib/factory";
import { histogram } from "../extras";
describe("graph axes and labels", () => {
  const ax = defaultAxis("Y");
  it("an automatic log axis with zeros starts near the smallest positive value", () => {
    const a = buildAxis({ ...ax, scale: "log10" }, 0, 50, 200, true, { minPositive: 0.02 });
    expect(a.domain[0]).toBeCloseTo(0.01, 10);
  });
  it("manual min greater than max is swapped", () => {
    const a = buildAxis({ ...ax, auto: false, min: 10, max: 0 }, 0, 5, 200, true);
    expect(a.domain).toEqual([0, 10]);
  });
  it("decimal labels show every tick exactly", () => {
    expect([0, 0.25, 0.5, 0.75].map((v) => formatTick(v, { ...ax, numberFormat: "decimal", decimals: null }, [0, 0.25, 0.5, 0.75]))).toEqual(["0.00", "0.25", "0.50", "0.75"]);
  });
  it("value labels use 3 significant digits", () => {
    expect(valueLabel(0.123456789, ax)).toBe("0.123");
    expect(valueLabel(12345.678, ax)).toBe("12300");
  });
  it("a tiny bin width does not create millions of bins", () => {
    const h = histogram([[0, 1e6]], 1e-6);
    expect(h.centers.length).toBeLessThanOrEqual(2001);
  });
});

import { kaplanMeier } from "../survival";
describe("Kaplan-Meier median", () => {
  it("survival exactly 0.5 gives the midpoint to the next event (R survfit)", () => {
    const s = (t: number[], e: number[]) => kaplanMeier(t.map((time, i) => ({ time, event: e[i] as 0 | 1 }))).median;
    expect(s([1, 2, 3, 4], [1, 1, 1, 1])).toBe(2.5);
    expect(s([1, 2, 3, 4, 5, 6], [1, 1, 1, 0, 1, 1])).toBe(4);
  });
});
