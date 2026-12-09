import { describe, expect, it } from "vitest";
import { buildSample } from "../../lib/samples";
import { planFromResult } from "../../lib/plan";
import type { AnalysisSpec } from "../../types";

const plan = (sid: Parameters<typeof buildSample>[0], type: AnalysisSpec["type"], options: AnalysisSpec["options"]) => {
  const p = buildSample(sid);
  const t = p.tables[0];
  return planFromResult({ id: "a", name: "a", tableId: t.id, type, options }, t)!;
};

describe("plan the next experiment from a result", () => {
  // R: ceiling(power.t.test(delta = 6.609, sd = 5.452336, power = .8, type = "paired")$n) = 8
  it("paired t test: mean and SD of the differences", () => {
    const r = plan("paired", "ttest", { a: 0, b: 1, paired: true });
    expect(r.spec.design).toBe("paired");
    expect(r.spec.effect).toBeCloseTo(6.609, 3);
    expect(r.spec.sd).toBeCloseTo(5.4523, 3);
    expect(r.shrink[0].n).toBe(8);
  });
  // R: power.t.test(delta = 52.75, sd = 168.2442, power = .8) → 161; at half the effect → 640
  it("unpaired t test: pooled SD, and smaller effects need more subjects", () => {
    const r = plan("groups", "ttest", { a: 0, b: 1 });
    expect(r.shrink.map((x) => x.n)).toEqual([161, 285, 640]);
  });
  // R: power.anova.test(groups = 3, between.var = 105.563^2, within.var = 139.703^2, power = .8) → 10
  it("one-way ANOVA: SD of the group means and within-group SD", () => {
    const r = plan("groups", "oneway", {});
    expect(r.spec.groups).toBe(3);
    expect(r.shrink[0].n).toBe(10);
  });
  it("2×2 table: the two proportions; survival: the hazard ratio", () => {
    const c = plan("counts", "contingency", {});
    expect(c.spec.p1).toBeCloseTo(29 / 50, 6);
    expect(c.spec.effect).toBeCloseTo(17 / 50, 6);
    const s = plan("survival", "survival", {});
    expect(s.spec.design).toBe("logrank");
    expect(s.spec.effect).toBeGreaterThan(0);
    expect(s.spec.effect).toBeLessThan(1);
  });
  it("has no plan for analyses without one effect", () => {
    const p = buildSample("cohort");
    expect(planFromResult({ id: "a", name: "a", tableId: p.tables[0].id, type: "pca", options: {} }, p.tables[0])).toBeNull();
  });
});
