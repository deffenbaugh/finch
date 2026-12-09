/** Regression tests for data-table bugs found in the December 2026 review. */
import { describe, it, expect } from "vitest";
import { rewriteFormulaRefs, recalcTable } from "../../lib/formulas";
import { NEWER_FILE_WARNING, parseDelimited, parseProject, parseProjectWithWarnings } from "../../lib/io";
import { newTable } from "../../lib/factory";
import { DELETED_DATASET_NOTE, remapTableReferences, type AnalysisOptionsWithNote } from "../../lib/actions";
import { normalizeShape, pruneOutOfShapeKeys, summarize, survivalIssues, survivalSubjects, transformProblem, transformTable } from "../../lib/tableData";
import { deleteSheet } from "../../store/project";
import type { Project } from "../../types";

describe("formula references follow edits", () => {
  it("deleting a row turns references to it into #REF! and shifts later rows", () => {
    const t = newTable("column");
    t.formulas = { "1:0:0": "=A3+A5", "1:0:1": "=SUM(A2:A4)" };
    // delete row 3 (index 2)
    const row = (r: number) => (r < 2 ? r : r === 2 ? null : r - 1);
    rewriteFormulaRefs(t, { row, oldRows: 10 });
    expect(t.formulas["1:0:0"]).toBe("=#REF!+A4");
    expect(t.formulas["1:0:1"]).toBe("=SUM(A2:A3)");
  });
  it("deleting a data set rewrites column letters; functions and strings are untouched", () => {
    const t = newTable("column");
    t.formulas = { "2:0:0": '=IF(C1>0, B1, "A1")+ABS(C)' };
    rewriteFormulaRefs(t, { col: (i) => (i === 0 ? null : i - 1) });
    expect(t.formulas["2:0:0"]).toBe('=IF(B1>0, A1, "A1")+ABS(B)');
  });
  it("a #REF! formula reports #REF!", () => {
    const t = newTable("column");
    t.datasets[0].values[0][0] = 1;
    t.formulas = { "1:0:0": "=#REF!*2" };
    recalcTable(t);
    expect(t.datasets[1].values[0][0]).toBeNull();
  });
});

describe("references from graphs and analyses", () => {
  it("drops brackets and options that pointed at a deleted data set", () => {
    const t = newTable("column");
    const p = {
      version: 1, name: "x", tables: [t], infos: [], layouts: [],
      analyses: [{ id: "a", name: "a", type: "ttest", tableId: t.id, options: { a: 0, b: 2, datasets: [0, 1, 2] } }],
      graphs: [{ id: "g", name: "g", tableId: t.id, kind: "bar", format: {}, brackets: [
        { id: "1", keyA: "0", keyB: "1", label: "", dy: 0 },
        { id: "2", keyA: "0", keyB: "2", label: "", dy: 0 },
      ], datasetStyles: { 1: { color: "red" }, 2: { color: "blue" } } }],
    } as unknown as Project;
    remapTableReferences(p, t.id, { ds: (i) => (i === 1 ? null : i > 1 ? i - 1 : i) });
    expect(p.graphs[0].brackets.map((b) => `${b.keyA}-${b.keyB}`)).toEqual(["0-1"]);
    expect(p.graphs[0].datasetStyles).toEqual({ 1: { color: "blue" } });
    expect(p.analyses[0].options).toEqual({ a: 0, b: 1, datasets: [0, 1] });
  });
});

describe("CSV parsing", () => {
  it("detects semicolon-separated files with decimal commas", () => {
    expect(parseDelimited("A;B\n1,5;2\n3;4,25\n")).toEqual([["A", "B"], ["1,5", "2"], ["3", "4,25"]]);
  });
  it("a quote inside a value is kept", () => {
    expect(parseDelimited('Pipe,Size\n5" pipe,3\n"a, b",4')).toEqual([["Pipe", "Size"], ['5" pipe', "3"], ["a, b", "4"]]);
  });
});

describe("project files", () => {
  it("missing arrays and fields are filled in", () => {
    const p = parseProject(JSON.stringify({ tables: [{ id: "t", kind: "column", datasets: [{ title: "A", values: [[1, 2]] }] }] }));
    expect(p.graphs).toEqual([]);
    expect(p.tables[0].nRows).toBe(2);
    expect(p.tables[0].excluded).toEqual([]);
  });
});

describe("transforms make a snapshot and respect Mean / SD / N tables", () => {
  const summaryGrouped = () => {
    const t = newTable("grouped", { datasets: 2, rows: 2, entryMode: "meanSdN" });
    t.datasets[0].values = [[50, 100], [5, 10], [3, 3]];
    t.datasets[1].values = [[100, 200], [10, 20], [3, 3]];
    return t;
  };
  it("drops the file link and the formulas", () => {
    const t = newTable("column", { datasets: 2, rows: 3 });
    t.datasets[0].values[0] = [1, 10, 100];
    t.formulas = { "1:0:0": "=A1*2" };
    t.link = { path: "/x.csv", modified: 1 };
    recalcTable(t);
    const c = transformTable(t, "log10y");
    expect(c.link).toBeUndefined();
    expect(c.formulas).toBeUndefined();
    expect(c.datasets[1].values[0][0]).toBeCloseTo(Math.log10(2));
  });
  it("normalizing to a control scales the SD with the mean", () => {
    const c = transformTable(summaryGrouped(), "normalizeControl", 1);
    expect(c.datasets[0].values).toEqual([[50, 50], [5, 5], [3, 3]]);
    expect(c.datasets[1].values).toEqual([[100, 100], [10, 10], [3, 3]]);
  });
  it("subtracting a baseline leaves the SD alone; min-max uses the means", () => {
    const b = transformTable(summaryGrouped(), "baselineFirstRow");
    expect(b.datasets[0].values).toEqual([[0, 50], [5, 10], [3, 3]]);
    const m = transformTable(summaryGrouped(), "normalizeMinMax");
    expect(m.datasets[0].values).toEqual([[0, 100], [10, 20], [3, 3]]);
  });
  it("column tables of means use the means", () => {
    const t = newTable("column", { datasets: 2, rows: 1, entryMode: "meanSdN" });
    t.datasets[0].values = [[50], [5], [3]];
    t.datasets[1].values = [[100], [10], [3]];
    const c = transformTable(t, "normalizeControl", 0);
    expect(c.datasets.map((d) => d.values)).toEqual([[[100], [10], [3]], [[200], [20], [3]]]);
  });
  it("log of a mean and SD is refused with a message", () => {
    expect(transformProblem(summaryGrouped(), "log10y")).toMatch(/raw replicate/);
    expect(() => transformTable(summaryGrouped(), "log10y")).toThrow(/SD/);
    expect(transformProblem(summaryGrouped(), "log10x")).toBeNull();
  });
});

describe("table shape and entry rules", () => {
  it("fewer replicates drop exclusions and formulas of the removed subcolumns", () => {
    const t = newTable("grouped", { datasets: 2, rows: 3, replicates: 3 });
    t.excluded = ["0:2:0", "0:0:1", "5:0:0", "-1:0:1", "0:0:9"];
    t.formulas = { "1:2:0": "=1", "1:0:0": "=2" };
    t.replicates = 2;
    normalizeShape(t);
    expect(t.excluded).toEqual(["0:0:1", "-1:0:1"]);
    expect(t.formulas).toEqual({ "1:0:0": "=2" });
    const u = newTable("column", { datasets: 1, rows: 2 });
    u.excluded = ["0:1:0", "0:0:1"];
    pruneOutOfShapeKeys(u);
    expect(u.excluded).toEqual(["0:0:1"]);
  });
  it("a blank N is missing, not N = 1", () => {
    const t = newTable("column", { datasets: 2, rows: 1, entryMode: "meanSdN" });
    t.datasets[0].values = [[10], [2], [null]];
    t.datasets[1].values = [[10], [2], [5]];
    expect(summarize(t, 0, 0)).toBeNull();
    expect(summarize(t, 1, 0)?.n).toBe(5);
  });
  it("survival codes other than 0 / 1 and negative times are left out and counted", () => {
    const t = newTable("survival", { datasets: 1, rows: 5 });
    t.x = [1, 2, 3, -4, 5];
    t.datasets[0].values[0] = [1, 0, 2, 1, -1];
    expect(survivalSubjects(t, 0)).toEqual([{ time: 1, event: 1 }, { time: 2, event: 0 }]);
    const issues = survivalIssues(t);
    expect([issues.badCodes, issues.negativeTimes]).toEqual([2, 1]);
    expect(issues.note).toMatch(/2 values other than 1/);
  });
});

describe("project files are repaired", () => {
  it("newer files warn; bad x values, unknown kinds, missing panels and dangling references are fixed", () => {
    const t = newTable("column", { datasets: 1, rows: 2 });
    const xy = { ...newTable("xy", { datasets: 1, rows: 2 }), x: ["abc", 2] };
    const text = JSON.stringify({
      format: "finch", fileVersion: 999, name: "p",
      tables: [t, xy, { id: "nokind", datasets: [] }],
      graphs: [{ id: "g", tableId: "gone", format: {} }],
      analyses: [{ id: "a", tableId: "gone", type: "ttest", options: {} }],
      layouts: [{ id: "l", name: "L" }, { id: "l2", panels: [{ id: "p", graphId: "missing", x: 0, y: 0, w: 1, h: 1 }] }],
    });
    const { project, warnings } = parseProjectWithWarnings(text);
    expect(warnings[0]).toBe(NEWER_FILE_WARNING);
    expect(warnings.join(" ")).toMatch(/type is missing/);
    expect(warnings.join(" ")).toMatch(/2 analyses or graphs/);
    expect(project.tables.map((x) => x.id)).toEqual([t.id, xy.id]);
    expect(project.tables[1].x).toEqual([null, 2]);
    expect(project.layouts.map((l) => l.panels)).toEqual([[], []]);
    expect(parseProjectWithWarnings(JSON.stringify({ tables: [] })).warnings).toEqual([]);
  });
  it("deleting a table whose layout has no panel list doesn't crash", () => {
    const t = newTable("column");
    const p = { version: 1, name: "x", tables: [t], infos: [], analyses: [], graphs: [], layouts: [{ id: "l" }] } as unknown as Project;
    expect(() => deleteSheet(p, { type: "table", id: t.id })).not.toThrow();
    expect(p.layouts[0].panels).toEqual([]);
  });
});

describe("curve-fit parameters renamed in file version 4", () => {
  it("older files keep their fixed values, initial values, shared and compared parameters", () => {
    const t = newTable("xy", { datasets: 1, rows: 2 });
    const text = JSON.stringify({
      format: "finch", fileVersion: 3, name: "p", tables: [t], graphs: [], layouts: [],
      analyses: [
        { id: "a1", tableId: t.id, type: "nonlin", options: { model: "log_inhibitor_4pl", constraints: { HillSlope: { mode: "fixed", value: -1 } }, initialValues: { HillSlope: -2 }, shared: ["HillSlope", "Top"], compareParam: "HillSlope" } },
        { id: "a2", tableId: t.id, type: "nonlin", options: { model: "competitive_ki", constraints: { RadioligandNM: { mode: "fixed", value: 2 }, HotKdNM: { mode: "fixed", value: 1 } } } },
        { id: "a3", tableId: t.id, type: "nonlin", options: { model: "straight_line", compareParam: "YIntercept" } },
        { id: "a4", tableId: t.id, type: "nonlin", options: { useEquation: true, equation: "Y = A*X^HillSlope", initialValues: { HillSlope: 1 } } },
        { id: "a5", tableId: t.id, type: "nonlin", options: { initialValues: { HillSlope: 1 } } },
      ],
    });
    const o = parseProject(text).analyses.map((a) => a.options);
    expect(o[0].constraints).toEqual({ nH: { mode: "fixed", value: -1 } });
    expect(o[0].initialValues).toEqual({ nH: -2 });
    expect(o[0].shared).toEqual(["nH", "Top"]);
    expect(o[0].compareParam).toBe("nH");
    expect(Object.keys(o[1].constraints!)).toEqual(["LigandConc", "LigandKd"]);
    expect(o[2].compareParam).toBe("Intercept");
    expect(o[3].initialValues).toEqual({ HillSlope: 1 }); // a typed equation keeps its own names
    expect(o[4].initialValues).toEqual({ nH: 1 }); // no model saved = the default four-parameter model
  });
});

describe("deleting a compared data set", () => {
  it("is flagged instead of quietly comparing other data sets", () => {
    const t = newTable("column", { datasets: 3 });
    const p = {
      version: 1, name: "x", tables: [t], infos: [], layouts: [], graphs: [],
      analyses: [{ id: "a", name: "a", type: "ttest", tableId: t.id, options: { a: 1, b: 2 } }],
    } as unknown as Project;
    remapTableReferences(p, t.id, { ds: (i) => (i === 1 ? null : i > 1 ? i - 1 : i) });
    const o = p.analyses[0].options as AnalysisOptionsWithNote;
    expect(o.b).toBe(1);
    expect(o.a).toBeUndefined();
    expect(o.deletedDataset).toBe(DELETED_DATASET_NOTE);
  });
});
