import React from "react";
import { changeLog, flushChanges } from "./changeLog";
import { useStore, findTable, findGraph, findLayout, emptyProject, linkSeen } from "../store/project";
import { commitPendingEdits } from "./editing";
import type { AnalysisSpec, AxisFormat, Bracket, DataTable, EntryMode, GraphFormat, GraphKind, GraphSpec, LayoutPanel, LayoutSpec, Project, TableKind } from "../types";
import type { ResultSheet } from "./analysisKit";
import { HORIZONTAL_KINDS, allowedGraphKinds, defaultFormat, kindAxisTitles, newGraph, newInfo, newLayout, newTable } from "./factory";
import { uid } from "./ids";
import { getSettings, setSettings, type GraphStyle } from "./settings";
import { groupVarName, usesVars } from "./graphVars";
import { applyTableContent, applyTableContentMaps, parseTableCsv, shortPath, tableCsvRows, tableHasLabelColumn, templateFileName, templateRows, type TableContent } from "./templates";
import { remapFormulaKeys, rewriteFormulaRefs } from "./formulas";
import * as S from "../stats";
import { decodeText, openFile, parseDelimited, parseProjectWithWarnings, pickDirectory, readTextFromPath, rowsToCsv, rowsToXlsx, saveFile, serializeProject, writeTextToPath, writeToPath, xlsxToRowsInfo } from "./io";
import { analysisInfo, bracketLabel, liveBracketLabel, resultsWithIds, runAnalysis } from "./analyses";
import { elementToSvgString, exportElement, renderForExport, svgToPngBytes, type ExportFormat } from "./export";
import { GraphView, graphOuterSize } from "../graph/GraphView";
import { LayoutPage, pageCount, pageSize, shownLayoutPage } from "../components/LayoutPage";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { deleteSheet } from "../store/project";
import type { Selection } from "../types";
import { getWorkflowPrefs } from "./workflowPrefs";
import { askOtherWindowsBeforeQuit, openInNewWindow, shouldUseNewWindow } from "./windows";
import { deleteDatasetMessage, deleteSheetMessage } from "./dependents";

const st = () => useStore.getState();

export function notify(msg: string) {
  window.dispatchEvent(new CustomEvent("op-toast", { detail: msg }));
}

/** Native confirmation dialog (window.confirm is unreliable inside WKWebView). */
export async function confirmAsk(message: string): Promise<boolean> {
  if (isTauri()) {
    const { ask } = await import("@tauri-apps/plugin-dialog");
    return ask(message, { title: "Finch", kind: "warning" });
  }
  return window.confirm(message);
}

async function confirmDiscard(): Promise<boolean> {
  return promptSaveChanges("opening another project");
}

/** New Project: offer to save the current one, start a fresh untitled project, then ask for its first table. */
export async function newProject() {
  commitPendingEdits();
  if (shouldUseNewWindow()) return void (await openInNewWindow({ isNew: true }));
  if (!(await promptSaveChanges("creating a new project"))) return;
  st().load(emptyProject());
  st().setDialog({ kind: "welcome" });
}

/** Replace the open project. Resolves false if the user chose to keep the current one. */
export async function loadProject(p: Project, path: string | null = null): Promise<boolean> {
  commitPendingEdits();
  if (!(await confirmDiscard())) return false;
  st().load(p, path);
  return true;
}

// ---------------------------------------------------------------- recent files

const RECENT_KEY = "finch.recentProjects";

export function recentProjects(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** Remember a project in Open Recent (a full or unavailable localStorage is not an error). */
function addRecent(path: string | null) {
  if (!path || !path.includes("/")) return;
  try {
    const list = [path, ...recentProjects().filter((p) => p !== path)].slice(0, 12);
    localStorage.setItem(RECENT_KEY, JSON.stringify(list));
  } catch {
    /* storage full or unavailable: the list just isn't updated */
  }
  void syncRecentMenu();
}

function removeRecent(path: string) {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(recentProjects().filter((p) => p !== path)));
  } catch {
    /* ignore */
  }
  void syncRecentMenu();
}

export function clearRecent() {
  try {
    localStorage.removeItem(RECENT_KEY);
  } catch {
    /* ignore */
  }
  void syncRecentMenu();
}

/** Menu labels for recent files: the file name, plus its folder when two files share a name. */
export function recentMenuItems(paths: string[]): Array<{ path: string; label: string }> {
  const base = (p: string) => p.split("/").pop() || p;
  const folder = (p: string) => p.split("/").slice(-2, -1)[0] ?? "";
  return paths.map((path) => {
    const same = paths.filter((q) => base(q) === base(path)).length > 1;
    return { path, label: same && folder(path) ? `${base(path)} — ${folder(path)}` : base(path) };
  });
}

/** Rebuild File ▸ Open Recent in the menu bar from the recent list (desktop app). */
export async function syncRecentMenu() {
  if (!isTauri()) return;
  await invoke("set_recent_menu", { items: recentMenuItems(recentProjects()) }).catch(() => {});
}

/** Open a project from file text; shows any repair / version warnings. */
async function openProjectText(text: string, path: string | null, name: string) {
  const { project, warnings } = parseProjectWithWarnings(text);
  if (!(await loadProject(project, path))) return;
  addRecent(path);
  notify(warnings.length ? `Opened ${name}. ${warnings.join(" ")}` : `Opened ${name}`);
}

export async function openProject() {
  commitPendingEdits();
  const f = await openFile([{ name: "Finch project", extensions: ["finch", "kestrel", "statplot", "json"] }], false);
  if (!f?.text) return;
  if (f.path && shouldUseNewWindow()) {
    if (await openInNewWindow({ open: f.path })) addRecent(f.path);
    return;
  }
  try {
    await openProjectText(f.text, f.path, f.name);
  } catch (e) {
    notify(`Could not open: ${(e as Error).message}`);
  }
}

export async function openRecent(path: string) {
  commitPendingEdits();
  try {
    if (isTauri() && !(await invoke<boolean>("file_exists", { path }))) {
      removeRecent(path);
      return notify(`File not found: ${path}`);
    }
    if (shouldUseNewWindow()) {
      if (await openInNewWindow({ open: path })) addRecent(path);
      return;
    }
    const text = await readTextFromPath(path);
    await openProjectText(text, path, path.split("/").pop() ?? path);
  } catch (e) {
    notify(`Could not open: ${(e as Error).message}`);
  }
}

/** Save the project. Resolves true if it was written, false if cancelled or failed. */
export async function saveProject(saveAs = false): Promise<boolean> {
  commitPendingEdits(); // text still being typed in a cell belongs in the file
  const { project, filePath, revision } = st();
  flushChanges();
  const text = serializeProject(project, changeLog());
  let path: string | null = null;
  try {
    if (filePath && !saveAs && isTauri()) {
      if (getWorkflowPrefs().keepBackup) {
        // the previous version is kept next to the project, as "<name> (backup).finch"
        try {
          await invoke("make_backup", { path: filePath });
        } catch (e) {
          notify(`Could not keep a backup copy (${(e as Error)?.message ?? e}); saving anyway.`);
        }
      }
      await writeTextToPath(filePath, text);
      path = filePath;
    } else {
      path = await saveFile(text, `${project.name || "Untitled"}.finch`, [{ name: "Finch project", extensions: ["finch"] }, { name: "JSON", extensions: ["json"] }], "application/json");
      if (!path) return false;
    }
  } catch (e) {
    notify(`Save failed: ${(e as Error).message}`);
    return false;
  }
  // only what was serialized is saved: an edit made while the dialog was open or the file was written stays unsaved
  st().markSaved(path, revision, project);
  addRecent(path);
  notify(st().revision === revision ? "Project saved" : "Project saved (changes made while saving are not saved yet)");
  return true;
}

/**
 * Ask whether to save unsaved work. Resolves true when it is OK to continue
 * (saved, or the user chose not to save) and false when the user cancelled.
 */
export async function promptSaveChanges(action = "closing"): Promise<boolean> {
  commitPendingEdits();
  const { dirty, project } = st();
  const empty = !project.tables.length && !project.graphs.length && !project.infos.length && !project.layouts.length && !project.analyses.length;
  if (!dirty || empty) return true;
  const msg = `Do you want to save the changes you made to “${project.name || "Untitled"}” before ${action}?\n\nYour changes will be lost if you don’t save them.`;
  if (isTauri()) {
    const { message } = await import("@tauri-apps/plugin-dialog");
    const r = await message(msg, { title: "Finch", kind: "warning", buttons: { yes: "Save", no: "Don’t Save", cancel: "Cancel" } });
    if (r === "Save" || r === "Yes") return (await saveProject()) && !st().dirty;
    if (r === "Don’t Save" || r === "No") return true;
    return false;
  }
  return window.confirm(msg.replace("\n\n", " ") + "\n\nPress OK to discard them.");
}

/** Quit the app after handling unsaved changes (`restart`: start Finch again, after an update). */
export async function requestQuit(opts: { restart?: boolean } = {}) {
  commitPendingEdits();
  if (!(await promptSaveChanges(opts.restart ? "restarting" : "quitting"))) return;
  // every other project window asks about its own unsaved changes; any Cancel stops quitting
  const others = await askOtherWindowsBeforeQuit();
  if (others === null) return;
  const autosave = await import("./autosave");
  autosave.clearRecovery();
  await autosave.removeRecoveryIds(others);
  if (isTauri()) await invoke(opts.restart ? "restart_app" : "quit_app");
}

/** File ▸ Revert to Saved: throw away the changes since the last save and reopen the saved file. */
export async function revertToSaved(): Promise<boolean> {
  commitPendingEdits();
  const { filePath, dirty, project } = st();
  if (!filePath || !isTauri()) {
    notify("This project has not been saved to a file yet.");
    return false;
  }
  if (!dirty) {
    notify("There are no changes since the last save.");
    return false;
  }
  if (!(await confirmAsk(`Revert “${project.name || "Untitled"}” to the version saved on disk?\n\nAll changes since the last save will be lost. This cannot be undone.`))) return false;
  try {
    const text = await readTextFromPath(filePath);
    const { project: saved, warnings } = parseProjectWithWarnings(text);
    const sel = st().selection;
    st().load(saved, filePath);
    // stay on the same sheet if it still exists
    if (sel && sheetOrder().some((x) => x.type === sel.type && x.id === sel.id)) st().select(sel);
    (await import("./autosave")).clearRecovery();
    notify(warnings.length ? `Reverted to the saved version. ${warnings.join(" ")}` : "Reverted to the saved version");
    return true;
  } catch (e) {
    notify(`Could not revert: ${(e as Error).message}`);
    return false;
  }
}

export async function closeProject() {
  commitPendingEdits();
  if (!(await promptSaveChanges("closing"))) return;
  st().load(emptyProject());
  st().setDialog({ kind: "welcome" });
}

/**
 * Export every graph, and every page of every layout, into a folder. A layout becomes one PDF with a page per
 * layout page, or one PNG / SVG per page ("Layout 1.png", "Layout 1-p2.png"…).
 */
export async function exportAllGraphs(format: ExportFormat) {
  const p = st().project;
  if (!p.graphs.length && !p.layouts.length) return notify("This project has no graphs.");
  const { layoutPictures, pageFileName, pdfPages } = await import("./dataActions");
  const nLayouts = p.layouts.filter((l) => l.panels.length).length;
  const what = `${p.graphs.length} graph${p.graphs.length === 1 ? "" : "s"}${nLayouts ? ` and ${nLayouts} layout${nLayouts === 1 ? "" : "s"}` : ""}`;
  const dir = await pickDirectory(`Choose a folder for ${what} (${format.toUpperCase()})`);
  if (!dir) {
    if (!isTauri()) notify("Export All is available in the desktop app.");
    return;
  }
  const used = new Set<string>();
  const uniqueBase = (name: string, fallback: string) => {
    let base = name.replace(/[^\w\- ]+/g, "_").trim() || fallback;
    while (used.has(base)) base += "_";
    used.add(base);
    return base;
  };
  let n = 0;
  let files = 0;
  try {
    for (const g of p.graphs) {
      const t = findTable(p, g.tableId);
      if (!t) continue;
      const base = uniqueBase(g.name, "graph");
      const data = await renderForExport(React.createElement(GraphView, { graph: g, table: t, results: resultsForTable(p, t.id) }), format);
      await writeToPath(`${dir}/${base}.${format}`, data);
      n++;
      files++;
    }
    for (const l of p.layouts) {
      if (!l.panels.length) continue;
      const pics = layoutPictures(p, l);
      const base = uniqueBase(l.name, "layout");
      if (format === "pdf") {
        await writeToPath(`${dir}/${base}.pdf`, await pdfPages(pics.map((x) => x.svg)));
        files++;
      } else
        for (let i = 0; i < pics.length; i++) {
          const el = React.createElement(LayoutPage, { layout: l, project: p, standalone: true, pageIndex: i });
          await writeToPath(`${dir}/${pageFileName(base, i, format)}`, await renderForExport(el, format));
          files++;
        }
      n++;
    }
  } catch (e) {
    return notify(`Export failed: ${(e as Error).message}`);
  }
  notify(`Exported ${n} graph${n === 1 ? "" : "s"} and layout${n === 1 ? "" : "s"} as ${files} file${files === 1 ? "" : "s"} to ${dir}`);
}

/** Duplicate the selected sheet (tables bring their graphs and analyses along). */
export function duplicateSheet(sel: Selection | null = st().selection) {
  if (!sel) return;
  const p = st().project;
  const copyName = (n: string) => `${n} copy`;
  if (sel.type === "table") {
    const t = findTable(p, sel.id);
    if (!t) return;
    const nt: DataTable = { ...structuredClone(t), id: uid("tb"), name: copyName(t.name) };
    const analyses = p.analyses.filter((a) => a.tableId === t.id).map((a) => ({ ...structuredClone(a), id: uid("an"), tableId: nt.id, name: copyName(a.name) }));
    // the copied graphs take their P values from the copied analyses (of the new table), never from the original's
    const newId = new Map(p.analyses.filter((a) => a.tableId === t.id).map((a, i) => [a.id, analyses[i].id]));
    const graphs = p.graphs
      .filter((g) => g.tableId === t.id)
      .map((g) => {
        const ng: GraphSpec = { ...structuredClone(g), id: uid("gr"), tableId: nt.id, name: copyName(g.name) };
        if (ng.format.title === t.name) ng.format.title = nt.name;
        if (ng.pSourceId) ng.pSourceId = newId.get(ng.pSourceId);
        ng.brackets = ng.brackets.map((b) => (b.sourceId ? { ...b, sourceId: newId.get(b.sourceId) } : b)).filter((b) => !("sourceId" in b) || b.sourceId);
        return ng;
      });
    st().apply((d) => {
      d.tables.push(nt);
      d.graphs.push(...graphs);
      d.analyses.push(...analyses);
    });
    st().select({ type: "table", id: nt.id });
  } else if (sel.type === "graph") {
    const g = findGraph(p, sel.id);
    if (!g) return;
    const ng = { ...structuredClone(g), id: uid("gr"), name: copyName(g.name) };
    st().apply((d) => void d.graphs.push(ng));
    st().select({ type: "graph", id: ng.id });
  } else if (sel.type === "layout") {
    const l = findLayout(p, sel.id);
    if (!l) return;
    const nl = { ...structuredClone(l), id: uid("ly"), name: copyName(l.name), panels: l.panels.map((pn) => ({ ...pn, id: uid("pn") })) };
    st().apply((d) => void d.layouts.push(nl));
    st().select({ type: "layout", id: nl.id });
  } else if (sel.type === "analysis") {
    const a = p.analyses.find((x) => x.id === sel.id);
    if (!a) return;
    const na = { ...structuredClone(a), id: uid("an"), name: copyName(a.name) };
    st().apply((d) => void d.analyses.push(na));
    st().select({ type: "analysis", id: na.id });
  } else {
    const i = p.infos.find((x) => x.id === sel.id);
    if (!i) return;
    const ni = { ...structuredClone(i), id: uid("in"), name: copyName(i.name) };
    st().apply((d) => void d.infos.push(ni));
    st().select({ type: "info", id: ni.id });
  }
}

/**
 * Rename a sheet. Renaming a data table also renames its graphs that carry the table's name
 * ("Old", "Old (2)", "Old copy" → "New", "New (2)", "New copy") and graph titles that are the table's name.
 */
export function renameSheet(sel: Selection, name: string) {
  const n = name.trim();
  if (!n) return;
  st().apply((d) => {
    const lists: Record<Selection["type"], Array<{ id: string; name: string }>> = { table: d.tables, info: d.infos, analysis: d.analyses, graph: d.graphs, layout: d.layouts };
    const it = lists[sel.type].find((x) => x.id === sel.id);
    if (!it || it.name === n) return;
    const old = it.name;
    it.name = n;
    if (sel.type !== "table") return;
    for (const g of d.graphs.filter((x) => x.tableId === sel.id)) {
      if (g.name === old || g.name.startsWith(`${old} (`) || g.name.startsWith(`${old} copy`)) g.name = n + g.name.slice(old.length);
      if (g.format.title === old) g.format.title = n;
    }
  });
}

/** Name of a sheet as the navigator shows it. */
export function sheetLabel(sel: Selection): string {
  const p = st().project;
  const lists: Record<Selection["type"], Array<{ id: string; name: string }>> = { table: p.tables, info: p.infos, analysis: p.analyses, graph: p.graphs, layout: p.layouts };
  return lists[sel.type].find((x) => x.id === sel.id)?.name ?? "this sheet";
}

/** Ask before deleting a sheet, listing the results, graphs and layouts that depend on it. */
export function confirmDeleteSheet(sel: Selection, label = sheetLabel(sel)): Promise<boolean> {
  return confirmAsk(deleteSheetMessage(st().project, sel, label));
}

/** Ask before deleting data set `ds` of a table, listing the results, graphs and layouts that use it. */
export function confirmDeleteDataset(tableId: string, ds: number): Promise<boolean> {
  return confirmAsk(deleteDatasetMessage(st().project, tableId, ds));
}

export async function deleteCurrentSheet() {
  const sel = st().selection;
  if (!sel) return;
  if (!(await confirmDeleteSheet(sel))) return;
  st().apply((d) => deleteSheet(d, sel));
  const p = st().project;
  st().select(p.tables[0] ? { type: "table", id: p.tables[0].id } : null);
}

/** All sheets in navigator order. */
export function sheetOrder(): Selection[] {
  const p = st().project;
  return [
    ...p.tables.map((x) => ({ type: "table" as const, id: x.id })),
    ...p.infos.map((x) => ({ type: "info" as const, id: x.id })),
    ...p.analyses.map((x) => ({ type: "analysis" as const, id: x.id })),
    ...p.graphs.map((x) => ({ type: "graph" as const, id: x.id })),
    ...p.layouts.map((x) => ({ type: "layout" as const, id: x.id })),
  ];
}

export function stepSheet(delta: number) {
  const list = sheetOrder();
  if (!list.length) return;
  const sel = st().selection;
  const i = sel ? list.findIndex((s) => s.type === sel.type && s.id === sel.id) : -1;
  const next = list[(i + delta + list.length) % list.length];
  st().select(next);
}

/** Table linked to the current selection, if any. */
export function currentTableId(): string | undefined {
  const { project: p, selection: s } = st();
  if (!s) return undefined;
  if (s.type === "table") return s.id;
  if (s.type === "graph") return findGraph(p, s.id)?.tableId;
  if (s.type === "analysis") return p.analyses.find((a) => a.id === s.id)?.tableId;
  return undefined;
}

export async function importData() {
  const f = await openFile([{ name: "Data (CSV, TSV, Excel)", extensions: ["csv", "tsv", "txt", "xlsx", "xls"] }], true);
  if (!f?.bytes) return;
  try {
    const isExcel = /\.xlsx?$/i.test(f.name);
    const book = isExcel ? xlsxToRowsInfo(f.bytes) : null;
    const rows = book ? book.rows : parseDelimited(decodeText(f.bytes));
    if (!rows.length) throw new Error("The file contains no data.");
    st().setDialog({ kind: "import", rows, fileName: f.name.replace(/\.[^.]+$/, "") });
    if (book?.notice) notify(book.notice);
  } catch (e) {
    notify(`Import failed: ${(e as Error).message}`);
  }
}

export async function exportTable(t: DataTable, format: "csv" | "xlsx", opts: { long?: boolean } = {}) {
  const rows = opts.long ? (await import("./reshape")).tableToLong(t) : tableCsvRows(t);
  if (opts.long) return void (await saveFile(rowsToCsv(rows), `${t.name} (long).csv`, [{ name: "CSV", extensions: ["csv"] }], "text/csv"));
  if (format === "csv") await saveFile(rowsToCsv(rows), `${t.name}.csv`, [{ name: "CSV", extensions: ["csv"] }], "text/csv");
  else await saveFile(rowsToXlsx(rows, t.name, { textColumns: tableHasLabelColumn(t) ? 1 : 0 }), `${t.name}.xlsx`, [{ name: "Excel workbook", extensions: ["xlsx"] }]);
}

export function resultsForTable(p: Project, tableId: string) {
  return resultsWithIds(p.analyses, findTable(p, tableId));
}

/** Export the selected graph or layout (or the first graph of a selected table). */
export async function exportCurrent(format: ExportFormat) {
  const { project: p, selection } = st();
  try {
    let graphId: string | undefined;
    if (selection?.type === "graph") graphId = selection.id;
    else if (selection?.type === "table") graphId = p.graphs.find((g) => g.tableId === selection.id)?.id;
    else if (selection?.type === "analysis") {
      const a = p.analyses.find((x) => x.id === selection.id);
      graphId = p.graphs.find((g) => g.tableId === a?.tableId)?.id;
    }
    if (selection?.type === "layout") {
      // every page: PDF has one page per layout page; PNG / SVG write one file per page ("-p2", "-p3"…)
      const { exportPictures } = await import("./dataActions");
      return await exportPictures({ kind: "layout", layoutId: selection.id }, { format, widthMm: null, dpi: 600, compression: "lzw" });
    }
    const g = findGraph(p, graphId);
    if (!g) return notify("Select a graph or layout to export.");
    const t = findTable(p, g.tableId)!;
    const path = await exportElement(React.createElement(GraphView, { graph: g, table: t, results: resultsForTable(p, t.id) }), g.name, format);
    if (path) notify(`Exported ${format.toUpperCase()}: ${path}`);
  } catch (e) {
    notify(`Export failed: ${(e as Error).message}`);
  }
}

export function addTable(t: DataTable, withGraph = true) {
  const g = withGraph ? newGraph(t) : null;
  st().apply((d) => {
    d.tables.push(t);
    if (g) d.graphs.push(g);
  });
  st().select({ type: "table", id: t.id });
}

export function addGraphFor(tableId: string, kind?: GraphKind) {
  const t = findTable(st().project, tableId);
  if (!t) return;
  const count = st().project.graphs.filter((g) => g.tableId === tableId).length;
  const g = newGraph(t, kind, count ? `${t.name} (${count + 1})` : t.name);
  st().apply((d) => void d.graphs.push(g));
  st().select({ type: "graph", id: g.id });
}

/** New graph: with more than one data table, asks which table (and which type of graph) to use. */
export function newGraphAsk(tableId = currentTableId()) {
  const p = st().project;
  if (!p.tables.length) return notify("Make a data table first (New ▸ Data table).");
  if (p.tables.length === 1) return addGraphFor(p.tables[0].id);
  st().setDialog({ kind: "newGraph", tableId });
}

/** New layout: asks which graphs to place on it. */
export function addLayout() {
  const { selection, graphMulti, project } = st();
  const pre = graphMulti.length ? graphMulti : selection?.type === "graph" ? [selection.id] : [];
  if (!project.graphs.length) return createLayoutWith([]);
  st().setDialog({ kind: "layoutGraphs", preselect: pre.filter((id) => project.graphs.some((g) => g.id === id)) });
}

/** Create a layout (or add to an existing one) containing the given graphs, arranged in a grid. */
export function createLayoutWith(graphIds: string[], layoutId?: string, arrange = true) {
  let id = layoutId;
  st().apply((d) => {
    let l = layoutId ? d.layouts.find((x) => x.id === layoutId) : undefined;
    if (!l) {
      l = newLayout(`Layout ${d.layouts.length + 1}`);
      d.layouts.push(l);
      id = l.id;
    }
    const pageW = l.orientation === "portrait" ? (l.page === "a4" ? 595 : 612) : l.page === "a4" ? 842 : 792;
    for (const gid of graphIds) {
      const n = l.panels.length;
      const w = (pageW - 108 - 18) / 2;
      l.panels.push({ id: uid("pn"), graphId: gid, x: 54 + (n % 2) * (w + 18), y: 54 + Math.floor(n / 2) * (w * 0.8 + 24), w, h: w * 0.8 });
    }
  });
  if (arrange && graphIds.length && id) autoArrangeLayout(id);
  if (id) st().select({ type: "layout", id });
}

export type UniformPart = "size" | "type" | "text" | "axisTitles" | "yRange" | "xRange" | "axisStyle" | "frame" | "legend" | "data" | "brackets";

export const UNIFORM_PARTS: Array<{ id: UniformPart; label: string; hint: string; def: boolean }> = [
  { id: "size", label: "Plot size", hint: "Width and height of the plotting area", def: true },
  { id: "text", label: "Fonts and text sizes", hint: "Font family, title / axis / tick-label / legend sizes, bold and colors", def: true },
  { id: "axisStyle", label: "Axis appearance", hint: "Thickness, color, ticks, number and date format, grid lines (all axes)", def: true },
  { id: "frame", label: "Frame and background", hint: "Frame style, axis offset, background colors", def: true },
  { id: "legend", label: "Legend", hint: "Show / position / frame of the legend", def: true },
  { id: "data", label: "Data appearance and colors", hint: "Palette, per-data-set colors and symbols, error bars, points, bars, fit lines, survival, heat-map and pie options", def: false },
  { id: "brackets", label: "P-value bracket style", hint: "Line and label style of significance brackets", def: false },
  { id: "yRange", label: "Y-axis range and ticks", hint: "Scale, min, max, tick interval, direction and break, for the left and right Y axes", def: false },
  { id: "xRange", label: "X-axis range and ticks", hint: "Only meaningful between XY graphs", def: false },
  { id: "axisTitles", label: "Axis title text", hint: "Copies the words of the axis titles", def: false },
  { id: "type", label: "Graph type", hint: "Make every graph the same kind (where the data allow it)", def: false },
];

const AXIS_FONT_KEYS = ["titleFontSize", "titleBold", "titleItalic", "titleColor", "labelFontSize", "labelBold", "labelColor"] as const;
const AXIS_RANGE_KEYS = ["scale", "auto", "min", "max", "major", "minorCount", "reverse", "symlogConstant", "logNonPositive", "breakEnabled", "breakFrom", "breakTo", "breakPosition"] as const;
const AXIS_STYLE_KEYS = ["show", "thickness", "color", "tickDir", "tickLength", "minorTickLength", "labelAngle", "labelGap", "titleGap", "grid", "gridColor", "gridWidth", "gridDash", "minorGrid", "numberFormat", "decimals", "thousands", "prefix", "suffix", "showLabels", "dateFormat", "dateBase"] as const;

/** Graph-level keys copied by each part of "apply formatting to other graphs". */
export const UNIFORM_FORMAT_KEYS = {
  size: ["width", "height"],
  text: ["fontFamily", "fontSize", "titleFontSize", "titleBold", "titleColor", "legendFontSize"],
  axisStyle: ["axisThickness"],
  frame: ["frame", "axisOffset", "xAxisAt", "plotBackground", "pageBackground"],
  legend: ["showLegend", "legendPosition", "legendFrame", "legendDx", "legendDy"],
  data: [
    "palette", "errorBar", "showPoints", "pointSize", "pointLayout", "barFill", "barWidth", "boxWhiskers", "centerLine", "connectLine", "pairedLines",
    "showFit", "showBand", "showCensorTicks", "kmShowBand", "kmAtRisk", "kmCensorStyle", "datasetDefaults", "floatMode", "bubbleMaxSize", "ecdfScale",
    "forestShowValues", "histCumulative", "histRelative", "heatPalette", "heatShowValues", "heatDecimals", "pieLabels", "pieDecimals",
  ],
  brackets: ["bracketStyle", "pLabelStyle"],
} satisfies Partial<Record<UniformPart, Array<keyof GraphFormat>>>;

/** Axis keys copied by each part (to the X, Y and right-hand Y axes alike; ranges only by their own part). */
export const UNIFORM_AXIS_KEYS = { text: AXIS_FONT_KEYS, range: AXIS_RANGE_KEYS, axisStyle: AXIS_STYLE_KEYS } as const;

/**
 * Format keys never copied between graphs: they refer to the target's own data (which data set holds X errors
 * or bubble sizes, a histogram's bin width, a heat map's value range, a forest plot's line of no effect,
 * volcano-plot cutoffs), its title text, or need their own conversion (kmPercent: see setKmPercent).
 */
export const UNIFORM_NOT_COPIED: ReadonlyArray<keyof GraphFormat> = [
  "title", "xAxis", "yAxis", "y2Axis", "xErrorDs", "bubbleX", "bubbleY", "bubbleSize", "bubbleColor", "binWidth", "heatRange", "forestNull", "volcanoP", "volcanoDiff", "kmPercent",
];

/** Copy chosen formatting from one graph to others. */
export function makeUniform(sourceId: string, targetIds: string[], parts: UniformPart[]) {
  const src = findGraph(st().project, sourceId);
  if (!src) return;
  const has = (p: UniformPart) => parts.includes(p);
  const clone = <T,>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
  const pick = <O extends object, K extends keyof O>(to: O, from: O, keys: readonly K[]) =>
    keys.forEach((k) => {
      if (from[k] === undefined) delete to[k];
      else to[k] = clone(from[k]);
    });
  if (has("type")) for (const id of targetIds) {
    const g = findGraph(st().project, id);
    const t = g && findTable(st().project, g.tableId);
    if (g && t && g.id !== sourceId && g.kind !== src.kind && allowedGraphKinds(t.kind, t.entryMode !== "replicates").some((k) => k.id === src.kind)) changeGraphKind(id, src.kind);
  }
  st().apply((d) => {
    const s = d.graphs.find((g) => g.id === sourceId)!;
    for (const g of d.graphs.filter((x) => targetIds.includes(x.id) && x.id !== sourceId)) {
      const f = g.format;
      const sf = s.format;
      // the right-hand Y axis follows the Y axis (a target without one gets one, unused until a data set is put on it)
      if (sf.y2Axis && !f.y2Axis && (has("text") || has("axisStyle") || has("yRange") || has("axisTitles"))) f.y2Axis = clone(sf.y2Axis);
      const yAxes: Array<[AxisFormat, AxisFormat]> = [[f.yAxis, sf.yAxis], ...(f.y2Axis && sf.y2Axis ? [[f.y2Axis, sf.y2Axis] as [AxisFormat, AxisFormat]] : [])];
      const allAxes: Array<[AxisFormat, AxisFormat]> = [[f.xAxis, sf.xAxis], ...yAxes];
      for (const part of Object.keys(UNIFORM_FORMAT_KEYS) as Array<keyof typeof UNIFORM_FORMAT_KEYS>) if (has(part)) pick(f, sf, UNIFORM_FORMAT_KEYS[part] as Array<keyof GraphFormat>);
      if (has("text")) for (const [a, b] of allAxes) pick(a, b, AXIS_FONT_KEYS);
      if (has("axisTitles")) for (const [a, b] of allAxes) a.title = b.title;
      if (has("yRange")) for (const [a, b] of yAxes) pick(a, b, AXIS_RANGE_KEYS);
      if (has("xRange")) pick(f.xAxis, sf.xAxis, AXIS_RANGE_KEYS);
      if (has("axisStyle")) for (const [a, b] of allAxes) pick(a, b, AXIS_STYLE_KEYS);
      // direction (upright / sideways) goes with the data part; turning a graph swaps its width and height,
      // as setHorizontal does, unless the size was just copied from the source (already in its direction)
      if (has("data") && !!sf.horizontal !== !!f.horizontal && (!sf.horizontal || HORIZONTAL_KINDS.has(g.kind))) {
        if (sf.horizontal) f.horizontal = true;
        else delete f.horizontal;
        if (!has("size")) [f.width, f.height] = [f.height, f.width];
      }
      if (has("data")) {
        if (s.datasetStyles) {
          const ns: NonNullable<typeof g.datasetStyles> = {};
          for (const [k, v] of Object.entries(s.datasetStyles)) {
            const { legendLabel: _ignored, ...rest } = v as typeof v & { legendLabel?: string };
            const keep = g.datasetStyles?.[Number(k)] as (typeof v & { legendLabel?: string }) | undefined;
            ns[Number(k)] = { ...clone(rest), ...(keep?.legendLabel !== undefined ? { legendLabel: keep.legendLabel } : {}) } as typeof v;
          }
          g.datasetStyles = ns;
        } else delete g.datasetStyles;
      }
    }
  });
  notify(`Formatting applied to ${targetIds.filter((x) => x !== sourceId).length} graph(s)`);
}

export function addInfo() {
  const i = newInfo(`Notes ${st().project.infos.length + 1}`);
  st().apply((d) => void d.infos.push(i));
  st().select({ type: "info", id: i.id });
}

export function saveAnalysis(spec: Omit<AnalysisSpec, "id"> & { id?: string }) {
  const id = spec.id ?? uid("an");
  st().apply((d) => {
    const existing = d.analyses.find((a) => a.id === id);
    if (existing) Object.assign(existing, spec, { id });
    else d.analyses.push({ ...spec, id } as AnalysisSpec);
  });
  st().select({ type: "analysis", id });
}

export function defaultAnalysisName(type: AnalysisSpec["type"], t: DataTable) {
  const short: Record<string, string> = {
    descriptive: "Descriptive statistics",
    multreg: "Multiple regression",
    logistic: "Logistic regression",
    corrmatrix: "Correlation matrix",
    ttest: "t test",
    mannwhitney: "Mann-Whitney",
    wilcoxon: "Wilcoxon",
    oneway: "One-way ANOVA",
    rmanova: "RM one-way ANOVA",
    kruskal: "Kruskal-Wallis",
    friedman: "Friedman",
    twoway: "Two-way ANOVA",
    nonlin: "Nonlin fit",
    linreg: "Simple linear regression",
    correlation: "Correlation",
    contingency: "Contingency",
    survival: "Survival",
  };
  return `${short[type] ?? analysisInfo(type).label} of ${t.name}`;
}

/** Pull adjusted P values from the linked results and draw brackets. */
/** The analyses of a table whose results offer comparisons for significance brackets, with those results. */
export function bracketSources(p: Project, tableId: string): Array<{ analysis: AnalysisSpec; result: ResultSheet }> {
  const t = findTable(p, tableId);
  return p.analyses
    .filter((a) => a.tableId === tableId)
    .map((analysis) => ({ analysis, result: runAnalysis(analysis, t) }))
    .filter((x) => x.result.brackets.length > 0);
}

/**
 * The results sheet a graph takes its P values from: the one chosen for the graph, or the only
 * one with comparisons. Undefined when several sheets compare the groups and none was chosen.
 */
export function graphPSource(p: Project, g: GraphSpec) {
  const src = bracketSources(p, g.tableId);
  return src.find((x) => x.analysis.id === g.pSourceId) ?? (src.length === 1 ? src[0] : undefined);
}

/**
 * Add significance brackets from one results sheet (sourceId, the graph's chosen sheet, or the
 * only one). When several analyses of the table compare the groups (e.g. a t test and an ANOVA),
 * asks which one to use instead of mixing their P values. Brackets already on the graph for the
 * same pair keep their position and style.
 */
export function addPValueBrackets(graphId: string, onlySignificant = false, sourceId?: string) {
  const p = st().project;
  const g = findGraph(p, graphId);
  if (!g) return notify("Select a graph first.");
  const src = bracketSources(p, g.tableId);
  if (!src.length) return notify("No comparisons found. Run a t test or ANOVA on this data table first (Analyze).");
  const chosen = sourceId ? src.find((x) => x.analysis.id === sourceId) : graphPSource(p, g);
  if (!chosen) return st().setDialog({ kind: "pSource", graphId, onlySignificant });
  const sources = chosen.result.brackets;
  const picked = onlySignificant ? sources.filter((s) => s.p < 0.05) : sources;
  if (!picked.length) return notify(`No significant comparisons in “${chosen.analysis.name}”.`);
  st().apply((d) => {
    const gg = d.graphs.find((x) => x.id === graphId)!;
    const same = (b: Bracket, s: { keyA: string; keyB: string }) => (b.keyA === s.keyA && b.keyB === s.keyB) || (b.keyA === s.keyB && b.keyB === s.keyA);
    gg.pSourceId = chosen.analysis.id;
    gg.brackets = picked.map((s) => {
      const old = gg.brackets.find((b) => same(b, s));
      return { id: old?.id ?? uid("br"), keyA: s.keyA, keyB: s.keyB, label: bracketLabel(s.p, gg.format.pLabelStyle), dy: old?.dy ?? 0, ...(old?.style ? { style: old.style } : {}), sourceId: chosen.analysis.id };
    });
  });
  notify(`Added ${picked.length} significance bracket${picked.length === 1 ? "" : "s"} from “${chosen.analysis.name}”`);
}

/** Draw a category graph sideways (or upright again). Width and height swap, so the bars keep their length. */
export function setHorizontal(graphId: string, on: boolean) {
  st().apply((d) => {
    const g = d.graphs.find((x) => x.id === graphId);
    if (!g || !!g.format.horizontal === on) return;
    if (on) g.format.horizontal = true;
    else delete g.format.horizontal;
    [g.format.width, g.format.height] = [g.format.height, g.format.width];
  });
}

/**
 * Choose what a graph of a Multiple-variables table shows: variable `vars.y` split into groups (undefined: every
 * variable side by side). Axis titles that named the old choice follow; brackets of the old groups are removed.
 */
export function setGraphVars(graphId: string, vars: GraphSpec["vars"]) {
  st().apply((d) => {
    const g = d.graphs.find((x) => x.id === graphId);
    const t = g && d.tables.find((x) => x.id === g.tableId);
    if (!g || !t) return;
    const name = (v: GraphSpec["vars"], axis: "x" | "y") => (v ? (axis === "y" ? t.datasets[v.y]?.title ?? "" : groupVarName(t, v.group)) : "");
    const before = g.vars;
    if (JSON.stringify(before ?? null) === JSON.stringify(vars ?? null)) return;
    for (const axis of ["x", "y"] as const) {
      const a = axis === "x" ? g.format.xAxis : g.format.yAxis;
      const old = name(before, axis);
      if (!a.title.trim() || a.title === old || a.title === (axis === "x" ? "X axis" : "Y axis") || (axis === "x" && a.title === "Variable")) a.title = name(vars, axis);
    }
    // a title that was the table's or the old variable's name names the variable now shown
    const oldTitle = before ? name(before, "y") : t.name;
    if (g.format.title && g.format.title === oldTitle) g.format.title = vars ? name(vars, "y") : t.name;
    if (vars) g.vars = vars;
    else delete g.vars;
    if (before?.group !== vars?.group || !vars || !before) {
      g.brackets = [];
      delete g.pSourceId;
    }
  }, `vars-${graphId}`);
}

/** One graph like this one (same groups and formatting) for every other variable of its table. */
export function graphEveryVariable(graphId: string) {
  const p = st().project;
  const g = findGraph(p, graphId);
  const t = g && findTable(p, g.tableId);
  if (!g?.vars || !t) return;
  const made: GraphSpec[] = [];
  t.datasets.forEach((dset, i) => {
    if (i === g.vars!.y || i === g.vars!.group) return;
    if (p.graphs.some((x) => x.tableId === t.id && x.vars?.y === i && x.vars?.group === g.vars!.group && x.kind === g.kind)) return;
    const ng: GraphSpec = { ...structuredClone(g), id: uid("gr"), name: `${t.name}: ${dset.title}`, vars: { ...g.vars!, y: i }, brackets: [] };
    delete ng.pSourceId;
    const oldY = t.datasets[g.vars!.y]?.title ?? "";
    if (ng.format.yAxis.title === oldY) ng.format.yAxis.title = dset.title;
    if (ng.format.title === oldY) ng.format.title = dset.title;
    made.push(ng);
  });
  if (!made.length) return notify("Every variable already has a graph like this one.");
  st().apply((d) => void d.graphs.push(...made));
  notify(`Made ${made.length} graph${made.length === 1 ? "" : "s"}, one for each variable`);
}

/** Take every significance bracket off a graph. */
export function removeAllBrackets(graphId: string) {
  const g = findGraph(st().project, graphId);
  if (!g?.brackets.length) return notify("This graph has no significance brackets.");
  st().apply((d) => void (d.graphs.find((x) => x.id === graphId)!.brackets = []));
  notify(`Removed ${g.brackets.length} significance bracket${g.brackets.length === 1 ? "" : "s"}`);
}

/** Use another results sheet for a graph's P values; brackets already on the graph are redrawn from it. */
export function setGraphPSource(graphId: string, analysisId: string) {
  const g = findGraph(st().project, graphId);
  if (!g) return;
  if (g.brackets.length) addPValueBrackets(graphId, false, analysisId);
  else st().apply((d) => void (d.graphs.find((x) => x.id === graphId)!.pSourceId = analysisId));
}

/** The source comparison behind a bracket: from the sheet it was made from, else the graph's chosen sheet, else any. */
function bracketSource(p: Project, g: GraphSpec, b: { keyA: string; keyB: string; sourceId?: string }) {
  const src = bracketSources(p, g.tableId);
  const match = (x: { keyA: string; keyB: string }) => (x.keyA === b.keyA && x.keyB === b.keyB) || (x.keyA === b.keyB && x.keyB === b.keyA);
  for (const id of [b.sourceId, g.pSourceId]) {
    const s = id ? src.find((x) => x.analysis.id === id)?.result.brackets.find(match) : undefined;
    if (s) return s;
  }
  return src.flatMap((x) => x.result.brackets).find(match);
}

/** The P value behind a bracket, from the linked results (undefined for hand-made brackets). */
export function bracketP(graphId: string, keyA: string, keyB: string, sourceId?: string): number | undefined {
  const p = st().project;
  const g = findGraph(p, graphId);
  if (!g) return undefined;
  return bracketSource(p, g, { keyA, keyB, sourceId })?.p;
}

/** The label a bracket shows on the graph now (it follows the current results unless typed by hand). */
export function shownBracketLabel(p: Project, g: GraphSpec, b: Bracket): string {
  return liveBracketLabel(b, resultsForTable(p, g.tableId), g.format.pLabelStyle, g.pSourceId) ?? "(no P value)";
}

/** Re-label existing brackets after switching between stars and exact P values. */
export function relabelBrackets(graphId: string) {
  const p = st().project;
  const g = findGraph(p, graphId);
  if (!g || !g.brackets.length) return;
  st().apply((d) => relabelInDraft(p, d.graphs.find((x) => x.id === graphId)!), `relabel-${graphId}`);
}

/** Rewrite a graph's bracket labels (inside an apply) from the analyses of project `p`. */
function relabelInDraft(p: Project, gg: Project["graphs"][number]) {
  if (!gg.brackets.length) return;
  gg.brackets.forEach((b) => {
    if (b.custom) return;
    const s = bracketSource(p, gg, b);
    if (s) b.label = bracketLabel(s.p, gg.format.pLabelStyle);
  });
}

/** Switch a graph (inside an apply) between survival as percent and as fraction; a manual Y range and the default title follow. */
function applyKmPercent(g: Project["graphs"][number], percent: boolean) {
  if (g.format.kmPercent === percent) return;
  g.format.kmPercent = percent;
  const y = g.format.yAxis;
  const k = percent ? 100 : 0.01;
  if (!y.auto) {
    y.min = Number((y.min * k).toPrecision(12));
    y.max = Number((y.max * k).toPrecision(12));
    if (y.major) y.major = Number((y.major * k).toPrecision(12));
  }
  if (percent && /^fraction survival$/i.test(y.title)) y.title = "Percent survival";
  if (!percent && /^percent survival$/i.test(y.title)) y.title = "Fraction survival";
}

/** Show survival as percent (0–100) or fraction (0–1); a manual Y range and the default title follow. */
export function setKmPercent(graphId: string, percent: boolean) {
  st().apply((d) => {
    const g = d.graphs.find((x) => x.id === graphId);
    if (g) applyKmPercent(g, percent);
  });
}

/** The graph that style controls should act on, given the current selection. */
export function activeGraphId(): string | undefined {
  const { project: p, selection } = st();
  if (selection?.type === "graph") return selection.id;
  if (selection?.type === "table") return p.graphs.find((g) => g.tableId === selection.id)?.id;
  return undefined;
}

/**
 * Grid for n panels on a page: the usual 2 (or, above 4 panels, 3) columns when they fit; otherwise the
 * number of columns that gives the largest panels that still fit on the page.
 */
export function gridForPage(n: number, pageW: number, pageH: number, margin = 48, gap = 18, aspect = 0.82): { cols: number; w: number; h: number; rowStep: number } {
  const vgap = gap + 6; // room for panel labels
  const fit = (cols: number) => {
    const rows = Math.max(1, Math.ceil(n / cols));
    const wByWidth = (pageW - 2 * margin - gap * (cols - 1)) / cols;
    const wByHeight = (pageH - 2 * margin - vgap * (rows - 1)) / rows / aspect;
    return { cols, w: Math.max(1, Math.min(wByWidth, wByHeight)), fits: wByWidth <= wByHeight };
  };
  let best = fit(n > 4 ? 3 : 2);
  if (!best.fits)
    for (let c = 1; c <= Math.max(1, n); c++) {
      const f = fit(c);
      if (f.w > best.w) best = f;
    }
  const w = best.w;
  return { cols: best.cols, w, h: w * aspect, rowStep: w * aspect + vgap };
}

/** How many panels go on one page when arranging: 6 (2 × 3 or 3 × 2), or 4 when the panels hold tables. */
export function panelsPerPage(panels: LayoutPanel[]): number {
  return panels.some((p) => p.content) ? 4 : 6;
}

/**
 * Tidy grid of the graph and table panels, filling page after page: up to panelsPerPage on each page, so a
 * layout with many graphs spills onto new pages instead of shrinking them all onto one. Text boxes, lines
 * and arrows stay where they are. `aspectOf` gives a panel's height / width (NaN = unknown); the grid uses
 * the median. When the usual 2- or 3-column grid is too tall for the page, the column count that gives the
 * largest panels is used instead.
 */
export function arrangePanels(l: LayoutSpec, aspectOf: (p: LayoutPanel) => number): void {
  const { w: pageW, h: pageH } = pageSize(l);
  const margin = 48;
  const gap = 18;
  const items = l.panels.filter((p) => !p.content || p.content.kind === "table" || p.content.kind === "results");
  if (!items.length) return;
  const per = panelsPerPage(items);
  const nPages = Math.ceil(items.length / per);
  const aspects = items.map(aspectOf).filter((x) => Number.isFinite(x) && x > 0).sort((a, b) => a - b);
  const aspect = aspects.length ? Math.min(1.6, Math.max(0.4, aspects[Math.floor(aspects.length / 2)])) : 0.82;
  const vgap = gap + 6; // room for panel labels
  const fit = (k: number, cols: number) => {
    const rows = Math.ceil(k / cols);
    const wByWidth = (pageW - 2 * margin - gap * (cols - 1)) / cols;
    const wByHeight = (pageH - 2 * margin - vgap * (rows - 1)) / rows / aspect;
    return { cols, w: Math.max(1, Math.min(wByWidth, wByHeight)), fits: wByWidth <= wByHeight };
  };
  for (let pg = 0; pg < nPages; pg++) {
    const chunk = items.slice(pg * per, (pg + 1) * per);
    const k = nPages > 1 ? per : chunk.length; // every page uses the same grid when there are several
    const portrait = pageH >= pageW;
    let best = fit(k, k <= 1 ? 1 : k <= 4 ? 2 : portrait ? 2 : 3);
    if (!best.fits)
      for (let c = 1; c <= k; c++) {
        const f = fit(k, c);
        if (f.w > best.w) best = f;
      }
    const { cols, w } = best;
    const h = w * aspect;
    chunk.forEach((p, i) => Object.assign(p, { page: pg, x: Math.round((margin + (i % cols) * (w + gap)) * 10) / 10, y: Math.round((margin + Math.floor(i / cols) * (h + vgap)) * 10) / 10, w: Math.round(w * 10) / 10, h: Math.round(h * 10) / 10 }));
  }
  l.pages = Math.max(nPages, ...l.panels.map((p) => (p.page ?? 0) + 1));
}

/**
 * Auto-arrange a layout: graph, data-table and result panels in a tidy grid, page after page (see
 * arrangePanels). Graph panels take the shape of the graph's real drawn size (a right-side legend makes
 * them wider than tall); table and result panels count as 3:4.
 */
export function autoArrangeLayout(layoutId: string) {
  st().apply((d) => {
    const l = d.layouts.find((x) => x.id === layoutId);
    if (!l) return;
    arrangePanels(l, (p) => {
      if (p.content) return 0.75;
      const gr = findGraph(d, p.graphId);
      if (!gr) return NaN;
      const s = graphOuterSize(gr, findTable(d, gr.tableId), resultsForTable(d, gr.tableId));
      return s.h / s.w;
    });
  });
}

/** The selected graph or layout as a React element (for export / copy). */
function currentElement(): React.ReactElement | null {
  const { project: p, selection } = st();
  if (selection?.type === "layout") {
    // the page shown on screen
    const l = findLayout(p, selection.id);
    return l ? React.createElement(LayoutPage, { layout: l, project: p, standalone: true, pageIndex: shownLayoutPage(l) }) : null;
  }
  const g = findGraph(p, activeGraphId());
  const t = g && findTable(p, g.tableId);
  return g && t ? React.createElement(GraphView, { graph: g, table: t, results: resultsForTable(p, t.id) }) : null;
}

/** PNG (300 dpi) of the selected graph or layout, for the clipboard. */
export async function renderCurrentPng(): Promise<Uint8Array | null> {
  const el = currentElement();
  if (!el) {
    notify("Select a graph or layout first.");
    return null;
  }
  return svgToPngBytes(elementToSvgString(el), 300);
}

function b64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/**
 * Copy the selected graph / layout to the clipboard as vector PDF + SVG + PNG,
 * so it pastes as editable vectors in Affinity, PowerPoint, Keynote, Illustrator, Word.
 */
export async function copyGraphics(): Promise<void> {
  const el = currentElement();
  if (!el) return notify("Select a graph or layout first.");
  try {
    const svg = elementToSvgString(el);
    const png = await svgToPngBytes(svg, 300);
    if (isTauri()) {
      const pdf = (await renderForExport(el, "pdf")) as Uint8Array;
      await invoke("copy_graphics", { pdfB64: b64(pdf), pngB64: b64(png), svg });
    } else {
      await navigator.clipboard.write([
        new ClipboardItem({
          "image/png": new Blob([png as BlobPart], { type: "image/png" }),
          "text/plain": new Blob([svg], { type: "text/plain" }),
        }),
      ]);
    }
    const { project: p, selection } = st();
    const l = selection?.type === "layout" ? findLayout(p, selection.id) : undefined;
    const what = l && pageCount(l) > 1 ? `Page ${shownLayoutPage(l) + 1} of the layout` : l ? "Layout" : "Graph";
    notify(`${what} copied — paste into PowerPoint, Affinity, Keynote or Illustrator (vector PDF)`);
  } catch (e) {
    notify(`Could not copy the graph: ${(e as Error).message}`);
  }
}

/** Open project files handed to the app by Finder (double-click / Open With). */
export async function openPaths(paths: string[]) {
  const p = paths.find((x) => /\.(finch|kestrel|statplot|json)$/i.test(x));
  if (!p) return;
  await openRecent(p);
}

/** Change a graph's type, updating axis titles / size when moving to or from a special graph type. */
export function changeGraphKind(graphId: string, k: GraphKind) {
  useStore.getState().apply((d) => {
    const g = d.graphs.find((x) => x.id === graphId);
    if (!g) return;
    const tb = d.tables.find((x) => x.id === g.tableId);
    const was = g.kind;
    g.kind = k;
    if (!tb || was === k) return;
    // violins default to median & quartile lines; other graphs have no such mode
    if (k === "violin" && was !== "violin" && getSettings().errorBar === "auto") g.format.errorBar = "quartiles";
    else if (was === "violin" && g.format.errorBar === "quartiles") g.format.errorBar = defaultFormat(tb, k).errorBar;
    const special = (kk: GraphKind) => kindAxisTitles(tb, kk) != null;
    if (special(k) || special(was)) {
      const df = defaultFormat(tb, k);
      g.format.xAxis.title = df.xAxis.title;
      const { title, auto, min, max, major } = df.yAxis;
      Object.assign(g.format.yAxis, { title, auto, min, max, major });
      Object.assign(g.format, { width: df.width, height: df.height, showLegend: df.showLegend, legendPosition: df.legendPosition, barFill: df.barFill });
      if (k === "corrmatrix") Object.assign(g.format, { heatPalette: df.heatPalette, heatShowValues: df.heatShowValues, heatRange: df.heatRange });
      else if (was === "corrmatrix") delete g.format.heatRange;
    }
  });
}

/**
 * Find outliers (ROUT or Grubbs) in each data set of a column or nested table
 * and mark them as excluded (they stay visible, in italics, but are ignored by analyses and graphs).
 */
export function excludeOutliers(tableId: string, method: "rout" | "grubbs" = "rout", q?: number, datasets?: number[]) {
  const t = findTable(st().project, tableId);
  if (!t) return notify("Select a data table first.");
  if (t.kind !== "column" && t.kind !== "nested" && t.kind !== "multivar") return notify("Outlier exclusion works on column and nested tables.");
  const Q = q ?? (method === "rout" ? 1 : 5);
  const keys: string[] = [];
  const nRows = usedRowsOf(t);
  const nSub = t.kind === "nested" ? Math.max(1, t.replicates) : 1;
  for (const ds of datasets ?? t.datasets.map((_, i) => i)) {
    const cells: Array<{ key: string; v: number }> = [];
    for (let s = 0; s < nSub; s++)
      for (let r = 0; r < nRows; r++) {
        const key = `${ds}:${s}:${r}`;
        const v = t.datasets[ds]?.values[s]?.[r];
        if (v != null && Number.isFinite(v) && !t.excluded.includes(key)) cells.push({ key, v });
      }
    if (cells.length < 3) continue;
    const res = method === "rout" ? S.rout(cells.map((c) => c.v), Q) : S.grubbs(cells.map((c) => c.v), Q / 100);
    res.outliers.forEach((i) => keys.push(cells[i].key));
  }
  if (!keys.length) return notify(`No outliers found (${method === "rout" ? `ROUT, Q = ${Q}%` : `Grubbs, alpha = ${Q / 100}`}).`);
  st().apply((d) => {
    const tt = d.tables.find((x) => x.id === tableId)!;
    tt.excluded = [...new Set([...tt.excluded, ...keys])];
  });
  notify(`Excluded ${keys.length} outlier${keys.length > 1 ? "s" : ""}. They are shown in italics and ignored by analyses; select them and press ⌘E to include them again.`);
}

/** Include every excluded value of a table again. */
export function includeAllValues(tableId: string) {
  st().apply((d) => {
    const tt = d.tables.find((x) => x.id === tableId);
    if (tt) tt.excluded = [];
  });
}

function usedRowsOf(t: DataTable): number {
  let last = -1;
  for (let r = 0; r < t.nRows; r++) for (const ds of t.datasets) for (const sub of ds.values) if (sub[r] != null) last = Math.max(last, r);
  return last + 1;
}

/**
 * Move data set `from` to position `to`, keeping everything that refers to
 * data sets by index (graph styles, P-value brackets, analysis choices,
 * excluded cells) attached to the same data.
 */
export function moveDataset(tableId: string, from: number, to: number) {
  useStore.getState().apply((d) => {
    const t = d.tables.find((x) => x.id === tableId);
    if (!t || from === to || from < 0 || to < 0 || from >= t.datasets.length || to >= t.datasets.length) return;
    const n = t.datasets.length;
    const order = Array.from({ length: n }, (_, i) => i);
    order.splice(to, 0, ...order.splice(from, 1));
    const map = new Map(order.map((old, nw) => [old, nw])); // old index → new index
    const m = (i: number) => map.get(i) ?? i;
    t.datasets = order.map((i) => t.datasets[i]);
    t.excluded = t.excluded.map((k) => {
      const [a, b, r] = k.split(":").map(Number);
      return a < 0 ? k : `${m(a)}:${b}:${r}`;
    });
    remapFormulaKeys(t, (a, b, r) => (a < 0 ? `${a}:${b}:${r}` : `${m(a)}:${b}:${r}`));
    rewriteFormulaRefs(t, { col: m });
    remapTableReferences(d, tableId, { ds: m });
  });
}

/** Note left in `options.deletedDataset` when one of the two data sets an analysis compared is deleted. */
export const DELETED_DATASET_NOTE = "The data set this analysis compared was deleted. Choose the data sets to compare again.";
/** Analysis options plus the note above (shown on the result sheet until the analysis is edited). */
export type AnalysisOptionsWithNote = AnalysisSpec["options"] & { deletedDataset?: string };

/**
 * After data sets or rows of a table move or are deleted, update everything that points at them:
 * graph data-set styles, comparison brackets ("ds" or "row:ds" keys) and analysis options.
 * A map returning null means the data set / row is gone.
 */
export function remapTableReferences(d: Project, tableId: string, maps: { ds?: (i: number) => number | null; row?: (r: number) => number | null }) {
  const ds = maps.ds ?? ((i: number) => i);
  const row = maps.row ?? ((r: number) => r);
  const mapKey = (key: string): string | null => {
    const parts = key.split(":");
    if (parts.length === 1) {
      if (!/^\d+$/.test(parts[0])) return key;
      const n = ds(Number(parts[0]));
      return n == null ? null : String(n);
    }
    if (parts.length !== 2) return key;
    const [r, c] = parts;
    const nr = /^\d+$/.test(r) ? row(Number(r)) : r;
    const nc = /^\d+$/.test(c) ? ds(Number(c)) : c;
    return nr == null || nc == null ? null : `${nr}:${nc}`;
  };
  for (const g of d.graphs.filter((x) => x.tableId === tableId)) {
    // a graph of chosen variables follows its variables; its styles and brackets belong to its groups
    // (a graph changed to a kind that cannot show chosen variables keeps them for later, but draws the table)
    const drawsVars = usesVars(g, d.tables.find((x) => x.id === tableId));
    if (g.vars && maps.ds) {
      const hadGroup = typeof g.vars.group === "number";
      const y = ds(g.vars.y);
      const grp = typeof g.vars.group === "number" ? ds(g.vars.group) : g.vars.group;
      if (y == null) delete g.vars;
      else g.vars = { y, ...(grp != null ? { group: grp } : {}) };
      // the Y or the grouping variable was deleted: the groups the styles and brackets belonged to are gone
      if (drawsVars && (y == null || (hadGroup && grp == null))) {
        delete g.datasetStyles;
        g.brackets = [];
        delete g.pSourceId;
      }
    }
    if (drawsVars) continue;
    if (g.datasetStyles && maps.ds) {
      const ns: NonNullable<typeof g.datasetStyles> = {};
      for (const [k, v] of Object.entries(g.datasetStyles)) {
        const n = ds(Number(k));
        if (n != null) ns[n] = v;
      }
      g.datasetStyles = ns;
    }
    g.brackets = g.brackets.filter((b) => {
      const a = mapKey(b.keyA);
      const c = mapKey(b.keyB);
      if (a == null || c == null) return false;
      b.keyA = a;
      b.keyB = c;
      return true;
    });
  }
  if (!maps.ds) return;
  for (const a of d.analyses.filter((x) => x.tableId === tableId)) {
    const o = a.options;
    const list = (xs: number[]) => [...new Set(xs.map(ds).filter((x): x is number => x != null))].sort((x, y) => x - y);
    if (o.datasets) o.datasets = list(o.datasets);
    if (o.xVars) o.xVars = o.xVars.map(ds).filter((x): x is number => x != null);
    for (const k of ["a", "b", "control", "yVar", "eventVar"] as const) {
      if (o[k] === undefined) continue;
      const n = ds(o[k]!);
      if (n != null) {
        o[k] = n;
        continue;
      }
      delete o[k];
      // don't let the analysis quietly fall back to other data sets: say what happened on the result sheet
      if (k === "a" || k === "b") (o as AnalysisOptionsWithNote).deletedDataset = DELETED_DATASET_NOTE;
    }
  }
}

// ------------------------------------------------------------------ graph preferences

/** Graph-format options that make sense as defaults (not titles, ranges or positions). */
const PREF_FORMAT_KEYS = [
  "titleFontSize", "titleBold", "axisThickness", "showPoints", "pointSize", "pointLayout", "barFill", "barWidth", "boxWhiskers",
  "centerLine", "connectLine", "showFit", "showBand", "showCensorTicks", "frame", "axisOffset", "xAxisAt", "plotBackground",
  "pageBackground", "legendPosition", "legendFontSize", "legendFrame", "kmShowBand", "kmAtRisk", "kmPercent",
] as const;
const PREF_DATASET_KEYS = ["symbolBorderWidth", "symbolHollow", "errorWidth", "errorCapWidth", "errorDirection", "lineWidth", "barBorderWidth", "fitWidth", "centerWidth", "bandOpacity"] as const;

/** Make the formatting of one graph the default for new graphs. */
export function graphPrefsFromGraph(graphId: string) {
  const g = findGraph(st().project, graphId);
  if (!g) return notify("Select a graph first.");
  const f = g.format;
  const format: Record<string, unknown> = {};
  for (const k of PREF_FORMAT_KEYS) if (f[k] !== undefined) format[k] = f[k];
  const axis: Record<string, unknown> = {};
  for (const k of [...AXIS_STYLE_KEYS, ...AXIS_FONT_KEYS]) if (k !== "prefix" && k !== "suffix" && k !== "labelAngle") axis[k] = f.yAxis[k];
  // data-set looks shared by every data set of the graph
  const dataset: Record<string, unknown> = { ...(f.datasetDefaults ?? {}) };
  const styles = Object.values(g.datasetStyles ?? {});
  for (const k of PREF_DATASET_KEYS) {
    const vals = styles.map((s) => s[k]).filter((v) => v !== undefined);
    if (vals.length && vals.length === styles.length && vals.every((v) => v === vals[0])) dataset[k] = vals[0];
  }
  setSettings({
    graphFont: f.fontFamily,
    graphFontSize: f.fontSize,
    palette: f.palette,
    pLabelStyle: f.pLabelStyle,
    errorBar: f.errorBar,
    graph: { format, axis, bracket: { ...f.bracketStyle }, dataset },
  });
  notify(`Graph preferences now match “${g.name}”`);
}

/** Restyle every graph in the project with the Graph preferences (titles, ranges, sizes and brackets are kept). */
export function applyGraphPrefsToProject(graphIds?: string[], style: GraphStyle = getSettings(), what = "graph preferences") {
  const s = style;
  const gp = s.graph;
  const n = graphIds ? graphIds.length : st().project.graphs.length;
  if (!n) return notify("This project has no graphs yet.");
  const before = st().project;
  st().apply((d) => {
    for (const g of d.graphs.filter((x) => !graphIds || graphIds.includes(x.id))) {
      const f = g.format;
      // only the keys that make sense as defaults (never sizes, titles or ranges); survival percent goes
      // through applyKmPercent so a manual Y range is rescaled with it
      const fmt = gp.format as Record<string, unknown>;
      for (const k of PREF_FORMAT_KEYS) if (k !== "kmPercent" && fmt[k] !== undefined) (f as unknown as Record<string, unknown>)[k] = fmt[k];
      if (typeof fmt.kmPercent === "boolean") {
        if (g.kind === "km") applyKmPercent(g, fmt.kmPercent);
        else f.kmPercent = fmt.kmPercent;
      }
      Object.assign(f, { fontFamily: s.graphFont, fontSize: s.graphFontSize, palette: s.palette, pLabelStyle: s.pLabelStyle });
      if (s.errorBar !== "auto") f.errorBar = s.errorBar;
      f.bracketStyle = { ...f.bracketStyle, ...gp.bracket };
      Object.assign(f.xAxis, gp.axis);
      Object.assign(f.yAxis, gp.axis);
      f.datasetDefaults = Object.keys(gp.dataset).length ? { ...gp.dataset } : undefined;
      relabelInDraft(before, g); // one undo step for the whole change
    }
  });
  notify(`Applied ${what} to ${n} graph${n === 1 ? "" : "s"}`);
}

// ------------------------------------------------------------------ CSV templates and linked files

/** Save a blank, ready-to-fill CSV template for a table type. */
export async function downloadTemplate(kind: TableKind, opts: { replicates?: number; entryMode?: EntryMode } = {}) {
  const path = await saveFile(rowsToCsv(templateRows(kind, opts)), templateFileName(kind), [{ name: "CSV", extensions: ["csv"] }], "text/csv");
  if (path) notify(`Template saved: ${shortPath(path)}`);
}

async function pickCsv(): Promise<{ name: string; path: string | null; rows: string[][] } | null> {
  const f = await openFile([{ name: "CSV or text", extensions: ["csv", "tsv", "txt"] }], false);
  if (!f?.text) return null;
  return { name: f.name, path: f.path, rows: parseDelimited(f.text) };
}

async function fileModified(path: string): Promise<number | null> {
  return (await invoke<number | null>("file_modified", { path })) ?? null;
}

/** Create a table (and its graph) from a filled-in template, linked to the file so later edits flow in. */
export async function newTableFromFile(kind: TableKind) {
  const f = await pickCsv();
  if (!f) return;
  try {
    const content = parseTableCsv(f.rows, kind);
    const t = newTable(kind, { name: f.name.replace(/\.[^.]+$/, ""), rows: Math.max(1, content.nRows), datasets: content.datasets.length, replicates: content.replicates, entryMode: content.entryMode });
    applyTableContent(t, content);
    if (f.path && isTauri()) t.link = { path: f.path, modified: (await fileModified(f.path)) ?? Date.now() };
    addTable(t, true);
    st().setDialog(null);
    notify((t.link ? `Linked to ${shortPath(f.path!)}: the table updates whenever you save the file` : `Imported ${f.name}`) + ignoredNote(content));
  } catch (e) {
    notify(`Couldn't read ${f.name}: ${(e as Error).message}`);
  }
}

/**
 * Put a file's content into a table inside an apply(), keeping graphs, brackets and analyses pointed
 * at the same data sets (matched by title) and grouped-table rows (matched by row title).
 */
export function applyFileContent(d: Project, tableId: string, content: TableContent) {
  const t = d.tables.find((x) => x.id === tableId)!;
  const oldCount = t.datasets.length;
  // analyses that used every data set keep using every data set, including new ones
  const usedAll = d.analyses.filter((a) => a.tableId === tableId && a.options.datasets && new Set(a.options.datasets).size >= oldCount).map((a) => a.id);
  // excluded cells (inside applyTableContentMaps) and brackets follow the same data-set and row maps
  const maps = applyTableContentMaps(t, content);
  remapTableReferences(d, tableId, { ds: (i) => maps.ds[i] ?? null, row: maps.row });
  for (const a of d.analyses) if (usedAll.includes(a.id)) a.options.datasets = t.datasets.map((_, i) => i);
}

/** "3 cells had text…" note for values that could not be read as numbers. */
function ignoredNote(c: TableContent) {
  if (!c.ignored.count) return "";
  return ` · ${c.ignored.count} cell${c.ignored.count === 1 ? "" : "s"} with text instead of a number ${c.ignored.count === 1 ? "was" : "were"} left blank, e.g. ${c.ignored.example}`;
}

/** Link an existing table to a CSV file (its data is replaced by the file's). */
export async function linkTableToFile(tableId: string) {
  const t0 = findTable(st().project, tableId);
  if (!t0) return;
  if (!isTauri()) return notify("Linking files needs the Finch app (not the browser preview).");
  const f = await pickCsv();
  if (!f?.path) return;
  try {
    const content = parseTableCsv(f.rows, t0.kind);
    const modified = (await fileModified(f.path)) ?? Date.now();
    st().apply((d) => {
      applyFileContent(d, tableId, content);
      d.tables.find((x) => x.id === tableId)!.link = { path: f.path!, modified };
    });
    notify(`Linked to ${shortPath(f.path)}: the table updates whenever you save the file${ignoredNote(content)}`);
  } catch (e) {
    notify(`Couldn't link ${f.name}: ${(e as Error).message}`);
  }
}

export function unlinkTable(tableId: string) {
  st().apply((d) => {
    const t = d.tables.find((x) => x.id === tableId);
    if (t) delete t.link;
  });
  notify("Unlinked: the data now lives only in this project and can be edited here.");
}

/**
 * Change a table's link state without making it an edit: no undo step, no unsaved-changes mark
 * (a missing file or an unreadable save is a fact about the disk, not something the user did).
 */
function patchLinkQuietly(tableId: string, patch: Partial<NonNullable<DataTable["link"]>>) {
  const p = st().project;
  const t = p.tables.find((x) => x.id === tableId);
  if (!t?.link) return;
  const link = { ...t.link, ...patch };
  if (!patch.missing) delete link.missing;
  const next = { ...p, tables: p.tables.map((x) => (x.id === tableId ? { ...x, link } : x)) };
  // not an edit: if the project matched the saved file, it still does
  useStore.setState({ project: next, savedProject: st().savedProject === p ? next : st().savedProject });
}

const seenKey = (tableId: string, path: string) => `${tableId}|${path}`;

/** Reload one linked table from its file now. */
export async function reloadLinkedTable(tableId: string, quiet = false) {
  const t = findTable(st().project, tableId);
  if (!t?.link) return;
  const { path } = t.link;
  const modified = await fileModified(path);
  if (modified == null) {
    if (!t.link.missing) patchLinkQuietly(tableId, { missing: true });
    if (!quiet) notify(`Can't find ${shortPath(path)}. Was it moved or renamed?`);
    return;
  }
  linkSeen.set(seenKey(tableId, path), modified);
  try {
    const content = parseTableCsv(parseDelimited(await readTextFromPath(path)), t.kind);
    st().apply((d) => {
      if (!d.tables.some((x) => x.id === tableId)) return;
      applyFileContent(d, tableId, content);
      d.tables.find((x) => x.id === tableId)!.link = { path, modified };
    }, `link-${tableId}-${modified}`);
    notify(`Updated “${t.name}” from ${path.split("/").pop()}${ignoredNote(content)}`);
  } catch (e) {
    patchLinkQuietly(tableId, { missing: false });
    notify(`Couldn't update “${t.name}” from ${path.split("/").pop()}: ${(e as Error).message}`);
  }
}

const pendingLink = new Map<string, number>();
/**
 * Check every linked file; reload tables whose file changed (once its timestamp has settled, so half-written
 * saves are skipped). "Changed" means changed since Finch last looked at it, not since the time stored in
 * the project: undoing a reload brings the old time back, and that must not reload the file again.
 */
export async function pollLinkedTables() {
  if (!isTauri()) return;
  for (const t of st().project.tables) {
    if (!t.link) continue;
    const key = seenKey(t.id, t.link.path);
    const m = await fileModified(t.link.path);
    if (m == null) {
      if (!t.link.missing) await reloadLinkedTable(t.id, true);
      continue;
    }
    const seen = linkSeen.get(key) ?? t.link.modified;
    if (m === seen) {
      pendingLink.delete(t.id);
      if (t.link.missing) patchLinkQuietly(t.id, { missing: false }); // back where it was, unchanged
      continue;
    }
    if (pendingLink.get(t.id) === m) {
      pendingLink.delete(t.id);
      await reloadLinkedTable(t.id, true);
    } else pendingLink.set(t.id, m);
  }
}
