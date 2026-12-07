import { describe, expect, it } from "vitest";
import { newTable } from "../../lib/factory";
import { evaluateTable, recalcTable, shiftFormulaRows, suggestions } from "../../lib/formulas";
import type { DataTable } from "../../types";

function table(): DataTable {
  const t = newTable("column", { datasets: 3, rows: 5 });
  t.datasets[0].values = [[1, 2, 3, 4, null]];
  t.datasets[1].values = [[10, 20, 30, 40, 50]];
  return t;
}
const run = (t: DataTable, f: Record<string, string>) => {
  t.formulas = f;
  recalcTable(t);
  return evaluateTable(t);
};

describe("cell formulas", () => {
  it("arithmetic, precedence, same-row and fixed references", () => {
    const t = table();
    run(t, { "2:0:0": "=A*2+B1^2/100", "2:0:1": "=-A2 + 10%", "2:0:2": "=(A+B)*2", "2:0:4": "=A*2" });
    const c = t.datasets[2].values[0];
    expect(c[0]).toBeCloseTo(1 * 2 + 1);
    expect(c[1]).toBeCloseTo(-2 + 0.1);
    expect(c[2]).toBe(66);
    expect(c[4]).toBeNull(); // blank in → blank out
  });
  it("functions and ranges", () => {
    const t = table();
    run(t, {
      "2:0:0": "=SUM(A1:A5)",
      "2:0:1": "=AVERAGE(A:A)",
      "2:0:2": "=MAX(A1:B2)",
      "2:0:3": "=ROUND(STDEV(B1:B5), 3)",
      "2:0:4": "=IF(B5>45, LOG10(100), 0)",
    });
    expect(t.datasets[2].values[0]).toEqual([10, 2.5, 20, 15.811, 2]);
  });
  it("formulas can use other formulas; cycles and bad names are reported", () => {
    const t = table();
    const r = run(t, { "2:0:0": "=C2*2", "2:0:1": "=A2+1", "2:0:2": "=C3+1", "2:0:3": "=FOO(1)", "2:0:4": "=1/0" });
    expect(t.datasets[2].values[0][0]).toBe(6);
    expect(r.get("2:0:2")?.error).toBe("#CYCLE!");
    expect(r.get("2:0:3")?.error).toBe("#NAME?");
    expect(r.get("2:0:4")?.error).toBe("#DIV/0!");
  });
  it("a total under its own column skips itself", () => {
    const t = table();
    run(t, { "0:0:4": "=SUM(A:A)" });
    expect(t.datasets[0].values[0][4]).toBe(10);
  });
  it("fill down shifts row numbers but not function names", () => {
    expect(shiftFormulaRows("=A1+LOG10(B2)*SUM(A1:A3)", 2)).toBe("=A3+LOG10(B4)*SUM(A3:A5)");
  });
  it("suggests functions and columns", () => {
    const t = table();
    expect(suggestions(t, "=AV").map((s) => s.insert)).toContain("AVERAGE(");
    expect(suggestions(t, "=1+b").some((s) => s.kind === "col" && s.insert === "B")).toBe(true);
    expect(suggestions(t, "12")).toEqual([]);
  });
});
