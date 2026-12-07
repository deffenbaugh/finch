/** Graph engine: axis scales and tick formatting, style resolution, and rendering of every graph type with all options on. */
import { describe, expect, it } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { buildSample, SAMPLES } from "../../lib/samples";
import { runAnalysis } from "../../lib/analyses";
import { allowedGraphKinds } from "../../lib/factory";
import { axisDefaults, migrateGraph, resolveStyle } from "../../lib/styles";
import { buildAxis, formatTick } from "../../graph/scales";
import { GraphView } from "../../graph/GraphView";
import type { GraphSpec } from "../../types";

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
    const a = buildAxis({ ...axisDefaults(""), scale: "log10" }, 3, 4500, 100, false);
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
    expect(formatTick(2000, { ...base, numberFormat: "power10" }, [])).toBe("2.0×10^{3}");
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
