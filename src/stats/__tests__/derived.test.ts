import { describe, expect, it } from "vitest";
import { applySteps, dependents, newDerivedTable, recalcDerived, stepLabel } from "../../lib/derived";
import { recalcProject } from "../../lib/formulas";
import { parseProjectWithWarnings, serializeProject } from "../../lib/io";
import { buildSample } from "../../lib/samples";
import { transformTable } from "../../lib/tableData";
import type { Project } from "../../types";

const groups = (): Project => buildSample("groups");

describe("calculated tables", () => {
  it("follow their source when its values change, and keep data-set ids for graph styles", () => {
    const p = groups();
    const src = p.tables[0];
    const d = newDerivedTable(src, [{ kind: "normalizeControl", control: 0 }]);
    p.tables.push(d);
    const ids = d.datasets.map((x) => x.id);
    expect(d.derived!.sourceId).toBe(src.id);
    src.datasets[0].values[0][0] = (src.datasets[0].values[0][0] as number) * 2;
    recalcProject(p);
    const fresh = transformTable(src, "normalizeControl", 0);
    expect(d.datasets.map((x) => x.values)).toEqual(fresh.datasets.map((x) => x.values));
    expect(d.datasets.map((x) => x.id)).toEqual(ids);
    // a new group in the source appears in the calculated table too
    src.datasets.push({ id: "new", title: "New", values: [src.datasets[0].values[0].map((v) => (v == null ? null : v + 1))] });
    recalcProject(p);
    expect(d.datasets.map((x) => x.title)).toEqual(src.datasets.map((x) => x.title));
    expect(d.datasets[3].id).not.toBe("new");
  });

  it("applies steps in order, chains through other calculated tables, and reports failing steps", () => {
    const p = groups();
    const src = p.tables[0];
    const a = newDerivedTable(src, [{ kind: "multiply", factor: 2 }]);
    const b = newDerivedTable(a, [{ kind: "log10y" }]);
    p.tables.push(b, a); // b listed before its source a: order is worked out
    src.datasets[1].values[0][0] = 50;
    recalcProject(p);
    expect(a.datasets[1].values[0][0]).toBe(100);
    expect(b.datasets[1].values[0][0]).toBeCloseTo(2, 12);
    expect(dependents(p, src.id).map((t) => t.id)).toEqual([a.id, b.id]);
    expect(applySteps(src, [{ kind: "multiply", factor: 10 }, { kind: "baselineFirstRow" }]).datasets[0].values[0][0]).toBe(0);
    // multiply by zero is refused, with the step named
    a.derived!.steps = [{ kind: "multiply", factor: 0 }];
    recalcDerived(p);
    expect(a.derived!.error).toMatch(/^Step 1 \(Y = Y × 0\): Multiply by a number other than 0/);
    expect(a.datasets[1].values[0][0]).toBe(100); // last good values kept
    // a deleted source is explained
    p.tables = p.tables.filter((t) => t.id !== src.id);
    recalcDerived(p);
    expect(a.derived!.error).toMatch(/deleted/);
  });

  it("normalizes to the first row, takes log2 and ln, and labels steps with the control's name", () => {
    const p = buildSample("twoWay");
    const t = p.tables[0];
    const n = applySteps(t, [{ kind: "normalizeFirstRow" }]);
    expect(n.datasets.every((d) => Math.abs(d.values.reduce((s, c) => s + (c[0] as number), 0) / d.values.length - 100) < 1e-9)).toBe(true);
    const v = t.datasets[0].values[0][0] as number;
    expect(applySteps(t, [{ kind: "log2y" }]).datasets[0].values[0][0]).toBeCloseTo(Math.log2(v), 12);
    expect(applySteps(t, [{ kind: "lny" }]).datasets[0].values[0][0]).toBeCloseTo(Math.log(v), 12);
    expect(stepLabel({ kind: "baselineDataset", control: 1 }, t)).toBe(`Subtract baseline: control data set (row by row) (${t.datasets[1].title})`);
  });

  it("is saved and read back, and damaged steps are dropped", () => {
    const p = groups();
    p.tables.push(newDerivedTable(p.tables[0], [{ kind: "normalizeMinMax" }]));
    const obj = JSON.parse(serializeProject(p));
    obj.tables[1].derived.steps.push({ kind: "explode" }, { kind: "multiply", factor: "x" });
    const back = parseProjectWithWarnings(JSON.stringify(obj)).project;
    expect(back.tables[1].derived!.steps).toEqual([{ kind: "normalizeMinMax" }, { kind: "multiply", factor: 1 }]);
    obj.tables[1].derived = "nonsense";
    expect(parseProjectWithWarnings(JSON.stringify(obj)).project.tables[1].derived).toBeUndefined();
  });
});

describe("calculated tables in the methods paragraph", () => {
  it("says how the analyzed values were calculated", async () => {
    const { methodsText } = await import("../../lib/methods");
    const p = groups();
    const d = newDerivedTable(p.tables[0], [{ kind: "normalizeControl", control: 0 }, { kind: "log10y" }], "Normalized");
    p.tables.push(d);
    p.analyses.push({ ...p.analyses[0], id: "an-d", tableId: d.id });
    const text = methodsText(p, ["an-d"]).paragraph;
    expect(text).toContain(`Before analysis of Normalized, values were expressed as a percentage of the mean of ${p.tables[0].datasets[0].title}, and then values were log10-transformed.`);
  });
});
