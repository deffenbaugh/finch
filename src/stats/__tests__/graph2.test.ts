/** Newer graph kinds and graph options: estimation, floating bars, bubble, Bland-Altman, cumulative distribution, forest,
 *  right Y axis, X error bars, date and symmetric-log axes, symbol shortcuts, label decimals, colour-vision check. */
import { describe, expect, it } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { GraphView } from "../../graph/GraphView";
import { blandAltman, bubbleDiameter, ecdfSteps, estimationStats, floatingExtent } from "../../graph/plotData";
import { forestData, forestFromResults, forestFromTable, forestLabel, type ForestData } from "../../graph/forest";
import { dateTicks, formatDate } from "../../graph/dates";
import { colorConflicts, deltaE, feColorMatrixValues, simulateColor } from "../../graph/colorVision";
import { buildAxis, formatTick, symlog, symlogInverse } from "../../graph/scales";
import { parseRich, replaceSymbols } from "../../graph/RichText";
import { allowedGraphKinds, formatCompatible, hasCategoryAxis, newGraph, newTable } from "../../lib/factory";
import { axisDefaults, migrateGraph, resolveStyle } from "../../lib/styles";
import { summaryFromValues } from "../../lib/tableData";
import type { ResultSheet } from "../../lib/analyses";
import type { DataTable, GraphKind, GraphSpec } from "../../types";

const render = (g: GraphSpec, t: DataTable, results: ResultSheet[] = [], extra: Record<string, unknown> = {}) =>
  renderToStaticMarkup(React.createElement(GraphView, { graph: g, table: t, results, ...extra }));
const clean = (svg: string) => expect(svg).not.toMatch(/NaN|Infinity/);
const columnTable = (cols: Array<Array<number | null>>): DataTable => {
  const t = newTable("column", { datasets: cols.length, rows: Math.max(...cols.map((c) => c.length)) });
  cols.forEach((c, i) => c.forEach((v, r) => (t.datasets[i].values[0][r] = v)));
  return t;
};
const graphOf = (t: DataTable, kind: GraphKind) => migrateGraph(newGraph(t, kind));
const texts = (svg: string) => [...svg.matchAll(/<text[^>]*>(.*?)<\/text>/g)].map((m) => m[1].replace(/<[^>]+>/g, ""));

// ------------------------------------------------------------------ statistics behind the new graphs (checked with R)

describe("numbers drawn by the new graph kinds", () => {
  it("estimation plot: mean difference and Welch 95% CI", () => {
    // R: a <- c(4.2,5.1,3.8,6.0,5.5,4.9); b <- c(6.1,7.3,5.9,8.2,6.8); t.test(b, a)
    //    mean diff 1.9433333333, CI 0.7144448725 3.1722217942, df 8.0723255619
    const e = estimationStats([4.2, 5.1, 3.8, 6.0, 5.5, 4.9], [6.1, 7.3, 5.9, 8.2, 6.8])!;
    expect(e.diff).toBeCloseTo(1.9433333333, 8);
    expect(e.lower).toBeCloseTo(0.7144448725, 6);
    expect(e.upper).toBeCloseTo(3.1722217942, 6);
    expect(e.df).toBeCloseTo(8.0723255619, 6);
    expect(estimationStats([1], [2, 3])).toBeNull();
  });
  it("Bland-Altman bias and 95% limits of agreement (A − B, as in the analysis)", () => {
    // R: A <- c(10.2,11.5,9.8,12.1,10.9,11.7,10.4); B <- c(10.8,11.1,10.5,12.9,11.6,11.9,10.1); d <- A - B
    //    mean(d) -0.3285714286, sd(d) 0.5023753103, limits -1.3132270367 0.6560841796
    const r = blandAltman([10.2, 11.5, 9.8, 12.1, 10.9, 11.7, 10.4, 5], [10.8, 11.1, 10.5, 12.9, 11.6, 11.9, 10.1, null])!;
    expect(r.points.length).toBe(7);
    expect(r.bias).toBeCloseTo(-0.3285714286, 9);
    expect(r.sd).toBeCloseTo(0.5023753103, 9);
    expect(r.lower).toBeCloseTo(-1.3132270367, 9);
    expect(r.upper).toBeCloseTo(0.6560841796, 9);
    expect(r.points[0]).toEqual({ mean: 10.5, diff: expect.closeTo(-0.6, 10), row: 0 });
  });
  it("empirical cumulative distribution", () => {
    // R: e <- ecdf(c(3,1,2,2,5)); knots(e) 1 2 3 5; e(knots(e)) 0.2 0.6 0.8 1
    expect(ecdfSteps([3, 1, 2, 2, 5, NaN])).toEqual([
      { x: 1, p: 0.2 },
      { x: 2, p: 0.6 },
      { x: 3, p: 0.8 },
      { x: 5, p: 1 },
    ]);
  });
  it("floating bar extents, with a mean ± SD fallback for summary data", () => {
    const s = summaryFromValues([2, 4, 6, 8]);
    expect(floatingExtent(s, "range")).toEqual({ lo: 2, hi: 8, mid: 5 });
    expect(floatingExtent(s, "sd")!.hi).toBeCloseTo(5 + Math.sqrt(20 / 3), 10);
    const summ = { ...s, min: NaN, max: NaN, q1: NaN, q3: NaN };
    expect(floatingExtent(summ, "range")!.lo).toBeCloseTo(5 - Math.sqrt(20 / 3), 10);
  });
  it("bubble area is proportional to the size value", () => {
    expect(bubbleDiameter(100, 100, 20)).toBeCloseTo(20);
    expect(bubbleDiameter(25, 100, 20)).toBeCloseTo(10);
  });
});

// ------------------------------------------------------------------ graph kinds

describe("new graph kinds", () => {
  const two = columnTable([
    [4.2, 5.1, 3.8, 6.0, 5.5, 4.9],
    [6.1, 7.3, 5.9, 8.2, 6.8],
  ]);
  it("are offered for the right tables and have the right axis type", () => {
    const col = allowedGraphKinds("column").map((k) => k.id);
    for (const k of ["estimation", "floatingBar", "blandAltman", "ecdf", "forest"] as const) expect(col).toContain(k);
    expect(allowedGraphKinds("multivar").map((k) => k.id)).toContain("bubble");
    expect(allowedGraphKinds("grouped").map((k) => k.id)).toEqual(expect.arrayContaining(["floatingBar", "forest"]));
    // raw values are needed for these
    expect(allowedGraphKinds("column", true).map((k) => k.id)).not.toContain("estimation");
    expect(hasCategoryAxis("estimation") && hasCategoryAxis("floatingBar")).toBe(true);
    expect(hasCategoryAxis("forest") || hasCategoryAxis("bubble")).toBe(false);
  });
  it("estimation plot draws both groups and the difference axis", () => {
    const svg = render(graphOf(two, "estimation"), two);
    clean(svg);
    expect(svg).toContain("Mean difference");
    expect((svg.match(/<circle/g) ?? []).length).toBe(11 + 1);
    // the floating axis is labelled from 0 (group A's mean)
    expect(texts(svg)).toContain("0");
  });
  it("floating bars span min to max", () => {
    const g = graphOf(two, "floatingBar");
    g.format.showPoints = false;
    const svg = render(g, two);
    clean(svg);
    const ticks = texts(svg).map(Number).filter(Number.isFinite);
    expect(Math.min(...ticks)).toBeLessThanOrEqual(3.8);
    expect(Math.max(...ticks)).toBeGreaterThanOrEqual(8.2);
    g.format.floatMode = "sd";
    clean(render(g, two));
  });
  it("Bland-Altman plot shows the bias and limits", () => {
    const t = columnTable([
      [10.2, 11.5, 9.8, 12.1, 10.9, 11.7, 10.4],
      [10.8, 11.1, 10.5, 12.9, 11.6, 11.9, 10.1],
    ]);
    const svg = render(graphOf(t, "blandAltman"), t);
    clean(svg);
    expect(svg).toContain("Bias: -0.329");
    expect(svg).toContain("+1.96 SD: 0.656");
    expect(svg).toContain("-1.96 SD: -1.31");
    expect(render(graphOf(columnTable([[1, 2]]), "blandAltman"), columnTable([[1, 2]]))).toContain("Enter paired values");
  });
  it("cumulative distribution is a step line ending at 100%", () => {
    const g = graphOf(two, "ecdf");
    const svg = render(g, two);
    clean(svg);
    expect(svg).toContain("100%".replace("%", "")); // top tick
    expect((svg.match(/<path d="M[^"]+"[^>]*fill="none"/g) ?? []).length).toBeGreaterThanOrEqual(2);
    g.format.ecdfScale = "fraction";
    clean(render(g, two));
  });
  it("bubble plot with size and color variables", () => {
    const t = newTable("multivar", { datasets: 4, rows: 5 });
    [[1, 2, 3, 4, 5], [2, 4, 1, 5, 3], [10, 40, 0, -5, 20], [0.1, 0.5, 0.9, 0.3, null]].forEach((c, i) => c.forEach((v, r) => (t.datasets[i].values[0][r] = v)));
    const g = graphOf(t, "bubble");
    let svg = render(g, t);
    clean(svg);
    expect((svg.match(/<circle/g) ?? []).length).toBe(5 + 2); // 5 bubbles + 2 key circles
    g.format.bubbleColor = 3;
    svg = render(g, t);
    clean(svg);
    expect(svg).toContain("linearGradient");
    expect((svg.match(/<circle/g) ?? []).length).toBe(4 + 2); // the row without a color value is left out
    // out-of-range variable indexes fall back safely
    g.format.bubbleX = 99;
    clean(render(g, t));
  });
  it("forest plot from a table and from analysis results", () => {
    const g = graphOf(two, "forest");
    const fd = forestFromTable(two)!;
    expect(fd.rows.length).toBe(2);
    expect(fd.rows[0].estimate).toBeCloseTo(4.916666667, 8);
    let svg = render(g, two);
    clean(svg);
    expect(svg).toContain(forestLabel(fd.rows[0]));
    // grouped table: A = estimate, B = lower, C = upper
    const gt = newTable("grouped", { datasets: 3, rows: 2, replicates: 1 });
    gt.rowTitles = ["Study 1", "Study 2"];
    [[1.2, 0.8], [0.9, 0.5], [1.6, 1.1]].forEach((c, i) => c.forEach((v, r) => (gt.datasets[i].values[0][r] = v)));
    expect(forestFromTable(gt)!.rows[1]).toEqual({ label: "Study 2", estimate: 0.8, lower: 0.5, upper: 1.1 });
    // an analysis result with forest data takes priority
    const fromAnalysis: ForestData = {
      rows: [
        { label: "Age", estimate: 1.05, lower: 0.98, upper: 1.12, weight: 2 },
        { label: "Dose", estimate: 0.6, lower: 0.4, upper: 0.9, weight: 1 },
        { label: "Overall", estimate: 0.8, lower: 0.7, upper: 0.95, summary: true },
      ],
      ratio: true,
    };
    const res = [{ title: "Cox", subtitle: "", sections: [], brackets: [], curves: [], forest: fromAnalysis } as ResultSheet];
    expect(forestFromResults(res)).toBe(fromAnalysis);
    expect(forestData(two, res)).toBe(fromAnalysis);
    const gl = graphOf(two, "forest");
    gl.format.xAxis.scale = "log10";
    svg = render(gl, two, res);
    clean(svg);
    expect(svg).toContain("Age");
    expect(svg).toContain("Overall");
    expect(svg).toContain("0.8 [0.7, 0.95]");
  });
  it("graph kinds render without NaN for empty tables", () => {
    for (const k of ["estimation", "floatingBar", "blandAltman", "ecdf", "forest"] as const) clean(render(graphOf(newTable("column"), k), newTable("column")));
    clean(render(graphOf(newTable("multivar"), "bubble"), newTable("multivar")));
  });
});

// ------------------------------------------------------------------ XY options

describe("right Y axis and X error bars", () => {
  const xy = () => {
    const t = newTable("xy", { datasets: 3, rows: 4, replicates: 1 });
    t.x = [1, 2, 3, 4];
    [[1, 2, 3, 4], [1000, 3000, 2000, 4000], [0.1, 0.2, 0.3, 0.4]].forEach((c, i) => c.forEach((v, r) => (t.datasets[i].values[0][r] = v)));
    return t;
  };
  it("a data set on the right axis gets its own range", () => {
    const t = xy();
    const g = graphOf(t, "xy");
    g.format.errorBar = "none";
    const left = texts(render(g, t));
    expect(left).toContain("4000");
    g.datasetStyles = { 1: { yAxisSide: "right" } };
    g.format.y2Axis = { ...g.format.y2Axis!, title: "Counts" };
    const svg = render(g, t);
    clean(svg);
    expect(resolveStyle(g, 1).rightAxis).toBe(true);
    // left labels no longer reach the thousands; the right axis shows them, left of nothing
    const rightLabels = [...svg.matchAll(/text-anchor="start"[^>]*>((?:<tspan[^>]*>[^<]*<\/tspan>)+)<\/text>/g)].map((m) => m[1].replace(/<[^>]+>/g, ""));
    expect(rightLabels).toContain("4000");
    expect(svg).toContain("Counts");
    const endLabels = [...svg.matchAll(/text-anchor="end"[^>]*>((?:<tspan[^>]*>[^<]*<\/tspan>)+)<\/text>/g)].map((m) => Number(m[1].replace(/<[^>]+>/g, "")));
    expect(Math.max(...endLabels.filter(Number.isFinite))).toBeLessThan(10);
  });
  it("X error bars come from the chosen data set, which is not plotted", () => {
    const t = xy();
    const g = graphOf(t, "xy");
    g.format.errorBar = "none";
    const before = (render(g, t).match(/<g stroke=/g) ?? []).length;
    g.format.xErrorDs = 2;
    const svg = render(g, t);
    clean(svg);
    // 2 plotted data sets × 4 rows of horizontal error bars
    expect((svg.match(/<g stroke=/g) ?? []).length - before).toBe(8);
    expect(svg).not.toContain(">" + (t.datasets[2].title) + "<");
  });
  it("prediction bands are drawn when the fit provides them", () => {
    const t = xy();
    const g = graphOf(t, "xy");
    g.datasetStyles = { 0: { predShow: true, predOpacity: 0.11 } };
    const res: ResultSheet[] = [
      { title: "", subtitle: "", sections: [], brackets: [], curves: [{ ds: 0, predict: (x) => x, band: (x) => [x - 0.2, x + 0.2], predBand: (x: number) => [x - 1, x + 1], xMin: 1, xMax: 4 } as ResultSheet["curves"][number]] },
    ];
    const svg = render(g, t, res);
    clean(svg);
    expect(svg).toContain('fill-opacity="0.11"');
    g.datasetStyles = {};
    expect(render(g, t, res)).not.toContain('fill-opacity="0.11"');
  });
});

// ------------------------------------------------------------------ axes

describe("date and symmetric-log axes", () => {
  it("date ticks fall on calendar boundaries", () => {
    // 45292 = 2024-01-01 in spreadsheet day numbers
    expect(formatDate(45292)).toBe("2024-01-01");
    expect(formatDate(45292.5, "dateTime")).toBe("2024-01-01 12:00");
    expect(formatDate(45292, "monthYear")).toBe("Jan 2024");
    expect(formatDate(45292, "dmy")).toBe("01/01/2024");
    expect(formatDate(1704067200, "iso", "unix")).toBe("2024-01-01");
    const months = dateTicks(45292, 45292 + 365, 6).map((v) => formatDate(v));
    expect(months).toContain("2024-03-01");
    expect(months.every((s) => s.endsWith("-01"))).toBe(true);
    const days = dateTicks(45292, 45299, 8).map((v) => formatDate(v));
    expect(days[0]).toBe("2024-01-01");
    expect(days.length).toBe(8);
    const years = dateTicks(36526, 47483, 7).map((v) => formatDate(v, "year"));
    expect(years).toEqual(["2000", "2005", "2010", "2015", "2020", "2025"]);
    const weeks = dateTicks(45292, 45292 + 60, 8);
    expect(weeks.every((v) => new Date((v - 25569) * 86400000).getUTCDay() === 1)).toBe(true); // Mondays
  });
  it("a date X axis labels ticks as dates", () => {
    const fmt = { ...axisDefaults(""), numberFormat: "date" as const, dateFormat: "auto" as const };
    const a = buildAxis(fmt, 45292, 45292 + 200, 300, false);
    const labels = a.major.map((v) => formatTick(v, fmt, a.major));
    expect(labels.length).toBeGreaterThan(2);
    expect(labels.every((l) => /^[A-Z][a-z]{2} \d{4}$/.test(l))).toBe(true);
    const t = newTable("xy", { datasets: 1, rows: 3, replicates: 1 });
    t.x = [45292, 45320, 45350];
    t.datasets[0].values[0] = [1, 2, 3];
    const g = graphOf(t, "xy");
    g.format.xAxis.numberFormat = "date";
    const svg = render(g, t);
    clean(svg);
    expect(svg).toMatch(/2024/);
  });
  it("symmetric log axis shows zero and negative values", () => {
    expect(symlogInverse(symlog(-250, 2), 2)).toBeCloseTo(-250, 9);
    const a = buildAxis({ ...axisDefaults(""), scale: "symlog" }, -500, 2000, 220, true);
    expect(a.domain).toEqual([-1000, 10000]);
    expect(a.major).toContain(0);
    expect(a.map(0)).toBeLessThan(a.map(-1000));
    expect(a.map(10000)).toBeCloseTo(0);
    const t = columnTable([[-50, 0, 5, 500]]);
    const g = graphOf(t, "scatter");
    g.format.yAxis.scale = "symlog";
    const svg = render(g, t);
    clean(svg);
    expect((svg.match(/<circle/g) ?? []).length).toBe(4);
  });
  it("a log axis can draw values ≤ 0 at its low end instead of leaving them out", () => {
    const t = columnTable([[-5, 0, 10, 100, 1000]]);
    const g = graphOf(t, "scatter");
    g.format.yAxis.scale = "log10";
    expect((render(g, t).match(/<circle/g) ?? []).length).toBe(3);
    g.format.yAxis.logNonPositive = "clip";
    const svg = render(g, t);
    clean(svg);
    expect((svg.match(/<circle/g) ?? []).length).toBe(5);
  });
});

// ------------------------------------------------------------------ text, labels, survival

describe("text and labels", () => {
  it("backslash shortcuts become Greek letters and symbols", () => {
    expect(replaceSymbols("\\alpha \\beta \\gamma \\delta \\Delta \\mu \\sigma \\pm \\times \\deg \\le \\ge \\infty \\approx")).toBe("α β γ δ Δ μ σ ± × ° ≤ ≥ ∞ ≈");
    expect(replaceSymbols("10 \\mu{}m")).toBe("10 μm");
    expect(replaceSymbols("\\mum")).toBe("μm");
    expect(replaceSymbols("\\unknown and \\\\")).toBe("\\unknown and \\");
    expect(parseRich("\\Delta F/F_{0}").map((s) => s.text).join("")).toBe("Δ F/F0");
  });
  it("heat-map and pie labels have their own decimals", () => {
    const t = newTable("grouped", { datasets: 2, rows: 2, replicates: 1 });
    [[1.23456, 2.5], [3.14159, 4]].forEach((c, i) => c.forEach((v, r) => (t.datasets[i].values[0][r] = v)));
    const g = graphOf(t, "heatmap");
    g.format.heatShowValues = true;
    g.format.heatDecimals = 3;
    const svg = render(g, t);
    expect(svg).toContain(">1.235<");
    expect(svg).toContain(">4.000<");
    const c = columnTable([[1], [3]]);
    const p = graphOf(c, "pie");
    p.format.pieDecimals = 2;
    expect(render(p, c)).toContain(">25.00%<");
    p.format.pieLabels = "value";
    expect(render(p, c)).toContain(">3.00<");
  });
  it("survival graphs: number at risk and censored-mark style", () => {
    const t = newTable("survival", { datasets: 1, rows: 5 });
    t.x = [2, 4, 6, 8, 10];
    t.datasets[0].values[0] = [1, 0, 1, 1, 0];
    const g = graphOf(t, "km");
    Object.assign(g.format.xAxis, { auto: false, min: 0, max: 10, major: 5 });
    g.format.kmAtRisk = true;
    const svg = render(g, t);
    clean(svg);
    // R: summary(survfit(Surv(c(2,4,6,8,10), c(1,0,1,1,0)) ~ 1), times = c(0, 5, 10))$n.risk  → 5 3 1
    const atRisk = svg.slice(svg.indexOf("Number at risk"));
    expect(texts(atRisk).filter((x) => /^\d+$/.test(x)).slice(0, 3)).toEqual(["5", "3", "1"]);
    g.format.kmCensorStyle = "tick";
    const ticks = render(g, t);
    g.format.kmCensorStyle = "symbol";
    g.datasetStyles = { 0: { symbolShape: "circle" } };
    const syms = render(g, t);
    expect((syms.match(/<circle/g) ?? []).length).toBe(2);
    expect((ticks.match(/<circle/g) ?? []).length).toBe(0);
    g.format.kmShowBand = true;
    g.datasetStyles = {};
    clean(render(g, t));
  });
});

// ------------------------------------------------------------------ colour vision, formatting

describe("color-vision check", () => {
  it("simulations make red and green hard to tell apart, but not blue and orange", () => {
    expect(deltaE("#d62728", "#2ca02c")).toBeGreaterThan(40);
    expect(deltaE("#d62728", "#2ca02c", "deuteranopia")).toBeLessThan(25);
    expect(deltaE("#1f77b4", "#ff7f0e", "deuteranopia")).toBeGreaterThan(40);
    expect(simulateColor("#ffffff", "protanopia")).toBe("#ffffff");
    expect(simulateColor("#ff0000", "grayscale")).toMatch(/^#([0-9a-f]{2})\1\1$/);
    expect(feColorMatrixValues("deuteranopia").split(" ").length).toBe(20);
  });
  it("flags pairs of data-set colors that look alike", () => {
    const c = colorConflicts(["#e41a1c", "#4daf4a", "#377eb8"], 30);
    expect(c.some((x) => x.a === 0 && x.b === 1 && x.mode !== "normal")).toBe(true);
    expect(c.some((x) => x.b === 2 && x.a === 0)).toBe(false);
    expect(colorConflicts(["#336699", "#336698"])[0].mode).toBe("normal");
    expect(colorConflicts(["none", "#000000"])).toEqual([]);
  });
  it("the preview filter is applied to the whole graph", () => {
    const t = columnTable([[1, 2, 3]]);
    const g = graphOf(t, "bar");
    const svg = render(g, t, [], { vision: "protanopia" });
    expect(svg).toContain("feColorMatrix");
    expect(svg).toMatch(/filter="url\(#cvd-/);
    expect(render(g, t)).not.toContain("feColorMatrix");
  });
});

describe("formatting between graphs and old files", () => {
  it("compatible graph kinds", () => {
    expect(formatCompatible("bar", "box")).toBe(true);
    expect(formatCompatible("bar", "estimation")).toBe(true);
    expect(formatCompatible("xy", "bubble")).toBe(true);
    expect(formatCompatible("bar", "xy")).toBe(false);
    expect(formatCompatible("pie", "donut")).toBe(true);
    expect(formatCompatible("forest", "xy")).toBe(false);
  });
  it("migrateGraph fills in the new settings for old graphs", () => {
    const t = columnTable([[1, 2]]);
    const g = newGraph(t, "bar");
    const old = JSON.parse(JSON.stringify(g)) as GraphSpec;
    delete old.format.y2Axis;
    delete (old.format.xAxis as Partial<typeof old.format.xAxis>).dateFormat;
    const m = migrateGraph(old);
    expect(m.format.y2Axis?.scale).toBe("linear");
    expect(m.format.xAxis.dateFormat).toBe("auto");
    expect(m.format.xAxis.logNonPositive).toBe("omit");
    expect(m.format.floatMode).toBe("range");
    expect(m.format.kmCensorStyle).toBe("auto");
    // settings already in the file are kept
    old.format.floatMode = "sd";
    expect(migrateGraph(old).format.floatMode).toBe("sd");
  });
});
