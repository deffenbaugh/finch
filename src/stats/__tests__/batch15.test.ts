/**
 * Regression tests for the December 2026 batch of reported issues: new graphs ask for their table, preferences
 * and style profiles, renaming, live P values on brackets, the row factor's name, axis-label spacing,
 * horizontal graphs and graphs of chosen variables.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const mem = vi.hoisted(() => new Map<string, string>());
vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => false, invoke: async () => null }));
(globalThis as unknown as { localStorage: unknown }).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, v),
  removeItem: (k: string) => void mem.delete(k),
};
(globalThis as unknown as { window: unknown }).window ??= { dispatchEvent: () => true };

import { useStore } from "../../store/project";
import { buildSample } from "../../lib/samples";
import {
  addPValueBrackets,
  makeUniform,
  duplicateSheet,
  graphEveryVariable,
  newGraphAsk,
  remapTableReferences,
  removeAllBrackets,
  renameSheet,
  setGraphVars,
  setHorizontal,
  shownBracketLabel,
} from "../../lib/actions";
import { liveBracketLabel, resultsWithIds, runAnalysis } from "../../lib/analyses";
import { newGraph, newTable } from "../../lib/factory";
import { deleteGraphProfile, getSettings, loadGraphProfile, profileChanged, renameGraphProfile, resetSettings, sanitizeSettings, saveGraphProfile, setGraphPref, setSettings } from "../../lib/settings";
import { graphTable, groupVarName, levelLabels } from "../../lib/graphVars";
import { GraphView } from "../../graph/GraphView";
import { parseProjectWithWarnings, serializeProject } from "../../lib/io";
import type { GraphSpec, Project } from "../../types";

const st = () => useStore.getState();
const draw = (p: Project, g: GraphSpec) => {
  const t = p.tables.find((x) => x.id === g.tableId)!;
  return renderToStaticMarkup(React.createElement(GraphView, { graph: g, table: t, results: resultsWithIds(p.analyses, t) }));
};
/** Labels of the significance brackets drawn on a graph. */
const bracketTexts = (svg: string) => [...svg.matchAll(/<text[^>]*text-anchor="(?:middle|start)"[^>]*>((?:<tspan[^>]*>P<\/tspan>)?[^<]*)<\/text>/g)].map((m) => m[1].replace(/<[^>]+>/g, "")).filter((x) => /^(\*+|ns|P [=<>])/.test(x));

beforeEach(() => {
  mem.clear();
  setSettings({ graphProfiles: [] });
  resetSettings();
});

describe("significance brackets follow the current results", () => {
  const withBrackets = () => {
    const p = buildSample("groups");
    st().load(p);
    const g = st().project.graphs[0];
    addPValueBrackets(g.id, false, st().project.analyses.find((a) => runAnalysis(a, st().project.tables[0]).brackets.length)!.id);
    return st().project.graphs.find((x) => x.id === g.id)!;
  };

  it("a duplicated table's graph takes its P values from the copied analyses, and new data change them", () => {
    const g = withBrackets();
    expect(g.brackets.length).toBeGreaterThan(0);
    const before = bracketTexts(draw(st().project, g));
    duplicateSheet({ type: "table", id: g.tableId });
    const p = st().project;
    const copy = p.tables[p.tables.length - 1];
    const cg = p.graphs.find((x) => x.tableId === copy.id && x.brackets.length)!;
    const copiedAnalyses = new Set(p.analyses.filter((a) => a.tableId === copy.id).map((a) => a.id));
    for (const b of cg.brackets) expect(copiedAnalyses.has(b.sourceId!)).toBe(true);
    expect(cg.pSourceId && copiedAnalyses.has(cg.pSourceId)).toBe(true);
    expect(bracketTexts(draw(p, cg))).toEqual(before);
    // new data in the copy: every group the same → no group differs, so the old P values must not stay
    st().apply((d) => {
      const t = d.tables.find((x) => x.id === copy.id)!;
      t.datasets.forEach((ds) => (ds.values[0] = ds.values[0].map((_, r) => (r < 6 ? 10 + (r % 3) : null))));
    });
    const after = bracketTexts(draw(st().project, st().project.graphs.find((x) => x.id === cg.id)!));
    expect(after).not.toEqual(before);
    expect(after.every((x) => x === "ns" || /P [>=] 0\.9/.test(x))).toBe(true);
  });

  it("brackets stay hidden when every analysis of the table is deleted", () => {
    const g = withBrackets();
    st().apply((d) => void (d.analyses = d.analyses.filter((a) => a.tableId !== g.tableId)));
    expect(bracketTexts(draw(st().project, st().project.graphs[0]))).toEqual([]);
  });

  it("a bracket whose analysis is deleted is no longer drawn", () => {
    const g = withBrackets();
    expect(bracketTexts(draw(st().project, g)).length).toBe(g.brackets.length);
    st().apply((d) => void (d.analyses = d.analyses.filter((a) => a.id !== g.brackets[0].sourceId)));
    expect(bracketTexts(draw(st().project, st().project.graphs[0]))).toEqual([]);
    expect(shownBracketLabel(st().project, st().project.graphs[0], g.brackets[0])).toBe("(no P value)");
  });

  it("a label typed by hand stays; brackets without a source keep the stored label; no analyses left hides the rest", () => {
    const b = { keyA: "0", keyB: "1", label: "custom", sourceId: "an1" };
    expect(liveBracketLabel({ ...b, custom: true }, [], "stars")).toBe("custom");
    expect(liveBracketLabel({ ...b, sourceId: undefined }, [], "stars")).toBe("custom");
    // every analysis of the table deleted: the old P value must not come back
    expect(liveBracketLabel(b, [], "stars")).toBeNull();
    expect(liveBracketLabel(b, [{ title: "", subtitle: "", sections: [], brackets: [{ keyA: "1", keyB: "0", p: 0.001 } as never], curves: [], sourceId: "an1" }], "stars")).toBe("**");
    expect(liveBracketLabel(b, [{ title: "", subtitle: "", sections: [], brackets: [], curves: [], sourceId: "an1" }], "stars")).toBeNull();
  });

  it("all brackets can be removed at once", () => {
    const g = withBrackets();
    removeAllBrackets(g.id);
    expect(st().project.graphs[0].brackets).toEqual([]);
  });
});

describe("new graphs", () => {
  it("ask which data table to use when there is more than one", () => {
    const p = buildSample("groups");
    st().load(p);
    st().setDialog(null);
    newGraphAsk();
    expect(st().dialog).toBeNull(); // one table: made at once
    expect(st().project.graphs.length).toBe(p.graphs.length + 1);
    st().apply((d) => void d.tables.push(newTable("column", { name: "Second" })));
    newGraphAsk(p.tables[0].id);
    expect(st().dialog).toEqual({ kind: "newGraph", tableId: p.tables[0].id });
  });

  it("are titled with the table's name, unless that preference is off", () => {
    const t = newTable("column", { name: "Body weight" });
    expect(newGraph(t).format.title).toBe("Body weight");
    setSettings({ graphTitleFromTable: false });
    expect(newGraph(t).format.title).toBe("");
  });

  it("use graph preferences changed a moment ago", () => {
    const t = newTable("column");
    setGraphPref("format", "pointSize", 9);
    setSettings({ graphFont: "Georgia" });
    const f = newGraph(t, "scatter").format;
    expect(f.pointSize).toBe(9);
    expect(f.fontFamily).toBe("Georgia");
  });
});

describe("graph style profiles", () => {
  it("save, switch, rename and delete named sets of preferences", () => {
    setGraphPref("format", "pointSize", 8);
    setSettings({ graphFont: "Verdana" });
    saveGraphProfile("Posters");
    expect(getSettings().activeProfile).toBe("Posters");
    expect(profileChanged()).toBe(false);
    setGraphPref("format", "pointSize", 4);
    setSettings({ graphFont: "Arial" });
    expect(profileChanged()).toBe(true);
    saveGraphProfile("Papers");
    loadGraphProfile("Posters");
    expect(getSettings().graph.format.pointSize).toBe(8);
    expect(getSettings().graphFont).toBe("Verdana");
    expect(newGraph(newTable("column"), "scatter").format.pointSize).toBe(8);
    renameGraphProfile("Posters", "Talks");
    expect(getSettings().graphProfiles.map((p) => p.name)).toEqual(["Talks", "Papers"]);
    expect(getSettings().activeProfile).toBe("Talks");
    deleteGraphProfile("Talks");
    expect(getSettings().graphProfiles.map((p) => p.name)).toEqual(["Papers"]);
    expect(getSettings().activeProfile).toBe("");
  });

  it("are kept when the other settings are restored to their defaults", () => {
    saveGraphProfile("Keep me");
    setSettings({ graphFont: "Georgia" });
    resetSettings();
    expect(getSettings().graphFont).toBe("Arial");
    expect(sanitizeSettings(JSON.parse(mem.get("finch.settings")!)).graphProfiles.map((p) => p.name)).toEqual(["Keep me"]);
  });

  it("survive being stored, and bad stored profiles are dropped", () => {
    setGraphPref("format", "pointSize", 7);
    saveGraphProfile("Lab");
    const again = sanitizeSettings(JSON.parse(mem.get("finch.settings")!));
    expect(again.graphProfiles[0].name).toBe("Lab");
    expect(again.graphProfiles[0].graph.format.pointSize).toBe(7);
    expect(sanitizeSettings({ graphProfiles: [{ name: "" }, 5, { name: "ok", graphFont: 3 }] }).graphProfiles.map((p) => [p.name, p.graphFont])).toEqual([["ok", "Arial"]]);
  });
});

describe("renaming a data table", () => {
  it("renames its graphs and graph titles that carry its name", () => {
    const p = buildSample("groups");
    st().load(p);
    const t = p.tables[0];
    st().apply((d) => {
      d.graphs.push({ ...newGraph(d.tables[0]), name: `${t.name} (2)` });
      d.graphs.push({ ...newGraph(d.tables[0]), name: "My own name" });
    });
    renameSheet({ type: "table", id: t.id }, "Mouse study");
    const gs = st().project.graphs.filter((g) => g.tableId === t.id);
    expect(gs.map((g) => g.name)).toContain("Mouse study (2)");
    expect(gs.map((g) => g.name)).toContain("My own name");
    expect(gs.filter((g) => g.name.startsWith("Mouse study")).every((g) => g.format.title !== t.name)).toBe(true);
    expect(gs.find((g) => g.name === "Mouse study (2)")!.format.title).toBe("Mouse study");
  });
});

describe("the row factor's name", () => {
  it("names the rows in two-way ANOVA results and the X axis of new graphs", () => {
    const p = buildSample("twoWay");
    const t = { ...p.tables[0], rowFactorTitle: "Treatment" };
    const a = p.analyses.find((x) => x.type === "twoway")!;
    const r = runAnalysis({ ...a, options: { ...a.options, factorNames: undefined } }, t);
    expect(JSON.stringify(r.sections)).toContain("Treatment");
    expect(newGraph(t, "bar").format.xAxis.title).toBe("Treatment");
  });

  it("is kept in project files", () => {
    const p = buildSample("twoWay");
    p.tables[0].rowFactorTitle = "Treatment";
    expect(parseProjectWithWarnings(serializeProject(p)).project.tables[0].rowFactorTitle).toBe("Treatment");
  });
});

describe("axis labels", () => {
  it("move away from the axis and from the axis title by the chosen spacing", () => {
    const p = buildSample("groups");
    const g = structuredClone(p.graphs[0]);
    const size = (x: GraphSpec) => Number(/viewBox="0 0 [\d.]+ ([\d.]+)"/.exec(draw(p, x))![1]);
    g.format.xAxis.title = "Treatment";
    const h0 = size(g);
    g.format.xAxis.labelGap = 10;
    g.format.xAxis.titleGap = 5;
    expect(size(g)).toBeCloseTo(h0 + 15, 5);
  });

  it("tilt either way", () => {
    const p = buildSample("groups");
    const g = structuredClone(p.graphs[0]);
    g.format.xAxis.labelAngle = -45;
    const svg = draw(p, g);
    expect(svg).toMatch(/rotate\(45/);
    expect(svg).toContain('text-anchor="start"');
  });
});

describe("horizontal graphs", () => {
  it("swap width and height when turned, draw values along the bottom and groups down the left", () => {
    const p = buildSample("groups");
    st().load(p);
    const g0 = st().project.graphs[0];
    setHorizontal(g0.id, true);
    const g = st().project.graphs[0];
    expect(g.format.horizontal).toBe(true);
    expect([g.format.width, g.format.height]).toEqual([g0.format.height, g0.format.width]);
    const svg = draw(st().project, g);
    expect(svg).toContain(`matrix(0,1,-1,0,${g.format.width},0)`);
    // group names are right-aligned left of the plot
    for (const ds of p.tables[0].datasets) expect(svg).toMatch(new RegExp(`text-anchor="end"[^>]*>(<tspan[^>]*>)?${ds.title}`));
    setHorizontal(g0.id, false);
    expect(st().project.graphs[0].format).toEqual(g0.format);
  });
});

describe("graphs of chosen variables", () => {
  it("split one variable into groups by another, with labels written in its name", () => {
    expect(levelLabels("Sex (0=F, 1=M)")).toEqual({ "0": "F", "1": "M" });
    expect(levelLabels("Dose (mg)")).toEqual({});
    const p = buildSample("cohort");
    const t = p.tables[0];
    const sex = t.datasets.findIndex((d) => /^Sex/.test(d.title));
    const bio = t.datasets.findIndex((d) => d.title === "Biomarker");
    expect(groupVarName(t, sex)).toBe("Sex");
    const g = { ...newGraph(t, "scatter"), vars: { y: bio, group: sex } };
    const v = graphTable(g, t);
    expect(v.kind).toBe("column");
    expect(v.datasets.map((d) => d.title)).toEqual(["F", "M"]);
    const n = (i: number) => v.datasets[i].values[0].filter((x) => x != null).length;
    const counted = t.datasets[bio].values[0].filter((x, r) => x != null && t.datasets[sex].values[0][r] != null).length;
    expect(n(0) + n(1)).toBe(counted);
    expect(graphTable({ ...g, kind: "corrmatrix" }, t)).toBe(t);
  });

  it("switch variables at once, follow moved and deleted columns, and make one graph per variable", () => {
    const p = buildSample("cohort");
    const t = p.tables[0];
    const g = newGraph(t, "box");
    p.graphs.push(g);
    st().load(p);
    setGraphVars(g.id, { y: 4, group: 2 });
    let gg = st().project.graphs.find((x) => x.id === g.id)!;
    expect(gg.format.yAxis.title).toBe(t.datasets[4].title);
    expect(gg.format.xAxis.title).toBe("Sex");
    setGraphVars(g.id, { y: 1, group: 2 });
    gg = st().project.graphs.find((x) => x.id === g.id)!;
    expect(gg.format.yAxis.title).toBe(t.datasets[1].title);
    // deleting column 0 moves both choices left by one
    st().apply((d) => {
      remapTableReferences(d, t.id, { ds: (i) => (i === 0 ? null : i - 1) });
      d.tables[0].datasets.splice(0, 1);
    });
    expect(st().project.graphs.find((x) => x.id === g.id)!.vars).toEqual({ y: 0, group: 1 });
    const before = st().project.graphs.length;
    graphEveryVariable(g.id);
    const made = st().project.graphs.slice(before);
    expect(made.length).toBe(t.datasets.length - 3); // all but the deleted column, Y and the grouping
    expect(new Set(made.map((x) => x.vars!.y)).size).toBe(made.length);
    expect(made.every((x) => x.vars!.group === 1)).toBe(true);
  });
});

describe("follow-up fixes", () => {
  it("a chosen-variables graph takes project group colors by its group names, not the variable names", () => {
    const p = buildSample("cohort");
    const t = p.tables[0];
    const sex = t.datasets.findIndex((d) => /^Sex/.test(d.title));
    const bio = t.datasets.findIndex((d) => d.title === "Biomarker");
    const g = { ...newGraph(t, "box"), vars: { y: bio, group: sex } };
    p.graphs.push(g);
    p.groupColors = { [t.datasets[0].title.toLowerCase()]: "#ff0000", m: "#00ff00" };
    st().load(p);
    st().apply((d) => void (d.graphs[d.graphs.length - 1].format.width += 1)); // any edit runs the color sync
    const gg = st().project.graphs.find((x) => x.id === g.id)!;
    expect(gg.datasetStyles?.[0]?.color).not.toBe("#ff0000"); // group F has no project color
    expect(gg.datasetStyles?.[1]?.color).toBe("#00ff00"); // group M is green
  });

  it("a sideways graph keeps the break of its value axis", () => {
    const p = buildSample("groups");
    const g = p.graphs[0];
    g.kind = "bar";
    g.format.yAxis = { ...g.format.yAxis, breakEnabled: true, breakFrom: 700, breakTo: 900, auto: false, min: 0, max: 1300 };
    const lines = (h: boolean) => (draw(p, { ...g, format: { ...g.format, horizontal: h } }).match(/<line /g) ?? []).length;
    const noBreak = (h: boolean) => (draw(p, { ...g, format: { ...g.format, horizontal: h, yAxis: { ...g.format.yAxis, breakEnabled: false } } }).match(/<line /g) ?? []).length;
    expect(lines(false) - noBreak(false)).toBeGreaterThan(0);
    expect(lines(true) - noBreak(true)).toBe(lines(false) - noBreak(false));
  });

  it("deleting the grouping variable clears the old groups' styles and brackets; a graph of another kind still follows its columns", () => {
    const p = buildSample("cohort");
    const t = p.tables[0];
    const g = { ...newGraph(t, "box"), vars: { y: 1, group: 2 }, datasetStyles: { 0: { color: "#123456" } } };
    const other = { ...newGraph(t, "corrmatrix"), vars: { y: 1, group: 2 }, datasetStyles: { 3: { color: "#654321" } } };
    p.graphs.push(g, other);
    st().load(p);
    st().apply((d) => {
      remapTableReferences(d, t.id, { ds: (i) => (i === 2 ? null : i > 2 ? i - 1 : i) });
      d.tables[0].datasets.splice(2, 1);
    });
    const gg = st().project.graphs.find((x) => x.id === g.id)!;
    expect(gg.vars).toEqual({ y: 1 });
    expect(gg.datasetStyles).toBeUndefined();
    expect(st().project.graphs.find((x) => x.id === other.id)!.datasetStyles).toEqual({ 2: { color: "#654321" } });
  });

  it("copying the data formatting from a sideways graph turns the others and swaps their size", () => {
    const p = buildSample("groups");
    const t = p.tables[0];
    const a = newGraph(t, "bar");
    const b = { ...newGraph(t, "bar") };
    b.format = { ...b.format, width: 200, height: 300 };
    p.graphs.push(a, b);
    st().load(p);
    setHorizontal(a.id, true);
    makeUniform(a.id, [b.id], ["data"]);
    const bb = st().project.graphs.find((x) => x.id === b.id)!;
    expect(bb.format.horizontal).toBe(true);
    expect([bb.format.width, bb.format.height]).toEqual([300, 200]);
  });

  it("a name typed above the row titles of an XY table does not rename the X factor of a two-way ANOVA", () => {
    const t = { ...buildSample("gtt").tables[0], rowFactorTitle: "Mouse ID" };
    const r = runAnalysis({ id: "a", name: "2way", tableId: t.id, type: "twoway", options: {} }, t);
    expect(JSON.stringify(r.sections)).not.toContain("Mouse ID");
    const g = { ...buildSample("twoWay").tables[0], rowFactorTitle: "Genotype" };
    const r2 = runAnalysis({ id: "b", name: "2way", tableId: g.id, type: "twoway", options: {} }, g);
    expect(JSON.stringify(r2.sections)).toContain("Genotype");
  });

  it("a very long profile name is shortened so the profile survives the next launch", () => {
    resetSettings();
    const long = "L".repeat(300);
    saveGraphProfile(long);
    const saved = getSettings().graphProfiles.map((p) => p.name);
    expect(saved).toHaveLength(1);
    expect(sanitizeSettings(getSettings()).graphProfiles.map((p) => p.name)).toEqual(saved);
  });
});
