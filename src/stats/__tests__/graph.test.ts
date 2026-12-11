/** Graph engine: axis scales and tick formatting, style resolution, and rendering of every graph type with all options on. */
import { describe, expect, it } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { buildSample, SAMPLES } from "../../lib/samples";
import { bracketLabel, runAnalysis } from "../../lib/analyses";
import { allowedGraphKinds } from "../../lib/factory";
import { axisDefaults, migrateGraph, resolveStyle } from "../../lib/styles";
import { buildAxis, formatTick } from "../../graph/scales";
import { errorEnds, GraphView, graphOuterSize } from "../../graph/GraphView";
import { measureRich, parseRich, plainLength } from "../../graph/RichText";
import { elementToSvgString, pdfFontFor, pdfFonts } from "../../lib/export";
import { isTypingTarget } from "../../components/LayoutView";
import { newTable } from "../../lib/factory";
import type { DataTable, GraphKind, GraphSpec } from "../../types";

describe("axis scales", () => {
  it("reverse flips the pixel direction", () => {
    const a = buildAxis({ ...axisDefaults(""), auto: false, min: 0, max: 10 }, 0, 10, 100, true);
    const r = buildAxis({ ...axisDefaults(""), auto: false, min: 0, max: 10, reverse: true }, 0, 10, 100, true);
    expect(a.map(0)).toBeCloseTo(100);
    expect(a.map(10)).toBeCloseTo(0);
    expect(r.map(0)).toBeCloseTo(0);
    expect(r.map(10)).toBeCloseTo(100);
  });
  it("a discontinuous axis hides the gap and keeps both segments monotone", () => {
    const fmt = { ...axisDefaults(""), auto: false, min: 0, max: 100, breakEnabled: true, breakFrom: 20, breakTo: 80, breakPosition: 0.5 };
    const a = buildAxis(fmt, 0, 100, 200, true);
    expect(a.breakAt).toBeCloseTo(100);
    expect(a.map(0)).toBeCloseTo(200);
    expect(a.map(100)).toBeCloseTo(0);
    expect(a.map(20)).toBeGreaterThan(a.map(80));
    expect(a.major.every((v) => v <= 20 || v >= 80)).toBe(true);
  });
  it("fixed major interval and minor ticks", () => {
    const a = buildAxis({ ...axisDefaults(""), auto: false, min: 0, max: 50, major: 10, minorCount: 1 }, 0, 50, 100, true);
    expect(a.major).toEqual([0, 10, 20, 30, 40, 50]);
    expect(a.minor).toContain(5);
    expect(a.minor).toContain(45);
  });
  it("log axis decades", () => {
    const a = buildAxis({ ...axisDefaults(""), scale: "log10" }, 3, 4500, 300, false);
    expect(a.domain).toEqual([1, 10000]);
    expect(a.major).toEqual([1, 10, 100, 1000, 10000]);
  });
});

describe("tick label formats", () => {
  const base = axisDefaults("");
  it("decimal, thousands, prefix/suffix", () => {
    expect(formatTick(12500, { ...base, numberFormat: "decimal", decimals: 1, thousands: true, prefix: "$" }, [0, 5000])).toBe("$12,500.0");
    expect(formatTick(-1234567, { ...base, thousands: true }, [0, 1])).toBe("-1,234,567");
    expect(formatTick(5, { ...base, suffix: " mg" }, [0, 5])).toBe("5 mg");
  });
  it("percent, scientific and powers of ten", () => {
    expect(formatTick(0.25, { ...base, numberFormat: "percent" }, [0, 0.25, 0.5])).toBe("25%");
    expect(formatTick(1500, { ...base, numberFormat: "scientific", decimals: 1 }, [])).toBe("1.5E3");
    expect(formatTick(1000, { ...base, numberFormat: "power10" }, [])).toBe("10^{3}");
    expect(formatTick(2000, { ...base, numberFormat: "power10" }, [])).toBe("2×10^{3}");
    expect(formatTick(2000, { ...base, numberFormat: "power10", decimals: 1 }, [])).toBe("2.0×10^{3}");
    expect(formatTick(1e5, { ...base, scale: "log10" }, [])).toBe("10^{5}");
  });
});

describe("styles", () => {
  it("per-data-set overrides win over graph defaults; migrate fills new fields", () => {
    const p = buildSample("twoWay");
    const g = p.graphs[0];
    const old = JSON.parse(JSON.stringify(g));
    delete old.format.bracketStyle;
    delete old.format.xAxis.numberFormat;
    delete old.datasetStyles;
    const m = migrateGraph(old);
    expect(m.format.bracketStyle.lineWidth).toBe(1);
    expect(m.format.xAxis.numberFormat).toBe("auto");
    expect(m.datasetStyles).toEqual({});
    m.datasetStyles = { 1: { symbolShape: "star", symbolSize: 9, color: "#123456" } };
    const s = resolveStyle(m, 1, true);
    expect(s.symbolShape).toBe("star");
    expect(s.symbolSize).toBe(9);
    expect(s.color).toBe("#123456");
    expect(resolveStyle(m, 0, true).symbolShape).toBe("circle");
  });
});

/** Turn on every optional feature so the renderer's code paths are exercised. */
function maximal(g: GraphSpec): GraphSpec {
  const f = g.format;
  Object.assign(f, { title: "Title ^{2}", frame: "box", legendPosition: "bottom", legendFrame: true, kmAtRisk: true, kmShowBand: true, plotBackground: "#f8f8f8", xAxisAt: "zero" });
  for (const a of [f.xAxis, f.yAxis]) Object.assign(a, { grid: true, minorGrid: true, minorCount: 1, tickDir: "cross", labelAngle: 45, refLines: [{ id: "r", value: 1, color: "#f00", width: 1, dash: "dash", label: "ref" }] });
  g.datasetStyles = { 0: { barPattern: "crosshatch", symbolShape: "hexagon", errorDirection: "above", lineDash: "dot", fitDash: "dashdot" }, 1: { symbolHollow: true, barPattern: "dots" } };
  g.annotations = [{ id: "a", text: "n = 6", x: 10, y: 10, fontSize: 10, fontFamily: null, bold: true, italic: true, color: "#333", rotate: -90, anchor: "start", box: true }];
  g.shapes = [
    { id: "s1", kind: "arrow", x1: 0, y1: 0, x2: 40, y2: 20, color: "#000", width: 1, dash: "solid", fill: "none" },
    { id: "s2", kind: "doubleArrow", x1: 0, y1: 30, x2: 40, y2: 30, color: "#c00", width: 2, dash: "dash", fill: "none" },
    { id: "s3", kind: "rect", x1: 10, y1: 10, x2: 50, y2: 40, color: "#000", width: 1, dash: "dot", fill: "#ffeecc" },
    { id: "s4", kind: "ellipse", x1: 10, y1: 10, x2: 50, y2: 40, color: "#000", width: 1, dash: "solid", fill: "none" },
  ];
  g.annotations![0].underline = true;
  return g;
}

describe("graph rendering", () => {
  for (const s of SAMPLES) {
    const p = buildSample(s.id);
    const t = p.tables[0];
    const results = p.analyses.map((a) => runAnalysis(a, t));
    for (const k of allowedGraphKinds(t.kind)) {
      it(`${s.id} as ${k.id} renders with all options`, () => {
        const g = maximal(migrateGraph({ ...structuredClone(p.graphs[0]), kind: k.id }));
        const svg = renderToStaticMarkup(React.createElement(GraphView, { graph: g, table: t, results }));
        expect(svg.startsWith("<svg")).toBe(true);
        expect(svg).not.toContain("NaN");
        expect(svg).toContain("<ellipse");
        expect(svg).toContain("marker-end");
        const interactive = renderToStaticMarkup(React.createElement(GraphView, { graph: g, table: t, results, interactive: true, selected: { type: "dataset", ds: 0, part: "symbols" } }));
        expect(interactive).toContain("sp-hit");
      });
    }
  }
  it("y-axis break renders break marks", () => {
    const p = buildSample("twoWay");
    const g = migrateGraph(structuredClone(p.graphs[0]));
    Object.assign(g.format.yAxis, { auto: false, min: 0, max: 60, breakEnabled: true, breakFrom: 5, breakTo: 15 });
    const svg = renderToStaticMarkup(React.createElement(GraphView, { graph: g, table: p.tables[0], results: [] }));
    expect(svg).toContain("<line");
    expect(svg).not.toContain("NaN");
  });
});

// ------------------------------------------------------------------ regression tests for graph bug fixes

const renderSvg = (g: GraphSpec, t: DataTable) => renderToStaticMarkup(React.createElement(GraphView, { graph: g, table: t, results: [] }));
const viewBox = (svg: string) => svg.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/)!.slice(1).map(Number);
const plotOrigin = (svg: string) => svg.match(/<g transform="translate\(([\d.]+),([\d.]+)\)">/)!.slice(1).map(Number);
/** Y-axis tick labels (right-aligned text). */
const yTickLabels = (svg: string) => [...svg.matchAll(/text-anchor="end"[^>]*>((?:<tspan[^>]*>[^<]*<\/tspan>)+)<\/text>/g)].map((m) => m[1].replace(/<[^>]+>/g, ""));
const sampleGraph = (id: Parameters<typeof buildSample>[0], kind: GraphKind) => {
  const p = buildSample(id);
  return { t: p.tables[0], g: migrateGraph({ ...structuredClone(p.graphs[0]), kind }) };
};
const columnTable = (cols: number[][]): DataTable => {
  const t = newTable("column", { datasets: cols.length, rows: Math.max(...cols.map((c) => c.length)) });
  cols.forEach((c, i) => c.forEach((v, r) => (t.datasets[i].values[0][r] = v)));
  return t;
};
const ticksOf = (fmt: ReturnType<typeof axisDefaults>, lo: number, hi: number) => {
  const a = buildAxis(fmt, lo, hi, 220, true, { tickCount: 6, pad: 0.04 });
  return a.major.map((v) => formatTick(v, fmt, a.major));
};

describe("tick label precision", () => {
  const base = axisDefaults("");
  it("automatic decimals in E / e / ×10 formats show every tick exactly (1250 is not 1.3E3)", () => {
    const fixed = { auto: false, min: 0, max: 2500, major: 250 };
    for (const nf of ["scientific", "exponential", "power10"] as const) {
      const fmt = { ...base, ...fixed, numberFormat: nf };
      const a = buildAxis(fmt, 0, 2500, 220, true);
      const labels = a.major.map((v) => formatTick(v, fmt, a.major));
      expect(new Set(labels).size).toBe(labels.length);
    }
    expect(formatTick(1250, { ...base, numberFormat: "scientific" }, [0, 1250, 2500])).toBe("1.25E3");
    expect(formatTick(1250, { ...base, numberFormat: "exponential" }, [0, 1250, 2500])).toBe("1.25e+3");
    expect(formatTick(1250, { ...base, numberFormat: "power10" }, [0, 1250, 2500])).toBe("1.25×10^{3}");
  });
  it("automatic and SI labels stay distinct on a narrow range of large numbers", () => {
    for (const extra of [{}, { numberFormat: "si" as const }]) {
      const labels = ticksOf({ ...base, ...extra }, 1234500, 1235500);
      expect(labels.length).toBeGreaterThan(2);
      expect(new Set(labels).size).toBe(labels.length);
    }
    const small = ticksOf(base, 0.0000123, 0.0000125);
    expect(new Set(small).size).toBe(small.length);
  });
  it("percent format on an axis that is already 0–100 does not multiply by 100", () => {
    expect(formatTick(100, { ...base, numberFormat: "percent" }, [0, 50, 100], { percentAxis: true })).toBe("100%");
    const { t, g } = sampleGraph("survival", "km");
    g.format.yAxis.numberFormat = "percent";
    const svg = renderSvg(g, t);
    expect(svg).toContain("100%");
    expect(svg).not.toContain("10000%");
  });
});

describe("axis robustness", () => {
  it("subnormal and huge data neither throw nor produce NaN", () => {
    expect(() => buildAxis(axisDefaults(""), 1e-310, 2e-310, 220, true)).not.toThrow();
    expect(() => buildAxis(axisDefaults(""), -1e308, 1e308, 220, true, { pad: 0.04, headroom: 0.5 })).not.toThrow();
    const a = buildAxis(axisDefaults(""), -1e308, 1e308, 220, true, { pad: 0.04 });
    expect(a.domain.every(Number.isFinite)).toBe(true);
    const t = columnTable([[1e300, 2e300, 3e300, 5e300], [1e-310, 2e-310, 3e-310]]);
    for (const kind of ["violin", "box", "bar", "scatter"] as const) {
      const g = migrateGraph({ ...structuredClone(buildSample("groups").graphs[0]), kind });
      const svg = renderSvg(g, t);
      expect(svg).not.toMatch(/NaN|Infinity/);
    }
  });
  it("automatic log axes thin their labelled powers to fit, keeping the rest as minor ticks", () => {
    const a = buildAxis({ ...axisDefaults(""), scale: "log10" }, 0.001, 1e12, 220, true);
    expect(a.major.length).toBeLessThanOrEqual(12);
    expect(a.major.length).toBeGreaterThanOrEqual(3);
    expect(a.minor).toContain(10);
    // a fixed interval is respected
    const b = buildAxis({ ...axisDefaults(""), scale: "log10", major: 1 }, 0.001, 1e12, 220, true);
    expect(b.major.length).toBe(16);
  });
  it("values ≤ 0 on a log axis are left out and do not set the range", () => {
    const t = columnTable([[-5, 0, 10, 100, 1000]]);
    const g = migrateGraph({ ...structuredClone(buildSample("groups").graphs[0]), kind: "scatter" });
    g.format.yAxis.scale = "log10";
    const svg = renderSvg(g, t);
    expect((svg.match(/<circle/g) ?? []).length).toBe(3);
    expect(yTickLabels(svg)[0]).toBe("10");
  });
});

describe("category graphs", () => {
  it("superplot and nested scatter keep the data range with points hidden", () => {
    for (const kind of ["superplot", "nestedScatter"] as const) {
      const { t, g } = sampleGraph("nested", kind);
      g.format.showPoints = false;
      g.format.datasetDefaults = { showSymbols: false };
      const labels = yTickLabels(renderSvg(g, t)).map(Number);
      const vals = t.datasets.flatMap((d) => d.values.flat()).filter((v): v is number => v != null);
      expect(Math.min(...labels)).toBeLessThanOrEqual(Math.min(...vals));
      expect(Math.max(...labels)).toBeGreaterThanOrEqual(Math.max(...vals));
    }
  });
  const bracketY = (svg: string) => Number(svg.match(/<path d="M[\d.]+,[\d.-]+V([\d.-]+)H/)![1]);
  const barRects = (svg: string) => [...svg.matchAll(/<rect x="([\d.]+)" y="([\d.-]+)" width="([\d.]+)" height="([\d.]+)" fill="(?!transparent|#ffffff|url)/g)].map((m) => m.slice(1, 5).map(Number)).filter((r) => r[0] > 0);
  it("brackets sit above negative bars and on reversed axes", () => {
    const { t, g } = sampleGraph("groups", "bar");
    g.brackets = [{ id: "b1", keyA: "0", keyB: "1", label: "**", dy: 0 }];
    const neg = structuredClone(t);
    neg.datasets.forEach((d) => d.values.forEach((c) => c.forEach((v, r) => v != null && (c[r] = -Math.abs(v) - 10))));
    for (const [table, reverse] of [[neg, false], [t, true], [neg, true]] as const) {
      const gg = structuredClone(g);
      gg.format.yAxis.reverse = reverse;
      const svg = renderSvg(gg, table);
      const top = Math.min(...barRects(svg).map((r) => r[1]));
      expect(bracketY(svg)).toBeLessThan(top);
      expect(bracketY(svg)).toBeGreaterThan(-plotOrigin(svg)[1]);
    }
  });
  it("error bar direction is relative to zero for bars below zero", () => {
    // [bottom, top] in data values: above = away from zero
    expect(errorEnds(-12, -8, -10, "above", false)).toEqual([-10, -8]);
    expect(errorEnds(-12, -8, -10, "above", true)).toEqual([-12, -10]);
    expect(errorEnds(-12, -8, -10, "below", true)).toEqual([-10, -8]);
    expect(errorEnds(-12, -8, -10, "both", true)).toEqual([-12, -8]);
  });
  it("stacked bars stack negative values downward; 100% stacks say what they leave out", () => {
    const { t, g } = sampleGraph("twoWay", "stacked");
    t.datasets[1].values.forEach((c) => c.forEach((v, r) => v != null && (c[r] = -Math.abs(v))));
    const labels = yTickLabels(renderSvg(g, t)).map(Number);
    expect(Math.min(...labels)).toBeLessThan(0);
    const svg100 = renderSvg({ ...g, kind: "stacked100" }, t);
    expect(svg100).toContain("Negative values not shown");
    expect(renderSvg({ ...g, kind: "stacked100" }, sampleGraph("twoWay", "stacked").t)).not.toContain("Negative values not shown");
  });
});

describe("canvas size", () => {
  const manySets = () => {
    const { t, g } = sampleGraph("twoWay", "bar");
    for (let i = 0; i < 30; i++) t.datasets.push({ ...structuredClone(t.datasets[0]), id: "x" + i, title: "Set " + i });
    g.format.showLegend = true;
    g.format.legendPosition = "right";
    return { t, g };
  };
  it("a long right-hand legend fits inside the canvas", () => {
    const { t, g } = manySets();
    const svg = renderSvg(g, t);
    const [W, H] = viewBox(svg);
    const [ox, oy] = plotOrigin(svg);
    // the legend's box (unframed: transparent), not the plot area's white background (the first such group)
    const lg = svg.match(/<g transform="translate\((-?[\d.]+),(-?[\d.]+)\)"><rect x="0" y="0" width="([\d.]+)" height="([\d.]+)" fill="transparent"/)!.slice(1).map(Number);
    expect(oy + lg[1] + lg[3]).toBeLessThanOrEqual(H);
    expect(ox + lg[0] + lg[2]).toBeLessThanOrEqual(W);
  });
  it("graphOuterSize matches the rendered size", () => {
    const { t, g } = manySets();
    const [W, H] = viewBox(renderSvg(g, t));
    expect(graphOuterSize(g, t)).toEqual({ w: W, h: H });
  });
  it("a long title wraps within the canvas", () => {
    const { t, g } = sampleGraph("groups", "bar");
    g.format.title = "Effect of a very long treatment description on the outcome of interest in a large cohort";
    const svg = renderSvg(g, t);
    const [W] = viewBox(svg);
    const fs = g.format.titleFontSize ?? g.format.fontSize + 3;
    const lines = [...svg.matchAll(new RegExp(`<text x="([\\d.]+)" y="[\\d.]+" font-size="${fs}"[^>]*><tspan>([^<]*)</tspan>`, "g"))];
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.map((l) => l[2]).join(" ")).toBe(g.format.title);
    for (const l of lines) {
      const half = (plainLength(l[2]) * fs * (g.format.titleBold ? 0.62 : 0.57)) / 2; // the layout's width estimate for this weight
      expect(Number(l[1]) - half).toBeGreaterThanOrEqual(0);
      expect(Number(l[1]) + half).toBeLessThanOrEqual(W);
    }
  });
});

describe("text and export", () => {
  it("nested super/subscripts parse without stray braces; unbalanced markup stays literal", () => {
    const segs = parseRich("a_{b^{c}}");
    expect(segs.map((s) => s.text)).toEqual(["a", "b", "c"]);
    expect(segs[2].scale).toBeCloseTo(0.49);
    expect(parseRich("x^{y").map((s) => s.text).join("")).toBe("x^{y");
    expect(parseRich("a}b_{c").map((s) => s.text).join("")).toBe("a}b_{c");
    expect(parseRich("CO_{2}")).toHaveLength(2);
  });
  it("no dominant-baseline or text-decoration (both are lost in PDF)", () => {
    for (const [id, kind] of [["subsets", "heatmap"], ["groups", "pie"], ["cohort", "corrmatrix"]] as const) {
      const { t, g } = sampleGraph(id, kind);
      g.format.heatShowValues = true;
      g.annotations = [{ id: "a", text: "underlined", x: 10, y: 10, fontSize: 10, fontFamily: null, bold: false, italic: false, color: "#333", rotate: 0, anchor: "start", box: false, underline: true }];
      const svg = renderSvg(g, t);
      expect(svg).not.toContain("dominant-baseline");
      expect(svg).not.toContain("text-decoration");
    }
  });
  it("control characters are stripped so the SVG stays valid XML", () => {
    const { t, g } = sampleGraph("twoWay", "bar");
    g.format.title = "Bad\u0001title\u001f";
    t.datasets[0].title = "set\u0007A";
    const svg = elementToSvgString(React.createElement(GraphView, { graph: g, table: t, results: [] }));
    // eslint-disable-next-line no-control-regex
    expect(svg).not.toMatch(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/);
    expect(svg).toContain("Badtitle");
  });
  it("PDF export maps every offered font to the closest standard PDF font", () => {
    for (const f of ["Arial", "Helvetica", "Calibri", "Verdana"]) expect(pdfFontFor(f)).toBe("helvetica");
    for (const f of ["Times New Roman", "Georgia"]) expect(pdfFontFor(f)).toBe("times");
    expect(pdfFontFor("Courier New")).toBe("courier");
    expect(pdfFonts('<text font-family="Georgia">x</text><text font-family="Courier New">y</text>')).toBe('<text font-family="times">x</text><text font-family="courier">y</text>');
  });
});

describe("palette cycling", () => {
  it("the first 40 data sets all look different", () => {
    for (const kind of ["xy", "km", "stacked", "bar", "scatter"] as const) {
      const { t, g } = sampleGraph(kind === "km" ? "survival" : "twoWay", kind);
      g.format.palette = "classic";
      const grouped = kind === "bar" || kind === "scatter";
      void t;
      const keys = Array.from({ length: 40 }, (_, ds) => {
        const s = resolveStyle(g, ds, grouped);
        return kind === "stacked" ? `${s.barFill}|${s.barPattern}` : kind === "km" ? `${s.lineColor}|${s.lineDash}` : `${s.color}|${s.symbolShape}`;
      });
      expect(new Set(keys).size).toBe(40);
    }
  });
});

describe("layout keyboard", () => {
  it("keys typed into fields are not layout shortcuts", () => {
    expect(isTypingTarget({ tagName: "INPUT" } as unknown as EventTarget)).toBe(true);
    expect(isTypingTarget({ tagName: "textarea" } as unknown as EventTarget)).toBe(true);
    expect(isTypingTarget({ tagName: "DIV", isContentEditable: true } as unknown as EventTarget)).toBe(true);
    expect(isTypingTarget({ tagName: "DIV", isContentEditable: false, getAttribute: () => null } as unknown as EventTarget)).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
  });
});

describe("default graph look (legend, P labels, text sizes, drawing order)", () => {
  it("bracket P values use a capital P and 2 significant figures, never rounded up to a threshold", () => {
    expect(bracketLabel(0.8896, "exact")).toBe("P = 0.89");
    expect(bracketLabel(0.0342, "exact")).toBe("P = 0.034");
    expect(bracketLabel(0.00088, "exact")).toBe("P = 0.00088");
    expect(bracketLabel(0.00004, "exact")).toBe("P < 0.0001");
    expect(bracketLabel(0.1, "exact")).toBe("P = 0.10");
    expect(bracketLabel(0.0496, "exact")).toBe("P = 0.0496");
    expect(bracketLabel(0.997, "exact")).toBe("P > 0.99");
    expect(bracketLabel(0.8896, "exact4")).toBe("P = 0.8896");
    expect(bracketLabel(0.03, "stars")).toBe("*");
  });
  it("the P of a bracket label is drawn in italics", () => {
    const { t, g } = sampleGraph("groups", "bar");
    g.brackets = [{ id: "b1", keyA: "0", keyB: "1", label: "P = 0.034", dy: 0 }];
    expect(renderSvg(g, t)).toMatch(/<tspan font-style="italic">P<\/tspan> = 0.034<\/text>/);
    g.brackets[0].label = "**";
    expect(renderSvg(g, t)).not.toContain('font-style="italic"');
  });
  it("a legend beside the plot sits close to it and the canvas hugs it", () => {
    const { t, g } = sampleGraph("twoWay", "bar");
    g.format.legendPosition = "right";
    const svg = renderSvg(g, t);
    const [W] = viewBox(svg);
    const [left] = plotOrigin(svg);
    const legX = Number([...svg.matchAll(/<g transform="translate\(([\d.]+),[\d.-]+\)"><rect x="0" y="0" width="[\d.]+" height="[\d.]+" fill="transparent"/g)].pop()![1]);
    expect(legX - g.format.width).toBe(8);
    const longest = Math.max(...t.datasets.map((d) => measureRich(d.title, g.format.fontSize)));
    expect(W - (left + legX + g.format.fontSize * 1.4 + longest)).toBeLessThan(12);
    // a position the user dragged the legend to is still honoured
    const moved = renderSvg({ ...g, format: { ...g.format, legendDx: 20, legendDy: 5 } }, t);
    expect(moved).toContain(`translate(${(legX + 20).toFixed(2)},5.00)`);
  });
  it("width estimates follow Arial glyph widths and never undershoot", () => {
    // Arial advance widths: "Wild type" = 4.112 em, "Knockout" = 4.169 em
    expect(measureRich("Wild type", 10)).toBeGreaterThanOrEqual(41.12);
    expect(measureRich("Wild type", 10)).toBeLessThan(43.5);
    expect(measureRich("Knockout", 10)).toBeGreaterThanOrEqual(41.69);
  });
  it("automatic text sizes form one scale: axis titles base + 1, graph title base + 3", () => {
    const { t, g } = sampleGraph("twoWay", "bar");
    g.format.title = "Title";
    const svg = renderSvg(g, t);
    expect(svg).toContain(`font-size="${g.format.fontSize + 1}"`);
    expect(svg).toContain(`font-size="${g.format.fontSize + 3}"`);
    g.format.yAxis.titleFontSize = 20;
    expect(renderSvg(g, t)).toContain('font-size="20"');
  });
  it("bar error bars are drawn above the individual points", () => {
    const { t, g } = sampleGraph("twoWay", "bar");
    const svg = renderSvg(g, t);
    const firstPoint = svg.indexOf("<circle");
    const firstError = svg.search(/<g stroke="[^"]+" stroke-width="[\d.]+" fill="none"><line/);
    expect(firstPoint).toBeGreaterThan(0);
    expect(firstError).toBeGreaterThan(firstPoint);
  });
});
