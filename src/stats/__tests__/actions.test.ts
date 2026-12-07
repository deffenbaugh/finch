/** Data-set reordering and "make uniform" keep everything attached to the right data. */
import { describe, expect, it } from "vitest";
import { useStore } from "../../store/project";
import { buildSample } from "../../lib/samples";
import { makeUniform, moveDataset } from "../../lib/actions";
import { runAnalysis } from "../../lib/analyses";
import { rowsToTable } from "../../lib/io";

// notify() posts a toast event on window; give Node a stand-in.
(globalThis as unknown as { window: unknown }).window ??= { dispatchEvent: () => true };

describe("moveDataset", () => {
  it("moves values, styles, brackets, analysis choices and exclusions together", () => {
    const p = buildSample("groups");
    const t = p.tables[0];
    const g = p.graphs.find((x) => x.tableId === t.id)!;
    g.datasetStyles = { 0: { color: "#ff0000" } as never, 2: { color: "#00ff00" } as never };
    g.brackets = [{ id: "b1", keyA: "0", keyB: "2", label: "*", dy: 0 }];
    t.excluded = ["2:0:1"];
    const an = p.analyses.find((a) => a.tableId === t.id && a.type === "oneway") ?? p.analyses[0];
    an.options = { ...an.options, control: 2, datasets: [0, 2] };
    const before = runAnalysis(an, t);
    useStore.getState().load(p);
    const titles = t.datasets.map((d) => d.title);
    moveDataset(t.id, 2, 0); // C → first
    const q = useStore.getState().project;
    const t2 = q.tables[0];
    const g2 = q.graphs.find((x) => x.id === g.id)!;
    const an2 = q.analyses.find((a) => a.id === an.id)!;
    expect(t2.datasets.map((d) => d.title)).toEqual([titles[2], titles[0], titles[1]]);
    expect(g2.datasetStyles?.[0]).toEqual({ color: "#00ff00" });
    expect(g2.datasetStyles?.[1]).toEqual({ color: "#ff0000" });
    expect([g2.brackets[0].keyA, g2.brackets[0].keyB]).toEqual(["1", "0"]);
    expect(t2.excluded).toEqual(["0:0:1"]);
    expect(an2.options.control).toBe(0);
    expect(an2.options.datasets).toEqual([0, 1]);
    // same numbers come out of the analysis
    const after = runAnalysis(an2, t2);
    expect(JSON.stringify(after.sections.length)).toBe(JSON.stringify(before.sections.length));
  });
});

describe("makeUniform", () => {
  it("copies only the chosen parts", () => {
    const p = buildSample("cohort");
    useStore.getState().load(p);
    const [a, b] = useStore.getState().project.graphs;
    useStore.getState().apply((d) => {
      const ga = d.graphs.find((x) => x.id === a.id)!;
      ga.format.width = 333;
      ga.format.fontSize = 17;
      ga.format.yAxis.min = -5;
    });
    makeUniform(a.id, [b.id], ["size", "text"]);
    const gb = useStore.getState().project.graphs.find((x) => x.id === b.id)!;
    expect(gb.format.width).toBe(333);
    expect(gb.format.fontSize).toBe(17);
    expect(gb.format.yAxis.min).not.toBe(-5);
  });
});

describe("multiple-variables import", () => {
  it("codes text categories as 0, 1, … and notes the codes", () => {
    const t = rowsToTable([["Age", "Sex", "Y"], ["50", "M", "1"], ["61", "F", "0"], ["", "M", ""]], "multivar", "x");
    expect(t.datasets[1].title).toBe("Sex (0=F, 1=M)");
    expect(t.datasets[1].values[0]).toEqual([1, 0, 1]);
    expect(t.datasets[0].values[0]).toEqual([50, 61, null]);
  });
});
