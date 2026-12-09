import { describe, expect, it } from "vitest";
import { useStore } from "../../store/project";
import { newGraph, newTable } from "../../lib/factory";
import { graphLinked, linkGraph } from "../../lib/groupColors";
import { resolveStyle } from "../../lib/styles";
import type { Project } from "../../types";

function project(): Project {
  const a = newTable("column", { datasets: 2, rows: 3, name: "Experiment 1" });
  const b = newTable("column", { datasets: 3, rows: 3, name: "Experiment 2" });
  a.datasets[0].title = "Vehicle";
  a.datasets[1].title = "Drug";
  b.datasets[0].title = "Drug"; // same group, different position
  b.datasets[1].title = " vehicle ";
  b.datasets[2].title = "Other";
  for (const t of [a, b]) t.datasets.forEach((d, i) => (d.values = [[1 + i, 2 + i, 3 + i]]));
  return { version: 1, name: "x", tables: [a, b], infos: [], analyses: [], graphs: [newGraph(a, "bar"), newGraph(b, "scatter")], layouts: [] };
}
const color = (p: Project, g: number, ds: number) => resolveStyle(p.graphs[g], ds).color;

describe("group colors shared by every graph", () => {
  it("links groups by name, whatever their position", () => {
    useStore.getState().load(project());
    const g0 = useStore.getState().project.graphs[0].id;
    useStore.getState().apply((d) => linkGraph(d, g0));
    const p = useStore.getState().project;
    expect(Object.keys(p.groupColors!)).toEqual(["vehicle", "drug"]);
    expect(color(p, 1, 1)).toBe(color(p, 0, 0)); // Vehicle
    expect(color(p, 1, 0)).toBe(color(p, 0, 1)); // Drug
    expect(graphLinked(p, p.graphs[1])).toBe(true);
  });

  it("a color changed in one graph changes in every graph, and undo restores it", () => {
    useStore.getState().load(project());
    const g0 = useStore.getState().project.graphs[0].id;
    useStore.getState().apply((d) => linkGraph(d, g0));
    useStore.getState().apply((d) => {
      const g = d.graphs[1];
      g.datasetStyles = { ...g.datasetStyles, 0: { ...g.datasetStyles?.[0], color: "#123456" } };
    });
    let p = useStore.getState().project;
    expect(p.groupColors!.drug).toBe("#123456");
    expect(color(p, 0, 1)).toBe("#123456");
    useStore.getState().undo();
    p = useStore.getState().project;
    expect(color(p, 0, 1)).not.toBe("#123456");
  });

  it("a graph can keep its own colors", () => {
    useStore.getState().load(project());
    const [g0, g1] = useStore.getState().project.graphs.map((g) => g.id);
    useStore.getState().apply((d) => {
      d.graphs[1].format.independentColors = true;
      d.graphs[1].datasetStyles = { 0: { color: "#00ff00" } };
    });
    useStore.getState().apply((d) => linkGraph(d, g0));
    const p = useStore.getState().project;
    expect(color(p, 1, 0)).toBe("#00ff00");
    expect(graphLinked(p, p.graphs.find((g) => g.id === g1)!)).toBe(false);
  });

  it("new graphs pick up the group colors", () => {
    useStore.getState().load(project());
    const g0 = useStore.getState().project.graphs[0].id;
    useStore.getState().apply((d) => linkGraph(d, g0));
    useStore.getState().apply((d) => void d.graphs.push(newGraph(d.tables[1], "box")));
    const p = useStore.getState().project;
    expect(color(p, 2, 1)).toBe(p.groupColors!.vehicle);
  });
});
