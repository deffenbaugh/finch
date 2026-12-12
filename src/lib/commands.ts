/**
 * Menu-bar commands. The native macOS menu (Rust) emits a "menu" event with the
 * item id; everything is routed through runCommand(). Commands that act on a
 * specific view (data grid, graph editor, layout) are re-broadcast as an
 * "sp-command" DOM event that the visible view listens for.
 */
import { useStore, findGraph } from "../store/project";
import type { AnalysisType, GraphFormat } from "../types";
import {
  newGraphAsk,
  addInfo,
  addLayout,
  addPValueBrackets,
  closeProject,
  currentTableId,
  deleteCurrentSheet,
  duplicateSheet,
  exportAllGraphs,
  exportCurrent,
  exportTable,
  excludeOutliers,
  importData,
  newProject,
  notify,
  openProject,
  requestQuit,
  saveProject,
  stepSheet,
} from "./actions";
import { findTable } from "../store/project";

const st = () => useStore.getState();

export function broadcast(cmd: string) {
  window.dispatchEvent(new CustomEvent("sp-command", { detail: cmd }));
}

function inTextField(): boolean {
  const el = document.activeElement as HTMLElement | null;
  return !!el && !el.dataset.gridClipboard && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
}

/** Graph that graph commands act on (selected graph, or the graph of the selected table/results). */
function targetGraphId(): string | undefined {
  const { project: p, selection: s } = st();
  if (s?.type === "graph") return s.id;
  const tid = currentTableId();
  return tid ? p.graphs.find((g) => g.tableId === tid)?.id : undefined;
}

/** Make sure the graph editor is visible, then broadcast a graph command. */
function onGraph(cmd: string) {
  const id = targetGraphId();
  if (!id) return notify("Select a graph first.");
  if (st().selection?.type !== "graph" || st().selection?.id !== id) {
    st().select({ type: "graph", id });
    setTimeout(() => broadcast(cmd), 60);
  } else broadcast(cmd);
}

/** Make sure the data table is visible, then broadcast a grid command. */
function onTable(cmd: string) {
  const id = currentTableId();
  if (!id) return notify("Select a data table first.");
  if (st().selection?.type !== "table" || st().selection?.id !== id) {
    st().select({ type: "table", id });
    setTimeout(() => broadcast(cmd), 60);
  } else broadcast(cmd);
}

function onLayout(cmd: string) {
  if (st().selection?.type !== "layout") return notify("Select a layout first.");
  broadcast(cmd);
}

function editGraphFormat(fn: (f: GraphFormat) => void, key: string) {
  const id = targetGraphId();
  if (!id) return notify("Select a graph first.");
  st().apply((d) => fn(d.graphs.find((g) => g.id === id)!.format), `${key}-${id}`);
}

function analyze(preset?: AnalysisType) {
  const tableId = currentTableId() ?? st().project.tables[0]?.id;
  if (!tableId) return notify("Create or select a data table first.");
  st().setDialog({ kind: "analyze", tableId, preset });
}

function renameProject() {
  st().setDialog({
    kind: "prompt",
    title: "Rename Project",
    label: "Project name",
    value: st().project.name,
    onOk: (v) => st().apply((d) => void (d.name = v.trim() || "Untitled")),
  });
}

const ANALYSIS_PRESETS: Record<string, AnalysisType> = {
  an_descriptive: "descriptive",
  an_ttest: "ttest",
  an_oneway: "oneway",
  an_twoway: "twoway",
  an_correlation: "correlation",
  an_linreg: "linreg",
  an_nonlin: "nonlin",
  an_contingency: "contingency",
  an_survival: "survival",
  an_normality: "normality",
  an_onesample: "onesample",
  an_outliers: "outliers",
  an_freqdist: "freqdist",
  an_multiplet: "multiplet",
  an_auc: "auc",
  an_nested: "nested",
  an_cox: "cox",
  an_roc: "roc",
  an_multreg: "multreg",
  an_logistic: "logistic",
  an_corrmatrix: "corrmatrix",
};

const GRAPH_CMDS: Record<string, string> = {
  insert_text: "insertText",
  format_graph: "formatGraph",
  format_axes: "formatAxes",
  format_xaxis: "formatXAxis",
  format_data: "formatData",
  format_legend: "formatLegend",
};

const GRID_CMDS: Record<string, string> = {
  clear: "clear",
  exclude: "exclude",
  sort_x: "sortX",
  sort_title: "sortTitle",
  reverse_rows: "reverseRows",
  insert_row: "insertRow",
  delete_rows: "deleteRows",
  add_dataset: "addDataset",
};

export function runCommand(id: string) {
  // File ▸ Open Recent ▸ <file> (the item id carries the path)
  if (id.startsWith("recent::")) return import("./actions").then((m) => m.openRecent(id.slice("recent::".length)));
  if (ANALYSIS_PRESETS[id]) return analyze(ANALYSIS_PRESETS[id]);
  if (GRAPH_CMDS[id]) return onGraph(GRAPH_CMDS[id]);
  if (GRID_CMDS[id]) return onTable(GRID_CMDS[id]);
  if (/^(align_|distribute_)|^(same_size|center_page|bring_front|send_back|auto_arrange|select_all_panels)$/.test(id)) return onLayout(id);

  switch (id) {
    case "settings":
      return st().setDialog({ kind: "settings" });
    // ---- app / file
    case "quit":
      return requestQuit();
    case "new":
      return newProject();
    case "open":
      return openProject();
    case "open_recent":
      return st().setDialog({ kind: "recent" });
    case "close_project":
      return closeProject();
    case "save":
      return saveProject();
    case "save_as":
      return saveProject(true);
    case "revert":
      return import("./actions").then((m) => m.revertToSaved());
    case "recent_clear":
      return import("./actions").then((m) => m.clearRecent());
    case "rename_project":
      return renameProject();
    case "import":
      return import("./dataActions").then((m) => m.importWithPreview());
    case "import_quick":
      return importData();
    case "export_options": {
      const m = import("./dataActions");
      return m.then(async (d) => {
        const target = d.currentExportTarget();
        if (!target) return notify("Select a graph or layout to export.");
        (await import("../components/DataIoHost")).openExportDialog(target);
      });
    }
    case "export_workbook":
      return import("./dataActions").then((m) => m.exportProjectWorkbook());
    case "find_replace":
      return onTable("findReplace");
    case "fill_down":
      return onTable("fillDown");
    case "fill_right":
      return onTable("fillRight");
    case "copy_with_titles":
      return onTable("copyWithTitles");
    case "export_png":
      return exportCurrent("png");
    case "export_pdf":
      return exportCurrent("pdf");
    case "export_svg":
      return exportCurrent("svg");
    case "export_csv":
    case "export_xlsx": {
      const t = findTable(st().project, currentTableId());
      if (!t) return notify("Select a data table first.");
      return exportTable(t, id === "export_csv" ? "csv" : "xlsx");
    }
    case "export_all_png":
      return exportAllGraphs("png");
    case "export_all_pdf":
      return exportAllGraphs("pdf");
    case "export_all_svg":
      return exportAllGraphs("svg");

    // ---- edit
    case "undo":
      if (inTextField()) return void document.execCommand("undo");
      return st().undo();
    case "redo":
      if (inTextField()) return void document.execCommand("redo");
      return st().redo();
    case "paste_transpose":
      return onTable("pasteTranspose");
    case "paste_plain":
      return onTable("pasteText");
    case "duplicate_sheet": {
      // ⌘D in a data grid with several rows selected fills down (spreadsheet habit); otherwise duplicates the sheet
      const el = document.activeElement as HTMLElement | null;
      if (el?.dataset.gridClipboard && Number(el.dataset.gridRows) > 1) return broadcast("fillDown");
      return duplicateSheet();
    }
    case "rename_sheet":
      return broadcast("renameSheet");
    case "delete_sheet":
      return deleteCurrentSheet();

    // ---- view
    case "zoom_in":
      return broadcast("zoomIn");
    case "zoom_out":
      return broadcast("zoomOut");
    case "zoom_actual":
      return broadcast("zoomActual");
    case "toggle_navigator":
      return st().setView({ navigatorOpen: !st().navigatorOpen });
    case "toggle_toolbar":
      return st().setView({ toolbarOpen: !st().toolbarOpen });
    case "toggle_inspector":
      return st().setView({ inspectorOpen: !st().inspectorOpen });
    case "prev_sheet":
      return stepSheet(-1);
    case "next_sheet":
      return stepSheet(1);
    case "go_table": {
      const t = currentTableId();
      return t ? st().select({ type: "table", id: t }) : notify("No linked data table.");
    }
    case "go_graph": {
      const g = targetGraphId();
      return g ? st().select({ type: "graph", id: g }) : notify("No linked graph.");
    }

    // ---- insert
    case "new_table":
      return st().setDialog({ kind: "welcome" });
    case "new_info":
      return addInfo();
    case "new_analysis":
    case "analyze":
      return analyze();
    case "new_graph":
      return newGraphAsk();
    case "new_layout":
      return addLayout();
    case "create_series": {
      const t = currentTableId();
      return t ? st().setDialog({ kind: "series", tableId: t }) : notify("Select a data table first.");
    }
    case "insert_pvalues": {
      const g = targetGraphId();
      return g ? addPValueBrackets(g) : notify("Select a graph first.");
    }
    case "insert_at_risk": {
      const g = findGraph(st().project, targetGraphId());
      if (!g || g.kind !== "km") return notify("Select a survival graph first.");
      return editGraphFormat((f) => void (f.kmAtRisk = !f.kmAtRisk), "atrisk");
    }
    case "exclude_outliers": {
      const t = currentTableId();
      return t ? excludeOutliers(t, "rout", 1) : notify("Select a data table first.");
    }
    case "transform": {
      const t = currentTableId();
      return t ? st().setDialog({ kind: "transform", tableId: t }) : notify("Select a data table first.");
    }

    // ---- change
    case "font_larger":
    case "font_smaller": {
      const d = id === "font_larger" ? 1 : -1;
      const bump = (v: number | null) => (v == null ? null : Math.max(4, v + d));
      return editGraphFormat((f) => {
        f.fontSize = Math.max(4, Math.min(48, f.fontSize + d));
        f.titleFontSize = bump(f.titleFontSize);
        f.legendFontSize = bump(f.legendFontSize);
        for (const a of [f.xAxis, f.yAxis]) {
          a.titleFontSize = bump(a.titleFontSize);
          a.labelFontSize = bump(a.labelFontSize);
        }
      }, "font");
    }
    case "thicker_axes":
    case "thinner_axes": {
      const d = id === "thicker_axes" ? 0.25 : -0.25;
      return editGraphFormat((f) => {
        f.axisThickness = Math.max(0.25, Math.min(8, f.axisThickness + d));
        for (const a of [f.xAxis, f.yAxis]) if (a.thickness != null) a.thickness = Math.max(0.25, a.thickness + d);
      }, "axisw");
    }
    case "swap_errors": {
      const order: GraphFormat["errorBar"][] = ["sd", "sem", "ci"];
      return editGraphFormat((f) => void (f.errorBar = order[(order.indexOf(f.errorBar) + 1) % order.length]), "err");
    }
    case "reset_styles": {
      const gid = targetGraphId();
      if (!gid) return notify("Select a graph first.");
      return st().apply((d) => void (d.graphs.find((g) => g.id === gid)!.datasetStyles = {}));
    }

    // ---- tools (no data table needed)
    case "tool_power":
      return import("../components/ToolsHost").then((m) => m.openTool("power"));
    case "tool_pvalues":
      return import("../components/ToolsHost").then((m) => m.openTool("pvalues"));
    case "tool_guide":
      return import("../components/ToolsHost").then((m) => m.openTool("guide"));
    case "tool_methods":
      return import("../components/ToolsHost").then((m) => m.openTool("methods"));
    case "reuse_project":
      return import("../components/ToolsHost").then((m) => m.openTool("reuse"));
    case "tool_history":
      return import("../components/ToolsHost").then((m) => m.openTool("history"));

    case "check_updates":
      return import("./updates").then((m) => m.checkForUpdates(true));

    // ---- help
    case "help_welcome":
      return st().setDialog({ kind: "welcome" });
    case "help_shortcuts":
      return st().setDialog({ kind: "shortcuts" });
  }
}

/** Hook the native menu and window-close events (desktop app only). */
export async function installNativeHandlers() {
  const { isTauri } = await import("@tauri-apps/api/core");
  const { startupParams } = await import("./windows");
  const start = startupParams(typeof location !== "undefined" ? location.search : "");
  if (!isTauri()) {
    // browser build: offer work kept in localStorage (not for the automated sample links)
    if (typeof location !== "undefined" && !new URLSearchParams(location.search).has("sample")) {
      const { offerRecovery } = await import("./autosave");
      await offerRecovery().catch(() => false);
    }
    return;
  }
  // events are addressed to one window: each window has its own project
  const { getCurrentWebviewWindow } = await import("@tauri-apps/api/webviewWindow");
  const me = getCurrentWebviewWindow();
  const listen = me.listen.bind(me);
  await listen<string>("menu", (e) => runCommand(e.payload));
  const { installWindowHandlers } = await import("./windows");
  await installWindowHandlers({ requestQuit });
  let closing = false;
  await listen("app-close-requested", async () => {
    if (closing) return;
    closing = true;
    try {
      await requestQuit();
    } finally {
      closing = false;
    }
  });
  const { invoke } = await import("@tauri-apps/api/core");
  const { openPaths, openRecent, syncRecentMenu } = await import("./actions");
  await listen<string[]>("open-files", (e) => void openPaths(e.payload));
  await invoke("frontend_ready");
  void syncRecentMenu();
  // one window looks for updates
  if (me.label === "main") (await import("./updates")).scheduleLaunchCheck();
  // a window opened for a particular project (File ▸ New Project / Open with a project already open)
  if (start.open) return void openRecent(start.open);
  if (start.recover) {
    const { restoreRecoveryById } = await import("./autosave");
    await restoreRecoveryById(start.recover).catch(() => false);
    return;
  }
  if (me.label !== "main") return;
  const pending = await invoke<string[]>("take_pending_opens").catch(() => [] as string[]);
  // unsaved work from a crash is offered first, also when Finch was started by opening a file;
  // opening that file afterwards asks whether to save the restored work
  const { offerRecovery } = await import("./autosave");
  await offerRecovery().catch(() => false);
  if (pending.length) void openPaths(pending);
}
