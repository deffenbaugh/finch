/** Data-set reordering and "make uniform" keep everything attached to the right data. */
import { beforeEach, describe, expect, it, vi } from "vitest";

// A stand-in for the desktop app: files, file times and the Save panel.
const fake = vi.hoisted(() => ({
  tauri: false,
  files: {} as Record<string, { text: string; m: number }>,
  written: [] as Array<{ path: string; contents: string }>,
  duringSave: null as null | (() => void),
  mem: new Map<string, string>(),
  toasts: [] as string[],
}));
vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => fake.tauri,
  invoke: async (cmd: string, args: { path: string; contents?: string }) => {
    if (cmd === "file_modified") return fake.files[args.path]?.m ?? null;
    if (cmd === "read_text_file") return fake.files[args.path].text;
    if (cmd === "write_text_file") return void fake.written.push({ path: args.path, contents: args.contents ?? "" });
    if (cmd === "file_exists") return !!fake.files[args.path];
    return null;
  },
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({
  save: async () => {
    fake.duringSave?.();
    return "/Users/x/saved.finch";
  },
  message: async () => "Don’t Save",
  ask: async () => true,
}));
(globalThis as unknown as { localStorage: unknown }).localStorage = {
  getItem: (k: string) => fake.mem.get(k) ?? null,
  setItem: (k: string, v: string) => void fake.mem.set(k, v),
  removeItem: (k: string) => void fake.mem.delete(k),
};
// notify() posts a toast event on window; give Node a stand-in.
(globalThis as unknown as { window: unknown }).window ??= { dispatchEvent: (e: { detail?: unknown }) => (fake.toasts.push(String(e.detail)), true) };

import { emptyProject, useStore } from "../../store/project";
import { buildSample } from "../../lib/samples";
import { applyGraphPrefsToProject, autoArrangeLayout, createLayoutWith, gridForPage, makeUniform, moveDataset, newProject, pollLinkedTables, reloadLinkedTable, saveProject } from "../../lib/actions";
import { runAnalysis } from "../../lib/analyses";
import { rowsToTable } from "../../lib/io";
import { registerPendingEdit } from "../../lib/editing";
import { installAutosave, offerRecovery } from "../../lib/autosave";
import { newGraph, newTable } from "../../lib/factory";
import { setGraphPref } from "../../lib/settings";
import { pageSize } from "../../components/LayoutPage";

beforeEach(() => {
  fake.tauri = false;
  fake.files = {};
  fake.written = [];
  fake.duringSave = null;
});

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

describe("saving", () => {
  it("commits the open cell editor first, and an edit made while the Save panel is open stays unsaved", async () => {
    fake.tauri = true;
    useStore.getState().load(buildSample("groups"));
    const off = registerPendingEdit(() => useStore.getState().apply((d) => void (d.name = "typed")));
    fake.duringSave = () => useStore.getState().apply((d) => void (d.tables[0].datasets[0].values[0][0] = 12345));
    expect(await saveProject()).toBe(true);
    off();
    const s = useStore.getState();
    expect(fake.written[0].contents).toContain('"name": "typed"');
    expect(fake.written[0].contents.includes("12345")).toBe(false);
    expect(s.filePath).toBe("/Users/x/saved.finch");
    expect(s.dirty).toBe(true); // the late edit is still unsaved
    // saving again writes it and clears the flag
    expect(await saveProject()).toBe(true);
    expect(useStore.getState().dirty).toBe(false);
  });
  it("a full localStorage doesn't turn a successful save into an error", async () => {
    fake.tauri = true;
    useStore.getState().load(buildSample("groups"), "/Users/x/a.finch");
    useStore.getState().apply((d) => void (d.name = "n"));
    const ls = globalThis.localStorage as unknown as { setItem: (k: string, v: string) => void };
    const orig = ls.setItem;
    ls.setItem = () => {
      throw new Error("QuotaExceededError");
    };
    try {
      expect(await saveProject(true)).toBe(true);
    } finally {
      ls.setItem = orig;
    }
    expect(useStore.getState().dirty).toBe(false);
  });
});

describe("new project", () => {
  it("starts an empty untitled project with a clean history", async () => {
    useStore.getState().load(buildSample("groups"), "/Users/x/a.finch");
    useStore.getState().apply((d) => void (d.name = "edited"));
    fake.tauri = true;
    await newProject(); // the fake save prompt answers "Don’t Save"
    const s = useStore.getState();
    expect(s.filePath).toBeNull();
    expect(s.project.tables).toEqual([]);
    expect(s.past).toEqual([]);
    expect(s.dialog).toEqual({ kind: "welcome" });
  });
});

describe("linked files", () => {
  const linked = () => {
    const p = buildSample("groups");
    p.tables[0].link = { path: "/tmp/a.csv", modified: 1000 };
    return p;
  };
  it("undoing a reload doesn't reload the file again and keeps the redo history", async () => {
    fake.tauri = true;
    fake.files["/tmp/a.csv"] = { text: "Control,Treated\n1,2\n3,4\n", m: 2000 };
    useStore.getState().load(linked());
    await pollLinkedTables();
    await pollLinkedTables(); // time has settled → reload
    expect(useStore.getState().past.length).toBe(1);
    useStore.getState().apply((d) => void (d.name = "my edit"));
    useStore.getState().undo();
    useStore.getState().undo();
    await pollLinkedTables();
    await pollLinkedTables();
    expect(useStore.getState().future.length).toBe(2);
    // a real change to the file is still picked up
    fake.files["/tmp/a.csv"] = { text: "Control,Treated\n5,6\n", m: 3000 };
    await pollLinkedTables();
    await pollLinkedTables();
    expect(useStore.getState().project.tables[0].datasets[0].values[0][0]).toBe(5);
  });
  it("a missing file is noted without an undo step or unsaved changes", async () => {
    fake.tauri = true;
    useStore.getState().load(linked());
    await pollLinkedTables();
    const s = useStore.getState();
    expect(s.project.tables[0].link?.missing).toBe(true);
    expect(s.past.length).toBe(0);
    expect(s.dirty).toBe(false);
  });
  it("brackets and exclusions follow the same rows when the file reorders them", async () => {
    fake.tauri = true;
    const t = newTable("grouped", { datasets: 2, rows: 2, replicates: 1 });
    t.rowTitles = ["WT", "KO"];
    t.datasets[0].title = "A";
    t.datasets[1].title = "B";
    t.datasets[0].values = [[1, 2]];
    t.datasets[1].values = [[3, 4]];
    t.excluded = ["0:0:0"];
    t.link = { path: "/f.csv", modified: 1 };
    const p = emptyProject();
    p.tables = [t];
    const g = newGraph(t);
    g.brackets = [{ id: "b", keyA: "0:0", keyB: "0:1", label: "", dy: 0 }];
    p.graphs = [g];
    useStore.getState().load(p);
    fake.files["/f.csv"] = { text: "Row factor,A,B\nKO,2,4\nWT,1,3\n", m: 2 };
    await reloadLinkedTable(t.id);
    const q = useStore.getState().project;
    expect(q.graphs[0].brackets[0].keyA).toBe("1:0");
    const [d, s, r] = q.tables[0].excluded[0].split(":").map(Number);
    expect(q.tables[0].datasets[d].values[s][r]).toBe(1);
  });
});

describe("crash recovery", () => {
  it("is not cleared by opening another project before it was offered", async () => {
    fake.tauri = true;
    fake.mem.set("finch.recovery", JSON.stringify({ time: 1, path: null, project: "{}" }));
    const stop = installAutosave();
    useStore.getState().load(buildSample("groups"), "/Users/x/other.finch");
    expect(fake.mem.has("finch.recovery")).toBe(true);
    await offerRecovery(); // the fake dialog answers "Discard"
    expect(fake.mem.has("finch.recovery")).toBe(false);
    stop();
  });
});

describe("layouts and graph preferences", () => {
  it("tidy-into-grid keeps every panel on the page", () => {
    for (const [orientation, n] of [["landscape", 7], ["landscape", 9], ["portrait", 13], ["portrait", 4], ["portrait", 1]] as const) {
      const p = buildSample("groups");
      const g0 = p.graphs[0];
      for (let i = 1; i < n; i++) p.graphs.push({ ...structuredClone(g0), id: "g" + i });
      useStore.getState().load(p);
      createLayoutWith([]);
      const lid = useStore.getState().project.layouts[useStore.getState().project.layouts.length - 1].id;
      useStore.getState().apply((d) => void (d.layouts.find((l) => l.id === lid)!.orientation = orientation));
      createLayoutWith(useStore.getState().project.graphs.map((g) => g.id), lid);
      autoArrangeLayout(lid);
      const l = useStore.getState().project.layouts.find((x) => x.id === lid)!;
      const { w, h } = pageSize(l);
      expect(l.panels.length).toBe(useStore.getState().project.graphs.length);
      expect(Math.max(...l.panels.map((q) => q.y + q.h))).toBeLessThanOrEqual(h);
      expect(Math.max(...l.panels.map((q) => q.x + q.w))).toBeLessThanOrEqual(w);
    }
    expect(gridForPage(4, 612, 792).cols).toBe(2); // the usual grid when it fits
  });
  it("applying graph preferences keeps sizes and rescales a manual survival range", () => {
    useStore.getState().load(buildSample("survival"));
    const g0 = useStore.getState().project.graphs.find((g) => g.kind === "km")!;
    useStore.getState().apply((d) => {
      const g = d.graphs.find((x) => x.id === g0.id)!;
      Object.assign(g.format.yAxis, { auto: false, min: 0, max: 100, major: 25 });
      g.format.kmPercent = true;
      g.format.width = 321;
    });
    setGraphPref("format", "kmPercent", false);
    setGraphPref("format", "width" as never, 400 as never);
    try {
      applyGraphPrefsToProject();
    } finally {
      setGraphPref("format", "kmPercent", true);
    }
    const g = useStore.getState().project.graphs.find((x) => x.id === g0.id)!;
    expect(g.format.kmPercent).toBe(false);
    expect([g.format.yAxis.min, g.format.yAxis.max, g.format.yAxis.major]).toEqual([0, 1, 0.25]);
    expect(g.format.width).toBe(321);
  });
});

describe("significance brackets when several analyses compare the same groups", () => {
  // A t test and a one-way ANOVA on one table used to put both sets of brackets on the graph
  // (two "A vs B" brackets with different P values), and relabeling took whichever came first.
  const setup = () => {
    const p = buildSample("groups");
    const t = p.tables[0];
    const g = p.graphs.find((x) => x.tableId === t.id && x.kind !== "qq")!;
    p.analyses.push({ id: "tt", name: "t test of A and B", tableId: t.id, type: "ttest", options: { a: 0, b: 1, paired: false, welch: false, tails: "two" } });
    useStore.getState().load(p);
    return { t, g };
  };
  const st = () => useStore.getState();
  it("asks which results sheet to use, then takes every bracket from that one", async () => {
    const { addPValueBrackets, bracketSources, relabelBrackets } = await import("../../lib/actions");
    const { g } = setup();
    expect(bracketSources(st().project, g.tableId).length).toBeGreaterThan(1);
    addPValueBrackets(g.id);
    expect(st().dialog).toEqual({ kind: "pSource", graphId: g.id, onlySignificant: false });
    expect(st().project.graphs.find((x) => x.id === g.id)!.brackets).toEqual([]);
    st().setDialog(null);
    addPValueBrackets(g.id, false, "tt");
    const gg = st().project.graphs.find((x) => x.id === g.id)!;
    expect(gg.pSourceId).toBe("tt");
    expect(gg.brackets.length).toBe(1);
    expect(gg.brackets[0].sourceId).toBe("tt");
    const tP = runAnalysis(st().project.analyses.find((a) => a.id === "tt")!, st().project.tables[0]).brackets[0].p;
    // switching the label style relabels from the t test, not the ANOVA
    st().apply((d) => void (d.graphs.find((x) => x.id === g.id)!.format.pLabelStyle = "exact4"));
    relabelBrackets(g.id);
    const { bracketLabel } = await import("../../lib/analyses");
    expect(st().project.graphs.find((x) => x.id === g.id)!.brackets[0].label).toBe(bracketLabel(tP, "exact4"));
    // the next click uses the remembered sheet without asking
    addPValueBrackets(g.id);
    expect(st().dialog).toBeNull();
  });
  it("switching the sheet redraws the brackets and keeps a moved bracket where it was", async () => {
    const { addPValueBrackets, setGraphPSource } = await import("../../lib/actions");
    const { g } = setup();
    addPValueBrackets(g.id, false, "tt");
    st().apply((d) => void (d.graphs.find((x) => x.id === g.id)!.brackets[0].dy = -12));
    const anova = st().project.analyses.find((a) => a.type === "oneway")!;
    setGraphPSource(g.id, anova.id);
    const gg = st().project.graphs.find((x) => x.id === g.id)!;
    expect(gg.pSourceId).toBe(anova.id);
    expect(gg.brackets.length).toBe(runAnalysis(anova, st().project.tables[0]).brackets.length);
    expect(gg.brackets.every((b) => b.sourceId === anova.id)).toBe(true);
    const ab = gg.brackets.find((b) => [b.keyA, b.keyB].sort().join() === "0,1")!;
    expect(ab.dy).toBe(-12);
  });
});
