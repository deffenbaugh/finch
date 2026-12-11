import React from "react";
import { autoAxisTitleSize, autoGraphTitleSize } from "../lib/styles";
import { createPortal } from "react-dom";
import {
  Settings,
  AArrowDown,
  AArrowUp,
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDownUp,
  Asterisk,
  BarChart3,
  Ban,
  BookOpen, Compass,
  Bold,
  BringToFront,
  ChevronDown,
  CircleDot,
  Clipboard,
  ClipboardPaste,
  Copy,
  FileImage,
  FilePlus2,
  FolderOpen,
  Grid3x3,
  Highlighter,
  Info,
  Italic,
  Keyboard,
  Link2,
  Minus,
  MoveRight,
  Omega,
  Palette,
  PanelRight,
  Plus,
  RotateCcw,
  RotateCw,
  Rows3,
  Ruler,
  Save,
  SaveAll,
  Scissors,
  Sigma,
  SlidersHorizontal,
  Spline,
  Square,
  SquareDashed,
  Subscript,
  Superscript,
  Trash2,
  Type,
  Underline,
  Undo2,
  Redo2,
  Wand2,
  AlignStartVertical,
} from "lucide-react";
import { useStore, findGraph, findTable } from "../store/project";
import { PALETTES } from "../lib/palettes";
import type { ErrorBarMode, GraphFormat, GraphKind, NumberFormat, PaletteId, ShapeKind } from "../types";
import { activeGraphId, applyGraphPrefsToProject, newGraphAsk, changeGraphKind, excludeOutliers, includeAllValues, addInfo, addLayout, addPValueBrackets, relabelBrackets, removeAllBrackets, currentTableId, duplicateSheet, deleteCurrentSheet, exportAllGraphs, exportCurrent, exportTable, importData, newProject, notify, openProject, saveProject } from "../lib/actions";
import { getSettings } from "../lib/settings";
import { allowedGraphKinds, formatCompatible, hasCategoryAxis } from "../lib/factory";
import { ANALYSES } from "../lib/analyses";
import { runCommand, broadcast } from "../lib/commands";
import { useGraphSelection } from "./GraphEditor";
import { NUMBER_FORMATS, useGraphEdit } from "./FormatPanels";
import { ColorButton } from "./ColorPicker";
import { uid } from "../lib/ids";
import { commitPendingEdits } from "../lib/editing";

// ------------------------------------------------------------------ building blocks

export interface MenuItem {
  label?: string;
  onClick?: () => void;
  disabled?: boolean;
  sep?: boolean;
  hint?: string;
  checked?: boolean;
  swatch?: string[];
}

/** Keep keyboard focus (and the text selection) where it is when a toolbar button is pressed. */
const keepFocus = (e: React.MouseEvent) => e.preventDefault();
/** Toolbar buttons keep focus where it is, so a cell still being typed in is committed explicitly first. */
const committed = (f: () => unknown) => () => {
  commitPendingEdits();
  void f();
};

function Popover({ anchor, onClose, children }: { anchor: HTMLElement; onClose: () => void; children: React.ReactNode }) {
  const r = anchor.getBoundingClientRect();
  React.useEffect(() => {
    const close = () => onClose();
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    setTimeout(() => window.addEventListener("mousedown", close), 0);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", key);
    };
  }, [onClose]);
  const left = Math.min(r.left, window.innerWidth - 260);
  return createPortal(
    <div className="fixed z-[900]" style={{ left, top: r.bottom + 2 }} onMouseDown={(e) => (e.stopPropagation(), e.preventDefault())}>
      {children}
    </div>,
    document.body,
  );
}

function MenuList({ items, onDone }: { items: MenuItem[]; onDone: () => void }) {
  return (
    <div className="min-w-[200px] rounded-md border border-[#b7c3d1] bg-white py-1 text-[12px] shadow-xl">
      {items.map((it, i) =>
        it.sep ? (
          <div key={i} className="my-1 border-t border-[#e1e7ee]" />
        ) : (
          <button
            key={i}
            disabled={it.disabled}
            className="flex w-full items-center gap-2 px-3 py-1 text-left hover:bg-[#dbe9fb] disabled:text-[#a9b4c0] disabled:hover:bg-transparent"
            onClick={() => {
              onDone();
              it.onClick?.();
            }}
          >
            <span className="w-3 text-sp-blue">{it.checked ? "✓" : ""}</span>
            {it.swatch && (
              <span className="flex gap-[1px]">
                {it.swatch.slice(0, 8).map((c, k) => (
                  <span key={k} className="h-2.5 w-2.5 rounded-[1px]" style={{ background: c }} />
                ))}
              </span>
            )}
            <span className="flex-1">{it.label}</span>
            {it.hint && <span className="text-[10.5px] text-[#8a97a6]">{it.hint}</span>}
          </button>
        ),
      )}
    </div>
  );
}

/** A text button that opens a small menu (used in sheet header bars, e.g. "Export ▾", "More ▾"). */
export function MenuButton({ label, icon, title, items, className = "" }: { label: string; icon?: React.ReactNode; title?: string; items: MenuItem[]; className?: string }) {
  const [open, setOpen] = React.useState(false);
  const ref = React.useRef<HTMLButtonElement | null>(null);
  return (
    <>
      <button ref={ref} className={`btn flex items-center gap-1 !px-2 ${className}`} title={title} aria-haspopup="menu" aria-expanded={open} onMouseDown={keepFocus} onClick={() => setOpen((o) => !o)}>
        {icon} {label} <ChevronDown size={11} className="text-[#6b7b8d]" />
      </button>
      {open && ref.current && (
        <Popover anchor={ref.current} onClose={() => setOpen(false)}>
          <MenuList items={items} onDone={() => setOpen(false)} />
        </Popover>
      )}
    </>
  );
}

/** Small icon button; with `menu` it becomes a split button (click = action, ▾ = choices). */
function Tool({ icon, title, onClick, disabled, active, menu, wide }: { icon: React.ReactNode; title: string; onClick?: () => void; disabled?: boolean; active?: boolean; menu?: MenuItem[] | ((close: () => void) => React.ReactNode); wide?: string }) {
  const [open, setOpen] = React.useState(false);
  const ref = React.useRef<HTMLDivElement | null>(null);
  const main = onClick ?? (menu ? () => setOpen((o) => !o) : undefined);
  return (
    <div ref={ref} className={`tb-tool ${active ? "active" : ""} ${disabled ? "disabled" : ""}`}>
      <button className="tb-main" onMouseDown={keepFocus} onClick={main} disabled={disabled} title={title} aria-label={title}>
        {icon}
        {wide && <span className="ml-1 text-[11.5px]">{wide}</span>}
      </button>
      {menu && (
        <button className="tb-caret" onMouseDown={keepFocus} onClick={() => setOpen((o) => !o)} disabled={disabled} title={`${title} — more`} aria-label={`${title} — more options`} aria-haspopup="menu" aria-expanded={open}>
          <ChevronDown size={10} />
        </button>
      )}
      {open && ref.current && menu && (
        <Popover anchor={ref.current} onClose={() => setOpen(false)}>
          {typeof menu === "function" ? menu(() => setOpen(false)) : <MenuList items={menu} onDone={() => setOpen(false)} />}
        </Popover>
      )}
    </div>
  );
}

function Group({ title, children, disabled, split }: { title: string; children: React.ReactNode; disabled?: boolean; split?: boolean }) {
  return (
    <div className={`tb-group ${disabled ? "opacity-60" : ""}`}>
      <div className={split ? "tb-split" : "tb-rows"}>{children}</div>
      <div className="tb-group-title">{title}</div>
    </div>
  );
}
/** A column of tool rows inside a split group. */
const Sub = ({ children }: { children: React.ReactNode }) => <div className="tb-rows">{children}</div>;
const Row2 = ({ children }: { children: React.ReactNode }) => <div className="flex items-center gap-[2px]">{children}</div>;

// ------------------------------------------------------------------ text helpers

const SYMBOLS = "α β γ δ ε ζ η θ ι κ λ μ ν ξ π ρ σ τ υ φ χ ψ ω Γ Δ Θ Λ Ξ Π Σ Φ Ψ Ω ± × ÷ · ° µ ‰ ≤ ≥ ≈ ≠ ≡ ∞ √ ∑ ∫ ∂ ∆ → ← ↑ ↓ ↔ ⇒ † ‡ § ¶ ′ ″ • … Å ℃ ™ ® © ½ ¼ ¾ ² ³ ⁺ ⁻ ₀ ₁ ₂".split(" ");

/** The text field that currently has focus, if any. */
function focusedField(): HTMLInputElement | HTMLTextAreaElement | null {
  const el = document.activeElement;
  if (el instanceof HTMLTextAreaElement && !el.dataset.gridClipboard) return el;
  if (el instanceof HTMLInputElement && (el.type === "text" || el.type === "")) return el;
  return null;
}

/** Replace the selection of the focused field (keeps undo and React state in sync). */
function insertIntoField(f: HTMLInputElement | HTMLTextAreaElement, text: string) {
  f.focus();
  if (!document.execCommand("insertText", false, text)) {
    const s = f.selectionStart ?? f.value.length;
    const e = f.selectionEnd ?? s;
    f.setRangeText(text, s, e, "end");
    f.dispatchEvent(new Event("input", { bubbles: true }));
  }
}

const SIZES = [6, 7, 8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 48];
const FONTS = ["Arial", "Helvetica", "Times New Roman", "Georgia", "Courier New", "Verdana"];
const ERR: Array<{ v: ErrorBarMode; l: string }> = [
  { v: "sd", l: "Mean ± SD" },
  { v: "sem", l: "Mean ± SEM" },
  { v: "ci", l: "Mean ± 95% CI" },
  { v: "iqr", l: "Median ± IQR" },
  { v: "range", l: "Mean & range" },
  { v: "none", l: "No error bars" },
];

interface TextProps {
  size: number;
  family: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  color?: string;
  rotate?: number;
  anchor?: "start" | "middle" | "end";
}

// ------------------------------------------------------------------ toolbar

export function Ribbon() {
  const project = useStore((s) => s.project);
  const selection = useStore((s) => s.selection);
  const canUndo = useStore((s) => s.past.length > 0);
  const canRedo = useStore((s) => s.future.length > 0);
  const inspectorOpen = useStore((s) => s.inspectorOpen);
  const { undo, redo, apply, setDialog, setInspectorOpen, select } = useStore.getState();
  const gsel = useGraphSelection();

  const gid = React.useMemo(() => activeGraphId(), [selection, project]); // eslint-disable-line react-hooks/exhaustive-deps
  const graph = findGraph(project, gid);
  const tableId = currentTableId();
  const table = findTable(project, tableId);
  const fmt = graph?.format;
  const onGraphView = selection?.type === "graph";
  const onTable = selection?.type === "table";
  const onLayout = selection?.type === "layout";
  const ed = useGraphEdit(gid ?? "");
  const setFmt = (patch: Partial<GraphFormat>, key: string) => gid && apply((d) => void Object.assign(d.graphs.find((g) => g.id === gid)!.format, patch), `${key}-${gid}`);
  const canExport = !!graph || onLayout;
  const setAxisNF = (which: "xAxis" | "yAxis", v: NumberFormat) => gid && apply((d) => void (d.graphs.find((g) => g.id === gid)!.format[which].numberFormat = v), `nf-${which}-${gid}`);
  const isCategory = !!graph && hasCategoryAxis(graph.kind);

  /** Show the graph (if a table is selected) before graph-editing tools act. */
  const toGraph = (then?: () => void) => {
    if (!gid) return notify("Select a graph first.");
    if (!onGraphView) select({ type: "graph", id: gid });
    if (then) setTimeout(then, onGraphView ? 0 : 60);
  };

  // ---------------- what the Text group edits
  const ref = gsel.graphId === gid ? gsel.ref : null;
  let tp: TextProps | null = null;
  let setText: ((p: Partial<TextProps>) => void) | null = null;
  let textWhat = "graph text";
  if (fmt && gid) {
    const fs = fmt.fontSize;
    if (ref?.type === "annotation") {
      const a = graph!.annotations?.find((x) => x.id === ref.id);
      if (a) {
        tp = { size: a.fontSize, family: a.fontFamily ?? fmt.fontFamily, bold: a.bold, italic: a.italic, underline: !!a.underline, color: a.color, rotate: a.rotate, anchor: a.anchor };
        setText = (p) =>
          ed.setAnnotation(a.id, {
            ...(p.size !== undefined && { fontSize: p.size }),
            ...(p.family !== undefined && { fontFamily: p.family }),
            ...(p.bold !== undefined && { bold: p.bold }),
            ...(p.italic !== undefined && { italic: p.italic }),
            ...(p.underline !== undefined && { underline: p.underline }),
            ...(p.color !== undefined && { color: p.color }),
            ...(p.rotate !== undefined && { rotate: p.rotate }),
            ...(p.anchor !== undefined && { anchor: p.anchor }),
          });
        textWhat = "the selected text";
      }
    } else if (ref?.type === "title") {
      tp = { size: fmt.titleFontSize ?? autoGraphTitleSize(fs), family: fmt.fontFamily, bold: fmt.titleBold, color: fmt.titleColor ?? "#000000" };
      setText = (p) => setFmt({ ...(p.size !== undefined && { titleFontSize: p.size }), ...(p.bold !== undefined && { titleBold: p.bold }), ...(p.family !== undefined && { fontFamily: p.family }), ...(p.color !== undefined && { titleColor: p.color }) }, "ttl");
      textWhat = "the graph title";
    } else if (ref?.type === "axisTitle" || ref?.type === "axis") {
      const key = ref.axis === "x" ? "xAxis" : "yAxis";
      const a = fmt[key];
      if (ref.type === "axisTitle") {
        tp = { size: a.titleFontSize ?? autoAxisTitleSize(fs), family: fmt.fontFamily, bold: a.titleBold, italic: a.titleItalic, color: a.titleColor };
        setText = (p) =>
          ed.setAxis(key, { ...(p.size !== undefined && { titleFontSize: p.size }), ...(p.bold !== undefined && { titleBold: p.bold }), ...(p.italic !== undefined && { titleItalic: p.italic }), ...(p.color !== undefined && { titleColor: p.color }) });
        textWhat = `the ${ref.axis.toUpperCase()} axis title`;
      } else {
        tp = { size: a.labelFontSize ?? fs, family: fmt.fontFamily, bold: a.labelBold, color: a.labelColor };
        setText = (p) => ed.setAxis(key, { ...(p.size !== undefined && { labelFontSize: p.size }), ...(p.bold !== undefined && { labelBold: p.bold }), ...(p.color !== undefined && { labelColor: p.color }) });
        textWhat = `the ${ref.axis.toUpperCase()} axis numbering`;
      }
      if (setText) {
        const inner = setText;
        setText = (p) => (p.family !== undefined ? setFmt({ fontFamily: p.family }, "font") : inner(p));
      }
    } else if (ref?.type === "legend") {
      tp = { size: fmt.legendFontSize ?? fs, family: fmt.fontFamily };
      setText = (p) => (p.family !== undefined ? setFmt({ fontFamily: p.family }, "font") : p.size !== undefined && setFmt({ legendFontSize: p.size }, "lfs"));
      textWhat = "the legend";
    } else if (ref?.type === "bracket") {
      const bs = fmt.bracketStyle;
      tp = { size: bs.fontSize ?? fs, family: fmt.fontFamily, bold: bs.bold, color: bs.labelColor };
      setText = (p) => (p.family !== undefined ? setFmt({ fontFamily: p.family }, "font") : ed.setBracketStyle({ ...(p.size !== undefined && { fontSize: p.size }), ...(p.bold !== undefined && { bold: p.bold }), ...(p.color !== undefined && { labelColor: p.color }) }));
      textWhat = "bracket labels";
    } else {
      tp = { size: fs, family: fmt.fontFamily };
      setText = (p) => setFmt({ ...(p.size !== undefined && { fontSize: p.size }), ...(p.family !== undefined && { fontFamily: p.family }) }, "font");
      textWhat = "all graph text";
    }
  }
  const textOn = !!tp && !!setText;

  /** Insert a symbol or a ^{…}/_{…} wrapper into the focused field, or the selected text box. */
  const writeText = (kind: "insert" | "sup" | "sub", sym = "") => {
    const f = focusedField();
    if (f) {
      const s = f.selectionStart ?? 0;
      const e = f.selectionEnd ?? s;
      const sel = f.value.slice(s, e);
      const text = kind === "insert" ? sym : kind === "sup" ? `^{${sel}}` : `_{${sel}}`;
      insertIntoField(f, text);
      if (kind !== "insert" && !sel) {
        const pos = (f.selectionStart ?? 1) - 1;
        f.setSelectionRange(pos, pos);
      }
      return;
    }
    if (ref?.type === "annotation" && gid) {
      const a = graph!.annotations?.find((x) => x.id === ref.id);
      if (!a) return;
      ed.setAnnotation(a.id, { text: kind === "insert" ? a.text + sym : kind === "sup" ? `^{${a.text}}` : `_{${a.text}}` });
      return;
    }
    if (kind === "insert" && gid) {
      toGraph(() => {
        const id = ed.addAnnotation({ text: sym, x: (fmt?.width ?? 200) / 2, y: 16 });
        gsel.set(gid, { type: "annotation", id });
      });
      return;
    }
    notify("Click in a title or label first, then use superscript / subscript. (Or type ^{…} and _{…}.)");
  };

  const addText = (box = false) =>
    toGraph(() => {
      const id = ed.addAnnotation({ x: (fmt?.width ?? 200) / 2, y: 16 + (graph?.annotations?.length ?? 0) * 18, box });
      gsel.set(gid!, { type: "annotation", id }, true);
    });

  const draw = (k: ShapeKind) =>
    toGraph(() => {
      gsel.setDrawTool(gsel.drawTool === k ? null : k);
      if (gsel.drawTool !== k) notify("Drag on the graph to draw. (A single click places a default size; Esc cancels.)");
    });

  const info = project.infos[0];
  const infoItems: MenuItem[] = info
    ? [
        { label: `Project name: ${project.name}`, onClick: () => writeText("insert", project.name) },
        { label: `Date: ${info.date || "—"}`, disabled: !info.date, onClick: () => writeText("insert", info.date) },
        { label: `Experimenter: ${info.experimenter || "—"}`, disabled: !info.experimenter, onClick: () => writeText("insert", info.experimenter) },
        { label: `Title: ${info.title || "—"}`, disabled: !info.title, onClick: () => writeText("insert", info.title) },
        { label: `Today: ${new Date().toLocaleDateString()}`, onClick: () => writeText("insert", new Date().toLocaleDateString()) },
        { sep: true },
        { label: "Edit project info…", onClick: () => select({ type: "info", id: info.id }) },
      ]
    : [{ label: "Add a Notes sheet first", onClick: addInfo }];

  const graphKinds = table ? allowedGraphKinds(table.kind, table.entryMode !== "replicates") : [];
  const otherGraphs = project.graphs.filter((g) => g.id !== gid);
  const copyFormatFrom = (srcId: string) => {
    const src = project.graphs.find((g) => g.id === srcId);
    if (!src || !gid) return;
    apply((d) => {
      const g = d.graphs.find((x) => x.id === gid)!;
      const keep = { title: g.format.title, xTitle: g.format.xAxis.title, yTitle: g.format.yAxis.title };
      g.format = structuredClone(src.format);
      g.format.title = keep.title;
      g.format.xAxis.title = keep.xTitle;
      g.format.yAxis.title = keep.yTitle;
      g.format.xAxis.auto = g.format.yAxis.auto = true;
      g.datasetStyles = structuredClone(src.datasetStyles ?? {});
      if (src.kind && graphKinds.some((k) => k.id === src.kind)) g.kind = src.kind;
    });
    notify(`Applied the formatting of “${src.name}”`);
  };

  const orderShape = (front: boolean) => {
    if (ref?.type !== "shape" || !gid) return false;
    apply((d) => {
      const g = d.graphs.find((x) => x.id === gid)!;
      const sh = g.shapes!.find((x) => x.id === ref.id)!;
      const rest = g.shapes!.filter((x) => x.id !== ref.id);
      g.shapes = front ? [...rest, sh] : [sh, ...rest];
    });
    return true;
  };

  const textColor = tp?.color ?? "#000000";

  return (
    <div className="tb-bar flex h-[80px] shrink-0 items-stretch overflow-x-auto overflow-y-hidden border-b border-sp-border bg-[#f7f8fa]">
      {/* ---------------- Project */}
      <Group title="Project">
        <Row2>
          <Tool
            icon={<FilePlus2 size={17} />}
            title="New project or data table"
            onClick={committed(newProject)}
            menu={[
              { label: "New project…", onClick: committed(newProject), hint: "⌘N" },
              { label: "New data table and graph…", onClick: () => setDialog({ kind: "welcome" }) },
              { label: "Tutorial data sets…", onClick: () => setDialog({ kind: "welcome" }) },
            ]}
          />
          <Tool
            icon={<FolderOpen size={17} />}
            title="Open project"
            onClick={committed(openProject)}
            menu={[
              { label: "Open…", onClick: committed(openProject), hint: "⌘O" },
              { label: "Open recent…", onClick: () => setDialog({ kind: "recent" }), hint: "⇧⌘O" },
              { sep: true },
              { label: "Import data (CSV, Excel)…", onClick: () => runCommand("import"), hint: "⇧⌘I" },
              { label: "Import data without preview…", onClick: importData },
              { label: "Import plate reader file…", onClick: () => void import("./DataIoHost").then((m) => m.choosePlateFile()) },
            ]}
          />
        </Row2>
        <Row2>
          <Tool icon={<Save size={17} />} title="Save (⌘S)" onClick={committed(() => saveProject())} />
          <Tool
            icon={<SaveAll size={17} />}
            title="Save as"
            onClick={committed(() => saveProject(true))}
            menu={[
              { label: "Save as…", onClick: committed(() => saveProject(true)), hint: "⇧⌘S" },
              { label: "Rename project…", onClick: () => runCommand("rename_project") },
              { label: "Change history…", onClick: () => runCommand("tool_history") },
              { label: "Reuse with new data…", onClick: () => runCommand("reuse_project") },
            ]}
          />
        </Row2>
      </Group>
      {/* ---------------- Edit */}
      <Group title="Edit" split>
        <Sub>
        <Row2>
          <Tool icon={<Undo2 size={17} />} title="Undo (⌘Z)" onClick={undo} disabled={!canUndo} />
        </Row2>
        <Row2>
          <Tool icon={<Redo2 size={17} />} title="Redo (⇧⌘Z)" onClick={redo} disabled={!canRedo} />
        </Row2>
      </Sub>
        <Sub>
        <Row2>
          <Tool icon={<Scissors size={17} />} title="Cut (⌘X)" onClick={() => document.execCommand("cut")} />
          <Tool icon={<Clipboard size={17} />} title="Copy (⌘C)" onClick={() => document.execCommand("copy")} />
          <Tool icon={<FileImage size={17} />} title="Copy graph for PowerPoint / Affinity (vector, ⌘C on a graph)" disabled={!canExport} onClick={() => copyPicture()} />
        </Row2>
        <Row2>
          <Tool
            icon={<ClipboardPaste size={17} />}
            title="Paste (⌘V)"
            onClick={() => runCommandPaste(false)}
            menu={[
              { label: "Paste", onClick: () => runCommandPaste(false), hint: "⌘V" },
              { label: "Paste transpose", onClick: () => runCommandPaste(true), hint: "⇧⌘V" },
            ]}
          />
        </Row2>
      </Sub>
      </Group>
      {/* ---------------- Organize */}
      <Group title="Organize">
        <Row2>
          <Tool icon={<Highlighter size={17} />} title="Rename sheet" onClick={() => broadcast("renameSheet")} disabled={!selection} />
          <Tool icon={<Copy size={17} />} title="Duplicate sheet (⌘D)" onClick={() => duplicateSheet()} disabled={!selection} />
          <Tool
            icon={<Link2 size={17} />}
            title="Go to a linked sheet"
            disabled={!tableId}
            menu={(close) => (
              <MenuList
                onDone={close}
                items={[
                  ...(tableId ? [{ label: "Data table", onClick: () => select({ type: "table", id: tableId }) }] : []),
                  ...project.graphs.filter((g) => g.tableId === tableId).map((g) => ({ label: `Graph: ${g.name}`, onClick: () => select({ type: "graph", id: g.id }) })),
                  ...project.analyses.filter((a) => a.tableId === tableId).map((a) => ({ label: `Results: ${a.name}`, onClick: () => select({ type: "analysis", id: a.id }) })),
                ]}
              />
            )}
          />
        </Row2>
        <Row2>
          <Tool icon={<Trash2 size={17} />} title="Delete sheet" onClick={() => deleteCurrentSheet()} disabled={!selection} />
          <Tool
            icon={<Plus size={17} />}
            title="New sheet"
            menu={[
              { label: "Data table…", onClick: () => setDialog({ kind: "welcome" }) },
              { label: "Graph…", disabled: !project.tables.length, onClick: () => newGraphAsk() },
              { label: "Analysis…", disabled: !tableId, onClick: () => tableId && setDialog({ kind: "analyze", tableId }) },
              { label: "Layout", onClick: addLayout },
              { label: "Notes sheet", onClick: addInfo },
            ]}
          />
          <Tool icon={<BarChart3 size={17} />} title="New graph" onClick={() => newGraphAsk()} disabled={!project.tables.length} />
        </Row2>
      </Group>
      {/* ---------------- Statistics */}
      <Group title="Statistics">
        <Row2>
          <Tool
            icon={<Ban size={17} />}
            title="Exclude / include selected values (⌘E)"
            disabled={!table}
            onClick={() => (onTable ? runCommand("exclude") : notify("Select values in the data table first."))}
            menu={[
              { label: "Exclude / include selected values", hint: "⌘E", disabled: !onTable, onClick: () => runCommand("exclude") },
              { sep: true },
              { label: "Find & exclude outliers (ROUT, Q = 1%)", disabled: !table || (table.kind !== "column" && table.kind !== "nested"), onClick: () => tableId && excludeOutliers(tableId, "rout", 1) },
              { label: "Find & exclude outliers (Grubbs, α = 0.05)", disabled: !table || (table.kind !== "column" && table.kind !== "nested"), onClick: () => tableId && excludeOutliers(tableId, "grubbs", 5) },
              { label: "Include all excluded values", disabled: !table || !table.excluded.length, onClick: () => tableId && includeAllValues(tableId) },
            ]}
          />
          <Tool
            icon={<ArrowDownUp size={17} />}
            title="Sort rows"
            disabled={!table}
            menu={[
              { label: "Sort by X / row title", onClick: () => runCommand("sort_x") },
              { label: "Sort by row title", onClick: () => runCommand("sort_title") },
              { label: "Reverse row order", onClick: () => runCommand("reverse_rows") },
            ]}
          />
          <Tool
            icon={<Rows3 size={17} />}
            title="Rows and columns"
            disabled={!table}
            menu={[
              { label: "Insert row above", onClick: () => runCommand("insert_row") },
              { label: "Delete selected rows", onClick: () => runCommand("delete_rows") },
              { label: "Add group / data set", onClick: () => runCommand("add_dataset") },
              { sep: true },
              { label: "Create series…", onClick: () => runCommand("create_series") },
            ]}
          />
        </Row2>
        <Row2>
          <Tool
            icon={<Sigma size={17} />}
            wide="Analyze"
            title="Analyze data (⇧⌘A)"
            disabled={!tableId}
            onClick={() => tableId && setDialog({ kind: "analyze", tableId })}
            menu={
              table
                ? ANALYSES.filter((a) => a.kinds.includes(table.kind)).flatMap((a, i, arr) => [
                    ...(i > 0 && arr[i - 1].category !== a.category ? [{ sep: true } as MenuItem] : []),
                    { label: a.label + "…", onClick: () => tableId && setDialog({ kind: "analyze", tableId, preset: a.type }) },
                  ])
                : []
            }
          />
          <Tool icon={<Spline size={17} />} title="Fit a curve (nonlinear regression)" disabled={!table || table.kind !== "xy"} onClick={() => tableId && setDialog({ kind: "analyze", tableId, preset: "nonlin" })} />
          <Tool icon={<Wand2 size={17} />} title="Transform data" disabled={!table || table.kind === "contingency" || table.kind === "survival"} onClick={() => tableId && setDialog({ kind: "transform", tableId })} />
        </Row2>
      </Group>
      {/* ---------------- Graph */}
      <Group title="Graph" disabled={!graph}>
        <Row2>
          <Tool icon={<SlidersHorizontal size={17} />} title="Format graph (⇧⌘F)" disabled={!graph} onClick={() => runCommand("format_graph")} />
          <Tool
            icon={<Ruler size={17} />}
            title="Format axes"
            disabled={!graph}
            onClick={() => runCommand("format_axes")}
            menu={[
              { label: "Y axis…", onClick: () => runCommand("format_axes") },
              { label: "X axis…", onClick: () => runCommand("format_xaxis") },
              { label: "Legend…", onClick: () => runCommand("format_legend") },
              { sep: true },
              { label: "Y axis numbers", disabled: true },
              ...NUMBER_FORMATS.map((n) => ({ label: `   ${n.label}`, checked: graph?.format.yAxis.numberFormat === n.value, onClick: () => setAxisNF("yAxis", n.value) })),
              ...(isCategory
                ? []
                : [
                    { sep: true as const },
                    { label: "X axis numbers", disabled: true },
                    ...NUMBER_FORMATS.map((n) => ({ label: `   ${n.label}`, checked: graph?.format.xAxis.numberFormat === n.value, onClick: () => setAxisNF("xAxis", n.value) })),
                  ]),
            ]}
          />
          <Tool
            icon={<CircleDot size={17} />}
            title="Show individual points / format data sets"
            disabled={!graph}
            active={!!fmt?.showPoints}
            onClick={() => setFmt({ showPoints: !fmt?.showPoints }, "pts")}
            menu={[
              { label: "Show individual points", checked: !!fmt?.showPoints, onClick: () => setFmt({ showPoints: !fmt?.showPoints }, "pts") },
              { label: "Format data sets…", onClick: () => runCommand("format_data") },
              { label: "Revert data sets to default style", onClick: () => runCommand("reset_styles") },
            ]}
          />
          <Tool
            icon={<Grid3x3 size={17} />}
            title="Error bars"
            disabled={!graph || graph.kind === "km"}
            menu={ERR.map((e) => ({ label: e.l, checked: fmt?.errorBar === e.v, onClick: () => setFmt({ errorBar: e.v }, "err") }))}
          />
        </Row2>
        <Row2>
          <Tool
            icon={<Wand2 size={17} />}
            title="Format like another graph or a style profile"
            disabled={!graph}
            menu={[
              ...(otherGraphs.length
                ? [
                    {
                      label: "Apply this graph's formatting to other graphs…",
                      onClick: () => gid && setDialog({ kind: "uniform", graphIds: [gid, ...otherGraphs.filter((g) => graph && formatCompatible(graph.kind, g.kind)).map((g) => g.id)], sourceId: gid }),
                    },
                    { sep: true },
                    ...otherGraphs.map((g) => ({ label: g.name, onClick: () => copyFormatFrom(g.id) })),
                  ]
                : [{ label: "No other graphs", disabled: true }]),
              { sep: true },
              ...(getSettings().graphProfiles.length
                ? getSettings().graphProfiles.map((pr) => ({ label: `Style profile: ${pr.name}`, onClick: () => gid && applyGraphPrefsToProject([gid], pr, `style profile “${pr.name}”`) }))
                : [{ label: "No style profiles yet (Settings ▸ Graph preferences)", disabled: true }]),
            ]}
          />
          <Tool
            icon={<BarChart3 size={17} />}
            title="Change graph type"
            disabled={!graph}
            menu={graphKinds.map((k) => ({ label: k.label, checked: graph?.kind === k.id, onClick: () => gid && changeGraphKind(gid, k.id as GraphKind) }))}
          />
          <Tool
            icon={<Palette size={17} />}
            title="Color scheme"
            disabled={!graph}
            menu={Object.entries(PALETTES).map(([id, p]) => ({ label: p.name, swatch: p.colors, checked: fmt?.palette === id, onClick: () => setFmt({ palette: id as PaletteId }, "pal") }))}
          />
        </Row2>
      </Group>
      {/* ---------------- Align */}
      <Group title="Align" disabled={!onLayout && ref?.type !== "shape"}>
        <Row2>
          <Tool
            icon={<AlignStartVertical size={17} />}
            title="Align (layouts)"
            disabled={!onLayout}
            menu={[
              { label: "Align left edges", onClick: () => runCommand("align_left") },
              { label: "Align horizontal centers", onClick: () => runCommand("align_hcenter") },
              { label: "Align right edges", onClick: () => runCommand("align_right") },
              { sep: true },
              { label: "Align top edges", onClick: () => runCommand("align_top") },
              { label: "Align vertical centers", onClick: () => runCommand("align_vcenter") },
              { label: "Align bottom edges", onClick: () => runCommand("align_bottom") },
              { sep: true },
              { label: "Distribute horizontally", onClick: () => runCommand("distribute_h") },
              { label: "Distribute vertically", onClick: () => runCommand("distribute_v") },
              { label: "Make same size", onClick: () => runCommand("same_size") },
              { label: "Center on page", onClick: () => runCommand("center_page") },
              { sep: true },
              { label: "Arrange all in grid", onClick: () => runCommand("auto_arrange") },
            ]}
          />
        </Row2>
        <Row2>
          <Tool
            icon={<BringToFront size={17} />}
            title="Bring to front / send to back"
            disabled={!onLayout && ref?.type !== "shape"}
            menu={[
              { label: "Bring to front", onClick: () => orderShape(true) || runCommand("bring_front") },
              { label: "Send to back", onClick: () => orderShape(false) || runCommand("send_back") },
            ]}
          />
        </Row2>
      </Group>
      {/* ---------------- Annotate */}
      <Group title="Annotate" split disabled={!graph}>
        <Sub>
        <Row2>
          <Tool
            icon={<MoveRight size={17} />}
            title="Draw a line or arrow"
            disabled={!graph}
            active={gsel.drawTool === "line" || gsel.drawTool === "arrow" || gsel.drawTool === "doubleArrow"}
            onClick={() => draw("arrow")}
            menu={[
              { label: "Line", onClick: () => draw("line") },
              { label: "Arrow", onClick: () => draw("arrow") },
              { label: "Double-headed arrow", onClick: () => draw("doubleArrow") },
            ]}
          />
          <Tool
            icon={<Asterisk size={17} />}
            title="Significance brackets"
            disabled={!graph || !isCategory}
            onClick={() => gid && addPValueBrackets(gid)}
            menu={[
              { label: "Add P values from results", onClick: () => gid && addPValueBrackets(gid) },
              { label: "Significant comparisons only", onClick: () => gid && addPValueBrackets(gid, true) },
              { label: "Remove all brackets", disabled: !graph?.brackets.length, onClick: () => gid && removeAllBrackets(gid) },
              { sep: true },
              { label: "Asterisks (*, **, ns)", checked: fmt?.pLabelStyle === "stars", onClick: () => (setFmt({ pLabelStyle: "stars" }, "pls"), gid && relabelBrackets(gid)) },
              { label: "P values, 2 significant digits (P = 0.89)", checked: fmt?.pLabelStyle === "exact", onClick: () => (setFmt({ pLabelStyle: "exact" }, "pls"), gid && relabelBrackets(gid)) },
              { label: "P values, 4 decimals (P = 0.8896)", checked: fmt?.pLabelStyle === "exact4", onClick: () => (setFmt({ pLabelStyle: "exact4" }, "pls"), gid && relabelBrackets(gid)) },
              { sep: true },
              { label: "Bracket line style…", disabled: !graph?.brackets.length, onClick: () => graph?.brackets[0] && toGraph(() => gsel.set(gid!, { type: "bracket", id: graph.brackets[0].id })) },
            ]}
          />
        </Row2>
        <Row2>
          <Tool
            icon={<Square size={17} />}
            title="Draw a rectangle or ellipse"
            disabled={!graph}
            active={gsel.drawTool === "rect" || gsel.drawTool === "ellipse"}
            onClick={() => draw("rect")}
            menu={[
              { label: "Rectangle", onClick: () => draw("rect") },
              { label: "Ellipse", onClick: () => draw("ellipse") },
            ]}
          />
          <Tool
            icon={<Minus size={17} />}
            title="Add a reference line"
            disabled={!graph}
            menu={[
              { label: "Horizontal line (at a Y value)", onClick: () => addRefLine("yAxis") },
              { label: "Vertical line (at an X value)", disabled: isCategory, onClick: () => addRefLine("xAxis") },
            ]}
          />
        </Row2>
      </Sub>
        <Sub>
        <Row2>
          <Tool icon={<Info size={17} />} title="Insert project info (name, date, experimenter…)" disabled={!graph} menu={infoItems} />
          <Tool
            icon={<Omega size={17} />}
            title="Insert a Greek letter or symbol"
            menu={(close) => (
              <div className="grid w-[262px] grid-cols-10 gap-[2px] rounded-md border border-[#b7c3d1] bg-white p-1.5 shadow-xl">
                {SYMBOLS.map((c) => (
                  <button key={c} className="h-6 rounded text-[14px] hover:bg-[#dbe9fb]" onMouseDown={keepFocus} onClick={() => (close(), writeText("insert", c))} title={c}>
                    {c}
                  </button>
                ))}
              </div>
            )}
          />
        </Row2>
        <Row2>
          <Tool icon={<Type size={17} />} title="Add text to the graph (⌥⌘X)" disabled={!graph} onClick={() => addText(false)} />
          <Tool icon={<SquareDashed size={17} />} title="Add text in a box" disabled={!graph} onClick={() => addText(true)} />
        </Row2>
      </Sub>
      </Group>
      {/* ---------------- Font */}
      <Group title="Font" disabled={!textOn}>
        <Row2>
          <select className="rb-select w-[58px]" disabled={!textOn} value={tp ? String(Math.round(tp.size * 10) / 10) : "12"} onChange={(e) => setText?.({ size: Number(e.target.value) })} title={`Font size of ${textWhat}`}>
            {[...new Set([...SIZES, ...(tp ? [Math.round(tp.size * 10) / 10] : [])])]
              .sort((a, b) => a - b)
              .map((s) => (
                <option key={s} value={String(s)}>
                  {s}
                </option>
              ))}
          </select>
          <select className="rb-select w-[128px]" disabled={!textOn} value={tp?.family ?? "Arial"} onChange={(e) => setText?.({ family: e.target.value })} title={`Font of ${textWhat}`}>
            {FONTS.map((f) => (
              <option key={f}>{f}</option>
            ))}
          </select>
          <div className={`flex items-center ${!textOn || tp?.color === undefined ? "pointer-events-none opacity-40" : ""}`} title={`Text color of ${textWhat}`}>
            <ColorButton value={textColor} onChange={(c) => setText?.({ color: c })} size={18} />
          </div>
        </Row2>
        <Row2>
          <Tool icon={<AArrowUp size={17} />} title="Larger text" disabled={!textOn} onClick={() => tp && setText?.({ size: Math.min(96, Math.round(tp.size) + 1) })} />
          <Tool icon={<AArrowDown size={17} />} title="Smaller text" disabled={!textOn} onClick={() => tp && setText?.({ size: Math.max(4, Math.round(tp.size) - 1) })} />
          <Tool icon={<Bold size={17} />} title="Bold" disabled={tp?.bold === undefined} active={!!tp?.bold} onClick={() => setText?.({ bold: !tp?.bold })} />
          <Tool icon={<Italic size={17} />} title="Italic" disabled={tp?.italic === undefined} active={!!tp?.italic} onClick={() => setText?.({ italic: !tp?.italic })} />
          <Tool icon={<Underline size={17} />} title="Underline (text boxes)" disabled={tp?.underline === undefined} active={!!tp?.underline} onClick={() => setText?.({ underline: !tp?.underline })} />
          <Tool icon={<Superscript size={17} />} title="Superscript — wraps the selected characters in ^{…}" onClick={() => writeText("sup")} />
          <Tool icon={<Subscript size={17} />} title="Subscript — wraps the selected characters in _{…}" onClick={() => writeText("sub")} />
          <Tool icon={<RotateCcw size={17} />} title="Rotate text box left" disabled={tp?.rotate === undefined} onClick={() => setText?.({ rotate: (((tp?.rotate ?? 0) - 90 + 180) % 360 + 360) % 360 - 180 })} />
          <Tool icon={<RotateCw size={17} />} title="Rotate text box right" disabled={tp?.rotate === undefined} onClick={() => setText?.({ rotate: (((tp?.rotate ?? 0) + 90 + 180) % 360 + 360) % 360 - 180 })} />
          <Tool
            icon={tp?.anchor === "start" ? <AlignLeft size={17} /> : tp?.anchor === "end" ? <AlignRight size={17} /> : <AlignCenter size={17} />}
            title="Text alignment"
            disabled={tp?.anchor === undefined}
            menu={[
              { label: "Left", checked: tp?.anchor === "start", onClick: () => setText?.({ anchor: "start" }) },
              { label: "Center", checked: tp?.anchor === "middle", onClick: () => setText?.({ anchor: "middle" }) },
              { label: "Right", checked: tp?.anchor === "end", onClick: () => setText?.({ anchor: "end" }) },
            ]}
          />
        </Row2>
      </Group>
      {/* ---------------- Share */}
      <Group title="Share">
        <Row2>
          <Tool
            icon={<FileImage size={20} />}
            title="Export graph or layout (PNG 600 dpi)"
            disabled={!canExport && !table}
            onClick={() => (canExport ? exportCurrent("png") : table && exportTable(table, "xlsx"))}
            menu={[
              { label: "PNG (600 dpi)…", disabled: !canExport, onClick: () => exportCurrent("png") },
              { label: "PDF (vector)…", disabled: !canExport, onClick: () => exportCurrent("pdf") },
              { label: "SVG (vector)…", disabled: !canExport, onClick: () => exportCurrent("svg") },
              { label: "TIFF, journal sizes, PowerPoint, Word…", disabled: !canExport, onClick: () => runCommand("export_options") },
              { sep: true },
              { label: "Data table as CSV…", disabled: !table, onClick: () => table && exportTable(table, "csv") },
              { label: "Data table as Excel…", disabled: !table, onClick: () => table && exportTable(table, "xlsx") },
              { label: "Data table in long format (for R)…", disabled: !table, onClick: () => table && exportTable(table, "csv", { long: true }) },
              { sep: true },
              { label: "All graphs as PNG…", onClick: () => exportAllGraphs("png") },
              { label: "All graphs as PDF…", onClick: () => exportAllGraphs("pdf") },
              { label: "All graphs as SVG…", onClick: () => exportAllGraphs("svg") },
              { label: "Whole project as one Excel workbook…", onClick: () => runCommand("export_workbook") },
              { sep: true },
              { label: "Methods paragraph for a paper…", onClick: () => runCommand("tool_methods") },
            ]}
          />
        </Row2>
      </Group>
      {/* ---------------- Help */}
      <Group title="Help">
        <Row2>
          <Tool icon={<BookOpen size={17} />} title="Welcome & tutorial data sets" onClick={() => setDialog({ kind: "welcome" })} />
          <Tool icon={<Compass size={17} />} title="Which test should I use? Answer a few questions to find the right analysis" onClick={() => runCommand("tool_guide")} />
        </Row2>
        <Row2>
          <Tool icon={<Keyboard size={17} />} title="Keyboard shortcuts" onClick={() => setDialog({ kind: "shortcuts" })} />
          <Tool icon={<Settings size={17} />} title="Settings (⌘,) — theme, interface size, defaults for new graphs" onClick={() => setDialog({ kind: "settings" })} />
        </Row2>
      </Group>

      <div className="ml-auto flex items-center px-2">
        <Tool icon={<PanelRight size={18} />} title="Show / hide the format inspector" active={inspectorOpen} onClick={() => setInspectorOpen(!inspectorOpen)} />
      </div>
    </div>
  );

  function addRefLine(which: "xAxis" | "yAxis") {
    if (!gid || !fmt) return;
    const a = fmt[which];
    const value = a.scale === "linear" ? 0 : 1;
    ed.setAxis(which, { refLines: [...a.refLines, { id: uid("rl"), value, color: "#666666", width: 1, dash: "dash", label: "" }] });
    toGraph(() => gsel.set(gid, { type: "axis", axis: which === "xAxis" ? "x" : "y" }));
    notify("Reference line added — set its value in the axis dialog (Reference lines).");
  }
}

function runCommandPaste(transpose: boolean) {
  if (transpose) return runCommand("paste_transpose");
  runCommand("paste_plain");
}

/** Copy the current graph or layout to the clipboard (vector PDF + SVG + PNG). */
async function copyPicture() {
  const { copyGraphics } = await import("../lib/actions");
  await copyGraphics();
}
