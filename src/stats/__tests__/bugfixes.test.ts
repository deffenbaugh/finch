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

// ------------------------------------------------------------------ analyses (src/lib/analyses.ts)
import type { AnalysisOptions, AnalysisType, DataTable, EntryMode, TableKind } from "../../types";
import { newTable } from "../../lib/factory";
import { analysisInfo, bracketLabel, formatP, parseUnknowns, runAnalysis } from "../../lib/analyses";
import { tukeyDistribution } from "../tukeyFast";
import { bkyAdjust } from "../extras";
import { bkyAdjustFast } from "../fdrFast";

/** Table from cols[dataSet][subcolumn][row]; data sets are titled A, B, C… */
function table(kind: TableKind, cols: (number | null)[][][], opts: { entryMode?: EntryMode; x?: (number | null)[]; rowTitles?: string[] } = {}): DataTable {
  const nRows = Math.max(1, ...cols.flatMap((d) => d.map((s) => s.length)), opts.x?.length ?? 0, opts.rowTitles?.length ?? 0);
  const t = newTable(kind, { datasets: cols.length, rows: nRows, entryMode: opts.entryMode, replicates: Math.max(1, ...cols.map((d) => d.length)) });
  if (kind === "column" || kind === "multivar") t.replicates = 1;
  cols.forEach((d, i) => {
    t.datasets[i].title = String.fromCharCode(65 + i);
    t.datasets[i].values.forEach((col, s) => {
      for (let r = 0; r < nRows; r++) col[r] = d[s]?.[r] ?? null;
    });
  });
  if (opts.x) for (let r = 0; r < nRows; r++) t.x[r] = opts.x[r] ?? null;
  if (opts.rowTitles) t.rowTitles = [...opts.rowTitles];
  return t;
}
const analyze = (type: AnalysisType, t: DataTable, options: AnalysisOptions = {}) =>
  runAnalysis({ id: "a", name: type, tableId: t.id, type, options: { ...analysisInfo(type).defaults(t), ...options } }, t);
/** Value(s) of a result row with this label (rows or table rows). */
const cellOf = (r: ReturnType<typeof analyze>, label: string | RegExp) => {
  for (const s of r.sections) {
    for (const rr of s.rows ?? []) if (typeof label === "string" ? rr[0] === label : label.test(rr[0])) return rr.slice(1);
    for (const rr of s.table?.rows ?? []) if (typeof label === "string" ? rr[0] === label : label.test(rr[0])) return rr.slice(1);
  }
  return undefined;
};

describe("contingency tables (rows = outcomes, columns = groups)", () => {
  it("relative risk compares the groups (columns)", () => {
    // R: a<-10;b<-90;c<-20;d<-80   (group A: 10 of 100 with outcome 1; group B: 20 of 100)
    //    rr <- (a/(a+b))/(c/(c+d)); se <- sqrt(1/a-1/(a+b)+1/c-1/(c+d)); exp(log(rr)+c(-1,1)*qnorm(.975)*se)
    //    → 0.5 (0.2466408 to 1.01362); odds ratio a*d/(b*c) = 0.4444444, Woolf CI 0.1964039 to 1.005738
    //    fisher.test(matrix(c(10,20,90,80),2,byrow=TRUE))$p.value = 0.07342759
    const r = analyze("contingency", table("contingency", [[[10, 90]], [[20, 80]]]));
    expect(cellOf(r, /^Relative risk of Outcome 1: A vs\. B/)).toEqual(["0.5", "0.2466 to 1.014"]);
    expect(cellOf(r, /^Odds ratio of Outcome 1: A vs\. B/)).toEqual(["0.4444", "0.1964 to 1.006"]);
    expect(cellOf(r, "P value")).toEqual(["0.0734"]);
  });
  it("negative or fractional counts are rejected", () => {
    expect(analyze("contingency", table("contingency", [[[3.5, 2]], [[1, 4]]])).error).toMatch(/whole numbers/);
    expect(analyze("contingency", table("contingency", [[[3, 2]], [[-1, 4]]])).error).toMatch(/whole numbers/);
  });
  it("Fisher brackets use the data sets actually compared", () => {
    const r = analyze("contingency", table("contingency", [[[0, 0]], [[5, 4]], [[3, 6]]]));
    expect(r.brackets.map((b) => [b.keyA, b.keyB])).toEqual([["1", "2"]]);
  });
});

describe("analysis input checks", () => {
  it("curve fitting on mean/SD/N data leaves out excluded X values", () => {
    const xs = [0, 1, 2, 3, 4, 5, 6];
    const ys = xs.map((x) => 2 * x + 1);
    ys[6] = 1000;
    const t = table("xy", [[ys, ys.map(() => 1), ys.map(() => 3)]], { entryMode: "meanSdN", x: xs });
    t.excluded = ["-1:0:6"];
    expect(cellOf(analyze("nonlin", t, { model: "straight_line" as never }), "Number of points analyzed")).toEqual(["6"]);
  });
  it("Friedman and other analyses with no data sets give a message instead of hanging", () => {
    const t = table("column", [[[1, 2, 3]], [[4, 5, 6]], [[7, 8, 9]]]);
    expect(analyze("friedman", t, { datasets: [] }).error).toMatch(/No data sets are selected/);
    expect(analyze("friedman", t, { datasets: [0] }).error).toMatch(/at least two data sets/);
    expect(analyze("friedman", table("column", [[[]], [[]]])).error).toBeTruthy();
    for (const type of ["descriptive", "oneway", "kruskal", "normality", "outliers", "freqdist", "onesample"] as const) expect(analyze(type, t, { datasets: [] }).error).toBeTruthy();
  });
  it("t tests: same data set twice, or a data set without numbers", () => {
    const t = table("column", [[[1, 2, 3]], [[4, 5, 6]], [[NaN, NaN]]]);
    expect(analyze("ttest", t, { a: 0, b: 0 }).error).toMatch(/two different data sets/);
    expect(analyze("ttest", t, { a: 0, b: 2 }).error).toBe("Data set C has no values.");
  });
  it("a blank N in summary entry is reported, not treated as N = 1", () => {
    const t = table("column", [[[10], [2], [null]], [[14], [2], [5]]], { entryMode: "meanSdN" });
    expect(analyze("ttest", t).error).toMatch(/N is missing for data set A/);
  });
  it("descriptive statistics of a grouped mean/SD/N table report every row", () => {
    const t = table("grouped", [[[10, 20], [1, 2], [5, 5]], [[11, 21], [1, 2], [5, 5]]], { entryMode: "meanSdN" });
    const r = analyze("descriptive", t);
    expect(r.sections[0].table!.headers).toEqual(["", "A: Row 1", "A: Row 2", "B: Row 1", "B: Row 2"]);
    expect(cellOf(r, "Mean")).toEqual(["10", "20", "11", "21"]);
  });
  it("Dunnett with a control that is not analyzed says which control was used", () => {
    const t = table("column", [[[1, 2, 3]], [[4, 5, 6]], [[7, 8, 9]]]);
    const r = analyze("oneway", t, { postHoc: "dunnett", control: 2, datasets: [0, 1] });
    expect(r.sections.find((s) => s.title.startsWith("Dunnett"))?.note).toMatch(/chosen control \(C\).*A was used/);
  });
  it("survival rows with other event codes or negative times are skipped with a note", () => {
    const t = table("survival", [[[1, 2, 0, 1]], [[1, 0, 1, 1]]], { x: [5, 10, -7, 12] });
    const r = analyze("survival", t);
    expect(cellOf(r, "Number of subjects")).toEqual(["2", "3"]);
    expect(r.sections.find((s) => s.title === "Note")?.note).toMatch(/^3 rows were skipped \(event code not 0 or 1, or negative time\)/);
  });
  it("interpolation unknowns ignore blanks and text", () => {
    expect(parseUnknowns(" 50, 25, ")).toEqual([50, 25]);
    expect(parseUnknowns("50; 0 ,, abc 1e2")).toEqual([50, 0, 100]);
  });
  it("new analyses include data sets added later", () => {
    const t = table("column", [[[1, 2, 3]], [[4, 5, 6]]]);
    expect(analysisInfo("oneway").defaults(t).datasets).toBeUndefined();
    const spec = { id: "a", name: "x", tableId: t.id, type: "descriptive" as const, options: analysisInfo("descriptive").defaults(t) };
    const t2 = table("column", [[[1, 2, 3]], [[4, 5, 6]], [[7, 8, 9]]]);
    expect(runAnalysis(spec, t2).sections[0].table!.headers).toEqual(["", "A", "B", "C"]);
  });
  it("two-way ANOVA with one value per cell notes the additive model", () => {
    // R: anova(lm(y ~ r + c, data.frame(y=c(1,2,3,2,4,7), r=factor(c(1,2,3,1,2,3)), c=factor(c(1,1,1,2,2,2)))))
    //    r: P = 0.15909; c: P = 0.11808
    const r = analyze("twoway", table("grouped", [[[1, 2, 3]], [[2, 4, 7]]]));
    expect(r.sections[0].note).toBe("No replicates: interaction not tested (additive model).");
    expect(r.sections[0].table!.rows.map((x) => x[2])).toEqual(["0.1591", "0.1181"]);
  });
  it("Spearman results say how the P value was computed", () => {
    const r = analyze("correlation", table("column", [[[1, 2, 3, 4, 5]], [[2, 1, 4, 3, 5]]]), { method: "spearman" });
    expect(cellOf(r, "P value method")).toEqual(["Exact"]);
  });
});

describe("P value display", () => {
  it("a P value below a threshold is never rounded up to it", () => {
    expect(formatP(0.04996)).toBe("0.04996");
    expect(formatP(0.049999)).toBe("0.049999");
    expect(formatP(0.0099996)).toBe("0.0099996");
    expect(formatP(0.05)).toBe("0.0500");
    expect(formatP(0.012345)).toBe("0.0123");
    expect(bracketLabel(0.04996, "exact")).toBe("P = 0.04996");
    expect(bracketLabel(0.00099999, "exact")).toBe("P = 0.00099999");
    expect(bracketLabel(0.0005, "exact")).toBe("P = 0.00050");
  });
});

describe("two-way repeated measures", () => {
  // groups A and B, 3 subjects each (subcolumns), 4 time points (rows); the subject variance estimate is ~0
  const Y1 = [[10, 14, 9, 12], [13, 9, 12, 10], [11, 12, 13, 9]];
  const Y2 = [[12, 15, 11, 14], [15, 11, 13, 13], [13, 14, 15, 11]];
  it("complete data match the classical split-plot ANOVA with Geisser-Greenhouse correction", () => {
    // R: d <- long format of Y1/Y2 with factors g, time, s
    //    summary(aov(y ~ g*time + Error(s/time), data = d))
    //      g: F = 264.5 (1, 4) P = 8.3643e-05;  time: F = 0.24556 (3, 12) P = 0.8629;  g:time: F = 0.03254 (3, 12) P = 0.9917
    //    car::Anova(lm(wide ~ grp), idata = data.frame(time = factor(1:4)), idesign = ~time)
    //      GG eps = 0.5656428; Pr(>F[GG]) time 0.7551589, grp:time 0.9513520
    const r = analyze("twoway", table("grouped", [Y1, Y2]), { repeated: true });
    expect(r.title).toBe("Two-way repeated-measures ANOVA");
    expect(r.sections[0].table!.rows).toEqual([
      ["Row factor × Column factor", "0.03254 (3, 12)", "0.9917", "ns", "No", "0.9514"],
      ["Row factor (repeated)", "0.2456 (3, 12)", "0.8629", "ns", "No", "0.7552"],
      ["Column factor (between subjects)", "264.5 (1, 4)", "<0.0001", "****", "Yes", "—"],
    ]);
    expect(r.sections[0].note).toMatch(/epsilon = 0\.5656/);
  });
  it("comparisons between groups at one row use the pooled between/within error (Satterthwaite df)", () => {
    // R: MSS <- 1/12; MSE <- 56.33333333/12; v <- (MSS + 3*MSE)/4
    //    df <- (MSS+3*MSE)^2/(MSS^2/4+(3*MSE)^2/12); t <- 2/sqrt(v*2/3)   → t = 1.301583, df = 12.14116
    //    Šídák over 4 rows: 1-(1-2*pt(-t,df))^4 = 0.6245342
    const r = analyze("twoway", table("grouped", [Y1, Y2]), { repeated: true, postHoc: "sidak", compare: "withinRows" });
    const row1 = r.sections.find((s) => s.table?.headers.includes("Comparison"))!.table!.rows[0];
    expect(row1).toEqual(["Row 1", "A vs. B", "-2", "-6.484 to 2.484", "1.302", "12.141", "No", "ns", "0.6245"]);
  });
  it("every Compare option is honored", () => {
    const t = table("grouped", [Y1, Y2]);
    const counts = (["withinRows", "withinColumns", "columnMeans", "rowMeans", "allCells"] as const).map(
      (compare) => analyze("twoway", t, { repeated: true, compare, postHoc: "tukey" }).sections.find((s) => s.table?.headers.includes("Comparison"))!.table!.rows.length,
    );
    expect(counts).toEqual([4, 12, 1, 6, 28]);
  });
  it("an empty titled row is ignored, and missing values switch to the mixed model", () => {
    const withGap = (Y: number[][]) => Y.map((v) => [v[0], null, ...v.slice(1)]);
    const t = table("grouped", [withGap(Y1), withGap(Y2)], { rowTitles: ["a", "b", "c", "d", "e"] });
    const r = analyze("twoway", t, { repeated: true });
    expect(r.error).toBeUndefined();
    expect(r.sections[0].table!.rows[0][1]).toBe("0.03254 (3, 12)");
    expect(r.brackets.map((b) => b.keyA)).toEqual(["0:0", "2:0", "3:0", "4:0"]);
    const t2 = table("grouped", [Y1, Y2]);
    t2.datasets[0].values[0][2] = null;
    const m = analyze("twoway", t2, { repeated: true });
    expect(m.title).toMatch(/Mixed-effects/);
    expect(m.sections[0].note).toMatch(/missing values/);
  });
});

describe("analysis speed", () => {
  it("fast studentized range matches R ptukey / qtukey", () => {
    // R: ptukey(3.5,3,10,lower=F) = 0.07710331; ptukey(6,60,540,lower=F) = 0.02998241; ptukey(3.2,5,2.5,lower=F) = 0.3748606
    //    qtukey(.95,3,10) = 3.876777; qtukey(.95,60,540) = 5.801188
    expect(tukeyDistribution(3, 10).pValue(3.5)).toBeCloseTo(0.07710331, 7);
    expect(tukeyDistribution(60, 540).pValue(6)).toBeCloseTo(0.02998241, 7);
    expect(tukeyDistribution(5, 2.5).pValue(3.2)).toBeCloseTo(0.3748606, 6);
    expect(tukeyDistribution(3, 10).quantile(0.95)).toBeCloseTo(3.876777, 5);
    expect(tukeyDistribution(60, 540).quantile(0.95)).toBeCloseTo(5.801188, 5);
  });
  it("fast BKY q values equal the reference implementation", () => {
    const p = Array.from({ length: 300 }, (_, i) => (i % 7 === 0 ? 0.0001 * ((i * 37) % 11) : (((i * 7919) % 1000) / 1000) * 0.1));
    const a = bkyAdjust(p);
    bkyAdjustFast(p).forEach((q, i) => expect(q).toBeCloseTo(a[i], 10));
  });
  it("10,000 row-by-row t tests and Tukey with 60 groups run quickly", () => {
    const N = 10000;
    const big = table("grouped", [
      [Array.from({ length: N }, (_, i) => i), Array.from({ length: N }, (_, i) => i + 1 + (i % 5))],
      [Array.from({ length: N }, (_, i) => i + 0.5), Array.from({ length: N }, (_, i) => i + 2 + (i % 3))],
    ]);
    let s = performance.now();
    expect(analyze("multiplet", big).error).toBeUndefined();
    expect(performance.now() - s).toBeLessThan(5000);
    const wide = table("column", Array.from({ length: 60 }, (_, k) => [Array.from({ length: 10 }, (_, i) => i + k * 0.1 + (i % 3))]));
    s = performance.now();
    const r = analyze("oneway", wide, { postHoc: "tukey" });
    expect(performance.now() - s).toBeLessThan(5000);
    expect(r.brackets.length).toBe(1770);
  }, 30000);
});

import { runAnalysis as runSpec } from "../../lib/analyses";
import { summarize, transformTable } from "../../lib/tableData";
describe("connections between the December 2026 fixes", () => {
  it("an analysis whose compared data set was deleted says so instead of comparing other data sets", () => {
    const t = newTable("column");
    const r = runSpec({ id: "a", name: "t", tableId: t.id, type: "ttest", options: { a: 0, b: 1, deletedDataset: "The data set this analysis compared was deleted." } }, t);
    expect(r.error).toMatch(/deleted/);
  });
  it("a blank N leaves the mean on graphs but not in analyses", () => {
    const t = newTable("column");
    t.entryMode = "meanSdN";
    t.datasets[0].values = [[10], [2], [null]];
    expect(summarize(t, 0, 0)).toBeNull();
    const g = summarize(t, 0, 0, { allowMissingN: true });
    expect(g?.mean).toBe(10);
    expect(g?.sd).toBe(2);
    expect(g?.sem).toBeNaN();
  });
  it("log transforms of mean/SD/N data refuse with a message instead of producing wrong SDs", () => {
    const t = newTable("column");
    t.entryMode = "meanSdN";
    t.datasets[0].values = [[10], [2], [5]];
    expect(() => transformTable(t, "log10y")).toThrow();
  });
});

import { blandAltman as baGraph } from "../../graph/plotData";
import { buildSample as buildTutorial, SAMPLES as TUTORIALS } from "../../lib/samples";
import { runAnalysis as runTutorialAnalysis } from "../../lib/analyses";
import { columnValues as tutorialColumn } from "../../lib/tableData";
describe("Bland-Altman graph and analysis", () => {
  it("report the same bias, with the same sign (A − B)", () => {
    const p = buildTutorial("methods");
    const t = p.tables[0];
    const an = p.analyses.find((a) => a.type === "blandaltman")!;
    const r = runTutorialAnalysis(an, t);
    const row = r.sections.flatMap((s) => s.rows ?? []).find((x) => x[0] === "Bias (mean)")!;
    const g = baGraph(tutorialColumn(t, 0), tutorialColumn(t, 1))!;
    expect(Number(row[1])).toBeCloseTo(g.bias, 3);
    expect(g.bias).toBeLessThan(0); // the point-of-care device reads higher than the lab
  });
});
describe("tutorial data sets", () => {
  it("every tutorial builds, and its analyses run without errors", () => {
    expect(TUTORIALS.length).toBe(20);
    for (const s of TUTORIALS) {
      const p = buildTutorial(s.id);
      expect(p.tables.length, s.id).toBeGreaterThan(0);
      expect(p.graphs.length, s.id).toBeGreaterThan(0);
      for (const a of p.analyses) {
        const r = runTutorialAnalysis(a, p.tables.find((x) => x.id === a.tableId)!) as { error?: string; sections: unknown[] };
        expect(r.error, `${s.id}: ${a.name}`).toBeFalsy();
        expect(r.sections.length, `${s.id}: ${a.name}`).toBeGreaterThan(0);
      }
    }
  });
});
describe("automatic axis range", () => {
  it("data starting at zero don't get a negative axis from padding; data below zero still do", () => {
    const ax = (lo: number, hi: number) => buildAxis({ ...defaultAxis("") }, lo, hi, 240, false, { pad: 0.03, tickCount: 5 }).domain;
    expect(ax(0, 2000)[0]).toBe(0);
    expect(ax(0.5, 24)[0]).toBe(0);
    expect(ax(-3, 24)[0]).toBeLessThan(-3);
    expect(ax(100, 400)[0]).toBeGreaterThanOrEqual(0);
  });
});
describe("counts tutorial layout", () => {
  it("has the groups in columns, so the relative risk compares the new drug with standard care", () => {
    // R: (29/50) / (17/50) = 1.705882; odds ratio (29*33)/(21*17) = 2.680672
    const p = buildTutorial("counts");
    const t = p.tables[0];
    expect(t.datasets.map((d) => d.title)).toEqual(["New drug", "Standard care"]);
    expect(t.rowTitles.slice(0, 2)).toEqual(["Responded", "Did not respond"]);
    const r = runTutorialAnalysis(p.analyses[0], t) as { sections: Array<{ table?: { rows: string[][] } }> };
    const rows = r.sections.flatMap((s) => s.table?.rows ?? []);
    expect(Number(rows.find((x) => x[0].startsWith("Relative risk"))![1])).toBeCloseTo(1.706, 3);
    expect(Number(rows.find((x) => x[0].startsWith("Odds ratio"))![1])).toBeCloseTo(2.681, 3);
  });
});

describe("analysis results are reused until the table or the settings change", () => {
  // Every edit copies the whole project, so panels that re-ran every analysis on each change
  // (navigator, graph editor) recomputed even after a format tweak.
  it("same content → same result object; edited copy or new options → recomputed", async () => {
    const { buildSample } = await import("../../lib/samples");
    const { runAnalysis } = await import("../../lib/analyses");
    const p = buildSample("doseResponse");
    const an = p.analyses.find((a) => a.type === "nonlin")!;
    const t = p.tables.find((x) => x.id === an.tableId)!;
    const first = runAnalysis(an, t);
    const copy = structuredClone(p);
    const tc = copy.tables.find((x) => x.id === an.tableId)!;
    expect(runAnalysis(copy.analyses.find((a) => a.id === an.id)!, tc)).toBe(first);
    tc.datasets[0].values[0][0] = (tc.datasets[0].values[0][0] ?? 0) + 5;
    expect(runAnalysis(an, tc)).not.toBe(first);
    expect(runAnalysis({ ...an, options: { ...an.options, confidenceLevel: 0.9 } }, t)).not.toBe(first);
  });
});
