/** Saving, recovery, windows and result-sheet workflow (desktop calls are faked). */
import { beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({
  tauri: true,
  files: {} as Record<string, string>,
  calls: [] as Array<{ cmd: string; args: Record<string, unknown> }>,
  recovery: {} as Record<string, string>,
  answer: "Don’t Save" as string,
  ask: true,
  mem: new Map<string, string>(),
  label: "main",
  labels: ["main"] as string[],
  /** How the other windows answer a quit check (label → ok). */
  otherWindows: {} as Record<string, boolean>,
  replyHandlers: [] as Array<(e: { payload: unknown }) => void>,
}));
vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => fake.tauri,
  invoke: async (cmd: string, args: Record<string, unknown> = {}) => {
    fake.calls.push({ cmd, args });
    const path = args.path as string;
    if (cmd === "read_text_file") return fake.files[path];
    if (cmd === "write_text_file") return void (fake.files[path] = args.contents as string);
    if (cmd === "file_exists") return path in fake.files;
    if (cmd === "recovery_write") return void (fake.recovery[args.id as string] = args.contents as string);
    if (cmd === "recovery_remove") return void delete fake.recovery[args.id as string];
    if (cmd === "recovery_list") return Object.entries(fake.recovery).map(([id, contents]) => ({ id, contents }));
    if (cmd === "window_labels") return fake.labels;
    if (cmd === "open_window") return "project-1";
    return null;
  },
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({
  save: async () => "/Users/x/saved.finch",
  message: async () => fake.answer,
  ask: async () => fake.ask,
}));
vi.mock("@tauri-apps/api/webviewWindow", () => ({
  getCurrentWebviewWindow: () => ({
    label: fake.label,
    listen: async (event: string, cb: (e: { payload: unknown }) => void) => {
      if (event === "quit-check-reply") fake.replyHandlers.push(cb);
      return () => void (fake.replyHandlers = fake.replyHandlers.filter((h) => h !== cb));
    },
    setFocus: async () => {},
  }),
}));
vi.mock("@tauri-apps/api/event", () => ({
  // another window receives the quit check, acknowledges it, then answers after its Save prompt
  emitTo: async (label: string, event: string, payload: { id: string }) => {
    if (event !== "quit-check") return;
    const send = (p: unknown) => fake.replyHandlers.forEach((h) => h({ payload: p }));
    setTimeout(() => send({ id: payload.id, ack: true }), 1);
    setTimeout(() => send({ id: payload.id, ok: fake.otherWindows[label], recoveryId: `rec-${label}` }), 5);
  },
}));
(globalThis as unknown as { localStorage: unknown }).localStorage = {
  getItem: (k: string) => fake.mem.get(k) ?? null,
  setItem: (k: string, v: string) => void fake.mem.set(k, v),
  removeItem: (k: string) => void fake.mem.delete(k),
};
(globalThis as unknown as { window: unknown }).window ??= { dispatchEvent: () => true };

import { emptyProject, useStore } from "../../store/project";
import { buildSample } from "../../lib/samples";
import { confirmDeleteDataset, newProject, openRecent, recentMenuItems, recentProjects, requestQuit, revertToSaved, saveProject } from "../../lib/actions";
import { serializeProject } from "../../lib/io";
import { installAutosave, offerRecovery, recoveryId, restoreRecoveryById, writeRecoveryNow } from "../../lib/autosave";
import { resetWorkflowPrefsCache, sanitizeWorkflowPrefs, setWorkflowPrefs } from "../../lib/workflowPrefs";
import { askOtherWindowsBeforeQuit, projectHasContent, startupParams, windowQuery } from "../../lib/windows";
import { datasetDependents, deleteDatasetMessage, deleteSheetMessage, sheetDependents } from "../../lib/dependents";
import { diffGrids, noteSheetViewed, sectionGrid, sheetCsvRows } from "../../lib/resultSheets";
import { runCommand } from "../../lib/commands";
import { runAnalysis, type ResultSheet } from "../../lib/analyses";

const called = (cmd: string) => fake.calls.filter((c) => c.cmd === cmd);
const lastCall = (cmd: string) => called(cmd)[called(cmd).length - 1];

beforeEach(() => {
  fake.tauri = true;
  fake.files = {};
  fake.calls = [];
  fake.recovery = {};
  fake.answer = "Don’t Save";
  fake.ask = true;
  fake.mem.clear();
  fake.label = "main";
  fake.labels = ["main"];
  fake.otherWindows = {};
  fake.replyHandlers = [];
  resetWorkflowPrefsCache();
  useStore.getState().load(emptyProject());
});

describe("unsaved mark follows undo and redo", () => {
  it("undoing back to the saved state clears it, redo sets it again", async () => {
    useStore.getState().load(buildSample("groups"), "/Users/x/a.finch");
    const s = () => useStore.getState();
    s().apply((d) => void (d.name = "one"));
    s().apply((d) => void (d.name = "two"));
    expect(s().dirty).toBe(true);
    s().undo();
    s().undo();
    expect(s().dirty).toBe(false); // back at the opened file
    s().redo();
    expect(s().dirty).toBe(true);
    expect(await saveProject()).toBe(true);
    expect(s().dirty).toBe(false);
    s().apply((d) => void (d.name = "three"), "typing");
    s().apply((d) => void (d.name = "three!"), "typing"); // merged with the step above, not with the save
    s().undo();
    expect(s().project.name).toBe("one");
    expect(s().dirty).toBe(false); // the saved state
    s().undo();
    expect(s().dirty).toBe(true); // older than the saved file
  });
  it("restored crash-recovery work is never marked as saved by undo", async () => {
    fake.recovery["wold"] = JSON.stringify({ time: 5, path: null, name: "P", project: serializeProject(buildSample("groups")) });
    fake.answer = "Restore";
    expect(await offerRecovery()).toBe(true);
    const s = () => useStore.getState();
    expect(s().dirty).toBe(true);
    s().apply((d) => void (d.name = "x"));
    s().undo();
    expect(s().dirty).toBe(true);
  });
});

describe("backup copy when saving", () => {
  it("copies the previous file before writing, only when the setting is on", async () => {
    useStore.getState().load(buildSample("groups"), "/Users/x/a.finch");
    useStore.getState().apply((d) => void (d.name = "n"));
    await saveProject();
    expect(called("make_backup")).toHaveLength(0); // off by default
    setWorkflowPrefs({ keepBackup: true });
    useStore.getState().apply((d) => void (d.name = "m"));
    fake.calls = [];
    await saveProject();
    const i = fake.calls.findIndex((c) => c.cmd === "make_backup");
    const j = fake.calls.findIndex((c) => c.cmd === "write_text_file");
    expect(fake.calls[i].args.path).toBe("/Users/x/a.finch");
    expect(i).toBeLessThan(j);
  });
  it("stored preferences are validated", () => {
    expect(sanitizeWorkflowPrefs({ keepBackup: "yes", newWindows: true })).toEqual({ keepBackup: false, newWindows: true, showReport: false });
    expect(sanitizeWorkflowPrefs(null).keepBackup).toBe(false);
  });
});

describe("crash recovery on disk", () => {
  it("writes this window's snapshot to the app data folder and removes it after saving", async () => {
    const stop = installAutosave();
    useStore.getState().load(buildSample("groups"), "/Users/x/a.finch");
    useStore.getState().apply((d) => void (d.name = "edited"));
    await writeRecoveryNow();
    const snap = JSON.parse(fake.recovery[recoveryId()]);
    expect(snap.path).toBe("/Users/x/a.finch");
    expect(snap.name).toBe("edited");
    expect(fake.mem.has("finch.recovery")).toBe(false); // not in localStorage in the desktop app
    await saveProject();
    expect(fake.recovery[recoveryId()]).toBeUndefined();
    stop();
  });
  it("offers each snapshot: the first restored opens here, the next in a new window, a declined one is deleted", async () => {
    const proj = (name: string) => {
      const p = buildSample("groups");
      p.name = name;
      return serializeProject(p);
    };
    fake.recovery["wa"] = JSON.stringify({ time: 300, path: null, name: "Newest", project: proj("Newest") });
    fake.recovery["wb"] = JSON.stringify({ time: 200, path: "/Users/x/b.finch", name: "B", project: proj("B") });
    fake.recovery["wbad"] = "not json";
    fake.mem.set("finch.recovery", JSON.stringify({ time: 100, path: null, project: proj("Old") })); // from Finch 1.2
    const answers = ["Restore", "Restore", "Discard"];
    const dialog = await import("@tauri-apps/plugin-dialog");
    const spy = vi.spyOn(dialog, "message").mockImplementation(async () => answers.shift() as never);
    expect(await offerRecovery()).toBe(true);
    spy.mockRestore();
    expect(useStore.getState().project.name).toBe("Newest");
    expect(recoveryId()).toBe("wa"); // this window now owns that snapshot
    expect(called("open_window")[0].args.query).toBe("recover=wb");
    expect(fake.mem.has("finch.recovery")).toBe(false); // declined
    expect(fake.recovery["wbad"]).toBeUndefined(); // unreadable
    // the new window restores its snapshot by id
    useStore.getState().load(emptyProject());
    expect(await restoreRecoveryById("wb")).toBe(true);
    expect(useStore.getState().filePath).toBe("/Users/x/b.finch");
    expect(useStore.getState().dirty).toBe(true);
  });
});

describe("revert to saved", () => {
  it("reloads the file after confirmation and clears the unsaved mark", async () => {
    const p = buildSample("groups");
    fake.files["/Users/x/a.finch"] = serializeProject(p);
    useStore.getState().load(structuredClone(p), "/Users/x/a.finch");
    useStore.getState().apply((d) => void (d.tables[0].datasets[0].values[0][0] = 999));
    fake.ask = false;
    expect(await revertToSaved()).toBe(false); // cancelled
    expect(useStore.getState().project.tables[0].datasets[0].values[0][0]).toBe(999);
    fake.ask = true;
    expect(await revertToSaved()).toBe(true);
    const s = useStore.getState();
    expect(s.project.tables[0].datasets[0].values[0][0]).toBe(p.tables[0].datasets[0].values[0][0]);
    expect(s.dirty).toBe(false);
    expect(s.filePath).toBe("/Users/x/a.finch");
    expect(await revertToSaved()).toBe(false); // nothing to revert
  });
});

describe("several projects at once", () => {
  it("startup parameters round-trip any file path", () => {
    const path = "/Users/x/My data & results #2 (é).finch";
    expect(startupParams("?" + windowQuery({ open: path })).open).toBe(path);
    expect(startupParams("?" + windowQuery({ isNew: true })).isNew).toBe(true);
    expect(startupParams("?recover=../etc").recover).toBeUndefined();
    expect(startupParams("?recover=wab12").recover).toBe("wab12");
  });
  it("New Project and Open Recent use a new window when the setting is on and this window has a project", async () => {
    useStore.getState().load(buildSample("groups"), "/Users/x/a.finch");
    expect(projectHasContent(useStore.getState().project)).toBe(true);
    expect(projectHasContent(emptyProject())).toBe(false);
    setWorkflowPrefs({ newWindows: true });
    await newProject();
    expect(called("open_window")[0].args.query).toBe("new=1");
    expect(useStore.getState().filePath).toBe("/Users/x/a.finch"); // this window keeps its project
    fake.files["/Users/x/b c.finch"] = serializeProject(buildSample("paired"));
    await openRecent("/Users/x/b c.finch");
    expect(called("open_window")[1].args.query).toBe("open=%2FUsers%2Fx%2Fb%20c.finch");
    expect(recentProjects()[0]).toBe("/Users/x/b c.finch");
    // an empty window opens the file itself
    useStore.getState().load(emptyProject());
    await openRecent("/Users/x/b c.finch");
    expect(called("open_window")).toHaveLength(2);
    expect(useStore.getState().filePath).toBe("/Users/x/b c.finch");
  });
  it("the setting is off by default: New Project replaces the project in this window", async () => {
    useStore.getState().load(buildSample("groups"), "/Users/x/a.finch");
    await newProject();
    expect(called("open_window")).toHaveLength(0);
    expect(useStore.getState().filePath).toBeNull();
  });
  it("quitting asks every other window; one Cancel stops it", async () => {
    fake.labels = ["main", "project-1", "project-2"];
    fake.otherWindows = { "project-1": true, "project-2": false };
    expect(await askOtherWindowsBeforeQuit()).toBeNull();
    fake.otherWindows = { "project-1": true, "project-2": true };
    expect(await askOtherWindowsBeforeQuit()).toEqual(["rec-project-1", "rec-project-2"]);
    fake.recovery["rec-project-1"] = "{}";
    await requestQuit();
    expect(called("quit_app")).toHaveLength(1);
    expect(fake.recovery["rec-project-1"]).toBeUndefined(); // that window's snapshot is removed too
  });
  it("a window that never answers does not block quitting", async () => {
    fake.labels = ["main", "project-9"];
    const ev = await import("@tauri-apps/api/event");
    const spy = vi.spyOn(ev, "emitTo").mockImplementation(async () => {});
    expect(await askOtherWindowsBeforeQuit(20)).toEqual([]);
    spy.mockRestore();
  });
});

describe("Open Recent menu", () => {
  it("labels files by name, adding the folder when two share a name", () => {
    expect(recentMenuItems(["/a/x/p.finch", "/a/y/p.finch", "/a/q.finch"]).map((i) => i.label)).toEqual(["p.finch — x", "p.finch — y", "q.finch"]);
  });
  it("is rebuilt when a project is opened, and Clear Menu empties it", async () => {
    fake.files["/Users/x/a.finch"] = serializeProject(buildSample("groups"));
    await openRecent("/Users/x/a.finch");
    expect(lastCall("set_recent_menu").args.items).toEqual([{ path: "/Users/x/a.finch", label: "a.finch" }]);
    await runCommand("recent_clear");
    expect(recentProjects()).toEqual([]);
    expect(lastCall("set_recent_menu").args.items).toEqual([]);
    // a menu item carries the path
    useStore.getState().load(emptyProject());
    await runCommand("recent::/Users/x/a.finch");
    expect(useStore.getState().filePath).toBe("/Users/x/a.finch");
  });
  it("a missing file is dropped from the menu", async () => {
    fake.mem.set("finch.recentProjects", JSON.stringify(["/gone.finch"]));
    await openRecent("/gone.finch");
    expect(recentProjects()).toEqual([]);
    expect(lastCall("set_recent_menu").args.items).toEqual([]);
  });
});

describe("warnings before deleting", () => {
  it("lists the results, graphs and layout panels that use a table, graph or data set", async () => {
    const p = buildSample("groups");
    const t = p.tables[0];
    const g = p.graphs.find((x) => x.tableId === t.id)!;
    p.layouts = [{ id: "ly", name: "Figure 1", page: "letter", orientation: "landscape", panels: [{ id: "pn", graphId: g.id, x: 0, y: 0, w: 10, h: 10 }], showLabels: true, labelSize: 12, labelFont: "Arial" }];
    const d = sheetDependents(p, { type: "table", id: t.id });
    expect(d.analyses).toEqual(p.analyses.filter((a) => a.tableId === t.id).map((a) => a.name));
    expect(d.graphs).toContain(g.name);
    expect(d.layouts).toEqual(["Figure 1"]);
    expect(deleteSheetMessage(p, { type: "graph", id: g.id }, g.name)).toContain("Figure 1");
    expect(deleteSheetMessage(p, { type: "layout", id: "ly" }, "Figure 1")).not.toContain("•");
    // an analysis comparing only data sets 0 and 1 does not use data set 2
    const an = p.analyses.find((a) => a.tableId === t.id)!;
    an.options = { ...an.options, datasets: [0, 1] };
    expect(datasetDependents(p, t.id, 2).analyses).not.toContain(an.name);
    expect(datasetDependents(p, t.id, 1).analyses).toContain(an.name);
    expect(deleteDatasetMessage(p, t.id, 1)).toContain(an.name);
    // the confirmation can be cancelled
    useStore.getState().load(p);
    fake.ask = false;
    expect(await confirmDeleteDataset(t.id, 1)).toBe(false);
  });
});

describe("result sheets", () => {
  const sheet: ResultSheet = {
    title: "Unpaired t test",
    subtitle: "A vs B",
    sections: [
      { title: "Test", rows: [["P value", "0.012"], ["t, df", "2.9, 10"]], reportSentence: "Means differed (t(10) = 2.9, P = 0.012)." },
      { title: "Groups", table: { headers: ["Group", "Mean"], rows: [["A", "1, 2"], ["B", "3"]] }, note: "n = 6" },
    ],
    brackets: [],
    curves: [],
    assumptions: [{ name: "Normality", ok: true, detail: "Shapiro-Wilk P = 0.4" }, { name: "Equal variances", ok: null, detail: "" }],
  };
  it("exports every section, the report sentence and the assumption checks as CSV rows", () => {
    const rows = sheetCsvRows(sheet);
    expect(rows[0]).toEqual(["Unpaired t test"]);
    expect(rows).toContainEqual(["P value", "0.012"]);
    expect(rows).toContainEqual(["Group", "Mean"]);
    expect(rows).toContainEqual(["A", "1, 2"]);
    expect(rows).toContainEqual(["How to report: Means differed (t(10) = 2.9, P = 0.012)."]);
    expect(rows).toContainEqual(["Equal variances", "not checked", ""]);
  });
  it("marks the values that changed since the sheet was last viewed", () => {
    const a = sheet.sections.map(sectionGrid);
    const b = structuredClone(a);
    b[0][0][1] = "0.020";
    b[1].push(["C", "4"]);
    expect([...diffGrids(a, b)].sort()).toEqual(["0:0:1", "1:3:0", "1:3:1"]);
    expect(noteSheetViewed("an-x", a).size).toBe(0); // first view
    expect(noteSheetViewed("an-x", a).size).toBe(0);
    expect(noteSheetViewed("an-x", b).size).toBe(3);
  });
  it("results follow data edits (they are recomputed from the table)", () => {
    const p = buildSample("groups");
    const an = p.analyses[0];
    const t = p.tables.find((x) => x.id === an.tableId)!;
    const before = runAnalysis(an, t).sections.map(sectionGrid);
    t.datasets[0].values[0] = t.datasets[0].values[0].map((v, i) => (v == null || i ? v : v * 3)); // one outlying value
    const after = runAnalysis(an, t).sections.map(sectionGrid);
    expect(diffGrids(before, after).size).toBeGreaterThan(0);
  });
});
