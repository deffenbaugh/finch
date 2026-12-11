import { create } from "zustand";
import type { AnalysisSpec, DataTable, GraphSpec, LayoutSpec, Project, Selection, InfoSheet } from "../types";
import { newInfo } from "../lib/factory";
import { recalcProject } from "../lib/formulas";
import { noteEdit, noteUndo, resetLog } from "../lib/changeLog";
import { syncGroupColors } from "../lib/groupColors";

const HISTORY_LIMIT = 200;
const COALESCE_MS = 800;

export function emptyProject(): Project {
  return { version: 1, name: "Untitled", tables: [], infos: [newInfo()], analyses: [], graphs: [], layouts: [] };
}

export type Dialog =
  | { kind: "welcome" }
  | { kind: "analyze"; tableId: string; preset?: AnalysisSpec["type"]; editId?: string }
  | { kind: "transform"; tableId: string }
  | { kind: "import"; text?: string; rows?: string[][]; fileName: string }
  | { kind: "recent" }
  | { kind: "shortcuts" }
  | { kind: "series"; tableId: string }
  | { kind: "prompt"; title: string; label: string; value: string; onOk: (v: string) => void }
  | { kind: "layoutGraphs"; layoutId?: string; preselect: string[] }
  | { kind: "uniform"; graphIds: string[]; sourceId: string }
  | { kind: "settings" }
  | { kind: "pSource"; graphId: string; onlySignificant: boolean }
  | { kind: "newGraph"; tableId?: string }
  | null;

interface State {
  project: Project;
  past: Project[];
  future: Project[];
  selection: Selection | null;
  filePath: string | null;
  dirty: boolean;
  dialog: Dialog;
  inspectorOpen: boolean;
  navigatorOpen: boolean;
  toolbarOpen: boolean;
  lastCoalesce: { key: string; time: number } | null;
  /** Bumped by every change to the project content (apply, undo, redo, load). Save compares it to know whether it wrote the latest content. */
  revision: number;
  /**
   * The project content as it is in the saved file (null: nothing saved, or the saved state is unknown).
   * Undo / redo back to this exact state clears the unsaved-changes mark again.
   */
  savedProject: Project | null;
  /** Graphs multi-selected in the navigator (⇧/⌘-click). */
  graphMulti: string[];
  setGraphMulti: (ids: string[]) => void;

  /** Apply a mutation to a draft copy of the project and record history. */
  apply: (recipe: (draft: Project) => void, coalesceKey?: string) => void;
  undo: () => void;
  redo: () => void;
  load: (p: Project, path?: string | null) => void;
  select: (s: Selection | null) => void;
  setDialog: (d: Dialog) => void;
  setInspectorOpen: (v: boolean) => void;
  setView: (patch: Partial<Pick<State, "navigatorOpen" | "toolbarOpen" | "inspectorOpen">>) => void;
  /**
   * The project was written to `path`. Clears the unsaved-changes flag only if `revision` (the revision that
   * was serialized) is still the current one; an edit made while the file was being written stays unsaved.
   */
  markSaved: (path: string, revision?: number, saved?: Project) => void;
}

/**
 * Last file time seen for each linked table ("tableId|path"), kept outside the project and its undo
 * history: undoing a reload brings back the old `link.modified`, and that must not trigger another reload.
 * Cleared when another project is loaded.
 */
export const linkSeen = new Map<string, number>();

export const useStore = create<State>((set, get) => ({
  project: emptyProject(),
  past: [],
  future: [],
  selection: null,
  filePath: null,
  dirty: false,
  dialog: { kind: "welcome" },
  inspectorOpen: true,
  navigatorOpen: true,
  toolbarOpen: true,
  lastCoalesce: null,
  revision: 0,
  savedProject: null,
  graphMulti: [],
  setGraphMulti: (ids) => set({ graphMulti: ids }),

  apply: (recipe, coalesceKey) => {
    const { project, past, lastCoalesce } = get();
    const draft = structuredClone(project);
    recipe(draft);
    recalcProject(draft);
    syncGroupColors(project, draft);
    noteEdit(project, draft);
    const now = Date.now();
    // "gesture:" keys are unique to one drag, so the whole drag is one undo step however long it pauses
    const coalesce = !!coalesceKey && lastCoalesce?.key === coalesceKey && (coalesceKey.startsWith("gesture:") || now - lastCoalesce.time < COALESCE_MS);
    set({
      project: draft,
      past: coalesce ? past : [...past.slice(-HISTORY_LIMIT + 1), project],
      future: [],
      dirty: true,
      lastCoalesce: coalesceKey ? { key: coalesceKey, time: now } : null,
      revision: get().revision + 1,
    });
  },
  undo: () => {
    const { past, project, future } = get();
    if (!past.length) return;
    const prev = past[past.length - 1];
    noteUndo(project, prev, false);
    set({ project: prev, past: past.slice(0, -1), future: [project, ...future], dirty: prev !== get().savedProject, lastCoalesce: null, revision: get().revision + 1 });
    get().select(validSelection(prev, get().selection));
  },
  redo: () => {
    const { past, project, future } = get();
    if (!future.length) return;
    const next = future[0];
    noteUndo(project, next, true);
    set({ project: next, past: [...past, project], future: future.slice(1), dirty: next !== get().savedProject, lastCoalesce: null, revision: get().revision + 1 });
    get().select(validSelection(next, get().selection));
  },
  load: (p, path = null) => {
    const history = p.history;
    delete p.history;
    resetLog(history, path ? `Opened ${path.split(/[\\/]/).pop()}` : undefined);
    if (!p.infos) p.infos = [];
    if (!p.layouts) p.layouts = [];
    for (const l of p.layouts) if (!Array.isArray(l.panels)) l.panels = [];
    linkSeen.clear();
    set({ project: p, past: [], future: [], filePath: path, dirty: false, dialog: null, lastCoalesce: null, revision: get().revision + 1, savedProject: p });
    const first = p.tables[0] ? { type: "table" as const, id: p.tables[0].id } : null;
    set({ selection: first });
  },
  select: (s) => set({ selection: s }),
  setDialog: (d) => set({ dialog: d }),
  setInspectorOpen: (v) => set({ inspectorOpen: v }),
  setView: (patch) => set(patch),
  markSaved: (path, revision, saved) => {
    const current = revision === undefined || revision === get().revision;
    // a new edit after saving starts a new undo step, so undo can come back to exactly the saved state
    set({ filePath: path, dirty: current ? false : get().dirty, savedProject: current ? get().project : (saved ?? null), lastCoalesce: null });
  },
}));

function validSelection(p: Project, s: Selection | null): Selection | null {
  if (!s) return null;
  const lists: Record<Selection["type"], Array<{ id: string }>> = { table: p.tables, info: p.infos, analysis: p.analyses, graph: p.graphs, layout: p.layouts };
  return lists[s.type].some((x) => x.id === s.id) ? s : p.tables[0] ? { type: "table", id: p.tables[0].id } : null;
}

// ---------------------------------------------------------------- selectors / helpers

export const findTable = (p: Project, id: string | undefined): DataTable | undefined => p.tables.find((t) => t.id === id);
export const findGraph = (p: Project, id: string | undefined): GraphSpec | undefined => p.graphs.find((g) => g.id === id);
export const findLayout = (p: Project, id: string | undefined): LayoutSpec | undefined => p.layouts.find((g) => g.id === id);
export const findAnalysis = (p: Project, id: string | undefined): AnalysisSpec | undefined => p.analyses.find((g) => g.id === id);
export const findInfo = (p: Project, id: string | undefined): InfoSheet | undefined => p.infos.find((g) => g.id === id);

/** Delete a sheet and anything that depends on it (tables cascade to results & graphs). */
export function deleteSheet(draft: Project, sel: Selection) {
  switch (sel.type) {
    case "table": {
      const graphIds = draft.graphs.filter((g) => g.tableId === sel.id).map((g) => g.id);
      draft.tables = draft.tables.filter((t) => t.id !== sel.id);
      draft.analyses = draft.analyses.filter((a) => a.tableId !== sel.id);
      draft.graphs = draft.graphs.filter((g) => g.tableId !== sel.id);
      draft.layouts.forEach((l) => (l.panels = (l.panels ?? []).filter((pn) => !graphIds.includes(pn.graphId))));
      break;
    }
    case "graph":
      draft.graphs = draft.graphs.filter((g) => g.id !== sel.id);
      draft.layouts.forEach((l) => (l.panels = (l.panels ?? []).filter((pn) => pn.graphId !== sel.id)));
      break;
    case "analysis":
      draft.analyses = draft.analyses.filter((a) => a.id !== sel.id);
      break;
    case "layout":
      draft.layouts = draft.layouts.filter((l) => l.id !== sel.id);
      break;
    case "info":
      draft.infos = draft.infos.filter((i) => i.id !== sel.id);
      break;
  }
}
