/** Integration tests for table handling, transforms, import/export and the analysis runner. */
import { describe, expect, it } from "vitest";
import { buildSample, SAMPLES } from "../../lib/samples";
import { ANALYSES, runAnalysis } from "../../lib/analyses";
import { parseDelimited, rowsToTable, tableToRows, parseProject, serializeProject } from "../../lib/io";
import { transformTable, columnValues, summarize, xyPoints } from "../../lib/tableData";
import { newTable } from "../../lib/factory";
import { unpairedTTest } from "../index";

describe("tutorial data sets", () => {
  for (const s of SAMPLES) {
    it(`${s.id}: every analysis runs without error and produces results`, () => {
      const p = buildSample(s.id);
      // the figure tutorial gathers six tables onto one layout; every other tutorial has one table
      expect(p.tables.length).toBe(s.id === "figure" ? 6 : 1);
      expect(p.graphs.length).toBeGreaterThan(0);
      for (const l of p.layouts) for (const pn of l.panels) expect(p.graphs.some((g) => g.id === pn.graphId)).toBe(true);
      for (const a of p.analyses) {
        const r = runAnalysis(a, p.tables.find((t) => t.id === a.tableId));
        expect(r.error).toBeUndefined();
        expect(r.sections.length).toBeGreaterThan(0);
      }
    });
  }
  it("the figure tutorial puts six graphs, each from its own table, on one layout", () => {
    const p = buildSample("figure");
    expect(p.layouts.length).toBe(1);
    expect(p.layouts[0].panels.length).toBe(6);
    expect(new Set(p.graphs.map((g) => g.tableId)).size).toBe(6);
  });
  it("every analysis type runs with default options on every sample it applies to", () => {
    let ran = 0;
    for (const s of SAMPLES) {
      const p = buildSample(s.id);
      const t = p.tables[0];
      for (const info of ANALYSES.filter((a) => a.kinds.includes(t.kind))) {
        // Mantel-Haenszel needs two or more strata; a single 2×2 table is correctly refused
        if (info.type === "mantelhaenszel" && t.kind === "contingency" && t.nRows < 4) continue;
        // two-way ANOVA on an XY table needs two or more curves (data sets)
        if (info.type === "twoway" && t.kind === "xy" && t.datasets.length < 2) continue;
        const r = runAnalysis({ id: "x", name: info.label, tableId: t.id, type: info.type, options: info.defaults(t) }, t);
        expect(r.error, `${s.id}/${info.type}: ${r.error}`).toBeUndefined();
        expect(r.sections.length).toBeGreaterThan(0);
        expect(JSON.stringify(r.sections)).not.toMatch(/NaN|undefined/);
        ran++;
      }
    }
    expect(ran).toBeGreaterThan(15);
    // every analysis on every sample takes several seconds when the whole suite runs in parallel
  }, 60_000);
  it("one-way ANOVA supports Holm-Šídák and Games-Howell post tests", () => {
    const t = newTable("column", { datasets: 3, rows: 6 });
    t.datasets[0].values[0] = [1, 2, 3, 2, 1, 2];
    t.datasets[1].values[0] = [4, 5, 6, 5, 4, 7];
    t.datasets[2].values[0] = [2, 9, 1, 8, 3, 7];
    for (const postHoc of ["holm", "gameshowell"] as const) {
      const r = runAnalysis({ id: "a", name: "x", tableId: t.id, type: "oneway", options: { datasets: [0, 1, 2], postHoc } }, t);
      expect(r.error).toBeUndefined();
      expect(r.brackets.length).toBe(3);
    }
  });
  it("multiple t tests produce per-row brackets and q values", () => {
    const t = newTable("grouped", { datasets: 2, rows: 4, replicates: 3 });
    t.datasets[0].values = [[1, 2, 3, 4], [1.2, 2.1, 3.3, 4.2], [0.9, 2.2, 2.8, 3.9]];
    t.datasets[1].values = [[1.1, 5, 3.1, 9], [1.0, 5.4, 3.2, 9.5], [1.3, 5.2, 2.9, 9.1]];
    const r = runAnalysis({ id: "a", name: "x", tableId: t.id, type: "multiplet", options: { a: 0, b: 1, fdr: "bky", fdrQ: 1 } }, t);
    expect(r.error).toBeUndefined();
    expect(r.brackets.map((b) => b.keyA)).toEqual(["0:0", "1:0", "2:0", "3:0"]);
  });
  it("dose-response fit recovers IC50 near the simulated value", () => {
    const p = buildSample("doseResponse");
    const r = runAnalysis(p.analyses[0], p.tables[0]);
    expect(r.curves.length).toBe(2);
    const t = p.tables[0];
    // Curve for compound 1 should cross 50% near log IC50 = -7.4
    const c = r.curves[0];
    let best = 0;
    let bestD = Infinity;
    for (let x = -9; x <= -6; x += 0.001) {
      const d = Math.abs(c.predict(x) - 52);
      if (d < bestD) (bestD = d), (best = x);
    }
    expect(Math.abs(best - -7.4)).toBeLessThan(0.15);
    expect(xyPoints(t, 0).length).toBe(36);
  });
  it("two-way sample produces bracket sources keyed by row:column", () => {
    const p = buildSample("twoWay");
    const r = runAnalysis(p.analyses[0], p.tables[0]);
    expect(r.brackets.length).toBe(3);
    expect(r.brackets[0].keyA).toBe("0:0");
    expect(r.brackets[0].keyB).toBe("0:1");
  });
});

describe("excluded values", () => {
  it("are ignored by analyses but kept in the table", () => {
    const t = newTable("column", { datasets: 2, rows: 5 });
    t.datasets[0].values = [[1, 2, 3, 4, 100]];
    t.datasets[1].values = [[2, 3, 4, 5, 6]];
    t.excluded = ["0:0:4"];
    const vals = columnValues(t, 0).filter((v) => v != null);
    expect(vals).toEqual([1, 2, 3, 4]);
    expect(t.datasets[0].values[0][4]).toBe(100);
    const r = runAnalysis({ id: "a", name: "t", tableId: t.id, type: "ttest", options: { a: 0, b: 1 } }, t);
    const ref = unpairedTTest([1, 2, 3, 4], [2, 3, 4, 5, 6]);
    const pRow = r.sections[1].rows!.find((x) => x[0] === "P value")!;
    expect(pRow[1]).toBe(ref.p.toFixed(4));
  });
});

describe("summary-data entry (Mean, SD, N)", () => {
  it("t test from summary statistics matches raw-data t test", () => {
    const a = [4.1, 5.2, 6.3, 5.5, 4.9];
    const b = [6.8, 7.1, 5.9, 7.7, 8.2];
    const raw = unpairedTTest(a, b);
    const t = newTable("column", { entryMode: "meanSdN", datasets: 2, rows: 1 });
    const sd = (x: number[]) => {
      const m = x.reduce((p, c) => p + c, 0) / x.length;
      return Math.sqrt(x.reduce((p, c) => p + (c - m) ** 2, 0) / (x.length - 1));
    };
    const mean = (x: number[]) => x.reduce((p, c) => p + c, 0) / x.length;
    t.datasets[0].values = [[mean(a)], [sd(a)], [5]];
    t.datasets[1].values = [[mean(b)], [sd(b)], [5]];
    expect(summarize(t, 0, 0)!.mean).toBeCloseTo(mean(a), 12);
    const r = runAnalysis({ id: "a", name: "t", tableId: t.id, type: "ttest", options: { a: 0, b: 1 } }, t);
    expect(r.sections[1].rows!.find((x) => x[0] === "P value")![1]).toBe(raw.p.toFixed(4));
  });
});

describe("transforms", () => {
  it("log10 X / Y, normalize and baseline subtraction", () => {
    const t = newTable("xy", { replicates: 1, datasets: 1, rows: 3 });
    t.x = [1, 10, 100];
    t.datasets[0].values = [[10, 55, 100]];
    expect(transformTable(t, "log10x").x).toEqual([0, 1, 2]);
    expect(transformTable(t, "log10y").datasets[0].values[0]).toEqual([1, Math.log10(55), 2]);
    expect(transformTable(t, "normalizeMinMax").datasets[0].values[0]).toEqual([0, 50, 100]);
    expect(transformTable(t, "baselineFirstRow").datasets[0].values[0]).toEqual([0, 45, 90]);
    // original untouched
    expect(t.x).toEqual([1, 10, 100]);
  });
});

describe("import / export", () => {
  it("parses CSV with quotes and TSV", () => {
    expect(parseDelimited('a,"b,c",d\n1,2,3\n')).toEqual([
      ["a", "b,c", "d"],
      ["1", "2", "3"],
    ]);
    expect(parseDelimited("x\ty\n1\t2")).toEqual([
      ["x", "y"],
      ["1", "2"],
    ]);
  });
  it("round-trips an XY table through rows", () => {
    const rows = [
      ["Dose", "Resp", "Resp", "Ctrl", "Ctrl"],
      ["1", "10", "11", "5", "6"],
      ["2", "20", "21", "6", "7"],
    ];
    const t = rowsToTable(rows, "xy", "Imported", 2);
    expect(t.xTitle).toBe("Dose");
    expect(t.datasets.length).toBe(2);
    expect(t.datasets[0].title).toBe("Resp");
    expect(t.datasets[1].values[1]).toEqual([6, 7]);
    const back = tableToRows(t);
    expect(back[1]).toEqual(["1", "10", "11", "5", "6"]);
    expect(rowsToTable(back, "xy", "Again", 2).datasets[1].values[1]).toEqual([6, 7]);
  });
  it("project files serialize and parse", () => {
    const p = buildSample("paired");
    const q = parseProject(serializeProject(p));
    expect(q.tables[0].datasets[0].values).toEqual(p.tables[0].datasets[0].values);
    expect(q.graphs[0].kind).toBe("beforeAfter");
  });
});
