import { describe, expect, it } from "vitest";
import ref from "./reference_extras.json";
import { adjustP, andersonDarling, areaUnderCurve, dagostinoPearson, gamesHowell, grubbs, histogram, lilliefors, rout, shapiroWilk } from "../extras";

const R = ref as any;
const close = (a: number, b: number, tol = 1e-6) => expect(Math.abs(a - b)).toBeLessThanOrEqual(tol * Math.max(1, Math.abs(b)));

describe("normality tests vs R / SciPy", () => {
  for (const k of ["a", "b", "c", "d", "e"]) {
    const s = R[k];
    it(`Shapiro-Wilk ${k}`, () => {
      const r = shapiroWilk(s.x);
      close(r.W, s.W, 1e-6);
      close(r.p, s.p, 1e-4);
    });
    if (s.x.length >= 5)
      it(`Lilliefors ${k}`, () => {
        const r = lilliefors(s.x);
        close(r.D, s.D, 1e-9);
        if (s.Dp !== undefined) close(r.p, s.Dp, 2e-3);
      });
    if (s.x.length >= 8) {
      it(`D'Agostino ${k}`, () => {
        const r = dagostinoPearson(s.x);
        close(r.K2, s.K2, 1e-8);
        close(r.p, s.K2p, 1e-6);
      });
      it(`Anderson-Darling ${k}`, () => close(andersonDarling(s.x).A2, s.A, 1e-8));
    }
  }
});

describe("multiple comparisons", () => {
  it("BH / BY / Holm adjustments match R p.adjust", () => {
    const p = R.padj.p;
    adjustP(p, "bh").forEach((v: number, i: number) => close(v, R.padj.BH[i], 1e-12));
    adjustP(p, "by").forEach((v: number, i: number) => close(v, R.padj.BY[i], 1e-12));
    // Holm-Šídák is slightly less conservative than Holm-Bonferroni
    adjustP(p, "holm").forEach((v: number, i: number) => expect(v).toBeLessThanOrEqual(R.padj.holm[i] + 1e-12));
  });
  it("Games-Howell matches rstatix", () => {
    const a = R.a.x;
    const b = R.c.x.slice(0, 15);
    const c = R.b.x.slice(0, 9);
    const g = gamesHowell([a, b, c], ["A", "B", "C"]);
    g.forEach((x, i) => {
      close(x.pAdjusted, R.gh.p[i], 2e-3);
      close(-x.meanDiff, R.gh.est[i], 1e-9);
    });
  });
});

describe("outliers, AUC, histograms", () => {
  const data = [9.8, 10.1, 10.4, 9.9, 10.0, 10.2, 9.7, 10.3, 15.5];
  it("Grubbs flags the obvious outlier", () => {
    const r = grubbs(data);
    expect(r.outliers).toEqual([8]);
    expect(r.cleaned.length).toBe(8);
  });
  it("ROUT flags the obvious outlier and nothing else", () => {
    expect(rout(data, 1).outliers).toEqual([8]);
    expect(rout(data.slice(0, 8), 1).outliers).toEqual([]);
  });
  it("AUC by trapezoids with baseline and peaks", () => {
    const r = areaUnderCurve([{ x: 0, y: 0 }, { x: 1, y: 2 }, { x: 2, y: 0 }, { x: 3, y: -2 }, { x: 4, y: 0 }]);
    close(r.total, 0);
    close(r.positive, 2);
    close(r.negative, -2);
    expect(r.peaks.length).toBe(1);
    close(r.peaks[0].peakY, 2);
  });
  it("histogram counts all values", () => {
    const h = histogram([[1, 2, 2, 3, 7], [4, 5]], 2);
    expect(h.counts[0].reduce((a, b) => a + b)).toBe(5);
    expect(h.counts[1].reduce((a, b) => a + b)).toBe(2);
    expect(h.start).toBe(0);
  });
});
