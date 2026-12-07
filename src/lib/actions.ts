import React from "react";
import { useStore, findTable, findGraph, findLayout } from "../store/project";
import type { AnalysisSpec, DataTable, EntryMode, GraphKind, Project, TableKind } from "../types";
import { allowedGraphKinds, defaultFormat, kindAxisTitles, newGraph, newInfo, newLayout, newTable } from "./factory";
import { uid } from "./ids";
import { getSettings, setSettings } from "./settings";
import { applyTableContent, parseTableCsv, shortPath, tableCsvRows, templateFileName, templateRows, type TableContent } from "./templates";
import { remapFormulaKeys, rewriteFormulaRefs } from "./formulas";
import * as S from "../stats";
import { openFile, parseDelimited, parseProject, pickDirectory, readTextFromPath, rowsToCsv, rowsToXlsx, saveFile, serializeProject, writeTextToPath, writeToPath, xlsxToRows } from "./io";
import { analysisInfo, bracketLabel, runAnalysis } from "./analyses";
import { elementToSvgString, exportElement, renderForExport, svgToPngBytes, type ExportFormat } from "./export";
import { GraphView } from "../graph/GraphView";
import { LayoutPage } from "../components/LayoutPage";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { deleteSheet } from "../store/project";
import type { Selection } from "../types";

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

export async function newProject() {
  st().setDialog({ kind: "welcome" });
}

/** Replace the open project. Resolves false if the user chose to keep the current one. */
export async function loadProject(p: Project, path: string | null = null): Promise<boolean> {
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

function addRecent(path: string | null) {
  if (!path || !path.includes("/")) return;
  const list = [path, ...recentProjects().filter((p) => p !== path)].slice(0, 12);
  localStorage.setItem(RECENT_KEY, JSON.stringify(list));
}

export function clearRecent() {
  localStorage.removeItem(RECENT_KEY);
}

export async function openProject() {
  const f = await openFile([{ name: "Finch project", extensions: ["finch", "kestrel", "statplot", "json"] }], false);
  if (!f?.text) return;
  try {
    if (!(await loadProject(parseProject(f.text), f.path))) return;
    addRecent(f.path);
    notify(`Opened ${f.name}`);
  } catch (e) {
    notify(`Could not open: ${(e as Error).message}`);
  }
}

export async function openRecent(path: string) {
  try {
    if (isTauri() && !(await invoke<boolean>("file_exists", { path }))) {
      localStorage.setItem(RECENT_KEY, JSON.stringify(recentProjects().filter((p) => p !== path)));
      return notify(`File not found: ${path}`);
    }
    const text = await readTextFromPath(path);
    if (!(await loadProject(parseProject(text), path))) return;
    addRecent(path);
    notify(`Opened ${path.split("/").pop()}`);
  } catch (e) {
    notify(`Could not open: ${(e as Error).message}`);
  }
}

/** Save the project. Resolves true if it was written, false if cancelled or failed. */
export async function saveProject(saveAs = false): Promise<boolean> {
  const { project, filePath } = st();
  const text = serializeProject(project);
  try {
    if (filePath && !saveAs && isTauri()) {
      await writeTextToPath(filePath, text);
      st().markSaved(filePath);
      notify("Project saved");
      return true;
    }
    const path = await saveFile(text, `${project.name || "Untitled"}.finch`, [{ name: "Finch project", extensions: ["finch"] }, { name: "JSON", extensions: ["json"] }], "application/json");
    if (path) {
      st().markSaved(path);
      addRecent(path);
      notify("Project saved");
      return true;
    }
    return false;
  } catch (e) {
    notify(`Save failed: ${(e as Error).message}`);
    return false;
  }
}

/**
 * Ask whether to save unsaved work. Resolves true when it is OK to continue
 * (saved, or the user chose not to save) and false when the user cancelled.
 */
export async function promptSaveChanges(action = "closing"): Promise<boolean> {
  const { dirty, project } = st();
  const empty = !project.tables.length && !project.graphs.length && !project.infos.length && !project.layouts.length && !project.analyses.length;
  if (!dirty || empty) return true;
  const msg = `Do you want to save the changes you made to “${project.name || "Untitled"}” before ${action}?\n\nYour changes will be lost if you don’t save them.`;
  if (isTauri()) {
    const { message } = await import("@tauri-apps/plugin-dialog");
    const r = await message(msg, { title: "Finch", kind: "warning", buttons: { yes: "Save", no: "Don’t Save", cancel: "Cancel" } });
    if (r === "Save" || r === "Yes") return saveProject();
    if (r === "Don’t Save" || r === "No") return true;
    return false;
  }
  return window.confirm(msg.replace("\n\n", " ") + "\n\nPress OK to discard them.");
}

/** Quit the app after handling unsaved changes. */
export async function requestQuit() {
  if (!(await promptSaveChanges("quitting"))) return;
  (await import("./autosave")).clearRecovery();
  if (isTauri()) await invoke("quit_app");
}

export async function closeProject() {
  if (!(await promptSaveChanges("closing"))) return;
  st().load(emptyProjectForClose());
  st().setDialog({ kind: "welcome" });
}

function emptyProjectForClose(): Project {
  return { version: 1, name: "Untitled", tables: [], infos: [newInfo()], analyses: [], graphs: [], layouts: [] };
}

/** Export every graph in the project into a folder. */
export async function exportAllGraphs(format: ExportFormat) {
  const p = st().project;
  if (!p.graphs.length) return notify("This project has no graphs.");
  const dir = await pickDirectory(`Choose a folder for ${p.graphs.length} ${format.toUpperCase()} files`);
  if (!dir) {
    if (!isTauri()) notify("Export All is available in the desktop app.");
    return;
  }
  let n = 0;
  const used = new Set<string>();
  for (const g of p.graphs) {
    const t = findTable(p, g.tableId);
    if (!t) continue;
    let base = g.name.replace(/[^\w\- ]+/g, "_").trim() || "graph";
    while (used.has(base)) base += "_";
    used.add(base);
    const data = await renderForExport(React.createElement(GraphView, { graph: g, table: t, results: resultsForTable(p, t.id) }), format);
    await writeToPath(`${dir}/${base}.${format}`, data);
    n++;
  }
  notify(`Exported ${n} graph${n === 1 ? "" : "s"} to ${dir}`);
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
    const graphs = p.graphs.filter((g) => g.tableId === t.id).map((g) => ({ ...structuredClone(g), id: uid("gr"), tableId: nt.id, name: copyName(g.name) }));
    const analyses = p.analyses.filter((a) => a.tableId === t.id).map((a) => ({ ...structuredClone(a), id: uid("an"), tableId: nt.id, name: copyName(a.name) }));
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

export async function deleteCurrentSheet() {
  const sel = st().selection;
  if (!sel) return;
  if (!(await confirmAsk("Delete the selected sheet? (You can undo this with ⌘Z.)"))) return;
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
    const rows = isExcel ? xlsxToRows(f.bytes) : parseDelimited(new TextDecoder().decode(f.bytes));
    if (!rows.length) throw new Error("The file contains no data.");
    st().setDialog({ kind: "import", rows, fileName: f.name.replace(/\.[^.]+$/, "") });
  } catch (e) {
    notify(`Import failed: ${(e as Error).message}`);
  }
}

export async function exportTable(t: DataTable, format: "csv" | "xlsx") {
  const rows = tableCsvRows(t);
  if (format === "csv") await saveFile(rowsToCsv(rows), `${t.name}.csv`, [{ name: "CSV", extensions: ["csv"] }], "text/csv");
  else await saveFile(rowsToXlsx(rows, t.name), `${t.name}.xlsx`, [{ name: "Excel workbook", extensions: ["xlsx"] }]);
}

export function resultsForTable(p: Project, tableId: string) {
  const t = findTable(p, tableId);
  return p.analyses.filter((a) => a.tableId === tableId).map((a) => runAnalysis(a, t));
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
      const l = findLayout(p, selection.id)!;
      const path = await exportElement(React.createElement(LayoutPage, { layout: l, project: p, standalone: true }), l.name, format);
      if (path) notify(`Exported ${format.toUpperCase()}: ${path}`);
      return;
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
  { id: "axisStyle", label: "Axis appearance", hint: "Thickness, color, ticks, number format, grid lines", def: true },
  { id: "frame", label: "Frame and background", hint: "Frame style, axis offset, background colors", def: true },
  { id: "legend", label: "Legend", hint: "Show / position / frame of the legend", def: true },
  { id: "data", label: "Data appearance and colors", hint: "Palette, per-data-set colors and symbols, error bars, points, bar fill and width", def: false },
  { id: "brackets", label: "P-value bracket style", hint: "Line and label style of significance brackets", def: false },
  { id: "yRange", label: "Y-axis range and ticks", hint: "Scale (linear/log), min, max, tick interval", def: false },
  { id: "xRange", label: "X-axis range and ticks", hint: "Only meaningful between XY graphs", def: false },
  { id: "axisTitles", label: "Axis title text", hint: "Copies the words of the axis titles", def: false },
  { id: "type", label: "Graph type", hint: "Make every graph the same kind (where the data allow it)", def: false },
];

const AXIS_FONT_KEYS = ["titleFontSize", "titleBold", "titleItalic", "titleColor", "labelFontSize", "labelBold", "labelColor"] as const;
const AXIS_RANGE_KEYS = ["scale", "auto", "min", "max", "major", "minorCount"] as const;
const AXIS_STYLE_KEYS = ["show", "thickness", "color", "tickDir", "tickLength", "minorTickLength", "labelAngle", "grid", "gridColor", "gridWidth", "gridDash", "minorGrid", "numberFormat", "decimals", "thousands", "prefix", "suffix", "showLabels"] as const;

/** Copy chosen formatting from one graph to others. */
export function makeUniform(sourceId: string, targetIds: string[], parts: UniformPart[]) {
  const src = findGraph(st().project, sourceId);
  if (!src) return;
  const has = (p: UniformPart) => parts.includes(p);
  const clone = <T,>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
  const pick = <O extends object, K extends keyof O>(to: O, from: O, keys: readonly K[]) => keys.forEach((k) => (to[k] = clone(from[k])));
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
      if (has("size")) pick(f, sf, ["width", "height"]);
      if (has("text")) {
        pick(f, sf, ["fontFamily", "fontSize", "titleFontSize", "titleBold", "titleColor", "legendFontSize"]);
        pick(f.xAxis, sf.xAxis, AXIS_FONT_KEYS);
        pick(f.yAxis, sf.yAxis, AXIS_FONT_KEYS);
      }
      if (has("axisTitles")) {
        f.xAxis.title = sf.xAxis.title;
        f.yAxis.title = sf.yAxis.title;
      }
      if (has("yRange")) pick(f.yAxis, sf.yAxis, AXIS_RANGE_KEYS);
      if (has("xRange")) pick(f.xAxis, sf.xAxis, AXIS_RANGE_KEYS);
      if (has("axisStyle")) {
        f.axisThickness = sf.axisThickness;
        pick(f.xAxis, sf.xAxis, AXIS_STYLE_KEYS);
        pick(f.yAxis, sf.yAxis, AXIS_STYLE_KEYS);
      }
      if (has("frame")) pick(f, sf, ["frame", "axisOffset", "xAxisAt", "plotBackground", "pageBackground"]);
      if (has("legend")) pick(f, sf, ["showLegend", "legendPosition", "legendFrame", "legendDx", "legendDy"]);
      if (has("data")) {
        pick(f, sf, ["palette", "errorBar", "showPoints", "pointSize", "pointLayout", "barFill", "barWidth", "boxWhiskers", "centerLine", "connectLine"]);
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
      if (has("brackets")) {
        f.bracketStyle = clone(sf.bracketStyle);
        f.pLabelStyle = sf.pLabelStyle;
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
    oneway: "1way ANOVA",
    rmanova: "RM 1way ANOVA",
    kruskal: "Kruskal-Wallis",
    friedman: "Friedman",
    twoway: "2way ANOVA",
    nonlin: "Nonlin fit",
    linreg: "Simple linear regression",
    correlation: "Correlation",
    contingency: "Contingency",
    survival: "Survival",
  };
  return `${short[type] ?? analysisInfo(type).label} of ${t.name}`;
}

/** Pull adjusted P values from the linked results and draw brackets. */
export function addPValueBrackets(graphId: string, onlySignificant = false) {
  const p = st().project;
  const g = findGraph(p, graphId);
  if (!g) return notify("Select a graph first.");
  const results = resultsForTable(p, g.tableId);
  const sources = results.flatMap((r) => r.brackets);
  if (!sources.length) return notify("No comparisons found. Run a t test or ANOVA on this data table first (Analyze).");
  const picked = onlySignificant ? sources.filter((s) => s.p < 0.05) : sources;
  if (!picked.length) return notify("No significant comparisons to label.");
  st().apply((d) => {
    const gg = d.graphs.find((x) => x.id === graphId)!;
    gg.brackets = picked.map((s) => ({ id: uid("br"), keyA: s.keyA, keyB: s.keyB, label: bracketLabel(s.p, gg.format.pLabelStyle), dy: 0 }));
  });
  notify(`Added ${picked.length} significance bracket${picked.length === 1 ? "" : "s"}`);
}

/** The P value behind a bracket, from the linked results (undefined for hand-made brackets). */
export function bracketP(graphId: string, keyA: string, keyB: string): number | undefined {
  const p = st().project;
  const g = findGraph(p, graphId);
  if (!g) return undefined;
  return resultsForTable(p, g.tableId)
    .flatMap((r) => r.brackets)
    .find((x) => (x.keyA === keyA && x.keyB === keyB) || (x.keyA === keyB && x.keyB === keyA))?.p;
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
  const sources = resultsForTable(p, gg.tableId).flatMap((r) => r.brackets);
  gg.brackets.forEach((b) => {
    const s = sources.find((x) => (x.keyA === b.keyA && x.keyB === b.keyB) || (x.keyA === b.keyB && x.keyB === b.keyA));
    if (s) b.label = bracketLabel(s.p, gg.format.pLabelStyle);
  });
}

/** Show survival as percent (0–100) or fraction (0–1); a manual Y range and the default title follow. */
export function setKmPercent(graphId: string, percent: boolean) {
  st().apply((d) => {
    const g = d.graphs.find((x) => x.id === graphId);
    if (!g || g.format.kmPercent === percent) return;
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
  });
}

/** The graph that style controls should act on, given the current selection. */
export function activeGraphId(): string | undefined {
  const { project: p, selection } = st();
  if (selection?.type === "graph") return selection.id;
  if (selection?.type === "table") return p.graphs.find((g) => g.tableId === selection.id)?.id;
  return undefined;
}

/** Arrange all panels of a layout in a tidy grid. */
export function autoArrangeLayout(layoutId: string) {
  st().apply((d) => {
    const l = d.layouts.find((x) => x.id === layoutId);
    if (!l) return;
    const pageW = l.orientation === "portrait" ? (l.page === "a4" ? 595 : 612) : l.page === "a4" ? 842 : 792;
    const cols = l.panels.length > 4 ? 3 : 2;
    const margin = 48;
    const gap = 18;
    const w = (pageW - 2 * margin - gap * (cols - 1)) / cols;
    const h = w * 0.82;
    l.panels.forEach((p, i) => Object.assign(p, { x: margin + (i % cols) * (w + gap), y: margin + Math.floor(i / cols) * (h + gap + 6), w, h }));
  });
}

/** The selected graph or layout as a React element (for export / copy). */
function currentElement(): React.ReactElement | null {
  const { project: p, selection } = st();
  if (selection?.type === "layout") {
    const l = findLayout(p, selection.id);
    return l ? React.createElement(LayoutPage, { layout: l, project: p, standalone: true }) : null;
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
    notify("Graph copied — paste into PowerPoint, Affinity, Keynote or Illustrator (vector PDF)");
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
      if (n == null) delete o[k];
      else o[k] = n;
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
export function applyGraphPrefsToProject() {
  const s = getSettings();
  const gp = s.graph;
  const n = st().project.graphs.length;
  if (!n) return notify("This project has no graphs yet.");
  const before = st().project;
  st().apply((d) => {
    for (const g of d.graphs) {
      const f = g.format;
      Object.assign(f, gp.format, { fontFamily: s.graphFont, fontSize: s.graphFontSize, palette: s.palette, pLabelStyle: s.pLabelStyle });
      if (s.errorBar !== "auto") f.errorBar = s.errorBar;
      f.bracketStyle = { ...f.bracketStyle, ...gp.bracket };
      Object.assign(f.xAxis, gp.axis);
      Object.assign(f.yAxis, gp.axis);
      f.datasetDefaults = Object.keys(gp.dataset).length ? { ...gp.dataset } : undefined;
      relabelInDraft(before, g); // one undo step for the whole change
    }
  });
  notify(`Applied graph preferences to ${n} graph${n === 1 ? "" : "s"}`);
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
function applyFileContent(d: Project, tableId: string, content: TableContent) {
  const t = d.tables.find((x) => x.id === tableId)!;
  const oldCount = t.datasets.length;
  const oldRows = t.rowTitles.slice(0, t.nRows);
  // analyses that used every data set keep using every data set, including new ones
  const usedAll = d.analyses.filter((a) => a.tableId === tableId && a.options.datasets && new Set(a.options.datasets).size >= oldCount).map((a) => a.id);
  const dsMap = applyTableContent(t, content);
  const byTitle = t.kind === "grouped" || t.kind === "contingency";
  const rowMap = (r: number): number | null => {
    if (!byTitle || !oldRows[r]) return r < t.nRows ? r : null;
    const j = t.rowTitles.indexOf(oldRows[r]);
    return j >= 0 ? j : null;
  };
  remapTableReferences(d, tableId, { ds: (i) => dsMap[i] ?? null, row: rowMap });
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

/** Reload one linked table from its file now. */
export async function reloadLinkedTable(tableId: string, quiet = false) {
  const t = findTable(st().project, tableId);
  if (!t?.link) return;
  const { path } = t.link;
  const modified = await fileModified(path);
  if (modified == null) {
    if (!t.link.missing) st().apply((d) => void (d.tables.find((x) => x.id === tableId)!.link!.missing = true), `link-${tableId}`);
    if (!quiet) notify(`Can't find ${shortPath(path)}. Was it moved or renamed?`);
    return;
  }
  try {
    const content = parseTableCsv(parseDelimited(await readTextFromPath(path)), t.kind);
    st().apply((d) => {
      if (!d.tables.some((x) => x.id === tableId)) return;
      applyFileContent(d, tableId, content);
      d.tables.find((x) => x.id === tableId)!.link = { path, modified };
    }, `link-${tableId}-${modified}`);
    notify(`Updated “${t.name}” from ${path.split("/").pop()}${ignoredNote(content)}`);
  } catch (e) {
    st().apply((d) => void Object.assign(d.tables.find((x) => x.id === tableId)!.link!, { modified }), `link-${tableId}`);
    notify(`Couldn't update “${t.name}” from ${path.split("/").pop()}: ${(e as Error).message}`);
  }
}

const pendingLink = new Map<string, number>();
/** Check every linked file; reload tables whose file changed (once its timestamp has settled, so half-written saves are skipped). */
export async function pollLinkedTables() {
  if (!isTauri()) return;
  for (const t of st().project.tables) {
    if (!t.link) continue;
    const m = await fileModified(t.link.path);
    if (m == null) {
      if (!t.link.missing) await reloadLinkedTable(t.id, true);
      continue;
    }
    if (m === t.link.modified && !t.link.missing) {
      pendingLink.delete(t.id);
      continue;
    }
    if (pendingLink.get(t.id) === m) {
      pendingLink.delete(t.id);
      await reloadLinkedTable(t.id, true);
    } else pendingLink.set(t.id, m);
  }
}
