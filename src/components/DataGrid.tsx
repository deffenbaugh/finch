import React from "react";
import { Plus, Minus, Link2, Trash2, Sigma, Workflow, ZoomIn, ZoomOut } from "lucide-react";
import type { DataTable } from "../types";
import { useStore, findTable } from "../store/project";
import { letter, newDataSet, subcolumnCount, TABLE_KIND_LABEL } from "../lib/factory";
import { exKey, normalizeShape, pruneOutOfShapeKeys } from "../lib/tableData";
import { parseNumberLoose } from "../lib/io";
import { isComposingKey, isModalOpen, isTextTarget, NumberInput, TableIcon } from "./common";
import { isTauri as isTauriApp } from "@tauri-apps/api/core";
import { registerPendingEdit } from "../lib/editing";
import { confirmAsk, confirmDeleteDataset, linkTableToFile, moveDataset, notify, reloadLinkedTable, remapTableReferences, unlinkTable } from "../lib/actions";
import { shortPath } from "../lib/templates";
import { useReorder } from "./reorder";
import { MenuButton } from "./Ribbon";
import { applyHeadingRow, copyWithHeadings, detectHeaderRow, edgeOfData, fillRightBlock, isRejectedNumber, pasteBlock, tabMove } from "../lib/gridOps";
import { openFindReplace } from "./DataIoHost";
import { stepLabel } from "../lib/derived";

/** The "text is not a number" toast is shown once per session. */
let rejectedToastShown = false;
import { evaluateTable, previewFormula, remapFormulaKeys, rewriteFormulaRefs, shiftFormulaRows, suggestions } from "../lib/formulas";

type ColDesc = { kind: "title" } | { kind: "x" } | { kind: "y"; ds: number; sub: number };
interface Rect {
  r0: number;
  c0: number;
  r1: number;
  c1: number;
}

const norm = (s: Rect) => ({ rMin: Math.min(s.r0, s.r1), rMax: Math.max(s.r0, s.r1), cMin: Math.min(s.c0, s.c1), cMax: Math.max(s.c0, s.c1) });

function columnsFor(t: DataTable): ColDesc[] {
  const cols: ColDesc[] = [{ kind: "title" }];
  if (t.kind === "xy" || t.kind === "survival") cols.push({ kind: "x" });
  const nSub = subcolumnCount(t);
  t.datasets.forEach((_, ds) => {
    for (let sub = 0; sub < nSub; sub++) cols.push({ kind: "y", ds, sub });
  });
  return cols;
}

function subLabel(t: DataTable, ds: number, sub: number): string {
  const L = letter(ds);
  if (t.entryMode === "meanSdN") return ["Mean", "SD", "N"][sub];
  if (t.entryMode === "meanSemN") return ["Mean", "SEM", "N"][sub];
  if (subcolumnCount(t) === 1) return t.kind === "survival" ? "1=event 0=cens." : t.kind === "contingency" ? "" : `${L}`;
  // the group letter and name are already in the heading above: just number the subcolumns
  return String(sub + 1);
}

/** Tooltip for a subcolumn heading: its full name, as used in CSV templates. */
function subTitle(t: DataTable, ds: number, sub: number): string | undefined {
  if (t.entryMode !== "replicates" || subcolumnCount(t) === 1) return undefined;
  const L = letter(ds);
  return t.kind === "nested" ? `${L}:${sub + 1} (subject ${sub + 1} of ${L})` : `${L}:Y${sub + 1} (replicate ${sub + 1} of ${L})`;
}

function fmtCell(v: number | null): string {
  if (v == null) return "";
  return String(Number(v.toPrecision(12)));
}

// ------------------------------------------------------------------ paste and number parsing (pure, tested)

/** Split delimited text into rows of fields; fields that start with a quote may contain the delimiter, newlines and "" escapes. */
function splitDelimited(text: string, delim: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let f = "";
  let inQ = false;
  let atStart = true; // only whitespace seen in this field so far
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQ) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          f += '"';
          i++;
        } else inQ = false;
      } else f += ch;
      continue;
    }
    if (ch === '"' && atStart) {
      inQ = true;
      atStart = false;
      f = "";
    } else if (ch === delim) {
      row.push(f);
      f = "";
      atStart = true;
    } else if (ch === "\n") {
      row.push(f);
      rows.push(row);
      row = [];
      f = "";
      atStart = true;
    } else {
      f += ch;
      if (ch !== " ") atStart = false;
    }
  }
  row.push(f);
  rows.push(row);
  return rows;
}

const THOUSANDS = /^[+-]?[1-9]\d{0,2}(,\d{3})+(\.\d+)?$/;
const DECIMAL_COMMA = /^[+-]?\d+,\d+$/;
const DOT_THOUSANDS_DECIMAL_COMMA = /^[+-]?[1-9]\d{0,2}(\.\d{3})+,\d+$/;

/** True when the pasted / typed block uses decimal commas ("1,5", "0,25", "1.234,5"), so "2,500" there means 2.5. */
export function detectDecimalComma(block: string[][]): boolean {
  return block.some((row) => row.some((c) => {
    const t = c.trim();
    return DOT_THOUSANDS_DECIMAL_COMMA.test(t) || (DECIMAL_COMMA.test(t) && !THOUSANDS.test(t));
  }));
}

/**
 * Turn clipboard text into a block of cells.
 * - Text with tabs is tab-separated (Excel, Numbers, Sheets).
 * - Otherwise commas split cells only when the text really is CSV: quoted fields, or
 *   several lines with the same number of commas. "WT, treated" stays one cell, and so
 *   does a number with thousands separators ("1,234,567"). A single line pasted into
 *   a title cell is never split.
 * - The trailing line break that spreadsheets add does not create an empty extra row.
 */
export function parseClipboardGrid(text: string, opts: { intoTitle?: boolean } = {}): string[][] {
  let s = text.replace(/\r\n?/g, "\n");
  if (s.endsWith("\n")) s = s.slice(0, -1);
  if (s.includes("\t")) return splitDelimited(s, "\t");
  const lines = s.split("\n");
  if (!s.includes(",")) return lines.map((l) => [l]);
  if (lines.length === 1) {
    if (opts.intoTitle) return [[s]];
    if (/"/.test(s)) return splitDelimited(s, ",");
    // a list of plain numbers ("1.5,2.5,3"), unless the whole line is one number ("1,234,567", "0,5")
    const parts = s.split(",");
    if (parseNumberLoose(s) === null && parts.every((p) => p.trim() !== "" && Number.isFinite(Number(p.trim())))) return [parts];
    return [[s]];
  }
  const nonEmpty = lines.filter((l) => l.trim() !== "");
  const decimalCommaColumn = nonEmpty.every((l) => DECIMAL_COMMA.test(l.trim()) || DOT_THOUSANDS_DECIMAL_COMMA.test(l.trim()));
  const commas = (l: string) => splitDelimited(l, ",")[0].length - 1;
  const consistent = nonEmpty.length >= 2 && commas(nonEmpty[0]) >= 1 && nonEmpty.every((l) => commas(l) === commas(nonEmpty[0]));
  const quoted = /(^|,)\s*"/m.test(s);
  if (!decimalCommaColumn && (quoted || consistent)) return splitDelimited(s, ",");
  return lines.map((l) => [l]);
}

/** Grid row height in px (matches .grid-cell in index.css). */
const ROW_H = 22;
/** Tables with more rows than this draw only the rows near the visible part. */
const WINDOW_FROM = 150;
const GRID_ZOOM_MIN = 0.5;
const GRID_ZOOM_MAX = 3;
function readGridZoom(): number {
  try {
    const v = Number(localStorage.getItem("finch.gridZoom"));
    return Number.isFinite(v) && v >= GRID_ZOOM_MIN && v <= GRID_ZOOM_MAX ? v : 1;
  } catch {
    return 1;
  }
}
/** Rows drawn above and below the visible part. */
const ROW_MARGIN = 40;

export function DataGrid({ table: t }: { table: DataTable }) {
  const apply = useStore((s) => s.apply);
  /** Linked tables take their values from the file; returns true (and explains) when an edit is blocked. */
  const lockedNotice = () => {
    if (t.derived) {
      notify(`“${t.name}” is calculated from another table. Edit that table (this one follows), change the steps, or click “Make independent” to edit here.`);
      return true;
    }
    if (!t.link) return false;
    notify(`“${t.name}” is linked to ${t.link.path.split("/").pop()}. Edit that file (Finch updates when you save it), or click Unlink to edit here.`);
    return true;
  };
  const setDialog = useStore((s) => s.setDialog);
  const cols = React.useMemo(() => columnsFor(t), [t]);
  const firstY = cols.findIndex((c) => c.kind === "y");
  const nSub = subcolumnCount(t);
  const displayRows = Math.max(t.nRows + 25, 40);
  const [sel, setSel] = React.useState<Rect>({ r0: 0, c0: firstY, r1: 0, c1: firstY });
  // Open editors remember their table, so text still being typed is saved to the right
  // table even when the sheet changes. The refs mirror the state synchronously.
  /** orig: the text the editor opened with; leaving it unchanged writes nothing. */
  type CellEdit = { tableId: string; r: number; c: number; text: string; typed?: boolean; orig?: string };
  type HeaderEdit = { tableId: string; ds: number | "x" | "rows"; text: string };
  const [editing, setEditingState] = React.useState<CellEdit | null>(null);
  const editingRef = React.useRef<CellEdit | null>(null);
  const setEditing = (e: (Omit<CellEdit, "tableId"> & { tableId?: string }) | null) => {
    const v = e ? { ...e, tableId: e.tableId ?? t.id } : null;
    editingRef.current = v;
    setEditingState(v);
  };
  const [menu, setMenu] = React.useState<{ x: number; y: number } | null>(null);
  /** Text typed or pasted into number cells that could not be read as a number (cell left blank): "tableId|ds:sub:row" → text. */
  const [rejected, setRejected] = React.useState<Map<string, string>>(() => new Map());
  /** Set while "Copy with titles" runs the copy command. */
  const copyHeadingsRef = React.useRef(false);
  const [headerEdit, setHeaderEditState] = React.useState<HeaderEdit | null>(null);
  const headerRef = React.useRef<HeaderEdit | null>(null);
  const setHeaderEdit = (h: { ds: number | "x" | "rows"; text: string } | null) => {
    const v = h ? { ...h, tableId: t.id } : null;
    headerRef.current = v;
    setHeaderEditState(v);
  };
  const containerRef = React.useRef<HTMLDivElement>(null);
  /** Hidden, selected textarea that owns keyboard focus so native ⌘C / ⌘V / Edit-menu clipboard always works. */
  const clipRef = React.useRef<HTMLTextAreaElement>(null);
  /** A click in a text box (a column title being renamed) must leave the focus there, so it can place the cursor. */
  const isTextField = (el: EventTarget) => el instanceof HTMLElement && !!el.closest("input, textarea, select");
  const focusGrid = () => {
    const ta = clipRef.current;
    if (!ta) return;
    ta.focus({ preventScroll: true });
    ta.select();
  };
  const scrollRef = React.useRef<HTMLDivElement>(null);

  /** Commit any open cell / header editor (to the table it was opened on). */
  const flushRef = React.useRef<() => boolean>(() => false);
  // Save, Quit, Open… call commitPendingEdits(); leaving the grid commits too.
  React.useEffect(() => {
    const unregister = registerPendingEdit(() => {
      const hadFocus = !!containerRef.current?.contains(document.activeElement);
      if (flushRef.current() && hadFocus) requestAnimationFrame(focusGrid);
    });
    return () => {
      unregister();
      flushRef.current();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  React.useEffect(() => {
    flushRef.current(); // switching sheets commits what was being typed in the previous one
    setSel({ r0: 0, c0: firstY, r1: 0, c1: firstY });
    setEditing(null);
    setHeaderEdit(null);
    focusGrid();
  }, [t.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const keyAt = (r: number, c: number): string | null => {
    const cd = cols[c];
    if (!cd || cd.kind === "title") return null;
    return cd.kind === "x" ? exKey(-1, 0, r) : exKey(cd.ds, cd.sub, r);
  };
  const formulaAt = (r: number, c: number) => {
    const k = keyAt(r, c);
    return k ? t.formulas?.[k] : undefined;
  };
  const formulaResults = React.useMemo(() => (t.formulas && Object.keys(t.formulas).length ? evaluateTable(t) : null), [t]);
  /** Displayed text (formula cells show their result, or an error code). */
  const cellText = (r: number, c: number): string => {
    const cd = cols[c];
    if (!cd) return "";
    if (cd.kind === "title") return t.rowTitles[r] ?? "";
    const k = keyAt(r, c)!;
    const fr = formulaResults?.get(k);
    if (fr?.error) return fr.error;
    if (fr && fr.value != null) return fmtCell(Number(fr.value.toPrecision(8)));
    if (cd.kind === "x") return fmtCell(t.x[r] ?? null);
    return fmtCell(t.datasets[cd.ds]?.values[cd.sub]?.[r] ?? null);
  };
  /** Text shown when a cell is opened for editing (the formula itself, if any). */
  const editText = (r: number, c: number) => formulaAt(r, c) ?? cellText(r, c);

  /** Excel-style fill down: copy the top cell's formula (or value) to the rest of the selection. */
  const fillDown = () => {
    const { rMin, rMax, cMin, cMax } = norm(sel);
    if (rMax === rMin) return;
    const block: string[][] = [];
    for (let r = rMin + 1; r <= rMax; r++) {
      const row: string[] = [];
      for (let c = cMin; c <= cMax; c++) {
        const f = formulaAt(rMin, c);
        row.push(f ? shiftFormulaRows(f, r - rMin) : cellText(rMin, c));
      }
      block.push(row);
    }
    writeBlock(rMin + 1, cMin, block);
  };
  /** Fill right: copy each row's leftmost selected cell (value or formula) into the rest of the selection. */
  const fillRight = () => {
    const { rMin, rMax, cMin, cMax } = norm(sel);
    if (cMax === cMin) return;
    const left = Array.from({ length: rMax - rMin + 1 }, (_, i) => editText(rMin + i, cMin));
    writeBlock(rMin, cMin + 1, fillRightBlock(left, cMax - cMin));
  };
  const excluded = (r: number, c: number) => {
    const cd = cols[c];
    if (!cd || cd.kind === "title") return false;
    return t.excluded.includes(cd.kind === "x" ? exKey(-1, 0, r) : exKey(cd.ds, cd.sub, r));
  };

  /** Write a block of text values starting at (r, c); grows rows and data sets as needed. */
  const writeBlock = (r0: number, c0: number, block: string[][], key?: string) => writeBlockTo(t.id, r0, c0, block, key);
  const writeBlockTo = (tableId: string, r0: number, c0: number, block: string[][], key?: string) => {
    if (tableId === t.id ? lockedNotice() : (() => { const o = findTable(useStore.getState().project, tableId); return o?.link || o?.derived; })()) return;
    const decimalComma = detectDecimalComma(block);
    // remember text that can't be a number, so the cell shows it (highlighted) instead of silently going blank
    const target = findTable(useStore.getState().project, tableId);
    if (target) {
      const tc = columnsFor(target);
      const tfy = tc.findIndex((c) => c.kind === "y");
      const ns0 = subcolumnCount(target);
      const next = new Map(rejected);
      let newly = 0;
      block.forEach((row, i) =>
        row.forEach((text, j) => {
          const c = c0 + j;
          const r = r0 + i;
          const cd: ColDesc | undefined = tc[c] ?? (c >= tfy ? { kind: "y", ds: Math.floor((c - tfy) / ns0), sub: (c - tfy) % ns0 } : undefined);
          if (!cd || cd.kind === "title") return;
          const k = `${tableId}|${cd.kind === "x" ? exKey(-1, 0, r) : exKey(cd.ds, cd.sub, r)}`;
          if (isRejectedNumber(text, decimalComma)) {
            next.set(k, text.trim());
            newly++;
          } else next.delete(k);
        }),
      );
      if (newly || next.size !== rejected.size) setRejected(next);
      if (newly && !rejectedToastShown) {
        rejectedToastShown = true;
        notify(`Only numbers can go in this cell: “${[...next.values()].pop()}” was left blank (highlighted in orange). Row labels go in the first column.`);
      }
    }
    apply((d) => {
      const tt = d.tables.find((x) => x.id === tableId);
      if (!tt) return;
      const ns = subcolumnCount(tt);
      const baseCols = columnsFor(tt);
      const fy = baseCols.findIndex((c) => c.kind === "y");
      block.forEach((row, i) =>
        row.forEach((text, j) => {
          const r = r0 + i;
          const c = c0 + j;
          let cd: ColDesc | undefined = baseCols[c];
          if (!cd && c >= fy) {
            const idx = c - fy;
            const ds = Math.floor(idx / ns);
            while (tt.datasets.length <= ds) tt.datasets.push(newDataSet(`Data Set-${letter(tt.datasets.length)}`, ns, tt.nRows));
            cd = { kind: "y", ds, sub: idx % ns };
          }
          if (!cd) return;
          if (r >= tt.nRows) tt.nRows = r + 1;
          normalizeShape(tt);
          if (cd.kind === "title") {
            tt.rowTitles[r] = text;
            return;
          }
          const fk = cd.kind === "x" ? exKey(-1, 0, r) : exKey(cd.ds, cd.sub, r);
          const isFormula = /^=.+/.test(text.trim());
          if (isFormula) tt.formulas = { ...(tt.formulas ?? {}), [fk]: text.trim() };
          else if (tt.formulas?.[fk] !== undefined) {
            const { [fk]: _gone, ...rest } = tt.formulas;
            tt.formulas = rest;
          }
          const v = isFormula ? null : parseNumberLoose(text, { decimalComma });
          if (cd.kind === "x") tt.x[r] = v;
          else tt.datasets[cd.ds].values[cd.sub][r] = v;
        }),
      );
      normalizeShape(tt);
    }, key);
  };

  const clearSelection = () => {
    const { rMin, rMax, cMin, cMax } = norm(sel);
    writeBlock(
      rMin,
      cMin,
      Array.from({ length: rMax - rMin + 1 }, () => new Array(cMax - cMin + 1).fill("")),
    );
  };

  const toggleExclude = (exclude?: boolean) => {
    const { rMin, rMax, cMin, cMax } = norm(sel);
    apply((d) => {
      const tt = d.tables.find((x) => x.id === t.id)!;
      const set = new Set(tt.excluded);
      let anyIncluded = false;
      const keys: string[] = [];
      for (let r = rMin; r <= rMax; r++)
        for (let c = cMin; c <= cMax; c++) {
          const cd = cols[c];
          if (!cd || cd.kind === "title") continue;
          const k = cd.kind === "x" ? exKey(-1, 0, r) : exKey(cd.ds, cd.sub, r);
          keys.push(k);
          if (!set.has(k)) anyIncluded = true;
        }
      const doExclude = exclude ?? anyIncluded;
      keys.forEach((k) => (doExclude ? set.add(k) : set.delete(k)));
      tt.excluded = [...set];
    });
  };

  const shiftRows = (at: number, count: number) => {
    if (lockedNotice()) return;
    apply((d) => {
      const tt = d.tables.find((x) => x.id === t.id)!;
      normalizeShape(tt);
      const oldRows = tt.nRows;
      // deleting past the last row only removes the rows that exist
      if (count < 0) count = -Math.min(-count, Math.max(0, tt.nRows - at));
      if (count === 0) return;
      const ins = <T,>(arr: T[], fill: T) => (count > 0 ? arr.splice(at, 0, ...new Array(count).fill(fill)) : arr.splice(at, -count));
      ins(tt.x, null);
      ins(tt.rowTitles, "");
      tt.datasets.forEach((ds) => ds.values.forEach((col) => ins(col, null)));
      tt.nRows = Math.max(1, tt.nRows + count);
      tt.excluded = tt.excluded
        .map((k) => {
          const [a, b, r] = k.split(":").map(Number);
          if (r < at) return k;
          if (count < 0 && r < at - count) return null;
          return exKey(a, b, r + count);
        })
        .filter((k): k is string => !!k);
      remapFormulaKeys(tt, (a, b, r) => (r < at ? exKey(a, b, r) : count < 0 && r < at - count ? null : exKey(a, b, r + count)));
      const rowMap = (r: number) => (r < at ? r : count < 0 && r < at - count ? null : r + count);
      rewriteFormulaRefs(tt, { row: rowMap, oldRows });
      remapTableReferences(d, tt.id, { row: rowMap });
      normalizeShape(tt);
    });
  };

  const move = (dr: number, dc: number, extend = false) => {
    setSel((s) => {
      const r = Math.max(0, Math.min(displayRows - 1, s.r1 + dr));
      const c = Math.max(0, Math.min(cols.length - 1, s.c1 + dc));
      return extend ? { ...s, r1: r, c1: c } : { r0: r, c0: c, r1: r, c1: c };
    });
  };

  /** Write the open cell editor's text (once) and close it. Returns true if there was one. */
  const flushCell = () => {
    const ed = editingRef.current;
    if (!ed) return false;
    editingRef.current = null;
    // opened and left without a change: write nothing (no rounding to the shown digits, no undo step)
    if (ed.orig === undefined || ed.text !== ed.orig) writeBlockTo(ed.tableId, ed.r, ed.c, [[ed.text]]);
    setEditingState(null);
    return true;
  };
  const commitEdit = (then?: () => void) => {
    flushCell();
    then?.();
    if (!isModalOpen()) focusGrid(); // a dialog that just opened keeps the focus
  };

  // Clipboard via DOM events: works with ⌘C/⌘V and the Edit menu alike
  React.useEffect(() => {
    const active = () => !!clipRef.current && document.activeElement === clipRef.current && !editing;
    const onCopy = (e: ClipboardEvent) => {
      if (!active()) return;
      const { rMin, rMax, cMin, cMax } = norm(sel);
      const lines: string[] = [];
      for (let r = rMin; r <= rMax; r++) {
        const cells: string[] = [];
        for (let c = cMin; c <= cMax; c++) cells.push(cellText(r, c));
        lines.push(cells.join("\t"));
      }
      const withHeads = copyHeadingsRef.current;
      copyHeadingsRef.current = false;
      e.clipboardData?.setData("text/plain", withHeads ? copyWithHeadings(t, { rMin, rMax, cMin, cMax }, cellText) : lines.join("\n"));
      e.preventDefault();
    };
    const onCut = (e: ClipboardEvent) => {
      if (!active()) return;
      onCopy(e);
      clearSelection();
    };
    const onPaste = (e: ClipboardEvent) => {
      if (!active()) return;
      const text = e.clipboardData?.getData("text/plain") ?? "";
      if (!text) return;
      e.preventDefault();
      pasteRows(parseClipboardGrid(text, { intoTitle: cols[norm(sel).cMin]?.kind === "title" }));
    };
    document.addEventListener("copy", onCopy);
    document.addEventListener("cut", onCut);
    document.addEventListener("paste", onPaste);
    return () => {
      document.removeEventListener("copy", onCopy);
      document.removeEventListener("cut", onCut);
      document.removeEventListener("paste", onPaste);
    };
  });

  // Mirror the selection as TSV in the hidden textarea (so native copy has a real text selection)
  React.useEffect(() => {
    const ta = clipRef.current;
    if (!ta) return;
    const { rMin, rMax, cMin, cMax } = norm(sel);
    const lines: string[] = [];
    for (let r = rMin; r <= Math.min(rMax, rMin + 2000); r++) {
      const cells: string[] = [];
      for (let c = cMin; c <= cMax; c++) cells.push(cellText(r, c));
      lines.push(cells.join("\t"));
    }
    ta.value = lines.join("\n") || " ";
    if (document.activeElement === ta) ta.select();
  });

  // Long tables: draw only the rows near the visible part (plus a margin); spacer rows keep the scroll height.
  const [view, setView] = React.useState({ top: 0, height: 900 });
  // zoom of the grid (pinch, ⌘+ / ⌘-, or the buttons above it); remembered on this Mac for every table
  const [zoom, setZoomState] = React.useState(() => readGridZoom());
  const setZoom = (f: (z: number) => number) =>
    setZoomState((z) => {
      const v = Math.max(GRID_ZOOM_MIN, Math.min(GRID_ZOOM_MAX, Math.round(f(z) * 100) / 100));
      try {
        localStorage.setItem("finch.gridZoom", String(v));
      } catch {
        /* ignore */
      }
      return v;
    });
  const rowH = ROW_H * zoom;
  React.useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    let factor = 1;
    let frame = 0;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      factor *= Math.exp(-e.deltaY * 0.01);
      frame ||= requestAnimationFrame(() => {
        const f = factor;
        factor = 1;
        frame = 0;
        setZoom((z) => z * f);
      });
    };
    const onCmd = (e: Event) => {
      const c = (e as CustomEvent<string>).detail;
      if (c === "zoomIn") setZoom((z) => Math.round(z * 10 + 1) / 10);
      if (c === "zoomOut") setZoom((z) => Math.round(z * 10 - 1) / 10);
      if (c === "zoomActual") setZoom(() => 1);
    };
    el.addEventListener("wheel", wheel, { passive: false });
    window.addEventListener("sp-command", onCmd);
    return () => {
      el.removeEventListener("wheel", wheel);
      window.removeEventListener("sp-command", onCmd);
      cancelAnimationFrame(frame);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  React.useEffect(() => onGridScroll(), [zoom]); // eslint-disable-line react-hooks/exhaustive-deps
  const viewFrame = React.useRef(0);
  const onGridScroll = () => {
    if (viewFrame.current) return;
    viewFrame.current = requestAnimationFrame(() => {
      viewFrame.current = 0;
      const el = scrollRef.current;
      if (el) setView((v) => (v.top === el.scrollTop && v.height === el.clientHeight ? v : { top: el.scrollTop, height: el.clientHeight }));
    });
  };
  React.useEffect(() => () => cancelAnimationFrame(viewFrame.current), []);
  const windowed = displayRows > WINDOW_FROM;
  const firstRow = windowed ? Math.max(0, Math.floor(view.top / rowH) - ROW_MARGIN) : 0;
  const lastRow = windowed ? Math.min(displayRows, Math.ceil((view.top + view.height) / rowH) + ROW_MARGIN) : displayRows;

  // Keep the focused cell visible
  React.useEffect(() => {
    const box = scrollRef.current;
    const el = box?.querySelector(`[data-cell="${sel.r1}-${sel.c1}"]`) as HTMLElement | null;
    if (el) el.scrollIntoView({ block: "nearest", inline: "nearest" });
    else if (box) {
      // a row that is not drawn yet (e.g. ⌘↓ to the end of a long table): scroll to it first
      const y = sel.r1 * rowH;
      if (y < box.scrollTop || y > box.scrollTop + box.clientHeight - 3 * rowH) box.scrollTop = Math.max(0, y - box.clientHeight / 2);
      onGridScroll();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel.r1, sel.c1]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (editing || headerEdit) return;
    // keys meant for a dialog or a text field never edit the cells behind it
    if (isModalOpen() || isTextTarget(e.target)) return;
    const meta = e.metaKey || e.ctrlKey;
    if (meta && (e.key === "a" || e.key === "A")) {
      e.preventDefault();
      setSel({ r0: 0, c0: 0, r1: Math.max(0, t.nRows - 1), c1: cols.length - 1 });
      return;
    }
    if (meta && !e.altKey) {
      const k = e.key.toLowerCase();
      const dir = ({ ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right" } as const)[e.key as "ArrowUp"];
      if (dir) {
        // ⌘-arrow: to the edge of the data (⇧ extends the selection)
        e.preventDefault();
        const to = edgeOfData(t, sel.r1, sel.c1, dir);
        return setSel((s) => (e.shiftKey ? { ...s, r1: to.r, c1: to.c } : { r0: to.r, c0: to.c, r1: to.r, c1: to.c }));
      }
      if (k === "r" && !e.shiftKey) {
        e.preventDefault();
        return fillRight();
      }
      if (k === "d" && !e.shiftKey && !isTauriApp()) {
        // in the desktop app the menu's ⌘D arrives as a command (see runCommand "duplicate_sheet")
        e.preventDefault();
        return fillDown();
      }
      if (k === "f" && !e.shiftKey) {
        e.preventDefault();
        return openFindReplace(t.id);
      }
      return; // let ⌘Z / ⌘C etc. through
    }
    if (meta) return;
    const page = Math.max(1, Math.floor((scrollRef.current?.clientHeight ?? 500) / 22) - 3);
    switch (e.key) {
      case "Home":
        e.preventDefault();
        return setSel((s) => (e.shiftKey ? { ...s, c1: 0 } : { r0: s.r1, c0: 0, r1: s.r1, c1: 0 }));
      case "End":
        e.preventDefault();
        return setSel((s) => (e.shiftKey ? { ...s, c1: cols.length - 1 } : { r0: s.r1, c0: cols.length - 1, r1: s.r1, c1: cols.length - 1 }));
      case "PageUp":
        e.preventDefault();
        return move(-page, 0, e.shiftKey);
      case "PageDown":
        e.preventDefault();
        return move(page, 0, e.shiftKey);
      case "ArrowUp":
        e.preventDefault();
        return move(-1, 0, e.shiftKey);
      case "ArrowDown":
        e.preventDefault();
        return move(1, 0, e.shiftKey);
      case "ArrowLeft":
        e.preventDefault();
        return move(0, -1, e.shiftKey);
      case "ArrowRight":
        e.preventDefault();
        return move(0, 1, e.shiftKey);
      case "Tab": {
        // Tab at the last column goes on to the next row
        e.preventDefault();
        const to = tabMove(sel.r1, sel.c1, e.shiftKey, cols.length);
        return setSel({ r0: to.r, c0: to.c, r1: to.r, c1: to.c });
      }
      case "Enter":
        e.preventDefault();
        return move(e.shiftKey ? -1 : 1, 0);
      case "F2":
        e.preventDefault();
        return setEditing({ r: sel.r1, c: sel.c1, text: editText(sel.r1, sel.c1) });
      case "Delete":
      case "Backspace":
        e.preventDefault();
        return clearSelection();
      case "Escape":
        return setMenu(null);
    }
    if (e.key.length === 1 && !e.altKey) {
      e.preventDefault();
      setSel((s) => ({ r0: s.r1, c0: s.c1, r1: s.r1, c1: s.c1 }));
      setEditing({ r: sel.r1, c: sel.c1, text: e.key, typed: true });
    }
  };

  const dragging = React.useRef(false);
  const clickAgain = React.useRef<string | null>(null);
  /** The cell the last plain click landed on. */
  const lastClick = React.useRef<string | null>(null);
  const { rMin, rMax, cMin, cMax } = norm(sel);
  const colWidth = (cd: ColDesc) =>
    cd.kind === "title" ? 118 : cd.kind === "x" ? 84 : nSub === 1 ? Math.max(76, Math.min(200, 8 * (t.datasets[cd.ds]?.title.length ?? 0) + (t.kind === "multivar" ? 30 : 92))) : 76;

  /** Save the open column-title editor (once) and close it. Returns true if there was one. */
  const flushHeader = () => {
    const h = headerRef.current;
    if (!h) return false;
    headerRef.current = null;
    apply((d) => {
      const tt = d.tables.find((x) => x.id === h.tableId);
      if (!tt) return;
      if (h.ds === "x") tt.xTitle = h.text;
      else if (h.ds === "rows") {
        if (h.text.trim()) tt.rowFactorTitle = h.text.trim();
        else delete tt.rowFactorTitle;
      } else if (tt.datasets[h.ds]) tt.datasets[h.ds].title = h.text;
    });
    setHeaderEditState(null);
    return true;
  };
  flushRef.current = () => {
    const a = flushCell();
    const b = flushHeader();
    return a || b;
  };
  const commitHeader = () => {
    if (!flushHeader()) return;
    if (!isModalOpen()) focusGrid();
  };
  /** Name shown above the row titles until the user gives one. */
  const rowHeading = t.kind === "grouped" ? "Row factor" : t.kind === "contingency" ? "Outcome" : "Title";
  const headerKey = (e: React.KeyboardEvent) => {
    if (isComposingKey(e)) return;
    if (e.key === "Enter") commitHeader();
    else if (e.key === "Escape") {
      headerRef.current = null;
      setHeaderEditState(null);
      focusGrid();
    }
  };

  const addDataSet = () =>
    !lockedNotice() &&
    apply((d) => {
      const tt = d.tables.find((x) => x.id === t.id)!;
      tt.datasets.push(newDataSet(tt.kind === "column" ? `Data Set-${letter(tt.datasets.length)}` : `Group ${letter(tt.datasets.length)}`, subcolumnCount(tt), tt.nRows));
    });

  const deleteDataSet = (ds: number) =>
    !lockedNotice() &&
    apply((d) => {
      const tt = d.tables.find((x) => x.id === t.id)!;
      if (tt.datasets.length <= 1) return;
      tt.datasets.splice(ds, 1);
      tt.excluded = tt.excluded
        .map((k) => {
          const [a, b, r] = k.split(":").map(Number);
          if (a === ds) return null;
          return a > ds ? exKey(a - 1, b, r) : k;
        })
        .filter((k): k is string => !!k);
      remapFormulaKeys(tt, (a, b, r) => (a === ds ? null : exKey(a > ds ? a - 1 : a, b, r)));
      const dsMap = (a: number) => (a === ds ? null : a > ds ? a - 1 : a);
      rewriteFormulaRefs(tt, { col: dsMap });
      remapTableReferences(d, tt.id, { ds: dsMap });
    });

  /** Reorder the data rows (rows ≥ nRows are untouched). */
  const permuteRows = (order: number[]) =>
    !lockedNotice() &&
    apply((d) => {
      const tt = d.tables.find((x) => x.id === t.id)!;
      normalizeShape(tt);
      const n = order.length;
      const pick = <T,>(arr: T[]) => {
        const head = order.map((i) => arr[i]);
        arr.splice(0, n, ...head);
      };
      pick(tt.x);
      pick(tt.rowTitles);
      tt.datasets.forEach((ds) => ds.values.forEach((col) => pick(col)));
      const inv = new Map(order.map((from, to) => [from, to]));
      tt.excluded = tt.excluded.map((k) => {
        const [a, b, r] = k.split(":").map(Number);
        return inv.has(r) ? exKey(a, b, inv.get(r)!) : k;
      });
      remapFormulaKeys(tt, (a, b, r) => exKey(a, b, inv.has(r) ? inv.get(r)! : r));
      const rowMap = (r: number) => (inv.has(r) ? inv.get(r)! : r);
      rewriteFormulaRefs(tt, { row: rowMap });
      remapTableReferences(d, tt.id, { row: rowMap });
    });

  const moveRow = (from: number, to: number) => {
    const order = Array.from({ length: t.nRows }, (_, i) => i);
    order.splice(to, 0, ...order.splice(from, 1));
    permuteRows(order);
    setSel({ r0: to, c0: 0, r1: to, c1: Math.max(0, cols.length - 1) });
  };
  const colDrag = useReorder(`grid-col-${t.id}`, "x", (from, to) => moveDataset(t.id, from, to));
  const rowDrag = useReorder(`grid-row-${t.id}`, "y", (from, to) => moveRow(from, to));

  const sortRows = (by: "x" | "title") => {
    const n = t.nRows;
    const idx = Array.from({ length: n }, (_, i) => i);
    const useX = by === "x" && (t.kind === "xy" || t.kind === "survival");
    idx.sort((a, b) => {
      if (useX) {
        const xa = t.x[a];
        const xb = t.x[b];
        if (xa == null && xb == null) return a - b;
        if (xa == null) return 1;
        if (xb == null) return -1;
        return xa - xb || a - b;
      }
      const ta = t.rowTitles[a] ?? "";
      const tb = t.rowTitles[b] ?? "";
      if (!ta && !tb) return a - b;
      if (!ta) return 1;
      if (!tb) return -1;
      return ta.localeCompare(tb, undefined, { numeric: true }) || a - b;
    });
    permuteRows(idx);
  };

  const pasteClipboard = async (transpose: boolean) => {
    let text = "";
    try {
      const { isTauri } = await import("@tauri-apps/api/core");
      if (isTauri()) text = await (await import("@tauri-apps/plugin-clipboard-manager")).readText();
      else text = await navigator.clipboard.readText();
    } catch {
      text = "";
    }
    if (!text) return;
    const { rMin: r0, cMin: c0 } = norm(sel);
    const rows = parseClipboardGrid(text, { intoTitle: !transpose && cols[c0]?.kind === "title" });
    const w = Math.max(...rows.map((r) => r.length));
    if (!transpose) return pasteRows(rows);
    const tr = Array.from({ length: w }, (_, j) => rows.map((r) => r[j] ?? ""));
    writeBlock(r0, c0, tr);
    setSel({ r0, c0, r1: r0 + tr.length - 1, c1: c0 + Math.max(...tr.map((r) => r.length)) - 1 });
  };

  /**
   * Paste a block at the selection: one value fills the whole selected range; a first row of headings
   * (text over columns of numbers) can become the data-set titles.
   */
  const pasteRows = async (rows: string[][]) => {
    const { rMin, rMax, cMin, cMax } = norm(sel);
    let block = pasteBlock(rows, { rows: rMax - rMin + 1, cols: cMax - cMin + 1 });
    if (block !== rows) {
      writeBlock(rMin, cMin, block);
      return;
    }
    const intoData = cols[cMin]?.kind !== "title" || rows[0].length > 1;
    if (intoData && !t.link && detectHeaderRow(rows)) {
      const heads = rows[0].map((h) => h.trim()).filter(Boolean);
      const ok = await confirmAsk(`The first pasted row looks like column headings (${heads.slice(0, 4).map((h) => `“${h}”`).join(", ")}${heads.length > 4 ? "…" : ""}). Use them as titles?\n\nOK: titles from the first row, values from the rest. Cancel: paste everything as values.`);
      if (ok) {
        const tableId = t.id;
        const at = cMin;
        apply((d) => {
          const tt = d.tables.find((x) => x.id === tableId);
          if (tt) applyHeadingRow(tt, at, rows[0]);
        });
        block = rows.slice(1);
      }
    }
    writeBlock(rMin, cMin, block);
    setSel({ r0: rMin, c0: cMin, r1: rMin + block.length - 1, c1: cMin + Math.max(...block.map((b) => b.length)) - 1 });
  };

  // Commands from the native menu bar
  React.useEffect(() => {
    const h = (e: Event) => {
      const c = (e as CustomEvent<string>).detail;
      if (c === "pasteTranspose") pasteClipboard(true);
      else if (c === "pasteText") pasteClipboard(false);
      else if (c === "clear") clearSelection();
      else if (c === "exclude") toggleExclude();
      else if (c === "sortX") sortRows("x");
      else if (c === "sortTitle") sortRows("title");
      else if (c === "reverseRows") permuteRows(Array.from({ length: t.nRows }, (_, i) => t.nRows - 1 - i));
      else if (c === "insertRow") shiftRows(rMin, rMax - rMin + 1);
      else if (c === "deleteRows") shiftRows(rMin, -(rMax - rMin + 1));
      else if (c === "addDataset") addDataSet();
      else if (c === "fillDown") fillDown();
      else if (c === "fillRight") fillRight();
      else if (c === "findReplace") openFindReplace(t.id);
      else if (c === "copyWithTitles") copyWithTitles();
      else return;
      setTimeout(focusGrid, 0);
    };
    window.addEventListener("sp-command", h);
    return () => window.removeEventListener("sp-command", h);
  });

  const copyWithTitles = () => {
    focusGrid();
    copyHeadingsRef.current = true;
    document.execCommand("copy");
    copyHeadingsRef.current = false;
  };

  // Find & replace selects the cell it found
  React.useEffect(() => {
    const h = (e: Event) => {
      const d = (e as CustomEvent<{ tableId: string; r: number; c: number }>).detail;
      if (d?.tableId !== t.id) return;
      setSel({ r0: d.r, c0: d.c, r1: d.r, c1: d.c });
    };
    window.addEventListener("grid-select", h);
    return () => window.removeEventListener("grid-select", h);
  }, [t.id]);

  const menuCol = cols[cMin];
  const menuDs = menuCol && menuCol.kind === "y" ? menuCol.ds : null;
  /** What one data set is called for this kind of table. */
  const noun = t.kind === "xy" ? "data set" : t.kind === "multivar" ? "variable" : t.kind === "contingency" ? "column" : "group";
  const selCol = cols[cMin];
  const selDs = selCol && selCol.kind === "y" ? selCol.ds : null;
  const removeDs = selDs ?? t.datasets.length - 1;
  const askDelete = async (ds: number) => {
    if (!(await confirmDeleteDataset(t.id, ds))) return;
    deleteDataSet(ds);
  };

  const sumW = (cols.reduce((s, c) => s + colWidth(c), 0) + 44) * zoom;

  return (
    <div className="flex h-full flex-col">
      {/* Sheet toolbar */}
      <div className="flex h-[38px] shrink-0 items-center gap-x-2 overflow-hidden whitespace-nowrap border-b border-sp-border bg-[#f5f8fb] px-3 text-[12px] [&>*]:shrink-0">
        <TableIcon kind={t.kind} size={16} />
        <span className="min-w-[40px] max-w-[220px] !shrink truncate font-semibold text-[#1d3557]" title={t.name}>
          {t.name}
        </span>
        {/* in a narrow window this description is cut short instead of pushing the buttons onto a second row */}
        <span className="min-w-0 !shrink truncate text-[#7a8796]">
          {TABLE_KIND_LABEL[t.kind]} table{t.entryMode !== "replicates" ? ` · ${t.entryMode === "meanSdN" ? "Mean, SD, N" : "Mean, SEM, N"}` : ""}
        </span>
        <div className="mx-2 h-4 w-px bg-sp-border" />
        {(t.kind === "xy" || t.kind === "grouped") && t.entryMode === "replicates" && !t.derived && (
          <label className="flex items-center gap-1 whitespace-nowrap" title="Number of replicate values (subcolumns) per data set">
            Replicates:
            <NumberInput
              value={t.replicates}
              min={1}
              max={50}
              width={50}
              onChange={(v) =>
                apply((d) => {
                  const tt = d.tables.find((x) => x.id === t.id)!;
                  tt.replicates = Math.max(1, Math.min(50, Math.round(v)));
                  normalizeShape(tt);
                  pruneOutOfShapeKeys(tt); // exclusions / formulas of removed replicates must not come back
                }, `reps-${t.id}`)
              }
            />
          </label>
        )}
        <button className="btn flex h-[24px] items-center gap-1 whitespace-nowrap !px-2" onClick={addDataSet} disabled={!!t.derived} title={t.derived ? "Calculated tables follow their source: add it there" : undefined}>
          <Plus size={12} /> Add {noun}
        </button>
        <button
          className="btn flex h-[24px] items-center gap-1 whitespace-nowrap !px-2"
          disabled={t.datasets.length <= 1 || !!t.derived}
          onClick={() => askDelete(removeDs)}
          title={t.datasets.length <= 1 ? `A table needs at least one ${noun}` : `Remove ${noun} "${t.datasets[removeDs]?.title}" (${selDs !== null ? "the selected one" : "the last one; select a cell to choose another"})`}
        >
          <Minus size={12} /> Remove {noun}
        </button>
        <div className="ml-auto flex gap-2">
          <div className="flex items-center gap-0.5 text-[11px] text-[#3b4a5c]">
            <button className="rounded p-0.5 hover:bg-[#dbe6f3]" onClick={() => setZoom((z) => Math.round(z * 10 - 1) / 10)} title="Zoom out (⌘-)" aria-label="Zoom out of the table">
              <ZoomOut size={14} />
            </button>
            <button className="w-10 rounded text-center tabular-nums hover:bg-[#dbe6f3]" onClick={() => setZoom(() => 1)} title="Table zoom; click for 100% (⌘0). Pinch or ⌘-scroll to zoom.">
              {Math.round(zoom * 100)}%
            </button>
            <button className="rounded p-0.5 hover:bg-[#dbe6f3]" onClick={() => setZoom((z) => Math.round(z * 10 + 1) / 10)} title="Zoom in (⌘=)" aria-label="Zoom in on the table">
              <ZoomIn size={14} />
            </button>
          </div>
          <MenuButton
            className="h-[24px]"
            label="More"
            title="More actions for this table"
            items={[
              { label: "Insert rows above the selection", onClick: () => shiftRows(rMin, rMax - rMin + 1) },
              { label: "Delete selected rows", onClick: () => shiftRows(rMin, -(rMax - rMin + 1)) },
              { label: "Exclude / include selected values", hint: "⌘E", onClick: () => toggleExclude() },
              ...(t.kind !== "contingency" && t.kind !== "survival" ? [{ sep: true }, { label: "Transform…", onClick: () => setDialog({ kind: "transform", tableId: t.id }) }] : []),
              ...(!t.link ? [{ sep: true }, { label: "Link to a CSV file…", hint: "updates when the file changes", onClick: () => linkTableToFile(t.id) }] : []),
            ]}
          />
          <button className="btn btn-primary flex h-[24px] items-center gap-1 whitespace-nowrap !px-2" onClick={() => setDialog({ kind: "analyze", tableId: t.id })}>
            <Sigma size={12} /> Analyze
          </button>
        </div>
      </div>

      {t.derived && <DerivedBanner table={t} />}
      {t.link && (
        <div className={`flex items-center gap-2 border-b px-3 py-1 text-[11.5px] ${t.link.missing ? "border-[#f0c36d] bg-[#fff8e1] text-[#7a5a00]" : "border-[#b9d3ee] bg-[#eef5fd] text-[#23405f]"}`}>
          <Link2 size={13} className="shrink-0" />
          <span className="truncate" title={t.link.path}>
            {t.link.missing ? "Linked file not found: " : "Linked to "}
            <b>{shortPath(t.link.path)}</b>
            {t.link.missing ? ". Was it moved or renamed?" : ". Values update automatically when you save the file."}
          </span>
          <div className="ml-auto flex shrink-0 gap-1.5">
            {t.link.missing ? (
              <button className="btn h-[22px] !px-2" onClick={() => linkTableToFile(t.id)}>
                Find file…
              </button>
            ) : (
              <button className="btn h-[22px] !px-2" onClick={() => reloadLinkedTable(t.id)}>
                Update now
              </button>
            )}
            <button className="btn h-[22px] !px-2" onClick={() => confirmAsk(`Unlink “${t.name}” from ${t.link!.path.split("/").pop()}? The current values stay in the project and become editable here.`).then((ok) => ok && unlinkTable(t.id))}>
              Unlink
            </button>
          </div>
        </div>
      )}
      <div
        ref={containerRef}
        tabIndex={-1}
        onFocus={(e) => e.target === containerRef.current && focusGrid()}
        onKeyDown={onKeyDown}
        className="relative flex-1 overflow-hidden outline-none"
        onMouseUp={() => (dragging.current = false)}
        onClick={() => setMenu(null)}
      >
        <textarea
          ref={clipRef}
          data-grid-clipboard="1"
          data-grid-rows={rMax - rMin + 1}
          aria-label="Grid clipboard"
          className="pointer-events-none absolute left-0 top-0 h-px w-px opacity-0"
          defaultValue=""
          onChange={() => undefined}
          tabIndex={-1}
        />
        <div ref={scrollRef} className="h-full overflow-auto bg-white" onScroll={windowed ? onGridScroll : undefined} onMouseDown={(e) => !editing && !isTextField(e.target) && setTimeout(() => !headerRef.current && focusGrid(), 0)}>
          <table className="border-separate border-spacing-0" data-grid-zoom={zoom} style={{ width: sumW, tableLayout: "fixed", ["--gz" as string]: zoom } as React.CSSProperties}>
            <colgroup>
              <col style={{ width: 44 * zoom }} />
              {cols.map((c, i) => (
                <col key={i} style={{ width: colWidth(c) * zoom }} />
              ))}
            </colgroup>
            <thead className="sticky top-0 z-20">
              <tr>
                <th className="sticky left-0 z-30 border-b border-r border-[#b9c6d5] bg-[#dfe7f1]" rowSpan={2} />
                <th
                  className="sticky left-[calc(44px*var(--gz,1))] z-30 border-b border-r border-[#b9c6d5] bg-[#dfe7f1] px-1 text-[length:calc(11px*var(--gz,1))] font-medium text-[#4f6479]"
                  rowSpan={2}
                  onClick={() => headerEdit?.ds !== "rows" && setHeaderEdit({ ds: "rows", text: t.rowFactorTitle ?? "" })}
                  style={{ cursor: "text" }}
                  title={t.kind === "grouped" ? "Click to name the row factor (for example Genotype or Time); two-way ANOVA results use this name" : "Click to name this column"}
                >
                  {headerEdit?.ds === "rows" ? (
                    <input autoFocus className="insp-input w-full" placeholder={rowHeading} value={headerEdit.text} onChange={(e) => setHeaderEdit({ ds: "rows", text: e.target.value })} onBlur={commitHeader} onKeyDown={headerKey} aria-label={t.kind === "grouped" ? "Name of the row factor" : "Name of the row titles column"} />
                  ) : (
                    <span className={t.rowFactorTitle ? "font-semibold text-[#1d3557]" : ""}>{t.rowFactorTitle || rowHeading}</span>
                  )}
                </th>
                {cols.some((c) => c.kind === "x") && (
                  <th className="border-b border-r border-[#b9c6d5] bg-[#d5e8d4] px-1 text-[length:calc(12px*var(--gz,1))] font-semibold text-[#1b5e20]" rowSpan={2} onClick={() => headerEdit?.ds !== "x" && setHeaderEdit({ ds: "x", text: t.xTitle })} style={{ cursor: "text" }} title="Click to rename">
                    {headerEdit?.ds === "x" ? (
                      <input autoFocus className="insp-input w-full" value={headerEdit.text} onChange={(e) => setHeaderEdit({ ds: "x", text: e.target.value })} onBlur={commitHeader} onKeyDown={headerKey} aria-label="Column title" />
                    ) : (
                      <span>X: {t.xTitle}</span>
                    )}
                  </th>
                )}
                {t.datasets.map((d, ds) => (
                  <th
                    key={d.id}
                    colSpan={nSub}
                    {...colDrag.attrs(ds)}
                    onPointerDown={(e) => headerEdit?.ds !== ds && colDrag.start(e, ds)}
                    className="group border-b border-r border-[#b9c6d5] bg-[#dfe7f1] px-1 text-[length:calc(12px*var(--gz,1))] font-semibold text-[#1d3557]"
                    onClick={() => headerEdit?.ds !== ds && setHeaderEdit({ ds, text: d.title })}
                    style={{ cursor: "grab", ...colDrag.indicator(ds, t.datasets.length) }}
                    title="Click to rename · drag to reorder"
                  >
                    {headerEdit?.ds === ds ? (
                      <input autoFocus className="insp-input w-full" value={headerEdit.text} onChange={(e) => setHeaderEdit({ ds, text: e.target.value })} onBlur={commitHeader} onKeyDown={headerKey} aria-label="Column title" />
                    ) : (
                      <div className="flex items-center justify-center gap-1">
                        {t.kind !== "multivar" && <span className="text-[#7a8796]">{t.kind === "grouped" || t.kind === "contingency" ? "" : "Group "}{letter(ds)}</span>}
                        <span className="truncate">{d.title}</span>
                        {t.datasets.length > 1 && (
                          <button className="ml-1 text-[#8a97a6] opacity-40 hover:text-red-600 group-hover:opacity-100" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => {
                              e.stopPropagation();
                              askDelete(ds);
                            }} title={`Delete ${noun}`}>
                            <Trash2 size={11} />
                          </button>
                        )}
                      </div>
                    )}
                  </th>
                ))}
              </tr>
              <tr>
                {cols.map((cd, i) =>
                  cd.kind === "y" ? (
                    <th key={i} className="border-b border-r border-[#b9c6d5] bg-[#ebf0f6] text-[length:calc(10.5px*var(--gz,1))] font-medium text-[#4f6479]" title={subTitle(t, cd.ds, cd.sub)}>
                      {subLabel(t, cd.ds, cd.sub)}
                    </th>
                  ) : null,
                )}
              </tr>
            </thead>
            <tbody>
              {firstRow > 0 && (
                <tr aria-hidden="true" style={{ height: firstRow * rowH }}>
                  <td colSpan={cols.length + 1} />
                </tr>
              )}
              {Array.from({ length: lastRow - firstRow }, (_, i) => firstRow + i).map((r) => (
                <tr key={r}>
                  <td
                    className="grid-cell sticky left-0 z-10 cursor-grab bg-[#eef2f7] text-right text-[length:calc(10.5px*var(--gz,1))] text-[#7a8796]"
                    {...(r < t.nRows ? rowDrag.attrs(r) : {})}
                    title={r < t.nRows ? "Click to select the row · drag to move it" : undefined}
                    onPointerDown={(e) => r < t.nRows && rowDrag.start(e, r)}
                    onClick={() => {
                      setSel({ r0: r, c0: 0, r1: r, c1: cols.length - 1 });
                      focusGrid();
                    }}
                    style={rowDrag.indicator(r, t.nRows)}
                  >
                    {r + 1}
                  </td>
                  {cols.map((cd, c) => {
                    const inSel = r >= rMin && r <= rMax && c >= cMin && c <= cMax;
                    const isFocus = r === sel.r1 && c === sel.c1;
                    const isEdit = editing && editing.tableId === t.id && editing.r === r && editing.c === c;
                    const ex = excluded(r, c);
                    const isTitle = cd.kind === "title";
                    const rej = isTitle ? undefined : rejected.get(`${t.id}|${keyAt(r, c)}`);
                    const bg = inSel ? (isFocus ? "var(--g-cell)" : "var(--g-sel)") : isTitle ? "var(--g-title)" : cd.kind === "x" ? "var(--g-x)" : r >= t.nRows ? "var(--g-cell-empty)" : "var(--g-cell)";
                    return (
                      <td
                        key={c}
                        data-cell={`${r}-${c}`}
                        className={`grid-cell ${isTitle ? "sticky left-[calc(44px*var(--gz,1))] z-10 text-left" : "text-right"} ${ex ? "grid-excluded" : ""}`}
                        style={{
                          background: rej !== undefined && !inSel ? "#ffe0b2" : bg,
                          outline: isFocus ? "2px solid #2f6fbd" : undefined,
                          outlineOffset: -2,
                          ...(formulaAt(r, c) ? { backgroundImage: "linear-gradient(135deg, #2e7d32 0 4px, transparent 4px)", color: formulaResults?.get(keyAt(r, c)!)?.error ? "#c62828" : "#1b5e20" } : {}),
                          ...(rej !== undefined ? { color: "#8a4b00", fontStyle: "italic" } : {}),
                        }}
                        title={rej !== undefined ? `“${rej}” is not a number, so this cell is blank. Type a number, or put labels in the first column.` : formulaAt(r, c) ? `${formulaAt(r, c)}${formulaResults?.get(keyAt(r, c)!)?.message ? `\n${formulaResults.get(keyAt(r, c)!)!.message}` : ""}` : undefined}
                        onMouseDown={(e) => {
                          // a press inside the open editor moves its cursor; it must not close the editor
                          if (isTextField(e.target)) return;
                          if (e.button === 2) {
                            if (!inSel) setSel({ r0: r, c0: c, r1: r, c1: c });
                            return;
                          }
                          // a second click on a cell that the previous click selected opens it for editing (see onClick);
                          // a cell selected otherwise (on opening the table, by the arrow keys) still takes typing as a replacement
                          clickAgain.current = !e.shiftKey && !editing && lastClick.current === `${r}-${c}` && sel.r0 === r && sel.r1 === r && sel.c0 === c && sel.c1 === c ? `${r}-${c}` : null;
                          lastClick.current = e.shiftKey ? null : `${r}-${c}`;
                          if (editing) commitEdit();
                          dragging.current = true;
                          setSel((s) => (e.shiftKey ? { ...s, r1: r, c1: c } : { r0: r, c0: c, r1: r, c1: c }));
                          focusGrid();
                          e.preventDefault();
                        }}
                        onMouseEnter={() => dragging.current && setSel((s) => ({ ...s, r1: r, c1: c }))}
                        onClick={(e) => {
                          if (e.detail === 1 && clickAgain.current === `${r}-${c}` && !editingRef.current) setEditing({ r, c, text: editText(r, c), orig: editText(r, c), typed: true });
                          clickAgain.current = null;
                        }}
                        onDoubleClick={() => !editingRef.current && setEditing({ r, c, text: editText(r, c), orig: editText(r, c) })}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          const box = containerRef.current!.getBoundingClientRect();
                          setMenu({ x: e.clientX - box.left, y: e.clientY - box.top });
                        }}
                      >
                        {isEdit ? (
                          <CellEditor
                            table={t}
                            cellKey={keyAt(r, c)}
                            alignLeft={isTitle}
                            typed={!!editing!.typed}
                            text={editing!.text}
                            onText={(text) => setEditing({ ...editing!, text })}
                            onCommit={(dr, dc) =>
                              commitEdit(() => {
                                if (dc) {
                                  const to = tabMove(r, c, dc < 0, cols.length);
                                  setSel({ r0: to.r, c0: to.c, r1: to.r, c1: to.c });
                                } else if (dr) move(dr, 0);
                              })
                            }
                            onCancel={() => (setEditing(null), focusGrid())}
                          />
                        ) : rej !== undefined && cellText(r, c) === "" ? (
                          rej
                        ) : (
                          cellText(r, c)
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
              {lastRow < displayRows && (
                <tr aria-hidden="true" style={{ height: (displayRows - lastRow) * rowH }}>
                  <td colSpan={cols.length + 1} />
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {menu && (
          <div className="absolute z-40 min-w-[190px] rounded-md border border-[#b8c4d2] bg-white py-1 text-[12px] shadow-xl" style={{ left: menu.x, top: menu.y }} onMouseDown={(e) => e.stopPropagation()}>
            {([
              { label: "Cut", hint: "⌘X", act: () => (focusGrid(), document.execCommand("cut")) },
              { label: "Copy", hint: "⌘C", act: () => (focusGrid(), document.execCommand("copy")) },
              { label: "Paste", hint: "⌘V", act: () => pasteClipboard(false) },
              { label: "Paste transposed", hint: "⇧⌘V", act: () => pasteClipboard(true) },
              { label: "Clear", hint: "⌫", act: clearSelection },
              { label: "Copy with titles", act: copyWithTitles },
              ...(rMax > rMin ? [{ label: "Fill down (copy top cell’s formula or value)", hint: "⌘D", act: fillDown }] : []),
              ...(cMax > cMin ? [{ label: "Fill right (copy left cell’s formula or value)", hint: "⌘R", act: fillRight }] : []),
              { label: "Find and replace…", hint: "⌘F", act: () => openFindReplace(t.id) },
              { sep: true },
              { label: "Exclude value(s)", hint: "⌘E", act: () => toggleExclude(true) },
              { label: "Include value(s)", act: () => toggleExclude(false) },
              { sep: true },
              { label: "Insert row(s) above", act: () => shiftRows(rMin, rMax - rMin + 1) },
              { label: "Delete row(s)", act: () => shiftRows(rMin, -(rMax - rMin + 1)) },
              ...(rMin === rMax && rMin < t.nRows
                ? [
                    { label: "Move row up", act: () => rMin > 0 && moveRow(rMin, rMin - 1), disabled: rMin === 0 },
                    { label: "Move row down", act: () => rMin < t.nRows - 1 && moveRow(rMin, rMin + 1), disabled: rMin >= t.nRows - 1 },
                  ]
                : []),
              { sep: true },
              ...(menuDs !== null
                ? [
                    { label: `Move ${noun} “${t.datasets[menuDs]?.title}” left`, act: () => moveDataset(t.id, menuDs, menuDs - 1), disabled: menuDs === 0 },
                    { label: `Move ${noun} “${t.datasets[menuDs]?.title}” right`, act: () => moveDataset(t.id, menuDs, menuDs + 1), disabled: menuDs >= t.datasets.length - 1 },
                    { label: `Delete ${noun} “${t.datasets[menuDs]?.title}”…`, act: () => askDelete(menuDs), disabled: t.datasets.length <= 1 },
                  ]
                : []),
              { label: `Add ${noun}`, act: addDataSet },
            ] as Array<{ label?: string; hint?: string; act?: () => void; disabled?: boolean; sep?: boolean }>).map((it, i) =>
              it.sep ? (
                <div key={i} className="my-1 h-px bg-[#e1e6ec]" />
              ) : (
                <button
                  key={i}
                  disabled={it.disabled}
                  className="flex w-full items-center px-3 py-1 text-left hover:bg-sp-select disabled:text-[#a8b2bd] disabled:hover:bg-transparent"
                  onClick={() => {
                    setMenu(null);
                    it.act!();
                    setTimeout(focusGrid, 0);
                  }}
                >
                  <span className="flex-1">{it.label}</span>
                  {it.hint && <span className="ml-6 text-[11px] text-[#8a97a6]">{it.hint}</span>}
                </button>
              ),
            )}
          </div>
        )}
      </div>
      <div className="shrink-0 border-t border-sp-border bg-[#f5f8fb] px-3 py-1 text-[10.5px] text-[#7a8796]">
        Type to enter values · start with = for a formula (e.g. =A*2, =AVERAGE(A1:A5)) · Enter/Tab to move (⌘-arrows: edge of the data) · ⌘C / ⌘V to copy and paste from Excel or Numbers · ⌘D / ⌘R fill down / right · ⌘F find · Right-click to exclude outliers (shown in <span className="grid-excluded">blue italics</span>)
      </div>
    </div>
  );
}

/** In-cell editor; with a leading "=" it suggests functions / columns and previews the result. */
function CellEditor({ table, cellKey, alignLeft, typed, text, onText, onCommit, onCancel }: { table: DataTable; cellKey: string | null; alignLeft: boolean; typed: boolean; text: string; onText: (t: string) => void; onCommit: (dr: number, dc: number) => void; onCancel: () => void }) {
  const ref = React.useRef<HTMLInputElement>(null);
  const [pick, setPick] = React.useState(0);
  const isFormula = !!cellKey && text.startsWith("=");
  const caretText = ref.current ? text.slice(0, ref.current.selectionStart ?? text.length) : text;
  const sugg = isFormula ? suggestions(table, caretText) : [];
  const preview = isFormula && text.length > 1 ? previewFormula(table, cellKey!, text) : null;
  React.useEffect(() => setPick(0), [sugg.length, caretText]);
  const accept = (i: number) => {
    const s0 = sugg[i];
    if (!s0 || !ref.current) return;
    const pos = ref.current.selectionStart ?? text.length;
    const before = text.slice(0, pos).replace(/[A-Za-z_][A-Za-z0-9_]*$/, "");
    const next = before + s0.insert + text.slice(pos);
    onText(next);
    requestAnimationFrame(() => {
      const p2 = (before + s0.insert).length;
      ref.current?.setSelectionRange(p2, p2);
    });
  };
  // opened by typing or by a second click: the cursor goes after the text instead of selecting it
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (typed && el) el.setSelectionRange(el.value.length, el.value.length);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [rect, setRect] = React.useState<DOMRect | null>(null);
  React.useLayoutEffect(() => setRect(ref.current?.getBoundingClientRect() ?? null), [isFormula]);
  return (
    <>
      <input
        ref={ref}
        autoFocus
        data-noselect={typed ? "1" : undefined}
        aria-label="Cell value"
        className={`h-full w-full border-none bg-transparent p-0 outline-none ${alignLeft || isFormula ? "text-left" : "text-right"}`}
        value={text}
        onChange={(e) => onText(e.target.value)}
        onBlur={() => onCommit(0, 0)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (isComposingKey(e)) return; // Enter / Tab / arrows belong to the input method while composing
          if (sugg.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault();
            setPick((p) => (p + (e.key === "ArrowDown" ? 1 : sugg.length - 1)) % sugg.length);
            return;
          }
          if (sugg.length && e.key === "Tab") {
            e.preventDefault();
            accept(pick);
            return;
          }
          if (e.key === "Enter") (e.preventDefault(), onCommit(e.shiftKey ? -1 : 1, 0));
          else if (e.key === "Tab") (e.preventDefault(), onCommit(0, e.shiftKey ? -1 : 1));
          else if (e.key === "ArrowUp" && !isFormula) (e.preventDefault(), onCommit(-1, 0));
          else if (e.key === "ArrowDown" && !isFormula) (e.preventDefault(), onCommit(1, 0));
          else if (e.key === "Escape") onCancel();
        }}
      />
      {isFormula && rect && (
        <div
          className="fixed z-50 min-w-[260px] max-w-[420px] overflow-hidden rounded-md border border-[#b8c4d2] bg-white text-left text-[11.5px] shadow-xl"
          style={{ left: rect.left - 4, top: rect.bottom + 4 }}
          onMouseDown={(e) => e.preventDefault()}
        >
          {sugg.map((s0, i) => (
            <div key={s0.label} className={`flex cursor-pointer items-baseline gap-2 px-2 py-1 ${i === pick ? "bg-sp-select" : "hover:bg-[#f0f4f9]"}`} onMouseEnter={() => setPick(i)} onClick={() => accept(i)}>
              <span className={`shrink-0 font-mono font-semibold ${s0.kind === "fn" ? "text-[#1a4f8b]" : "text-[#2e7d32]"}`}>{s0.label}</span>
              <span className="truncate text-[#607d8b]">{s0.detail}</span>
            </div>
          ))}
          <div className={`flex items-baseline gap-3 border-t border-[#e1e6ec] bg-[#f6f8fb] px-2 py-1 ${preview?.error && !sugg.length ? "text-[#c62828]" : "text-[#37474f]"}`}>
            <span className="flex-1">
            {preview == null || (preview.error && sugg.length)
              ? sugg.length
                ? ""
                : "Type a formula: =A*2 · =A5+B5 · =AVERAGE(A1:A5) · =IF(A>10, 1, 0)"
              : preview.error
                ? `${preview.error} ${preview.message ?? ""}`
                : `= ${preview.value == null ? "(blank)" : fmtCell(Number(preview.value.toPrecision(8)))}`}
            </span>
            {sugg.length > 0 && <span className="shrink-0 text-[10.5px] text-[#8a97a6]">↑↓ choose · Tab insert</span>}
          </div>
        </div>
      )}
    </>
  );
}

/** Above a calculated table: where its values come from, and the way to change or detach them. */
function DerivedBanner({ table: t }: { table: DataTable }) {
  const project = useStore((s) => s.project);
  const src = findTable(project, t.derived!.sourceId);
  const err = t.derived!.error;
  const steps = t.derived!.steps.map((s) => stepLabel(s, src ?? undefined)).join(" → ") || "a copy, no steps";
  return (
    <div className={`flex items-center gap-2 border-b px-3 py-1 text-[11.5px] ${err ? "border-[#f0c36d] bg-[#fff8e1] text-[#7a5a00]" : "border-[#c8e6c9] bg-[#f1f8f1] text-[#1b5e20]"}`}>
      <Workflow size={13} className="shrink-0" />
      <span className="truncate" title={err ?? steps}>
        {err ? (
          err
        ) : (
          <>
            Calculated from{" "}
            <button className="font-semibold underline" onClick={() => src && useStore.getState().select({ type: "table", id: src.id })}>
              {src?.name}
            </button>
            : {steps}. Updates when that table changes.
          </>
        )}
      </span>
      <div className="ml-auto flex shrink-0 gap-1.5">
        {src && (
          <button className="btn h-[22px] !px-2" onClick={() => useStore.getState().setDialog({ kind: "transform", tableId: t.id })}>
            Edit steps…
          </button>
        )}
        <button
          className="btn h-[22px] !px-2"
          onClick={() =>
            confirmAsk(`Make “${t.name}” independent? It keeps its current values but no longer follows ${src ? `“${src.name}”` : "its source"}, and you can edit it here.`).then(
              (ok) =>
                ok &&
                useStore.getState().apply((d) => {
                  const x = d.tables.find((y) => y.id === t.id);
                  if (x) delete x.derived;
                }),
            )
          }
        >
          Make independent
        </button>
      </div>
    </div>
  );
}
