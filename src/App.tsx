import React from "react";
import { useStore, findTable, findGraph, findLayout, findAnalysis, findInfo } from "./store/project";
import { Ribbon } from "./components/Ribbon";
import { Navigator } from "./components/Navigator";
import { DataGrid } from "./components/DataGrid";
import { ResultsView, InfoView } from "./components/ResultsView";
import { GraphEditor } from "./components/GraphEditor";
import { GraphInspector, LayoutInspector } from "./components/FormatInspector";
import { LayoutView } from "./components/LayoutView";
import { WelcomeModal } from "./components/WelcomeModal";
import { AnalyzeDialog } from "./components/AnalyzeDialog";
import { ImportDialog, TransformDialog } from "./components/SmallDialogs";
import { DataIoHost } from "./components/DataIoHost";
import { ToolsHost } from "./components/ToolsHost";
import { newProject, openProject, pollLinkedTables, saveProject } from "./lib/actions";
import { installNativeHandlers, runCommand } from "./lib/commands";
import { installAutosave } from "./lib/autosave";
import { LayoutGraphsDialog, NewGraphDialog, PSourceDialog, UniformDialog } from "./components/GraphDialogs";
import { SettingsDialog } from "./components/SettingsDialog";
import { getSettings, installSettings } from "./lib/settings";
import { PromptDialog, RecentDialog, SeriesDialog, ShortcutsDialog } from "./components/MoreDialogs";
import { isTauri } from "@tauri-apps/api/core";
import { commitPendingEdits } from "./lib/editing";
import { ChecksIndicator } from "./components/ChecksPanel";
import { UpdateNotice } from "./components/UpdateNotice";

/**
 * Catches a crash while drawing part of the window and shows a friendly panel
 * instead of a blank app. The project lives in the store, outside the React
 * tree, so nothing is lost; "Try again" draws the part again.
 */
export class ErrorBoundary extends React.Component<{ children: React.ReactNode; resetKey?: string; compact?: boolean }, { error: Error | null; attempt: number }> {
  state = { error: null as Error | null, attempt: 0 };
  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }
  componentDidCatch(error: unknown, info: React.ErrorInfo) {
    console.error("Finch display error:", error, info.componentStack);
  }
  componentDidUpdate(prev: { resetKey?: string }) {
    // opening another sheet clears an error shown for the previous one
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState((s) => ({ error: null, attempt: s.attempt + 1 }));
  }
  render() {
    const { error, attempt } = this.state;
    if (!error) return <React.Fragment key={attempt}>{this.props.children}</React.Fragment>;
    return (
      <div role="alert" className={`flex h-full w-full flex-col items-center justify-center gap-3 overflow-auto bg-white p-6 text-center text-[#1d3557] ${this.props.compact ? "" : "min-h-screen"}`}>
        <div className="text-[16px] font-semibold">Something went wrong</div>
        <div className="max-w-[560px] text-[12.5px] text-[#4f6479]">
          Finch could not display this part of the window. Your work is kept: the project is still open, and you can save it (⌘S) at any time.
        </div>
        <pre className="max-h-[160px] max-w-[640px] overflow-auto whitespace-pre-wrap rounded border border-sp-border bg-[#f6f8fb] px-3 py-2 text-left text-[11px] text-[#7a2020]">{error.message || String(error)}</pre>
        <button className="btn btn-primary" onClick={() => this.setState((s) => ({ error: null, attempt: s.attempt + 1 }))}>
          Try again
        </button>
      </div>
    );
  }
}

/**
 * Shortcuts that the native menu bar (desktop app) already owns through its
 * accelerators. There the menu runs them, so the page must not act as well.
 */
export function menuOwnsShortcut(key: string, inDesktopApp: boolean): boolean {
  if (!inDesktopApp) return false;
  const k = key.toLowerCase();
  // ⌘S/⇧⌘S, ⌘Z/⇧⌘Z, ⌘O/⇧⌘O, ⌘N and ⌘, all have menu items (src-tauri/src/lib.rs); so has ⌘F (Find and Replace)
  return k === "s" || k === "z" || k === "o" || k === "n" || k === "," || k === "f";
}

function Toasts() {
  const [msgs, setMsgs] = React.useState<Array<{ id: number; text: string }>>([]);
  React.useEffect(() => {
    const h = (e: Event) => {
      const id = Date.now() + Math.random();
      setMsgs((m) => [...m, { id, text: (e as CustomEvent<string>).detail }]);
      setTimeout(() => setMsgs((m) => m.filter((x) => x.id !== id)), 4200);
    };
    window.addEventListener("op-toast", h);
    return () => window.removeEventListener("op-toast", h);
  }, []);
  return (
    <div className="pointer-events-none fixed bottom-8 left-1/2 z-[60] flex -translate-x-1/2 flex-col items-center gap-2">
      {msgs.map((m) => (
        <div key={m.id} className="max-w-[640px] truncate rounded-md bg-[#1d2733]/90 px-4 py-2 text-[12.5px] text-white shadow-lg">
          {m.text}
        </div>
      ))}
    </div>
  );
}

export default function App() {
  const project = useStore((s) => s.project);
  const selection = useStore((s) => s.selection);
  const dialog = useStore((s) => s.dialog);
  const inspectorOpen = useStore((s) => s.inspectorOpen);
  const navigatorOpen = useStore((s) => s.navigatorOpen);
  const toolbarOpen = useStore((s) => s.toolbarOpen);
  const dirty = useStore((s) => s.dirty);
  const filePath = useStore((s) => s.filePath);
  const [panels, setPanels] = React.useState<string[]>([]);

  // Global keyboard shortcuts
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      const el = document.activeElement as HTMLElement | null;
      const inText = !!el && !el.dataset.gridClipboard && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable);
      const k = e.key.toLowerCase();
      // In the desktop app the menu bar's accelerators run these (once); acting here too would run them twice.
      if (menuOwnsShortcut(k, isTauri())) {
        // the data grid also answers ⌘F: keep the key from it so Find and Replace opens once (from the menu)
        if (k === "f" && !e.shiftKey && !e.altKey) e.stopPropagation();
        return;
      }
      if (k === "z" && !inText) {
        e.preventDefault();
        if (e.shiftKey) useStore.getState().redo();
        else useStore.getState().undo();
      } else if (k === "y" && !inText) {
        e.preventDefault();
        useStore.getState().redo();
      } else if (k === "s") {
        e.preventDefault();
        commitPendingEdits(); // text still being typed in a cell is part of what gets saved
        saveProject(e.shiftKey);
      } else if (k === "o" && !e.shiftKey) {
        e.preventDefault();
        commitPendingEdits();
        openProject();
      } else if (k === ",") {
        e.preventDefault();
        runCommand("settings");
      } else if (k === "n" && !e.shiftKey) {
        e.preventDefault();
        commitPendingEdits();
        newProject();
      } else if (!isTauri()) {
        // In the browser there is no native menu bar: map its shortcuts here.
        const map: Record<string, string> = { e: "exclude", d: "duplicate_sheet", "]": "font_larger", "[": "font_smaller", "=": "zoom_in", "-": "zoom_out", "0": "zoom_actual" };
        const cmd = e.shiftKey ? ({ a: "analyze", f: "format_graph", v: "paste_transpose", g: "new_graph", l: "new_layout", t: "new_table" } as Record<string, string>)[k] : map[k];
        if (cmd && !(inText && (k === "v" || k === "e"))) {
          e.preventDefault();
          runCommand(cmd);
        }
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  // ⌘C on a graph / layout copies it as a vector picture; block the WebView's
  // built-in context menu (its "Reload" item would wipe the session) and ⌘R reload.
  React.useEffect(() => {
    const editable = (el: EventTarget | null) => {
      const h = el as HTMLElement | null;
      return !!h && (h.tagName === "INPUT" || h.tagName === "TEXTAREA" || h.isContentEditable);
    };
    const onCopy = (e: ClipboardEvent) => {
      const sel = useStore.getState().selection;
      if (!sel || (sel.type !== "graph" && sel.type !== "layout")) return;
      if (editable(document.activeElement) || (window.getSelection()?.toString() ?? "") !== "") return;
      if (useStore.getState().dialog) return;
      e.preventDefault();
      import("./lib/actions").then((m) => m.copyGraphics());
    };
    const onContext = (e: MouseEvent) => {
      if (e.defaultPrevented) return;
      if (editable(e.target)) return;
      e.preventDefault();
    };
    const onReload = (e: KeyboardEvent) => {
      if (((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "r") || e.key === "F5") e.preventDefault();
    };
    document.addEventListener("copy", onCopy);
    window.addEventListener("contextmenu", onContext);
    window.addEventListener("keydown", onReload, true);
    return () => {
      document.removeEventListener("copy", onCopy);
      window.removeEventListener("contextmenu", onContext);
      window.removeEventListener("keydown", onReload, true);
    };
  }, []);

  React.useEffect(() => installAutosave(), []);
  // tables linked to CSV files reload when the file is saved elsewhere
  React.useEffect(() => {
    let busy = false;
    const id = window.setInterval(() => {
      if (busy) return;
      busy = true;
      pollLinkedTables().finally(() => (busy = false));
    }, 1500);
    return () => window.clearInterval(id);
  }, []);
  React.useEffect(() => {
    installSettings();
    if (!getSettings().showWelcome && useStore.getState().dialog?.kind === "welcome" && !useStore.getState().project.tables.length) useStore.getState().setDialog(null);
  }, []);

  React.useEffect(() => {
    installNativeHandlers();
    const warn = (e: BeforeUnloadEvent) => {
      if (!isTauri() && useStore.getState().dirty) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  React.useEffect(() => {
    const name = filePath ? filePath.split("/").pop() : project.name;
    const title = `${dirty ? "• " : ""}${name} — Finch`;
    document.title = title;
    if (isTauri()) import("@tauri-apps/api/window").then((w) => w.getCurrentWindow().setTitle(title)).catch(() => {});
  }, [dirty, filePath, project.name]);

  let main: React.ReactNode = null;
  let inspector: React.ReactNode = null;
  if (selection?.type === "table") {
    const t = findTable(project, selection.id);
    if (t) main = <DataGrid table={t} />;
    const g = project.graphs.find((x) => x.tableId === selection.id);
    if (g) inspector = <GraphInspector key={g.id} graph={g} />;
  } else if (selection?.type === "graph") {
    const g = findGraph(project, selection.id);
    if (g) {
      main = <GraphEditor graph={g} />;
      inspector = <GraphInspector key={g.id} graph={g} />;
    }
  } else if (selection?.type === "analysis") {
    const a = findAnalysis(project, selection.id);
    if (a) main = <ResultsView analysis={a} />;
  } else if (selection?.type === "info") {
    const i = findInfo(project, selection.id);
    if (i) main = <InfoView info={i} />;
  } else if (selection?.type === "layout") {
    const l = findLayout(project, selection.id);
    if (l) {
      main = <LayoutView layout={l} selected={panels} onSelect={setPanels} />;
      inspector = <LayoutInspector layout={l} selected={panels} onSelect={setPanels} />;
    }
  }

  return (
    <div className="flex h-full flex-col">
      {toolbarOpen && <Ribbon />}
      <div className="flex min-h-0 flex-1">
        {navigatorOpen && <Navigator />}
        <div className="min-w-0 flex-1 bg-white">
          <ErrorBoundary compact resetKey={selection ? `${selection.type}:${selection.id}` : ""}>
          {main ?? (
            <div className="flex h-full flex-col items-center justify-center gap-3 text-[#7a8796]">
              <div className="text-[15px]">No sheet selected</div>
              <button className="btn btn-primary" onClick={() => useStore.getState().setDialog({ kind: "welcome" })}>
                Create a data table…
              </button>
            </div>
          )}
          </ErrorBoundary>
        </div>
        {inspectorOpen && inspector && (
          <div className="w-[268px] shrink-0 border-l border-sp-border bg-[#fafbfd]">
            {selection?.type === "table" && <div className="border-b border-sp-border bg-[#e9eef5] px-3 py-1 text-[10.5px] text-[#4f6479]">Formatting the linked graph</div>}
            <div className={selection?.type === "table" ? "h-[calc(100%-22px)]" : "h-full"}>
              <ErrorBoundary compact resetKey={selection ? `${selection.type}:${selection.id}` : ""}>
                {inspector}
              </ErrorBoundary>
            </div>
          </div>
        )}
      </div>
      <div className="flex h-[22px] shrink-0 items-center gap-4 border-t border-sp-border bg-[#e9eef5] px-3 text-[10.5px] text-[#4f6479]">
        <span>{filePath ?? "Unsaved project"}</span>
        <span>
          {[
            plural(project.tables.length, "table"),
            plural(project.analyses.length, "result"),
            plural(project.graphs.length, "graph"),
            plural(project.layouts.length, "layout"),
          ].join(" · ")}
        </span>
        <ChecksIndicator />
        <span className="ml-auto">⌘Z undo · ⌘S save · Help ▸ Keyboard Shortcuts</span>
      </div>
      {dialog?.kind === "welcome" && <WelcomeModal />}
      {dialog?.kind === "analyze" && <AnalyzeDialog tableId={dialog.tableId} preset={dialog.preset} editId={dialog.editId} />}
      {dialog?.kind === "transform" && <TransformDialog tableId={dialog.tableId} />}
      {dialog?.kind === "import" && dialog.rows && <ImportDialog rows={dialog.rows} fileName={dialog.fileName} />}
      {dialog?.kind === "recent" && <RecentDialog />}
      {dialog?.kind === "shortcuts" && <ShortcutsDialog />}
      {dialog?.kind === "series" && <SeriesDialog tableId={dialog.tableId} />}
      {dialog?.kind === "layoutGraphs" && <LayoutGraphsDialog layoutId={dialog.layoutId} preselect={dialog.preselect} />}
      {dialog?.kind === "settings" && <SettingsDialog />}
      {dialog?.kind === "uniform" && <UniformDialog graphIds={dialog.graphIds} sourceId={dialog.sourceId} />}
      {dialog?.kind === "newGraph" && <NewGraphDialog tableId={dialog.tableId} />}
      {dialog?.kind === "pSource" && <PSourceDialog graphId={dialog.graphId} onlySignificant={dialog.onlySignificant} />}
      {dialog?.kind === "prompt" && <PromptDialog title={dialog.title} label={dialog.label} value={dialog.value} onOk={dialog.onOk} />}
      <DataIoHost />
      <ToolsHost />
      <Toasts />
      <UpdateNotice />
    </div>
  );
}

/** "1 table", "2 tables", "0 layouts". */
export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
