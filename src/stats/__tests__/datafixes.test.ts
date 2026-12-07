/** Regression tests for data-table bugs found in the December 2026 review. */
import { describe, it, expect } from "vitest";
import { rewriteFormulaRefs, recalcTable } from "../../lib/formulas";
import { parseDelimited, parseProject } from "../../lib/io";
import { newTable } from "../../lib/factory";
import { remapTableReferences } from "../../lib/actions";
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
