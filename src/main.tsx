import React from "react";
import ReactDOM from "react-dom/client";
import App, { ErrorBoundary } from "./App";
import "./index.css";
import "./theme-dark.css";
import { installPlainTextFields } from "./lib/textFields";
import { useStore } from "./store/project";
import { buildSample, type SampleId } from "./lib/samples";
import { createLayoutWith } from "./lib/actions";

installPlainTextFields();

// Select the whole text when a text field gains focus, so a click on a name
// (title, column, sheet, axis label…) lets the user type a replacement at once.
{
  let justFocused: HTMLInputElement | HTMLTextAreaElement | null = null;
  const selectable = (el: EventTarget | null): el is HTMLInputElement | HTMLTextAreaElement => {
    if (el instanceof HTMLTextAreaElement) return el.dataset.selectall === "1";
    if (!(el instanceof HTMLInputElement)) return false;
    if (el.dataset.noselect) return false;
    return ["text", "number", "search", ""].includes(el.type);
  };
  document.addEventListener("focusin", (e) => {
    if (!selectable(e.target)) return;
    const el = e.target;
    justFocused = el;
    requestAnimationFrame(() => document.activeElement === el && el.select());
  });
  // A press on a field that already has the focus is a second click: it places the cursor as usual.
  // (A field opened by a click gains focus after that click's release, so the next release would
  // otherwise be taken for the focusing one and lose the cursor.)
  document.addEventListener(
    "mousedown",
    (e) => {
      if (e.target === document.activeElement) justFocused = null;
    },
    true,
  );
  // Keep the selection made on focus when the focusing click is released.
  document.addEventListener(
    "mouseup",
    (e) => {
      if (justFocused && e.target === justFocused) e.preventDefault();
      justFocused = null;
    },
    true,
  );
}

// Deep link for automated visual checks: ?sample=<id>&view=table|graph|results|layout (results: &rcode=1 opens the R script, &plan=1 the experiment planner; &tool=<id> opens a tool; &plate=1 the plate-reader import; &derived=1|edit a calculated table; &export=1|<journal id> the export dialog)
const q = new URLSearchParams(window.location.search);
// automated click-through tests (scripts/ui-tests.mjs) reach the store and catalogs through this hook
if (q.get("uitest")) {
  void Promise.all([import("./lib/analyses"), import("./lib/samples"), import("./lib/commands"), import("./lib/factory"), import("./components/ToolsHost"), import("./lib/changeLog"), import("./lib/actions"), import("./lib/settings")]).then(([an, sm, cmd, fac, tools, log, act, set]) => {
    (window as unknown as { __finch: unknown }).__finch = { useStore, ANALYSES: an.ANALYSES, runAnalysis: an.runAnalysis, SAMPLES: sm.SAMPLES, buildSample: sm.buildSample, runCommand: cmd.runCommand, allowedGraphKinds: fac.allowedGraphKinds, newGraph: fac.newGraph, newTable: fac.newTable, openTool: tools.openTool, changeLog: log.changeLog, flushChanges: log.flushChanges, addPValueBrackets: act.addPValueBrackets, setGraphPref: set.setGraphPref, resetSettings: set.resetSettings };
  });
}
const sample = q.get("sample") as SampleId | null;
if (sample) {
  const st = useStore.getState();
  st.load(buildSample(sample));
  const p = useStore.getState().project;
  const view = q.get("view");
  if (view === "graph" && p.graphs[0]) st.select({ type: "graph", id: p.graphs[0].id });
  if (view === "results" && p.analyses[0]) st.select({ type: "analysis", id: p.analyses[0].id });
  if (view === "layout") createLayoutWith(useStore.getState().project.graphs.slice(0, 4).map((g) => g.id));
  const kind = q.get("kind");
  if (kind && p.graphs[0]) void import("./lib/actions").then((m) => m.changeGraphKind(useStore.getState().project.graphs[0].id, kind as never));
  const patch = q.get("patch");
  if (patch && p.graphs[0]) {
    const deep = (a: Record<string, unknown>, b: Record<string, unknown>) => {
      for (const [k, v] of Object.entries(b)) {
        if (v && typeof v === "object" && !Array.isArray(v) && a[k] && typeof a[k] === "object") deep(a[k] as Record<string, unknown>, v as Record<string, unknown>);
        else a[k] = v;
      }
    };
    st.apply((d) => deep(d.graphs[0] as unknown as Record<string, unknown>, JSON.parse(patch)));
  }
  const sel = q.get("sel");
  if (sel && p.graphs[0]) import("./components/GraphEditor").then((m) => m.useGraphSelection.getState().set(p.graphs[0].id, JSON.parse(sel)));
  const tool = q.get("tool");
  if (tool) void import("./components/ToolsHost").then((m) => m.openTool(tool as never));
  if (q.get("plate")) {
    // a demo 96-well read: rows A–H rise with the dose in columns 1–10, columns 11–12 are blanks
    const lines = ["Read 1: 450 nm", ",1,2,3,4,5,6,7,8,9,10,11,12"];
    for (let r = 0; r < 8; r++) lines.push([String.fromCharCode(65 + r), ...Array.from({ length: 12 }, (_, c) => (c >= 10 ? 0.05 : 0.08 + 1.6 / (1 + Math.pow(2, 5 - c)) * (r < 4 ? 1 : 0.6) + 0.01 * r).toFixed(3))].join(","));
    const bytes = new TextEncoder().encode(lines.join("\n"));
    if (q.get("plate") === "mapped") {
      const wells: Record<string, unknown> = {};
      for (let r = 0; r < 8; r++)
        for (let c = 0; c < 12; c++) wells[`${String.fromCharCode(65 + r)}${c + 1}`] = c >= 10 ? { group: "Blank", blank: true } : { group: r < 4 ? "Wild type" : "Knockout", x: Number((100 * Math.pow(0.5, c)).toPrecision(6)) };
      localStorage.setItem("finch.plateMap.last", JSON.stringify({ nRows: 8, nCols: 12, wells }));
    }
    void import("./components/DataIoHost").then((m) => m.openPlateImport("plate read.csv", bytes));
  }
  const exp = q.get("export");
  if (exp && p.graphs[0]) {
    if (exp !== "1") localStorage.setItem("finch.journal", exp);
    void import("./components/DataIoHost").then((m) => m.openExportDialog({ kind: "graph", graphId: p.graphs[0].id }));
  }
  const derived = q.get("derived");
  if (derived && p.tables[0]) {
    void import("./lib/derived").then((m) => {
      const t = m.newDerivedTable(p.tables[0], [{ kind: "normalizeControl", control: 0 }, { kind: "log10y" }]);
      st.apply((d) => void d.tables.push(t));
      st.select({ type: "table", id: t.id });
      if (derived === "edit") st.setDialog({ kind: "transform", tableId: t.id });
    });
  }
  if (q.get("brackets") && p.graphs[0]) {
    import("./lib/actions").then((m) => m.addPValueBrackets(p.graphs[0].id));
  }
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>,
);

