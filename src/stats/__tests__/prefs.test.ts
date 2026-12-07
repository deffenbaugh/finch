import { describe, it, expect, beforeEach } from "vitest";
import { formatTick } from "../../graph/scales";
import { axisDefaults, resolveStyle } from "../../lib/styles";
import { newGraph, newTable } from "../../lib/factory";
import { getSettings, setGraphPref, resetGraphPrefs } from "../../lib/settings";

// settings.ts touches window/localStorage
const mem: Record<string, string> = {};
(globalThis as any).window ??= { dispatchEvent: () => true, addEventListener: () => {}, matchMedia: () => null };
(globalThis as any).localStorage ??= { getItem: (k: string) => mem[k] ?? null, setItem: (k: string, v: string) => (mem[k] = v), removeItem: (k: string) => delete mem[k] };

describe("axis number formats", () => {
  const ax = (numberFormat: any, decimals: number | null = null) => ({ ...axisDefaults(""), numberFormat, decimals });
  it("SI prefixes", () => {
    expect(formatTick(1500, ax("si"), [0, 500])).toBe("1.5k");
    expect(formatTick(2e6, ax("si"), [0, 1e6])).toBe("2M");
    expect(formatTick(0.000005, ax("si"), [0, 1e-6])).toBe("5µ");
    expect(formatTick(0, ax("si"), [0, 1])).toBe("0");
  });
  it("E and e notation and ×10", () => {
    expect(formatTick(1200, ax("scientific"), [0, 100])).toBe("1.2E3");
    expect(formatTick(1200, ax("exponential"), [0, 100])).toBe("1.2e+3");
    expect(formatTick(0.012, ax("exponential"), [0, 0.01])).toBe("1.2e-2");
    expect(formatTick(1200, ax("power10"), [0, 100])).toBe("1.2×10^{3}");
  });
});

describe("graph preferences", () => {
  beforeEach(() => resetGraphPrefs());
  it("new graphs start from the preferences; unset options stay automatic", () => {
    const t = newTable("column");
    const before = newGraph(t, "scatter");
    setGraphPref("format", "pointSize", 9);
    setGraphPref("axis", "tickLength", 2);
    setGraphPref("bracket", "tipLength", 0);
    setGraphPref("dataset", "errorWidth", 2.5);
    const g = newGraph(t, "scatter");
    expect(g.format.pointSize).toBe(9);
    expect(g.format.xAxis.tickLength).toBe(2);
    expect(g.format.yAxis.tickLength).toBe(2);
    expect(g.format.bracketStyle.tipLength).toBe(0);
    expect(resolveStyle(g, 0).errorWidth).toBe(2.5);
    // per-data-set override still wins
    g.datasetStyles = { 0: { errorWidth: 4 } };
    expect(resolveStyle(g, 0).errorWidth).toBe(4);
    // an option left alone keeps the automatic per-kind value
    expect(g.format.centerLine).toBe(before.format.centerLine);
    expect(getSettings().graph.format.centerLine).toBeUndefined();
  });
  it("clearing a preference restores the automatic default", () => {
    setGraphPref("format", "pointSize", 9);
    setGraphPref("format", "pointSize", undefined);
    expect(newGraph(newTable("column"), "scatter").format.pointSize).toBe(5);
  });
});
