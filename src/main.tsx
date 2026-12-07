import React from "react";
import ReactDOM from "react-dom/client";
import App, { ErrorBoundary } from "./App";
import "./index.css";
import "./theme-dark.css";
import { useStore } from "./store/project";
import { buildSample, type SampleId } from "./lib/samples";
import { createLayoutWith } from "./lib/actions";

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

// Deep link for automated visual checks: ?sample=<id>&view=table|graph|results|layout
const q = new URLSearchParams(window.location.search);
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

